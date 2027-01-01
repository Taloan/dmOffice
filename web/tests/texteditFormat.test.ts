// Texteditor, Formatieren: JSON einrücken und verdichten ändert keinen Wert, XML einrücken keinen Inhalt; Zeilenbefehle.
import test from 'node:test'
import assert from 'node:assert/strict'
import { compactJson, compactJsonLines, dropEmptyLines, indentJson, jsonContent, sortLines, spacesToTabs, tabsToSpaces, trimTrailing, uniqueLines } from '../src/textedit/format.ts'
import { checkJson } from '../src/textedit/json.ts'
import { checkXml, indentXml, xmlContent } from '../src/textedit/xml.ts'

/** Zufall mit festem Anfang, damit ein Fehlschlag sich wiederholen lässt */
const rng = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296 }
const text = (r: { ok: boolean; text?: string }) => { assert.ok(r.ok, JSON.stringify(r)); return r.text! }

test('JSON einrücken: zwei, vier Leerzeichen, Tab', () => {
  const src = '{"b":1,"a":[1,2,{"c":null}],"e":{},"f":[],"g":"x y"}'
  assert.equal(text(indentJson(src, 'json', '  ')), '{\n  "b": 1,\n  "a": [\n    1,\n    2,\n    {\n      "c": null\n    }\n  ],\n  "e": {},\n  "f": [],\n  "g": "x y"\n}')
  assert.equal(text(indentJson('[1,[2]]\n', 'json', '\t')), '[\n\t1,\n\t[\n\t\t2\n\t]\n]\n')
  assert.equal(text(indentJson(' { "a" : 1 } \r\n', 'json', '    ')), '{\n    "a": 1\n}\n')
  assert.equal(text(indentJson('42', 'json', '  ')), '42')
  assert.equal(text(indentJson('', 'json', '  ')), '')
})

test('JSON: Zahlen, Zeichenfolgen und Reihenfolge bleiben Zeichen für Zeichen', () => {
  const src = '{"z":1.0,"a":1e5,"m":123456789012345678901234567890,"k":-0,"e":1E+2,"d":0.10,"s":"\\u00e4\\/ \\ud83d\\ude00","z":2}'
  const out = text(indentJson(src, 'json', '  '))
  for (const part of ['1.0', '1e5', '123456789012345678901234567890', '-0', '1E+2', '0.10', '"\\u00e4\\/ \\ud83d\\ude00"']) assert.ok(out.includes(part), part)
  assert.deepEqual(jsonContent(out, 'json'), jsonContent(src, 'json'))
  assert.equal(text(compactJson(out, 'json')), src)
  // Zum Vergleich: Auswerten und neu schreiben würde genau diese Angaben verändern
  assert.notEqual(JSON.stringify(JSON.parse(src)), src)
})

test('JSON: Ungültiges bleibt, wie es ist, mit der Stelle des Fehlers', () => {
  const bad = indentJson('{"a": 1,}', 'json', '  ')
  assert.ok(!bad.ok && bad.problem.from === 7)
  assert.ok(!compactJson('[1 2]', 'json').ok)
  assert.ok(!indentJson('// x\n[1]', 'json', '  ').ok)
})

test('JSON mit Kommentaren: Kommentare bleiben an ihrem Baustein', () => {
  const src = '// Kopf\n{ /* a */ "a":1, // hinter a\n"b":[1, /* in */ 2,], // Ende b\n  // eigene Zeile\n"c" /* k */ : 3 }\n'
  const out = text(indentJson(src, 'jsonc', '  '))
  assert.equal(out, '// Kopf\n{ /* a */\n  "a": 1, // hinter a\n  "b": [\n    1, /* in */\n    2,\n  ], // Ende b\n  // eigene Zeile\n  "c" /* k */: 3\n}\n')
  assert.deepEqual(jsonContent(out, 'jsonc'), jsonContent(src, 'jsonc'))
  assert.equal(text(indentJson(out, 'jsonc', '  ')), out)
  assert.deepEqual(checkJson(out, 'jsonc'), [])
  const c = compactJson(src, 'jsonc')
  assert.ok(!c.ok && /Kommentare/.test(c.problem.message))
  assert.equal(text(compactJson('[1, 2,]', 'jsonc')), '[1,2,]')
})

test('JSON Lines verdichten: Zeile für Zeile', () => {
  assert.equal(text(compactJsonLines('{ "a" : 1 }\r\n\n[ 1, 2 ]\n')), '{"a":1}\r\n\n[1,2]\n')
  assert.ok(!compactJsonLines('{"a":\n1}\n').ok)
})

/** Zufälliges JSON als Text, mit allem, was beim Auswerten verloren ginge */
function randomJson(rand: () => number, comments: boolean) {
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]
  const ws = () => { let s = ''; for (let n = Math.floor(rand() * 3); n > 0; n--) s += pick([' ', '\n', '\t', '\r\n', '  ']); if (comments && rand() < 0.15) s += pick(['/* k */', '// zeile\n', '/* mehr\n zeilen */', '//\n']) + pick(['', ' ', '\n']); return s }
  const num = () => pick(['0', '-0', '1.0', '1e5', '1E-7', '0.10', '-12.50e+3', '9007199254740993', '123456789012345678901234567890.123456789', '3.141592653589793238462643383279', '1e400', '42'])
  const str = () => '"' + pick(['', 'a', 'ä', '\\u00e4', '\\/', '\\n\\t', 'x y', '\\"', '// kein Kommentar', '/* auch nicht */', '{[,:]}', '\\ud83d\\ude00', 'dup']) + '"'
  const value = (depth: number): string => {
    const k = rand()
    if (depth > 4 || k < 0.35) return pick([num, str, () => pick(['true', 'false', 'null'])])()
    const n = Math.floor(rand() * 4), tail = comments && n > 0 && rand() < 0.2 ? ',' + ws() : ''
    if (k < 0.7) return '[' + ws() + Array.from({ length: n }, () => value(depth + 1) + ws()).join(',' + ws()) + tail + ']'
    return '{' + ws() + Array.from({ length: n }, () => str() + ws() + ':' + ws() + value(depth + 1) + ws()).join(',' + ws()) + tail + '}'
  }
  return ws() + value(0) + ws()
}

test('JSON formatieren ändert keinen Wert (Zufall)', () => {
  const rand = rng(20261227)
  for (let i = 0; i < 400; i++) {
    const src = randomJson(rand, false), want = jsonContent(src, 'json')
    assert.equal(checkJson(src, 'json').filter(p => p.severity === 'error').length, 0, src)
    for (const unit of ['  ', '    ', '\t']) {
      const out = text(indentJson(src, 'json', unit))
      assert.deepEqual(jsonContent(out, 'json'), want, src)
      assert.equal(text(indentJson(out, 'json', unit)), out, 'zweimal ergibt dasselbe')
      assert.equal(text(compactJson(out, 'json')), text(compactJson(src, 'json')))
      // Auch ausgewertet ist es derselbe Wert (soweit sich das mit gerundeten Zahlen sagen lässt)
      assert.deepEqual(JSON.parse(out), JSON.parse(src))
    }
    const tight = text(compactJson(src, 'json'))
    assert.equal(tight.trim(), want.join(''))
    assert.ok(!/[ \t\r\n]/.test(tight.trim().replace(/"(?:[^"\\]|\\.)*"/g, '')), 'kein Leerraum außerhalb von Zeichenfolgen')
  }
})

test('JSON mit Kommentaren formatieren behält jeden Baustein und jeden Kommentar (Zufall)', () => {
  const rand = rng(4711)
  for (let i = 0; i < 400; i++) {
    const src = randomJson(rand, true), want = jsonContent(src, 'jsonc')
    const out = text(indentJson(src, 'jsonc', '  '))
    assert.deepEqual(jsonContent(out, 'jsonc'), want, JSON.stringify(src))
    assert.equal(checkJson(out, 'jsonc').filter(p => p.severity === 'error').length, 0, JSON.stringify(out))
    assert.equal(text(indentJson(out, 'jsonc', '  ')), out, JSON.stringify(src))
  }
})

test('XML einrücken: nur Leerraum zwischen Marken ändert sich', () => {
  const src = '<?xml version="1.0"?><a><b x="1"><c/><d>Text  mit   Abstand</d></b><!-- k --><e> </e><f></f><g>vor <i>mitten</i> nach</g><h xml:space="preserve"> <c/> </h></a>\n'
  const out = indentXml(src, '  ')!
  assert.equal(out, '<?xml version="1.0"?>\n<a>\n  <b x="1">\n    <c/>\n    <d>Text  mit   Abstand</d>\n  </b>\n  <!-- k -->\n  <e> </e>\n  <f></f>\n  <g>vor <i>mitten</i> nach</g>\n  <h xml:space="preserve"> <c/> </h>\n</a>\n')
  assert.deepEqual(xmlContent(out), xmlContent(src))
  assert.equal(indentXml(out, '  '), out)
  assert.equal(indentXml(out, '\t'), out.replace(/^( +)/gm, m => '\t'.repeat(m.length / 2)))
  // Schon eingerückt mit anderem Schritt, Marken über mehrere Zeilen, CDATA
  const more = '<a>\n        <b\n   y="2">\n<![CDATA[ roh ]]>\n</b>\n\n\n  <c>\n    <d/>\n  </c>\n</a>'
  assert.equal(indentXml(more, '  '), '<a>\n  <b\n   y="2">\n<![CDATA[ roh ]]>\n</b>\n  <c>\n    <d/>\n  </c>\n</a>')
  assert.equal(indentXml('<a><b></a>', '  '), null)
  assert.equal(indentXml('', '  '), '')
})

test('XML einrücken behält jeden Baustein (Zufall)', () => {
  const rand = rng(99)
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]
  const ws = () => pick(['', '', ' ', '\n', '\n    ', '\t', '\r\n  '])
  const node = (depth: number): string => {
    const k = rand()
    if (depth > 4 || k < 0.2) return pick(['<x/>', '<y a="1" b=\'2\'/>', '<!-- k -->', '<?pi x?>', '<t>Text</t>', '<t> </t>', '<t></t>', '<t>a &amp; b</t>'])
    const name = pick(['a', 'b', 'ns:c']), attrs = pick(['', ' id="1"', ' xml:space="preserve"', '\n   k="v"'])
    const mixed = rand() < 0.25
    const kids = Array.from({ length: Math.floor(rand() * 4) }, () => (mixed && rand() < 0.6 ? pick(['Text ', ' und ', '<![CDATA[<roh>]]>']) : ws()) + node(depth + 1)).join('')
    return `<${name}${attrs}>${kids}${mixed ? pick(['', ' Ende']) : ws()}</${name}>`
  }
  for (let i = 0; i < 400; i++) {
    const src = pick(['', '<?xml version="1.0" encoding="UTF-8"?>' + ws()]) + pick(['', '<!-- vorne -->' + ws()]) + '<r>' + ws() + node(0) + ws() + node(0) + ws() + '</r>' + ws()
    assert.deepEqual(checkXml(src), [], src)
    for (const unit of ['  ', '\t']) {
      const out = indentXml(src, unit)!
      assert.deepEqual(xmlContent(out), xmlContent(src), JSON.stringify(src))
      assert.equal(indentXml(out, unit), out, JSON.stringify(src))
      assert.deepEqual(checkXml(out), [])
    }
  }
})

test('Zeilen: Leerzeichen am Ende, Tabs, Sortieren, Doppelte', () => {
  assert.equal(trimTrailing('a  \nb\t \n  c\n\n d \r\ne  '), 'a\nb\n  c\n\n d\r\ne')
  assert.equal(tabsToSpaces('\ta\tb\nab\tc\n\t\tx\r\nohne', 4), '    a   b\nab  c\n        x\r\nohne')
  assert.equal(tabsToSpaces('a\tb', 8), 'a       b')
  assert.equal(spacesToTabs('    a  b\n      c\n  d\n\t  e\n \tf\nohne', 4), '\ta  b\n\t  c\n  d\n\t  e\n\tf\nohne')
  assert.equal(sortLines('b\na\nC\n10\n9\nä\n', { locale: 'de-DE' }), '9\n10\na\nä\nb\nC\n')
  assert.equal(sortLines('b\na\nc', { locale: 'de-DE', descending: true }), 'c\nb\na')
  assert.equal(sortLines('b\r\na\r\n', { locale: 'de-DE' }), 'a\r\nb\r\n')
  assert.equal(uniqueLines('a\nb\na\n\nb\nc\n\n'), 'a\nb\n\nc\n')
  assert.equal(uniqueLines('a\r\na\nb'), 'a\r\nb')
  assert.equal(dropEmptyLines('a\n\n  \nb\n\t\r\nc\n'), 'a\nb\nc\n')
  // Nichts davon fasst den Text selbst an
  const same = 'Zeile mit  zwei Leerzeichen\nund\teinem Tab'
  assert.equal(trimTrailing(same), same)
  assert.equal(spacesToTabs(same, 4), same)
})

test('Zeilen bei gemischten Zeilenenden: Kein einzelnes \\r bleibt am Ende stehen, die Enden bleiben an ihrem Platz', () => {
  const o = { locale: 'de-DE' }
  assert.equal(sortLines('c\r\nb\na', o), 'a\r\nb\nc')
  assert.equal(sortLines('c\r\na\nb', { ...o, descending: true }), 'c\r\nb\na')
  assert.equal(sortLines('c\r\nb\na\r\n', o), 'a\r\nb\nc\r\n')
  assert.equal(uniqueLines('a\r\nb\r\na'), 'a\r\nb'); assert.equal(uniqueLines('a\r\nb\na\r\n'), 'a\r\nb\r\n')
  assert.equal(dropEmptyLines('a\r\nb\r\n  '), 'a\r\nb'); assert.equal(dropEmptyLines('\r\n\n'), '')
  // Sortiert, dann ist die Zahl jeder Art Zeilenende dieselbe
  const r = rng(11)
  for (let i = 0; i < 2000; i++) {
    const src = Array.from({ length: 1 + Math.floor(r() * 8) }, () => 'abcd'[Math.floor(r() * 4)] + ['\n', '\r\n'][Math.floor(r() * 2)]).join('') + (r() < 0.5 ? 'x' : '')
    const out = sortLines(src, o), ends = (s: string) => s.match(/\r?\n/g)!.join('|')
    assert.equal(ends(out), ends(src)); assert.ok(!/\r(?!\n)/.test(out), JSON.stringify(src))
    assert.ok(!/\r(?!\n)/.test(uniqueLines(src)) && !/\r(?!\n)/.test(dropEmptyLines(src)))
  }
})
