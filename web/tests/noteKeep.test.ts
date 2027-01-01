import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNoteKeep, type KeptNote } from '../src/notes/noteKeep.ts'
import { createNoteOutbox, type Outcome } from '../src/notes/noteOutbox.ts'

/** Speicher des Browsers, der das Schließen des Tabs überdauert */
function memory(limit = Infinity) {
  const m = new Map<string, string>()
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { if (v.length > limit) throw new Error('QuotaExceeded'); m.set(k, v) },
    removeItem: (k: string) => { m.delete(k) },
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size },
  }
}
const text = { base: '/api/notes', id: 7, body: JSON.stringify({ blocks: [{ html: '<p>neu</p>' }], plain: 'neu', version: 'v1' }), blocks: ['<p>neu</p>'], text: 'neu', folder: null }
const offline = async () => { throw new TypeError('Failed to fetch') }

test('Beendet ohne Server: Der Text ist nach dem nächsten Öffnen noch da und kommt unverändert an', async () => {
  const store = memory(), told: [Outcome, boolean][] = []
  const box = createNoteOutbox(offline, undefined, undefined, createNoteKeep(() => store, () => 'anna', 'tab1'))
  await box.add({ ...text, done: (h, kept) => told.push([h, kept]) }, 'wait')
  assert.deepEqual(told, [['waiting', true]])
  // Neu geöffnet
  const keep = createNoteKeep(() => store, () => 'anna', 'tab2'), calls: string[] = []
  const left = keep.left()
  assert.equal(left.length, 1)
  const next = createNoteOutbox(async (method, url, body) => { calls.push(`${method} ${url} ${body}`); return { status: 200, data: {} } }, undefined, undefined, keep)
  const later: string[] = []
  await next.resume(left.map(x => ({ key: x.key, note: { ...x.note, done: how => { later.push(how) } } })))
  // Auch ohne Umweg gleich angekommen: gemeldet, damit die Liste den neuen Stand holt
  assert.deepEqual(later, ['saved'])
  assert.deepEqual(calls, [`PUT /api/notes/7/content ${text.body}`])
  assert.equal(next.size, 0)
  assert.equal(store.m.size, 0)
})

test('Wieder aufgenommen und weiter ohne Server: bleibt liegen, auch über ein drittes Öffnen', async () => {
  const store = memory()
  createNoteKeep(() => store, () => 'anna', 'tab1').put('tab1.1', text)
  for (const tab of ['tab2', 'tab3']) {
    const keep = createNoteKeep(() => store, () => 'anna', tab)
    const box = createNoteOutbox(offline, undefined, undefined, keep)
    await box.resume(keep.left().map(x => ({ key: x.key, note: { ...x.note, done: () => {} } })))
    assert.equal(box.size, 1)
    assert.equal(store.m.size, 1)
  }
})

test('Was nur noch als Kopie geht oder abgelehnt ist, bleibt es nach dem Öffnen', async () => {
  const store = memory()
  const box = createNoteOutbox(async () => ({ status: 403, data: null }), undefined, undefined, createNoteKeep(() => store, () => 'anna', 'tab1'))
  await box.add({ ...text, done: () => {} })
  const [x] = createNoteKeep(() => store, () => 'anna', 'tab2').left()
  assert.equal(x.note.why, 'refused')
  assert.equal(x.note.stuck, true)
  assert.equal(x.note.body, null)
  box.drop(box.stuck()[0])
  assert.equal(store.m.size, 0)
})

test('Nur eigener Text: nicht der eines anderen Benutzers, nicht nach dem Abmelden, nicht aus dem Tresor', () => {
  const store = memory()
  let user: string | null = 'anna'
  const keep = createNoteKeep(() => store, () => user, 'tab1')
  assert.equal(keep.put('a', { ...text, base: '/api/notes/vault/Privat' }), false)
  assert.equal(keep.put('a', text), true)
  assert.equal(createNoteKeep(() => store, () => 'berta', 'tab2').left().length, 0)
  store.m.clear(); user = null
  assert.equal(keep.put('a', text), false)
  user = 'berta'
  assert.equal(keep.put('a', text), false)
  assert.equal(store.m.size, 0)
})

test('Speicher voll: gilt als nicht abgelegt, der vorige Stand bleibt bis zum Ankommen', () => {
  const store = memory(400)
  const keep = createNoteKeep(() => store, () => 'anna', 'tab1')
  assert.equal(keep.put('a', text), true)
  assert.equal(keep.put('a', { ...text, text: 'x'.repeat(500) } satisfies Partial<KeptNote> as any), false)
  assert.equal(createNoteKeep(() => store, () => 'anna', 'tab2').left()[0].note.text, 'neu')
  keep.drop('a')
  assert.equal(store.m.size, 0)
})
