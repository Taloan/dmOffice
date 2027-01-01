// [feature:tableformat]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, it } from 'node:test'
import { useTableFormat } from '../src/office/tabMode.ts'
import { cellStyleOps, cellStyles, stylesOf } from '../src/office/cellStyles.ts'
import { buildPages, usedArea } from '../src/office/printRender.ts'
import { setupOf } from '../src/office/printPlan.ts'
import { hiddenRows } from '../src/office/rows.ts'
import { apply, compute, readTable, type Table, writeTable } from '../src/office/table.ts'
import { cellFormats } from '../src/office/table.ts' // [feature:cellformat]
import { bakeTables, tableView } from '../src/office/tableLook.ts'
import * as T from '../src/office/tabOps.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

useTableFormat(() => true)
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', utf = new TextEncoder(), LIMITS = { files: 500, bytes: 50_000_000, entry: 20_000_000 }
const rel = (...l: [string, string][]) => `<Relationships xmlns="x">${l.map(([t, to], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"/>`).join('')}</Relationships>`
/** Design neuer Excel-Mappen */
const TH = 'FFFFFF 000000 E8E8E8 0E2841 156082 E97132 196B24 0F9ED5 A02B93 4EA72E 467886 96607D'.split(' ')
const theme = `<a:theme xmlns:a="x"><a:clrScheme>${[1, 0, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11].map(i => `<a:x${i}><a:srgbClr val="${TH[i]}"/></a:x${i}>`).join('')}</a:clrScheme></a:theme>`
const file = (rows: string, tables: string[], o: { styles?: string; theme?: boolean } = {}) => makeZip([
  ['_rels/.rels', rel(['officeDocument', 'xl/workbook.xml'])], ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="S1" sheetId="1" r:id="r1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels', rel(['worksheet', 'worksheets/sheet1.xml'], ...(o.styles ? [['styles', 'styles.xml'] as [string, string]] : []), ...(o.theme ? [['theme', 'theme/theme1.xml'] as [string, string]] : []))],
  ['xl/worksheets/sheet1.xml', `<worksheet xmlns:r="${R}"><sheetData>${rows}</sheetData></worksheet>`], ['xl/worksheets/_rels/sheet1.xml.rels', rel(...tables.map((_, i) => ['table', `../tables/table${i + 1}.xml`] as [string, string]))],
  ...tables.map((x, i): [string, string] => [`xl/tables/table${i + 1}.xml`, x]), ...(o.styles ? [['xl/styles.xml', o.styles] as [string, string]] : []), ...(o.theme ? [['xl/theme/theme1.xml', theme] as [string, string]] : []),
].map(([n, t]) => [n, utf.encode(t)] as [string, Uint8Array]) as never)
const open = async (b: Promise<Uint8Array> | Uint8Array) => importSheet('a.xlsx', await b, 'de'), kinds = (x: { notes: { k: string }[] }) => x.notes.map(n => n.k)
const save = async (t: Table) => { const r = await exportXlsx(t), z = openZip(r.data, LIMITS); return { ...r, xml: async (n: string) => { const d = await z.read(n); return d ? new TextDecoder().decode(d) : '' } } }
const row = (r: number, l: (string | number | null)[], a = '') => `<row r="${r}"${a}>${l.map((v, i) => v === null ? '' : typeof v === 'number' ? `<c r="${'ABCDEFGH'[i]}${r}"><v>${v}</v></c>` : v[0] === '=' ? `<c r="${'ABCDEFGH'[i]}${r}"><f>${v.slice(1).split('|')[0]}</f><v>${v.split('|')[1]}</v></c>` : `<c r="${'ABCDEFGH'[i]}${r}" t="str"><v>${v}</v></c>`).join('')}</row>`
const info = '<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>'
const tab = (name: string, ref: string, more: string, body: string) => `<table xmlns="x" id="1" name="${name}" displayName="${name}" ref="${ref}"${more}>${body}${info}</table>`

describe('Tabellen aus Excel und zurück', () => {
  // Wie von Excel gespeichert: zwei Tabellen nebeneinander, eine mit Filter; die dritte mit ausgeschalteter Summenzeile und berechneten Spalten
  const cols = '<tableColumns count="3"><tableColumn id="1" name="Ort" totalsRowLabel="Ergebnis"/><tableColumn id="2" name="Wert" totalsRowFunction="average"/><tableColumn id="3" name="Doppelt" totalsRowFunction="sum"><calculatedColumnFormula>Tabelle1[[#This Row],[Wert]]*2</calculatedColumnFormula></tableColumn></tableColumns>'
  const book = () => file(row(1, ['X', null, 'Y']) + row(2, [1, null, 1], ' hidden="1"') + row(3, ['=SUBTOTAL(109,Zwei[X])|0', null, 2]) + row(5, ['Ort', 'Wert', 'Doppelt']) + row(6, ['a', 4, '=Tabelle1[[#This Row],[Wert]]*2|8']) + row(7, ['b', 5, '=Tabelle1[[#This Row],[Wert]]*2|10']), [
    tab('Zwei', 'A1:A3', ' totalsRowCount="1"', '<autoFilter ref="A1:A2"><filterColumn colId="0" hiddenButton="1"/></autoFilter><tableColumns count="1"><tableColumn id="1" name="X" totalsRowFunction="sum"/></tableColumns>'),
    tab('Drei', 'C1:C3', ' totalsRowShown="0"', '<autoFilter ref="C1:C3"><filterColumn colId="0"><filters><filter val="2"/></filters></filterColumn></autoFilter><tableColumns count="1"><tableColumn id="1" name="Y"/></tableColumns>'),
    tab('Tabelle1', 'A5:C7', '', '<autoFilter ref="A5:C7"/>' + cols)], { theme: true })
  it('Filter je Tabelle, Summenzeile, berechnete Spalten und Design bleiben über Lesen und Schreiben gleich', async () => {
    const x = await open(book()), n = x.table.names!; assert.deepEqual(kinds(x), [])
    assert.deepEqual([n.Zwei.fb, n.Zwei.total, n.Drei.fb, n.Drei.col], [undefined, true, true, { 0: { h: ['n1'] } }])
    assert.deepEqual(n.Tabelle1.col, { 0: { t: { v: 'Ergebnis' } }, 1: { t: { f: 'SUBTOTAL(101,Tabelle1[Wert])' } }, 2: { k: true, t: { f: 'SUBTOTAL(109,Tabelle1[Doppelt])' } } }); assert.equal(n.Tabelle1.fb, true)
    assert.deepEqual([...hiddenRows(x.table, compute(x.table))[x.table.sheets[0].id]], [1]); assert.equal(x.table.sheets[0].hidden, undefined); assert.deepEqual(x.table.keep!.th, TH)
    const s = await save(x.table), y = await open(s.data); assert.deepEqual(s.notes, []); assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.names, n); assert.deepEqual(y.table.keep, x.table.keep)
    const t3 = await s.xml('xl/tables/table3.xml'), t2 = await s.xml('xl/tables/table2.xml'), t1 = await s.xml('xl/tables/table1.xml')
    assert.match(t3, /<autoFilter ref="A5:C7"\/>/); assert.doesNotMatch(t3, /totalsRowShown/); assert.match(t3, /name="Ort" totalsRowLabel="Ergebnis"\/>/); assert.match(t3, /name="Doppelt" totalsRowFunction="sum"><calculatedColumnFormula>Tabelle1\[\[#This Row\],\[Wert\]\]\*2<\/calculatedColumnFormula><\/tableColumn>/)
    assert.match(t2, /totalsRowShown="0"><autoFilter ref="C1:C3"><filterColumn colId="0"><filters><filter val="2"\/>/); assert.doesNotMatch(t1, /autoFilter/); assert.match(await s.xml('xl/worksheets/sheet1.xml'), /<row r="2" hidden="1">/); assert.doesNotMatch(await s.xml('xl/workbook.xml'), /_FilterDatabase/)
    assert.match(await s.xml('xl/theme/theme1.xml'), /<a:accent1><a:srgbClr val="156082"\/>/); assert.match(await s.xml('[Content_Types].xml'), /theme1\.xml/)
    assert.deepEqual(readTable(writeTable(x.table), 'x').names, n)
  })
  it('Schalter aus: wie bisher', async () => {
    useTableFormat(() => false)
    try { const x = await open(book()); assert.ok(kinds(x).includes('filters')); assert.equal(x.table.names!.Drei.fb, undefined); assert.equal(x.table.keep, undefined); assert.equal(await (await save(x.table)).xml('xl/theme/theme1.xml'), '') } finally { useTableFormat(() => true) }
  })
  it('eingeschaltete Summenzeile mit eigener Formel, Filter endet davor, Formel mit Nachbarzelle als Spaltenformel', async () => {
    let t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'S', cells: { A1: { v: 'A' }, B1: { v: 'B' }, A2: { v: 1 }, A3: { v: 2 }, B2: { f: 'A2*2' }, B3: { f: 'A3*2' } } }] }
    t = T.withTables(t, (T.createTable(t, compute(t), t.sheets[0], { r1: 0, c1: 0, r2: 2, c2: 1 }, { head: true }) as T.Made).ops).reduce(apply, t); t = (T.totalOps(t, compute(t), 'Tabelle1', true) as { ops: never[] }).ops.reduce(apply, t)
    t = apply(apply(t, { t: 'val', s: 's', c: { A4: { f: 'SUM(Tabelle1[A])*2' } } }), { t: 'tab', s: 's', n: 'Tabelle1', col: { 1: { k: true, h: ['n2'] } } })
    const s = await save(t), x = await s.xml('xl/tables/table1.xml'); assert.match(x, /ref="A1:B4" totalsRowCount="1"><autoFilter ref="A1:B3">/); assert.match(x, /totalsRowFunction="custom"><totalsRowFormula>SUM\(Tabelle1\[A\]\)\*2<\/totalsRowFormula>/); assert.match(x, /<calculatedColumnFormula>A2\*2<\/calculatedColumnFormula>/)
    const y = await open(s.data); assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.names!.Tabelle1, { ...t.names!.Tabelle1, col: { 1: { k: true, h: ['n2'] } } })
  })
  it('Überschriften mit Leerzeichen, Sonderzeichen und _x0041_, Ausnahme in der letzten Zeile', async () => {
    const cols = ['Preis ', "a[b]'#@", '_x0041_'], t0: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'S', cells: { A1: { v: cols[0] }, B1: { v: cols[1] }, C1: { v: cols[2] }, A2: { v: 1 }, A3: { v: 2 }, A4: { v: 3 }, B2: { v: 4 }, B3: { v: 5 }, B4: { v: 6 }, C2: { f: 'A2*2' }, C3: { f: 'A3*2' }, C4: { f: 'A4*9' } } }], names: { Tab: { f: 'S!$A$1:$C$4', cols, fb: true, col: { 2: { k: true } } } } }
    let t = (T.totalOps(t0, compute(t0), 'Tab', true) as { ops: never[] }).ops.reduce(apply, t0); for (const c of [0, 1]) t = T.setTotal(t, 'Tab', c, 109).reduce(apply, t)
    const s = await save(t), x = await s.xml('xl/tables/table1.xml'); assert.match(x, /name="_x005F_x0041_"/); assert.match(x, /<calculatedColumnFormula>A2\*2</); assert.equal(x.match(/totalsRowFunction="sum"/g)?.length, 3)
    const y = await open(s.data), v = compute(y.table)[y.table.sheets[0].id]; assert.deepEqual(kinds(y), []); assert.deepEqual(y.table.names!.Tab.cols, cols); assert.equal(y.table.names!.Tab.col?.[2]?.k, true); assert.equal(v.get('A5'), 6); assert.equal(v.get('B5'), 15)
  })
  it('Alternativtext der Tabelle (x14:table) ändert Namen und Summenzeile nicht', async () => {
    const x = '<table xmlns="x" name="Liste" displayName="Liste" ref="A1:A3" totalsRowCount="1"><tableColumns><tableColumn id="1" name="a" totalsRowFunction="sum"/></tableColumns><extLst><ext uri="{0}"><x14:table altText="Text" altTextSummary="mehr"/></ext></extLst></table>'
    const y = await open(file(row(1, ['a']) + row(2, [4]) + row(3, ['=SUBTOTAL(109,Liste[a])|4']), [x])); assert.equal(y.table.names!.Liste.total, true); assert.deepEqual(kinds(y), [])
  })
  it('Tabelle mit verbundenen Zellen: Bereich mit Aussehen und Hinweis; leere Überschriften ausgefüllt', async () => {
    const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'S', cells: { A1: { v: 'A' }, A2: { v: 1 }, D1: { v: 'x' }, E1: { v: 'x' }, D2: { v: 1 } }, merges: { A2: [1, 2] } }], names: { M: { f: 'S!$A$1:$B$2', cols: ['A', 'B'], ts: { n: 'TableStyleMedium2', rs: true } }, N: { f: 'S!$D$1:$F$2', cols: ['x', 'x', ''], ts: { n: 'TableStyleMedium2' } } } }
    const s = await save(t), y = await open(s.data); assert.deepEqual(kinds(s), ['exportTable']); assert.deepEqual(Object.keys(y.table.names!), ['N']); assert.deepEqual(y.table.names!.N.cols, ['x', 'x2', 'Spalte1']); assert.equal(y.table.sheets[0].cells.A1.s!.bg, '#4472C4'); assert.equal(y.table.sheets[0].cells.F1.v, 'Spalte1')
  })
  it('ausgefüllte Zeilen passen nicht zum Filter: Filter ohne Auswahl', async () => {
    const x = await open(file(row(1, ['A']) + row(2, [1], ' hidden="1"') + row(3, [1]), [tab('Q', 'A1:A3', '', '<autoFilter ref="A1:A3"><filterColumn colId="0"><filters><filter val="2"/></filters></filterColumn></autoFilter><tableColumns count="1"><tableColumn id="1" name="A"/></tableColumns>')]))
    assert.deepEqual(kinds(x), ['filter']); assert.equal(x.table.names!.Q.col, undefined); assert.equal(x.table.names!.Q.fb, true)
  })
})

describe('Zellvorlagen', () => {
  const styles = fs.readFileSync(new URL('./fixtures/tables/zellvorlagen.xml', import.meta.url), 'utf8')
  it('alle 47 aus Excel gelesen, Farben und Schrift wie dort, und wieder mit Nummer geschrieben', async () => {
    const count = Number(/<cellXfs count="(\d+)"/.exec(styles)![1]), rows = Array.from({ length: count }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${i}"/></row>`).join('')
    const x = await open(file(rows, [], { styles, theme: true })), cells = x.table.sheets[0].cells, list = cellStyles(TH), seen = new Set<unknown>()
    for (const c of Object.values(cells)) {
      const st = list.find(y => y.id === c.s?.cs); if (!st) continue
      seen.add(st.id)
      for (const k of ['b', 'i', 'c', 'bg', 'bt', 'br', 'bb', 'bl'] as const) assert.equal(c.s![k] ?? (k === 'c' ? '#000000' : undefined), st.s[k] ?? (k === 'c' ? '#000000' : undefined), `${st.name}: ${k}`)
    }
    assert.equal(seen.size, 46) // „Standard“ steht nie in der Zelle
    const s = await save(x.table), out = await s.xml('xl/styles.xml'), y = await open(s.data)
    for (const id of seen) assert.match(out, new RegExp(`<cellStyle name="[^"]+" xfId="\\d+" builtinId="${id as number}"/>`)); assert.deepEqual(y.table.sheets[0].cells, cells)
    assert.match(out, /<cellStyle name="Good" xfId="(\d+)" builtinId="26"\/>/)
  })
  // [feature:cellformat]
  it('Linien der Vorlagen mit Art und Farbe wie in Excel, auch nach dem Umwandeln einer Tabelle', async () => {
    cellFormats.on = true
    try {
      const count = Number(/<cellXfs count="(\d+)"/.exec(styles)![1]), rows = Array.from({ length: count }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${i}"/></row>`).join('')
      const x = await open(file(rows, [], { styles, theme: true })), list = cellStyles(TH); let lines = 0
      for (const c of Object.values(x.table.sheets[0].cells)) {
        const st = list.find(y => y.id === c.s?.cs); if (!st) continue
        for (const k of ['bt', 'br', 'bb', 'bl', 'btc', 'brc', 'bbc', 'blc'] as const) { assert.equal(c.s![k], st.s[k], `${st.name}: ${k}`); if (st.s[k]) lines++ }
      }
      assert.ok(lines > 40)
      const s = await save(x.table); assert.deepEqual((await open(s.data)).table.sheets[0].cells, x.table.sheets[0].cells)
      const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'S', cells: { A1: { v: 'a' }, A2: { v: 1 }, A3: { v: 2 } } }], names: { Tab: { f: 'S!$A$1:$A$3', cols: ['a'], ts: { n: 'TableStyleMedium2', rs: true } } } }
      const look = T.toRangeOps(t, compute(t), 'Tab').reduce(apply, t).sheets[0].cells.A2.s!; assert.equal(look.bt, 1); assert.match(look.btc!, /^#[0-9A-F]{6}$/i); assert.notEqual(look.btc!.toLowerCase(), '#000000')
    } finally { cellFormats.on = false }
  })
  // [/feature:cellformat]
  it('anwenden in einem Schritt, Normal räumt auf, andere Gruppen bleiben', () => {
    let t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S', cells: { A1: { v: 1, s: { i: true, nf: { k: 'pct', d: 1 }, al: 'center' } } } }] }, l = stylesOf(t); const box = [{ r1: 0, c1: 0, r2: 1, c2: 0 }], use = (id: number) => { const o = cellStyleOps(t.sheets[0], box, l.find(x => x.id === id)!); assert.ok(o.length < 2); t = o.reduce(apply, t) }
    use(26); assert.deepEqual(t.sheets[0].cells.A1.s, { nf: { k: 'pct', d: 1 }, al: 'center', c: '#006100', bg: '#C6EFCE', cs: 26 }); assert.deepEqual(t.sheets[0].cells.A2.s, { c: '#006100', bg: '#C6EFCE', cs: 26 })
    use(5); assert.deepEqual(t.sheets[0].cells.A1.s!.nf, { k: 'pct', d: 0 }); assert.equal(t.sheets[0].cells.A1.s!.bg, '#C6EFCE'); use(0); assert.equal(t.sheets[0].cells.A1.s, undefined); assert.equal(t.sheets[0].cells.A2, undefined); l = []
  })
  it('eigene Vorlage einer Mappe behält Namen und Format', async () => {
    const own = '<styleSheet><fonts><font><name val="Calibri"/><sz val="11"/></font><font><b/><color rgb="FF112233"/><name val="Calibri"/><sz val="11"/></font></fonts><fills><fill/></fills><borders><border/></borders><cellStyleXfs><xf fontId="0"/><xf fontId="1"/></cellStyleXfs><cellXfs><xf fontId="0" xfId="0"/><xf fontId="1" xfId="1"/></cellXfs><cellStyles><cellStyle name="Standard" xfId="0" builtinId="0"/><cellStyle name="Haus &amp; Hof" xfId="1"/></cellStyles></styleSheet>'
    const x = await open(file('<row r="1"><c r="A1" s="1"><v>1</v></c></row>', [], { styles: own })); assert.deepEqual(x.table.sheets[0].cells.A1.s, { b: true, c: '#112233', cs: 'Haus & Hof' }); assert.deepEqual(x.table.keep, { cs: { 'Haus & Hof': { b: true, c: '#112233' } }, bf: { ff: 'Calibri', fs: 11 } })
    // Eigene Vorlagen bleiben, auch wenn keine Zelle sie mehr verwendet
    const free = structuredClone(x.table); delete free.sheets[0].cells.A1.s; assert.deepEqual((await open((await save(free)).data)).table.keep, x.table.keep)
    const s = await save(x.table), y = await open(s.data); assert.deepEqual(y.table.keep, x.table.keep); assert.deepEqual(y.table.sheets[0].cells, x.table.sheets[0].cells); assert.match(await s.xml('xl/styles.xml'), /<cellStyle name="Haus &amp; Hof" xfId="2"\/>/)
  })
})

describe('Tabellen drucken', () => {
  const t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S', cells: { A1: { v: 'A' }, A2: { v: 1 }, A3: { v: 2, s: { bg: '#010203' } } } }], names: { X: { f: 'S!$A$1:$C$5', cols: ['A', 'B', 'C'], ts: { n: 'TableStyleMedium2', rs: true } } } }, s = t.sheets[0], v = compute(t)
  const job = (o: object) => ({ sheet: s, vals: v.s, setup: setupOf(undefined), ...o })
  it('Vorlage auch auf leeren Zellen, eigenes Format geht vor, Linien mit Farbe', () => {
    const p = (o: object) => buildPages({ table: t, sheets: [job(o)], file: 'x', now: new Date(0), lang: 'de' }).pages.join('')
    const with_ = p({ tab: tableView(t, s) }), without = p({}); assert.deepEqual(usedArea(job({ tab: tableView(t, s) })), [0, 0, 4, 2]); assert.deepEqual(usedArea(job({})), [0, 0, 2, 0])
    assert.equal(with_.split('background:#4472C4').length - 1, 3); assert.ok(with_.includes('background:#010203')); assert.match(with_, /border-(?:top|bottom):1px solid #[0-9A-F]{6}/); assert.match(with_, /color:#FFFFFF[^>]*>.*>A</); assert.doesNotMatch(without, /4472C4/)
  })
  it('ohne Tabellenvorlagen (ODS) steht das Aussehen in den Zellen', () => { assert.equal(bakeTables(t, hiddenRows(t, v)).sheets[0].cells.C1.s!.bg, '#4472C4') })
})
// [/feature:tableformat]
