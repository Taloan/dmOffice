import { AdminCards, AdminHeading } from '../admin/AdminHeading'
import { LinkedText } from '../shell/LinkedText'
import {
  Button, Card, Field, Input, Switch, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text,
  makeStyles, tokens, MessageBar, MessageBarBody, Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Spinner,
  MenuItem, MenuDivider,
} from '@fluentui/react-components'
import { Copy16Regular, Delete20Regular, Edit20Regular, Key20Regular, Phone20Regular, QrCode20Regular } from '@fluentui/react-icons'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { copySecret, copyText, onCopySecret } from '../shell/browser'
import { useSort } from '../shell/sort'
import { t, tError } from '../i18n'
import { ContextMenu, askConfirm, askPassword, askText, useContextMenu } from '../shell/context'
import { fmtDay, fmtIsoDay, fmtStamp } from '../shell/hooks'
import { useAutoSave } from './autosave' // [feature:savemode]
import { RibbonActions, RibbonButton } from '../shell/Ribbon'
import { Section, showTab, usePageTab } from './parts'
import { TableFrame } from '../shell/Table'
import { dblOpen } from '../shell/rowOpen'

const useStyles = makeStyles({
  urls: { display: 'grid', gridTemplateColumns: '160px 1fr auto', gap: '6px 12px', alignItems: 'center', padding: '14px 16px', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr) auto', padding: '10px', '& > :nth-child(3n+1)': { gridColumn: '1 / -1' } } },
  mono: { fontFamily: 'Consolas, monospace', fontSize: '13px', wordBreak: 'break-all' },
  muted: { color: tokens.colorNeutralForeground3 },
  token: { fontFamily: 'Consolas, monospace', fontSize: '22px', letterSpacing: '1px', padding: '14px', textAlign: 'center', backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium },
  form: { display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '480px' },
  steps: { margin: 0, paddingLeft: '18px', lineHeight: '1.7' },
  qr: { display: 'block', margin: '0 auto', width: '240px', height: '240px', borderRadius: tokens.borderRadiusMedium, backgroundColor: '#fff', padding: '8px', boxSizing: 'border-box' },
  pairBox: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px 16px', maxWidth: '1100px' },
  manual: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', fontSize: '12px', color: tokens.colorNeutralForeground3 },
})

// Inhalt des QR-Codes fuer die dmOffice-Handy-App
function pairUri(origin: string, login: string, token: string, name: string, serverKey?: string) {
  const q = new URLSearchParams({ v: '1', url: origin, user: login, token, name })
  // Oeffentlicher Schluessel des Servers: die App nagelt ihn fest (verschluesselter Umschlag, E2e.cs)
  if (serverKey) q.set('spk', serverKey)
  return 'dmoffice://pair?' + q.toString()
}

export function DevicesSettings() {
  const s = useStyles()
  const { fail, notify, me } = useApp()
  const [dav, setDav] = useState<any>(null)
  const [list, setList] = useState<any[]>([])
  const { sorted, header } = useSort(list, {
    name: p => p.name, created: p => Date.parse(p.created), lastUsed: p => p.lastUsed ? Date.parse(p.lastUsed) : null,
  })
  const [name, setName] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const [pair, setPair] = useState<{ qr: string; uri: string; token: string } | null>(null)
  const [pairing, setPairing] = useState(false)
  // Rechtsklick auf ein App-Passwort (Kennung ctxall): dieselben Aktionen wie die Knöpfe
  const menu = useContextMenu<any>()
  const ctxall = featureOn('ctxall')
  const load = () => api.get('/api/settings/app-passwords').then(setList).catch(fail)
  useEffect(() => { api.get('/api/settings/dav').then(setDav).catch(fail); load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Vom Knopf „QR-Code zum Koppeln zeigen“ (App herunterladen): gleich zum Koppeln
  const [tab, tabBar] = usePageTab('devices', [['connect', t('Verbinden')], ['phone', t('Handy-App koppeln')], ['passwords', t('App-Passwörter')]])
  const [, setTabTo] = useState(0)
  useEffect(() => {
    if (!dav || !location.hash.endsWith('/pair')) return
    showTab('devices', 'phone'); setTabTo(x => x + 1)
    history.replaceState(history.state, '', '#/settings/devices')
  }, [dav])

  // Neues App-Passwort: ein dauerhafter Zugang - nur mit Passwort (und Code) bestätigt
  const confirmNew = () => askPassword(t('Neues App-Passwort'), !!me?.twoFactor, t('Anlegen'))
  const create = async () => {
    const c = await confirmNew()
    if (!c) return
    try { const r = await api.post('/api/settings/app-passwords', { name: name || t('Gerät'), ...c }); setCreated(r.password); setName(''); load() } catch (e) { fail(e) }
  }
  // Handy-App koppeln: App-Passwort anlegen und einmalig als QR-Code zeigen
  const pairPhone = async () => {
    if (!dav) return
    const c = await confirmNew()
    if (!c) return
    setPairing(true)
    try {
      const origin = String(dav.server).replace(/\/dav\/?$/, '')
      const r = await api.post('/api/settings/app-passwords', { name: t('Handy-App') + ' · ' + fmtDay(new Date()), ...c })
      const uri = pairUri(origin, dav.login, r.password, me?.displayName || dav.login, dav.serverKey)
      setPair({ uri, token: r.password, qr: await QRCode.toDataURL(uri, { width: 480, margin: 1 }) })
      load()
    } catch (e) { fail(e) } finally { setPairing(false) }
  }
  const rename = async (p: { id: string; name: string }) => {
    const name = await askText(t('App-Passwort umbenennen'), p.name, t('Name'), t('Umbenennen'))
    if (name == null || !name.trim() || name.trim() === p.name) return
    try { await api.put(`/api/settings/app-passwords/${p.id}`, { name: name.trim() }); load() } catch (e) { fail(e) }
  }
  const revoke = async (p: any) => {
    if (!await askConfirm('', t('„{name}“ widerrufen? Das Gerät kann danach nicht mehr synchronisieren.', { name: p.name }))) return
    try { await api.del(`/api/settings/app-passwords/${p.id}`); load() } catch (e) { fail(e) }
  }
  const copy = async (text: string, secret = false) => {
    if (await (secret ? copySecret : copyText)(text)) notify(t('Kopiert'))
    else notify(t('Kopieren ging nicht'), t('Bitte markieren und mit Strg+C kopieren.'), 'warning')
  }

  const row = (label: string, url: string) => (
    <>
      <Text>{label}</Text><span className={s.mono}>{url}</span>
      <Button appearance="subtle" size="small" icon={<Copy16Regular />} onClick={() => copy(url)} aria-label={t('Kopieren')} title={t('Kopieren')} />
    </>
  )

  const listFrame = (
        <TableFrame empty={list.length === 0 && t('Noch keine App-Passwörter.')}>
        <Table size="small">
          <TableHeader><TableRow><TableHeaderCell {...header('name')}>{t('Gerät')}</TableHeaderCell><TableHeaderCell {...header('created')}>{t('Erstellt')}</TableHeaderCell><TableHeaderCell {...header('lastUsed')}>{t('Zuletzt benutzt')}</TableHeaderCell><TableHeaderCell /></TableRow></TableHeader>
          <TableBody>
            {sorted.map(p => (
              <TableRow key={p.id} {...dblOpen(() => rename(p))} onContextMenu={ctxall ? e => menu.open(e, p) : undefined}>
                <TableCell>{p.name}{p.scope === 'notizi' && <Text size={200} className={s.muted}> · {t('nur notizi-Ordner')}</Text>}
                </TableCell>
                <TableCell>{fmtIsoDay(p.created)}</TableCell>
                <TableCell>{p.lastUsed ? fmtStamp(p.lastUsed) : t('noch nie')}</TableCell>
                <TableCell style={{ whiteSpace: 'nowrap' }}>
                  <Button appearance="subtle" icon={<Edit20Regular />} onClick={() => rename(p)} title={t('Umbenennen')} aria-label={t('Umbenennen')} />
                  <Button appearance="subtle" icon={<Delete20Regular />} onClick={() => revoke(p)} title={t('Widerrufen')} aria-label={t('Widerrufen')} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </TableFrame>
  )

  return (
    <>
      {tabBar}
      {tab === 'connect' && <Section title={t('Adressen')} last>
      <Text>
        {t('dmOffice ist selbst CalDAV-, CardDAV- und WebDAV-Server. Handy, Thunderbird, macOS und notizi verbinden sich direkt – mit dem Anmeldenamen und einem')}
        <b> {t('App-Passwort')}</b> {t('je Gerät, nicht mit dem Login-Passwort.')}
      </Text>
      {dav && (
        <Card className={s.urls}>
          {row(t('Anmeldename'), dav.login)}
          {row(t('Server (allg.)'), dav.server)}
          {row('CalDAV', dav.caldav)}
          {row('CardDAV', dav.carddav)}
          {row(t('WebDAV (Dateien)'), dav.webdav)}
          {row('notizi', dav.notizi)}
        </Card>
      )}
      <Text weight="semibold">{t("So geht's")}</Text>
      <ul className={s.steps}>
        <li><b>Android</b>: {t('DAVx⁵ → Konto hinzufügen → „Mit URL und Benutzername anmelden“ → Server-Adresse, Anmeldename, App-Passwort.')}</li>
        <li><b>iPhone/iPad</b>: {t('Einstellungen → Kalender → Accounts → Andere → CalDAV-Account (Server: nur der Hostname); genauso CardDAV für Kontakte.')}</li>
        <li><b>Thunderbird</b>: {t('Neuer Kalender → Im Netzwerk → CalDAV-Adresse; Adressbuch → CardDAV-Adresse.')}</li>
        <li><b>notizi</b>: {t('Einstellungen → Sync → Verbindung hinzufügen → WebDAV, Adresse „notizi“ von oben, Benutzer und App-Passwort.')}</li>
      </ul>
      {dav && <NetworkDrive url={dav.webdav} login={dav.login} copy={copy} />}
      </Section>}

      {tab === 'phone' && <Section title={t('Handy-App koppeln')} last>
      <RibbonActions><RibbonButton icon={<QrCode20Regular />} label={t('QR-Code erzeugen')} primary onClick={pairPhone} disabled={!dav || pairing} /></RibbonActions>
      <Card className={s.pairBox} id="pair-phone">
        <Text>
          {t('Die dmOffice-App für Android zeigt Kalender und Aufgaben mit Widgets auf dem Startbildschirm. Zum Koppeln legt dmOffice ein eigenes App-Passwort an und zeigt es als QR-Code – in der App „Mit QR-Code einrichten“ wählen und den Code abfotografieren.')}
        </Text>
        <Text size={200} className={s.muted}>
          {t('Der Code erscheint nur ein einziges Mal. Das App-Passwort steht danach als „Handy-App“ im Reiter „App-Passwörter“ und kann dort jederzeit widerrufen werden.')}
        </Text>
        {pairing && <Spinner size="tiny" />}
        {dav?.serverKeyFingerprint && (
          <Text size={200} className={s.muted}>
            {t('Fingerabdruck des Serverschlüssels – die App zeigt ihn beim Koppeln ohne QR-Code und in ihren Einstellungen, er muss genau übereinstimmen:')}
            <br /><span className={s.mono}>{dav.serverKeyFingerprint}</span>
          </Text>
        )}
      </Card>
      </Section>}

      {tab === 'passwords' && <Section title={t('App-Passwörter')} last>
      <form style={{ display: 'flex', gap: 8, maxWidth: 480 }} onSubmit={e => { e.preventDefault(); create() }}>
        <Input placeholder={t('Name, z. B. Pixel 8 oder Laptop')} value={name} onChange={(_, d) => setName(d.value)} style={{ flex: 1 }} />
        <Button appearance="primary" icon={<Key20Regular />} type="submit">{t('Erstellen')}</Button>
      </form>
        {listFrame}
      </Section>}
      {menu.ctx && <ContextMenu at={menu.ctx.at} onClose={menu.close}>
        <MenuItem icon={<Edit20Regular />} onClick={() => rename(menu.ctx!.data)}>{t('Umbenennen')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<Delete20Regular />} onClick={() => revoke(menu.ctx!.data)}>{t('Widerrufen')}</MenuItem>
      </ContextMenu>}
      {pair && (
        <Dialog open onOpenChange={(_, d) => !d.open && setPair(null)}>
          <DialogSurface style={{ maxWidth: 440 }}>
            <DialogBody>
              <DialogTitle>{t('Handy-App koppeln')}</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <Text>{t('Diesen Code jetzt mit der dmOffice-App scannen. Er wird nur dieses eine Mal gezeigt – nach dem Schließen ist er weg.')}</Text>
                <img className={s.qr} src={pair.qr} alt={t('QR-Code zum Koppeln')} />
                {/* Auf dem Handy selbst laesst sich der eigene Bildschirm nicht scannen: der Link oeffnet die App direkt (sie fragt vorher nach) */}
                <Text size={200} className={s.muted}>{t('Diese Seite ist schon auf dem Handy offen? Dann die App direkt öffnen:')}</Text>
                <Button as="a" href={pair.uri} appearance="primary" icon={<Phone20Regular />}>{t('In der dmOffice-App koppeln')}</Button>
                <Text size={200} className={s.muted}>{t('Ohne Kamera: in der App „Von Hand einrichten“ wählen und eintragen:')}</Text>
                <div className={s.manual}>
                  <span>{t('Adresse')}</span><span className={s.mono}>{String(dav.server).replace(/\/dav\/?$/, '')}</span>
                  <span>{t('Anmeldename')}</span><span className={s.mono}>{dav.login}</span>
                  <span>{t('App-Passwort')}</span><span className={s.mono} onCopy={onCopySecret}>{pair.token}</span>
                </div>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => copy(pair.token, true)}>{t('App-Passwort kopieren')}</Button>
                <Button appearance="primary" onClick={() => setPair(null)}>{t('Erledigt')}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
      {created && (
        <Dialog open onOpenChange={(_, d) => !d.open && setCreated(null)}>
          <DialogSurface style={{ maxWidth: 440 }}>
            <DialogBody>
              <DialogTitle>{t('App-Passwort')}</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <Text>{t('Jetzt im Gerät eintragen – es wird nur dieses eine Mal gezeigt. Bindestriche dürfen wegfallen.')}</Text>
                <div className={s.token} onCopy={onCopySecret}>{created}</div>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => copy(created, true)}>{t('Kopieren')}</Button>
                <Button appearance="primary" onClick={() => setCreated(null)}>{t('Erledigt')}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </>
  )
}

export function NotesSettings() {
  const s = useStyles()
  const { fail, notify, me } = useApp()
  const [data, setData] = useState<any>(null)
  const [enabled, setEnabled] = useState(false)
  const [root, setRoot] = useState('notizisync')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [conn, setConn] = useState<{ url: string; login: string; password: string; link: string; qr: string } | null>(null)

  // Stand der Felder jetzt: nach dem Speichern nur übernehmen, was nicht inzwischen weitergetippt wurde
  const cur = useRef({ enabled, root })
  cur.current = { enabled, root }
  const load = (sent?: { enabled: boolean; root: string }) => api.get('/api/settings/notizi').then(d => {
    setData(d)
    if (!sent || (cur.current.enabled === sent.enabled && cur.current.root === sent.root)) { setEnabled(d.enabled); setRoot(d.root) }
  }).catch(fail)
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (text: string, secret = false) => { if (await (secret ? copySecret : copyText)(text)) notify(t('Kopiert')) }
  // Eigenes App-Passwort fuer notizi - einmal anzeigen, unter "Geraete & Sync" widerrufbar
  // Eigener notizi-Zugang: sieht nur den Abgleichordner; QR-Code bzw. Link liest notizi ein
  const connect = async () => {
    const c = await askPassword(t('Neuer Zugang für notizi'), !!me?.twoFactor, t('Anlegen'))
    if (!c) return
    try {
      const r = await api.post('/api/settings/notizi/connect', c)
      setConn({ ...r, qr: await QRCode.toDataURL(r.link, { width: 360, margin: 1 }) })
    } catch (e) { fail(e) }
  }
  const save = async () => {
    setBusy(true)
    try {
      // Die Datenbank waehlt dmOffice selbst (die erste, zu der das Passwort passt); gewechselt wird im Notizen-Bereich
      const sent = { enabled, root }, sentPassword = password
      await api.put('/api/settings/notizi', { enabled, root, dbFolder: data.dbFolder ?? '', e2eePassword: password || undefined })
      window.dispatchEvent(new Event('dmoffice:notessettings'))
      setPassword(x => x === sentPassword ? '' : x)
      // [feature:savemode]
      if (!auto) notify(t('Gespeichert'))
      // [feature:savemode:else]
      // notify(t('Gespeichert'))
      // [/feature:savemode]
      await load(sent)
      return true // [feature:savemode]
    } catch (e) { fail(e) } finally { setBusy(false) }
    return false // [feature:savemode]
  }
  // [feature:savemode]
  // Kennung savemode: Schalter sofort, Passwort und Wurzel beim Verlassen des Felds
  const auto = useAutoSave({ enabled, root, password }, !!data && (enabled !== data.enabled || root !== data.root || password !== ''), save)
  // [feature:savemode:else]
  // const auto = false
  // [/feature:savemode]

  if (!data) return null
  const dbs: any[] = data.databases ?? []
  const row = (label: string, value: string, secret = false) => (
    <>
      <Text>{label}</Text>
      <span className={s.mono} onCopy={secret ? onCopySecret : undefined}>{value}</span>
      <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => copy(value, secret)} aria-label={t('Kopieren')} title={t('Kopieren')} />
    </>
  )
  return (
    <AdminCards>
      <AdminHeading first hint={<>
        {t('Mit notizi für Windows lassen sich Notizen verschlüsselt über dmOffice zwischen Windows und Browser abgleichen.')}{' '}
        <a href="https://notizi.de" target="_blank" rel="noopener noreferrer">{t('Mehr auf notizi.de')}</a>
      </>}>{t('Abgleich mit notizi')}</AdminHeading>

      <AdminHeading hint={t('Unter Windows von notizi.de herunterladen und einmal starten – Version 1.5 oder neuer.')}>{t('1. notizi installieren')}</AdminHeading>

      <AdminHeading hint={t('dmOffice legt dafür einen eigenen Zugang an, der nur den Notizen-Ordner sieht.')}>{t('2. In notizi mit dmOffice verbinden')}</AdminHeading>
      {!conn ? (
        <RibbonActions><RibbonButton primary icon={<Key20Regular />} label={t('notizi verbinden')} onClick={connect} /></RibbonActions>
      ) : (
        <Card>
          <div className={s.pairBox}>
            <Text>{t('In notizi unter Einstellungen → Sync → Verbindung → WebDAV den QR-Code scannen oder den Link einfügen – oder die drei Angaben eintragen:')}</Text>
            <img className={s.qr} src={conn.qr} alt={t('QR-Code für notizi')} />
            <div><Button size="small" icon={<Copy16Regular />} onClick={() => copy(conn.link, true)}>{t('Link kopieren')}</Button></div>
            <div className={s.urls} style={{ padding: 0 }}>
              {row(t('Adresse'), conn.url)}
              {row(t('login|Benutzer'), conn.login)}
              {row(t('Passwort'), conn.password, true)}
            </div>
            <Text size={200} className={s.muted}><LinkedText text={t('Der QR-Code bleibt hier stehen, bis die Seite verlassen wird, und kann mit allen Geräten gescannt werden, auf denen notizi läuft. Jeder Code ist ein eigener Zugang; ältere bleiben gültig und lassen sich bei den [App-Passwörtern] einzeln entfernen.')} href="#/settings/devices/passwords" /></Text>
            <Text size={200} className={s.muted}>{t('Sobald sich ein notizi-Zugang angemeldet hat, sehen andere Zugänge (Explorer, Nextcloud, DAVx⁵) den Notizen-Ordner nicht mehr – auch ein allgemeines App-Passwort, das notizi bisher benutzt hat.')}</Text>
            <div><Button size="small" icon={<Key20Regular />} onClick={connect}>{t('Neuen Zugang anlegen')}</Button></div>
          </div>
        </Card>
      )}
      <Text>{t('Dort wird auch ein E2EE-Passwort festgelegt. Damit liegen die Notizen im Abgleichordner nur verschlüsselt. In Schritt 3 wird das E2EE-Passwort noch einmal gebraucht. dmOffice ist dann selbst ein Gerät des Abgleichs. Dieser Server kann die Notizen deshalb lesen und im Browser zeigen. Danach muss in notizi einmal abgeglichen werden.')}</Text>

      <AdminHeading>{t('3. Hier einschalten')}</AdminHeading>
      <form className={s.form} onSubmit={e => { e.preventDefault(); if (!auto) save() }}>
        <Switch label={t('Notizen einschalten')} checked={enabled} onChange={(_, d) => setEnabled(d.checked)} />
        <Field label={t('E2EE-Passwort')} hint={data.hasPassword ? t('leer lassen: bleibt') : t('dasselbe wie in notizi')}>
          <Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} autoComplete="new-password" />
        </Field>
        {data.dbFolder
          ? <Text size={200} className={s.muted}>{t('Datenbank: {name} – wechseln im Notizen-Bereich unter „Datenbank“.', { name: dbs.find(d => d.folder === data.dbFolder)?.title ?? data.dbFolder })}</Text>
          : <Text size={200} className={s.muted}>{t('Die Datenbank wählt dmOffice selbst, sobald notizi einmal abgeglichen hat – wechseln lässt sie sich im Notizen-Bereich.')}</Text>}
        <details>
          <summary className={s.muted} style={{ cursor: 'pointer' }}>{t('Erweitert')}</summary>
          <Field label={t('Wurzel im WebDAV')} hint={t('nur ändern, wenn notizi einen anderen Ordner nutzt')} style={{ marginTop: 8 }}>
            <Input value={root} onChange={(_, d) => setRoot(d.value)} />
          </Field>
        </details>
        {!auto && <div><Button appearance="primary" type="submit" disabled={busy}>{busy ? <Spinner size="tiny" /> : t('Speichern')}</Button></div>}
      </form>
      {data.status?.error && <MessageBar intent="error"><MessageBarBody>{tError(data.status.error)}</MessageBarBody></MessageBar>}
      {data.status?.lastRun && !data.status.error && (
        <MessageBar intent="success"><MessageBarBody>{t('Zuletzt abgeglichen {time}: {report}', { time: fmtStamp(data.status.lastRun), report: data.status.report })}</MessageBarBody></MessageBar>
      )}
      <Text size={200} className={s.muted}>
        {t('dmOffice ist dabei ein weiteres Gerät wie das Handy: Texte und Listen lassen sich hier bearbeiten, Tabellen, Bilder und Codeblöcke bleiben unverändert.')}
      </Text>
    </AdminCards>
  )
}

// Netzlaufwerk ohne Sync-Programm: Explorer, Finder, Dateimanager unter Linux
const webClientFix = 'Set-ItemProperty -Path HKLM:\\SYSTEM\\CurrentControlSet\\Services\\WebClient\\Parameters -Name FileSizeLimitInBytes -Value 4294967295; Restart-Service WebClient'

function NetworkDrive({ url, login, copy }: { url: string; login: string; copy: (text: string) => void }) {
  const s = useStyles()
  const davs = url.replace(/^https:/, 'davs:').replace(/^http:/, 'dav:')
  const code = (text: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span className={s.mono}>{text}</span>
      <Button appearance="subtle" size="small" icon={<Copy16Regular />} onClick={() => copy(text)} aria-label={t('Kopieren')} title={t('Kopieren')} />
    </span>
  )
  return (
    <>
      <Text weight="semibold" style={{ marginTop: 8 }}>{t('Dateien als Netzlaufwerk')}</Text>
      <Text>{t('Ohne Sync-Programm: Die Dateiablage erscheint als Laufwerk im Dateimanager. Dateien werden beim Öffnen geladen und beim Speichern zurückgeschrieben – offline gibt es sie nicht.')}</Text>
      <ul className={s.steps}>
        <li>
          <b>Windows</b>: {t('Explorer → „Dieser PC“ → „Netzlaufwerk verbinden“ → Ordner:')} {code(url)}
          {t('„Verbindung mit anderen Anmeldeinformationen herstellen“ anhaken, dann Anmeldename')} <b>{login}</b> {t('und ein App-Passwort.')}
        </li>
        <li>
          <b>macOS</b>: {t('Finder → Gehe zu → „Mit Server verbinden“ (⌘K) →')} {code(url)}
        </li>
        <li>
          <b>Linux</b>: {t('Im Dateimanager (Nautilus, Dolphin) als Adresse:')} {code(davs)}
        </li>
      </ul>
      <div>
        <Text>{t('Windows lädt über WebDAV höchstens 50 MB pro Datei. Für größere Dateien einmal in einer PowerShell als Administrator:')}</Text>
        <div style={{ marginTop: 6 }}>{code(webClientFix)}</div>
      </div>
    </>
  )
}
