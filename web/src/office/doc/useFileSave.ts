// Laden und automatisches Speichern einer dmOffice-Datei über /api/files/save mit Versionsschutz (etag).
import { useEffect, useRef, useState } from 'react'
import { api, ApiError, q } from '../../api'
import { t, tError } from '../../i18n'
import { newId } from '../table'
import { createSave, type SaveState } from '../saveCore.ts'

/** Höchstens einmal je Minute; der Server bündelt automatisches Speichern zu wenigen Versionen. Schließen und Wegwechseln speichern sofort. */
const SAVE_AFTER = 3000, SAVE_EVERY = 60000

export function useFileSave<T>(o: {
  path: string; ext: string
  /** Stand zum Speichern; gleicher Wert (===) heißt unverändert */
  now: () => T
  same: (a: T, b: T) => boolean
  /** Text der Datei; wirft einen Error mit verständlicher Meldung, wenn der Stand nicht gespeichert werden kann */
  write: (x: T) => string
  read: (text: string) => T
  loaded: (x: T) => void
  /** Geht beim Speichern mit an den Server */
  extra?: (x: T) => object
  /** Nach dem Laden: Stand und ETag der Datei */
  opened?: (path: string, etag: string, x: T) => void
  /** Gemeinsam bearbeiten, wo es möglich ist: öffnet und speichert dann selbst. false: an diesem Ort nicht möglich */
  join?: (path: string) => Promise<boolean>
  onNote: (text: string) => void
}) {
  const opt = useRef(o); opt.current = o
  const [path, setPath] = useState(o.path)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [state, setState] = useState<SaveState>('saved')
  const f = useRef({ path: o.path, /** Kennung dieser Bearbeitung */ sitting: '',
  }).current
  const say = (e: unknown) => opt.current.onNote(tError((e as Error)?.message || String(e)))
  const fetchFile = async () => {
    // Erst die Angaben, dann der Inhalt: Ändert sich die Datei dazwischen, meldet es das nächste Speichern
    const info = await api.get<{ item: { etag: string } }>('/api/files/info?' + q({ path: f.path }))
    return { etag: info.item.etag, text: await (await api.blob('/api/files/download?' + q({ path: f.path, inline: true }))).text() }
  }
  const [answering, setAnswering] = useState(false)
  const [core] = useState(() => createSave<T>(() => ({
    now: () => opt.current.now(), same: (a, b) => opt.current.same(a, b), write: x => opt.current.write(x), fetch: fetchFile,
    delay: x => Math.max(SAVE_AFTER, x.last + SAVE_EVERY - x.now), onError: say,
    send: async (text, etag, explicit, x) => (await api.post<{ etag: string }>('/api/files/save', { path: f.path, text, etag, sitting: f.sitting, explicit, ...opt.current.extra?.(x) })).etag,
    manual: () => false,
  }), setState, setAnswering))
  const { flush, changed, dirty } = core
  const load = async () => {
    // Ist schon ein Stand da, bleibt er samt der Frage nach dem Konflikt stehen, bis der neue ganz geladen ist. Gemeinsam ging es
    // an diesem Ort nicht, sonst speicherte die Sitzung: nicht noch einmal versuchen, dabei verschwände die Frage
    const had = core.holds()
    if (!had) setError(null)
    try {
      if (!had && await opt.current.join?.(f.path)) { if (core.live()) { core.closed(); setReady(true) } return }
      const got = await fetchFile(), x = opt.current.read(got.text)
      if (!core.live()) return
      opt.current.loaded(x)
      f.sitting = newId() + newId()
      core.opened(got.etag, opt.current.now())
      opt.current.opened?.(f.path, got.etag, x)
      setReady(true)
    } catch (e) {
      if (!core.live()) return
      if (had) say(e); else { core.closed(); setReady(false); setError(tError((e as Error)?.message || String(e))) }
    }
  }
  useEffect(() => {
    core.start()
    void load()
    const hidden = () => { if (document.visibilityState === 'hidden') void flush() }
    const leave = (e: BeforeUnloadEvent) => { if (dirty()) { void flush(); e.preventDefault() } }
    document.addEventListener('visibilitychange', hidden); window.addEventListener('beforeunload', leave)
    return () => {
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('beforeunload', leave)
      core.stop()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Konflikt: eigenen Stand über den anderen schreiben. Eine neuere oder unlesbare Datei bleibt auch hier stehen (read wirft). */
  const overwrite = () => core.answer(async () => { try { const got = await fetchFile(); opt.current.read(got.text); await core.overwrite(got.etag) } catch (e) { say(e) } })
  /** Konflikt: eigenen Stand als neue Datei daneben speichern und dort weiterarbeiten */
  const saveCopy = (then?: () => Promise<void>) => core.answer(async () => {
    let base = f.path.toLowerCase().endsWith(o.ext) ? f.path.slice(0, -o.ext.length) : f.path
    const x = opt.current.now(), told = () => opt.current.onNote(mine ? t('Die Kopie liegt in „Meine Dateien“.') : t('„{name}“ angelegt', { name: f.path.slice(f.path.lastIndexOf('/') + 1) }))
    let mine = false
    for (let i = 1; i < 100; i++) {
      const to = `${base} (${t('Kopie')}${i > 1 ? ' ' + i : ''})${o.ext}`
      try {
        const etag = (await api.post<{ etag: string }>('/api/files/save', { path: to, text: opt.current.write(x), create: true, ...opt.current.extra?.(x) })).etag
        // Solange die Sitzung noch offen ist, meldet sie den bisherigen Namen: erst danach auf die Kopie umstellen
        await then?.()
        f.path = to; setPath(to)
        if (then) { await load(); told(); return }
        core.opened(etag, x); changed(); told()
        return
      } catch (e) {
        // Im Ordner fehlt das Schreibrecht, oder es gibt ihn nicht mehr: in die eigenen Dateien
        if (e instanceof ApiError && (e.status === 403 || e.status === 404) && base.includes('/')) { base = base.slice(base.lastIndexOf('/') + 1); i = 0; mine = true; continue }
        if (!(e instanceof ApiError && e.status === 409)) { opt.current.onNote(tError((e as Error).message)); return }
      }
    }
  })
  /** Beim gemeinsamen Bearbeiten: Ein anderer hat die Datei umbenannt oder verschoben */
  const moved = (to: string) => { if (f.path !== to) { f.path = to; setPath(to) } }
  return { path, ready, error, state, load, loadOther: () => core.answer(load), /** Eine Antwort auf den Konflikt ist unterwegs */ answering, flush, changed,
    touch: core.touch, // [feature:officepw]
    dirty, overwrite, saveCopy, moved, conflict: () => core.state() === 'conflict' }
}
