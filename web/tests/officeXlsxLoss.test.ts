// [feature:xlsxkeep]
// Was dmOffice an einer Excel-Datei nicht zeigt oder nicht bearbeitet, steht nach dem Speichern wieder in der Datei oder in den Hinweisen beim Öffnen.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cellFormats } from '../src/office/table.ts' // [feature:cellformat]
import { readDrawing } from '../src/office/xlsx/drawing.ts'
import { readOps } from '../src/office/collab.ts'
import { wellFormed } from '../src/office/xlsx/xml.ts'
import { apply, compute, invert, readTable, type Table, writeTable } from '../src/office/table.ts'
import { exportXlsx, importSheet, noteText } from '../src/office/xlsx/index.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', utf = new TextEncoder(), LIMITS = { files: 500, bytes: 50_000_000, entry: 20_000_000, file: 5e7, unpacked: 3e8, entries: 5000, cells: 300_000 }
const relXml = (l: [string, string][]) => `<Relationships xmlns="x">${l.map(([t, to], i) => `<Relationship Id="r${i + 1}" Type="${t.includes('/') ? t : `${R}/${t}`}" Target="${to}"/>`).join('')}</Relationships>`
interface Opt { styles?: string; before?: string; after?: string; wb?: string; sheets?: string[]; cells?: string[]; parts?: [string, string][]; sheetRels?: [string, string][]; root?: [string, string][] }
/** Kleine Mappe von Hand; before/after: Teile des ersten Blatts vor und nach sheetData, wb: Teile der Mappe nach den Blättern */
const book = (cells: string, o: Opt = {}) => {
  const names = o.sheets ?? ['S1']
  return makeZip([
    ['_rels/.rels', relXml([['officeDocument', 'xl/workbook.xml'], ...(o.root ?? [])])],
    ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets>${o.wb ?? ''}</workbook>`],
    ['xl/_rels/workbook.xml.rels', relXml([...names.map((_, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ...(o.styles ? [['styles', 'styles.xml'] as [string, string]] : [])])],
    ...names.map((_, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns:r="${R}">${i ? '' : o.before ?? ''}<sheetData>${i ? o.cells?.[i - 1] ?? '' : cells}</sheetData>${i ? '' : o.after ?? ''}</worksheet>`]),
    ...(o.sheetRels ? [['xl/worksheets/_rels/sheet1.xml.rels', relXml(o.sheetRels)] as [string, string]] : []),
    ...(o.styles ? [['xl/styles.xml', o.styles] as [string, string]] : []), ...(o.parts ?? []),
  ].map(([n, t]) => [n, utf.encode(t)] as [string, Uint8Array]) as never)
}
const open = async (b: Promise<Uint8Array>) => importSheet('a.xlsx', await b, 'de', undefined, true)
const save = async (t: Table) => { const r = await exportXlsx(t), z = openZip(r.data, LIMITS); return { ...r, xml: async (n: string) => { const d = await z.read(n); return d ? new TextDecoder().decode(d) : '' } } }
const kinds = (x: { notes: { k: string }[] }) => x.notes.map(n => n.k)
/** Tabelle so, wie sie aus der gespeicherten .dmtable wiederkommt */
const again = (t: Table) => readTable(writeTable(t), 'x')
const S1 = 'xl/worksheets/sheet1.xml', A1 = '<row r="1"><c r="A1"><v>1</v></c></row>'
const styles = (o: { fonts?: string; fills?: string; xfs?: string; fmts?: string; borders?: string } = {}) => `<styleSheet>${o.fmts ? `<numFmts>${o.fmts}</numFmts>` : ''}<fonts>${o.fonts ?? '<font><sz val="11"/><name val="Calibri"/></font>'}</fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${o.fills ?? ''}</fills><borders><border/>${o.borders ?? ''}</borders><cellStyleXfs><xf fontId="0"/></cellStyleXfs><cellXfs><xf fontId="0" xfId="0"/>${o.xfs ?? ''}</cellXfs></styleSheet>`

describe('Excel: nichts geht still verloren', () => {
  it('Standardschrift, Standardbreite und Standardhöhe bleiben die der Datei', async () => {
    const x = await open(book(A1, { styles: styles(), before: '<sheetFormatPr baseColWidth="10" defaultColWidth="11.42578125" defaultRowHeight="18" customHeight="1"/>' })), p = await save(again(x.table)), s = await p.xml(S1), st = await p.xml('xl/styles.xml')
    assert.deepEqual(kinds(x), [])
    assert.match(s, /<sheetFormatPr (?=[^>]*baseColWidth="10")(?=[^>]*defaultColWidth="11.42578125")(?=[^>]*defaultRowHeight="18")(?=[^>]*customHeight="1")/)
    assert.match(st, /<fonts[^>]*><font><sz val="11"\/><color [^>]*\/><name val="Calibri"\/><\/font>/); assert.doesNotMatch(st, /Segoe UI/)
    // eine eigene Größe an der Zelle bleibt eine eigene
    const z = await save(apply(x.table, { t: 'style', s: x.table.sheets[0].id, c: { A1: { fs: 14 } } } as never)); assert.match(await z.xml('xl/styles.xml'), /<sz val="14"\/><color [^>]*\/><name val="Calibri"\/>/)
  })
  it('Ohne Angabe einer Standardbreite steht auch danach keine in der Datei', async () => {
    const x = await open(book(A1, { before: '<sheetFormatPr defaultRowHeight="15"/>' })), s = await (await save(x.table)).xml(S1)
    assert.doesNotMatch(s, /defaultColWidth/); assert.match(s, /<sheetFormatPr defaultRowHeight="15"/)
  })
  it('Neben einer Gliederung bekommt die Spalte die Standardbreite, die Excel aus baseColWidth bildet', async () => {
    for (const [n, w] of [[10, '11.42578125'], [8, '9.140625'], [12, '13.7109375']]) {
      const x = await open(book(A1, { before: `<sheetFormatPr baseColWidth="${n}" defaultRowHeight="15" outlineLevelCol="1"/><cols><col min="6" max="6" width="20" customWidth="1" outlineLevel="1"/></cols>` })), s = await (await save(again(x.table))).xml(S1)
      assert.equal(/<col min="7" max="7" width="([^"]*)"/.exec(s)?.[1], w, String(n))
    }
  })
  it('Zeilenumbrüche in Zellen: \\r\\n in der Datei ist ein Umbruch, _x000D_ ein eigenes Zeichen', async () => {
    const x = await open(book('<row r="1"><c r="A1" t="inlineStr"><is><t>zwei\r\nZeilen</t></is></c><c r="B1" t="inlineStr"><is><t>a_x000D_\nb</t></is></c></row>')), c = x.table.sheets[0].cells
    assert.equal(c.A1.v, 'zwei\nZeilen'); assert.equal(c.B1.v, 'a\r\nb')
    const p = await save(again(x.table)), t = await p.xml('xl/sharedStrings.xml'); assert.match(t, />zwei\nZeilen</); assert.match(t, />a_x000D_\nb</)
  })
  it('Schmale Spalten und niedrige Zeilen behalten ihr Maß, solange sie niemand ändert', async () => {
    const x = await open(book('<row r="1" ht="3" customHeight="1"><c r="A1"><v>1</v></c></row>', { before: '<cols><col min="1" max="1" width="1.5" customWidth="1"/></cols>' })), id = x.table.sheets[0].id
    const s = await (await save(again(x.table))).xml(S1); assert.match(s, /<col min="1" max="1" width="1.5"/); assert.match(s, /<row r="1"[^>]* ht="3"/)
    const moved = await (await save(apply(apply(x.table, { t: 'ins', s: id, axis: 'col', at: 0, n: 1 } as never), { t: 'ins', s: id, axis: 'row', at: 0, n: 1 } as never))).xml(S1)
    assert.match(moved, /<col min="2" max="2" width="1.5"/); assert.match(moved, /<row r="2"[^>]* ht="3"/)
    const own = { ...x.table, sheets: [{ ...x.table.sheets[0], cols: { 0: 70 }, rows: { 0: 40 } }] }, t = await (await save(own)).xml(S1)
    assert.match(t, /<col min="1" max="1" width="10"/); assert.match(t, /ht="30"/)
  })
  it('Breiten und Formate ganzer Spalten und Zeilen bleiben, auch hinter den Daten', async () => {
    const st = styles({ fills: '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill>', xfs: '<xf fontId="0" fillId="2" applyFill="1"/>' })
    const x = await open(book('<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="B2"/></row><row r="5" s="1" customFormat="1"/>', { styles: st, before: '<cols><col min="2" max="2" width="20" style="1"/><col min="3" max="16384" width="30" customWidth="1"/></cols>' })), id = x.table.sheets[0].id
    assert.deepEqual(kinds(x), [])
    const s = await (await save(again(x.table))).xml(S1), of = (i: string) => /style="(\d+)"/.exec(i)?.[1]
    const b = /<col min="2" max="2"[^>]*>/.exec(s)![0]; assert.match(b, /width="20"/); assert.notEqual(of(b) ?? '0', '0')
    assert.match(s, /<col min="\d+" max="16384" width="30"/); assert.match(s, new RegExp(`<row r="5"[^>]* s="${of(b)}" customFormat="1"`))
    // die Zelle, die in der Datei ausdrücklich ohne Format ist, bleibt es
    assert.match(s, /<c r="B2"\/>/)
    const moved = await (await save(apply(x.table, { t: 'ins', s: id, axis: 'col', at: 0, n: 1 } as never))).xml(S1); assert.match(moved, /<col min="3" max="3"[^>]* style="/); assert.match(moved, /<c r="C2"\/>/)
  })
  it('Zoom, Gitternetz, Nullwerte, Leserichtung, Teilung und Registerfarbe bleiben', async () => {
    const x = await open(book(A1, { before: '<sheetPr><tabColor rgb="FFFF8800"/></sheetPr><sheetViews><sheetView showGridLines="0" showZeros="0" rightToLeft="1" zoomScale="85" zoomScaleNormal="85" workbookViewId="0"><pane xSplit="1200" topLeftCell="C1"/></sheetView></sheetViews>' })), s = await (await save(again(x.table))).xml(S1)
    assert.match(s, /<sheetPr><tabColor rgb="FFFF8800"\/><\/sheetPr><sheetViews><sheetView (?=[^>]*showGridLines="0")(?=[^>]*showZeros="0")(?=[^>]*rightToLeft="1")(?=[^>]*zoomScale="85")(?=[^>]*workbookViewId="0")/)
    assert.match(s, /<pane xSplit="1200" topLeftCell="C1"\/>/)
    const f = await (await save((await open(book(A1, { before: '<sheetPr><tabColor rgb="FFFF8800"/><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr>', after: '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><ignoredErrors><ignoredError sqref="A1:A3" numberStoredAsText="1"/></ignoredErrors>' }))).table)).xml(S1)
    assert.match(f, /<sheetPr><tabColor rgb="FFFF8800"\/>(<outlinePr[^>]*\/>)?<pageSetUpPr fitToPage="1"\/><\/sheetPr>/); assert.match(f, /<pageMargins[^>]*\/>.*<ignoredErrors><ignoredError sqref="A1:A3" numberStoredAsText="1"\/><\/ignoredErrors>/)
  })
  it('Farbverlauf und Musterfüllung bleiben, bis jemand die Füllung ändert', async () => {
    const st = styles({ fills: '<fill><gradientFill degree="90"><stop position="0"><color rgb="FFFFFFFF"/></stop><stop position="1"><color theme="4"/></stop></gradientFill></fill><fill><patternFill patternType="darkGrid"><fgColor rgb="FFFF0000"/><bgColor rgb="FFFFFF00"/></patternFill></fill><fill><gradientFill type="path" left="0.5" right="0.5" top="0.5" bottom="0.5"><stop position="0"><color rgb="FF00FF00"/></stop><stop position="1"><color rgb="FF0000FF"/></stop></gradientFill></fill>', xfs: '<xf fontId="0" fillId="2"/><xf fontId="0" fillId="3"/><xf fontId="0" fillId="4"/>' })
    const x = await open(book('<row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>2</v></c><c r="C1" s="3"/></row>', { styles: st })), t = again(x.table), out = await (await save(t)).xml('xl/styles.xml')
    assert.deepEqual(kinds(x), [])
    assert.match(out, /<gradientFill degree="90"><stop position="0"><color rgb="FFFFFFFF"\/><\/stop><stop position="1"><color rgb="FF4472C4"\/><\/stop><\/gradientFill>/)
    assert.match(out, /<patternFill patternType="darkGrid"><fgColor rgb="FFFF0000"\/><bgColor rgb="FFFFFF00"\/><\/patternFill>/); assert.match(out, /<gradientFill type="path" left="0.5" right="0.5" top="0.5" bottom="0.5">/)
    assert.match(t.sheets[0].cells.B1.s!.bg!, /^#[0-9A-F]{6}$/i, 'im Editor steht eine Mischfarbe')
    const z = apply(apply(t, { t: 'style', s: t.sheets[0].id, c: { A1: { bg: '#00FF00' } } } as never), { t: 'style', s: t.sheets[0].id, c: { B1: { bg: null } } } as never), n = await (await save(z)).xml('xl/styles.xml')
    assert.match(n, /<patternFill patternType="solid"><fgColor rgb="FF00FF00"\/>/); assert.doesNotMatch(n, /degree="90"|darkGrid/)
  })
  it('„Nicht gesperrt“, ausgeblendete Formel, Textpräfix und seltene Ausrichtungen bleiben', async () => {
    const st = styles({ fonts: '<font><sz val="11"/><name val="Calibri"/></font><font><u val="singleAccounting"/><sz val="11"/><name val="Calibri"/></font>', xfs: '<xf fontId="0" applyProtection="1"><protection locked="0" hidden="1"/></xf><xf fontId="0" quotePrefix="1"/><xf fontId="1" applyAlignment="1"><alignment horizontal="fill" vertical="justify" readingOrder="2"/></xf><xf fontId="0"><alignment horizontal="centerContinuous"/></xf>' })
    const x = await open(book('<row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>2</v></c><c r="C1" s="3"><v>3</v></c><c r="D1" s="4"><v>4</v></c></row>', { styles: st })), t = again(x.table), out = await (await save(t)).xml('xl/styles.xml')
    assert.match(out, /applyProtection="1"[^>]*><protection locked="0" hidden="1"\/><\/xf>/); assert.match(out, /<xf [^>]*quotePrefix="1"/)
    assert.match(out, /<alignment (?=[^>]*horizontal="fill")(?=[^>]*vertical="justify")(?=[^>]*readingOrder="2")/); assert.match(out, /horizontal="centerContinuous"/); assert.match(out, /<u val="singleAccounting"\/>/)
    const id = t.sheets[0].id, n = await (await save(apply(apply(t, { t: 'style', s: id, c: { C1: { al: 'right', va: 'top' } } } as never), { t: 'style', s: id, c: { D1: { al: 'left' } } } as never))).xml('xl/styles.xml')
    assert.doesNotMatch(n, /horizontal="fill"|vertical="justify"|centerContinuous/)
  })
  it('Vereinfachte Zahlenformate stehen in den Hinweisen, einfache nicht', async () => {
    const codes = ['[$-F800]dddd, mmmm dd, yyyy', '#,##0.00;[Red]-#,##0.00', '_-* #,##0.00 "€"_-;-* #,##0.00 "€"_-;_-* "-"??_-', '0;-0;"leer"', '#,##0.00', '0.0%', '#,##0.00 [$€-407]', 'dd/mm/yyyy', 'mm-dd-yy', 'mm/dd/yyyy', '#,##0.00 [$JPY]', '#,##0.00 [$USD]', '#,##0.00 [$CHF]']
    const x = await open(book(`<row r="1">${codes.map((_, i) => `<c r="${'ABCDEFGHIJKLM'[i]}1" s="${i + 1}"><v>46000</v></c>`).join('')}</row>`, { styles: styles({ fmts: codes.map((c, i) => `<numFmt numFmtId="${170 + i}" formatCode="${c.replace(/"/g, '&quot;')}"/>`).join(''), xfs: codes.map((_, i) => `<xf fontId="0" numFmtId="${170 + i}"/>`).join('') }) }))
    assert.deepEqual(x.notes.find(n => n.k === 'numberFormat')?.cells, ['S1!A1', 'S1!B1', 'S1!C1', 'S1!D1', 'S1!I1'])
    assert.equal(x.notes.find(n => n.k === 'numberFormat')?.n, 8) // dazu Monat vorn und Kürzel, aus denen ein Symbol vor dem Betrag wird
    // Nummer 14 selbst folgt der Sprache, mit und ohne Code in der Datei
    for (const fmts of ['', '<numFmt numFmtId="14" formatCode="mm-dd-yy"/>']) assert.deepEqual(kinds(await open(book('<row r="1"><c r="A1" s="1"><v>46000</v></c></row>', { styles: styles({ fmts, xfs: '<xf fontId="0" numFmtId="14"/>' }) }))), [])
    // Buchhaltung ohne eigenen Code (nur die Nummer steht in der Datei)
    const account = () => book('<row r="1"><c r="A1" s="1"><v>5</v></c><c r="B1" s="2"><v>5</v></c></row>', { styles: styles({ xfs: '<xf fontId="0" numFmtId="43"/><xf fontId="0" numFmtId="44"/>' }) })
    assert.deepEqual((await open(account())).notes[0].cells, ['S1!A1', 'S1!B1'])
    // [feature:cellformat]
    cellFormats.on = true
    try { const y = await open(account()), out = await (await save(y.table)).xml('xl/styles.xml'); assert.deepEqual(kinds(y), []); assert.match(out, /numFmtId="43"/); assert.match(out, /numFmtId="44"/) } finally { cellFormats.on = false }
    cellFormats.on = true
    try { const y = await open(book('<row r="1"><c r="A1" s="1"><v>5</v></c></row>', { styles: styles({ fmts: '<numFmt numFmtId="170" formatCode="#,##0.00;[Red]-#,##0.00"/>', xfs: '<xf fontId="0" numFmtId="170"/>' }) })); assert.deepEqual(kinds(y), []); assert.match(await (await save(y.table)).xml('xl/styles.xml'), /#,##0\.00;\[Red\]-#,##0\.00/) } finally { cellFormats.on = false }
    // [/feature:cellformat]
  })
  it('Vereinfachte Rahmen und Ausrichtungen stehen in den Hinweisen, solange dmOffice sie nicht genau kennt', async () => {
    const st = styles({ borders: '<border><left style="double"><color rgb="FFFF0000"/></left></border><border><left style="thin"><color auto="1"/></left></border>', xfs: '<xf fontId="0" borderId="1"/><xf fontId="0" borderId="2"/>' }), file = () => book('<row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>1</v></c></row>', { styles: st })
    const x = await open(file()); assert.deepEqual(x.notes.map(n => [n.k, n.cells]), [['cellLook', ['S1!A1']]]); assert.ok(noteText(x.notes[0], 'en').length > 20)
    // [feature:cellformat]
    cellFormats.on = true
    try { assert.deepEqual(kinds(await open(file())), []) } finally { cellFormats.on = false }
    // [/feature:cellformat]
  })
  it('Namen eines Blatts gelten danach wieder nur dort; Kommentar und „ausgeblendet“ bleiben', async () => {
    const wb = '<definedNames><definedName name="Satz" comment="gilt ab 2027">S1!$A$1</definedName><definedName name="Satz" localSheetId="1">\'S2\'!$A$1</definedName><definedName name="Nur" localSheetId="1" hidden="1">\'S2\'!$A$1*2</definedName></definedNames>'
    const x = await open(book('<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f>Satz*2</f><v>2</v></c></row>', { sheets: ['S1', 'S2'], cells: ['<row r="1"><c r="A1"><v>5</v></c><c r="B1"><f>Satz*2</f><v>10</v></c><c r="C1"><f>Nur</f><v>10</v></c></row>'], wb }))
    assert.deepEqual(kinds(x), [])
    const t = again(x.table), p = await save(t), w = await p.xml('xl/workbook.xml')
    assert.match(w, /<definedName name="Satz" comment="gilt ab 2027">S1!\$A\$1<\/definedName>/); assert.match(w, /<definedName name="Satz" localSheetId="1">'S2'!\$A\$1<\/definedName>/); assert.match(w, /<definedName (?=[^>]*name="Nur")(?=[^>]*localSheetId="1")(?=[^>]*hidden="1")/); assert.equal(w.match(/<definedName /g)!.length, 3)
    assert.match(await p.xml('xl/worksheets/sheet2.xml'), /<f>Satz\*2<\/f><v>10<\/v>/)
    const back = await importSheet('b.xlsx', p.data, 'de'); assert.deepEqual(kinds(back), [])
    // Benutzt ein anderes Blatt den Namen, steht er zusätzlich für die ganze Mappe da
    const key = Object.keys(t.names!).find(k => k !== 'Satz' && k !== 'Nur')!, u = await save(apply(t, { t: 'val', s: t.sheets[0].id, c: { C1: { f: `${key}+Nur` } } } as never)), uw = await u.xml('xl/workbook.xml')
    assert.ok(uw.includes(`<definedName name="${key}">`)); assert.match(uw, /<definedName (?=[^>]*name="Nur")(?![^>]*localSheetId)/)
    const v = (await importSheet('c.xlsx', u.data, 'de')).table.sheets[0].cells.C1; assert.ok(v.f, 'die Formel rechnet in der neuen Datei weiter')
    // Blatt gelöscht: der Name bleibt lesbar, das Blatt umsortiert: die Nummer stimmt
    const swap = { ...t, sheets: [t.sheets[1], t.sheets[0]] }; assert.match(await (await save(swap)).xml('xl/workbook.xml'), /<definedName name="Satz" localSheetId="0">'S2'!/)
  })
  it('Namen anderer Blätter in einer Formel (Blatt!Name) bleiben Formeln und meinen das genannte Blatt', async () => {
    const wb = '<definedNames><definedName name="Summe" localSheetId="0">S1!$A$1</definedName><definedName name="Summe" localSheetId="1">\'S2\'!$A$1*2</definedName><definedName name="Satz">0.5</definedName></definedNames>'
    const x = await open(book(A1, { sheets: ['S1', 'S2'], cells: ['<row r="1"><c r="A1"><v>5</v></c><c r="B1"><f>S1!Summe*Satz</f><v>0.5</v></c><c r="C1"><f>Summe+S1!Summe</f><v>11</v></c></row>'], wb })), c = x.table.sheets[1].cells
    assert.deepEqual(kinds(x), []); assert.ok(c.B1.f && c.C1.f)
    const back = (await importSheet('b.xlsx', (await save(again(x.table))).data, 'de')).table, v = compute(back)[back.sheets[1].id]
    assert.ok(back.sheets[1].cells.B1.f && back.sheets[1].cells.C1.f); assert.equal(v.get('B1'), 0.5); assert.equal(v.get('C1'), 11)
  })
  it('Namen, die dmOffice nicht rechnen kann, stehen danach wieder in der Datei', async () => {
    const wb = '<definedNames><definedName name="Links">S1!A1</definedName><definedName name="Weg">#REF!</definedName><definedName name="Alt">S1!$A$1:INDEX(S1!$A:$A,FREMDE.FUNKTION(1))</definedName></definedNames>', x = await open(book(A1, { wb })), t = again(x.table)
    const w = await (await save(t)).xml('xl/workbook.xml'); assert.match(w, /name="Links">S1!A1</); assert.match(w, /name="Weg">#REF!</)
    assert.ok(/name="Alt"/.test(w) || kinds(x).includes('names'), 'erhalten oder genannt')
    // Bezüge folgen dem Umbenennen
    const r = await (await save(apply(t, { t: 'renSheet', s: t.sheets[0].id, name: 'Neu' } as never))).xml('xl/workbook.xml'); assert.match(r, /name="Links">Neu!A1</)
    // Geht auch das nicht, steht es da
    const y = await open(book(A1, { wb: '<definedNames><definedName name="Fremd">[1]Tab!$A$1</definedName></definedNames>' })); assert.ok(kinds(y).includes('names'))
  })
  it('Eigenschaften der Datei und die Art der Berechnung bleiben', async () => {
    const core = '<cp:coreProperties xmlns:cp="c" xmlns:dc="d" xmlns:dcterms="t"><dc:title>Plan</dc:title><dc:creator>A</dc:creator><cp:lastModifiedBy>B</cp:lastModifiedBy><dcterms:modified>2020-01-01T00:00:00Z</dcterms:modified></cp:coreProperties>', custom = '<Properties xmlns="p"><property name="Nr"/></Properties>'
    const x = await open(book(A1, { wb: '<calcPr calcId="1" iterate="1" iterateCount="50" calcMode="manual"/>', root: [['http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['custom-properties', 'docProps/custom.xml'], ['extended-properties', 'docProps/app.xml']], parts: [['docProps/core.xml', core], ['docProps/custom.xml', custom], ['docProps/app.xml', '<Properties><Application>X</Application><Company>Firma &amp; Co</Company></Properties>']] }))
    const p = await save(again(x.table)), c = await p.xml('docProps/core.xml'); assert.match(c, /<dc:title>Plan<\/dc:title><dc:creator>A<\/dc:creator>/); assert.doesNotMatch(c, /lastModifiedBy|modified/)
    assert.equal((await p.xml('docProps/custom.xml')).replace(/^<\?xml[^>]*\?>\s*/, ''), custom); assert.match(await p.xml('docProps/app.xml'), /<Company>Firma &amp; Co<\/Company>/); assert.match(await p.xml('_rels/.rels'), /metadata\/core-properties" Target="docProps\/core\.xml"/); assert.match(await p.xml('[Content_Types].xml'), /\/docProps\/core\.xml/)
    assert.match(await p.xml('xl/workbook.xml'), /<calcPr (?=[^>]*iterate="1")(?=[^>]*iterateCount="50")(?=[^>]*calcMode="manual")(?=[^>]*fullCalcOnLoad="1")/)
  })
  it('QuickInfo eines Links bleibt', async () => {
    const x = await open(book(A1, { after: '<hyperlinks><hyperlink ref="A1" location="S1!A1" tooltip="Zum &quot;Anfang&quot;"/></hyperlinks>' })), id = x.table.sheets[0].id
    assert.match(await (await save(again(x.table))).xml(S1), /<hyperlink ref="A1"[^>]* tooltip="Zum &quot;Anfang&quot;"/); assert.match(await (await save(apply(x.table, { t: 'ins', s: id, axis: 'row', at: 0, n: 1 } as never))).xml(S1), /ref="A2"[^>]* tooltip=/)
  })
  it('Bedingte Formate, von denen nur ein Teil übernommen ist, stehen in den Hinweisen', async () => {
    const file = (dxf: string) => book(A1, { styles: styles().replace('</styleSheet>', `<dxfs><dxf>${dxf}</dxf></dxfs></styleSheet>`), after: '<conditionalFormatting sqref="A1"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>' })
    assert.deepEqual(kinds(await open(file('<font><b/></font><fill><gradientFill><stop position="0"><color rgb="FFFFFFFF"/></stop><stop position="1"><color rgb="FF000000"/></stop></gradientFill></fill>'))), ['cellLook'])
    assert.deepEqual(kinds(await open(file('<font><b/><u/></font><numFmt numFmtId="170" formatCode="#,##0.00"/><fill><patternFill><bgColor rgb="FFFF0000"/></patternFill></fill><border><left style="thin"><color auto="1"/></left></border>'))), [])
  })
  it('Was sich nicht erhalten lässt, wird genannt', async () => {
    for (const after of ['<picture r:id="r1"/>', '<legacyDrawingHF r:id="r1"/>', '<scenarios><scenario name="a"/></scenarios>', '<customSheetViews><customSheetView guid="1"/></customSheetViews>', '<protectedRanges><protectedRange name="a" sqref="A1"/></protectedRanges>']) assert.deepEqual(kinds(await open(book(A1, { after }))), ['extras'], after)
  })

  const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart', num = (f: string) => `<c:numRef><c:f>${f}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>1</c:v></c:pt></c:numCache></c:numRef>`
  const chart = (more = '') => `<c:chartSpace xmlns:c="${C}" xmlns:a="a"><c:chart><c:plotArea><c:scatterChart><c:scatterStyle val="lineMarker"/><c:ser><c:idx val="0"/><c:tx><c:strRef><c:f>S1!$B$1</c:f></c:strRef></c:tx><c:spPr><a:ln w="19050"><a:solidFill><a:srgbClr val="ABCDEF"/></a:solidFill></a:ln></c:spPr><c:xVal>${num('S1!$A$2:$A$3')}</c:xVal><c:yVal>${num('S1!$B$2:$B$3')}</c:yVal></c:ser></c:scatterChart></c:plotArea>${more}</c:chart></c:chartSpace>`
  const drawn = (xml: string, sheets?: string[]) => book('<row r="1"><c r="B1" t="str"><v>Y</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>7</v></c></row><row r="3"><c r="A3"><v>2</v></c><c r="B3"><v>9</v></c></row>', { ...(sheets ? { sheets } : {}), after: '<drawing r:id="r1"/>', sheetRels: [['drawing', '../drawings/drawing1.xml']], parts: [['xl/drawings/drawing1.xml', `<xdr:wsDr xmlns:xdr="x" xmlns:a="a" xmlns:r="${R}"><xdr:oneCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="3000000" cy="2000000"/><xdr:graphicFrame><a:graphic><a:graphicData><c:chart xmlns:c="${C}" r:id="r1"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:oneCellAnchor></xdr:wsDr>`], ['xl/drawings/_rels/drawing1.xml.rels', relXml([['chart', '../charts/chart1.xml']])], ['xl/charts/chart1.xml', xml]] })
  it('Punktdiagramm mit Linien und eigene Farben: das Diagramm der Datei bleibt, mit neuen Werten und Bezügen', async () => {
    const x = await open(drawn(chart())), t = again(x.table), id = t.sheets[0].id; assert.deepEqual(kinds(x), [])
    const out = async (t: Table) => { const p = await save(t); return { notes: p.notes.map(n => n.k), xml: await p.xml('xl/charts/chart1.xml') } }
    const a = await out(t); assert.deepEqual(a.notes, []); assert.match(a.xml, /<a:srgbClr val="ABCDEF"\/>/); assert.match(a.xml, /<c:f>'S1'!\$B\$2:\$B\$3<\/c:f><c:numCache><c:formatCode>General<\/c:formatCode><c:ptCount val="2"\/><c:pt idx="0"><c:v>7<\/c:v><\/c:pt><c:pt idx="1"><c:v>9<\/c:v><\/c:pt><\/c:numCache>/)
    const b = await out(apply(apply(t, { t: 'ins', s: id, axis: 'row', at: 0, n: 2 } as never), { t: 'renSheet', s: id, name: 'Mein Blatt' } as never)); assert.deepEqual(b.notes, []); assert.match(b.xml, /ABCDEF/); assert.match(b.xml, /<c:f>'Mein Blatt'!\$B\$4:\$B\$5<\/c:f>/)
    // Zeile mitten im Bereich: der Bereich wächst mit
    const g = await out(apply(t, { t: 'ins', s: id, axis: 'row', at: 2, n: 1 } as never)); assert.match(g.xml, /ABCDEF/); assert.match(g.xml, /<c:f>'S1'!\$B\$2:\$B\$4<\/c:f>/)
    // Wer das Diagramm in dmOffice ändert, bekommt das von dmOffice, und der Hinweis sagt es
    const pic = Object.entries(t.sheets[0].images!)[0], d = await out(apply(t, { t: 'image', s: id, c: { [pic[0]]: { ch: { ...pic[1].ch!, k: 'line' } } } } as never)); assert.deepEqual(d.notes, ['chartLook']); assert.doesNotMatch(d.xml, /ABCDEF/)
  })
  it('Ein Diagramm mit Teilen außerhalb wird vereinfacht, und das steht in den Hinweisen', async () => {
    const x = await open(drawn(chart('<c:userShapes r:id="r1"/>'))); assert.deepEqual(kinds(x), ['chartLook'])
  })
  it('Effekte von Bildern und Lautschrift stehen in den Hinweisen', async () => {
    const pic = (sp: string, blip = '') => ({ after: '<drawing r:id="r1"/>', sheetRels: [['drawing', '../drawings/drawing1.xml']] as [string, string][], parts: [['xl/drawings/drawing1.xml', `<xdr:wsDr xmlns:xdr="x" xmlns:a="a" xmlns:r="${R}"><xdr:oneCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="95250" cy="95250"/><xdr:pic><xdr:blipFill><a:blip r:embed="rId1">${blip}</a:blip></xdr:blipFill><xdr:spPr><a:xfrm><a:ext cx="95250" cy="95250"/></a:xfrm>${sp}</xdr:spPr></xdr:pic></xdr:oneCellAnchor></xdr:wsDr>`], ['xl/drawings/_rels/drawing1.xml.rels', `<Relationships><Relationship Id="rId1" Type="${R}/image" Target="../media/image1.png"/></Relationships>`]] as [string, string][] })
    const seen = (xml: ReturnType<typeof pic>) => readDrawing(xml.parts[0][1], new Map([['rId1', { target: 'xl/media/image1.png', type: 'image', external: false }]]) as never, { row: () => 20, col: () => 64 }, { rows: 100, cols: 100 }).pics.map(p => p.look)
    assert.deepEqual(seen(pic('<a:prstGeom prst="rect"/><a:ln><a:noFill/></a:ln>', '<a:extLst/>')), [undefined])
    for (const x of [pic('<a:prstGeom prst="ellipse"/>'), pic('<a:ln><a:solidFill/></a:ln>'), pic('<a:effectLst><a:outerShdw/></a:effectLst>'), pic('', '<a:grayscl/>')]) assert.deepEqual(seen(x), [true])
  })
  // ---- Nach dem Gegenlesen dazugekommen
  const undo = (t: Table, op: object) => invert(t, op as never).reduce(apply, apply(t, op as never))
  const charted = (title: string, more = '', sheets?: string[]) => { const b = chart().replace('<c:chart>', `<c:chart><c:title><c:tx><c:strRef><c:f>${title}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>T</c:v></c:pt></c:strCache></c:strRef></c:tx></c:title>`).replace('</c:ser>', `${more}</c:ser>`); return drawn(b, sheets) }
  const chartOf = async (t: Table) => { const p = await save(t); return { notes: kinds(p), xml: await p.xml('xl/charts/chart1.xml') } }
  it('Diagramm: Bezüge neben dem Datenbereich und auf andere Blätter wandern wie in Excel', async () => {
    const t = again((await open(charted('S1!$F$1', `<c:errBars><c:plus>${num('S1!$D$2:$D$3')}</c:plus></c:errBars>`))).table), id = t.sheets[0].id
    const a = await chartOf(apply(t, { t: 'ins', s: id, axis: 'row', at: 2, n: 1 } as never)); assert.deepEqual(a.notes, []); assert.match(a.xml, /<c:f>'S1'!\$F\$1<\/c:f>/); assert.match(a.xml, /<c:f>'S1'!\$D\$2:\$D\$4<\/c:f>/); assert.match(a.xml, /<c:f>'S1'!\$B\$2:\$B\$4<\/c:f>/)
    const b = await chartOf(apply(t, { t: 'ins', s: id, axis: 'col', at: 2, n: 1 } as never)); assert.match(b.xml, /\$E\$2:\$E\$3/)
    const gone = apply(t, { t: 'del', s: id, axis: 'col', at: 3, n: 1 } as never); assert.deepEqual((await chartOf(gone)).notes, ['chartLook'])
    const back = await chartOf(undo(t, { t: 'del', s: id, axis: 'col', at: 3, n: 1 })); assert.deepEqual(back.notes, []); assert.match(back.xml, /\$D\$2:\$D\$3/)
    const u = again((await open(charted("'S2'!$A$1", '', ['S1', 'S2']))).table), s2 = u.sheets[1].id
    const c = await chartOf(apply(apply(u, { t: 'renSheet', s: s2, name: 'Neu & alt' } as never), { t: 'ins', s: s2, axis: 'row', at: 0, n: 1 } as never)); assert.deepEqual(c.notes, []); assert.match(c.xml, /<c:f>'Neu &amp; alt'!\$A\$2<\/c:f>/)
    assert.deepEqual((await chartOf(apply(u, { t: 'delSheet', s: s2 } as never))).notes, ['chartLook'])
    assert.deepEqual(kinds(await open(charted("'Fehlt'!$A$1"))), ['chartLook'])
  })
  it('Getöntes Schwarz bleibt grau', async () => {
    const x = await open(book('<row r="1"><c r="A1" s="1"><v>1</v></c></row>', { styles: styles({ fonts: '<font><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color theme="1" tint="0.5"/><name val="Calibri"/></font><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font>', xfs: '<xf fontId="1"/><xf fontId="2"/>' }) }))
    assert.match(x.table.sheets[0].cells.A1.s?.c ?? '', /^#(?:7F7F7F|808080)$/i); assert.deepEqual(kinds(x), [])
  })
  it('Rückgängig nach dem Löschen bringt alles Mitgenommene zurück, auch über die Mitbearbeitung', async () => {
    const sheet = { id: 's', name: 'S1', cells: { A3: { v: 1, u: 'https://a.de' } }, rows: { 2: 12 }, own: { rs: [[1, 4, { b: true }]], cs: [[0, 0, { i: true }], [2, 3, { b: true }]], w: [[8, 20, 5]], xh: { 2: 3 }, pl: ['B3'], tip: { A3: { u: 'https://a.de', t: 'hi' } }, ig: [{ a: [[2, 0, 6, 0]], k: { formula: '1' } }] } }
    const t = again({ format: 'dmtable', version: 1, keep: { nm: [{ n: 'Q', f: "'S1'!$A$3+S1!A1" }] }, sheets: [sheet, { id: 'z', name: 'S2', cells: {} }] } as unknown as Table)
    for (const op of [{ t: 'del', s: 's', axis: 'row', at: 2, n: 1 }, { t: 'del', s: 's', axis: 'row', at: 1, n: 6 }, { t: 'del', s: 's', axis: 'col', at: 0, n: 1 }, { t: 'del', s: 's', axis: 'col', at: 2, n: 2 }, { t: 'del', s: 's', axis: 'col', at: 7, n: 4 }]) {
      assert.deepEqual(undo(t, op), t, JSON.stringify(op))
      const sent = readOps(JSON.parse(JSON.stringify(invert(t, op as never)))); assert.deepEqual(sent.reduce(apply, apply(t, op as never)), t)
    }
  })
  it('QuickInfo geht beim Sortieren mit ihrer Zelle', () => {
    const t = again({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S1', cells: { A1: { v: 2, u: 'https://a.de' }, A2: { v: 1, u: 'https://a.de' } }, own: { tip: { A1: { u: 'https://a.de', t: 'zwei' }, A2: { u: 'https://a.de', t: 'eins' } } } }] } as unknown as Table)
    const o = apply(t, { t: 'sort', s: 's', r: 0, c1: 0, c2: 0, from: [1, 0] } as never).sheets[0].own!; assert.equal(o.tip!.A1.t, 'eins'); assert.equal(o.tip!.A2.t, 'zwei')
  })
  it('Vereinfachte Formate stehen auch bei leeren Zellen, Texten, ganzen Spalten, Jahreszahlen mit zwei Stellen und Uhrzeiten in den Hinweisen', async () => {
    const one = (code: string, cell: string, before = '') => open(book(`<row r="1">${cell}</row>`, { before, styles: styles({ fmts: `<numFmt numFmtId="170" formatCode="${code}"/>`, xfs: '<xf fontId="0" numFmtId="170"/>' }) }))
    const V = (v: string) => `<c r="A1" s="1"><v>${v}</v></c>`, COL = '<cols><col min="2" max="2" width="9" style="1"/></cols>'
    assert.deepEqual(kinds(await one('0000&quot; Stk&quot;', '<c r="A1" s="1"/>')), ['numberFormat']); assert.deepEqual(kinds(await one('0000&quot; Stk&quot;', '<c r="A1" s="1" t="str"><v>x</v></c>')), ['numberFormat']); assert.deepEqual(kinds(await one('0000&quot; Stk&quot;', '', COL)), ['numberFormat'])
    assert.deepEqual(kinds(await one('0', V('1234.56'))), ['numberFormat']); assert.deepEqual(kinds(await one('0', V('2026'))), []); assert.deepEqual(kinds(await one('dd.mm.yy', V('46000'))), ['numberFormat']); assert.deepEqual(kinds(await one('dd.mm.yyyy', V('46000'))), []); assert.deepEqual(kinds(await one('dd.mm.yyyy hh:mm', V('46000'))), ['time'])
    assert.deepEqual(kinds(await one('dd.mm.yyyy', '<c r="A1" s="1"/>', COL)), [])
  })
  it('Fehlerwerte bleiben Fehlerwerte, Bilder in Zellen werden genannt', async () => {
    const x = await open(book('<row r="1"><c r="A1" t="e"><v>#N/A</v></c><c r="B1" t="str"><v>#N/A</v></c></row>')), out = await (await save(again(x.table))).xml(S1); assert.deepEqual(kinds(x), []); assert.match(out, /<c r="A1"[^>]* t="e"><v>#N\/A<\/v>/); assert.match(out, /<c r="B1"[^>]* t="s">/)
    assert.deepEqual(kinds(await open(book('<row r="1"><c r="A1" t="e" vm="1"><v>#VALUE!</v></c></row>'))), ['cellData'])
  })
  it('Bereiche des Spezialfilters bleiben, Namen mit unbekannten Teilen werden schon beim Öffnen genannt', async () => {
    const x = await open(book(A1, { wb: '<definedNames><definedName name="_xlnm.Criteria" localSheetId="0">S1!$A$1:$B$2</definedName></definedNames>' })); assert.deepEqual(kinds(x), []); assert.equal(x.table.names, undefined)
    assert.match(await (await save(again(x.table))).xml('xl/workbook.xml'), /<definedName name="_xlnm.Criteria" localSheetId="0">'?S1'?!\$A\$1:\$B\$2</)
    assert.deepEqual(kinds(await open(book(A1, { wb: '<definedNames><definedName name="Q">Fehlt+1</definedName></definedNames>' }))), ['names'])
  })
  it('Lautschrift zählt nur, wo sie benutzt wird; Links an Bildern werden genannt', async () => {
    const wb = (cell: string) => makeZip([['_rels/.rels', relXml([['officeDocument', 'xl/workbook.xml']])], ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="S1" sheetId="1" r:id="r1"/></sheets></workbook>`], ['xl/_rels/workbook.xml.rels', relXml([['worksheet', 'worksheets/sheet1.xml'], ['sharedStrings', 'sharedStrings.xml']])], ['xl/sharedStrings.xml', '<sst><si><t>a</t></si><si><t>b</t><rPh sb="0" eb="1"><t>c</t></rPh></si></sst>'], [S1, `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>${cell}</v></c></row></sheetData></worksheet>`]].map(([n, t]) => [n, utf.encode(t)] as [string, Uint8Array]) as never)
    assert.deepEqual(kinds(await open(wb('0'))), []); assert.deepEqual(kinds(await open(wb('1'))), ['phonetic'])
  })
  it('Übergroße und überlappende Angaben bremsen nicht', async () => {
    const all = Array.from({ length: 20_000 }, () => [0, 99_999, { b: true }]), t = again({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S1', cells: { A1: { v: 1 } }, own: { rs: all, cs: Array.from({ length: 16_384 }, (_, i) => [i, i, i % 2 ? { b: true } : { i: true }]), w: all.map(() => [0, 16_383, 9]) } }] } as unknown as Table)
    assert.equal(t.sheets[0].own!.rs!.length, 1); const at = performance.now(); await save(t); assert.ok(performance.now() - at < 15_000)
    const from = performance.now(); await open(book(A1, { before: `<cols>${'<col min="1" max="16384" width="300"/>'.repeat(5000)}</cols>` })); assert.ok(performance.now() - from < 3000)
  })
  it('Nur wohlgeformte Teile gehen unverändert hinaus', () => {
    for (const x of ['<a><b></a>', '<a>&nbsp;</a>', '<a b="1" b="2"/>', '<a b=c/>', '<a/><b/>', '<x:a/>', '<a><!-- --></a>', 'x', '<a>&#0;</a>', '<a b="&#xD800;"/>', '<a>&#xFFFFFF;</a>', '<a>&#11;</a>', '<a>&#xFFFE;</a>']) assert.equal(wellFormed(x), false, x)
    for (const x of ['<a/>', '<x:a xmlns:x="u" x:b="1">&amp;&#65;&#x1F600;&#10;</x:a>']) assert.equal(wellFormed(x), true, x)
    const t = readTable(JSON.stringify({ format: 'dmtable', version: 1, keep: { cp: { calcMode: 'quatsch' }, nm: [{ n: 'A1', f: '1' }, { n: '_xlnm.Print_Area', f: 'S!$A$1' }] }, sheets: [{ id: 's', name: 'S', cells: {}, own: { v: { zoomScale: '999', view: 'abc' }, split: { activePane: 'zz' } } }] }), 'x'); assert.equal(t.keep, undefined); assert.equal(t.sheets[0].own, undefined)
  })
  it('Fremde Angaben in einer .dmtable gelangen nicht ungeprüft in die Datei', () => {
    const bad = JSON.stringify({ format: 'dmtable', version: 1, keep: { bf: { ff: 'x"><y', fs: -1 }, cp: { iterate: '"/><x' }, doc: { core: '<!DOCTYPE a><a/>' }, nm: [{ n: 'a b', f: 1 }] }, sheets: [{ id: 's', name: 'S', cells: { A1: { v: 1, s: { fx: 'p:"x:-:-', px: 'z' } } }, own: { v: { zoomScale: '1"/>', evil: '1' }, tab: 'red', w: [[3, 1, 2]], cs: [[0, 1, { bg: 'url(x)' }]], xw: { 0: 'x' } } }] })
    const t = readTable(bad, 'x'); assert.equal(t.keep, undefined); assert.equal((t.sheets[0] as { own?: unknown }).own, undefined); assert.equal(t.sheets[0].cells.A1.s, undefined)
  })
})
// [/feature:xlsxkeep]
