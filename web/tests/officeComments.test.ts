// Ausgeblendete Zeilen, Spalten und Blätter sowie Kommentare: Einzelschritte, Rückgängig, gleichzeitige Änderungen, Rechnen
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { allComments, type Comment, repliesOf } from '../src/office/comments.ts'
import { pasteOps, run, usedOf } from '../src/office/grid.ts'
import { cutSpans, hiddenSet, hideOps, shownSheets, tidySpans } from '../src/office/hide.ts'
import { insertClipOps } from '../src/office/insertClip.ts'
import { mergeOps } from '../src/office/merge.ts'
import { sortOp } from '../src/office/rows.ts'
import { apply, compute, type Op, preview, readTable, type Sheet, type Table, transformAll, writeTable } from '../src/office/table.ts'

const T = (cells: Sheet['cells'] = {}, more: Partial<Sheet> = {}): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'Eins', cells, ...more }, { id: 'z', name: 'Zwei', cells: {} }] })
const all = (t: Table, ops: Op[]) => ops.reduce(apply, t)
/** Schritte und danach Rückgängig: der alte Stand */
const there = (t: Table, ops: Op[]) => { const r = run(t, ops); assert.deepEqual(all(r.table, r.step.back), t); return r.table }
const hide = (at: number, n = 1, on = true, axis: 'row' | 'col' = 'row'): Op => ({ t: 'hide', s: 's', axis, at, n, on })
const c = (id: string, t = id, more: Partial<Comment> = {}): Comment => ({ id, t, by: 'Anna', at: '2026-12-16T10:00:00Z', ...more })
const note = (k: string, x: unknown, s = 's'): Op => ({ t: 'comment', s, c: { [k]: x } }) as Op

describe('Ausblenden', () => {
  it('Bereiche fassen zusammen und lassen sich teilen', () => {
    assert.deepEqual(tidySpans([[5, 6], [1, 2], [3, 3], [6, 9]]), [[1, 3], [5, 9]])
    assert.deepEqual(cutSpans([[1, 9]], 3, 5), [[1, 2], [6, 9]])
    let t = there(T(), [hide(2, 3), hide(7)])
    assert.deepEqual(t.sheets[0].hidden, { row: [[2, 4], [7, 7]] })
    t = there(t, [hide(3, 1, false)]); assert.deepEqual(t.sheets[0].hidden, { row: [[2, 2], [4, 4], [7, 7]] })
    t = there(t, [hide(0, 100000, false)]); assert.equal('hidden' in t.sheets[0], false)
    assert.deepEqual(hideOps(T({}, { hidden: { row: [[2, 4]] } }).sheets[0], 'row', 1, 6, true).length, 2)
    assert.equal(hideOps(T({}, { hidden: { row: [[2, 4]] } }).sheets[0], 'row', 3, 4, true).length, 0)
  })
  it('wandert beim Einfügen und Löschen mit und kommt mit Rückgängig genau so zurück', () => {
    const t = T({}, { hidden: { row: [[2, 4], [8, 8]], col: [[1, 1]] } })
    assert.deepEqual(there(t, [{ t: 'ins', s: 's', axis: 'row', at: 2, n: 2 }]).sheets[0].hidden!.row, [[4, 6], [10, 10]])
    assert.deepEqual(there(t, [{ t: 'ins', s: 's', axis: 'row', at: 3, n: 1 }]).sheets[0].hidden!.row, [[2, 5], [9, 9]])
    assert.deepEqual(there(t, [{ t: 'ins', s: 's', axis: 'row', at: 5, n: 1 }]).sheets[0].hidden!.row, [[2, 4], [9, 9]])
    assert.deepEqual(there(t, [{ t: 'del', s: 's', axis: 'row', at: 3, n: 5 }]).sheets[0].hidden!.row, [[2, 3]])
    assert.deepEqual(there(t, [{ t: 'del', s: 's', axis: 'row', at: 5, n: 3 }]).sheets[0].hidden!.row, [[2, 5]])
    assert.equal(there(t, [{ t: 'del', s: 's', axis: 'col', at: 1, n: 1 }]).sheets[0].hidden!.col, undefined)
  })
  it('gleichzeitig eingefügt, gelöscht, sortiert: gemeint sind dieselben Zeilen', () => {
    assert.deepEqual(transformAll(hide(4, 2), { t: 'ins', s: 's', axis: 'row', at: 1, n: 3 }, 'Eins'), [hide(7, 2)])
    assert.deepEqual(transformAll(hide(4, 2), { t: 'del', s: 's', axis: 'row', at: 5, n: 3 }, 'Eins'), [hide(4, 1)])
    assert.deepEqual(transformAll(hide(4, 2), { t: 'del', s: 's', axis: 'row', at: 4, n: 2 }, 'Eins'), [])
    assert.deepEqual(transformAll(hide(4, 2), { t: 'ins', s: 's', axis: 'col', at: 1, n: 3 }, 'Eins'), [hide(4, 2)])
    assert.deepEqual(transformAll(hide(1, 2), { t: 'sort', s: 's', r: 0, c1: 0, c2: 3, from: [3, 2, 1, 0] }, 'Eins'), [hide(1, 2)])
    assert.deepEqual(transformAll(hide(0, 2), { t: 'sort', s: 's', r: 1, c1: 0, c2: 3, from: [2, 1, 0] }, 'Eins'), [hide(0, 1), hide(3, 1)])
  })
  it('Sortieren lässt ausgeblendete Zeilen an ihrem Platz', () => {
    const t = T({ A1: { v: 4 }, A2: { v: 9 }, A3: { v: 2 }, A4: { v: 1 } }, { hidden: { row: [[1, 1]] } }), op = sortOp(t.sheets[0], compute(t).s, { r1: 0, r2: 3, c1: 0, c2: 0 }, [{ col: 0, desc: false }], 'de')!
    assert.deepEqual(['A1', 'A2', 'A3', 'A4'].map(k => there(t, [op]).sheets[0].cells[k].v), [1, 9, 2, 4])
  })
  it('TEILERGEBNIS: 1–11 zählt von Hand ausgeblendete Zeilen, 101–111 nicht, gefilterte nie', () => {
    const cells = { A1: { v: 'x' }, A2: { v: 1 }, A3: { v: 2 }, A4: { v: 4 }, C1: { f: 'SUBTOTAL(9,A2:A4)' }, C2: { f: 'SUBTOTAL(109,A2:A4)' }, C3: { f: 'SUM(A2:A4)' }, C5: { f: 'SUBTOTAL(102,A2:A4)' } }
    const got = (t: Table) => { const v = compute(t).s; return ['C1', 'C2', 'C3', 'C5'].map(k => v.get(k)) }
    assert.deepEqual(got(T(cells)), [7, 7, 7, 3])
    const t = T(cells, { hidden: { row: [[2, 2]], col: [[0, 0]] } })
    assert.deepEqual(got(t), [7, 5, 7, 2])
    assert.deepEqual(got(T(cells, { hidden: { row: [[2, 2]] }, filter: { r: 0, r2: 3, c1: 0, c2: 0, hide: { 0: ['n4'] } } })), [3, 1, 7, 1])
    assert.equal(preview(t, compute(t), 's', 'D1', 'SUBTOTAL(109,A2:A4)'), 5)
  })
  it('Blätter: eines bleibt sichtbar, auch beim Löschen des letzten sichtbaren', () => {
    const t = there(T(), [{ t: 'state', s: 'z', v: 'veryHidden' }])
    assert.deepEqual(shownSheets(t).map(s => s.id), ['s'])
    assert.equal(shownSheets(all(t, [{ t: 'state', s: 's', v: 'hidden' }])).length, 1)
    assert.deepEqual(there(t, [{ t: 'delSheet', s: 's' }]).sheets, [{ id: 'z', name: 'Zwei', cells: {} }])
    assert.equal(shownSheets(readTable(JSON.stringify({ ...T(), sheets: T().sheets.map(s => ({ ...s, state: 'hidden' })) }), 'x')).length, 1)
  })
  it('kopierte ganze Zeilen behalten ihren Zustand', () => {
    const t = T({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 } }, { hidden: { row: [[1, 1]] } }), clip = { text: '', sheet: 's', whole: 'row' as const, box: { r1: 0, r2: 2, c1: 0, c2: 0 }, cells: [[{ v: 1 }], [{ v: 2 }], [{ v: 3 }]] }
    assert.deepEqual(there(t, insertClipOps(t, 's', 'row', 5, clip)!.ops).sheets[0].hidden!.row, [[1, 1], [6, 6]])
    assert.deepEqual(there(t, insertClipOps(t, 's', 'row', 5, { ...clip, cut: true })!.ops).sheets[0].hidden!.row, [[3, 3]])
  })
  it('Dateien: ältere unverändert, Ungültiges fällt weg', () => {
    const old = JSON.stringify(T({ A1: { v: 1 } })); assert.equal(writeTable(readTable(old, 'x')), old)
    const s = readTable(JSON.stringify(T({}, { hidden: { row: [[3, 1], [2, 2], 'x'], col: [[0, 9999]] }, state: 'x', comments: { A1: c('eins'), B1: { t: 1 }, '??': c('zwei') } } as never)), 'x').sheets[0]
    assert.deepEqual([s.hidden, s.state, s.comments], [{ row: [[2, 2]] }, undefined, { A1: c('eins') }])
    assert.equal(hiddenSet(undefined).size, 0)
  })
})

describe('Kommentare', () => {
  it('anlegen, ändern, beantworten, erledigen, löschen', () => {
    let t = there(T(), [note('B2', c('eins'))])
    t = there(t, [note('B2', { t: 'neu' })]); t = there(t, [note('B2', { r: { ant1: { t: 'ja', by: 'Ben', at: '2026-12-16T11:00:00Z' } } })]); t = there(t, [note('B2', { done: true })])
    assert.deepEqual(t.sheets[0].comments, { B2: { ...c('eins', 'neu'), r: { ant1: { t: 'ja', by: 'Ben', at: '2026-12-16T11:00:00Z' } }, done: true } })
    t = there(t, [note('B2', { done: null, r: { ant1: null } })]); assert.deepEqual(t.sheets[0].comments!.B2, c('eins', 'neu'))
    assert.equal('comments' in there(t, [note('B2', null)]).sheets[0], false)
    assert.equal(all(T(), [note('B2', { r: { ant1: { t: 'ja' } } })]).sheets[0].comments, undefined)
  })
  it('zwei legen gleichzeitig einen an: der zweite wird zur Antwort', () => {
    const t = all(T(), [note('A1', c('eins')), note('A1', c('zwei', 'auch', { by: 'Ben' }))])
    assert.deepEqual([t.sheets[0].comments!.A1.t, repliesOf(t.sheets[0].comments!.A1).map(x => x[1].t)], ['eins', ['auch']])
    there(all(T(), [note('A1', c('eins'))]), [note('A1', c('zwei'))])
  })
  it('wandern beim Einfügen, Löschen, Sortieren, Ausschneiden und Verbinden', () => {
    const t = T({ A1: { v: 3 }, A2: { v: 1 } }, { comments: { A1: c('eins'), B2: c('zwei') } }), keys = (x: Table, i = 0) => Object.fromEntries(Object.entries(x.sheets[i].comments ?? {}).map(([k, v]) => [k, v.id]))
    assert.deepEqual(keys(there(t, [{ t: 'ins', s: 's', axis: 'row', at: 1, n: 2 }])), { A1: 'eins', B4: 'zwei' })
    assert.deepEqual(keys(there(t, [{ t: 'del', s: 's', axis: 'col', at: 0, n: 1 }])), { A2: 'zwei' })
    assert.deepEqual(keys(there(t, [{ t: 'sort', s: 's', r: 0, c1: 0, c2: 1, from: [1, 0] }])), { A2: 'eins', B1: 'zwei' })
    const clip = { text: '', sheet: 's', cut: true, box: { r1: 0, r2: 1, c1: 0, c2: 1 }, cells: [[{ v: 3 }, null], [{ v: 1 }, null]] }
    assert.deepEqual(keys(there(t, pasteOps(t, t.sheets[0], { r1: 1, r2: 1, c1: 1, c2: 1 }, clip).ops)), { B2: 'eins', C3: 'zwei' })
    const moved = there(t, pasteOps(t, t.sheets[1], { r1: 4, r2: 4, c1: 0, c2: 0 }, clip).ops); assert.deepEqual([keys(moved), keys(moved, 1)], [{}, { A5: 'eins', B6: 'zwei' }])
    assert.deepEqual(keys(there(t, pasteOps(t, t.sheets[0], { r1: 4, r2: 4, c1: 0, c2: 0 }, { ...clip, cut: false }).ops)), { A1: 'eins', B2: 'zwei' })
    const m = there(t, mergeOps(t.sheets[0], clip.box).ops); assert.deepEqual([keys(m), Object.keys(m.sheets[0].comments!.A1.r!)], [{ A1: 'eins' }, ['zwei']])
    assert.deepEqual(keys(there(t, insertClipOps(t, 's', 'row', 5, { ...clip, whole: 'row', box: { ...clip.box, r2: 0 }, cells: [[{ v: 3 }]] })!.ops)), { A5: 'eins', B1: 'zwei' })
    assert.deepEqual(transformAll(note('B2', { done: true }), { t: 'sort', s: 's', r: 0, c1: 0, c2: 1, from: [1, 0] }, 'Eins'), [note('B1', { done: true })])
    assert.deepEqual(usedOf(t.sheets[0]), { row: 1, col: 1 })
    assert.deepEqual(allComments(t).map(x => x.key), ['A1', 'B2'])
  })
  it('eine Notiz wird mit der ersten Antwort zum Kommentar', () => {
    const t = all(T(), [note('A1', c('eins', 'x', { note: true }))])
    assert.equal(there(t, [note('A1', { t: 'y' })]).sheets[0].comments!.A1.note, true)
    assert.equal(there(t, [note('A1', { r: { ant1: { t: 'z' } } })]).sheets[0].comments!.A1.note, undefined)
  })
})
