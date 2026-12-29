// [feature:fraudbox]
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fraudshare } from '../src/i18n/en/fraudshare.ts'

test('Kasten „andere dmOffice-Benutzer“: jeder Satz einmal für Phishing und einmal für Junk, mit englischer Fassung', () => {
  const source = readFileSync(new URL('../src/mail/fraudBoxText.ts', import.meta.url), 'utf8')
  const texts = [...source.matchAll(/t\('([^']*)'/g)].map(m => m[1])
  assert.equal(texts.length, 10)
  for (const de of texts) {
    const en = fraudshare[de]
    assert.ok(en, de)
    assert.equal(en.includes('{n}'), de.includes('{n}'), de)
    assert.equal(/phishing/.test(en), /Phishing/.test(de), de)
    assert.ok(texts.includes(de.includes('Phishing') ? de.replace('Phishing', 'Junk') : de.replace('Junk', 'Phishing')), de)
  }
})
// [/feature:fraudbox]
