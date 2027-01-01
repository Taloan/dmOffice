// Hinweis zum Speicherstand: „Wird gleich gespeichert“ nur, wenn das auch von selbst geschieht
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { unsavedText } from '../src/office/saveText.ts'

test('Ohne automatisches Speichern steht „Nicht gespeichert“', () => {
  assert.equal(unsavedText('dirty', true), 'Nicht gespeichert')
  assert.equal(unsavedText('dirty', false), 'Wird gleich gespeichert')
  assert.equal(unsavedText('error', false), 'Nicht gespeichert')
})
test('Dokument und Tabelle benutzen denselben Hinweis', () => {
  for (const f of ['doc/DmDocEditor.tsx', 'TableEditor.tsx']) {
    const src = readFileSync(new URL('../src/office/' + f, import.meta.url), 'utf8')
    assert.match(src, /t\(unsavedText\((file\.state|save), manual\)\)/, f)
    assert.ok(!src.includes("t('Wird gleich gespeichert')"), f)
  }
})
