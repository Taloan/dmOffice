// [feature:pdfconvert]
// PDF-Editor und Tresor (src/pdf/io.ts): Für eine PDF in einem verschlüsselten Bereich gibt es keine Texterkennung am Server, und jeder
// Schreibweg nennt die PDF als Herkunft. Der Server ist nachgebildet und zählt, was bei ihm ankommt.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import { SealedTargetError } from '../src/tresor/paths.ts'

let sent: { url: string; name: string; type: string }[]
;(globalThis as any).__pdfVaultIO = {
  form: async (url: string, form: FormData) => {
    const file = form.get('file') as File
    sent.push({ url, name: file.name, type: file.type })
    return { files: [{ path: `${new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('path')}/${file.name}` }] }
  },
}
const fakeApi = `const x = globalThis.__pdfVaultIO
export class ApiError extends Error { constructor(m, status, data) { super(m); this.status = status; this.data = data } }
export const q = p => Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v))).join('&')
export const api = { form: (url, form) => x.form(url, form), get: async () => ({ item: { etag: 'e' } }), blob: async () => new Blob([]) }`
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '../api' && /\/pdf\/io\.ts$/.test(ctx.parentURL ?? '')) return { url: 'data:text/javascript,' + encodeURIComponent(fakeApi), shortCircuit: true }
    return next(spec, ctx)
  },
})
const { ablageIO, writeBeside, writeFile, writeNew } = await import('../src/pdf/io.ts')
const { sealedIO } = await import('../src/pdf/sealed.ts')

const DATA = new Uint8Array([37, 80, 68, 70])
const query = (i = 0) => new URLSearchParams(sent[i].url.slice(sent[i].url.indexOf('?') + 1))
const VAULT = ['tresor:/d.pdf', 'tresor:/a/d.pdf', 'cmv:/Ordner/Tresor/d.pdf', 'cmv:/x:m1/Bilder/Tresor/Unter/d.pdf']
const OPEN = ['d.pdf', 'Ordner/d.pdf', 'tresor/d.pdf', 'Tresor:/d.pdf', 'Ordner/tresor:/d.pdf', 'cmv/d.pdf', 'Mit mir geteilt/Anna/d.pdf']
const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))
beforeEach(() => { sent = [] })

test('Texterkennung: Für eine PDF im Tresor aus, sonst an; „stored“ bleibt für beide gesetzt', () => {
  for (const p of VAULT) { const io = ablageIO(p); assert.equal(io.ocr, false, p); assert.equal(io.stored, true, p) }
  for (const p of OPEN) { const io = ablageIO(p); assert.equal(io.ocr, true, p); assert.equal(io.stored, true, p) }
})

test('Texterkennung: Mit PDF-Passwort (sealedIO) gilt dieselbe Angabe', () => {
  assert.equal(sealedIO(ablageIO('tresor:/a/d.pdf'), async d => d).ocr, false)
  assert.equal(sealedIO(ablageIO('cmv:/v/d.pdf'), async d => d).ocr, false)
  assert.equal(sealedIO(ablageIO('Ordner/d.pdf'), async d => d).ocr, true)
})

test('Schreiben im Tresor: Speichern, Kopie daneben und Datei daneben nennen die PDF als Herkunft; der Ordner der PDF bleibt erlaubt', async () => {
  for (const p of VAULT) {
    sent = []
    const io = ablageIO(p), dir = dirOf(p)
    assert.equal(await io.write(DATA, 'e'), 'e')
    assert.equal(await io.beside('Kopie', DATA), 'd (Kopie).pdf')
    assert.equal(await io.file!('Seiten.zip', DATA, 'application/zip'), 'Seiten.zip')
    assert.deepEqual(sent.map((s, i) => [query(i).get('path'), query(i).get('conflict'), query(i).get('sealed'), s.name, s.type]), [
      [dir, 'replace', '1', 'd.pdf', 'application/pdf'],
      [dir, 'rename', '1', 'd (Kopie).pdf', 'application/pdf'],
      [dir, 'rename', '1', 'Seiten.zip', 'application/zip'],
    ], p)
  }
})

test('Schreiben im Tresor: Auch mit PDF-Passwort (sealedIO) und über writeFile/writeBeside direkt', async () => {
  const io = sealedIO(ablageIO('tresor:/a/d.pdf'), async d => d)
  await io.write(DATA, null)
  await io.beside('geschwärzt', DATA)
  await writeFile('cmv:/v/d.pdf', DATA)
  assert.equal(await writeBeside('cmv:/v/d.PDF', 'Teil 1', DATA), 'd (Teil 1).pdf')
  assert.deepEqual(sent.map((_, i) => [query(i).get('path'), query(i).get('sealed')]), [['tresor:/a', '1'], ['tresor:/a', '1'], ['cmv:/v', '1'], ['cmv:/v', '1']])
})

test('Schreiben außerhalb des Tresors: unverändert, ohne Angabe für den Server', async () => {
  for (const p of OPEN) {
    sent = []
    const io = ablageIO(p), dir = dirOf(p)
    await io.write(DATA, 'e')
    await io.beside('Kopie', DATA)
    await io.file!('Seiten.zip', DATA, 'application/zip')
    // Ohne Ordner (oberste Ebene) fehlt die Angabe path in der Adresse
    assert.deepEqual(sent.map((s, i) => [query(i).get('path') ?? '', query(i).get('conflict'), query(i).has('sealed'), s.name]), [
      [dir, 'replace', false, 'd.pdf'], [dir, 'rename', false, 'd (Kopie).pdf'], [dir, 'rename', false, 'Seiten.zip'],
    ], p)
  }
})

test('Schreiben: Geänderte Datei wird weiter mit 409 gemeldet, bevor etwas hochgeladen wird', async () => {
  await assert.rejects(ablageIO('tresor:/a/d.pdf').write(DATA, 'alt'), (e: any) => e.status === 409)
  assert.deepEqual(sent, [])
})

test('Herkunft aus dem Tresor und Ziel außerhalb: weiter abgelehnt, nichts wird hochgeladen', async () => {
  await assert.rejects(writeNew('Ordner', 'x.zip', DATA, 'application/zip', ['tresor:/a/d.pdf']), SealedTargetError)
  await assert.rejects(ablageIO('cmv:/v/d.pdf').pdfAt!('', 'x.pdf', DATA, ['cmv:/v/d.pdf']), SealedTargetError)
  assert.deepEqual(sent, [])
})
// [/feature:pdfconvert]
