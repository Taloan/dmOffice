// [feature:xlsxkeep]
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', utf = new TextEncoder(), LIMITS = { files: 500, bytes: 50_000_000, entry: 20_000_000 }
const rel = (...l: [string, string, string?][]) => `<Relationships xmlns="x">${l.map(([t, to, mode], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
/** Kleine Excel-Datei von Hand; extra: weitere Teile, wbExtra: Teile der Mappe nach den Blättern, sheetRels: Beziehungen des Blatts */
const file = (cells: string, o: { sst?: string; extra?: [string, string][]; wbExtra?: string; wbRels?: [string, string, string?][]; sheetRels?: [string, string][]; after?: string } = {}) => makeZip([
  ['_rels/.rels', rel(['officeDocument', 'xl/workbook.xml'])],
  ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="S1" sheetId="1" r:id="r1"/></sheets>${o.wbExtra ?? ''}</workbook>`],
  ['xl/_rels/workbook.xml.rels', rel(['worksheet', 'worksheets/sheet1.xml'], ...(o.wbRels ?? []), ...(o.sst ? [['sharedStrings', 'sharedStrings.xml'] as [string, string]] : []))],
  ['xl/worksheets/sheet1.xml', `<worksheet xmlns:r="${R}"><sheetData>${cells}</sheetData>${o.after ?? ''}</worksheet>`],
  ...(o.sheetRels ? [['xl/worksheets/_rels/sheet1.xml.rels', rel(...o.sheetRels.map(([t, to]) => [t, to] as [string, string]))] as [string, string]] : []),
  ...(o.sst ? [['xl/sharedStrings.xml', o.sst] as [string, string]] : []),
  ...(o.extra ?? []),
].map(([n, t]) => [n, utf.encode(t)] as [string, Uint8Array]) as never)
const open = async (b: Promise<Uint8Array>) => importSheet('a.xlsx', await b, 'de')
const parts = async (x: Awaited<ReturnType<typeof importSheet>>) => { const z = openZip((await exportXlsx(x.table)).data, LIMITS); return { z, xml: async (n: string) => { const d = await z.read(n); return d ? new TextDecoder().decode(d) : null } } }
const kinds = (x: { notes: { k: string }[] }) => x.notes.map(n => n.k)
const link = (n: number) => [[`xl/externalLinks/externalLink${n}.xml`, `<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><externalBook r:id="rId1"><sheetNames><sheetName val="Tab"/></sheetNames></externalBook></externalLink>`], [`xl/externalLinks/_rels/externalLink${n}.xml.rels`, `<Relationships xmlns="x"><Relationship Id="rId1" Type="${R}/externalLinkPath" Target="Preise ${n}.xlsx" TargetMode="External"/></Relationships>`]] as [string, string][]

describe('Excel: erhalten statt melden (xlsxkeep)', () => {
  it('Formeln auf andere Dateien: Formel und letzter Wert bleiben, die Teile gehen unverändert mit', async () => {
    const cells = '<row r="1"><c r="A1"><v>5</v></c><c r="B1"><f>[1]Tab!A1+A1</f><v>9</v></c><c r="C1"><f>SUM([2]Tab!A1:A3)</f><v>4</v></c></row>'
    const x = await open(file(cells, { extra: [...link(1), ...link(2)], wbExtra: '<externalReferences><externalReference r:id="r2"/><externalReference r:id="r3"/></externalReferences>', wbRels: [['externalLink', 'externalLinks/externalLink1.xml'], ['externalLink', 'externalLinks/externalLink2.xml']] }))
    assert.deepEqual(kinds(x), []); const c = x.table.sheets[0].cells
    assert.equal(c.B1.v, 9); assert.match(c.B1.x!, /Preise 1\.xlsx/); assert.match(c.C1.x!, /Preise 2\.xlsx/)
    const p = await parts(x), wb = (await p.xml('xl/workbook.xml'))!, sheet = (await p.xml('xl/worksheets/sheet1.xml'))!
    assert.match(sheet, /<f>\[1\]Tab!A1\+A1<\/f><v>9<\/v>/); assert.match(sheet, /<f>SUM\(\[2\]Tab!A1:A3\)<\/f><v>4<\/v>/)
    assert.match(wb, /<\/sheets><externalReferences><externalReference r:id="rIdX1"\/><externalReference r:id="rIdX2"\/><\/externalReferences>/)
    assert.match((await p.xml('[Content_Types].xml'))!, /\/xl\/externalLinks\/externalLink2\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.externalLink\+xml"/)
    assert.match((await p.xml('xl/_rels/workbook.xml.rels'))!, /Id="rIdX2" Type="[^"]*\/externalLink" Target="externalLinks\/externalLink2\.xml"/)
    assert.equal(await p.xml('xl/externalLinks/externalLink1.xml'), link(1)[0][1]); assert.match((await p.xml('xl/externalLinks/_rels/externalLink2.xml.rels'))!, /Preise 2\.xlsx/)
    const y = await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de')
    assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.sheets[0].cells.B1, c.B1); assert.deepEqual(y.table.sheets[0].cells.C1, c.C1)
    // wer die Zelle ändert, überschreibt Formel und Wert
    const z = apply(x.table, { t: 'val', s: x.table.sheets[0].id, c: { B1: { v: 1 } } }); assert.equal(z.sheets[0].cells.B1.x, undefined)
    assert.doesNotMatch(new TextDecoder().decode((await openZip((await exportXlsx(z)).data, LIMITS).read('xl/worksheets/sheet1.xml'))!), /\[1\]/)
  })

  it('Formeln auf andere Dateien ohne lesbaren Teil bleiben gemeldet', async () => {
    const x = await open(file('<row r="1"><c r="A1"><f>[1]Tab!A1</f><v>9</v></c></row>'))
    assert.ok(kinds(x).includes('external') || kinds(x).includes('formula'))
  })

  it('Text mit Formatierung in der Zelle: Abschnitte bleiben, solange der Text derselbe ist', async () => {
    const sst = '<sst><si><r><rPr><b/><i/><u/><strike/><sz val="14"/><color rgb="FFFF0000"/><rFont val="Arial"/></rPr><t xml:space="preserve">fett </t></r><r><t>normal</t></r><rPh><t>LAUT</t></rPh></si><si><t>schlicht</t></si></sst>'
    const x = await open(file('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><r><rPr><b/></rPr><t>ein</t></r><r><t>fach</t></r></is></c></row>', { sst }))
    assert.deepEqual(kinds(x), ['phonetic']); const c = x.table.sheets[0].cells
    assert.equal(c.A1.v, 'fett normal'); assert.deepEqual(c.A1.rt, [{ t: 'fett ', b: true, i: true, u: true, st: true, fs: 14, c: '#FF0000', ff: 'Arial' }, { t: 'normal' }]); assert.equal(c.B1.rt, undefined); assert.deepEqual(c.C1.rt, [{ t: 'ein', b: true }, { t: 'fach' }])
    const p = await parts(x), s = (await p.xml('xl/sharedStrings.xml'))!
    assert.match(s, /<si><r><rPr><b\/><i\/>/); assert.match(s, /<si><t xml:space="preserve">schlicht<\/t><\/si>/)
    const y = await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de')
    assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.sheets[0].cells.A1.rt, c.A1.rt); assert.deepEqual(y.table.sheets[0].cells.C1.rt, c.C1.rt); assert.equal(y.table.sheets[0].cells.A1.v, 'fett normal')
    // anderer Text: keine Abschnitte mehr, nur der neue Text
    const z = apply(x.table, { t: 'val', s: x.table.sheets[0].id, c: { A1: { v: 'neu' } } }); assert.equal(z.sheets[0].cells.A1.rt, undefined)
    const w = await importSheet('c.xlsx', (await exportXlsx(z)).data, 'de'); assert.equal(w.table.sheets[0].cells.A1.v, 'neu'); assert.equal(w.table.sheets[0].cells.A1.rt, undefined); assert.deepEqual(w.table.sheets[0].cells.C1.rt, c.C1.rt)
  })

  it('Text mit Formatierung, die sich nicht abbilden lässt, bleibt gemeldet', async () => {
    const sst = '<sst><si><r><rPr><vertAlign val="superscript"/></rPr><t>x</t></r><r><t>2</t></r></si></sst>'
    const x = await open(file('<row r="1"><c r="A1" t="s"><v>0</v></c></row>', { sst }))
    assert.deepEqual(kinds(x), ['rich']); assert.equal(x.table.sheets[0].cells.A1.v, 'x2')
  })

  it('Formatierung in Notizen bleibt, solange der Text derselbe ist', async () => {
    const run = (t: string, b = '') => `<r><rPr>${b}</rPr><t>${t}</t></r>`
    const x = await open(file('<row r="1"><c r="A1"><v>1</v></c></row>', { after: '', sheetRels: [['comments', '../c.xml']], extra: [['xl/c.xml', `<comments><authors><author>Anna</author></authors><commentList><comment ref="A1" authorId="0"><text>${run('Wichtig', '<b/><color rgb="FF0000FF"/>')}${run(' sehr')}</text></comment></commentList></comments>`]] }))
    assert.deepEqual(kinds(x), []); const k = x.table.sheets[0].comments!.A1
    assert.equal(k.t, 'Wichtig sehr'); assert.deepEqual(k.rt, [{ t: 'Wichtig', b: true, c: '#0000FF' }, { t: ' sehr' }])
    const p = await parts(x), cm = (await p.xml('xl/comments1.xml'))!
    assert.match(cm, /<text><r><rPr><b\/>/)
    const y = await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de'); assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.sheets[0].comments!.A1.rt, k.rt)
  })

  const table = (style: string) => file('<row r="1"><c r="A1" t="inlineStr"><is><t>Was</t></is></c><c r="B1" t="inlineStr"><is><t>Netto</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>a</t></is></c><c r="B2"><v>1</v></c></row>', {
    sheetRels: [['table', '../tables/table1.xml']], after: '<tableParts count="1"><tablePart r:id="r1"/></tableParts>',
    extra: [['xl/tables/table1.xml', `<table name="Posten" displayName="Posten" ref="A1:B2"><tableColumns count="2"><tableColumn id="1" name="Was"/><tableColumn id="2" name="Netto"/></tableColumns>${style}</table>`]] })

  it('Tabellenbereiche: Farbschema (eingebaut) bleibt mit allen Angaben', async () => {
    const x = await open(table('<tableStyleInfo name="TableStyleMedium2" showFirstColumn="1" showLastColumn="0" showRowStripes="1" showColumnStripes="1"/>'))
    assert.deepEqual(kinds(x), []); assert.deepEqual(x.table.names!.Posten.ts, { n: 'TableStyleMedium2', fc: true, rs: true, cs: true })
    const p = await parts(x), t = (await p.xml('xl/tables/table1.xml'))!
    assert.match(t, /<\/tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="1" showLastColumn="0" showRowStripes="1" showColumnStripes="1"\/><\/table>/)
    const y = await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de'); assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.names, x.table.names)
    assert.match((await (await parts(y)).xml('xl/tables/table1.xml'))!, /TableStyleMedium2/); assert.match((await p.xml('[Content_Types].xml'))!, /\/xl\/tables\/table1\.xml/); assert.match((await p.xml('xl/worksheets/sheet1.xml'))!, /<tableParts count="1"><tablePart r:id="rIdT1"\/><\/tableParts>/)
  })

  it('Tabellenbereiche ohne Farbschema und mit eigenem Farbschema', async () => {
    assert.deepEqual(kinds(await open(table(''))), [])
    assert.deepEqual(kinds(await open(table('<tableStyleInfo name="MeinStil" showRowStripes="1"/>'))), ['ranges'])
  })

  it('Tabellenbereiche mit eigener Vorlage: Vorlage und Formate gehen mit, Designfarben werden feste Farben', async () => {
    const styles = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dxfs count="3"><dxf><font><b/><color theme="0"/></font><fill><patternFill><bgColor theme="4" tint="0.39997558519241921"/></patternFill></fill></dxf><dxf><fill><patternFill><bgColor rgb="FFFFEB9C"/></patternFill></fill><extLst><ext uri="x"><y/></ext></extLst></dxf><dxf><border><left style="thin"><color indexed="64"/></left></border></dxf></dxfs>'
      + '<tableStyles count="1" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"><tableStyle name="Umsatz &amp; Plan" pivot="0" count="3"><tableStyleElement type="headerRow" dxfId="0"/><tableStyleElement type="firstRowStripe" size="2" dxfId="1"/><tableStyleElement type="wholeTable" dxfId="2"/></tableStyle></tableStyles></styleSheet>'
    const t = table('<tableStyleInfo name="Umsatz &amp; Plan" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>')
    const z = openZip(await t, LIMITS), all: [string, Uint8Array][] = []
    for (const n of z.names) all.push([n, (await z.read(n))!])
    const withStyles = makeZip(all.map(([n, d]) => n === 'xl/_rels/workbook.xml.rels' ? [n, utf.encode(new TextDecoder().decode(d).replace('</Relationships>', `<Relationship Id="rS" Type="${R}/styles" Target="styles.xml"/></Relationships>`))] : [n, d]).concat([['xl/styles.xml', utf.encode(styles)]]) as never)
    const x = await open(withStyles), ts = x.table.names!.Posten.ts!
    assert.deepEqual(kinds(x), []); assert.equal(ts.n, 'Umsatz & Plan'); assert.equal(ts.x!.length, 3)
    assert.deepEqual(ts.x!.map(e => [e.t, e.s]), [['headerRow', undefined], ['firstRowStripe', 2], ['wholeTable', undefined]])
    assert.match(ts.x![0].d, /^<dxf><font><b><\/b><color rgb="FFFFFFFF"><\/color><\/font><fill><patternFill><bgColor rgb="FF[0-9A-F]{6}"><\/bgColor><\/patternFill><\/fill><\/dxf>$/)
    assert.doesNotMatch(ts.x![1].d, /extLst/); assert.doesNotMatch(ts.x![2].d, /indexed/)
    const p = await parts(x), st = (await p.xml('xl/styles.xml'))!
    assert.match(st, /<\/dxfs><tableStyles count="1" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"><tableStyle name="Umsatz &amp; Plan" count="3"><tableStyleElement type="headerRow" dxfId="\d+"\/><tableStyleElement type="firstRowStripe" size="2" dxfId="\d+"\/>/)
    assert.match((await p.xml('xl/tables/table1.xml'))!, /<tableStyleInfo name="Umsatz &amp; Plan" /)
    const y = await importSheet('b.xlsx', (await exportXlsx(x.table)).data, 'de'); assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.names, x.table.names)
  })
})
// [/feature:xlsxkeep]
