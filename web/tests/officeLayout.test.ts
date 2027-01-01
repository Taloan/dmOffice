import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { keyOf } from '../src/office/formula.ts'
import { dataOf, filterKey, hasHeader, hiddenRows, isTotal, regionAt, sortOp } from '../src/office/rows.ts'
import { apply, type Cell, compute, invert, type Op, type Table, transformAll } from '../src/office/table.ts'

const make = (c: Record<string, number | string>): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'A', cells: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'string' && v[0] === '=' ? { f: v.slice(1) } : { v }])) }, { id: 'z', name: 'B', cells: { A1: { f: 'A!B3' } } }] })
const sorted = (x: unknown): unknown => Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, sorted(v)])) : x
const same = (a: Table, b: Table, text?: string) => assert.deepEqual(sorted(a), sorted(b), text)
const cell = (t: Table, k: string): Cell | undefined => t.sheets[0].cells[k]
/** Liste mit Überschrift, Formel je Zeile und Summenzeile */
const list = () => [
  { t: 'style', s: 's', c: { A1: { b: true }, B1: { b: true }, C1: { b: true }, B4: { c: '#C00000', bb: 1 } } }, { t: 'height', s: 's', c: { 2: 40, 8: 60 } }, { t: 'freeze', s: 's', r: 1, c: 1 },
  { t: 'filter', s: 's', f: { r: 0, r2: 4, c1: 0, c2: 2 } }, { t: 'rule', s: 's', c: { 0: ['sBirne'], 1: ['n7'] } }, { t: 'merge', s: 's', c: { A9: [2, 3], E1: [1, 2] } },
].reduce((t, op) => apply(t, op as Op), make({ A1: 'Name', B1: 'Menge', C1: 'Doppelt', A2: 'Birne', B2: 3, C2: '=B2*2', A3: 'apfel', B3: 7, C3: '=B3*2+$F$1', A4: 'Kirsche', B4: 5, C4: '=B4*2', A5: 'Dattel', C5: '=B5*2', A6: 'Summe', B6: '=SUBTOTAL(9,B2:B5)', C6: '=SUM(C2:C5)', F1: 1, A9: 'Notiz' }))
const s0 = (t: Table) => t.sheets[0], vals = (t: Table) => compute(t).s

describe('Blatt: Höhen, Fixierung, Filter, verbundene Zellen', () => {
  const ops: Op[] = [
    { t: 'height', s: 's', c: { 2: null, 5: 33 } }, { t: 'freeze', s: 's', r: 0, c: 0 }, { t: 'freeze', s: 's', r: 2, c: 0 }, { t: 'filter', s: 's', f: null }, { t: 'filter', s: 's', f: { r: 1, r2: 3, c1: 0, c2: 1 } }, { t: 'rule', s: 's', c: { 0: null, 2: ['n6'] } },
    { t: 'merge', s: 's', c: { A9: null, D1: [2, 2] } }, { t: 'sort', s: 's', r: 1, c1: 0, c2: 2, from: [2, 0, 3, 1] }, { t: 'sort', s: 's', r: 1, c1: 0, c2: 2, from: [1, 0, 2, 3], keep: true },
    ...(['ins', 'del'] as const).flatMap(t => (['row', 'col'] as const).flatMap(axis => [0, 1, 2, 4, 9].flatMap(at => [1, 3].map(n => ({ t, s: 's', axis, at, n }) as Op)))),
  ]
  it('jeder Schritt lässt sich zurücknehmen', () => { for (const op of ops) { const t = list(); same(invert(t, op).reduce(apply, apply(t, op)), t, JSON.stringify(op)) } })
  it('überstehen die Datei', () => { for (const op of ops) { const t = list(), back = JSON.parse(JSON.stringify(invert(t, op))) as Op[]; same(back.reduce(apply, apply(t, op)), t, JSON.stringify(op)) } })
  it('wandern beim Einfügen und Löschen mit', () => {
    const a = s0(apply(list(), { t: 'ins', s: 's', axis: 'row', at: 0, n: 1 }))
    assert.deepEqual([a.rows, a.freeze, a.filter?.r, a.filter?.r2, a.merges], [{ 3: 40, 9: 60 }, { r: 2, c: 1 }, 1, 5, { A10: [2, 3], E2: [1, 2] }])
    const b = s0(apply(list(), { t: 'del', s: 's', axis: 'col', at: 0, n: 1 }))
    assert.deepEqual([b.freeze, b.filter?.c1, b.filter?.c2, b.filter?.hide, b.merges], [{ r: 1, c: 0 }, 0, 1, { 0: ['n7'] }, { A9: [2, 2], D1: [1, 2] }])
    assert.equal(s0(apply(list(), { t: 'del', s: 's', axis: 'row', at: 0, n: 1 })).filter, undefined)
    assert.deepEqual(s0(apply(list(), { t: 'ins', s: 's', axis: 'row', at: 9, n: 2 })).merges, { A9: [4, 3], E1: [1, 2] })
  })
  it('gleichzeitig: Reihenfolge der Änderungen ist egal, wo sie sich nicht widersprechen', () => {
    const shifts = ops.filter(o => o.t === 'ins' || o.t === 'del'), rest = ops.filter(o => ['height', 'rule', 'merge'].includes(o.t))
    for (const a of rest) for (const b of shifts) {
      const t = list(), one = transformAll(a, b, 'A').reduce(apply, apply(t, b)), two = transformAll(b, a, 'A').reduce(apply, apply(t, a))
      if (a.t === 'merge' && b.t === 'ins') continue // an der Kante wächst nur ein vorhandener Verbund
      same(one, two, JSON.stringify([a, b]))
    }
  })
})

describe('Sortieren', () => {
  it('Bereich, Überschrift und Summenzeile erkennen', () => {
    const t = list(), b = regionAt(vals(t), 2, 1)!
    assert.deepEqual(b, { r1: 0, r2: 5, c1: 0, c2: 2 }); assert.ok(hasHeader(s0(t), vals(t), b)); assert.ok(isTotal(s0(t), 5, 0, 2)); assert.ok(!isTotal(s0(t), 3, 0, 2))
    assert.deepEqual(dataOf(s0(t), b, true), { r1: 1, r2: 4, c1: 0, c2: 2 })
    const plain = make({ A1: 'Rot', A2: 'Blau', A3: 'Grün' }); assert.ok(!hasHeader(s0(plain), vals(plain), { r1: 0, r2: 2, c1: 0, c2: 0 }))
  })
  const order = (t: Table) => [2, 3, 4, 5].map(r => cell(t, 'A' + r)?.v)
  it('nach Text ohne Groß und klein, nach Zahl mit Leeren am Ende, Formeln rechnen mit ihrer Zeile', () => {
    const t = list(), b = { r1: 1, r2: 4, c1: 0, c2: 2 }, a = apply(t, sortOp(s0(t), vals(t), b, [{ col: 0, desc: false }], 'de')!)
    assert.deepEqual(order(a), ['apfel', 'Birne', 'Dattel', 'Kirsche']); assert.equal(cell(a, 'C2')?.f, 'B2*2+$F$1'); assert.equal(cell(a, 'C5')?.f, 'B5*2')
    assert.deepEqual([cell(a, 'B5')?.s, cell(a, 'B4')?.s], [{ c: '#C00000' }, { bb: 1 }], 'Schriftfarbe wandert, Rahmen bleibt')
    for (const desc of [false, true]) assert.equal(order(apply(t, sortOp(s0(t), vals(t), b, [{ col: 1, desc }], 'de')!))[3], 'Dattel')
    assert.equal(sortOp(s0(a), vals(a), b, [{ col: 0, desc: false }], 'de'), null)
  })
  it('mehrere Spalten, abwechselnde Füllung bleibt am Platz', () => {
    const c: Record<string, number | string> = {}; ;[['b', 1], ['a', 2], ['b', 0], ['a', 1]].forEach(([x, y], i) => { c['A' + (i + 1)] = x; c['B' + (i + 1)] = y })
    let t = make(c); t = apply(t, { t: 'style', s: 's', c: { A2: { bg: '#EEE' }, B2: { bg: '#EEE' }, A4: { bg: '#EEE' }, B4: { bg: '#EEE' } } })
    const op = sortOp(s0(t), vals(t), { r1: 0, r2: 3, c1: 0, c2: 1 }, [{ col: 0, desc: false }, { col: 1, desc: true }], 'de')!, r = apply(t, op)
    assert.deepEqual([1, 2, 3, 4].map(i => `${cell(r, 'A' + i)!.v}${cell(r, 'B' + i)!.v}`), ['a2', 'a1', 'b1', 'b0']); assert.deepEqual([1, 2, 3, 4].map(i => cell(r, 'A' + i)!.s?.bg), [undefined, '#EEE', undefined, '#EEE'])
  })
  const sort: Op = { t: 'sort', s: 's', r: 1, c1: 0, c2: 2, from: [2, 0, 3, 1] }
  it('gleichzeitige Eingabe landet bei ihrem Eintrag', () => {
    const t = list(), mine: Op = { t: 'val', s: 's', c: { B3: { v: 99 }, C3: { f: 'B3*9' } } }, r = transformAll(mine, sort, 'A').reduce(apply, apply(t, sort)), row = [2, 3, 4, 5].find(i => cell(r, 'A' + i)?.v === 'apfel')!
    assert.equal(cell(r, 'B' + row)?.v, 99); assert.equal(cell(r, 'C' + row)?.f, `B${row}*9`)
  })
  it('gleichzeitig löschen und sortieren: gelöscht ist die gemeinte Zeile', () => {
    for (let at = 0; at < 6; at++) for (let n = 1; n < 4; n++) {
      const t = list(), del: Op = { t: 'del', s: 's', axis: 'row', at, n }, left = Array.from({ length: 12 }, (_, i) => i).filter(i => i < at || i >= at + n).map(i => cell(t, 'A' + (i + 1))?.v).filter(x => x !== undefined).sort()
      for (const [a, b] of [[del, sort], [sort, del]]) { const r = transformAll(a, b, 'A').reduce(apply, apply(t, b)); assert.deepEqual(Array.from({ length: 12 }, (_, i) => cell(r, 'A' + (i + 1))?.v).filter(x => x !== undefined).sort(), left, JSON.stringify([a, b])) }
    }
  })
  it('zwei sortieren: das spätere gilt, nichts geht verloren', () => {
    const t = list(), other: Op = { ...sort, from: [3, 2, 1, 0] } as Op, r = transformAll(other, sort, 'A').reduce(apply, apply(t, sort))
    assert.deepEqual(order(r), order(apply(t, other)))
  })
})

describe('Filtern', () => {
  it('blendet aus, angefügte Zeilen gehören dazu, Summenzeile bleibt, TEILERGEBNIS zählt nur Sichtbares', () => {
    const t = list(), v = compute(t)
    assert.deepEqual([...hiddenRows(t, v).s], [1, 2]); assert.equal(v.s.get('B6'), 5); assert.equal(v.s.get('C6'), 31)
    const more = make({ A1: 'N', A2: 1, A3: 2, A4: 3 }), f = [{ t: 'filter', s: 's', f: { r: 0, r2: 2, c1: 0, c2: 0 } }, { t: 'rule', s: 's', c: { 0: ['n3'] } }].reduce((x, o) => apply(x, o as Op), more)
    assert.deepEqual([...hiddenRows(f, compute(f)).s], [3])
  })
  it('Werte unabhängig von Sprache und Format', () => { assert.equal(filterKey(1.5), 'n1.5'); assert.equal(filterKey('1.5'), 's1.5'); assert.equal(filterKey(null), ''); assert.equal(filterKey({ err: '#N/A' }), 'e#N/A') })
  it('große Liste bleibt schnell', () => {
    const c: Record<string, number> = {}; for (let r = 0; r < 20000; r++) { c[keyOf(r, 0)] = (r * 7919) % 20011; c[keyOf(r, 1)] = r }
    const t = make(c), v = vals(t), from = performance.now(), b = regionAt(v, 5, 0)!, op = sortOp(s0(t), v, b, [{ col: 0, desc: false }], 'de')!; apply(t, op)
    assert.equal(b.r2, 19999); assert.ok(performance.now() - from < 3000)
  })
})
