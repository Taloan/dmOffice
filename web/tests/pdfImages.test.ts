// [feature:pdfconvert]
// PDF-Editor: PDF aus Bildern. Seitengröße, Lage, PNG ohne Umrechnen, Fehler je Bild.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { pageBytes, streamBytes } from '../src/pdf/content.ts'
import { type ImagesOptions, imagesToPdf, type ImageSource, nameOk, pdfNamed, placeImage } from '../src/pdf/imagesPdf.ts'
import { mm } from '../src/pdf/pages2.ts'

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0 })
const chunk = (id: string, d: Uint8Array) => { const b = Buffer.concat([Buffer.alloc(4), Buffer.from(id, 'latin1'), d, Buffer.alloc(4)]); b.writeUInt32BE(d.length); let c = 0xffffffff; for (const x of b.subarray(4, -4)) c = crcTable[(c ^ x) & 255] ^ c >>> 8; b.writeUInt32BE(~c >>> 0, b.length - 4); return b }
function png(w: number, h: number, type: number, px: (x: number, y: number) => number[], extra: Buffer[] = [], lace = 0): ImageSource {
  const n = { 0: 1, 2: 3, 3: 1, 6: 4 }[type]!, rows = Buffer.alloc(h * (w * n + 1)), head = Buffer.alloc(13)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set(px(x, y), y * (w * n + 1) + 1 + x * n)
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, type, 0, 0, lace], 8)
  return { mime: 'image/png', w, h, bytes: new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])) }
}
const jpeg = (w: number, h: number): ImageSource => ({ mime: 'image/jpeg', w, h, bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xda, 0, 2, 9, 0xff, 0xd9]) })
const A4 = { size: 'a4', orientation: 'auto', margin: 10 } as ImagesOptions
const near = (a: number[], b: number[]) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 0.01, `${a} ≠ ${b}`))

test('Lage: Blatt nach Seitenverhältnis, eingepasst und mittig; Seite in Bildgröße', () => {
  const p = placeImage(4000, 3000, A4)
  near([p.w, p.h], [mm(297), mm(210)]); near([p.ih, p.y], [mm(190), mm(10)]); near([p.x * 2 + p.iw, p.iw / p.ih], [p.w, 4 / 3])
  assert.ok(placeImage(4000, 3000, { ...A4, orientation: 'portrait' }).w < 600); assert.ok(placeImage(10, 30, { ...A4, orientation: 'landscape' }).w > 800)
  const i = placeImage(300, 600, { size: 'image', orientation: 'auto', margin: 25.4, dpi: 150 })
  near([i.w, i.h, i.x, i.y], [144 + 144, 288 + 144, 72, 72])
  // Grenzen: Rand größer als das Blatt, riesiges und winziges Bild
  const m = placeImage(100, 100, { ...A4, margin: 500 }); assert.ok(m.iw > 0 && m.x + m.iw < m.w)
  assert.ok(placeImage(60000, 100, { size: 'image', orientation: 'auto', margin: 0, dpi: 72 }).w <= 14400); assert.equal(placeImage(1, 1, { size: 'image', orientation: 'auto', margin: 0, dpi: 600 }).w, 3)
})
test('Je Bild eine Seite; PNG bleibt verdichtet, wie es ist, und pdf.js liest die richtigen Bildpunkte', async () => {
  const px = (x: number, y: number) => [x * 20, y * 20, 7], idx = [chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0]))], steps: number[] = []
  const out = await imagesToPdf([jpeg(40, 20), png(8, 6, 2, px), png(8, 6, 3, x => [x & 1], idx), png(8, 6, 0, x => [x]), png(8, 6, 6, () => [9, 8, 7, 128])], { ...A4, onProgress: n => steps.push(n) })
  assert.deepEqual(steps, [1, 2, 3, 4, 5])
  const doc = await PDFDocument.load(out)
  assert.equal(doc.getPageCount(), 5)
  const ims = doc.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image') && String(o.dict.get(PDFName.of('Filter'))) === '/FlateDecode')
  assert.deepEqual([...streamBytes(ims[0])].slice(-3), px(7, 5)); assert.equal(ims.length, 5) // vier PNG, eine weiche Maske
  assert.match(Buffer.from(pageBytes(doc.getPage(1))).toString(), /^q [\d.]+ 0 0 [\d.]+ [\d.]+ [\d.]+ cm \/Im Do Q/)
  const task = getDocument({ data: out.slice(), verbosity: 0 }), d = await task.promise
  for (let i = 2; i <= 5; i++) {
    const p = await d.getPage(i), l = await p.getOperatorList(), at = l.fnArray.findIndex(f => f === OPS.paintImageXObject)
    assert.ok(at >= 0, `Seite ${i}`)
  }
  await task.destroy()
})
test('Verschachteltes PNG geht über pdf-lib; Fehler nennen das Bild; nichts, unbekannte Größe und Abbruch', async () => {
  const bad = { ...png(4, 4, 2, () => [1, 2, 3]), bytes: new Uint8Array(50) }
  await assert.rejects(imagesToPdf([jpeg(4, 4), bad], A4), { code: 'image', index: 1 })
  await assert.rejects(imagesToPdf([], A4), { code: 'empty' }); await assert.rejects(imagesToPdf([jpeg(4, 4)], { ...A4, size: 'x' }), { code: 'size' })
  await assert.rejects(imagesToPdf([jpeg(4, 4)], { ...A4, signal: AbortSignal.abort() }), { name: 'AbortError' })
  const keyed = await imagesToPdf([png(4, 4, 2, () => [1, 2, 3], [chunk('tRNS', Buffer.from([0, 1, 0, 2, 0, 3]))])], A4)
  assert.equal((await PDFDocument.load(keyed)).getPageCount(), 1)
})

test('Name der neuen PDF: geprüft und mit genau einer Endung', () => {
  for (const ok of ['Urlaub', ' Urlaub 2026 ', 'a.b', 'Bilder.pdf', '.pdf']) assert.equal(nameOk(ok), true, ok)
  for (const bad of ['', '   ', 'a/b', 'a\\b', '.', '..', 'x'.repeat(201)]) assert.equal(nameOk(bad), false, bad)
  assert.equal(pdfNamed(' Urlaub '), 'Urlaub.pdf')
  assert.equal(pdfNamed('Urlaub.pdf'), 'Urlaub.pdf')
  assert.equal(pdfNamed('Urlaub.PDF'), 'Urlaub.pdf')
  assert.equal(pdfNamed('Scan.2026'), 'Scan.2026.pdf')
})
// [/feature:pdfconvert]
