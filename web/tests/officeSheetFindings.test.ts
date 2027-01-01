// Befunde aus dem Prüfdurchgang des Tabellen-Editors: Auswahl nach Rückgängig, Datumsformeln, mehrere Summenzeilen, Gründe beim Speichern, Platz für Neues.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { colName, type Value } from '../src/office/formula.ts'
import { at, changedSel, run, shownRows, textsIn, timeFormat, typeOps } from '../src/office/grid.ts'
import { freeRow, type Pic } from '../src/office/images.ts'
import { writeOds } from '../src/office/odf/odsWrite.ts'
import { dataOf, isTotal, regionAt, sortOp } from '../src/office/rows.ts'
import { proposeTable } from '../src/office/tabOps.ts'
import { apply, type Cell, cellFormats, compute, type Op, type Sheet, show, type Table } from '../src/office/table.ts'
import { exportXlsx } from '../src/office/xlsx/index.ts'

const make = (cells: Record<string, Cell>, more: Partial<Table> = {}): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'S', cells }], ...more })
const s0 = (t: Table): Sheet => t.sheets[0]
const both = async (fn: () => void | Promise<void>) => { const b = cellFormats.on; try { for (const on of [false, true]) { cellFormats.on = on; await fn() } } finally { cellFormats.on = b } }

describe('Auswahl nach Rückgängig', () => {
  const sel = { a: { row: 0, col: 0 }, f: { row: 0, col: 3 } }, bold: Op = { t: 'style', s: 's', c: { A1: { b: true }, B1: { b: true }, C1: { b: true }, D1: { b: true } } }
  it('A1:D1 fett, Rückgängig: Die Auswahl bleibt', () => {
    const t = make({ A1: { v: 1 } }), r = run(t, [bold])
    assert.equal(changedSel(sel, r.step.back, 's'), sel)
  })
  it('sonst der geänderte Block, bei verstreuten Zellen die erste; anderes Blatt zählt nicht', () => {
    assert.deepEqual(changedSel(at(9, 9), [bold], 's'), sel); assert.deepEqual(changedSel(null, [bold], 's'), sel)
    assert.deepEqual(changedSel(at(5, 5), [{ t: 'val', s: 's', c: { B2: { v: 1 }, Z90: { v: 2 } } }], 's'), at(1, 1))
    assert.equal(changedSel(sel, [bold], 'x'), null)
    const col = { a: { row: 0, col: 1 }, f: { row: 0, col: 1 }, whole: 'col' as const }
    assert.equal(changedSel(col, [{ t: 'val', s: 's', c: { B2: { v: 1 }, B9: { v: 2 } } }], 's'), col)
  })
})

describe('Datumsformeln', () => {
  const t = make({ A1: { v: 46000, s: { nf: { k: 'date' } } }, A2: { v: 46010, s: { nf: { k: 'date' } } }, B1: { v: 5 }, C1: { v: 7, s: { nf: { k: 'num', d: 2 } } } }, {})
  t.sheets.push({ id: 'z', name: 'Zwei', cells: { A1: { v: 46000, s: { nf: { k: 'date' } } } } })
  const typed = (text: string, key = 'E1') => { let x = t; for (const o of typeOps(s0(t), { [key]: text }, 'de', t)) x = apply(x, o); return x.sheets[0].cells[key] }
  it('zeigen ein Datum statt der Zahl', () => both(() => {
    for (const f of ['=HEUTE()', '=DATUM(2027;1;5)', '=A1', '=A1+7', '=7+A1', '=A1-B1', '=MAX(A1:A2)', '=EDATUM(A1;1)', '=MONATSENDE(A1;0)', '=WENN(B1>1;A1;"")', '=Zwei!A1', '=$A$1']) assert.deepEqual(typed(f).s?.nf, { k: 'date' }, f)
    const x = make({ A1: typed('=DATUM(2027;1;5)') }); assert.equal(show(compute(x).s.get('A1'), s0(x).cells.A1.s?.nf, 'de'), '05.01.2027')
  }))
  it('andere Ergebnisse und vorhandene Formate bleiben', () => both(() => {
    for (const f of ['=A2-A1', '=JAHR(A1)', '=B1', '=A1*2', '=A1>B1', '=B1+1', '=C1', '=A1&""', '=SUMME(B1:B9)', '=1+']) assert.equal(typed(f).s?.nf, undefined, f)
    assert.deepEqual(typed('=HEUTE()', 'C1').s?.nf, { k: 'num', d: 2 })
  }))
  // [feature:cellformat]
  it('JETZT mit Uhrzeit, ZEIT als Uhrzeit', () => {
    const was = cellFormats.on; cellFormats.on = true
    try { assert.equal(timeFormat('NOW()', s0(t))?.code, 'dd/mm/yyyy hh:mm'); assert.equal(timeFormat('TIME(8,30,0)', s0(t))?.code, 'hh:mm'); assert.equal(timeFormat('A1+TIME(8,30,0)', s0(t))?.code, 'dd/mm/yyyy hh:mm') } finally { cellFormats.on = was }
  })
  // [/feature:cellformat]
})

describe('Mehrere Summenzeilen', () => {
  const list = (totals: string[]) => {
    const c: Record<string, Cell> = {}; ['Ort', 'Art', 'Nr', 'Wert'].forEach((x, i) => { c[colName(i) + '1'] = { v: x, s: { b: true } } })
    for (let r = 2; r <= 11; r++) { c['A' + r] = { v: 'O' + r }; c['B' + r] = { v: 'x' }; c['C' + r] = { v: r }; c['D' + r] = { v: r * 10 } }
    totals.forEach((f, i) => { c['A' + (12 + i)] = { v: 'Z' + i }; c['D' + (12 + i)] = { f } })
    return make(c)
  }
  const T = ['SUM(D2:D11)', 'AVERAGE(D2:D11)', 'MAX(D2:D11)']
  for (const n of [1, 2, 3]) it(`${n}: Sortieren und „Tabelle erstellen“ lassen sie außen vor`, () => {
    const t = list(T.slice(0, n)), vals = compute(t).s, b = regionAt(vals, 4, 3)!
    assert.equal(b.r2, 10 + n); const d = dataOf(s0(t), b, true); assert.deepEqual([d.r1, d.r2], [1, 10])
    const x = apply(t, sortOp(s0(t), vals, d, [{ col: 3, desc: true }], 'de')!), v = compute(x).s
    assert.equal(v.get('D2'), 110); assert.equal(v.get('D12'), 650); assert.equal(s0(x).cells.D12.f, T[0])
    assert.deepEqual(proposeTable(t, compute(t), s0(t), { r1: 4, r2: 4, c1: 3, c2: 3 }), { box: { r1: 0, r2: 10, c1: 0, c2: 3 }, head: true })
    assert.equal(proposeTable(t, compute(t), s0(t), b).box.r2, b.r2, 'ausdrücklich markiert bleibt markiert')
  })
  it('eine laufende Summe gehört zu den Daten', () => {
    const t = list([]); for (let r = 2; r <= 11; r++) s0(t).cells['E' + r] = { f: `SUM(D$2:D${r})` }
    for (let r = 3; r <= 11; r++) s0(t).cells['F' + r] = { f: `SUM(F$1:F${r - 1})` }
    assert.equal(dataOf(s0(t), { r1: 0, r2: 10, c1: 0, c2: 4 }, true).r2, 10)
    assert.ok(isTotal(s0(t), 10, 5, 5)); assert.ok(dataOf(s0(t), { r1: 0, r2: 10, c1: 0, c2: 5 }, true).r2 >= 9)
  })
})

it('Zeilen löschen nennt nur die sichtbaren', () => {
  assert.equal(shownRows(new Set([2, 3, 9]), { r1: 1, r2: 4, c1: 0, c2: 0 }), 2); assert.equal(shownRows(new Set(), { r1: 1, r2: 4, c1: 0, c2: 0 }), 4)
})

describe('Gründe beim Speichern', () => {
  const t = () => make({ A1: { f: 'FOO(1)' }, A2: { f: 'Unbekannt+1' }, A3: { f: '1+' }, A4: { f: 'SUM(Preise)' }, B1: { v: 2 } }, { names: { Preise: { f: 'S!$B$1:$B$2' } } })
  it('.xlsx nennt unbekannte Funktionen und Namen', () => both(async () => {
    const l = (await exportXlsx(t())).notes.filter(n => n.k === 'exportFormula').map(n => [n.why?.k, n.why?.s, n.cells])
    assert.deepEqual(l.sort(), [['fn', 'FOO', ['S!A1']], ['name', 'Unbekannt', ['S!A2']], [undefined, undefined, ['S!A3']]].sort())
  }))
  it('.ods auch, statt benannter Bereiche', () => both(async () => {
    const l = (await writeOds(t())).notes
    for (const [k, s, c] of [['fn', 'FOO', 'S!A1'], ['name', 'Unbekannt', 'S!A2']]) assert.ok(l.some(n => n.k !== 'odfNames' && n.why?.k === k && n.why.s === s && n.cells.includes(c)), `${k} ${JSON.stringify(l)}`)
    assert.ok(!l.some(n => n.k === 'odfNames' && n.cells.some(c => c === 'S!A1' || c === 'S!A2')))
  }))
})

describe('Neues auf dem Blatt', () => {
  const pic = (r: number, c: number): Pic => ({ f: '', r, c, x: 0, y: 0, w: 480, h: 240 })
  const sheet = (...l: Pic[]): Sheet => ({ id: 's', name: 'S', cells: {}, images: Object.fromEntries(l.map((p, i) => ['p' + i, p])) })
  it('liegt unter dem, was dort schon liegt', () => {
    assert.equal(freeRow(sheet(), pic(0, 4), 24, 96), 0); assert.equal(freeRow(sheet(pic(0, 4)), pic(0, 4), 24, 96), 10); assert.equal(freeRow(sheet(pic(0, 4), pic(10, 6)), pic(2, 4), 24, 96), 20)
    assert.equal(freeRow(sheet(pic(0, 9)), pic(0, 4), 24, 96), 0, 'daneben ist Platz')
  })
  it('SmartArt aus Zellen übernimmt, was dort zu sehen ist', () => {
    const s = s0(make({ A1: { v: 1234.5, s: { nf: { k: 'cur', cur: 'EUR' } } }, B1: { v: 46000, s: { nf: { k: 'date' } } }, A2: { v: ' Ort\nLand ' }, B2: { v: true } })), vals = new Map<string, Value>(Object.entries(s.cells).map(([k, c]) => [k, c.v!]))
    assert.deepEqual(textsIn(s, vals, { r1: 0, r2: 5, c1: 0, c2: 1 }, 'de', 60), ['1.234,50 €', show(46000, { k: 'date' }, 'de'), 'Ort Land', 'WAHR'])
    assert.equal(textsIn(s, vals, { r1: 0, r2: 5, c1: 0, c2: 1 }, 'de', 2).length, 2)
  })
})
