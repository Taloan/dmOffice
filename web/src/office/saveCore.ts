// Speichern von Dokument und Tabelle ohne React und ohne Fenster (doc/useFileSave.ts und TableEditor.tsx verbinden es mit dem Editor): So lässt
// sich jeder Ablauf prüfen. Beim gemeinsamen Bearbeiten speichert die Sitzung (session.ts); hier gibt es dann keinen Stand und nichts zu tun.
import { sha256 } from '@noble/hashes/sha2.js'

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
const RETRY = 15000

/** Stände, von denen offen ist, ob sie geschrieben sind, weil die Antwort fehlt. Gemerkt wird nur eine Prüfsumme: Ohne Verbindung sammeln sich viele an */
export function openSends() {
  const seen = new Map<string, boolean>(), key = (d: Uint8Array | string) => Array.from(sha256(typeof d === 'string' ? new TextEncoder().encode(d) : d), x => x.toString(16).padStart(2, '0')).join('')
  return {
    any: () => seen.size > 0, clear: () => seen.clear(),
    /** Der erste Versuch zählt: Nur der kann geschrieben haben */
    add: (d: Uint8Array | string, explicit = false) => { const k = key(d); if (!seen.has(k)) seen.set(k, explicit) },
    find: (d: Uint8Array | string) => { const e = seen.size ? seen.get(key(d)) : undefined; return e === undefined ? null : { explicit: e } },
  }
}
const statusOf = (e: unknown) => (e as { status?: unknown } | null)?.status
/** Klar abgelehnt, also nichts geschrieben. Bei 5xx kann ein Proxy davor geantwortet haben */
export const refused = (e: unknown) => { const s = statusOf(e); return typeof s === 'number' ? s >= 400 && s < 500 && s !== 408 : (e as Error)?.name === 'Gone' }
export const changedThere = (e: unknown) => statusOf(e) === 409

interface Source { read(): Promise<{ data: Uint8Array; etag: string }>; write(data: Uint8Array, etag: string, mime: string): Promise<string> }
/** Schreiben einer Word-, Excel- oder OpenDocument-Datei. Ihr Text nach dem Lesen gleicht dem gesendeten nicht Zeichen für Zeichen; ob nach
 * einer verlorenen Antwort der eigene Stand in der Datei steht, zeigen nur die Bytes */
export function safeWrite(src: Source) {
  const sends = openSends()
  return {
    unsure: () => sends.any(),
    /** Der Benutzer hat den Stand der Datei übernommen: Taucht ein früher gesendeter dort wieder auf, hat ihn jemand mit Absicht zurückgeholt */
    forget: () => sends.clear(),
    async write(data: Uint8Array, etag: string, mime: string): Promise<string> {
      for (let again = false; ; again = true) {
        try { const next = await src.write(data, etag, mime); sends.clear(); return next }
        catch (e) {
          if (!changedThere(e)) { if (!refused(e)) sends.add(data); throw e }
          if (again || !sends.any()) throw e
          const there = await src.read()
          if (!sends.find(there.data)) throw e
          etag = there.etag
        }
      }
    },
  }
}

export interface SaveOptions<T> {
  now: () => T
  same: (a: T, b: T) => boolean
  /** Text der Datei; wirft mit verständlicher Meldung, wenn sich der Stand nicht speichern lässt */
  write: (x: T) => string
  /** Schreibt, wenn die Datei noch etag hat, und liefert das neue; sonst ein Fehler mit status 409 */
  send: (text: string, etag: string, explicit: boolean, x: T) => Promise<string>
  fetch: () => Promise<{ etag: string; text: string }>
  /** Nach einem Fehler von send: Kann trotzdem geschrieben worden sein? Ohne: ja, außer bei klarer Ablehnung */
  unsure?: () => boolean
  /** Ein geladener oder als Kopie angelegter Stand gilt: Was send sich über frühere Versuche merkt, ist überholt */
  settled?: () => void
  /** true: nur auf Befehl speichern */
  manual: () => boolean
  /** Wartezeit bis zum automatischen Speichern. since: erste ungespeicherte Änderung, last: zuletzt gespeichert */
  delay: (x: { since: number; last: number; now: number }) => number
  onStart?: () => void
  onSaved?: () => void
  /** Eigene Behandlung eines Fehlers: Zustand danach, und kein neuer Versuch von selbst. null: melden und später noch einmal */
  failed?: (e: unknown, explicit: boolean) => SaveState | null
  onError: (e: unknown) => void
}

export function createSave<T>(opt: () => SaveOptions<T>, onState: (x: SaveState) => void, onAnswering: (on: boolean) => void = () => {}, retry = RETRY) {
  const sends = openSends()
  let state: SaveState = 'saved', live = true, etag = '', saved: { x: T } | null = null, sending: { x: T; forced: boolean } | null = null
  let since = 0, last = 0, timer: ReturnType<typeof setTimeout> | undefined
  /** single: Das laufende Speichern gilt nur einem Stand (Strg+S). auto: Der Stand in der Datei ist von selbst gespeichert. forced: schreiben, auch wenn der Inhalt gleich ist */
  let busy: Promise<boolean> | null = null, single = false, auto = false, forced = false
  const mark = (x: SaveState) => { state = x; if (live) onState(x) }
  /** Auch ohne Änderung ungespeichert, solange in der Datei ein Stand stehen kann, den man hier zurückgenommen hat: Er ist gerade unterwegs, oder
   * seine Antwort fehlt. Ist der Editor zu, gibt es nichts mehr zu speichern: Sein Inhalt ist dann weg, und ein noch laufendes Speichern schriebe
   * sonst das leere Blatt oder verworfene Änderungen hinterher */
  const dirty = () => live && !!saved && (forced || sends.any() || !!sending && (sending.forced || !opt().same(sending.x, opt().now())) || !opt().same(saved.x, opt().now()))

  /** done: text steht in der Datei. again: dort steht ein früherer eigener Stand. conflict: ein fremder */
  const put = async (text: string, explicit: boolean, x: T): Promise<'done' | 'again' | 'conflict'> => {
    try { etag = await opt().send(text, etag, explicit, x); auto = !explicit }
    catch (e) {
      if (!changedThere(e)) { if (!refused(e) && (opt().unsure?.() ?? true)) sends.add(text, explicit); throw e }
      const there = await opt().fetch(), own = sends.find(there.text)
      if (there.text !== text && !own) return 'conflict'
      etag = there.etag
      // Es bleibt vorgemerkt, dass dort ein anderer Stand steht als zuletzt gemeldet
      if (there.text !== text) return 'again'
      auto = !!own && !own.explicit
    }
    sends.clear()
    return 'done'
  }
  /** explicit: Strg+S, „Jetzt speichern“ oder Überschreiben ergibt immer eine eigene Version, aber nur vom Stand in diesem Augenblick. Was danach
   * kommt, wartet auf das automatische Speichern oder den nächsten Befehl */
  const loop = async (explicit: boolean): Promise<boolean> => {
    clearTimeout(timer)
    opt().onStart?.()
    try {
      while (dirty() || live && explicit && auto) {
        const x = opt().now(), text = opt().write(x), was = forced
        since = 0 // was ab jetzt dazukommt, zählt neu
        mark('saving')
        sending = { x, forced: was }; forced = false
        let done: 'done' | 'again' | 'conflict' | null = null
        try { done = await put(text, explicit, x) } finally { sending = null; if (done !== 'done') forced ||= was }
        if (done === 'conflict') { mark('conflict'); return false }
        if (done === 'again') continue
        saved = { x }; last = Date.now()
        if (live) opt().onSaved?.()
        if ((explicit || opt().manual()) && dirty()) { later(); return false }
        // Stammt der Stand dort von einem früheren automatischen Versuch, fehlt die eigene Version noch: ein Durchgang mehr
        if (explicit && !auto) break
      }
      mark('saved')
      return true
    } catch (e) {
      const own = opt().failed?.(e, explicit) ?? null
      mark(own ?? 'error')
      if (live && !own) { opt().onError(e); clearTimeout(timer); timer = setTimeout(() => void flush(), retry) }
      return false
    }
  }
  /** Hier steht wieder, was in der Datei steht: nichts mehr offen */
  const calm = () => { if (state === 'dirty' || state === 'error') { clearTimeout(timer); since = 0; mark('saved') } }
  /** true: Alles steht in der Datei */
  const flush = (explicit = false): Promise<boolean> => {
    if (state === 'conflict') return Promise.resolve(false)
    if (busy && explicit) return busy.then(() => flush(true))
    // Strg+S speichert nur den Stand von da; was seither dazukam, braucht (etwa beim Schließen) noch einen Durchgang
    if (busy) return single && !opt().manual() ? busy.then(() => flush()) : busy
    if (!dirty() && !(live && explicit && auto)) { calm(); return Promise.resolve(true) }
    single = explicit
    return busy = loop(explicit).finally(() => { busy = null })
  }
  const later = () => {
    if (state !== 'saving' || !sending) mark('dirty')
    clearTimeout(timer)
    if (!live || opt().manual()) return
    const now = Date.now()
    since ||= now
    timer = setTimeout(() => void flush(), opt().delay({ since, last, now }))
  }
  /** Nach jeder Änderung aufrufen */
  const changed = () => { if (state === 'conflict') return; if (dirty()) later(); else calm() }
  const settle = (tag: string, x: T) => { clearTimeout(timer); etag = tag; saved = { x }; since = 0; auto = forced = false; sends.clear(); opt().settled?.(); mark('saved') }

  let answering: Promise<void> | null = null
  return {
    flush, changed, dirty,
    state: () => state,
    /** Gibt es einen Stand, der beim erneuten Laden nicht verschwinden darf, bevor der neue da ist? */
    holds: () => !!saved,
    /** Geladen, oder als Kopie angelegt: x steht so in der Datei */
    opened: settle,
    /** Kein eigener Stand mehr (gemeinsames Bearbeiten, Laden gescheitert) */
    closed: () => { clearTimeout(timer); saved = null; since = 0; auto = forced = false; sends.clear(); opt().settled?.(); mark('saved') },
    /** Datei gilt als geändert, auch wenn der Inhalt gleich ist (neues Passwort) */
    touch: () => { forced = true; changed() },
    /** Konflikt: eigenen Stand über den anderen schreiben, dessen etag eben gelesen ist */
    overwrite: async (tag: string) => { if (state !== 'conflict') return; etag = tag; forced = true; mark('dirty'); await flush(true) },
    /** Antworten auf den Konflikt immer nur eine zur Zeit: Neben „Überschreiben“ lüde ein zweiter Klick auf „Anderen Stand laden“ diesen noch, wenn längst weitergearbeitet wird. Die Oberfläche sperrt so lange die Knöpfe (onAnswering) */
    answer: (f: () => Promise<unknown>): Promise<void> => {
      if (answering) return answering
      if (live) onAnswering(true)
      return answering = f().then(() => {}).finally(() => { answering = null; if (live) onAnswering(false) })
    },
    live: () => live, start() { live = true }, stop() { clearTimeout(timer); live = false },
  }
}
