// Gemeinsames Bearbeiten einer Datei (docs/office-gemeinsam.md): Verbindung, Reihenfolge, Speichern. Für Tabelle und Dokument gleich.
// Der Server nummeriert die Sendungen. Er nimmt eine nur an, wenn das Gerät alle früheren kennt; sonst passt es seine an und sendet neu.
// So wendet jedes Gerät dieselben Schritte in derselben Reihenfolge an, und überall entsteht derselbe Stand.

/** Größe einer Sendung; ein einzelner Schritt kann größer sein */
export const SEND_MAX = 500_000
const SAVE_QUIET = 3000, SAVE_EVERY = 60_000

// ---------------- Verbindung ----------------

export interface Sent { seq: number; key: string; mine: boolean; data: string }
export interface Opened { state: 'ok' | 'changed' | 'version'; id: number; path: string; write: boolean; session: string; base: number; head: number; etag: string; text: string; steps: Sent[]; known: number | null }
export interface Person { client: string; name: string; /** laufende Nummer, für die Farbe */ color: number; sel: string | null; me: boolean }
type Answer = { state: 'ok'; seq: number } | { state: 'behind'; steps: Sent[] } | { state: 'changed' | 'full' }
type News = { state: 'changed' } | { state: 'ok'; steps: Sent[]; head: number; base: number; write: boolean; path: string; people: Person[]; tag: string }
type Saved = { state: 'changed' } | { state: 'ok'; base: number }
export interface Transport {
  open(at: { path?: string; id?: number; key?: string }): Promise<Opened>
  steps(b: { id: number; session: string; base: number; key: string; data: string }): Promise<Answer>
  wait(b: { id: number; session: string; since: number; tag: string; /** fehlt: Fenster verborgen, zählt nicht als anwesend */ client?: string }): Promise<News>
  save(b: { id: number; session: string; seq: number; text: string; public?: string; explicit?: boolean }): Promise<Saved>
  resolve(b: { id: number; session: string; etag: string; keep: 'file' | 'shared'; text?: string; public?: string }): Promise<{ state: 'ok' | 'changed' }>
  presence(b: { id: number; client: string; sel: string | null; leave?: boolean }): Promise<unknown>
}
/** get: gewöhnlicher Abruf, wait: Warteabfrage (waitGet, in dmOffice Desktop über die gemeinsame Verbindung). */
export function httpTransport(api: { get<T>(url: string): Promise<T>; post<T>(url: string, body?: unknown): Promise<T> }, wait: <T>(url: string) => Promise<T>, format: string): Transport {
  const base = '/api/files/coedit/', q = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
  return {
    open: at => api.get(base + 'open?' + q({ ...at, format })), wait: b => wait(base + 'wait?' + q({ ...b, timeout: 25 })),
    steps: b => api.post(base + 'steps', b), save: b => api.post(base + 'save', b), resolve: b => api.post(base + 'resolve', b), presence: b => api.post(base + 'presence', b),
  }
}

/**
 * live: verbunden. offline: keine Verbindung, Änderungen warten. conflict: Die Datei wurde von außen geändert, der Benutzer entscheidet
 * (useFile, useShared oder als Kopie sichern); bis dahin nur ansehen. gone: gelöscht oder Zugriff entzogen. version: andere dmOffice-Version offen.
 */
export type Status = 'live' | 'offline' | 'conflict' | 'gone' | 'version' | 'closed'
export interface Options {
  transport: Transport; path: string
  /** Etwas hat sich geändert: neu zeichnen */
  onChange: () => void
  /** Der Stand wurde als Ganzes ersetzt (neu geladen) */
  onReplace?: () => void
  clock?: Clock
}
export interface Clock { now(): number; after(ms: number, fn: () => void): () => void; random(): number }
const realClock: Clock = { now: () => Date.now(), after: (ms, fn) => { const id = setTimeout(fn, ms); return () => clearTimeout(id) }, random: () => Math.random() }
const statusOf = (e: unknown) => (e as { status?: number } | null)?.status

/** Text der Datei; public: Stand für Benutzer, die nur ansehen dürfen, falls er sich unterscheidet */
export interface Written { text: string; public?: string }

/** Austausch mit dem Server und Schreiben der Datei. Was ein Schritt bedeutet, wissen nur die abgeleiteten Klassen (Tabelle: collab.ts, Dokument: doc/together.ts). */
export abstract class Session<O extends Options = Options> {
  status: Status = 'offline'
  people: Person[] = []
  write = false
  /** Die Datei ist für den Server zu groß geworden (20 MB); es wird nicht mehr gespeichert. */
  tooBig = false
  /** Bei gone: Antwort des Servers, falls er einen Grund nennt */
  problem: Error | null = null
  path: string
  readonly client: string
  protected readonly o: O
  private readonly clock: Clock
  private id = 0
  private session = ''
  protected seq = 0
  private base = 0
  private other: Opened | null = null
  private tag = ''
  private count = 0
  private fails = 0
  private sending = false
  private saving: Promise<boolean> | null = null
  private savedAt = 0
  /** Seit wann etwas ungespeichert ist */
  private since = 0
  private readonly spread: number
  private lastMine = false
  private stopSave: (() => void) | null = null
  private sel: string | null = null
  private selSent: string | null = null
  private selTimer = false
  private checking: Promise<void> | null = null
  private round = 0
  private idle: (() => void)[] = []
  private pauses: (() => void)[] = []
  /** Fenster verborgen oder verlassen: zählt für die anderen nicht als anwesend */
  private away = false

  constructor(o: O) {
    this.o = o; this.clock = o.clock ?? realClock; this.path = o.path; this.spread = 15_000 + this.clock.random() * 30_000
    this.client = Array.from({ length: 3 }, () => Math.floor(this.clock.random() * 36 ** 6).toString(36)).join('')
  }

  // ---------------- Bedeutung der Schritte ----------------

  /** Eigene Schritte, die der Server noch nicht bestätigt hat */
  abstract get unsent(): boolean
  /** Kennung der laufenden Sendung */
  protected abstract get sentKey(): string | undefined
  /** Inhalt der Datei übernehmen; offene Schritte und Verlauf beginnen neu */
  protected abstract load(text: string): void
  /** Die laufende Sendung oder, wenn es keine gibt, die nächste aus den offenen Schritten */
  protected abstract parcel(key: () => string): { key: string; data: string }
  /** Die laufende Sendung gilt, genau auf dem Stand, auf dem sie gemacht (oder an den sie angepasst) ist. Der angezeigte Stand bleibt. */
  protected abstract landed(): void
  /** Sendung eines anderen Geräts auf den bestätigten Stand anwenden. Unlesbares ist auf jedem Gerät gleich: kein Schritt */
  protected abstract merge(data: string, key: string): void
  /** Die Lieferung ist zu Ende: angezeigten Stand bilden. Erst jetzt, denn bei langer Leitung liegen viele eigene Schritte darüber */
  protected abstract merged(): void
  /** Die laufende Sendung ist angekommen, die Sitzung aber eine andere */
  protected abstract drop(): void
  /** Bestätigter und angezeigter Stand als Datei */
  protected abstract confirmedFile(): Written
  protected abstract shownFile(): Written
  /** Datei mit allen Sendungen danach */
  protected abstract fold(text: string, steps: string[]): Written

  /** Bestätigte Schritte, die noch nicht in der Datei stehen. Sie liegen beim Server und gehen nicht verloren. */
  get unsaved() { return this.seq > this.base }
  get canEdit() { return this.write && (this.status === 'live' || this.status === 'offline') }
  /** Bei conflict: Es geht um offene Schritte der gemeinsamen Sitzung (sonst nur um eigene, noch nicht gesendete). */
  get shared() { return this.other?.state === 'changed' }

  /** Öffnen; Fehler des ersten Abrufs (kein Zugriff, unlesbar) wirft es weiter. */
  async start() {
    const x = await this.o.transport.open({ path: this.path })
    if (x.state === 'version') { this.status = 'version'; this.o.onChange(); return }
    this.adopt(x)
    if (x.state === 'changed') { this.other = x; this.set('conflict') } else this.go()
  }

  /** Auswahl für die anderen, etwa JSON mit Blatt und Bereich (höchstens 500 Zeichen). */
  select(sel: string | null) {
    this.sel = sel
    if (this.selTimer) return
    this.selTimer = true
    this.clock.after(250, () => {
      this.selTimer = false
      if (this.status !== 'live' || this.away || this.sel === this.selSent) return
      const now = this.selSent = this.sel
      this.o.transport.presence({ id: this.id, client: this.client, sel: now }).catch(() => { this.selSent = null })
      // Was inzwischen dazukam, folgt mit dem nächsten Aufruf von select
    })
  }

  // ---------------- Austausch ----------------

  private set(s: Status) { if (this.status !== 'closed' && this.status !== s) { this.status = s; if (s === 'conflict') void this.watch(); this.o.onChange() } }
  private go() { this.other = null; this.fails = 0; this.set('live'); this.round++; void this.listen(this.round); void this.send(); this.plan() }
  private pause(ms?: number) { const t = ms ?? Math.min(30_000, 1000 * 2 ** Math.min(this.fails++, 5)) * (0.75 + this.clock.random() / 2); return new Promise<void>(r => { const stop = this.clock.after(t, r); this.pauses.push(() => { stop(); r() }) }) }
  /** Nicht länger warten (Netz wieder da, Fenster wieder im Vordergrund, Schließen). */
  retry() { const l = this.pauses; this.pauses = []; l.forEach(f => f()) }
  private get open() { return this.status === 'live' || this.status === 'offline' }

  /** Fehler einer Anfrage einordnen; true: später noch einmal. */
  private failed(e: unknown): boolean {
    const s = statusOf(e)
    this.release()
    if (s === 404) { this.set('gone'); return false }
    if (s === 403) { this.write = false; this.o.onChange(); return false }
    if (s === 413) { this.tooBig = true; this.o.onChange() }
    if (s !== undefined && s >= 400 && s < 500 && ![401, 408, 409, 423, 429].includes(s)) return false
    this.set('offline')
    return true
  }
  private release() { const l = this.idle; this.idle = []; l.forEach(f => f()) }

  protected async send() {
    if (this.sending) return
    this.sending = true
    try {
      while (this.canEdit && this.unsent && !this.checking) {
        const { key, data } = this.parcel(() => `${this.client}:${++this.count}`), base = this.seq, session = this.session
        let r: Answer
        try { r = await this.o.transport.steps({ id: this.id, session, base, key, data }) }
        catch (e) { if (!this.failed(e)) break; await this.pause(); continue }
        if (!this.open || session !== this.session) break
        this.fails = 0; this.set('live')
        if (r.state === 'ok') { if (this.sentKey === key && r.seq === this.seq + 1) this.ack(r.seq) }
        else if (r.state === 'behind') this.take(r.steps)
        else if (r.state === 'full') { if (!await this.save()) await this.pause() }
        else await this.check()
      }
    } finally { this.sending = false; if (!this.checking) this.release() }
  }
  private ack(seq: number) {
    this.landed(); this.seq = seq; this.lastMine = true
    this.o.onChange(); this.plan()
  }
  /** Sendungen vom Server, lückenlos ab der nächsten Nummer; schon Bekanntes zählt nicht noch einmal. */
  private take(steps: Sent[]) {
    let changed = false
    for (const x of steps) {
      if (x.seq !== this.seq + 1) continue
      if (x.mine && x.key === this.sentKey) { this.ack(x.seq); continue }
      this.merge(x.data, x.key)
      this.seq = x.seq; this.lastMine = false; changed = true
    }
    if (!changed) return
    this.merged()
    this.o.onChange(); this.plan()
  }

  private async listen(round: number) {
    while (this.open && round === this.round) {
      let r: News
      try { r = await this.o.transport.wait({ id: this.id, session: this.session, since: this.seq, tag: this.tag, client: this.away ? undefined : this.client }) }
      catch (e) { if (round !== this.round) return; if (!this.failed(e)) { if (!this.open) return } await this.pause(); continue }
      if (!this.open || round !== this.round) return
      this.fails = 0; this.set('live')
      if (r.state === 'changed') { await this.check(); return }
      this.take(r.steps)
      // Die Auswahl erneut melden, wenn der Server sie nicht mehr kennt (Neustart, längere Pause)
      const me = r.people.find(p => p.me && p.client === this.client)
      if (me && me.sel !== this.sel && !this.selTimer) { this.selSent = null; this.select(this.sel) }
      const wrote = this.write
      Object.assign(this, { people: r.people, path: r.path, write: r.write, tag: r.tag })
      if (r.base > this.base) { this.base = r.base; this.savedAt = this.clock.now(); this.plan() }
      this.o.onChange()
      if (r.write && !wrote) { void this.send(); this.plan() }
    }
  }

  // ---------------- Datei schreiben ----------------

  /** Wer zuletzt geändert hat, schreibt nach kurzer Ruhe, höchstens einmal je Minute. Der Server bündelt das zu wenigen Versionen. Fällt er aus, übernimmt ein anderer. */
  private plan() {
    this.stopSave?.(); this.stopSave = null
    if (!this.unsaved) { this.since = 0; return }
    const now = this.clock.now()
    this.since ||= now
    if (!this.canEdit) return
    // Ruhe abwarten, bei ununterbrochenem Bearbeiten aber trotzdem nach einer Minute
    const due = Math.max(Math.min(now + SAVE_QUIET, this.since + SAVE_EVERY), this.savedAt + SAVE_EVERY), wait = Math.max(0, due - now) + (this.lastMine ? 0 : this.spread)
    this.stopSave = this.clock.after(wait, () => { void this.save().then(ok => { if (!ok && this.canEdit) { this.stopSave?.(); this.stopSave = this.clock.after(15_000, () => this.plan()) } }) })
  }
  /** explicit: vom Benutzer ausgelöst, der Stand bleibt als eigene Version */
  private async save(explicit = false): Promise<boolean> {
    if (explicit) await this.saving
    return this.saving ??= (async () => {
      if (!this.canEdit) return false
      const seq = this.seq, session = this.session
      if (seq <= this.base && !explicit) return true
      try {
        const r = await this.o.transport.save({ id: this.id, session, seq, ...this.confirmedFile(), ...(explicit ? { explicit } : {}) })
        if (!this.open || session !== this.session) return false
        if (r.state === 'changed') { void this.check(); return false }
        this.base = Math.max(this.base, r.base); this.savedAt = this.clock.now()
        this.o.onChange(); this.plan()
        return true
      } catch (e) { this.failed(e); return false }
    })().finally(() => { this.saving = null })
  }
  /** Alles senden und die Datei schreiben (Schließen, Strg+S). false: Es ist noch etwas offen. */
  async flush(explicit = false): Promise<boolean> {
    if (this.unsent && this.canEdit) await new Promise<void>(r => { this.idle.push(r); this.retry(); void this.send() })
    if (this.unsent) return false
    return !this.write || !explicit && !this.unsaved || await this.save(explicit) && !this.unsaved
  }
  /** Fenster verborgen (anderer Tab, minimiert) oder verlassen: bei den anderen abmelden; wieder sichtbar: mit der Auswahl zurück */
  setAway(on: boolean) {
    if (this.away === on || this.status === 'closed') return
    this.away = on
    if (!this.id) return
    if (on) this.o.transport.presence({ id: this.id, client: this.client, sel: null, leave: true }).catch(() => {})
    else { this.selSent = null; this.select(this.sel); this.retry() }
  }
  close() {
    if (this.status === 'closed') return
    this.stopSave?.()
    if (this.id) this.o.transport.presence({ id: this.id, client: this.client, sel: null, leave: true }).catch(() => {})
    this.status = 'closed'; this.round++; this.retry(); this.release()
  }

  // ---------------- Sitzung beendet, Datei von außen geändert ----------------

  protected adopt(x: Opened) {
    this.load(x.text)
    Object.assign(this, { id: x.id, path: x.path, write: x.write, session: x.session, seq: x.base, base: x.base, tag: '', selSent: null, savedAt: 0, since: 0, tooBig: false })
    this.take(x.steps)
  }
  private check(): Promise<void> { return this.checking ??= this.look().finally(() => { this.checking = null; if (this.canEdit) void this.send() }) }
  private async look() {
    this.round++
    for (;;) {
      let x: Opened
      try { x = await this.o.transport.open({ id: this.id, key: this.sentKey }) }
      catch (e) { if (!this.failed(e)) { this.problem = e as Error; this.set('gone'); return } await this.pause(); if (!this.open) return; continue }
      if (!this.open) return
      if (x.state === 'version') { this.set('version'); return }
      const same = x.session === this.session
      // Dieselbe Sitzung: fehlende Schritte nachholen, eigene bleiben offen
      if (same && x.base <= this.seq) this.take(x.steps)
      const complete = same && this.seq === x.head
      if (!complete && x.known != null) this.drop()
      Object.assign(this, { write: x.write, path: x.path })
      if (x.state === 'ok' && complete) { this.base = Math.max(this.base, x.base); this.go(); return }
      if (x.state === 'ok' && !this.unsent) { this.adopt(x); this.go(); this.o.onReplace?.(); this.o.onChange(); return }
      // Nur zusehen: den gemeinsamen Stand zeigen, entscheiden kann, wer schreiben darf
      if (!complete && !this.unsent) { this.adopt(x); this.o.onReplace?.() }
      this.other = x
      this.set('conflict'); this.release(); this.o.onChange()
      return
    }
  }
  /** Solange die Frage offen ist: Hat ein anderer entschieden, geht es mit der Datei weiter. Eigene, noch nicht gesendete Schritte verfallen dabei nie. */
  private async watch() {
    while (this.status === 'conflict') {
      await new Promise<void>(r => { this.clock.after(5000, r) })
      if (this.status !== 'conflict') return
      const before = this.other
      let x: Opened
      try { x = await this.o.transport.open({ id: this.id }) }
      catch (e) { if (this.status === 'conflict' && statusOf(e) === 404) this.set('gone'); continue }
      if (this.status !== 'conflict' || this.other !== before || x.state !== 'ok') continue
      if (this.unsent) { this.other = x; this.o.onChange(); continue }
      this.adopt(x); this.go(); this.o.onReplace?.(); this.o.onChange()
    }
  }
  /** Entscheidung: die von außen geänderte Datei nehmen. Offene Schritte verfallen. Vorher lässt sich der angezeigte Stand als Kopie sichern. */
  async useFile() {
    const x = this.other
    if (!x || this.status !== 'conflict') return
    if (x.state === 'changed' && (await this.o.transport.resolve({ id: x.id, session: x.session, etag: x.etag, keep: 'file' })).state !== 'ok') { await this.again(); return }
    await this.reload()
  }
  /** Entscheidung: den angezeigten Stand behalten. Der jetzige Inhalt der Datei bleibt als frühere Version. */
  async useShared() {
    const x = this.other, mine = this.shownFile()
    if (!x || this.status !== 'conflict') return
    let etag = x.etag
    if (x.state === 'ok' && x.head > x.base) {
      // In der neuen Sitzung haben andere schon weitergearbeitet: erst deren Stand in die Datei, damit er als Version bleibt
      const r = await this.o.transport.save({ id: x.id, session: x.session, seq: x.head, ...this.fold(x.text, x.steps.map(s => s.data)) })
      if (r.state !== 'ok') { await this.again(); return }
      const y = await this.o.transport.open({ id: x.id })
      if (y.state !== 'ok' || y.head !== x.head || y.session !== x.session) { this.other = y; this.o.onChange(); return }
      etag = y.etag
    }
    if ((await this.o.transport.resolve({ id: x.id, session: x.session, etag, keep: 'shared', ...mine })).state !== 'ok') { await this.again(); return }
    await this.reload()
  }
  /** Inzwischen hat sich wieder etwas geändert: mit dem neuen Stand noch einmal entscheiden. */
  private async again() { this.other = await this.o.transport.open({ id: this.id }); this.o.onChange() }
  private async reload() {
    const x = await this.o.transport.open({ id: this.id })
    if (x.state === 'version') { this.set('version'); return }
    this.adopt(x)
    if (x.state === 'ok') this.go(); else this.other = x
    this.o.onReplace?.(); this.o.onChange()
  }
}
