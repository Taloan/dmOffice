// Dokumente mit internen Spalten weitergeben: Hinweis beim Teilen und eine Kopie ohne diese Spalten.
import { Button, MessageBar, MessageBarBody, MessageBarTitle, Spinner } from '@fluentui/react-components'
import { DocumentCopy20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api'
import { lang, t } from '../../i18n'
import { look } from './calc'
import { featureOn } from '../../api' // [feature:cellformat]
import { cellFormats } from '../table.ts' // [feature:cellformat]
import { publicDoc } from './calcTools'
import { type Doc, writeDoc } from './format'
import { findInternal, type Found, namesOf, valuesNote } from './outgoing'

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
/** Legt die Kopie neben dem Dokument an; vorhandene Dateien bleiben. Liefert ihren Pfad. */
export async function savePublicCopy(path: string, d: Doc): Promise<string> {
  look.lang = lang
  cellFormats.on = featureOn('cellformat') // [feature:cellformat]
  const base = path.replace(/\.dmdoc$/i, ''), text = writeDoc({ doc: publicDoc(d.doc), files: d.files })
  for (let i = 1; ; i++) {
    const to = `${base} (${t('ohne interne Spalten')}${i > 1 ? ' ' + i : ''}).dmdoc`
    try { await api.post('/api/files/save', { path: to, text, create: true }); return to }
    catch (e) { if (!(e instanceof ApiError && e.status === 409) || i > 98) throw e }
  }
}

/**
 * Beim Teilen und Verschicken im Chat: erscheint nur, wenn eine Datei oder ein Ordner darunter Dokumente mit internen Spalten enthält.
 * chat: Empfänger bekommen immer den Stand ohne diese Spalten. Sonst hängt es vom Recht ab, und eine Kopie lässt sich anlegen.
 */
export default function DmDocShareNotice({ paths, dirs = [], notify, fail, chat }: {
  paths: string[]; dirs?: string[]; notify: (text: string) => void; fail: (e: unknown) => void; chat?: boolean
}) {
  const [files, setFiles] = useState<Found[]>([]), [inside, setInside] = useState<Found[]>([]), [note, setNote] = useState(''), [inNote, setInNote] = useState(''), [ahead, setAhead] = useState<string[]>([])
  const [made, setMade] = useState<string[]>([]), [busy, setBusy] = useState(false)
  const key = JSON.stringify([paths, dirs])
  useEffect(() => {
    let live = true
    setFiles([]); setInside([]); setMade([]); setAhead([])
    void (async () => {
      try {
        const none = { found: [], ahead: [] }, a = paths.length ? await findInternal(paths) : none, b = dirs.length ? await findInternal(dirs) : none
        const [x, y] = [await valuesNote(a.found, false), await valuesNote(b.found, false)]
        if (live) { setFiles(a.found); setInside(b.found); setNote(x); setInNote(y); setAhead([...a.ahead, ...b.ahead]) }
      } catch (e) { if (live) fail(e) }
    })()
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const copy = async () => {
    setBusy(true)
    try {
      const names: string[] = []
      for (const x of files) names.push(nameOf(await savePublicCopy(x.path, x.doc)))
      setMade(names); notify(names.length === 1 ? t('„{name}“ angelegt', { name: names[0] }) : t('{n} Kopien angelegt', { n: names.length }))
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const madeNames = made.map(x => `„${x}“`).join(', '), all = [...files, ...inside]
  /** Aus einer neueren Version: hier nicht lesbar, die übrigen Dokumente behalten ihren Hinweis */
  const later = ahead.length > 0 && <MessageBar intent="warning" layout="multiline" style={{ margin: '4px 0 14px' }}>
    <MessageBarBody>
      <MessageBarTitle>{t('Enthält interne Spalten')}</MessageBarTitle><br />
      {t('{name}: Interne Spalten aus einer neueren Version von dmOffice. Was Empfänger davon sehen, lässt sich erst nach dem Neuladen der Seite prüfen; erst dann ist auch eine Kopie ohne diese Spalten möglich.', { name: namesOf(ahead.map(path => ({ path }))) })}
    </MessageBarBody>
  </MessageBar>
  if (chat) return <>{later}{all.length > 0 && <MessageBar intent={note || inNote ? 'warning' : 'info'} layout="multiline" style={{ margin: '4px 0 14px' }}>
    <MessageBarBody>
      <MessageBarTitle>{t('Enthält interne Spalten')}</MessageBarTitle><br />
      {t('Empfänger bekommen {name} ohne die internen Spalten. Beträge, die daraus berechnet sind, stehen als feste Werte darin.', { name: namesOf(all) })}
      {note && <><br />{note}</>}{inNote && <><br />{inNote}</>}
    </MessageBarBody>
  </MessageBar>}</>
  return <>
    {later}
    {files.length > 0 && <MessageBar intent={made.length ? 'success' : 'warning'} layout="multiline" style={{ margin: '4px 0 14px' }}>
      <MessageBarBody>
        <MessageBarTitle>{made.length ? t('Kopie ohne interne Spalten angelegt') : t('Enthält interne Spalten')}</MessageBarTitle><br />
        {made.length ? t('Zum Weitergeben kannst du jetzt {name} teilen.', { name: madeNames })
          : t('Wer {name} bearbeiten darf, kann auch die internen Spalten sehen. Wer nur ansehen darf oder einen Link öffnet, bekommt das Dokument ohne sie. Zum gemeinsamen Bearbeiten kannst du stattdessen eine Kopie ohne interne Spalten teilen. Beträge, die daraus berechnet sind, stehen darin als feste Werte.', { name: namesOf(files) })}
        {note && <><br />{note}</>}
        {!made.length && <div style={{ margin: '8px 0 4px' }}><Button size="small" appearance="primary" disabled={busy} icon={busy ? <Spinner size="tiny" /> : <DocumentCopy20Regular />} onClick={() => void copy()}>{t('Kopie ohne interne Spalten anlegen')}</Button></div>}
      </MessageBarBody>
    </MessageBar>}
    {inside.length > 0 && <MessageBar intent="warning" layout="multiline" style={{ margin: '4px 0 14px' }}>
      <MessageBarBody>
        <MessageBarTitle>{t('Dokumente mit internen Spalten im Ordner')}</MessageBarTitle><br />
        {t('Wer im Ordner bearbeiten darf, kann auch die internen Spalten sehen: {name}. Wer nur ansehen darf oder einen Link öffnet, bekommt die Dokumente ohne sie.', { name: namesOf(inside) })}
        {inNote && <><br />{inNote}</>}
      </MessageBarBody>
    </MessageBar>}
  </>
}
