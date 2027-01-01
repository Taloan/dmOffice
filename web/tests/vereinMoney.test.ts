import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'

// Im Schnitt einer früheren Version fehlt das Vereins-Modul
const file = new URL('../../plugins/verein/web/src/money.ts', import.meta.url)
const skip = !existsSync(file)
const { parseCents } = skip ? { parseCents: null! } : await import(file.href) as { parseCents: (text: string, lang: string) => number | null }

test('Beträge in deutscher Schreibweise', { skip }, () => {
  for (const [text, cents] of [['1.200', 120000], ['1.200,00', 120000], ['1.234,56 €', 123456], ['1.234.567', 123456700], ['12,5', 1250], ['12.50', 1250], ['1,234.56', 123456], ['1200', 120000], ['-3,20', -320], ['0,00', 0], [',50', 50]] as const)
    assert.equal(parseCents(text, 'de'), cents, text)
})
test('Beträge in englischer Schreibweise', { skip }, () => {
  for (const [text, cents] of [['1,200', 120000], ['1,234.56', 123456], ['12.5', 1250], ['12,50', 1250], ['1.234,56', 123456]] as const) assert.equal(parseCents(text, 'en'), cents, text)
})
test('Mehrdeutiges und Text ergeben keinen Betrag', { skip }, () => {
  for (const text of ['', '-', '.', 'abc', '12,345', '1.23,45', '12.34.56', '1 200 x']) assert.equal(parseCents(text, 'de'), null, text)
  assert.equal(parseCents('1.200', 'en'), null)
})
