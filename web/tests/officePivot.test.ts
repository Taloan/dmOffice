// [feature:tablepivot]
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { countDistinct, pivotCells, pivotGuess, pivotHeaders, type PivotFn } from '../src/office/pivot.ts'
import { compute, type Table } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

// Liste mit Text, der sonst als Muster (*) oder Vergleich (>3) gälte, einer leeren Rubrik und Text unter den Werten
const data = { A1: { v: 'Region' }, B1: { v: 'Jahr' }, C1: { v: 'Betrag' },
  A2: { v: 'Nord' }, B2: { v: 2025 }, C2: { v: 10 }, A3: { v: 'Süd' }, B3: { v: 2025 }, C3: { v: 5 }, A4: { v: 'Nord' }, B4: { v: 2026 }, C4: { v: 7 },
  A5: { v: '*' }, B5: { v: 2026 }, C5: { v: 1 }, B6: { v: 2026 }, C6: { v: 100 }, A7: { v: 'Süd' }, B7: { v: 2026 }, C7: { v: 'x' }, A8: { v: '>3' }, B8: { v: 2025 }, C8: { v: 2 } }
const box = { r1: 0, r2: 7, c1: 0, c2: 2 }
const grid = (fn: PivotFn, col?: number) => {
  const cells = pivotCells({ sheet: 'Meine Daten', box, row: 0, ...(col !== undefined ? { col } : {}), val: 2, fn }, { title: 'T', total: 'Gesamt', rowName: 'Region' })
  const t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 'd', name: 'Meine Daten', cells: data }, { id: 'p', name: 'P', cells }] }
  const v = compute(t).p
  return Array.from({ length: 6 }, (_, r) => ['A', 'B', 'C', 'D'].slice(0, col === undefined ? 2 : 4).map(c => { const x = v.get(c + (r + 1)); return x == null ? null : x }))
}

describe('Pivot', () => {
  it('Summe nach Zeilen, Sonderzeichen genau, leere Rubrik nur im Gesamtergebnis ausgelassen', () => {
    assert.deepEqual(grid('SUM'), [['Region', 'T'], ['*', 1], ['>3', 2], ['Nord', 17], ['Süd', 5], ['Gesamt', 25]])
  })
  it('Summe nach Zeilen und Spalten, leere Kreuzung bleibt leer', () => {
    assert.deepEqual(grid('SUM', 1), [['T', 2025, 2026, 'Gesamt'], ['*', '', 1, 1], ['>3', 2, '', 2], ['Nord', 10, 7, 17], ['Süd', 5, 0, 5], ['Gesamt', 17, 8, 25]])
  })
  it('Anzahl zählt nicht leere Werte', () => {
    assert.deepEqual(grid('COUNT', 1).map(r => r.slice(1)), [[2025, 2026, 'Gesamt'], ['', 1, 1], [1, '', 1], [1, 1, 2], [1, 1, 2], [3, 3, 6]])
  })
  it('Mittelwert ohne Zahlen bleibt leer statt Fehler', () => {
    assert.deepEqual(grid('AVERAGE', 1)[4], ['Süd', 5, '', 5])
  })
  it('Minimum und Maximum', () => {
    assert.deepEqual(grid('MIN').map(r => r[1]), ['T', 1, 2, 7, 5, 1])
    assert.deepEqual(grid('MAX').map(r => r[1]), ['T', 1, 2, 10, 5, 10])
  })
  it('Formeln nutzen in LET keine Namen r oder c (in Excel Zeile und Spalte)', () => {
    const f = pivotCells({ sheet: 'D', box, row: 0, col: 1, val: 2, fn: 'SUM' }, { title: 'T', total: 'G', rowName: 'R' }).B2.f!
    assert.ok(!/LET\((?:.*[,(])?[rc],/.test(f), f)
    assert.match(f, /^LET\(/)
  })
  it('Zahlenformat der Werte im Voraus, nicht bei Anzahl', () => {
    const nf = { k: 'cur' as const, cur: 'EUR' }
    const c = pivotCells({ sheet: 'D', box, row: 0, val: 2, fn: 'SUM' }, { title: 'T', total: 'G', rowName: 'R' }, nf, { rows: 4, cols: 0 })
    assert.deepEqual(c.B6.s?.nf, nf)
    assert.equal(pivotCells({ sheet: 'D', box, row: 0, val: 2, fn: 'COUNT' }, { title: 'T', total: 'G', rowName: 'R' }, nf, { rows: 4, cols: 0 }).B6, undefined)
  })
  it('Excel: Formeln mit _xlpm./_xlfn. geschrieben, Rundlauf rechnet gleich', async () => {
    const cells = pivotCells({ sheet: 'Meine Daten', box, row: 0, col: 1, val: 2, fn: 'SUM' }, { title: 'T', total: 'Gesamt', rowName: 'Region' })
    const t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 'd', name: 'Meine Daten', cells: data }, { id: 'p', name: 'P', cells }] }
    const out = await exportXlsx(t), bytes = out.data ?? out as never
    const z = await openZip(bytes, { files: 100, size: 1e8 } as never)
    const xml = new TextDecoder().decode(await z.read('xl/worksheets/sheet2.xml'))
    assert.match(xml, /_xlfn\.LET\(_xlpm\.gleich,_xlfn\.LAMBDA\(_xlpm\.x,/)
    assert.match(xml, /_xlpm\.zk/)
    const back = await importSheet('b.xlsx', bytes, 'de'), v = compute(back.table)[back.table.sheets[1].id]
    assert.equal(v.get('D6'), 25); assert.equal(v.get('C4'), 7); assert.equal(v.get('A2'), '*')
  })
  it('Überschriften, Vorschlag und Anzahl verschiedener Einträge', () => {
    const t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 'd', name: 'D', cells: { ...data, B1: {} } }] }
    const vals = compute(t).d
    assert.deepEqual(pivotHeaders(vals, box, c => 'Spalte ' + c).map(h => h.name), ['Region', 'Spalte B', 'Betrag'])
    assert.deepEqual(pivotGuess(vals, box), { row: 0, val: 2 })
    assert.equal(countDistinct(vals, box, 0), 4)
  })
})
// [/feature:tablepivot]
