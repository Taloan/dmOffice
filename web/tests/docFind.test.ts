// Suchen und Ersetzen im Dokument: Muster, Fundstellen, gezeigter Treffer und Ersetzen
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Mark, Node } from 'prosemirror-model'
import { history, undo } from 'prosemirror-history'
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { findAll, findKey, findPlugin, hitAfter, replaceHits, selectHit, stepHit } from '../src/office/doc/find.ts'
import { schema } from '../src/office/doc/schema.ts'
import { trackPlugin } from '../src/office/doc/trackPlugin.ts' // [feature:doctrack]
import { pattern } from '../src/office/findText.ts'

const { doc, paragraph, table, table_row, table_cell, br } = schema.nodes, M = schema.marks
const s = (x: string, ...marks: Mark[]) => schema.text(x, marks), p = (...n: (Node | string)[]) => paragraph.create(null, n.map(x => typeof x === 'string' ? s(x) : x)), make = (...n: Node[]) => doc.create(null, n)
const words = (d: Node, text: string, o = {}) => findAll(d, { text, ...o }).map(h => d.textBetween(h.from, h.to))
const begin = (d: Node, text: string, plugins = [findPlugin()]) => { const st = EditorState.create({ doc: d, plugins }); return st.apply(st.tr.setMeta(findKey, { ask: { text } })) }
const now = (st: EditorState) => { const f = findKey.getState(st)!; return [f.now, f.hits.length] }

test('Muster: Umlaute als ein Zeichen und zusammengesetzt, Sonderzeichen wörtlich, Wortgrenzen auch an Umlauten', () => {
  const all = (text: string, inside: string, o = {}) => [...inside.matchAll(pattern({ text, ...o }))].map(m => m[0])
  assert.deepEqual(all('über', 'Über, u\u0308ber und uber'), ['Über', 'u\u0308ber'])
  assert.deepEqual(all('u\u0308ber', 'über'), ['über'])
  assert.deepEqual(all('u', 'u\u0308 u'), ['u'])
  assert.deepEqual(all('a.b*', 'a.b* axb'), ['a.b*'])
  assert.deepEqual(all('Maß', 'Maß, Maße, Übermaß, maß', { word: true }), ['Maß', 'maß'])
  assert.deepEqual(all('ma', 'maß ma ma\u0308', { word: true }), ['ma'])
  assert.deepEqual(all('Haus', 'haus Haus HAUS', { exact: true }), ['Haus'])
  assert.deepEqual(all('C++', 'C++ C++x', { word: true }), ['C++'])
  // Kelvin, Ångström und Ohm haben neben dem Buchstaben ein eigenes Zeichen
  for (const [x, y] of [['\u212a', 'K'], ['\u212b', '\u00c5'], ['\u2126', '\u03a9']]) for (const o of [{}, { exact: true }, { exact: true, word: true }]) { assert.deepEqual(all(x, `${x} ${y}`, o), [x, y]); assert.deepEqual(all(y, `${x} ${y}`, o), [x, y]) }
  assert.deepEqual(all('5 \u2126', '5 \u2126 5 \u03c9', { exact: true }), ['5 \u2126'])
})
test('Fundstellen: über Formatgrenzen, in Tabellen, nicht über Umbruch und Absatz', () => {
  const cell = (...n: Node[]) => table_cell.create(null, n)
  const d = make(p('Rech', s('nung', M.bold.create()), ' 1'), table.create(null, [table_row.create(null, [cell(p('Rechnung 2')), cell(p('leer'))])]), p('Rech', br.create(), 'nung'), p('Rech'), p('nung'))
  assert.deepEqual(words(d, 'rechnung'), ['Rechnung', 'Rechnung'])
  assert.deepEqual(words(d, 'rechnung', { exact: true }), [])
  assert.deepEqual(words(d, ''), [])
  assert.deepEqual(words(make(p('İİ Haus')), 'haus'), ['Haus'])
  // Die Wortgrenze gilt auch dort, wo die Schrift wechselt
  assert.deepEqual(words(d, 'nung', { word: true }), ['nung', 'nung'])
})
test('Ersetzen: in der Schrift des ersten Zeichens, auch durch einen Text mit dem Suchtext darin und durch nichts', () => {
  const d = make(p('Ein ', s('Ha', M.bold.create()), 'us, Haus und Haus')), st = EditorState.create({ doc: d })
  const tr = st.tr; assert.equal(replaceHits(tr, findAll(d, { text: 'haus' }), 'Haushalt'), 3)
  assert.equal(tr.doc.textContent, 'Ein Haushalt, Haushalt und Haushalt'); assert.deepEqual(tr.doc.firstChild!.child(1).marks.map(m => m.type.name), ['bold']); assert.equal(tr.doc.firstChild!.child(1).text, 'Haushalt')
  const off = st.tr; replaceHits(off, findAll(d, { text: 'haus' }), ''); assert.equal(off.doc.textContent, 'Ein ,  und ')
  // Steht es schon so da, bleibt das Dokument, wie es ist
  const none = st.tr; assert.equal(replaceHits(none, findAll(d, { text: 'und' }), 'und'), 1); assert.equal(none.docChanged, false)
})
test('Einzeln ersetzen geht hinter dem neuen Text weiter, auch wenn der Suchtext darin steht', () => {
  let st = begin(make(p('Haus Haus')), 'haus')
  const one = () => { const f = findKey.getState(st)!, was = f.hits[f.now], old = st.doc, tr = st.tr; replaceHits(tr, [was], 'Haushaus'); st = st.apply(tr); st = st.apply(st.tr.setMeta(findKey, { now: hitAfter(findKey.getState(st)!.hits, was, old, st.doc) })) }
  one(); assert.equal(st.doc.textContent, 'Haushaus Haus'); assert.deepEqual(now(st), [2, 3])
  one(); assert.equal(st.doc.textContent, 'Haushaus Haushaus')
})
test('„Alle“ ist ein Schritt für Rückgängig', () => {
  let st = begin(make(p('Haus Haus'), p('Haus')), 'haus', [findPlugin(), history()])
  const before = st.doc, tr = st.tr; replaceHits(tr, findKey.getState(st)!.hits, 'Hof'); st = st.apply(tr)
  assert.equal(st.doc.textContent, 'Hof HofHof'); assert.deepEqual(now(st), [-1, 0])
  ;(undo as Command)(st, x => { st = st.apply(x) }); assert.ok(st.doc.eq(before)); assert.equal(now(st)[1], 3)
})
test('Der gezeigte Treffer bleibt derselbe, wenn davor geschrieben wird, und fehlt, wenn er verschwindet', () => {
  let st = begin(make(p('Haus A'), p('Haus B'), p('Haus C')), 'haus')
  st = st.apply(st.tr.setMeta(findKey, { now: 1 }))
  st = st.apply(st.tr.insertText('Haus neu ', 1)); assert.deepEqual(now(st), [2, 4])
  const f = findKey.getState(st)!, h = f.hits[2]; assert.equal(st.doc.textBetween(h.from, h.to + 2), 'Haus B')
  // Genau davor eingefügt rückt er weiter
  st = st.apply(st.tr.insertText('x', h.from)); assert.deepEqual(now(st), [2, 4]); assert.equal(findKey.getState(st)!.hits[2].from, h.from + 1)
  st = st.apply(st.tr.delete(h.from + 2, h.from + 3)); assert.deepEqual(now(st), [-1, 3])
  // Weiter geht es an seiner Stelle
  const g = findKey.getState(st)!; assert.equal(st.doc.textBetween(g.hits[stepHit(g, 1)].from, g.hits[stepHit(g, 1)].to + 2), 'Haus C'); assert.equal(stepHit(g, -1), 1)
})
test('Weitersuchen: im Kreis, nach einem Klick von dort', () => {
  let st = begin(make(p('Haus A'), p('Haus B'), p('Haus C')), 'haus')
  const f = () => findKey.getState(st)!
  assert.deepEqual([stepHit(f(), 1), stepHit(f(), -1)], [1, 2])
  // Der gewählte Treffer ist der gezeigte
  st = st.apply(selectHit(st, f().hits[1]).setMeta(findKey, { now: 1 })); assert.equal(f().now, 1)
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 14))); assert.equal(f().now, -1); assert.deepEqual([stepHit(f(), 1), stepHit(f(), -1)], [2, 1])
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 23))); assert.equal(stepHit(f(), 1), 0)
  st = st.apply(st.tr.setMeta(findKey, { ask: { text: '' } })); assert.equal(f().hits.length, 0); assert.equal(stepHit(f(), 1), -1)
})
// [feature:doctrack]
test('Nachverfolgen: Gelöschtes wird gefunden, aber nicht noch einmal ersetzt; die Wortgrenzen stimmen davor und danach', () => {
  const d = doc.create({ track: true }, [p('Ein Haus am See')])
  let st = begin(d, 'haus', [findPlugin(), history(), trackPlugin({ by: () => 'ich' })])
  const f = () => findKey.getState(st)!, swap = () => { const tr = st.tr, old = st.doc, was = f().hits[0], n = replaceHits(tr, f().hits, 'Haushalt'); if (tr.docChanged) st = st.apply(tr); return { n, next: hitAfter(f().hits, was, old, st.doc) } }
  const { n, next } = swap(); assert.equal(n, 1); assert.equal(st.doc.textContent, 'Ein HausHaushalt am See')
  assert.deepEqual(f().hits.map(h => !!h.gone), [true, false]); assert.equal(next, 1, 'nur noch der neue Text, von vorn')
  assert.deepEqual(findAll(st.doc, { text: 'Haus', word: true }).map(h => h.gone), [true]); assert.equal(findAll(st.doc, { text: 'Haushalt', word: true }).length, 1)
  ;(undo as Command)(st, x => { st = st.apply(x) }); assert.ok(st.doc.eq(d))
})
test('Nachverfolgen: Steht Gelöschtes mitten im Treffer, bleibt es stehen', () => {
  const del = M.del.create({ id: 'tab1', by: 'x', at: '2026-12-21T10:00:00.000Z' }), d = make(p('Ha', s('xx', del), 'us da')), hits = findAll(d, { text: 'haus', word: true })
  assert.deepEqual(hits, [{ from: 1, to: 7 }])
  const tr = EditorState.create({ doc: d }).tr; replaceHits(tr, hits, 'Hof'); assert.equal(tr.doc.textContent, 'Hofxx da'); assert.equal(findAll(tr.doc, { text: 'xx' })[0].gone, true)
})
// [/feature:doctrack]
test('Die Färbung stimmt nach jeder Änderung mit den Treffern überein', () => {
  const N = ['Haus', 'haus und ', 'x', ' ', 'Ha', 'us'], cell = (x: string) => table_cell.create(null, p(x))
  let st = begin(make(p('Haus A'), table.create(null, [table_row.create(null, [cell('Haus'), cell('Hof')])]), p('Haus B Haus'), p('Haus C')), 'haus', [findPlugin(), history()]), seed = 7
  const rnd = (n: number) => (seed = seed * 48271 % 2147483647) % n
  const check = (what: string) => { const f = findKey.getState(st)!; assert.deepEqual(f.base.find().map(d => [d.from, d.to]).sort((a, b) => a[0] - b[0]), findAll(st.doc, { text: 'haus' }).map(h => [h.from, h.to]), what) }
  for (let i = 0; i < 400; i++) {
    const tr = st.tr, a = rnd(st.doc.content.size), b = Math.min(st.doc.content.size, a + rnd(9)), k = rnd(5)
    try {
      if (k < 2) tr.insertText(N[rnd(6)], a); else if (k === 2) tr.delete(a, b); else if (k === 3) tr.split(a); else { (undo as Command)(st, x => { st = st.apply(x) }); check('zurück ' + i); continue }
      tr.doc.check()
    } catch { continue }
    st = st.apply(tr); check(k + ' ' + i)
  }
})
test('Die Färbung bleibt an Absätzen, die ein Schritt durch dieselben ersetzt', () => {
  const kids = ['Haus A', 'Haus B', 'Hof', 'Haus C', 'Haus D'], colored = (st: EditorState) => findKey.getState(st)!.base.find().map(d => [d.from, d.to]).sort((a, b) => a[0] - b[0])
  let st = begin(make(...kids.map(x => p(x))), 'haus')
  // Vier Absätze neu eingesetzt, nur der mittlere ist ein anderer
  st = st.apply(st.tr.replaceWith(0, st.doc.content.size - 8, ['Haus A', 'Haus B', 'Haus', 'Haus C'].map(x => p(x))))
  assert.deepEqual(colored(st), findKey.getState(st)!.hits.map(h => [h.from, h.to])); assert.equal(colored(st).length, 5)
  // Zwei Schritte in einem, der erste davon ändert nichts
  const tr = st.tr.replaceWith(0, 8, p('Haus A')); st = st.apply(tr.insertText('x', tr.doc.content.size - 1)); assert.deepEqual(colored(st), findKey.getState(st)!.hits.map(h => [h.from, h.to]))
})
test('Die Färbung stimmt, wenn beim gemeinsamen Bearbeiten eigene Schritte hinter fremde rücken', () => {
  const T = ['Haus', 'Haus A', 'x Haus y Haus', 'Ha', 'Hof']; let seed = 3
  const rnd = (n: number) => (seed = seed * 48271 % 2147483647) % n
  for (let r = 0; r < 1500; r++) {
    let st = begin(make(...Array.from({ length: 2 + rnd(4) }, () => p(T[rnd(5)]))), 'haus')
    const any = (tr: Transaction) => { const a = rnd(tr.doc.content.size), k = rnd(4); if (k === 0) tr.insertText('Ha', a); else if (k === 1) tr.split(a); else tr.delete(a, Math.min(tr.doc.content.size, a + 1 + rnd(9))); tr.doc.check() }
    try {
      const own = st.tr, there = st.tr; any(own); any(there); st = st.apply(own)
      // Eigenes zurück, Fremdes hinein, Eigenes wieder darauf
      const tr = st.tr, n = own.steps.length
      for (let i = n - 1; i >= 0; i--) tr.step(own.steps[i].invert(own.docs[i]))
      for (const x of there.steps) tr.step(x)
      for (let i = 0, from = n * 2; i < n; i++) { const x = own.steps[i].map(tr.mapping.slice(--from)); if (x && !tr.maybeStep(x).failed) tr.mapping.setMirror(from, tr.steps.length - 1) }
      st = st.apply(tr)
    } catch { continue }
    const f = findKey.getState(st)!; assert.deepEqual(f.base.find().map(d => [d.from, d.to]).sort((a, b) => a[0] - b[0]), f.hits.map(h => [h.from, h.to]), String(r))
  }
})
test('Langes Dokument: Beim Schreiben wird nur der geänderte Absatz neu durchsucht', () => {
  let st = begin(make(...Array.from({ length: 4000 }, (_, i) => p(`Absatz ${i} mit einem Haus und noch etwas Text dahinter, damit die Zeile lang genug wird.`))), 'haus')
  const first = findKey.getState(st)!.hits.length, was = RegExp.prototype[Symbol.matchAll]; let n = 0
  RegExp.prototype[Symbol.matchAll] = function (x) { n++; return was.call(this, x) }
  try { st = st.apply(st.tr.insertText('Haus ', 1)) } finally { RegExp.prototype[Symbol.matchAll] = was }
  assert.equal(findKey.getState(st)!.hits.length, first + 1); assert.equal(n, 1)
})
