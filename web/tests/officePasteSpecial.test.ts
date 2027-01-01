// „Inhalte einfügen“ in der Tabelle: nur Text, Werte oder Formate, Zeilen und Spalten getauscht
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { boxHtml, readBox } = await import('../src/office/doc/calc.ts')
const { compute } = await import('../src/office/compute.ts')
const { turnFormula } = await import('../src/office/formula.ts')
const { keysOf, pasteOps, pasteText } = await import('../src/office/grid.ts')
const { readHtmlTable } = await import('../src/office/htmlTable.ts')
const { contentOnly, formatsOnly, rulesToTurn, turnTable, valuesAt, wished: wish } = await import('../src/office/pasteSpecial.ts')
const { apply, emptyTable } = await import('../src/office/table.ts')
import type { Clip } from '../src/office/grid.ts'
import type { Op, Sheet, Table } from '../src/office/table.ts'

const table = (cells: object, more: object = {}): Table => { const t = emptyTable('Blatt', 'de'); return { ...t, sheets: [{ ...t.sheets[0], cells: cells as never, ...more }] } }
const box = (r1: number, c1: number, r2: number, c2: number) => ({ r1, c1, r2, c2 }), corner = { row: 0, col: 0 }
const all = (t: Table, ops: Op[]): Sheet => ops.reduce((x: Table, o: Op) => apply(x, o), t).sheets[0]
const wished = (how: Parameters<typeof wish>[0], x: Parameters<typeof wish>[1], at: typeof corner, lang: 'de', links: boolean) => { const y = wish(how, x, at, lang, links, 50000); assert.ok(y !== 'big'); return y }
/** wie TableGrid beim Kopieren */
const copied = (t: Table, b: ReturnType<typeof box>, more: Partial<Clip> = {}): Clip => {
  const s = t.sheets[0], keys = Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => keysOf({ ...b, r1: b.r1 + i, r2: b.r1 + i })), v = compute(t)
  return { text: 'x', sheet: s.id, box: b, cells: keys.map(r => r.map(k => s.cells[k] ?? null)), ...valuesAt(v, s.id, keys, k => v[s.id].get(k)), ...more }
}
const put = (how: Parameters<typeof wished>[0], clip: Clip, t: Table, at = box(0, 0, 0, 0)) => {
  const x = wished(how, { clip, table: null, text: '' }, { row: at.r1, col: at.c1 }, 'de', true)!.clip!, r = pasteOps(t, t.sheets[0], at, x)
  return all(t, how.kind === 'formats' ? formatsOnly(t.sheets[0], r.box, x) : how.kind === 'values' ? contentOnly(t.sheets[0], r.box, r.ops) : r.ops)
}

test('Bezüge beim Tauschen: Was rechts lag, liegt unten; feste und gemischte Bezüge meinen dieselbe Zelle', () => {
  const turn = (f: string) => turnFormula(f, { row: 1, col: 3 }, { row: 13, col: 0 })
  assert.equal(turn('B2*C2'), 'A12*A13')
  assert.equal(turn('SUM(B2:C3)'), 'SUM(A12:B13)')
  assert.equal(turn('$B$2+$B2+B$2+SUM(D:D)'), '$B$2+$B2+B$2+SUM(D:D)')
  assert.equal(turn('SUM($A$1:B2)'), 'SUM($A$1:B2)', 'ein halb fester Bereich verschiebt sich nicht zur Hälfte')
  assert.equal(turn('Blatt2!E2'), 'Blatt2!A15')
  assert.equal(turn('C1'), '#REF!', 'links vom Blattrand gibt es keine Zelle')
})
test('Getauscht rechnen Formeln mit denselben Zahlen weiter, Rahmen, Verbund und Kommentare wechseln die Seite', () => {
  const t = table({ A1: { v: 2 }, B1: { v: 3 }, C1: { f: 'A1*B1', s: { bt: 1, br: 2, b: true } }, A2: { v: 4 }, B2: { v: 5 }, C2: { f: 'A2*B2' } })
  const clip = copied(t, box(0, 0, 1, 2), { merges: [box(0, 0, 0, 1)], comments: { C1: { id: 'kabcd1', t: 'Notiz' } } as never })
  const s = put({ kind: 'all', swap: true }, clip, t, box(4, 0, 4, 0)), v = compute({ ...t, sheets: [s] })[s.id]
  assert.deepEqual(['A5', 'A6', 'A7', 'B5', 'B6', 'B7'].map(k => v.get(k)), [2, 3, 6, 4, 5, 20])
  assert.equal(s.cells.A7.f, 'A5*A6')
  assert.deepEqual(s.cells.A7.s, { bl: 1, bb: 2, b: true })
  const x = wished({ kind: 'all', swap: true }, { clip, table: null, text: '' }, corner, 'de', true)!.clip!
  assert.deepEqual(x.merges, [box(0, 0, 1, 0)]); assert.deepEqual(Object.keys(x.comments!), ['A3'])
})
test('Getauscht aus gefilterten Zeilen: Die Formel folgt ihrer eigenen Zeile', () => {
  const t = table({ A1: { v: 2 }, B1: { f: 'A1*2' }, A4: { v: 7 }, B4: { f: 'A4*2' } }), c = copied(t, box(0, 0, 3, 1))
  const s = put({ kind: 'all', swap: true }, { ...c, rows: [0, 3], cells: [c.cells[0], c.cells[3]], vals: [c.vals![0], c.vals![3]] }, table({}))
  assert.equal(s.cells.A2.f, 'A1*2'); assert.equal(s.cells.B2.f, 'B1*2')
})
test('Eine Formel, die mehrere Zellen füllt, kommt getauscht als Werte an', () => {
  const t = table({ A1: { f: 'SEQUENCE(3)' } }), s = put({ kind: 'all', swap: true }, copied(t, box(0, 0, 2, 0)), table({}))
  assert.deepEqual([s.cells.A1, s.cells.B1, s.cells.C1], [{ v: 1 }, { v: 2 }, { v: 3 }])
})
test('Nur Werte: Ergebnisse statt Formeln, das Aussehen am Ziel bleibt, ein Datum bleibt lesbar', () => {
  const t = table({ A1: { f: '1/3', s: { b: true } }, B1: { v: 46000, s: { nf: { k: 'date' } } }, C1: { v: 5, s: { nf: { k: 'pct', d: 0 } } }, D1: { v: '=kein', u: 'https://example.org/' }, E1: { f: '1/0' } })
  const s = put({ kind: 'values', swap: false }, copied(t, box(0, 0, 0, 4)), table({ A1: { v: 9, s: { bg: '#ffff00' } }, C1: { s: { nf: { k: 'num', d: 2 } } } }))
  assert.deepEqual(s.cells.A1, { v: 1 / 3, s: { bg: '#ffff00' } }, 'ungerundet')
  assert.deepEqual(s.cells.B1, { v: 46000, s: { nf: { k: 'date' } } })
  assert.deepEqual(s.cells.C1, { v: 5, s: { nf: { k: 'num', d: 2 } } })
  assert.deepEqual(s.cells.D1, { v: '=kein' })
  assert.equal(s.cells.E1.f, undefined); assert.equal(s.cells.E1.v, '#DIV/0!')
})
test('Nur Werte aus einem anderen Fenster werden hier gerechnet', () => {
  const t = table({ A1: { v: 2 }, B1: { f: 'A1*21' } }), clip = readBox(boxHtml(t, t.sheets[0].id, [], box(0, 0, 0, 1)))!
  assert.equal(clip.cells[0][1]?.f, 'A1*21')
  assert.deepEqual(put({ kind: 'values', swap: true }, clip, table({})).cells, { A1: { v: 2 }, A2: { v: 42 } })
})
test('Nur Inhalte lassen einen Verbund stehen, solange nichts darunter verschwände', () => {
  const into = table({ A1: { v: 'alt' } }, { merges: { A1: [1, 2] } }), one = pasteText(into.sheets[0], box(0, 0, 0, 0), 'neu\t\nzwei\tdrei', 'de'), two = pasteText(into.sheets[0], box(0, 0, 0, 0), 'neu\tauch', 'de')
  const a = all(into, contentOnly(into.sheets[0], one.box, one.ops)), b = all(into, contentOnly(into.sheets[0], two.box, two.ops))
  assert.deepEqual(a.merges, { A1: [1, 2] }); assert.equal(a.cells.B2.v, 'drei')
  assert.ok(!b.merges?.A1); assert.equal(b.cells.B1.v, 'auch')
})
test('Nur Formate: Inhalt bleibt, auch getauscht; reiner Text hat keines', () => {
  const t = table({ A1: { v: 1, s: { b: true, bt: 1 } }, B1: { v: 2, s: { i: true } } }), s = put({ kind: 'formats', swap: true }, copied(t, box(0, 0, 0, 1)), table({ A1: { v: 'x' }, A2: { f: '1+1', s: { b: true } } }))
  assert.deepEqual(s.cells, { A1: { v: 'x', s: { b: true, bl: 1 } }, A2: { f: '1+1', s: { i: true } } })
  assert.equal(wished({ kind: 'formats', swap: false }, { clip: null, table: null, text: 'a\tb' }, corner, 'de', true), null)
})
test('Tabelle aus fremdem HTML: getauscht mit Verbund und genauen Werten, als Werte ohne Aussehen', () => {
  const html = '<table><tr><td colspan="2">K</td></tr><tr><td sdval="1,2345">1,23</td><td>=1+1</td></tr></table>', x = readHtmlTable(html, '', 100)!, y = turnTable(x)
  assert.deepEqual([y.text, y.size, y.merges, y.nums?.[0]?.[1]], ['K\t1,23\n\t=1+1', [2, 2], [box(0, 0, 1, 0)], 1.2345])
  const v = wished({ kind: 'values', swap: false }, { clip: null, table: x, text: '' }, corner, 'de', true)!.clip!
  assert.deepEqual(v.cells[1], [{ v: 1.2345 }, { v: '=1+1' }])
  assert.equal(wished({ kind: 'text', swap: true }, { clip: null, table: null, text: 'a\tb\nc' }, corner, 'de', true)!.text, 'a\tc\nb\t')
})
test('Von einer zu großen Tabelle wird nichts eingefügt, auch nicht als leere Zelle', () => {
  const x = readHtmlTable('<table>' + ('<tr>' + '<td>1</td>'.repeat(11) + '</tr>').repeat(10) + '</table>', '', 100)!
  assert.deepEqual([x.text, x.size], ['', [10, 11]])
  for (const kind of ['all', 'text', 'values', 'formats'] as const) for (const swap of [false, true]) assert.equal(wish({ kind, swap }, { clip: null, table: x, text: 'a\tb' }, corner, 'de', true, 100), 'big', kind + swap)
  // Eine lange Zeile und viele kurze ergäben getauscht ein riesiges Rechteck
  assert.equal(wish({ kind: 'text', swap: true }, { clip: null, table: null, text: 'a\t'.repeat(3000) + '\n'.repeat(3000) }, corner, 'de', true, 50000), 'big')
})
test('Regeln mit Bezug auf andere Zellen bleiben beim Tauschen zurück, feste kommen mit', () => {
  const rule = (a: string) => ({ k: 'list', a, on: [[0, 0, 1, 1]] }), s = { ...table({}).sheets[0], checks: { kabcd1: rule('$F$1:$F$9'), kabcd2: rule('F1:F9') } } as never as Sheet
  const x = rulesToTurn(s, box(0, 0, 1, 1))
  assert.deepEqual(Object.keys(x.sheet.checks!), ['kabcd1']); assert.equal(x.left, true)
  assert.equal(rulesToTurn(s, box(5, 5, 6, 6)).left, false, 'nur melden, was den Bereich betrifft')
})
