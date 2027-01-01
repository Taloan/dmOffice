// Auswahllisten, deren Quelle ein Name, ein Tabellenbereich oder ein Überlauf ist
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addItem, type CheckRule, evalAt, fits, itemsOf, sourceOf } from '../src/office/checks.ts'
import { compute } from '../src/office/compute.ts'
import { apply, type Cell, type Table } from '../src/office/table.ts'
import { readXlsx } from '../src/office/xlsx/read.ts'
import { writeXlsx } from '../src/office/xlsx/write.ts'

const cells = (o: Record<string, string | number>): Record<string, Cell> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && v[0] === '=' ? { f: v.slice(1) } : { v }]))
const book = (rule: CheckRule): Table => ({ format: 'dmtable', version: 1, names: { Orte: { f: 'Listen!$A$2:$A$4' }, Kunden: { f: 'Listen!$C$1:$D$3', cols: ['Ort', 'Zahl'] } }, sheets: [
  { id: 'a', name: 'Plan', cells: { A1: { v: 'Trier' } }, checks: { c001: { ...rule, on: [[0, 0, 9, 0]] } } },
  { id: 'b', name: 'Listen', cells: cells({ A1: 'Orte', A2: 'Trier', A3: 'Ulm', A4: 'Bonn', C1: 'Ort', D1: 'Zahl', C2: 'Kiel', D2: 1, C3: 'Jena', D3: 2, F1: '=SORT(A2:A4)' }) }] })
const list = (t: Table) => itemsOf(t, compute(t), t.sheets[0], t.sheets[0].checks!.c001, { row: 0, col: 0 }).map(x => x.v)

test('Listen aus Namen, Tabellenbereichen und Überläufen', () => {
  assert.deepEqual(list(book({ k: 'list', a: 'Orte' })), ['Trier', 'Ulm', 'Bonn'])
  assert.deepEqual(list(book({ k: 'list', a: 'Kunden[Ort]' })), ['Kiel', 'Jena'])
  assert.deepEqual(list(book({ k: 'list', a: 'Listen!$F$1#' })), ['Bonn', 'Trier', 'Ulm'])
  assert.deepEqual(list(book({ k: 'list', a: 'IF($A$1="Trier",Kunden[Ort],Orte)' })), ['Kiel', 'Jena'])
  assert.deepEqual(list(book({ k: 'list', a: 'Fehlt' })), [])
})
test('Ein neuer Eintrag verlängert Name und Tabellenbereich, aber keinen Überlauf', () => {
  for (const [a, want] of [['Orte', ['Trier', 'Ulm', 'Bonn', 'Gera']], ['Kunden[Ort]', ['Kiel', 'Jena', 'Gera']]] as const) {
    const t = book({ k: 'list', a }), ops = addItem(t, compute(t), t.sheets[0], 'c001', { row: 0, col: 0 }, { v: 'Gera' })
    assert.ok(ops); assert.deepEqual(list(ops.reduce(apply, t)), want)
  }
  const t = book({ k: 'list', a: 'Listen!$F$1#' }); assert.equal(addItem(t, compute(t), t.sheets[0], 'c001', { row: 0, col: 0 }, { v: 'Gera' }), null)
  const fixed = book({ k: 'list', a: 'Kunden[Ort]' }); fixed.names!.Kunden.fix = true
  assert.equal(addItem(fixed, compute(fixed), fixed.sheets[0], 'c001', { row: 0, col: 0 }, { v: 'Gera' }), null)
})
test('Eigene Formel mit Namen rechnet mit dem eingegebenen Wert', () => {
  const t = book({ k: 'formula', a: 'COUNTIF(Orte,A1)>0', at: 'A1' }), s = t.sheets[0], v = compute(t), x = s.checks!.c001, p = { row: 0, col: 0 }
  assert.equal(fits(t, v, s, x, p, 'Ulm'), true); assert.equal(fits(t, v, s, x, p, 'Wien'), false)
  assert.equal(evalAt(t, v, s, p, 'SUM(Kunden[Zahl])'), 3)
})
test('Excel: Namen bleiben, strukturierte Verweise werden gewöhnliche Bezüge, lange Listen lassen Überläufe stehen', async () => {
  for (const a of ['Orte', 'Kunden[Ort]']) {
    const t = book({ k: 'list', a }), { data, notes } = await writeXlsx(t)
    assert.deepEqual(notes.filter(n => n.k === 'exportCheck'), [])
    const back = (await readXlsx(data)).table, x = Object.values(back.sheets[0].checks!)[0]
    assert.deepEqual(itemsOf(back, compute(back), back.sheets[0], x, { row: 0, col: 0 }).map(i => i.v), list(t))
  }
  const t = book({ k: 'list', list: Array.from({ length: 80 }, (_, i) => ({ v: 'Eintrag, ' + i })) }), back = (await readXlsx((await writeXlsx(t)).data)).table, v = compute(back)
  assert.equal(Object.values(back.sheets[0].checks!)[0].list?.length, 80)
  assert.equal(back.sheets[1].cells.F2?.v, undefined); assert.equal(v[back.sheets[1].id].get('F3'), 'Ulm')
  assert.ok(sourceOf(back, v, back.sheets[0], { k: 'list', a: 'Orte' }, { row: 0, col: 0 }))
})
