// [feature:pdfconvert]
// PDF-Editor: Verkleinern. Bilder nach ihrer größten gezeichneten Fläche, Farbräume, Masken, Bericht, Abbruch.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { getNum, streamBytes } from '../src/pdf/content.ts'
import { type Pixels } from '../src/pdf/redact.ts'
import { downscale, type ShrinkEnv, type ShrinkOptions, shrinkPdf } from '../src/pdf/shrink.ts'
import { isSigned } from '../src/pdf/model.ts'

type Obj = string | [string, Uint8Array | string]
/** Datei aus rohen Objekten (Nummer → Text oder [Wörterbuch, Strom]) */
function raw(objs: Record<number, Obj>): Uint8Array {
  const parts = [Buffer.from('%PDF-1.7\n')], at: Record<number, number> = {}, max = Math.max(...Object.keys(objs).map(Number))
  let len = parts[0].length
  const put = (b: Buffer) => { parts.push(b); len += b.length }
  for (const [n, o] of Object.entries(objs)) {
    at[+n] = len
    if (typeof o === 'string') { put(Buffer.from(`${n} 0 obj\n${o}\nendobj\n`, 'latin1')); continue }
    const data = Buffer.from(o[1] as string, 'latin1')
    put(Buffer.from(`${n} 0 obj\n<<${o[0]}/Length ${data.length}>>\nstream\n`, 'latin1')); put(data); put(Buffer.from('\nendstream\nendobj\n'))
  }
  const x = len
  put(Buffer.from(`xref\n0 ${max + 1}\n0000000000 65535 f \n` + Array.from({ length: max }, (_, i) => at[i + 1] === undefined ? '0000000000 65535 f \n' : `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<</Size ${max + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`))
  return new Uint8Array(Buffer.concat(parts))
}
/** Eine Seite 600 × 800 mit dem Bild 10 als /Im */
const file = (o: { content?: string; page?: string; res?: string; cat?: string; more?: Record<number, Obj> }) => raw({
  1: `<</Type/Catalog/Pages 2 0 R${o.cat ?? ''}>>`, 2: '<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 600 800]>>',
  3: `<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</XObject<</Im 10 0 R>>${o.res ?? ''}>>${o.page ?? ''}>>`, 4: ['', o.content ?? 'q 72 0 0 72 100 100 cm /Im Do Q'], ...o.more,
})
/** Rauschen, damit Deflate nichts spart (wie bei einem Foto) */
const noise = (n: number, seed = 1) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = Math.imul(x, 1103515245) + 12345 | 0; b[i] = x >>> 16 } return b }
const jpg = (w: number, h: number, n = 3, size = 60) => Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 8 + 3 * n, 8, h >> 8, h & 255, w >> 8, w & 255, n, ...Array(3 * n).fill(1), 0xff, 0xda, 0, 2, ...Array(size).fill(9), 0xff, 0xd9])
const image = (w: number, h: number, data: Uint8Array, d = '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode'): Obj => [`/Type/XObject/Subtype/Image/Width ${w}/Height ${h}${d}`, data]
const photo = (w = 400, h = 400): Obj => image(w, h, jpg(w, h, 3, 50_000), '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode')

const seen: Pixels[] = []
const env: ShrinkEnv = {
  decode: async b => { const h = b[7] << 8 | b[8], w = b[9] << 8 | b[10]; return { data: new Uint8Array(w * h * 4).fill(100), width: w, height: h } },
  encodeJpeg: async p => { seen.push(p); return jpg(p.width, p.height) },
}
const run = (b: Uint8Array, o: Partial<ShrinkOptions> = {}, e = env) => { seen.length = 0; return shrinkPdf(b, { dpi: 100, quality: 0.8, ...o }, e) }
async function images(b: Uint8Array) {
  const doc = await PDFDocument.load(b, { updateMetadata: false })
  return doc.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
}
const dims = async (b: Uint8Array) => (await images(b)).map(s => [getNum(s.dict, 'Width'), getNum(s.dict, 'Height')])
const entry = (s: PDFRawStream, k: string) => s.dict.context.lookup(s.dict.get(PDFName.of(k)))?.toString()

test('Foto über der Zielauflösung: verkleinert, JPEG, Bericht; pdf.js liest die Datei', async () => {
  const b = file({ more: { 10: photo() } }), r = await run(b)
  assert.deepEqual(r.images, { changed: 1, kept: 0, skipped: [] }); assert.deepEqual(await dims(r.bytes), [[100, 100]])
  assert.ok(r.after < r.before && r.after === r.bytes.length && r.before === b.length); assert.equal(r.signed, false)
  const task = getDocument({ data: r.bytes.slice(), verbosity: 0 }); assert.equal((await task.promise).numPages, 1); await task.destroy()
})
test('Es zählt die größte Fläche: weitere Seite, Formular, Muster, weiche Maske, Anmerkung', async () => {
  const form = (d = '', c = 'q 72 0 0 72 0 0 cm /Im Do Q'): Obj => [`/Type/XObject/Subtype/Form/BBox[0 0 100 100]/Resources<</XObject<</Im 10 0 R>>>>${d}`, c]
  const small = 'q 72 0 0 72 0 0 cm /Im Do Q '
  for (const [name, o] of Object.entries({
    Formular: { content: small + 'q 2 0 0 2 0 0 cm /F Do Q', res: '', page: '/Resources<</XObject<</Im 10 0 R/F 11 0 R>>>>', more: { 11: form() } },
    Muster: { content: small + '/Pattern cs /P scn 0 0 300 300 re f', res: '/Pattern<</P 11 0 R>>', more: { 11: ['/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 72 72]/XStep 72/YStep 72/Matrix[2 0 0 2 0 0]/Resources<</XObject<</Im 10 0 R>>>>', small] as Obj } },
    Maske: { content: small + 'q 2 0 0 2 0 0 cm /G gs Q', res: '/ExtGState<</G<</SMask<</S/Luminosity/G 11 0 R>>>>>>', more: { 11: form() } },
    Anmerkung: { content: small, page: '/Annots[12 0 R]', more: { 11: form(), 12: '<</Type/Annot/Subtype/Stamp/Rect[0 0 200 200]/AP<</N 11 0 R>>>>' } },
    Einheit: { page: '/UserUnit 2', more: {} },
  } as Record<string, Parameters<typeof file>[0]>)) {
    const r = await run(file({ ...o, more: { ...o.more, 10: photo(800, 800) } }))
    assert.deepEqual(await dims(r.bytes), [[200, 200]], name)
  }
})
test('Unter der Zielauflösung bleibt die Größe; ohne Gewinn kommen die ursprünglichen Bytes zurück', async () => {
  const b = file({ content: 'q 288 0 0 288 0 0 cm /Im Do Q', more: { 10: photo() } }), big: ShrinkEnv = { ...env, encodeJpeg: async p => jpg(p.width, p.height, 3, 49_000) }
  assert.deepEqual(await dims((await run(b)).bytes), [[400, 400]])
  const r = await run((await run(b, {}, big)).bytes, {}, big)
  assert.equal(r.after, r.before); assert.deepEqual(r.images, { changed: 0, kept: 1, skipped: [] })
  const same = await PDFDocument.load(b).then(d => d.save()), again = await run(same, {}, big)
  assert.ok(again.after <= again.before); if (again.after === again.before) assert.equal(again.bytes, same)
})
test('Unverändert mit Grund: 1 Bit, JPEG 2000, CMYK-JPEG, Farbschlüssel, Matte, defekte Daten, Entpacker und Erzeuger ohne Ergebnis', async () => {
  const rgb = noise(400 * 400 * 3), cases: [string, Obj, ShrinkEnv?, Record<number, Obj>?][] = [
    ['bitonal', image(4000, 4000, noise(2_000_000), '/ColorSpace/DeviceGray/BitsPerComponent 1')],
    ['bitonal', image(4000, 4000, noise(2_000_000), '/ImageMask true')],
    ['format', image(400, 400, noise(9000), '/Filter/JPXDecode')],
    ['colors', image(400, 400, jpg(400, 400, 4, 9000), '/ColorSpace/DeviceCMYK/BitsPerComponent 8/Filter/DCTDecode')],
    ['colorkey', image(400, 400, deflateSync(rgb), '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Mask[0 5 0 5 0 5]')],
    ['matte', image(400, 400, deflateSync(rgb), '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/SMask 11 0 R'), env, { 11: image(400, 400, deflateSync(noise(160_000)), '/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode/Matte[0 0 0]') }],
    ['broken', image(400, 400, deflateSync(rgb.subarray(0, 90_000)))],
    ['broken', image(500, 400, jpg(400, 400, 3, 9000), '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode')],
    ['decode', photo(), { ...env, decode: async () => null }],
    ['encode', image(400, 400, jpg(400, 400, 3, 20_000), '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode'), { decode: async () => ({ data: noise(640_000), width: 400, height: 400 }), encodeJpeg: async () => { throw new Error('canvas') } }],
  ]
  for (const [why, im, e, more] of cases) {
    const b = file({ more: { ...more, 10: im } }), old = await images(b), r = await run(b, {}, e)
    assert.deepEqual(r.images, { changed: 0, kept: 0, skipped: [{ why, n: 1 }] }, why)
    for (const [i, s] of (await images(r.bytes)).entries()) for (const k of ['Width', 'Height', 'ColorSpace', 'BitsPerComponent']) assert.equal(entry(s, k), entry(old[i], k), why)
  }
})
test('Unlesbarer Seiteninhalt: Bilder dieser Seite bleiben, auch wenn eine andere sie klein zeigt', async () => {
  const b = raw({
    1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2/MediaBox[0 0 600 800]/Resources<</XObject<</Im 10 0 R>>>>>>',
    3: '<</Type/Page/Parent 2 0 R/Contents 4 0 R>>', 4: ['', 'q 72 0 0 72 100 100 cm /Im Do Q'], 5: '<</Type/Page/Parent 2 0 R/Contents 6 0 R>>', 6: ['', '(offen'], 10: photo(),
  })
  const r = await run(b)
  assert.deepEqual(r.images, { changed: 0, kept: 0, skipped: [{ why: 'page', n: 1 }] }); assert.deepEqual(await dims(r.bytes), [[400, 400]])
})
test('Weiche Maske wird passend verkleinert und bleibt verlustfrei grau; Decode wird eingerechnet', async () => {
  const grain = noise(160_000), grad = grain.map((v, i) => (i % 400) * 255 / 399 ^ (v & 3))
  const b = file({ more: { 10: image(400, 400, deflateSync(noise(480_000)), '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Decode[1 0 1 0 1 0]/SMask 11 0 R'), 11: image(400, 400, deflateSync(grad), '/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode') } })
  const r = await run(b), [im, mask] = await images(r.bytes)
  assert.deepEqual(r.images, { changed: 1, kept: 0, skipped: [] }); assert.deepEqual(await dims(r.bytes), [[100, 100], [100, 100]])
  assert.equal(entry(im, 'Filter'), '/DCTDecode'); assert.equal(entry(im, 'Decode'), undefined); assert.ok(im.dict.has(PDFName.of('SMask')))
  assert.equal(entry(mask, 'Filter'), '/FlateDecode'); assert.equal(entry(mask, 'ColorSpace'), '/DeviceGray')
  const px = streamBytes(mask); assert.equal(px.length, 10_000); assert.ok(px[0] < 5 && px[99] > 250)
})
test('Palette wird zu Farben gemittelt; CMYK verlustfrei verkleinert mit seinem Farbraum', async () => {
  const idx = noise(400 * 400).map(v => v & 1)
  const r = await run(file({ more: { 10: image(400, 400, idx, '/ColorSpace[/Indexed/DeviceRGB 1<ff0000 0000ff>]/BitsPerComponent 8') } }))
  assert.deepEqual(r.images.skipped, []); assert.equal(r.images.changed, 1)
  const [a] = await images(r.bytes), mix = seen[0]?.data
  assert.equal(entry(a, 'ColorSpace'), '/DeviceRGB'); assert.ok(mix && mix[1] === 0 && Math.abs(mix[0] + mix[2] - 255) <= 1)
  const c = await run(file({ more: { 10: image(400, 400, noise(640_000), '/ColorSpace/DeviceCMYK/BitsPerComponent 8') } })), [k] = await images(c.bytes)
  assert.equal(entry(k, 'ColorSpace'), '/DeviceCMYK'); assert.equal(entry(k, 'Filter'), '/FlateDecode'); assert.equal(streamBytes(k).length, 40_000); assert.equal(seen.length, 0)
  // Mit Graustufen: verkleinert, aber farbig; das steht im Bericht
  const g = await run(file({ more: { 10: image(400, 400, noise(640_000), '/ColorSpace/DeviceCMYK/BitsPerComponent 8') } }), { gray: true })
  assert.deepEqual([g.images.changed, g.images.tinted], [1, 1])
})
test('Grafik mit glatten Flächen bleibt verlustfrei; Graustufen ohne Verkleinern', async () => {
  const px = new Uint8Array(480_000).fill(255); for (let y = 100; y < 200; y++) px.fill(0, y * 1200 + 300, y * 1200 + 600)
  const flat = await run(file({ more: { 10: image(400, 400, px, '/ColorSpace/DeviceRGB/BitsPerComponent 8') } }), {}, { ...env, encodeJpeg: async p => jpg(p.width, p.height, 3, 3000) }), [f] = await images(flat.bytes)
  assert.equal(entry(f, 'Filter'), '/FlateDecode'); assert.equal(streamBytes(f)[0], 255); assert.equal(streamBytes(f)[30 * 300 + 100], 0)
  const g = await run(file({ content: 'q 288 0 0 288 0 0 cm /Im Do Q', more: { 10: image(400, 400, deflateSync(noise(480_000))) } }), { gray: true })
  assert.equal(g.images.changed, 1); assert.equal(seen[0].width, 400); assert.ok(seen[0].data[0] === seen[0].data[1] && seen[0].data[1] === seen[0].data[2])
})
test('Graustufen: Farbbilder, die in Grau nicht kleiner werden, stehen im Bericht; schon graue und graue Farbräume nicht', async () => {
  const cs = '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode', big = image(400, 400, jpg(400, 400, 3, 200_000), cs), compact = image(400, 400, jpg(400, 400, 3, 40_000), cs), tiny = (d: Uint8Array, s: string) => image(20, 20, d, `/ColorSpace${s}/BitsPerComponent 8`)
  const content = 'q 288 0 0 288 0 0 cm /Im Do Q q 288 0 0 288 0 300 cm /B Do Q q 20 0 0 20 0 0 cm /C Do Q', page = '/Resources<</XObject<</Im 10 0 R/B 11 0 R/C 12 0 R>>>>'
  /** Farbiges Rauschen, denn einfarbige Flächen wären verlustfrei winzig; size: Größe des neuen JPEG */
  const rough = (size: number): ShrinkEnv => ({ decode: async b => { const p = (await env.decode(b))!; return { ...p, data: noise(p.data.length) } }, encodeJpeg: async p => jpg(p.width, p.height, 3, size) })
  const go = (s: ShrinkEnv, c: Obj, gray = true) => run(file({ content, page, more: { 10: big, 11: compact, 12: c } }), { gray }, s)
  const grain = noise(1200), idx = noise(400).map(v => v & 3)
  // Das kleine Bild wird verlustfrei grau, das kompakte bliebe größer
  const r = await go(rough(60_000), tiny(grain, '/DeviceRGB'))
  assert.deepEqual(r.images, { changed: 2, kept: 0, skipped: [{ why: 'gray', n: 1 }] })
  const all = await images(r.bytes), small = all.find(s => getNum(s.dict, 'Width') === 20)!
  assert.equal(entry(small, 'ColorSpace'), '/DeviceGray'); assert.equal(streamBytes(small).length, 400)
  // Jeder Gewinn genügt, damit das Bild grau wird
  assert.deepEqual((await go(rough(39_000), tiny(grain, '/DeviceRGB'))).images, { changed: 3, kept: 0, skipped: [] })
  // Winzige Palette: grau wäre sie größer
  assert.deepEqual((await go(rough(39_000), image(20, 20, deflateSync(idx), '/ColorSpace[/Indexed/DeviceRGB 3<ff000000ff000000ffffff00>]/BitsPerComponent 8/Filter/FlateDecode'))).images, { changed: 2, kept: 0, skipped: [{ why: 'gray', n: 1 }] })
  for (const s of ['/DeviceGray', '[/Indexed/DeviceGray 3<004080ff>]']) assert.deepEqual((await go(rough(60_000), tiny(idx, s))).images, { changed: 1, kept: 1, skipped: [{ why: 'gray', n: 1 }] }, s)
  // Schon grau mit drei Kanälen: kein Farbbild
  const neutral = { ...env, decode: async (b: Uint8Array) => { const p = (await env.decode(b))!, r = noise(400 * 400); for (let i = 0; i < r.length; i++) p.data.fill(r[i], 4 * i, 4 * i + 3); return p }, encodeJpeg: rough(60_000).encodeJpeg }
  assert.deepEqual((await go(neutral, tiny(idx, '/DeviceGray'))).images, { changed: 1, kept: 2, skipped: [] })
  // Ohne den Schalter bleibt es beim bisherigen Verhalten
  assert.deepEqual((await go(rough(60_000), tiny(grain, '/DeviceRGB'), false)).images, { changed: 1, kept: 2, skipped: [] })
})
test('Graustufen: farbige Bilder im Seiteninhalt stehen im Bericht', async () => {
  const bi = (d: string, n: number) => `q 20 0 0 20 0 0 cm BI /W 20 /H 20 ${d} ID ${'x'.repeat(n)} EI Q `, content = 'q 72 0 0 72 0 0 cm /Im Do Q ' + bi('/CS/RGB/BPC 8', 1200) + bi('/CS/G/BPC 8', 400) + bi('/CS/Eigen/BPC 8', 400) + bi('/IM true/BPC 1', 60)
  const b = file({ content, res: '/ColorSpace<</Eigen[/CalGray<</WhitePoint[1 1 1]>>]>>', more: { 10: photo() } })
  assert.deepEqual((await run(b, { gray: true })).images, { changed: 1, kept: 0, skipped: [{ why: 'inline', n: 1 }] })
  assert.deepEqual((await run(b)).images, { changed: 1, kept: 0, skipped: [] })
})
test('Unverdichtete Ströme werden gepackt, Unerreichbares fällt weg, Metadaten bleiben lesbar', async () => {
  const text = '% ' + 'Kommentar '.repeat(500), b = file({ cat: '/Metadata 21 0 R', content: `${text}\nq Q`, more: { 10: photo(), 20: ['', noise(30_000)], 21: ['/Type/Metadata/Subtype/XML', '<x>' + ' '.repeat(3000) + '</x>'] } })
  const r = await run(b), s = Buffer.from(r.bytes).toString('latin1')
  assert.ok(r.after < 5000 + 50_200); assert.ok(!s.includes('Kommentar') && s.includes('</x>'))
  const doc = await PDFDocument.load(r.bytes), c = doc.context.lookup(doc.getPage(0).node.get(PDFName.of('Contents'))) as PDFRawStream
  assert.ok(Buffer.from(streamBytes(c)).toString('latin1').startsWith(text))
})
test('Signatur wird gemeldet, Abbruch wirkt, Fortschritt kommt', async () => {
  const sig = file({ cat: '/AcroForm<</Fields[11 0 R]/SigFlags 3>>', more: { 10: photo(), 11: '<</FT/Sig/T(s)/V 12 0 R>>', 12: '<</Type/Sig/Filter/Adobe.PPKLite/ByteRange [0 10 20 30]/Contents<00>>>' } })
  assert.ok(isSigned(sig)); assert.ok((await run(sig)).signed); assert.ok(!isSigned(file({ more: { 10: photo() } })))
  const stop = new AbortController(), phases: string[] = []
  await assert.rejects(run(sig, { signal: stop.signal, onProgress: p => { phases.push(p); if (p === 'images') stop.abort() } }), { name: 'AbortError' })
  assert.deepEqual(phases, ['pages', 'images'])
  await assert.rejects(run(sig, { dpi: 0 }), RangeError)
})
test('Verkleinern erhält Mittelwert und Kanten, auch bei krummen Verhältnissen', () => {
  assert.deepEqual([...downscale(Uint8Array.from([0, 100, 200, 100]), 1, 2, 2, 1, 1)], [100])
  assert.deepEqual([...downscale(Uint8Array.from([0, 90, 30]), 1, 3, 1, 2, 1)], [30, 50])
  const px = noise(37 * 23 * 3), avg = (a: Uint8Array) => a.reduce((s, v) => s + v, 0) / a.length
  for (const [w, h] of [[36, 22], [10, 7], [1, 1], [37, 5]]) { const o = downscale(px, 3, 37, 23, w, h); assert.equal(o.length, w * h * 3); assert.ok(Math.abs(avg(o) - avg(px)) < 1) }
  assert.ok(downscale(new Uint8Array(37 * 23).fill(255), 1, 37, 23, 11, 13).every(v => v === 255))
  // Unsichtbares Schwarz färbt den Rand nicht
  assert.deepEqual([...downscale(Uint8Array.from([200, 0]), 1, 2, 1, 1, 1, Uint8Array.from([255, 0]))], [200])
})
// [/feature:pdfconvert]
