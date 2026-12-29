// Notizen im Tresor und im offenen Bereich haben dieselben Nummern. Jede Anfrage zu einer Notiz muss deshalb an den Bereich
// gehen, aus dem die Notiz stammt - auch wenn die Ansicht inzwischen einen anderen zeigt (web/src/notes/NotesView.tsx).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const src = readFileSync(new URL('../src/notes/NotesView.tsx', import.meta.url), 'utf8')
const from = src.indexOf('\nfunction NoteEditor(')
const editor = src.slice(from, src.indexOf('\nfunction ', from + 1))

test('Der Editor einer Notiz kennt nur die Adresse, mit der er geöffnet wurde, nicht die der gerade gezeigten Ansicht', () => {
  assert.ok(from > 0 && editor.length > 1000)
  assert.match(editor, /\bbase: string\b/)
  const lines = editor.split('\n').filter(l => /\bNB\b/.test(l))
  assert.deepEqual(lines, [])
})

test('Wechselt der Bereich, entsteht ein neuer Editor: der bisherige speichert seinen Text noch unter seiner Adresse', () => {
  assert.match(src, /<NoteEditor key=\{`\$\{NB\}[^`]*`\} base=\{NB\} /)
})

test('Befehle für mehrere Notizen und nach einer Rückfrage bleiben in dem Bereich, in dem sie begonnen wurden', () => {
  const view = src.slice(src.indexOf('export default function NotesView('), from)
  // Die Adresse der Ansicht steht in keiner Schleife und nirgends hinter einem Warten in derselben Zeile
  const late = view.split('\n').filter(l => /\bfor \(.*\bNB\b/.test(l) || /\bawait ask(Confirm|Text)\b.*\bNB\b/.test(l))
  assert.deepEqual(late, [])
  for (const name of ['metaMany', 'actionMany', 'destroyMany', 'newFolder', 'renameFolder']) {
    const at = view.indexOf(`const ${name} = async (`)
    assert.ok(at > 0, name)
    const body = view.slice(at, view.indexOf('\n  }', at))
    assert.match(body, /\n    const base = NB\n/, name)
    assert.equal(body.split('const base = NB')[1].match(/\bNB\b/), null, name)
  }
})

test('Wechselt oder wandert die Datenbank hinter einer Adresse, ist vorher aller Text dafür beim Server', () => {
  const view = src.slice(src.indexOf('export default function NotesView('), from)
  for (const name of ['switchDb', 'toTresor', 'fromTresor']) {
    const at = view.indexOf(`const ${name} = async (`)
    assert.ok(at > 0, name)
    const body = view.slice(at, view.indexOf('\n  }', at))
    const guard = body.indexOf('if (!await settled('), post = body.indexOf('await api.post(')
    assert.ok(guard > 0 && guard < post, name)
  }
})
