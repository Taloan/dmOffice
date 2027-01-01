// Feste Fehlerwerte: aus einer Datei gelesen oder als Wert eingefügt, bleiben sie Fehler und werden nicht zu Text
import assert from 'node:assert/strict'
import test from 'node:test'
import { compute } from '../src/office/compute.ts'
import { fillOps } from '../src/office/fill.ts'
import { type Clip, keysOf, noLook, paintOps, pasteOps, typeOps } from '../src/office/grid.ts'
import { contentOnly, valuesAt, wished } from '../src/office/pasteSpecial.ts'
import { apply, editCell, emptyTable, invert, type Op, type Sheet, show, type Table } from '../src/office/table.ts'
import { exportOds, exportXlsx, importSheet } from '../src/office/xlsx/index.ts'

const table = (cells: object): Table => { const t = emptyTable('Blatt', 'de'); return { ...t, sheets: [{ ...t.sheets[0], cells: cells as never }] } }
const val = (t: Table, k: string) => compute(t)[t.sheets[0].id].get(k)
const run = (t: Table, ops: Op[]) => ops.reduce((x, o) => apply(x, o), t)
const box = (r1: number, c1: number, r2 = r1, c2 = c1) => ({ r1, c1, r2, c2 })
const NA = { v: '#N/A', s: { px: 'e' } }
const cells = () => table({ A1: NA, A2: { v: '#N/A' }, A3: { v: 5 }, B1: { f: 'ISNA(A1)' }, B2: { f: 'ISNA(A2)' }, B3: { f: 'SUM(A1:A3)' }, B4: { f: 'IFERROR(A1,"leer")' } })

test('Ein fester Fehlerwert rechnet als Fehler, gleich lautender Text bleibt Text', () => {
  const t = cells()
  assert.deepEqual(val(t, 'A1'), { err: '#N/A' }); assert.equal(val(t, 'A2'), '#N/A')
  assert.deepEqual(['B1', 'B2', 'B3', 'B4'].map(k => val(t, k)), [true, false, { err: '#N/A' }, 'leer'])
  assert.equal(show(val(t, 'A1'), undefined, 'de'), '#NV'); assert.equal(editCell(t.sheets[0].cells.A1, 'de'), '#NV'); assert.equal(editCell(t.sheets[0].cells.A1, 'en'), '#N/A')
})
test('Überschreiben, unverändert bestätigen, zurücknehmen', () => {
  const t = cells(), s = t.sheets[0], five = run(t, typeOps(s, { A1: '7' }, 'de'))
  compute(t)
  assert.equal(val(five, 'A1'), 7); assert.equal(val(five, 'B1'), false)
  assert.deepEqual(val(run(t, typeOps(s, { A1: '#NV' }, 'de')), 'A1'), { err: '#N/A' })
  assert.equal(val(run(t, typeOps(s, { A2: '#NV' }, 'de')), 'A2'), '#NV', 'eine gewöhnliche Zelle nimmt Text')
  const op: Op = { t: 'style', s: s.id, c: { A2: { px: 'e' } } }, on = apply(t, op)
  assert.deepEqual(val(on, 'A2'), { err: '#N/A' }, 'auch wenn die Werte davor schon gerechnet waren'); assert.equal(val(run(on, invert(t, op)), 'A2'), '#N/A')
})
test('Formatierung entfernen, Format übertragen und Ausfüllen lassen den Fehlerwert stehen', () => {
  const t = table({ A1: { v: '#DIV/0!', s: { px: 'e', b: true } }, B1: { v: 1, s: { i: true } } }), s = t.sheets[0], bad = { err: '#DIV/0!' }
  const bare = run(t, noLook(s, ['A1', 'B1'])); assert.deepEqual(val(bare, 'A1'), bad); assert.deepEqual(bare.sheets[0].cells, { A1: { v: '#DIV/0!', s: { px: 'e' } }, B1: { v: 1 } })
  const look = run(t, paintOps(s, box(0, 0), [[{ i: true }]])); assert.deepEqual(val(look, 'A1'), bad); assert.deepEqual(look.sheets[0].cells.A1.s, { i: true, px: 'e' })
  assert.deepEqual(val(run(t, fillOps(s, box(0, 0), { box: box(0, 0, 2, 0), axis: 'row', dir: 1 })), 'A3'), bad)
})
const copied = (t: Table, b: ReturnType<typeof box>): Clip => {
  const s = t.sheets[0], v = compute(t), keys = Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => keysOf({ ...b, r1: b.r1 + i, r2: b.r1 + i }))
  return { text: 'x', sheet: s.id, box: b, cells: keys.map(r => r.map(k => s.cells[k] ?? null)), ...valuesAt(v, s.id, keys, k => v[s.id].get(k)) }
}
test('Nur Werte einfügen: Das Ergebnis einer Formel und ein fester Fehlerwert kommen als Fehler an', () => {
  const t = table({ A1: { f: '1/0' }, A2: { f: 'NA()', s: { nf: { k: 'pct' } } }, A3: NA, A4: { v: 'x' }, C2: { v: 1, s: { b: true, px: 'u' } }, D1: { f: 'ISERROR(C1)' } }), s: Sheet = t.sheets[0]
  for (const swap of [false, true]) {
    const x = wished({ kind: 'values', swap }, { clip: copied(t, box(0, 0, 3, 0)), table: null, text: '' }, { row: 0, col: 2 }, 'de', true, 1000) as { clip: Clip }
    const r = pasteOps(t, s, box(0, 2), x.clip), out = run(t, contentOnly(s, r.box, r.ops)), at = swap ? ['C1', 'D1', 'E1', 'F1'] : ['C1', 'C2', 'C3', 'C4']
    assert.deepEqual(at.map(k => val(out, k)), [{ err: '#DIV/0!' }, { err: '#N/A' }, { err: '#N/A' }, 'x'])
    if (!swap) { assert.equal(val(out, 'D1'), true); assert.deepEqual(out.sheets[0].cells.C2, { v: '#N/A', s: { b: true, px: 'ue', nf: { k: 'pct' } } }) }
  }
})
test('Speichern und wieder öffnen: als Excel wie als OpenDocument bleibt es ein Fehler', async () => {
  const t = cells(), x = await importSheet('a.xlsx', (await exportXlsx(t)).data, 'de'), o = await exportOds(t), y = await importSheet('a.ods', o.data, 'de')
  assert.deepEqual(o.notes, [])
  for (const b of [x.table, y.table]) assert.deepEqual(['A1', 'A2', 'B1', 'B2'].map(k => val(b, k)), [{ err: '#N/A' }, '#N/A', true, false])
})
