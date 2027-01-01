// [feature:doclevels]
// Mehrstufige Nummerierung: 1, 1.1, 1.1.1 für Listen (ordered_list mit numbering „multi“) und auf Wunsch für Überschriften (Dokumenteigenschaft headnum).
// Die Zahlen ergeben sich aus der Anordnung (Listen: CSS-Zähler in look.ts, Überschriften: headNumbers); gespeichert ist nur die Art.
import type { Node } from 'prosemirror-model'
import { type Command, Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'

export type Numbering = 'decimal' | 'multi'
export const okNumbering = (v: unknown) => v === 'decimal' || v === 'multi'
/** Äußerste nummerierte Liste um die Schreibmarke, samt ihrer Stelle */
function outerOrdered(state: Parameters<Command>[0]): { node: Node; pos: number } | null {
  const { $from } = state.selection
  let found: { node: Node; pos: number } | null = null
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'ordered_list') found = { node: $from.node(d), pos: $from.before(d) }
  return found
}
export const numberingAt = (state: Parameters<Command>[0]): Numbering | null => outerOrdered(state)?.node.attrs.numbering ?? null
/** Art der Nummerierung der Liste um die Schreibmarke ändern, auch aller darin liegenden nummerierten Listen */
export const setNumbering = (kind: Numbering): Command => (state, dispatch) => {
  const top = outerOrdered(state)
  if (!top) return false
  if (dispatch) {
    let tr = state.tr
    const at: number[] = [top.pos]
    top.node.descendants((n, pos) => { if (n.type.name === 'ordered_list') at.push(top.pos + 1 + pos) })
    for (const p of at) tr = tr.setNodeAttribute(p, 'numbering', kind)
    dispatch(tr)
  }
  return true
}
export const setHeadingNumbers = (on: boolean): Command => (state, dispatch) => {
  if (dispatch) dispatch(state.tr.setDocAttribute('headnum', on))
  return true
}
/** Nummern der Überschriften der Reihe nach, ohne Punkt am Ende. Wie in Word: Eine Ebene, die davor fehlt, zählt als 1 und danach mit (Ebenen 2, 2, 1, 2 ergeben 1.1, 1.2, 2, 2.1). */
export function headNumbers(levels: readonly number[]): string[] {
  const c: (number | undefined)[] = []
  return levels.map(l => {
    c.length = Math.min(c.length, l)
    for (let i = 0; i < l - 1; i++) c[i] ??= 1
    c[l - 1] = (c[l - 1] ?? 0) + 1
    return c.join('.')
  })
}
/** Nummer vor jeder Überschrift, wie sie das Blatt zeigt (data-hn), in der Reihenfolge des Dokuments */
export function headLabels(doc: Node): { pos: number; size: number; label: string }[] {
  const at: { pos: number; size: number; level: number }[] = []
  doc.descendants((n, pos) => { if (n.type.name === 'heading') at.push({ pos, size: n.nodeSize, level: n.attrs.level }); return !n.isTextblock })
  const all = headNumbers(at.map(h => h.level))
  return at.map(({ pos, size, level }, i) => ({ pos, size, label: level === 1 ? all[i] + '.' : all[i] }))
}
/** Nummern im Editor */
export const headNumberPlugin = () => {
  let last: Node | null = null, set: DecorationSet | null = null
  return new Plugin({ props: { decorations: state => {
    if (state.doc !== last) { last = state.doc; set = last.attrs.headnum ? DecorationSet.create(last, headLabels(last).filter(h => h.label).map(h => Decoration.node(h.pos, h.pos + h.size, { 'data-hn': h.label }))) : null }
    return set
  } } })
}
/** Nummern im Druckbild: box enthält das Dokument als HTML */
export function numberHeads(box: Element, doc: Node) {
  const all = headLabels(doc)
  box.querySelectorAll('h1:not([data-title]),h2,h3,h4,h5,h6').forEach((el, i) => { if (all[i]?.label) el.setAttribute('data-hn', all[i].label) })
}
// [/feature:doclevels]
