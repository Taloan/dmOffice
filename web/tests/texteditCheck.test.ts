// Texteditor, Formatprüfung: JSON (auch mit Kommentaren und als JSON Lines), XML, YAML, CSV. Jede Meldung mit ihrer Stelle.
import test from 'node:test'
import assert from 'node:assert/strict'
import { yamlLanguage } from '@codemirror/lang-yaml'
import { formatText } from '../src/textedit/format.ts'
import { checkGuard, checkLimit } from '../src/textedit/checkGuard.ts'
import { checkCsv, checkYaml, csvSeparator, hasCheck, runCheck, type Problem, type YamlParser } from '../src/textedit/check.ts'
import { realWorker } from './texteditWorker.ts'
import { checkJson, checkJsonLines } from '../src/textedit/json.ts'
import { checkXml } from '../src/textedit/xml.ts'
import { textedit as EN } from '../src/i18n/en/textedit.ts'

/** Meldungen kurz: Art, markierter Text, Anfang der Meldung */
const brief = (text: string, list: Problem[]) => list.map(p => `${p.severity === 'error' ? 'E' : 'W'} «${text.slice(p.from, p.to)}» ${p.message.slice(0, 28)}`)
const one = (text: string, list: Problem[]) => { assert.equal(list.length, 1, JSON.stringify(brief(text, list))); return { at: text.slice(list[0].from, list[0].to), msg: list[0].message, args: list[0].args, p: list[0] } }

test('JSON: Gültiges wird nicht beanstandet', () => {
  for (const ok of ['{}', '[]', '0', '-0', '"x"', 'null', ' true\n', '{"a":1,"b":[1,2,{"c":null}],"d":"\\u00e4\\n\\"\\/"}', '[1.0, 1e5, 1E-5, -12.50e+3, 123456789012345678901234567890]', '{\n\t"a": {\r\n  }\n}', '', '  \n'])
    assert.deepEqual(checkJson(ok, 'json'), [], ok)
})

test('JSON: Fehler mit genauer Stelle', () => {
  const j = (s: string) => one(s, checkJson(s, 'json'))
  assert.equal(j('{"a": 1,}').at, ',')
  assert.match(j('{"a": 1,}').msg, /Komma ist zu viel/)
  assert.equal(j('[1, 2,]').at, ',')
  assert.equal(j('{"a" 1}').at, '1')
  assert.match(j('{"a" 1}').msg, /Doppelpunkt/)
  assert.match(j('{"a": 1 "b": 2}').msg, /fehlt ein Komma oder die schließende Klammer }/)
  assert.equal(j('{"a": 1 "b": 2}').at, '1')
  assert.match(j('[1 2]').msg, /Klammer ]/)
  assert.equal(j("{'a': 1}").at, "'")
  assert.equal(j('{a: 1}').at, 'a')
  assert.match(j('{a: 1}').msg, /ohne Anführungszeichen/)
  assert.deepEqual([j('[True]').at, j('[True]').args], ['True', { text: 'True', word: 'true' }])
  assert.match(j('[NaN]').msg, /gibt es in JSON nicht/)
  assert.equal(j('[01]').at, '01')
  assert.match(j('[01]').msg, /überzähligen Null/)
  assert.match(j('[1.]').msg, /Dezimalpunkt/)
  assert.match(j('[.5]').msg, /Vor dem Dezimalpunkt/)
  assert.match(j('[+1]').msg, /nicht mit \+/)
  assert.equal(j('[0x10]').at, '0x10')
  assert.equal(j('[1.2.3]').at, '1.2.3')
  assert.equal(j('[-]').at, '-')
  assert.match(j('["a\tb"]').msg, /Steuerzeichen/)
  assert.equal(j('["a\\qb"]').at, '\\q')
  assert.equal(j('["\\u12G4"]').at, '\\u12G4')
  assert.match(j('["offen]\n').msg, /nicht mit einem Anführungszeichen/)
  assert.match(j('{"a": [1, 2}').msg, /passt nicht zur Klammer/)
  assert.deepEqual(j('{\n "a": [1, 2}').args, { close: '}', open: '[', line: 2 })
  assert.match(j('{"a": 1').msg, /wird nicht geschlossen/)
  assert.deepEqual(j('[\n[\n1').args, { open: '[', line: 2 })
  assert.match(j('{"a":').msg, /fehlt ein Wert/)
  assert.match(j('{"a"').msg, /Doppelpunkt/)
  assert.match(j('{"a": 1,').msg, /fehlt der nächste Eintrag/)
  assert.match(j('[1,').msg, /fehlt ein Wert/)
  assert.match(j('{} {}').msg, /genau einen Wert/)
  assert.equal(j('{} {}').at, '{')
  assert.match(j('[1] // x').msg, /Kommentare sind in JSON nicht erlaubt/)
  assert.equal(j('[1, /* x */ 2]').at, '/* x */')
  assert.match(j('[,1]').msg, /Komma, wo ein Wert/)
  assert.match(j('{,}').msg, /Komma, wo ein Schlüssel/)
  assert.match(j('{"a":}').msg, /fehlt ein Wert/)
  assert.match(j('[1\u00a02]').msg, /unsichtbares Zeichen/)
  assert.match(j(']').msg, /fehlt ein Wert|Wert erwartet/)
  // Der erste Fehler zählt: der im Aufbau vor dem unlesbaren Zeichen
  assert.equal(j('{"a" 1, "b": ?}').at, '1')
  assert.equal(j('{"a": 1, "b": ?}').at, '?')
})

test('JSON: doppelte Schlüssel sind ein Hinweis, kein Fehler', () => {
  const text = '{"a": 1, "b": {"a": 2}, "\\u0061": 3}'
  const p = one(text, checkJson(text, 'json'))
  assert.deepEqual([p.p.severity, p.at], ['warning', '"\\u0061"'])
  // Mit einem Fehler dahinter bleibt der Hinweis stehen
  assert.deepEqual(brief('{"a":1,"a":2,}', checkJson('{"a":1,"a":2,}', 'json')).map(x => x[0]), ['W', 'E'])
})

test('JSON mit Kommentaren: Kommentare und ein Komma am Ende sind erlaubt, sonst gilt dasselbe', () => {
  assert.deepEqual(checkJson('// oben\n{\n  /* a */ "a": 1, // b\n  "b": [1, 2,],\n}\n', 'jsonc'), [])
  assert.match(one('{"a": 1 /* x', checkJson('{"a": 1 /* x', 'jsonc')).msg, /nicht mit \*\/ abgeschlossen/)
  assert.match(one('{"a" 1}', checkJson('{"a" 1}', 'jsonc')).msg, /Doppelpunkt/)
  assert.match(one('[,]', checkJson('[,]', 'jsonc')).msg, /Komma, wo ein Wert/)
})

test('JSON Lines: jede Zeile für sich', () => {
  assert.deepEqual(checkJsonLines('{"a":1}\n\n[1,2]\r\n"x"\n'), [])
  const text = '{"a":1}\n{"a":\n2}\n{"b" 1}\n'
  assert.deepEqual(brief(text, checkJsonLines(text)).map(x => x.slice(0, 8)), ['E «:» De', 'E «}» Na', 'E «1» Na'])
  const open = '{"a": [1,\n'
  assert.match(one(open, checkJsonLines(open)).msg, /vollständig in einer Zeile/)
  assert.equal(checkJsonLines('x\n'.repeat(500)).length, 100)
  // Als JSON gelesen wäre dieselbe Datei falsch, als JSON Lines ein einzelner Wert über mehrere Zeilen
  assert.match(one('{"a":1}\n{"a":2}\n', checkJson('{"a":1}\n{"a":2}\n', 'json')).msg, /genau einen Wert/)
})

test('XML: Wohlgeformtes wird nicht beanstandet', () => {
  for (const ok of ['<a/>', '<?xml version="1.0" encoding="UTF-8"?>\n<!-- k -->\n<a b="1" c=\'2\'>\n  <b>x &amp; y &#228; &#xE4;</b><![CDATA[ <roh> & ]]>\n  <c:d xmlns:c="u" />\n</a>\n<!-- Ende -->\n',
    '<!DOCTYPE a [<!ENTITY e "x"> <!-- > --> ]>\n<a>&e;</a>', '<ä-ö.1 _x="">ü</ä-ö.1>', '<a\n  b = "1"\n>t</a >', '', ' \n', '<a><?p x?></a>'])
    assert.deepEqual(checkXml(ok), [], ok)
})

test('XML: Fehler mit genauer Stelle', () => {
  const x = (s: string) => one(s, checkXml(s))
  assert.deepEqual([x('<a><b></a>').at, x('<a>\n<b></a>').args], ['</a>', { name: 'a', open: 'b', line: 2 }])
  assert.match(x('<a><b></b>').msg, /wird nicht geschlossen/)
  assert.equal(x('<a><b></b>').at, '<a')
  assert.match(x('</a>').msg, /keine offene Anfangsmarke/)
  assert.match(x('<a/><b/>').msg, /genau ein Wurzelelement/)
  assert.match(x('text<a/>').msg, /Vor dem Wurzelelement/)
  assert.match(x('<a/>text').msg, /Nach dem Ende des Wurzelelements/)
  assert.match(x('<a b=1/>').msg, /in Anführungszeichen/)
  assert.match(x('<a b/>').msg, /fehlt der Wert/)
  assert.match(x('<a b="1" b="2"/>').msg, /doppelt/)
  assert.match(x('<a b="1"c="2"/>').msg, /fehlt ein Leerzeichen/)
  assert.match(x('<a b="x/>').msg, /nicht mit einem Anführungszeichen/)
  assert.match(x('<a b="<"/>').msg, /&lt;/)
  assert.equal(x('<a>x & y</a>').at, '&')
  assert.equal(x('<a>&nbsp;</a>').at, '&nbsp;')
  assert.match(x('<a>1 < 2</a>').msg, /einzelnes </)
  assert.match(x('<a><!-- a -- b --></a>').msg, /zwei Bindestriche/)
  assert.match(x('<a><!-- offen</a>').msg, /nicht mit -->/)
  assert.match(x('\n<?xml version="1.0"?><a/>').msg, /ganz am Anfang/)
  assert.match(x('<a>]]></a>').msg, /\]\]>/)
  assert.match(x('<a>\u0001</a>').msg, /Steuerzeichen/)
  assert.match(x('<a').msg, /nicht mit > abgeschlossen/)
  assert.match(x('<a><![CDATA[x</a>').msg, /CDATA/)
  assert.match(x('<!-- nur -->').msg, /kein Wurzelelement/)
  assert.match(x('<a></A>').msg, /passt nicht/)
  assert.match(x('<a/><!DOCTYPE a>').msg, /vor dem Wurzelelement/)
})

const parser = yamlLanguage.parser as unknown as YamlParser, yaml = (s: string) => checkYaml(s, parser)
test('YAML: Gültiges wird nicht beanstandet', () => {
  for (const ok of ['a: 1\nb:\n  - x\n  - y\n', '---\nkey: "v"\nlist: [1, 2, {a: b}]\n...\n', '# c\n- a\n- b: c\n  d: e\n', 'a: &x 1\nb: *x\n? k\n: v\n', "s: 'it''s'\nt: \"a\\nb\"\nmulti: a\n  b\n  c\n",
    'a:\n  b:\n    c: [\n      1,\n      2\n    ]\n', '%YAML 1.2\n---\n!!map {a: b}\n', 'key:    value   # c\nempty:\nnull: ~\n', 'a: {\n\tb: 1\n}\n', '- - a\n  - b\n- !tag x\n', 'x: a:b\nurl: http://x/y?z=1#f\n',
    'a: "x\n\ty"\n', 'a: |\n  x\n  \ty\nb: >-\n  lang\n\n  text\n', 'a: x\t# tab vor dem Kommentar\n\n\t\n', '', 'services:\n  web:\n    image: "nginx:1.27"\n    ports:\n      - "80:80"\n    environment:\n      - KEY=value\n'])
    assert.deepEqual(yaml(ok), [], JSON.stringify(ok))
})

test('YAML: falsche Einrückung, offene Klammer, Tabs', () => {
  assert.equal(yaml('a: 1\n b: 2\n').length, 1)
  assert.equal(yaml('a: [1, 2\nb: 3\n').length, 1)
  assert.equal(yaml('- a\nb: 1\n')[0].severity, 'error')
  const tab = 'a:\n\tb: 1\n', p = yaml(tab)
  assert.match(p[0].message, /Tabs sind in YAML/)
  assert.equal(tab.slice(p[0].from, p[0].to), '\t')
  assert.match(yaml('a:\n  - b\n \t- c\n')[0].message, /Tabs/)
  for (const p of yaml('a: 1\n b: 2\nc: [\n')) assert.ok(p.to > p.from && p.to <= 'a: 1\n b: 2\nc: [\n'.length)
})

test('CSV: Trennzeichen und ungleiche Spaltenzahl', () => {
  assert.deepEqual(['a,b;c,d\n', 'a;b;c\n', 'a\tb\n', '"a,b";c\n', 'ohne\n', 'a,b;c\n', 'x|y|z'].map(csvSeparator), [',', ';', '\t', ';', null, null, '|'])
  assert.deepEqual(checkCsv('a;b;c\n1;2;3\n"x;y";"z ""q""";"mehr\nzeilen"\r\n\n4;5;6\n'), [])
  const text = 'a,b,c\n1,2,3\n4,5\n6,7,8\n9,10,11\n1,2,3,4\n5,6,7\n8,9,0\n'
  const got = checkCsv(text)
  assert.deepEqual(brief(text, got).map(x => x.slice(0, 13)), ['W «4,5» Diese', 'W «1,2,3,4» D'])
  assert.deepEqual(got[0].args, { n: 2, want: 3 })
  assert.match(one('a,b\n1,"offen\n2,3\n', checkCsv('a,b\n1,"offen\n2,3\n')).msg, /nicht geschlossen/)
  // Kein festes Raster: lieber keine Meldung als viele falsche
  assert.deepEqual(checkCsv('Titel, mit Komma\na\nb\nc\n'), [])
  assert.deepEqual(checkCsv('nur eine Spalte\nzwei\n'), [])
  assert.deepEqual(checkCsv('a,b\n'), [])
})

test('Welche Sprachen geprüft werden', async () => {
  assert.deepEqual(['json', 'jsonc', 'jsonl', 'xml', 'yaml', 'csv', 'json5', 'html', 'ini', 'toml', 'text'].map(hasCheck), [true, true, true, true, true, true, false, false, false, false, false])
  assert.deepEqual(runCheck('html', '<', parser), [])
  assert.equal(runCheck('yaml', 'a: 1\n b: 2\n', parser).length, 1)
  assert.equal(runCheck('jsonc', '[1,] // x', parser).length, 0)
  assert.equal(runCheck('xml', '<a>', parser).length, 1)
})

test('Jede Meldung der Prüfung hat eine englische Fassung mit denselben Platzhaltern', async () => {
  const { readFileSync } = await import('node:fs')
  for (const f of ['json.ts', 'xml.ts', 'check.ts', 'format.ts']) {
    const src = readFileSync(new URL('../src/textedit/' + f, import.meta.url), 'utf8')
    for (const m of src.matchAll(/\bt\('((?:[^'\\]|\\.)*)'\)/g)) {
      const de = m[1].replace(/\\(.)/g, '$1'), en = EN[de]
      assert.ok(en, `${f}: ${de}`)
      assert.deepEqual([...en.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort(), [...de.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort(), de)
    }
  }
})

test('Geprüft wird im eigenen Thread: Kaputtes YAML mit 1,9 MB hält hier nichts an', async () => {
  let text = ''; for (let i = 0; text.length < 1_900_000; i++) text += `eintrag${i}:\n  name: "Eintrag ${i}"\n   werte: [1, 2, 3\n  unter: a: b\n`
  const log: string[] = [], guard = checkGuard(() => realWorker('checkWorker.ts', log)), doc = {}, ask = (lang: 'yaml' | 'json', wanted?: () => boolean) => guard.check(lang, doc, text.length, () => text, wanted)
  let worst = 0, last = performance.now()
  const id = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now }, 10)
  const list = await ask('yaml'); clearInterval(id)
  assert.equal(list!.length, 100); assert.ok(worst < 500, 'angehalten für ' + Math.round(worst) + ' ms')
  // Derselbe Text in einer anderen Sprache; eine überholte Prüfung wird nicht gestellt
  assert.equal((await ask('json'))!.length, 1)
  const n = log.length; assert.equal(await ask('json', () => false), null); assert.equal(log.length, n)
  guard.stop()
})

test('Prüfung, die zu lange rechnet oder nicht startet: nicht geprüft, statt „in Ordnung“', async () => {
  const log: string[] = [], text = 'a: b: c\n'.repeat(200_000), slow = checkGuard(() => realWorker('checkWorker.ts', log), () => 100)
  assert.equal(await slow.check('yaml', {}, text.length, () => text), null); assert.equal(log.at(-1), 'beendet')
  assert.equal(await checkGuard(() => { throw new Error('gesperrt') }).check('json', {}, 1, () => '1'), null)
  assert.ok(checkLimit(2_000_000) >= 20_000)
})

test('Formatieren einer großen Datei im eigenen Thread: dasselbe Ergebnis wie auf der Seite, und die Seite läuft weiter', async () => {
  const json = '[' + Array.from({ length: 40000 }, (_, i) => `{"id":${i},"name":"Eintrag ${i}","werte":[1,2.50]}`).join(',') + ']', xml = '<a>' + '<b><c>1</c></b>'.repeat(40000) + '</a>'
  const guard = checkGuard(() => realWorker('checkWorker.ts'))
  let worst = 0, last = performance.now()
  const id = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now }, 10)
  const a = await guard.format('json', {}, json.length, () => json, '  '), b = await guard.format('xml', {}, xml.length, () => xml, '\t'), c = await guard.format('json', {}, 3, () => '[1,', null)
  clearInterval(id); guard.stop(); assert.ok(worst < 500, 'angehalten für ' + Math.round(worst) + ' ms')
  assert.deepEqual([a, b, c], [formatText('json', json, '  '), formatText('xml', xml, '\t'), formatText('json', '[1,', null)]); assert.equal(c!.ok, false)
  assert.equal(await checkGuard(() => realWorker('checkWorker.ts'), () => 1).format('json', {}, json.length, () => json, '  '), null)
})
