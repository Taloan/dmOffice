// Eine Textdatei im Editor: verbindet Laden und Speichern (fileCore.ts) mit React und dem Fenster (Wegwechseln, Seite schließen).
import { useEffect, useRef, useState } from 'react'
import { t, tError } from '../i18n'
import { createFile, type FileOptions, type FileView } from './fileCore.ts'

export type { SaveState } from './fileCore.ts'
const said = (e: unknown) => tError((e as Error)?.message || String(e))

export function useTextFile<T, H>(o: Omit<FileOptions<T, H>, 'onError' | 'onCopied'> & { onNote: (text: string) => void }) {
  const opt = useRef<FileOptions<T, H>>(null!)
  opt.current = { ...o, onError: e => o.onNote(said(e)), onCopied: name => o.onNote(t('„{name}“ angelegt', { name })) }
  const [view, setView] = useState<FileView>({ ready: false, error: null, state: 'saved' })
  const [file] = useState(() => createFile<T, H>(() => opt.current, setView))
  useEffect(() => {
    file.start()
    void file.load()
    const hidden = () => { if (document.visibilityState === 'hidden' && !opt.current.manual()) void file.flush() }
    const leave = (e: BeforeUnloadEvent) => { if (file.dirty()) { if (!opt.current.manual()) void file.flush(); e.preventDefault() } }
    document.addEventListener('visibilitychange', hidden); window.addEventListener('beforeunload', leave)
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('beforeunload', leave); file.stop() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...file, ready: view.ready, state: view.state, error: view.error === null ? null : said(view.error) }
}
