// Kopieren aus dem Dokument: Tabellen als reiner Text mit Tabulatoren
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Node } from 'prosemirror-model'
import { AllSelection, EditorState, TextSelection } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'

const { window } = new JSDOM('<!doctype html><body></body>')
for (const k of ['document', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'DOMParser', 'getComputedStyle'] as const) Object.defineProperty(globalThis, k, { value: k === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[k as 'Node'], configurable: true })
Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
const { EditorView } = await import('prosemirror-view')
const { schema } = await import('../src/office/doc/schema.ts')
const { livePlugin } = await import('../src/office/doc/calcView.ts')
const N = schema.nodes

const p = (s: string) => N.paragraph.create(null, s ? s.split('\n').flatMap((x, i) => [...(i ? [N.br.create()] : []), ...(x ? [schema.text(x)] : [])]) : null)
const cell = (s: string | Node[], a: object = {}) => N.table_cell.create(a, typeof s === 'string' ? p(s) : s)
const table = (...rows: Node[][]) => N.table.create(null, rows.map(r => N.table_row.create(null, r)))
const serial = (slice: { content: { size: number; textBetween: (a: number, b: number, s: string, l: (n: Node) => string) => string } }) => slice.content.textBetween(0, slice.content.size, '\n\n', (n: Node) => n.type === N.br ? '\n' : '')
function copied(doc: Node, sel: (d: Node) => EditorState['selection'], kind = 'copy') {
  const st = EditorState.create({ doc, plugins: [livePlugin()] }), v = new EditorView({ mount: document.createElement('div') }, { state: st.apply(st.tr.setSelection(sel(doc))), clipboardTextSerializer: serial as never })
  const data: Record<string, string> = {}, e = new window.Event(kind, { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'clipboardData', { value: { clearData: () => { for (const k in data) delete data[k] }, setData: (k: string, x: string) => { data[k] = x } } })
  v.dom.dispatchEvent(e as unknown as Event)
  const left = v.state.doc.textContent
  v.destroy()
  return { ...data, left } as Record<string, string>
}
const all = (d: Node) => new AllSelection(d)
const cells = (d: Node) => { const at: number[] = []; d.descendants((n, pos) => { if (n.type === N.table_cell) at.push(pos); return true }); return at }

test('Tabelle zwischen Absätzen: Zeilen mit Tabulator, der übrige Text wie bisher', () => {
  const d = N.doc.create(null, [p('davor'), table([cell('Monat'), cell('Umsatz')], [cell('Januar'), cell('1.200,50')]), p('danach')]), x = copied(d, all)
  assert.equal(x['text/plain'], 'davor\n\nMonat\tUmsatz\nJanuar\t1.200,50\n\ndanach'); assert.match(x['text/html'], /<table/)
})
test('nur einige Zellen markiert', () => {
  const d = N.doc.create(null, [table([cell('a'), cell('b'), cell('c')], [cell('d'), cell('e'), cell('f')])])
  assert.equal(copied(d, x => CellSelection.create(x, cells(x)[1], cells(x)[5]))['text/plain'], 'b\tc\ne\tf')
})
test('verbundene Zellen halten die Spalten, Umbrüche bleiben in der Zelle', () => {
  const d = N.doc.create(null, [table([cell('Kopf', { colspan: 2 }), cell('r', { rowspan: 2 })], [cell([p('eins'), p('zwei')]), cell('x\ny')])])
  assert.equal(copied(d, all)['text/plain'], 'Kopf\t\tr\n"eins\nzwei"\t"x\ny"\t')
})
test('Text in einer Zelle und Text ohne Tabelle bleiben, wie sie sind', () => {
  const d = N.doc.create(null, [p('a'), table([cell([p('eins'), p('zwei')]), cell('b')])]), at = cells(d)[0]
  assert.equal(copied(d, x => TextSelection.create(x, at + 2, at + 12))['text/plain'], 'eins\n\nzwei')
  assert.equal(copied(N.doc.create(null, [p('a'), p('b')]), all)['text/plain'], 'a\n\nb')
})
test('Ausschneiden legt denselben Text ab und entfernt ihn', () => {
  const x = copied(N.doc.create(null, [table([cell('a'), cell('b')])]), all, 'cut'); assert.equal(x['text/plain'], 'a\tb'); assert.equal(x.left, '')
})

// ---- Reiner Text des Dokuments selbst ----
const { plainText } = await import('../src/office/doc/copyText.ts')
const li = (...c: Node[]) => N.list_item.create(null, c), ol = (a: object, ...c: Node[]) => N.ordered_list.create(a, c), ul = (...c: Node[]) => N.bullet_list.create(null, c)
const plain = (doc: Node, sel: (d: Node) => EditorState['selection'] = all) => { const st = EditorState.create({ doc, selection: sel(doc) }); return plainText(st.selection.content(), st) }
const spot = (d: Node, s: string) => { let at = -1; d.descendants((n, pos) => { if (n.isText && n.text === s) at = pos }); return at }
const span = (a: string, b: string) => (d: Node) => TextSelection.create(d, spot(d, a), spot(d, b) + b.length)
test('Reiner Text: Absätze ohne Leerzeile dazwischen, leere Absätze bleiben', () => {
  assert.equal(plain(N.doc.create(null, [p('a'), p('b\nc'), p(''), p('d')])), 'a\nb\nc\n\nd')
})
test('Reiner Text: Listen mit Punkt, Nummer und Kästchen, tiefere Ebenen eingerückt', () => {
  const d = N.doc.create(null, [ul(li(p('x'), ul(li(p('y')))), li(p('z'))), ol({ order: 3 }, li(p('c')), li(p('d'))), N.check_list.create(null, [N.check_item.create({ done: true }, p('e')), N.check_item.create({ done: false }, p('f'))])])
  assert.equal(plain(d), '• x\n  • y\n• z\n3. c\n4. d\n☑ e\n☐ f')
  assert.equal(plain(N.doc.create(null, [ol({ numbering: 'multi' }, li(p('a'), ol({ numbering: 'multi' }, li(p('b')), li(p('c')))))])), '1. a\n  1.1 b\n  1.2 c')
})
test('Reiner Text: Ein Teil einer Liste zählt wie im Dokument, ein Stück eines Punkts bleibt ohne Nummer', () => {
  const d = N.doc.create(null, [ol({}, li(p('eins')), li(p('zwei')), li(p('drei')))])
  assert.equal(plain(d, span('zwei', 'drei')), '2. zwei\n3. drei'); assert.equal(plain(d, span('zwei', 'zwei')), 'zwei')
})
test('Reiner Text: Überschriften mit Nummer, Listen in Tabellenzellen', () => {
  const head = (l: number, s: string) => N.heading.create({ level: l }, schema.text(s))
  assert.equal(plain(N.doc.create({ headnum: true }, [head(1, 'A'), head(2, 'B')])), '1. A\n1.1 B')
  assert.equal(copied(N.doc.create(null, [table([cell([ul(li(p('x')))]), cell('b')])]), all)['text/plain'], 'x\tb')
})
// ---- Strg+Pos1 und Strg+Ende ----
const { toEdge } = await import('../src/office/doc/commands.ts')
test('Strg+Ende hinter ein Verzeichnis, Diagramm oder eine rechnende Tabelle am Ende', () => {
  const toc = N.toc.create({ levels: 3, entries: [] }), go = (doc: Node, end: boolean) => { let s = EditorState.create({ doc }); return toEdge(end)(s, tr => { s = s.apply(tr) }) ? s : null }
  const s = go(N.doc.create(null, [p('a'), toc]), true)!
  assert.equal(s.selection.from, s.doc.content.size); const x = s.apply(s.tr.replaceSelectionWith(p('neu'))); assert.equal(x.doc.lastChild!.textContent, 'neu'); assert.equal(x.doc.childCount, 3)
  assert.equal(go(N.doc.create(null, [toc, p('a')]), false)!.selection.from, 0); assert.equal(go(N.doc.create(null, [toc, p('a')]), true), null)
})
