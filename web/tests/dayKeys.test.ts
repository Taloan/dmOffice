import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dayKeyOf, dayLabel, groupByDay, pickStartKey } from '../src/files/dayKeys.ts'

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()

describe('dayKeys', () => {
  it('Tag in der Zeitzone des Browsers, auch kurz vor Mitternacht', () => {
    assert.equal(dayKeyOf(at(2026, 12, 15, 23, 59)), '2026-12-15')
    assert.equal(dayKeyOf(at(2026, 12, 16, 0, 1)), '2026-12-16')
    assert.equal(dayKeyOf(NaN), '')
    assert.equal(dayKeyOf(null), '')
  })
  it('gruppiert, neuester Tag zuerst, ohne Datum ans Ende, nichts geht verloren', () => {
    const items = [
      { n: 'a', t: at(2026, 12, 14) }, { n: 'b', t: at(2026, 12, 15, 9) }, { n: 'c', t: undefined }, { n: 'd', t: at(2026, 12, 15, 18) }, { n: 'e', t: at(2026, 12, 14, 8) },
    ]
    const g = groupByDay(items, i => i.t)
    assert.deepEqual(g.map(x => x.key), ['2026-12-15', '2026-12-14', ''])
    assert.deepEqual(g.map(x => x.items.map(i => i.n)), [['b', 'd'], ['a', 'e'], ['c']])
    assert.equal(g.reduce((n, x) => n + x.items.length, 0), items.length)
  })
  it('Starttag: nächster Tag davor im selben Monat', () => {
    const keys = ['2026-12-20', '2026-12-15', '2026-12-03', '']
    assert.equal(pickStartKey(keys, '2026-12-15'), '2026-12-15')
    assert.equal(pickStartKey(keys, '2026-12-18'), '2026-12-15')
    assert.equal(pickStartKey(keys, '2026-12-02'), null)
    assert.equal(pickStartKey(keys, '2027-01-18'), null)
    assert.equal(pickStartKey(keys, ''), null)
    assert.equal(pickStartKey([], '2026-12-15'), null)
  })
  it('Überschrift mit Wochentag, bei der Suche mit Jahr', () => {
    assert.equal(dayLabel('2026-12-15', 'de', false), 'Dienstag, 15. Dezember')
    assert.equal(dayLabel('2026-12-15', 'de', true), 'Dienstag, 15. Dezember 2026')
    assert.match(dayLabel('2026-12-15', 'en', false), /Tuesday/)
  })
})
