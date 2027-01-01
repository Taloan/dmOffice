// [feature:officeribbon]
// Fokus nach dem Schließen eines Menüs oder einer Klappe des Menübands: zurück in den Text, wenn die Schreibmarke beim Öffnen dort stand,
// sonst auf den Knopf. Hat der Benutzer den Fokus schon woanders hingesetzt, bleibt er dort.
import { type FocusEvent, type MouseEvent, type PointerEvent, useEffect, useRef } from 'react'

/** Wird in diesem Element geschrieben? Die Tabelle nennt ihre eigenen Felder */
export type InText = (el: Element) => boolean
export const editable: InText = el => !!(el as HTMLElement).isContentEditable

/** Steht der Fokus in einem Eingabefeld des Menübands, etwa beim Namen der Tabelle? Es übernimmt seinen Wert erst, wenn der Fokus geht. */
const inField = (inText: InText) => { const a = document.activeElement; return a?.tagName === 'INPUT' && !inText(a) }
/** Beim Drücken bleibt die Schreibmarke im Text; ein Eingabefeld gibt den Fokus ab */
export const keepText = (inText: InText) => (e: MouseEvent) => { if (!inField(inText)) e.preventDefault() }

/** Für das Menüband und seine Klappen: Ein Klick auf eine freie Stelle oder einen gesperrten Befehl nimmt den Fokus nicht mit */
export function useKeepFocus(focus: () => void, inText: InText) {
  /** Die freie Stelle oder der gesperrte Befehl unter der Maus; was in einer Klappe darüber liegt, zählt nicht dazu */
  const idle = (e: MouseEvent) => {
    const at = e.target as Element, box = e.currentTarget
    if (!box.contains(at)) return false
    const hit = at.closest('button, input, textarea, select, label, a, [tabindex], [contenteditable=true]')
    return !hit || !box.contains(hit) || hit === box || (hit as HTMLButtonElement).disabled
  }
  return {
    onMouseDown: (e: MouseEvent) => { if (idle(e) && !inField(inText)) e.preventDefault() },
    // Gesperrte Knöpfe melden kein mousedown, das sich verhindern ließe: Der Fokus geht verloren und kommt gleich zurück
    onPointerDownCapture: (e: PointerEvent) => {
      const was = document.activeElement as HTMLElement | null
      if (!was || was === document.body || !(e.target as Element).closest('button:disabled') || !idle(e) || inField(inText)) return
      const text = inText(was), end = () => { was.removeEventListener('focusout', lost); document.removeEventListener('pointerdown', end, true); document.removeEventListener('keydown', end, true) }
      const lost = (x: globalThis.FocusEvent) => { end(); if (!x.relatedTarget) setTimeout(() => { if (document.activeElement === document.body) { if (text) focus(); else was.focus({ preventScroll: true }) } }) }
      was.addEventListener('focusout', lost)
      setTimeout(() => { document.addEventListener('pointerdown', end, true); document.addEventListener('keydown', end, true) })
    },
  }
}

/** opened() beim Öffnen rufen; button gehört an den Knopf, box an die Klappe; focus setzt die Schreibmarke zurück */
export function useFocusBack(open: boolean, focus: () => void, inText: InText = editable) {
  const button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null), fromText = useRef(false), was = useRef(open)
  // Ohne Aufschub: Die Tastatur des Handys geht nur auf, solange das Antippen noch läuft
  useEffect(() => {
    if (was.current === open) return
    was.current = open
    const now = document.activeElement
    if (open || now && now !== document.body && now !== button.current && !box.current?.contains(now)) return
    if (fromText.current) focus(); else button.current?.focus()
  })
  return { button, box, opened: () => { fromText.current = !!document.activeElement && inText(document.activeElement) } }
}

/** Für die Menüs der einzelnen Befehle: Beim Schließen geht der Fokus auf ihren Knopf. Kam der Benutzer mit der Maus aus dem Text, geht er von dort gleich weiter in den Text. In einer Klappe bleibt er auf dem Knopf, bis auch sie schließt. */
export function useMenuBack(focus: () => void, inText: InText) {
  const from = useRef<Element | null>(null)
  // Schloss das Menü durch einen Klick daneben, kam der Fokus nie auf den Knopf. Wer später mit Tab durch das Menüband geht, bleibt auf ihm.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Tab') from.current = null }
    document.addEventListener('keydown', on, true)
    return () => document.removeEventListener('keydown', on, true)
  }, [])
  return {
    onMouseDownCapture: (e: MouseEvent) => {
      const b = (e.target as Element).closest('button'), now = document.activeElement
      if (b) from.current = e.currentTarget.contains(b) && b.hasAttribute('aria-haspopup') && now && inText(now) ? b : null
    },
    onFocusCapture: (e: FocusEvent) => {
      // Direkt aus dem Text kommt er nur beim Drücken selbst, das Menü geht dann erst auf
      if (!from.current || e.target !== from.current || e.relatedTarget && inText(e.relatedTarget as Element)) return
      from.current = null
      focus()
    },
  }
}
// [/feature:officeribbon]
