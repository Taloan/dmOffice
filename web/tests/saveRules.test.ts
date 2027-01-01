import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asksFolder, fileNameOf, offersFolder, takesFiles } from '../src/files/saveRules.ts'

const s = (attachSaveFolder: string | null, attachSaveAsk = false) => ({ attachSaveFolder, attachSaveAsk })

test('Nach dem Ordner fragt dmOffice ohne Standardordner und mit aktivierter Rückfrage', () => {
  assert.equal(asksFolder(s(null), false), true)
  assert.equal(asksFolder(s('Post'), false), false)
  assert.equal(asksFolder(s('Post', true), false), true)
  assert.equal(asksFolder(s('tresor:/Post'), false), false)
})

test('Inhalte aus dem Tresor kommen nie ohne Rückfrage in einen Ordner außerhalb', () => {
  assert.equal(asksFolder(s('Post'), true), true)
  assert.equal(asksFolder(s('tresor:/Post'), true), false)
  assert.equal(asksFolder(s('tresor:/Post', true), true), true)
})

test('Zum Speichern erscheinen nur Ordner, in denen sich etwas speichern lässt', () => {
  for (const f of [{}, { canWrite: null }, { canWrite: true }, { canWrite: true, perms: ['read', 'create'] }]) {
    assert.equal(offersFolder(f), true)
    assert.equal(takesFiles(f), true)
  }
  for (const f of [{ locked: true, canWrite: false }, { canWrite: false }]) {
    assert.equal(offersFolder(f), false)
    assert.equal(takesFiles(f), false)
  }
  // Teamspeicher mit Regeln: hier nichts hinein, ein Unterordner kann es erlauben
  assert.equal(offersFolder({ canWrite: true, perms: ['read'] }), true)
  assert.equal(takesFiles({ canWrite: true, perms: ['read'] }), false)
})

test('Der Dateiname kommt aus der Antwort des Servers', () => {
  assert.equal(fileNameOf(`attachment; filename="=?utf-8?B?x?="; filename*=UTF-8''Gr%C3%BC%C3%9Fe%20%231.pdf`), 'Grüße #1.pdf')
  assert.equal(fileNameOf('attachment; filename="a \\"b\\".txt"'), 'a "b".txt')
  assert.equal(fileNameOf('attachment; filename=scan.jpg'), 'scan.jpg')
  assert.equal(fileNameOf(`attachment; filename=x.pdf; filename*=UTF-8''%E0%A4%A`), 'x.pdf')
  assert.equal(fileNameOf(null), 'download')
})
