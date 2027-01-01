// Dialoge der Querverbindungen: Tabelle anlegen, Wert aus einem Dokument übernehmen, Original einer Zelle zeigen.
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import { Folder20Regular, Table20Regular, TableAdd20Regular } from '@fluentui/react-icons'
import { api, ApiError, type CalEvent, q, type Task } from '../../api'
import { useApp } from '../../App'
import { t } from '../../i18n'
import { loadPlugins, plugins } from '../../plugins/registry'
import { areaQ, type Doc } from '../../dms/model'
import { parseMoney } from '../../dms/money'
import { parseDay } from '../../dms/DmsPick'
import { join, nameOf, parentOf } from '../../files/common'
import { FolderPicker } from '../../files/FilesView'
import { PickFileDialog } from '../../files/PickFileDialog'
import { askConfirm } from '../../shell/context'
import { isEncrypted, requestTresorOpen, TRESOR } from '../../tresor/tresor'
import { type Link, MAX_ROWS, readTable, type Table, writeTable } from '../table'
import { appendRow, type CollectTitles, fileName, sheetName, valueCell } from './build'
import { fixedLink, foreign, linkHash } from './link'
import { type CollectRequest, fileHash, openTableFile, type Request, setReturn, type TableRequest } from './open'

const EXT = '.dmtable'
const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: '12px' },
  target: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  days: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', '& input': { minWidth: 0 } },
  path: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  facts: { display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: '12px', rowGap: '4px', overflowWrap: 'anywhere' },
  page: { position: 'relative', lineHeight: 0, margin: '0 auto', width: 'fit-content', '& img': { maxWidth: '100%', boxShadow: tokens.shadow8, backgroundColor: '#fff' } },
  // Dunkle Linie im hellen Rand: auf weißem Papier wie auf farbigem Grund erkennbar
  mark: { position: 'absolute', borderRadius: '4px', border: '3px solid #c2410c', outline: '2px solid #fff', backgroundColor: 'rgba(250, 204, 21, 0.28)', pointerEvents: 'none' },
})

/** Zuletzt genutzte Ziele, je Konto auf diesem Gerät */
const recall = (me: string, k: string) => { try { return localStorage.getItem(`dmtable.${k}.${me}`) ?? '' } catch { return '' } }
const remember = (me: string, k: string, v: string) => { try { localStorage.setItem(`dmtable.${k}.${me}`, v) } catch { /* nur Bequemlichkeit */ } }
const shownPath = (p: string) => p.startsWith(TRESOR) ? [t('Tresor'), ...p.slice(TRESOR.length).split('/').filter(Boolean)].join(' › ') : p.split('/').filter(Boolean).join(' › ') || t('Dateien')

/** Daten aus dem Tresor verlassen ihn nur mit ausdrücklicher Zustimmung. */
const leaveVault = (vault: boolean, path: string) => !vault || isEncrypted(path) ? Promise.resolve(true)
  : askConfirm(t('Außerhalb des Tresors speichern'), t('Die Daten stammen aus dem Tresor. Der gewählte Ordner liegt außerhalb des Tresors, dort wird die Tabelle unverschlüsselt gespeichert.'), t('Unverschlüsselt speichern'))

const create = async (path: string, table: Table) => (await api.post<{ path?: string }>('/api/files/save', { path, text: writeTable(table), create: true })).path ?? path
const openFile = openTableFile
const rowsOf = (x: Table) => x.sheets.reduce((n, s) => n + Object.keys(s.cells).length, 0)

export default function SourceDialogs({ request, onClose }: { request: Request; onClose: () => void }) {
  return request.t === 'table' ? <NewTable r={request.r} onClose={onClose} /> : request.t === 'collect' ? <Collect r={request.r} onClose={onClose} /> : <Original l={request.l} from={request.from} onClose={onClose} />
}

/** Ordner und Name einer neuen Tabelle. */
function Target({ folder, setFolder, name, setName, error, onEnter }: { folder: string; setFolder: (f: string) => void; name: string; setName: (n: string) => void; error: string; onEnter: () => void }) {
  const s = useStyles()
  const [picking, setPicking] = useState(false)
  return <>
    <Field label={t('Name')} validationMessage={error || undefined}>
      <Input autoFocus value={name} contentAfter={<Text className={s.muted}>{EXT}</Text>} onChange={(_, d) => setName(d.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onEnter() } }} />
    </Field>
    <Field label={t('Ordner')}>
      <div className={s.target}><Folder20Regular /><span className={s.path} title={shownPath(folder)}>{shownPath(folder)}</span><Button size="small" onClick={() => setPicking(true)}>{t('Ordner wählen')}</Button></div>
    </Field>
    {picking && <FolderPicker title={t('Ordner wählen')} exclude={[]} start={folder} onPick={p => { setFolder(p); setPicking(false) }} onClose={() => setPicking(false)} />}
  </>
}

/** Name belegt: den nächsten freien vorschlagen, statt etwas zu überschreiben. */
const nextName = (name: string) => { const m = /^(.*) \((\d+)\)$/.exec(name); return m ? `${m[1]} (${Number(m[2]) + 1})` : `${name} (2)` }

/** Der Tresor als vorgeschlagener Ort - nicht der bisherige, der bis zur Umstellung nichts aufnimmt */
let vaultTarget = (vault: boolean) => vault

function useTarget(name0: string, vault: boolean) {
  const { me } = useApp()
  const [folder, setFolder] = useState(() => vaultTarget(vault) ? TRESOR : recall(me.id, 'folder'))
  const [name, setName] = useState(() => fileName(name0))
  const [error, setError] = useState('')
  /** Vorhandene Datei gleichen Namens: Sie lässt sich statt einer neuen öffnen. */
  const [taken, setTaken] = useState<string | null>(null)
  const changeName = (n: string) => { setName(n); setError(''); setTaken(null) }
  /** Pfad der angelegten Datei; null: abgebrochen oder Name belegt */
  const save = async (table: Table): Promise<string | null> => {
    const clean = fileName(name.replace(/\.dmtable$/i, ''))
    if (!clean) { setError(t('Der Name fehlt.')); return null }
    const path = join(folder, clean + EXT)
    if (!await leaveVault(vault, path)) return null
    try {
      const saved = await create(path, table)
      // Ein Ziel im Tresor gilt nur für diesen Vorgang, sonst lägen später auch gewöhnliche Tabellen dort
      if (!isEncrypted(path)) remember(me.id, 'folder', folder)
      return saved
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e
      // Vorschlag: der nächste freie Name, nicht nur der nächste in der Reihe
      let next = nextName(clean)
      for (let i = 0; i < 50; i++) {
        try { await api.get('/api/files/info?' + q({ path: join(folder, next + EXT) })) } catch (x) { if (x instanceof ApiError && x.status === 404) break; throw x }
        next = nextName(next)
      }
      setName(next); setTaken(path)
      setError(t('„{name}“ ist in diesem Ordner bereits vorhanden. Du kannst die vorhandene Tabelle öffnen oder eine neue unter dem vorgeschlagenen Namen anlegen.', { name: clean }))
      return null
    }
  }
  return { save, taken, props: { folder, setFolder: (f: string) => { setFolder(f); setError(''); setTaken(null) }, name, setName: changeName, error }, named: !!name.trim() }
}

function NewTable({ r, onClose }: { r: TableRequest; onClose: () => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const target = useTarget(r.name, !!r.vault)
  const [table, setTable] = useState<Table | null>(null)
  const [busy, setBusy] = useState(false)
  const [range, setRange] = useState(r.range ?? { from: '', to: '' })
  const [problem, setProblem] = useState('')
  const day = (x: Partial<typeof range>) => { setRange(old => ({ ...old, ...x })); setProblem('') }
  useEffect(() => {
    // Mit Zeitraum wird erst beim Speichern geladen
    if (r.range) return
    let live = true
    Promise.resolve().then(() => r.build(range)).then(x => { if (live) setTable(x) }).catch(e => { if (live) { fail(e); onClose() } })
    return () => { live = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (busy || !(table || r.range)) return
    if (r.range) {
      if (!range.from || !range.to || range.from > range.to) return setProblem(t('Das Ende liegt vor dem Beginn, oder ein Datum fehlt.'))
      // So weit reicht eine Abfrage des Kalenders
      if (Date.parse(range.to) - Date.parse(range.from) > 3 * 365 * 86_400_000) return setProblem(t('Möglich sind bis zu drei Jahre.'))
    }
    setBusy(true)
    try {
      let x = table
      if (!x) try { x = await r.build(range) } catch (e) { if (e instanceof ApiError) throw e; return setProblem((e as Error).message) }
      const path = await target.save(x)
      if (path) { onClose(); openFile(path) }
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(480)}><DialogBody>
      <DialogTitle>{t('Als Tabelle öffnen')}</DialogTitle>
      <DialogContent className={s.content}>
        <Text>{r.summary ? t('Die aktuellen Werte werden in eine neue Tabelle übernommen.') : t('Die aktuellen Werte werden in eine neue Tabelle übernommen. Jede Zeile führt zurück zum Original.')}</Text>
        {r.range && <Field validationMessage={problem || undefined}><div className={s.days}>
          <Field label={t('Von')}><Input type="date" value={range.from} onChange={(_, d) => day({ from: d.value })} /></Field>
          <Field label={t('Bis')}><Input type="date" value={range.to} onChange={(_, d) => day({ to: d.value })} /></Field>
        </div></Field>}
        <Target {...target.props} onEnter={save} />
        {(busy || (!table && !r.range)) && <Spinner size="tiny" label={t('Daten werden geladen …')} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        {target.taken && <Button onClick={() => { const p = target.taken!; onClose(); openFile(p) }}>{t('Vorhandene öffnen')}</Button>}
        <Button appearance="primary" icon={<Table20Regular />} disabled={busy || !target.named || (r.range ? false : !table || rowsOf(table) === 0)} onClick={save}>{t('Speichern und öffnen')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>
}

/** Überschriften der Sammeltabelle in der eigenen Sprache zuerst; erkannt werden beide. */
const collectTitles = (): CollectTitles => ({
  date: [t('Datum'), 'Datum', 'Date'], partner: [t('Korrespondent'), 'Korrespondent', 'Correspondent'],
  title: [t('Titel'), 'Titel', 'Title'], value: [t('Betrag'), 'Betrag', 'Amount'],
})

/** Gelesenen Text deuten: Betrag, Datum oder Text. */
function readValue(text: string) {
  const day = parseDay(text)
  if (day && /^\D{0,3}[\d.\s/-]+$/.test(text.trim())) return valueCell('date', day)!
  const cents = parseMoney(text.replace(/EUR|€/gi, '').replace(/[−–]/g, '-').trim())
  return cents != null ? valueCell('cents', cents)! : valueCell('text', text.trim()) ?? { v: '' }
}

function Collect({ r, onClose }: { r: CollectRequest; onClose: () => void }) {
  const s = useStyles()
  const { me, fail, notify } = useApp()
  const last = recall(me.id, r.vault ? 'collectvault' : 'collect')
  const [path, setPath] = useState(last)
  const [fresh, setFresh] = useState(!last)
  const [picking, setPicking] = useState(false)
  const [text, setText] = useState(r.text)
  const [busy, setBusy] = useState(false)
  const target = useTarget(t('Beträge aus Dokumenten'), r.vault)
  const value = readValue(text), amount = typeof value.v === 'number'
  const add = (x: Table) => {
    // Der Titel führt zum Dokument, der Betrag zu seiner Stelle darin
    const doc = fixedLink(r.vault ? 'dms-vault' : 'dms', r.doc, r.title, me.id), link: Link = { ...doc, page: r.page, box: r.box }
    const out = appendRow(x, { date: valueCell('date', r.date), partner: valueCell('text', r.partner), title: { ...valueCell('text', r.title) ?? {}, l: doc }, value: { ...value, l: link } }, collectTitles())
    if (Number(/\d+$/.exec(out.key)![0]) >= MAX_ROWS) throw new Error(t('Die Tabelle bietet keinen Platz für weitere Zeilen.'))
    return out
  }
  const save = async () => {
    if (busy || !text.trim()) return
    setBusy(true)
    try {
      let done: string | null = null, key = ''
      if (fresh) {
        const out = add({ format: 'dmtable', version: 1, sheets: [{ id: Math.random().toString(36).slice(2, 10), name: sheetName(t('Beträge')), cells: {} }] })
        done = await target.save(out.table); key = out.key
      } else {
        if (!await leaveVault(r.vault, path)) return
        // Inzwischen anderswo geändert: einmal mit dem neuen Stand wiederholen, die Zeile kommt nur dazu
        for (let round = 0; !done; round++) {
          const info = await api.get<{ item: { etag?: string } }>('/api/files/info?' + q({ path }))
          const file = await fetch('/api/files/download?' + q({ path, inline: true }), { credentials: 'same-origin', cache: 'no-store' })
          if (!file.ok) throw new Error(t('Die Tabelle kann nicht gelesen werden. Du kannst eine andere Tabelle wählen.'))
          const out = add(readTable(await file.text(), nameOf(path)))
          try {
            await api.post('/api/files/save', { path, text: writeTable(out.table), etag: info.item.etag })
            done = path; key = out.key
          } catch (e) { if (round || !(e instanceof ApiError) || e.status !== 409) throw e }
        }
      }
      if (!done) return
      remember(me.id, r.vault ? 'collectvault' : 'collect', done)
      notify(t('In „{name}“ übernommen, Zelle {cell}', { name: nameOf(done).replace(/\.dmtable$/i, ''), cell: key }))
      onClose()
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) { setFresh(true); notify(t('Die zuletzt verwendete Tabelle ist nicht mehr vorhanden. Der Wert kann in eine neue Tabelle übernommen werden.'), undefined, 'warning') }
      else fail(e)
    } finally { setBusy(false) }
  }
  return <><Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(480)}><DialogBody>
      <DialogTitle>{t('In Tabelle übernehmen')}</DialogTitle>
      <DialogContent className={s.content}>
        <Field label={t('Gelesener Wert')} hint={amount ? undefined : t('Der Wert wird als Text übernommen. Nur Zahlen können in der Tabelle summiert werden.')}>
          <Input autoFocus={!fresh} value={text} onChange={(_, d) => setText(d.value)} />
        </Field>
        <div className={s.facts}><Text className={s.muted}>{t('Dokument')}</Text><Text>{r.title}</Text><Text className={s.muted}>{t('Seite')}</Text><Text>{r.page}</Text></div>
        {fresh ? <Target {...target.props} onEnter={save} />
          : <Field label={t('Tabelle')}><div className={s.target}><Table20Regular /><span className={s.path} title={shownPath(path)}>{shownPath(path)}</span></div></Field>}
        <div className={s.target}>
          <Button size="small" icon={<Folder20Regular />} onClick={() => setPicking(true)}>{t('Vorhandene Tabelle wählen')}</Button>
          {!fresh && <Button size="small" icon={<TableAdd20Regular />} onClick={() => setFresh(true)}>{t('Neue Tabelle')}</Button>}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        <Button appearance="primary" disabled={busy || !text.trim() || (fresh && !target.named)} onClick={save}>{t('Übernehmen')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>
    {picking && <PickFileDialog title={t('Vorhandene Tabelle wählen')} accept={[EXT]} start={path ? parentOf(path) : vaultTarget(r.vault) ? TRESOR : ''} onPick={p => { setPath(p); setFresh(false); setPicking(false) }} onClose={() => setPicking(false)} />}
  </>
}

/** Ist das Original noch da und für diesen Benutzer erreichbar? Es entscheidet der Server über die Schnittstelle des Bereichs. */
async function reachable(l: Link): Promise<Doc | boolean> {
  const p = l.id.split('/')
  switch (l.k) {
    case 'dms': case 'dms-vault': { const d = await api.get<Doc>(`/api/dms/docs/${p[0]}` + areaQ(l.k === 'dms-vault')); return d && !d.trashed ? d : false }
    case 'inventory': await api.get(`/api/household/${p[0]}/inventory/items/${p[1]}`); return true
    case 'household': await api.get(`/api/household/${p[0]}/entries/${p[1]}`); return true
    case 'recurring': return (await api.get<{ id: number }[]>(`/api/household/${p[0]}/recurring`)).some(x => x.id === Number(p[1]))
    case 'event': {
      const from = new Date(p[1] + 'T00:00:00'), uri = decodeURIComponent(p[0])
      return (await api.get<CalEvent[]>('/api/pim/events?' + q({ from: from.toISOString(), to: new Date(from.getTime() + 86_400_000).toISOString() }))).some(e => e.uri === uri)
    }
    case 'task': { const uri = decodeURIComponent(p[0]); return (await api.get<Task[]>('/api/pim/tasks')).some(x => x.uri === uri) }
    case 'contact': await api.get(`/api/pim/contacts/${p[0]}/${p[1]}`); return true
  }
  // Übrig sind Bereiche aus Erweiterungen: Sie prüfen selbst, ob es das Original gibt und der Benutzer es sehen darf
  if (!l.k.startsWith('plugin:')) return false
  await loadPlugins()
  const plugin = plugins().find(x => x.info.key === l.k.slice(7))
  if (!plugin || plugin.error) throw new MissingPlugin()
  return plugin.module.linkExists ? await plugin.module.linkExists(l.id) : true
}
class MissingPlugin extends Error {}
const ownOnly = (l: Link) => ['dms', 'dms-vault', 'event', 'task', 'contact'].includes(l.k) || l.k.startsWith('finance') && l.id.startsWith('own/')

function Original({ l, from, onClose }: { l: Link; from?: string; onClose: () => void }) {
  const s = useStyles()
  const { me, fail } = useApp()
  const [doc, setDoc] = useState<Doc | null>(null)
  const [problem, setProblem] = useState('')
  const mark = useRef<HTMLDivElement>(null)
  const vault = l.k === 'dms-vault'
  const jump = () => {
    const hash = linkHash(l)
    onClose()
    if (!hash) return
    if (from) history.replaceState(history.state, '', fileHash(from))
    location.hash = hash
    if (from) setReturn({ path: from, hash, len: history.length })
  }
  useEffect(() => {
    let live = true
    const run = async () => {
      if (!linkHash(l)) return setProblem(t('Diese Version von dmOffice kennt die Herkunft des Werts nicht.'))
      if (foreign(l, me.id) || (ownOnly(l) && !l.user)) return setProblem(t('Das Original gehört einem anderen Benutzer. Nur dieser Benutzer kann es von hier aus öffnen.'))
      if (vault && !await requestTresorOpen()) return onClose()
      try {
        const found = await reachable(l)
        if (!live) return
        if (!found) setProblem(t('Das Original ist nicht mehr vorhanden. Der Wert in der Tabelle bleibt erhalten.'))
        else if (typeof found === 'object' && l.page && l.box) setDoc(found)
        else jump()
      } catch (e) {
        if (!live) return
        if (e instanceof MissingPlugin) setProblem(t('Das Original gehört zu einem Bereich, der zurzeit nicht verfügbar ist. Der Wert in der Tabelle bleibt erhalten.'))
        else if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setProblem(t('Das Original ist nicht mehr vorhanden oder nicht mehr für dich freigegeben. Der Wert in der Tabelle bleibt erhalten.'))
        else { fail(e); onClose() }
      }
    }
    run()
    return () => { live = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (problem) return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(440)}><DialogBody>
      <DialogTitle>{l.name || t('Original öffnen')}</DialogTitle>
      <DialogContent>{problem}</DialogContent>
      <DialogActions><Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button></DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>
  if (!doc || !l.box || !l.page) return null
  const [x0, y0, x1, y1] = [Math.min(l.box[0], l.box[2]), Math.min(l.box[1], l.box[3]), Math.max(l.box[0], l.box[2]), Math.max(l.box[1], l.box[3])]
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={{ maxWidth: 'min(1000px, 96vw)', width: '96vw' }}><DialogBody>
      <DialogTitle>{doc.title}</DialogTitle>
      <DialogContent>
        <div className={s.page}>
          <img src={`/api/dms/docs/${doc.id}/page/${l.page - 1}?` + q({ width: 1600, area: vault ? 'tresor' : undefined, v: doc.path ?? '' })} alt={t('Seite {n}', { n: l.page })}
            onLoad={() => mark.current?.scrollIntoView({ block: 'center' })} />
          <div ref={mark} className={s.mark} style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` }} />
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={jump}>{t('Dokument öffnen')}</Button>
        <Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>
}
