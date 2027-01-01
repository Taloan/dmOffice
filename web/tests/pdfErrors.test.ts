// [feature:pdfedit]
// PDF-Editor: beschädigte Dateien erkennen (errors.ts) und Tastenkürzel im Eingabefeld (model.ts)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { brokenPdf } from '../src/pdf/errors.ts'
import { editorKey } from '../src/pdf/model.ts'
import { pageCountOf } from '../src/pdf/write.ts'

const caught = async (fn: () => Promise<unknown>) => { try { await fn() } catch (e) { return e } throw new Error('Kein Fehler') }
const text = (s: string) => new TextEncoder().encode(s)

test('Defekte Dateien werden erkannt, gleich ob pdf-lib oder pdf.js sie öffnet', async () => {
  const good = await PDFDocument.create(); good.addPage()
  const cut = (await good.save()).slice(40, 200)
  for (const b of [text(''), text('Das ist keine PDF, nur Text.'), cut]) {
    const a = await caught(() => PDFDocument.load(b.slice()))
    assert.equal(brokenPdf(a), true, `pdf-lib: ${(a as Error).message}`)
    const c = await caught(() => getDocument({ data: b.slice(), verbosity: 0 }).promise)
    assert.equal(brokenPdf(c), true, `pdf.js: ${(c as Error).name}`)
  }
})

test('Dateien mit PDF-Kopf, aber ohne Katalog oder Seiten gelten als defekt', async () => {
  const file = (body: string) => text('%PDF-1.7\n' + body + '\n%%EOF\n')
  for (const b of [file('nur Text, sonst nichts'), file('1 0 obj\n<</A 1>>\nendobj\ntrailer\n<</Root 9 0 R>>'), file('1 0 obj\n<</Type/Catalog>>\nendobj\ntrailer\n<</Root 1 0 R>>')]) {
    const e = await caught(() => pageCountOf(b))
    assert.equal(brokenPdf(e), true, (e as Error).message)
  }
})

test('Andere Fehler behalten ihre Meldung', () => {
  assert.equal(brokenPdf(new Error('margin')), false)
  assert.equal(brokenPdf(Object.assign(new Error('No password given'), { name: 'PasswordException' })), false)
  assert.equal(brokenPdf(new TypeError('Failed to fetch')), false)
  assert.equal(brokenPdf(null), false)
})

test('Strg+S, Strg+F und Strg+P gelten auch im Notizfeld, Texttasten nicht', () => {
  const k = (key: string, m: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = { ctrlKey: true }) => editorKey({ key, ctrlKey: false, metaKey: false, altKey: false, ...m })
  assert.deepEqual(['s', 'S', 'f', 'p'].map(x => k(x)), [true, true, true, true])
  assert.equal(k('s', { metaKey: true }), true)
  assert.deepEqual([k('z'), k('a'), k('Delete', {}), k('s', {}), k('s', { ctrlKey: true, altKey: true })], [false, false, false, false, false])
})
// [/feature:pdfedit]
