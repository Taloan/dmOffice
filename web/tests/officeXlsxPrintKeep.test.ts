// [feature:xlsxprint]
// Druckeinstellungen und Gliederung bleiben beim Umwandeln und Speichern erhalten und wandern bei Zeilen- und Spaltenänderungen mit
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply as applyOp, invert, readTable, type Op, type Table, writeTable } from '../src/office/table.ts'
import { afterUngroup, outlineDepth, groupOp, groupsOf, levelOps, toggleOps } from '../src/office/outline.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const T: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's0', name: 'S0', cells: { A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, A4: { v: 4 } } }] }
const NAMES = '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">S0!$A$1:$B$4</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">S0!$A:$A,S0!$1:$1</definedName></definedNames>'
const PRINT = '<printOptions gridLines="1"/><pageMargins left="0.5" right="0.5" top="1" bottom="1" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddHeader>&amp;CKopf</oddHeader><oddFooter>&amp;P</oddFooter></headerFooter><rowBreaks count="1" manualBreakCount="1"><brk id="2" max="16383" man="1"/></rowBreaks><colBreaks count="1" manualBreakCount="1"><brk id="1" max="1048575" man="1"/></colBreaks>'

async function parts(change: (name: string, xml: string) => string) {
  const out = await exportXlsx(T), zip = openZip(out.data, LIMITS), files: [string, string | Uint8Array][] = []
  for (const n of zip.names) { const d = (await zip.read(n))!; files.push([n, /\.(xml|rels)$/.test(n) ? change(n, new TextDecoder().decode(d)) : d]) }
  return makeZip(files)
}
const sheet = (f: (x: string) => string) => (n: string, x: string) => n === 'xl/worksheets/sheet1.xml' ? f(x) : x
const full = (n: string, x: string) => n === 'xl/workbook.xml' ? x.replace('</workbook>', NAMES + '</workbook>') : sheet(y => y
  .replace('<sheetViews>', '<sheetPr><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews>')
  .replace('<sheetFormatPr', '<sheetFormatPr outlineLevelRow="2" outlineLevelCol="1"')
  .replace(/<row r="2"/, '<row r="2" outlineLevel="1"').replace(/<row r="3"/, '<row r="3" outlineLevel="2" hidden="1"')
  .replace('<sheetData>', '<cols><col min="2" max="2" width="9" outlineLevel="1" customWidth="1"/></cols><sheetData>')
  .replace('</worksheet>', PRINT + '</worksheet>'))(n, x)
const read = async (data: Uint8Array, print = true) => importSheet('a.xlsx', data, 'de', LIMITS, print)
const text = async (b: Uint8Array, name: string) => new TextDecoder().decode((await openZip(b, LIMITS).read(name))!)

describe('Excel: Druck und Gliederung bleiben erhalten', () => {
  it('Einlesen: alles im Blatt, keine Hinweise', async () => {
    const r = await read(await parts(full)), s = r.table.sheets[0]
    assert.deepEqual(r.notes, [])
    assert.deepEqual(s.print?.area, [[0, 0, 3, 1]])
    assert.deepEqual(s.print?.rows, [0, 0]); assert.deepEqual(s.print?.cols, [0, 0])
    assert.deepEqual(s.print?.rowBreaks, [2]); assert.deepEqual(s.print?.colBreaks, [1])
    assert.equal(s.print?.fit, true); assert.equal(s.print?.page?.orientation, 'landscape'); assert.equal(s.print?.margins?.left, '0.5')
    assert.equal(s.print?.hf?.oddHeader, '&CKopf'); assert.equal(s.print?.opts?.gridLines, '1')
    assert.deepEqual(s.outline?.row, { 1: 1, 2: 2 }); assert.deepEqual(s.outline?.col, { 1: 1 }); assert.equal(s.outline?.above, true)
    assert.equal(outlineDepth(s, 'row'), 2)
  })
  it('Schalter aus: wie bisher Hinweise, nichts gespeichert', async () => {
    const r = await read(await parts(full), false)
    assert.deepEqual(r.notes.map(n => n.k).sort(), ['outline', 'print'])
    assert.equal(r.table.sheets[0].print, undefined); assert.equal(r.table.sheets[0].outline, undefined)
  })
  it('Umwandeln in .dmtable und zurück: Text und Rückweg ohne Verlust', async () => {
    const r = await read(await parts(full)), back = readTable(writeTable(r.table), 'S', 'de')
    assert.deepEqual(back.sheets[0].print, r.table.sheets[0].print); assert.deepEqual(back.sheets[0].outline, r.table.sheets[0].outline)
    const out = await exportXlsx(back), again = await read(out.data)
    assert.deepEqual(again.notes, []); assert.deepEqual(again.table.sheets[0].print, r.table.sheets[0].print); assert.deepEqual(again.table.sheets[0].outline, r.table.sheets[0].outline)
    const x = await text(out.data, 'xl/worksheets/sheet1.xml'), w = await text(out.data, 'xl/workbook.xml')
    assert.match(x, /<outlinePr summaryBelow="0"\/><pageSetUpPr fitToPage="1"\/>/); assert.match(x, /outlineLevelRow="2" outlineLevelCol="1"/)
    assert.match(x, /<headerFooter><oddHeader>&amp;CKopf<\/oddHeader>/); assert.match(x, /<brk id="2" max="16383" man="1"\/>/)
    assert.match(w, /_xlnm\.Print_Area" localSheetId="0">'S0'!\$A\$1:\$B\$4</); assert.match(w, /_xlnm\.Print_Titles" localSheetId="0">'S0'!\$A:\$A,'S0'!\$1:\$1</)
    assert.ok(x.indexOf('<pageMargins') < x.indexOf('<pageSetup') && x.indexOf('<pageSetup') < x.indexOf('<rowBreaks') && x.indexOf('<rowBreaks') < x.indexOf('<colBreaks'))
  })
  it('zugeklappte Gruppe: collapsed an der Zusammenfassung', async () => {
    const r = await read(await parts(full)), out = await exportXlsx(r.table), x = await text(out.data, 'xl/worksheets/sheet1.xml')
    assert.match(x, /<row r="2" outlineLevel="1"/)
    assert.match(x, /<row r="3"[^>]*outlineLevel="2"/)
  })
  it('Zeilen einfügen und löschen verschieben Bereich, Umbruch und Ebenen', async () => {
    const t = (await read(await parts(full))).table, id = t.sheets[0].id
    const ins = applyOp(t, { t: 'ins', s: id, axis: 'row', at: 0, n: 2 } as Op)
    assert.deepEqual(ins.sheets[0].print?.area, [[2, 0, 5, 1]]); assert.deepEqual(ins.sheets[0].print?.rowBreaks, [4]); assert.deepEqual(ins.sheets[0].outline?.row, { 3: 1, 4: 2 })
    const del = applyOp(t, { t: 'del', s: id, axis: 'row', at: 0, n: 4 } as Op)
    assert.equal(del.sheets[0].print?.area, undefined); assert.equal(del.sheets[0].print?.rowBreaks, undefined); assert.equal(del.sheets[0].outline?.row, undefined)
    assert.equal(del.sheets[0].print?.page?.orientation, 'landscape')
    const insc = applyOp(t, { t: 'ins', s: id, axis: 'col', at: 0, n: 1 } as Op)
    assert.deepEqual(insc.sheets[0].print?.area, [[0, 1, 3, 2]]); assert.deepEqual(insc.sheets[0].outline?.col, { 2: 1 }); assert.deepEqual(insc.sheets[0].print?.colBreaks, [2])
  })
})

describe('Gruppieren im Modell', () => {
  const base = (): Table => structuredClone(T)
  it('Gruppieren, Ebene tiefer, Aufheben, Rückgängig', () => {
    let t = base(); const id = t.sheets[0].id
    const up = groupOp(t.sheets[0], 'row', 1, 2, true)!
    t = applyOp(t, up); assert.deepEqual(t.sheets[0].outline?.row, { 1: 1, 2: 1 })
    t = applyOp(t, groupOp(t.sheets[0], 'row', 2, 2, true)!); assert.deepEqual(t.sheets[0].outline?.row, { 1: 1, 2: 2 })
    assert.deepEqual(groupsOf(t.sheets[0], 'row').map(g => [g.l, g.a, g.b, g.sum]), [[1, 1, 2, 3], [2, 2, 2, 3]])
    const down = groupOp(t.sheets[0], 'row', 1, 2, false)!
    const undo = invert(t, down)
    t = applyOp(t, down); assert.deepEqual(t.sheets[0].outline?.row, { 2: 1 })
    for (const op of undo) t = applyOp(t, op)
    assert.deepEqual(t.sheets[0].outline?.row, { 1: 1, 2: 2 })
    assert.ok(id)
  })
  it('Zuklappen und Aufklappen über Ausblenden, Ebenenknöpfe', () => {
    let t = base(); const id = t.sheets[0].id
    t = applyOp(t, groupOp(t.sheets[0], 'row', 1, 2, true)!)
    const g = groupsOf(t.sheets[0], 'row')[0]; assert.equal(g.closed, false)
    for (const op of toggleOps(t.sheets[0], 'row', g)) t = applyOp(t, op)
    assert.equal(groupsOf(t.sheets[0], 'row')[0].closed, true)
    for (const op of toggleOps(t.sheets[0], 'row', groupsOf(t.sheets[0], 'row')[0])) t = applyOp(t, op)
    assert.equal(groupsOf(t.sheets[0], 'row')[0].closed, false)
    for (const op of levelOps(t.sheets[0], 'row', 0)) t = applyOp(t, op)
    assert.equal(groupsOf(t.sheets[0], 'row')[0].closed, true)
    const ungroup = groupOp(t.sheets[0], 'row', 1, 2, false)!
    t = applyOp(t, ungroup); for (const op of afterUngroup({ ...t.sheets[0], outline: { row: { 1: 1, 2: 1 } } }, ungroup)) t = applyOp(t, op)
    assert.equal(t.sheets[0].outline, undefined); assert.equal(t.sheets[0].hidden?.row, undefined); assert.ok(id)
  })
  it('zugeklappt gespeichert: collapsed und hidden in der Datei', async () => {
    let t = base()
    t = applyOp(t, groupOp(t.sheets[0], 'row', 1, 2, true)!)
    for (const op of toggleOps(t.sheets[0], 'row', groupsOf(t.sheets[0], 'row')[0])) t = applyOp(t, op)
    const x = await text((await exportXlsx(t)).data, 'xl/worksheets/sheet1.xml')
    assert.match(x, /<row r="2" outlineLevel="1" hidden="1"/); assert.match(x, /<row r="4" collapsed="1"/)
    assert.deepEqual((await read((await exportXlsx(t)).data)).table.sheets[0].outline?.row, { 1: 1, 2: 1 })
  })
})
// [/feature:xlsxprint]

describe('Excel: Ränder mit vielen Nachkommastellen', () => {
  it('bleiben erhalten', async () => {
    const { readPrint } = await import('../src/office/outline.ts')
    assert.deepEqual(readPrint({ margins: { left: '0.41666666666666669', top: '0.70000000000000007' } }), { margins: { left: '0.41666666666666669', top: '0.70000000000000007' } })
  })
})
