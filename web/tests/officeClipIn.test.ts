// Einfügen in die Tabelle: Der Knopf bekommt dieselben Angaben wie Strg+V
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { JSDOM } from 'jsdom'
import { cellsIn, readClipboard } from '../src/office/clipIn.ts'
import { parseTsv, type Clip } from '../src/office/grid.ts'
import { readHtmlTable } from '../src/office/htmlTable.ts'

const blobs = (x: Record<string, string>) => ({ types: Object.keys(x), getType: async (k: string) => new Blob([x[k]], { type: k }) })
const table: typeof readHtmlTable = (h, p, m, _x, l) => readHtmlTable(h, p, m, x => new JSDOM(x).window.document, l)
const own: Clip = { text: '', sheet: '', box: { r1: 0, c1: 0, r2: 0, c2: 0 }, cells: [[{ f: 'A1*2', s: { b: true } }]] }

describe('Einfügen über den Knopf', () => {
  it('Text, HTML und Bild kommen an, das HTML ungekürzt', async () => {
    const asked: unknown[] = [], x = await readClipboard({ read: async o => { asked.push(o); return [blobs({ 'text/plain': 'a\tb', 'text/html': '<table data-calc="x"></table>', 'image/png': 'P' })] } })
    assert.deepEqual([x.text, x.html, x.files.map(f => f.type)], ['a\tb', '<table data-calc="x"></table>', ['image/png']]); assert.deepEqual(asked, [{ unsanitized: ['text/html'] }])
  })
  it('Kennt der Browser die Angabe nicht, fragt er ohne sie; ohne Erlaubnis nur einmal', async () => {
    let n = 0
    assert.equal((await readClipboard({ read: async o => { n++; if (o) throw new TypeError('x'); return [blobs({ 'text/plain': 'a' })] } })).text, 'a'); assert.equal(n, 2); n = 0
    await assert.rejects(readClipboard({ read: async () => { n++; throw Object.assign(new Error('nein'), { name: 'NotAllowedError' }) } })); assert.equal(n, 1)
  })
  it('Zellen aus dmOffice gehen vor, sonst gilt die Tabelle aus dem HTML, sonst der Text', () => {
    assert.equal(cellsIn({ text: '2', html: '<table data-calc></table>' }, () => own, 100, 'de', table).own, own)
    const x = cellsIn({ text: 'a\nb', html: '<table><tr><td>a<td>b</table>' }, () => null, 100, 'de', table); assert.equal(x.own, null); assert.deepEqual(parseTsv(x.table!.text), [['a', 'b']])
    assert.deepEqual(cellsIn({ text: 'a', html: '' }, () => own, 100, 'de', table), { own: null, table: null })
  })
})
