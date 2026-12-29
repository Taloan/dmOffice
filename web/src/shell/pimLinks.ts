import { useEffect, useRef } from 'react'
import type { EventDraft } from '../calendar/EventDialog'
import { handOverCompose } from '../mail/handoff'

/**
 * Verknüpfungen zwischen Mail, Kontakten, Kalender, Aufgaben und Notizen (Kennung pimmenus): Ein Bereich legt hier ab, womit der
 * andere anfangen soll, und wechselt dorthin. Der Zielbereich holt es mit usePimLink ab, sobald er bereit ist.
 */
export interface PimLinks {
  /** Termindialog mit diesen Vorgaben öffnen; ohne Beginn nimmt der Kalender die nächste volle Stunde */
  event: Partial<EventDraft>
  /** Neue Aufgabe mit diesen Vorgaben öffnen; due wie in Task.due; link: womit sie gleich verknüpft wird; list ohne Titel: Liste zeigen, Cursor in der Eingabezeile */
  task: { title: string; list?: number; description?: string; due?: string; dueAllDay?: boolean; link?: { kind: string; ref: string } }
  /** Neue Notiz mit Überschrift und Text anlegen und öffnen; html ist bereits maskiert */
  note: { title: string; html: string }
  /** Suche im Mailbereich, z. B. von:adresse */
  mailSearch: string
}
const AREA: Record<keyof PimLinks, string> = { event: '#/calendar', task: '#/tasks', note: '#/notes', mailSearch: '#/mail' }
const EVENT = 'dmoffice:pimlink'
const pending: Partial<PimLinks> = {}

export function goPim<K extends keyof PimLinks>(kind: K, value: PimLinks[K]) {
  pending[kind] = value
  // Schon im Bereich: kein hashchange - der Bereich hört auf das Ereignis
  if (location.hash.startsWith(AREA[kind])) window.dispatchEvent(new Event(EVENT))
  else location.hash = AREA[kind]
}

/** Übergabe abholen: beim Öffnen des Bereichs (sobald ready) und wenn er schon offen ist. */
export function usePimLink<K extends keyof PimLinks>(kind: K, ready: boolean, handler: (value: PimLinks[K]) => void) {
  const h = useRef(handler)
  h.current = handler
  useEffect(() => {
    if (!ready) return
    const take = () => {
      const v = pending[kind]
      if (v === undefined || !location.hash.startsWith(AREA[kind])) return
      delete pending[kind]
      h.current(v as PimLinks[K])
    }
    take()
    window.addEventListener(EVENT, take)
    window.addEventListener('hashchange', take)
    return () => { window.removeEventListener(EVENT, take); window.removeEventListener('hashchange', take) }
  }, [kind, ready])
}

/** Neue E-Mail; ohne Konto nimmt der Mailbereich das Standardkonto. */
export const writeMail = (to: string | string[], subject = '', html = '') =>
  handOverCompose({ account: '', to: ([] as string[]).concat(to), cc: [], bcc: [], subject, html })

/** Alle E-Mails dieser Adresse */
export const showMailsFrom = (address: string) => goPim('mailSearch', 'von:' + address)

/** Text für html-Vorgaben maskieren, Zeilen als Absätze */
export const textToHtml = (text: string) => text.split(/\r?\n/)
  .map(l => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join('')
