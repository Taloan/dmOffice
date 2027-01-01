// Texteditor: Suchen und Ersetzen am echten Editor. Ein regulärer Ausdruck läuft nie auf der Seite, und jeder Befehl nimmt den Such- und
// Ersatztext, der gerade im Feld steht.
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { type Find } from '../src/textedit/findRun.ts'
import { realWorker } from './texteditWorker.ts'

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/', pretendToBeVisual: true }), w = dom.window
for (const k of ['window', 'document', 'navigator', 'MutationObserver', 'HTMLElement', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'Range'] as const) Object.defineProperty(globalThis, k, { value: k === 'window' ? w : (w as never)[k], configurable: true, writable: true })

// Gemessen wird hier nichts, jsdom kennt keine Maße
w.requestAnimationFrame = globalThis.requestAnimationFrame = () => 0
const { getSearchQuery, search } = await import('@codemirror/search')
const { EditorState } = await import('@codemirror/state')
const { EditorView } = await import('@codemirror/view')
const { history, undo } = await import('@codemirror/commands')
const { createFinder, firstFrom, spotMarks } = await import('../src/textedit/finder.ts')
const { findGuard } = await import('../src/textedit/findGuard.ts')
const { expand } = await import('../src/textedit/findRun.ts')

type Hits = Parameters<Parameters<typeof createFinder>[0]['onHits']>[0]
const find = (text: string, replace = '', o: Partial<Find> = {}): Find => ({ text, replace, matchCase: false, regexp: true, word: false, ...o })
const until = async (ok: () => boolean, what: string, ms = 8000) => { for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) assert.fail('Zeit abgelaufen: ' + what); await new Promise(r => setTimeout(r, 10)) } }

function editor(text: string, delay = 20) {
  const log: string[] = [], hits: Hits[] = []
  let seenRegexp = false
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: text, extensions: [
    EditorState.lineSeparator.of('\n'), history({ newGroupDelay: 0 }), spotMarks, search({ literal: true, createPanel: () => ({ dom: document.createElement('div') }) }),
    // Die Regel selbst: CodeMirror bekommt nie einen regulären Ausdruck, denn das liefe auf der Seite
    EditorView.updateListener.of(u => { if (getSearchQuery(u.state).regexp) seenRegexp = true }),
  ] }) })
  const finder = createFinder({ view: () => view, guard: findGuard(() => realWorker('findWorker.ts', log)), onHits: h => hits.push(h), delay })
  return { view, finder, log, hits, doc: () => view.state.doc.toString(), sel: () => { const s = view.state.selection.main; return view.state.sliceDoc(s.from, s.to) + '@' + s.from },
    marks: () => [...view.dom.querySelectorAll('.cm-searchMatch')].map(e => e.textContent), last: () => hits[hits.length - 1], end() { assert.equal(seenRegexp, false, 'regulärer Ausdruck auf der Seite'); finder.stop(); view.destroy() } }
}

test('Ersatztext geändert und sofort „Alle ersetzen“: Es gilt, was im Feld steht', async () => {
  const e = editor('a1 a2 a3 a4')
  e.finder.update(find('a\\d', 'foo')); await until(() => e.last()?.n === 4, 'Treffer')
  await e.finder.replaceOne(find('a\\d', 'foo')) // geht zum ersten Treffer
  await e.finder.replaceOne(find('a\\d', 'foo'))
  assert.equal(e.doc(), 'foo a2 a3 a4'); assert.equal(e.sel(), 'a2@4')
  e.finder.update(find('a\\d', 'foo'))
  assert.equal(await e.finder.replaceAll(find('a\\d', 'neu')), true)
  assert.equal(e.doc(), 'foo neu neu neu')
  undo(e.view); assert.equal(e.doc(), 'foo a2 a3 a4') // ein Schritt
  // Auch der Suchtext: Der Lauf für den alten steht noch aus
  e.finder.update(find('foo', 'x')); await e.finder.replaceAll(find('a[23]', 'y'))
  assert.equal(e.doc(), 'foo y y a4')
  e.end()
})

test('Schlichter Text: ebenso, auch ohne dass die Anzeige schon nachgekommen ist', async () => {
  const e = editor('eins zwei eins zwei'), plain = (t: string, r: string) => find(t, r, { regexp: false })
  e.finder.update(plain('eins', 'A'))
  await e.finder.replaceAll(plain('zwei', 'B'))
  assert.equal(e.doc(), 'eins B eins B')
  await e.finder.replaceOne(plain('eins', 'C')); await e.finder.replaceOne(plain('eins', 'D'))
  assert.equal(e.doc(), 'D B eins B')
  e.end()
})

test('Ein Ausdruck, der am geänderten Text nicht fertig wird, hält die Seite nicht an', async () => {
  const e = editor('aaaa'), nested = find('(a+)+$', 'x')
  e.finder.update(nested); await until(() => e.last()?.n === 1, 'Treffer')
  const t0 = performance.now()
  e.view.dispatch({ changes: { from: 0, to: 4, insert: 'a'.repeat(40) + '!' } })
  e.finder.update(nested)
  const all = e.finder.replaceAll(nested), next = e.finder.go(nested, 1)
  assert.ok(performance.now() - t0 < 500, 'Die Seite steht')
  // Während der Thread rechnet, läuft hier alles weiter
  let ticks = 0; const id = setInterval(() => ticks++, 20)
  assert.deepEqual([await all, await next], [false, false])
  clearInterval(id); assert.ok(ticks > 20, String(ticks))
  assert.equal(e.doc(), 'a'.repeat(40) + '!'); assert.equal(e.last().slow, true); assert.ok(e.log.includes('beendet'))
  e.end()
})

test('Rückwärts suchen schneidet keine Zeile ab: Der Ausdruck läuft immer über den ganzen Text', async () => {
  // Bis zur Schreibmarke abgeschnitten fehlte das b, und derselbe Ausdruck fände kein Ende
  const e = editor('x ' + 'a'.repeat(40) + 'b'), f = find('(a+)+b')
  e.view.dispatch({ selection: { anchor: 30 } })
  const t0 = performance.now()
  assert.equal(await e.finder.go(f, -1), true)
  assert.ok(performance.now() - t0 < 5000); assert.equal(e.sel(), 'a'.repeat(40) + 'b@2')
  e.end()
})

test('Während des Suchens getippt: Ersetzt wird am neuen Text, nicht an alten Stellen', async () => {
  const e = editor('a1 a2'), run = e.finder.replaceAll(find('a(\\d)', '<$1>'))
  e.view.dispatch({ changes: { from: 0, insert: 'a9 ' } })
  assert.equal(await run, true); assert.equal(e.doc(), '<9> <1> <2>')
  e.end()
})

test('Weiter und zurück, am Rand herum; Anzeige „3 von 4“; Hervorhebung wandert beim Tippen mit', async () => {
  const e = editor('a1 b a2\na3 a4'), f = find('a\\d')
  e.finder.update(f); await until(() => e.last()?.n === 4, 'Treffer')
  assert.deepEqual(e.marks(), ['a1', 'a2', 'a3', 'a4'])
  const seen: string[] = []; for (const d of [1, 1, 1, 1, 1, -1, -1] as const) { await e.finder.go(f, d); seen.push(e.sel()) }
  assert.deepEqual(seen, ['a1@0', 'a2@5', 'a3@8', 'a4@11', 'a1@0', 'a4@11', 'a3@8'])
  e.finder.update(f); assert.equal(e.last().at, 3)
  assert.equal(e.view.dom.querySelector('.cm-searchMatch-selected')?.textContent, 'a3')
  e.view.dispatch({ changes: { from: 0, insert: 'xx ' } }); assert.deepEqual(e.marks(), ['a1', 'a2', 'a3', 'a4'])
  e.finder.update(find('b')); assert.deepEqual(e.marks(), []); assert.equal(e.last().wait, true)
  await until(() => e.last().n === 1, 'b'); assert.deepEqual(e.marks(), ['b'])
  e.finder.update(find('(')); assert.equal(e.last().bad, true); assert.equal(await e.finder.go(find('('), 1), false)
  e.finder.update(null); assert.deepEqual(e.marks(), [])
  e.end()
})

test('Leere Treffer, letzter Treffer, sehr viele Treffer', async () => {
  const e = editor('eins\nzwei')
  assert.equal(await e.finder.replaceAll(find('^', '- ')), true); assert.equal(e.doc(), '- eins\n- zwei')
  // Gemischte Zeilenenden: jede Zeile einmal, das \r bleibt am Zeilenende
  const m = editor('a\r\nb\nc\r\nd'); await m.finder.replaceAll(find('$', ';')); assert.equal(m.doc(), 'a;\r\nb;\nc;\r\nd;'); m.end()
  await e.finder.go(find('zwei'), 1); await e.finder.replaceOne(find('zwei', 'drei')); assert.equal(e.doc(), '- eins\n- drei'); assert.equal(e.sel(), '@13')
  e.end()
  const text = 'ab,'.repeat(30000), b = editor(text)
  await b.finder.replaceAll(find('(a)(b)', '$2$1')); assert.equal(b.doc(), 'ba,'.repeat(30000))
  undo(b.view); assert.equal(b.doc(), text); b.end()
})

test('Nur lesen: ersetzt wird nichts. Startet der Thread nicht, läuft der Ausdruck auch nicht auf der Seite', async () => {
  const view = new EditorView({ state: EditorState.create({ doc: 'a1', extensions: [EditorState.readOnly.of(true), spotMarks, search()] }) }), hits: Hits[] = []
  const f = createFinder({ view: () => view, guard: findGuard(() => { throw new Error('gesperrt') }), onHits: h => hits.push(h) })
  assert.equal(await f.replaceAll(find('a', 'b')), false); assert.equal(await f.go(find('a'), 1), false); assert.equal(hits.at(-1)?.off, true); assert.equal(view.state.doc.toString(), 'a1')
  f.stop(); view.destroy()
})

test('Ersatztext mit Gruppen', () => {
  const g = ['Hallo Welt', 'Hallo', 'Welt', undefined]
  assert.equal(expand('$2, $1! $& $$1 $9 $0 $3. $', g), 'Welt, Hallo! Hallo Welt $1 $9 $0 . $')
  assert.equal(expand('$12', g), 'Hallo2'); assert.equal(expand('$12', Array.from({ length: 13 }, (_, i) => 'g' + i)), 'g12')
  assert.deepEqual([0, 1, 5, 6, 99].map(x => firstFrom(Uint32Array.of(0, 2, 5, 7), x)), [0, 1, 1, 2, 2])
})

test('Regulärer Ausdruck: \\n, \\t und \\\\ im Ersatztext; schlichter Text bleibt, wie er dasteht', async () => {
  const g = ['a']
  assert.equal(expand('x\\ny\\tz', g), 'x\ny\tz'); assert.equal(expand('\\\\n \\$& \\d \\', g), '\\n \\a \\d \\')
  assert.equal(expand('$1', ['q', '\\n']), '\\n') // Was gefunden wurde, wird nicht gedeutet
  const e = editor('a;b;c')
  await e.finder.replaceAll(find(';', '\\n')); assert.equal(e.doc(), 'a\nb\nc'); assert.equal(e.view.state.doc.lines, 3)
  e.view.dispatch({ selection: { anchor: 0, head: 1 } }); await e.finder.replaceOne(find('[abc]', '$&\\n\\t')); assert.equal(e.doc(), 'a\n\t\nb\nc'); assert.equal(e.sel(), 'b@4')
  await e.finder.replaceAll(find('c', '\\n', { regexp: false })); assert.equal(e.doc(), 'a\n\t\nb\n\\n')
  e.end()
})
