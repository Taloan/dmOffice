import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FONT_SIZES, fontStep } from '../src/office/fontStep.ts'

test('Schriftgrad: durch die Liste, darüber in Zehnern, darunter einzeln', () => {
  const walk = (from: number, dir: 1 | -1, n: number) => Array.from({ length: n }, () => from = fontStep(from, dir))
  assert.deepEqual(walk(8, 1, FONT_SIZES.length - 1), FONT_SIZES.slice(1))
  assert.deepEqual(walk(48, 1, 3), [50, 60, 70])
  assert.deepEqual(walk(70, -1, 4), [60, 50, 48, 36])
  assert.deepEqual(walk(10, -1, 7), [9, 8, 7, 6, 5, 4, 4])
  assert.deepEqual(walk(5, 1, 4), [6, 7, 8, 9])
})
test('Schriftgrad: Zwischengrößen und Grenzen', () => {
  assert.deepEqual([fontStep(12.5, 1), fontStep(12.5, -1), fontStep(7.5, 1), fontStep(7.5, -1), fontStep(55, 1), fontStep(55, -1)], [14, 12, 8, 7, 60, 50])
  assert.deepEqual([fontStep(200, 1), fontStep(195, 1), fontStep(300, 1), fontStep(2, -1), fontStep(300, -1)], [200, 200, 300, 2, 200 + 90])
})
