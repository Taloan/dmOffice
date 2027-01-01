// [feature:tableformat]
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { run } from '../src/office/grid.ts'
import { sheetSpots } from '../src/office/rows.ts'
import { useTableFormat } from '../src/office/tabMode.ts'
import { insertOps } from '../src/office/tabOps.ts'
import { spotOf } from '../src/office/tabRows.ts'
import { type Cell, compute, type Name, type Op, readTable, type Table } from '../src/office/table.ts'
import { tablePreview } from '../src/office/tablePreview.ts'

useTableFormat(() => true)
const list = (more: Partial<Name> = {}, extra: Record<string, Cell> = {}): Table => ({
  format: 'dmtable', version: 1, lang: 'de',
  sheets: [{ id: 's', name: 'T', cells: { A1: { v: 'Was' }, B1: { v: 'Menge' }, A2: { v: 'Holz' }, B2: { v: 2 }, A3: { v: 'Leim' }, B3: { v: 3 }, ...extra } }],
  names: { Posten: { f: 'T!$A$1:$B$3', cols: ['Was', 'Menge'], fb: true, ts: { n: 'TableStyleMedium2', rs: true }, ...more } }
})
const gap = (axis: 'row' | 'col', at: number): Op[] => [{ t: 'ins', s: 's', axis, at, n: 1 } as Op]
const box = (t: Table) => { const b = spotOf(t, 'Posten')!.box; return [b.r1, b.c1, b.r2, b.c2] }
const after = (t: Table, axis: 'row' | 'col', at: number, name?: string) => {
  const r = run(t, insertOps(t, 's', axis, at, 1, gap(axis, at), name))
  assert.deepEqual(run(r.table, r.step.back).table, t)
  return r.table
}

describe('Zeilen und Spalten an der Tabelle einfügen', () => {
  it('mitten darin wächst die Tabelle', () => assert.deepEqual(box(after(list(), 'row', 2)), [0, 0, 3, 1]))
  it('am unteren Rand nur, wenn sie gemeint ist', () => {
    assert.deepEqual(box(after(list(), 'row', 3)), [0, 0, 2, 1])
    assert.deepEqual(box(after(list(), 'row', 3, 'Posten')), [0, 0, 3, 1])
  })
  it('über den Überschriften rückt sie nach unten', () => assert.deepEqual(box(after(list(), 'row', 0, 'Posten')), [1, 0, 3, 1]))
  it('rechts daneben bekommt die neue Spalte eine Überschrift', () => {
    const t = after(list(), 'col', 2, 'Posten')
    assert.deepEqual(box(t), [0, 0, 2, 2])
    assert.equal(t.names!.Posten.cols!.length, 3); assert.equal(t.sheets[0].cells.C1.v, t.names!.Posten.cols![2])
  })
  it('eine berechnete Spalte gilt auch in der neuen Zeile', () => {
    const t = after(list({ f: 'T!$A$1:$C$3', cols: ['Was', 'Menge', 'Doppelt'], col: { 2: { k: 'B2*2' } } } as Partial<Name>, { C1: { v: 'Doppelt' }, C2: { f: 'B2*2' }, C3: { f: 'B3*2' } }), 'row', 2)
    assert.equal(t.sheets[0].cells.C3.f, 'B3*2'); assert.equal(t.sheets[0].cells.C4.f, 'B4*2')
  })
})

describe('Filter des Blatts', () => {
  it('ohne Filter keine Knöpfe, sonst Bereich, setzen und alles zeigen', () => {
    const t = list(); assert.deepEqual(sheetSpots(t.sheets[0], new Map()), [])
    const u = readTable(JSON.stringify({ ...list(), names: undefined, sheets: [{ ...list().sheets[0], filter: { r: 0, r2: 2, c1: 0, c2: 1 } }] }), 'x')
    const s = () => sheetSpots(u.sheets[0], compute(u).s)[0]
    assert.deepEqual([s().head, s().r1, s().r2, s().c1, s().c2, s().clear()], [0, 1, 2, 0, 1, []])
    const v = run(u, [s().set(0, ['Holz'])]).table, x = sheetSpots(v.sheets[0], compute(v).s)[0]
    assert.deepEqual(Object.keys(x.hide), ['0']); assert.equal(x.clear().length, 1)
    assert.deepEqual(run(v, x.clear()).table, u)
  })
})

describe('Vorschau einer Tabellenvorlage', () => {
  const svg = (n: string, o = {}) => decodeURIComponent(tablePreview({ n, rs: true }, undefined, 60, 44, o))
  it('zeigt Farben der Vorlage und unterscheidet Überschrift und Summenzeile', () => {
    assert.match(svg('TableStyleMedium2'), /#4472c4/i)
    assert.notEqual(svg('TableStyleMedium2'), svg('TableStyleMedium2', { head: false }))
    assert.notEqual(svg('TableStyleMedium2'), svg('TableStyleMedium2', { total: true }))
  })
  it('jede eingebaute Vorlage ergibt ein Bild ohne ungültige Maße', () => {
    for (const [k, n] of [['Light', 21], ['Medium', 28], ['Dark', 11]] as const) for (let i = 1; i <= n; i++) assert.doesNotMatch(svg(`TableStyle${k}${i}`), /NaN|undefined|="-/)
  })
})
// [/feature:tableformat]
