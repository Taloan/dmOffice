// Das Verfassen-Fenster zwischen Mailansicht und Anhang-Vorschau verschieben, ohne es neu aufzubauen: Text, Einfügemarke
// und angehängte Dateien bleiben. Der Inhalt hängt in einem eigenen Element, das an seinen jeweiligen Platz wandert.
import { ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export function ComposeSlot({ into, children }: { into: HTMLElement | null; children: ReactNode }) {
  const [host] = useState(() => {
    const d = document.createElement('div')
    d.style.cssText = 'flex:1;display:flex;flex-direction:column;min-height:0;min-width:0'
    return d
  })
  const home = useRef<HTMLDivElement | null>(null)
  // Schon beim Anlegen einhängen: Felder mit autoFocus brauchen ein Element im Dokument
  const target = useRef(into); target.current = into
  const setHome = useCallback((el: HTMLDivElement | null) => {
    home.current = el
    if (!el || host.parentNode) return
    if (target.current) target.current.appendChild(host)
    else el.parentNode?.insertBefore(host, el.nextSibling)
  }, [host])
  useLayoutEffect(() => {
    if (into) { if (host.parentNode !== into) into.appendChild(host) }
    else if (home.current && host.previousSibling !== home.current) home.current.parentNode?.insertBefore(host, home.current.nextSibling)
  }, [into, host])
  useLayoutEffect(() => () => host.remove(), [host])
  return <><div ref={setHome} style={{ display: 'none' }} />{createPortal(children, host)}</>
}
