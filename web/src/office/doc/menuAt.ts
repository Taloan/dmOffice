// Rechtsklick im Text des Dokuments: Wo ein eigenes Menü gilt und was danach gewählt ist. Ohne React, das Menü selbst zeichnet DocMenu.tsx.
import type { Node, ResolvedPos } from 'prosemirror-model'
import { type EditorState, NodeSelection, Plugin, PluginKey, type Selection, TextSelection, type Transaction } from 'prosemirror-state'
import { CellSelection, isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { linkAt } from './commands.ts'

/** Rechnende Tabellen, Formen, Textfelder und die Liste der Noten: Dort gilt nicht das Menü des Textes */
const APART = '[data-calc-panel],.dm-calcbox,.dm-shape,.dm-notes'
/** Liegt die Stelle el im Text der Ansicht, in der gerade geschrieben wird (root)? In einer geöffneten Fußnote ist deren Text die Ansicht. */
export function inText(root: Element, el: Element): boolean {
  if (!root.contains(el) || root.closest('.dm-shape')) return false
  const apart = el.closest(APART)
  return !apart || !root.contains(apart)
}
/** Wer etwas öffnet: die Maus, die Tastatur oder der Finger (langes Drücken gehört dem System) */
export type By = 'mouse' | 'keys' | 'finger'
export const openedBy = (e: { button: number; pointerType?: string }, /** Womit zuletzt gedrückt wurde; null: seitdem kam eine Taste */ last: { button: number; type: string } | null): By =>
  (e.pointerType || last?.type) === 'touch' ? 'finger' : e.button === 2 || last && (last.button === 2 || last.button === 0 && e.pointerType === 'mouse') ? 'mouse' : 'keys'

/** Auswahl nach einem Rechtsklick an der Stelle pos: In der Auswahl bleibt sie (null), sonst springt die Schreibmarke dorthin; Bild, Feld und Diagramm werden gewählt. inside: Knoten unter dem Mauszeiger, -1: keiner */
export function pickAt(state: EditorState, at: { pos: number; inside: number }): Selection | null {
  const sel = state.selection, { pos, inside } = at, node = inside >= 0 ? state.doc.nodeAt(inside) : null
  if (sel instanceof CellSelection) { let hit = false; sel.forEachCell((c, p) => { hit ||= pos > p && pos < p + c.nodeSize }); if (hit) return null }
  else if (sel instanceof NodeSelection) { if (sel.from === inside) return null }
  else if (!sel.empty && pos >= sel.from && pos <= sel.to) return null
  if (node?.isAtom && !node.isText && node.type.name !== 'br' && NodeSelection.isSelectable(node)) return NodeSelection.create(state.doc, inside)
  const next = TextSelection.near(state.doc.resolve(Math.min(pos, state.doc.content.size)))
  return next.eq(sel) ? null : next
}

// ---------------- Das Ziel eines offenen Menüs ----------------
// Schreibt zugleich jemand anderes, rückt die Auswahl mit. Verschwindet, worauf das Menü zeigt, stünde sie danach woanders, und ein Befehl träfe das Falsche.

const PART = /^table/
/** Tabellen, Zeilen und Zellen um die Stelle, von außen nach innen: wo sie beginnen */
const partsAt = ($p: ResolvedPos): number[] => { const out: number[] = []; for (let d = 1; d <= $p.depth; d++) if (PART.test($p.node(d).type.name)) out.push($p.before(d)); return out }
/** Stelle nach der Änderung; null: Was dort begann, ist weg. Mit neuen Angaben, etwa einer Farbe, ist es noch dasselbe. */
function moved(tr: Transaction, before: Node, after: Node, pos: number): number | null {
  const r = tr.mapping.mapResult(pos, 1), a = before.nodeAt(pos), b = after.nodeAt(r.pos)
  return a && b && (!r.deletedAfter || a.type === b.type && !a.isLeaf && a.content.eq(b.content)) ? r.pos : null
}
/** Gilt die Auswahl nach tr noch derselben Stelle? */
function sameAim(tr: Transaction, old: EditorState, now: EditorState): boolean {
  const a = old.selection, b = now.selection
  if (!tr.docChanged) return b.eq(a)
  if (a.constructor !== b.constructor || a.empty !== b.empty) return false
  for (const [$a, $b] of [[a.$from, b.$from], [a.$to, b.$to]]) {
    const was = partsAt($a), is = partsAt($b)
    if (was.length !== is.length || was.some((p, i) => moved(tr, old.doc, now.doc, p) !== is[i])) return false
  }
  if (a instanceof NodeSelection) return moved(tr, old.doc, now.doc, a.from) === b.from && a.node.eq((b as NodeSelection).node)
  if (!a.empty) return a.content().eq(b.content())
  return !tr.mapping.mapResult(a.from).deletedAcross && (!a.$from.depth || moved(tr, old.doc, now.doc, a.$from.before()) !== null)
}
const aimKey = new PluginKey<boolean>('ziel')
/** Verfolgt die Auswahl seit dem letzten pin; true: Sie gilt noch derselben Stelle */
export const aimPlugin = () => new Plugin<boolean>({
  key: aimKey,
  state: { init: () => false, apply: (tr, on, old, now) => tr.getMeta(aimKey) ? true : on && sameAim(tr, old, now) },
})
/** Was die Stelle zu bieten hat. Ändert es sich, stünden im Menü andere Einträge. */
function offer(v: EditorView): string {
  const { selection: sel } = v.state, marks = sel.$from.marks()
  return JSON.stringify([v.editable, isInTable(v.state), sel instanceof NodeSelection && sel.node.type.name, linkAt(v.state)?.href, marks.concat(sel.$from.nodeAfter?.marks ?? []).find(m => m.type.name === 'comment')?.attrs.id,
  ])
}
/** Merkt sich die Auswahl als Ziel. Die Antwort sagt später, ob es sie noch gibt und dort dasselbe geht. */
export function pin(v: EditorView): () => boolean {
  v.dispatch(v.state.tr.setMeta(aimKey, true))
  const was = offer(v)
  return () => !v.isDestroyed && !!aimKey.getState(v.state) && offer(v) === was
}
