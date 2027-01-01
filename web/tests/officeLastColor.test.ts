import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lastColor, rememberColor, watchColors } from '../src/office/lastColor.ts'

test('Farbknopf: Vorgaben stehen in der Auswahl', () => {
  // tones.ts hängt am Design der Oberfläche und lässt sich hier nicht laden
  const PALETTE = readFileSync(new URL('../src/office/tones.ts', import.meta.url), 'utf8').match(/#[0-9A-F]{6}/g)!
  for (const use of ['text', 'fill', 'marker'] as const) assert.ok(PALETTE.includes(lastColor(use)!), use)
})

test('Farbknopf: jede Verwendung merkt sich ihre eigene Farbe, auch „keine“', () => {
  let calls = 0
  const stop = watchColors(() => calls++), marker = lastColor('marker')
  rememberColor('text', '#1565C0'); rememberColor('text', '#1565C0'); rememberColor('fill', null)
  assert.deepEqual([lastColor('text'), lastColor('fill'), lastColor('marker'), calls], ['#1565C0', null, marker, 2])
  stop(); rememberColor('text', null)
  assert.deepEqual([lastColor('text'), calls], [null, 2])
})
