// [feature:docfootnote]
// Fußnoten: ein Zeichen im Text („footnote“, Inline-Baustein mit dem Text der Anmerkung). Die Nummer ergibt sich aus der Reihenfolge im Dokument.
// Die Anmerkungen stehen gesammelt am Ende des Dokuments (Ansicht und Druck); Word bekommt echte Fußnoten und setzt sie selbst unten auf die Seite.
import type { Node } from 'prosemirror-model'
import type { Command } from 'prosemirror-state'

export const MAX_NOTE = 2000, MAX_NOTES = 500
export const okNote = (v: unknown) => typeof v === 'string' && v.length <= MAX_NOTE
const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_NOTE)
export interface FootNote { pos: number; n: number; text: string }
export function footnotesOf(doc: Node): FootNote[] {
  const out: FootNote[] = []
  doc.descendants((n, pos) => { if (n.type.name === 'footnote') out.push({ pos, n: out.length + 1, text: n.attrs.text }); return !n.isAtom })
  return out
}
export const insertFootnote = (text: string): Command => (state, dispatch) => {
  const type = state.schema.nodes.footnote, { $from, to } = state.selection
  if (!type || !$from.parent.inlineContent || !$from.parent.canReplaceWith($from.index(), $from.index(), type) || footnotesOf(state.doc).length >= MAX_NOTES) return false
  if (dispatch) dispatch(state.tr.insert(to, type.create({ text: clean(text) })).scrollIntoView())
  return true
}
export const setFootnote = (pos: number, text: string): Command => (state, dispatch) => {
  if (state.doc.nodeAt(pos)?.type.name !== 'footnote') return false
  if (dispatch) dispatch(state.tr.setNodeAttribute(pos, 'text', clean(text)))
  return true
}
export const removeFootnote = (pos: number): Command => (state, dispatch) => {
  const n = state.doc.nodeAt(pos)
  if (n?.type.name !== 'footnote') return false
  if (dispatch) dispatch(state.tr.delete(pos, pos + n.nodeSize))
  return true
}
// [/feature:docfootnote]
