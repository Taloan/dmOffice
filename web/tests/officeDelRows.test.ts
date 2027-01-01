// Zeilen löschen, während ein anderer zugleich nur einige Spalten sortiert: Es fehlt danach genau das, was der Löschende gelöscht hat
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { readBands } from '../src/office/delRows.ts'
import { keyOf } from '../src/office/formula.ts'
import { apply, invert, type Op, type Table, transformAll } from '../src/office/table.ts'
import { rng } from './coedit.ts'

const table = (): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'Eins', cells: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [keyOf(Math.floor(i / 4), i % 4), { v: i }])) }] })
const values = (t: Table) => Object.values(t.sheets[0].cells).map(c => c.v as number).sort((a, b) => a - b)
it('Teil der Spalten sortiert, Zeilen gelöscht: beide Reihenfolgen gleich, kein Wert fehlt', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed), int = (k: number) => Math.floor(r() * k), t = table(), n = 3 + int(5), c1 = int(3)
    const sort: Op = { t: 'sort', s: 's', r: int(10 - n), c1, c2: c1 + int(2), from: Array.from({ length: n }, (_, i) => [int(1e6), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]) }
    const at = int(9), del: Op = { t: 'del', s: 's', axis: 'row', at, n: 1 + int(Math.min(3, 10 - at)) }
    const a = transformAll(del, sort, 'Eins').reduce(apply, apply(t, sort)), b = transformAll(sort, del, 'Eins', true).reduce(apply, apply(t, del))
    assert.deepEqual(a.sheets[0].cells, b.sheets[0].cells, `Lauf ${seed}`)
    assert.deepEqual(values(a), values(t).filter(v => Math.floor(v / 4) < at || Math.floor(v / 4) >= at + del.n), `Lauf ${seed}`)
    // Zurück steht wieder da, was vor dem Löschen da war
    let x = apply(t, sort); const back: Op[] = []
    for (const o of transformAll(del, sort, 'Eins')) { back.unshift(...invert(x, o)); x = apply(x, o) }
    assert.deepEqual(back.reduce(apply, x).sheets[0].cells, apply(t, sort).sheets[0].cells, `Lauf ${seed}`)
  }
})
it('nimmt nur stimmige Angaben an', () => {
  assert.deepEqual(readBands([[0, 1, [3, 5]]], 2), [[0, 1, [3, 5]]])
  for (const x of [null, [], [[0, 1, [3]]], [[1, 0, [3, 5]]], [[0, 1, [3, 3]]], [[0, 1, [3, -1]]], [[0, 1, [3, 5]], [1, 2, [3, 5]]]]) assert.equal(readBands(x, 2), undefined)
})
