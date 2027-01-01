// Laden, Speichern und Konflikte eines Dokuments ohne gemeinsames Bearbeiten (doc/useFileSave.ts): Getipptes geht auf keinem Weg verloren.
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// React, Server und Texte durch einfache Gegenstücke ersetzen; der Server schreibt nur mit passendem etag
const http = (status: number) => Object.assign(new (globalThis as any).fsApiError('HTTP ' + status), { status })
const world = {
  text: '', etag: 'e1', n: 1, offline: false, lose: false, wait: null as Promise<void> | null, puts: [] as { path: string; text: string; explicit?: boolean }[],
  async post(_: string, b: any) {
    const w = world.wait; world.wait = null; await w
    if (world.offline) throw new TypeError('offline')
    if (!b.create && b.etag !== world.etag) throw http(409)
    world.puts.push({ path: b.path, text: b.text, explicit: b.explicit }); world.etag = 'e' + ++world.n; world.text = b.text
    if (world.lose) { world.lose = false; throw new TypeError('offline') }
    return { etag: world.etag }
  },
  async get() { if (world.offline) throw new TypeError('offline'); return { item: { etag: world.etag } } },
  async blob() { if (world.offline) throw new TypeError('offline'); return new Blob([world.text]) },
}
Object.assign(globalThis, { fsWorld: world, fsEffects: [], fsApiError: class extends Error { status = 0 } })
const fake: Record<string, string> = {
  react: 'export const useRef = v => ({ current: v }), useState = v => { const b = [typeof v === "function" ? v() : v, x => { b[0] = x }]; return b }, useEffect = f => { fsEffects.push(f) }',
  '../../api': 'export const api = fsWorld, ApiError = fsApiError, q = x => x.path',
  '../../i18n': 'export const t = (s, x = {}) => s.replace(/\\{(\\w+)\\}/g, (_, k) => x[k]), tError = s => s',
  '../table': 'export const newId = () => "id"',
}
registerHooks({ resolve: (spec, ctx, next) => ctx.parentURL?.endsWith('/doc/useFileSave.ts') && fake[spec] ? { url: 'data:text/javascript,' + encodeURIComponent(fake[spec]), shortCircuit: true } : next(spec, ctx) })
const listeners: Record<string, (e: any) => void> = {}
const target = { addEventListener: (k: string, f: any) => { listeners[k] = f }, removeEventListener: () => {} }
Object.assign(globalThis, { document: { ...target, visibilityState: 'visible' }, window: { ...target, setTimeout: (f: any, ms: number) => setTimeout(f, ms).unref(), clearTimeout } })
const { useFileSave } = await import('../src/office/doc/useFileSave.ts')

const tick = () => new Promise(r => setTimeout(r, 2))
const gate = () => { let open = () => {}; world.wait = new Promise<void>(r => { open = r }); return () => open() }
async function open(manual = false, join?: () => Promise<boolean>) {
  Object.assign(world, { text: 'alt', etag: 'e1', n: 1, offline: false, lose: false, wait: null, puts: [] })
  const ed = { text: '' as string, notes: [] as string[] };
  (globalThis as any).fsEffects.length = 0
  const file = useFileSave<string>({ path: 'a.dmdoc', ext: '.dmdoc', now: () => ed.text, same: (a, b) => a === b, write: x => x, read: x => x, loaded: x => { ed.text = x }, onNote: x => ed.notes.push(x), manual: () => manual, join })
  const stops = (globalThis as any).fsEffects.map((f: any) => f())
  await tick()
  /** Der Editor ist weg: Statt des Dokuments liefert now den Stand vom Öffnen */
  return { file, ed, type: (x: string) => { ed.text = x; file.changed() }, close: (left = '') => { stops.forEach((f: any) => f?.()); ed.text = left } }
}

test('Antwort verloren, danach weitere Versuche ohne Netz: kein Konflikt mit dem eigenen Stand', async () => {
  const { file, type } = await open()
  type('A'); world.lose = true; assert.equal(await file.flush(), false); assert.equal(world.text, 'A')
  world.offline = true; for (const x of ['AB', 'ABC']) { type(x); await file.flush() }
  world.offline = false; assert.equal(await file.flush(), true); assert.equal(file.conflict(), false); assert.equal(world.text, 'ABC')
})
test('Antwort verloren und die Änderung zurückgenommen: gilt nicht als gespeichert, solange sie noch in der Datei steht', async () => {
  const { file, type } = await open()
  type('A'); world.lose = true; await file.flush(); type('alt')
  assert.equal(file.dirty(), true); assert.equal(await file.flush(), true); assert.equal(world.text, 'alt'); assert.equal(file.dirty(), false)
})
test('Ein fremder Stand bleibt auch nach verlorener Antwort ein Konflikt', async () => {
  const { file, type } = await open()
  type('A'); world.lose = true; await file.flush(); world.text = 'fremd'; world.etag = 'x'
  type('AB'); assert.equal(await file.flush(), false); assert.equal(file.conflict(), true); assert.equal(world.text, 'fremd')
})
test('Strg+S und weitergetippt: nur eine ausdrückliche Version', async () => {
  const { file, type } = await open()
  type('A'); const go = gate(), one = file.flush(true); await tick(); type('AB'); go(); await one
  assert.deepEqual(world.puts.map(x => [x.text, x.explicit]), [['A', true]]); assert.equal(file.dirty(), true)
  assert.equal(await file.flush(), true); assert.deepEqual(world.puts.map(x => [x.text, x.explicit]), [['A', true], ['AB', false]])
})
test('Schließen gleich nach Strg+S mit weiterem Text: Der Rest kommt noch in die Datei', async () => {
  const { file, type } = await open()
  type('A'); const go = gate(); void file.flush(true); await tick(); type('AB'); const end = file.flush(); go()
  assert.equal(await end, true); assert.equal(world.text, 'AB')
})
test('Konflikt, „Anderen Stand laden“ scheitert am Netz, danach „Überschreiben“: Der eigene Stand steht in der Datei', async () => {
  const { file, ed, type } = await open()
  type('meins'); world.text = 'fremd'; world.etag = 'x'; await file.flush(); assert.equal(file.conflict(), true)
  world.offline = true; await file.load(); assert.equal(file.conflict(), true); assert.deepEqual([ed.text, ed.notes], ['meins', ['offline']])
  world.offline = false; await file.overwrite(); assert.equal(world.text, 'meins'); assert.equal(file.conflict(), false)
})
test('Konflikt, die eigene Änderung ist schon zurückgenommen: „Überschreiben“ schreibt trotzdem', async () => {
  const { file, ed, type } = await open()
  type('meins'); world.text = 'fremd'; world.etag = 'x'; await file.flush(); ed.text = 'alt'
  await file.overwrite(); assert.equal(world.text, 'alt')
})
test('Während des Speicherns ohne Speichern geschlossen: Danach wird nichts mehr geschrieben, schon gar nicht der Stand vom Öffnen', async () => {
  const { file, type, close } = await open()
  type('A'); const go = gate(), run = file.flush(); await tick(); type('AB'); close('leer'); go(); await run; await tick()
  assert.deepEqual(world.puts.map(x => x.text), ['A'])
})
test('Änderung zurückgenommen, während sie gespeichert wird: ungespeichert, sonst schlösse sich der Editor ohne Nachfrage', async () => {
  const { file, type } = await open()
  type('A'); const go = gate(), run = file.flush(); await tick(); type('alt'); assert.equal(file.dirty(), true); go()
  assert.equal(await run, true); assert.equal(world.text, 'alt')
})
test('Zwei Antworten auf den Konflikt kurz nacheinander: Es gilt die erste', async () => {
  const { file, ed, type } = await open()
  type('meins'); world.text = 'fremd'; world.etag = 'x'; await file.flush()
  const go = gate(), one = file.overwrite(), two = file.saveCopy(); await tick(); go(); await one; await two
  assert.deepEqual(world.puts.map(x => [x.path, x.text]), [['a.dmdoc', 'meins']]); assert.equal(ed.text, 'meins')
})
test('Seite verlassen: gespeichert wird, nur auf Befehl aber nicht von selbst', async () => {
  const ways = [false]
  for (const manual of ways) {
    const { type } = await open(manual); type('A'); let asked = false
    listeners.beforeunload({ preventDefault: () => { asked = true } }); await tick()
    assert.deepEqual([asked, world.puts.length], [true, manual ? 0 : 1])
  }
})
test('Erneut laden im Konflikt versucht nicht noch einmal, gemeinsam zu öffnen: Die Frage bliebe dabei nicht stehen', async () => {
  let joins = 0
  const { file, type } = await open(false, async () => { joins++; return false })
  type('meins'); world.text = 'fremd'; world.etag = 'x'; await file.flush(); await file.load()
  assert.equal(joins, 1); assert.equal(file.conflict(), false)
})
