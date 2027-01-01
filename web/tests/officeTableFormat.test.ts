// [feature:tableformat]
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Collab, rebase, readOps, splitOp } from '../src/office/collab.ts'
import { rng, Server as Base, Time } from './coedit.ts'
import { pasteOps, run } from '../src/office/grid.ts'
import { apply, type Cell, compute, invert, type Name, type Op, readTable, type Table, transform, type Values, writeTable } from '../src/office/table.ts'
import { hiddenRows } from '../src/office/rows.ts'
import { useTableFormat } from '../src/office/tabMode.ts'
import { spotOf, spotsOf } from '../src/office/tabRows.ts'
import * as T from '../src/office/tabOps.ts'

useTableFormat(() => true)
const cell = (x: unknown): Cell => typeof x === 'string' && x[0] === '=' ? { f: x.slice(1) } : typeof x === 'object' ? x as Cell : { v: x as string }
/** Blatt „T“ (s) aus Zeilen ab A1; null: leer. Zweites Blatt „Z“ (z) */
const make = (rows: unknown[][], names: Record<string, Name> = {}, more: object = {}, other: Record<string, Cell> = {}): Table => {
  const cells: Record<string, Cell> = {}
  rows.forEach((l, r) => l.forEach((x, c) => { if (x !== null) cells['ABCDEFGHIJ'[c] + (r + 1)] = cell(x) }))
  return { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'T', cells, ...more }, { id: 'z', name: 'Z', cells: other }], ...(Object.keys(names).length ? { names } : {}) }
}
const calc = (t: Table): Values => compute(t, () => new Date(2025, 0, 1)), S = (t: Table) => t.sheets[0]
/** Schritte ausführen, prüfen, dass sie eine Sendung unverändert überstehen und sich ganz zurücknehmen lassen */
const go = (t: Table, x: { ops: Op[] } | Op[] | T.Refusal): Table => {
  assert.ok(!('why' in x), JSON.stringify(x))
  const ops = Array.isArray(x) ? x : (x as { ops: Op[] }).ops, sent = JSON.parse(JSON.stringify(ops)) as Op[], before = JSON.stringify(t)
  assert.deepEqual(readOps(sent), sent)
  const r = run(t, ops), back = run(r.table, JSON.parse(JSON.stringify(r.step.back)) as Op[])
  assert.equal(JSON.stringify(t), before); assert.deepEqual(back.table, t); assert.deepEqual(run(back.table, back.step.back).table, r.table)
  assert.deepEqual(readTable(writeTable(r.table), 'x').names, r.table.names)
  return r.table
}
const at = (t: Table, k: string, s = 's') => calc(t)[s].get(k), f = (t: Table, k: string, i = 0) => t.sheets[i].cells[k]?.f
const box = (r1: number, c1: number, r2: number, c2: number) => ({ r1, c1, r2, c2 })
const put = (k: string, x: unknown, s = 's'): Op => ({ t: 'val', s, c: { [k]: x === null ? null : cell(x) } })
const colOf = (c: number) => String.fromCharCode(65 + c)
const pos = (k: string) => { const m = /([A-Z])(\d+)/.exec(k)!; return box(Number(m[2]) - 1, m[1].charCodeAt(0) - 65, Number(m[2]) - 1, m[1].charCodeAt(0) - 65) }
const type = (t: Table, k: string, x: unknown) => go(t, T.editOps(t, 's', pos(k), [put(k, x)]))
const range = (t: Table, n: string) => { const b = spotOf(t, n)!.box; return [b.r1, b.c1, b.r2, b.c2] }
/** Posten: Was, Menge, Preis; zwei Zeilen */
const list = (more: Partial<Name> = {}, rows: unknown[][] = []) => make([['Was', 'Menge', 'Preis'], ['Holz', 2, 5], ['Leim', 3, 4], ...rows], { Posten: { f: 'T!$A$1:$C$3', cols: ['Was', 'Menge', 'Preis'], fb: true, ts: { n: 'TableStyleMedium2', rs: true }, ...more } })

describe('Tabelle anlegen', () => {
  it('fehlende, doppelte und berechnete Überschriften werden eindeutige Texte', () => {
    const t = make([['Ort', null, 'Ort', 'Wert', 2024, '=1+1'], [1, 2, 3, 4, 5, 6]]), m = T.createTable(t, calc(t), S(t), box(0, 0, 1, 5), { head: true }) as T.Made, x = go(t, m)
    assert.deepEqual(x.names!.Tabelle1.cols, ['Ort', 'Spalte1', 'Ort2', 'Wert', '2024', '2']); assert.equal(S(x).cells.E1.v, '2024'); assert.equal(S(x).cells.F1.f, undefined)
    assert.deepEqual({ ...x.names!.Tabelle1, cols: 0 }, { f: 'T!$A$1:$F$2', cols: 0, fb: true, ts: { n: 'TableStyleMedium2', rs: true } }); assert.equal(m.name, 'Tabelle1')
  })
  it('ohne Überschriften kommt eine Zeile darüber, frei oder eingefügt', () => {
    const t = make([[null], [1, 2], [3, 4]]), x = go(t, T.createTable(t, calc(t), S(t), box(1, 0, 2, 1), { head: false }) as T.Made); assert.deepEqual(range(x, 'Tabelle1'), [0, 0, 2, 1]); assert.equal(S(x).cells.A1.v, 'Spalte1')
    const u = make([['Titel'], [1, 2], [3, 4]]), y = go(u, T.createTable(u, calc(u), S(u), box(1, 0, 2, 1), { head: false }) as T.Made); assert.deepEqual(range(y, 'Tabelle1'), [1, 0, 3, 1]); assert.equal(S(y).cells.A1.v, 'Titel'); assert.equal(S(y).cells.B2.v, 'Spalte2'); assert.equal(S(y).cells.A4.v, 3)
  })
  it('leere Fläche wird genau so groß; eine Zeile bekommt eine Datenzeile', () => {
    const t = make([]), x = go(t, T.createTable(t, calc(t), S(t), box(2, 1, 5, 3), { head: false, style: 'TableStyleDark3' }) as T.Made); assert.deepEqual(range(x, 'Tabelle1'), [2, 1, 5, 3]); assert.equal(S(x).cells.D3.v, 'Spalte3'); assert.equal(x.names!.Tabelle1.ts!.n, 'TableStyleDark3')
    const y = go(t, T.createTable({ ...t, lang: 'en' }, calc(t), S(t), box(2, 1, 2, 1), { head: true }) as T.Made); assert.deepEqual(range(y, 'Table1'), [2, 1, 3, 1]); assert.equal(S(y).cells.B3.v, 'Column1')
  })
  it('andere Tabelle, Matrixergebnis: geht nicht; Verbund wird getrennt; Filter des Blatts geht über', () => {
    const t = list(); assert.deepEqual(T.createTable(t, calc(t), S(t), box(2, 2, 6, 4), { head: true }), { why: 'table' })
    const a = make([['=SEQUENCE(3)']]); assert.deepEqual(T.createTable(a, calc(a), S(a), box(1, 0, 3, 1), { head: true }), { why: 'array' })
    const m = make([['A', 'B'], [1, 2]], {}, { merges: { A2: [1, 2] } }), y = T.createTable(m, calc(m), S(m), box(0, 0, 1, 1), { head: true }) as T.Made; assert.ok(y.merged); assert.equal(S(go(m, y)).merges, undefined)
    const g = make([['A', 'B'], [1, 2], [3, 4]], {}, { filter: { r: 0, r2: 2, c1: 1, c2: 1, hide: { 1: ['n2'] } } }), z = go(g, T.createTable(g, calc(g), S(g), box(0, 0, 2, 1), { head: true }) as T.Made); assert.equal(S(z).filter, undefined); assert.deepEqual(z.names!.Tabelle1.col, { 1: { h: ['n2'] } }); assert.deepEqual([...hiddenRows(z, calc(z)).s], [1])
  })
  it('was direkt darunter steht, bleibt draußen, wenn es nicht markiert war', () => {
    const t = make([['A'], [1], [2], [3]]), x = go(t, T.createTable(t, calc(t), S(t), box(0, 0, 2, 0), { head: true }) as T.Made); assert.deepEqual(range(x, 'Tabelle1'), [0, 0, 2, 0]); assert.equal(x.names!.Tabelle1.fix, true)
  })
  it('Vorschlag: Bereich um die Zelle, Überschriften erkannt', () => {
    const t = make([['Ort', 'Wert'], ['Bonn', 1], ['Köln', 2]]); assert.deepEqual(T.proposeTable(t, calc(t), S(t), box(1, 1, 1, 1)), { box: box(0, 0, 2, 1), head: true })
    const n = make([[1, 2], [3, 4]]); assert.equal(T.proposeTable(n, calc(n), S(n), box(0, 0, 0, 0)).head, false); assert.deepEqual(T.proposeTable(n, calc(n), S(n), box(0, 0, 99999, 1)).box, box(0, 0, 1, 1))
  })
})

describe('Überschriften und Namen', () => {
  const uses = () => { const t = list({}, []); S(t).cells.D2 = { f: 'Posten[@Menge]*Posten[@Preis]' }; t.names!.Posten = { ...t.names!.Posten, f: 'T!$A$1:$D$3', cols: ['Was', 'Menge', 'Preis', 'Summe'] }; S(t).cells.D1 = { v: 'Summe' }; S(t).cells.D3 = { f: '[@Menge]*[@Preis]' }; t.sheets[1].cells.A1 = { f: 'SUM(Posten[[Menge]:[Preis]])+SUM(posten[Preis])' }; t.names!.Alle = { f: 'SUM(Posten[Menge])' }; return t }
  it('umbenannte Überschrift zieht alle Formeln mit, auch ohne Tabellennamen', () => {
    const t = uses(), x = type(t, 'B1', 'Stück'); assert.equal(f(x, 'D2'), 'Posten[@Stück]*Posten[@Preis]'); assert.equal(f(x, 'D3'), '[@Stück]*[@Preis]'); assert.equal(f(x, 'A1', 1), 'SUM(Posten[[Stück]:[Preis]])+SUM(posten[Preis])'); assert.equal(x.names!.Alle.f, 'SUM(Posten[Stück])'); assert.equal(at(x, 'A1', 'z'), 5 + 2 * 9)
    assert.equal(x.names!.Posten.col![1].was, 'Menge')
  })
  it('zwei Überschriften tauschen, Sonderzeichen, leer und doppelt', () => {
    const t = uses(), x = go(t, T.withTables(t, [{ t: 'val', s: 's', c: { B1: { v: 'Preis' }, C1: { v: 'Menge' } } }])); assert.equal(f(x, 'D2'), 'Posten[@Preis]*Posten[@Menge]'); assert.equal(at(x, 'D2'), 10); assert.deepEqual(x.names!.Posten.cols, ['Was', 'Preis', 'Menge', 'Summe'])
    const y = type(t, 'C1', "Preis ['#1' @]"); assert.equal(f(y, 'D2'), "Posten[@Menge]*Posten[@[Preis '['''#1'' '@']]]"); assert.equal(at(y, 'D2'), 10)
    assert.equal(S(type(t, 'B1', null)).cells.B1.v, 'Spalte1'); assert.equal(S(type(t, 'B1', 'was')).cells.B1.v, 'was2'); assert.equal(S(type(t, 'B1', 12.5)).cells.B1.v, '12,5')
  })
  it('Tabelle umbenennen: Formeln, Namen, Regeln; vergebene und ungültige Namen', () => {
    const t = uses(); S(t).checks = { rabcd: { k: 'list', a: 'Posten[Was]', on: [[5, 0, 5, 0]] } }
    const x = go(t, T.renameTable(t, 'Posten', 'Waren')); assert.equal(f(x, 'A1', 1), 'SUM(Waren[[Menge]:[Preis]])+SUM(Waren[Preis])'); assert.equal(S(x).checks!.rabcd.a, 'Waren[Was]'); assert.equal(f(x, 'D3'), '[@Menge]*[@Preis]'); assert.equal(at(x, 'D3'), 12)
    assert.deepEqual([T.renameTable(t, 'Posten', 'alle'), T.renameTable(t, 'Posten', 'A1'), T.renameTable(t, 'Posten', 'Zwei Wörter')], [{ why: 'taken' }, { why: 'name' }, { why: 'name' }]); assert.ok(go(t, T.renameTable(t, 'Posten', 'POSTEN')).names!.POSTEN)
  })
  it('Überschriften aus- und einblenden', () => {
    const t = list({ col: { 1: { h: ['n2'] } } }), v = calc(t), x = go(t, T.headOps(t, v, 'Posten', false)); assert.deepEqual(range(x, 'Posten'), [1, 0, 2, 2]); assert.equal(S(x).cells.A1, undefined); assert.equal(x.names!.Posten.fb, undefined); assert.deepEqual(hiddenRows(x, calc(x)), {}); assert.equal(at(go(x, [put('F1', '=SUM(Posten[Menge])')]), 'F1'), 5)
    const y = go(x, T.headOps(x, calc(x), 'Posten', true)); assert.deepEqual(range(y, 'Posten'), [0, 0, 2, 2]); assert.equal(S(y).cells.B1.v, 'Menge'); assert.equal(y.names!.Posten.fb, true)
    const u = go(x, [put('A1', 'im Weg')]), z = go(u, T.headOps(u, calc(u), 'Posten', true)); assert.deepEqual(range(z, 'Posten'), [1, 0, 3, 2]); assert.equal(S(z).cells.A1.v, 'im Weg'); assert.equal(S(z).cells.A3.v, 'Holz')
  })
})

describe('Tabelle erweitern', () => {
  it('darunter und rechts getippt gehört dazu, mit Formeln, Aussehen und Regeln', () => {
    const t = make([['Was', 'Menge', 'Doppelt'], ['Holz', 2, '=B2*2'], ['Leim', { v: 3, s: { b: true } }, '=B3*2']], { Posten: { f: 'T!$A$1:$C$3', cols: ['Was', 'Menge', 'Doppelt'], fb: true } }, { checks: { rabcd: { k: 'num', a: '0', op: '>', on: [[1, 1, 2, 1]] } }, conds: { cabcd: { k: 'cell', op: '>', a: '1', s: { b: true }, n: 1, at: 'B2', on: [[1, 1, 2, 1]] } } })
    const x = type(t, 'A4', 'Nagel'); assert.equal(x.names!.Posten.f, 'T!$A$1:$C$4'); assert.equal(f(x, 'C4'), 'B4*2'); assert.deepEqual(S(x).cells.B4, { s: { b: true } }); assert.deepEqual(S(x).checks!.rabcd.on, [[1, 1, 3, 1]]); if (S(t).conds) assert.deepEqual(S(x).conds!.cabcd.on, [[1, 1, 3, 1]])
    const y = type(x, 'D1', 'Ort'); assert.deepEqual(range(y, 'Posten'), [0, 0, 3, 3]); assert.deepEqual(y.names!.Posten.cols, ['Was', 'Menge', 'Doppelt', 'Ort'])
    assert.equal(S(type(x, 'D3', 7)).cells.D1.v, 'Spalte1')
  })
  it('eingefügte Blöcke, auch über die letzte Zeile und Spalte hinaus', () => {
    const t = list(), b = box(3, 0, 5, 3), c: Record<string, Cell> = {}; for (let r = 4; r <= 6; r++) for (const x of 'ABCD') c[x + r] = { v: x + r }
    const x = go(t, T.editOps(t, 's', b, [{ t: 'val', s: 's', c }])); assert.deepEqual(range(x, 'Posten'), [0, 0, 5, 3]); assert.equal(S(x).cells.D1.v, 'Spalte1')
    const y = go(t, T.editOps(t, 's', box(2, 1, 4, 1), [{ t: 'val', s: 's', c: { B3: { v: 1 }, B4: { v: 2 }, B5: { v: 3 } } }])); assert.deepEqual(range(y, 'Posten'), [0, 0, 4, 2])
  })
  it('wächst nicht: Summe, Summenzeile, belegte Nachbarn, andere Tabelle, abseits', () => {
    const t = list(); assert.deepEqual(range(type(t, 'A4', 'Summe'), 'Posten'), [0, 0, 2, 2]); assert.deepEqual(range(type(t, 'B4', '=SUM(B2:B3)'), 'Posten'), [0, 0, 2, 2]); assert.deepEqual(range(type(t, 'A5', 'x'), 'Posten'), [0, 0, 2, 2]); assert.deepEqual(range(type(t, 'E1', 'x'), 'Posten'), [0, 0, 2, 2])
    const tot = go(t, T.totalOps(t, calc(t), 'Posten', true)); assert.deepEqual(range(type(tot, 'A5', 'x'), 'Posten'), [0, 0, 3, 2])
    const side = go(t, [put('D3', 'alt')]); assert.deepEqual(range(type(side, 'D1', 'neu'), 'Posten'), [0, 0, 2, 2])
    const two = list(); two.names!.B = { f: 'T!$A$4:$C$5', cols: ['a', 'b', 'c'] }; assert.deepEqual(range(type(two, 'A4', 'x'), 'Posten'), [0, 0, 2, 2])
  })
  it('nach „Summe“ wächst sie wieder, sobald die Zeile darunter frei ist', () => {
    const t = type(list(), 'A4', 'Summe'); assert.equal(t.names!.Posten.fix, true)
    const x = type(type(t, 'A4', null), 'A4', 'Nagel'); assert.equal(x.names!.Posten.fix, undefined); assert.deepEqual(range(x, 'Posten'), [0, 0, 3, 2])
  })
  it('eine geleerte Zeile am Ende bleibt in der Tabelle', () => { const t = type(list(), 'A4', 'Nagel'); assert.deepEqual(range(type(t, 'A4', null), 'Posten'), [0, 0, 3, 2]) })
  it('Tab in der letzten Zelle: neue Zeile, die Summenzeile rückt', () => {
    const t = list(), a = T.addRow(t, calc(t), 'Posten') as { ops: Op[]; row: number }, x = go(t, a); assert.equal(a.row, 3); assert.deepEqual(range(x, 'Posten'), [0, 0, 3, 2])
    const s = go(t, T.totalOps(t, calc(t), 'Posten', true)), u = go(s, [put('F1', '=C4')]), y = go(u, T.addRow(u, calc(u), 'Posten')); assert.deepEqual(range(y, 'Posten'), [0, 0, 4, 2]); assert.equal(f(y, 'C5'), 'SUBTOTAL(109,Posten[Preis])'); assert.equal(f(y, 'F1'), 'C5'); assert.equal(S(y).cells.C4, undefined)
    const w = go(s, [put('A5', 'darunter')]), z = go(w, T.addRow(w, calc(w), 'Posten')); assert.equal(S(z).cells.A6.v, 'darunter'); assert.equal(at(go(z, [put('C4', 10)]), 'C5'), 19)
  })
  it('berechnete Spalte füllt sich, eigener Schritt; nicht bei Vorhandenem', () => {
    const t = list(); t.names!.Posten = { ...t.names!.Posten, f: 'T!$A$1:$D$3', cols: ['Was', 'Menge', 'Preis', 'Summe'] }; S(t).cells.D1 = { v: 'Summe' }
    const a = type(t, 'D3', '=[@Menge]*[@Preis]'), x = go(a, T.calcOps(a, calc(a), 's', 2, 3)); assert.equal(f(x, 'D2'), '[@Menge]*[@Preis]'); assert.deepEqual(x.names!.Posten.col, { 3: { k: true } })
    const b = type(x, 'D2', '=B2+1'), y = go(b, T.calcOps(b, calc(b), 's', 1, 3)); assert.equal(f(y, 'D3'), 'B3+1'); assert.equal(f(type(y, 'A4', 'x'), 'D4'), 'B4+1')
    const c = type(t, 'C2', '=1+1'); assert.deepEqual(T.calcOps(c, calc(c), 's', 1, 2), []); assert.deepEqual(T.calcOps(t, calc(t), 's', 1, 1), [])
  })
  it('Größe ändern', () => {
    const t = list({}, [['Rest', 9, 9]]); t.names!.Posten.fix = true; const v = calc(t)
    const x = go(t, T.resizeOps(t, v, 'Posten', box(0, 0, 3, 3))); assert.deepEqual(range(x, 'Posten'), [0, 0, 3, 3]); assert.equal(x.names!.Posten.fix, undefined); assert.equal(S(x).cells.D1.v, 'Spalte1')
    const y = go(x, T.resizeOps(x, calc(x), 'Posten', box(0, 1, 1, 2))); assert.deepEqual(range(y, 'Posten'), [0, 1, 1, 2]); assert.equal(y.names!.Posten.fix, true); assert.deepEqual(y.names!.Posten.cols, ['Menge', 'Preis'])
    assert.deepEqual([T.resizeOps(t, v, 'Posten', box(1, 0, 3, 2)), T.resizeOps(t, v, 'Posten', box(0, 5, 3, 7)), T.resizeOps(t, v, 'Posten', box(0, 0, 0, 2))], [{ why: 'head' }, { why: 'apart' }, { why: 'small' }])
    const s = go(list(), T.totalOps(list(), calc(list()), 'Posten', true)), z = go(s, T.resizeOps(s, calc(s), 'Posten', box(0, 0, 6, 2))); assert.equal(f(z, 'C7'), 'SUBTOTAL(109,Posten[Preis])'); assert.equal(spotOf(z, 'Posten')!.r2, 5)
    const w = go(s, [put('A7', 'x')]); assert.deepEqual(T.resizeOps(w, calc(w), 'Posten', box(0, 0, 6, 2)), { why: 'total' })
  })
})

describe('Summenzeile', () => {
  it('ein, alle Funktionen, aus und wieder ein', () => {
    const t = list(), x = go(t, T.totalOps(t, calc(t), 'Posten', true)); assert.equal(S(x).cells.A4.v, 'Ergebnis'); assert.equal(at(x, 'C4'), 9); assert.equal(T.totalFn(x, 'Posten', 2), 109); assert.equal(T.totalFn(x, 'Posten', 1), 0); assert.equal(T.totalFn(x, 'Posten', 0), null)
    const want: Record<number, unknown> = { 101: 2.5, 102: 2, 103: 2, 104: 3, 105: 2, 107: Math.SQRT1_2, 109: 5, 110: 0.5 }
    for (const { n } of T.TOTAL_FNS) { const y = go(x, T.setTotal(x, 'Posten', 1, n)); assert.equal(T.totalFn(y, 'Posten', 1), n); if (n) assert.ok(Math.abs(at(y, 'B4') as number - (want[n] as number)) < 1e-12, String(n)) }
    const m = go(go(x, T.setTotal(x, 'Posten', 1, 104)), [{ t: 'style', s: 's', c: { B4: { i: true } } }]), off = go(m, T.totalOps(m, calc(m), 'Posten', false)); assert.deepEqual(range(off, 'Posten'), [0, 0, 2, 2]); assert.equal(S(off).cells.B4, undefined)
    const on = go(off, T.totalOps(off, calc(off), 'Posten', true)); assert.deepEqual(on, m)
  })
  it('Text zählen statt summieren; belegte Zeile darunter rückt; Summe von Hand wird übernommen', () => {
    const t = make([['Ort', 'Land'], ['Bonn', 'DE'], ['Wien', 'AT']], { O: { f: 'T!$A$1:$B$3', cols: ['Ort', 'Land'], fix: true } }, {}), u = go(t, [put('A4', 'Rest')]), x = go(u, T.totalOps(u, calc(u), 'O', true)); assert.equal(at(x, 'B4'), 2); assert.equal(S(x).cells.A5.v, 'Rest'); assert.equal(x.names!.O.fix, undefined)
    const h = go(list(), [put('A4', 'Summe'), put('C4', '=SUM(C2:C3)')]), y = go(h, T.totalOps(h, calc(h), 'Posten', true)); assert.deepEqual(range(y, 'Posten'), [0, 0, 3, 2]); assert.equal(f(y, 'C4'), 'SUM(C2:C3)')
  })
})

describe('Filter je Tabelle', () => {
  const two = () => { const t = make([['A', 'B', null, 'C'], [1, 10, null, 'x'], [2, 20, null, 'y'], [3, 30, null, 'x'], [null], ['Liste'], [7], [8]], { Eins: { f: 'T!$A$1:$B$4', cols: ['A', 'B'], fb: true }, Zwei: { f: 'T!$D$1:$D$4', cols: ['C'], fb: true } }, { filter: { r: 5, r2: 7, c1: 0, c2: 0 } }); return t }
  it('zwei Tabellen und eine Liste filtern zugleich, Summen lassen Ausgefiltertes weg', () => {
    const t = two(), l = T.filterSpots(t, calc(t), S(t)); assert.deepEqual(l.map(x => [x.tab, x.head, x.r1, x.r2, x.c1, x.c2]), [['Eins', 0, 1, 3, 0, 1], ['Zwei', 0, 1, 3, 3, 3], [undefined, 5, 6, 7, 0, 0]])
    let x = go(t, [l[0].set(0, ['n1'])]); assert.deepEqual([...hiddenRows(x, calc(x)).s], [1]); x = go(x, [l[1].set(3, ['sy']), l[2].set(0, ['n7'])]); assert.deepEqual([...hiddenRows(x, calc(x)).s].sort(), [1, 2, 6])
    assert.equal(at(go(x, [put('F1', '=SUBTOTAL(109,Eins[B])')]), 'F1'), 30); const y = go(x, T.filterSpots(x, calc(x), S(x))[0].clear()); assert.deepEqual([...hiddenRows(y, calc(y)).s].sort(), [2, 6])
    const off = go(x, T.filterButtonOps(x, 'Zwei', false)); assert.equal(off.names!.Zwei.fb, undefined); assert.equal(off.names!.Zwei.col, undefined)
  })
  it('Filter des Blatts auf der Überschriftenzeile einer Tabelle zieht beim Lesen um, nur mit Schalter', () => {
    const t = two(); delete t.names!.Eins.fb; S(t).filter = { r: 0, r2: 3, c1: 0, c2: 1, hide: { 1: ['n20'] } }; const text = writeTable(t), x = readTable(text, 'x')
    assert.equal(S(x).filter, undefined); assert.deepEqual(x.names!.Eins, { ...t.names!.Eins, fb: true, col: { 1: { h: ['n20'] } } }); assert.deepEqual(hiddenRows(x, calc(x)), hiddenRows(t, calc(t)))
    useTableFormat(() => false); assert.deepEqual(S(readTable(text, 'x')).filter, S(t).filter); useTableFormat(() => true)
  })
  it('sortieren, ohne Überschrift und Summenzeile', () => {
    let t = list(); t = go(t, T.totalOps(t, calc(t), 'Posten', true)); const x = go(t, [T.sortTableOp(t, calc(t), 'Posten', [{ col: 1, desc: true }])!]); assert.deepEqual(['A1', 'A2', 'A3', 'A4'].map(k => S(x).cells[k].v), ['Was', 'Leim', 'Holz', 'Ergebnis']); assert.equal(T.sortTableOp(x, calc(x), 'Posten', [{ col: 1, desc: true }]), null)
  })
})

describe('Zeilen und Spalten, Duplikate, Umwandeln', () => {
  const del = (axis: 'row' | 'col', a: number, n = 1): Op => ({ t: 'del', s: 's', axis, at: a, n }), ins = (axis: 'row' | 'col', a: number, n = 1): Op => ({ t: 'ins', s: 's', axis, at: a, n }), both = (t: Table, ...o: Op[]) => go(t, T.withTables(t, o))
  it('eingefügte Spalten bekommen eine Überschrift, Angaben je Spalte wandern', () => {
    const t = list({ col: { 1: { h: ['n2'] }, 2: { t: { f: 'SUM(C2:C3)' } } } }), x = both(t, ins('col', 1, 2)); assert.deepEqual(x.names!.Posten.cols, ['Was', 'Spalte1', 'Spalte2', 'Menge', 'Preis']); assert.deepEqual(x.names!.Posten.col, { 3: { h: ['n2'] }, 4: { t: { f: 'SUM(E2:E3)' } } })
    assert.deepEqual(both(t, del('col', 0)).names!.Posten.col, { 0: { h: ['n2'] }, 1: { t: { f: 'SUM(B2:B3)' } } }); assert.deepEqual(both(t, del('col', 1)).names!.Posten.cols, ['Was', 'Preis'])
  })
  it('gelöschte Überschriften, Summenzeile, alle Daten, ganze Tabelle', () => {
    const t = list(), s = go(t, T.totalOps(t, calc(t), 'Posten', true)); assert.deepEqual(both(t, del('row', 0)).names!.Posten, { f: 'T!$A$1:$C$2', cols: ['Was', 'Menge', 'Preis'], head: false, ts: { n: 'TableStyleMedium2', rs: true } })
    assert.equal(both(s, del('row', 3)).names!.Posten.total, undefined)
    const e = both(s, del('row', 1, 2)); assert.deepEqual(range(e, 'Posten'), [0, 0, 2, 2]); assert.equal(S(e).cells.A3.v, 'Ergebnis'); assert.deepEqual(range(both(t, del('row', 1, 2)), 'Posten'), [0, 0, 1, 2])
    assert.equal(both(t, del('row', 0, 3)).names, undefined); assert.equal(both(t, del('col', 0, 3)).names, undefined); assert.equal(both(t, { t: 'delSheet', s: 's' }).names, undefined)
  })
  it('Schritte ohne Tabelle bleiben allein, vorhandene Abweichungen unangetastet', () => {
    const t = list(); S(t).cells.B1 = { v: 'Anders' }; assert.deepEqual(T.tableOps(t, [put('B2', 1)]), []); assert.deepEqual(T.tableOps(t, [put('F9', 1)]), []); assert.deepEqual(T.tableOps(make([[1]]), [put('A1', 1), del('row', 0)]), [])
  })
  it('Duplikate: erste bleibt, ohne Groß und Klein, Summenzeile rückt nach', () => {
    let t = make([['Ort', 'N'], ['Bonn', 1], ['Wien', 2], ['bonn', 3], ['Rom', 4]], { O: { f: 'T!$A$1:$B$5', cols: ['Ort', 'N'], fb: true } }); t = go(t, T.totalOps(t, calc(t), 'O', true))
    const d = T.duplicateOps(t, calc(t), 'O', [0]) as { ops: Op[]; removed: number; left: number }, x = go(t, d); assert.deepEqual([d.removed, d.left], [1, 3]); assert.deepEqual(range(x, 'O'), [0, 0, 4, 1]); assert.deepEqual(['A2', 'A3', 'A4', 'A5'].map(k => S(x).cells[k].v), ['Bonn', 'Wien', 'Rom', 'Ergebnis']); assert.equal(at(x, 'B5'), 7); assert.equal(S(x).cells.A6, undefined)
    assert.equal((T.duplicateOps(t, calc(t), 'O', [0, 1]) as { removed: number }).removed, 0)
  })
  it('in Bereich umwandeln: gleiche Ergebnisse, Aussehen in den Zellen', () => {
    let t = list(); t = go(t, T.totalOps(t, calc(t), 'Posten', true)); t = go(t, [put('F2', '=SUM(Posten[Preis])+ROWS(Posten)'), put('D2', '=Posten[@Menge]*2'), put('A1', '=Posten[[#Totals],[Preis]]&Posten[[#Headers],[Was]]', 'z')])
    S(t).checks = { rabcd: { k: 'list', a: 'Posten[Was]', on: [[9, 0, 9, 0]] } }
    const x = go(t, T.toRangeOps(t, calc(t), 'Posten')); assert.equal(x.names, undefined); assert.equal(f(x, 'F2'), 'SUM($C$2:$C$3)+ROWS($A$2:$C$3)'); assert.equal(f(x, 'C4'), 'SUBTOTAL(109,$C$2:$C$3)'); assert.equal(f(x, 'A1', 1), 'T!$C$4&T!$A$1'); assert.equal(S(x).checks!.rabcd.a, '$A$2:$A$3')
    for (const [k, i] of [['F2', 0], ['D2', 0], ['C4', 0], ['A1', 1]] as const) assert.equal(at(x, k, 'sz'[i]), at(t, k, 'sz'[i]), k)
    assert.ok(S(x).cells.A1.s!.bg); assert.ok(S(x).cells.A2.s!.bg); assert.equal(S(x).cells.A3.s!.bg, undefined)
  })
  it('Vorlage und Schalter, Kopie eines Blatts', () => {
    const t = list(), x = go(t, T.styleOps(t, 'Posten', { n: 'TableStyleLight3', rs: false, fc: true })); assert.deepEqual(x.names!.Posten.ts, { fc: true, n: 'TableStyleLight3' }); assert.deepEqual(go(x, T.styleOps(x, 'Posten', { n: null })).names!.Posten.ts, { fc: true })
    const u = go(t, [put('E2', '=SUM(Posten[Menge])')]), c = go(u, [{ t: 'addSheet', at: 2, sheet: { ...S(u), id: 'k', name: 'K' } }]), y = go(c, T.copyTables(c, 's', 'k')); assert.equal(y.names!.Tabelle1.f, 'K!$A$1:$C$3'); assert.equal(f(y, 'E2', 2), 'SUM(Tabelle1[Menge])'); assert.equal(f(y, 'E2'), 'SUM(Posten[Menge])')
  })
})

describe('Schritte tab und ren gemeinsam', () => {
  /** Beide Reihenfolgen enden gleich, die jeweils spätere gilt */
  const pair = (t: Table, a: Op[], b: Op[]) => [[a, b], [b, a]].map(([mine, theirs]) => { let q: Op[][] = [mine], u = t; for (const o of theirs) { const r = rebase(u, q, o); q = r.groups; u = apply(u, o) } return q.flat().reduce(apply, u) })
  const tab = (p?: object, col?: object): Op => ({ t: 'tab', s: 's', n: 'Posten', ...(p ? { p } : {}), ...(col ? { col } : {}) }) as Op, ren = (cols?: Record<string, string>, to?: string): Op => ({ t: 'ren', n: 'Posten', ...(to ? { to } : {}), ...(cols ? { cols } : {}) })
  it('Filter und Summenzeile gleichzeitig: beides gilt', () => {
    const t = list(), total = (T.totalOps(t, calc(t), 'Posten', true) as { ops: Op[] }).ops
    for (const x of pair(t, [tab(undefined, { 1: { h: ['n2'] } })], total)) { assert.equal(x.names!.Posten.total, true); assert.deepEqual(x.names!.Posten.col, { 1: { h: ['n2'] } }); assert.deepEqual(range(x, 'Posten'), [0, 0, 3, 2]) }
  })
  it('Einfügen, Löschen, Blatt umbenennen, Tabelle entfernt', () => {
    const t = list(), h = tab({ r2: 3 }, { 2: { h: ['n4'], t: { f: 'SUM(C2:C3)' } } })
    for (const x of pair(t, [h], [{ t: 'ins', s: 's', axis: 'col', at: 1, n: 1 }, { t: 'ins', s: 's', axis: 'row', at: 1, n: 1 }])) { assert.equal(x.names!.Posten.f, 'T!$A$1:$D$5'); assert.deepEqual(x.names!.Posten.col, { 3: { h: ['n4'], t: { f: 'SUM(D3:D4)' } } }) }
    for (const x of pair(t, [h], [{ t: 'del', s: 's', axis: 'col', at: 2, n: 1 }])) { assert.equal(x.names!.Posten.f, 'T!$A$1:$B$4'); assert.equal(x.names!.Posten.col, undefined) }
    for (const x of pair(t, [h], [{ t: 'renSheet', s: 's', name: 'Neu' }])) assert.equal(x.names!.Posten.f, 'Neu!$A$1:$C$4')
    for (const x of pair(t, [h], [{ t: 'name', c: { Posten: null } }])) assert.equal(x.names, undefined)
    assert.equal(transform(h, { t: 'delSheet', s: 's' }, 'T'), null)
  })
  it('Umbenennen gegen getippte Formeln, Namen und erneutes Umbenennen', () => {
    const t = list()
    for (const x of pair(t, [put('E1', '=SUM(Posten[Menge])')], [ren({ Menge: 'Stück' }, 'Waren')])) { assert.equal(f(x, 'E1'), 'SUM(Waren[Stück])'); assert.equal(at(x, 'E1'), 5) }
    for (const x of pair(t, [put('C2', '=[@Menge]*2')], [ren({ Menge: 'Stück' })])) assert.equal(at(x, 'C2'), 4)
    const [a, b] = pair(t, [ren({ Menge: 'Eins' }, 'Aa')], [ren({ Menge: 'Zwei' }, 'Bb')]); assert.deepEqual([Object.keys(a.names!), a.names!.Aa.cols![1]], [['Aa'], 'Eins']); assert.deepEqual([Object.keys(b.names!), b.names!.Bb.cols![1]], [['Bb'], 'Zwei'])
    for (const x of pair(t, [tab(undefined, { 0: { k: true } })], [ren(undefined, 'Waren')])) assert.deepEqual(x.names!.Waren.col, { 0: { k: true } })
    for (const x of pair(t, [{ t: 'name', c: { Q: { f: 'SUM(Posten[Menge])' } } }], [ren({ Menge: 'Stück' })])) assert.equal(x.names!.Q.f, 'SUM(Posten[Stück])')
    const u = { ...t, names: { ...t.names, Frei: { f: 'T!$H$1:$H$2', cols: ['h'] } } }, [c] = pair(u, [ren(undefined, 'Neu')], [{ t: 'ren', n: 'Frei', to: 'Neu' }]); assert.deepEqual(Object.keys(c.names!).sort(), ['Neu', 'Posten'])
  })
  it('Ungültiges fällt weg, große Filterlisten werden geteilt', () => {
    assert.deepEqual(readOps([{ t: 'tab', s: 's', n: 'P', p: { r2: -1, f: '1+', head: 1, total: false }, col: { x: { k: true }, 1: { h: [1], was: 3 } } }, { t: 'ren', n: 'P', to: 'A1' }, { t: 'ren', n: '__proto__', to: 'B' }]), [])
    const h = Array.from({ length: 3000 }, (_, i) => 'swert' + i), l = splitOp(tab({ fb: true }, { 0: { h }, 1: { h } }), 9000); assert.equal(l.length, 3); const t = list(); assert.deepEqual(l.reduce(apply, t), apply(t, tab({ fb: true }, { 0: { h }, 1: { h } })))
  })
  it('Zufallslauf: drei bearbeiten dieselben Tabellen, am Ende haben alle denselben Stand', async () => {
    const plain = (t: Table) => JSON.stringify(t, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort((a, b) => a[0] < b[0] ? -1 : 1)) : v)
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed * 31), n = (k: number) => Math.floor(r() * k), time = new Time(r), start = list({}, [[null]]); start.names!.Zwei = { f: 'T!$E$1:$F$4', cols: ['x', 'y'], fb: true }; Object.assign(S(start).cells, { E1: { v: 'x' }, F1: { v: 'y' }, E2: { v: 1 }, F2: { v: 2 }, H1: { f: 'SUM(Posten[Preis])+SUM(Zwei[y])' } })
      const server = new Base(time, writeTable(start), 0), off = [0, 0, 0], all: Collab[] = []
      for (const i of [0, 1, 2]) { const c = new Collab({ transport: server.net('u' + i, () => time.now() < off[i]), path: 'x.dmtable', sheetName: 'T', onChange: () => {}, clock: time }); let ok = false; c.start().then(() => { ok = true }, () => {}); await time.run(60_000, () => ok); assert.ok(ok); all.push(c) }
      server.loss = 0.1
      const act = (t: Table, i: number): Op[] => {
        const names = Object.keys(t.names ?? {}).filter(k => t.names![k].cols), k = names[n(names.length)], x = k ? spotOf(t, k) : null, v = calc(t), ok = (y: { ops: Op[] } | T.Refusal) => 'why' in y ? [] : y.ops, s = S(t)
        if (!x) return ok(T.createTable(t, v, s, box(n(5), n(4), 5 + n(3), 4 + n(3)), { head: r() < 0.5 }))
        const c = x.box.c1 + n(x.box.c2 - x.box.c1 + 1), id = x.sheet.id
        switch (n(16)) {
          case 0: return ok(T.totalOps(t, v, k, x.total < 0))
          case 1: return ok(T.headOps(t, v, k, x.head < 0))
          case 2: return ok(T.renameTable(t, k, ['Ada', 'Bodo', 'Cleo', 'Posten'][n(4)]))
          case 3: return T.styleOps(t, k, { n: r() < 0.2 ? null : 'TableStyleLight' + (1 + n(20)), cs: r() < 0.5 })
          case 4: return x.n.fb ? [{ t: 'tab', s: id, n: k, col: { [c]: { h: r() < 0.4 ? null : ['n' + n(6)] } } }] : T.filterButtonOps(t, k, true)
          case 5: return ok(T.addRow(t, v, k))
          case 6: case 7: return x.head < 0 ? [] : T.withTables(t, [{ t: 'val', s: id, c: { [colOf(c) + (x.head + 1)]: { v: ['Ort', 'Wert', 'Was', 'x', 'Preis [€]'][n(5)] } } }])
          case 8: case 9: { const b = box(x.box.r2 + 1, c, x.box.r2 + 1, c); return T.editOps(t, id, b, [{ t: 'val', s: id, c: { [colOf(c) + (b.r1 + 1)]: { v: i } } }]) }
          case 10: return [{ t: 'val', s: id, c: { [colOf(c) + (x.r1 + 1)]: { f: r() < 0.5 ? `SUM(${k}[[${(x.n.cols![0] || 'x').replace(/['[\]#@]/g, "'$&")}]])` : 'A1' } } }]
          case 11: return T.withTables(t, [{ t: 'ins', s: id, axis: r() < 0.6 ? 'row' : 'col', at: n(6), n: 1 + n(2) }])
          case 12: return T.withTables(t, [{ t: 'del', s: id, axis: r() < 0.6 ? 'row' : 'col', at: n(6), n: 1 + n(2) }])
          case 13: return ok(T.resizeOps(t, v, k, { ...x.box, r2: x.box.r2 + n(3), c2: x.box.c2 + n(2) }))
          case 14: return r() < 0.3 ? T.toRangeOps(t, v, k) : r() < 0.3 ? [{ t: 'renSheet', s: id, name: ['T', 'U', 'V w'][n(3)] }] : ok(T.duplicateOps(t, v, k, [c]))
          default: return ok(T.createTable(t, v, s, box(8 + n(4), n(4), 13 + n(3), 4 + n(3)), { head: true }))
        }
      }
      for (let i = 0; i < 90; i++) {
        const k = n(3), c = all[k], x = r(); if (c.status === 'broken') break
        if (x < 0.78) { const ops = act(c.table, i); if (ops.length) c.do(ops) } else if (x < 0.9) c.undo(); else if (x < 0.95) c.redo(); else off[k] = time.now() + r() * 30_000
        await time.run(r() < 0.5 ? 0 : r() * 400)
      }
      server.loss = 0; assert.ok(server.head > 3)
      assert.ok(await time.run(600_000, () => all.every(c => c.status === 'live' && !c.unsent && !c.unsaved && (c as never as { seq: number }).seq === server.head)), `Lauf ${seed}: ${all.map(c => c.status)}`)
      const want = readTable(server.text, 'x')
      for (const c of all) { assert.equal(plain(c.table), plain(want), `Lauf ${seed}`); c.close() }
      calc(want); for (const [k, q] of Object.entries(want.names ?? {})) if (q.cols) assert.equal(q.cols.length, spotOf(want, k) ? spotOf(want, k)!.box.c2 - spotOf(want, k)!.box.c1 + 1 : q.cols.length, `Lauf ${seed}: ${k}`)
    }
  })
  it('Rückgängig lässt stehen, was ein anderer geändert hat', () => {
    const t = list(), a = tab(undefined, { 0: { h: ['sHolz'] }, 1: { h: ['n2'] } }), back = invert(t, a), r = rebase(apply(t, a), [back], tab(undefined, { 1: { h: ['n3'] } }), true); assert.deepEqual(r.groups[0], [tab(undefined, { 0: { h: null } })])
    const b = ren({ Menge: 'X', Preis: 'Y' }), n = invert(t, b).filter(o => o.t === 'ren'), q = rebase(apply(t, b), [n], ren({ X: 'Z' }), true); assert.deepEqual(q.groups[0], [ren({ Y: 'Preis' })])
  })
})
describe('Funde aus der Gegenprüfung', () => {
  const total = (t: Table, n = 'Posten') => go(t, T.totalOps(t, calc(t), n, true)), names = (t: Table) => t.names!.Posten
  it('ganze Tabelle verschoben: Überschriften und Größe bleiben', () => {
    const t = list(), b = box(0, 0, 2, 2), cells = [0, 1, 2].map(r => [0, 1, 2].map(c => S(t).cells[colOf(c) + (r + 1)] ?? null))
    const p = pasteOps(t, S(t), box(1, 0, 1, 0), { text: '', sheet: 's', box: b, cells, cut: true }), x = go(t, T.withTables(t, [...p.ops, ...T.growOps(t, 's', p.box, p.ops)]))
    assert.deepEqual(range(x, 'Posten'), [1, 0, 3, 2]); assert.deepEqual(names(x).cols, ['Was', 'Menge', 'Preis'])
  })
  it('ohne Überschriftenzeile: Jede Spalte hat einen Namen, die Summe rechnet nur ihre Spalte', () => {
    const t = make([[1, 10], [2, 20]], { Posten: { f: 'T!$A$1:$B$2', cols: ['', ''], head: false } }), x = total(t)
    assert.ok(names(x).cols!.every(Boolean)); assert.equal(at(x, 'B3'), 30); assert.doesNotMatch(f(x, 'B3')!, /\[\]/)
  })
  it('Spalte rechts und Zeile unten gleichzeitig, mit Summenzeile', () => {
    const t = total(list()), a = (T.addRow(t, calc(t), 'Posten') as { ops: Op[] }).ops, b = T.withTables(t, T.editOps(t, 's', box(0, 3, 0, 3), [put('D1', 'Neu')]))
    for (const [p, q] of [[a, b], [b, a]]) { const u = p.reduce(apply, t), x = p.reduce<{ t: Table; q: Op[][] }>((y, o) => ({ t: apply(y.t, o), q: rebase(y.t, y.q, o).groups }), { t, q: [q] }).q.flat().reduce(apply, u); assert.deepEqual(range(x, 'Posten'), [0, 0, 4, 3]); assert.equal(names(x).total, true) }
  })
  it('gewöhnliche Bezüge auf alle Datenzeilen wachsen mit, laufende Summen nicht', () => {
    const t = list(); S(t).cells.F1 = { f: 'SUM(C2:C3)' }; S(t).cells.F2 = { f: 'SUM(C2:C2)' }; S(t).cells.F4 = { f: 'SUM($C$1:$C$3)' }; t.sheets[1].cells.A1 = { f: 'SUM(T!C2:C3)' }
    S(t).images = { p001: { f: '', r: 9, c: 9, x: 0, y: 0, w: 200, h: 100, ch: { k: 'col', src: 'A1:C3' } } } as never
    const x = type(t, 'A4', 'Nagel')
    assert.deepEqual([f(x, 'F1'), f(x, 'F2'), f(x, 'F4'), f(x, 'A1', 1)], ['SUM(C2:C4)', 'SUM(C2:C2)', 'SUM($C$1:$C$4)', 'SUM(T!C2:C4)'])
    assert.equal((Object.values(S(x).images!)[0] as { ch: { src: string } }).ch.src, 'A1:C4')
    const y = total(list()); S(y).cells.F1 = { f: 'SUM(C2:C3)' }; const z = go(y, T.addRow(y, calc(y), 'Posten')); assert.equal(f(z, 'F1'), 'SUM(C2:C4)')
  })
  it('Leerzeichen am Rand einer Überschrift: Die Summe rechnet die richtige Spalte', () => {
    const t = make([['Preis', 'Preis '], [1, 10], [2, 20]], { Posten: { f: 'T!$A$1:$B$3', cols: ['Preis', 'Preis '] } }), x = total(t); assert.equal(at(x, 'B4'), 30)
    const y = go(x, T.setTotal(x, 'Posten', 0, 109)); assert.equal(at(y, 'A4'), 3)
  })
  it('Ausnahme in der letzten Zeile ändert die Spaltenformel nicht', () => {
    const t = make([['a', 'b'], [1, '=A2*2'], [2, '=A3*2'], [3, '=A4*9']], { Posten: { f: 'T!$A$1:$B$4', cols: ['a', 'b'], col: { 1: { k: true } } } })
    assert.equal(f(type(t, 'A5', 4), 'B5'), 'A5*2')
    const u = make([['a', 'b'], [1, '=A2*2'], [2, '=A3*2'], [3, 7]], { Posten: { f: 'T!$A$1:$B$4', cols: ['a', 'b'], col: { 1: { k: true } } } }); assert.equal(f(type(u, 'A5', 4), 'B5'), 'A5*2')
  })
  it('Einfügen bis über die Summenzeile: vorher kommen Zeilen dazu', () => {
    const t = total(list()), r = T.roomForPaste(t, calc(t), 's', box(2, 0, 5, 2)) as { ops: Op[] }, x = go(t, r); assert.deepEqual(range(x, 'Posten'), [0, 0, 6, 2]); assert.equal(at(x, 'C7'), 9); assert.equal(at(x, 'A7'), at(t, 'A4'))
    assert.equal(T.roomForPaste(t, calc(t), 's', box(1, 0, 2, 2)), null); assert.equal(T.roomForPaste(t, calc(t), 's', box(5, 0, 8, 2)), null)
  })
  it('mit Summenzeile kleiner: Sie rückt nach oben, die Zeilen bleiben darunter stehen', () => {
    const t = total(list({}, [['Nagel', 1, 1]]).names ? make([['Was', 'Menge', 'Preis'], ['Holz', 2, 5], ['Leim', 3, 4], ['Nagel', 1, 1]], { Posten: { f: 'T!$A$1:$C$4', cols: ['Was', 'Menge', 'Preis'], fb: true } }) : list())
    const x = go(t, T.resizeOps(t, calc(t), 'Posten', box(0, 0, 3, 2))); assert.deepEqual(range(x, 'Posten'), [0, 0, 3, 2]); assert.equal(at(x, 'C4'), 9); assert.equal(at(x, 'A5'), 'Nagel')
  })
  it('neue Zeile neben einer anderen Tabelle: Dort bleibt alles stehen', () => {
    const rows = [['a', null, 'x'], [1, null, 7], [2, null, 8], [null, null, 9], ['unten', null, 6]], t = make(rows, { Posten: { f: 'T!$A$1:$A$3', cols: ['a'] }, Zwei: { f: 'T!$C$1:$C$5', cols: ['x'] } } as never)
    const u = total(t), x = go(u, T.addRow(u, calc(u), 'Posten')); assert.deepEqual(range(x, 'Zwei'), [0, 2, 4, 2]); assert.deepEqual(['C1', 'C2', 'C3', 'C4', 'C5'].map(k => at(x, k)), ['x', 7, 8, 9, 6]); assert.equal(at(x, 'A6'), 'unten'); assert.equal(at(x, 'A5'), 3)
  })
  it('ganze Tabelle kopiert: zweite Tabelle mit eigenen Formeln', () => {
    const t = list(); S(t).cells.D1 = { v: 'Summe' }; for (const r of [2, 3]) S(t).cells['D' + r] = { f: 'Posten[@Menge]*Posten[@Preis]' }; t.names!.Posten = { ...t.names!.Posten, f: 'T!$A$1:$D$3', cols: ['Was', 'Menge', 'Preis', 'Summe'] }
    const cells = [1, 2, 3].map(r => [0, 1, 2, 3].map(c => S(t).cells[colOf(c) + r] ?? null)), p = pasteOps(t, S(t), box(5, 0, 5, 0), { text: '', sheet: 's', box: box(0, 0, 2, 3), cells })
    const x = go(t, [...p.ops, ...T.copiedTable(p.ops.reduce(apply, t), spotOf(t, 'Posten')!, 's', p.box)]); assert.deepEqual(range(x, 'Tabelle1'), [5, 0, 7, 3]); assert.equal(f(x, 'D7'), 'Tabelle1[@Menge]*Tabelle1[@Preis]'); assert.equal(at(x, 'D7'), 10); assert.deepEqual(range(x, 'Posten'), [0, 0, 2, 3])
  })
  it('Duplikate entfernen nimmt die Notizen der entfernten Zeilen mit', () => {
    const t = make([['a'], [1], [1], [2]], { Posten: { f: 'T!$A$1:$A$4', cols: ['a'] } }); S(t).comments = { A4: { id: 'k' + '0'.repeat(32), by: 'x', at: '2025-01-01T00:00:00Z', text: 'n' } } as never
    const r = T.duplicateOps(t, calc(t), 'Posten', [0]) as { ops: Op[] }, x = r.ops.reduce(apply, t); assert.deepEqual(Object.keys(S(x).comments ?? {}).filter(k => Number(k.slice(1)) > 3), [])
  })
  it('In Bereich umwandeln: Auch ausgefilterte Zeilen behalten ihr Aussehen', () => {
    const t = list({ col: { 0: { h: ['tleim'] } } }), u = list(), a = go(t, T.toRangeOps(t, calc(t), 'Posten')), b = go(u, T.toRangeOps(u, calc(u), 'Posten')); assert.deepEqual(S(a).cells.A3.s, S(b).cells.A3.s)
  })
  it('viele Tabellen auf einem Blatt bleiben schnell', () => {
    const n = 1000, cells: Record<string, Cell> = {}, all: Record<string, Name> = {}
    for (let i = 0; i < n; i++) { cells['A' + (i * 4 + 1)] = { v: 'a' }; cells['A' + (i * 4 + 2)] = { v: i }; all['T' + String(i).padStart(4, '0') + 'x'] = { f: `T!$A$${i * 4 + 1}:$A$${i * 4 + 2}`, cols: ['a'] } }
    const t = make([], all); S(t).cells = cells; const start = performance.now(); assert.equal(spotsOf(t, 's').length, n); assert.ok(performance.now() - start < 400)
  })
})
// [/feature:tableformat]
