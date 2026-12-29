import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lacksBin, replaceNote, stickyFor } from '../src/files/conflictSticky.ts'

test('Ersetzen für alle Dateien löscht in externen Ordnern keinen Ordner ohne eigene Rückfrage', () => {
  const file = { choice: 'replace', folderLoss: false } as const
  assert.equal(stickyFor(file, false, true), 'replace')
  assert.equal(stickyFor(file, true, true), null)
  // In der eigenen Ablage kommt Ersetztes in den Papierkorb
  assert.equal(stickyFor(file, true, false), 'replace')
})

test('Auf die Frage zum Ordner gewählt, gilt Ersetzen auch für weitere Ordner', () => {
  assert.equal(stickyFor({ choice: 'replace', folderLoss: true }, true, true), 'replace')
})

test('Beide behalten und Überspringen gelten für alles, ohne Antwort wird gefragt', () => {
  assert.equal(stickyFor({ choice: 'rename', folderLoss: false }, true, true), 'rename')
  assert.equal(stickyFor({ choice: 'skip', folderLoss: false }, true, true), 'skip')
  assert.equal(stickyFor(null, false, false), null)
})

test('Ohne Papierkorb sagt der Dialog endgültig, bei Ordnern den ganzen Ordner; hervorgehoben ist dann Beide behalten', () => {
  assert.deepEqual(replaceNote(false, false), { forGood: false, wholeFolder: false, keepBoth: false })
  assert.deepEqual(replaceNote(false, true), { forGood: true, wholeFolder: false, keepBoth: true })
  assert.deepEqual(replaceNote(true, true), { forGood: true, wholeFolder: true, keepBoth: true })
  assert.deepEqual(replaceNote(true, false), { forGood: false, wholeFolder: true, keepBoth: true })
})

test('Keinen Papierkorb haben Cryptomator-Tresore, der Tresor außerhalb von Sanctum und die Ablage ohne Papierkorb', () => {
  assert.equal(lacksBin('cmv:/Ordner/Tresor/Akten', true, true), true)
  assert.equal(lacksBin('tresor:/Akten', false, true), true)
  assert.equal(lacksBin('tresor:/Akten', true, false), false)
  assert.equal(lacksBin('Akten', false, true), false)
  assert.equal(lacksBin('Akten', false, false), true)
})
