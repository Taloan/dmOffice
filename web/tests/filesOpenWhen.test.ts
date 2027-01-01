// Datei über die Adresse geöffnet (Neuladen, Link): Kein Editor erscheint, bevor die Freigaben bekannt sind
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { waitsForShares } from '../src/files/openWhen.ts'

test('Gewartet wird nur, solange die Freigaben fehlen, und nie auf eigene Dateien ganz oben', () => {
  assert.equal(waitsForShares('Mit mir geteilt/Plan.dmtable', false), true)
  assert.equal(waitsForShares('Mit mir geteilt/Plan.dmtable', true), false)
  assert.equal(waitsForShares('Plan.dmtable', false), false)
})
test('Die Frage steht vor jedem Editor, und auch ein Fehler beim Laden der Freigaben beendet das Warten', () => {
  const src = readFileSync(new URL('../src/files/FilesView.tsx', import.meta.url), 'utf8'), at = src.indexOf('waitsForShares(editing.path, sharesRead) ? null :')
  assert.ok(at > 0)
  const editors = [...src.matchAll(/<(\w+) key=\{editing\.path\}/g)]
  assert.ok(editors.length > 1)
  for (const m of editors) assert.ok(m.index > at, m[1])
  assert.match(src, /\.finally\(\(\) => setSharesRead\(true\)\)/)
})
