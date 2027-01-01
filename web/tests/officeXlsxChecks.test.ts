import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkAt, itemsOf, misfits } from '../src/office/checks.ts'
import { parseKey } from '../src/office/formula.ts'
import { compute, type Table } from '../src/office/table.ts'
import { exportXlsx, importSheet, type Imported } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rel = (l: [string, string][]) => `<Relationships xmlns="x">${l.map(([t, to], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"/>`).join('')}</Relationships>`
const col = (c: string, from: number, list: string[]) => list.map((v, i) => [c + (from + i), v] as const)
const rows = (cells: (readonly [string, string | number])[]) => {
  const by = new Map<number, string>()
  for (const [k, v] of cells) { const r = parseKey(k).row + 1; by.set(r, (by.get(r) ?? '') + (typeof v === 'number' ? `<c r="${k}"><v>${v}</v></c>` : `<c r="${k}" t="str"><v>${v}</v></c>`)) }
  return `<sheetData>${[...by].sort((a, b) => a[0] - b[0]).map(([r, x]) => `<row r="${r}">${x}</row>`).join('')}</sheetData>`
}
const STATUS = ['Offen', 'In Arbeit', 'Erledigt']
/** Hauptblatt „Kunden+Leads“ mit Regeln, zweites Blatt „Listen“ ab Zeile 4 */
const open = async (after: string, names = '', table = false): Promise<Imported> => importSheet('a.xlsx', await makeZip([
  ['_rels/.rels', rel([['officeDocument', 'xl/workbook.xml']])],
  ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="Kunden+Leads" sheetId="1" r:id="r1"/><sheet name="Listen" sheetId="2" r:id="r2"/></sheets><definedNames>${names}</definedNames></workbook>`],
  ['xl/_rels/workbook.xml.rels', rel([['worksheet', 'worksheets/sheet1.xml'], ['worksheet', 'worksheets/sheet2.xml']])],
  ['xl/worksheets/sheet1.xml', `<worksheet>${rows([['A1', 'Nr'], ['C1', 'Status'], ['C2', 'Offen'], ['C3', 'Unfug']])}${after}</worksheet>`],
  ['xl/worksheets/sheet2.xml', `<worksheet>${rows([['D3', 'Status'], ...col('D', 4, STATUS), ['E3', 'Stufe'], ['E4', 1], ['E5', 2]])}</worksheet>`],
  ...(table ? [['xl/worksheets/_rels/sheet2.xml.rels', rel([['table', '../tables/t.xml']])], ['xl/tables/t.xml', '<table displayName="Tabelle1" ref="D3:E6"><tableColumns><tableColumn name="Status"/><tableColumn name="Stufe"/></tableColumns></table>']] as [string, string][] : []),
]), 'de')
const dv = (a: string, f1: string, f2 = '') => `<dataValidation ${a}><formula1>${f1}</formula1>${f2 && `<formula2>${f2}</formula2>`}</dataValidation>`, plain = (x: string) => `<dataValidations>${x}</dataValidations>`
const list = (f: string) => plain(dv('type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="C2:C100"', f))
const items = (t: Table, k = 'C2') => { const p = parseKey(k), x = checkAt(t.sheets[0], p.row, p.col); return x && itemsOf(t, compute(t), t.sheets[0], x.rule, p).map(i => i.v) }
const kinds = (x: Imported) => x.notes.map(n => n.k)
const again = async (t: Table) => { const o = await exportXlsx(t); return { out: o, back: await importSheet('a.xlsx', o.data, 'de'), xml: new TextDecoder().decode((await openZip(o.data, LIMITS).read('xl/worksheets/sheet1.xml'))!) } }
const rules = (t: Table) => Object.values(t.sheets[0].checks ?? {}).map(x => JSON.parse(JSON.stringify(x)))

describe('Excel: Auswahllisten', () => {
  it('aus einem anderen Blatt in beiden Schreibweisen, leere Zellen am Ende fehlen', async () => {
    const x14 = '<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}"><x14:dataValidations count="1" xmlns:xm="y"><x14:dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1"><x14:formula1><xm:f>Listen!$D$4:$D$98</xm:f></x14:formula1><xm:sqref>C2:C100 F2:F100</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>'
    for (const s of [list('Listen!$D$4:$D$98'), x14]) {
      const x = await open(s); assert.deepEqual(kinds(x), []); assert.deepEqual(items(x.table), STATUS); assert.equal(items(x.table, 'D2'), null)
      assert.deepEqual(misfits(x.table, compute(x.table), x.table.sheets[0]), ['C3'])
      const r = await again(x.table); assert.deepEqual(r.back.notes, []); assert.deepEqual(rules(r.back.table), rules(x.table))
    }
    assert.deepEqual(items((await open(x14)).table, 'F9'), STATUS)
  })
  it('über Namen, Tabellenbereich, INDIREKT und mitwachsende Bereiche', async () => {
    const name = (f: string, a = '') => `<definedName name="Werte"${a}>${f}</definedName>`
    assert.deepEqual(items((await open(list('Werte'), name('Listen!$D$4:$D$98'))).table), STATUS)
    assert.deepEqual(items((await open(list('Werte'), name('Listen!$E$4:$E$9') + name('Listen!$D$4:$D$98', ' localSheetId="0"'))).table), STATUS)
    assert.deepEqual(items((await open(list('INDIRECT("Tabelle1[Status]")'), '', true)).table), STATUS)
    assert.deepEqual(items((await open(list('Werte'), name('Tabelle1[Stufe]'), true)).table), [1, 2])
    assert.deepEqual(items((await open(list('INDIRECT("Listen!D4:D6")'))).table), STATUS)
    const off = await open(list('OFFSET(Listen!$D$4,0,0,COUNTA(Listen!$D$4:$D$98),1)')); assert.deepEqual(items(off.table), STATUS); assert.deepEqual(kinds(off), ['validationFixed'])
  })
  it('feste Werte, auch mit Komma, Datum und vielen Einträgen', async () => {
    const x = await open(list('"Ja, Nein,3"')); assert.deepEqual(items(x.table), ['Ja', 'Nein', 3])
    const t: Table = { ...x.table, sheets: [{ ...x.table.sheets[0], checks: { lang1: { k: 'list', list: [{ v: 'Berg, Tal' }, { v: 46000, nf: { k: 'date' } }, ...Array.from({ length: 90 }, (_, i) => ({ v: `Eintrag ${i}` }))], on: [[1, 2, 9, 2]] } } }, x.table.sheets[1]] }
    const r = await again(t); assert.match(r.xml, /_dmOffice!\$A\$1:\$A\$92/); assert.deepEqual(r.back.notes, []); assert.equal(r.back.table.sheets.length, 2); assert.deepEqual(rules(r.back.table), rules(t))
  })
  it('fehlende Quellen und unlesbare Formeln mit Fundstelle', async () => {
    const x = await open(list('Listen!#REF!')); assert.deepEqual(x.notes, [{ k: 'validationGone', n: 1, cells: ['Kunden+Leads!C2:C100'] }])
    assert.deepEqual((await open(plain(dv('type="custom" sqref="$E$5 G7"', 'CONVERT(1,&quot;m&quot;,&quot;ft&quot;)')))).notes, [{ k: 'validation', n: 1, cells: ['Kunden+Leads!E5'] }])
  })
})

describe('Excel: Eingaberegeln', () => {
  it('Vergleiche, Texte und Verhalten bleiben bei Hin und Zurück', async () => {
    const x = await open(plain([
      dv('type="whole" operator="greaterThan" showErrorMessage="1" errorStyle="warning" errorTitle="Zu klein" error="Mindestens &#10;zwei" sqref="A2:A9"', '1'),
      dv('type="date" allowBlank="1" showInputMessage="1" promptTitle="Datum" prompt="Tag &amp; Monat" sqref="B2:B9"', '45000', '46000'),
      dv('type="custom" allowBlank="1" showErrorMessage="1" errorStyle="information" sqref="E5:E9 D3:D4"', 'COUNTIF($D$3:$E$9,D3)=1'),
      dv('type="textLength" operator="lessThanOrEqual" allowBlank="1" showErrorMessage="1" sqref="F:F"', '10'),
      '<dataValidation showInputMessage="1" prompt="Nur ein Hinweis" sqref="G2"/>', '<dataValidation sqref="H2"/>',
    ].join('')))
    assert.deepEqual(x.notes, []); const r = rules(x.table)
    assert.deepEqual(r.map(({ on: _, ...y }) => y), [
      { k: 'int', a: '1', op: '>', at: 'A2', full: true, bad: 'warn', msg: 'Mindestens \nzwei', msgTitle: 'Zu klein' },
      { k: 'date', a: '45000', b: '46000', op: 'between', at: 'B2', hint: 'Tag & Monat', hintTitle: 'Datum', bad: 'off' },
      { k: 'formula', a: 'COUNTIF($D$3:$E$9,D3)=1', at: 'D3', bad: 'info' }, { k: 'len', a: '10', op: '<=', at: 'F1' }, { k: 'any', hint: 'Nur ein Hinweis', bad: 'off' }])
    const y = await again(x.table); assert.deepEqual(y.out.notes, []); assert.match(y.xml, /sqref="F1:F1048576"/); assert.deepEqual(rules(y.back.table), r)
  })
  it('viele Teilbereiche und viele Regeln ohne langes Warten', async () => {
    const parts = Array.from({ length: 900 }, (_, i) => `C${2 + i * 2}`).join(' '), t0 = Date.now()
    const x = await open(plain(dv(`type="list" sqref="${parts}"`, '"a,b"') + Array.from({ length: 300 }, (_, i) => dv(`type="list" sqref="E${i + 1}"`, '"c,d"')).join('')))
    assert.equal(rules(x.table).length, 301); assert.ok(Date.now() - t0 < 15000, `${Date.now() - t0} ms`)
  })
  it('verträgt sich mit ausgeblendeten Blättern, Spalten und Kommentaren', async () => {
    const t = (await open(list('Listen!$D$4:$D$6'))).table, [main, lists] = t.sheets
    const long = Array.from({ length: 60 }, (_, i) => ({ v: `Auswahl Nummer ${i}` }))
    const full: Table = { ...t, sheets: [{ ...main, hidden: { col: [[1, 1]] }, comments: { C2: { id: 'k12345678', by: 'Anna', at: '2026-12-01T10:00:00.000Z', t: 'Bitte prüfen' } }, checks: { ...main.checks, r1234567: { k: 'list', list: long, on: [[1, 4, 9, 4]] } } } as Table['sheets'][0], { ...lists, state: 'hidden' }] }
    const out = await exportXlsx(full), z = openZip(out.data, LIMITS), xml = new TextDecoder().decode(await z.read('xl/worksheets/sheet1.xml')), book = new TextDecoder().decode(await z.read('xl/workbook.xml'))
    assert.ok(xml.indexOf('<dataValidations') > xml.indexOf('</sheetData>') && xml.indexOf('<dataValidations') < xml.indexOf('<legacyDrawing'))
    assert.equal(book.match(/state="hidden"/g)?.length, 2) // „Listen“ und das Hilfsblatt der langen Liste
    const back = (await importSheet('a.xlsx', out.data, 'de')).table
    assert.deepEqual(back.sheets.map(s => [s.name, s.state]), [['Kunden+Leads', undefined], ['Listen', 'hidden']])
    assert.deepEqual(items(back), STATUS)
    assert.deepEqual(items(back, 'E2'), long.map(x => x.v))
    assert.deepEqual(back.sheets[0].hidden, { col: [[1, 1]] })
    assert.equal(Object.keys(back.sheets[0].comments ?? {}).join(), 'C2')
  })
})
