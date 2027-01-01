// Nachgebauter Server und Uhr für die Tests des gemeinsamen Bearbeitens (Tabelle und Dokument)
import type { Clock, Opened, Transport } from '../src/office/session.ts'

export const rng = (n: number) => () => { n = n + 0x6D2B79F5 | 0; let t = Math.imul(n ^ n >>> 15, 1 | n); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
export const http = (status: number) => Object.assign(new Error(String(status)), { status })

/** Uhr, die nur läuft, wenn niemand mehr etwas zu tun hat: Stunden in Sekunden, jeder Lauf wiederholbar */
export class Time implements Clock {
  t = 0; n = 0; list: { at: number; n: number; fn: () => void }[] = []
  random: () => number
  constructor(random: () => number) { this.random = random }
  now() { return this.t }
  after(ms: number, fn: () => void) { const x = { at: this.t + ms, n: this.n++, fn }; this.list.push(x); return () => { this.list = this.list.filter(y => y !== x) } }
  async run(ms: number, until = () => false) {
    const end = this.t + ms
    for (;;) {
      await new Promise<void>(r => setImmediate(r))
      if (until()) return true
      const x = this.list.filter(y => y.at <= end).sort((a, b) => a.at - b.at || a.n - b.n)[0]
      if (!x) { this.t = end; return until() }
      this.list = this.list.filter(y => y !== x); this.t = x.at; x.fn()
    }
  }
}
/** Verhält sich wie DmOffice.Server/Dav/CoEdit.cs; loss: Anteil verlorener Anfragen und Antworten */
export class Server {
  text: string; etag = 1; session = 'a1'; base = 0; baseEtag = 1; copy: string; steps: { seq: number; user: string; key: string; data: string | null }[] = []
  down = false; writes = true; saves = 0; wake: (() => void)[] = []; keep = 1000
  time: Time; loss: number
  constructor(time: Time, text: string, loss = 0) { this.time = time; this.loss = loss; this.text = this.copy = text }
  get head() { return this.steps.length }
  change(text: string) { this.text = text; this.etag++ }
  renew() { this.session = 'a' + this.etag + '.' + this.head; this.base = this.head; this.baseEtag = this.etag; this.copy = this.text; this.steps.forEach(x => { x.data = null }) }
  since(n: number, user: string) { const l = this.steps.filter(x => x.seq > n); return l.some(x => x.data == null) ? null : l.map(x => ({ seq: x.seq, key: x.key, mine: x.user === user, data: x.data! })) }
  ring() { const l = this.wake; this.wake = []; l.forEach(f => f()) }
  net(user: string, cut = () => false): Transport {
    const lag = () => new Promise<void>(r => { this.time.after(5 + this.time.random() * 120, r) })
    const call = async <T>(fn: () => T | Promise<T>): Promise<T> => {
      await lag(); if (cut() || this.down || this.time.random() < this.loss) throw new Error('Netz')
      const r = JSON.parse(JSON.stringify(await fn())) as T
      // Ausgeführt, aber die Antwort geht verloren
      await lag(); if (cut() || this.time.random() < this.loss) throw new Error('Netz')
      return r
    }
    const dirty = () => this.etag !== this.baseEtag
    const write = () => { if (!this.writes) throw http(403) }
    return {
      open: at => call((): Opened => {
        if (dirty() && this.head === this.base) this.renew()
        return { state: dirty() ? 'changed' : 'ok', id: 1, path: 'x.dmtable', write: this.writes, session: this.session, base: this.base, head: this.head, etag: String(this.etag), text: this.copy, steps: this.since(this.base, user)!, known: this.steps.find(x => x.user === user && x.key === at.key)?.seq ?? null }
      }),
      steps: b => call(() => {
        write()
        if (b.session !== this.session || dirty() || b.base > this.head) return { state: 'changed' as const }
        const old = this.steps.find(x => x.user === user && x.key === b.key); if (old) return { state: 'ok' as const, seq: old.seq }
        if (b.base < this.head) { const l = this.since(b.base, user); return l ? { state: 'behind' as const, steps: l } : { state: 'changed' as const } }
        this.steps.push({ seq: this.head + 1, user, key: b.key, data: b.data }); this.ring()
        return { state: 'ok' as const, seq: this.head }
      }),
      wait: b => call(async () => {
        const tag = () => `${this.base}.${this.writes}`, stop = () => b.session !== this.session || dirty() || !this.since(b.since, user)
        if (!stop() && b.since === this.head && tag() === b.tag) await new Promise<void>(r => { this.wake.push(r); this.time.after(25_000, r) })
        return stop() ? { state: 'changed' as const } : { state: 'ok' as const, steps: this.since(b.since, user)!, head: this.head, base: this.base, write: this.writes, path: 'x.dmtable', people: [], tag: tag() }
      }),
      save: b => call(() => {
        write()
        if (b.session !== this.session || dirty() || b.seq > this.head) return { state: 'changed' as const }
        if (b.seq > this.base) { this.text = this.copy = b.text; this.baseEtag = ++this.etag; this.base = b.seq; this.saves++; this.steps.forEach(x => { if (x.seq <= this.base - this.keep) x.data = null }); this.ring() }
        return { state: 'ok' as const, base: this.base }
      }),
      resolve: b => call(() => {
        write()
        if (b.session !== this.session || b.etag !== String(this.etag) || (!dirty() && this.head > this.base)) return { state: 'changed' as const }
        if (b.keep === 'shared') { this.text = b.text!; this.etag++ }
        this.renew(); this.ring(); return { state: 'ok' as const }
      }),
      presence: () => call(() => ({})),
    }
  }
}
