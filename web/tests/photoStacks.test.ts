// Fotostapel (JPG und RAW) in Dateien und Galerie: Umbenennen, Ausschneiden, Chat, Rückgängig nach Ersetzen
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stackRename } from '../src/files/stackRename.ts'

const file = (path: string) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) })
const view = readFileSync(new URL('../src/files/FilesView.tsx', import.meta.url), 'utf8')

test('Umbenennen eines Stapels: gleicher Stamm, jede Datei behält ihre Endung', () => {
  const i = { ...file('Fotos/IMG_1.jpg'), stack: [file('Fotos/IMG_1.CR3'), { ...file('Handy/IMG_1.jpg'), dupe: true }] }
  assert.deepEqual(stackRename(i, 'Hafen 1.5.jpg'), [{ from: 'Fotos/IMG_1.jpg', to: 'Fotos/Hafen 1.5.jpg' }, { from: 'Fotos/IMG_1.CR3', to: 'Fotos/Hafen 1.5.CR3' }])
  assert.deepEqual(stackRename(i, 'Hafen'), [{ from: 'Fotos/IMG_1.jpg', to: 'Fotos/Hafen' }, { from: 'Fotos/IMG_1.CR3', to: 'Fotos/Hafen.CR3' }])
  // Nur die Endung geändert: das RAW heißt schon richtig
  assert.deepEqual(stackRename(i, 'IMG_1.jpeg'), [{ from: 'Fotos/IMG_1.jpg', to: 'Fotos/IMG_1.jpeg' }])
})

test('Einzelne Dateien und Ordner bekommen genau den eingegebenen Namen', () => {
  assert.deepEqual(stackRename(file('a.txt'), 'b.md'), [{ from: 'a.txt', to: 'b.md' }])
  assert.deepEqual(stackRename(file('x/Ordner 1.2'), 'Ordner 1.3'), [{ from: 'x/Ordner 1.2', to: 'x/Ordner 1.3' }])
})

test('Ausschneiden und Kopieren nimmt den ganzen Stapel, Übertragen jede Datei einmal', () => {
  assert.match(view, /setClip\(\{ mount: null, paths: unstack\(list\)/)
  assert.match(view, /const paths = \[\.\.\.new Set\(picked\.flatMap/)
})

test('„Im Chat …“ schickt aus einem Stapel das JPG, im Menü wie im Untermenü', () => {
  const rows = view.split('\n').filter(l => l.includes("{t('Im Chat …')}</MenuItem>") && l.includes('list.every('))
  assert.ok(rows.length >= 2)
  for (const l of rows) {
    assert.match(l, /list\.every\(i => stackJpg\(i\)\.fileId\)/)
    if (l.includes('sendToChat(')) assert.match(l, /list\.map\(stackJpg\)/)
  }
})

test('Rückgängig nach „Ersetzen“ holt die ersetzte Datei zurück, nachdem ihr Platz frei ist', () => {
  const undo = view.match(/const gone = copy \? \[\][\s\S]*?\/\/ \[feature:ribbonfolder\]/)![0]
  assert.ok(undo.indexOf("'/api/files/trash/restore'") > undo.indexOf("'/api/files/delete'"))
  assert.match(view, /replaced: r\.replaced, lost: mode === 'replace' && !r\.replaced/)
})
