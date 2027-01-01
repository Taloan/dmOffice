// Rechtschreibprüfung des Browsers: Edge prüft ein Schreibfeld erst, wenn der erste Klick es selbst in den Fokus holt. Der Editor setzt Fokus und
// Schreibmarke sonst immer aus dem Programm, dann bleiben falsch geschriebene Wörter ohne Strich und ohne Vorschläge.
import { NodeSelection, Plugin, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

/** Ein einfacher Klick mit der Maus in laufenden Text? Alles andere (Bild, Feld, Auswahl, Tabelle, Umschalt …) behandelt der Editor wie immer. */
export function plainClick(view: EditorView, e: MouseEvent): boolean {
  if (e.button || e.detail > 1 || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !view.editable) return false
  const el = e.target as HTMLElement | null, sel = view.state.selection
  if (!el || el === view.dom || !view.dom.contains(el) || el.closest('[contenteditable=false],a,img,table') || !(sel instanceof TextSelection) || !sel.empty) return false
  const at = view.posAtCoords({ left: e.clientX, top: e.clientY }); if (!at) return false
  const node = at.inside >= 0 ? view.state.doc.nodeAt(at.inside) : null
  return view.state.doc.resolve(at.pos).parent.inlineContent && !(node && node.isAtom && NodeSelection.isSelectable(node))
}

/** Der erste einfache Klick geht an den Browser. */
export function spellStart(): Plugin {
  let done = false, last = 0
  return new Plugin({ props: { handleDOMEvents: { mousedown: (view, e) => {
    // Der zweite und dritte Klick eines Doppelklicks gehören zum ersten
    if (e.detail > 1 && !e.button && e.timeStamp - last < 600) { last = e.timeStamp; return true }
    if (done || view.composing || !plainClick(view, e)) return false
    done = true; last = e.timeStamp
    if (view.hasFocus()) view.dom.blur()
    return true
  } } } })
}
