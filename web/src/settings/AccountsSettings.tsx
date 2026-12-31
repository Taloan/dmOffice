import {
  Button, Card, CardHeader, Dropdown, Field, Input, Option, SpinButton, Switch, Text, makeStyles, tokens, Spinner, MessageBar, MessageBarBody, mergeClasses,
  Avatar, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, MenuItem, MenuDivider
} from '@fluentui/react-components'
import { Add20Regular, Copy20Regular, Delete20Regular, Edit20Regular, PlugConnected20Regular, Star20Filled, Star20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, defaultAccount, featureOn, type Folder } from '../api'
import { useApp } from '../App'
import { ContextMenu, askConfirm, useContextMenu } from '../shell/context'
import { lang, locale, t, tError } from '../i18n'
import { RichEditor, RichEditorHandle } from '../shell/RichEditor'
import { copyText } from '../shell/browser'
import { fmtStamp } from '../shell/hooks'
import { MailAccountActive, MailAccountActiveHint, type OffNote } from './MailAccountActive' // [feature:mailaccountoff]
import { RibbonActions, RibbonButton } from '../shell/Ribbon'
import { TableFrame } from '../shell/Table'
import { Box } from '../admin/AdminHeading'

const useStyles = makeStyles({
  grid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  full: { gridColumn: '1 / -1' },
  section: { gridColumn: '1 / -1', fontWeight: 600, marginTop: '8px' },
  sig: { border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, height: '180px', display: 'flex', flexDirection: 'column' },
  cards: { display: 'flex', flexDirection: 'column', gap: '8px' },
  code: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeHero700, fontWeight: 600, letterSpacing: '2px', userSelect: 'all' },
})

interface AccountForm {
  id?: string; name: string; email: string; displayName: string; isDefault?: boolean
  imapHost: string; imapPort: number; imapSecurity: string; imapUser: string; imapPassword?: string; hasImapPassword?: boolean
  auth?: 'Password' | 'Microsoft'; hasOAuth?: boolean; oauthFlow?: string
  smtpHost: string; smtpPort: number; smtpSecurity: string; smtpUser: string; smtpPassword?: string; hasSmtpPassword?: boolean
  signature: string; language: 'de' | 'en'; acceptAnyCertificate: boolean; saveSentCopy: boolean; syncMonths: number; maxCachedMb: number
  trashDays: number; junkDays: number; focusedInbox: boolean; inUnified?: boolean
  storage: 'full' | 'slim'; slimDays: number; slimMb: number
  /** Selbst festgelegte Sonderordner: Art → Ordnerpfad, '' = keiner; fehlt eine Art, erkennt dmOffice den Ordner selbst */
  folderMap?: Record<string, string> | null
  disabled?: boolean; offNotes?: OffNote[] | null // [feature:mailaccountoff]
}

/** Welcher Ordner beim Anbieter Gesendet, Entwürfe, Junk, Papierkorb und Archiv ist - erkannt oder selbst festgelegt. */
function FolderMapEditor({ account, map, onChange }: { account: string; map: Record<string, string>; onChange: (m: Record<string, string>) => void }) {
  const { fail } = useApp()
  const [folders, setFolders] = useState<Folder[] | null>(null)
  const [creating, setCreating] = useState(false)
  // Beim Öffnen gleich einen Abgleich anstoßen: beim Anbieter neu angelegte Ordner erscheinen sonst erst nach dem nächsten
  // vollen Abgleich (alle 10 Minuten). Die Liste kommt sofort aus dem letzten Stand und wird kurz danach neu geladen.
  useEffect(() => {
    let alive = true
    const load = () => api.get<Folder[]>(`/api/mail/${account}/folders`).then(f => { if (alive) setFolders(f) }).catch(() => { if (alive) setFolders(x => x ?? []) })
    load()
    api.post('/api/mail/sync', {}).catch(() => {})
    const timers = [4000, 12000].map(ms => setTimeout(load, ms))
    return () => { alive = false; timers.forEach(clearTimeout) }
  }, [account])
  if (!folders) return <Spinner size="tiny" />
  const kinds: [string, string][] = [['sent', t('Gesendet')], ['drafts', t('Entwürfe')], ['junk', t('Junk-E-Mail')], ['trash', t('Gelöschte Elemente')], ['archive', t('Archiv')]]
  const choices = folders.filter(f => f.selectable && f.special !== 'inbox')
  const label = (path: string) => folders.find(f => f.path === path)?.path.split(folders.find(f => f.path === path)?.delimiter || '/').join(' › ') ?? path
  const createArchive = async () => {
    setCreating(true)
    try {
      const r = await api.post<{ path: string }>(`/api/mail/${account}/folders`, { path: '', newName: t('Archiv') })
      setFolders([...folders, { path: r.path, name: t('Archiv'), delimiter: '/', special: null, selectable: true, unread: 0, total: 0, synced: null }])
      onChange({ ...map, archive: r.path })
    } catch (e) { fail(e) } finally { setCreating(false) }
  }
  return <>
    {kinds.map(([kind, name]) => {
      const set = map[kind]
      // Ohne eigene Festlegung: was dmOffice erkannt hat
      const found = folders.find(f => f.special === kind)
      const auto = found ? t('Automatisch: {folder}', { folder: label(found.path) }) : t('Automatisch (keiner gefunden)')
      const value = set === undefined ? 'auto' : set === '' ? 'none' : 'f:' + set
      return <Field key={kind} label={name}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          <Dropdown style={{ width: '100%', minWidth: 0 }} value={value === 'auto' ? auto : value === 'none' ? t('Keiner') : label(set!)} selectedOptions={[value]}
            onOptionSelect={(_, d) => {
              const v = d.optionValue as string
              const next = { ...map }
              if (v === 'auto') delete next[kind]; else next[kind] = v === 'none' ? '' : v.slice(2)
              onChange(next)
            }}>
            <Option value="auto" text={auto}>{auto}</Option>
            {choices.map(f => <Option key={f.path} value={'f:' + f.path} text={label(f.path)}>{label(f.path)}</Option>)}
            <Option value="none" text={t('Keiner')}>{t('Keiner')}</Option>
          </Dropdown>
          {kind === 'archive' && !found && set === undefined &&
            <Button size="small" disabled={creating} onClick={createArchive}>{t('Ordner „Archiv“ anlegen')}</Button>}
        </div>
      </Field>
    })}
  </>
}

export const cleanupDays = [0, 7, 14, 30, 60, 90, 180, 365]
export const cleanupLabel = (d: number) => d === 0 ? t('Nie') : d === 1 ? t('nach 1 Tag') : t('nach {n} Tagen', { n: d })

function CleanupDrop({ days, onChange }: { days: number; onChange: (d: number) => void }) {
  const list = cleanupDays.includes(days) ? cleanupDays : [...cleanupDays, days].sort((x, y) => x - y)
  return (
    <Dropdown value={cleanupLabel(days)} selectedOptions={[String(days)]} onOptionSelect={(_, d) => onChange(Number(d.optionValue))}>
      {list.map(d => <Option key={d} value={String(d)}>{cleanupLabel(d)}</Option>)}
    </Dropdown>
  )
}

// [feature:mailsigdefault]
/** Signatur neuer Mailkonten, im Formular änderbar. Gleicher Text in DmOffice.Server/Mail/MailSignatures.cs (DefaultHtml). */
const defaultSignature = '<div>---</div><div>created with/erstellt mit <a href="https://dmoffice.de">dmoffice.de</a></div>'
// [/feature:mailsigdefault]

const blank: AccountForm = {
  name: '', email: '', displayName: '', imapHost: '', imapPort: 993, imapSecurity: 'Ssl', imapUser: '', smtpHost: '', smtpPort: 465,
  smtpSecurity: 'Ssl', smtpUser: '', signature: '', language: lang, acceptAnyCertificate: false, saveSentCopy: true, syncMonths: 12, maxCachedMb: 50, trashDays: 30, junkDays: 30, focusedInbox: true,
  storage: 'slim', slimDays: 30, slimMb: 200,
}

// Speichermodus "Schlank": wie lange und wie viel Mail-Inhalt hier bleibt
const slimDayList = [7, 14, 30, 90, 180, 365]
const slimMbList = [50, 100, 200, 500, 1000, 2000]
const mbLabel = (mb: number) => mb >= 1000 ? `${mb / 1000} GB` : `${mb} MB`
const withValue = (list: number[], v: number) => list.includes(v) ? list : [...list, v].sort((x, y) => x - y)

// Bekannte Anbieter: Server aus der Adresse vorschlagen
const providers: Record<string, Partial<AccountForm>> = {
  'gmail.com': { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com', saveSentCopy: false },
  'googlemail.com': { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com', saveSentCopy: false },
  'outlook.com': { imapHost: 'outlook.office365.com', smtpHost: 'smtp.office365.com', smtpPort: 587, smtpSecurity: 'StartTls' },
  'hotmail.com': { imapHost: 'outlook.office365.com', smtpHost: 'smtp.office365.com', smtpPort: 587, smtpSecurity: 'StartTls' },
  'live.de': { imapHost: 'outlook.office365.com', smtpHost: 'smtp.office365.com', smtpPort: 587, smtpSecurity: 'StartTls' },
  'live.com': { imapHost: 'outlook.office365.com', smtpHost: 'smtp.office365.com', smtpPort: 587, smtpSecurity: 'StartTls' },
  'gmx.de': { imapHost: 'imap.gmx.net', smtpHost: 'mail.gmx.net', smtpPort: 587, smtpSecurity: 'StartTls' },
  'gmx.net': { imapHost: 'imap.gmx.net', smtpHost: 'mail.gmx.net', smtpPort: 587, smtpSecurity: 'StartTls' },
  'web.de': { imapHost: 'imap.web.de', smtpHost: 'smtp.web.de', smtpPort: 587, smtpSecurity: 'StartTls' },
  't-online.de': { imapHost: 'secureimap.t-online.de', smtpHost: 'securesmtp.t-online.de' },
  'posteo.de': { imapHost: 'posteo.de', smtpHost: 'posteo.de', smtpPort: 587, smtpSecurity: 'StartTls' },
  'mailbox.org': { imapHost: 'imap.mailbox.org', smtpHost: 'smtp.mailbox.org' },
  'icloud.com': { imapHost: 'imap.mail.me.com', smtpHost: 'smtp.mail.me.com', smtpPort: 587, smtpSecurity: 'StartTls' },
  'yahoo.com': { imapHost: 'imap.mail.yahoo.com', smtpHost: 'smtp.mail.yahoo.com' },
  'ionos.de': { imapHost: 'imap.ionos.de', smtpHost: 'smtp.ionos.de' },
  'strato.de': { imapHost: 'imap.strato.de', smtpHost: 'smtp.strato.de' },
}

// Zeitraum der Synchronisierung: 0 = alles, ab 12 Monaten in Jahren
const period = (m: number) => m === 0 ? t('Alles') : m === 12 ? t('1 Jahr') : m > 12 ? t('{n} Jahre', { n: m / 12 }) : m === 1 ? t('1 Monat') : t('{n} Monate', { n: m })

const security = [['Ssl', 'SSL/TLS'], ['StartTls', 'STARTTLS'], ['None', t('Keine')]]

export function AccountsSettings() {
  const s = useStyles()
  const { fail } = useApp()
  const [accounts, setAccounts] = useState<AccountForm[] | null>(null)
  const [edit, setEdit] = useState<AccountForm | null>(null)
  const [wizard, setWizard] = useState(false)
  // Domains privater Microsoft-Konten - null: auf diesem Server keine Microsoft-Anmeldung (DMOFFICE_MS_CLIENT_ID fehlt)
  const [msDomains, setMsDomains] = useState<string[] | null>(null)
  const load = () => api.get('/api/settings/').then(r => { setAccounts(r.accounts); setMsDomains(r.microsoftDomains ?? null) }).catch(fail)
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Postfach angelegt, geändert oder entfernt: der Mailbereich (bleibt geladen) holt seine Konten neu
  const changed = () => { load(); window.dispatchEvent(new Event('dmoffice:mailaccounts')) }

  const remove = async (a: AccountForm) => {
    if (!await askConfirm(t('Konto entfernen'), t('Konto „{name}“ entfernen? Alle hier gespeicherten Mails und Daten dieses Kontos werden gelöscht. Beim Anbieter bleibt alles unverändert.', { name: a.name }), t('Entfernen'))) return
    try { await api.del(`/api/settings/accounts/${a.id}`); changed() } catch (e) { fail(e) }
  }

  // Standard-Postfach (Kennung „defaultaccount“): Wahl nur bei mehreren Konten
  const choose = featureOn('defaultaccount') && (accounts?.length ?? 0) > 1
  const standard = accounts ? defaultAccount(accounts) : undefined
  const makeDefault = async (a: AccountForm) => {
    try { await api.put(`/api/settings/accounts/${a.id}/default`, {}); changed() } catch (e) { fail(e) }
  }

  // Rechtsklick auf ein Konto (Kennung ctxall): dieselben Aktionen wie die Knöpfe
  const menu = useContextMenu<AccountForm>()
  const ctxall = featureOn('ctxall')
  const offOn = featureOn('mailaccountoff') // [feature:mailaccountoff]

  const rank = (a: AccountForm) => {
    if (choose && a === standard) return 0
    if (offOn && a.disabled) return 2 // [feature:mailaccountoff]
    return 1
  }
  const sortedAccounts = accounts && [...accounts].sort((a, b) => rank(a) - rank(b)
    || (a.name || a.email).localeCompare(b.name || b.email, locale, { sensitivity: 'base' })
    || a.email.localeCompare(b.email, locale, { sensitivity: 'base' }))

  if (edit) return <AccountEditor initial={edit} microsoft={!!msDomains} onDone={() => { setEdit(null); changed() }} />
  if (wizard) return <AccountWizard onManual={f => { setWizard(false); setEdit(f) }} onDone={() => { setWizard(false); changed() }} />
  return (
    <>
      <div className={s.cards}>
        {sortedAccounts?.map(a => (
          <Card key={a.id} size="small" className="dm-card dm-card-own" onContextMenu={ctxall ? e => menu.open(e, a) : undefined}>
            <CardHeader image={<Avatar name={a.name} color="colorful" />}
              // [feature:mailaccountoff]
              header={<Text weight="semibold" style={a.disabled ? { color: tokens.colorNeutralForeground3 } : undefined}>{a.name}{a.disabled ? ' · ' + t('deaktiviert') : ''}</Text>}
              // [feature:mailaccountoff:else]
              // header={<Text weight="semibold">{a.name}</Text>}
              // [/feature:mailaccountoff]
              description={`${a.email} · ${a.syncMonths ? t('{period} synchronisiert', { period: period(a.syncMonths) }) : t('alles synchronisiert')}${a.storage === 'slim' ? ' · ' + t('Slim Mode') : ''}${choose && a === standard ? ' · ' + t('Standard-Postfach') : ''}`}
              action={<div>
                {choose && (a === standard
                  ? <Button appearance="subtle" icon={<Star20Filled color={tokens.colorPaletteMarigoldForeground1} />} aria-label={t('Standard-Postfach')} title={t('Standard-Postfach')} aria-pressed />
                  : <Button appearance="subtle" icon={<Star20Regular />} onClick={() => makeDefault(a)} aria-label={t('Als Standard-Postfach festlegen')} title={t('Als Standard-Postfach festlegen')} />)}
                <Button appearance="subtle" icon={<Edit20Regular />} onClick={() => setEdit(a)} aria-label={t('Konto bearbeiten')} title={t('Konto bearbeiten')} />
                <Button appearance="subtle" icon={<Delete20Regular />} onClick={() => remove(a)} aria-label={t('Konto entfernen')} title={t('Konto entfernen')} />
              </div>} />
            {/* [feature:mailaccountoff] */}
            {offOn && a.id && <MailAccountActive id={a.id} disabled={!!a.disabled} notes={a.offNotes} onChanged={changed} />}
            {/* [/feature:mailaccountoff] */}
          </Card>
        ))}
      </div>
      {menu.ctx && <ContextMenu at={menu.ctx.at} onClose={menu.close}>
        <MenuItem icon={<Edit20Regular />} onClick={() => setEdit(menu.ctx!.data)}>{t('Konto bearbeiten')}</MenuItem>
        {choose && <MenuItem icon={<Star20Regular />} disabled={menu.ctx.data === standard} onClick={() => makeDefault(menu.ctx!.data)}>{t('Als Standard-Postfach festlegen')}</MenuItem>}
        <MenuDivider />
        <MenuItem icon={<Delete20Regular />} onClick={() => remove(menu.ctx!.data)}>{t('Konto entfernen')}</MenuItem>
      </ContextMenu>}
      {offOn && (accounts?.length ?? 0) > 0 && <MailAccountActiveHint />} {/* [feature:mailaccountoff] */}
      {choose && <Text size={200}>{t('Das Standard-Postfach öffnet sich beim Start des Mailbereichs. Neue E-Mails ohne gewählten Ordner verschickt dmOffice über dieses Konto.')}</Text>}
      <RibbonActions><RibbonButton primary icon={<Add20Regular />} label={t('Konto hinzufügen')} onClick={() => setWizard(true)} /></RibbonActions>
    </>
  )
}

interface Discovered {
  source: string; imapHost: string; imapPort: number; imapSecurity: string
  smtpHost: string; smtpPort: number; smtpSecurity: string; userName: string; saveSentCopy: boolean
}

const secLabel = (v: string) => security.find(x => x[0] === v)?.[1] ?? v

/**
 * Anmeldung bei Microsoft per Geraetecode: Code anzeigen, der Benutzer bestaetigt auf microsoft.com/devicelogin,
 * hier wird gewartet. onDone bekommt die Kennung der Anmeldung - das Token dazu bleibt auf dem Server.
 */
export function MicrosoftSignIn({ onDone, onCancel, startUrl = '/api/settings/accounts/microsoft/start' }: { onDone: (flow: string) => void; onCancel: () => void; startUrl?: string }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [start, setStart] = useState<{ flow: string; userCode: string; verificationUri: string; interval: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    let stop = false
    let timer: number | undefined
    setStart(null); setError(null)
    api.post(startUrl).then(r => {
      if (stop) return
      setStart(r)
      const poll = async () => {
        if (stop) return
        try {
          const { status } = await api.post('/api/settings/accounts/microsoft/poll', { flow: r.flow })
          if (stop) return
          if (status === 'ok') { done.current(r.flow); return }
          if (status === 'pending') { timer = window.setTimeout(poll, r.interval * 1000); return }
          setError(status === 'expired' ? t('Der Code ist abgelaufen.') : status === 'denied' ? t('Die Anmeldung wurde abgelehnt.') : tError(status))
        } catch {
          // Kurzer Netzfehler: weiter warten
          if (!stop) timer = window.setTimeout(poll, r.interval * 2000)
        }
      }
      timer = window.setTimeout(poll, r.interval * 1000)
    }).catch(e => { if (!stop) { fail(e); onCancel() } })
    return () => { stop = true; window.clearTimeout(timer) }
  }, [round]) // eslint-disable-line react-hooks/exhaustive-deps

  // copyText: geht auch ohne HTTPS (Server im eigenen Netz unter http://…)
  const copy = async () => { if (start && await copyText(start.userCode)) notify(t('Code kopiert')) }
  return (
    <MessageBar className={s.full} intent={error ? 'warning' : 'info'} layout="multiline">
      <MessageBarBody>
        {error ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
            <Text>{error}</Text>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button size="small" onClick={() => setRound(x => x + 1)}>{t('Neuen Code holen')}</Button>
              <Button size="small" onClick={onCancel}>{t('Abbrechen')}</Button>
            </div>
          </div>
        ) : !start ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Spinner size="tiny" /><Text>{t('Verbinde mit Microsoft …')}</Text></div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
            <Text>{t('Unter {url} diesen Code eingeben, dann mit dem Microsoft-Konto anmelden und den Zugriff erlauben.', { url: start.verificationUri })}</Text>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span className={s.code}>{start.userCode}</span>
              <Button appearance="subtle" icon={<Copy20Regular />} title={t('Code kopieren')} aria-label={t('Code kopieren')} onClick={copy} />
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button appearance="primary" size="small" as="a" href={start.verificationUri} target="_blank" rel="noopener noreferrer" onClick={copy}>
                {t('Microsoft-Anmeldung öffnen')}
              </Button>
              <Button size="small" onClick={onCancel}>{t('Abbrechen')}</Button>
              <Spinner size="tiny" /><Text size={200}>{t('Warte auf die Bestätigung …')}</Text>
            </div>
          </div>
        )}
      </MessageBarBody>
    </MessageBar>
  )
}

interface GraphLinkState {
  collection: number; name: string; kind: 'calendar' | 'contacts' | 'tasks'; lastSync: string | null; lastError: string | null
  pending: number; failing: number; conflicts: string[]
}
interface GraphState {
  connected: boolean; calendars: boolean; contacts: boolean; tasks: boolean; links: GraphLinkState[]
  mail: { lastSync: string | null; lastError: string | null }
}

/**
 * Kalender, Kontakte und Aufgaben eines Microsoft-Kontos abgleichen (Microsoft Graph, in beide Richtungen).
 * Eigene Anmeldung mit eigenem Token - die Mail-Anmeldung bleibt davon unberuehrt.
 */
function GraphConnect({ accountId, frame }: { accountId: string; frame: (title: string, body: ReactNode) => ReactNode }) {
  const { fail, notify } = useApp()
  const [state, setState] = useState<GraphState | null>(null)
  const [signIn, setSignIn] = useState(false)
  const url = `/api/settings/accounts/${accountId}/graph`
  const load = () => api.get(url).then(setState).catch(fail)
  useEffect(() => { load() }, [accountId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Sammlungen angelegt, abgeglichen oder entfernt: Kalender, Kontakte und Aufgaben (bleiben geladen) holen ihre Listen neu
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!state) return
    const now = state.links.map(l => `${l.collection}:${l.lastSync ?? ''}`).join('|')
    if (seen.current !== null && seen.current !== now) window.dispatchEvent(new Event('dmoffice:pim-collections'))
    seen.current = now
  }, [state])
  // Stand nachladen: alle 3 s, solange ein Abgleich angestossen ist, ein Bereich noch eingerichtet wird oder etwas wartet;
  // sonst alle 15 s
  const busyUntil = useRef(0)
  const busy = !!state && (Date.now() < busyUntil.current || state.links.some(l => l.pending > 0)
    || (state.calendars && !state.links.some(l => l.kind === 'calendar')) || (state.contacts && !state.links.some(l => l.kind === 'contacts'))
    || (state.tasks && !state.links.some(l => l.kind === 'tasks')))
  useEffect(() => {
    if (!state?.connected) return
    const timer = window.setTimeout(load, busy ? 3000 : 15000)
    return () => window.clearTimeout(timer)
  }, [state, busy]) // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async (flow: string) => {
    setSignIn(false)
    try { await api.post(`${url}/connect`, { flow }); await load() } catch (e) { fail(e) }
  }
  const toggle = async (area: 'calendars' | 'contacts' | 'tasks', on: boolean) => {
    if (!on && !await askConfirm('', t('Abschalten? Die Kopie in dmOffice wird entfernt, bei Microsoft bleibt alles.'))) return
    try { await api.put(url, { [area]: on }); busyUntil.current = Date.now() + 120000; await load(); if (on) notify(t('Eingeschaltet'), t('Der erste Abgleich läuft gleich.')) } catch (e) { fail(e) }
  }
  const disconnect = async () => {
    if (!await askConfirm('', t('Verbindung trennen? Die Kopien in dmOffice werden entfernt, bei Microsoft bleibt alles.'))) return
    try { await api.del(url); await load() } catch (e) { fail(e) }
  }
  const sync = async () => {
    try { await api.post(`${url}/sync`); busyUntil.current = Date.now() + 120000; notify(t('Abgleich angestoßen')); await load() } catch (e) { fail(e) }
  }

  if (!state) return null
  const kindLabel = (k: GraphLinkState['kind']) => k === 'calendar' ? t('Kalender') : k === 'contacts' ? t('Kontakte') : t('Aufgaben')
  // Eigener Abschnitt des Kontoeditors (frame), erst wenn der Stand geladen ist - kein leerer Kasten
  return frame(t('Kalender, Kontakte und Aufgaben'), (
    <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {!state.connected ? <>
        <Text>{t('Termine, Kontakte und To-Do-Listen dieses Microsoft-Kontos in dmOffice abgleichen – Änderungen gehen in beide Richtungen. Mail-Kategorien gehen danach ebenfalls über diese Verbindung.')}</Text>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Microsoft fragt bei der Anmeldung nach Lese- und Schreibzugriff auf Kalender, Kontakte, Aufgaben und Mails – auf die Mails nur, um Kategorien zu setzen und zu lesen.')}</Text>
        {signIn
          ? <MicrosoftSignIn startUrl={`${url}/start`} onDone={connect} onCancel={() => setSignIn(false)} />
          : <div><Button size="small" icon={<PlugConnected20Regular />} onClick={() => setSignIn(true)}>{t('Verbinden')}</Button></div>}
      </> : <>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <Switch label={t('Kalender')} checked={state.calendars} onChange={(_, d) => toggle('calendars', d.checked)} />
          <Switch label={t('Kontakte')} checked={state.contacts} onChange={(_, d) => toggle('contacts', d.checked)} />
          <Switch label={t('Aufgaben')} checked={state.tasks} onChange={(_, d) => toggle('tasks', d.checked)} />
        </div>
        {/* Stand als Tabelle: je Sammlung eine Zeile, Fehler rot, Konflikte darunter */}
        <TableFrame>
        <Table size="small">
          <TableHeader><TableRow>
            <TableHeaderCell style={{ width: 120 }}>{t('Bereich')}</TableHeaderCell>
            <TableHeaderCell>{t('Name')}</TableHeaderCell>
            <TableHeaderCell>{t('Stand')}</TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>{t('Mail')}</TableCell>
              <TableCell>{t('Mail-Kategorien')}</TableCell>
              <TableCell>{state.mail.lastError
                ? <span style={{ color: tokens.colorPaletteRedForeground1 }}>{tError(state.mail.lastError)}</span>
                : state.mail.lastSync ? t('zuletzt abgeglichen: {when}', { when: fmtStamp(state.mail.lastSync) }) : t('noch nicht abgeglichen')}</TableCell>
            </TableRow>
            {/* Eingeschaltet, aber noch keine Sammlung: der erste Abgleich laeuft noch (oder Microsoft liefert dafuer nichts) */}
            {(['calendar', 'contacts', 'tasks'] as const).filter(k => state[k === 'calendar' ? 'calendars' : k] && !state.links.some(l => l.kind === k)).map(k =>
              <TableRow key={k}><TableCell>{kindLabel(k)}</TableCell><TableCell>–</TableCell><TableCell>{t('wird eingerichtet …')}</TableCell></TableRow>)}
            {state.links.map(l => (
              <TableRow key={l.collection}>
                <TableCell>{kindLabel(l.kind)}</TableCell>
                <TableCell>{l.name}</TableCell>
                <TableCell>
                  {l.lastError
                    ? <span style={{ color: tokens.colorPaletteRedForeground1 }}>{tError(l.lastError)}</span>
                    : l.lastSync ? t('zuletzt abgeglichen: {when}', { when: fmtStamp(l.lastSync) }) : t('noch nicht abgeglichen')}
                  {l.pending > 0 && <> · {t('{n} Änderungen warten', { n: l.pending })}</>}
                  {l.conflicts.slice(0, 3).map((c, i) => <div key={i} style={{ color: tokens.colorNeutralForeground3 }}>{tError(c)}</div>)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </TableFrame>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button size="small" onClick={sync}>{t('Jetzt abgleichen')}</Button>
          {signIn
            ? <MicrosoftSignIn startUrl={`${url}/start`} onDone={connect} onCancel={() => setSignIn(false)} />
            : <Button size="small" onClick={() => setSignIn(true)}>{t('Neu verbinden')}</Button>}
          <Button size="small" onClick={disconnect}>{t('Trennen')}</Button>
        </div>
      </>}
    </div>
  ))
}

/** Wie der gefundene Anbieter anmeldet - liefert /accounts/discover mit. */
type DiscoverAuth = 'password' | 'app-password' | 'microsoft'

// Anbieter mit App-Passwort, fuer den Hinweis am Passwortfeld
const appPasswordProvider = (imapHost: string) =>
  imapHost.endsWith('gmail.com') ? 'Google' : imapHost.endsWith('me.com') ? 'Apple (iCloud)' : imapHost.endsWith('yahoo.com') ? 'Yahoo' : t('Der Anbieter')

/**
 * Konto hinzufuegen wie in Thunderbird, in zwei Schritten: erst nur die Adresse, dann je nach Anbieter
 * Passwort, App-Passwort oder Anmeldung bei Microsoft. Nichts gefunden: gleich ins Formular.
 */
function AccountWizard({ onManual, onDone }: { onManual: (f: AccountForm) => void; onDone: () => void }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [step, setStep] = useState<'idle' | 'search' | 'microsoft' | 'test' | 'save'>('idle')
  // Ergebnis der Suche - solange null, ist Schritt 1 (Adresse) zu sehen
  const [found, setFound] = useState<{ settings: Discovered; auth: DiscoverAuth } | null>(null)
  const [test, setTest] = useState<Record<string, string> | null>(null)
  const microsoft = found?.auth === 'microsoft'

  const form = (d: Discovered | null, flow?: string): AccountForm => ({
    ...blank, email: email.trim(), name: email.trim(), displayName, imapUser: d?.userName ?? email.trim(),
    ...(featureOn('mailsigdefault') ? { signature: defaultSignature } : {}), // [feature:mailsigdefault]
    ...(microsoft ? { auth: 'Microsoft' as const, oauthFlow: flow } : { imapPassword: password }),
    ...(d ? {
      imapHost: d.imapHost, imapPort: d.imapPort, imapSecurity: d.imapSecurity,
      smtpHost: d.smtpHost, smtpPort: d.smtpPort, smtpSecurity: d.smtpSecurity, saveSentCopy: d.saveSentCopy,
    } : {}),
  })

  // Schritt 1 -> 2
  const next = async () => {
    setTest(null)
    try {
      setStep('search')
      const r = await api.post('/api/settings/accounts/discover', { email: email.trim() })
      setStep('idle')
      if (!r.found) {
        notify(t('Keine Einstellungen gefunden'), t('Für diese Adresse ließen sich keine Einstellungen finden. Bitte manuell eingeben.'))
        onManual(form(null))
        return
      }
      setFound({ settings: r.settings, auth: r.auth ?? 'password' })
    } catch (e) { fail(e); setStep('idle') }
  }

  const finish = async (flow?: string) => {
    if (!found) return
    try {
      setStep('test')
      const res = await api.post('/api/settings/accounts/test', form(found.settings, flow))
      setTest(res)
      if (res.imap !== 'ok' || res.smtp !== 'ok') { setStep('idle'); return }
      // Erst im Formular Speichermodus und Aufbewahrungsfristen bestaetigen - gespeichert (und synchronisiert) wird dort
      setStep('idle')
      onManual(form(found.settings, flow))
    } catch (e) { fail(e); setStep('idle') }
  }

  const busy = step !== 'idle'
  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
  const source = (x: string) => ({ known: t('bekannter Anbieter'), ispdb: t('Thunderbird-Datenbank'), autoconfig: t('Angaben des Anbieters'), mx: t('Mailserver der Domain'), guess: t('ausprobiert') } as Record<string, string>)[x] ?? x
  const progress = busy && step !== 'microsoft' && (
    <div className={s.full} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Spinner size="tiny" />
      <Text>{step === 'search' ? t('Suche Einstellungen …') : t('Prüfe die Anmeldung …')}</Text>
    </div>
  )

  if (!found) return (
    <Box title={t('Konto hinzufügen')}>
      <Text>{t('Server, Ports und die Art der Anmeldung ermittelt dmOffice anhand der E-Mail-Adresse.')}</Text>
      <form className={s.grid} onSubmit={e => { e.preventDefault(); if (validEmail && !busy) next() }}>
        <Field label={t('E-Mail-Adresse')} className={s.full}>
          <Input type="email" value={email} onChange={(_, d) => setEmail(d.value)} autoFocus autoComplete="email" />
        </Field>
        {progress}
        <div className={s.full} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button appearance="primary" type="submit" disabled={!validEmail || busy}>{t('Weiter')}</Button>
          <Button disabled={busy} onClick={() => onManual(form(null))}>{t('Manuell einrichten')}</Button>
          <Button disabled={busy} onClick={onDone}>{t('Abbrechen')}</Button>
        </div>
      </form>
    </Box>
  )

  const d = found.settings
  return (
    <Box title={t('Konto hinzufügen')}>
      <Text weight="semibold">{email.trim()}</Text>
      <MessageBar intent="info">
        <MessageBarBody>
          {t('Gefunden ({source})', { source: source(d.source) })}: IMAP {d.imapHost}:{d.imapPort} ({secLabel(d.imapSecurity)}) · SMTP {d.smtpHost}:{d.smtpPort} ({secLabel(d.smtpSecurity)})
        </MessageBarBody>
      </MessageBar>
      <form className={s.grid} onSubmit={e => {
        e.preventDefault()
        if (busy) return
        if (microsoft) setStep('microsoft')   // weiter in finish, sobald Microsoft bestaetigt
        else if (password) finish()
      }}>
        {microsoft ? (
          <Text className={s.full}>{t('Outlook.com, Hotmail und Live erlauben keine Anmeldung mit Passwort mehr – dmOffice meldet sich dafür bei Microsoft an.')}</Text>
        ) : (
          <Field label={found.auth === 'app-password' ? t('App-Passwort des Anbieters') : t('Passwort')}
            hint={found.auth === 'app-password' ? t('{provider} verlangt hier ein App-Passwort, nicht das normale Passwort – zu erstellen in den Sicherheitseinstellungen des Kontos.', { provider: appPasswordProvider(d.imapHost) }) : undefined}>
            <Input type="password" value={password} onChange={(_, v) => { setPassword(v.value); setTest(null) }} autoFocus autoComplete="new-password" />
          </Field>
        )}
        <Field label={t('Absendername')} hint={t('so sehen Empfänger dich, z. B. „Max Muster“')}>
          <Input value={displayName} onChange={(_, v) => setDisplayName(v.value)} />
        </Field>

        {step === 'microsoft' && <MicrosoftSignIn onDone={flow => finish(flow)} onCancel={() => setStep('idle')} />}
        {progress}
        {test && (test.imap !== 'ok' || test.smtp !== 'ok') && !busy && (
          <MessageBar className={s.full} intent="error">
            <MessageBarBody>
              IMAP: {test.imap === 'ok' ? t('verbunden') : tError(test.imap)} · SMTP: {test.smtp === 'ok' ? t('verbunden') : tError(test.smtp)}
              <br />{microsoft ? t('Bei Microsoft neu anmelden oder die Einstellungen manuell anpassen.') : t('Passwort prüfen oder die Einstellungen manuell anpassen.')}
            </MessageBarBody>
          </MessageBar>
        )}

        <div className={s.full} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button appearance="primary" type="submit" disabled={busy || (!microsoft && !password)}>{microsoft ? t('Mit Microsoft anmelden') : t('Weiter')}</Button>
          <Button disabled={busy} onClick={() => { setFound(null); setTest(null); setPassword('') }}>{t('Zurück')}</Button>
          <Button disabled={busy} onClick={() => onManual(form(d))}>{t('Manuell einrichten')}</Button>
          <Button disabled={busy} onClick={onDone}>{t('Abbrechen')}</Button>
        </div>
      </form>
    </Box>
  )
}

function AccountEditor({ initial, microsoft, onDone }: { initial: AccountForm; microsoft: boolean; onDone: () => void }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [a, setA] = useState<AccountForm>(initial.id ? { ...initial, imapPassword: '', smtpPassword: '' } : { ...initial })
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<Record<string, string> | null>(null)
  const [signIn, setSignIn] = useState(false)
  const sig = useRef<RichEditorHandle>(null)
  const isMs = a.auth === 'Microsoft'
  const managed = false
  const set =(p: Partial<AccountForm>) => setA(x => ({ ...x, ...p }))

  const onEmail = (email: string) => {
    const domain = email.split('@')[1]?.toLowerCase()
    const p = domain ? providers[domain] : undefined
    set({
      email, imapUser: a.imapUser && a.imapUser !== a.email ? a.imapUser : email,
      ...(p && !initial.id ? { imapPort: 993, imapSecurity: 'Ssl', smtpPort: 465, smtpSecurity: 'Ssl', ...p } : {}),
      ...(!initial.id && !p && domain && !a.imapHost ? { imapHost: `imap.${domain}`, smtpHost: `smtp.${domain}` } : {}),
    })
  }

  const body = () => ({ ...a, signature: sig.current?.html() ?? a.signature })

  const save = async () => {
    try {
      if (a.id) await api.put(`/api/settings/accounts/${a.id}`, body())
      else await api.post('/api/settings/accounts', body())
      notify(t('Gespeichert'), a.id ? undefined : t('Der erste Sync läuft – je nach Postfach einige Minuten.'))
      onDone()
    } catch (e) { fail(e) }
  }
  const check = async () => {
    setTesting(true)
    setTest(null)
    try { setTest(await api.post('/api/settings/accounts/test', body())) } catch (e) { fail(e) } finally { setTesting(false) }
  }

  const secDrop = (value: string, onChange: (v: string) => void) => (
    <Dropdown style={{ minWidth: 0, width: '100%' }} disabled={managed} value={security.find(x => x[0] === value)?.[1]} selectedOptions={[value]} onOptionSelect={(_, d) => onChange(d.optionValue!)}>
      {security.map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}
    </Dropdown>
  )

  // [feature:boxdepth]
  const boxed = featureOn('boxdepth')
  // [feature:boxdepth:else]
  // const boxed = false
  // [/feature:boxdepth]
  // Ein Abschnitt des Formulars: als Kasten mit Kopfstreifen, ohne die Kennung boxdepth als Zwischenüberschrift
  const part = (title: string | null, children: ReactNode) => boxed
    ? <div className={mergeClasses('dm-card dm-card-section', s.full)}>
      <Text weight="semibold" className="dm-card-title">{title ?? (a.id ? t('Konto bearbeiten') : t('Konto hinzufügen'))}</Text>
      <div className={s.grid}>{children}</div>
    </div>
    : <>{title && <Text className={s.section}>{title}</Text>}{children}</>

  return (
    <>
      {!boxed && <Text size={400} weight="semibold">{a.id ? t('Konto bearbeiten') : t('Konto hinzufügen')}</Text>}
      <form className={s.grid} onSubmit={e => { e.preventDefault(); save() }}>
        {part(null, <>
        <Field label={t('E-Mail-Adresse')}><Input type="email" disabled={managed} value={a.email} onChange={(_, d) => onEmail(d.value)} autoFocus /></Field>
        <Field label={t('Absendername')}><Input value={a.displayName} onChange={(_, d) => set({ displayName: d.value })} /></Field>
        <Field label={t('Kontoname (in der Ordnerliste)')} className={s.full}><Input value={a.name} placeholder={a.email} onChange={(_, d) => set({ name: d.value })} /></Field>
        </>)}

        {part(t('Posteingang (IMAP)'), <>
        <Field label={t('Server')}><Input disabled={managed} value={a.imapHost} onChange={(_, d) => set({ imapHost: d.value })} /></Field>
        <div style={{ display: 'flex', gap: 8 }}>
          <Field label={t('Port')} style={{ width: 100 }}><Input type="number" style={{ width: '100%', minWidth: 0 }} input={{ style: { width: '100%', minWidth: 0 } }} disabled={managed} value={String(a.imapPort)} onChange={(_, d) => set({ imapPort: Number(d.value) })} /></Field>
          <Field label={t('Verschlüsselung')} style={{ flex: 1, minWidth: 0 }}>{secDrop(a.imapSecurity, v => set({ imapSecurity: v, imapPort: v === 'Ssl' ? 993 : 143 }))}</Field>
        </div>
        <Field label={t('login|Benutzer')}><Input disabled={managed} value={a.imapUser} onChange={(_, d) => set({ imapUser: d.value })} /></Field>
        {(microsoft || isMs) && !managed && (
          <Field label={t('Anmeldung')}>
            <Dropdown value={isMs ? t('Microsoft-Konto (OAuth2)') : t('Passwort')} selectedOptions={[a.auth ?? 'Password']}
              onOptionSelect={(_, d) => { set({ auth: d.optionValue as AccountForm['auth'] }); setSignIn(false); setTest(null) }}>
              <Option value="Password">{t('Passwort')}</Option>
              <Option value="Microsoft">{t('Microsoft-Konto (OAuth2)')}</Option>
            </Dropdown>
          </Field>
        )}
        {isMs ? (
          <div className={s.full} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Text>{a.oauthFlow ? t('Neu bei Microsoft angemeldet – zum Übernehmen speichern.') : a.hasOAuth ? t('Bei Microsoft angemeldet.') : t('Noch nicht bei Microsoft angemeldet.')}</Text>
            {microsoft && !signIn && <Button size="small" onClick={() => setSignIn(true)}>{a.hasOAuth || a.oauthFlow ? t('Neu anmelden') : t('Mit Microsoft anmelden')}</Button>}
            {signIn && <MicrosoftSignIn onDone={flow => { set({ oauthFlow: flow }); setSignIn(false); setTest(null) }} onCancel={() => setSignIn(false)} />}
          </div>
        ) : managed ? (
          <Text size={200} style={{ color: tokens.colorNeutralForeground3, alignSelf: 'end' }}>{t('Dieses Postfach verwaltet der Admin: Adresse, Server und Zugang ändern sich nur über die Verwaltung.')}</Text>
        ) : (
          <Field label={t('Passwort')} hint={a.hasImapPassword ? t('leer lassen: bleibt') : undefined}>
            <Input type="password" value={a.imapPassword} onChange={(_, d) => set({ imapPassword: d.value })} autoComplete="new-password" />
          </Field>
        )}
        </>)}

        {part(t('Postausgang (SMTP)'), <>
        <Field label={t('Server')}><Input disabled={managed} value={a.smtpHost} onChange={(_, d) => set({ smtpHost: d.value })} /></Field>
        <div style={{ display: 'flex', gap: 8 }}>
          <Field label={t('Port')} style={{ width: 100 }}><Input type="number" style={{ width: '100%', minWidth: 0 }} input={{ style: { width: '100%', minWidth: 0 } }} disabled={managed} value={String(a.smtpPort)} onChange={(_, d) => set({ smtpPort: Number(d.value) })} /></Field>
          <Field label={t('Verschlüsselung')} style={{ flex: 1, minWidth: 0 }}>{secDrop(a.smtpSecurity, v => set({ smtpSecurity: v, smtpPort: v === 'Ssl' ? 465 : 587 }))}</Field>
        </div>
        <Field label={t('login|Benutzer')} hint={t('leer: wie IMAP')}><Input disabled={managed} value={a.smtpUser} onChange={(_, d) => set({ smtpUser: d.value })} /></Field>
        {!isMs && !managed && <Field label={t('Passwort')} hint={t('leer: wie IMAP')}><Input type="password" value={a.smtpPassword} onChange={(_, d) => set({ smtpPassword: d.value })} autoComplete="new-password" /></Field>}
        </>)}

        {isMs && microsoft && a.id && initial.hasOAuth && <GraphConnect accountId={a.id} frame={part} />}

        {part(t('Synchronisieren'), <>
        {/* Feste Zeilen: was je nach Speichermodus erscheint, hat eine eigene Zelle - so rutscht nichts nach */}
        <Field label={t('Zeitraum')} hint={t('was hier offline liegt und durchsucht wird')}>
          <Dropdown value={period(a.syncMonths)}
            selectedOptions={[String(a.syncMonths)]} onOptionSelect={(_, d) => set({ syncMonths: Number(d.optionValue) })}>
            {[1, 3, 6, 12, 24, 60, 0].map(m => <Option key={m} value={String(m)}>{period(m)}</Option>)}
          </Dropdown>
        </Field>
        <Field label={t('Mails bis zu dieser Größe vollständig speichern (MB)')} hint={t('samt Anhängen; größere werden beim Öffnen geholt')}>
          <SpinButton value={a.maxCachedMb} min={1} max={500} onChange={(_, d) => set({ maxCachedMb: d.value ?? Number(d.displayValue) ?? 50 })} />
        </Field>
        <Field label={t('Speichermodus')} hint={a.storage === 'slim'
          ? t('Kopfdaten, Vorschau und die jüngsten Mails liegen hier, ältere holt dmOffice beim Öffnen vom Anbieter. Ältere Mails öffnen sich dadurch etwas langsamer, dafür wird viel Platz gespart. Suche, Regeln, Spamfilter und Prio-Posteingang arbeiten weiter.')
          : t('Alle Mails im Zeitraum liegen samt Anhängen hier und öffnen sich sofort – braucht am meisten Platz.')}>
          <Dropdown value={a.storage === 'slim' ? t('Slim Mode') : t('Vollständig')} selectedOptions={[a.storage ?? 'full']}
            onOptionSelect={(_, d) => set({ storage: d.optionValue as 'full' | 'slim' })}>
            <Option value="full">{t('Vollständig')}</Option>
            <Option value="slim">{t('Slim Mode')}</Option>
          </Dropdown>
        </Field>
        {a.storage === 'slim' ? (
          // Schmale Spalte (Handy): untereinander statt nebeneinander; die Auswahl ist sonst mindestens 250 px breit
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Field label={t('Inhalte behalten')} hint={t('vollständig in dmOffice: Mails, die in dieser Zeit kamen oder geöffnet wurden')} style={{ flex: '1 1 180px', minWidth: 0 }}>
              <Dropdown style={{ minWidth: 0, width: '100%' }} value={t('{n} Tage', { n: a.slimDays })} selectedOptions={[String(a.slimDays)]} onOptionSelect={(_, d) => set({ slimDays: Number(d.optionValue) })}>
                {withValue(slimDayList, a.slimDays).map(d => <Option key={d} value={String(d)} text={t('{n} Tage', { n: d })}>{t('{n} Tage', { n: d })}</Option>)}
              </Dropdown>
            </Field>
            <Field label={t('höchstens')} hint={t('zusammen; wird es mehr, weichen die ältesten Inhalte zuerst – beim Anbieter bleibt alles')} style={{ flex: '1 1 180px', minWidth: 0 }}>
              <Dropdown style={{ minWidth: 0, width: '100%' }} value={mbLabel(a.slimMb)} selectedOptions={[String(a.slimMb)]} onOptionSelect={(_, d) => set({ slimMb: Number(d.optionValue) })}>
                {withValue(slimMbList, a.slimMb).map(m => <Option key={m} value={String(m)} text={mbLabel(m)}>{mbLabel(m)}</Option>)}
              </Dropdown>
            </Field>
          </div>
        ) : <div />}

        <Field label={t('Gelöschte Elemente automatisch leeren')} hint={t('nach Datum der Mail, endgültig')}>
          <CleanupDrop days={a.trashDays ?? 0} onChange={v => set({ trashDays: v })} />
        </Field>
        <Field label={t('Junk-E-Mail automatisch leeren')} hint={t('nach Datum der Mail, endgültig')}>
          <CleanupDrop days={a.junkDays ?? 0} onChange={v => set({ junkDays: v })} />
        </Field>
        <Field label={t('Sprache der Mails')} hint={t('Antworten und Weiterleitungen: AW/Re, WG/Fwd, Zitatkopf und Rechtschreibprüfung')}>
          <Dropdown value={a.language === 'en' ? 'English' : 'Deutsch'} selectedOptions={[a.language ?? 'de']} onOptionSelect={(_, d) => set({ language: d.optionValue as 'de' | 'en' })}>
            <Option value="de">Deutsch</Option>
            <Option value="en">English</Option>
          </Dropdown>
        </Field>
        <div />
        <Switch className={s.full} label={t('Gesendetes im Ordner „Gesendet“ ablegen (bei Gmail aus)')} checked={a.saveSentCopy} onChange={(_, d) => set({ saveSentCopy: d.checked })} />
        {featureOn('unifiedpick') && <Switch className={s.full} label={t('In „Alle Posteingänge“ zeigen')}
          checked={a.inUnified !== false} onChange={(_, d) => set({ inUnified: d.checked })} />}
        <Switch className={s.full} label={t('Selbstsignierte Zertifikate annehmen')} checked={a.acceptAnyCertificate} onChange={(_, d) => set({ acceptAnyCertificate: d.checked })} />

        </>)}

        {initial.id && part(t('Ordner'), <>
          <Text size={200} className={s.full} style={{ color: tokens.colorNeutralForeground3 }}>
            {t('Welcher Ordner beim Anbieter wofür verwendet wird, wenn die automatische Zuordnung nicht passt oder ein Ordner fehlt.')}</Text>
          <FolderMapEditor account={initial.id} map={a.folderMap ?? {}} onChange={m => set({ folderMap: m })} />
        </>)}


        {part(t('Signatur'), <div className={mergeClasses(s.full, s.sig)}><RichEditor ref={sig} initial={a.signature} minimal /></div>)}

        {test && (
          <MessageBar intent={test.imap === 'ok' && test.smtp === 'ok' ? 'success' : 'error'} className={s.full}>
            <MessageBarBody>IMAP: {test.imap === 'ok' ? t('verbunden') : tError(test.imap)} · SMTP: {test.smtp === 'ok' ? t('verbunden') : tError(test.smtp)}</MessageBarBody>
          </MessageBar>
        )}
        <div className={s.full} style={{ display: 'flex', gap: 8 }}>
          <Button appearance="primary" type="submit">{t('Speichern')}</Button>
          <Button icon={testing ? <Spinner size="tiny" /> : <PlugConnected20Regular />} onClick={check} disabled={testing}>{t('Verbindung testen')}</Button>
          <Button onClick={onDone}>{t('Abbrechen')}</Button>
        </div>
      </form>
    </>
  )
}
