// [feature:navaccordion]
// Seitenleiste des Dateibereichs als Akkordeon (Kennung navaccordion, 2.3): Ablage, Tresor, Sanctum und jeder externe Ordner sind
// Bereiche. Mit der Einstellung „Nur einen Bereich gleichzeitig aufklappen“ klappt das Aufklappen eines Bereichs die anderen zu;
// der Bereich mit dem aktuellen Ordner bleibt, wie er ist. Beim Ziehen klappt ein zugeklappter Bereich nach kurzer Zeit auf, nach dem
// Ablegen oder Abbrechen gilt wieder der Zustand von vorher. Externe Ordner bekommen einen Ordnerbaum wie die Ablage.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, q } from '../api'
import { join, type Item } from './common'
import { onlyArea } from './navFold'

/** Wartezeit, bis ein zugeklappter Bereich beim Ziehen aufklappt */
export const AREA_DRAG_DELAY = 700

/** Schlüssel eines externen Ordners als Bereich */
export const extArea = (mount: string) => 'ext:' + mount

/** Unterordner eines Ordners in einem externen Ordner (für den Ordnerbaum) */
export const extDirs = (mount: string) => (p: string) =>
  api.get<{ items: { name: string; isDir: boolean; modified: string | null }[] }>('/api/files/external/list?' + q({ mount, path: p }))
    .then(r => r.items.filter(i => i.isDir).map((i): Item => ({ path: join(p, i.name), name: i.name, isDir: true, size: 0, mime: null, modified: i.modified ?? '' })))

// Was gerade aus der Ablage gezogen wird: beim Darüberziehen ist der Inhalt des Ziehens nicht lesbar, nur seine Art.
// Externe Ordner nehmen nur Einträge aus der eigenen Ablage an (nicht aus dem Tresor oder geteilten Ordnern).
let dragging: string[] | null = null
export const noteDrag = (paths: string[]) => { dragging = paths }
export const draggedPaths = () => dragging
if (typeof window !== 'undefined') {
  window.addEventListener('dragend', () => { dragging = null }, true)
  window.addEventListener('drop', () => { setTimeout(() => { dragging = null }, 0) }, true)
}

const KEY = 'files.areas.folded'
const read = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } }
const write = (v: Record<string, boolean>) => { try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* egal */ } }

/**
 * Auf- und Zuklappen der Bereiche. keys: alle Bereiche, die gerade in der Leiste stehen; current: Bereich des aktuellen Ordners
 * (null: keiner, etwa die Favoriten); one: nur einen Bereich gleichzeitig aufklappen. Externe Ordner sind ohne Eintrag zugeklappt
 * (ihr Baum lädt sonst bei jedem Öffnen der Seite), Ablage, Tresor und Sanctum aufgeklappt wie bisher.
 */
export function useNavAccordion(keys: string[], current: string | null, one: boolean) {
  const [state, setState] = useState<Record<string, boolean>>(read)
  const keysRef = useRef(keys)
  keysRef.current = keys
  const curRef = useRef(current)
  curRef.current = current
  // Ohne Eintrag: externe Ordner zugeklappt; mit „nur einen“ auch jeder andere Bereich außer dem aktuellen (etwa der Tresor,
  // der erst nach dem Laden in der Leiste erscheint)
  const shut = (v: Record<string, boolean>, k: string) => v[k] ?? (k.startsWith('ext:') || (one && k !== curRef.current))
  const folded = useCallback((k: string) => shut(state, k), [state, one, current]) // eslint-disable-line react-hooks/exhaustive-deps
  const change = (f: (v: Record<string, boolean>) => Record<string, boolean>) => setState(v => { const n = f(v); write(n); return n })
  /** Aufklappen; mit „nur einen“ klappen alle anderen zu, der Bereich mit dem aktuellen Ordner bleibt, wie er ist */
  const unfold = (v: Record<string, boolean>, k: string, keep: string | null) => {
    if (!one) return { ...v, [k]: false }
    return onlyArea(v, keysRef.current, k, keep, x => shut(v, x))
  }
  const toggle = (k: string) => change(v => shut(v, k) ? unfold(v, k, curRef.current) : { ...v, [k]: true })

  // Beim Navigieren in einen anderen Bereich: dieser Bereich klappt auf (mit „nur einen“: nur dieser)
  useEffect(() => {
    if (current === null || snapshot.current) return
    change(v => unfold(v, current, null))
  }, [current, one]) // eslint-disable-line react-hooks/exhaustive-deps

  // Ziehen über einen zugeklappten Bereich: nach kurzer Zeit aufklappen; danach (abgelegt oder abgebrochen) wie vorher
  const snapshot = useRef<Record<string, boolean> | null>(null)
  const timer = useRef<{ key: string; id: ReturnType<typeof setTimeout> } | null>(null)
  const stop = () => { if (timer.current) clearTimeout(timer.current.id); timer.current = null }
  const restore = useCallback(() => {
    stop()
    const back = snapshot.current
    snapshot.current = null
    if (back) setState(() => { write(back); return back })
  }, [])
  useEffect(() => {
    const later = () => setTimeout(restore, 0)
    // Ziehen vom Gerät endet ohne dragend, wenn es das Fenster wieder verlässt
    const leave = (e: DragEvent) => { if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight)) later() }
    window.addEventListener('drop', later, true)
    window.addEventListener('dragend', later, true)
    document.addEventListener('dragleave', leave)
    return () => { window.removeEventListener('drop', later, true); window.removeEventListener('dragend', later, true); document.removeEventListener('dragleave', leave) }
  }, [restore])
  /** Ereignisse für den Kopf eines Bereichs; ok: nimmt der Bereich das Gezogene an (sonst klappt er nicht auf) */
  const springProps = (k: string, ok: (e: React.DragEvent) => boolean | Promise<boolean>) => ({
    onDragOverCapture: (e: React.DragEvent) => {
      if (!folded(k) || timer.current?.key === k) return
      stop()
      const accept = ok(e)
      timer.current = {
        key: k, id: setTimeout(async () => {
          timer.current = null
          if (!await accept) return
          setState(v => {
            if (!snapshot.current) snapshot.current = v
            return unfold(v, k, curRef.current)
          })
        }, AREA_DRAG_DELAY),
      }
    },
    onDragLeaveCapture: (e: React.DragEvent) => {
      if (timer.current?.key === k && !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) stop()
    },
  })
  return { folded, toggle, springProps }
}
// [/feature:navaccordion]
