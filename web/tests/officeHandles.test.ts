import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fillChoices, fillOps, fillTarget, fillWithin } from '../src/office/fill.ts'
import { movedPos, movedSel } from '../src/office/follow.ts'
import { at, run } from '../src/office/grid.ts'
import { isCovered, mergeOps, mergesOf, unmergeOps } from '../src/office/merge.ts'
import { findAll, replaceOps } from '../src/office/search.ts'
import { apply, type Cell, compute, type Op, type Sheet, type Table } from '../src/office/table.ts'

const sheet = (cells: Record<string, Cell>, more: Partial<Sheet> = {}): Sheet => ({ id: 's', name: 'Eins', cells, ...more })
const table = (s: Sheet): Table => ({ format: 'dmtable', version: 1, sheets: [s, { id: 'z', name: 'Zwei', cells: { A1: { v: 'Miete' } } }] })
const both = (t: Table, ops: Op[]) => { const r = run(t, ops); assert.deepEqual(r.step.back.reduce(apply, r.table), t); return r.table.sheets[0] }

describe('Zellen verbinden', () => {
  it('der erste Inhalt bleibt, weitere entfallen, Rückgängig holt alles zurück', () => {
    const t = table(sheet({ B1: { v: 5, s: { nf: { k: 'cur' } } }, A2: { v: 'x' }, B2: { v: 'y' } })), r = mergeOps(t.sheets[0], { r1: 0, c1: 0, r2: 1, c2: 1 }, { center: true }), s = both(t, r.ops)
    assert.equal(r.dropped, 2); assert.deepEqual(s.merges, { A1: [2, 2] }); assert.equal(s.cells.A1.v, 5); assert.deepEqual(s.cells.A1.s, { nf: { k: 'cur' }, al: 'center' }); assert.deepEqual([s.cells.B1.v, s.cells.A2, s.cells.B2], [undefined, undefined, undefined])
  })
  it('zeilenweise, über vorhandenem Verbund, auflösen', () => {
    const t = table(sheet({ A1: { v: 1 }, A2: { v: 2 } }, { merges: { B1: [2, 2] } })), s = both(t, mergeOps(t.sheets[0], { r1: 0, c1: 0, r2: 1, c2: 2 }, { rows: true }).ops)
    assert.deepEqual(s.merges, { A1: [1, 3], A2: [1, 3] }); assert.equal(both(table(s), unmergeOps(s, { r1: 0, c1: 1, r2: 1, c2: 1 })).merges, undefined)
  })
  it('Auswahl wächst über angeschnittene; Überschneidungen gelten überall gleich', () => {
    const m = mergesOf(sheet({}, { merges: { B2: [2, 2], C3: [2, 2] } })); assert.deepEqual(m.list, [{ r1: 1, c1: 1, r2: 2, c2: 2 }])
    assert.deepEqual(m.grow({ r1: 0, c1: 0, r2: 1, c2: 1 }), { r1: 0, c1: 0, r2: 2, c2: 2 }); assert.ok(isCovered(m, 2, 2)); assert.ok(!isCovered(m, 1, 1))
  })
})
describe('Reihe wählen', () => {
  const s = sheet({ A1: { v: 46023, s: { nf: { k: 'date' } } }, B1: { v: 7 }, C1: { v: 'Text' } })
  it('Datum: Reihen zur Auswahl, gewählt wird monatlich', () => {
    const src = { r1: 0, c1: 0, r2: 0, c2: 2 }, to = { ...fillTarget(src, 2, 0)! }, all = fillChoices(s, src, to); assert.equal(all[0].k, 'days')
    const m = all.find(x => x.k === 'months' && x.step === 1)!, c = (fillOps(s, src, to, false, m).find(o => o.t === 'val') as Extract<Op, { t: 'val' }>).c
    assert.deepEqual([c.A2, c.A3, c.B2, c.C2], [{ v: 46054 }, { v: 46082 }, { v: 7 }, { v: 'Text' }])
  })
  it('Startwerte und Ziel zusammen markiert', () => {
    assert.deepEqual(fillWithin(s, { r1: 0, c1: 0, r2: 4, c2: 0 }), { src: { r1: 0, c1: 0, r2: 0, c2: 0 }, to: { axis: 'row', dir: 1, box: { r1: 1, c1: 0, r2: 4, c2: 0 } } })
    assert.equal(fillWithin(s, { r1: 0, c1: 1, r2: 0, c2: 5 })!.to.axis, 'col'); assert.equal(fillWithin(s, { r1: 5, c1: 0, r2: 6, c2: 0 }), null); assert.equal(fillWithin(s, { r1: 0, c1: 0, r2: 0, c2: 2 }), null)
  })
})
describe('Auswahl mitführen', () => {
  it('einfügen, löschen, sortieren', () => {
    const ins: Op = { t: 'ins', s: 's', axis: 'row', at: 2, n: 3 }, del: Op = { t: 'del', s: 's', axis: 'row', at: 1, n: 3 }
    assert.deepEqual(movedPos({ row: 2, col: 1 }, ins, 's'), { row: 5, col: 1 }); assert.deepEqual(movedPos({ row: 2, col: 1 }, ins, 'z'), { row: 2, col: 1 }); assert.equal(movedPos({ row: 2, col: 1 }, del, 's'), null)
    assert.deepEqual(movedSel({ a: { row: 4, col: 0 }, f: { row: 0, col: 1 } }, del, 's'), { a: { row: 1, col: 0 }, f: { row: 0, col: 1 } }); assert.deepEqual(movedSel(at(2, 0), del, 's'), at(1, 0))
    assert.deepEqual(movedSel(at(0, 0), { t: 'sort', s: 's', r: 0, c1: 0, c2: 1, from: [2, 1, 0] }, 's'), at(2, 0))
  })
})
describe('Suchen und Ersetzen', () => {
  const t = table(sheet({ A1: { v: 'Miete 2026' }, B2: { v: 1234.5, s: { nf: { k: 'cur', cur: 'EUR' } } }, A3: { f: 'SUM(B2,1)' }, C1: { v: 'miete' }, A4: { v: 'a.c' }, A5: { v: 'abc' } })), v = compute(t)
  const keys = (q: object) => findAll(t, v, 's', { text: 'miete', ...q }, 'de').map(h => h.s + h.key)
  it('Treffer in Leserichtung, Schreibung, ganze Zelle, alle Blätter, Ausgefiltertes nicht', () => {
    assert.deepEqual(keys({}), ['sA1', 'sC1']); assert.deepEqual(keys({ exact: true }), ['sC1']); assert.deepEqual(keys({ whole: true }), ['sC1']); assert.deepEqual(keys({ all: true }), ['sA1', 'sC1', 'zA1'])
    assert.deepEqual(keys({ text: 'a.c' }), ['sA4']); assert.deepEqual(keys({ text: '1.234,50' }), ['sB2']); assert.deepEqual(keys({ text: 'summe' }), []); assert.deepEqual(keys({ text: 'summe', formulas: true }), ['sA3'])
    assert.deepEqual(findAll(t, v, 's', { text: 'miete' }, 'de', { s: new Set([0]) }), [])
  })
  it('ersetzt im eingegebenen Inhalt, Formeln nur auf Wunsch, $ ohne Sonderbedeutung', () => {
    const go = (text: string, by: string, o: object = {}) => { const q = { text, ...o }, r = replaceOps(t, findAll(t, v, 's', q, 'de'), q, by, 'de'); return [r.n, both(t, r.ops).cells] as const }
    assert.equal(go('miete', '$& neu')[1].A1.v, '$& neu 2026'); assert.equal(go('1234', '99')[0], 0); assert.equal(go('summe', 'MITTELWERT')[0], 0); assert.equal(go('summe', 'MITTELWERT', { formulas: true })[1].A3.f, 'AVERAGE(B2,1)')
  })
})
