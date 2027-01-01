import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cycleRef, fromLocal, refSpans, toLocal, writeRef } from '../src/office/formula.ts'
import { borderOps, type Clip, jump, paintOps, parseTsv, pasteOps, pasteText, readPlace, rowLayout, run, toTsv, typeOps, wantsRef } from '../src/office/grid.ts'
import { insertClipOps } from '../src/office/insertClip.ts'
import { flagAt } from '../src/office/people.ts'
import { apply, type Cell, compute, type Content, editText, emptyTable, preview, readInput, show, type Table } from '../src/office/table.ts'

const make = (cells: Record<string, number | string>): Table => {
  const t = emptyTable('A'); t.sheets[0].id = 's'
  return apply(t, { t: 'val', s: 's', c: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, (typeof v === 'string' && v[0] === '=' ? { f: v.slice(1) } : { v }) as Content])) })
}
const one = (r: number, c: number) => ({ r1: r, r2: r, c1: c, c2: c })

describe('Formel beim Schreiben', () => {
  it('Bezüge finden, auch in Unfertigem', () => {
    const s = '=summe(D5:D9;$F$1)*Blatt2!A1+"D5'
    assert.deepEqual(refSpans(s, 'de').map(x => s.slice(x.from, x.to)), ['D5:D9', '$F$1', 'Blatt2!A1'])
    assert.deepEqual(refSpans('D5*', 'de').map(x => writeRef(x.ref)), ['D5'])
  })
  it('F4', () => {
    let r = refSpans('D5', 'de')[0].ref; const out: string[] = []
    for (let i = 0; i < 4; i++) { r = cycleRef(r); out.push(writeRef(r)) }
    assert.deepEqual(out, ['$D$5', 'D$5', '$D5', 'D5']); assert.equal(writeRef(cycleRef(refSpans('D:D', 'de')[0].ref)), '$D:$D')
  })
  it('vorläufiges Ergebnis', () => {
    const t = make({ D5: 4, F5: 4 }), v = compute(t)
    assert.equal(preview(t, v, 's', 'C5', 'D5*F5'), 16); assert.equal(preview(t, v, 's', 'C5', 'D5*'), null); assert.equal(preview(t, v, 's', 'C5', 'SUM(D5:F5'), null); assert.equal(preview(t, v, 's', 'D5', 'SUM(D:D)'), null); assert.equal(preview(t, v, 's', 'C5', 'QUATSCH(1)'), null)
  })
  it('Zelle einsetzen nur nach einem Rechenzeichen', () => { assert.ok(wantsRef('=', 1)); assert.ok(wantsRef('=D5*', 4)); assert.ok(!wantsRef('=D5', 3)); assert.ok(!wantsRef('D5*', 3)) })
})

describe('Formeln in beiden Sprachen', () => {
  it('gespeichert wird immer englisch', () => {
    const f = (x: string, l: 'de' | 'en') => (typeOps(make({}).sheets[0], { A1: x }, l)[0] as { c: Record<string, Content> }).c.A1
    for (const [x, l] of [['=wenn(a1>1,5;summe(b1:b2);"ja")', 'de'], ['=if(a1>1,5;sum(b1:b2);"ja")', 'de'], ['=IF(A1>1.5,SUM(B1:B2),"ja")', 'en']] as const) assert.deepEqual(f(x, l), { f: 'IF(A1>1.5,SUM(B1:B2),"ja")' })
    assert.deepEqual(f('=summe(a1:a2', 'de'), { f: 'SUM(A1:A2)' }); assert.deepEqual(f('=WENN(WAHR;1;#NV)', 'de'), { f: 'IF(TRUE,1,#N/A)' })
    assert.equal(toLocal('IF(TRUE,#REF!,1.5)', 'de'), 'WENN(WAHR;#BEZUG!;1,5)'); assert.equal(fromLocal('WENN(WAHR;#BEZUG!;1,5)', 'de'), 'IF(TRUE,#REF!,1.5)')
  })
  it('Wert, Datum, Fehler', () => {
    assert.equal(show(true, undefined, 'de'), 'WAHR'); assert.equal(show(true, undefined, 'en'), 'TRUE'); assert.equal(show({ err: '#N/A' }, undefined, 'de'), '#NV'); assert.equal(show(1234.5, { k: 'num' }, 'en'), '1,234.50')
    const d = readInput('15/12/2026', 'en'); assert.equal(d.v, 46371); assert.equal(editText(d.v, d.nf, 'en'), '15/12/2026'); assert.equal(editText(d.v, d.nf, 'de'), '15.12.2026')
  })
})

describe('Zwischenablage, Formate', () => {
  it('Text aus Excel', () => {
    assert.deepEqual(parseTsv('a\tb\r\n1\t"x\ny ""z"""\r\n'), [['a', 'b'], ['1', 'x\ny "z"']]); assert.deepEqual(parseTsv('a\t'), [['a', '']]); assert.deepEqual(parseTsv('"a" b'), [['"a" b']])
    const rows = [['a\tb', 'c"'], ['', 'd']]; assert.deepEqual(parseTsv(toTsv(rows)), rows)
    const t = make({}), r = run(t, pasteText(t.sheets[0], one(0, 0), 'Miete\t1.200,50 €\nSumme\t=SUMME(B1:B1)', 'de').ops).table
    assert.deepEqual(r.sheets[0].cells.B1, { v: 1200.5, s: { nf: { k: 'cur', cur: 'EUR' } } }); assert.equal(r.sheets[0].cells.B2.f, 'SUM(B1:B1)')
  })
  const clip = (t: Table, cells: (Cell | null)[][], box: Clip['box'], cut = false): Clip => ({ text: '', sheet: 's', box, cells, cut })
  it('kopieren verschiebt Bezüge und wiederholt, ausschneiden nicht', () => {
    const t = make({ A1: 2, B1: '=A1*$C$1', C1: 3, B9: 'weg' }), c = t.sheets[0].cells
    let r = run(t, pasteOps(t, t.sheets[0], { r1: 1, r2: 3, c1: 1, c2: 1 }, clip(t, [[c.B1]], one(0, 1))).ops)
    assert.deepEqual(['B2', 'B3', 'B4'].map(k => r.table.sheets[0].cells[k].f), ['A2*$C$1', 'A3*$C$1', 'A4*$C$1']); assert.deepEqual(run(r.table, r.step.back).table.sheets[0].cells, c)
    r = run(t, pasteOps(t, t.sheets[0], one(8, 1), clip(t, [[c.B1]], one(0, 1), true)).ops)
    assert.equal(r.table.sheets[0].cells.B9.f, 'A1*$C$1'); assert.equal(r.table.sheets[0].cells.B1, undefined); assert.deepEqual(run(r.table, r.step.back).table.sheets[0].cells, c)
  })
  it('Ausschneiden: Bezüge folgen den verschobenen Zellen, auch in anderen Formeln und auf anderen Blättern', () => {
    const t = apply(make({ A1: 2, B1: '=A1*2+$C$1', C1: 3, D5: '=SUM(A1:B1)+A2', E5: '=A1' }), { t: 'addSheet', at: 1, sheet: { id: 'z', name: 'Zwei', cells: { A1: { f: 'A!A1+B1' } } } }), s = t.sheets[0]
    const c: Clip = { text: '', sheet: 's', cut: true, box: { r1: 0, r2: 0, c1: 0, c2: 1 }, cells: [[s.cells.A1, s.cells.B1]] }
    const r = run(t, pasteOps(t, s, one(7, 0), c).ops), x = r.table.sheets[0].cells
    assert.deepEqual([x.B8.f, x.D5.f, x.E5.f, r.table.sheets[1].cells.A1.f], ['A8*2+$C$1', 'SUM(A8:B8)+A2', 'A8', 'A!A8+B1']); assert.deepEqual(run(r.table, r.step.back).table, t)
    const y = run(t, pasteOps(t, t.sheets[1], one(7, 0), c).ops).table; assert.deepEqual([y.sheets[1].cells.B8.f, y.sheets[0].cells.E5.f, y.sheets[1].cells.A1.f], ['A8*2+A!$C$1', 'Zwei!A8', 'A8+B1'])
  })
  it('Kopierte und ausgeschnittene Zeilen und Spalten dazwischen einfügen', () => {
    const t = apply(apply(make({ A1: 1, B1: '=A1*2', A2: 2, B2: '=A2*2', A3: 3, B3: '=A3*2', A5: '=SUM(A1:A3)', C5: '=A2' }), { t: 'style', s: 's', c: { A2: { b: true } } }), { t: 'height', s: 's', c: { 1: 40 } }), s = t.sheets[0]
    const rows = (r1: number, r2: number, cut = false): Clip => ({ text: '', sheet: 's', whole: 'row', cut, box: { r1, r2, c1: 0, c2: 2 }, cells: Array.from({ length: r2 - r1 + 1 }, (_, i) => ['A', 'B', 'C'].map(c => s.cells[c + (r1 + i + 1)] ?? null)) })
    const go = (at: number, c: Clip) => { const r = insertClipOps(t, 's', c.whole!, at, c)!, x = run(t, r.ops); assert.deepEqual(run(x.table, x.step.back).table, t); return { ...r, sheet: x.table.sheets[0], f: (...k: string[]) => k.map(y => x.table.sheets[0].cells[y]?.f ?? x.table.sheets[0].cells[y]?.v) } }
    // über sich selbst: wie in Excel steht die Kopie darüber
    let r = go(1, rows(1, 1)); assert.deepEqual(r.f('A1', 'A2', 'B2', 'A3', 'B3', 'A4', 'A6', 'C6'), [1, 2, 'A2*2', 2, 'A3*2', 3, 'SUM(A1:A4)', 'A3'])
    assert.deepEqual([r.sheet.cells.A2.s, r.sheet.rows?.[1], r.sheet.rows?.[2], r.clip!.box.r1], [{ b: true }, 40, 40, 2])
    // mitten in den kopierten Bereich
    r = go(1, rows(0, 1)); assert.deepEqual(r.f('A1', 'A2', 'B2', 'A3', 'B3', 'A4', 'B4', 'A5'), [1, 1, 'A2*2', 2, 'A3*2', 2, 'A4*2', 3]); assert.equal(r.clip, null)
    // verschieben nach unten und oben; andere Formeln folgen
    r = go(3, rows(1, 1, true)); assert.deepEqual(r.f('A1', 'A2', 'B2', 'A3', 'B3', 'A5', 'C5'), [1, 3, 'A2*2', 2, 'A3*2', 'SUM(A1:A3)', 'A3']); assert.deepEqual([r.box.r1, r.sheet.rows], [2, { 2: 40 }])
    r = go(0, rows(2, 2, true)); assert.deepEqual(r.f('A1', 'B1', 'A2', 'A3', 'B3', 'C5'), [3, 'A1*2', 1, 2, 'A3*2', 'A3'])
    assert.deepEqual(insertClipOps(t, 's', 'row', 2, rows(1, 1, true))!.ops, [])
    const col: Clip = { text: '', sheet: 's', whole: 'col', box: { r1: 0, r2: 4, c1: 1, c2: 1 }, cells: [1, 2, 3, 4, 5].map(n => [s.cells['B' + n] ?? null]) }
    assert.deepEqual(go(1, col).f('A1', 'B1', 'C1', 'D5'), [1, '#REF!*2', 'A1*2', 'A2'])
  })
  it('Verknüpfung: Kopieren und Verschieben nehmen sie mit', () => {
    const l = { k: 'dms', id: '7', mode: 'live' as const }, t = apply(make({ A1: 2, B1: '=A1' }), { t: 'link', s: 's', c: { A1: l, B1: l } }), s = t.sheets[0]
    assert.deepEqual(run(t, pasteOps(t, s, one(3, 3), clip(t, [[s.cells.A1]], one(0, 0))).ops).table.sheets[0].cells.D4, { v: 2, l })
    const r = run(t, pasteOps(t, s, one(3, 3), clip(t, [[s.cells.A1]], one(0, 0), true)).ops)
    assert.deepEqual(r.table.sheets[0].cells, { B1: { f: 'D4', l }, D4: { v: 2, l } }); assert.deepEqual(run(r.table, r.step.back).table.sheets[0].cells, s.cells)
  })
  it('Format übertragen und Rahmen, mit Rückgängig', () => {
    const t = apply(make({ A1: 1, B2: 2 }), { t: 'style', s: 's', c: { A1: { b: true, fs: 14, st: true }, B2: { i: true } } }), s = t.sheets[0]
    const p = run(t, paintOps(s, one(1, 1), [[s.cells.A1.s!]])); assert.deepEqual(p.table.sheets[0].cells.B2, { v: 2, s: { b: true, fs: 14, st: true } }); assert.deepEqual(run(p.table, p.step.back).table.sheets[0].cells, s.cells)
    const b = { r1: 0, r2: 1, c1: 0, c2: 1 }, r = run(t, borderOps(s, b, 'all')), c = r.table.sheets[0].cells
    assert.deepEqual([c.A1.s!.bt, c.A1.s!.bl, c.A1.s!.bb, c.B2.s!.bb, c.B2.s!.br, c.B2.s!.bt], [1, 1, undefined, 1, 1, 1])
    const n = run(r.table, borderOps(r.table.sheets[0], b, 'none')); assert.deepEqual(n.table.sheets[0].cells, s.cells); assert.deepEqual(JSON.parse(JSON.stringify(run(n.table, n.step.back).table.sheets[0].cells)), c)
  })
})

describe('Raster', () => {
  it('Sprung, Adresse, Zeilenhöhen', () => {
    const on = new Set([0, 1, 2, 6]), has = (r: number, c: number) => c === 0 && on.has(r), u = { row: 6, col: 0 }
    assert.equal(jump(has, { row: 0, col: 0 }, 1, 0, u).row, 2); assert.equal(jump(has, { row: 2, col: 0 }, 1, 0, u).row, 6); assert.equal(jump(has, { row: 6, col: 0 }, 1, 0, u).row, 99999); assert.equal(jump(has, { row: 5, col: 0 }, -1, 0, u).row, 2)
    assert.deepEqual(readPlace('b7:a1'), { a: { row: 6, col: 1 }, f: { row: 0, col: 0 } }); assert.equal(readPlace('x'), null); assert.equal(readPlace('A0'), null)
    const l = rowLayout(24, new Map([[2, 60]])); assert.equal(l.top(2), 48); assert.equal(l.top(3), 108); assert.equal(l.rowAt(107), 2); assert.equal(l.rowAt(108), 3)
  })
})

describe('Namensschild anderer Benutzer', () => {
  const seen = { l: 0, t: 0, r: 400, b: 300 }, cell = { l: 100, t: 100, r: 196, b: 124 }, at = (x: number, y: number) => ({ l: x - 16, t: y - 16, r: x + 16, b: y + 16 })
  it('steht über der Auswahl, am oberen Rand darunter', () => {
    assert.deepEqual(flagAt(cell, 60, [], seen), { left: 100, top: 83 })
    assert.deepEqual(flagAt({ ...cell, t: 5, b: 29 }, 60, [], seen), { left: 100, top: 29 })
  })
  it('weicht eigenen Griffen aus und bleibt im sichtbaren Teil', () => {
    const own = [at(100, 100), at(196, 124), at(148, 124)], p = flagAt(cell, 60, own, seen)!
    assert.deepEqual(p, { left: 136, top: 83 })
    assert.equal(flagAt(cell, 60, [seen], seen), null)
    const right = flagAt({ l: 360, t: 100, r: 400, b: 124 }, 90, [], seen)!
    assert.ok(right.left + 90 <= 400)
  })
})
