import { askConfirm } from './shell/context'
import { fmtStamp } from './shell/hooks'
import {
  Button, Field, FluentProvider, Input, MessageBar, MessageBarActions, MessageBarBody, Spinner, Textarea, Title2, Text, makeStyles, mergeClasses, tokens,
  Toaster, useId, useToastController, Toast, ToastTitle, ToastBody, Link as FluentLink,
  ToastFooter, // [feature:pdfconvert]
  Select,
} from '@fluentui/react-components'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Key16Regular } from '@fluentui/react-icons'
import { chooseLanguage, lang, t, tError } from './i18n'
import { api, ApiError, demoMode, setReauthHandler, requestReauth, featureOn, features, fmtSize, Me, OfflineError, server } from './api'
import { resetBacking } from './shell/scrollBacking'
import { applyBrand, brandLogo, setActiveThemes, storeTheme, themesFor, ThemeChoice, useIsDark } from './theme'
import { AppProvider } from './appContext'
import { currentPrefs, PrefsContext, usePrefsState, usePrefsVersion } from './prefs'
import { Shell } from './shell/Shell'
import { TableSources } from './office/sources/open' // [feature:dmtable]
import { MailWindow, isMailWindow } from './mail/MailWindow'
// Textbaustein oder Wissensartikel im eigenen Fenster (Kennung hdinline): #/popup/helpdesk/…
import { applyUpdate, usePwa } from './pwa'
import { useIsMobile } from './shell/mobile'
import { UpdateGate, UpdateState } from './admin/UpdatePanel'
import { e2eForget } from './e2e'
import { rememberUser } from './localData'
import { dropWebPush } from './webPush'
import { UndoHost, pushUndo, undoAllOn } from './shell/undo'
import { PageMenu } from './shell/PageMenu'
import { processHandle } from './linkhandler'
import { isSftp } from './files/SftpFields' // [feature:sftptrust]
import { setActionToast } from './shell/actionToast' // [feature:pdfconvert]
import { ensureSftpTrust } from './files/SftpTrust' // [feature:sftptrust]

export { useApp, AppProvider } from './appContext'

const useStyles = makeStyles({
  center: { height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: tokens.colorNeutralBackground2 },
  card: {
    width: '360px', padding: '32px', display: 'flex', flexDirection: 'column', gap: '14px', borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16,
  },
  logo: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' },
  foot: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  langs: { display: 'flex', gap: '2px' },
  attention: {
    position: 'fixed', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 72px)', left: '50%', transform: 'translateX(-50%)', zIndex: 1000000,
    maxWidth: 'calc(100vw - 32px)', boxShadow: tokens.shadow16,
  },
  update: {
    // In der installierten App unter der Titelleiste - dort waere sie Ziehflaeche des Fensters und nicht klickbar
    position: 'fixed', top: 'calc(env(titlebar-area-height, 0px) + 8px)', left: '50%', transform: 'translateX(-50%)', zIndex: 1000000,
    maxWidth: 'calc(100vw - 32px)', boxShadow: tokens.shadow16,
  },
})

export function App() {
  const dark = useIsDark()
  usePrefsVersion()
  const th = featureOn('darkswap') ? themesFor(currentPrefs.accent, !!currentPrefs.darkSwap, currentPrefs.darkLight) : themesFor(currentPrefs.accent)
  setActiveThemes(th)
  useEffect(() => applyBrand(currentPrefs.accent), [currentPrefs.accent])
  useEffect(resetBacking, [th, dark])
  useEffect(() => { document.documentElement.classList.toggle('dm-dark', dark) }, [dark]) // [feature:realtabs]
  return (
    <FluentProvider theme={dark ? th.dark : th.light} style={{ height: '100%' }}>
      <Root />
    </FluentProvider>
  )
}

function Root() {
  const [state, setState] = useState<{ setupNeeded: boolean; setupCode?: boolean; loggedIn: boolean; user: Me | null; demo?: { login: string; password: string } | null; ended?: boolean; oidc?: string | null; oidcOnly?: boolean
  } | null>(null)
  const [upd, setUpd] = useState<UpdateState | null>(null)
  // Remount der Programme, sobald die Datenaenderung des Benutzers durch ist
  const [round, setRound] = useState(0)
  const toasterId = useId('toaster')
  const { dispatchToast, dismissToast } = useToastController(toasterId)

  const load = useCallback(() => {
    api.get<{ setupNeeded: boolean; loggedIn: boolean; user: Me | null; demo?: { login: string; password: string } | null; featuresOff?: string[]; oidc?: string | null; oidcOnly?: boolean; publicUrl?: string | null }>('/api/auth/state')
      .then(async s => {
        // Anderes Konto als zuletzt: ohne dessen Daten neu laden. Das Abo für Benachrichtigungen gilt für den ganzen Browser
        // und fällt nur weg, wenn dort der Benutzer gewechselt hat
        const other = s.loggedIn && s.user && rememberUser(s.user.id)
        if (other === 'browser') await dropWebPush().catch(() => {})
        if (other) { location.reload(); return }
        demoMode.on = !!s.demo; features.off = new Set(s.featuresOff ?? []); server.publicUrl = s.publicUrl ?? null
        document.documentElement.classList.toggle('dm-realtabs', featureOn('realtabs')) // [feature:realtabs]
        document.documentElement.classList.toggle('dm-dialogdepth', featureOn('dialogdepth')) // [feature:dialogdepth]
    document.documentElement.classList.toggle('dm-boxdepth', featureOn('boxdepth')) // [feature:boxdepth]
        setState(s)
      }).catch(() => setState({ setupNeeded: false, loggedIn: false, user: null }))
  }, [])
  useEffect(load, [load])
  // Mitten in der Arbeit abgemeldet: Anmeldung im Dialog über der unveränderten Oberfläche. Wartende Anfragen laufen danach
  // noch einmal (api.ts); mit einem anderen Konto lädt alles neu.
  const [relogin, setRelogin] = useState(false)
  const waiters = useRef<((ok: boolean) => void)[]>([])
  const userId = state?.loggedIn ? state.user?.id : undefined
  useEffect(() => {
    if (!userId) return
    setReauthHandler(() => new Promise<boolean>(res => { waiters.current.push(res); setRelogin(true) }))
    const onUnauth = () => { void requestReauth() }
    window.addEventListener('dmoffice:unauthorized', onUnauth)
    return () => { setReauthHandler(null); window.removeEventListener('dmoffice:unauthorized', onUnauth) }
  }, [userId])
  const reloginDone = useCallback(async () => {
    const s = await api.get<{ loggedIn: boolean; user: Me | null }>('/api/auth/state').catch(() => null)
    if (!s?.loggedIn || s.user?.id !== userId) { location.reload(); return }
    setRelogin(false)
    const w = waiters.current
    waiters.current = []
    w.forEach(f => f(true))
  }, [userId])

  // Datenaenderung (Update-Sicherheit): wartet die Datenbank dieses Benutzers noch, zeigt die Oberflaeche den Assistenten
  // statt der Programme und fragt oefter nach; der Verwaltung faellt zusaetzlich auf, wenn irgendwo etwas wartet
  const waiting = upd?.mine.pending ?? false
  useEffect(() => {
    if (!state?.loggedIn) { setUpd(null); return }
    let alive = true
    const poll = () => api.get<UpdateState>('/api/update/state').then(u => {
      if (!alive) return
      setUpd(prev => { if (prev?.mine.pending && !u.mine.pending) setRound(r => r + 1); return u })
    }).catch(() => { if (alive) setUpd(prev => prev ?? { isAdmin: false, mine: { pending: false, state: 'current', from: 0, to: 0, missingBytes: 0, backupMissingBytes: 0, needsConsent: false }, attention: false }) })
    poll()
    const id = window.setInterval(poll, waiting ? 4000 : 60000)
    return () => { alive = false; clearInterval(id) }
  }, [state?.loggedIn, waiting])

  // Hell/Dunkel aus den Einstellungen des Benutzers uebernehmen
  useEffect(() => {
    if (!state?.loggedIn) return
    api.get('/api/settings/').then(s => storeTheme((s.theme as ThemeChoice) || 'system')).catch(() => {})
  }, [state?.loggedIn, round])

  const notify = useCallback((title: string, body?: string, intent: 'success' | 'error' | 'info' | 'warning' = 'success') =>
    // Gleiche Meldung noch sichtbar (etwa nach zehn schnellen Klicks): nicht noch einmal stapeln - die Kennung aus Art und Text
    // lässt den Toaster eine zweite gleiche nicht anzeigen
    dispatchToast(<Toast><ToastTitle>{title}</ToastTitle>{body && <ToastBody style={{ whiteSpace: 'pre-line' }}>{body}</ToastBody>}</Toast>,
      { intent, timeout: intent === 'error' ? 8000 : 3000, toastId: `${intent}|${title}|${body ?? ''}` }),
    [dispatchToast])
  const undoable = useCallback((title: string, undo: () => Promise<void>, area?: string) => {
    // Einheitliches Rückgängig (Kennung undoall): Leiste an festem Platz, Strg+Z, Liste der letzten Schritte
    if (undoAllOn()) { pushUndo(title, undo, area); return }
    const id = String(Date.now()) + Math.random()
    dispatchToast(<Toast><ToastTitle action={<FluentLink onClick={() => { dismissToast(id); undo().catch(e => notify(t('Fehler'), tError(e instanceof Error ? e.message : String(e)), 'error')) }}>{t('Rückgängig')}</FluentLink>}>{title}</ToastTitle></Toast>,
      { toastId: id, intent: 'success', timeout: 8000 })
  }, [dispatchToast, dismissToast, notify])
  // [feature:pdfconvert]
  // Meldung mit Befehlen (shell/actionToast.ts): bleibt länger stehen und wartet, solange der Mauszeiger darauf ruht
  useEffect(() => {
    setActionToast((title, body, actions) => {
      const id = String(Date.now()) + Math.random()
      dispatchToast(<Toast><ToastTitle>{title}</ToastTitle>{body && <ToastBody style={{ overflowWrap: 'anywhere' }}>{body}</ToastBody>}
        <ToastFooter>{actions.map(a => <FluentLink key={a.label} onClick={() => { dismissToast(id); a.run() }}>{a.label}</FluentLink>)}</ToastFooter></Toast>,
        { toastId: id, intent: 'success', timeout: 12000, pauseOnHover: true, pauseOnWindowBlur: true })
      return () => dismissToast(id)
    })
    return () => setActionToast(null)
  }, [dispatchToast, dismissToast])
  // [/feature:pdfconvert]
  // E-Mail-Link oder Kalender-Abo, mit dem dmOffice geöffnet wurde (?handle=, Kennung linkhandler): erst, wenn die Programme da sind
  const ready = !!state?.loggedIn && !!upd && !waiting
  useEffect(() => { if (ready) processHandle(notify) }, [ready, notify])
  const fail = useCallback((e: unknown) => {
    // Server nicht erreichbar: im Hintergrund (Fenster verdeckt, Rechner schläft) nicht melden - beim Zurückkommen lädt alles neu
    if (e instanceof OfflineError && document.hidden) return
    // Sitzung beendet (401 ohne Text vom Server): Die Anmeldeseite nennt den Grund, keine zusätzliche Fehlermeldung
    if (e instanceof ApiError && e.status === 401 && !e.data?.error) return
    notify(t('Fehler'), tError(e instanceof Error ? e.message : String(e)), 'error')
  }, [notify])

  if (!state) return <Center><Spinner /></Center>
  return (
    <>
      {/* Höchstens vier Meldungen übereinander; weitere warten, bis eine verschwindet */}
      <Toaster toasterId={toasterId} position="bottom-end" limit={4} />
      <UpdateBar />
      <PageMenu notify={notify} />
      {/* Schild mittig in der Titelleiste - ein eigener Streifen machte die Seite höher als das Fenster */}
      {state.demo && state.loggedIn && <div style={{ position: 'fixed', top: 6, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, pointerEvents: 'none', maxWidth: '60vw',
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: tokens.fontSizeBase100, padding: '1px 10px', borderRadius: 999,
        background: tokens.colorPaletteMarigoldBackground2, color: tokens.colorNeutralForeground1 }}>
        {t('Demo – alle Inhalte sind erfunden und werden jede Nacht zurückgesetzt.')}
      </div>}
      {state.setupNeeded ? <Setup onDone={load} needCode={state.setupCode} />
        : !state.loggedIn || !state.user ? <Login onDone={load} demo={state.demo} ended={state.ended} oidc={state.oidc} oidcOnly={state.oidcOnly} />
        : (
          <AppProvider value={{ me: state.user, notify, fail, refreshMe: load, undoable }}>
            {!upd ? <Center><Spinner /></Center> : waiting ? <UpdateGate state={upd} /> : <WithPrefs key={round}>{isMailWindow() ? <MailWindow />
              : <Shell />}</WithPrefs>}
            <TableSources /> {/* [feature:dmtable] */}
            {undoAllOn() && <UndoHost notify={notify} fail={fail} />}
            {relogin && <Login onDone={reloginDone} again={state.user.login} oidc={state.oidc} oidcOnly={state.oidcOnly} />}
            {!waiting && upd?.attention && !isMailWindow()
              && <UpdateAttention />}
          </AppProvider>
        )}
    </>
  )
}

function WithPrefs({ children }: { children: React.ReactNode }) {
  const value = usePrefsState()
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>
}

function Center({ children }: { children: React.ReactNode }) {
  const s = useStyles()
  return <div className={s.center}>{children}</div>
}

const brandName = 'dmOffice'

function Logo() {
  const s = useStyles()
  return (
    <div className={s.logo}>
      <img src={brandLogo(currentPrefs.accent)} width={36} height={36} alt="" />
      <Title2>{brandName}</Title2>
    </div>
  )
}

/** Fuss der Anmelde-/Einrichtungsseite: Sprache umschalten und Versionsnummer. */
function CardFooter() {
  const s = useStyles()
  const [version, setVersion] = useState('')
  useEffect(() => { fetch('/api/health').then(r => r.json()).then(r => setVersion(r.version ?? '')).catch(() => {}) }, [])
  return (
    <div className={s.foot}>
      <div className={s.langs}>
        {(['de', 'en'] as const).map(l => (
          <Button key={l} size="small" appearance={lang === l ? 'secondary' : 'subtle'} onClick={() => lang !== l && chooseLanguage(l)}>
            {l === 'de' ? 'Deutsch' : 'English'}
          </Button>
        ))}
      </div>
      {version && <span>dmOffice {version}</span>}
    </div>
  )
}

function Login({ onDone, demo, ended, again, oidc, oidcOnly }: { onDone: () => void; demo?: { login: string; password: string } | null; ended?: boolean
  /** Sitzung abgelaufen: Dialog über der Oberfläche, Anmeldename des bisherigen Kontos vorbelegt */
  again?: string
  /** Anmeldung über einen Identitätsanbieter: Beschriftung, null wenn nicht eingerichtet */
  oidc?: string | null; oidcOnly?: boolean }) {
  const s = useStyles()
  const [pwForm, setPwForm] = useState(false)
  const oidcStart = '/api/auth/oidc/start'
  // Demo-Server: Zugangsdaten schon eingetragen
  const [login, setLogin] = useState(again ?? demo?.login ?? '')
  const [password, setPassword] = useState(demo?.password ?? '')
  const [code, setCode] = useState('')
  // Zurück vom Identitätsanbieter, das Konto hat Zwei-Faktor: jetzt der Code (/?oidc2fa=1)
  const [oidcCode] = useState(() => new URLSearchParams(location.search).has('oidc2fa'))
  const [needCode, setNeedCode] = useState(oidcCode)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // autoFocus allein genügt nicht: Nach einem Klick auf „Anmelden“ geht der Fokus mit der gesperrten Schaltfläche verloren
  const codeInput = useRef<HTMLInputElement>(null)
  useEffect(() => { if (needCode && !busy) codeInput.current?.focus() }, [needCode, busy])
  const leaveOidcCode = () => { history.replaceState(null, '', location.pathname + location.hash) }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (oidcCode) {
        await api.post('/api/auth/oidc/2fa', { code })
        leaveOidcCode(); e2eForget(); onDone()
        return
      }
      const r = await api.post('/api/auth/login', { login, password, code: needCode ? code : undefined
      })
      if (r?.twoFactor) setNeedCode(true)
      else {
        e2eForget()   // Geraeteschluessel gehoert zum vorigen Benutzer dieses Browsers
        // Nimmt der Browser das Cookie nicht an, bliebe die Anmeldeseite sonst ohne Grund stehen
        const now = await api.get<{ loggedIn: boolean }>('/api/auth/state').catch(() => null)
        if (now && !now.loggedIn) setError(t('Die Anmeldung wurde angenommen, aber der Browser hat sie nicht gespeichert. Cookies für diese Adresse müssen erlaubt sein.'))
        else onDone()
      }
    } catch (err: any) {
      setError(err.message)
      if (err.data?.twoFactor) setCode('')
    } finally {
      setBusy(false)
    }
  }

  const Wrap = again ? Overlay : Center
  return (
    <Wrap>
      <form className={s.card} onSubmit={submit}>
        <Logo />
        {again && <MessageBar intent="warning" layout="multiline"><MessageBarBody>{t('Deine Sitzung ist abgelaufen. Nach der Anmeldung geht es an derselben Stelle weiter.')}</MessageBarBody></MessageBar>}
        {ended && <MessageBar intent="warning" layout="multiline"><MessageBarBody>{t('Du wurdest abgemeldet. Das geschieht, wenn die Sitzung abläuft oder der Admin Passwort oder Rolle deines Kontos ändert. Bitte melde dich neu an.')}</MessageBarBody></MessageBar>}
        {demo && <MessageBar intent="info"><MessageBarBody>{t('Demo-Zugang: Anmeldename „{login}“, Passwort „{password}“. Alles ist erfunden und wird jede Nacht zurückgesetzt.', { login: demo.login, password: demo.password })}</MessageBarBody></MessageBar>}
        {/* Anmeldung nur über den Anbieter: zuerst der Knopf, Anmeldename und Passwort nur für Administratoren */}
        {oidcOnly && oidc && !pwForm && !oidcCode && <>
          <Button appearance="primary" onClick={() => { e2eForget(); window.location.href = oidcStart }}>{t('Anmelden mit {name}', { name: oidc })}</Button>
          {/* Notzugang der Administratoren: unauffällig unten rechts */}
          <Button appearance="transparent" size="small" icon={<Key16Regular />} onClick={() => setPwForm(true)}
            aria-label={t('Anmeldung für Administratoren')} title={t('Anmeldung für Administratoren')}
            style={{ position: 'fixed', right: 12, bottom: 12, opacity: 0.45, minWidth: 0 }} />
        </>}
        {(!oidcOnly || !oidc || pwForm || oidcCode) && <>
        {!needCode ? (
          <>
            <Field label={t('Anmeldename')}><Input value={login} onChange={(_, d) => setLogin(d.value)} autoFocus autoComplete="username" /></Field>
            <Field label={t('Passwort')}><Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} autoComplete="current-password" /></Field>
          </>
        ) : (
          <>
            <Text>{t('Code aus der Authenticator-App – oder ein Wiederherstellungscode.')}</Text>
            <Field label={t('Code')}>
              <Input input={{ ref: codeInput }} value={code} onChange={(_, d) => setCode(d.value)} autoFocus inputMode="numeric" autoComplete="one-time-code" />
            </Field>
          </>
        )}
        {error && <MessageBar intent="error" layout="multiline"><MessageBarBody>{tError(error)}{!needCode && ' ' + t('Passwort vergessen? Der Admin deines dmOffice kann dir ein neues setzen.')}</MessageBarBody></MessageBar>}
        <Button appearance="primary" type="submit" disabled={busy}>{busy ? <Spinner size="tiny" /> : needCode ? t('Bestätigen') : t('Anmelden')}</Button>
        {needCode && <Button appearance="subtle" onClick={() => { if (oidcCode) { leaveOidcCode(); location.reload() } else { setNeedCode(false); setCode('') } }}>{t('Zurück')}</Button>}
        {/* Anmeldung über den Identitätsanbieter: ganze Seite zum Anbieter, zurück über /api/auth/oidc/callback */}
        {oidc && !needCode && <Button onClick={() => { e2eForget(); window.location.href = oidcStart }}>{t('Anmelden mit {name}', { name: oidc })}</Button>}
        </>}
        {again ? <Text size={200}>{t('Mit einem anderen Konto lädt dmOffice neu.')}</Text> : <CardFooter />}
      </form>
    </Wrap>
  )
}

/** Abgedunkelte Fläche über der Oberfläche für die erneute Anmeldung. */
function Overlay({ children }: { children: React.ReactNode }) {
  return <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 2000000, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(0, 0, 0, 0.4)' }}>{children}</div>
}

function Setup({ onDone, needCode }: { onDone: () => void; needCode?: boolean }) {
  const s = useStyles()
  const [login, setLogin] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [restore, setRestore] = useState(false)
  const codeFromHome = false

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== repeat) { setError(t('Die Passwörter sind verschieden.')); return }
    try {
      await api.post('/api/auth/setup', { login, displayName, password, code })
      onDone()
    } catch (err: any) {
      setError(err.message)
    }
  }

  if (restore) return <RestoreFromS3 needCode={needCode} presetCode={codeFromHome ? code : undefined} onBack={() => setRestore(false)} />
  return (
    <Center>
      <form className={s.card} onSubmit={submit}>
        <Logo />
        <Text>{t('Erster Start: Lege das Verwaltungskonto an. Weitere Benutzer kommen danach unter Verwaltung dazu.')}</Text>
        {needCode && !codeFromHome && (
          <Field label={t('Einrichtungscode')} hint={t('Steht im Server-Protokoll (docker logs).')}>
            <Input value={code} onChange={(_, d) => setCode(d.value)} autoFocus />
          </Field>
        )}
        <Field label={t('Anmeldename')} hint={t('a–z, 0–9, Punkt, Bindestrich')}>
          <Input value={login} onChange={(_, d) => setLogin(d.value)} autoFocus={!needCode || codeFromHome} />
        </Field>
        <Field label={t('Anzeigename')}><Input value={displayName} onChange={(_, d) => setDisplayName(d.value)} /></Field>
        <Field label={t('Passwort')} hint={t('mindestens 8 Zeichen')}><Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} /></Field>
        <Field label={t('Passwort wiederholen')}><Input type="password" value={repeat} onChange={(_, d) => setRepeat(d.value)} /></Field>
        {error && <MessageBar intent="error"><MessageBarBody>{tError(error)}</MessageBarBody></MessageBar>}
        <Button appearance="primary" type="submit">{t('Einrichten')}</Button>
        <Button appearance="subtle" onClick={() => setRestore(true)}>{t('Stattdessen aus dem Core-Backup wiederherstellen …')}</Button>
        <CardFooter />
      </form>
    </Center>
  )
}

/**
 * Ersteinrichtung: alles aus einer S3-Sicherung zurueckholen. Braucht denselben Hauptschluessel (DMOFFICE_MASTER_KEY)
 * wie das alte System. Danach startet der Server neu und holt die Dateiinhalte im Hintergrund.
 */
function RestoreFromS3({ needCode, presetCode, onBack }: { needCode?: boolean; presetCode?: string; onBack: () => void }) {
  const s = useStyles()
  const [f, setF] = useState({ code: presetCode ?? '', target: 's3', endpoint: '', region: '', bucket: '', prefix: 'dmoffice', accessKey: '', secretKey: '', webDavUrl: '', webDavUser: '', webDavPassword: '', folder: '' })
  const [stands, setStands] = useState<{ name: string; created: string; bytes: number }[] | null>(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ users: string[]; missing?: string[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (_: unknown, d: { value: string }) => setF(x => ({ ...x, [k]: d.value }))
  // Zugangsdaten für den Notfall (Verwaltung → Storage): eingefügt oder als Datei - der Server öffnet sie mit seinem Hauptschlüssel
  const [profile, setProfile] = useState('')
  const [filled, setFilled] = useState(false)
  // Zugangsdaten von Hand: erst auf Wunsch aufgeklappt (mit Wiederherstellungsschlüssel braucht man sie nicht)
  const [manual, setManual] = useState(false)
  const readProfile = async (text: string) => {
    setBusy(true); setError(null)
    try {
      // Gebraucht wird der Ort des Core-Backups (eigenes Ziel, sonst der Storage Extender) - die Dateien holt der Server danach selbst
      const p = (await api.post<{ core: Record<string, string | null> }>('/api/auth/restore/profile', { code: f.code, text })).core
      setF(x => ({ ...x, target: p.target ?? 's3', endpoint: p.endpoint ?? '', region: p.region ?? '', bucket: p.bucket ?? '', prefix: p.prefix ?? '', accessKey: p.accessKey ?? '',
        secretKey: p.secretKey ?? '', webDavUrl: p.webDavUrl ?? '', webDavUser: p.webDavUser ?? '', webDavPassword: p.webDavPassword ?? '', folder: p.folder ?? '' }))
      setFilled(true)
    } catch (e: any) { setError(e.message); setFilled(false) } finally { setBusy(false) }
  }
  const list = async () => {
    setBusy(true); setError(null)
    try {
      // [feature:sftptrust]
      if (f.target === 'webdav' && isSftp(f.webDavUrl) && !await ensureSftpTrust({ url: f.webDavUrl },
        { admin: true, endpoints: { hostKey: '/api/auth/restore/host-key', trust: '/api/auth/restore/trust-host', extra: { code: f.code } } })) return
      // [/feature:sftptrust]
      const r = await api.post<{ name: string; created: string; bytes: number }[]>('/api/auth/restore/list', f); setStands(r); setPick(r[0]?.name ?? '')
    }
    catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const run = async () => {
    setBusy(true); setError(null)
    try {
      // Vorab nennen, wie viele Dateien des Stands am Ziel fehlen - entscheiden muss der Admin
      const c = await api.post<{ checkedFiles: boolean; total: number; missing: number; damaged?: string[] }>('/api/auth/restore/check', { ...f, name: pick }).catch(() => null)
      // Datenbanken, die beim Sichern beschädigt waren, fehlen im Stand: Wer hier wiederherstellt, bekommt sie leer
      if (c?.damaged?.length && !await askConfirm('', t('In diesem Stand fehlen Datenbanken, die beim Sichern beschädigt waren: {list}. Sie wären danach leer. Ein älterer Stand kann sie noch enthalten. Trotzdem wiederherstellen?', { list: c.damaged.join(', ') }))) { setBusy(false); return }
      if (c?.checkedFiles && c.missing > 0 && !await askConfirm('', t('{missing} von {total} Dateien dieses Stands liegen nicht am Ziel. Trotzdem wiederherstellen?', { missing: c.missing, total: c.total }))) { setBusy(false); return }
      setDone(await api.post<{ users: string[]; missing?: string[] }>('/api/auth/restore/run', { ...f, name: pick }))
      // Der Server startet neu - warten, bis er wieder antwortet
      for (let i = 0; i < 90; i++) {
        await new Promise(r => setTimeout(r, 2000))
        try { const st = await api.get<{ setupNeeded?: boolean }>('/api/auth/state'); if (st.setupNeeded === false) { location.reload(); return } } catch { /* startet noch */ }
      }
    } catch (e: any) { setError(e.message); setBusy(false) }
  }
  if (done) return (
    <Center><div className={s.card}><Logo />
      <Text weight="semibold">{t('Wiederhergestellt')}</Text>
      <Text>{t('Benutzer: {list}. Der Server startet jetzt neu und holt danach die Dateiinhalte vom Ziel – das kann je nach Menge eine Weile dauern. Anmelden kannst du dich gleich mit deinem bisherigen Passwort.', { list: done.users.join(', ') })}</Text>
      {!!done.missing?.length && <MessageBar intent="warning" layout="multiline"><MessageBarBody>{t('Nicht im Stand, weil die Datenbank beim Sichern beschädigt war: {list}', { list: done.missing.join(', ') })}</MessageBarBody></MessageBar>}
      <Spinner size="small" label={t('Warte auf den Neustart …')} />
    </div></Center>
  )
  return (
    <Center>
      <div className={s.card}>
        <Logo />
        <Text weight="semibold">{t('Aus dem Core-Backup wiederherstellen')}</Text>
        <Text size={200}>{t('Nur mit demselben DMOFFICE_MASTER_KEY wie auf dem alten Server. Die Dateien holt dmOffice danach selbst.')}</Text>
        {needCode && !presetCode && <Field label={t('Einrichtungscode')} hint={t('Steht im Server-Protokoll (docker logs).')}><Input value={f.code} onChange={set('code')} autoFocus /></Field>}
        <Field label={t('Wiederherstellungsschlüssel (optional)')}>
          <Textarea value={profile} onChange={(_, d) => { setProfile(d.value); setFilled(false) }} rows={2} style={{ fontFamily: 'Consolas, monospace' }} />
        </Field>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button appearance="primary" disabled={busy || !profile.trim() || (needCode && !f.code.trim())} onClick={() => readProfile(profile)}>{t('Einlesen')}</Button>
          <Button disabled={busy || (needCode && !f.code.trim())} onClick={() => document.getElementById('restore-profile-file')?.click()}>{t('Datei wählen …')}</Button>
          <input id="restore-profile-file" type="file" accept=".txt,text/plain" hidden onChange={async e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) { const text = await file.text(); setProfile(text); readProfile(text) } }} />
        </div>
        {filled && <MessageBar intent="success"><MessageBarBody>
          {t('Passt zum Hauptschlüssel.')} {f.target === 's3' ? `${f.endpoint.replace(/^https?:\/\//, '')} · ${f.bucket}${f.prefix ? '/' + f.prefix : ''}` : f.target === 'webdav' ? f.webDavUrl : f.folder}
        </MessageBarBody></MessageBar>}
        {!filled && !manual && <Button appearance="transparent" size="small" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={() => setManual(true)}>{t('Ohne Wiederherstellungsschlüssel: Zugangsdaten eingeben …')}</Button>}
        {manual && !filled && <>
        <Field label={t('Wo liegt das Core-Backup?')}>
          <Select value={f.target} onChange={(_, d) => setF(x => ({ ...x, target: d.value }))}>
            <option value="s3">S3</option><option value="webdav">WebDAV</option><option value="folder">{t('Ordner auf dem Server')}</option>
          </Select>
        </Field>
        {f.target === 'webdav' && <>
          <Field label={t('Adresse')}><Input value={f.webDavUrl} onChange={set('webDavUrl')} placeholder="https://u123456.your-storagebox.de/dmoffice/" /></Field>
          <Field label={t('Benutzername')}><Input value={f.webDavUser} onChange={set('webDavUser')} autoComplete="off" /></Field>
          <Field label={t('Passwort')}><Input type="password" autoComplete="new-password" value={f.webDavPassword} onChange={set('webDavPassword')} /></Field>
        </>}
        {f.target === 'folder' && <Field label={t('Ordner')}><Input value={f.folder} onChange={set('folder')} placeholder="/backup" /></Field>}
        {f.target === 's3' && <>
        <Field label={t('Adresse')}><Input value={f.endpoint} onChange={set('endpoint')} placeholder="https://…" /></Field>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Field label={t('Region')} style={{ flex: '1 1 90px', minWidth: 0 }}><Input style={{ width: '100%', minWidth: 0 }} value={f.region} onChange={set('region')} /></Field>
          <Field label={t('Bucket')} style={{ flex: '1 1 90px', minWidth: 0 }}><Input style={{ width: '100%', minWidth: 0 }} value={f.bucket} onChange={set('bucket')} /></Field>
        </div>
        {/* Eigene Zeile - in drei Spalten bricht der Name um */}
        <Field label={t('Ordner im Bucket')}><Input value={f.prefix} onChange={set('prefix')} placeholder="dmoffice" /></Field>
        <Field label={t('Zugangsschlüssel (Key ID)')}><Input value={f.accessKey} onChange={set('accessKey')} autoComplete="off" /></Field>
        <Field label={t('Geheimer Schlüssel')}><Input type="password" autoComplete="new-password" value={f.secretKey} onChange={set('secretKey')} /></Field>
        </>}
        </>}
        <Button onClick={list} disabled={busy || (f.target === 's3' ? !f.endpoint || !f.bucket || !f.accessKey || !f.secretKey : f.target === 'webdav' ? !f.webDavUrl : !f.folder)}>{t('Core-Backups suchen')}</Button>
        {stands && (stands.length === 0 ? <Text>{t('Dort liegt kein Core-Backup.')}</Text> : (
          <Field label={t('backup|Stand')}>
            <Select value={pick} onChange={(_, d) => setPick(d.value)}>
              {stands.map(x => <option key={x.name} value={x.name}>{fmtStamp(x.created)} · {fmtSize(x.bytes)}</option>)}
            </Select>
          </Field>
        ))}
        {error && <MessageBar intent="error"><MessageBarBody>{tError(error)}</MessageBarBody></MessageBar>}
        {!!stands?.length && <Button appearance="primary" onClick={run} disabled={busy || !pick}>{busy ? t('Stelle wieder her …') : t('Diesen Stand wiederherstellen')}</Button>}
        <Button appearance="subtle" onClick={onBack} disabled={busy}>{t('Zurück zur Neueinrichtung')}</Button>
        <CardFooter />
      </div>
    </Center>
  )
}

/** Fuer die Verwaltung: irgendwo wartet eine Datenaenderung auf Platz oder Freigabe - unten einblenden, ein Klick fuehrt zum Assistenten. */
function UpdateAttention() {
  const s = useStyles()
  const narrow = useIsMobile()
  const open = () => {
    try { localStorage.setItem('dmoffice.admin.tab', 'updates') } catch { /* egal */ }
    if (location.hash.replace(/^#\/?/, '') === 'admin') location.reload()
    else location.hash = '#admin'
  }
  return (
    <MessageBar intent="warning" className={mergeClasses(s.attention, 'dm-nodrag')} layout={narrow ? 'multiline' : 'singleline'}>
      <MessageBarBody>{t('Eine Datenänderung wartet auf Platz oder deine Freigabe.')}</MessageBarBody>
      <MessageBarActions><Button size="small" appearance="primary" onClick={open}>{t('Öffnen')}</Button></MessageBarActions>
    </MessageBar>
  )
}

/** Neue Version auf dem Server: oben einblenden, ein Klick laedt neu. */
function UpdateBar() {
  const s = useStyles()
  const { update } = usePwa()
  // Handy: Text und Knopf untereinander, sonst ragt der Knopf aus dem Bild
  const narrow = useIsMobile()
  if (!update) return null
  return (
    <MessageBar intent="info" className={mergeClasses(s.update, 'dm-nodrag')} layout={narrow ? 'multiline' : 'singleline'}>
      <MessageBarBody>{t('Neue Version von dmOffice verfügbar.')}</MessageBarBody>
      <MessageBarActions><Button size="small" appearance="primary" onClick={applyUpdate}>{t('Neu laden')}</Button></MessageBarActions>
    </MessageBar>
  )
}
