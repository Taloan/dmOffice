import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dateSerial, isError } from '../src/office/formula.ts'
import { compute, type Style, type Table } from '../src/office/table.ts'
import { hiddenRows } from '../src/office/rows.ts'
import { exportCsv, exportXlsx, importSheet, type Imported, noteText, type SheetError } from '../src/office/xlsx/index.ts'
import { readCode, writeFormat } from '../src/office/xlsx/format.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { nameBook, readFormula, type Target, writeFormula } from '../src/office/xlsx/formulas.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const utf = new TextEncoder(), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (...l: [string, string, string?][]) => `<Relationships xmlns="x">${l.map(([t, to, mode], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
interface Parts { sheets?: string[]; names?: string[]; pr?: string; strings?: string; styles?: string; extra?: [string, string][] }
/** Kleine Excel-Datei von Hand */
const file = ({ sheets = [], names = sheets.map((_, i) => `S${i + 1}`), pr = '', strings, styles, extra = [] }: Parts) => {
  const more: [string, string, string?][] = [...(strings ? [['sharedStrings', 'sharedStrings.xml'] as [string, string]] : []), ...(styles ? [['styles', 'styles.xml'] as [string, string]] : [])]
  return makeZip([
    ['_rels/.rels', rels(['officeDocument', 'xl/workbook.xml'])],
    ['xl/workbook.xml', `<workbook xmlns:r="${R}">${pr}<sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels(...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`] as [string, string]), ...more)],
    ...sheets.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x.startsWith('<') && x.includes('<worksheet') ? x : `<worksheet><sheetData>${x}</sheetData></worksheet>`] as [string, string]),
    ...(strings ? [['xl/sharedStrings.xml', strings] as [string, string]] : []), ...(styles ? [['xl/styles.xml', styles] as [string, string]] : []), ...extra,
  ])
}
const open = async (p: Parts) => importSheet('a.xlsx', await file(p), 'de')
const cell = (x: Imported, k: string, n = 0) => x.table.sheets[n].cells[k]
const kinds = (x: { notes: { k: string }[] }) => x.notes.map(n => n.k)
const fails = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: SheetError) => e.code === code)
const flat = (t: Table) => JSON.parse(JSON.stringify(t.sheets.map(s => ({ name: s.name, cols: s.cols ?? {}, cells: Object.fromEntries(Object.entries(s.cells).sort()) }))))

describe('Excel: Rundlauf', () => {
  const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [
    { id: 'a', name: 'Übersicht & Co', cols: { 0: 180, 2: 60 }, cells: {
      A1: { v: 'Posten <1> & "Rest"', s: { b: true, i: true, u: true, st: true, ff: 'Georgia', fs: 14, c: '#B91C1C', bg: '#FEF3C7', al: 'center', va: 'middle', wrap: true, bt: 1, br: 2, bb: 1, bl: 2 } },
      A2: { v: ' Leerzeichen\nund Umbruch ' }, A3: { v: '007' }, A4: { v: true }, A5: { v: '_x0041_ bleibt' },
      B1: { v: 1234.5, s: { nf: { k: 'cur', cur: 'EUR' } } }, B2: { v: 0.19, s: { nf: { k: 'pct', d: 1 } } }, B3: { v: dateSerial(2026, 12, 15), s: { nf: { k: 'date' } } }, B4: { v: 1e-7 }, B5: { v: 12.5, s: { nf: { k: 'num', d: 3 } } }, B6: { v: 5, s: { nf: { k: 'cur', cur: 'CHF', d: 0 } } },
      C1: { f: 'SUM(B1:B2)*$B$2' }, C2: { f: "'Zweites Blatt'!A1&\"IFS(\"" }, C3: { f: 'IFS(B1>1,"groß",TRUE,"klein")' }, C4: { f: '1/0' }, C5: { f: 'B1>3' }, C6: { f: 'XLOOKUP(B2,B1:B5,A1:A5)' },
      D9: { s: { bg: '#000000' } },
    } },
    { id: 'b', name: 'Zweites Blatt', cells: { A1: { v: 'x' } } },
  ] }
  it('Werte, Formeln, Aussehen, Breiten und Blätter bleiben', async () => {
    const before = JSON.stringify(t), out = await exportXlsx(t), back = await importSheet('a.xlsx', out.data, 'de')
    assert.deepEqual(out.notes, []); assert.deepEqual(back.notes, [])
    assert.deepEqual(flat(back.table), flat(t)); assert.equal(back.table.lang, 'de')
    assert.equal(JSON.stringify(t), before)
  })
  it('berechnete Werte stehen in der Datei, neue Funktionen mit Vorsatz, keine Verknüpfungen', async () => {
    const x: Table = { ...t, sheets: [{ ...t.sheets[0], cells: { ...t.sheets[0].cells, E1: { v: 3, l: { geheim: 'Quelle' } } as never } }, t.sheets[1]] }
    const z = openZip((await exportXlsx(x)).data, LIMITS), s = new TextDecoder().decode((await z.read('xl/worksheets/sheet1.xml'))!)
    assert.match(s, /<c r="C3" t="str"><f>_xlfn\.IFS\(/); assert.match(s, /<v>groß<\/v>/); assert.match(s, /<c r="C4" t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v>/); assert.match(s, /&amp;"IFS\("/)
    for (const n of z.names) assert.doesNotMatch(new TextDecoder().decode((await z.read(n))!), /Quelle|geheim/)
    assert.ok(!z.names.some(n => n.startsWith('docprops')))
  })
  it('Blattnamen, die Excel ablehnt, samt Formeln', async () => {
    const long = 'Ein sehr langer Name für ein Tabellenblatt', a: Table = { format: 'dmtable', version: 1, sheets: [
      { id: '1', name: 'A/B', cells: { A1: { f: `'${long}'!A1+A_B!A1` } } }, { id: '2', name: 'A_B', cells: { A1: { v: 5 } } }, { id: '3', name: long, cells: { A1: { v: 2 } } } ] }
    const out = await exportXlsx(a), back = await importSheet('a.xlsx', out.data, 'de')
    assert.deepEqual(kinds(out), ['sheetName']); assert.ok(back.table.sheets.every(s => s.name.length <= 31)); assert.equal(new Set(back.table.sheets.map(s => s.name)).size, 3)
    assert.equal(compute(back.table)[back.table.sheets[0].id].get('A1'), 7)
  })
  it('unfertige Formeln, Kreisbezug und überlange Texte machen die Datei nicht unlesbar', async () => {
    const out = await exportXlsx({ format: 'dmtable', version: 1, sheets: [{ id: '1', name: 'S', cells: { A1: { f: '1+' }, A2: { f: 'A2+1' }, A3: { v: 'x'.repeat(40000) }, A4: { f: 'Weg!A1' } } }] })
    assert.deepEqual(kinds(out).sort(), ['exportFormula', 'longText'])
    const back = await importSheet('a.xlsx', out.data, 'de')
    assert.equal(cell(back, 'A1').v, '=1+'); assert.equal((cell(back, 'A3').v as string).length, 32767); assert.equal(cell(back, 'A4').v ?? null, '=Weg!A1')
  })
  it('Textrichtung, Einzug und verkleinerte Schrift hin und zurück', async () => {
    const x: Table = { format: 'dmtable', version: 1, sheets: [{ id: '1', name: 'S', rows: { 0: 110 }, cells: { A1: { v: 'Newsletter\nerhalten', s: { rot: 90, wrap: true, al: 'center', va: 'middle' } }, B1: { v: 'b', s: { rot: -45 } }, C1: { v: 'c', s: { rot: 255, al: 'center' } }, D1: { v: 'd', s: { al: 'left', ind: 3 } }, E1: { v: 'e', s: { fit: true } }, F1: { v: 'f', s: { rot: -90 } } } }] }
    const out = await exportXlsx(x), back = await importSheet('a.xlsx', out.data, 'de'), styles = new TextDecoder().decode((await openZip(out.data, LIMITS).read('xl/styles.xml'))!)
    assert.deepEqual(out.notes, []); assert.deepEqual(back.notes, []); assert.deepEqual(back.table.sheets[0].cells, x.sheets[0].cells)
    for (const n of ['90', '135', '255', '180']) assert.match(styles, new RegExp(`textRotation="${n}"`))
  })
  it('Zahlenformate hin und zurück', () => {
    for (const nf of [{ k: 'num', d: 2 }, { k: 'num', d: 0 }, { k: 'pct', d: 0 }, { k: 'pct', d: 2 }, { k: 'cur', cur: 'EUR' }, { k: 'cur', cur: 'USD', d: 0 }, { k: 'cur', cur: 'GBP' }, { k: 'cur', cur: 'CHF' }] as Style['nf'][])
      assert.deepEqual(readCode(writeFormat(nf) as string), { nf }, JSON.stringify(nf))
  })
})

describe('Excel: Lesen', () => {
  it('gemeinsame Texte, Formatierung in der Zelle, Lautschrift, Werte direkt', async () => {
    const x = await open({ strings: '<sst><si><t>a &amp; b</t></si><si><r><rPr><b/></rPr><t>fett </t></r><r><t>normal</t></r><rPh><t>LAUT</t></rPh></si></sst>', sheets: ['<row r="1"><c r="A1" t="s"><v>0</v></c><c t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>direkt</t></is></c><c r="E1" t="b"><v>1</v></c><c r="F1" t="e"><v>#N/A</v></c></row><row><c><v>2</v></c></row>'] })
    assert.equal(cell(x, 'A1').v, 'a & b'); assert.equal(cell(x, 'B1').v, 'fett normal'); assert.equal(cell(x, 'D1').v, 'direkt'); assert.equal(cell(x, 'E1').v, true); assert.equal(cell(x, 'F1').v, '#N/A'); assert.equal(cell(x, 'A2').v, 2)
// [feature:xlsxkeep]
    assert.deepEqual(kinds(x), ['phonetic']); assert.deepEqual(cell(x, 'B1').rt, [{ t: 'fett ', b: true }, { t: 'normal' }])
// [feature:xlsxkeep:else]
//     assert.deepEqual(kinds(x), ['rich'])
// [/feature:xlsxkeep]
  })
  it('gemeinsame Formeln wandern mit, feste Bezüge bleiben', async () => {
    const x = await open({ sheets: ['<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1*$A$1</f><v>4</v></c></row><row r="2"><c r="A2"><v>3</v></c><c r="B2"><f t="shared" si="0"/><v>6</v></c></row>'] })
    assert.equal(cell(x, 'B2').f, 'A2*$A$1'); assert.deepEqual(x.notes, [])
  })
  it('was sich nicht berechnen lässt, behält den letzten Wert', async () => {
    const x = await open({ sheets: ['<row r="1"><c r="A1"><f>CUBEVALUE("x")</f><v>7</v></c><c r="B1"><f>[1]Blatt!A1</f><v>8</v></c><c r="C1"><f>Umsatz*2</f><v>9</v></c><c r="D1"><f t="array" ref="D1">SUM(A1:A2*B1:B2)</f><v>10</v></c><c r="E1"><f>CUBEVALUE("y")</f></c><c r="F1"><f>A1+1</f><v>8</v></c><c r="G1"><f>1+1</f><v>3</v></c><c r="H1"><f>G1*2</f><v>6</v></c></row>'] })
    assert.deepEqual(['A1', 'B1', 'C1', 'D1', 'E1', 'G1'].map(k => cell(x, k).v), [7, 8, 9, 10, '=CUBEVALUE("y")', 3])
    assert.equal(cell(x, 'F1').f, 'A1+1'); assert.equal(cell(x, 'H1').f, 'G1*2')
    assert.deepEqual(x.notes.map(n => [n.k, n.n, n.why?.k, n.why?.s, n.cells]), [['formula', 1, 'fn', 'CUBEVALUE', ['S1!A1']], ['formula', 1, 'name', 'Umsatz', ['S1!C1']], ['differs', 2, undefined, undefined, ['S1!D1', 'S1!G1']], ['formulaText', 1, 'fn', 'CUBEVALUE', ['S1!E1']], ['external', 1, 'file', '', ['S1!B1']]])
    assert.deepEqual(x.notes[2].f, ['{SUM(A1:A2*B1:B2)}', '1+1']); assert.deepEqual(['A1', 'B1', 'D1'].map(k => cell(x, k).x), ['CUBEVALUE("x")', '[1]Blatt!A1', '{SUM(A1:A2*B1:B2)}'])
    for (const n of x.notes) { assert.ok(noteText(n, 'de')); assert.ok(noteText(n, 'en')) }
  })
  it('Formeln mit Datum von heute bleiben Formeln', async () => {
    const x = await open({ sheets: ['<row r="1"><c r="A1"><f>TODAY()</f><v>40000</v></c><c r="B1"><f>A1+1</f><v>40001</v></c></row>'] })
    assert.equal(cell(x, 'A1').f, 'TODAY()'); assert.equal(cell(x, 'B1').f, 'A1+1'); assert.deepEqual(x.notes, [])
  })
  it('Datum 1900 und 1904', async () => {
    const styles = '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>', day = dateSerial(2026, 12, 15)
    assert.deepEqual(cell(await open({ styles, sheets: [`<row r="1"><c r="A1" s="1"><v>${day}</v></c></row>`] }), 'A1'), { v: day, s: { nf: { k: 'date' } } })
    assert.equal(cell(await open({ styles, pr: '<workbookPr date1904="1"/>', sheets: [`<row r="1"><c r="A1" s="1"><v>${day - 1462}</v></c></row>`] }), 'A1').v, day)
  })
  it('ein leerer Mappenschutz ist keiner, ein echter wird als Mappenschutz gemeldet', async () => {
    const sheets = ['<row r="1"><c r="A1"><v>1</v></c></row>']
    const check = async () => {
      for (const pr of ['<workbookProtection/>', '<workbookProtection xmlns:x="urn:x"/>']) assert.deepEqual((await open({ pr, sheets })).notes, [], pr)
    }
    const locked = async () => assert.deepEqual(kinds(await open({ pr: '<workbookProtection lockStructure="1"/>', sheets })), ['bookProtection'])
    await check(); await locked()
  })
  it('was fehlt, steht in der Liste', async () => {
    const x = await open({ pr: '<workbookProtection lockStructure="1"/>', sheets: [`<worksheet xmlns:r="${R}"><sheetViews><sheetView><pane ySplit="1" state="frozen"/></sheetView></sheetViews><sheetData><row r="1" hidden="1"><c r="A1"><v>1</v></c></row><row r="200000"><c r="A200000"><v>1</v></c></row></sheetData><autoFilter ref="A1:B2"/><mergeCells><mergeCell ref="A1:B1"/></mergeCells><conditionalFormatting sqref="A1"><cfRule/></conditionalFormatting><dataValidations><dataValidation type="custom" sqref="A1"><formula1>CONVERT(1,2,3)</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A1"/></hyperlinks></worksheet>`],
      extra: [['xl/worksheets/_rels/sheet1.xml.rels', rels(['drawing', '../drawings/d.xml'], ['comments', '../c.xml'], ['hyperlink', 'http://127.0.0.1:9/x', 'External'])], ['xl/drawings/d.xml', '<xdr:wsDr><xdr:pic><a/></xdr:pic><xdr:graphicFrame><a/></xdr:graphicFrame></xdr:wsDr>'], ['xl/c.xml', '<comments><commentList><comment ref="A1"/><comment ref="A2"/></commentList></comments>'], ['xl/vbaProject.bin', 'x']] })
    assert.deepEqual(kinds(x), ['outside', 'condition', 'validation', 'links', 'images', 'charts', 'bookProtection', 'macros'])
    const s = x.table.sheets[0]
    assert.deepEqual([s.freeze, s.merges, s.filter], [{ r: 1, c: 0 }, { A1: [1, 2] }, { r: 0, r2: 1, c1: 0, c2: 1 }])
    assert.deepEqual([s.hidden, Object.keys(s.comments!)], [{ row: [[0, 0]] }, ['A1', 'A2']])
  })
  it('Formeln übersetzen', () => {
    const book = nameBook([], new Map(), ['S', 'Blatt 2'], () => '').book, read = (f: string) => readFormula(f, book, { sheet: 0, row: 0, col: 0 })
    assert.deepEqual(read('_xlfn.IFNA(STDEV.S(A1:A3),"_xlfn.")'), { f: 'IFNA(STDEV.S(A1:A3),"_xlfn.")' })
    assert.equal(read("'Blatt 2'!A1+1E+5").f, "'Blatt 2'!A1+1E+5"); assert.equal(read('Fehlt!A1').f, null); assert.equal(read('Tabelle1[Betrag]').f, null); assert.equal(read('_xlfn.LET(_xlpm.x,1,_xlpm.x)').f, 'LET(x,1,x)')
    const t: Target = { sheet: () => true, name: () => null, table: () => null, column: () => null, cells: () => null }
    assert.deepEqual(writeFormula('IFNA("IFNA(",1)', t), { f: '_xlfn.IFNA("IFNA(",1)', array: false }); assert.equal(writeFormula('SUM(', t), null); assert.equal(writeFormula('LET(x,1,x+1)', t)!.f, '_xlfn.LET(_xlpm.x,1,_xlpm.x+1)')
  })
})

describe('Excel: kaputte und bösartige Dateien', () => {
  it('kein Zip, abgeschnitten, veränderter Inhalt, ohne Arbeitsmappe', async () => {
    const good = await file({ sheets: ['<row r="1"><c r="A1"><v>1</v></c></row>'] })
    await fails(importSheet('a.xlsx', utf.encode('Hallo'), 'de'), 'broken'); await fails(importSheet('a.xlsx', new Uint8Array(0), 'de'), 'broken')
    for (const n of [1, 30, 200, good.length - 30]) await fails(importSheet('a.xlsx', good.slice(0, good.length - n), 'de'), 'broken')
    const bad = good.slice(); bad[70] ^= 255; await fails(importSheet('a.xlsx', bad, 'de'), 'broken')
    await fails(makeZip([['a.txt', 'x']]).then(d => importSheet('a.xlsx', d, 'de')), 'broken')
  })
  it('Passwort, altes Format, andere Programme', async () => {
    const cfb = new Uint8Array(600); cfb.set([0xD0, 0xCF, 0x11, 0xE0])
    await fails(importSheet('a.xls', cfb, 'de'), 'oldFormat')
    cfb.set([...'EncryptedPackage'].flatMap(c => [c.charCodeAt(0), 0]), 100); await fails(importSheet('a.xlsx', cfb, 'de'), 'password')
    await fails(makeZip([['mimetype', 'application/vnd.sun.xml.calc'], ['content.xml', '<a/>']]).then(d => importSheet('a.sxc', d, 'de')), 'oldFormat')
  })
  it('keine Entitäten', async () => {
    await fails(open({ sheets: ['<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><worksheet><sheetData><row r="1"><c r="A1" t="str"><v>&e;</v></c></row></sheetData></worksheet>'.replace(/^/, '<?xml version="1.0"?>')] }), 'broken')
  })
  it('Obergrenzen für entpackte Größe, Einträge, Zellen und Text', async () => {
    const big = await file({ sheets: [`<row r="1"><c r="A1" t="str"><v>${'x'.repeat(2e6)}</v></c></row>`] })
    assert.ok(big.length < 10000); await fails(importSheet('a.xlsx', big, 'de', { ...LIMITS, unpacked: 1e6 }), 'tooBig')
    // Falsche Größenangabe: mehr Inhalt als angekündigt
    const lie = big.slice(), v = new DataView(lie.buffer); for (let i = 0; i < lie.length - 46; i++) if (v.getUint32(i, true) === 0x02014b50 && v.getUint32(i + 24, true) > 1e6) v.setUint32(i + 24, 100, true)
    await fails(importSheet('a.xlsx', lie, 'de'), 'broken')
    await fails(importSheet('a.xlsx', big, 'de', { ...LIMITS, entries: 2 }), 'tooBig'); await fails(importSheet('a.xlsx', big, 'de', { ...LIMITS, file: 10 }), 'tooBig')
    const many = await file({ strings: `<sst><si><t>${'y'.repeat(30000)}</t></si></sst>`, sheets: ['<row r="1">' + '<c t="s"><v>0</v></c>'.repeat(100) + '</row>'] })
    await fails(importSheet('a.xlsx', many, 'de', { ...LIMITS, cells: 99 }), 'tooBig'); await fails(importSheet('a.xlsx', many, 'de', { ...LIMITS, unpacked: 1e6 }), 'tooBig')
  })
})

describe('CSV', () => {
  const csv = (s: string | Uint8Array, lang: 'de' | 'en' = 'de') => importSheet('Konto.csv', typeof s === 'string' ? utf.encode(s) : s, lang)
  it('Trennzeichen, Zahlensprache, Anführungszeichen', async () => {
    const x = await csv('Datum;Betrag;Text\r\n15.12.2026;-1.234,50;"a;b\n""c"""\r\n')
    assert.equal(x.table.sheets[0].name, 'Konto'); assert.equal(cell(x, 'A2').v, dateSerial(2026, 12, 15)); assert.equal(cell(x, 'B2').v, -1234.5); assert.equal(cell(x, 'C2').v, 'a;b\n"c"')
    const y = await csv('a,b\n1.5,"1,234.25"\n'); assert.equal(cell(y, 'A2').v, 1.5); assert.equal(cell(y, 'B2').v, 1234.25)
    assert.equal(cell(await csv('a\tb\n1\t2'), 'B2').v, 2); assert.equal(cell(await csv('sep=|\na|b,c;d'), 'B1').v, 'b,c;d')
    assert.equal(cell(await csv('a;b\n1,5;2,5\n3,5;4,5'), 'B3').v, 4.5)
  })
  it('Zeichensatz', async () => {
    assert.equal(cell(await csv(new Uint8Array([0x4D, 0xFC, 0x6C, 0x6C, 0x3B, 0x80])), 'A1').v, 'Müll')
    assert.equal(cell(await csv(new Uint8Array([0xFF, 0xFE, 0xE4, 0, 0x3B, 0, 0x31, 0])), 'A1').v, 'ä'); assert.equal(cell(await csv('﻿ä;1'), 'A1').v, 'ä')
  })
  it('Nummern mit führender Null und lange Nummern bleiben Text, Formeln werden nicht ausgeführt', async () => {
    const x = await csv('01067;123456789012345678;=1+1;4006381333931')
    assert.deepEqual(['A1', 'B1', 'C1', 'D1'].map(k => cell(x, k).v), ['01067', '123456789012345678', '=1+1', '4006381333931']); assert.equal(cell(x, 'C1').f, undefined)
  })
  it('Schreiben: Sprache, Schutz vor Formeln, Rundlauf', async () => {
    const t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S', cells: { A1: { v: '=HYPERLINK("x")' }, B1: { v: -5.5 }, C1: { v: '+49 170 1234' }, D1: { v: '@SUM(A1)' }, A3: { f: 'B1*2' }, B3: { v: 'a;b' }, C3: { f: '1/0' }, D3: { v: '-2+3' } } }] }
    const de = new TextDecoder('utf-8', { ignoreBOM: true }).decode(exportCsv(t, 's', 'de'))
    assert.equal(de, '﻿"\'=HYPERLINK(""x"")";-5,5;+49 170 1234;\'@SUM(A1)\r\n\r\n-11;"a;b";#DIV/0!;\'-2+3\r\n')
    assert.match(new TextDecoder().decode(exportCsv(t, 's', 'en')), /,-5\.5,/)
    const back = await csv(exportCsv(t, 's', 'de')); assert.equal(cell(back, 'A1').v, '=HYPERLINK("x")'); assert.equal(cell(back, 'D3').v, '-2+3'); assert.equal(cell(back, 'C1').v, '+49 170 1234'); assert.equal(cell(back, 'A3').v, -11)
    assert.ok(!isError(cell(back, 'B1').v as never))
  })
})

describe('Excel: Aufbau des Blatts', () => {
  const back = async (s: Partial<Table['sheets'][0]>) => {
    const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: "Lager's Liste", cells: {}, ...s }] }, out = await exportXlsx(t), x = await importSheet('a.xlsx', out.data, 'de')
    const { id: _, ...sheet } = x.table.sheets[0]
    return { t, out, x, sheet, xml: new TextDecoder().decode((await openZip(out.data, LIMITS).read('xl/worksheets/sheet1.xml'))!) }
  }
  const list = (col: string, v: (string | number | null)[], s?: Style) => Object.fromEntries(v.flatMap((x, i) => x == null ? [] : [[`${col}${i + 1}`, { v: x, ...(s && i ? { s } : {}) }]]))
  const only = (p: string, rows: string, after: string) => open({ sheets: [`<worksheet>${p}<sheetData>${rows}</sheetData>${after}</worksheet>`] })
  const row = (r: number, v: (string | number)[], a = '') => `<row r="${r}"${a}>${v.map((x, i) => typeof x === 'number' ? `<c r="${'ABC'[i]}${r}"><v>${x}</v></c>` : `<c r="${'ABC'[i]}${r}" t="inlineStr"><is><t>${x}</t></is></c>`).join('')}</row>`

  it('Höhen, Fixierung und verbundene Zellen bleiben', async () => {
    const s = { cells: { A1: { v: 'Titel' }, B7: { v: 1 } }, rows: { 0: 40, 4: 13, 11: 99 }, freeze: { r: 2, c: 1 }, merges: { A1: [1, 3], B7: [2, 2] } as Record<string, [number, number]> }
    const { sheet, out, x, xml } = await back(s)
    assert.deepEqual([sheet.rows, sheet.freeze, sheet.merges], [s.rows, s.freeze, s.merges]); assert.deepEqual([out.notes, x.notes], [[], []])
    assert.match(xml, /<pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"\/>/)
    for (const f of [{ r: 3, c: 0 }, { r: 0, c: 2 }]) assert.deepEqual((await back({ ...s, freeze: f })).sheet.freeze, f)
    const none = (await back({ cells: { A1: { v: 1 } } })).sheet
    assert.deepEqual(Object.keys(none).sort(), ['cells', 'name'])
  })
  it('Filter mit ausgeblendeten Werten bleibt, auch über zwei Spalten, mit Datum und leeren Zellen', async () => {
    const cells = { ...list('A', ['Ort', 'Keller', 'Dach', 'Keller', null, 'Dach']), ...list('B', ['Tag', 46000, 46001, 46002, 46003, 46002], { nf: { k: 'date' } }), ...list('C', ['Preis', 1.5, 2, 3, 4, 5], { nf: { k: 'cur', cur: 'EUR' } }), E1: { f: 'SUBTOTAL(9,C2:C6)' } }
    for (const hide of [{ 0: ['sDach'] }, { 0: ['', 'sDach'] }, { 0: ['sDach'], 1: ['n46002'] }, { 1: ['n46000', 'n46003'] }, { 2: ['n1.5'] }] as Record<string, string[]>[]) {
      const { t, sheet, x, xml } = await back({ cells, filter: { r: 0, r2: 5, c1: 0, c2: 2, hide } }), got = x.table.sheets[0].filter!
      assert.deepEqual(Object.fromEntries(Object.entries(got.hide!).map(([k, v]) => [k, [...v].sort()])), hide, JSON.stringify(hide)); assert.deepEqual(x.notes, [])
      assert.deepEqual(hiddenRows(x.table, compute(x.table))[x.table.sheets[0].id], hiddenRows(t, compute(t)).a)
      assert.equal(sheet.cells.E1.f, 'SUBTOTAL(9,C2:C6)'); assert.match(xml, /<row r="\d" hidden="1"/)
    }
    const plain = await back({ cells, filter: { r: 0, r2: 5, c1: 0, c2: 2 } })
    assert.deepEqual(plain.sheet.filter, { r: 0, r2: 5, c1: 0, c2: 2 }); assert.doesNotMatch(plain.xml, /hidden=|filterColumn/)
  })
  it('Filter: der 29.02.1900 steht als dieser Tag da, Tag 0 als Text (day="0" öffnet Excel nicht)', async () => {
    const cells = list('A', ['Tag', 0, 59, 60, 61], { nf: { k: 'date' } }), at = async (...off: number[]) => back({ cells, filter: { r: 0, r2: 4, c1: 0, c2: 0, hide: { 0: off.map(n => 'n' + n) } } })
    const a = await at(59, 61)
    assert.match(a.xml, /<filters><filter val="00\.01\.1900"\/><dateGroupItem year="1900" month="2" day="29" dateTimeGrouping="day"\/><\/filters>/); assert.deepEqual(a.sheet.filter!.hide, { 0: ['n59', 'n61'] }); assert.deepEqual(kinds(a.x), [])
    assert.match((await at(0, 60)).xml, /<filters><dateGroupItem year="1900" month="2" day="28" dateTimeGrouping="day"\/><dateGroupItem year="1900" month="3" day="1" dateTimeGrouping="day"\/><\/filters>/)
    // Beim Lesen entscheidet unter zwei Spalten die Liste der angekreuzten Tage
    const h = ' hidden="1"', tag = (r: number, v: number, z: number, x = '') => `<row r="${r}"${x}><c r="A${r}" s="1"><v>${v}</v></c><c r="B${r}"><v>${z}</v></c></row>`, two = await open({ sheets: ['<worksheet><sheetData>' + row(1, ['Tag', 'Zahl']) + tag(2, 60, 1) + tag(3, 60, 2, h) + tag(4, 59, 1, h) + '</sheetData><autoFilter ref="A1:B4"><filterColumn colId="0"><filters><dateGroupItem year="1900" month="2" day="29" dateTimeGrouping="day"/></filters></filterColumn><filterColumn colId="1"><filters><filter val="1"/></filters></filterColumn></autoFilter></worksheet>'], styles: '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>' })
    assert.deepEqual(two.table.sheets[0].filter!.hide, { 0: ['n59'], 1: ['n2'] })
  })
  it('Filterregel aus Excel wird zur Auswahl der Werte; Widersprüchliches zeigt alle Zeilen', async () => {
    const rule = '<autoFilter ref="A1:B4"><filterColumn colId="1"><customFilters><customFilter operator="greaterThan" val="5"/></customFilters></filterColumn></autoFilter>', h = ' hidden="1"'
    const a = await only('', row(1, ['Art', 'Zahl']) + row(2, ['x', 3], h) + row(3, ['y', 9]) + row(4, ['x', 4], h), rule)
    assert.deepEqual(a.table.sheets[0].filter!.hide, { 1: ['n3', 'n4'] }); assert.deepEqual(kinds(a), ['filterRule'])
    const b = await only('', row(1, ['Art', 'Zahl']) + row(2, ['x', 3], h) + row(3, ['y', 3]) + row(4, ['x', 4], h), rule)
    assert.deepEqual(b.table.sheets[0].filter, { r: 0, r2: 3, c1: 0, c2: 1 }); assert.deepEqual(kinds(b), ['filter'])
    const c = await only('', row(1, ['Art', 'Zahl']) + row(2, ['x', 3], h) + row(3, ['y', 3]), '<autoFilter ref="A1:B3"/>')
    assert.deepEqual([c.table.sheets[0].filter!.hide, kinds(c)], [undefined, []]); assert.deepEqual(c.table.sheets[0].hidden, { row: [[1, 1]] })
  })
  it('gerollte Fixierung, eigene Ansichten, berechnete Höhen und zu große Angaben', async () => {
    const a = await only('<sheetViews><sheetView topLeftCell="A4"><pane ySplit="2" topLeftCell="A20" state="frozen"/></sheetView></sheetViews>', row(1, [1], ' ht="30"') + row(2, [1], ' ht="30" customHeight="1"') + row(3, [1], ' ht="2" customHeight="1"'),
      '<customSheetViews><customSheetView><pane xSplit="3" state="frozen"/><autoFilter ref="A1:A3"/></customSheetView></customSheetViews><mergeCells><mergeCell ref="B2:C3"/><mergeCell ref="A5:A200000"/><mergeCell ref="Unsinn"/></mergeCells>')
    const s = a.table.sheets[0]
    // [feature:xlsxkeep]
    assert.deepEqual([s.freeze, s.rows, s.merges, s.filter], [{ r: 5, c: 0 }, { 1: 40, 2: 12 }, { B2: [2, 2] }, undefined]); assert.deepEqual(a.notes, [{ k: 'merged', n: 2, cells: ['S1!A5:A200000', 'S1!Unsinn'] }, { k: 'extras', n: 1, cells: ['S1'] }])
    // [feature:xlsxkeep:else]
    // assert.deepEqual([s.freeze, s.rows, s.merges, s.filter], [{ r: 5, c: 0 }, { 1: 40, 2: 12 }, { B2: [2, 2] }, undefined]); assert.deepEqual(a.notes, [{ k: 'merged', n: 2, cells: ['S1!A5:A200000', 'S1!Unsinn'] }])
    // [/feature:xlsxkeep]
    const b = await only('<sheetViews><sheetView><pane ySplit="500" state="frozen"/></sheetView></sheetViews>', row(1, [1]), '')
    assert.deepEqual([b.table.sheets[0].freeze, kinds(b)], [undefined, ['frozen']])
  })
  it('Filter eines Tabellenbereichs', async () => {
    const x = await open({ sheets: [row(1, ['Art', 'Zahl']) + row(2, ['x', 3], ' hidden="1"') + row(3, ['y', 9])], extra: [['xl/worksheets/_rels/sheet1.xml.rels', rels(['table', '../tables/table1.xml'])], ['xl/tables/table1.xml', '<table ref="A1:B3"><autoFilter ref="A1:B3"><filterColumn colId="0"><filters><filter val="y"/></filters></filterColumn></autoFilter></table>']] })
    assert.deepEqual(x.table.sheets[0].filter, { r: 0, r2: 2, c1: 0, c2: 1, hide: { 0: ['sx'] } }); assert.deepEqual(kinds(x), ['ranges'])
  })
})
