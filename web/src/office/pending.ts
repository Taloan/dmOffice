// Getipptes, das noch nicht in der Datei angekommen ist
import { type RefObject, useEffect, useState } from 'react'

interface Input { edit: { text: string; was?: string } | null; talk: { text: string; was: string } | null }
/** Steht in der Tabelle etwas Getipptes, das noch nicht in ihr angekommen ist: offene Zelle, angefangener Kommentar oder die Rückfrage der Datenüberprüfung (ask)? */
export const openInput = (x: Input, ask: unknown) => !!ask || !!x.edit && x.edit.text !== x.edit.was || openTalk(x.talk)
/** Ein leeres Feld ist kein Kommentar; er lässt sich nicht speichern */
export const openTalk = (x: Input['talk']) => !!x?.text.trim() && x.text.trim() !== x.was.trim()
/**
 * Vor dem Schließen und vor „Übernehmen“: Getipptes in die Tabelle bringen. false: Die Tabelle nimmt die Zelleingabe oder den Kommentar nicht an
 * und zeigt selbst, warum; dann geht es nicht ohne sie weiter. Ein leeres Kommentarfeld hält nichts auf.
 * ask: die offene Rückfrage der Datenüberprüfung. Solange sie steht, liegt der getippte Text nur in ihr, und die Zelle gilt schon als geschlossen
 */
export const settleInput = (x: { commit(): boolean; ask(): unknown; talk(): Input['talk']; saveTalk(): boolean }) => x.commit() && !x.ask() && (!openTalk(x.talk()) || x.saveTalk())


/** Steht in einem dieser Felder getippter Text, den die Seite erst beim Verlassen des Felds übernimmt? */
export function useTyping(root: RefObject<HTMLElement>, fields: string): boolean {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const inside = (x: EventTarget | null) => x instanceof HTMLElement && x.matches(fields) && !!root.current?.contains(x)
    const on = (e: Event) => { if (inside(e.target)) setTyping(true) }
    const off = (e: Event) => { if (inside(e.target)) setTyping(false) }
    document.addEventListener('input', on)
    document.addEventListener('focusout', off)
    return () => { document.removeEventListener('input', on); document.removeEventListener('focusout', off) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Verschwindet das Feld, während es den Fokus hat (Escape in einer Notiz), meldet der Browser das Verlassen nicht sicher
  useEffect(() => { if (typing && !document.activeElement?.matches(fields)) setTyping(false) })
  return typing
}
