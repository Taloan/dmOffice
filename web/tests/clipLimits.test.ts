// Präpariertes HTML beim Einfügen: Stilblöcke und Verbünde kosten höchstens so viel Zeit, wie sie lang sind. Die Grenzen sind weit, damit ein langsamer Rechner sie einhält.
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, NodeFilter: dom.window.NodeFilter, document: dom.window.document })
const { declarations, rulesOf } = await import('../src/office/clipCss.ts')
const { cleanHtml } = await import('../src/office/doc/paste.ts')
const LIMIT = 15_000
const quick = (what: string, run: () => void) => { const t = performance.now(); run(); const ms = performance.now() - t; assert.ok(ms < LIMIT, `${what}: ${Math.round(ms)} ms`) }
const styled = (css: string) => { const d = new dom.window.DOMParser().parseFromString('<style></style>', 'text/html'); d.querySelector('style')!.textContent = css; return d }

test('Angaben: Anführungszeichen und \\ schützen, Reihenfolge und Schreibweise wie bisher', () => {
  const all = (s: string) => ({ ...declarations(s) })
  assert.deepEqual(all('color:red; Font-Weight : 700 ;x:"a;b:c";y:\'d;e\'; mso-number-format:\\#\\;0\\:0 ; color: blue'), { color: 'blue', 'font-weight': '700', x: '"a;b:c"', y: "'d;e'", 'mso-number-format': '\\#\\;0\\:0' })
  assert.deepEqual(all('kein Wort; a: b'), { a: 'b' }); assert.deepEqual(all('background:url(http://x.example/a)'), { background: 'url(http://x.example/a)' })
  assert.deepEqual(all(''), {}); assert.deepEqual(all(':x;b:'), { b: '' })
})
test('Regeln: Zwischentexte, verschachtelte Klammern und Klammern in Anführungszeichen', () => {
  const r = rulesOf(styled('<!--table {x:y;} /* .weg {a:b} */ td, .a, p.B {color:red} @media print { .c {b:"}"; d:e} } .a {font-size:1pt}-->'))
  assert.deepEqual([...r].map(([k, v]) => [k, { ...v }]), [['td', { color: 'red' }], ['.a', { color: 'red', 'font-size': '1pt' }], ['p.b', { color: 'red' }], ['.c', { b: '"}"', d: 'e' }]])
})
test('Lange Stilblöcke ohne Klammern, Doppelpunkt oder Ende halten nichts auf', () => {
  const n = 400_000
  for (const [what, css] of Object.entries({ 'ohne Klammern': 'a'.repeat(n), 'nur Öffnende': '{'.repeat(n), 'offene Zwischentexte': '/*'.repeat(n / 2), 'offene Anführungszeichen': '.a{"'.repeat(n / 4), 'viele Auswahlen': '.a,'.repeat(n / 4) + '.b{' + 'c:d;'.repeat(n / 8) + '}', 'viele Regeln': Array.from({ length: n / 8 }, (_, i) => `.k${i}{a:b}`).join('') })) quick(what, () => { rulesOf(styled(css)) })
  for (const [what, s] of Object.entries({ 'langes Wort': 'a'.repeat(n), 'Leerraum': 'a' + ' '.repeat(n) + 'b', 'Anführungszeichen': 'a:"'.repeat(n / 3), 'gemischt': `a:"'`.repeat(n / 4), 'Doppelpunkte': ':'.repeat(n) })) quick(what, () => { declarations(s) })
})
test('Zellen aus Excel über Millionen Plätze: Der Text kommt an, ohne dass die Seite steht', () => {
  const page = (body: string) => `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet><style>.a {font-weight:700}</style></head><body><table>${'<col width=80 span=1000>'}${body}</table></body></html>`
  const wide = Array.from({ length: 10 }, (_, i) => `<td class=a rowspan=1000 colspan=1000>z${i}</td>`).join('')
  quick('Verbund', () => { const h = cleanHtml(page(`<tr>${wide}</tr>` + '<tr></tr>'.repeat(999)), () => null); for (let i = 0; i < 10; i++) assert.ok(h.includes('z' + i)); assert.match(h, /<strong>|font-weight/) })
  const h = cleanHtml(page('<tr>' + `<td colspan=1000 style='mso-ignore:colspan'>x</td>`.repeat(2000) + '</tr>'), () => null)
  assert.equal(h.split('x</td>').length - 1, 2000); assert.ok(h.length < 5_000_000)
})
test('Viele Zellen in einer Zeile aus Excel: Der Aufwand wächst mit ihrer Zahl, nicht mit deren Quadrat', () => {
  const row = (n: number) => '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table><tr>' + "<td style='mso-ignore:colspan'>x</td>".repeat(n) + '</tr></table></body></html>'
  const time = (n: number) => { const html = row(n), t = performance.now(); cleanHtml(html, () => null); return performance.now() - t }
  // Achtfache Menge: linear etwa 8, quadratisch bis 64. Last stört nur nach oben, darum zählt der kleinste Wert aus mehreren Läufen
  time(1000); let small = Infinity, large = Infinity
  for (let i = 0; i < 5 && (i < 2 || large / small > 20); i++) { small = Math.min(small, time(1500), time(1500)); large = Math.min(large, time(12_000)) }
  assert.ok(large / small < 20, `${Math.round(small)} ms und ${Math.round(large)} ms`)
})
