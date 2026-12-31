// Postausgang des Chats im Browser (Version 2): Nachrichten, die ohne Verbindung zum Server abgeschickt wurden, bleiben
// im Browser (localStorage, je Benutzer) und gehen raus, sobald der Server wieder antwortet - beim Wiederverbinden,
// wenn der Browser wieder online ist und sonst alle 15 Sekunden.
import { useSyncExternalStore } from 'react'
import { api, ApiError, OfflineError } from '../api'
import { fromDevice } from './store'
import type { ChatMessage } from './store'

export interface OutMessage { id: string; user: string; room: number; text: string; replyTo?: number | null; created: number }

const KEY = 'dmoffice.chat.outbox'
const listeners = new Set<() => void>()

/** Was der Browser nicht speichern wollte (privater Modus, Speicher voll): nur in diesem Tab und nur für diese Sitzung */
let unsaved: OutMessage[] = []
/** Stand im Browser. Alle Tabs teilen ihn sich, deshalb vor jeder Änderung neu lesen. */
function saved(): OutMessage[] {
  try { const l = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(l) ? l : [] } catch { return [] }
}
let items: OutMessage[] = saved()

function refresh() {
  items = [...saved(), ...unsaved]
  listeners.forEach(l => l())
}

function add(o: OutMessage) {
  try { localStorage.setItem(KEY, JSON.stringify([...saved(), o])) } catch { unsaved = [...unsaved, o] }
  refresh()
}

function drop(id: string) {
  unsaved = unsaved.filter(o => o.id !== id)
  const now = saved()
  if (now.some(o => o.id === id)) try { localStorage.setItem(KEY, JSON.stringify(now.filter(o => o.id !== id))) } catch { /* bleibt liegen; der Server erkennt die Kennung */ }
  refresh()
}

/** Keine Verbindung: fetch scheitert ganz (api.ts meldet das als OfflineError) oder der Proxy findet den Server nicht. */
export const offline = (e: unknown) => e instanceof OfflineError || e instanceof TypeError || (e instanceof ApiError && [502, 503, 504].includes(e.status))

/**
 * Kennung einer Nachricht (sendId, Server: Core/SendId.cs, 16 bis 80 Zeichen aus A-Z, a-z, 0-9, - und _): einmal je Nachricht vor dem ersten
 * Versuch, bei jeder Wiederholung dieselbe. So entsteht die Nachricht nur einmal, auch wenn die Antwort verloren ging.
 */
export function newSendId(): string {
  // randomUUID gibt es nur bei https
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  const part = () => Math.random().toString(36).slice(2).padEnd(10, '0')
  return `${Date.now()}-${part()}-${part()}`
}

/**
 * Kennungen für Nachrichten, die der Benutzer nach einem Fehler selbst noch einmal sendet: Für denselben Inhalt (key) bleibt es dieselbe,
 * bis done meldet, dass die Nachricht angekommen ist.
 */
export function sendIds() {
  const ids = new Map<string, string>()
  return {
    of: (key: string) => { const id = ids.get(key) ?? newSendId(); ids.set(key, id); return id },
    done: (key: string) => { ids.delete(key) },
  }
}

/** Kennung eines wartenden Eintrags; bei zu kurzer aus einer älteren Version eine, die sich aus dem Eintrag ergibt */
const sendIdOf = (o: OutMessage) => /^[\w-]{16,80}$/.test(o.id) ? o.id : `web-${o.created}-${o.id}`

/** Adresse zum Senden einer Nachricht mit ihrer Kennung */
export const sendUrl = (room: number, sendId: string) => `/api/chat/rooms/${room}/messages?sendId=${encodeURIComponent(sendId)}`

/** In den Postausgang; id: Kennung, mit der der erste Versuch gesendet wurde (newSendId) */
export function queue(id: string, user: string, room: number, text: string, replyTo?: number | null) {
  add({ id, user, room, text, replyTo: replyTo ?? null, created: Date.now() })
  start()
}

export function cancel(id: string) { drop(id) }

/** In diesem Browser ist inzwischen ein anderer angemeldet (localData.ts, rememberUser): Dann ginge die Nachricht unter dessen Namen hinaus. */
function switched(user: string) {
  try { const now = localStorage.getItem('dmoffice.user'); return now !== null && now !== user } catch { return false }
}

/**
 * So lange (ms) hält ein Tab das Senden für die anderen auf. Eine Anfrage kann unbegrenzt dauern, etwa wenn dieser Tab auf die Anmeldung
 * wartet; danach darf ein anderer Tab senden. Kommen beide durch, erkennt der Server die Kennung.
 */
const HOLD = 60_000
async function atMost(work: Promise<void>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try { await Promise.race([work, new Promise<void>(done => { timer = setTimeout(done, ms) })]) } finally { clearTimeout(timer) }
}

let flushing = false
/** Endgültig abgelehnt (Unterhaltung weg, kein Zugriff, zu lang): noch einmal senden ändert daran nichts. */
const refused = (e: unknown): e is ApiError => e instanceof ApiError && [400, 403, 404, 413].includes(e.status)

/** Der Reihe nach senden. Lehnt der Server endgültig ab, fällt die Nachricht mit einer Meldung weg; bei allem anderen
 *  (keine Verbindung, abgemeldet, Serverfehler) bleibt sie liegen, der nächste Versuch kommt später.
 *  Bei mehreren Tabs sendet nur einer. Ohne https fehlt navigator.locks; dann verhindert die Kennung doppelte Nachrichten. */
export async function flush(user: string, onSent?: (m: ChatMessage) => void, onRefused?: (o: OutMessage, e: ApiError) => void) {
  if (flushing) return
  flushing = true
  try {
    let run: Promise<void> | undefined
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(KEY, { ifAvailable: true }, lock => {
        if (!lock) return
        run = sendAll(user, onSent, onRefused)
        return atMost(run, HOLD)
      })
      // Dieser Tab fängt nicht von vorn an, solange sein Versuch noch läuft
      await run
    }
    else await sendAll(user, onSent, onRefused)
  } finally { flushing = false }
}

async function sendAll(user: string, onSent?: (m: ChatMessage) => void, onRefused?: (o: OutMessage, e: ApiError) => void) {
  refresh()
  for (const o of items.filter(x => x.user === user)) {
    if (switched(user)) return
    // Inzwischen zurückgezogen oder von einem anderen Tab gesendet
    if (![...saved(), ...unsaved].some(x => x.id === o.id)) continue
    try {
      const m = await api.post<ChatMessage>(sendUrl(o.room, sendIdOf(o)), { text: o.text, replyTo: o.replyTo, ...fromDevice() })
      onSent?.(m)
    } catch (e) {
      if (!refused(e)) return
      onRefused?.(o, e)
    }
    drop(o.id)
  }
}

let me: string | null = null
let sent: ((m: ChatMessage) => void) | undefined
let turnedDown: ((o: OutMessage, e: ApiError) => void) | undefined
let timer: number | undefined
/** Automatisch weiterversuchen, solange etwas wartet. */
function start() {
  if (timer !== undefined || !me) return
  timer = window.setInterval(() => {
    if (!me || !items.some(o => o.user === me)) { window.clearInterval(timer); timer = undefined; return }
    flush(me, sent, turnedDown)
  }, 15000)
}

/** Einmal aus der Chat-Ansicht: wer angemeldet ist, wohin Gesendetes geht und wer Abgelehntes meldet; sofort versuchen. */
export function attach(user: string, onSent: (m: ChatMessage) => void, onRefused: (o: OutMessage, e: ApiError) => void) {
  me = user
  sent = onSent
  turnedDown = onRefused
  refresh()
  if (items.some(o => o.user === user)) { flush(user, onSent, onRefused); start() }
}

window.addEventListener('online', () => { if (me) flush(me, sent, turnedDown) })
// Ein anderer Tab hat vorgemerkt, gesendet oder beim Abmelden aufgeräumt (key null: alles gelöscht)
window.addEventListener('storage', e => {
  if (e.key !== KEY && e.key !== null) return
  refresh()
  if (items.some(o => o.user === me)) start()
})

export function useOutbox(): OutMessage[] {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => items)
}
