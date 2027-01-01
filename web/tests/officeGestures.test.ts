import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dateSerial, serialDate } from '../src/office/formula.ts'
import type { Box } from '../src/office/grid.ts'
import { gapAt, previewOf, type Series, seriesFor, splitAmount, splitTo, tidyBoxes, totalAt } from '../src/office/gestures.ts'
import { apply, type Cell, compute, invert, MAX_ROWS, type Op, type Table } from '../src/office/table.ts'

const eur = { nf: { k: 'cur', cur: 'EUR' } } as const
const make = (cells: Record<string, Cell>, more: Record<string, Cell> = {}): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 'a', name: 'Kosten', cells }, { id: 'b', name: 'Blatt 2', cells: more }] })
const run = (t: Table, ops: Op[]) => ops.reduce(apply, t)
const box = (r1: number, c1: number, r2 = r1, c2 = c1): Box => ({ r1, c1, r2, c2 })
/** Alles in einem Rückgängig-Schritt zurück */
const undone = (t: Table, ops: Op[]) => { const back: Op[] = []; let x = t; for (const o of ops) { back.unshift(...invert(x, o)); x = apply(x, o) } return JSON.parse(JSON.stringify(back.reduce(apply, x))) as Table }
const day = (y: number, m: number, d: number) => dateSerial(y, m, d)
const iso = (v: Cell['v']) => typeof v === 'number' ? serialDate(Math.floor(v)).toISOString().slice(0, 10) : v
const pick = (list: Series[], k: Series['k'], step?: number) => { const s = list.find(x => x.k === k && (step == null || x.step === step)); assert.ok(s, `${k} ${step}`); return s }

describe('Handgriffe: Summe greifen', () => {
  const t = make({ A1: { v: 100, s: eur }, A2: { v: 48.9, s: eur }, A3: { v: 100, s: eur }, C1: { v: 5 }, D1: { f: 'B9*2' } })
  it('Formel, Format und Wert', () => {
    const r = totalAt(t, { s: 'a', boxes: [box(0, 0, 2, 0)] }, { s: 'a', row: 4, col: 0 })
    assert.ok(r.ok); assert.equal(r.formula, 'SUM(A1:A3)'); assert.equal(r.replaces, false)
    const next = run(t, r.ops)
    assert.equal(compute(next).a.get('A5'), 248.9); assert.deepEqual(next.sheets[0].cells.A5.s, eur); assert.deepEqual(undone(t, r.ops), t)
  })
  it('Einkauf, Anzahl und Summe zusammen markiert: nichts zählt doppelt', () => {
    const list = make({ A2: { v: 5, s: eur }, B2: { v: 8 }, C2: { f: 'A2*B2' }, A3: { v: 3, s: eur }, B3: { v: 6 }, C3: { f: 'A3*B3' } }), all = [box(1, 0, 2, 2)]
    const at = (x: Table, row: number, col: number, boxes = all) => { const r = totalAt(x, { s: 'a', boxes }, { s: 'a', row, col }); return r.ok ? r.formula : r.why }
    assert.equal(at(list, 3, 2), 'SUM(C2:C3)'); assert.equal(at(list, 5, 0), 'SUM(A2:A3)')
    // Rechnet nichts quer, bleibt es beim ganzen Block; ebenso bei einem Ziel abseits
    const plain = make({ A2: { v: 5 }, B2: { v: 8 }, A3: { v: 3 }, B3: { f: 'B2+1' } }); assert.equal(at(plain, 3, 1, [box(1, 0, 2, 1)]), 'SUM(A2:B3)'); assert.equal(at(list, 8, 6), 'SUM(A2:C3)')
    const rows = make({ A1: { v: 5 }, B1: { v: 8 }, A2: { f: 'A1*2' }, B2: { f: 'B1*2' } }); assert.equal(at(rows, 1, 2, [box(0, 0, 1, 1)]), 'SUM(A2:B2)')
  })
  it('mehrere Bereiche, anderes Blatt, Mittelwert, Anzahl, ganze Spalte', () => {
    const f = (boxes: Box[], s = 'a', fn: 'SUM' | 'AVERAGE' | 'COUNT' = 'SUM', row = 20, from = 'a') => { const r = totalAt(t, { s: from, boxes }, { s, row, col: 5 }, fn); return r.ok ? r.formula : r.why }
    assert.equal(f([box(0, 0), box(2, 0), box(0, 2)]), 'SUM(A1,A3,C1)'); assert.equal(f([box(0, 0), box(2, 0), box(1, 0)]), 'SUM(A1:A3)'); assert.equal(f([box(2, 0, 0, 0)], 'a', 'AVERAGE'), 'AVERAGE(A1:A3)')
    assert.equal(f([box(0, 0, 2, 0)], 'b', 'COUNT'), 'COUNT(Kosten!A1:A3)'); assert.equal(f([box(0, 0), box(4, 0)], 'a', 'SUM', 1, 'b'), "SUM('Blatt 2'!A1,'Blatt 2'!A5)"); assert.equal(f([box(0, 0, MAX_ROWS - 1, 1)]), 'SUM(A:B)')
    const count = totalAt(t, { s: 'a', boxes: [box(0, 0, 2, 0)] }, { s: 'a', row: 9, col: 9 }, 'COUNT'); assert.ok(count.ok); assert.equal(count.ops.length, 1)
  })
  it('Überschneidung zählt einmal', () => {
    const list = tidyBoxes([box(0, 0, 2, 2), box(1, 1, 3, 3)]), cells = list.flatMap(b => { const o: string[] = []; for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) o.push(r + ',' + c); return o })
    assert.equal(cells.length, 14); assert.equal(new Set(cells).size, 14); assert.deepEqual(tidyBoxes([box(0, 0), box(0, 0)]), [box(0, 0)])
  })
  it('abgelehnt: in der Auswahl, Zirkel, nichts markiert', () => {
    const at = (boxes: Box[], row: number, col: number) => { const r = totalAt(t, { s: 'a', boxes }, { s: 'a', row, col }); return r.ok ? r.replaces : r.why }
    assert.equal(at([box(0, 0, 2, 0)], 1, 0), 'inside'); assert.equal(at([box(0, 3)], 8, 1), 'circular'); assert.equal(at([], 8, 1), 'empty'); assert.equal(at([box(0, 0, 2, 0)], 0, 2), true)
    const chain = make({ A1: { f: 'B1' }, B1: { f: "'Blatt 2'!A1" } }, { A1: { f: 'SUM(Kosten!C:C)' } })
    const r = totalAt(chain, { s: 'a', boxes: [box(0, 0)] }, { s: 'a', row: 50, col: 2 }); assert.ok(!r.ok && r.why === 'circular')
    const loop = make({ A1: { f: 'A2' }, A2: { f: 'A1' } }); assert.ok(totalAt(loop, { s: 'a', boxes: [box(0, 0)] }, { s: 'a', row: 5, col: 5 }).ok)
  })
})

describe('Handgriffe: Reihe mit Vorschau', () => {
  const show = (s: Series, n = 3) => previewOf(s, n).map(iso)
  it('ein Freitag: täglich, werktags, wöchentlich, monatlich, jährlich', () => {
    const list = seriesFor([day(2026, 12, 11)], true)
    assert.deepEqual(list.map(x => x.k + x.step), ['days1', 'workdays1', 'days7', 'months1', 'months12', 'copy0'])
    assert.deepEqual(show(list[0], 2), ['2026-12-12', '2026-12-13']); assert.deepEqual(show(list[1], 6), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21'])
    assert.deepEqual(show(list[2], 2), ['2026-12-18', '2026-12-25']); assert.deepEqual(show(list[3], 2), ['2027-01-11', '2027-02-11']); assert.deepEqual(show(list[4], 1), ['2027-12-11']); assert.deepEqual(show(list[5], 2), ['2026-12-11', '2026-12-11'])
  })
  it('Werktage: Start am Wochenende, rückwärts, große Sprünge', () => {
    const w = (d: number, dir: 1 | -1 = 1) => pick(seriesFor([d], true, dir), 'workdays')
    assert.deepEqual(show(w(day(2026, 12, 12)), 2), ['2026-12-14', '2026-12-15']); assert.deepEqual(show(w(day(2026, 12, 14), -1), 2), ['2026-12-11', '2026-12-10'])
    for (const dir of [1, -1] as const) for (let s = 0; s < 7; s++) {
      const start = day(2026, 12, 7) + s, r = w(start, dir); let d = start
      for (let i = 1; i <= 23; i++) { do d += dir; while ([0, 6].includes(serialDate(d).getUTCDay())); assert.equal(r.next(i), d, `${dir} ${s} ${i}`) }
    }
  })
  it('Monatsende und Schaltjahr', () => {
    const m = (a: number[], step: number, dir: 1 | -1 = 1) => pick(seriesFor(a, true, dir), 'months', step)
    assert.deepEqual(show(m([day(2026, 1, 31)], 1)), ['2026-02-28', '2026-03-31', '2026-04-30']); assert.deepEqual(show(m([day(2028, 1, 31)], 1), 2), ['2028-02-29', '2028-03-31']); assert.deepEqual(show(m([day(2026, 2, 28)], 1), 1), ['2026-03-28'])
    assert.deepEqual(show(m([day(2026, 4, 30), day(2026, 5, 31)], 1), 2), ['2026-06-30', '2026-07-31']); assert.deepEqual(show(m([day(2026, 1, 30), day(2026, 2, 28)], 1), 1), ['2026-03-30'])
    assert.deepEqual(show(m([day(2024, 2, 29)], 12), 4), ['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']); assert.deepEqual(show(m([day(2026, 3, 31)], -1, -1), 2), ['2026-02-28', '2026-01-31'])
  })
  it('mehrere Daten: erkannter Abstand zuerst', () => {
    const first = (a: number[], dir: 1 | -1 = 1) => { const s = seriesFor(a, true, dir)[0]; return s.k + s.step }
    assert.equal(first([day(2026, 12, 1), day(2026, 12, 4)]), 'days3'); assert.equal(first([day(2026, 1, 15), day(2026, 4, 15)]), 'months3'); assert.equal(first([day(2026, 12, 10), day(2026, 12, 11), day(2026, 12, 14)]), 'workdays1')
    assert.equal(first([day(2026, 12, 14), day(2026, 12, 11), day(2026, 12, 10)], -1), 'workdays-1'); assert.equal(first([day(2026, 12, 14), day(2026, 12, 7)], -1), 'days-7'); assert.equal(first([day(2026, 1, 1), day(2025, 1, 1)], -1), 'months-12')
    const list = seriesFor([day(2026, 12, 1), day(2026, 12, 2)], true).map(x => x.k + x.step); assert.equal(new Set(list).size, list.length)
  })
  it('Zahlen, Text, Uhrzeit, Kalenderrand', () => {
    assert.deepEqual(seriesFor([5], false).map(x => previewOf(x, 2)), [[5, 5], [6, 7]]); assert.deepEqual(previewOf(seriesFor([5], false, -1)[1], 2), [4, 3]); assert.deepEqual(previewOf(seriesFor([0.1, 0.2], false)[0], 2), [0.3, 0.4])
    assert.deepEqual(seriesFor([1, 2, 5], false).map(x => x.k), ['copy']); assert.deepEqual(previewOf(seriesFor(['a', 'b'], false)[0], 3), ['a', 'b', 'a']); assert.deepEqual(seriesFor([], false), [])
    assert.equal(seriesFor([day(2026, 12, 11) + 0.5], true)[0].next(1), day(2026, 12, 12) + 0.5); assert.deepEqual(previewOf(seriesFor([2], true, -1)[0], 2), [1, undefined]); assert.equal(pick(seriesFor([40], true, -1), 'workdays').next(500), undefined)
  })
})

describe('Handgriffe: Lücke aufziehen', () => {
  const t = make({ A1: { v: 'Posten', s: { b: true } }, A2: { v: 1, s: eur }, A3: { v: 2, s: eur }, B4: { f: 'SUM(A2:A3)' } })
  const s = t.sheets[0]
  it('Strecke → Anzahl', () => {
    const n = (d: number) => gapAt(s, 'row', 2, d, 24).n
    assert.deepEqual([-50, 0, 11, 12, 24, 70, 96].map(n), [0, 0, 0, 1, 1, 3, 4]); assert.deepEqual(gapAt(s, 'row', 2, -5, 24).ops, [])
  })
  it('Formeln wandern mit, gleiches Aussehen der Nachbarn kommt mit', () => {
    const g = gapAt(s, 'row', 2, 48, 24), next = run(t, g.ops).sheets[0].cells
    assert.equal(next.B6.f, 'SUM(A2:A5)'); assert.deepEqual(next.A3, { s: eur }); assert.deepEqual(next.A4, { s: eur }); assert.equal(next.A5.v, 2); assert.deepEqual(undone(t, g.ops), t)
    assert.equal(gapAt(s, 'row', 1, 48, 24).ops.length, 1); assert.equal(gapAt(s, 'row', 0, 24, 24).n, 1)
  })
  it('Spalten mit Breite, Grenze der Tabelle', () => {
    const wide = { ...s, cols: { 0: 200, 1: 200 } }, g = gapAt(wide, 'col', 1, 160, 80); assert.equal(g.n, 2); assert.deepEqual(g.ops[1], { t: 'width', s: 'a', c: { 1: 200, 2: 200 } })
    const full = { ...s, cells: { [`A${MAX_ROWS - 1}`]: { v: 1 } } }; assert.equal(gapAt(full, 'row', 3, 2400, 24).n, 1)
  })
})

describe('Handgriffe: Betrag aufteilen', () => {
  const cents = (a: number[]) => a.reduce((x, y) => x + Math.round(y * 100), 0)
  it('auf den Cent, letzte Zelle gleicht aus', () => {
    assert.deepEqual(splitAmount(1200, 3), [400, 400, 400]); assert.deepEqual(splitAmount(100, 3), [33.33, 33.33, 33.34]); assert.deepEqual(splitAmount(200, 3), [66.67, 66.67, 66.66]); assert.deepEqual(splitAmount(-100, 3), [-33.33, -33.33, -33.34])
    assert.deepEqual(splitAmount(100, 3, 0), [33, 33, 34]); assert.deepEqual(splitAmount(0.02, 4), [0, 0, 0, 0.02]); assert.deepEqual(splitAmount(12.345, 2), [6.17, 6.175]); assert.deepEqual(splitAmount(0, 2), [0, 0]); assert.deepEqual(splitAmount(5, 0), [])
    for (const x of [0.01, 0.02, 0.5, 1, 99.99, 1842, 123456.78]) for (let n = 1; n <= 40; n++) for (const v of [x, -x]) {
      const p = splitAmount(v, n); assert.equal(cents(p), Math.round(v * 100), `${v}/${n}`); assert.ok(p.every(y => y * v >= 0), `${v}/${n} Vorzeichen`)
    }
  })
  it('Zellen füllen, Format mitnehmen', () => {
    const t = make({ A1: { v: 100, s: eur }, C1: { v: 7 }, D1: { s: { nf: { k: 'num', d: 0 } } } }), s = t.sheets[0], r = splitTo(s, { row: 0, col: 0 }, 100, box(0, 1, 0, 3))!
    assert.deepEqual([r.n, r.each, r.last, r.replaces], [3, 33.33, 33.34, 1])
    const c = run(t, r.ops).sheets[0].cells
    assert.equal(c.A1.v, 100); assert.deepEqual(c.B1, { v: 33.33, s: eur }); assert.deepEqual(c.D1, { v: 33.34, s: { nf: { k: 'num', d: 0 } } }); assert.deepEqual(undone(t, r.ops), t)
    assert.deepEqual(splitTo({ ...s, cells: { A1: { v: 1, s: { nf: { k: 'pct' } } } } }, { row: 0, col: 0 }, 1, box(1, 0, 3, 0))!.ops[0], { t: 'val', s: 'a', c: { A2: { v: 0.33 }, A3: { v: 0.33 }, A4: { v: 0.34 } } })
  })
  it('abgelehnt', () => {
    const s = make({ A1: { v: 100 }, A2: { v: 46000, s: { nf: { k: 'date' } } } }).sheets[0], at = { row: 0, col: 0 }
    assert.equal(splitTo(s, at, 'Text', box(0, 1)), null); assert.equal(splitTo(s, at, { err: '#REF!' }, box(0, 1)), null); assert.equal(splitTo(s, at, 100, box(0, 0, 0, 2)), null); assert.equal(splitTo(s, at, 100, box(1, 1, 2, 2)), null); assert.equal(splitTo(s, { row: 1, col: 0 }, 46000, box(1, 1)), null)
  })
})
