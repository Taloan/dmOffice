// [feature:pdfconvert]
// PDF aus Bildern: Stammt ein Bild aus dem Tresor, geht die neue PDF nur in einen verschlüsselten Ordner. Die Regel (src/tresor/paths.ts)
// und die speichernde Stelle (src/pdf/io.ts); der Server ist nachgebildet und zählt, was bei ihm ankommt.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import { inCmvRoot, isEncrypted, SealedTargetError, sealedSources, targetAllowed, vaultLocked } from '../src/tresor/paths.ts'

/** Was beim Server ankommt: Adresse und Name der Datei */
let sent: { url: string; name: string; size: number }[]
;(globalThis as any).__pdfSealed = {
  form: async (url: string, form: FormData) => {
    const file = form.get('file') as File
    sent.push({ url, name: file.name, size: file.size })
    return { files: [{ path: `${new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('path')}/${file.name}` }] }
  },
}
const fakeApi = `const x = globalThis.__pdfSealed
export class ApiError extends Error { constructor(m, status, data) { super(m); this.status = status; this.data = data } }
export const q = p => Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v))).join('&')
export const api = { form: (url, form) => x.form(url, form), get: async () => ({ item: { etag: 'e' } }), blob: async () => new Blob([]) }`
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '../api' && /\/pdf\/io\.ts$/.test(ctx.parentURL ?? '')) return { url: 'data:text/javascript,' + encodeURIComponent(fakeApi), shortCircuit: true }
    return next(spec, ctx)
  },
})
const { ablageIO, writeNew } = await import('../src/pdf/io.ts')
const { sealedIO } = await import('../src/pdf/sealed.ts')

const DATA = new Uint8Array([37, 80, 68, 70]), PDF = 'application/pdf'
const query = (i = 0) => new URLSearchParams(sent[i].url.slice(sent[i].url.indexOf('?') + 1))
beforeEach(() => { sent = [] })

test('Regel: Nur Verschlüsseltes zählt als Tresor, ähnliche Namen nicht', () => {
  for (const p of ['tresor:', 'tresor:/a', 'tresor:/a/x.jpg', 'cmv:/Ordner/Tresor', 'cmv:/Ordner/Tresor/x.png']) assert.equal(isEncrypted(p), true, p)
  for (const p of ['', 'Ordner', 'tresor/x', 'Tresor:/x', 'TRESOR:/x', ' tresor:/x', 'a/tresor:/x', 'cmv', 'Cmv:/x', 'x:cmv:/y', null, undefined]) assert.equal(isEncrypted(p), false, String(p))
  assert.equal(sealedSources(['a/1.jpg', undefined, null]), false)
  assert.equal(sealedSources([]), false)
  assert.equal(sealedSources(undefined), false)
  assert.equal(sealedSources(['a/1.jpg', 'cmv:/v/2.jpg']), true)
})

test('Regel: Ohne Bild aus dem Tresor ist jedes Ziel erlaubt', () => {
  for (const dir of ['', 'Ordner', 'Ordner/Unter', 'tresor:', 'tresor:/b', 'cmv:/v'])
    for (const from of [[], ['a/1.jpg'], ['a/1.jpg', undefined], [undefined], undefined, null]) assert.equal(targetAllowed(from, dir), true, `${from} → ${dir}`)
})

test('Regel: Mit einem Bild aus dem Tresor ist nur ein verschlüsselter Ordner erlaubt, auch bei gemischter Auswahl', () => {
  const lists = [['tresor:/a/x.jpg'], ['cmv:/v/x.jpg'], ['a/1.jpg', 'tresor:/a/x.jpg', undefined], [undefined, 'cmv:/v/x.jpg', 'b/2.png'], ['tresor:/a/x.jpg', 'cmv:/v/y.jpg']]
  for (const from of lists) {
    for (const dir of ['', 'Ordner', 'tresor/b', 'Tresor:/b', 'Mit mir geteilt/Anna', null, undefined]) assert.equal(targetAllowed(from, dir), false, `${from} → ${dir}`)
    // Jeder verschlüsselte Ordner gilt, nicht nur der Tresor der Quelle
    for (const dir of ['tresor:', 'tresor:/', 'tresor:/b', 'cmv:/v', 'cmv:/v/Unter']) assert.equal(targetAllowed(from, dir), true, `${from} → ${dir}`)
  }
})

test('Sperren: Zu einem eigenen Tresor zählt nur, was in ihm liegt', () => {
  // „Tresor sperren“ (Menüband und Kontextmenü) schließt Dialog und Meldung nur für diesen Tresor
  const inside = inCmvRoot('Ordner/Tresor')
  for (const p of ['cmv:/Ordner/Tresor', 'cmv:/Ordner/Tresor/x.jpg', 'cmv:/Ordner/Tresor/Unter/y.png']) assert.equal(inside(p), true, p)
  for (const p of ['cmv:/Ordner/Tresor2', 'cmv:/Ordner/Tresor2/x.jpg', 'cmv:/Ordner', 'cmv:/Ordner/Anders/x.jpg', 'Ordner/Tresor/x.jpg', 'tresor:/Ordner/Tresor/x.jpg', 'cmv:Ordner/Tresor', '', null, undefined]) assert.equal(inside(p), false, String(p))
  // Tresor in einem externen Ordner: Wurzel „x:Kennung/Pfad“
  const ext = inCmvRoot('x:m1/Bilder/Tresor')
  assert.equal(ext('cmv:/x:m1/Bilder/Tresor/a.jpg'), true)
  assert.equal(ext('cmv:/x:m10/Bilder/Tresor/a.jpg'), false)
  assert.equal(ext('cmv:/Bilder/Tresor/a.jpg'), false)
})

test('Sperren: Nur 423 mit locked „vault“ gilt als vom Server gesperrter eigener Tresor', () => {
  assert.equal(vaultLocked({ status: 423, data: { locked: 'vault' } }), true)
  for (const e of [{ status: 423, data: { locked: 'tresor' } }, { status: 423, data: null }, { status: 423 }, { status: 403, data: { locked: 'vault' } }, { status: 403, data: { code: 'sealed_target' } }, new Error('x'), new SealedTargetError(), null, undefined, 'vault'])
    assert.equal(vaultLocked(e), false, JSON.stringify(e))
})

test('Speichern: Ein Ziel außerhalb des Tresors wird abgelehnt, bevor etwas hochgeladen wird', async () => {
  await assert.rejects(writeNew('Ordner', 'x.pdf', DATA, PDF, ['tresor:/a/1.jpg']), SealedTargetError)
  await assert.rejects(writeNew('', 'x.pdf', DATA, PDF, ['a/0.jpg', undefined, 'cmv:/v/1.jpg']), SealedTargetError)
  await assert.rejects(ablageIO('tresor:/a/d.pdf').pdfAt!('Ordner', 'x.pdf', DATA, ['tresor:/a/1.jpg']), SealedTargetError)
  // Auch mit PDF-Passwort (sealedIO) bleibt die Herkunft erhalten
  await assert.rejects(sealedIO(ablageIO('tresor:/a/d.pdf'), async d => d).pdfAt!('Ordner', 'x.pdf', DATA, ['tresor:/a/1.jpg']), SealedTargetError)
  assert.deepEqual(sent, [])
})

test('Speichern: In einen verschlüsselten Ordner geht genau ein Upload, mit der Angabe für den Server', async () => {
  assert.equal(await writeNew('tresor:/a', 'x.pdf', DATA, PDF, ['tresor:/a/1.jpg']), 'x.pdf')
  assert.equal(sent.length, 1)
  assert.deepEqual([query().get('path'), query().get('conflict'), query().get('sealed'), sent[0].name, sent[0].size], ['tresor:/a', 'rename', '1', 'x.pdf', DATA.length])
  // Anderer Tresor als die Quelle
  assert.equal(await ablageIO('tresor:/a/d.pdf').pdfAt!('cmv:/v/Unter', 'y.pdf', DATA, ['b/0.jpg', 'tresor:/a/1.jpg']), 'y.pdf')
  assert.equal(sent.length, 2)
  assert.deepEqual([query(1).get('path'), query(1).get('sealed')], ['cmv:/v/Unter', '1'])
})

test('Speichern: Ohne Herkunft oder ohne Bild aus dem Tresor bleibt alles wie bisher', async () => {
  assert.equal(await writeNew('Ordner', 'a.pdf', DATA, PDF), 'a.pdf')
  assert.equal(await writeNew('Ordner', 'b.pdf', DATA, PDF, ['Ordner/1.jpg', undefined]), 'b.pdf')
  assert.equal(await writeNew('tresor:/a', 'c.pdf', DATA, PDF), 'c.pdf')
  assert.equal(await ablageIO('Ordner/d.pdf').pdfAt!('Anders', 'd.pdf', DATA), 'd.pdf')
  assert.equal(await ablageIO('Ordner/d.pdf').beside('Kopie', DATA), 'd (Kopie).pdf')
  assert.equal(await ablageIO('Ordner/d.pdf').file!('e.zip', DATA, 'application/zip'), 'e.zip')
  assert.deepEqual(sent.map((_, i) => [query(i).get('path'), query(i).has('sealed')]), [['Ordner', false], ['Ordner', false], ['tresor:/a', false], ['Anders', false], ['Ordner', false], ['Ordner', false]])
})
// [/feature:pdfconvert]
