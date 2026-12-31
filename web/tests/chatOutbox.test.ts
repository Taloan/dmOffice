// Postausgang des Chats: was ohne Verbindung wartet, was endgültig abgelehnt ist
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'

class ApiError extends Error { status: number; constructor(status: number) { super('Fehler ' + status); this.status = status } }
class OfflineError extends Error {}

type Out = { id: string; text: string }
const KEY = 'dmoffice.chat.outbox'
const js = ts.transpileModule(readFileSync(new URL('../src/chat/outbox.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

/** Ein Browser mit gemeinsamem localStorage und beliebig vielen Tabs; der Server gibt die Antworten der Reihe nach. locks: mit navigator.locks (https) */
function browser(answers: (Error | null | Promise<void>)[], locks = false) {
  const store = new Map<string, string>(), posted: string[] = [], ids: (string | null)[] = []
  const tabs: Record<string, (e: { key: string | null }) => void>[] = []
  const held = new Set<string>()
  const navigator = !locks ? {} : { locks: { request: async (name: string, _: unknown, run: (l: unknown) => Promise<void> | undefined) => {
    if (held.has(name)) return run(null)
    held.add(name)
    try { return await run({ name }) } finally { held.delete(name) }
  } } }
  const tab = () => {
    const on: Record<string, (e: { key: string | null }) => void> = {}
    // Das Ereignis storage bekommen nur die anderen Tabs
    const changed = (key: string) => { for (const t of tabs) if (t !== on) t.storage?.({ key }) }
    const localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); changed(k) },
      removeItem: (k: string) => { store.delete(k); changed(k) },
    }
    const timers = { n: 0 }
    const window = { addEventListener: (n: string, f: (e: { key: string | null }) => void) => { on[n] = f }, setInterval: () => ++timers.n, clearInterval: () => {} }
    const m = { exports: {} as Record<string, any> }
    const api = { post: async (url: string, body: { text: string }) => {
      posted.push(body.text); ids.push(new URL(url, 'http://x').searchParams.get('sendId'))
      const a = answers.shift(); await Promise.resolve(); if (a instanceof Error) throw a; await a
      return { id: posted.length }
    } }
    new Function('require', 'module', 'exports', 'localStorage', 'window', 'navigator', js)((n: string) => n === '../api' ? { api, ApiError, OfflineError }
      : n === 'react' ? { useSyncExternalStore: (_: unknown, get: () => Out[]) => get() } : { fromDevice: () => ({}) }, m, m.exports, localStorage, window, navigator)
    tabs.push(on)
    const queue = (text: string, id = m.exports.newSendId() as string) => { m.exports.queue(id, 'u', 1, text); return id }
    return { box: m.exports, localStorage, timers, queue, shown: () => (m.exports.useOutbox() as Out[]).map(o => o.text) }
  }
  const waiting = () => (JSON.parse(store.get(KEY) ?? '[]') as Out[]).map(o => o.text)
  return { store, posted, ids, waiting, tab }
}

/** Ein einzelner Tab */
function setup(answers: (Error | null)[]) {
  const b = browser(answers)
  return { ...b, ...b.tab() }
}

test('Fehlt die Verbindung, wartet die Nachricht', () => {
  const { box } = setup([])
  assert.equal(box.offline(new OfflineError()), true)
  assert.equal(box.offline(new ApiError(503)), true)
  assert.equal(box.offline(new ApiError(403)), false)
})

test('Ohne Verbindung, ohne Anmeldung und bei Serverfehlern bleiben alle Nachrichten in ihrer Reihenfolge liegen', async () => {
  for (const e of [new OfflineError(), new ApiError(401), new ApiError(429), new ApiError(500)]) {
    const { box, queue, posted, waiting } = setup([e])
    queue('eins'); queue('zwei')
    const refused: string[] = []
    await box.flush('u', undefined, (o: { text: string }) => refused.push(o.text))
    assert.deepEqual(posted, ['eins'])
    assert.deepEqual(waiting(), ['eins', 'zwei'])
    assert.deepEqual(refused, [])
  }
})

test('Endgültig Abgelehntes fällt mit einer Meldung weg, der Rest geht hinaus', async () => {
  for (const status of [400, 403, 404, 413]) {
    const { box, queue, posted, waiting } = setup([new ApiError(status), null])
    queue('eins'); queue('zwei')
    const refused: string[] = []
    await box.flush('u', undefined, (o: { text: string }) => refused.push(o.text))
    assert.deepEqual(posted, ['eins', 'zwei'])
    assert.deepEqual(waiting(), [])
    assert.deepEqual(refused, ['eins'])
  }
})

/** Was der Server als Kennung annimmt (Core/SendId.cs) */
const VALID = /^[A-Za-z0-9_-]{16,80}$/

test('Geht nur die Antwort verloren, trägt jede Wiederholung die Kennung des ersten Versuchs', async () => {
  const { box, queue, posted, ids, waiting } = setup([new OfflineError(), new ApiError(504), null])
  const id = box.newSendId() as string
  assert.match(id, VALID)
  assert.equal(box.sendUrl(1, id), `/api/chat/rooms/1/messages?sendId=${id}`)
  queue('eins', id)
  await box.flush('u'); await box.flush('u'); await box.flush('u')
  assert.deepEqual(posted, ['eins', 'eins', 'eins'])
  assert.deepEqual(ids, [id, id, id])
  assert.deepEqual(waiting(), [])
})

test('Auch ohne https (kein randomUUID) entsteht eine gültige, eigene Kennung', t => {
  const { box } = setup([])
  const old = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
  t.after(() => Object.defineProperty(globalThis, 'crypto', old))
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true })
  const all = Array.from({ length: 200 }, () => box.newSendId() as string)
  for (const id of all) assert.match(id, VALID)
  assert.equal(new Set(all).size, 200)
})

test('Wartende Einträge der alten Version gehen hinaus, auch mit zu kurzer Kennung', async () => {
  const b = browser([new OfflineError(), null, null])
  const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e'
  b.store.set(KEY, JSON.stringify([
    { id: 'k3x9', user: 'u', room: 1, text: 'kurz', replyTo: null, created: 1766900000000 },
    { id: uuid, user: 'u', room: 1, text: 'lang', replyTo: null, created: 1766900000001 },
  ]))
  const { box } = b.tab()
  await box.flush('u'); await box.flush('u')
  assert.deepEqual(b.posted, ['kurz', 'kurz', 'lang'])
  assert.equal(b.ids[0], b.ids[1])
  assert.match(b.ids[0]!, VALID)
  assert.equal(b.ids[2], uuid)
  assert.deepEqual(b.waiting(), [])
})

test('Zwei Tabs: Keiner überschreibt, was der andere vorgemerkt hat, und beide zeigen denselben Stand', async () => {
  const b = browser([null, null])
  const one = b.tab(), two = b.tab()
  two.box.attach('u', () => {}, () => {})
  const id = one.queue('aus eins')
  assert.equal(two.timers.n, 1) // wartet etwas aus dem anderen Tab, versucht es auch dieser
  two.queue('aus zwei')
  assert.deepEqual(b.waiting(), ['aus eins', 'aus zwei'])
  assert.deepEqual(one.shown(), ['aus eins', 'aus zwei'])
  two.box.cancel(id)
  assert.deepEqual(one.shown(), ['aus zwei'])
  await one.box.flush('u')
  assert.deepEqual(b.posted, ['aus zwei'])
  assert.deepEqual(two.shown(), [])
})

test('Zwei Tabs mit navigator.locks: Jede Nachricht wird einmal gesendet', async () => {
  const b = browser([null, null, null], true)
  const one = b.tab(), two = b.tab()
  one.queue('a'); one.queue('b')
  await Promise.all([one.box.flush('u'), two.box.flush('u')])
  assert.deepEqual(b.posted, ['a', 'b'])
  // Die Sperre ist wieder frei
  two.queue('c'); await two.box.flush('u')
  assert.deepEqual(b.posted, ['a', 'b', 'c'])
  assert.deepEqual(b.waiting(), [])
})

test('Hängt ein Tab an der Anmeldung, sendet nach einer Minute ein anderer; der hängende beginnt nicht von vorn', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  let login = () => {}
  const b = browser([new Promise<void>(done => { login = done }), null], true)
  const one = b.tab(), two = b.tab()
  const id = one.queue('a')
  const hanging = one.box.flush('u')
  await settle()
  await two.box.flush('u')
  assert.deepEqual(b.posted, ['a']) // noch hält der erste Tab die Sperre
  t.mock.timers.tick(60_000)
  await settle()
  await one.box.flush('u')
  assert.deepEqual(b.posted, ['a'])
  await two.box.flush('u')
  assert.deepEqual(b.ids, [id, id])
  assert.deepEqual(b.waiting(), [])
  login()
  await hanging
  assert.deepEqual(one.shown(), [])
})

test('Zwei Tabs ohne navigator.locks: Senden beide zugleich, erkennt der Server die Kennung', async () => {
  const b = browser([null, null])
  const one = b.tab(), two = b.tab()
  one.queue('a')
  await Promise.all([one.box.flush('u'), two.box.flush('u')])
  assert.equal(new Set(b.ids).size, 1)
  assert.match(b.ids[0]!, VALID)
  assert.deepEqual(b.waiting(), [])
})

test('Kontowechsel: Ein Tab des vorigen Benutzers sendet nichts mehr und schreibt nichts zurück', async () => {
  const b = browser([null])
  const one = b.tab(), two = b.tab()
  b.store.set('dmoffice.user', 'u')
  one.queue('privat')
  // Abmelden oder Wechsel im anderen Tab (localData.ts)
  two.localStorage.removeItem(KEY)
  two.localStorage.setItem('dmoffice.user', 'v')
  assert.deepEqual(one.shown(), [])
  one.queue('danach')
  await one.box.flush('u')
  assert.deepEqual(b.posted, [])
  await two.box.flush('v')
  assert.deepEqual(b.posted, [])
})

test('Nimmt der Browser nichts an, bleibt die Nachricht in diesem Tab liegen und geht hinaus', async () => {
  const { box, queue, localStorage, posted, shown } = setup([null])
  localStorage.setItem = () => { throw new Error('voll') }
  queue('eins')
  assert.deepEqual(shown(), ['eins'])
  await box.flush('u')
  assert.deepEqual(posted, ['eins'])
  assert.deepEqual(shown(), [])
})

test('Von Hand wiederholt: derselbe Inhalt behält seine Kennung, bis er angekommen ist', () => {
  const ids = setup([]).box.sendIds()
  const first = ids.of('a')
  assert.match(first, /^[\w-]{16,80}$/)
  assert.equal(ids.of('a'), first)
  assert.notEqual(ids.of('b'), first)
  ids.done('a')
  assert.notEqual(ids.of('a'), first)
})

test('Jede Stelle, die eine Chat-Nachricht sendet, gibt eine Kennung mit', () => {
  const src = new URL('../src/', import.meta.url)
  const without: string[] = []
  for (const f of readdirSync(src, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f)) continue
    readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8').split('\n').forEach((line, i) => {
      if (/\.post\b.*\/api\/chat\/rooms\/\$\{[^}]+\}\/messages`/.test(line)) without.push(`${f}:${i + 1}`)
    })
  }
  assert.deepEqual(without, [])
  // Hochgeladenes: uploadToRoom verlangt die Kennung und gibt sie beim Abschließen mit
  assert.match(readFileSync(new URL('chat/store.ts', src), 'utf8'), /uploadToRoom\(room: number, file: File, sendId: string[\s\S]*?= \{ sendId \}[\s\S]*?finishToChat\(id, room, params\)/)
})
