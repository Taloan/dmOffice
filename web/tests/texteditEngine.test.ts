// Texteditor: Einstellungen mit Abweichungen je Sprache, Vergleich mit dem gespeicherten Stand.
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyLineDown, copyLineUp, deleteCharBackward, deleteCharForward, deleteLine, deleteToLineEnd, history, insertNewline, insertNewlineAndIndent, moveLineDown, moveLineUp, undo } from '@codemirror/commands'
import { EditorSelection, EditorState, type StateCommand, type Transaction, type TransactionSpec } from '@codemirror/state'
import { lineRules, swapChars } from '../src/textedit/eol.ts'
import { changedLines, changedRanges, changeTracking, markSaved } from '../src/textedit/changes.ts'
import { DEFAULTS, FONTS, forLang, patchFor, readSettings, setLang } from '../src/textedit/settings.ts'

const rng = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296 }

test('Einstellungen: neue Angaben, Schrift und Größe in Grenzen', () => {
  const s = readSettings({ fold: false, guides: false, complete: false, check: false, changes: false, printNumbers: true, font: 3, size: 16 })
  assert.deepEqual([s.fold, s.guides, s.complete, s.check, s.changes, s.printNumbers, s.font, s.size], [false, false, false, false, false, true, 3, 16])
  assert.equal(readSettings({ font: 99 }).font, FONTS.length - 1)
  assert.equal(readSettings({ font: -1 }).font, 0)
  assert.equal(readSettings({ font: 'Comic Sans' }).font, 0)
  assert.deepEqual([readSettings({ size: 2 }).size, readSettings({ size: 400 }).size, readSettings({ size: '14' }).size], [9, 24, 13])
  for (const f of FONTS) assert.match(f.css, /monospace$/)
  // Gespeichert wird nur, was das Fenster von Drive schreiben darf: Wahrheitswerte und Zahlen, unter byLang eine Stufe tiefer
  const flat = (o: object): boolean => Object.entries(o).every(([k, v]) => typeof v === 'boolean' || typeof v === 'number' || k === 'byLang' && Object.values(v as object).every(l => Object.values(l as object).every(x => typeof x === 'boolean' || typeof x === 'number')))
  assert.ok(flat(setLang(DEFAULTS, 'json', { wrap: true, width: 2 })))
})

test('Einstellungen je Sprache: lesen, überlagern, ändern', () => {
  const s = readSettings({ wrap: false, width: 4, byLang: { markdown: { wrap: true }, makefile: { tabs: true, width: 8, fremd: 1 }, 'x y': { wrap: true }, leer: {}, json: 'nein', yaml: { width: 'zwei', wrap: 1 } } })
  assert.deepEqual(s.byLang, { markdown: { wrap: true }, makefile: { tabs: true, width: 8 } })
  assert.equal(forLang(s, 'markdown').wrap, true)
  assert.equal(forLang(s, 'json').wrap, false)
  assert.deepEqual([forLang(s, 'makefile').tabs, forLang(s, 'makefile').width, forLang(s, 'makefile').lineNumbers], [true, 8, true])
  assert.equal(forLang(s, 'json'), s)
  // Umschalten im Menüband: dort, wo die Angabe für die Sprache herkommt
  const a = patchFor(s, 'markdown', { wrap: false, lineNumbers: false })
  assert.deepEqual([a.byLang.markdown, a.wrap, a.lineNumbers], [{ wrap: false }, false, false])
  const b = patchFor(s, 'json', { wrap: true })
  assert.deepEqual([b.wrap, b.byLang], [true, s.byLang])
  // Abweichung setzen und wieder aufheben
  const c = setLang(s, 'json', { width: 2, wrap: undefined })
  assert.deepEqual(c.byLang.json, { width: 2 })
  assert.equal('json' in setLang(c, 'json', {}).byLang, false)
  assert.equal(readSettings({ byLang: Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['l' + i, { wrap: true }])) }).byLang.l250, undefined)
})

const run = (state: EditorState, spec: TransactionSpec) => state.update(spec).state
const back = (s: EditorState) => { let tr: Transaction | null = null; undo({ state: s, dispatch: x => { tr = x } }); return (tr as Transaction | null)?.state ?? s }

test('Geänderte Zeilen seit dem Speichern', () => {
  let s = EditorState.create({ doc: 'eins\nzwei\ndrei\nvier\nfünf', extensions: [changeTracking, history({ newGroupDelay: 0 })] })
  assert.deepEqual(changedLines(s), [])
  s = run(s, { changes: { from: 5, to: 9, insert: 'ZWEI' } })
  assert.deepEqual(changedLines(s), [2])
  s = run(s, { changes: { from: s.doc.length, insert: '\nsechs\nsieben' } })
  assert.deepEqual(changedLines(s), [2, 5, 6, 7])
  // Zurückgenommen von Hand: wieder unverändert
  s = run(s, { changes: { from: 5, to: 9, insert: 'zwei' } })
  assert.deepEqual(changedLines(s), [5, 6, 7])
  // Gespeichert: von vorn
  s = run(s, { effects: markSaved.of(null) })
  assert.deepEqual(changedLines(s), [])
  // Gelöschte Zeile: Die Stelle wird an der Zeile markiert, an der etwas fehlt
  s = run(s, { changes: { from: 0, to: 5 } })
  assert.deepEqual(changedLines(s), [1])
  assert.deepEqual(changedRanges(s), [{ from: 0, to: 0 }])
  s = back(s)
  assert.deepEqual(changedLines(s), [])
  // Eine Zeile ändern und rückgängig machen
  s = back(run(s, { changes: { from: 0, insert: 'x' } }))
  assert.deepEqual(changedLines(s), [])
})

test('Geänderte Zeilen: ganzer Text ersetzt, nur das Verschiedene zählt', () => {
  let s = EditorState.create({ doc: '{"a":1,\n"b":2}\n', extensions: [changeTracking] })
  s = run(s, { changes: { from: 0, to: s.doc.length, insert: '{"a":1,\n"b":3}\n' } })
  assert.deepEqual(changedLines(s), [2])
  const big = EditorState.create({ doc: 'x\n'.repeat(50000), extensions: [changeTracking] })
  const all = run(big, { changes: { from: 0, to: big.doc.length, insert: 'y\n'.repeat(50000) } })
  assert.ok(changedLines(all).length <= 20001)
})

test('Gemischte Zeilenenden: Tippen am Zeilenende, Zeilen verschieben, verdoppeln, löschen und verbinden lassen kein einzelnes \\r zurück', () => {
  const at = (doc: string, anchor: number, head = anchor) => EditorState.create({ doc, selection: { anchor, head }, extensions: [lineRules, history(), EditorState.allowMultipleSelections.of(true)] })
  const run = (s: EditorState, c: StateCommand) => { c({ state: s, dispatch: (tr: Transaction | TransactionSpec) => { s = ('state' in tr ? tr : s.update(tr)).state }, moveVertically: (x: unknown) => x, lineBlockAt: (p: number) => s.doc.lineAt(p) } as never); return s }
  const type = (s: EditorState, text: string) => s.update(s.replaceSelection(text), { userEvent: 'input.type' }).state
  const text = (s: EditorState) => s.doc.toString()
  // Schreibmarke hinter dem \r (dort steht sie nach der Taste Ende): Der Text kommt davor, die Schreibmarke bleibt hinter ihm
  let s = type(type(at('x\ny\r\nb', 4), 'f'), 'oo')
  assert.deepEqual([text(s), s.selection.main.head], ['x\nyfoo\r\nb', 6])
  s = run(run(s, undo), undo); assert.equal(text(s), 'x\ny\r\nb')
  // Letzte Zeile verschieben, verdoppeln, löschen; Zeilen verbinden; Zeile samt \r überschreiben
  assert.equal(text(run(at('x\ny\r\nb', 5), moveLineUp)), 'x\nb\ny')
  assert.equal(text(run(at('x\ny\r\nb', 2), moveLineDown)), 'x\nb\ny')
  assert.equal(text(run(at('x\ny\r\nb', 5), copyLineDown)), 'x\ny\r\nb\nb')
  assert.equal(text(run(at('x\ny\r\nb', 5), deleteLine)), 'x\ny')
  assert.equal(text(run(at('x\ny\r\nb', 5), deleteCharBackward)), 'x\nyb')
  assert.equal(text(type(at('x\nyy\r\nb', 2, 5), 'neu')), 'x\nneu\r\nb')
  assert.equal(text(run(at('x\ny\r\nb', 3), insertNewline)), 'x\ny\n\r\nb')
  // Das \r allein lässt sich löschen, und ein einzelnes \r der Datei bleibt, wo es ist
  assert.equal(text(run(at('x\ny\r\nb', 4), deleteCharBackward)), 'x\ny\nb')
  assert.equal(text(type(at('a\rb\r\nc', 2), 'z')), 'a\rzb\r\nc')
  // Zufällige Folgen: nie mehr einzelne \r als zuvor, und jeder Schritt lässt sich zurücknehmen
  const r = rng(5), pick = <X>(a: X[]) => a[Math.floor(r() * a.length)], lone = (x: string) => x.match(/\r(?!\n)/g)?.length ?? 0, ends = (x: string) => x.match(/\r?\n/g)?.join('') ?? ''
  const commands = { moveLineUp, moveLineDown, copyLineUp, copyLineDown, deleteLine, deleteCharBackward, deleteCharForward, insertNewline, insertNewlineAndIndent, deleteToLineEnd }
  for (let i = 0; i < 3000; i++) {
    const doc = Array.from({ length: 1 + Math.floor(r() * 5) }, () => pick(['', 'a', 'bc', ' d ']) + pick(['\n', '\r\n', '\r\n', '\r'])).join('') + pick(['', 'e'])
    const pos = () => Math.floor(r() * (doc.length + 1))
    let x = at(doc, pos(), r() < 0.5 ? undefined : pos()); if (r() < 0.3) x = x.update({ selection: EditorSelection.create([EditorSelection.cursor(pos()), EditorSelection.range(pos(), pos())]) }).state
    const start = x
    for (let k = 0; k < 3; k++) {
      const before = text(x), empty = x.selection.ranges.every(q => q.empty)
      if (r() < 0.4) { x = type(x, 'Z'); if (empty) assert.equal(ends(text(x)), ends(before), JSON.stringify(before)) }
      else { const [name, c] = pick(Object.entries(commands)); x = run(x, c); /* Verdoppelt wird auch ein einzelnes \r mitten in der Zeile */ if (!name.startsWith('copy') || !lone(before)) assert.ok(lone(text(x)) <= lone(before), name + ' ' + JSON.stringify([doc, before, text(x)])) }
    }
    for (let k = 0; k < 4; k++) x = run(x, undo)
    assert.equal(text(x), text(start))
  }
})

test('Zeichen tauschen neben einem Zeilenende mit \\r: \\r und \\n bleiben zusammen', () => {
  for (const doc of ['ab\r\ncd\ne', 'a\r\n\r\nb', 'ab\rc\nd', 'a\n\r\nb']) for (let p = 0; p <= doc.length; p++) {
    let s = EditorState.create({ doc, selection: { anchor: p }, extensions: [lineRules] })
    const ends = s.doc.toString().match(/\r?\n|\r/g)
    swapChars({ state: s, dispatch: tr => { s = tr.state } })
    assert.deepEqual(s.doc.toString().match(/\r?\n|\r/g), ends, JSON.stringify([doc, p, s.doc.toString()]))
  }
  let s = EditorState.create({ doc: 'abc', selection: { anchor: 1 } }); swapChars({ state: s, dispatch: tr => { s = tr.state } }); assert.equal(s.doc.toString(), 'bac')
})
