// „Herunterladen“ im DMS (Kennung dmsdownload): speichert wie ein Mail-Anhang, mit denselben Einstellungen (mail/AttachSave.tsx, files/saveTo.tsx).
// In die Ablage kommen mehrere Dokumente einzeln, beim Download des Browsers als ZIP.
import { useRef } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t, tError } from '../i18n'
import { attachSettings, shownDir } from '../mail/AttachSave'
import { useSaveTo } from '../files/saveTo'
import { isTresor } from '../tresor/paths'
import { areaQ } from './model'

export interface DocSave { ids: number[]; original?: boolean }

/** Bei diesen Antworten scheitern auch die übrigen Dokumente: kein Recht am Ordner, Tresor gesperrt, Speicher voll. */
const STOPS = [401, 403, 409, 423, 507]

export function useDocSave(tresor: boolean, browser: (what: DocSave) => void) {
  const { fail, notify } = useApp()
  // Aufträge nacheinander: Ein weiterer wartet, bis der laufende fertig ist
  const queue = useRef<Promise<boolean>>(Promise.resolve(true))
  const save = async ({ ids, original }: DocSave, dir: string, picked: boolean) => {
    let last = '', saved = 0, error: unknown = null
    for (const id of ids) {
      try {
        last = (await api.post<{ path: string }>(`/api/dms/docs/${id}/save` + areaQ(tresor), { dir, original: !!original, outside: picked })).path
        saved++
      } catch (e) {
        error ??= e
        if (STOPS.includes((e as { status?: number }).status ?? 0)) break
      }
    }
    const where = shownDir(dir)
    if (error && !saved) { fail(error); return false }
    if (error) notify(t('{n} von {m} Dokumenten gespeichert in {dir}.', { n: saved, m: ids.length, dir: where }), tError((error as Error).message), 'warning')
    else notify(ids.length === 1 ? t('„{name}“ gespeichert in {dir}.', { name: last.split('/').pop() ?? '', dir: where }) : t('{n} Dokumente gespeichert in {dir}.', { n: saved, dir: where }),
      tresor && !isTresor(dir) ? t('Dort ist der Inhalt nicht mehr durch den Tresor geschützt.') : undefined)
    return true
  }
  const run = (what: DocSave, dir: string, picked: boolean) => queue.current = queue.current.then(() => save(what, dir, picked))
  const { store, picker } = useSaveTo<DocSave>(t('In der Ablage speichern'), run)
  const download = async (what: DocSave) => {
    if (!what.ids.length) return
    try {
      if ((await attachSettings()).attachSaveTarget === 'browser') browser(what)
      else await store(what, tresor)
    } catch (e) { fail(e) }
  }
  return { download, picker }
}
