// Diagramm und SmartArt im Dokument (docchart): Schema, Daten, dmdoc, Word als Bild
import { test } from 'node:test'
import { assert, make, p, part, readDoc, schema, t, writeDoc } from './docRound.ts'
import { exportDocx } from '../src/office/docx/index.ts'
import { okData, okDef, okSize, sheetOf } from '../src/office/doc/figureData.ts'
import { figuresOf, sourceOf } from '../src/office/doc/figure.ts'

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))
const chart = (extra: object = {}) => ({ type: 'chartfig', attrs: { kind: 'chart', def: { k: 'col', src: 'A1:B3', title: 'Umsatz' }, table: '', data: 'Monat;Wert\nJan;4\nFeb;7,5', w: 480, h: 288, ...extra } })
const smart = { type: 'chartfig', attrs: { kind: 'smart', def: { k: 'process', text: 'Plan\nBau\nTest' }, table: '', data: '', w: 480, h: 270 } }

test('Schema: Prüfung der Angaben', () => {
  assert.equal(okDef({ k: 'col', src: '' }), true); assert.equal(okDef({ k: 'nix' }), false); assert.equal(okDef(null), false)
  assert.equal(okData('a;b'), true); assert.equal(okData('x'.repeat(4001)), false)
  assert.equal(okSize(480), true); assert.equal(okSize(10), false); assert.equal(okSize(NaN), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [chart({ w: 5000 })] }).check())
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [chart({ def: { k: 'x', src: '' } })] }).check())
  schema.nodeFromJSON({ type: 'doc', content: [chart(), smart, p()] }).check()
})

test('Eigene Daten werden zu Tabelle und Werten', () => {
  const x = sheetOf('Monat;Wert\nJan;4\nFeb;7,5')
  assert.equal(x.src, 'A1:B3'); assert.equal(x.vals.get('B3'), 7.5); assert.equal(x.vals.get('A2'), 'Jan')
  assert.equal(sheetOf('').src, '')
})

test('Datenquelle: Tabelle im Dokument oder eigene Daten', () => {
  const d = make([chart()]), f = figuresOf(d.doc)
  assert.equal(f.length, 1)
  assert.equal(sourceOf(d.doc, f[0].node.attrs as never)!.src, 'A1:B3')
  assert.equal(sourceOf(d.doc, { table: 'abcd1234', data: '' }), null)
  // Aus einer Tabelle des Dokuments ist der Bereich vorbelegt: alles Ausgefüllte ohne interne Spalten am Rand; ist sie leer, die ganze Tabelle
  const calc = (cells: object, priv: number[] = []) => make([{ type: 'calc', attrs: { id: 'calc1', table: { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's1', name: 'T', cells }] }, priv, rows: 5, cols: 4, lines: 'all' } }, p()])
  const src = (x: ReturnType<typeof calc>) => sourceOf(x.doc, { table: 'calc1', data: '' })!.src, cells = { B2: { v: 'Jan' }, C2: { v: 4 }, B3: { v: 'Feb' }, C3: { f: 'C2*2' }, D3: { v: 9 } }
  assert.equal(src(calc(cells)), 'B2:D3'); assert.equal(src(calc(cells, [3])), 'B2:C3'); assert.equal(src(calc({})), 'A1:D5')
})

test('dmdoc speichern und lesen', () => {
  const d = make([chart(), smart]), back = readDoc(writeDoc({ doc: d.doc, files: {} } as never))
  assert.equal(back.doc.childCount, 2); assert.equal(back.doc.child(0).attrs.def.title, 'Umsatz'); assert.equal(back.doc.child(1).attrs.kind, 'smart')
})

test('Word: Diagramm als Bild mit Hinweis', async () => {
  const d = make([p(t('vorher')), chart(), smart, p(t('danach'))])
  const out = await exportDocx(d, { figure: async () => ({ data: PNG, w: 480, h: 288 }) })
  const xml = (await part(out.data, 'word/document.xml'))!
  assert.equal((xml.match(/<w:drawing>/g) ?? []).length, 2)
  assert.ok(out.notes.some(n => n.k === 'figures')); assert.ok(!out.notes.some(n => n.k === 'figureMissing'))
  assert.match(xml, /descr="Umsatz"/)
})

test('Word: ohne Bildumwandlung steht ein Hinweis, der Text bleibt', async () => {
  const d = make([p(t('vorher')), chart(), p(t('danach'))])
  const out = await exportDocx(d, { figure: async () => null }), xml = (await part(out.data, 'word/document.xml'))!
  assert.ok(out.notes.some(n => n.k === 'figureMissing')); assert.doesNotMatch(xml, /<w:drawing>/)
  assert.match(xml, /vorher/); assert.match(xml, /danach/)
})
