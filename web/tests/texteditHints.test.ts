// Texteditor, Autovervollständigung: Funktionen der Datei und ihre Parameter, der Aufruf an der Schreibmarke, Zeichenpaare, Einstellungen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { activeParam, callAt, pairChar, pairsOf, signatures, splitArgs, suggestNow, typedWord } from '../src/textedit/hints.ts'
import { DEFAULTS, readSettings } from '../src/textedit/settings.ts'

const at = (text: string) => { const pos = text.indexOf('|'); return callAt(text.replace('|', ''), pos) }

test('Funktionen der Datei: Schreibweisen der Sprachen', () => {
  const s = signatures([
    'function gruss(name, anrede = "Hallo") {', '}',
    'async function* lauf(a,b){}',
    'def summe(a, b=2, *rest):',
    'func Teile(x int, y int) (int, error) {',
    'fn flaeche(breite: u32, hoehe: u32) -> u32 {',
    'const quad = (x) => x * x',
    'let alt = function (p, q) {',
    'const fern = async (url, opts = fetchOpts(1)) => {',
    'public static int Rechne(int a, List<int, string> b) {',
    '  speichern(pfad, daten) {',
    'if (x) {', '} else if (y) {', 'for (let i = 0; i < 3; i++) {', 'return machen(1) {', 'while (true) {',
  ].join('\n'))
  assert.deepEqual(s.get('gruss'), [['name', 'anrede = "Hallo"']])
  assert.deepEqual(s.get('lauf'), [['a', 'b']])
  assert.deepEqual(s.get('summe'), [['a', 'b=2', '*rest']])
  assert.deepEqual(s.get('Teile'), [['x int', 'y int']])
  assert.deepEqual(s.get('flaeche'), [['breite: u32', 'hoehe: u32']])
  assert.deepEqual(s.get('quad'), [['x']])
  assert.deepEqual(s.get('alt'), [['p', 'q']])
  assert.deepEqual(s.get('fern'), [['url', 'opts = fetchOpts(1)']])
  assert.deepEqual(s.get('Rechne'), [['int a', 'List<int, string> b']])
  assert.deepEqual(s.get('speichern'), [['pfad', 'daten']])
  for (const no of ['if', 'for', 'while', 'machen', 'else']) assert.equal(s.has(no), false, no)
})

test('Funktionen der Datei: gleichnamige, leere Klammern, Grenzen', () => {
  const s = signatures('function f() {}\nfunction f(a) {}\nfunction f(a) {}\nfunction f(a, b) {}\nfunction f(a, b, c) {}\nfunction f(a, b, c, d) {}')
  assert.deepEqual(s.get('f'), [[], ['a'], ['a', 'b']])
  assert.equal(signatures('function f(a) {}' + ' '.repeat(1_000_001)).size, 0)
  assert.deepEqual(splitArgs('a, [1, 2], {x: 1, y: 2}, f(3, 4)'), ['a', '[1, 2]', '{x: 1, y: 2}', 'f(3, 4)'])
  assert.deepEqual(splitArgs('  '), [])
  // Umlaute und Dollar im Namen
  assert.deepEqual(signatures('function größe($el, über) {}').get('größe'), [['$el', 'über']])
})

test('Aufruf an der Schreibmarke', () => {
  assert.deepEqual(at('x = gruss(|'), { name: 'gruss', index: 0, open: 9 })
  assert.deepEqual(at('gruss("a, b", |')?.index, 1)
  assert.deepEqual(at('gruss(f(1, 2), [3, 4], {a: 1, b: 2}, |')?.index, 3)
  assert.deepEqual(at('gruss(1, {a: 1, |')?.index, 1)
  assert.deepEqual(at('aussen(1, innen(2, |'), { name: 'innen', index: 1, open: 15 })
  assert.deepEqual(at('aussen(1, innen(2, 3), |')?.name, 'aussen')
  assert.deepEqual(at("sag('it', |")?.index, 1)
  assert.deepEqual(at('gruss (\n  1,\n  |')?.index, 1)
  assert.equal(at('gruss(1)|'), null)
  assert.equal(at('if (|'), null)
  assert.equal(at('(|'), null)
  assert.equal(at('function gruss(|'), null)
  assert.equal(at('def gruss(a, |'), null)
  assert.equal(at('kein Aufruf |'), null)
  // Offene Zeichenkette: Ihr Komma trennt keine Parameter
  assert.deepEqual(at('log("Hallo, We|')?.index, 0)
  assert.deepEqual(at('log(1, "Hallo, We|')?.index, 1)
  assert.deepEqual(at("log('Hallo, We|")?.index, 0)
  // Im Rumpf einer übergebenen Funktion gibt es keinen Hinweis des äußeren Aufrufs mehr, in einem Objekt schon
  assert.equal(at("run('x', () => {\n  let a = 1\n  |"), null)
  assert.equal(at('run(function (a) {\n  |'), null)
  assert.deepEqual(at('run(1, {\n  a: 1,\n  |')?.index, 1)
  // Ein Apostroph im Text ist keine Zeichenkette
  assert.deepEqual(at("sag(1, it's |")?.index, 1)
})

test('Hervorgehobener Parameter', () => {
  assert.equal(activeParam(['a', 'b'], 1), 1)
  assert.equal(activeParam(['a', 'b'], 2), -1)
  assert.equal(activeParam(['a', '...rest'], 5), 1)
  assert.equal(activeParam(['a', '*args'], 5), 1)
  assert.equal(activeParam(['a', 'params int[] b'], 5), 1)
  assert.equal(activeParam([], 0), -1)
})

test('Wann vorgeschlagen wird', () => {
  assert.equal(typedWord('x = größ'), 'größ')
  assert.equal(typedWord('x = '), '')
  const s = { completeFrom: 3, noNumbers: true }
  assert.equal(suggestNow('ab', s, true), false)
  assert.equal(suggestNow('abc', s, true), true)
  assert.equal(suggestNow('123', s, true), false)
  assert.equal(suggestNow('123', { ...s, noNumbers: false }, true), true)
  assert.equal(suggestNow('a1b', s, true), true)
  // Ohne angefangenes Wort (nach „<“ oder „.“) entscheidet die Sprache, die Wörter der Datei schweigen
  assert.equal(suggestNow('', s, false), true)
  assert.equal(suggestNow('', s, true), false)
  assert.equal(suggestNow('äö', { completeFrom: 2, noNumbers: true }, true), true)
})

test('Zeichenpaare', () => {
  const cp = (c: string) => c.codePointAt(0)!
  assert.deepEqual(pairsOf(DEFAULTS), { brackets: ['(', '[', '{', '"', "'"], own: [] })
  const s = { ...DEFAULTS, closeSquare: false, closeSingle: false, pair1l: cp('«'), pair1r: cp('»'), pair2l: cp('*'), pair2r: cp('*'), pair3l: cp('('), pair3r: cp(')') }
  // Ein eigenes Paar mit einem Zeichen, das schon gewählt ist, entfällt
  assert.deepEqual(pairsOf(s), { brackets: ['(', '{', '"'], own: [['«', '»'], ['*', '*']] })
  assert.deepEqual(pairsOf({ ...DEFAULTS, pair1l: cp('«'), pair1r: 0, pair2l: cp('a'), pair2r: cp('b'), pair3l: cp('«'), pair3r: cp('»') }).own, [['«', '»']])
  for (const ok of ['«', '*', '<', '%', '„']) assert.equal(pairChar(cp(ok)), true, ok)
  for (const no of ['a', '1', ' ', '\n', '\u00a0', 'ä']) assert.equal(pairChar(cp(no)), false, JSON.stringify(no))
  assert.equal(pairChar(0xFE0F), false); assert.equal(pairChar(0x301), false)
  assert.equal(pairChar(0), false); assert.equal(pairChar(0xD800), false); assert.equal(pairChar(0x110000), false); assert.equal(pairChar(1.5), false)
})

test('Einstellungen der Autovervollständigung: Grenzen, nur Wahrheitswerte und Zahlen', () => {
  const s = readSettings({ completeMode: 9, completeFrom: 0, completeTab: false, params: 'ja', pair1l: -4, pair1r: 171.4, closeTags: true })
  assert.deepEqual([s.completeMode, s.completeFrom, s.completeTab, s.params, s.pair1l, s.pair1r, s.closeTags], [2, 1, false, true, 0, 171, true])
  // Früher abgewähltes Ergänzen der Klammern gilt für jedes Zeichen weiter, bis es einzeln gesetzt ist
  const old = readSettings({ brackets: false })
  assert.deepEqual([old.closeRound, old.closeSquare, old.closeCurly, old.closeDouble, old.closeSingle], [false, false, false, false, false])
  assert.equal(readSettings({ brackets: false, closeRound: true }).closeRound, true)
  assert.ok(Object.keys(DEFAULTS).every(k => k.length <= 32))
  assert.ok(Object.entries(DEFAULTS).every(([k, v]) => k === 'byLang' || typeof v === 'boolean' || typeof v === 'number'))
})
