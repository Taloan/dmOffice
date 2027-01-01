// Texteditor: Zufallslauf über Laden, Speichern, Schließen, Konflikt, Netzfehler und Kodierung wechseln (fileCore.ts) gegen ein einfaches
// Modell. Zeitgeber und Antworten löst der Lauf selbst aus, damit jede Reihenfolge vorkommt und jeder Fehler sich wiederholen lässt.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createFile, type FileOptions, type FileView } from '../src/textedit/fileCore.ts'

const U8 = (s: string) => new TextEncoder().encode(s), str = (d: Uint8Array) => new TextDecoder().decode(d)
const rng = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296 }
const drain = () => new Promise<void>(r => setImmediate(r))
const http = (status: number) => Object.assign(new Error('HTTP ' + status), { status })
/** Stand im Editor; in der Datei steht beides, so ist auch ein Wechsel der Kodierung eine Änderung */
interface Doc { text: string; enc: string }
const show = (x: Doc) => x.enc + '|' + x.text

async function walk(seed: number, steps: number) {
  const r = rng(seed), pick = <X>(a: X[]) => a[Math.floor(r() * a.length)], log: string[] = []
  /** Der erste Verstoß; geprüft wird nach jedem Schritt, denn ein Fehler aus dem Server heraus gälte dem Prüfling als Netzfehler */
  let broken = ''
  const bad = (what: string) => { broken ||= `Lauf ${seed}: ${what}\n${log.join('\n')}` }, ok = () => { if (broken) assert.fail(broken) }
  // ---- Zeitgeber des Prüflings in der Hand des Laufs
  const timers = new Map<number, () => void>(), realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout
  let timerId = 0, serial = 0
  // ---- Server. seen: Diesen Stand hat der Benutzer geladen oder ausdrücklich überschrieben; own: hat dieser Editor geschrieben
  const srv = { file: 'utf|anfang', etag: 1, own: false, seen: true }
  const waiting: { name: string; go: () => void }[] = []
  const wait = (name: string) => new Promise<void>(go => waiting.push({ name, go }))
  let net: 'gut' | 'weg' = 'gut', locked = false, manual = r() < 0.4, doc: Doc | null = null, view!: FileView, overwrote = false, closed = false
  const past: Doc[] = []
  /** Stand, dem der Benutzer beim letzten Befehl zum Laden zugestimmt hat */
  let agreed: string | null = null, asked = false, loads = 0, answers = 0
  const explicitPuts = new Set<string>()
  const opt: FileOptions<Doc | null, string> = {
    source: {
      name: 'a.txt', ablage: true,
      async read() {
        const got = await (async () => { await wait('lesen'); if (net === 'weg') throw new TypeError('offline'); return { data: U8(srv.file), etag: 'e' + srv.etag } })()
        if (overwrote) srv.seen = true
        return got
      },
      async write(d, etag, o) {
        await wait('schreiben')
        if (net === 'weg') throw new TypeError('offline')
        if (locked) throw http(423)
        if (etag !== 'e' + srv.etag) throw http(409)
        if (!srv.own && !srv.seen) bad('fremder Stand ohne Frage überschrieben')
        srv.file = str(d); srv.etag++; srv.own = srv.seen = true; const mine = 'e' + srv.etag
        if (o.explicit) explicitPuts.add(srv.file)
        log.push(`  geschrieben ${srv.file}${o.explicit ? ' (ausdrücklich)' : ''}`)
        await wait('antwort')
        if (net === 'weg') throw new TypeError('Antwort verloren')
        return mine
      },
      async copy() { await wait('kopie'); if (net === 'weg') throw new TypeError('offline'); return 'Kopie' },
    },
    now: () => doc, same: (a, b) => a === b || !!a && !!b && show(a) === show(b), bytes: x => ({ ok: true, data: U8(show(x!)) }),
    loaded(d) {
      if (doc && show(doc) !== agreed && !asked) bad(`Getipptes ohne Frage verworfen: ${show(doc)}, zugestimmt war ${agreed}`)
      const [enc, text] = str(d).split('|'); doc = { text, enc }; loads++; agreed = show(doc); asked = false; srv.seen = true
      if (srv.file !== str(d)) srv.seen = false
      log.push('  geladen ' + str(d))
    },
    manual: () => manual, onError() {}, onCopied() {}, onUnfit() {},
    mayDiscard: async () => asked = r() < 0.5,
  }
  Object.assign(globalThis, { setTimeout: (f: () => void) => { timers.set(++timerId, f); return timerId }, clearTimeout: (id: number) => { timers.delete(id) } })
  try {
    const file = createFile<Doc | null, string>(() => opt, v => { view = v })
    const same = () => !!doc && srv.file === show(doc)
    /** Nach „alles gespeichert“ (true) muss es stimmen, außer ein anderer hat seither geschrieben */
    const check = (what: string, p: Promise<boolean>, saves: boolean) => { const n = loads, then = show(doc!); void p.then(yes => { log.push(`  ${what}: ${yes}`); if (yes && !closed && doc && srv.own && !same()) bad(`${what} meldet Erfolg, in der Datei steht ${srv.file}, im Editor ${show(doc)}`); if (yes && saves && n === loads && !closed && srv.file === then && !explicitPuts.has(srv.file)) bad('Strg+S ohne eigene Version') }) }
    /** Antwort auf die Frage nach einem Konflikt; läuft schon eine, zählt eine weitere nicht */
    const answer = (f: () => Promise<void>, loads = true) => { if (!answers && loads) agreed = show(doc!); answers++; void f().finally(() => { answers-- }) }
    const load = (how?: string) => { agreed = doc && show(doc); void file.load(how) }
    const type = (x: Doc) => { past.push(doc!); doc = x; log.push('tippen ' + show(x)); file.changed() }
    const quiet = () => {
      if (closed || waiting.length || !view.ready) return
      if (view.state === 'saving') bad('hängt in „Wird gespeichert“')
      if (view.state === 'saved' && srv.own && !same()) bad(`„Gespeichert“, in der Datei steht ${srv.file}, im Editor ${show(doc!)}`)
      if ((view.state === 'dirty' || view.state === 'error') && !manual && !timers.size) bad(`„${view.state}“ ohne nächsten Versuch`)
      if (view.state === 'saved' && file.dirty()) bad('„Gespeichert“ trotz offener Änderung')
      if (view.state !== 'saved' && view.state !== 'conflict' && !file.dirty() && !timers.size) bad(`„${view.state}“, obwohl nichts offen ist`)
    }
    load(); await drain()
    for (let i = 0; i < steps && !closed; i++) {
      const modal = view?.state === 'conflict', on = !!doc && view.ready
      const acts: [number, () => void][] = [
        [6, () => { const x = pick(waiting); if (x) { waiting.splice(waiting.indexOf(x), 1); log.push('Antwort: ' + x.name + (net === 'weg' ? ' (kein Netz)' : '')); x.go() } }],
        [3, () => { const id = pick([...timers.keys()]); if (id) { const f = timers.get(id)!; timers.delete(id); log.push('Zeitgeber'); f() } }],
        [1, () => { net = net === 'gut' ? 'weg' : 'gut'; log.push('Netz ' + net) }],
        [0.4, () => { locked = !locked; log.push('gesperrt ' + locked) }],
        [0.5, () => { srv.file = 'utf|fremd' + ++serial; srv.etag++; srv.own = srv.seen = false; log.push('fremd ' + srv.file) }],
      ]
      if (view && !view.ready && !waiting.length) acts.push([5, () => { log.push('erneut versuchen'); load() }])
      if (on && !modal) acts.push(
        [4, () => type({ ...doc!, text: doc!.text + ++serial + ',' })],
        [1.5, () => { const x = past.pop(); if (x) { doc = x; log.push('zurück ' + show(x)); file.changed() } }],
        [0.7, () => type({ ...doc!, enc: pick(['utf', 'win', 'lat']) })],
        [2, () => { log.push('Strg+S'); const other = !same(); check('Strg+S', file.flush(true), other) }],
        [0.7, () => { log.push('automatisch'); check('automatisch', file.flush(), false) }],
        [0.7, () => { const how = pick([undefined, 'win']); log.push('neu lesen ' + how); load(how) }],
        [0.4, () => { manual = !manual; log.push('Handbetrieb ' + manual); if (!manual) void file.flush() }],
        [0.15, () => { if (file.dirty()) return; log.push('schließen'); if (srv.own && !same()) bad('Schließen ohne Rückfrage, obwohl die Datei anders ist'); closed = true; file.stop(); doc = null }],
        [0.05, () => { log.push('ohne Speichern schließen'); closed = true; file.stop(); doc = null }],
      )
      if (on && modal) acts.push(
        [1, () => { log.push('anderen Stand laden'); answer(file.loadOther) }],
        [1.5, () => { log.push('überschreiben'); overwrote = true; answer(() => file.overwrite().finally(() => { overwrote = false }), false) }],
        [0.7, () => { log.push('Kopie'); answer(file.saveCopy) }],
      )
      let n = r() * acts.reduce((a, b) => a + b[0], 0)
      for (const [weight, f] of acts) if ((n -= weight) < 0) { f(); break }
      await drain(); quiet(); ok()
    }
    // Am Ende gibt es wieder Netz: Alles muss zur Ruhe kommen, und Strg+S bringt den Stand in die Datei
    net = 'gut'; locked = false
    const rest = async () => { await drain(); for (let i = 0; waiting.length && i < 200; i++) { waiting.shift()!.go(); await drain() } if (waiting.length) bad('kommt nicht zur Ruhe') }
    await rest()
    if (closed) { const f = srv.file; for (const t of [...timers.values()]) t(); await rest(); if (srv.file !== f || f.endsWith('null')) bad('nach dem Schließen geschrieben'); ok(); return }
    if (!view.ready) { load(); await rest() }
    if (view.state === 'conflict') { overwrote = true; void file.overwrite(); await rest(); overwrote = false }
    let done: boolean | null = null; void file.flush(true).then(x => { done = x }); await rest()
    if (done === null) bad('Strg+S kehrt nicht zurück')
    if (view.state !== 'conflict' && (!done || srv.own && !same() || view.state !== 'saved')) bad(`am Ende ${view.state}, Datei ${srv.file}, Editor ${show(doc!)}`)
    file.stop(); ok()
  } finally { Object.assign(globalThis, { setTimeout: realSet, clearTimeout: realClear }) }
}

test('Zufallslauf: Nichts Getipptes geht verloren, kein fremder Stand wird still überschrieben, „Gespeichert“ stimmt', async () => {
  const from = Number(process.env.TEXTEDIT_WALK_FROM ?? 1), runs = Number(process.env.TEXTEDIT_WALKS ?? 1500)
  for (let i = from; i < from + runs; i++) await walk(i, 120)
})
