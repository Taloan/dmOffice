// Zellen aus Excel und LibreOffice: Aussehen, Werte, Breiten und verbundene Zellen aus dem HTML der Zwischenablage
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { clipOf, exactOps, freshWidths } from '../src/office/clipLook.ts'
import { keyOf } from '../src/office/formula.ts'
import { pasteText } from '../src/office/grid.ts'
import { readHtmlTable } from '../src/office/htmlTable.ts'
import { cellFormats, emptyTable, show } from '../src/office/table.ts'

cellFormats.on = true
const parse = (s: string) => new JSDOM(s).window.document
const read = (h: string, plain = '') => readHtmlTable(h, plain, 1000, parse, 'de')!
const excel = (css: string, body: string) => `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet><style><!--table {x:y;} td {color:black; font-size:11.0pt; font-weight:400; font-style:normal; font-family:Calibri, sans-serif; vertical-align:bottom; border:none; white-space:nowrap;} ${css} --></style></head><body><table>${body}</table></body></html>`
const clip = (h: string, at = { row: 0, col: 0 }) => { const g = read(h); return clipOf(g.text, g.looks!, g.merges, at, 'de', true) }

test('Excel: Schrift, Füllung, Ausrichtung, Rahmen, Drehung und Einzug kommen mit', () => {
  const c = clip(excel('.xl65 {font-weight:700; font-style:italic; color:red; font-size:14.0pt; font-family:Arial, sans-serif; background:yellow; text-align:center; vertical-align:middle; border-top:.5pt solid windowtext; border-right:1.0pt solid blue; border-bottom:2.0pt double windowtext; border-left:none; white-space:normal;} .xl66 {mso-rotate:45; mso-char-indent-count:2; border:.5pt hairline windowtext;}',
    '<tr><td class=xl65>a</td><td class=xl66>b</td><td>c</td></tr>'))
  assert.deepEqual({ ...c.cells[0][0]!.s }, { b: true, i: true, ff: 'Arial', fs: 14, c: '#ff0000', bg: '#ffff00', al: 'center', va: 'middle', wrap: true, bt: 1, br: 3, brc: '#0000ff', bb: 6 })
  assert.deepEqual({ ...c.cells[0][1]!.s }, { rot: 45, ind: 2, bt: 7, br: 7, bb: 7, bl: 7 })
  assert.equal(c.cells[0][2]!.s, undefined, 'die Standardschrift der Mappe ist kein eigenes Aussehen')
})
test('Excel: Zahlen, Datum, Prozent und Text gelten nach Wert und Format, nicht als Text der Anzeige', () => {
  const c = clip(excel(String.raw`.a {mso-number-format:"\#\,\#\#0\.00\\ \0022€\0022";} .b {mso-number-format:"Short Date";} .c {mso-number-format:Percent;} .d {mso-number-format:"\@";} .e {mso-number-format:"0\\ \0022Stk\0022";}`,
    '<tr><td class=a>1.234,50 €</td><td class=b>31.12.2025</td><td class=c>12,50%</td><td class=d>00123</td><td class=e>12 Stk</td><td>=1+1</td><td>2,5</td></tr>')).cells[0]
  assert.equal(c[0]!.v, 1234.5); assert.equal(show(c[0]!.v, c[0]!.s!.nf, 'de').replace(/\s/g, ' '), '1.234,50 €')
  assert.equal(typeof c[1]!.v, 'number'); assert.equal(c[1]!.s!.nf!.k, 'date')
  assert.equal(c[2]!.v, 0.125); assert.deepEqual(c[2]!.s!.nf, { k: 'pct', d: 2 })
  assert.equal(c[3]!.v, '00123'); assert.deepEqual(c[3]!.s!.nf, { k: 'text' })
  assert.equal(c[4]!.v, 12); assert.equal(show(12, c[4]!.s!.nf, 'de').replace(/\s/g, ' '), '12 Stk')
  assert.equal(c[6]!.v, 2.5)
})
test('Ein Format, das die Anzeige nicht ergibt, ändert den Wert nicht', () => {
  const c = clip(excel('.a {mso-number-format:"0\\.00";}', '<tr><td class=a>###</td><td class=a>n. v.</td></tr>')).cells[0]
  assert.equal(c[0]!.v, '###'); assert.equal(c[1]!.v, 'n. v.')
})
test('Genaue Werte: x:num bei Excel, sdval bei LibreOffice', () => {
  const c = clip(excel('.a {mso-number-format:"0\\.00";}', '<tr><td class=a x:num="2.34567">2,35</td></tr>')).cells[0]
  assert.equal(c[0]!.v, 2.34567)
  const g = read('<table><tr><td sdval="46022,123456" sdnum="1031;0;0,00">46022,12</td><td>x</td></tr></table>'), s = emptyTable('t').sheets[0], box = { r1: 0, c1: 0, r2: 0, c2: 0 }, p = pasteText(s, box, g.text, 'de')
  assert.equal(g.looks, undefined)
  const val = exactOps(p.ops, p.box, g.nums!).find(o => o.t === 'val') as { c: Record<string, { v?: unknown }> }
  assert.deepEqual(Object.values(val.c).map(x => x.v), [46022.123456, 'x'])
})
test('Text über mehrere leere Zellen ist kein Verbund, ein echter Verbund behält seinen Rahmen', () => {
  const h = excel('.a {border:.5pt solid windowtext;}', "<tr><td colspan=3 style='mso-ignore:colspan'>lang</td></tr><tr><td class=a colspan=2>V</td><td>z</td></tr>"), g = read(h)
  assert.deepEqual(g.merges, [{ r1: 1, c1: 0, r2: 1, c2: 1 }])
  const c = clip(h)
  assert.deepEqual({ ...c.cells[1][1]!.s }, { bt: 1, br: 1, bb: 1 })
})
test('Spaltenbreiten: nur für leere Spalten ohne eigene Breite', () => {
  const g = read(excel('', "<col width=200><col width=0 style='display:none'><col width=80 span=2><tr><td>a</td><td>b</td><td>c</td><td>d</td></tr>")), s = emptyTable('t').sheets[0]
  assert.deepEqual(g.cols, [200, null, 80, 80])
  s.cols = { 2: 50 }; s.cells[keyOf(9, 3)] = { v: 1 }
  assert.deepEqual(freshWidths(s, { r1: 0, c1: 0, r2: 0, c2: 3 }, g.cols!), [{ t: 'width', s: s.id, c: { 0: 200 } }])
})
test('Fremdes HTML ohne Excel: kein Aussehen, Fremdes in Angaben fällt weg', () => {
  assert.equal(read('<table><tr><td style="background:red">x</td></tr></table>').looks, undefined)
  const c = clip(excel('.a {font-family:"x;} td {display:none}"; background:url(http://boese.example/a.png); color:expression(1);}', '<tr><td class=a><a href="javascript:alert(1)">x</a></td><td><a href="https://example.org/">y</a></td></tr>')).cells[0]
  assert.equal(c[0]!.u, undefined); assert.equal(c[0]!.s?.bg, undefined); assert.equal(c[1]!.u, 'https://example.org/')
})
test('Genaue Werte bleiben bei ihrer Zelle, auch wenn unter der Tabelle noch Text steht', () => {
  const g = read('<table><tr><td sdval="100">100</td><td sdval="200">200</td></tr></table><p>2026</p>'), s = emptyTable('t').sheets[0]
  const val = (b: { r1: number; c1: number; r2: number; c2: number }) => { const p = pasteText(s, b, g.text, 'de'); return (exactOps(p.ops, p.box, g.nums!).find(o => o.t === 'val') as { c: Record<string, { v?: unknown }> }).c }
  assert.equal(val({ r1: 0, c1: 0, r2: 0, c2: 0 }).A2.v, 2026)
  const twice = val({ r1: 0, c1: 0, r2: 3, c2: 1 })
  assert.deepEqual([twice.A1.v, twice.B1.v, twice.A2.v, twice.A3.v, twice.B3.v, twice.A4.v], [100, 200, 2026, 100, 200, 2026])
})
test('Ein genauer Wert gilt nur, wenn er gerundet zur Anzeige passt', () => {
  const at = (text: string, v: string) => { const g = read(`<table><tr><td sdval="${v}">${text}</td></tr></table>`), p = pasteText(emptyTable('t').sheets[0], { r1: 0, c1: 0, r2: 0, c2: 0 }, g.text, 'de'), ops = g.nums ? exactOps(p.ops, p.box, g.nums) : p.ops; return (ops.find(o => o.t === 'val') as { c: Record<string, { v?: unknown }> }).c.A1.v }
  assert.equal(at('5', '999999'), 5); assert.equal(at('5', '5,6'), 5); assert.equal(at('1,23', '-1.234'), 1.23)
  assert.equal(at('5', '5,4'), 5.4); assert.equal(at('1,23', '1.2345'), 1.2345); assert.equal(at('-0,50', '-0.4951'), -0.4951); assert.equal(at('1.234.568', '1234567.89'), 1234567.89)
  assert.equal(at('12,5%', '0.12456'), 0.12456); assert.equal(at('12,50 €', '12.4999'), 12.4999)
  assert.equal(at('31.12.2025', '46022.75'), 46022.75); assert.equal(at('31.12.2025', '5'), 46022)
  const x = clip(excel('', '<tr><td x:num="999999">5</td><td x:num="5.2">5</td></tr>')).cells[0]
  assert.deepEqual([x[0]!.v, x[1]!.v], [5, 5.2])
})
