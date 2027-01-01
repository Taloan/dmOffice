// Befehle des Dokumenteditors: alles als ProseMirror-Transaktion aus Einzelschritten.
import { GapCursor } from 'prosemirror-gapcursor'
import { baseKeymap, chainCommands, exitCode, lift, toggleMark, wrapIn } from 'prosemirror-commands'
import { InputRule, inputRules, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import type { Attrs, MarkType, Node, NodeType } from 'prosemirror-model'
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list'
import { NodeSelection, type Command, type EditorState, TextSelection } from 'prosemirror-state'
import { addRowAfter, goToNextCell, isInTable } from 'prosemirror-tables'
import { fontStep } from '../fontStep.ts'
import { setKind } from './kind.ts'
import { MAX_INDENT, safeHref, schema, STYLE_SIZE, TEXT_SIZE } from './schema.ts'
import { redo as redoStep, undo as undoStep } from './undoSafe.ts'

const { nodes: N, marks: M } = schema
export type BlockStyle = 'paragraph' | 'title' | 'h1' | 'h2' | 'h3' | 'h4' | 'quote'
type ListKind = 'bullet_list' | 'ordered_list' | 'check_list'
const itemOf = (list: NodeType) => list === N.check_list ? N.check_item : N.list_item
const isList = (n: Node) => n.type.isInGroup('list')

/** Innerste Liste um die Auswahl */
function listAround(state: EditorState) {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if (isList($from.node(d))) return { node: $from.node(d), pos: $from.before(d), depth: d }
  return null
}
const inside = (state: EditorState, type: NodeType) => { const { $from } = state.selection; for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === type) return true; return false }

export function look(state: EditorState) {
  const { $from, from, to, empty } = state.selection
  const at = state.storedMarks ?? (empty ? $from.marks() : (state.doc.resolve(Math.min(from + 1, to)).marks()))
  const mark = (m: MarkType) => at.find(x => x.type === m)
  const has = (m: MarkType) => empty ? !!mark(m) : state.doc.rangeHasMark(from, to, m)
  const block = $from.parent
  const style: BlockStyle = block.type === N.heading ? `h${block.attrs.level}` as BlockStyle : block.type === N.title ? 'title' : inside(state, N.quote) ? 'quote' : 'paragraph'
  return {
    bold: has(M.bold), italic: has(M.italic), underline: has(M.underline), strike: has(M.strike), sup: has(M.sup), sub: has(M.sub),
    font: mark(M.font)?.attrs.name as string | undefined, size: mark(M.size)?.attrs.pt as number | undefined,
    color: mark(M.color)?.attrs.hex as string | undefined, marker: mark(M.marker)?.attrs.hex as string | undefined,
    align: (block.attrs.align ?? 'left') as string, style, list: listAround(state)?.node.type.name as ListKind | undefined,
  }
}

/** Hat ein anderer inzwischen alles überschrieben, was ein Schritt zurücknähme, bleibt nichts übrig: dann gleich den nächsten */
const real = (c: Command): Command => (state, dispatch, view) => {
  if (!dispatch || !view) return c(state, dispatch)
  const { doc } = view.state
  let done = false
  while (c(view.state, dispatch)) { done = true; if (!view.state.doc.eq(doc)) break }
  return done
}
export const undo = real(undoStep), redo = real(redoStep)

export const toggle = (m: 'bold' | 'italic' | 'underline' | 'strike' | 'sup' | 'sub') => toggleMark(M[m])
/** Eigenschaft mit Wert setzen oder (null) entfernen */
/** Schrift eine Stufe größer oder kleiner; jeder Textabschnitt geht von seiner eigenen Größe aus. Die Größe der Formatvorlage braucht keine Angabe. */
export const scaleFont = (dir: 1 | -1): Command => (state, dispatch) => {
  const { empty, ranges, $from } = state.selection, tr = state.tr
  const base = (b: Node) => (b.type === N.title ? STYLE_SIZE.title : b.type === N.heading ? STYLE_SIZE[`h${b.attrs.level}`] : undefined) ?? TEXT_SIZE
  const step = (own: number | undefined, b: Node) => { const n = fontStep(own ?? base(b), dir); return n === base(b) ? null : M.size.create({ pt: n }) }
  if (empty) {
    const mark = step(M.size.isInSet(state.storedMarks ?? $from.marks())?.attrs.pt, $from.parent)
    if (mark) tr.addStoredMark(mark); else tr.removeStoredMark(M.size)
  } else for (const r of ranges) state.doc.nodesBetween(r.$from.pos, r.$to.pos, (n, pos, parent) => {
    if (!n.isInline || !parent?.type.allowsMarkType(M.size)) return
    const from = Math.max(pos, r.$from.pos), to = Math.min(pos + n.nodeSize, r.$to.pos), mark = step(M.size.isInSet(n.marks)?.attrs.pt, parent)
    if (mark) tr.addMark(from, to, mark); else tr.removeMark(from, to, M.size)
  })
  dispatch?.(tr)
  return true
}
export const setMark = (type: MarkType, attrs: Attrs | null): Command => (state, dispatch) => {
  const { empty, ranges } = state.selection
  const tr = state.tr
  if (empty) { if (attrs) tr.addStoredMark(type.create(attrs)); else tr.removeStoredMark(type) }
  else for (const r of ranges) { if (attrs) tr.addMark(r.$from.pos, r.$to.pos, type.create(attrs)); else tr.removeMark(r.$from.pos, r.$to.pos, type) }
  dispatch?.(tr)
  return true
}

/** Alle Absätze der Auswahl */
function eachBlock(state: EditorState, f: (n: Node, pos: number) => void) {
  const seen = new Set<number>()
  for (const r of state.selection.ranges) state.doc.nodesBetween(r.$from.pos, r.$to.pos, (n, pos) => { if (n.isTextblock && !seen.has(pos)) { seen.add(pos); f(n, pos) } })
}
export const setAlign = (align: string): Command => (state, dispatch) => {
  const tr = state.tr
  eachBlock(state, (n, pos) => { tr.setNodeAttribute(pos, 'align', align === 'left' ? null : align) })
  dispatch?.(tr)
  return true
}

/** Angaben, mit denen ein Absatz seine Art wechselt (Menü und „# “). Was die neue Art nicht kennt, lässt ProseMirror weg. */
function attrsAs(n: Node, type: NodeType, level?: number): Attrs {
  const attrs: Record<string, unknown> = { ...n.attrs, ...(type === N.heading ? { level } : {}) }
  if (n.type === type && attrs.level === n.attrs.level) return attrs
  // Mit der Art wechseln Abstände, Zeilenabstand, Rahmen und Hintergrund; Einzüge und Tabstopps bleiben
  // Hierher kommt nur, wo keine Vorlage zugewiesen wird (Zitat, weiterer Absatz im Listenpunkt): Eine alte gehört zur alten Art
  return attrs
}
export const setStyle = (style: BlockStyle): Command => (state, dispatch, view) => {
  if (style === 'quote') return inside(state, N.quote) ? lift(state, dispatch) : wrapIn(N.quote)(state, dispatch)
  if (inside(state, N.quote) && style === 'paragraph' && state.selection.$from.parent.type === N.paragraph) return lift(state, dispatch, view)
  const type = style === 'paragraph' ? N.paragraph : style === 'title' ? N.title : N.heading
  const tr = state.tr
  eachBlock(state, (n, pos) => {
    const $pos = tr.doc.resolve(tr.mapping.map(pos)), i = $pos.index()
    // Im Listenpunkt muss der erste Absatz ein Absatz bleiben
    if ($pos.parent.canReplaceWith(i, i + 1, type)) setKind(tr, $pos.pos, type, attrsAs(n, type, Number(style[1])))
  })
  if (!tr.docChanged) return false
  dispatch?.(tr.scrollIntoView())
  return true
}

/** Liste ein- und ausschalten; eine andere Art von Liste wird umgewandelt */
export const toggleList = (kind: ListKind): Command => (state, dispatch, view) => {
  const type = N[kind], now = listAround(state)
  if (!now) return wrapInList(type)(state, dispatch, view)
  if (now.node.type === type) return liftListItem(itemOf(type))(state, dispatch, view)
  if (dispatch) {
    const items: Node[] = []
    now.node.forEach(x => items.push(itemOf(type).create(null, x.content)))
    const { anchor, head } = state.selection
    const tr = state.tr.replaceWith(now.pos, now.pos + now.node.nodeSize, type.create(null, items))
    dispatch(tr.setSelection(TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head))))
  }
  return true
}
const each = (make: (item: NodeType) => Command): Command => (s, d, v) => make(N.list_item)(s, d, v) || make(N.check_item)(s, d, v)
export const indent = (by: 1 | -1): Command => (state, dispatch, view) => {
  if (listAround(state)) return each(by > 0 ? sinkListItem : liftListItem)(state, dispatch, view)
  const tr = state.tr
  eachBlock(state, (n, pos) => { const to = n.attrs.indent + by; if (to >= 0 && to <= MAX_INDENT) tr.setNodeAttribute(pos, 'indent', to) })
  if (!tr.docChanged) return false
  dispatch?.(tr)
  return true
}

/** Keine Formatierung: Link, Kommentar und nachverfolgte Änderungen */
const CONTENT = ['link', 'comment', 'ins', 'del']
/** Schrift, Größe, Farben und Hervorhebungen entfernen */
export const clearFormat: Command = (state, dispatch) => {
  const tr = state.tr
  for (const m of Object.values(M)) if (!CONTENT.includes(m.name)) { for (const r of state.selection.ranges) tr.removeMark(r.$from.pos, r.$to.pos, m); tr.removeStoredMark(m) }
  eachBlock(state, (n, pos) => { if (n.attrs.align) tr.setNodeAttribute(pos, 'align', null); if (n.attrs.indent) tr.setNodeAttribute(pos, 'indent', 0) })
  dispatch?.(tr)
  return true
}

/** Link unter der Schreibmarke oder am Anfang der Auswahl */
export function linkAt(state: EditorState): { href: string; from: number; to: number } | null {
  const { $from, empty, from, to } = state.selection
  if (!$from.parent.isTextblock) return null
  const mark = (empty ? [...$from.marks(), ...($from.nodeAfter?.marks ?? [])] : $from.nodeAfter?.marks ?? []).find(m => m.type === M.link)
  if (!mark) return null
  // Zusammenhängende Teile mit demselben Link
  let pos = $from.start(), run: { from: number; to: number } | null = null, hit: { from: number; to: number } | null = null
  $from.parent.forEach(n => {
    if (mark.isInSet(n.marks)) { run = run ? { from: run.from, to: pos + n.nodeSize } : { from: pos, to: pos + n.nodeSize }; if (run.from <= from && run.to >= Math.min(from, to)) hit = run }
    else run = null
    pos += n.nodeSize
  })
  return hit ? { href: mark.attrs.href, ...(hit as { from: number; to: number }) } : null
}
export const setLink = (href: string | null): Command => (state, dispatch) => {
  const now = linkAt(state), { from, to, empty } = state.selection, tr = state.tr
  const a = now && empty ? now.from : from, b = now && empty ? now.to : to
  tr.removeMark(a, b, M.link)
  if (href) { if (a === b) tr.insertText(href.replace(/^(mailto|tel):/, ''), a).addMark(a, tr.mapping.map(a), M.link.create({ href })); else tr.addMark(a, b, M.link.create({ href })) }
  tr.removeStoredMark(M.link)
  dispatch?.(tr.scrollIntoView())
  return true
}

/** Block an der Schreibmarke einsetzen und dahinter weiterschreiben */
const insertBlock = (make: () => Node): Command => (state, dispatch) => {
  // false: ohne die Zeichenformate der Stelle. Mit ihnen entstünde ein anderer Knoten, den die Suche unten nicht findet
  const node = make(), tr = state.tr.replaceSelectionWith(node, false)
  if (!tr.docChanged) return false
  // Ende des Eingesetzten, samt einer dabei aufgeteilten Zeile
  let end = 0
  tr.doc.descendants((n, pos) => { if (n === node) end = pos + n.nodeSize; return !end })
  if (!end) return false
  const $end = tr.doc.resolve(end)
  // Am Ende des Dokuments und vor etwas ohne Text (Umbruch, Linie) einen Absatz anlegen: Sonst gäbe es dahinter keinen Platz zum Schreiben, oder das Nächste wäre markiert und das erste Zeichen ersetzte es
  if (!$end.parent.isTextblock && (!$end.nodeAfter || node.isAtom && $end.nodeAfter.isAtom)) tr.insert(end, N.paragraph.create())
  end = Math.min(end, tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(end), 1))
  dispatch?.(tr.scrollIntoView())
  return true
}
export const insertRule = insertBlock(() => N.rule.create())
export const insertPageBreak = insertBlock(() => N.page_break.create())
export const insertTable = (rows: number, cols: number): Command => (state, dispatch) => {
  const cell = () => N.table_cell.createAndFill()!, start = state.selection.from
  const table = N.table.create(null, Array.from({ length: rows }, () => N.table_row.create(null, Array.from({ length: cols }, cell))))
  return insertBlock(() => table)(state, dispatch && (tr => {
    // Schreibmarke in die erste Zelle
    let at = -1
    tr.doc.descendants((n, pos) => { if (n === table || (at < 0 && pos >= start - 2 && n.type === N.table && n.eq(table))) at = pos; return at < 0 })
    if (at >= 0) tr.setSelection(TextSelection.near(tr.doc.resolve(at + 3), 1))
    dispatch(tr)
  }))
}
export const insertImage = (file: string, alt: string, at?: number): Command => (state, dispatch) => {
  const node = N.image.create({ file, alt })
  const tr = at === undefined ? state.tr.replaceSelectionWith(node, false) : state.tr.insert(at, node)
  if (!tr.docChanged) return false
  dispatch?.(tr.scrollIntoView())
  return true
}
export const setImage = (attrs: { width?: number | null; alt?: string }): Command => (state, dispatch) => {
  const sel = state.selection
  if (!(sel instanceof NodeSelection) || sel.node.type !== N.image) return false
  const tr = state.tr
  for (const [k, v] of Object.entries(attrs)) tr.setNodeAttribute(sel.from, k, v)
  dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, sel.from)))
  return true
}

const brk: Command = chainCommands(exitCode, (state, dispatch) => { dispatch?.(state.tr.replaceSelectionWith(N.br.create()).scrollIntoView()); return true })
const splitPara: Command = baseKeymap.Enter
/** Enter am Ende einer Überschrift beginnt einen normalen Absatz; sonst wie üblich */
const enter: Command = chainCommands(each(splitListItem), each(liftEmpty), splitPara)
function liftEmpty(item: NodeType): Command { return (s, d, v) => s.selection.empty && !s.selection.$from.parent.content.size && liftListItem(item)(s, d, v) }

const newRow: Command = (state, dispatch, view) => {
  if (!dispatch || !view) return true
  addRowAfter(state, dispatch)
  return goToNextCell(1)(view.state, dispatch)
}

/** Strg+Pos1 und Strg+Ende, wenn das Dokument mit einem Diagramm, einer rechnenden Tabelle oder einem Verzeichnis beginnt oder endet: Die Schreibmarke steht davor oder dahinter. Sonst macht es der Browser. */
export const toEdge = (end: boolean): Command => (state, dispatch) => {
  const n = end ? state.doc.lastChild : state.doc.firstChild
  if (!n?.isAtom || !n.isBlock) return false
  dispatch?.(state.tr.setSelection(new GapCursor(state.doc.resolve(end ? state.doc.content.size : 0))).scrollIntoView())
  return true
}
export const keys: Record<string, Command> = {
  'Mod-Home': toEdge(false), 'Mod-End': toEdge(true),
  'Mod-z': undo, 'Mod-y': redo, 'Mod-Shift-z': redo,
  'Mod-b': toggle('bold'), 'Mod-i': toggle('italic'), 'Mod-u': toggle('underline'), 'Mod-Shift-x': toggle('strike'),
  'Mod->': scaleFont(1), 'Mod-<': scaleFont(-1),
  'Mod-Alt-0': setStyle('paragraph'), 'Mod-Alt-1': setStyle('h1'), 'Mod-Alt-2': setStyle('h2'), 'Mod-Alt-3': setStyle('h3'),
  'Mod-Shift-7': toggleList('ordered_list'), 'Mod-Shift-8': toggleList('bullet_list'), 'Mod-Shift-9': toggleList('check_list'),
  'Mod-Space': clearFormat, 'Mod-Enter': insertPageBreak, 'Shift-Enter': brk,
  Enter: enter,
  // In Listen rückt Tab auch innerhalb einer Zelle ein; in der letzten Zelle entsteht eine neue Zeile
  Tab: (s, d, v) => look(s).list ? indent(1)(s, d, v) || true : isInTable(s) ? goToNextCell(1)(s, d, v) || newRow(s, d, v) : indent(1)(s, d, v) || true,
  'Shift-Tab': (s, d, v) => (isInTable(s) && !look(s).list ? goToNextCell(-1)(s, d, v) : indent(-1)(s, d, v)) || true,
  Backspace: chainCommands(undoInputRule, (s, d, v) => { const { $from, empty } = s.selection; return empty && $from.parentOffset === 0 && $from.parent.attrs.indent > 0 ? indent(-1)(s, d, v) : false }),
}


const linkRule = new InputRule(/(^|\s)((?:https?:\/\/|www\.)[^\s]+[^\s.,;:!?)])(\s)$/i, (state, m, from, to) => {
  const href = safeHref(m[2]); if (!href || state.doc.rangeHasMark(from, to, M.link)) return null
  const a = from + m[1].length
  return state.tr.insertText(m[3], to).addMark(a, a + m[2].length, M.link.create({ href })).removeStoredMark(M.link)
})
const bulletRule = wrappingInputRule(/^\s*([-*])\s$/, N.bullet_list)
const lineRule = new InputRule(/^---$/, (state, _m, from, to) => { const $f = state.doc.resolve(from); return $f.depth === 1 ? state.tr.replaceWith($f.before(), state.doc.resolve(to).after(), [N.rule.create(), N.paragraph.create()]) : null })
/** Beim Tippen: „# “ Überschrift, „- “ Aufzählung, „1. “ Nummerierung, „[] “ Checkliste, „> “ Zitat, „---“ Linie, Adressen werden Links */
export const typing = inputRules({ rules: [
  new InputRule(/^(#{1,4})\s$/, (state, m, from, to) => {
    const $from = state.doc.resolve(from), i = $from.index(-1)
    if (!$from.node(-1).canReplaceWith(i, i + 1, N.heading)) return null
    const tr = state.tr.delete(from, to)
    setKind(tr, $from.before(), N.heading, attrsAs($from.parent, N.heading, m[1].length))
    return tr
  }),
  bulletRule,
  wrappingInputRule(/^(\d{1,4})\.\s$/, N.ordered_list, m => ({ order: +m[1] }), (m, n) => n.childCount + n.attrs.order === +m[1]),
  wrappingInputRule(/^\[( |x)?\]\s$/, N.check_list),
  wrappingInputRule(/^\s*>\s$/, N.quote),
  lineRule,
  linkRule,
] })
