import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addItem, applyCheck, assign, type CheckRule, carryChecks, checkAt, matching, fits, itemsOf, listSources, misfits, takeOps } from '../src/office/checks.ts'
import { type Area, areasOf, cutAreas, joinAreas, parseAreas } from '../src/office/areas.ts'
import { readOps, rebase } from '../src/office/collab.ts'
import { pasteOps, run } from '../src/office/grid.ts'
import { insertClipOps } from '../src/office/insertClip.ts'
import { apply, compute, type Op, readTable, type Sheet, type Table, writeTable } from '../src/office/table.ts'

const cells = (c: Record<string, number | string | boolean>) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { v }])) as Sheet['cells']
/** Hauptblatt mit Auswahl aus dem Blatt „Listen“, wie in einer gepflegten Kundenliste */
const book = (rule: CheckRule = { k: 'list', a: 'Listen!$D$4:$D$10', at: 'C2' }, on: Area[] = [[1, 2, 99, 2]]): Table => ({
  format: 'dmtable', version: 1, lang: 'de', sheets: [
    { id: 'a', name: 'Kunden+Leads', cells: cells({ A1: 'Nr', C1: 'Status', C2: 'Offen', C3: 'Unfug' }), checks: { regel: { ...rule, on } } },
    { id: 'l', name: 'Listen', cells: cells({ D3: 'Status', D4: 'Offen', D5: 'In Arbeit', D6: 'Erledigt', E3: 'Stufe', E4: 1, E5: 2, E6: 3 }) },
  ],
})
const items = (t: Table, row = 1, col = 2, s = t.sheets[0]) => itemsOf(t, compute(t), s, checkAt(s, row, col)!.rule, { row, col }).map(x => x.v)
const ins = (s: string, axis: 'row' | 'col', at: number, n = 1): Op => ({ t: 'ins', s, axis, at, n }), del = (s: string, axis: 'row' | 'col', at: number, n = 1): Op => ({ t: 'del', s, axis, at, n })
const back = (t: Table, ...ops: Op[]) => { const r = run(t, ops); assert.deepEqual(r.step.back.reduce(apply, r.table), t); return r.table }
const ok = (rule: CheckRule, v: number | string | boolean | null, t = book(), p = { row: 1, col: 2 }) => fits(t, compute(t), t.sheets[0], rule, p, v)

describe('Bereiche', () => {
  it('schneidet aus und fasst zusammen', () => {
    assert.deepEqual(joinAreas(cutAreas([[0, 0, 9, 3]], [[4, 1, 5, 2]])), [[0, 0, 3, 3], [4, 0, 5, 0], [4, 3, 5, 3], [6, 0, 9, 3]])
    assert.deepEqual(joinAreas([[0, 0, 4, 0], [5, 0, 9, 0], [0, 1, 9, 1], [2, 0, 3, 1]]), [[0, 0, 9, 1]])
    assert.deepEqual(areasOf([{ row: 2, col: 1 }, { row: 1, col: 1 }, { row: 1, col: 2 }, { row: 2, col: 2 }, { row: 5, col: 5 }]), [[1, 1, 2, 2], [5, 5, 5, 5]])
  })
  it('liest mehrteilige Angaben, ganze Spalten und Zeilen', () => {
    assert.deepEqual(parseAreas('C2:C100 $E$5 G:G', 100, 10), [[1, 2, 99, 2], [4, 4, 4, 4], [0, 6, 99, 6]])
    assert.deepEqual(parseAreas('2:3', 100, 10), [[1, 0, 2, 9]]); assert.equal(parseAreas('Quatsch', 100, 10), null)
  })
})

describe('Auswahllisten', () => {
  it('liest die Einträge aus einem anderen Blatt, ohne leere Zellen und Doppeltes, und folgt Änderungen', () => {
    const t = book()
    assert.deepEqual(items(t), ['Offen', 'In Arbeit', 'Erledigt'])
    assert.deepEqual(items(apply(t, { t: 'val', s: 'l', c: { D5: null, D7: { v: 'Ruht' }, D8: { v: 'Offen' } } })), ['Offen', 'Erledigt', 'Ruht'])
  })
  it('folgt Zeilen, Spalten und dem Namen des Blatts, und Rückgängig stellt alles wieder her', () => {
    const t = book()
    assert.equal(back(t, ins('l', 'row', 5)).sheets[0].checks!.regel.a, 'Listen!$D$4:$D$11')
    assert.equal(back(t, ins('l', 'col', 0, 2)).sheets[0].checks!.regel.a, 'Listen!$F$4:$F$10')
    assert.equal(back(t, del('l', 'row', 2, 2)).sheets[0].checks!.regel.a, 'Listen!$D$3:$D$8')
    assert.equal(back(t, del('l', 'col', 3)).sheets[0].checks!.regel.a, 'Listen!#REF!'.slice(7))
    assert.equal(back(t, { t: 'renSheet', s: 'l', name: 'Meine Listen' }).sheets[0].checks!.regel.a, "'Meine Listen'!$D$4:$D$10")
    assert.deepEqual(back(t, ins('a', 'row', 50, 3)).sheets[0].checks!.regel.on, [[1, 2, 102, 2]])
    assert.deepEqual(back(t, ins('a', 'col', 1)).sheets[0].checks!.regel.on, [[1, 3, 99, 3]])
    assert.equal(back(t, del('a', 'col', 2)).sheets[0].checks, undefined)
    back(t, del('a', 'row', 0, 30)); back(t, { t: 'delSheet', s: 'a' }); back(t, { t: 'delSheet', s: 'l' })
  })
  it('hängt von einer anderen Zelle ab', () => {
    const t = book({ k: 'list', a: 'IF(A2=1,Listen!$D$4:$D$10,Listen!$E$4:$E$6)', at: 'C2' }), u = apply(t, { t: 'val', s: 'a', c: { A3: { v: 1 } } })
    assert.deepEqual(items(u, 1), [1, 2, 3]); assert.deepEqual(items(u, 2), ['Offen', 'In Arbeit', 'Erledigt'])
  })
  it('hängt einen Wert an: im Bereich, dahinter mit wachsender Regel, oder gar nicht', () => {
    const t = book(), add = (t: Table, v: string) => addItem(t, compute(t), t.sheets[0], 'regel', { row: 1, col: 2 }, { v })
    const one = add(t, 'Ruht')!.reduce(apply, t)
    assert.equal(one.sheets[1].cells.D7.v, 'Ruht'); assert.equal(one.sheets[0].checks!.regel.a, 'Listen!$D$4:$D$10')
    const tight = book({ k: 'list', a: 'Listen!$D$4:$D$6', at: 'C2' }), two = add(tight, 'Ruht')!.reduce(apply, tight)
    assert.equal(two.sheets[0].checks!.regel.a, 'Listen!$D$4:$D$7'); assert.deepEqual(items(two), ['Offen', 'In Arbeit', 'Erledigt', 'Ruht'])
    assert.equal(add(apply(tight, { t: 'val', s: 'l', c: { D7: { v: 'Belegt' } } }), 'Ruht'), null)
    const fixed = book({ k: 'list', list: [{ v: 'Ja' }] }); assert.deepEqual(items(add(fixed, 'Nein')!.reduce(apply, fixed)), ['Ja', 'Nein'])
  })
  it('findet Listen auf anderen Blättern, die passende zuerst', () => {
    const t = book(), l = listSources(t, compute(t), t.sheets[0], [{ v: 2 }, { v: 3 }], (s, b) => `${s.name}:${b.c1}:${b.r1}-${b.r2}`)
    assert.deepEqual(l.map(x => [x.ref, x.name, x.n, x.score]), [['Listen:4:3-5', 'Stufe', 3, 1], ['Listen:3:3-5', 'Status', 3, 0]])
  })
  it('behält Typ und Anzeige des gewählten Werts', () => {
    const t = book(), x = takeOps(t.sheets[0], 'C2', { v: 46371, nf: { k: 'date' } }).reduce(apply, t)
    assert.deepEqual(x.sheets[0].cells.C2, { v: 46371, s: { nf: { k: 'date' } } })
  })
  it('zeigt, was nicht zur Regel passt', () => { const t = book(); assert.deepEqual(misfits(t, compute(t), t.sheets[0]), ['C3']) })
})

describe('Eingaberegeln', () => {
  it('prüft Zahlen, Datum, Uhrzeit und Textlänge', () => {
    assert.ok(ok({ k: 'int', op: 'between', a: '1', b: '10' }, 10)); assert.ok(!ok({ k: 'int', op: 'between', a: '1', b: '10' }, 2.5)); assert.ok(!ok({ k: 'num', op: '>', a: '0' }, 'x'))
    assert.ok(ok({ k: 'num', op: 'outside', a: '1', b: '10' }, 11)); assert.ok(ok({ k: 'num', op: '=', a: '0.3' }, 0.1 + 0.2))
    assert.ok(ok({ k: 'date', op: '>=', a: '46000' }, 46371)); assert.ok(!ok({ k: 'date', op: '<', a: '46000' }, '31.12.2026'))
    assert.ok(ok({ k: 'time', op: '<=', a: '0.5' }, '11:59')); assert.ok(!ok({ k: 'time', op: '<=', a: '0.5' }, '12:01'))
    assert.ok(ok({ k: 'len', op: '<=', a: '5' }, 'abcde')); assert.ok(!ok({ k: 'len', op: '<=', a: '5' }, 123456))
  })
  it('lässt leere Zellen zu, sofern nicht anders angegeben', () => { assert.ok(ok({ k: 'int', op: '>', a: '0' }, null)); assert.ok(!ok({ k: 'int', op: '>', a: '0', full: true }, '')) })
  it('rechnet die eigene Formel für jede Zelle mit ihrem neuen Wert', () => {
    const rule: CheckRule = { k: 'formula', a: 'AND(COUNTIF($C$2:$C$100,C2)=1,A2<>"gesperrt")', at: 'C2' }
    assert.ok(ok(rule, 'Neu')); assert.ok(!ok(rule, 'Unfug')); assert.ok(ok(rule, 'Unfug', book(), { row: 2, col: 2 }))
    assert.ok(!ok(rule, 'Neu', apply(book(), { t: 'val', s: 'a', c: { A2: { v: 'gesperrt' } } })))
  })
  it('behält die Formel, wenn die Zeile entfällt, für die sie geschrieben ist', () => {
    const t = book({ k: 'formula', a: 'B2>A2', at: 'C2' }), x = back(t, del('a', 'row', 1, 2)).sheets[0].checks!.regel
    assert.deepEqual([x.a, x.at, x.on], ['B2>A2', 'C2', [[1, 2, 97, 2]]])
    const y = back(t, ins('a', 'row', 1), ins('a', 'col', 1)).sheets[0].checks!.regel; assert.deepEqual([y.a, y.at], ['C3>A3', 'D3'])
  })
})

describe('Regeln als Einzelschritte', () => {
  it('gibt jeder Zelle höchstens eine Regel und nimmt jeden Schritt zurück', () => {
    const t = book(), neu = assign('a', [[1, 2, 9, 2], [4, 5, 4, 5]], 'neue1', { k: 'int', op: '>', a: '0' }), x = back(t, ...neu)
    assert.deepEqual(x.sheets[0].checks!.regel.on, [[10, 2, 99, 2]]); assert.equal(checkAt(x.sheets[0], 4, 2)!.id, 'neue1')
    back(x, ...assign('a', [], 'regel', { k: 'any', hint: 'Hallo' })); back(x, ...assign('a', [[0, 0, 200, 20]], null)); back(x, ...assign('a', [[20, 2, 120, 2]], 'neue1'))
    assert.equal(applyCheck(undefined, { t: 'check', s: 'a', on: [[0, 0, 1, 1]], id: 'fehlt' }), undefined)
  })
  it('nimmt von anderen nur Gültiges an', () => {
    const bad = [{ t: 'check', s: 'a', on: [[0, 0, -1, 0]], id: 'regel' }, { t: 'check', s: 'a', on: [], id: '__proto__' }, { t: 'check', s: 'a', on: [], id: 'regel', rule: { k: 'boese' } }, { t: 'check', s: 'a', on: 'x', id: null }, { t: 'check', on: [], id: null }, { t: 'check', s: 'a', on: [], id: 'regel', rule: { k: 'list' } }]
    assert.deepEqual(readOps(bad), [])
    assert.deepEqual(readOps([{ t: 'check', s: 'a', on: [[0, 0, 1, 1]], id: 'regel', extra: 1, rule: { k: 'list', list: [{ v: 'A', x: 2 }, { v: {} }, null], bad: 'weg', zz: 1 } }]), [{ t: 'check', s: 'a', on: [[0, 0, 1, 1]], id: 'regel', rule: { k: 'list', list: [{ v: 'A' }] } }])
  })
  it('passt sich an gleichzeitige Änderungen an', () => {
    const t = book(), mine = assign('a', [[4, 2, 6, 2]], 'neue1', { k: 'list', a: 'Listen!$E$4:$E$6', at: 'C5' })
    const go = (done: Op) => rebase(t, [mine], done).groups[0].reduce(apply, apply(t, done)).sheets[0].checks!.neue1
    assert.deepEqual(go(ins('a', 'row', 2)), { k: 'list', a: 'Listen!$E$4:$E$6', at: 'C6', on: [[5, 2, 7, 2]] })
    assert.equal(go(ins('l', 'col', 0)).a, 'Listen!$F$4:$F$6'); assert.equal(go({ t: 'renSheet', s: 'l', name: 'Werte' }).a, 'Werte!$E$4:$E$6')
    assert.equal(rebase(t, [mine], del('a', 'col', 2)).groups[0].length, 0)
    const undo = rebase(t, [assign('a', [[0, 2, 9, 2]], null)], assign('a', [[5, 2, 20, 2]], 'neue1', { k: 'any', hint: 'x' })[0], true).groups[0]
    assert.deepEqual(undo, [{ t: 'check', s: 'a', on: [[0, 2, 4, 2]], id: null }])
  })
  it('bleibt beim Speichern erhalten; Unlesbares in der Datei fällt weg, ältere Tabellen bleiben gleich', () => {
    const t = book(); assert.deepEqual(readTable(writeTable(t), ''), t)
    const x = JSON.parse(writeTable(t)); x.sheets[0].checks.kaputt = { k: 'list', on: [[1]] }; assert.deepEqual(readTable(JSON.stringify(x), ''), t)
    const old = { ...t, sheets: t.sheets.map(({ checks: _, ...s }) => s) }; assert.equal(writeTable(readTable(writeTable(old), '')), writeTable(old))
  })
  it('kommt mit neuen Blättern mit', () => {
    const t = book(), op: Op = { t: 'addSheet', at: 2, sheet: { ...t.sheets[0], id: 'kopie', name: 'Kopie' } }
    assert.deepEqual(apply(t, readOps(JSON.parse(JSON.stringify([op])))[0]).sheets[2].checks, t.sheets[0].checks)
  })
})

describe('Regeln wandern mit', () => {
  it('beim Ausfüllen und Einfügen im selben Blatt', () => {
    const t = book(undefined, [[1, 2, 1, 2]]), ops = carryChecks(t.sheets[0], { r1: 2, r2: 20, c1: 2, c2: 3 }, t.sheets[0], (_, c) => ({ row: 1, col: c }))
    assert.deepEqual(back(t, ...ops).sheets[0].checks!.regel.on, [[1, 2, 20, 2]])
    const u = book(); assert.deepEqual(back(u, ...carryChecks(u.sheets[0], { r1: 5, r2: 5, c1: 2, c2: 2 }, u.sheets[0], () => ({ row: 0, col: 0 }))).sheets[0].checks!.regel.on, [[1, 2, 4, 2], [6, 2, 99, 2]])
  })
  it('auf ein anderes Blatt mit Bezug auf das alte', () => {
    const t = book({ k: 'list', a: '$H$1:$H$5', at: 'C2' }), ops = carryChecks(t.sheets[1], { r1: 0, r2: 1, c1: 0, c2: 0 }, t.sheets[0], () => ({ row: 1, col: 2 })), x = back(t, ...ops)
    assert.equal(Object.values(x.sheets[1].checks!)[0].a, "'Kunden+Leads'!$H$1:$H$5")
    // Noch einmal eingefügt: dieselbe Regel, keine zweite
    assert.equal(Object.keys(carryChecks(x.sheets[1], { r1: 4, r2: 4, c1: 0, c2: 0 }, x.sheets[0], () => ({ row: 1, col: 2 })).reduce(apply, x).sheets[1].checks!).length, 1)
  })
  it('mit kopierten und ausgeschnittenen Zeilen', () => {
    const t = book(undefined, [[1, 2, 1, 2]]), row = (cut: boolean) => ({ text: '', sheet: 'a', whole: 'row' as const, cut, box: { r1: 1, r2: 1, c1: 0, c2: 2 }, cells: [[null, null, t.sheets[0].cells.C2]] })
    const copy = insertClipOps(t, 'a', 'row', 8, row(false))!.ops; assert.deepEqual(back(t, ...copy).sheets[0].checks!.regel.on, [[1, 2, 1, 2], [8, 2, 8, 2]])
    const cut = insertClipOps(t, 'a', 'row', 8, row(true))!.ops; assert.deepEqual(back(t, ...cut).sheets[0].checks!.regel.on, [[7, 2, 7, 2]])
  })
  it('Quelle ausschneiden und einfügen: die Regel zeigt auf den neuen Ort', () => {
    const t = book({ k: 'list', a: 'Listen!$D$4:$D$6', at: 'C2' }), l = t.sheets[1], keys = ['D4', 'D5', 'D6']
    const r = pasteOps(t, l, { r1: 9, r2: 9, c1: 0, c2: 0 }, { text: '', sheet: 'l', cut: true, box: { r1: 3, r2: 5, c1: 3, c2: 3 }, cells: keys.map(k => [l.cells[k]]) })
    assert.equal(back(t, ...r.ops).sheets[0].checks!.regel.a, 'Listen!$A$10:$A$12')
  })
})

describe('Suchen in der Liste', () => {
  it('Gleiches zuerst, dann Wortanfänge', () => {
    const l = ['Grundstück', 'In Arbeit', 'Arbeit', 'Arbeitsamt', 'Heimarbeit'].map(v => ({ v }))
    assert.deepEqual(matching(l, 'arbeit', 'de').map(x => x.text), ['Arbeit', 'Arbeitsamt', 'In Arbeit', 'Heimarbeit'])
    assert.equal(matching(l, ' ', 'de').length, 5); assert.deepEqual(matching([{ v: 1 }, { v: 10 }, { v: 46000, nf: { k: 'date' } }], '1', 'de').map(x => x.x.v)[0], 1)
  })
})
