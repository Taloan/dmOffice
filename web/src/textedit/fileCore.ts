// Laden, Speichern und Konflikte einer Textdatei, ohne React und ohne Fenster (useTextFile.ts verbindet es mit dem Editor): so lässt sich
// jeder Ablauf prüfen. Zustände und Wartezeiten wie bei Dokumenten und Tabellen (useFileSave).
//
// Zwei Regeln gegen verlorenen Text: Was im Editor steht, verschwindet nur durch einen neu geladenen Stand, und den gibt es erst, wenn er
// ganz da ist und seit der Frage an den Benutzer nichts getippt wurde. Scheitert das Laden, bleibt alles, wie es war, auch ein Konflikt.
import type { Encoded, Unfit } from './bytes.ts'
import { openSends, send } from './sends.ts'
import type { TextSource } from './source.ts'

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
/** Höchstens einmal je Minute; der Server bündelt automatisches Speichern zu wenigen Versionen. Schließen und Wegwechseln speichern sofort */
export const TIMES = { after: 3000, every: 60000, retry: 15000 }

/** T: Stand im Editor. H: wie geladen werden soll (etwa in welcher Kodierung); gilt nur für dieses eine Laden */
export interface FileOptions<T, H> {
  source: TextSource
  /** Stand zum Speichern */
  now: () => T
  same: (a: T, b: T) => boolean
  /** Bytes des Stands; ok false: Ein Zeichen passt nicht in die Kodierung, dann wird nichts geschrieben */
  bytes: (x: T) => Encoded
  /** Geladene Bytes in den Editor übernehmen; wirft mit verständlicher Meldung, wenn sie sich nicht öffnen lassen */
  loaded: (data: Uint8Array, how?: H) => void
  /** true: nur auf Befehl speichern */
  manual: () => boolean
  /** Kürzester Abstand beim automatischen Speichern, wenn er vom üblichen abweicht (auf dem Gerät kostet es keine Übertragung) */
  every?: () => number | undefined
  onError: (e: unknown) => void
  /** Kopie unter diesem Namen angelegt */
  onCopied: (name: string) => void
  /** Nichts geschrieben, weil ein Zeichen nicht in die Kodierung passt. explicit: Der Benutzer wollte gerade speichern */
  onUnfit: (bad: Unfit, explicit: boolean) => void
  /** Der Server nimmt den Stand nicht mehr an, und das bleibt so: Schreibrecht entzogen oder Datei gelöscht. Dann hilft nur eine Kopie */
  onLost: (why: Lost, explicit: boolean) => void
  /** Während des Ladens wurde getippt: Soll der geladene Stand das ersetzen? */
  mayDiscard: () => Promise<boolean>
}
export type Lost = 'right' | 'gone'
const lostBy = (e: unknown): Lost | null => { const s = (e as { status?: unknown } | null)?.status; return s === 403 ? 'right' : s === 404 ? 'gone' : null }
export interface FileView { ready: boolean; error: unknown; state: SaveState }

const newId = () => Math.random().toString(36).slice(2, 10)

export function createFile<T, H>(opt: () => FileOptions<T, H>, onView: (v: FileView) => void, times = TIMES) {
  let view: FileView = { ready: false, error: null, state: 'saved' }, live = true
  let etag = '', saved: { x: T } | null = null, sending: { x: T } | null = null, last = 0, timer: ReturnType<typeof setTimeout> | undefined
  /** single: Das laufende Speichern gilt nur einem Stand (Strg+S) */
  let busy: Promise<boolean> | null = null, single = false, loading: Promise<boolean> | null = null
  /** Kennung dieser Bearbeitung; auto: Der Stand in der Datei ist von selbst gespeichert. forced: schreiben, auch wenn hier nichts geändert ist */
  let sitting = '', auto = false, forced = false, unfit: Unfit | null = null, lost: Lost | null = null
  const sends = openSends()
  const set = (v: Partial<FileView>) => { view = { ...view, ...v }; if (live) onView(view) }
  const mark = (state: SaveState) => { if (view.state !== state) set({ state }) }
  /** Auch ohne Änderung ungespeichert, solange offen ist, ob ein früherer Versuch geschrieben hat: In der Datei kann ein Stand stehen, den
   * man hier inzwischen zurückgenommen hat. Dasselbe gilt für einen Stand, der gerade unterwegs ist. Ist der Editor zu (live false), gibt es nichts mehr zu speichern: Sein Text ist dann schon weg,
   * und ein Speichern, das noch auf seine Antwort wartete, schriebe sonst eine leere Datei hinterher */
  const dirty = () => live && !!saved && (forced || sends.any() || !!sending && !opt().same(sending.x, opt().now()) || !opt().same(saved.x, opt().now()))

  /** Stand, als der Befehl zum Laden kam: Nur den darf der geladene ohne Frage ersetzen. Vor dem Lesen wird noch ein laufendes Speichern
   * abgewartet; auch was in dieser Zeit getippt wird, zählt */
  let base: { x: T } | null = null
  /** true: Der Stand ist geladen */
  const load = (how?: H): Promise<boolean> => {
    base = saved && { x: opt().now() }
    const mine: Promise<boolean> = (loading ?? Promise.resolve(true)).then(() => loadNow(how)).finally(() => { if (loading === mine) { loading = base = null; if (live && saved) changed() } })
    return loading = mine
  }
  const loadNow = async (how?: H): Promise<boolean> => {
    clearTimeout(timer)
    // Beim ersten Laden steht noch nichts im Editor; danach darf nichts verschwinden, solange der neue Stand nicht da ist
    const had = saved
    if (!had) set({ error: null })
    try {
      // Ein laufendes Speichern erst zu Ende bringen: Sonst wäre der gelesene Stand schon wieder überholt
      await busy
      const got = await opt().source.read()
      if (!live) return false
      if (base && !opt().same(base.x, opt().now()) && !await opt().mayDiscard()) return false
      if (!live) return false
      opt().loaded(got.data, how)
      etag = got.etag; saved = { x: opt().now() }; base = saved; sitting = newId() + newId(); auto = false; forced = false; unfit = null; sends.clear()
      set({ ready: true, error: null, state: 'saved' })
      return true
    } catch (e) {
      if (!live) return false
      if (had) opt().onError(e); else set({ ready: false, error: e })
      return false
    }
  }

  /** explicit: Strg+S oder „Jetzt speichern“ ergibt immer eine eigene Version. Das gilt für den Stand in diesem Augenblick; was danach
   * getippt wird, wartet wieder auf das automatische Speichern oder auf den nächsten Befehl */
  const loop = async (explicit: boolean): Promise<boolean> => {
    clearTimeout(timer)
    unfit = lost = null
    try {
      while (dirty() || live && explicit && auto) {
        const x = opt().now(), enc = opt().bytes(x)
        if (!enc.ok) { unfit = enc.bad; mark('error'); if (live) opt().onUnfit(enc.bad, explicit); return false }
        mark('saving')
        sending = { x }
        const res = await send(opt().source, enc.data, etag, { sitting, explicit }, sends).finally(() => { sending = null })
        if (res.kind === 'conflict') { mark('conflict'); return false }
        etag = res.etag
        if (res.kind === 'again') continue
        auto = res.auto; saved = { x }; forced = false; last = Date.now()
        if ((explicit || opt().manual()) && dirty()) { later(); return false }
        // War es ein früherer automatischer Versuch, dessen Antwort verloren ging, fehlt die eigene Version noch: noch ein Durchgang
        if (explicit && !auto) break
      }
      mark('saved')
      return true
    } catch (e) {
      mark('error')
      lost = lostBy(e)
      // Von selbst noch einmal versuchen hilft hier nicht; nach der nächsten Änderung oder auf Befehl geschieht es trotzdem
      if (lost) { if (live) opt().onLost(lost, explicit) }
      else if (live) { opt().onError(e); timer = setTimeout(() => void flush(), times.retry) }
      return false
    }
  }
  /** Im Editor steht wieder, was in der Datei steht (Änderung zurückgenommen, auch nach einem abgelehnten Speichern): Dann ist nichts mehr offen */
  const calm = () => { if (view.state === 'dirty' || view.state === 'error') { clearTimeout(timer); unfit = null; mark('saved') } }
  /** true: Alles steht in der Datei */
  const flush = (explicit = false): Promise<boolean> => {
    // Erst laden: Danach ist der Text entweder ersetzt oder noch da und wird gespeichert
    if (loading) return loading.then(() => flush(explicit))
    if (view.state === 'conflict') return Promise.resolve(false)
    if (explicit && busy) return busy.then(() => flush(true))
    // Strg+S speichert nur den Stand von da; was seither getippt ist, braucht (etwa beim Schließen) noch einen Durchgang
    if (busy && single && !opt().manual()) return busy.then(() => flush())
    if (busy) return busy
    if (!dirty() && !(explicit && auto)) { calm(); return Promise.resolve(true) }
    single = explicit
    return busy = loop(explicit).finally(() => { busy = null })
  }
  const schedule = () => { clearTimeout(timer); if (live && !opt().manual()) timer = setTimeout(() => void flush(), Math.max(times.after, last + (opt().every?.() ?? times.every) - Date.now())) }
  const later = () => { mark('dirty'); schedule() }
  /** Nach jeder Änderung aufrufen */
  const changed = () => {
    if (view.state === 'conflict') return
    if (!dirty()) { calm(); return }
    // Während des Ladens nur vermerken; gespeichert wird danach
    if (loading) { if (view.state !== 'saving') mark('dirty'); return }
    if (view.state === 'saving') schedule(); else later()
  }

  /** Antworten auf die Frage nach einem Konflikt, immer nur eine zur Zeit: Liefe neben „Überschreiben“ noch ein „Als Kopie speichern“, lüde
   * dieses am Ende den anderen Stand, obwohl der Dialog längst zu ist und weitergetippt wird */
  let answering: Promise<void> | null = null
  const answer = (f: () => Promise<unknown>) => () => answering ??= f().then(() => {}).finally(() => { answering = null })
  /** Den anderen Stand laden, den eigenen verwerfen */
  const loadOther = answer(() => load())
  /** Eigenen Stand über den anderen schreiben */
  const overwrite = answer(async () => {
    let there = ''
    try { there = (await opt().source.read()).etag } catch (e) { opt().onError(e); return }
    // Inzwischen kann ein früher begonnenes Laden den Konflikt erledigt haben; ebenso unten
    if (view.state !== 'conflict') return
    etag = there; forced = true; mark('dirty')
    await flush(true)
  })
  /** Eigenen Stand als neue Datei daneben ablegen; hier geht es mit dem anderen Stand weiter */
  const saveCopy = answer(async () => {
    try {
      const src = opt().source, enc = opt().bytes(opt().now())
      if (!enc.ok) { opt().onUnfit(enc.bad, true); return }
      opt().onCopied(await src.copy!(enc.data))
    } catch (e) { opt().onError(e); return }
    if (view.state === 'conflict') await load()
  })
  /** Den Stand als neue Datei daneben ablegen, wenn er nicht mehr in diese geschrieben werden kann. true: Alles, was im Editor steht, steht in der Kopie */
  const keepCopy = async (): Promise<boolean> => {
    const x = opt().now(), enc = opt().bytes(x)
    if (!enc.ok) { opt().onUnfit(enc.bad, true); return false }
    try { opt().onCopied(await opt().source.copy!(enc.data)) } catch (e) { opt().onError(e); return false }
    return opt().same(x, opt().now())
  }
  /** Der Stand im Editor als Bytes der Datei; null: Ein Zeichen passt nicht in die Kodierung (gemeldet) */
  const bytes = (): Uint8Array | null => { const enc = opt().bytes(opt().now()); if (enc.ok) return enc.data; opt().onUnfit(enc.bad, true); return null }
  /** Text aus einem anderen Fenster liegt jetzt im Editor; tag ist der Stand der Datei, auf dem er beruht. Steht dort inzwischen ein anderer, ist es
   * derselbe Konflikt wie beim Speichern: Der frisch gelesene etag allein ließe das Überschreiben zu */
  const basedOn = (tag: string) => { if (tag !== etag && dirty()) { clearTimeout(timer); mark('conflict') } else changed() }
  return {
    basedOn, etag: () => etag, loading: () => !!loading, /** Bis ein laufendes Speichern zu Ende ist */ idle: async () => { await busy },
    load, flush, changed, dirty, loadOther, overwrite, saveCopy, keepCopy, bytes,
    conflict: () => view.state === 'conflict', unfit: () => unfit, lost: () => lost,
    start() { live = true }, stop() { clearTimeout(timer); live = false },
  }
}
export type TextFile<T, H> = ReturnType<typeof createFile<T, H>>
