// Speichern von Dokument und Tabelle (saveCore.ts): Word- und Excel-Dateien nach verlorener Antwort und ein Zufallslauf gegen ein einfaches Modell
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSave, safeWrite, type SaveState } from '../src/office/saveCore.ts'

const http = (status: number) => Object.assign(new Error('HTTP ' + status), { status }), offline = () => new TypeError('offline')
const U8 = (s: string) => new TextEncoder().encode(s), str = (d: Uint8Array) => new TextDecoder().decode(d)

test('Originaldatei: Antwort verloren, der eigene Stand wird an den Bytes erkannt und überschrieben, ein fremder nicht', async () => {
  const s = { data: U8('alt'), etag: 1, lose: false }
  const w = safeWrite({ read: async () => ({ data: s.data, etag: '' + s.etag }), write: async (d, tag) => { if (tag !== '' + s.etag) throw http(409); s.data = d; s.etag++; if (s.lose) { s.lose = false; throw offline() } return '' + s.etag } })
  s.lose = true; await assert.rejects(w.write(U8('A'), '1', '')); assert.equal(w.unsure(), true)
  assert.equal(await w.write(U8('AB'), '1', ''), '3'); assert.equal(str(s.data), 'AB'); assert.equal(w.unsure(), false)
  await assert.rejects(w.write(U8('x'), '1', ''), (e: any) => e.status === 409); assert.equal(w.unsure(), false)
  s.lose = true; await assert.rejects(w.write(U8('B'), '3', '')); s.data = U8('fremd'); s.etag++
  await assert.rejects(w.write(U8('BC'), '3', ''), (e: any) => e.status === 409); assert.equal(str(s.data), 'fremd')
})

test('Originaldatei: Nach dem Laden des anderen Stands gelten frühere Sendungen nicht mehr als eigene', async () => {
  const s = { data: U8('0'), etag: 1, lose: false }
  const w = safeWrite({ read: async () => ({ data: s.data, etag: '' + s.etag }), write: async (d, tag) => { if (tag !== '' + s.etag) throw http(409); s.data = d; s.etag++; if (s.lose) { s.lose = false; throw offline() } return '' + s.etag } })
  let text = '0', state: SaveState = 'saved'
  const fetch = async () => ({ etag: '' + s.etag, text: str(s.data) })
  const c = createSave<string>(() => ({ now: () => text, same: (a, b) => a === b, write: x => x, fetch, manual: () => true, delay: () => 1e8, onError: () => {}, send: (x, tag) => w.write(U8(x), tag, ''), unsure: () => w.unsure(), settled: () => w.forget() }), x => { state = x })
  c.opened('1', text)
  // Die Antwort auf Stand 1 geht verloren, danach schreibt jemand Stand 9
  s.lose = true; text = '1'; assert.equal(await c.flush(true), false)
  s.data = U8('9'); s.etag++; text = '12'; await c.flush(true); assert.equal(state, 'conflict')
  const there = await fetch(); text = there.text; c.opened(there.etag, text)
  // Jemand stellt Stand 1 wieder her: Das ist jetzt ein fremder Stand
  s.data = U8('1'); s.etag++; text = '93'; await c.flush(true)
  assert.equal(state, 'conflict'); assert.equal(str(s.data), '1'); c.stop()
})

test('Neues Passwort, während gespeichert wird: Es folgt noch ein Speichern, auch ohne Änderung am Inhalt', async () => {
  let go = () => {}, wait: Promise<void> | null = new Promise(r => { go = r }), n = 0, x = 'alt'
  const c = createSave<string>(() => ({ now: () => x, same: (a, b) => a === b, write: a => a, fetch: async () => ({ etag: '', text: '' }), manual: () => false, delay: () => 1e6, onError: () => {}, send: async () => { await wait; wait = null; return '' + ++n } }), () => {})
  c.opened('0', x); x = 'neu'; const run = c.flush(); c.touch(); go(); assert.equal(await run, true); assert.equal(n, 2); c.stop()
})

/** Mulberry32 */
const rnd = (a: number) => () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const turn = () => new Promise<void>(r => setImmediate(r))

async function walk(seed: number) {
  const r = rnd(seed), pick = (n: number) => Math.floor(r() * n), manual = r() < 0.3
  const s = { text: 's0', etag: 1, foreign: false, net: 'ok' as 'ok' | 'off' | 'lost' | 'late', writes: 0, explicit: 0 }, log: string[] = [], wait: (() => void)[] = []
  let text = 's0', n = 0, state: SaveState = 'saved', commands = 0, closed = false, broken = '', /** Diesen fremden Stand will der Benutzer überschreiben */ allowed = ''
  /** Was in send auffällt, fängt das Speichern ab: merken */
  const bad = (why: string) => assert.fail(broken ||= `${why} (Start ${seed}): ${log.join(' ')}`)
  const io = async () => { if (r() < 0.6) await new Promise<void>(ok => wait.push(ok)) }
  const c = createSave<string>(() => ({
    now: () => text, same: (a, b) => a === b, write: x => x, manual: () => manual, delay: () => 1e8, onError: () => {},
    fetch: async () => { await io(); if (s.net === 'off') throw offline(); return { etag: '' + s.etag, text: s.text } },
    send: async (x, tag, explicit) => {
      if (closed) bad('nach dem Schließen gesendet')
      await io()
      const net = s.net
      if (net === 'off') throw offline()
      if (tag !== '' + s.etag) throw net === 'lost' ? offline() : http(409)
      if (s.foreign && tag !== allowed) bad('fremden Stand überschrieben')
      s.text = x; s.etag++; s.foreign = false; s.writes++; if (explicit) s.explicit++
      if (net === 'lost') throw offline()
      return '' + s.etag
    },
  }), x => { state = x; if (x === 'conflict' && !s.foreign && !touched) bad('Konflikt ohne fremden Stand') }, () => {}, 1e8)
  /** Eine fremde Änderung zwischen Ablehnung und Lesen darf auch dann ein Konflikt sein, wenn sie inzwischen beantwortet ist */
  let touched = false
  c.opened('1', text)
  const calls: Promise<unknown>[] = []
  const overwrite = () => c.answer(async () => { await io(); if (s.net === 'off') return; allowed = '' + s.etag; await c.overwrite(allowed) })
  const load = () => c.answer(async () => { await io(); if (s.net === 'off' || state !== 'conflict') return; text = s.text; s.foreign = false; c.opened('' + s.etag, text) })
  for (let i = 0; i < 40 && !closed; i++) {
    const k = pick(20)
    if (k < 6) { if (state !== 'conflict') { text = k < 4 ? 't' + ++n : ['s0', 't1', 't' + n][pick(3)]; log.push('tippen:' + text); c.changed() } }
    else if (k < 9) { log.push('speichern'); calls.push(c.flush()) }
    else if (k < 11) { log.push('Strg+S'); commands++; calls.push(c.flush(true)) }
    else if (k < 15) { log.push('weiter'); wait.splice(0, 1).forEach(f => f()) }
    else if (k < 17) { s.net = (['ok', 'off', 'lost', 'ok'] as const)[pick(4)]; log.push('Netz:' + s.net) }
    else if (k === 17 && r() < 0.4) { s.text = 'f' + ++n; s.etag++; s.foreign = touched = true; log.push('fremd') }
    else if (k === 18 && state === 'conflict') { const o = r() < 0.5; log.push(o ? 'überschreiben' : 'laden'); if (o) commands++; calls.push(o ? overwrite() : load()) }
    else if (k === 19 && r() < 0.05) { log.push('zu'); c.stop(); closed = true; text = 's0' }
    await turn()
    if (broken) bad('')
    if (!closed && state === 'saved' && !c.dirty() && !s.foreign && !wait.length && s.text !== text) bad(`„gespeichert“, aber in der Datei steht ${s.text} statt ${text}`)
  }
  s.net = 'ok'; let done = false; void Promise.allSettled(calls).then(() => { done = true })
  for (let i = 0; !done; i++) { if (i > 500) bad('hängt'); wait.splice(0).forEach(f => f()); await turn() }
  if (s.explicit > commands) bad('mehr eigene Versionen als Befehle')
  if (!closed && state !== 'conflict') {
    const end = async () => { let ok: boolean | null = null; void c.flush(manual).then(x => { ok = x }); for (let i = 0; ok === null; i++) { if (i > 500) bad('hängt am Ende'); wait.splice(0).forEach(f => f()); await turn() } return ok as boolean }
    const ok = await end()
    if (ok && !s.foreign && s.text !== text) bad('am Ende nicht in der Datei')
    if (!ok && state !== 'conflict') bad('am Ende weder gespeichert noch Konflikt')
  }
  c.stop()
  if (broken) bad('')
}
test('Zufallslauf: nichts geht verloren, kein fremder Stand wird ungefragt überschrieben, kein falscher Konflikt', async () => {
  const from = Number(process.env.SAVE_SEED ?? 1), ms = Number(process.env.SAVE_MS ?? 3000), end = Date.now() + ms; let i = 0
  while (Date.now() < end) await walk(from + i++)
  if (ms > 3000) console.log(i, 'Läufe')
})
