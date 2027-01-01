// Texteditor: Jede Sprache der Tabelle hat einen Lader, jede lädt und zerlegt einen Text; die eigenen Hervorhebungen färben, was sie sollen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ensureSyntaxTree, StreamLanguage } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { LANGS } from '../src/textedit/kinds.ts'
import { hasHighlight, LOADERS, loadLang } from '../src/textedit/langLoad.ts'
import { batch, ignore, log, makefile, pug } from '../src/textedit/ownModes.ts'

const SAMPLE = '# Titel\n{"a": [1, 2.5, "x"], "b": null}\n<a b="c">text</a>\nif (x) { return "y"; } // z\nkey = value\n\tfoo: bar\n'

test('Tabelle und Lader passen zusammen', () => {
  assert.deepEqual([...LOADERS].sort(), LANGS.map(l => l.id).sort())
  assert.equal(hasHighlight('text'), false)
  assert.equal(hasHighlight('gibtesnicht'), false)
  assert.equal(hasHighlight('json'), true)
})

for (const l of LANGS) test(`Sprache lädt: ${l.name}`, async () => {
  const ext = await loadLang(l.id)
  if (!hasHighlight(l.id)) { assert.deepEqual(ext, []); return }
  const state = EditorState.create({ doc: SAMPLE.repeat(3), extensions: ext })
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)
  assert.ok(tree && tree.length === state.doc.length, 'zerlegt den ganzen Text')
})

/** Wie die Hervorhebung den Text einteilt: Art und Text je gefärbtem Stück */
const marks = (mode: Parameters<typeof StreamLanguage.define>[0], text: string) => {
  const out: string[] = []
  StreamLanguage.define(mode).parser.parse(text).iterate({ enter(n) { if (n.name !== 'Document') out.push(`${n.name}:${text.slice(n.from, n.to)}`) } })
  return out
}

test('Stapeldatei: Kommentare, Sprungmarken, Variablen, Befehle', () => {
  const got = marks(batch, '@echo off\r\nREM Hinweis\n:: auch\n:start\nset "X=1"\nif exist %FILE% goto start\necho %~dp0 !var! & pause\nremote x\n')
  for (const want of ['keyword:echo', 'comment:REM Hinweis', 'comment::: auch', 'labelName::start', 'keyword:set', 'string:"X=1"', 'keyword:if', 'keyword:exist', 'macroName:%FILE%', 'keyword:goto', 'macroName:%~dp0', 'macroName:!var!', 'keyword:pause'])
    assert.ok(got.includes(want), `${want} in ${got.join(' | ')}`)
  // „remote“ beginnt mit rem, ist aber kein Kommentar
  assert.ok(!got.some(x => x.startsWith('comment:remote')))
})

test('Protokoll: Zeit, Stufe, Zeichenfolge', () => {
  const got = marks(log, '2026-12-27 10:15:01,123 ERROR Datei "a.txt" fehlt\n10:15:02 WARN langsam\n27.12.2026 INFO ok\nerrors informiert\n')
  for (const want of ['number:2026-12-27 10:15:01,123', 'invalid:ERROR', 'string:"a.txt"', 'number:10:15:02', 'atom:WARN', 'number:27.12.2026', 'keyword:INFO']) assert.ok(got.includes(want), `${want} in ${got.join(' | ')}`)
  assert.equal(got.filter(x => /errors|informiert/.test(x)).length, 0)
})

test('Ignore-Liste und Makefile', () => {
  assert.deepEqual(marks(ignore, '# Kommentar\nnode_modules/\n!wichtig.txt\na#b\n'), ['comment:# Kommentar', 'operator:!'])
  const got = marks(makefile, 'CC := gcc\n# Hinweis\nall: main.o\n\t$(CC) -o $@ $^ # bleibt\nifeq ($(OS),Windows_NT)\nendif\n')
  for (const want of ['propertyName:CC', 'comment:# Hinweis', 'labelName:all', 'macroName:$(CC)', 'macroName:$@', 'keyword:ifeq', 'macroName:$(OS)', 'keyword:endif']) assert.ok(got.includes(want), `${want} in ${got.join(' | ')}`)
  assert.ok(!got.includes('comment:# bleibt'))
})

test('Pug: Elemente, Klassen, Attribute über mehrere Zeilen, Text und Kommentarblöcke', () => {
  const got = marks(pug, 'doctype html\n//- Kopf\n    gehört dazu\nul#liste.breit\n  li(class="a" id=\'b\', title=wert +\n     1) Text mit #{name}\n  a.x: b= anzahl + 2\n  | nur Text\n  if fertig\n    p weiter\n+karte("x")\n')
  for (const want of ['keyword:doctype', 'comment://- Kopf', 'comment:    gehört dazu', 'tagName:li', 'tagName:a', 'tagName:ul', 'labelName:#liste', 'className:.breit', 'attributeName:class', 'string:"a"', 'attributeName:id', "string:'b'", 'attributeName:title', 'macroName:#{name}', 'tagName:b', 'number:2', 'keyword:if', 'tagName:p', 'macroName:+karte', 'string:"x"'])
    assert.ok(got.includes(want), `${want} in ${got.join(' | ')}`)
  assert.ok(!got.some(x => /:(Text|nur|weiter|wert)$/.test(x)), got.join(' | '))
})

test('Keine Hervorhebung gibt den Inhalt einer Datei an den Übersetzer für JavaScript', () => {
  const src = readFileSync(new URL('../src/textedit/langLoad.ts', import.meta.url), 'utf8')
  const modes = [...new Set([...src.matchAll(/legacy-modes\/mode\/([a-z0-9]+)'/g)].map(m => m[1]))]
  assert.ok(modes.length > 40)
  // Auch, was eine Hervorhebung ihrerseits einbindet
  for (const m of modes) {
    const text = readFileSync(new URL(`../node_modules/@codemirror/legacy-modes/mode/${m}.js`, import.meta.url), 'utf8')
    for (const x of text.matchAll(/from\s+["']\.\/([a-z0-9-]+)\.js["']/g)) if (!modes.includes(x[1])) modes.push(x[1])
    // Funktionsaufruf, nicht das gleichnamige Wort in einer Wortliste („eval“ steht dort zwischen Leerzeichen oder Anführungszeichen)
    assert.doesNotMatch(text.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""'), /(?<![\w.$])(?:Function|eval)\s*\(/, m)
  }
})

test('Jeder Name, den eine Hervorhebung benutzt, hat eine Farbe', async () => {
  const warned: string[] = [], warn = console.warn
  console.warn = (m: unknown) => { warned.push(String(m)) }
  try {
    for (const [id, text] of [['textile', 'h1. A\n\nh2. B\n\nh3. C\n\nh4. D\n\nh5. E\n\nh6. F\n'], ['diff', '--- a \n+neu  \n-alt\t\n'], ['stylus', '.a\n  if b\n    margin 1px\n  for c in d\n    return e\n'], ['scheme', '(a #\\b #\\( "c")\n'], ['pug', 'a(b=1).c#d: e= 1\n']]) {
      const tree = ensureSyntaxTree(EditorState.create({ doc: text, extensions: await loadLang(id) }), text.length, 5000)
      assert.equal(tree?.length, text.length)
    }
  } finally { console.warn = warn }
  assert.deepEqual(warned, [])
})
