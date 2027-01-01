// Aufrufe an den Server. Fehler kommen als { error } - als Exception mit dieser Meldung weiter.
// Alles unter /api laeuft im verschluesselten Umschlag (e2e.ts), wenn der Server ihn anbietet.
import { fileNameOf } from './files/saveRules'
import { e2eFetch as fetch } from './e2e'
import { lang, locale, t } from './i18n'
import { UnlockGate } from './unlockGate'

export class ApiError extends Error {
  status: number
  data: any
  constructor(message: string, status: number, data: any) {
    super(message)
    this.status = status
    this.data = data
  }
}

async function handle<T>(r: Response): Promise<T> {
  const type = r.headers.get('content-type') || ''
  const data = type.includes('json') ? await r.json().catch(() => null) : null
  if (!r.ok) {
    if (r.status === 401 && !location.pathname.startsWith('/login')) window.dispatchEvent(new Event('dmoffice:unauthorized'))
    // Ohne Text vom Server: ein verständlicher Satz statt nur der Nummer
    const fallback = r.status === 429 ? t('Zu viele Anfragen. Bitte kurz warten und erneut versuchen.')
      : r.status >= 500 ? t('Der Server hat einen Fehler gemeldet ({status}).', { status: r.status })
      : `${r.status} ${r.statusText}`
    throw new ApiError(data?.error || fallback, r.status, data)
  }
  return data as T
}

/**
 // [feature:journal]
 * Was der Server beim ersten Start anlegt, heißt deutsch („Persönlich“, „Kontakte“, „Mein Tagebuch“) - er kennt die Sprache der
 // [feature:journal:else]
 // * Was der Server beim ersten Start anlegt, heißt deutsch („Persönlich“, „Kontakte“) - er kennt die Sprache der
 // [/feature:journal]
 * Oberfläche nicht. Solange der Name unverändert ist, zeigt die Oberfläche ihn übersetzt.
 */
// [feature:journal]
const DEFAULT_NAMES: Record<string, string> = { personal: 'Persönlich', contacts: 'Kontakte', tagebuch: 'Mein Tagebuch' }
// [feature:journal:else]
// const DEFAULT_NAMES: Record<string, string> = { personal: 'Persönlich', contacts: 'Kontakte' }
// [/feature:journal]
function localizeDefaults<T>(url: string, data: T): T {
  // [feature:journal]
  if (lang !== 'en' || !Array.isArray(data) || !/^\/api\/(pim\/collections\/|journal\/journals)/.test(url)) return data
  return data.map(c => c && typeof c.name === 'string' && (DEFAULT_NAMES[c.uri] === c.name || (c.uri === undefined && c.name === 'Mein Tagebuch'))
  // [feature:journal:else]
  // if (lang !== 'en' || !Array.isArray(data) || !/^\/api\/pim\/collections\//.test(url)) return data
  // return data.map(c => c && typeof c.name === 'string' && DEFAULT_NAMES[c.uri] === c.name
  // [/feature:journal]
    ? { ...c, name: t(c.name) } : c) as T
}

/**
 * Tresor geschlossen: Antwortet der Server mit 423 { locked: "tresor" }, zeigt der gemeinsame Dialog „Tresor öffnen“ und die
 * Anfrage läuft danach noch einmal (Handler setzt die Shell).
 */
let unlockHandler: ((area: string) => Promise<boolean>) | null = null
export function setUnlockHandler(h: (area: string) => Promise<boolean>) { unlockHandler = h }
// Nur eine Eingabe darf den Dialog auslösen, nie ein Abruf im Takt (unlockGate.ts)
const unlockGate = new UnlockGate(performance.now())
if (typeof window !== 'undefined') for (const e of ['pointerdown', 'keydown', 'hashchange']) window.addEventListener(e, () => unlockGate.touch(performance.now()), true)

/**
 * Sitzung abgelaufen: Antwortet der Server mit 401 ohne Text, meldet sich die Person im Dialog über der Oberfläche neu an
 * und die Anfrage läuft danach noch einmal (Handler setzt App.tsx). Anderes Konto: App.tsx lädt neu.
 */
let reauthHandler: (() => Promise<boolean>) | null = null
export function setReauthHandler(h: (() => Promise<boolean>) | null) { reauthHandler = h; pendingReauth = null }
/** Läuft gerade die Neuanmeldung: alle weiteren Anfragen warten darauf, statt ohne Anmeldung beim Server anzukommen.
 *  Sonst zählen regelmäßige Abrufe als Anfragen ohne Anmeldung, und die Bremse des Servers sperrt am Ende auch das Anmelden. */
let pendingReauth: Promise<boolean> | null = null
export function reauthPending() { return pendingReauth }
/** Neuanmeldung anstoßen (oder der laufenden beitreten); bis sie fertig ist, warten alle Anfragen. */
export function requestReauth() { return reauth() }
function reauth(): Promise<boolean> {
  if (!pendingReauth && reauthHandler) pendingReauth = reauthHandler().finally(() => { pendingReauth = null })
  return pendingReauth ?? Promise.resolve(false)
}
export async function afterLogin(url: string, r: Response, again: () => Promise<Response>): Promise<Response> {
  if (r.status !== 401 || !reauthHandler || url.startsWith('/api/auth/')) return r
  if ((await r.clone().json().catch(() => null))?.error) return r
  return await reauth() ? again() : r
}

/** Der Server war nicht erreichbar (Netz weg, Rechner aufgewacht, Server startet neu) - statt „Failed to fetch“ des Browsers. */
export class OfflineError extends Error {
  constructor() { super('Keine Verbindung zum Server.') }
}

async function reach(url: string, init: RequestInit): Promise<Response> {
  try { return await fetch(url, { credentials: 'same-origin', ...init }) }
  catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    // Abrufe nach einem kurzen Aussetzer einmal wiederholen; Schreibendes nicht (es könnte schon angekommen sein)
    if ((init.method ?? 'GET') === 'GET') {
      await new Promise(res => setTimeout(res, 1500))
      try { return await fetch(url, { credentials: 'same-origin', ...init }) } catch { /* unten */ }
    }
    throw new OfflineError()
  }
}

/** Umschreiben von Adressen vor dem Abruf (etwa das gewählte Buch in Finanzen); Bereiche tragen sich selbst ein. */
export const urlRewrites: ((url: string) => string)[] = []
/** Adresse, wie sie abgerufen wird - auch für window.open und Links. */
export const apiUrl = (url: string) => urlRewrites.reduce((u, f) => f(u), url)

async function send(url: string, init: RequestInit): Promise<Response> {
  url = apiUrl(url)
  const sent = performance.now()
  if (pendingReauth && !url.startsWith('/api/auth/')) await pendingReauth
  const r = await afterLogin(url, await reach(url, init), () => reach(url, init))
  // [feature:savemode]
  if (r.ok && /^(PUT|PATCH)$/.test(init.method ?? '') && featureOn('savemode')
  ) window.dispatchEvent(new Event('dmoffice:saved'))
  // [/feature:savemode]
  // Termine und Aufgaben geändert: die Erinnerungen der Oberfläche (Notifier) gleich neu laden
  if (r.ok && /^(POST|PUT|PATCH|DELETE)$/.test(init.method ?? '') && url.startsWith('/api/pim/')) window.dispatchEvent(new Event('dmoffice:pim-saved'))
  if (r.status !== 423 || !unlockHandler || !unlockGate.allows(init.method ?? 'GET', sent)) return r
  const area = (await r.clone().json().catch(() => null))?.locked
  if (typeof area !== 'string') return r
  if (await unlockHandler(area)) return reach(url, init)
  unlockGate.dismissed()
  return r
}

/** Demo-Server (play.dmoffice.de): kommt mit /api/auth/state; blendet den APK-Download aus. */
export const demoMode = { on: false }

/** Release-Liste: in dieser Version nicht freigeschaltete Funktionen (kommt mit /api/auth/state, Server: Core/Features.cs). */
export const features = { off: new Set<string>() }
/** Ist die Funktion (z. B. „vault“, „dms“) in dieser Version freigeschaltet? */
export const featureOn = (id: string) => !features.off.has(id)

/** Öffentliche Adresse des Servers aus der Verwaltung (kommt mit /api/auth/state, Server: Core/PublicAddress.cs); null: keine. */
export const server = { publicUrl: null as string | null }
/** Adresse für Links, die andere öffnen (Freigabelinks, Notfallzugang): die öffentliche Adresse, sonst die im Browser. */
export const publicOrigin = () => server.publicUrl || location.origin

export const api = {
  get: <T = any>(url: string) => send(url, {}).then(r => handle<T>(r)).then(d => localizeDefaults(url, d)),
  post: <T = any>(url: string, body?: unknown) =>
    send(url, {
      method: 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(r => handle<T>(r)),
  /** headers: zusätzliche Kopfzeilen (etwa If-Match für die Versionsprüfung) */
  put: <T = any>(url: string, body?: unknown, headers?: Record<string, string>) =>
    send(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}) })
      .then(r => handle<T>(r)),
  patch: <T = any>(url: string, body?: unknown) =>
    send(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
      .then(r => handle<T>(r)),
  /** body: optionaler JSON-Rumpf (etwa eine Signatur) */
  del: <T = any>(url: string, body?: unknown) =>
    send(url, body === undefined ? { method: 'DELETE' }
      : { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => handle<T>(r)),
  putBlob: <T = any>(url: string, body: Blob, headers?: Record<string, string>) =>
    send(url, { method: 'PUT', headers: { 'Content-Type': body.type || 'application/octet-stream', ...headers }, body }).then(r => handle<T>(r)),
  form: <T = any>(url: string, form: FormData) =>
    send(url, { method: 'POST', body: form }).then(r => handle<T>(r)),
  /** Datei zum Herunterladen abrufen: Inhalt und der Name, den der Server nennt. Fehler wie bei den übrigen Aufrufen statt einer eigenen Seite. */
  file: async (url: string, form?: FormData): Promise<{ name: string; data: Blob }> => {
    const r = await send(url, form ? { method: 'POST', body: form } : {})
    if (!r.ok) await handle(r)
    return { name: fileNameOf(r.headers.get('Content-Disposition')), data: await r.blob() }
  },
  /** Datei abrufen (PDF, Dokument); Fehler wie bei den übrigen Aufrufen. onBytes: bisher empfangene Byte; wirft es, bricht der Abruf ab. */
  blob: async (url: string, onBytes?: (n: number) => void): Promise<Blob> => {
    const r = await send(url, {})
    if (!r.ok) await handle(r)
    if (!onBytes || !r.body) return r.blob()
    const parts: BlobPart[] = [], reader = r.body.getReader()
    let n = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        parts.push(value); n += value.length
        onBytes(n)
      }
    } catch (e) { void reader.cancel().catch(() => {}); throw e }
    return new Blob(parts, { type: r.headers.get('Content-Type') ?? '' })
  },
}

/** Anfrage mit Neuanmeldung und Umschlag, aber ohne Auswertung: Status und Inhalt liest der Aufrufer. `quiet`: ohne Neuanmeldung; läuft gerade eine, entfällt die Anfrage. */

export const q = (params: Record<string, string | number | boolean | undefined | null>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')

// ---------------- Typen ----------------

export interface Me {
  id: string; login: string; displayName: string; isAdmin: boolean; twoFactor: boolean
  /** Audiothek eingeschaltet (Verwaltung) und für diesen Benutzer da */
  audio?: boolean
  /** Mit OIDC verknüpft: Passwort verwaltet der Anbieter */
  oidcLinked?: boolean
}

export interface Addr { name?: string | null; address: string }

export interface Account { id: string; name: string; email: string; displayName: string; signature: string; language?: 'de' | 'en'; trashDays?: number; junkDays?: number; storage?: 'full' | 'slim'; isDefault?: boolean
  /** Posteingang in „Alle Posteingänge“ (Kennung „unifiedpick“) */
  inUnified?: boolean
  /** Verwaltetes Postfach (Kennung „mailserver“): Aliase, als die gesendet werden darf; vom Admin gesperrt */
  aliases?: string[] | null; locked?: boolean }

/** Standard-Mailkonto (Einstellungen → Konten, Kennung „defaultaccount“), sonst das erste der Liste. */
export const defaultAccount = <T extends { id?: string; isDefault?: boolean }>(accounts: T[]): T | undefined =>
  (featureOn('defaultaccount') ? accounts.find(a => a.isDefault) : undefined) ?? accounts[0]

/** Konto für eine neue Mail: das des gewählten Ordners; ohne Auswahl oder in kontoübergreifenden Ordnern
 *  (Alle Posteingänge, Markiert, Suchordner, Kategorien, Postausgang) das Standard-Mailkonto. */
export const composeAccount = (sel: { account: string; folder: string } | null | undefined, accounts: Account[]) =>
  sel && !sel.folder.startsWith('__') && !sel.folder.startsWith('sf:') && !sel.folder.startsWith('cat:') && accounts.some(a => a.id === sel.account)
    ? sel.account : defaultAccount(accounts)?.id ?? ''

export interface Folder {
  path: string; name: string; delimiter: string; special: string | null; selectable: boolean
  unread: number; total: number; synced: string | null
}

export interface MailItem {
  id: number; account: string; folder: string; uid: number; messageId?: string; subject: string
  from: Addr | null; to: Addr[]; cc: Addr[]; date: string; size: number
  seen: boolean; flagged: boolean; answered: boolean; forwarded: boolean; hasAttachments: boolean
  preview: string; spam: number | null; cached: boolean; keywords: string[]
  /** Nur in Suchergebnissen: gefunden im Inhalt dieses Anhangs (Ausschnitt mit Markierungen, shell/Snippet) */
  match?: { name: string; part: number; method: string; snippet: string } | null
  /** An diesen Catchall-Alias gegangen (Mail/CatchallAliases.cs) */
  alias?: string | null
  /** open, blocked oder unknown (Adresse der Domain, nicht in der Liste) */
  aliasState?: 'open' | 'blocked' | 'unknown' | null
  /** Nur bei „Ähnliche Mails“ (Mail/SimilarMail.cs): 1 sehr ähnlich, 2 ähnlich, 3 entfernt ähnlich */
  similar?: number | null
  // [feature:mailthreads]
  /** Als Unterhaltungen: Schlüssel, Zahl der Mails und der ungelesenen (kontoweit, auch Gesendet) */
  threadKey?: string; threadCount?: number; threadUnread?: number
  /** Nur in der Liste: aufgeklappte Mail dieser Unterhaltung (Schlüssel) */
  member?: string
  // [/feature:mailthreads]
}

export interface Attachment { index: number; name: string; mime: string; size: number; inline: boolean }

// [feature:fraudbox]
/** Kasten „andere dmOffice-Benutzer“ (Mail/FraudShare.List.cs). who: others - count andere (more: mehr als so viele); own - nur du; unsure - nicht sicher zu sagen */
export interface FraudBoxInfo { cls: 'junk' | 'phishing'; who: 'others' | 'own' | 'unsure'; count: number; more: boolean; confirmed: boolean }
// [/feature:fraudbox]

export interface Message {
  account: string; uid: number; folder: string; subject: string; from: Addr | null
  to: Addr[]; cc: Addr[]; bcc: Addr[]; replyTo: Addr[]; date: string
  html: string; hasRemoteImages: boolean; text: string; attachments: Attachment[]
  messageId?: string; inReplyTo?: string; references: string[]; seen: boolean; flagged: boolean
  spam: number | null; cached: boolean; imagesAllowed: boolean; imagesTrusted: boolean
  /** Junk: Bilder und Links gesperrt, bis die Mail als "Kein Junk" im Posteingang liegt */
  junk?: boolean
  /** Newsletter: Abmeldewege aus List-Unsubscribe; oneClick erledigt der Server */
  unsubscribe?: { url?: string | null; mailto?: string | null; oneClick: boolean } | null
  /** Phishing-Merkmale (Mail/PhishCheck.cs): Warnbalken */
  phish?: PhishFinding[] | null
  // [feature:fraudshare]
  /** Von anderen dmOffice-Benutzern gemeldet (Mail/FraudShare.cs); fehlt ohne Teilnahme oder Befund */
  fraud?: { cls: 'junk' | 'phishing'; count: number; more: boolean } | null
  /** Eigener Meldestand (Klappe „Melden“); fehlt ohne Teilnahme */
  report?: { own: 'junk' | 'phishing' | 'good' | null; flagged: boolean; reportable: boolean } | null
  // [/feature:fraudshare]
  fraudBox?: FraudBoxInfo | null // [feature:fraudbox]
  /** Kopfzeile List-Id (Newsletter, Mailinglisten) */
  listId?: string | null
  /** Nur Text, kein HTML-Teil (Kennung mailplain) */
  plain?: boolean
  /** Aufbau zu umfangreich: html enthält nur den Text, ohne Gestaltung, Bilder und Links */
  textOnly?: boolean
  /** OpenPGP: signiert (mime, inline) oder Schlüssel dabei (key) - Prüfung über /signature (mail/Pgp.tsx) */
  pgp?: 'mime' | 'inline' | 'key' | null
  /** Mail war verschlüsselt (Kennung pgpdecrypt): entschlüsselt, kein passender Schlüssel oder nicht lesbar */
  encrypted?: 'ok' | 'nokey' | 'error' | null
  /** Tracker-Schutz (Kennung mailtrackers): entfernte Zählpixel, bereinigte Links; fehlt, wenn aus */
  trackers?: { pixels: number; links: number } | null
  /** An diesen Catchall-Alias gegangen; aliasReply: Antworten darf sie als Absender nehmen */
  alias?: string | null; aliasReply?: boolean; aliasState?: 'open' | 'blocked' | 'unknown' | null
  /** Antworten von (Kennung catchalldomains): aus diesem Mailkonto statt aus dem der Mail */
  replyAccount?: string | null // [feature:catchalldomains]
  /** Helpdesk hat sie in den Kein-Ticket-Ordner gelegt (Kennung hdnoticket): Grund als Code */
  /** Entwurf: Dateien der Ablage und Namen der Anhänge, die als Freigabelink gehen sollen */
  draftLinks?: { paths: { path: string; name: string; size: number }[]; uploads: string[] } | null
  /** Karten über dem Text (Lieferung, Einladung); fehlt bei Junk und bei älteren Servern - dann fragt die Karte selbst nach */
  cards?: { smart: SmartEntry[]; invite?: MailInvite | null } | null
}

/** Lieferung oder Buchung aus einer Mail (Mail/SmartMail.cs) */
export interface SmartEntry { kind: string; title: string; start: string; end: string | null; allDay: boolean; location?: string | null; details?: string | null; inCalendar: boolean }

/** Einladung aus der Mail (vom Server ausgewertet, iTIP). */
export interface MailInvite {
  method: 'REQUEST' | 'CANCEL' | 'REPLY' | 'PUBLISH' | string
  uid: string; title: string; start: string | null; end: string | null; allDay: boolean
  location?: string | null; organizerName?: string | null; organizerEmail?: string | null; recurring: boolean
  myStatus?: string | null; calendarId?: number | null; calendarName?: string | null; outdated: boolean
  conflicts: string[]; replyFrom?: string | null; replyStatus?: string | null
  /** Eigene Einladung: keine Antwortknöpfe, stattdessen die Teilnehmer */
  mine?: boolean; attendees?: { name: string; status: string }[] | null
}

/** kind: auth (domain, detail dmarc|spf), link (shown, target), lookalike (domain, like, detail sender|link|mixed),
 * newsender (domain = Absenderadresse, target). strong: allein schon Grund zur Warnung */
export interface PhishFinding {
  // [feature:phish23]
  kind: 'auth' | 'link' | 'lookalike' | 'newsender' | 'virus' | 'freemail-org' | 'hosted' | 'myaddress' | 'pressure'
    | 'impersonate' | 'brandlogo' | 'redirect' | 'lure' | 'filler'
    | 'replyto' // [feature:phishreplyto]
    | 'toself' // [feature:mailtoself]
    | 'fraudshare' // [feature:fraudshare]
  strong: boolean
  // [feature:phish23:else]
  // kind: 'auth' | 'link' | 'lookalike' | 'newsender' | 'virus' | 'freemail-org' | 'hosted' | 'myaddress' | 'pressure'; strong: boolean
  // [/feature:phish23]
  domain?: string | null; shown?: string | null; target?: string | null; like?: string | null; detail?: string | null
}

export interface Collection { id: number; uri: string; name: string; color: string | null; description: string | null; components: string[]; count: number; events?: number; tasks?: number
  /** Abonniert (webcal/ics): nur lesbar, wird regelmaessig neu geholt */
  subscription?: { url: string; interval: number; lastFetch: string | null; lastError: string | null } | null
  /** Mit einem Microsoft-Konto verbunden (Graph): beschreibbar, Abgleich in beide Richtungen, eigener Abschnitt je Konto */
  graph?: { account: string; email: string; name?: string; kind: 'calendar' | 'contacts' | 'tasks'; lastSync: string | null; lastError: string | null; pending: number } | null
  /** Aufgabenlisten: normale Liste, Einkaufsliste oder Checkliste */
  listType?: 'tasks' | 'shop' | 'check' | null
  /** Art des Kalenders (nur Web, Besitzer bestimmt): 'normal' oder 'meal' (Essensplan); spaeter weitere. Null bei reinen Aufgabenlisten */
  calendarKind?: string | null
  /** Geteilt: mit wem (eigene Liste) bzw. wem sie gehoert (mit mir geteilt, Id negativ) */
  sharedWith?: { id: string; name: string; readOnly?: boolean; level?: string }[] | null
  owner?: string | null
  /** Eigene Sammlung oder mit Bearbeitungsrecht geteilt; false: nur lesbar */
  canWrite?: boolean
  /** Nur gezeigt (Version 2): ansehen in dmOffice, kein Export, keine Kopie */
  showOnly?: boolean
  /** Standard-Erinnerung des Kalenders (calremdefault, nur eigene) */
  remind?: CalendarRemindDefault | null }
export { may, type Right } from './rights'
/** „Nicht mehr anzeigen“ für Geteiltes; Listen und Kalender eines Teams folgen dem Team. */
export const canLeaveShared = (x: { id: number; team?: string | null }) => !x.team

/**
 * Erinnerung: Minuten vor Beginn; ganztägig vor 9:00 des Tages. at (ganztägig „N Tage vorher um HH:MM“): vor 0:00 des Tages
 * (360 = Vortag 18:00, negativ = am Tag). list: Aufgabe in dieser Liste (calremtask).
 */
export interface RemindRule { minutes: number; list?: number | null; at?: boolean }
export interface CalendarRemindDefault { reminders: RemindRule[]; rules: { contains: string; reminders: RemindRule[] }[] }

export interface CalEvent {
  id: string; calendar: number; uri: string; etag: string; uid?: string; title: string; location?: string
  description?: string; start: string; end: string; allDay: boolean; recurring: boolean; rRule?: string
  recurrenceId?: string; status?: string; reminder?: number | null; busy: boolean; categories: string[]; url?: string
  /** false: der Kalender ist nur lesend mit mir geteilt */
  canWrite?: boolean
  /** Teilnehmer mit Antwort (NEEDS-ACTION, ACCEPTED, TENTATIVE, DECLINED) und Organisator (Mailadresse) */
  attendees?: Attendee[] | null
  organizer?: string | null
  /** Essensplan: sync_id der Rezeptnotiz */
  recipe?: string | null
  /** calremind: eigene Erinnerungen; null = Standard des Kalenders gilt; fehlt, wenn die Kennungen aus sind */
  reminders?: RemindRule[] | null
  /** calremshared: nur lesend geteilt oder geteiltes Abo - meine eigenen Erinnerungen; null = die des Besitzers gelten */
  myReminders?: RemindRule[] | null
}

export interface Attendee { email: string; name?: string | null; status?: string }

export interface Task {
  id: string; list: number; uri: string; etag: string; uid?: string; title: string; description?: string | null
  due?: string | null; dueAllDay: boolean; start?: string | null; completed: boolean; completedAt?: string | null
  priority: number; percent: number; status?: string | null; categories: string[]; parent?: string | null; created: string
  /** Einkaufs-/Checkliste: Artikel, Menge, Einheit, Abteilung */
  item?: string | null; qty?: string | null; unit?: string | null; section?: string | null
  /** Zugewiesen an (Version 2): Benutzer-Id aus den Leuten der Liste; leer = niemand */
  assignee?: string | null
}

export interface TypedValue { type: string; value: string }
export interface Address { type: string; street: string; city: string; region: string; zip: string; country: string }
export interface Contact {
  id: string; book: number; uri: string; etag: string; uid?: string; displayName: string
  prefix: string; given: string; additional: string; family: string; suffix: string; nickname: string
  org: string; department: string; title: string; emails: TypedValue[]; phones: TypedValue[]
  addresses: Address[]; urls: string[]; birthday?: string | null; note: string; categories: string[]; photo?: string | null
  /** VIP: Benachrichtigungen "nur VIPs" in der App und Prio-Posteingang */
  vip?: boolean
  moveTo?: number
}

// Mit Dezimalzeichen der Sprache (3,1 GB bzw. 3.1 GB). Erst beim ersten Aufruf anlegen: api und i18n laden sich gegenseitig,
// beim Laden dieses Moduls ist locale noch nicht gesetzt
let sizeFmt: [Intl.NumberFormat, Intl.NumberFormat] | null = null
export const fmtSize = (n: number) => {
  const [noDecimal, oneDecimal] = sizeFmt ??= [new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }), new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })]
  // Ab 1000 die nächste Einheit: 1.023,6 MB heißt 1,0 GB
  return n < 1000 ? `${n} B` : n < 1000 * 1024 ? `${noDecimal.format(n / 1024)} KB`
    : n < 1000 * 1024 ** 2 ? `${oneDecimal.format(n / 1024 / 1024)} MB`
    : n < 1000 * 1024 ** 3 ? `${oneDecimal.format(n / 1024 / 1024 / 1024)} GB` : `${oneDecimal.format(n / 1024 ** 4)} TB`
}

export const addrText = (a?: Addr | null) => (a ? (a.name ? `${a.name}` : a.address) : '')
export const addrFull = (a: Addr) => (a.name ? `${a.name} <${a.address}>` : a.address)
