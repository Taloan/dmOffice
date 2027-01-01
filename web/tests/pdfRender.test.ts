// [feature:pdfconvert]
// PDF-Editor: gemeinsames Zeichnen einer Seite (render.ts) und Umgebung für das Umwandeln (convertEnv.ts) mit echtem pdf.js und der Zeichenfläche, die es in Node nutzt
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { crc32 } from '../src/office/xlsx/zip.ts'
import { convertEnv, downscale, toUser, withDpi } from '../src/pdf/convertEnv.ts'
import { type MakeCanvas, renderPage, toImage } from '../src/pdf/render.ts'

type NodeCanvas = { toBuffer: (mime: string, q?: number) => Uint8Array }
const { createCanvas } = createRequire(createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.mjs'))('@napi-rs/canvas') as { createCanvas: (w: number, h: number) => NodeCanvas }
/** Flächen, die noch Speicher belegen (die Fläche in Node nimmt 0 nicht als Breite an, daher gezählt) */
const live = new Set<HTMLCanvasElement>()
const canvas: MakeCanvas = (w, h) => {
  const c = createCanvas(w, h) as unknown as HTMLCanvasElement
  c.toBlob = (done, type = 'image/png', q) => done(new Blob([(c as unknown as NodeCanvas).toBuffer(type, q === undefined ? undefined : q * 100) as BlobPart], { type }))
  live.add(c)
  return new Proxy(c, {
    get: (o, k) => { const v = Reflect.get(o, k, o); return typeof v === 'function' ? v.bind(o) : v },
    set: (o, k, v) => { if (k === 'width' && v === 0) live.delete(o); return Reflect.set(o, k, v, o) },
  })
}

/** Eine Seite aus rohen Objekten: schwarzes Rechteck auf Weiß */
function file(o: { box?: string; page?: string; content?: string; more?: Record<number, [string, Buffer] | string> }): Uint8Array {
  const objs: Record<number, string | [string, Buffer]> = {
    1: '<</Type/Catalog/Pages 2 0 R>>', 2: `<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[${o.box ?? '0 0 200 300'}]>>`,
    3: `<</Type/Page/Parent 2 0 R/Contents 4 0 R${o.page ?? ''}>>`, 4: ['', Buffer.from(o.content ?? '')], ...o.more,
  }
  const parts = [Buffer.from('%PDF-1.7\n')], at: number[] = []
  let len = parts[0].length
  const add = (b: Buffer) => { parts.push(b); len += b.length }
  for (const [n, v] of Object.entries(objs)) {
    at[+n] = len
    if (typeof v === 'string') add(Buffer.from(`${n} 0 obj\n${v}\nendobj\n`))
    else { add(Buffer.from(`${n} 0 obj\n<<${v[0]}/Length ${v[1].length}>>\nstream\n`)); add(v[1]); add(Buffer.from('\nendstream\nendobj\n')) }
  }
  const x = len, max = at.length
  add(Buffer.from(`xref\n0 ${max}\n0000000000 65535 f \n${Array.from({ length: max - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${max}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`))
  return new Uint8Array(Buffer.concat(parts))
}
async function open(b: Uint8Array, opt: object = {}): Promise<PDFDocumentProxy> { return getDocument({ data: b.slice(), verbosity: 0, ...opt }).promise }
/** Umgebendes Rechteck der dunklen Bildpunkte */
function dark(px: ArrayLike<number>, w: number, h: number, step = 1) {
  let x1 = w, y1 = h, x2 = 0, y2 = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * step] < 128) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x + 1); y2 = Math.max(y2, y + 1) }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}
const near = (a: Record<string, number>, b: Record<string, number>, tol: number) => { for (const k of Object.keys(b)) assert.ok(Math.abs(a[k] - b[k]) <= tol, `${k}: ${a[k]} statt ${b[k]}`) }
const RECT = { x: 60, y: 140, w: 50, h: 20 }, BOX = '60 140 50 20 re f'

for (const rotate of [0, 90, 180, 270]) for (const unit of ['', '/UserUnit 2']) test(`Drehung ${rotate}${unit}, CropBox versetzt: Bildpunkte und PDF-Koordinaten passen zusammen`, async () => {
  const d = await open(file({ page: `/Rotate ${rotate}/CropBox[30 40 170 280]${unit}`, content: BOX }))
  const env = convertEnv(d, { canvas, post: async (data, mime, _s) => {
    assert.equal(mime, 'image/png'); assert.ok(data.length > 100)
    return { width: 0, height: 0, words: [] }
  } })
  const g = await env.gray(0, 960), b = dark(g.px, g.w, g.h)
  assert.equal(Math.max(g.w, g.h), 960)
  assert.equal(g.w > g.h, rotate % 180 !== 0)
  const vp = (await d.getPage(1)).getViewport({ scale: g.dpi / 72 })
  near(toUser(vp.transform, b.x, b.y, b.w, b.h), RECT, 0.3)
  near(toImage(vp.transform, toUser(vp.transform, 11, 22, 33, 44)), { x: 11, y: 22, w: 33, h: 44 }, 1e-6)
  const o = await env.ocr(0)
  assert.equal(o.rotation, rotate)
  const at = toImage(o.transform, RECT), k = o.dpi / g.dpi
  near(at, { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k }, 2 * k)
  // Ausschnitt: genau das schwarze Rechteck, ohne weißen Rand
  const c = await env.crop(0, RECT, 144)
  const real = 144 / 72 * (unit ? 2 : 1), turned = rotate % 180 !== 0
  near(c!, { width: (turned ? RECT.h : RECT.w) * real, height: (turned ? RECT.w : RECT.h) * real }, 1)
  assert.equal(live.size, 0)
  await d.destroy()
})

test('Größen wie bisher: Drucken rundet auf und dreht, Schwärzen rundet und dreht nicht, Grenzen gelten', async () => {
  for (const [box, page] of [['0 0 595.28 841.89', '/Rotate 90'], ['0 0 14400 100', ''], ['10 20 300.5 9000.7', '/Rotate 270'], ['0 0 3000 3000', '']]) {
    const d = await open(file({ box, page })), p = await d.getPage(1)
    const base = p.getViewport({ scale: 1 }), scale = Math.min(200 / 72, 7000 / Math.max(base.width, base.height)), vp = p.getViewport({ scale })
    const a = await renderPage(p, { dpi: 200, maxSide: 7000, canvas })
    assert.deepEqual([a.width, a.height, a.size.w, a.size.h, a.viewport.transform], [Math.ceil(vp.width), Math.ceil(vp.height), base.width, base.height, vp.transform])
    const one = p.getViewport({ scale: 1, rotation: 0 }), s2 = Math.min(110 / 72, Math.sqrt(2.5e6 / Math.max(1, one.width * one.height)), 16000 / Math.max(one.width, one.height)), v2 = p.getViewport({ scale: s2, rotation: 0 })
    const b = await renderPage(p, { dpi: 110, maxPixels: 2.5e6, maxSide: 16000, rotate: false, annots: false, round: 'round', read: true, canvas })
    assert.deepEqual([b.width, b.height, b.viewport.transform], [Math.max(1, Math.round(v2.width)), Math.max(1, Math.round(v2.height)), v2.transform])
    await d.destroy()
  }
})

test('Ausschnitt gleicht dem Teil der ganzen Seite; außerhalb null, überstehend begrenzt', async () => {
  const d = await open(file({ content: '1 0 0 rg 20 20 60 60 re f 0 0 1 rg 80 20 60 60 re f' })), p = await d.getPage(1)
  const all = await renderPage(p, { dpi: 144, canvas }), part = await renderPage(p, { dpi: 144, rect: { x: 70, y: 40, w: 20, h: 10 }, canvas })
  assert.deepEqual([part!.width, part!.height], [40, 20])
  const px = (r: { canvas: HTMLCanvasElement }, x: number, y: number, w: number, h: number) => [...r.canvas.getContext('2d')!.getImageData(x, y, w, h).data]
  assert.deepEqual(px(part!, 0, 0, 40, 20), px(all, 140, 500, 40, 20))
  const env = convertEnv(d, { canvas })
  assert.equal(await env.crop(0, { x: 500, y: 0, w: 10, h: 10 }, 72), null); assert.equal(await env.crop(0, { x: 5, y: 5, w: 0, h: 10 }, 72), null)
  const cut = await env.crop(0, { x: 190, y: 290, w: 100, h: 100 }, 72)
  assert.deepEqual([cut!.width, cut!.height], [10, 10])
  await d.destroy()
})

test('Riesige Seite: Bild bleibt unter der Grenze und nennt die tatsächliche Auflösung', async () => {
  const d = await open(file({ box: '0 0 2384 3370' }))
  let size = 0
  const before = live.size
  const r = await convertEnv(d, { canvas, post: async data => { size = data.length; return { width: 1, height: 1, words: [] } } }).ocr(0)
  assert.ok(size > 0 && r.dpi < 300 && r.dpi > 100); assert.equal(live.size, before)
  await d.destroy()
})

test('Anmerkungen: im Seitenbild auf Wunsch, nie im Bild für die Texterkennung', async () => {
  const more = { 5: '<</Type/Annot/Subtype/Stamp/F 4/Rect[60 140 110 160]/AP<</N 6 0 R>>>>', 6: ['/Type/XObject/Subtype/Form/BBox[0 0 50 20]', Buffer.from('0 0 50 20 re f')] as [string, Buffer] }
  const d = await open(file({ page: '/Annots[5 0 R]', more })), p = await d.getPage(1)
  const black = async (annots: boolean) => { const r = await renderPage(p, { dpi: 72, annots, canvas }); return dark(r.canvas.getContext('2d')!.getImageData(0, 0, r.width, r.height).data, r.width, r.height, 4).w }
  assert.equal(await black(true), 50); assert.ok(await black(false) <= 0)
  const env = convertEnv(d, { canvas }), g = await env.gray(0, 300)
  assert.ok(g.px.every(v => v > 250))
  await d.destroy()
})

// ---------------------------------------------------------------- Abbruch und verdeckter Tab
/** Seite, deren Zeichnen erst auf Zuruf endet */
function fake(annots: { display: string[]; print: string[] } = { display: [], print: [] }) {
  const tasks: { intent?: string; end: () => void }[] = []
  let cleaned = 0
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 100 * scale, transform: [scale, 0, 0, -scale, 0, 100 * scale] }),
    getAnnotations: async ({ intent }: { intent: 'display' | 'print' }) => annots[intent].map(id => ({ id })),
    render: (o: { intent?: string }) => { const p = Promise.withResolvers<void>(); tasks.push({ intent: o.intent, end: p.resolve }); return { promise: p.promise, cancel: () => p.reject(new Error('cancelled')) } },
    cleanup: () => { cleaned++ },
  }
  return { page: page as unknown as PDFPageProxy, tasks, cleaned: () => cleaned }
}
const tick = () => new Promise(ok => setTimeout(ok, 5))
test('Abbruch: vorher wird nicht gezeichnet, mittendrin endet es mit dem Grund und gibt alles frei', async () => {
  const f = fake(), before = live.size
  await assert.rejects(renderPage(f.page, { dpi: 72, canvas, signal: AbortSignal.abort() }), { name: 'AbortError' }); assert.equal(f.tasks.length, 0)
  const c = new AbortController(), run = renderPage(f.page, { dpi: 72, canvas, signal: c.signal })
  await tick(); c.abort()
  await assert.rejects(run, { name: 'AbortError' }); assert.equal(f.cleaned(), 1); assert.equal(live.size, before)
})
test('Verdeckter Tab: Zeichnen beginnt im Druckmodus neu, außer Anmerkungen gingen dabei verloren', async () => {
  const doc = Object.assign(new EventTarget(), { hidden: false }), g = globalThis as { document?: unknown }
  g.document = doc
  try {
    const f = fake({ display: ['a'], print: ['a'] }), run = renderPage(f.page, { dpi: 72, hidden: true, canvas })
    await tick(); assert.deepEqual(f.tasks.map(t => t.intent), [undefined])
    doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); await tick()
    assert.deepEqual(f.tasks.map(t => t.intent), [undefined, 'print']); f.tasks[1].end()
    assert.equal((await run).width, 100)
    const n = fake({ display: ['a', 'b'], print: ['a'] }), other = renderPage(n.page, { dpi: 72, hidden: true, canvas })
    await tick(); assert.deepEqual(n.tasks.map(t => t.intent), [undefined]); n.tasks[0].end(); await other
  } finally { delete g.document }
})
test('Auflösung: steht im Bild und geht an die Texterkennung', async () => {
  const d = await open(file({ content: BOX })), seen: (number | undefined)[] = []
  const env = convertEnv(d, { canvas, post: async (_d, _m, _s, dpi) => { seen.push(dpi); return { width: 0, height: 0, words: [] } } })
  const o = await env.ocr(0); assert.deepEqual(seen, [o.dpi]); assert.ok(o.dpi > 200)
  const { data } = await env.pageImage(0, { dpi: 150 }), v = new DataView(data.buffer, data.byteOffset)
  assert.equal(Buffer.from(data.subarray(37, 41)).toString(), 'pHYs'); assert.deepEqual([v.getUint32(41), v.getUint32(45), data[49]], [5906, 5906, 1]) // 150 dpi in Bildpunkten je Meter
  assert.equal(v.getUint32(50), crc32(data.subarray(37, 50)))
  const jpg = withDpi(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]), 'image/jpeg', 300)
  assert.deepEqual([...jpg.subarray(13, 18)], [1, 1, 44, 1, 44])
  await d.destroy()
})
test('Abbruch kehrt sofort zurück, auch wenn die Anfrage nicht endet', async () => {
  const d = await open(file({ content: BOX })), c = new AbortController()
  const env = convertEnv(d, { canvas, post: () => { setTimeout(() => c.abort(), 5); return new Promise(() => undefined) } })
  await assert.rejects(env.ocr(0, c.signal), { name: 'AbortError' })
  await d.destroy()
})
test('Abbruch während der Anfrage an den Server nennt den Abbruch, nicht den Folgefehler', async () => {
  const d = await open(file({ content: BOX })), c = new AbortController()
  const env = convertEnv(d, { canvas, post: (_d, _m, s) => new Promise((_, no) => { s!.addEventListener('abort', () => no(new Error('abort'))); setTimeout(() => c.abort(), 5) }) })
  await assert.rejects(env.ocr(0, c.signal), { name: 'AbortError' })
  await d.destroy()
})

// ---------------------------------------------------------------- Verkleinern
const image = (w: number, h: number, f: (x: number, y: number) => number[]) => ({ width: w, height: h, data: Uint8Array.from(Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))).flat()) })
test('Verkleinern: Flächenmittel statt Auslassen, Durchscheinendes auf Weiß, nie größer', () => {
  const gray = (v: number) => [v, v, v, 255]
  assert.ok(downscale(image(8, 8, (x, y) => gray((x + y) % 2 ? 255 : 0)), 4, 4).data.every((v, i) => i % 4 === 3 ? v === 255 : Math.abs(v - 128) <= 1))
  for (const [w, h] of [[7, 3], [99, 1], [1, 99], [37, 61]]) {
    const r = downscale(image(100, 100, () => gray(200)), w, h)
    assert.deepEqual([r.width, r.height], [w, h]); assert.ok(r.data.every((v, i) => v === (i % 4 === 3 ? 255 : 200)), `${w}x${h}`)
  }
  // Eine Linie von einem Punkt Breite bleibt überall sichtbar
  const line = downscale(image(100, 10, x => gray(x === 53 ? 0 : 255)), 30, 3)
  for (let y = 0; y < 3; y++) assert.ok(Math.min(...line.data.filter((_, i) => i % 4 === 0 && Math.floor(i / 120) === y)) < 230)
  assert.deepEqual([...downscale(image(2, 1, x => x ? [0, 0, 0, 255] : [0, 0, 0, 0]), 9, 9).data], [255, 255, 255, 255, 0, 0, 0, 255])
})

// ---------------------------------------------------------------- JPEG 2000
/** 40 × 40, links rot, rechts weiß (Pillow mit OpenJPEG 2.5.4) */
const RED = 'AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAKAAAACgAAwcHAAAAAAAPY29scgEAAAAAABAAAALdanAyY/9P/1EALwAAAAAAKAAAACgAAAAAAAAAAAAAACgAAAAoAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAEEBAAB/1wAB0BASEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAACYgAB/5PPts8UAFyv/glTgGEgSJfCQOkzhIHSZwkDpM4SB0mcJA6TOEgdJnCQOkzhISfKoAwkCRL4SB0mcJA6TOEgdJnCQOkzhIHSZwkDpM4SB0mcJCUgUf5xvn1LuPqXcfUu45fwAMJBQTeEgAqAkGVOsJABUBIMqdYSACoCQZU6wkAFQEgyp1hIAKgJBlTrCQAVASDKnWEgAqAkGVOsJABUBIMqdYSACoCQZU6wkAFQEgMrwM5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkHPtqgRUFQC8vthicWAGCQGUthIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkJf6mqgAAAAwj9FOEgiprCQOkzhIHSZwkDpM4SB0mcJA6TOEgdJnCQOkzhIPPtqgRUFQC8vthicWAGCQGUthIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkC9MYSADODOQL0xhIAM4M5AvTGEgAzgzkJf6mqgAAAAwj9FOEgiprCQOkzhIHSZwkDpM4SB0mcJA6TOEgdJnCQOkzhIPB84oAQDTFN4LmfQDCQcfaFgBANMU3kdwrAMJCX8faFgBANMU3kdwrAMJCX//Z'
test('JPEG 2000: ohne wasmUrl fehlt das Bild, mit der JavaScript-Ausgabe von OpenJPEG ist es da', async () => {
  const jpx = Buffer.from(RED, 'base64')
  const pdf = file({ box: '0 0 40 40', page: '/Resources<</XObject<</I 5 0 R>>>>', content: 'q 40 0 0 40 0 0 cm /I Do Q', more: { 5: ['/Type/XObject/Subtype/Image/Width 40/Height 40/Filter/JPXDecode', jpx] } })
  const at = async (opt: object) => {
    const d = await open(pdf, opt), r = await renderPage(await d.getPage(1), { dpi: 72, canvas })
    const g = r.canvas.getContext('2d')!, out = [10, 30].map(x => [...g.getImageData(x, 20, 1, 1).data.slice(0, 3)])
    await d.cleanup(); await d.destroy()
    return out
  }
  assert.deepEqual(await at({ useWasm: false }), [[255, 255, 255], [255, 255, 255]])
  const wasmUrl = new URL('../node_modules/pdfjs-dist/wasm/', import.meta.url).href
  const [left, right] = await at({ wasmUrl, useWasm: false, useWorkerFetch: false })
  assert.ok(left[0] > 170 && left[1] < 70 && left[2] < 70, String(left)); assert.ok(right.every(v => v > 230), String(right))
})
// [/feature:pdfconvert]
