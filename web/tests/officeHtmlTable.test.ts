// Tabelle aus Word, von einer Webseite oder aus einem Dokument in die Zellen einfügen
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { JSDOM } from 'jsdom'
import { parseTsv, pasteText } from '../src/office/grid.ts'
import { readHtmlTable } from '../src/office/htmlTable.ts'
import { apply, emptyTable } from '../src/office/table.ts'

const parse = (h: string) => new JSDOM(h).window.document
const get = (h: string, plain = '', max = 50000) => readHtmlTable(h, plain, max, parse)
const rows = (h: string, plain = '') => parseTsv(get(h, plain)!.text)
const cells = (text: string) => { const t = emptyTable('T', 'de'), s = t.sheets[0]; return pasteText(s, { r1: 0, c1: 0, r2: 0, c2: 0 }, text, 'de').ops.reduce(apply, t).sheets[0].cells }

describe('Tabelle aus fremdem HTML', () => {
  it('Zeilen und Spalten statt einer Spalte, auch wenn der reine Text jede Zelle als Absatz bringt', () => {
    const h = '<p>Übersicht</p><table><tbody><tr><td><p>Monat</p></td><td><p>Umsatz</p></td></tr><tr><td><p>Januar</p></td><td><p>1.200,50</p></td></tr></tbody></table>'
    assert.deepEqual(rows(h, 'Übersicht\n\nMonat\n\nUmsatz\n\nJanuar\n\n1.200,50'), [['Übersicht', ''], ['Monat', 'Umsatz'], ['Januar', '1.200,50']])
    assert.equal(get('<p>nur Text</p>', 'x'), null)
  })
  it('Zahl, Prozent, Datum und Text mit = werden wie bei eingefügtem Text erkannt', () => {
    const list = ['1.200,50', '12 %', '01.03.2026', '=1+1', '007'], h = `<table><tr>${list.map(x => `<td>&nbsp;${x} </td>`).join('')}</tr></table>`
    assert.deepEqual(cells(get(h)!.text), cells(list.join('\t')))
    assert.equal(cells(get(h)!.text).A1.v, 1200.5)
  })
  it('Umbruch in der Zelle bleibt in der Zelle, Leerraum im Quelltext nicht', () => {
    const h = '<table>\n <tr>\n  <td>\n   eins\n   zwei</td><td>a<br>b</td><td><p>c</p><p>d "e"</p></td></tr></table>'
    assert.deepEqual(rows(h), [['eins zwei', 'a\nb', 'c\nd "e"']]); assert.equal(cells(get(h)!.text).B1.s?.wrap, true)
  })
  it('verbundene Zellen: Inhalt oben links, der Verbund kommt mit', () => {
    const g = get('<table><tr><th colspan="2">Kopf</th><th rowspan="2">Rest</th></tr><tr><td>a</td><td>b</td></tr><tr><td colspan="100">Fuß</td></tr></table>')!
    assert.deepEqual(parseTsv(g.text), [['Kopf', '', 'Rest'], ['a', 'b', ''], ['Fuß', '', '']]); assert.deepEqual(g.size, [3, 3])
    assert.deepEqual(g.merges, [{ r1: 0, c1: 0, r2: 0, c2: 1 }, { r1: 0, c1: 2, r2: 1, c2: 2 }, { r1: 2, c1: 0, r2: 2, c2: 2 }])
  })
  it('rowspan endet mit dem Abschnitt, ausgeblendete Zeilen fehlen', () => {
    const g = get('<table><thead><tr><th rowspan="9">x</th><th>y</th></tr></thead><tbody><tr><td rowspan="3">1</td><td>2</td></tr><tr style="display:none"><td>weg</td></tr><tr><td>3</td></tr></tbody></table>')!
    assert.deepEqual(parseTsv(g.text), [['x', 'y'], ['1', '2'], ['', '3']]); assert.deepEqual(g.merges, [{ r1: 1, c1: 0, r2: 2, c2: 0 }])
  })
  it('eine Tabelle zum Anordnen zählt nicht, die inneren schon; Skript und Ausgeblendetes fehlen', () => {
    const h = '<table><tr><td>Menü<script>böse()</script></td><td><table><tr><td>1</td><td>2<span style="display:none">x</span></td></tr></table></td></tr></table>'
    assert.deepEqual(rows(h), [['Menü', ''], ['1', '2']])
  })
  it('passt der reine Text in Zeilen und Spalten, gilt sein Wortlaut', () => {
    assert.equal(get('<table><tr><td>a  </td><td>b</td></tr></table>', 'A\tB\r\n')!.text, 'A\tB\r\n')
    // Word: „Summe“ über zwei Spalten, im reinen Text fehlt die zweite
    assert.deepEqual(rows('<table><tr><td>a</td><td>b</td><td>c</td></tr><tr><td colspan=2>Summe</td><td>9</td></tr></table>', 'a\tb\tc\r\nSumme\t9\r\n'), [['a', 'b', 'c'], ['Summe', '', '9']])
  })
  it('zu große Tabellen nennen nur ihre Größe', () => {
    const g = get('<table>' + '<tr><td colspan="1000" rowspan="60000">x</td></tr>'.repeat(300) + '</table>')!; assert.equal(g.text, ''); assert.ok(g.size[0] * g.size[1] > 50000)
    assert.deepEqual(get('<table>' + '<tr><td>1</td><td>2</td></tr>'.repeat(30) + '</table>', '', 50)!.size, [30, 2])
  })
})
