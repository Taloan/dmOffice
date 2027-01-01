// „Inhalte einfügen“ im Dokument: Werte ohne Formeln, Tabellen mit getauschten Zeilen und Spalten
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { DOMParser: PmParser } = await import('prosemirror-model')
const { schema } = await import('../src/office/doc/schema.ts')
const { cleanHtml } = await import('../src/office/doc/paste.ts')
const { boxHtml } = await import('../src/office/doc/calc.ts')
const { emptyTable } = await import('../src/office/table.ts')
const { MAX_TURNED, prepareHtml } = await import('../src/office/doc/pasteSpecial.ts')

const read = (html: string) => { const el = dom.window.document.createElement('div'); el.innerHTML = cleanHtml(html, () => null); const d = PmParser.fromSchema(schema).parse(el); d.check(); return d }
const ready = (html: string, values: boolean, swap: boolean) => { const x = prepareHtml(html, values, swap); assert.ok('html' in x); return x.html }
const t0 = emptyTable('Blatt', 'de'), t = { ...t0, sheets: [{ ...t0.sheets[0], cells: { A1: { v: 6 }, B1: { v: 7 }, C1: { f: 'A1*B1' } } as never }] }
const calc = boxHtml(t, t.sheets[0].id, [], { r1: 0, c1: 0, r2: 0, c2: 2 })

test('Tabelle getauscht: Verbund, Rahmen und Kopfzellen gehen mit, Text daneben bleibt', () => {
  const html = ready('<p>davor</p><table style="width:500px;color:red"><colgroup><col width=9></colgroup><thead><tr><th colspan=2 style="border-top:1px solid red;width:30px">K</th><th>L</th></tr></thead><tbody><tr><td>a</td><td rowspan=2>b</td><td>c</td></tr><tr><td>d</td><td>e</td></tr></tbody></table><p>danach</p>', false, true)
  const el = new dom.window.DOMParser().parseFromString(html, 'text/html'), rows = [...el.querySelectorAll('tr')].map(r => [...r.cells].map(c => `${c.tagName} ${c.textContent} ${c.rowSpan}x${c.colSpan}`))
  assert.deepEqual(rows, [['TH K 2x1', 'TD a 1x1', 'TD d 1x1'], ['TD b 1x2'], ['TH L 1x1', 'TD c 1x1', 'TD e 1x1']])
  assert.match(el.querySelector('th')!.getAttribute('style')!, /^border-left:1px solid red;?$/); assert.equal(el.querySelector('col'), null)
  const d = read(html)
  assert.equal(d.firstChild!.textContent, 'davor'); assert.equal(d.lastChild!.textContent, 'danach')
})
test('Rechnende Tabelle getauscht: Formeln folgen ihren Zellen', () => {
  const d = read(ready(calc, false, true)), a = d.firstChild!
  assert.equal(a.type.name, 'calc')
  assert.deepEqual([a.attrs.rows, a.attrs.cols, a.attrs.table.sheets[0].cells.A3.f], [3, 1, 'A1*A2'])
})
test('Nur Werte: Aus der rechnenden wird eine gewöhnliche Tabelle mit dem Ergebnis', () => {
  const d = read(ready(calc + '<p>Summe <span data-value="abcd1!C1">42</span></p>', true, false)), names: string[] = []
  d.descendants(n => { names.push(n.type.name) })
  assert.ok(names.includes('table') && !names.includes('calc') && !names.includes('value'))
  assert.match(d.textContent, /6742Summe 42/)
})
test('Ohne Tabelle und bei zu vielen Zeilen kommt nichts an, sondern eine Meldung', () => {
  assert.deepEqual(prepareHtml('<p>Text</p>', false, true), { no: 'none' })
  assert.deepEqual(prepareHtml(`<table>${'<tr><td>x</td></tr>'.repeat(MAX_TURNED + 1)}</table>`, false, true), { no: 'big' })
})
