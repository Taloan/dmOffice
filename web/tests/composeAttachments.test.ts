import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINK_FROM, keepAttachments, linkedAtStart, storedAtStart, type StoredAttachment } from '../src/mail/composeAttachments.ts'

const small = { name: 'brief.pdf', size: 2000 }
const chosen = { name: 'fotos.zip', size: 5000 }
const big = { name: 'film.mp4', size: LINK_FROM }
const stored: StoredAttachment[] = [
  { path: 'Rechnungen/2026-12.pdf', name: '2026-12.pdf', size: 80_000, link: false },
  { path: 'Videos/urlaub.mp4', name: 'urlaub.mp4', size: 900_000, link: true },
  { path: 'dms:41', name: 'Vertrag.pdf', size: 120_000, link: false },
]

test('Der Stand des Schreibfensters nimmt Dateien aus Ablage, Galerie und Dokumenten mit, ein daraus geöffnetes Fenster hat sie wieder', () => {
  const state = keepAttachments([small], [], stored)
  assert.deepEqual(storedAtStart(state), stored)
  // samt der Wahl „als Link“ je Datei
  assert.deepEqual(storedAtStart(state).map(x => x.link), [false, true, false])
})

test('Die Wahl „als Link“ für hochzuladende Dateien bleibt im wieder geöffneten Fenster, wie sie war', () => {
  // Kleine Datei bewusst als Link, große bewusst als Anhang
  const state = keepAttachments([small, chosen, big], [chosen], stored)
  assert.deepEqual(linkedAtStart(state), [chosen])
})

test('Ohne mitgegebene Wahl gehen große Dateien von selbst als Link', () => {
  assert.deepEqual(linkedAtStart({ files: [small, big] }), [big])
  assert.deepEqual(linkedAtStart({}), [])
  assert.deepEqual(storedAtStart({}), [])
})

test('Als Link gilt nur, was noch angehängt ist', () => {
  assert.deepEqual(keepAttachments([small], [small, chosen], []).linked, [small])
  assert.deepEqual(linkedAtStart({ files: [small], linked: [chosen] }), [])
})
