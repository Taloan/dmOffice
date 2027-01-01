// [feature:docchart]
// Diagramm und SmartArt aus der Tabelle kopieren: Beschreibung und Daten für das Dokument
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { DOMParser as PMParser } from 'prosemirror-model'
import { type Chart, chartData } from '../src/office/charts.ts'
import { compute } from '../src/office/compute.ts'
import type { Pic } from '../src/office/images.ts'
import { picHtml, readPicHtml } from '../src/office/images.ts'
import { type Cell, emptyTable, type NumberFormat, show } from '../src/office/table.ts'
import { chartWithData, figureOf } from '../src/office/doc/figureClip.ts'
import { sheetOf } from '../src/office/doc/figureData.ts'
import { cleanHtml } from '../src/office/doc/paste.ts'
import { schema } from '../src/office/doc/schema.ts'

const { window } = new JSDOM(''); Object.defineProperty(globalThis, 'DOMParser', { value: window.DOMParser, configurable: true })
const make = (cells: Record<string, Cell>) => { const t = emptyTable('T', 'de'); t.sheets[0].cells = cells; return { sheet: t.sheets[0], vals: compute(t)[t.sheets[0].id] } }
const label = (v: unknown, nf: NumberFormat | undefined) => show((v ?? null) as never, nf, 'de')
const S = make({ A1: { v: 'Monat' }, B1: { v: 'Umsatz; netto' }, C1: { v: 'Kosten' }, A2: { v: 'Jan' }, B2: { v: 1200.5 }, C2: { v: 800 }, A3: { v: 'Feb' }, B3: { f: 'B2*2' }, A4: { v: 'Mrz' }, B4: { v: -3 }, C4: { v: 0.1 } })
const seen = (c: Chart, s: typeof S) => { const x = chartWithData(c, s.sheet, s.vals, 'de')!, own = sheetOf(x.data); return { ...x, d: chartData(x.def, own.sheet, own.vals, label as never) } }

test('Diagramm nimmt Namen, Rubriken und berechnete Werte mit', () => {
  const x = seen({ k: 'col', src: 'A1:C4', title: 'T', stack: true, legend: 'right' }, S)
  assert.equal(x.data, ';Umsatz netto;Kosten\nJan;1200.5;800\nFeb;2401;\nMrz;-3;0.1'); assert.deepEqual(x.def, { k: 'col', src: 'A1:C4', title: 'T', stack: true, legend: 'right' })
  assert.deepEqual(x.d.series.map(s => s.vals), [[1200.5, 2401, -3], [800, null, 0.1]])
})
test('Reihen in Zeilen, ohne Namen und Punktdiagramm lesen sich im Dokument gleich', () => {
  const r = seen({ k: 'line', src: 'A1:C4', rows: true }, S); assert.equal(r.def.rows, undefined); assert.deepEqual(r.d.series.map(s => s.name), ['Jan', 'Feb', 'Mrz'])
  const n = make({ A1: { v: 1 }, B1: { v: 10 }, A2: { v: 2 }, B2: { v: 40 }, A3: { v: 3 }, B3: { v: 90 } })
  assert.deepEqual(seen({ k: 'col', src: 'A1:B3' }, n).d.series.map(s => s.vals), [[1, 2, 3], [10, 40, 90]])
  const p = seen({ k: 'scatter', src: 'A1:B3' }, n); assert.deepEqual(p.d.xs, [1, 2, 3]); assert.deepEqual(p.d.series[0].vals, [10, 40, 90])
})
test('was die eigenen Daten nicht gleich wiedergeben, bleibt ein Bild', () => {
  assert.equal(chartWithData({ k: 'col', src: '' }, S.sheet, S.vals, 'de'), null)
  assert.equal(chartWithData({ k: 'col', src: 'A1:B2' }, ...(s => [s.sheet, s.vals] as const)(make({ B1: { v: 'n' }, A2: { v: '1.200' }, B2: { v: 1 } })), 'de'), null)
  const big = make(Object.fromEntries(Array.from({ length: 900 }, (_, i) => ['A' + (i + 1), { v: i * 1000 }]))); assert.equal(chartWithData({ k: 'line', src: 'A1:A900' }, big.sheet, big.vals, 'de'), null)
})
test('Einfügen: Das Dokument bekommt das Diagramm mit Daten und kein zweites Bild', () => {
  const pic = { f: '', r: 0, c: 0, x: 0, y: 0, w: 480, h: 90, ch: { k: 'pie', src: 'A1:B4', title: '<table> "a" & <img src=x>' } } as Pic, f = figureOf(pic, S.sheet, S.vals, 'de')!
  const html = `<div data-chartfig="${f.json}" data-w="${f.w}" data-h="${f.h}">${picHtml('abc', { name: '', mime: 'image/png', data: 'AAAA' }, pic)}</div>`
  // Die Tabelle erkennt ihr eigenes Kopiertes weiter
  assert.equal(readPicHtml(html)!.token, 'abc'); assert.equal(readPicHtml(html)!.w, 480)
  const files: string[] = [], box = new JSDOM(cleanHtml(html, (n, m, d) => { files.push(d); return 'x1' })).window.document.body, doc = PMParser.fromSchema(schema).parse(box as never), at = doc.firstChild!
  assert.equal(at.type.name, 'chartfig'); assert.equal(at.attrs.def.title, '<table> "a" & <img src=x>'); assert.equal(at.attrs.h, 120); assert.deepEqual(files, [])
  const smart = figureOf({ ...pic, ch: undefined, sa: { k: 'list', text: 'a\nb' } } as Pic, S.sheet, S.vals, 'de'); assert.match(smart!.json, /&quot;kind&quot;:&quot;smart&quot;/)
})
// [/feature:docchart]

test('Währung und Prozent bleiben an Achse und Beschriftung', () => {
  const eur: NumberFormat = { k: 'cur', cur: 'EUR', d: 2 }, m = make({ B1: { v: 'Umsatz' }, C1: { v: 'Anteil' }, A2: { v: 'Jan' }, B2: { v: 1200.5, s: { nf: eur } }, C2: { v: 0.125, s: { nf: { k: 'pct', d: 1 } } }, A3: { v: 'Feb' }, B3: { v: -3, s: { nf: eur } }, C3: { v: 0.07, s: { nf: { k: 'pct' } } } })
  const x = seen({ k: 'col', src: 'A1:C3' }, m)
  assert.equal(x.data, ';Umsatz;Anteil\nJan;1200.5 EUR;12.5 %\nFeb;-3 EUR;7 %'); assert.deepEqual(x.d.series.map(s => s.vals), [[1200.5, -3], [0.125, 0.07]])
  assert.deepEqual(x.d.series.map(s => s.nf), [{ k: 'cur', cur: 'EUR' }, { k: 'pct' }]); assert.equal(sheetOf(';a\nx;5 €').sheet.cells.B2.s?.nf?.cur, 'EUR')
})
