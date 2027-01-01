import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readOps } from '../src/office/collab.ts'
import { BARS, barRule, ICON_GROUPS, iconRule, SCALES, scaleRule } from '../src/office/condPresets.ts'
import { atCorner, carryConds, type Cond, condView, dropConds, ICONS, inPeriod, moveCond, offCorner, ordered, readCond, setCond } from '../src/office/conds.ts'
import { run } from '../src/office/grid.ts'
import { apply, compute, type Op, readTable, type Sheet, type Table, writeTable } from '../src/office/table.ts'

const cells = (c: Record<string, number | string | boolean>) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { v }])) as Sheet['cells']
const book = (conds: Record<string, Cond>, c: Record<string, number | string | boolean> = { A1: 1, A2: 5, A3: 9, A4: 'Abc', A5: 5 }): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'Eins', cells: cells(c), conds }, { id: 'b', name: 'Zwei', cells: {} }] })
const look = (t: Table, k: string, s = t.sheets[0]) => { const m = /^([A-Z]+)(\d+)$/.exec(k)!, col = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1; return condView(t, compute(t), s)?.at(Number(m[2]) - 1, col) ?? null }
const RED = { bg: '#FF0000' }, BLUE = { bg: '#0000FF' }
const rule = (x: Partial<Cond> & Pick<Cond, 'k'>): Cond => ({ n: 1, on: [[0, 0, 4, 0]], ...x })
const ins = (s: string, axis: 'row' | 'col', at: number, n = 1): Op => ({ t: 'ins', s, axis, at, n }), del = (s: string, axis: 'row' | 'col', at: number, n = 1): Op => ({ t: 'del', s, axis, at, n })
const back = (t: Table, ...ops: Op[]) => { const r = run(t, ops); assert.deepEqual(r.step.back.reduce(apply, r.table), t); return r.table }

describe('Bedingte Formatierung: Rechnung', () => {
  it('vergleicht Zellwerte, Texte und Formeln', () => {
    const t = book({ x: rule({ k: 'cell', op: '>', a: '4', s: RED, on: [[0, 0, 2, 0]] }), y: rule({ k: 'text', a: '"ab"', n: 2, s: BLUE }), z: rule({ k: 'formula', a: '$A1=A$2', n: 3, on: [[0, 1, 4, 1]], at: 'B1', s: { b: true } }) })
    assert.equal(look(t, 'A1'), null)
    assert.deepEqual(look(t, 'A2')?.s, RED)
    assert.deepEqual(look(t, 'A4')?.s, BLUE)
    assert.equal(look(t, 'C1'), null)
  })
  it('die obere Regel gilt, „anhalten“ beendet die Prüfung', () => {
    const two = { a: rule({ k: 'cell', op: '>', a: '4', s: RED, n: 1 }), b: rule({ k: 'cell', op: '>', a: '4', s: { bg: '#00FF00', b: true }, n: 2 }) }
    assert.deepEqual(look(book(two), 'A2')?.s, { bg: '#FF0000', b: true })
    assert.deepEqual(look(book({ ...two, a: { ...two.a, stop: true } }), 'A2')?.s, RED)
  })
  it('zählt doppelte, größte und überdurchschnittliche Werte', () => {
    assert.deepEqual([...'12345'].map(r => !!look(book({ d: rule({ k: 'dup', s: RED }) }), 'A' + r)), [false, true, false, false, true])
    assert.deepEqual([...'12345'].map(r => !!look(book({ d: rule({ k: 'top', top: 1, s: RED }) }), 'A' + r)), [false, false, true, false, false])
    assert.deepEqual([...'12345'].map(r => !!look(book({ d: rule({ k: 'avg', s: RED }) }), 'A' + r)), [false, false, true, false, false])
  })
  it('Farbskala, Balken und Symbole', () => {
    const t = book({ s: rule({ k: 'scale', pts: [{ t: 'min', c: '#000000' }, { t: 'max', c: '#FFFFFF' }] }) })
    assert.equal(look(t, 'A1')?.s?.bg, '#000000'); assert.equal(look(t, 'A3')?.s?.bg, '#ffffff'); assert.equal(look(t, 'A2')?.s?.bg, '#7f7f7f') // in Excel gemessen: abgeschnitten, umgekehrt 808080
    assert.equal(look(book({ s: rule({ k: 'scale', pts: [{ t: 'min', c: '#FFFFFF' }, { t: 'max', c: '#000000' }] }) }), 'A2')?.s?.bg, '#808080')
    const b = look(book({ s: rule({ k: 'bar', pts: [{ t: 'min' }, { t: 'max' }], c: '#112233' }) }), 'A2')!.bar!
    assert.deepEqual([b.from, b.to, b.c], [0, 0.5, '#112233'])
    const i = book({ s: rule({ k: 'icons', set: '3Arrows', pts: [{ t: 'pct', v: '0' }, { t: 'pct', v: '33' }, { t: 'pct', v: '67' }] }) })
    assert.deepEqual([look(i, 'A1')?.icon?.i, look(i, 'A2')?.icon?.i, look(i, 'A3')?.icon?.i], [0, 1, 2])
  })
  it('Zeiträume zählen die Woche nach Sprache', () => {
    assert.ok(inPeriod(45000, 45000, 'today', true)); assert.ok(!inPeriod(45001, 45000, 'today', true))
    assert.ok(inPeriod(44999, 45000, 'last7Days', true))
  })
  it('rechnet auch mit tausenden Zellen und vielen Regeln schnell', () => {
    const c: Record<string, number> = {}
    for (let r = 1; r <= 3000; r++) for (const col of ['A', 'B', 'C']) c[col + r] = (r * 7 + col.charCodeAt(0)) % 100
    const conds: Record<string, Cond> = {}
    for (let i = 0; i < 40; i++) conds['r' + String(i).padStart(3, '0')] = rule({ k: i % 4 === 0 ? 'top' : i % 4 === 1 ? 'dup' : i % 4 === 2 ? 'cell' : 'avg', op: '>', a: String(i), top: 5, n: i + 1, on: [[0, i % 3, 2999, i % 3]], s: { bg: '#FF0000' } })
    const t = book(conds, c), start = Date.now(), v = condView(t, compute(t), t.sheets[0])!
    let n = 0
    for (let r = 0; r < 3000; r++) for (let col = 0; col < 3; col++) if (v.at(r, col)) n++
    assert.ok(n > 0); assert.ok(Date.now() - start < 3000, `zu langsam: ${Date.now() - start} ms`)
  })
})

describe('Bedingte Formatierung: mitgehen', () => {
  const t = book({ x: rule({ k: 'cell', op: '>', a: '$H$1', s: RED, on: [[2, 0, 4, 1]] }), y: rule({ k: 'formula', a: '$A3>1', at: 'A3', n: 2, on: [[2, 0, 4, 1]], s: BLUE }) })
  const on = (t: Table, id = 'x') => t.sheets[0].conds![id].on
  it('Zeilen und Spalten einfügen und löschen', () => {
    assert.deepEqual(on(back(t, ins('a', 'row', 0))), [[3, 0, 5, 1]])
    assert.equal(back(t, ins('a', 'row', 0)).sheets[0].conds!.y.a, '$A4>1')
    assert.deepEqual(on(back(t, ins('a', 'row', 3))), [[2, 0, 5, 1]])
    assert.deepEqual(on(back(t, ins('a', 'col', 0))), [[2, 1, 4, 2]])
    assert.equal(back(t, ins('a', 'col', 0)).sheets[0].conds!.x.a, '$I$1')
    assert.deepEqual(on(back(t, del('a', 'row', 0))), [[1, 0, 3, 1]])
    assert.deepEqual(on(back(t, del('a', 'row', 3, 1))), [[2, 0, 3, 1]])
    assert.equal(back(t, del('a', 'row', 2, 3)).sheets[0].conds, undefined)
    assert.equal(back(t, del('a', 'row', 2, 1)).sheets[0].conds!.y.at, 'A3')
  })
  it('Blatt umbenennen und fremdes Blatt ändern', () => {
    const r = book({ x: rule({ k: 'cell', op: '>', a: 'Zwei!$A$1', s: RED }) })
    assert.equal(back(r, { t: 'renSheet', s: 'b', name: 'Drei' }).sheets[0].conds!.x.a, 'Drei!$A$1')
    assert.equal(back(r, ins('b', 'row', 0)).sheets[0].conds!.x.a, 'Zwei!$A$2')
  })
  it('Regel setzen, ändern, löschen und zurücknehmen', () => {
    const one = back(t, setCond('a', 'z', rule({ k: 'blank', n: 3, s: RED })))
    assert.deepEqual(ordered(one.sheets[0]).map(([id]) => id), ['x', 'y', 'z'])
    assert.equal(back(one, setCond('a', 'z', null)).sheets[0].conds!.z, undefined)
    assert.deepEqual(ordered(back(t, ...moveCond(t.sheets[0], 'y', -1)).sheets[0]).map(([id]) => id), ['y', 'x'])
  })
  it('Kopieren und Ausschneiden nehmen die Regeln mit', () => {
    const s = t.sheets[0], ops = carryConds(s, { r1: 2, c1: 5, r2: 2, c2: 5 }, s, (_r, _c) => ({ row: 2, col: 0 }))
    assert.ok(ops.length > 0)
    const after = ops.reduce(apply, t)
    assert.ok(after.sheets[0].conds!.x.on.some(a => a[1] <= 5 && a[3] >= 5))
    const gone = dropConds(s, [[2, 0, 2, 0]]).reduce(apply, t)
    assert.ok(!gone.sheets[0].conds!.x.on.some(a => a[0] <= 2 && a[2] >= 2 && a[1] === 0))
  })
  it('Sortieren lässt die Regeln an ihren Zellen', () => {
    const sorted = back(t, { t: 'sort', s: 'a', r: 0, c1: 0, c2: 0, from: [4, 3, 2, 1, 0] } as Op)
    assert.deepEqual(on(sorted), [[2, 0, 4, 1]])
  })
})

describe('Bedingte Formatierung: speichern und gemeinsam bearbeiten', () => {
  const t = book({ cabcd: rule({ k: 'cell', op: 'between', a: '1', b: '9', s: { b: true, nf: { k: 'pct', d: 1 } }, stop: true }) })
  it('Speichern und Lesen ergibt dasselbe', () => assert.deepEqual(readTable(writeTable(t), 'x'), t))
  it('altes Format ohne Regeln, kaputte Regeln fallen weg', () => {
    const old = readTable(writeTable(book({})), 'x'); assert.equal(old.sheets[0].conds, undefined)
    const raw = JSON.parse(writeTable(t)); raw.sheets[0].conds.xxxx = { k: 'cell', n: 1, on: [[-1, 0, 0, 0]] }; raw.sheets[0].conds.Bad = {}
    assert.deepEqual(Object.keys(readTable(JSON.stringify(raw), 'x').sheets[0].conds!), ['cabcd'])
    assert.equal(readCond({ k: 'scale', n: 1, on: [[0, 0, 1, 1]], pts: [{ t: 'min' }] }), null)
  })
  it('Schritte werden gelesen, ungültige verworfen', () => {
    const op = setCond('a', 'cabcd', t.sheets[0].conds!.cabcd)
    assert.deepEqual(readOps(JSON.parse(JSON.stringify([op]))), [op])
    assert.deepEqual(readOps([{ t: 'cond', s: 'a', id: 'x', rule: { k: 'nix' } }, { t: 'cond', s: 3, id: 'cabcd', rule: null }]), [])
    assert.deepEqual(readOps([{ t: 'cond', s: 'a', id: 'cabcd', rule: null }]), [setCond('a', 'cabcd', null)])
  })
})

describe('Bedingte Formatierung: Vorlagen', () => {
  it('jede Vorlage ist eine gültige Regel', () => {
    const all = [...BARS.flatMap(c => [barRule(c), barRule(c, true)]), ...SCALES.map(scaleRule), ...ICON_GROUPS.flatMap(([, rows]) => rows.flat()).map(iconRule)]
    assert.equal(all.length, 12 + 12 + 20)
    for (const x of all) { const c = { ...x, n: 1, on: [[0, 0, 4, 0]], at: 'A1' } as Cond; assert.deepEqual(readCond(c), c); assert.ok(look(book({ aaaa: c }), 'A2')) }
  })
  it('jeder Symbolsatz steht genau einmal im Menü', () => assert.deepEqual(ICON_GROUPS.flatMap(([, rows]) => rows.flat()).sort(), Object.keys(ICONS).sort()))
  it('Farbskalen: größter Wert zuerst benannt, jede nur einmal', () => {
    assert.equal(new Set(SCALES.map(String)).size, 12)
    assert.equal(look(book({ aaaa: rule(scaleRule(SCALES[0])) }), 'A3')?.s?.bg, '#63be7b')
  })
  it('nach dem Ausschneiden steht die Formel für die neue Ecke, das Ergebnis bleibt gleich', () => {
    const t = book({ aaaa: rule({ k: 'formula', a: 'A1>4', at: 'A1', s: RED }) }), left = dropConds(t.sheets[0], [[0, 0, 1, 0]]).reduce(apply, t), c = left.sheets[0].conds!.aaaa, moved = atCorner(c)
    assert.deepEqual([c.a, c.at, moved.a, moved.at], ['A1>4', 'A1', 'A3>4', 'A3'])
    const again = apply(left, setCond('a', 'aaaa', moved))
    for (const k of ['A1', 'A2', 'A3', 'A5']) assert.deepEqual(look(again, k), look(left, k))
    const up = rule({ k: 'formula', a: 'A1>4', at: 'A3', s: RED })
    assert.equal(atCorner(up), up)
  })
  it('wächst der Bereich über den Blattrand der Bezüge hinaus, bleibt die Bezugszelle genannt', () => {
    const t = book({ aaaa: rule({ k: 'formula', a: 'A2>A1', at: 'A2', on: [[1, 0, 4, 0]], s: RED }) }), s = t.sheets[0]
    const grown = carryConds(s, { r1: 0, c1: 0, r2: 0, c2: 0 }, s, () => ({ row: 1, col: 0 })).reduce(apply, t), c = atCorner(grown.sheets[0].conds!.aaaa)
    assert.deepEqual([c.on, c.a, c.at, offCorner(c)], [[[0, 0, 4, 0]], 'A2>A1', 'A2', 'A2'])
    assert.deepEqual(['A1', 'A2', 'A5'].map(k => look(grown, k)?.s), [undefined, RED, undefined])
    // An der Ecke oder ohne verschiebbaren Bezug gibt es nichts zu nennen
    assert.equal(offCorner(s.conds!.aaaa), null)
    assert.equal(offCorner({ ...c, a: '$A$1>4' }), null)
  })
})
