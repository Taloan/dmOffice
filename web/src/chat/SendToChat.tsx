import {
  Avatar, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Spinner, Text, Textarea,
  makeStyles, tokens,
} from '@fluentui/react-components'
import { People20Regular, Search20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { api, featureOn } from '../api'
// [feature:dmdoc]
import { lazy, Suspense } from 'react'
// [/feature:dmdoc]
import { useApp } from '../App'
import { t } from '../i18n'
import { sendIds, sendUrl } from './outbox'
import { ChatMode, ChatRoom, chatSettings, chatStatusChanged, Person } from './store'
import { ModeSwitch } from './Dialogs'

/** Verweis, den ein Bereich in den Chat schicken will (eigene Datei oder Notiz). */
export type ChatRefInput =
  | { type: 'file' | 'folder'; fileId: number }
  | { type: 'album'; fileId: number }
  | { type: 'note'; noteId: number }
  | { type: 'event' | 'task' | 'contact'; collection: number; item: string }

const EVENT = 'dmoffice:sendtochat'
// [feature:dmdoc]
const DmDocShareNotice = lazy(() => import('../office/doc/publicCopy'))
export interface DocPath { path: string; isDir: boolean; fileId: number }
// [/feature:dmdoc]
interface Sending {
  refs: ChatRefInput[]; text?: string
  docs?: DocPath[] // [feature:dmdoc]
}

/** „Im Chat …“ anbieten: nur mit möglichen Empfängern. In dmOffice Desktop gibt es einen Benutzer, dort entfällt es überall. */
export const canSendToChat = (): boolean => {
  return featureOn('chat')
}

/** "Im Chat …" aus einem Bereich (Dateiablage, Notizen): oeffnet den Dialog in der Shell. */
// [feature:dmdoc]
/** docs: Pfade zu den Verweisen auf Dateien und Ordner, für den Hinweis auf interne Spalten */
export function sendToChat(refs: ChatRefInput[], text?: string, docs?: DocPath[]) {
// [feature:dmdoc:else]
// export function sendToChat(refs: ChatRefInput[], text?: string) {
// [/feature:dmdoc]
  // [feature:journal]
  // text: vorausgefüllte Nachricht (etwa ein Tagebucheintrag) - dann auch ohne Verweise
  // [feature:journal:else]
  // // text: vorausgefüllte Nachricht (etwa ein Text) - dann auch ohne Verweise
  // [/feature:journal]
  // [feature:dmdoc]
  if (refs.length || text) window.dispatchEvent(new CustomEvent<Sending>(EVENT, { detail: { refs, text, docs } }))
  // [feature:dmdoc:else]
  // if (refs.length || text) window.dispatchEvent(new CustomEvent<Sending>(EVENT, { detail: { refs, text } }))
  // [/feature:dmdoc]
}

const useStyles = makeStyles({
  surface: { maxWidth: '560px', width: '100%' },
  list: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100vh - 420px)', minHeight: '140px', overflowY: 'auto', margin: '8px 0', gap: '2px' },
  row: {
    display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 8px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  sub: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
})

/** Ziel: eine bestehende Unterhaltung oder eine Person, mit der es noch keine gibt (dann wird sie angelegt). */
type Target = { key: string; title: string; group: boolean; room?: number; person?: string }

/** In der Shell eingehaengt: wartet auf sendToChat() und zeigt den Dialog. */
export function SendToChatHost() {
  const [refs, setRefs] = useState<Sending | null>(null)
  useEffect(() => {
    const on = (e: Event) => setRefs((e as CustomEvent<Sending>).detail)
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  return refs ? <SendToChatDialog refs={refs.refs} initialText={refs.text}
    docs={refs.docs} // [feature:dmdoc]
    onClose={() => setRefs(null)} /> : null
}

// [feature:dmdoc]
function SendToChatDialog({ refs, initialText, docs, onClose }: { refs: ChatRefInput[]; initialText?: string; docs?: DocPath[]; onClose: () => void }) {
// [feature:dmdoc:else]
// function SendToChatDialog({ refs, initialText, onClose }: { refs: ChatRefInput[]; initialText?: string; onClose: () => void }) {
// [/feature:dmdoc]
  const s = useStyles()
  const { fail, notify } = useApp()
  const [targets, setTargets] = useState<Target[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [filter, setFilter] = useState('')
  const [mode, setMode] = useState<ChatMode>('show')
  const [text, setText] = useState(initialText ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // Vorgabe-Art: Dateien aus der Ablage bzw. Notizen (Einstellungen -> Chat)
    chatSettings().then(r => setMode(refs.every(x => x.type === 'file' || x.type === 'folder') ? r.settings.filesMode : r.settings.itemsMode)).catch(() => {})
    Promise.all([api.get<ChatRoom[]>('/api/chat/rooms'), api.get<Person[]>('/api/chat/people')]).then(([rooms, people]) => {
      const withDirect = new Set(rooms.filter(r => r.kind === 'direct').flatMap(r => r.members.map(m => m.id)))
      setTargets([
        ...rooms.map(r => ({ key: 'r' + r.id, title: r.title, group: r.kind === 'group', room: r.id })),
        ...people.filter(p => !withDirect.has(p.id)).map(p => ({ key: 'p' + p.id, title: p.displayName, group: false, person: p.id })),
      ])
    }).catch(e => { fail(e); setTargets([]) })
  }, [refs, fail])

  // Scheitert es bei einer von mehreren Unterhaltungen, sendet der nächste Versuch an die übrigen nicht doppelt
  const attempts = useRef(sendIds()).current
  const send = async () => {
    setBusy(true)
    try {
      for (const key of chosen) {
        const tg = targets!.find(x => x.key === key)!
        const room = tg.room ?? (await api.post<ChatRoom>('/api/chat/rooms', { members: [tg.person] })).id
        const body = { text: text.trim() || null, refs: refs.map(r => ({ ...r, mode })) }
        await api.post(sendUrl(room, attempts.of(JSON.stringify([room, body]))), body)
      }
      chatStatusChanged()
      notify(chosen.length > 1 ? t('In {n} Unterhaltungen verschickt', { n: chosen.length }) : t('Im Chat verschickt'))
      onClose()
    } catch (e) { fail(e) }
    finally { setBusy(false) }
  }

  const shown = (targets ?? []).filter(x => !filter || x.title.toLowerCase().includes(filter.toLowerCase()))
  const kinds: Record<ChatRefInput['type'], string> = { file: t('Datei'), folder: t('Ordner'), note: t('Notiz'), event: t('Termin'), task: t('Aufgabe'), contact: t('Kontakt'), album: t('Album') }
  // Nur Text (etwa ein Tagebucheintrag ohne Fotos): keine Verweise, dann ohne Art im Titel
  const what = refs.length > 1 ? t('{n} Elemente', { n: refs.length }) : refs.length ? kinds[refs[0].type] : null
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={s.surface}>
        <DialogBody>
          <DialogTitle>{what == null ? t('Im Chat verschicken') : refs.every(r => r.type === 'album') ? t('Im Chat zeigen: {what}', { what }) : t('Im Chat verschicken: {what}', { what })}</DialogTitle>
          <DialogContent>
            <Input contentBefore={<Search20Regular />} placeholder={t('Unterhaltung oder Benutzer suchen')} value={filter} onChange={(_, d) => setFilter(d.value)} style={{ width: '100%' }} />
            <div className={s.list}>
              {targets == null && <Spinner size="small" />}
              {targets?.length === 0 && <Text className={s.sub}>{t('Keine weiteren Benutzer auf diesem Server.')}</Text>}
              {!!targets?.length && shown.length === 0 && <Text className={s.sub}>{t('Keine Treffer.')}</Text>}
              {shown.map(x => (
                <label key={x.key} className={s.row}>
                  <Checkbox checked={chosen.includes(x.key)} onChange={() => setChosen(c => (c.includes(x.key) ? c.filter(k => k !== x.key) : [...c, x.key]))} />
                  <Avatar name={x.title} size={28} icon={x.group ? <People20Regular /> : undefined} color={x.group ? 'brand' : 'colorful'} />
                  <span className={s.name}>{x.title}</span>
                  {x.person && <span className={s.sub}>{t('neue Unterhaltung')}</span>}
                </label>
              ))}
            </div>
            {featureOn('dmdoc') && docs && <Suspense fallback={null}><DmDocShareNotice paths={docs.filter(x => !x.isDir).map(x => x.path)} dirs={docs.filter(x => x.isDir).map(x => x.path)} notify={notify} fail={fail} chat /></Suspense>} {/* [feature:dmdoc] */}
            {/* Alben gehen nur als Zeigen */}
            {!!refs.length && !refs.every(r => r.type === 'album') && <ModeSwitch value={mode} onChange={setMode} />}
            <Textarea style={{ width: '100%', marginTop: 8 }} resize="vertical" placeholder={t('Nachricht dazu (optional)')} value={text} onChange={(_, d) => setText(d.value)} />
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={busy || chosen.length === 0} onClick={send}>{t('Verschicken')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
