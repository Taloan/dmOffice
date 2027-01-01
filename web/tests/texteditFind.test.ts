// Texteditor: Suche mit regulären Ausdrücken – Durchlauf wie im Editor und der Probelauf im eigenen Thread, der einen Ausdruck
// abweist, der an einem Text nicht fertig wird.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import { findGuard, type GuardWorker, limitFor } from '../src/textedit/findGuard.ts'
import { type Find, queryOf, scan, scanState } from '../src/textedit/findRun.ts'

const find = (text: string, o: Partial<Find> = {}): Find => ({ text, replace: '', matchCase: false, regexp: true, word: false, ...o })

test('Durchlauf zählt wie der Editor: je Zeile, Groß- und Kleinschreibung, ganze Wörter, schlichter Text', () => {
  const state = scanState('Eins zwei\r\nzwei Zwei zweifel\nEnde')
  assert.equal(state.doc.lines, 3) // nur \n trennt, das \r bleibt ein Zeichen
  assert.equal(scan(state, find('zwei')), 4)
  assert.equal(scan(state, find('zwei', { matchCase: true })), 3)
  assert.equal(scan(state, find('zwei', { word: true })), 3)
  assert.equal(scan(state, find('^\\w+')), 3)
  assert.equal(scan(state, find('i$')), 1)
  assert.equal(scan(state, find('\\r$')), 1)
  assert.equal(scan(state, find('.', { regexp: false })), 0)
  assert.equal(scan(state, find('(', { regexp: true })), 0) // ungültig: kein Treffer, kein Fehler
  assert.equal(queryOf(find('(')).valid, false)
  assert.equal(scan(state, find('')), 0)
})

/** Thread zum Probieren: derselbe Durchlauf wie im Browser, hier über worker_threads */
const CODE = `
  const { parentPort } = require('node:worker_threads')
  let text = ''
  parentPort.on('message', m => {
    if (m.text !== undefined) text = m.text
    const re = new RegExp(m.find.text, 'gm'); let n = 0
    for (const line of text.split('\\n')) { re.lastIndex = 0; while (re.exec(line)) { n++; if (re.lastIndex === 0) break } }
    parentPort.postMessage({ id: m.id, n })
  })
  parentPort.postMessage({ ready: true })`
function nodeWorker(log: string[]): GuardWorker {
  const w = new Worker(CODE, { eval: true }), map = new Map<unknown, (m: unknown) => void>()
  return {
    postMessage: m => { log.push((m as { text?: string }).text === undefined ? 'frage' : 'frage+text'); w.postMessage(m) },
    terminate: () => { log.push('beendet'); void w.terminate() },
    addEventListener: (type, f) => { const g = (m: unknown) => f({ data: m }); map.set(f, g); w.on(type, g) },
    removeEventListener: (type, f) => { const g = map.get(f); if (g) w.off(type, g) },
  }
}

test('Probelauf: Ein Ausdruck, der nicht fertig wird, gilt als zu aufwendig; der Thread wird beendet und der nächste Ausdruck läuft wieder', async () => {
  const log: string[] = [], guard = findGuard(() => nodeWorker(log))
  const text = 'Zeile eins\n' + 'a'.repeat(40) + 'b\nZeile drei\n', doc = {}, NESTED = '(a+)+' + '$'
  const ask = (q: string, wanted?: () => boolean) => guard.check(doc, text.length, () => text, find(q), wanted)
  // Die Antwort nennt die Zahl der Treffer im ganzen Text
  assert.deepEqual(await ask('Zeile'), { verdict: 'ok', n: 2 })
  // Derselbe Text geht nur einmal hinüber
  assert.deepEqual(await ask('a+b'), { verdict: 'ok', n: 1 })
  assert.deepEqual(log, ['frage+text', 'frage'])
  const t0 = Date.now()
  assert.deepEqual(await ask(NESTED), { verdict: 'slow', n: 0 })
  assert.ok(Date.now() - t0 < limitFor(text.length) + 1500, 'wartet nur die Frist ab')
  assert.equal(log.at(-1), 'beendet')
  // Danach ein neuer Thread, der den Text wieder bekommt
  assert.deepEqual(await ask('drei'), { verdict: 'ok', n: 1 })
  assert.equal(log.at(-1), 'frage+text')
  // Eine überholte Frage wird gar nicht erst gestellt
  const n = log.length
  assert.equal((await ask(NESTED, () => false)).verdict, 'slow')
  assert.equal(log.length, n)
  guard.stop()
})

test('Probelauf: Startet der Thread nicht, wird das gemeldet und nicht gewartet, bis die Frist der Suche abläuft', async () => {
  const dead: GuardWorker = { postMessage() {}, terminate() {}, addEventListener(type, f) { if (type === 'error') setTimeout(() => f({}), 5) }, removeEventListener() {} }
  assert.equal((await findGuard(() => dead).check({}, 3, () => 'abc', find('a'))).verdict, 'failed')
  assert.equal((await findGuard(() => { throw new Error('gesperrt') }).check({}, 3, () => 'abc', find('a'))).verdict, 'failed')
  assert.ok(limitFor(20_000_000) > limitFor(1000))
})
