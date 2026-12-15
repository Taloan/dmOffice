import {
  Button, Checkbox, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Radio, RadioGroup, Slider, Switch, Text, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { ArrowDownload20Regular, QrCode20Regular } from '@fluentui/react-icons'
import { api, demoMode, featureOn, fmtSize } from '../api'
import { useApp } from '../App'
import { UiPrefs, usePrefs } from '../prefs'
import { lang, locale, t } from '../i18n'
import { accents, darkLightDefault, limeAccent, SIGNATURE, storedTheme, storeTheme, ThemeChoice, useIsDark } from '../theme'
import { fmtDay, fmtTime } from '../shell/hooks'
import { desktopPossible } from '../shell/Notifier'
import { install, isIos, pwaPossible, usePwa } from '../pwa'
import { LinkKind, linkHandlerSupport, registerLinkHandler } from '../linkhandler'
import { Hint, Section, SectionTabs, TabPart } from './parts'
import { TextIndexSection } from './TextIndexSection'
import { WebPushSetting } from './WebPushSetting'

const useStyles = makeStyles({
  field: { maxWidth: '400px' },
  modes: { display: 'flex', gap: '16px', flexWrap: 'wrap' },
  mode: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: 'pointer', backgroundColor: 'transparent', border: 'none', paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0, color: 'inherit', fontFamily: 'inherit', fontSize: '14px' },
  preview: { width: '120px', height: '80px', borderRadius: '8px', overflow: 'hidden', border: `2px solid ${tokens.colorNeutralStroke1}`, display: 'flex' },
  picked: { border: `2px solid ${tokens.colorBrandStroke1}`, boxShadow: `0 0 0 2px ${tokens.colorBrandStroke1}` },
  colors: { display: 'flex', gap: '10px', flexWrap: 'wrap' },
  color: { width: '48px', height: '48px', borderRadius: '6px', border: '2px solid transparent', cursor: 'pointer', padding: 0 },
  colorOn: { outline: `2px solid ${tokens.colorNeutralForeground1}`, outlineOffset: '2px' },
})

// Alle Zeitzonen, die der Browser kennt (IANA, z. B. Australia/Sydney) - ältere Browser: eine kurze Liste
const fallbackZones = ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'Europe/Paris', 'Europe/Madrid', 'Europe/Rome', 'Europe/Amsterdam',
  'Europe/Warsaw', 'Europe/Istanbul', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney', 'UTC']
const zones: string[] = (() => {
  try {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone')
    return all?.length ? [...all.filter(z => z !== 'UTC'), 'UTC'] : fallbackZones
  } catch { return fallbackZones }
})()

const zoneLabel = (z: string) => {
  try {
    const off = new Intl.DateTimeFormat(locale, { timeZone: z, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value
    return `(${off?.replace('GMT', 'UTC') || 'UTC'}) ${z.replace('_', ' ')}`
  } catch { return z }
}

/** Zeitzone wählen: Suchfeld (Stadt oder Region, z. B. „Sydney“) filtert die Liste aller Zonen. */
function ZonePicker({ value, onPick }: { value: string; onPick: (z: string) => void }) {
  const [query, setQuery] = useState('')
  const list = zones.includes(value) ? zones : [value, ...zones]
  const q = query.trim().toLowerCase().replace(/ /g, '_')
  const hits = q ? list.filter(z => z.toLowerCase().includes(q)) : list
  // Die gewählte Zone bleibt in der Liste, auch wenn sie nicht zur Suche passt
  const shown = hits.includes(value) ? hits : [value, ...hits]
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <Input value={query} onChange={(_, d) => setQuery(d.value)} placeholder={t('Stadt oder Region suchen')} style={{ width: 200 }}
        aria-label={t('Stadt oder Region suchen')} />
      <Dropdown value={zoneLabel(value)} selectedOptions={[value]} style={{ minWidth: 280 }}
        onOptionSelect={(_, d) => { if (d.optionValue) { onPick(d.optionValue); setQuery('') } }}>
        {shown.map(z => <Option key={z} value={z} text={zoneLabel(z)}>{zoneLabel(z)}</Option>)}
      </Dropdown>
      {q && <Text size={200}>{t('{n} Treffer', { n: hits.length })}</Text>}
    </div>
  )
}

/** Server-Einstellungen (Zeitzone, Hell/Dunkel) lesen und speichern. */
function useServerSettings() {
  const { fail } = useApp()
  const [settings, setSettings] = useState<any>(null)
  useEffect(() => { api.get('/api/settings/').then(setSettings).catch(fail) }, [fail])
  const save = async (p: any) => {
    setSettings((x: any) => ({ ...x, ...p }))
    try { await api.put('/api/settings/general', p); window.dispatchEvent(new Event('dmoffice:generalsettings')) } catch (e) { fail(e) }
  }
  return { settings, save }
}

export function LanguageSettings() {
  const s = useStyles()
  const { prefs, update } = usePrefs()
  const { settings, save } = useServerSettings()
  const sample = new Date(2027, 8, 1, 13, 5)
  const dateOptions: { v: UiPrefs['dateFormat']; l: string }[] = [
    { v: 'dd.MM.yyyy', l: '01.09.2027' }, { v: 'd.M.yyyy', l: '1.9.2027' }, { v: 'dd.MM.yy', l: '01.09.27' }, { v: 'yyyy-MM-dd', l: '2027-09-01' },
  ]
  return (
    <>
      <Section title={t('Sprache und Formate')}>
        <Field label={t('Sprache der Oberfläche')} hint={t('Gilt für dein Konto auf allen Geräten. Die Seite lädt danach neu.')} className={s.field}>
          <Dropdown value={(prefs.language ?? lang) === 'en' ? 'English' : 'Deutsch'} selectedOptions={[prefs.language ?? lang]}
            onOptionSelect={(_, d) => {
              const v = d.optionValue as 'de' | 'en'
              if (v === lang) return
              // Direkt speichern (nicht gesammelt), dann neu laden
              api.patch('/api/settings/ui', { language: v }).finally(() => { update({ language: v }); location.reload() })
            }}>
            <Option value="de">Deutsch</Option>
            <Option value="en">English</Option>
          </Dropdown>
        </Field>
        <Field label={t('Datumsformat (Beispiel: 1. September 2027 wird so angezeigt: {sample})', { sample: fmtDay(sample) })} className={s.field}>
          <Dropdown value={dateOptions.find(o => o.v === (prefs.dateFormat ?? 'dd.MM.yyyy'))!.l} selectedOptions={[prefs.dateFormat ?? 'dd.MM.yyyy']}
            onOptionSelect={(_, d) => update({ dateFormat: d.optionValue as any })}>
            {dateOptions.map(o => <Option key={o.v} value={o.v!}>{o.l}</Option>)}
          </Dropdown>
        </Field>
        <Field label={t('Zeitformat (Beispiel: {sample})', { sample: fmtTime(sample) })} className={s.field}>
          <Dropdown value={prefs.timeFormat === '12' ? '1:01 AM – 11:59 PM' : '01:01 – 23:59'} selectedOptions={[prefs.timeFormat ?? '24']}
            onOptionSelect={(_, d) => update({ timeFormat: d.optionValue as any })}>
            <Option value="24">01:01 – 23:59</Option>
            <Option value="12">1:01 AM – 11:59 PM</Option>
          </Dropdown>
        </Field>
      </Section>
      <Section title={t('Zeitzone')} hint={t('Gilt für neue und geänderte Termine. Programme am Handy rechnen in ihre eigene Zeitzone um.')} last>
        {settings && (
          <Field className={s.field}>
            <ZonePicker value={settings.timeZone} onPick={z => save({ timeZone: z })} />
          </Field>
        )}
      </Section>
    </>
  )
}

/** Kleine Vorschau eines Fensters in hell oder dunkel, wie in Outlook. */
function ModePreview({ mode }: { mode: 'light' | 'dark' | 'system' }) {
  const half = (dark: boolean) => (
    <div style={{ flex: 1, background: dark ? '#1f1f1f' : '#f5f5f5', padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ height: 6, borderRadius: 2, background: dark ? '#3a3a3a' : '#dcdcdc' }} />
      <div style={{ flex: 1, display: 'flex', gap: 4 }}>
        <div style={{ width: '30%', borderRadius: 2, background: dark ? '#2c2c2c' : '#ffffff' }} />
        <div style={{ flex: 1, borderRadius: 2, background: dark ? '#333' : '#ffffff' }} />
      </div>
    </div>
  )
  if (mode === 'system') return <>{half(false)}{half(true)}</>
  return half(mode === 'dark')
}

export function AppearanceSettings() {
  const s = useStyles()
  const { prefs, update } = usePrefs()
  const { save } = useServerSettings()
  const [mode, setMode] = useState<ThemeChoice>(storedTheme())
  const pick = (m: ThemeChoice) => { setMode(m); storeTheme(m); save({ theme: m }) }
  const accent = (prefs.accent ?? SIGNATURE).toUpperCase()
  const isDark = useIsDark()
  return (
    <>
      <Section title={t('Modus auswählen')}>
        <div className={s.modes}>
          {([['light', t('Hell')], ['dark', t('Dunkel')], ['system', t('Systemeinstellungen verwenden')]] as const).map(([m, l]) => (
            <button key={m} className={s.mode} onClick={() => pick(m)}>
              <div className={mergeClasses(s.preview, mode === m && s.picked)}><ModePreview mode={m} /></div>
              <span style={{ maxWidth: 130, textAlign: 'center' }}>{l}</span>
            </button>
          ))}
        </div>
      </Section>
      {featureOn('darkswap') && isDark && <Section title={t('Dunkler Modus')}>
        <Switch checked={!!prefs.darkSwap} onChange={(_, d) => update({ darkSwap: d.checked, darkLight: undefined })} label={t('Inhalte dunkler als Kopfzeile und Leisten')} />
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Listen, Mails und Dokumente stehen auf der dunkelsten Fläche und haben so den meisten Kontrast. Aus: Kopfzeile und Leisten sind dunkler.')}</Text>
        <Field label={prefs.darkSwap ? t('Helligkeit von Kopfzeile und Leisten') : t('Helligkeit der Inhalte')}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, maxWidth: 360 }}>
            <Slider min={50} max={130} step={5} value={prefs.darkLight ?? darkLightDefault(!!prefs.darkSwap)} style={{ flex: 1 }}
              onChange={(_, d) => update({ darkLight: d.value })} />
            <Text style={{ minWidth: 44, textAlign: 'right' }}>{(prefs.darkLight ?? darkLightDefault(!!prefs.darkSwap)) + ' %'}</Text>
            <Button size="small" appearance="subtle" disabled={prefs.darkLight == null} onClick={() => update({ darkLight: undefined })}>{t('Zurücksetzen')}</Button>
          </div>
        </Field>
      </Section>}
      <Section title={t('Designs')} hint={t('Die Farbe für Kopfleiste, Schaltflächen und Markierungen.')} last>
        <Text weight="semibold">{t('Farbe')}</Text>
        <div className={s.colors}>
          {(featureOn('limeaccent') ? [...accents, limeAccent] : accents).map(a => (
            <Tooltip key={a.color} content={t(a.name)} relationship="label">
              <button className={mergeClasses(s.color, accent === a.color.toUpperCase() && s.colorOn)} style={{ background: a.color }}
                onClick={() => update({ accent: a.color })} aria-label={t(a.name)} />
            </Tooltip>
          ))}
        </div>
      </Section>
    </>
  )
}

export function NotificationSettings() {
  const { prefs, update } = usePrefs()
  const { notify } = useApp()
  const [permission, setPermission] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied')
  const ask = async () => {
    const r = await Notification.requestPermission()
    setPermission(r)
    if (r === 'granted') new Notification('dmOffice', { body: t('Desktop-Benachrichtigungen sind aktiviert.'), icon: '/icon-128.png' })
  }
  return (
    <>
      <Section title={t('Mich benachrichtigen über')}>
        <Switch label={t('E-Mail – neue Nachrichten im Posteingang')} checked={prefs.notifyMail ?? true} onChange={(_, d) => update({ notifyMail: d.checked })} />
        <Switch label={t('Kalender – Erinnerungen an Termine')} checked={prefs.notifyCalendar ?? true} onChange={(_, d) => update({ notifyCalendar: d.checked })} />
        <Switch label={t('Ton abspielen')} checked={prefs.notifySound ?? true} onChange={(_, d) => update({ notifySound: d.checked })} />
        <div><Button size="small" onClick={() => notify(t('So sieht ein Hinweis aus'), t('Max Müller · Angebot 2026-117'), 'info')}>{t('Probe')}</Button></div>
      </Section>
      <Section title={t('Desktop-Benachrichtigungen')} hint={t('Erscheinen auch, wenn dmOffice im Hintergrund liegt – solange ein Tab offen ist.')}>
        {!desktopPossible() ? (
          <MessageBar intent="warning">
            <MessageBarBody>
              {t('Der Browser erlaubt Desktop-Benachrichtigungen nur über HTTPS. dmOffice läuft hier über http://{host}, Hinweise erscheinen deshalb nur innerhalb von dmOffice.', { host: location.host })}
            </MessageBarBody>
          </MessageBar>
        ) : (
          <>
            <Switch label={t('Desktop-Benachrichtigungen')} checked={prefs.notifyDesktop ?? true} onChange={(_, d) => update({ notifyDesktop: d.checked })} />
            {permission !== 'granted' && (
              <div>
                <Button onClick={ask} disabled={permission === 'denied'}>{t('Im Browser erlauben')}</Button>
                {permission === 'denied' && <Hint> {t('Im Browser gesperrt – über das Schloss neben der Adresse wieder erlauben.')}</Hint>}
              </div>
            )}
          </>
        )}
      </Section>
      <WebPushSetting />
    </>
  )
}

export function SearchSettings() {
  const { prefs, update } = usePrefs()
  return (
    <>
      <Section title={t('Suchbereich')}>
        <RadioGroup value={prefs.searchScope ?? 'inboxAll'} onChange={(_, d) => update({ searchScope: d.value as any })}>
          <Radio value="inboxAll" label={t('Alle Ordner beim Durchsuchen aus dem Posteingang')} />
          <Radio value="all" label={t('Alle Ordner')} />
          <Radio value="current" label={t('Aktueller Ordner')} />
        </RadioGroup>
        <Hint>{t('Über „Alle Konten“ in der Suchleiste lässt sich jederzeit über alle Konten suchen.')}</Hint>
      </Section>
      <Section title={t('Suchergebnisse')}>
        <Checkbox label={t('Gelöschte Elemente und Junk-E-Mail einschließen')} checked={prefs.searchDeleted ?? true} onChange={(_, d) => update({ searchDeleted: !!d.checked })} />
        <Checkbox label={t('Relevanteste Suchergebnisse oben anzeigen')} checked={(prefs.searchSort ?? (prefs.searchRelevance ? 'relevance' : 'newest')) === 'relevance'} onChange={(_, d) => update({ searchRelevance: !!d.checked, searchSort: d.checked ? 'relevance' : 'newest' })} />
        <Hint>{t('Gesucht wird in Betreff, Absender, Empfängern und Text – mit „von:“, „an:“ und „betreff:“ gezielt in einem Feld.')}</Hint>
      </Section>
      <TextIndexSection />
    </>
  )
}

/** dmOffice im Browser als Programm für E-Mail-Links (mailto:) und Kalender-Abos (webcal:) eintragen - Kennung linkhandler. */
function LinkHandlerSection({ last }: { last?: boolean }) {
  const { notify } = useApp()
  const support = linkHandlerSupport()
  const register = (kind: LinkKind) => {
    try {
      registerLinkHandler(kind)
      notify(t('An den Browser übergeben'), t('Fragt der Browser nach, muss die Anfrage bestätigt werden.'), 'info')
    } catch (e) { notify(t('Fehler'), e instanceof Error ? e.message : String(e), 'error') }
  }
  return (
    <Section title={t('Programm für Links')} hint={t('Der Browser öffnet E-Mail-Links (mailto:) und Kalender-Abos (webcal:) dann in dmOffice.')} last={last}>
      {support === 'unsupported' ? (
        <MessageBar intent="warning"><MessageBarBody>{t('Dieser Browser kann dmOffice nicht als Programm für Links eintragen.')}</MessageBarBody></MessageBar>
      ) : support === 'insecure' ? (
        <MessageBar intent="warning"><MessageBarBody>{t('Eintragen erlaubt der Browser nur über HTTPS. dmOffice läuft hier über http://{host}.', { host: location.host })}</MessageBarBody></MessageBar>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button onClick={() => register('mailto')}>{t('Für E-Mail-Links eintragen')}</Button>
          <Button onClick={() => register('webcal')}>{t('Für Kalender-Abos eintragen')}</Button>
        </div>
      )}
      <Hint>{t('Als installierte App in Chrome oder Edge steht dmOffice zusätzlich in der Auswahl des Betriebssystems. Links mit webcals: lassen sich im Browser nicht eintragen.')}</Hint>
    </Section>
  )
}

// Signierte APK aus dem neuesten GitHub-Release (android.yml haengt sie zusaetzlich unter festem Namen an)
const GITHUB_APK_URL = 'https://github.com/Taloan/dmOffice/releases/latest/download/dmOffice.apk'

/** App vom eigenen Server (Version 2): liegt im Image und gehört zu diesem Stand; sonst die von GitHub. */
interface AppInfo { available: boolean; version?: string; size?: number; matches?: boolean }

/** dmOffice als eigene App mit Fenster und Symbol (PWA) - Windows, macOS, Linux, Android, iOS - und als Android-App (APK). */
export function InstallSettings() {
  const { canInstall, installed } = usePwa()
  const { notify } = useApp()
  const [apkQr, setApkQr] = useState('')
  const [own, setOwn] = useState<AppInfo | null>(null)
  useEffect(() => { fetch('/api/app/info').then(r => r.json()).then(setOwn, () => setOwn({ available: false })) }, [])
  const APK_URL = own?.available ? location.origin + '/app/dmoffice.apk' : GITHUB_APK_URL
  useEffect(() => { if (own) QRCode.toDataURL(APK_URL, { width: 200, margin: 1 }).then(setApkQr, () => {}) }, [own, APK_URL])
  const go = async () => { if (await install()) notify(t('dmOffice wird installiert'), t('Die App findest du gleich im Startmenü bzw. auf dem Home-Bildschirm.')) }
  return (
    <>
      <SectionTabs page="install">
      <Section title={t('Als PWA installieren')} hint={t('dmOffice läuft dann in einem eigenen Fenster mit eigenem Symbol und ohne Adressleiste.')}>
        {installed ? (
          <>
            <MessageBar intent="success"><MessageBarBody>{t('dmOffice läuft bereits als installierte App.')}</MessageBarBody></MessageBar>
            <Hint>{t('Chrome und Edge am Computer: Die Fensterknöpfe sitzen in der blauen Kopfleiste. Über den kleinen Pfeil daneben lässt sich die gewohnte Titelleiste wieder einblenden.')}</Hint>
          </>
        ) : !pwaPossible() ? (
          <MessageBar intent="warning">
            <MessageBarBody>{t('Installieren erlaubt der Browser nur über HTTPS. dmOffice läuft hier über http://{host}.', { host: location.host })}</MessageBarBody>
          </MessageBar>
        ) : canInstall ? (
          <div><Button appearance="primary" onClick={go}>{t('Installieren')}</Button></div>
        ) : isIos() ? (
          <Text>{t('In Safari unten auf „Teilen“ tippen und dann „Zum Home-Bildschirm“ wählen.')}</Text>
        ) : (
          <>
            <Text>{t('Der Browser bietet die Installation gerade nicht direkt an. So geht es von Hand:')}</Text>
            <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>
              <li>{t('Chrome und Edge: Symbol „App installieren“ rechts in der Adressleiste oder Menü ⋮ → „Streamen, speichern und teilen“ → „Seite als App installieren“.')}</li>
              <li>{t('Safari auf dem Mac: Ablage → „Zum Dock hinzufügen“.')}</li>
              <li>{t('iPhone und iPad: in Safari „Teilen“ → „Zum Home-Bildschirm“.')}</li>
              <li>{t('Android: Menü ⋮ → „App installieren“ oder „Zum Startbildschirm hinzufügen“.')}</li>
            </ul>
          </>
        )}
      </Section>
      {featureOn('linkhandler') && <TabPart label={t('Programm für Links')}><LinkHandlerSection last /></TabPart>}
      {/* Demo-Server: die App gibt es dort nur über den Play-Test */}
      {!demoMode.on && featureOn('mobileapp') && <Section title={t('Android-App (APK)')} hint={own?.available
        ? t('Die dmOffice-App für Android 8 und neuer, direkt von diesem Server. Updates holt sich die App ebenfalls von hier.')
        : t('Die eigene dmOffice-App für Android 8 und neuer: Kalender und Aufgaben mit Widgets auf dem Startbildschirm. Sie liegt nicht im Play Store, sondern als APK-Datei auf GitHub.')} last>
        {own?.available && <Text size={200} style={{ display: 'block', marginBottom: 8 }}>{own.matches
          ? t('Version {version} · {size} · passt zu diesem Server', { version: own.version ?? '?', size: fmtSize(own.size ?? 0) })
          : t('Version {version} · {size} · aus einem etwas anderen Stand als der Server', { version: own.version ?? '?', size: fmtSize(own.size ?? 0) })}</Text>}
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {apkQr && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <img src={apkQr} width={200} height={200} alt={t('QR-Code zum APK-Download')} style={{ background: '#fff', borderRadius: 8 }} />
            {/* Nicht zum Koppeln - den Koppel-Code gibt es unter Geräte & Sync (Knopf in Schritt 4) */}
            <Text size={200} weight="semibold">{t('Nur zum Herunterladen')}</Text>
          </div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 280px' }}>
            <div><Button appearance="primary" icon={<ArrowDownload20Regular />} as="a" href={APK_URL} target="_blank" rel="noopener">{t('APK herunterladen')}</Button></div>
            <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>
              <li>{t('Auf dem Handy „APK herunterladen“ antippen – oder den QR-Code mit der Handy-Kamera scannen.')}</li>
              <li>{t('Die heruntergeladene APK-Datei öffnen. Beim ersten Mal fragt Android, ob der Browser Apps installieren darf: „Einstellungen“ → „Aus dieser Quelle zulassen“ einschalten, zurück und „Installieren“ tippen.')}</li>
              <li>{t('Warnt Google Play Protect vor einer unbekannten App, „Weitere Details“ → „Trotzdem installieren“ wählen.')}</li>
              <li>{t('dmOffice öffnen und „QR-Code scannen“ tippen. Der Code zum Koppeln ist ein anderer als der zum Herunterladen – du bekommst ihn hier:')}
                <div style={{ margin: '8px 0 4px' }}>
                  <Button appearance="primary" size="large" icon={<QrCode20Regular />} as="a" href="#/settings/devices/pair">{t('QR-Code zum Koppeln zeigen')}</Button>
                </div>
              </li>
            </ol>
          </div>
        </div>
      </Section>}
      </SectionTabs>
    </>
  )
}
