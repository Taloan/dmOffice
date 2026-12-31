// Haushalt: Rückfrage beim Schließen nur, wenn wirklich etwas geändert wurde (N38)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changed } from '../src/household/changed.ts'

const entry = () => ({ id: 0, date: '2026-12-30', amount: 0, payer: { type: 'household' }, payee: { type: 'external', name: '' }, category: null, note: '', items: [] as unknown[] })

test('eine unberührte Buchung gilt als unverändert', () => {
  assert.equal(changed(entry(), entry()), false)
})

test('leere Felder in anderer Schreibweise sind keine Änderung', () => {
  assert.equal(changed({ ...entry(), payment: null, category: undefined }, entry()), false)
  const scan = { ...entry(), items: [{ name: 'Milch', amount: 129, unsure: true, crop: 'data:x' }] }
  assert.equal(changed({ ...entry(), items: [{ name: 'Milch', amount: 129, unsure: false, calc: false, price: null }] }, scan), false)
})

test('Betrag, Händler und Positionen sind eine Änderung', () => {
  assert.equal(changed({ ...entry(), amount: 1250 }, entry()), true)
  assert.equal(changed({ ...entry(), payee: { type: 'external', name: 'Aldi' } }, entry()), true)
  assert.equal(changed({ ...entry(), items: [{ name: '', kind: 'item', amount: 0 }] }, entry()), true)
  assert.equal(changed({ ...entry(), items: [{ name: 'a' }, { name: 'b' }] }, { ...entry(), items: [{ name: 'b' }, { name: 'a' }] }), true)
})
