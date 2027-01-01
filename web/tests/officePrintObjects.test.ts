// [feature:officeprint]
// Tabellen drucken: Objekte über den Seitenrand hinaus, Reihenfolge über den Zellen, Symbole der bedingten Formatierung
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { defaultSetup, pageSize } from '../src/office/printPlan.ts'
import { buildPages, type SheetJob, usedArea } from '../src/office/printRender.ts'
import type { Pic } from '../src/office/images.ts'
import { emptyTable } from '../src/office/table.ts'

const est = (x: string) => x.length * 7
const pic = (o: Partial<Pic>): Pic => ({ f: '', r: 0, c: 0, x: 0, y: 0, w: 200, h: 100, ch: { k: 'col', src: 'A1:B2' }, ...o }) as Pic
function build(images: Record<string, Pic>, cells: Record<string, unknown> = {}, more: Partial<SheetJob> = {}) {
  const table = emptyTable(), sheet = { ...table.sheets[0], images, cells: cells as never }
  const job: SheetJob = { sheet, vals: new Map(Object.keys(cells).map(k => [k, 'Zelltext'])), setup: { ...defaultSetup(), grid: false }, ...more }
  return { job, built: buildPages({ table, sheets: [job], file: 'x', now: new Date(0), lang: 'de', measure: est, draw: p => `<svg data-pic="${p.w}"></svg>`, glyph: (set, i) => `<svg data-glyph="${set} ${i}"></svg>` }) }
}
const { textW, textH } = pageSize(defaultSetup())

it('der benutzte Bereich reicht so weit wie das Objekt', () => {
  const { job } = build({ a: pic({ r: 2, c: 1, x: 10, w: 96 * 3, h: 24 * 5 }) })
  assert.deepEqual(usedArea(job, est), [0, 0, 6, 4])
})
it('ein Objekt, das genau an der Zellgrenze endet, zählt die nächste Zelle nicht mit', () => {
  const { job } = build({ a: pic({ w: 96 * 2, h: 24 * 2 }) })
  assert.deepEqual(usedArea(job, est), [0, 0, 1, 1])
})
it('ein Diagramm über den rechten Rand steht auf beiden Seiten mit seinem Teil', () => {
  const c = Math.floor(textW / 96) - 1, { built } = build({ a: pic({ c, w: 400 }) })
  assert.equal(built.count, 2)
  for (const p of built.pages) assert.match(p, /data-pic="400"/)
  // Die zweite Seite beginnt nach zwei Spalten von je 96; das Objekt liegt dort um so viel weiter links
  assert.match(built.pages[1], /left:-\d+px;top:0px;width:400px/)
})
it('ein Diagramm über den unteren Rand ebenso', () => {
  const r = Math.floor(textH / 24) - 1, { built } = build({ a: pic({ r, h: 300 }) })
  assert.equal(built.count, 2)
  assert.match(built.pages[1], /left:0px;top:-\d+px;width:200px;height:300px/)
})
it('ein Objekt innerhalb der Seite steht nur einmal da, ohne Zuschnitt', () => {
  const { built } = build({ a: pic({ r: 1, c: 1 }) })
  assert.equal(built.count, 1)
  assert.equal(built.pages[0].match(/data-pic/g)!.length, 1)
  assert.match(built.pages[0], /left:96px;top:24px;width:200px;height:100px/)
})
it('ein Objekt deckt den Text der Zellen darunter ab', () => {
  const { built } = build({ a: pic({}) }, { A1: { v: 'Zelltext' } })
  const p = built.pages[0]
  assert.ok(p.includes('Zelltext'), 'Zelltext fehlt')
  assert.ok(p.indexOf('Zelltext') < p.indexOf('data-pic'))
})
it('Symbole der bedingten Formatierung stehen auf dem Blatt, auch ohne den Wert', () => {
  const at = (bare?: true) => ({ at: () => ({ icon: { set: '3Arrows', i: 2 }, ...(bare ? { bare } : {}) }) }) as never
  const cells = { A1: { v: 5 } }
  const a = build({}, cells, { cond: at() }).built.pages[0], b = build({}, cells, { cond: at(true) }).built.pages[0]
  assert.match(a, /data-glyph="3Arrows 2"/); assert.match(a, /Zelltext/)
  assert.match(b, /data-glyph="3Arrows 2"/); assert.doesNotMatch(b, /Zelltext/)
})
// [/feature:officeprint]
