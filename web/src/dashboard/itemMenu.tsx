import { useState } from 'react'
import { featureOn } from '../api'
import { At, ContextMenu } from '../shell/context'

/** Rechtsklick auf einen Eintrag eines Widgets (Kennung pimmenus). node gehört in das Widget, on an den Eintrag. */
export function useItemMenu() {
  const [m, setM] = useState<{ at: At; items: React.ReactNode } | null>(null)
  return {
    /** Ohne die Kennung bleibt der Eintrag ohne eigenes Menü */
    on: (items: () => React.ReactNode) => featureOn('pimmenus') ? (e: React.MouseEvent) => {
      e.preventDefault(); e.stopPropagation()
      setM({ at: { x: e.clientX, y: e.clientY }, items: items() })
    } : undefined,
    node: <ContextMenu at={m?.at} onClose={() => setM(null)}>{m?.items}</ContextMenu>,
  }
}
