// Entwurf wieder öffnen: Anhänge und eingebettete Bilder kommen vollständig ins Schreibfenster (src/mail/draftOpen.ts)
import assert from 'node:assert/strict'
import test from 'node:test'
import { draftContent, partImages } from '../src/mail/draftOpen.ts'

const img = '/api/mail/a1/part?folder=Drafts&amp;uid=5&amp;index=2'
const att = (index: number, name: string, mime: string) => ({ index, name, mime, size: 3, inline: false })
const blobs: Record<string, Blob> = {
  'att:0': new Blob(['eins'], { type: 'application/octet-stream' }),
  'att:1000': new Blob(['mail']),
  '/api/mail/a1/part?folder=Drafts&uid=5&index=2': new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
}
const get = async (url: string) => { const b = blobs[url]; if (!b) throw new Error('fehlt ' + url); return b }

test('Anhänge werden Dateien, eingebettete Bilder stehen im Text', async () => {
  const c = await draftContent({
    html: `<p>Hallo</p><img alt="a" src="${img}"><img src="${img}"><img src="https://example.org/x.png">`,
    attachments: [att(0, 'eins.txt', 'text/plain'), att(1000, 'Betreff.eml', 'message/rfc822')],
    draftLinks: { paths: [{ path: 'Ordner/groß.zip', name: 'groß.zip', size: 9 }], uploads: ['eins.txt'] },
  }, i => 'att:' + i, get)
  assert.deepEqual(c.files!.map(f => [f.name, f.type]), [['eins.txt', 'text/plain'], ['Betreff.eml', 'message/rfc822']])
  assert.equal(await c.files![0].text(), 'eins')
  assert.equal(c.html, '<p>Hallo</p><img alt="a" src="data:image/png;base64,AQID"><img src="data:image/png;base64,AQID"><img src="https://example.org/x.png">')
  assert.deepEqual(c.linked, [c.files![0]])
  assert.deepEqual(c.stored, [{ path: 'Ordner/groß.zip', name: 'groß.zip', size: 9, link: true }])
})

test('Fehlt ein Anhang, öffnet der Entwurf nicht', async () => {
  await assert.rejects(draftContent({ html: '', attachments: [att(7, 'x', '')] }, i => 'att:' + i, get), /fehlt/)
})

test('Nur Bilder aus Mails auf diesem Server', () => {
  assert.deepEqual(partImages(`<img src="cid:x"><img src="/api/files/thumb?x=1"><img src="${img}">`), [img])
})
