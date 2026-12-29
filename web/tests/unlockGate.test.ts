import test from 'node:test'
import assert from 'node:assert/strict'
import { UnlockGate } from '../src/unlockGate.ts'

test('Entsperren fragt nur nach einer Eingabe', () => {
  const g = new UnlockGate(0)
  assert.ok(g.allows('GET', 1000), 'gleich nach dem Laden der Seite')
  assert.ok(!g.allows('GET', 4000), 'Abruf im Takt')
  g.touch(10_000)
  assert.ok(g.allows('GET', 10_500), 'nach einem Klick')
  g.touch(11_000); g.dismissed()
  assert.ok(!g.allows('GET', 11_100), 'nach dem Abbrechen nicht gleich wieder')
  assert.ok(g.allows('PUT', 90_000), 'Speichern fragt immer')
  g.touch(12_000)
  assert.ok(g.allows('GET', 12_100), 'neuer Klick fragt wieder')
})
