// Zustand der Anhang-Vorschau in dem Fenster, das auch das Verfassen führt (Mailbereich, eigenes Mailfenster).
import { RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { MailItem, Message } from '../api'
import type { ComposeHandle } from './Compose'

export interface Preview { item: MailItem; message: Message; index: number }

export function usePreviewHost(composeRef: RefObject<ComposeHandle | null>, composeKey: unknown) {
  const [preview, setPreview] = useState<Preview | null>(null)
  /** Platz für das Verfassen in der Vorschau */
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const open = useCallback((item: MailItem, message: Message, index: number) => setPreview({ item, message, index }), [])
  const close = useCallback(() => { setPreview(null); pending.current = [] }, [])
  // Einfügen ohne offene Antwort: erst antworten, dann einfügen, sobald das Schreibfeld mit Signatur und Zitat steht
  const pending = useRef<((h: ComposeHandle) => void)[]>([])
  const insert = useCallback((run: (h: ComposeHandle) => void, startReply: () => void) => {
    if (composeRef.current) { const h = composeRef.current; requestAnimationFrame(() => run(h)); return }
    pending.current.push(run)
    if (pending.current.length === 1) startReply()
  }, [composeRef])
  useEffect(() => {
    if (!composeKey || !pending.current.length) return
    const h = setTimeout(() => {
      const list = pending.current; pending.current = []
      if (composeRef.current) for (const run of list) run(composeRef.current)
    }, 450)
    return () => clearTimeout(h)
  }, [composeKey, composeRef])
  // Bereichswechsel (auch „In Ablage anzeigen“) schließt die Vorschau
  useEffect(() => {
    if (!preview) return
    const h = () => close()
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [preview, close])
  return { preview, setPreview, open, close, slot, setSlot, insert }
}
