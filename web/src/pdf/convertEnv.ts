// [feature:pdfconvert]
// PDF-Editor Umwandeln: was Texterkennung, Ausrichten, Verkleinern und Ausgabe als Bilder vom Browser und vom Server brauchen.
// engine, api und e2e werden erst beim Gebrauch geladen, damit sich der Rest ohne Browser prüfen lässt.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { picture } from '../office/images.ts'
import { crc32 } from '../office/xlsx/zip.ts'
import type { Rect } from './model.ts'
import type { OcrPage } from './ocrTypes.ts'
import { canvasBytes, canvasSmall, decodeImage, encodeImage, freeCanvas, type MakeCanvas, type Pixels, renderPage, type RenderOptions } from './render.ts'

export type { Pixels }
export interface PageImage { data: Uint8Array; mime: 'image/png' | 'image/jpeg'; width: number; height: number; /** Tatsächliche Auflösung; kleiner als gewünscht, wenn die Seite dafür zu groß ist */ dpi: number }
export interface PageImageOptions { dpi: number; type?: 'image/png' | 'image/jpeg'; /** 0 bis 1, nur JPEG */ quality?: number; /** Anmerkungen und Feldinhalte mitzeichnen (Vorgabe ja) */ annots?: boolean; signal?: AbortSignal }
export interface CropImage { mime: 'image/png' | 'image/jpeg'; data: Uint8Array; width: number; height: number }
export interface GrayImage { px: Uint8Array; w: number; h: number; dpi: number }
/** Wörter in Bildpunkten; transform führt mit toUser zurück auf die Seite, rotation ist die Drehung der Seite (0, 90, 180, 270) */
export interface OcrResult extends OcrPage { transform: number[]; rotation: number; dpi: number }
export interface OcrState { available: boolean; reason?: string | null; /** Kürzel der eingerichteten Sprachen (deu, eng) */ languages?: string[] }

export interface ConvertEnv {
  /** Seite wie angezeigt (gedreht, CropBox) */
  pageImage(page0: number, opt: PageImageOptions): Promise<PageImage>
  /** Ausschnitt in PDF-Koordinaten, wie angezeigt gedreht und ohne Anmerkungen; null, wenn er außerhalb der Seite liegt */
  crop(page0: number, rect: Rect, dpi: number, signal?: AbortSignal): Promise<CropImage | null>
  /** Graustufen der angezeigten Seite, längste Seite = maxSide; 0 = schwarz */
  gray(page0: number, maxSide: number, signal?: AbortSignal): Promise<GrayImage>
  /** mime: Vorgabe JPEG. null: der Browser kann die Datei nicht lesen, oder sie hat über 60 Megapixel. upright: Drehung aus EXIF anwenden (für Fotos, nicht für Bilder aus einer PDF) */
  decode(bytes: Uint8Array, mime?: string, upright?: boolean): Promise<Pixels | null>
  /** Verkleinert auf targetW × targetH, vergrößert nie; fehlt eine Angabe, bleibt das Seitenverhältnis */
  encodeJpeg(pixels: Pixels, quality: number, targetW?: number, targetH?: number): Promise<Uint8Array>
  ocr(page0: number, signal?: AbortSignal): Promise<OcrResult>
  ocrState(): Promise<OcrState>
  close(): void
}
/** Ersatz für Browser und Server in Tests */
export interface ConvertDeps {
  canvas?: MakeCanvas
  post?: (image: Uint8Array, mime: string, signal?: AbortSignal, dpi?: number) => Promise<OcrPage>
  state?: () => Promise<OcrState>
}

const MAX_SIDE = 16000, IMAGE_PX = 40e6
/** Texterkennung: 300 dpi braucht Tesseract; Pixel und Bytes bleiben unter den Grenzen des Servers (25 MB) */
const OCR_DPI = 300, OCR_PX = 23.9e6, OCR_BYTES = 24e6

/** Rechteck in Bildpunkten → umgebendes Rechteck in PDF-Koordinaten. Die Umkehrung von viewport.transform enthält Drehung, Maßstab und Versatz der CropBox. */
export function toUser(viewportTransform: number[], x: number, y: number, w: number, h: number): Rect {
  const [a, b, c, d, e, f] = viewportTransform, det = a * d - b * c
  if (!det) throw new RangeError('transform')
  const at = (px: number, py: number) => [(d * (px - e) - c * (py - f)) / det, (a * (py - f) - b * (px - e)) / det]
  const [x1, y1] = at(x, y), [x2, y2] = at(x + w, y + h)
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
}

/** Trägt die Auflösung ein; der Browser schreibt keine, und Programme nähmen beim Drucken oder Einfügen eine falsche Größe an */
export function withDpi(b: Uint8Array, mime: string, dpi: number): Uint8Array {
  if (mime === 'image/jpeg') {
    // JFIF-Kopf: Einheit und Dichte stehen an fester Stelle
    if (b[2] !== 0xff || b[3] !== 0xe0 || String.fromCharCode(...b.subarray(6, 10)) !== 'JFIF') return b
    const out = b.slice(), n = Math.round(dpi)
    out.set([1, n >> 8, n & 255, n >> 8, n & 255], 13)
    return out
  }
  // PNG: pHYs (Bildpunkte je Meter) gleich nach dem Kopf (IHDR endet bei Byte 33)
  const chunk = new Uint8Array(21), v = new DataView(chunk.buffer), n = Math.round(dpi / 0.0254)
  v.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); v.setUint32(8, n); v.setUint32(12, n); chunk[16] = 1; v.setUint32(17, crc32(chunk.subarray(4, 17)))
  const out = new Uint8Array(b.length + 21)
  out.set(b.subarray(0, 33)); out.set(chunk, 33); out.set(b.subarray(33), 54)
  return out
}

/** Verkleinert mit Flächenmittel: Jeder Bildpunkt zählt mit seinem Anteil, feine Linien verschwinden nicht. Durchscheinendes kommt auf Weiß (JPEG kennt es nicht). */
export function downscale({ data, width, height }: Pixels, targetW: number, targetH: number): Pixels {
  const w = Math.max(1, Math.min(width, Math.round(targetW))), h = Math.max(1, Math.min(height, Math.round(targetH)))
  const out = new Uint8ClampedArray(w * h * 4), fx = w / width, fy = h / height
  const line = new Float64Array(w * 3), sum = new Float64Array(w * 3)
  let row = 0
  const flush = () => {
    for (let i = 0, o = row * w * 4; i < w * 3; i += 3, o += 4) { out[o] = sum[i]; out[o + 1] = sum[i + 1]; out[o + 2] = sum[i + 2]; out[o + 3] = 255 }
    sum.fill(0); row++
  }
  for (let y = 0, p = 0; y < height; y++) {
    line.fill(0)
    for (let x = 0; x < width; x++, p += 4) {
      const al = data[p + 3] / 255, white = 255 - data[p + 3]
      const r = data[p] * al + white, g = data[p + 1] * al + white, b = data[p + 2] * al + white
      const at = x * fx, i = Math.min(w - 1, Math.floor(at + 1e-9)), over = i + 1 < w ? Math.max(0, at + fx - (i + 1)) : 0, part = fx - over
      line[i * 3] += r * part; line[i * 3 + 1] += g * part; line[i * 3 + 2] += b * part
      if (over > 1e-9) { line[i * 3 + 3] += r * over; line[i * 3 + 4] += g * over; line[i * 3 + 5] += b * over }
    }
    const end = (y + 1) * fy, over = row + 1 < h ? Math.max(0, end - (row + 1)) : 0, part = fy - over
    for (let i = 0; i < line.length; i++) sum[i] += line[i] * part
    if (row + 1 < h && end >= row + 1 - 1e-9) { flush(); if (over > 1e-9) for (let i = 0; i < line.length; i++) sum[i] = line[i] * over }
  }
  if (row < h) flush()
  return { data: out, width: w, height: h }
}

const solid = (d: Pixels['data']) => { for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false; return true }

/** Über e2eXhr, weil sich nur diese Anfrage wirklich abbrechen lässt: Der Server beendet dann auch die Erkennung. */
async function postOcr(image: Uint8Array, mime: string, signal?: AbortSignal, dpi = 0): Promise<OcrPage> {
  const [{ ApiError, apiUrl, OfflineError, requestReauth }, { e2eXhr }] = await Promise.all([import('../api.ts'), import('../e2e.ts')])
  const body = new Blob([image as BlobPart], { type: mime })
  for (let round = 0, login = false; ; round++) {
    const r = await e2eXhr('POST', apiUrl('/api/pdf/ocr' + (dpi ? `?dpi=${Math.round(dpi)}` : '')), body, { signal })
    let data = null
    try { data = r.text ? JSON.parse(r.text) : null } catch { /* kein JSON */ }
    if (r.status >= 200 && r.status < 300 && data) return data
    if (r.status === 0) throw new OfflineError()
    if (r.status === 401 && !login && await requestReauth()) { login = true; continue }
    // Ausgelastet: eine lange Datei soll daran nicht scheitern
    if (data?.code === 'busy' && round < 4) { await pause(3000, signal); continue }
    throw new ApiError(data?.error || String(r.status), r.status, data)
  }
}
/** Beim Abbruch sofort zurück: Was im Browser noch läuft (Seite lesen, Bild verdichten), endet für sich, sein Ergebnis zählt nicht mehr */
function quit<T>(run: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return run
  return new Promise<T>((ok, no) => {
    const stop = () => no(signal.reason)
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
    run.then(ok, no).finally(() => signal.removeEventListener('abort', stop))
  })
}
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => {
  const stop = () => { clearTimeout(t); no(signal!.reason) }
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok() }, ms)
  signal?.addEventListener('abort', stop, { once: true })
})

/** src: Bytes (werden geöffnet und mit close() freigegeben) oder ein offenes Dokument (bleibt offen) */
export function convertEnv(src: Uint8Array | PDFDocumentProxy, deps: ConvertDeps = {}): ConvertEnv {
  let doc: Promise<PDFDocumentProxy> | null = null
  const own = src instanceof Uint8Array
  const open = () => doc ??= own ? import('./engine.ts').then(m => m.openPdf(src)) : Promise.resolve(src)
  const draw = async (page0: number, opt: RenderOptions) => {
    opt.signal?.throwIfAborted()
    const d = await open(), page = await d.getPage(page0 + 1)
    // Ebenen wie am Bildschirm, auch wenn im verdeckten Tab der Druckmodus zeichnet
    const all = { maxSide: MAX_SIDE, hidden: true, layers: d.getOptionalContentConfig({ intent: 'display' }), canvas: deps.canvas, ...opt }
    return { page, r: await renderPage(page, all) }
  }
  const env: ConvertEnv = {
    async pageImage(page0, { dpi, type = 'image/png', quality = 0.9, annots, signal }) {
      const { r } = await draw(page0, { dpi, maxPixels: IMAGE_PX, annots, signal })
      try { return { data: withDpi(await canvasBytes(r.canvas, type, quality), type, r.dpi), mime: type, width: r.width, height: r.height, dpi: r.dpi } } finally { freeCanvas(r.canvas) }
    },
    async crop(page0, rect, dpi, signal) {
      // Auch für verdrehte Rechtecke (negative Breite)
      const box = { x: Math.min(rect.x, rect.x + rect.w), y: Math.min(rect.y, rect.y + rect.h), w: Math.abs(rect.w), h: Math.abs(rect.h) }
      const r = (await draw(page0, { dpi, maxPixels: OCR_PX, annots: false, rect: box, signal })).r as Awaited<ReturnType<typeof renderPage>> | null
      if (!r) return null
      try { return { ...await canvasSmall(r.canvas, 0.9), width: r.width, height: r.height } } finally { freeCanvas(r.canvas) }
    },
    async gray(page0, maxSide, signal) {
      const { r } = await draw(page0, { dpi: Infinity, maxPixels: OCR_PX, maxSide, annots: false, read: true, signal })
      try {
        const { data } = r.canvas.getContext('2d')!.getImageData(0, 0, r.width, r.height), px = new Uint8Array(r.width * r.height)
        for (let i = 0, p = 0; i < px.length; i++, p += 4) px[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8
        return { px, w: r.width, h: r.height, dpi: r.dpi }
      } finally { freeCanvas(r.canvas) }
    },
    async decode(bytes, mime = 'image/jpeg', upright) {
      // Größe aus dem Bildkopf, bevor der Browser entpackt: Das Entpackte belegt vier Bytes je Bildpunkt
      const head = picture(bytes)
      return head && head.w * head.h > 60e6 ? null : decodeImage(bytes, mime, upright, 60e6, deps.canvas)
    },
    encodeJpeg(pixels, quality, targetW, targetH) {
      const { width, height } = pixels
      const w = targetW ?? (targetH ? width * targetH / height : width), h = targetH ?? (targetW ? height * targetW / width : height)
      const same = Math.round(w) >= width && Math.round(h) >= height && solid(pixels.data)
      return encodeImage(same ? pixels : downscale(pixels, w, h), quality, deps.canvas)
    },
    async ocr(page0, signal) {
      const { page, r } = await draw(page0, { dpi: OCR_DPI, maxPixels: OCR_PX, annots: false, signal })
      let img: { mime: string; data: Uint8Array }
      try {
        img = await canvasSmall(r.canvas, 0.92)
        for (const q of [0.8, 0.6, 0.4]) if (img.data.length > OCR_BYTES) img = { mime: 'image/jpeg', data: await canvasBytes(r.canvas, 'image/jpeg', q) }
      } finally { freeCanvas(r.canvas) }
      signal?.throwIfAborted()
      const got = await (deps.post ?? postOcr)(img.data, img.mime, signal, r.dpi).catch(e => { signal?.throwIfAborted(); throw e })
      return { ...got, transform: r.viewport.transform, rotation: ((page.rotate % 360) + 360) % 360, dpi: r.dpi }
    },
    ocrState: deps.state ?? (async () => (await import('../api.ts')).api.get<OcrState>('/api/pdf/ocr')),
    close() { if (own) void doc?.then(d => d.destroy(), () => undefined); doc = null },
  }
  return {
    ...env, pageImage: (n, o) => quit(env.pageImage(n, o), o.signal), crop: (n, r, dpi, s) => quit(env.crop(n, r, dpi, s), s),
    gray: (n, m, s) => quit(env.gray(n, m, s), s), ocr: (n, s) => quit(env.ocr(n, s), s),
  }
}
// [/feature:pdfconvert]
