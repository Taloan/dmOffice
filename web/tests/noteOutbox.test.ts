import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNoteOutbox, sameBlocks, sendResult, type Outcome, type PendingNote } from '../src/notes/noteOutbox.ts'

type Answer = { status: number; data?: unknown } | 'offline'

/** Server, der Anfragen der Reihe nach mit den vorgegebenen Antworten bedient. */
function setup(answers: Answer[]) {
  const calls: { method: string; url: string; body: any }[] = []
  const sizes: number[] = []
  const told: Outcome[] = []
  const box = createNoteOutbox(async (method, url, body) => {
    calls.push({ method, url, body: body ? JSON.parse(body) : null })
    const a = answers.shift() ?? 'offline'
    if (a === 'offline') throw new TypeError('Failed to fetch')
    return { status: a.status, data: a.data ?? null }
  }, n => sizes.push(n))
  const note = (over: Partial<PendingNote> = {}): PendingNote => ({
    base: '/api/notes', id: 7, body: JSON.stringify({ blocks: [{ i: 0 }, { html: '<p>neu</p>' }], plain: 'alt\nneu', version: 'v1' }),
    blocks: ['<p>alt</p>', '<p>neu</p>'], text: 'alt\nneu', folder: 'f1', done: how => told.push(how), ...over,
  })
  return { box, calls, sizes, told, note, answers }
}

test('Antwort des Servers: ohne Antwort, ohne Anmeldung oder bei Serverfehler später noch einmal, sonst endgültig', () => {
  assert.equal(sendResult(null), 'wait')
  assert.equal(sendResult(401), 'wait')
  assert.equal(sendResult(423), 'wait')
  assert.equal(sendResult(429), 'wait')
  assert.equal(sendResult(503), 'wait')
  assert.equal(sendResult(200), 'ok')
  assert.equal(sendResult(204), 'ok')
  assert.equal(sendResult(409), 'stale')
  assert.equal(sendResult(403), 'refused')
  assert.equal(sendResult(404), 'refused')
})

test('Ohne Verbindung verlassene Notiz: der Text bleibt liegen und kommt unverändert in die Notiz, sobald der Server antwortet', async () => {
  const { box, calls, told, note, answers, sizes } = setup(['offline', 'offline'])
  const n = note()
  await box.add(n, 'wait')
  assert.equal(box.size, 1)
  assert.ok(box.has('/api/notes', 7))
  assert.deepEqual(told, ['waiting'])
  await box.flush()
  assert.equal(box.size, 1)
  // Nur einmal gemeldet, nicht bei jedem Versuch
  assert.deepEqual(told, ['waiting'])
  answers.push({ status: 200, data: { version: 'v2' } })
  await box.flush()
  assert.equal(box.size, 0)
  assert.ok(!box.has('/api/notes', 7))
  assert.deepEqual(told, ['waiting', 'saved'])
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), Array(3).fill('PUT /api/notes/7/content'))
  assert.deepEqual(calls[2].body, JSON.parse(n.body!))
  assert.deepEqual(sizes, [1, 0])
})

test('Gelingt der Versuch sofort, bleibt es still', async () => {
  const { box, told, note } = setup([{ status: 200 }])
  await box.add(note())
  assert.equal(box.size, 0)
  assert.deepEqual(told, [])
})

test('Notiz inzwischen geändert: der Text wird eine eigene Kopie im selben Ordner, die Notiz bleibt unberührt', async () => {
  const { box, calls, told, note } = setup(['offline', { status: 409 }, { status: 200, data: { blocks: ['<p>alt</p>', '<p>von woanders</p>'] } }, { status: 200, data: { id: 12 } }, { status: 200 }])
  await box.add(note())
  await box.flush()
  assert.equal(box.size, 0)
  assert.deepEqual(told, ['waiting', 'copiedStale'])
  assert.deepEqual(calls.slice(2).map(c => `${c.method} ${c.url}`), ['GET /api/notes/7', 'POST /api/notes', 'PUT /api/notes/12/content'])
  assert.deepEqual(calls[3].body, { folder: 'f1' })
  assert.deepEqual(calls[4].body, { blocks: [{ html: '<p>alt</p>' }, { html: '<p>neu</p>' }], plain: 'alt\nneu' })
})

test('Notiz nimmt den Text nicht mehr an: Kopie bei den eigenen Notizen, wenn der Ordner sie auch ablehnt', async () => {
  const { box, calls, told, note } = setup([{ status: 403 }, { status: 403 }, { status: 200, data: { id: 3 } }, { status: 200 }])
  await box.add(note({ base: '/api/notes/vault/a' }))
  assert.equal(box.size, 0)
  assert.deepEqual(told, ['copiedRefused'])
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['PUT /api/notes/vault/a/7/content', 'POST /api/notes/vault/a', 'POST /api/notes/vault/a', 'PUT /api/notes/vault/a/3/content'])
  assert.deepEqual(calls[2].body, { folder: null })
})

test('Schon beim Verlassen abgelehnt: die Notiz wird nicht noch einmal beschrieben', async () => {
  const { box, calls, told, note } = setup([{ status: 200, data: { blocks: ['<p>anders</p>'] } }, { status: 200, data: { id: 5 } }, { status: 200 }])
  await box.add(note(), 'stale')
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['GET /api/notes/7', 'POST /api/notes', 'PUT /api/notes/5/content'])
  assert.deepEqual(told, ['copiedStale'])
})

test('Bricht die Verbindung zwischen Anlegen und Füllen der Kopie ab, entsteht später keine zweite Kopie', async () => {
  const { box, calls, told, note, answers } = setup([{ status: 200, data: { id: 5 } }, 'offline'])
  await box.add(note({ body: null }))
  assert.equal(box.size, 1)
  assert.deepEqual(told, ['waiting'])
  answers.push({ status: 200 })
  await box.flush()
  assert.equal(box.size, 0)
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['POST /api/notes', 'PUT /api/notes/5/content', 'PUT /api/notes/5/content'])
  assert.deepEqual(told, ['waiting', 'copiedStale'])
})

test('Lässt sich ein Text nirgends unterbringen, bleibt er liegen und hält die übrigen nicht auf', async () => {
  const { box, told, note, answers } = setup([{ status: 400 }, { status: 400 }, { status: 400 }, { status: 200 }])
  const other: Outcome[] = []
  box.add(note())
  await box.add(note({ id: 8, done: how => other.push(how) }))
  assert.equal(box.size, 1)
  assert.ok(box.has('/api/notes', 7))
  assert.ok(!box.has('/api/notes', 8))
  assert.deepEqual(other, [])
  // Weitere Versuche melden dieselbe Lage nicht noch einmal
  answers.push({ status: 400 }, { status: 400 })
  await box.flush()
  assert.deepEqual(told.filter(x => x === 'stuck'), ['stuck'])
  assert.equal(box.size, 1)
})

test('Mehrere Texte gehen in der Reihenfolge hinaus, in der sie liegen blieben', async () => {
  const { box, calls, note, answers } = setup(['offline', 'offline'])
  await box.add(note({ id: 1 }))
  await box.add(note({ id: 2 }))
  assert.equal(box.size, 2)
  const before = calls.length
  answers.push({ status: 200 }, { status: 200 })
  await box.flush()
  assert.deepEqual(calls.slice(before).map(c => c.url), ['/api/notes/1/content', '/api/notes/2/content'])
  assert.equal(box.size, 0)
})

test('Solange Text für eine Adresse liegt, ist das abzulesen: je Adresse, nicht je Nummer', async () => {
  const { box, note, answers } = setup(['offline'])
  await box.add(note({ base: '/api/notes/vault/a' }))
  assert.ok(box.holds('/api/notes/vault/a'))
  assert.ok(!box.holds('/api/notes'))
  answers.push({ status: 200 })
  await box.flush()
  assert.ok(!box.holds('/api/notes/vault/a'))
})

test('Endgültig abgelehnter Text wird nicht weiter gesendet; er lässt sich abholen und danach entfernen', async () => {
  const { box, calls, sizes, told, note, answers } = setup([{ status: 413 }, { status: 413 }, { status: 413 }])
  const open: number[] = []
  const box2 = createNoteOutbox(async () => ({ status: 413, data: null }), (_, o) => open.push(o))
  await box2.add(note({ done: () => {} }))
  assert.deepEqual(open, [1, 0])
  await box.add(note({ base: '/api/notes/vault/a', text: 'mein Text' }))
  assert.deepEqual(told, ['stuck'])
  const asked = calls.length
  // Auch wenn der Server jetzt annähme: kein weiterer Versuch von selbst
  answers.push({ status: 200 }, { status: 200, data: { id: 9 } }, { status: 200 })
  await box.flush()
  await box.flush()
  assert.equal(calls.length, asked)
  // Für die Adresse wird nichts mehr gesendet, der Text liegt aber noch
  assert.ok(!box.holds('/api/notes/vault/a'))
  assert.equal(box.size, 1)
  const [stuck] = box.stuck()
  assert.equal(stuck.text, 'mein Text')
  assert.deepEqual(stuck.blocks, ['<p>alt</p>', '<p>neu</p>'])
  box.drop(stuck)
  assert.equal(box.size, 0)
  assert.deepEqual(box.stuck(), [])
  assert.deepEqual(sizes, [1, 1, 0])
})

test('Entfernen lässt sich nur, was endgültig abgelehnt ist: wartender Text bleibt', async () => {
  const { box, note } = setup(['offline'])
  const n = note()
  await box.add(n)
  assert.deepEqual(box.stuck(), [])
  box.drop(n)
  assert.equal(box.size, 1)
})

test('Kam nur die Antwort nicht an und die Notiz hat den Text schon, entsteht keine Kopie', async () => {
  // Der Server schreibt denselben Inhalt etwas anders (<br />, &#160;)
  const { box, calls, told, note } = setup(['offline', { status: 409 }, { status: 200, data: { blocks: ['<p>alt</p>', '<p>neu</p>'] } }])
  await box.add(note())
  await box.flush()
  assert.equal(box.size, 0)
  assert.deepEqual(told, ['waiting', 'saved'])
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['PUT /api/notes/7/content', 'PUT /api/notes/7/content', 'GET /api/notes/7'])
})

test('Meldet schon der Editor einen neueren Stand und es ist der eigene Text, bleibt es still und ohne Kopie', async () => {
  const { box, calls, told, note } = setup([{ status: 200, data: { blocks: ['<p>alt</p>', '<p>neu</p>'] } }])
  await box.add(note(), 'stale')
  assert.equal(box.size, 0)
  assert.deepEqual(told, [])
  assert.deepEqual(calls.map(c => c.method), ['GET'])
})

test('Lässt sich der Stand der Notiz gerade nicht holen, wartet der Text; ist die Notiz weg, wird er eine Kopie', async () => {
  const { box, calls, told, note, answers } = setup(['offline'])
  await box.add(note(), 'stale')
  assert.equal(box.size, 1)
  assert.deepEqual(told, ['waiting'])
  answers.push({ status: 404 }, { status: 200, data: { id: 4 } }, { status: 200 })
  await box.flush()
  assert.equal(box.size, 0)
  assert.deepEqual(told, ['waiting', 'copiedStale'])
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['GET /api/notes/7', 'GET /api/notes/7', 'POST /api/notes', 'PUT /api/notes/4/content'])
})

test('Der Stand der Notiz wird in der Schreibweise des Editors verglichen', async () => {
  const seen: string[][] = []
  const box = createNoteOutbox(async method => method === 'GET' ? { status: 200, data: { blocks: ['vom Server'] } } : { status: 409, data: null },
    undefined, blocks => { seen.push(blocks); return ['<p>alt</p>', '<p>neu</p>'] })
  const told: Outcome[] = []
  await box.add({ base: '/api/notes', id: 7, body: '{}', blocks: ['<p>alt</p>', '<p>neu</p>'], text: '', folder: null, done: how => told.push(how) })
  assert.deepEqual(seen, [['vom Server']])
  assert.equal(box.size, 0)
  assert.deepEqual(told, [])
})

test('Gleicher Inhalt: nur die Schreibweise darf abweichen, nicht Text, Auszeichnung oder Reihenfolge', () => {
  assert.ok(sameBlocks(['<p>a<br>b</p>', '<p></p>'], ['<p>a<br />b</p>', '<p />']))
  assert.ok(sameBlocks(['<p>a&nbsp;b "c"</p>'], ['<p>a&#160;b &quot;c&quot;</p>']))
  assert.ok(sameBlocks(['<p>a</p>', '<p>b</p>'], ['<p>a</p><p>b</p>']))
  assert.ok(sameBlocks(['<p><img src="blob:x.png"></p>'], ['<p><img src="blob:x.png" /></p>']))
  assert.ok(!sameBlocks(['<p>a</p>'], ['<p>a</p>', '<p>b</p>']))
  assert.ok(!sameBlocks(['<p><b>a</b>b</p>'], ['<p><b>ab</b></p>']))
  assert.ok(!sameBlocks(['<p>a b</p>'], ['<p>a&nbsp;b</p>']))
  assert.ok(!sameBlocks(['<p>b</p>', '<p>a</p>'], ['<p>a</p>', '<p>b</p>']))
  assert.ok(!sameBlocks(['<p>a</p>'], []))
})

/** Server, der nach der Adresse antwortet; gibt die Anfragen in ihrer Reihenfolge zurück. */
function byUrl(status: (method: string, url: string) => number | null) {
  const calls: string[] = []
  const box = createNoteOutbox(async (method, url) => {
    calls.push(`${method} ${url}`)
    const s = status(method, url)
    if (s === null) throw new TypeError('Failed to fetch')
    return { status: s, data: method === 'POST' ? { id: 90 } : null }
  })
  const add = (base: string, id: number, first: 'wait' | 'refused', body: string | null = '{}') => {
    const told: Outcome[] = []
    const run = box.add({ base, id, body, blocks: ['<p>neu</p>'], text: 'neu', folder: null, done: how => told.push(how) }, first)
    return { told, run }
  }
  return { box, calls, add }
}

test('Geschlossener Tresor hält nur seine eigenen Texte auf, die übrigen werden gesichert', async () => {
  let open = false
  const { box, calls, add } = byUrl((_, url) => url.startsWith('/api/notes/vault/1') && !open ? 423 : 200)
  const a = add('/api/notes/vault/1', 7, 'wait'), b = add('/api/notes/vault/1', 8, 'wait')
  const saved = add('/api/notes', 7, 'wait'), copied = add('/api/notes', 9, 'refused')
  await copied.run
  assert.equal(box.size, 2)
  assert.deepEqual([a.told, saved.told, copied.told], [['locked'], [], ['copiedRefused']])
  assert.ok(!calls.includes('PUT /api/notes/vault/1/8/content'))
  assert.ok(!box.holds('/api/notes'))
  open = true
  await box.flush()
  assert.equal(box.size, 0)
  assert.deepEqual([a.told, b.told], [['locked', 'saved'], []])
})

test('Ein Fehler des Servers bei einer Notiz hält die anderen nicht auf, spätere Texte derselben Notiz überholen nicht', async () => {
  const { box, calls, add } = byUrl((_, url) => url === '/api/notes/7/content' ? 500 : 200)
  add('/api/notes', 7, 'wait')
  await box.flush()
  calls.length = 0
  add('/api/notes', 7, 'wait', '{"spaeter":1}')
  await add('/api/notes', 8, 'wait').run
  assert.equal(box.size, 2)
  assert.ok(box.has('/api/notes', 7) && !box.has('/api/notes', 8))
  assert.equal(calls.filter(c => c === 'PUT /api/notes/7/content').length, 2) // je Durchgang einmal
})

test('Ohne Antwort, ohne Anmeldung oder gebremst endet der Durchgang beim ersten Text', async () => {
  for (const status of [null, 401, 429]) {
    const { box, calls, add } = byUrl(() => status)
    add('/api/notes', 7, 'wait')
    await add('/api/notes', 8, 'wait').run
    assert.equal(box.size, 2)
    assert.ok(!calls.includes('PUT /api/notes/8/content'))
  }
})
