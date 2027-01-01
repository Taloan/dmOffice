// [feature:xlsxkeep]
// Excel: Reihenfolge der Teile eines Blatts und Bestand nach mehrmaligem Speichern
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { openZip } from '../src/office/xlsx/zip.ts'
import { scan } from '../src/office/xlsx/xml.ts'
import type { Table } from '../src/office/table.ts'
const ORDER = 'sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing legacyDrawingHF picture oleObjects controls webPublishItems tableParts extLst'.split(' ')
it('Excel: Mitgenommene Angaben stehen in der vorgeschriebenen Reihenfolge und bleiben beim wiederholten Speichern gleich', async () => {
  const t = { format: 'dmtable', version: 1, lang: 'de', keep: { bf: { ff: 'Arial', fs: 12 }, cp: { iterate: '1' }, doc: { co: 'x' }, nm: [{ n: 'Q', f: 'S!A1' }] }, names: { T: { f: 'S!$D$1:$E$3', cols: ['a', 'b'], ts: { n: 'TableStyleMedium2' } }, L: { f: 'S!$A$1', lo: 's' } }, sheets: [{ id: 's', name: 'S',
    cells: { A1: { v: 1, u: 'https://a.de', s: { fx: 'p:darkGrid:FF0000:-', bg: '#FF8080', px: 'uhqfjr', b: true } }, B2: { f: 'L*2' }, D1: { v: 'a' }, E1: { v: 'b' }, D2: { v: 1 }, E2: { v: 2 }, D3: { v: 1 }, E3: { v: 2 } },
    cols: { 0: 24, 3: 100 }, rows: { 0: 12 }, freeze: { r: 1, c: 0 }, merges: { G1: [1, 2] }, comments: {}, images: { pabcd: { f: '', r: 5, c: 5, x: 1, y: 1, w: 200, h: 100, ch: { k: 'col', src: 'D1:E3' } } }, hidden: { col: [[6, 6]] },
    outline: { row: { 2: 1 }, col: { 1: 1 }, above: true }, print: { margins: { left: '1' }, page: { orientation: 'landscape' }, hf: { oddHeader: 'x' }, rowBreaks: [2], colBreaks: [2], fit: true },
    conds: undefined, own: { v: { zoomScale: '90' }, tab: '#112233', f: { baseColWidth: '10' }, w: [[8, 16383, 12]], cs: [[0, 2, { bg: '#ffffaa' }], [10, 12, { b: true }]], rs: [[4, 6, { i: true }]], pl: ['B5'], xw: { 0: 1.5 }, xh: { 0: 3 }, ig: [{ a: [[0, 0, 3, 0]], k: { formula: '1' } }], tip: { A1: { u: 'https://a.de', t: 'hi' } } } }] } as unknown as Table
  const r = await exportXlsx(t), z = openZip(r.data, { file: 5e7, unpacked: 3e8, entries: 5000, cells: 3e5 } as never), dec = new TextDecoder()
  for (const n of z.names) if (/\.(xml|rels)$/.test(n)) scan(dec.decode((await z.read(n))!), {})
  const x = dec.decode((await z.read('xl/worksheets/sheet1.xml'))!), top: string[] = []; let d = 0
  scan(x, { open(n) { if (d++ === 1) top.push(n) }, close() { d-- } })
  assert.deepEqual(top, [...top].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)))
  const y = await importSheet('a.xlsx', r.data, 'de', undefined, true); assert.deepEqual([r.notes, y.notes], [[], []])
  // Mehrmals gespeichert bleibt alles gleich
  const again = async (from: Table) => { const o = await exportXlsx(from), z = openZip(o.data, { file: 5e7, unpacked: 3e8, entries: 5000, cells: 3e5 } as never), text = await Promise.all(['xl/worksheets/sheet1.xml', 'xl/workbook.xml', 'xl/styles.xml'].map(async n => dec.decode((await z.read(n))!))); return { text, table: (await importSheet('a.xlsx', o.data, 'de', undefined, true)).table } }
  const two = await again(y.table), three = await again(two.table), four = await again(three.table)
  assert.deepEqual(three.text, two.text); assert.deepEqual(four.text, two.text)
})
// [/feature:xlsxkeep]
