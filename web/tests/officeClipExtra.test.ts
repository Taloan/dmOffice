// Kopierter Bereich: Links, die Kennung der Kommentare und Text neben einer rechnenden Tabelle kommen in einem anderen Fenster an
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { boxHtml, readBox } = await import('../src/office/doc/calc.ts')
const { commentOps, commentsFit, extraOf, ownLinks, withComments } = await import('../src/office/clipExtra.ts')
const { cellsIn } = await import('../src/office/clipIn.ts')
const { clipOf } = await import('../src/office/clipLook.ts')
const { pasteOps } = await import('../src/office/grid.ts')
const { apply, emptyTable } = await import('../src/office/table.ts')
import type { Clip } from '../src/office/grid.ts'
import type { Op, Table } from '../src/office/table.ts'

const table = (cells: object, more: object = {}): Table => { const t = emptyTable('Blatt', 'de'); return { ...t, sheets: [{ ...t.sheets[0], cells: cells as never, ...more }] } }
const box = (r1: number, c1: number, r2: number, c2: number) => ({ r1, c1, r2, c2 })
const talk = { id: 'kabcd1', t: 'Bitte prüfen', by: 'Anna', at: '2026-12-01T10:00:00.000Z', r: { kabcd2: { t: 'Erledigt', by: 'Bernd' } } }
const paste = (t: Table, clip: Clip, b = box(0, 0, 0, 0)) => { const s = t.sheets[0], r = pasteOps(t, s, b, clip); return [...r.ops, ...commentOps(clip, s, r.box)].reduce((x: Table, o: Op) => apply(x, o), t).sheets[0] }

test('Link und Kommentar kommen in einer anderen Tabelle an, der Link steht auch im sichtbaren HTML', () => {
  const t = table({ B2: { v: 'Seite', u: 'https://example.org/a?b=1&c=2' }, C2: { v: 'innen', u: 'Blatt!A1' }, C3: { v: 1 } }, { comments: { C3: talk, A1: { id: 'kabcd9', t: 'außerhalb' } } })
  const mark = '0123456789abcdef'.repeat(2), html = boxHtml(t, t.sheets[0].id, [], box(1, 1, 2, 2), mark), el = new dom.window.DOMParser().parseFromString(html, 'text/html')
  assert.deepEqual([...el.querySelectorAll('a')].map(a => [a.getAttribute('href'), a.textContent]), [['https://example.org/a?b=1&c=2', 'Seite']], 'ein Ziel in der Tabelle ist draußen kein Link')
  // Andere Programme bekommen von den Kommentaren nur die Kennung
  for (const x of ['außerhalb', 'prüfen', 'Erledigt', 'Anna', 'Bernd', talk.id, 'comments']) assert.ok(!html.includes(x), x)
  assert.equal(readBox(html)!.share, mark); assert.equal(readBox(html)!.comments, undefined)
  assert.equal(readBox(html.replace(mark, 'x'))!.share, undefined); assert.equal(readBox(html, false)!.share, undefined, 'die Tabelle im Dokument kennt keine Kommentare')
  const s = paste(table({}, { comments: { B2: { id: 'kabcd5', t: 'alt' } } }), withComments(readBox(html)!, { B2: talk }))
  assert.equal(s.cells.A1.u, 'https://example.org/a?b=1&c=2'); assert.equal(s.cells.B1.u, 'Blatt!A1')
  const { id, ...c } = s.comments!.B2
  assert.notEqual(id, talk.id); assert.deepEqual(c, { t: talk.t, by: talk.by, at: talk.at, r: talk.r })
})
test('Ausgefilterte Zeilen zählen beim Zuordnen nicht mit', () => {
  const t = table({ A1: { v: 'Kopf' }, A2: { v: 'weg' }, A3: { v: 'da', u: 'mailto:a@example.org' } }, { comments: { A2: { id: 'kabcd1', t: 'verborgen' }, A3: { id: 'kabcd2', t: 'sichtbar' } }, filter: { r: 0, r2: 2, c1: 0, c2: 0, hide: { 0: ['sweg'] } } })
  const html = boxHtml(t, t.sheets[0].id, [], box(0, 0, 2, 0)), clip = readBox(html)!
  assert.equal(clip.cells.length, 2); assert.equal(clip.cells[1][0]!.u, 'mailto:a@example.org'); assert.deepEqual(extraOf(t.sheets[0], box(0, 0, 2, 0), [0, 2]).comments, { A2: { id: 'kabcd2', t: 'sichtbar' } }); assert.ok(!html.includes('verborgen'))
})
test('Fremde Angaben: nur geprüfte Adressen, keine Kommentare, nichts außerhalb des Bereichs', () => {
  const t = table({ A1: { v: 'x' }, B1: { v: 'y' } }), html = boxHtml(t, t.sheets[0].id, [], box(0, 0, 0, 1))
  const bad = (x: unknown) => { const el = new dom.window.DOMParser().parseFromString(html, 'text/html').querySelector('table')!; el.setAttribute('data-extra', typeof x === 'string' ? x : JSON.stringify(x)); return readBox(el.outerHTML)! }
  const c = bad({ links: { A1: 'javascript:alert(1)', B1: 'https://example.org', Z9: 'https://example.org', __proto__: 'x' }, comments: { A1: { id: '<b>', t: 'x' }, B1: talk } })
  assert.equal(c.cells[0][0]!.u, undefined); assert.equal(c.cells[0][1]!.u, 'https://example.org'); assert.equal(c.comments, undefined)
  for (const x of ['kein JSON', 'null', '5', '{"links":5,"comments":"x"}']) assert.deepEqual(bad(x).cells, readBox(html)!.cells)
  assert.equal(readBox(html.replace('<table', '<table data-extra=\'{"links":{"A1":"https://example.org"}}\''), false)!.cells[0][0]!.u, undefined, 'die Tabelle im Dokument kennt keine Links')
})
test('Kommentare aus einem anderen Tab: geprüft, nur im Bereich, begrenzt auch beim Vervielfachen', () => {
  const clip: Clip = { text: '', sheet: '', box: box(0, 0, 0, 1), cells: [[{ v: 'x' }, { v: 'y' }]] }, note = (n: number) => ({ id: 'kabcd1', t: 'x'.repeat(n) })
  assert.deepEqual(Object.keys(withComments(clip, { A1: { id: '<b>', t: 'x' }, B1: talk, C1: talk, A2: talk, __proto__: 5 }).comments!), ['B1'])
  for (const x of [null, 5, 'x', [], { A1: 5 }]) assert.equal(withComments(clip, x).comments, undefined)
  const one = withComments(clip, { A1: note(2000) })
  assert.equal(commentsFit(one, box(0, 0, 0, 1)), true); assert.equal(commentsFit(one, box(0, 0, 999, 1)), true); assert.equal(commentsFit(one, box(0, 0, 4999, 1)), false)
  assert.deepEqual(commentOps(one, table({}).sheets[0], box(0, 0, 4999, 1)), [])
  const many = withComments(clip, { A1: { ...note(1), r: Object.fromEntries(Array.from({ length: 501 }, (_, i) => ['k' + (10000 + i), { t: 'x' }])) } })
  assert.equal(commentsFit(many, box(0, 0, 0, 1)), false)
})
test('Ein Link auf ein Blatt, das es hier nicht gibt, fällt weg, der Text bleibt', () => {
  const clip = (u: string): Clip => ({ text: '', sheet: '', box: box(0, 0, 0, 0), cells: [[{ v: 'x', u }]] })
  assert.deepEqual(ownLinks(clip("'An dere'!A1"), table({})).cells[0][0], { v: 'x' })
  assert.equal(ownLinks(clip('blatt!A1'), table({})).cells[0][0]!.u, 'blatt!A1'); assert.equal(ownLinks(clip('https://example.org/!'), table({})).cells[0][0]!.u, 'https://example.org/!')
})
test('Text vor und nach einer rechnenden Tabelle kommt mit, Formeln meinen weiter dieselben Zellen', () => {
  const t = table({ A1: { v: 2 }, B1: { v: 3, s: { b: true } }, A2: { f: 'A1*B1' } }, { merges: { A2: [1, 2] } }), html = boxHtml(t, t.sheets[0].id, [], box(0, 0, 1, 1))
  const x = cellsIn({ html: `<div data-pm-slice="1 1 []"><p>Vorher</p><p>1.200</p>${html}<p>Nachher</p></div>`, text: 'Vorher' }, readBox, 1000, 'de')
  assert.equal(x.own, null); assert.deepEqual(x.table!.size, [5, 2])
  const g = x.table!, clip = clipOf(g.text, [], g.merges, { row: 9, col: 2 }, 'de', true, g.owns), s = paste(table({}), clip, box(9, 2, 9, 2))
  assert.deepEqual([s.cells.C10.v, s.cells.C11.v, s.cells.C12.v, s.cells.D12.v, s.cells.C13.f, s.cells.C14.v], ['Vorher', 1200, 2, 3, 'C12*D12', 'Nachher']); assert.equal(s.cells.D12.s!.b, true)
  assert.deepEqual(clip.merges, [{ r1: 3, c1: 0, r2: 3, c2: 1 }])
  // Allein kopiert bleibt es der gewöhnliche Weg
  assert.equal(cellsIn({ html: `<div>${html}</div>`, text: '' }, readBox, 1000, 'de').table, null)
  assert.equal(cellsIn({ html: `${html}<p>x</p>`, text: '' }, readBox, 5, 'de').table!.text, '', 'zu groß: nur die Größe')
})
