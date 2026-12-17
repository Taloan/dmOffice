import { test } from 'node:test'
import assert from 'node:assert/strict'
import { senderTrust } from '../src/mail/senderTrust.ts'

const key = (o = {}) => ({ fingerprint: 'AA', emails: ['a@example.org'], confirmed: true, source: 'attached', usable: true, ...o })
const ask = (o = {}) => senderTrust({ from: 'A@example.org', junk: false, suspicious: false, signed: false, sig: null, keys: [key()], ...o })?.trust ?? null

test('Absendersymbol: bestätigter Schlüssel mit und ohne geprüfte Signatur', () => {
  assert.equal(ask(), 'confirmed')
  assert.equal(ask({ signed: true, sig: { state: 'valid', fingerprint: 'aa' } }), 'signed')
  assert.equal(ask({ signed: true, sig: { state: 'valid', fingerprint: 'aa', partial: true } }), 'partial')
  assert.equal(ask({ keys: [key({ confirmed: false })] }), 'unconfirmed')
  assert.equal(ask({ signed: true, sig: { state: 'unconfirmed', fingerprint: 'BB' }, keys: [key(), key({ fingerprint: 'BB', confirmed: false })] }), 'unconfirmed')
})

test('Absendersymbol: kein Zeichen des Vertrauens', () => {
  for (const state of ['bad', 'mismatch', 'expired', 'revoked', 'error']) assert.equal(ask({ signed: true, sig: { state } }), 'problem', state)
  assert.equal(ask({ signed: true, sig: { state: 'unknown' } }), 'unknown')
  assert.equal(ask({ signed: true, junk: true, sig: { state: 'bad' } }), 'problem')
  assert.equal(ask({ junk: true }), null)
  assert.equal(ask({ suspicious: true }), null)
  assert.equal(ask({ from: 'b@example.org' }), null)
  assert.equal(ask({ keys: [key({ usable: false })] }), null)
  assert.equal(ask({ keys: [key({ source: 'own' })] }), null)
  assert.equal(ask({ keys: [key({ source: 'own' })], signed: true, sig: { state: 'valid', fingerprint: 'AA' } }), 'signed')
})
