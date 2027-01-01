import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { extend, fillDownTo, fillOps, fillTarget } from '../src/office/fill.ts'
import { dateSerial, moveFormula } from '../src/office/formula.ts'
import { run } from '../src/office/grid.ts'
import { apply, type Cell, compute, type Content, emptyTable, type Table } from '../src/office/table.ts'

const make = (cells: Record<string, number | string>): Table => {
  const t = emptyTable('A'); t.sheets[0].id = 's'
  return apply(t, { t: 'val', s: 's', c: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, (typeof v === 'string' && v[0] === '=' ? { f: v.slice(1) } : { v }) as Content])) })
}
const line = (v: (string | number)[], n: number, dir: 1 | -1 = 1, count = false, date = false) => extend(v.map(x => ({ v: x, s: date ? { nf: { k: 'date' } } : undefined }) as Cell), n, dir, count)

describe('Ausfüllen: Reihen', () => {
  it('Zahlen', () => {
    assert.deepEqual(line([1, 2], 3), [3, 4, 5]); assert.deepEqual(line([5], 2), [5, 5]); assert.deepEqual(line([5], 2, 1, true), [6, 7]); assert.deepEqual(line([0.1, 0.2], 2), [0.3, 0.4])
    assert.deepEqual(line([10, 8], 2), [6, 4]); assert.deepEqual(line([2, 1], 3, -1), [0, -1, -2]); assert.deepEqual(line(['Miete', 1, 'Strom', 5], 4), ['Miete', 1, 'Strom', 5])
  })
  it('Datum: Tage, Wochen, Monate, Monatsende', () => {
    const d = (y: number, m: number, x: number) => dateSerial(y, m, x)
    assert.deepEqual(line([d(2026, 12, 31)], 2, 1, false, true), [d(2027, 1, 1), d(2027, 1, 2)]); assert.deepEqual(line([d(2027, 1, 1)], 1, -1, false, true), [d(2026, 12, 31)])
    assert.deepEqual(line([d(2026, 12, 1), d(2026, 12, 8)], 1, 1, false, true), [d(2026, 12, 15)]); assert.deepEqual(line([d(2026, 1, 15), d(2026, 2, 15)], 2, 1, false, true), [d(2026, 3, 15), d(2026, 4, 15)])
    assert.deepEqual(line([d(2026, 1, 31), d(2026, 2, 28)], 2, 1, false, true), [d(2026, 3, 31), d(2026, 4, 30)])
  })
  it('Wochentage, Monate, Text mit Nummer', () => {
    assert.deepEqual(line(['Samstag'], 2), ['Sonntag', 'Montag']); assert.deepEqual(line(['Mo', 'Mi'], 2), ['Fr', 'So']); assert.deepEqual(line(['Dezember'], 1), ['Januar']); assert.deepEqual(line(['Monday'], 1), ['Tuesday']); assert.deepEqual(line(['Jan'], 1, -1), ['Dez'])
    assert.deepEqual(line(['Woche 9'], 2), ['Woche 10', 'Woche 11']); assert.deepEqual(line(['R007'], 1), ['R008']); assert.deepEqual(line(['1. Quartal'], 1), ['2. Quartal']); assert.deepEqual(line(['Haus 1', 'Haus 3'], 1), ['Haus 5'])
    assert.deepEqual(line(['Apfel', 'Birne'], 3), ['Apfel', 'Birne', 'Apfel'])
  })
})

describe('Ausfüllen: Formeln und Aussehen', () => {
  it('feste Bezüge in alle vier Richtungen', () => {
    for (const [f, down, up, right, left] of [
      ['$F$1', '$F$1', '$F$1', '$F$1', '$F$1'], ['F$1', 'F$1', 'F$1', 'G$1', 'E$1'], ['$D5', '$D6', '$D4', '$D5', '$D5'], ['D5', 'D6', 'D4', 'E5', 'C5'],
      ['SUM($A$1:A5)', 'SUM($A$1:A6)', 'SUM($A$1:A4)', 'SUM($A$1:B5)', 'SUM($A$1:#REF!)'],
    ]) {
      assert.equal(moveFormula(f, 1, 0), down); assert.equal(moveFormula(f, -1, 0), up); assert.equal(moveFormula(f, 0, 1), right)
      if (!left.includes('REF')) assert.equal(moveFormula(f, 0, -1), left); else assert.match(moveFormula(f, 0, -1), /#REF!/)
      const t = make({ H8: '=' + f }), src = { r1: 7, r2: 7, c1: 7, c2: 7 }
      for (const [row, col, key, want] of [[8, 7, 'H9', down], [6, 7, 'H7', up], [7, 8, 'I8', right], [7, 6, 'G8', left]] as const) {
        const got = run(t, fillOps(t.sheets[0], src, fillTarget(src, row, col)!)).table.sheets[0].cells[key].f!
        if (want.includes('REF')) assert.match(got, /#REF!/); else assert.equal(got, want)
      }
    }
  })
  it('Spalte mal fester Zelle, Aussehen geht mit, Rückgängig', () => {
    let t = make({ F1: 10, D5: 1, D6: 2, D7: 3, E5: '=D5*$F$1', E6: 'alt' })
    t = apply(t, { t: 'style', s: 's', c: { E5: { b: true }, E6: { i: true } } })
    const src = { r1: 4, r2: 4, c1: 4, c2: 4 }
    assert.equal(fillDownTo((r, c) => !!t.sheets[0].cells['ABCDEF'[c] + (r + 1)]?.v, src), 6)
    const r = run(t, fillOps(t.sheets[0], src, fillTarget(src, 6, 4)!)), v = compute(r.table).s
    assert.deepEqual(['E5', 'E6', 'E7'].map(k => v.get(k)), [10, 20, 30]); assert.deepEqual(r.table.sheets[0].cells.E6.s, { b: true })
    assert.deepEqual(run(r.table, r.step.back).table.sheets[0].cells, t.sheets[0].cells)
  })
  it('Richtung', () => { const b = { r1: 2, r2: 3, c1: 2, c2: 3 }; assert.equal(fillTarget(b, 3, 2), null); assert.deepEqual(fillTarget(b, 0, 3)?.box, { r1: 0, r2: 1, c1: 2, c2: 3 }); assert.equal(fillTarget(b, 4, 9)?.axis, 'col') })
})
