// [feature:pdfconvert]
// PDF-Editor: PDF aus Bildern, je Bild eine Seite. Ohne Browser; Drehung nach EXIF, WebP und Verkleinern erledigt vorher office/images.ts.
import { PDFDocument, type PDFImage, PDFName, PDFRawStream, type PDFRef } from 'pdf-lib'
import { mm, PAPER } from './pages2.ts'

export interface ImageSource { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png'; w: number; h: number }
export interface ImagesOptions {
  /** 'image': Seite so groß wie das Bild, sonst ein Blatt aus PAPER ('a4', 'letter' …) */
  size: string
  /** auto: je Bild nach dessen Seitenverhältnis; ohne Wirkung bei size 'image' */
  orientation: 'auto' | 'portrait' | 'landscape'
  /** Rand in mm, rundum */
  margin: number
  /** Nur für size 'image': Bildpunkte je Zoll */
  dpi?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}
/** index: das Bild, an dem es liegt (ab 0) */
export class ImagesError extends Error {
  code: 'empty' | 'size' | 'image'; index?: number
  constructor(code: ImagesError['code'], index?: number) { super(`images: ${code}${index === undefined ? '' : ` (${index + 1})`}`); this.name = 'ImagesError'; this.code = code; this.index = index }
}

/** Kleinste und größte Seitenlänge, die alle Betrachter anzeigen (ISO 32000, Anhang C) */
const MIN = 3, MAX = 14400
export interface Placed { w: number; h: number; x: number; y: number; iw: number; ih: number }
/** Seitengröße und Lage des Bilds darauf, in Punkt */
export function placeImage(pw: number, ph: number, o: Pick<ImagesOptions, 'size' | 'orientation' | 'margin' | 'dpi'>): Placed {
  const m = Math.max(0, mm(Number.isFinite(o.margin) ? o.margin : 0))
  if (o.size.toLowerCase() === 'image') {
    const dpi = o.dpi && o.dpi > 0 ? o.dpi : 96, edge = Math.min(m, MAX / 4), k = Math.min(72 / dpi, (MAX - 2 * edge) / Math.max(pw, ph)), iw = pw * k, ih = ph * k
    const w = Math.max(MIN, iw + 2 * edge), h = Math.max(MIN, ih + 2 * edge)
    return { w, h, x: (w - iw) / 2, y: (h - ih) / 2, iw, ih }
  }
  const p = PAPER.find(x => x.id.toLowerCase() === o.size.toLowerCase())
  if (!p) throw new ImagesError('size')
  const wide = o.orientation === 'landscape' || (o.orientation === 'auto' && pw > ph), w = wide ? p.h : p.w, h = wide ? p.w : p.h
  // Ein zu großer Rand ließe keinen Platz für das Bild
  const edge = Math.min(m, 0.45 * Math.min(w, h)), k = Math.min((w - 2 * edge) / pw, (h - 2 * edge) / ph), iw = pw * k, ih = ph * k
  return { w, h, x: (w - iw) / 2, y: (h - ih) / 2, iw, ih }
}

/** PNG ohne Durchsichtigkeit unverändert übernehmen: PDF versteht dieselbe Verdichtung. pdf-lib entpackt sonst jedes Bild, was bei Fotos viel Speicher braucht und die Datei vergrößert. null: geht nicht. */
export function rawPng(doc: PDFDocument, b: Uint8Array): { ref: PDFRef; width: number; height: number } | null {
  if (b.length < 45 || ![137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => b[i] === x)) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), data: Uint8Array[] = []
  let palette: Uint8Array | null = null, end = false
  const width = v.getUint32(16), height = v.getUint32(20), bits = b[24], type = b[25]
  if (!(width && height) || ![0, 2, 3].includes(type) || b[28]) return null
  for (let i = 8; i + 12 <= b.length && !end;) {
    const n = v.getUint32(i), id = String.fromCharCode(...b.subarray(i + 4, i + 8)), part = b.subarray(i + 8, i + 8 + n)
    if (i + 12 + n > b.length || id === 'tRNS') return null
    if (id === 'PLTE') palette = part; else if (id === 'IDAT') data.push(part); else if (id === 'IEND') end = true
    i += 12 + n
  }
  if (!end || !data.length || (type === 3 && !palette?.length)) return null
  const all = new Uint8Array(data.reduce((s, p) => s + p.length, 0)), colors = type === 2 ? 3 : 1
  let at = 0
  for (const p of data) { all.set(p, at); at += p.length }
  const ctx = doc.context
  const space = type === 3 ? ['Indexed', 'DeviceRGB', Math.floor(palette!.length / 3) - 1, ctx.register(ctx.flateStream(palette!))] : type === 2 ? 'DeviceRGB' : 'DeviceGray'
  const dict = ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: bits, ColorSpace: space, Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: colors, BitsPerComponent: bits, Columns: width } } as never)
  return { ref: ctx.register(PDFRawStream.of(dict as never, all)), width, height }
}

/** Je Bild eine Seite, mittig und eingepasst. Es gelten die Maße aus der Bilddatei; w und h dienen nur der Vorschau. */
export async function imagesToPdf(images: ImageSource[], o: ImagesOptions): Promise<Uint8Array> {
  if (!images.length) throw new ImagesError('empty')
  placeImage(1, 1, o) // unbekannte Blattgröße gleich melden, nicht erst als Fehler eines Bilds
  const doc = await PDFDocument.create()
  for (const [i, f] of images.entries()) {
    o.signal?.throwIfAborted()
    let img: { ref: PDFRef; width: number; height: number }
    try {
      const png = f.mime === 'image/png' ? rawPng(doc, f.bytes) : null
      if (png) img = png
      else {
        const e: PDFImage = f.mime === 'image/png' ? await doc.embedPng(f.bytes) : await doc.embedJpg(f.bytes)
        await e.embed() // sofort schreiben, sonst blieben alle entpackten Bilder bis zum Ende im Speicher
        img = e
      }
      if (!(img.width > 0 && img.height > 0)) throw new Error('size')
    } catch { throw new ImagesError('image', i) }
    const p = placeImage(img.width, img.height, o), page = doc.addPage([p.w, p.h]), n = (x: number) => String(Math.round(x * 1e4) / 1e4)
    page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im: img.ref } }))
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(`q ${n(p.iw)} 0 0 ${n(p.ih)} ${n(p.x)} ${n(p.y)} cm /Im Do Q`)))
    o.onProgress?.(i + 1, images.length)
  }
  o.signal?.throwIfAborted()
  return doc.save()
}

/** Ein Dateiname, den die Ablage annimmt: nicht leer, ohne Schrägstriche, kein Punktname */
export const nameOk = (name: string) => { const n = name.trim(); return n !== '' && n.length <= 200 && !/[\\/]/.test(n) && n !== '.' && n !== '..' }
/** Der Name mit genau einer Endung „.pdf“ */
export const pdfNamed = (name: string) => name.trim().replace(/\.pdf$/i, '') + '.pdf'
// [/feature:pdfconvert]
