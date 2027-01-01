// [feature:pdfedit]
// PDF-Editor: Beim Markieren neben dem Text gilt die nächstgelegene Stelle (selectText.ts)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fieldBox } from '../src/pdf/model.ts'
import { type Edge, nearestText } from '../src/pdf/selectText.ts'

const box = (left: number, top: number, w: number, h: number): Edge => ({ left, top, right: left + w, bottom: top + h })
// Überschrift, zwei Stücke einer Zeile, nächster Block
const page = [box(50, 20, 200, 20), box(50, 60, 80, 10), box(140, 61, 60, 10), box(50, 100, 300, 10)]

test('knapp rechts neben der Zeile: Ende dieser Zeile, nicht der nächste Block', () => {
  assert.deepEqual(nearestText(page, 206, 65), { i: 2, x: 199.5, y: 65 })
  assert.deepEqual(nearestText(page, 500, 62), { i: 2, x: 199.5, y: 62 })
  assert.deepEqual(nearestText(page, 10, 65), { i: 1, x: 50.5, y: 65 })
})
test('zwischen zwei Zeilen und unter dem letzten Text: die nähere Zeile', () => {
  assert.equal(nearestText(page, 60, 75)?.i, 1); assert.equal(nearestText(page, 60, 95)?.i, 3)
  assert.deepEqual(nearestText(page, 900, 900), { i: 3, x: 349.5, y: 109.5 })
})
test('im Text bleibt der Punkt; leere Stücke zählen nicht', () => {
  assert.deepEqual(nearestText(page, 100, 65), { i: 1, x: 100, y: 65 })
  assert.equal(nearestText([box(0, 0, 0, 10)], 5, 5), null); assert.equal(nearestText([], 5, 5), null)
})
test('gedrehte Seite: Zeilen laufen senkrecht', () => {
  const turned = [box(60, 50, 10, 80), box(100, 50, 10, 300)]
  assert.deepEqual(nearestText(turned, 65, 140, true), { i: 0, x: 65, y: 129.5 })
})
test('Textebene: alle Größen, mit denen pdf.js rechnet, sind gesetzt', () => {
  // Fehlt eine, gilt die Breite nicht und auf gedrehten Seiten liegt der Text an falscher Stelle
  const css = readFileSync(new URL('../src/pdf/PageView.tsx', import.meta.url), 'utf8').match(/^\.pdfText\{.*$/m)![0]
  const used = new Set(readFileSync(new URL('../node_modules/pdfjs-dist/build/pdf.mjs', import.meta.url), 'utf8').match(/--scale-round-[xy]/g))
  assert.equal(used.size, 2)
  for (const v of used) assert.ok(css.includes(v + ':1px'), v)
})
test('Formularfeld dreht sich mit der Seite um seine Mitte', () => {
  const c = { left: 100, top: 50, width: 20, height: 200 }
  assert.deepEqual(fieldBox(c, 0), c); assert.deepEqual(fieldBox(c, 360), c)
  assert.deepEqual(fieldBox(c, 90), { left: 10, top: 140, width: 200, height: 20, transform: 'rotate(90deg)' })
  assert.deepEqual(fieldBox(c, -90), { left: 10, top: 140, width: 200, height: 20, transform: 'rotate(270deg)' })
  assert.deepEqual(fieldBox(c, 180), { ...c, transform: 'rotate(180deg)' })
})
// [/feature:pdfedit]
