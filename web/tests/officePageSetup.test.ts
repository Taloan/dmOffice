// [feature:officeprint]
// „Seite einrichten“ und „Kopf- und Fußzeile“ der Tabelle: was sie ins Blatt schreiben, wie es in Dateien steht, gedruckt wird und mit den Änderungen anderer auskommt
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readOps, rebase } from '../src/office/collab.ts'
import { type Print } from '../src/office/outline.ts'
import { cmText, hfTooLong, HF_MAX, MARGIN_SETS, marginsFit, marginsOf, type Over, printChange, readCm, setupOf, withZones, zonesOf, zoneText } from '../src/office/printPlan.ts'
import { buildPages } from '../src/office/printRender.ts'
import { apply, invert, type Op, type Table, writeTable } from '../src/office/table.ts'
import { exportOds, exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

const start = (print?: Print): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'Eins', cells: { A1: { v: 1 }, B3: { v: 2 } }, ...(print ? { print } : {}) }, { id: 'z', name: 'Zwei', cells: { A1: { v: 3 } } }] })
const step = (t: Table, o: Over): Op => ({ t: 'print', s: 's', c: printChange(t.sheets[0].print, o, 'Seite') })
const PAGE: Over = { margins: { ...MARGIN_SETS.wide, left: 2 / 2.54 }, centerH: true, centerV: true }
const BANDS: Over = { first: true, even: true, hf: { oddHeader: { L: 'Müller & Söhne', C: '{sheet}', R: '{date}' }, oddFooter: { C: 'Seite {page} von {pages}' }, evenFooter: { L: '{file}' }, firstHeader: { C: 'Titel\nzweite Zeile' } } }
const sheetXml = async (t: Table) => new TextDecoder().decode((await openZip((await exportXlsx(t)).data, LIMITS).read('xl/worksheets/sheet1.xml'))!)

describe('Ränder', () => {
  it('Zentimeter wie im Feld; Unverändertes und die drei Sätze behalten den genauen Wert', () => {
    assert.deepEqual(Object.values(MARGIN_SETS.normal).map(x => cmText(x, 'de')), ['1,91', '1,91', '1,78', '1,78', '0,76', '0,76'])
    assert.equal(cmText(1, 'en'), '2.54')
    assert.equal(readCm('1,91', 0.7519), 0.7519); assert.equal(readCm('1.91', 1), 0.75); assert.equal(readCm(' 2 ', 1), 2 / 2.54)
    for (const x of ['', 'x', '-1', '1,234', '1e3', '1000']) assert.equal(readCm(x, 1), null, x)
  })
  it('nur was aufs Papier passt', () => {
    assert.ok(marginsFit(MARGIN_SETS.wide, 'a5', false))
    const m = { ...MARGIN_SETS.normal, left: 10 / 2.54, right: 10.5 / 2.54 }
    assert.equal(marginsFit(m, 'a4', false), false); assert.equal(marginsFit(m, 'a4', true), true)
    assert.equal(marginsFit({ ...MARGIN_SETS.normal, header: 40 / 2.54 }, 'a4', false), false)
  })
  it('ohne Angaben in der Datei stehen danach alle sechs da, sonst nur das Geänderte', () => {
    assert.deepEqual(printChange(undefined, { margins: { left: 1 } }, 'Seite'), { 'margins.top': '0.75', 'margins.bottom': '0.75', 'margins.left': '1', 'margins.right': '0.7', 'margins.header': '0.3', 'margins.footer': '0.3', 'page.paperSize': '9' })
    assert.deepEqual(printChange({ margins: { left: '0.5' }, page: { paperSize: '9' } }, { margins: { left: 1, top: 0.75 } }, 'Seite'), { 'margins.left': '1' })
  })
  it('dieselben Werte noch einmal: kein Schritt', () => {
    assert.deepEqual(printChange(undefined, { margins: MARGIN_SETS.normal, centerH: false, centerV: false, first: false, even: false, hf: { oddHeader: { L: '', C: '' } } }, 'Seite'), {})
    const t = start(), next = apply(apply(t, step(t, PAGE)), step(t, BANDS))
    assert.deepEqual(printChange(next.sheets[0].print, { ...PAGE, ...BANDS }, 'Seite'), {})
  })
})

describe('Kopf- und Fußzeile', () => {
  it('Text und Felder in der Schreibweise der Datei und zurück', () => {
    const code = withZones(undefined, { L: 'A & B', C: '{page}/{pages}', R: '{date} {time} {file} {sheet} {fremd}' })
    assert.equal(code, '&LA && B&C&P/&N&R&D &T &F &A {fremd}')
    assert.deepEqual(Object.values(zonesOf(code)).map(x => zoneText(x)), [{ text: 'A & B', more: false }, { text: '{page}/{pages}', more: false }, { text: '{date} {time} {file} {sheet} {fremd}', more: false }])
    assert.equal(withZones(code, { L: '', C: '', R: '' }), '')
  })
  it('Schrift und Bilder bleiben, solange der Text des Teils derselbe ist', () => {
    const code = '&L&G&C&"Arial,Bold"&14&K01+034Bericht &A&R&8Stand &D'
    assert.deepEqual(zoneText(zonesOf(code).C), { text: 'Bericht {sheet}', more: true }); assert.deepEqual(zoneText(zonesOf(code).L), { text: '', more: true })
    assert.equal(withZones(code, { C: 'Bericht {sheet}' }), code)
    assert.equal(withZones(code, { R: 'neu' }), '&L&G&C&"Arial,Bold"&14&K01+034Bericht &A&Rneu')
    assert.equal(withZones(code, { C: 'Bericht' }), '&L&G&CBericht&R&8Stand &D')
    // Ohne Teil davor steht der Text in der Mitte
    assert.deepEqual(zonesOf('&BMitte&Rrechts'), { L: '', C: '&BMitte', R: 'rechts' })
  })
  it('Seitenzahlen aus: Nur die Seitenangabe geht, übriger Text und Schrift bleiben', () => {
    const off = (code: string) => { const p: Print = { hf: { oddFooter: code }, page: { paperSize: '9' } }, c = printChange(p, { pageNums: false }, 'Seite'); return 'hf.oddFooter' in c ? c['hf.oddFooter'] : code }
    for (const [from, to] of [
      ['&LFirma GmbH&CVertraulich - Seite &P&RIntern', '&LFirma GmbH&CVertraulich&RIntern'], ['&CSeite &P / &N', null], ['&LA&C&9Seite &P', '&LA'], ['&CVertraulich · Seite &P / &N', '&CVertraulich'],
      ['&C&"Arial,Bold"&9Firma, Page &P of &N', '&C&"Arial,Bold"&9Firma'], ['&CSeite &P von &N - Intern', '&CIntern'], ['&C- &P -', null], ['&CVertraulich (Seite &P)', '&CVertraulich'], ['&CTitelseite &P', '&CTitelseite'],
      ['&CForschung && &PLan', '&CForschung &&Lan'], ['&CA&&P &P', '&CA&&P'], ['&CStand &D&8 | &BSeite &P&B', '&CStand &D&8&B&B'], ['&R&9&P5', '&R&9 5'], ['&C&G&P', '&C&G'], ['&CBericht &A\nSeite &P von &N\nIntern', '&CBericht &A\nIntern'],
    ] as const) assert.equal(off(from), to, from)
    // Ein und wieder aus: der Text wie zuvor
    const was: Print = { hf: { oddFooter: '&La&Cb&Rc' }, page: { paperSize: '9' } }, on = printChange(was, { pageNums: true }, 'Seite')['hf.oddFooter']!; assert.equal(on, '&La&Cb · Seite &P / &N&Rc'); assert.equal(off(on), '&La&Cb&Rc')
  })
  it('höchstens so lang, wie Excel es annimmt; Steuerzeichen fallen weg', () => {
    const o: Over = { hf: { oddHeader: { L: 'x'.repeat(HF_MAX) } } }
    assert.equal(hfTooLong(undefined, o), true); assert.deepEqual(printChange(undefined, o, 'Seite'), {})
    assert.equal(hfTooLong(undefined, { hf: { oddHeader: { L: 'x'.repeat(HF_MAX - 2) } } }), false)
    assert.equal(withZones('', { L: 'a\u0007b\r\nc' }), '&Lab\nc')
  })
})

describe('Schritt', () => {
  const t = start()
  it('gilt nur für dieses Blatt; Rückgängig und Wiederholen', () => {
    for (const [from, o] of [[t, PAGE], [t, BANDS], [start({ margins: { left: '0.5' }, hf: { oddHeader: '&L&BAlt' }, page: { paperSize: '9' } }), { ...PAGE, ...BANDS }]] as [Table, Over][]) {
      const op = step(from, o), next = apply(from, op)
      assert.equal(next.sheets[1], from.sheets[1]); assert.notDeepEqual(next, from)
      const undone = invert(from, op).reduce(apply, next); assert.deepEqual(undone, from); assert.deepEqual(apply(undone, op), next)
    }
  })
  it('gelesen wird nur Geprüftes', () => {
    const op = step(t, { ...PAGE, ...BANDS }); assert.deepEqual(readOps(JSON.parse(JSON.stringify([op]))), [op])
    assert.deepEqual(readOps([{ t: 'print', s: 's', c: { 'margins.left': '1e9', 'margins.top': '-1', 'hf.oddHeader': 'x'.repeat(2001), 'opts.verticalCentered': 'ja' } }]), [])
  })
  it('einer ändert den linken Rand, ein anderer Kopfzeile und rechten Rand: alles gilt', () => {
    const base = apply(t, step(t, PAGE)), a = step(base, { margins: { left: 0.25 } }), b = step(base, { margins: { right: 0.25 }, hf: { oddHeader: { L: 'B' } } })
    const p = [a, ...rebase(base, [[b]], a).groups[0]].reduce(apply, base).sheets[0].print
    assert.deepEqual([marginsOf(p).left, marginsOf(p).right, p?.hf?.oddHeader], [0.25, 0.25, '&LB'])
  })
})

describe('Dateien und Druck', () => {
  const t = start(), next = [step(t, PAGE), step(t, BANDS)].reduce(apply, t)
  it('Excel-Datei', async () => {
    const xml = await sheetXml(next)
    assert.match(xml, /<printOptions horizontalCentered="1" verticalCentered="1"\/><pageMargins [^>]*left="0.787401574803"[^>]*\/><pageSetup [^>]*paperSize="9"/)
    assert.match(xml, /<headerFooter [^>]*><oddHeader>&amp;LMüller &amp;&amp; Söhne&amp;C&amp;A&amp;R&amp;D<\/oddHeader>/)
    assert.deepEqual(setupOf((await importSheet('a.xlsx', (await exportXlsx(next)).data, 'de', LIMITS, true)).table.sheets[0].print), setupOf(next.sheets[0].print))
  })
  it('Druck: Ränder, Mitte und die Zeilen für erste, gerade und ungerade Seiten', () => {
    const long: Table = { ...next, sheets: [{ ...next.sheets[0], cells: Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`A${i + 1}`, { v: i }])) }] }, s = long.sheets[0]
    const b = buildPages({ table: long, file: 'a.dmtable', now: new Date(2027, 0, 2), lang: 'de', measure: () => 10, sheets: [{ sheet: s, vals: new Map(Object.entries(s.cells).map(([k, c]) => [k, c.v as number])), setup: setupOf(s.print) }] })
    assert.ok(b.count >= 3); assert.match(b.pages[0], /class="body" style="left:20mm;top:25.4mm/)
    assert.match(b.pages[0], /Titel\nzweite Zeile/); assert.doesNotMatch(b.pages[0], /Müller|Seite 1/)
    assert.match(b.pages[1], /<span>a\.dmtable<\/span>/); assert.doesNotMatch(b.pages[1], /Müller/)
    assert.match(b.pages[2], /Müller &amp; Söhne.*Eins.*02\.01\.2027/); assert.match(b.pages[2], new RegExp(`Seite 3 von ${b.count}`))
  })
  it('ohne Änderung bleibt die Tabelle, wie sie war', () => { const x = start({ hf: { oddHeader: '&L&"Arial"A' } }); assert.equal(writeTable(x), writeTable(start({ hf: { oddHeader: '&L&"Arial"A' } }))); assert.deepEqual(printChange(x.sheets[0].print, {}, 'Seite'), {}) })
})
// [/feature:officeprint]
