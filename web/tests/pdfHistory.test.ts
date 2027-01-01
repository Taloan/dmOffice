// [feature:pdfedit]
// PDF-Editor: eine Reihe für Rückgängig und Wiederholen (history.ts)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History, sameFile } from '../src/pdf/history.ts'

interface S { base: Uint8Array; others: Uint8Array[]; v: string }
const file = (n = 10) => new Uint8Array(n)
const on = (base: Uint8Array, v: string, others: Uint8Array[] = []): S => ({ base, others, v })
/** Läuft bis zum Ende der Reihe und nennt die Stände */
const walk = (h: History<S>, now: S, back: boolean) => { const out: string[] = []; for (;;) { const to = h.step(back, now); if (!to) return { out, now }; out.push(to.v); now = to } }

test('Rückgängig nimmt Anmerkung, Inhalt und Lesezeichen in der Reihenfolge zurück, in der sie entstanden', () => {
  const h = new History<S>(), a = file(), b = file()
  h.push(on(a, 'leer')); h.push(on(a, 'Notiz')); h.push(on(b, 'eingebettet'))
  const r = walk(h, on(b, 'eingebettet + Lesezeichen'), true)
  assert.deepEqual(r.out, ['eingebettet', 'Notiz', 'leer'])
  assert.deepEqual(walk(h, r.now, false).out, ['Notiz', 'eingebettet', 'eingebettet + Lesezeichen'])
})

test('Nach dem Speichern geht Rückgängig genau einen Schritt zurück und öffnet dafür die frühere Datei', () => {
  const h = new History<S>(), a = file(), saved = file()
  h.push(on(a, 'leer')); h.push(on(a, 'eine Notiz'))
  // Speichern ersetzt den Stand „zwei Notizen“ durch die geschriebene Datei, ohne einen Schritt anzulegen
  const now = on(saved, 'gespeichert'), to = h.peek(true)!
  assert.equal(to.v, 'eine Notiz')
  assert.equal(sameFile(now, to), false)
  assert.equal(h.step(true, now), to)
  assert.equal(h.peek(false)!.v, 'gespeichert')
  assert.equal(sameFile(to, h.peek(true)!), true)
})

test('Eine neue Änderung verwirft das Wiederholen', () => {
  const h = new History<S>(), a = file()
  h.push(on(a, '1')); h.step(true, on(a, '2')); h.push(on(a, '1'))
  assert.equal(h.peek(false), undefined)
})

test('Eingefügte PDFs: Es reicht, was schon geöffnet ist', () => {
  const a = file(), x = file(), y = file()
  assert.equal(sameFile(on(a, '', [x]), on(a, '')), true)
  assert.equal(sameFile(on(a, ''), on(a, '', [x])), false)
  assert.equal(sameFile(on(a, '', [y]), on(a, '', [x])), false)
})

test('Die Reihe ist begrenzt: nach Schritten und nach dem Speicher für frühere Dateien', () => {
  const h = new History<S>(3, 100), a = file()
  for (let i = 0; i < 5; i++) h.push(on(a, String(i)))
  assert.deepEqual(h.past.map(s => s.v), ['2', '3', '4'])
  const g = new History<S>(200, 100)
  for (let i = 0; i < 5; i++) g.push(on(file(40), String(i)))
  assert.deepEqual(g.past.map(s => s.v), ['3', '4'])
  g.push(on(file(500), 'groß'))
  assert.deepEqual(g.past.map(s => s.v), ['groß'])
})

test('Später gelesene Lesezeichen gelten für alle Stände derselben Datei', () => {
  const h = new History<S>(), a = file(), b = file()
  h.push(on(a, 'x')); h.push(on(b, 'y'))
  h.patch(b, s => ({ ...s, v: s.v + '!' }))
  assert.deepEqual(h.past.map(s => s.v), ['x', 'y!'])
})
// [/feature:pdfedit]
