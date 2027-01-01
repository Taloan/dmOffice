// [feature:cellformat]
// Formatcodes, Linien, Ausrichtung und Schrift durch Excel- und OpenDocument-Dateien hin und zurück.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { show, cellFormats, type NumberFormat, type Style, type Table } from '../src/office/table.ts'
import { LINES } from '../src/office/cellLook.ts'
import { exportOds, exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', utf = new TextEncoder(), kinds = (x: { notes: { k: string }[] }) => x.notes.map(n => n.k)
const rel = (...l: [string, string][]) => `<Relationships xmlns="x">${l.map(([t, to], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"/>`).join('')}</Relationships>`
/** Datei mit einer Zelle je Eintrag in cellXfs, Wert 1234,5 */
const file = (o: { fmts?: string[]; ids?: number[]; fonts?: string; borders?: string; xfs?: string[]; v?: number[]; dxfs?: string; after?: string; from1904?: boolean }) => {
  const xfs = o.xfs ?? [...(o.fmts ?? []).map((_, i) => `<xf numFmtId="${170 + i}"/>`), ...(o.ids ?? []).map(id => `<xf numFmtId="${id}"/>`)]
  const styles = `<styleSheet>${o.fmts ? `<numFmts>${o.fmts.map((c, i) => `<numFmt numFmtId="${170 + i}" formatCode="${c.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"/>`).join('')}</numFmts>` : ''}<fonts><font><sz val="11"/><name val="Calibri"/></font>${o.fonts ?? ''}</fonts><fills><fill/></fills><borders><border/>${o.borders ?? ''}</borders><cellStyleXfs><xf fontId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${xfs.join('')}</cellXfs>${o.dxfs ?? ''}</styleSheet>`
  return makeZip(([['_rels/.rels', rel(['officeDocument', 'xl/workbook.xml'])], ['xl/workbook.xml', `<workbook xmlns:r="${R}">${o.from1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="S1" sheetId="1" r:id="r1"/></sheets></workbook>`], ['xl/_rels/workbook.xml.rels', rel(['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml'])],
    ['xl/styles.xml', styles], ['xl/worksheets/sheet1.xml', `<worksheet xmlns:r="${R}"><sheetData>${xfs.map((_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${i + 1}"><v>${o.v?.[i] ?? 1234.5}</v></c></row>`).join('')}</sheetData>${o.after ?? ''}</worksheet>`]] as [string, string][]).map(([n, t]) => [n, utf.encode(t)] as [string, Uint8Array]) as never)
}
const styleXml = async (d: Uint8Array) => new TextDecoder().decode((await openZip(d, LIMITS).read('xl/styles.xml'))!)
const cellsOf = (x: { table: Table }) => x.table.sheets[0].cells
const code = (c: string): NumberFormat => ({ k: 'code', code: c })

describe('Zellen formatieren: Excel', () => {
  before(() => { cellFormats.on = true }); after(() => { cellFormats.on = false })
  const CODES = ['0', '0.00', '#,##0.00;[Red]-#,##0.00', '#,##0.00\\ "€";[Red]\\-#,##0.00\\ "€"', '_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-', 'hh:mm', '[h]:mm:ss', 'dd/mm/yyyy\\ hh:mm', '[$-407]d/\\ mmmm\\ yyyy;@', 'yyyy\\-mm\\-dd', '# ?/?', '# ??/16', '0.0E+00', '#,##0,"T"', '00000', '[>=1000]0.0,"k";0', '0.00" kg"', '[Color10]0;[Blue]-0', '@" !"']
  it('Nummern ostasiatischer und thailändischer Versionen: Datum, Uhrzeit oder Zahl wie in deutschem Excel', async () => {
    const want: [number, number, string][] = [[27, 0, '00.01.1900'], [31, 46371.5, '15.12.2026'], [32, 46371.604166, '14:30:00'], [33, 0.5, '12:00:00'], [34, 0.5, '12:00:00'], [35, 0, '00:00:00'], [36, 1, '01.01.1900'], [50, 46371, '15.12.2026'], [58, 46371, '15.12.2026'], [59, 1234.5, '1235'], [62, 1234.5, '1.234,50'], [67, 0.38, '38%'], [70, 1234.5, '1234  1/2 '], [76, 0.5, '12:00'], [80, 1.5, '36:00:00']]
    for (const on of [true, false]) {
      cellFormats.on = on
      const x = await importSheet('a.xlsx', await file({ ids: want.map(w => w[0]), v: want.map(w => w[1]) }), 'de'), c = cellsOf(x)
      if (on) want.forEach(([id, v, t], i) => assert.equal(show(v, c[`A${i + 1}`].s?.nf, 'de'), t, String(id)))
      else { for (const i of [2, 3, 4, 5]) assert.notEqual(c[`A${i + 1}`].s?.nf?.k, 'date'); assert.equal(c.A1.s?.nf?.k, 'date') }
      assert.ok(kinds(x).includes('numberFormat'))
    }
    cellFormats.on = true
  })
  it('Dollar, Pfund, Yen und Prozent zeigen nach dem Speichern dasselbe, auch in .ods', async () => {
    const list: NumberFormat[] = [{ k: 'cur', cur: 'USD' }, { k: 'cur', cur: 'GBP', d: 0 }, { k: 'cur', cur: 'JPY', d: 0 }, { k: 'cur', cur: 'CHF' }, { k: 'pct', d: 1 }], t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'S', cells: Object.fromEntries(list.map((nf, i) => [`A${i + 1}`, { v: 1234.5, s: { nf } }])) }] }
    const text = (x: { table: Table }) => list.map((_, i) => show(1234.5, cellsOf(x)[`A${i + 1}`].s?.nf, 'de').replace(/\u00a0/g, ' ')), want = ['$1.234,50', '£1.235', '¥1.235', '1.234,50 CHF', '123450,0%']
    const a = await importSheet('a.xlsx', (await exportXlsx(t)).data, 'de'); assert.deepEqual(cellsOf(a).A3.s?.nf, list[2]); assert.deepEqual(text(a), want)
    assert.deepEqual(text(await importSheet('a.ods', (await exportOds(t)).data, 'de')), want)
  })
  it('Codes kommen unverändert herein und wieder hinaus, auch nach einer Änderung an anderer Stelle', async () => {
    const x = await importSheet('a.xlsx', await file({ fmts: CODES }), 'de')
    assert.deepEqual(kinds(x), [])
    CODES.forEach((c, i) => assert.deepEqual(cellsOf(x)[`A${i + 1}`].s?.nf, code(c), c))
    cellsOf(x).A1.v = 7
    const out = (await exportXlsx(x.table)).data, xml = await styleXml(out), y = await importSheet('b.xlsx', out, 'de')
    for (const c of CODES.slice(2).filter(c => !['[h]:mm:ss', '# ?/?'].includes(c))) assert.ok(xml.includes(`formatCode="${c.replace(/"/g, '&quot;').replace(/>/g, '&gt;')}"`) || xml.includes(`formatCode="${c.replace(/"/g, '&quot;')}"`), c)
    assert.match(xml, /numFmtId="1"/); assert.match(xml, /numFmtId="2"/)
    CODES.forEach((c, i) => assert.deepEqual(cellsOf(y)[`A${i + 1}`].s?.nf, code(c), c)); assert.deepEqual(kinds(y), [])
  })
  it('Einfache Arten bleiben, eingebaute Nummern kommen als Nummer zurück', async () => {
    const plain: [string, NumberFormat | undefined][] = [['General', undefined], ['#,##0.00', { k: 'num', d: 2 }], ['0.0%', { k: 'pct', d: 1 }], ['@', { k: 'text' }], ['#,##0.00\\ [$€-407]', { k: 'cur', cur: 'EUR' }], ['#,##0\\ "€"', { k: 'cur', cur: 'EUR', d: 0 }]]
    const x = await importSheet('a.xlsx', await file({ fmts: plain.map(p => p[0]), ids: [14, 3, 9, 10, 49, 44, 1, 2, 11, 12, 13, 20, 22, 46, 47, 16, 8, 40] }), 'de'), c = cellsOf(x)
    plain.forEach(([, nf], i) => assert.deepEqual(c[`A${i + 1}`].s?.nf, nf)); assert.deepEqual(kinds(x), [])
    const at = (i: number) => c[`A${plain.length + 1 + i}`].s?.nf
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(at), [{ k: 'date' }, { k: 'num', d: 0 }, { k: 'pct', d: 0 }, { k: 'pct', d: 2 }, { k: 'text' }, code('_-* #,##0.00 "€"_-;-* #,##0.00 "€"_-;_-* "-"?? "€"_-;_-@_-')])
    assert.equal(show(-1234.5, at(16), 'de'), '-1.234,50 €'); assert.deepEqual(at(17), code('#,##0.00;[Red]-#,##0.00')); assert.equal(show(46371.5, at(12), 'de'), '15.12.2026 12:00')
    const xml = await styleXml((await exportXlsx(x.table)).data)
    for (const id of [1, 2, 11, 12, 13, 14, 16, 22, 44, 46, 47, 49]) assert.match(xml, new RegExp(`<xf numFmtId="${id}"`), String(id))
  })
  it('Codes eingebauter Datumsformen unter eigener Nummer meinen in deutschem Excel genau, was dasteht', async () => {
    const list: [string, string][] = [['mm-dd-yy', '12-15-26'], ['d-mmm-yy', '15-Dez-26'], ['d-mmm', '15-Dez'], ['mmm-yy', 'Dez-26'], ['m/d/yy h:mm', '12.15.26 12:00'], ['mm/dd/yyyy', '12.15.2026']]
    const text = (x: { table: Table }) => list.map((_, i) => show(46371.5, cellsOf(x)[`A${i + 1}`].s?.nf, 'de')), x = await importSheet('a.xlsx', await file({ fmts: list.map(l => l[0]) }), 'de')
    assert.deepEqual(text(x), list.map(l => l[1])); assert.deepEqual(kinds(x), [])
    const out = (await exportXlsx(x.table)).data; assert.doesNotMatch(await styleXml(out), /<xf numFmtId="(?:1[4-7]|22)"/); assert.deepEqual(text(await importSheet('b.xlsx', out, 'de')), list.map(l => l[1]))
  })
  it('Bedingte Formate behalten ein Zahlenformat, das eine eingebaute Nummer hat', async () => {
    const codes: NumberFormat[] = [...['0', '0.00', '[h]:mm:ss', 'mm\\-dd\\-yy'].map(code), { k: 'date' }], t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'S', cells: { A1: { v: 5 } }, conds: Object.fromEntries(codes.map((nf, i) => [`c${i}`, { k: 'cell', n: i + 1, op: '>', a: String(i), on: [[0, 0, 8, 0]], s: { nf } }])) }] } as never
    const x = await importSheet('a.xlsx', (await exportXlsx(t)).data, 'de')
    assert.deepEqual(Object.values(x.table.sheets[0].conds ?? {}).sort((a, b) => a.n - b.n).map(c => (c as { s?: Style }).s?.nf), codes)
    // Excel zeigt in Regeln, was der Code sagt, auch bei Nummer 14: mm-dd-yy wäre dort 12-15-26 statt 15.12.2026
    const xml = await styleXml((await exportXlsx(t)).data); assert.match(xml, /<numFmt numFmtId="14" formatCode="dd\/mm\/yyyy"\/>/); assert.doesNotMatch(xml, /mm-dd-yy/)
    const old = async (id: number, c: string) => (Object.values((await importSheet('a.xlsx', await file({ ids: [0], v: [5], dxfs: `<dxf><numFmt numFmtId="${id}" formatCode="${c}"/></dxf>`, after: '<conditionalFormatting sqref="A1"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>1</formula></cfRule></conditionalFormatting>' }), 'de')).table.sheets[0].conds ?? {})[0] as { s?: Style }).s?.nf
    assert.deepEqual(await Promise.all([old(14, 'mm-dd-yy'), old(19, 'dd/mm/yyyy'), old(15, 'd-mmm-yy'), old(2, '0.00')]), [{ k: 'date' }, { k: 'date' }, code('d\\-mmm\\-yy'), code('0.00')])
  })
  it('Uhrzeit: Nummern 20 und 21 zeigt Excel auf Deutsch mit führender Null, eigene Codes bleiben wörtlich', async () => {
    const at = async (lang: 'de' | 'en') => cellsOf(await importSheet('a.xlsx', await file({ ids: [20, 21], fmts: ['h:mm', 'hh:mm'], v: [0.3785, 0.3785, 0.3785, 0.3785] }), lang))
    const de = await at('de'), en = await at('en'), shown = (c: typeof de, l: 'de' | 'en') => [1, 2, 3, 4].map(i => show(c[`A${i}`].v as number, c[`A${i}`].s?.nf, l))
    assert.deepEqual(shown(de, 'de'), ['9:05', '09:05', '09:05', '09:05:02']); assert.deepEqual(shown(en, 'en'), ['9:05', '09:05', '9:05', '9:05:02'])
    // Als Nummer geschrieben, zeigte Excel auf Deutsch 09:05 statt 9:05
    const xml = await styleXml((await exportXlsx({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'S', cells: de }] })).data)
    for (const c of ['h:mm', 'hh:mm', 'hh:mm:ss']) assert.ok(xml.includes(`formatCode="${c}"`), c)
    assert.doesNotMatch(xml, /<xf numFmtId="2[01]"/)
  })
  it('Unbekannte Codes sind wie bisher vereinfacht und gemeldet; fremde Monatsnamen auch', async () => {
    const x = await importSheet('a.xlsx', await file({ fmts: ['[DBNum1]0/x', '[$-40C]mmmm'] }), 'de'); assert.deepEqual(kinds(x), ['numberFormat'])
    assert.equal(cellsOf(x).A1.s?.nf, undefined); assert.deepEqual(cellsOf(x).A2.s?.nf, code('[$-40C]mmmm'))
  })
  it('Fester Text „%“ und geschriebene Datumscodes bleiben, verschiedene Diagonalen sind gemeldet', async () => {
    const list = ['0"%"', '"@"', 'mm\\-dd\\-yy'], x = await importSheet('a.xlsx', await file({ fmts: list }), 'de'), o = await exportXlsx(x.table), y = await importSheet('b.xlsx', o.data, 'de'); assert.deepEqual(kinds(o), [])
    list.forEach((c, i) => { assert.deepEqual(cellsOf(x)[`A${i + 1}`].s?.nf, code(c)); assert.deepEqual(cellsOf(y)[`A${i + 1}`].s?.nf, code(c)) })
    cellsOf(x).A1.s = { dd: 4, du: 6 }; cellsOf(x).A2.s = { dd: 4, du: 4 }; assert.deepEqual((await exportXlsx(x.table)).notes.map(n => [n.k, n.n]), [['diagonals', 1]])
  })
  it('1904er Dateien: Datum verschoben, Uhrzeit nicht', async () => {
    const x = await importSheet('a.xlsx', await file({ fmts: ['dd/mm/yyyy', 'hh:mm'], v: [100, 0.5], from1904: true }), 'de'); assert.equal(cellsOf(x).A1.v, 1562); assert.equal(cellsOf(x).A2.v, 0.5)
  })
  it('Alle Linienarten mit Farbe, Diagonalen, Schrift und Ausrichtung', async () => {
    const fonts = '<font><u val="double"/><vertAlign val="superscript"/><sz val="11"/><name val="Calibri"/></font><font><u/><vertAlign val="subscript"/><sz val="11"/><name val="Calibri"/></font>'
    const borders = LINES.map(l => `<border><left/><right/><top style="${l.name}"><color rgb="FF00AA00"/></top><bottom style="${l.name}"><color auto="1"/></bottom><diagonal/></border>`).join('') + '<border diagonalUp="1" diagonalDown="1"><left/><right/><top/><bottom/><diagonal style="dashed"><color rgb="FFFF0000"/></diagonal></border><border><left/><right/><top/><bottom/><diagonal style="thin"/></border>'
    const xfs = [...LINES.map((_, i) => `<xf borderId="${i + 1}"/>`), `<xf borderId="${LINES.length + 1}" fontId="1"><alignment horizontal="justify"/></xf>`, `<xf borderId="${LINES.length + 2}" fontId="2"><alignment horizontal="distributed" indent="1"/></xf>`]
    const x = await importSheet('a.xlsx', await file({ fonts, borders, xfs }), 'de'), c = cellsOf(x), n = LINES.length
    LINES.forEach((l, i) => assert.deepEqual(c[`A${i + 1}`].s, { bt: l.n, btc: '#00AA00', bb: l.n }, l.name))
    assert.deepEqual(c[`A${n + 1}`].s, { u: true, ud: true, vp: 'sup', dd: 4, du: 4, dc: '#FF0000', al: 'justify' }); assert.deepEqual(c[`A${n + 2}`].s, { u: true, vp: 'sub', al: 'dist', ind: 1 })
    const y = cellsOf(await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de')); for (const k of Object.keys(c)) assert.deepEqual(y[k].s && { ...y[k].s, ff: undefined, fs: undefined }, { ...c[k].s, ff: undefined, fs: undefined }, k)
  })
  it('Bedingte Formatierung: Code, Linie und Farbe', async () => {
    const x = await importSheet('a.xlsx', await file({ fmts: ['0'], dxfs: '<dxfs><dxf><numFmt numFmtId="170" formatCode="0.0&quot; x&quot;"/><border><left style="dotted"><color rgb="FF0000FF"/></left></border></dxf></dxfs>', after: '<conditionalFormatting sqref="A1"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>1</formula></cfRule></conditionalFormatting>' }), 'de')
    const s = (t: Table) => Object.values(t.sheets[0].conds!)[0].s; assert.deepEqual(s(x.table), { nf: code('0.0" x"'), bl: 5, blc: '#0000FF' })
    assert.deepEqual(s((await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de')).table), s(x.table))
  })
  it('Ohne den Schalter bleibt alles wie bisher', async () => {
    cellFormats.on = false
    try {
      const x = await importSheet('a.xlsx', await file({ fmts: ['hh:mm', '0.0E+00', '#,##0.00;[Red]-#,##0.00'], borders: '<border><top style="medium"><color rgb="FFFF0000"/></top></border>' }), 'de')
      assert.deepEqual(kinds(x), ['numberFormat', 'time']); assert.equal(cellsOf(x).A1.s?.nf, undefined); assert.deepEqual(cellsOf(x).A3.s?.nf, { k: 'num', d: 2 })
      const y = await importSheet('a.xlsx', await file({ xfs: ['<xf borderId="1"/>'], borders: '<border><top style="medium"><color rgb="FFFF0000"/></top></border>' }), 'de'); assert.deepEqual(cellsOf(y).A1.s, { bt: 2 }); assert.match(await styleXml((await exportXlsx(y.table)).data), /top style="medium"/)
    } finally { cellFormats.on = true }
  })
})

describe('Zellen formatieren: OpenDocument', () => {
  before(() => { cellFormats.on = true }); after(() => { cellFormats.on = false })
  const sheet = (styles: Style[], v = 1234.5): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'S', cells: Object.fromEntries(styles.map((s, i) => [`A${i + 1}`, { v, s }])) }] })
  it('Zahlen, Datum, Uhrzeit, Bruch und Abschnitte sehen danach gleich aus', async () => {
    const list = ['0', '0.00', '#,##0.00;[Red]-#,##0.00', '0;-0;"null"', '[>=1000]0.0;0', '#,##0.00 "kg"', '#,##0.00 [$€-407];[Red]-#,##0.00 [$€-407]', 'hh:mm', '[h]:mm:ss', 'mm:ss.0', 'dd/mm/yyyy hh:mm', 'd\\. mmmm yyyy', 'dddd, dd/mm/yy', 'h:mm AM/PM', '# ?/?', '# ??/16', '0.00E+00', '0.0%;[Red]-0.0%', '#,##0,', '0.0##', '00000', '0;-0;;@']
    const t = sheet(list.map(c => ({ nf: code(c) }))), o = await exportOds(t); assert.deepEqual(kinds(o), [])
    const y = await importSheet('b.ods', o.data, 'de'), c = cellsOf(y); assert.deepEqual(kinds(y), [])
    list.forEach((x, i) => { const k = `A${i + 1}`; assert.ok(Math.abs((c[k].v as number) - 1234.5) < 1e-6, x); for (const v of [1234.5, 0.25, 0, 12]) assert.equal(show(v, c[k].s?.nf, 'de'), show(v, code(x), 'de'), `${x} → ${JSON.stringify(c[k].s?.nf)}`) })
    for (const i of [2, 6, 17]) assert.equal(show(-1.5, c[`A${i + 1}`].s?.nf, 'de'), show(-1.5, code(list[i]), 'de'), list[i])
    const z = await importSheet('c.ods', (await exportOds(y.table)).data, 'de'); assert.deepEqual(cellsOf(z), c)
  })
  it('Schrägstriche, geschriebene und eingebaute Datumscodes, fester Text und „Verteilt“ bleiben', async () => {
    const list = ['dd\\/mm\\/yyyy', 'mm\\/dd\\/yyyy', 'mm\\-dd\\-yy', 'd-mmm-yy', 'd-mmm', 'd\\-mmm', '0"%"', '0 °C', 'dd/mm/yy']
    for (const lang of ['de', 'en'] as const) {
      const t = { ...sheet([...list.map(c => ({ nf: code(c) })), { al: 'dist' }, { al: 'justify' }]), lang }, o = await exportOds(t), c = cellsOf(await importSheet('b.ods', o.data, lang)); assert.deepEqual(kinds(o), [])
      list.forEach((x, i) => assert.equal(show(46371, c[`A${i + 1}`].s?.nf, lang), show(46371, code(x), lang), `${lang} ${x} → ${JSON.stringify(c[`A${i + 1}`].s?.nf)}`))
      assert.equal(c[`A${list.length + 1}`].s?.al, 'dist'); assert.equal(c[`A${list.length + 2}`].s?.al, 'justify')
    }
  })
  it('Was .ods nicht ausdrücken kann, ist gemeldet', async () => { for (const c of ['0;@', '000-000', '??0', '[$-F800]d']) assert.deepEqual(kinds(await exportOds(sheet([{ nf: code(c) }]))), ['numberFormat'], c) })
  it('Linien mit Farbe, Diagonalen, Blocksatz, doppelt unterstrichen, hochgestellt', async () => {
    const list: Style[] = [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => ({ bt: n as 1, btc: '#00AA00', bl: n as 1 })), { dd: 1, du: 1, dc: '#FF0000', al: 'justify' }, { u: true, ud: true, vp: 'sup' }, { vp: 'sub' }]
    const c = cellsOf(await importSheet('b.ods', (await exportOds(sheet(list))).data, 'de')); list.forEach((s, i) => assert.deepEqual(c[`A${i + 1}`].s, s))
  })
})
// [/feature:cellformat]
