// [feature:pdfedit]
// PDF-Editor: eine Seite als Bild. Gemeinsame Grundlage für Drucken, Schwärzen und Umwandeln, damit Größen, Drehung und Abbruch überall gleich behandelt werden.
// Ohne feste Bindung an den Browser: die Zeichenfläche lässt sich übergeben, die Seite kommt von pdf.js.
import type { PageViewport, PDFPageProxy } from 'pdfjs-dist'
import type { Rect } from './model.ts'

export type MakeCanvas = (w: number, h: number) => HTMLCanvasElement
export interface RenderOptions {
  /** Gewünschte Punkte je Zoll; kleiner, wenn sonst eine der Grenzen überschritten würde */
  dpi: number
  maxPixels?: number; maxSide?: number
  /** Drehung der Seite anwenden (Vorgabe ja) */
  rotate?: boolean
  /** Anmerkungen und Formularfelder mit ihrer gespeicherten Darstellung zeichnen (Vorgabe ja) */
  annots?: boolean
  /** Angefangene Bildpunkte am Rand: ceil nimmt sie mit (Vorgabe) */
  round?: 'ceil' | 'round'
  /** Bildpunkte werden danach gelesen: Fläche im Speicher statt auf der Grafikkarte */
  read?: boolean
  /** Nur dieser Ausschnitt, in PDF-Koordinaten; Grenzen gelten für den Ausschnitt */
  rect?: Rect
  /** Auch zeichnen, wenn der Tab verdeckt ist: pdf.js wartet sonst auf das nächste Bild, das der Browser dann nie anfordert */
  hidden?: boolean
  /** Sichtbare Ebenen, sonst die von pdf.js gewählten */
  layers?: ReturnType<import('pdfjs-dist').PDFDocumentProxy['getOptionalContentConfig']>
  signal?: AbortSignal
  canvas?: MakeCanvas
}
export interface Rendered {
  canvas: HTMLCanvasElement; width: number; height: number
  /** Tatsächliche Auflösung */
  dpi: number
  /** Bezug zwischen Bildpunkten und PDF-Koordinaten */
  viewport: PageViewport
  /** Seite in Punkt, wie gezeichnet (mit oder ohne Drehung) */
  size: { w: number; h: number }
}

const domCanvas: MakeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }
export const freeCanvas = (c: HTMLCanvasElement) => { c.width = c.height = 0 }
const tabHidden = () => typeof document !== 'undefined' && document.hidden

/** Bringt der Druckmodus dieselben Anmerkungen? Nur dann darf er die Bildschirmdarstellung ersetzen. */
async function printsAlike(page: PDFPageProxy) {
  const ids = (l: { id?: string }[]) => l.map(a => a.id).join()
  return ids(await page.getAnnotations({ intent: 'display' })) === ids(await page.getAnnotations({ intent: 'print' }))
}

/** Zeichnet eine Seite auf weißem Grund. Der Aufrufer gibt die Fläche mit freeCanvas frei; null nur, wenn rect außerhalb der Seite liegt. */
export async function renderPage(page: PDFPageProxy, opt: RenderOptions & { rect: Rect }): Promise<Rendered | null>
export async function renderPage(page: PDFPageProxy, opt: RenderOptions): Promise<Rendered>
export async function renderPage(page: PDFPageProxy, opt: RenderOptions): Promise<Rendered | null> {
  const { signal, annots = true, maxPixels = Infinity, maxSide = Infinity } = opt
  signal?.throwIfAborted()
  const turn = opt.rotate === false ? { rotation: 0 } : {}
  const one = page.getViewport({ scale: 1, ...turn })
  let x = 0, y = 0, w = one.width, h = one.height
  if (opt.rect) {
    const b = toImage(one.transform, opt.rect)
    x = Math.max(0, b.x); y = Math.max(0, b.y)
    w = Math.min(one.width, b.x + b.w) - x; h = Math.min(one.height, b.y + b.h) - y
    if (!(w > 0.01 && h > 0.01)) return null
  }
  const scale = Math.min(opt.dpi / 72, Math.sqrt(maxPixels / Math.max(1, w * h)), maxSide / Math.max(w, h))
  const fit = opt.round === 'round' ? Math.round : Math.ceil
  // Ausschnitt auf ganze Bildpunkte nach außen, sonst fehlt am Rand ein Streifen
  const ox = Math.floor(x * scale + 1e-6), oy = Math.floor(y * scale + 1e-6)
  const vp = page.getViewport({ scale, ...turn, ...(opt.rect ? { offsetX: -ox, offsetY: -oy } : {}) })
  const width = Math.max(1, opt.rect ? Math.ceil((x + w) * scale - 1e-6) - ox : fit(vp.width))
  const height = Math.max(1, opt.rect ? Math.ceil((y + h) * scale - 1e-6) - oy : fit(vp.height))
  const canvas = (opt.canvas ?? domCanvas)(width, height)
  try {
    if (opt.read && !canvas.getContext('2d', { willReadFrequently: true })) throw new Error('canvas')
    const alike = !!opt.hidden && (!annots || await printsAlike(page).catch(() => false))
    for (;;) {
      signal?.throwIfAborted()
      const print = alike && tabHidden()
      const task = page.render({
        canvas, viewport: vp, annotationMode: annots ? 1 : 0, background: 'rgb(255,255,255)',
        ...(print ? { intent: 'print' } : {}), ...(opt.layers ? { optionalContentConfigPromise: opt.layers } : {}),
      })
      let again = false
      const stop = () => task.cancel(), hide = () => { if (tabHidden()) { again = true; task.cancel() } }
      signal?.addEventListener('abort', stop, { once: true })
      if (alike && !print && typeof document !== 'undefined') document.addEventListener('visibilitychange', hide)
      try { await task.promise } catch (e) {
        signal?.throwIfAborted()
        if (!again) throw e
        // Neu setzen leert die Fläche und verwirft den halben Zustand
        canvas.width = width
        continue
      } finally {
        signal?.removeEventListener('abort', stop)
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hide)
      }
      signal?.throwIfAborted()
      return { canvas, width, height, dpi: scale * 72, viewport: vp, size: { w: one.width, h: one.height } }
    }
  } catch (e) { freeCanvas(canvas); throw e } finally { page.cleanup() }
}

export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

export const canvasBytes = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Uint8Array>((ok, no) => c.toBlob(b => b ? void b.arrayBuffer().then(a => ok(new Uint8Array(a)), no) : no(new Error('canvas')), type, q))

/** Text bleibt als PNG scharf; ein Foto oder Scan wäre so zu groß und wird JPEG */
export async function canvasSmall(c: HTMLCanvasElement, quality: number): Promise<{ mime: 'image/png' | 'image/jpeg'; data: Uint8Array }> {
  const png = await canvasBytes(c, 'image/png')
  return png.length <= 2e6 ? { mime: 'image/png', data: png } : { mime: 'image/jpeg', data: await canvasBytes(c, 'image/jpeg', quality) }
}

/** Bilddatei → RGBA; null, wenn der Browser sie nicht lesen kann oder sie zu groß ist. upright: Drehung aus EXIF anwenden */
export async function decodeImage(bytes: Uint8Array, mime: string, upright = false, maxPixels = 60e6, make: MakeCanvas = domCanvas): Promise<Pixels | null> {
  try {
    // Ohne Farbanpassung und (außer upright) ohne Drehung nach EXIF: Die Bildpunkte müssen an ihrer Stelle bleiben
    const img = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), { imageOrientation: upright ? 'from-image' : 'none', colorSpaceConversion: 'none' } as unknown as ImageBitmapOptions)
    if (img.width * img.height > maxPixels) { img.close(); return null }
    const c = make(img.width, img.height)
    try {
      const ctx = c.getContext('2d', { willReadFrequently: true })
      if (!ctx) { img.close(); return null }
      ctx.drawImage(img, 0, 0); img.close()
      const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height)
      return { data, width, height }
    } finally { freeCanvas(c) }
  } catch { return null }
}

export async function encodeImage({ data, width, height }: Pixels, quality: number, make: MakeCanvas = domCanvas): Promise<Uint8Array> {
  const c = make(width, height)
  try {
    const ctx = c.getContext('2d')
    if (!ctx) throw new Error('canvas')
    ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
    return await canvasBytes(c, 'image/jpeg', quality)
  } finally { freeCanvas(c) }
}

/** Rechteck aus PDF-Koordinaten in Bildpunkte (Ursprung oben links), t = viewport.transform */
export function toImage(t: number[], r: Rect): Rect {
  const at = (x: number, y: number) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]
  const [x1, y1] = at(r.x, r.y), [x2, y2] = at(r.x + r.w, r.y + r.h)
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
}
// [/feature:pdfedit]
