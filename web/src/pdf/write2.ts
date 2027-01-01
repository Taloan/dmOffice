// [feature:pdfannot2]
// PDF-Editor: Formen, Stempel, Bilder und Unterschriften in die Datei schreiben, Anmerkungen einbetten (flach machen). pdf-lib, ohne Browser.
import { concatTransformationMatrix, drawObject, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFPage, PDFRef, PDFStream, PDFString, popGraphicsState, pushGraphicsState, StandardFonts } from 'pdf-lib'
import { rgb } from './model.ts'
import { decodeImage, type ExtraAnnot, shapeBounds, shapeContent, type ShapeAnnot, type StampAnnot } from './shapes.ts'

type Img = Awaited<ReturnType<PDFDocument['embedPng']>>
export interface Ctx2 { bold?: Awaited<ReturnType<PDFDocument['embedFont']>>; imgs: Map<string, Img> }

const f = (n: number) => String(Math.round(n * 100) / 100)
const WIN = /^[ -~ -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]$/

function addTo(doc: PDFDocument, page: PDFPage, d: PDFDict) {
  const ref = doc.context.register(d)
  let list = page.node.Annots()
  if (!list) { list = doc.context.obj([]); page.node.set(PDFName.of('Annots'), list) }
  list.push(ref)
}
const form = (doc: PDFDocument, b: { x: number; y: number; w: number; h: number }, content: string, res: Record<string, unknown> = {}) =>
  doc.context.register(doc.context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [b.x, b.y, b.x + b.w, b.y + b.h], Resources: res as never }))

async function image(doc: PDFDocument, ctx: Ctx2, url: string): Promise<Img | null> {
  const hit = ctx.imgs.get(url)
  if (hit) return hit
  const dec = decodeImage(url)
  if (!dec) return null
  const img = dec.mime === 'image/png' ? await doc.embedPng(dec.bytes) : await doc.embedJpg(dec.bytes)
  ctx.imgs.set(url, img)
  return img
}

function shape(doc: PDFDocument, page: PDFPage, a: ShapeAnnot, base: Record<string, unknown>) {
  const [r, g, b] = rgb(a.color), box = shapeBounds(a), fill = a.fill ? rgb(a.fill) : null
  const d: Record<string, unknown> = { ...base, Rect: [box.x, box.y, box.x + box.w, box.y + box.h], BS: { W: a.width, S: 'S' } }
  const p = a.pts
  if (a.shape === 'line' || a.shape === 'arrow') {
    d.Subtype = 'Line'; d.L = [p[0], p[1], p[2], p[3]]; d.LE = ['None', a.shape === 'arrow' ? 'ClosedArrow' : 'None']
  } else if (a.shape === 'polygon') { d.Subtype = 'Polygon'; d.Vertices = p.map(Number) }
  else {
    d.Subtype = a.shape === 'rect' ? 'Square' : 'Circle'
    const pad = Math.max(a.width / 2, 0.5)
    d.RD = [pad, pad, pad, pad]
  }
  if (fill && a.shape !== 'line' && a.shape !== 'arrow') d.IC = fill
  d.AP = { N: form(doc, box, shapeContent(a, [r, g, b], fill)) }
  addTo(doc, page, doc.context.obj(d as never) as unknown as PDFDict)
}

async function stamp(doc: PDFDocument, page: PDFPage, a: StampAnnot, base: Record<string, unknown>, ctx: Ctx2) {
  const r = a.rect, d: Record<string, unknown> = { ...base, Subtype: 'Stamp', Rect: [r.x, r.y, r.x + r.w, r.y + r.h], Contents: PDFHexString.fromText(a.label || 'Stamp') }
  const [cr, cg, cb] = rgb(a.color), col = `${f(cr)} ${f(cg)} ${f(cb)}`
  const img = a.image ? await image(doc, ctx, a.image) : null
  if (img) {
    d.AP = { N: form(doc, r, `q ${f(r.w)} 0 0 ${f(r.h)} ${f(r.x)} ${f(r.y)} cm /Im Do Q`, { XObject: { Im: img.ref } }) }
  } else {
    const font = ctx.bold ??= await doc.embedFont(StandardFonts.HelveticaBold)
    const ok = new Set(font.getCharacterSet())
    const label = [...(a.label || '')].map(ch => ok.has(ch.codePointAt(0)!) || WIN.test(ch) ? ch : '?').join('')
    const line = Math.max(1.5, r.h * 0.06), pad = line + r.h * 0.1
    let size = Math.max(4, r.h * 0.5)
    const w1 = font.widthOfTextAtSize(label, size)
    if (w1 > r.w - 2 * pad) size = Math.max(3, size * (r.w - 2 * pad) / w1)
    const tw = font.widthOfTextAtSize(label, size)
    const content = `${col} RG ${f(line)} w 1 j ${f(r.x + line / 2)} ${f(r.y + line / 2)} ${f(r.w - line)} ${f(r.h - line)} re S\n` +
      `BT ${col} rg /Hb ${f(size)} Tf ${f(r.x + (r.w - tw) / 2)} ${f(r.y + (r.h - size * 0.72) / 2)} Td ${font.encodeText(label).toString()} Tj ET`
    d.AP = { N: form(doc, r, content, { Font: { Hb: font.ref } }) }
  }
  addTo(doc, page, doc.context.obj(d as never) as unknown as PDFDict)
}

/** Schreibt eine der neuen Arten; false, wenn die Anmerkung nicht dazu gehört */
export async function annotate2(doc: PDFDocument, page: PDFPage, a: { kind: string }, author: string, ctx: Ctx2): Promise<boolean> {
  const x = a as ExtraAnnot
  if (x.kind === 'image') {
    const img = await image(doc, ctx, x.data)
    if (img) page.drawImage(img, { x: x.rect.x, y: x.rect.y, width: x.rect.w, height: x.rect.h })
    return true
  }
  if (x.kind !== 'shape' && x.kind !== 'stamp') return false
  const [r, g, b] = rgb(x.color)
  const base = { Type: 'Annot', C: [r, g, b], F: 4, T: PDFHexString.fromText(author), M: PDFString.fromDate(x.at ? new Date(x.at) : new Date()), NM: PDFString.of(x.id) }
  if (x.kind === 'shape') shape(doc, page, x, base); else await stamp(doc, page, x, base, ctx)
  return true
}

const SKIP = new Set(['Widget', 'Link', 'Popup'])
/** Anmerkungen mit Erscheinungsbild werden Teil des Seiteninhalts, die Anmerkung entfällt; Felder, Links und Anmerkungen ohne Erscheinungsbild bleiben. Liefert die Anzahl. */
export function flattenAnnots(doc: PDFDocument, pages: PDFPage[]): number {
  let count = 0
  for (const page of pages) {
    const list = page.node.Annots()
    if (!list) continue
    const keep: unknown[] = []
    for (let i = 0; i < list.size(); i++) {
      const raw = list.get(i), d = list.lookupMaybe(i, PDFDict)
      if (!d) { keep.push(raw); continue }
      const sub = d.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText() ?? ''
      if (SKIP.has(sub)) { keep.push(raw); continue }
      const flags = d.lookupMaybe(PDFName.of('F'), PDFNumber)?.asNumber() ?? 0
      if (flags & (2 | 32)) { count++; continue } // unsichtbar: entfällt, ohne etwas zu zeichnen
      const ap = d.lookupMaybe(PDFName.of('AP'), PDFDict), nRef = ap?.get(PDFName.of('N'))
      const stream = nRef instanceof PDFRef ? doc.context.lookup(nRef) : undefined
      const rect = d.lookupMaybe(PDFName.of('Rect'), PDFArray)
      if (!(stream instanceof PDFStream) || !rect || !(nRef instanceof PDFRef)) { keep.push(raw); continue }
      const bbox = stream.dict.lookupMaybe(PDFName.of('BBox'), PDFArray)
      if (!bbox) { keep.push(raw); continue }
      const bb = nums(bbox), rc = nums(rect), m = nums(stream.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray)) ?? [1, 0, 0, 1, 0, 0]
      if (!bb || !rc || bb.length < 4 || rc.length < 4) { keep.push(raw); continue }
      const corners: [number, number][] = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[0], bb[3]], [bb[2], bb[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
      const tx0 = Math.min(...corners.map(c => c[0])), tx1 = Math.max(...corners.map(c => c[0])), ty0 = Math.min(...corners.map(c => c[1])), ty1 = Math.max(...corners.map(c => c[1]))
      const rx0 = Math.min(rc[0], rc[2]), rx1 = Math.max(rc[0], rc[2]), ry0 = Math.min(rc[1], rc[3]), ry1 = Math.max(rc[1], rc[3])
      const sx = tx1 - tx0 > 0 ? (rx1 - rx0) / (tx1 - tx0) : 1, sy = ty1 - ty0 > 0 ? (ry1 - ry0) / (ty1 - ty0) : 1
      const name = page.node.newXObject('Fl', nRef)
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, rx0 - tx0 * sx, ry0 - ty0 * sy), drawObject(name), popGraphicsState())
      count++
    }
    if (keep.length === list.size()) continue
    if (keep.length) page.node.set(PDFName.of('Annots'), doc.context.obj(keep as never))
    else page.node.delete(PDFName.of('Annots'))
  }
  return count
}
function nums(a: PDFArray | undefined | null): number[] | null {
  if (!a) return null
  const out: number[] = []
  for (let i = 0; i < a.size(); i++) { const n = a.lookupMaybe(i, PDFNumber); if (!n) return null; out.push(n.asNumber()) }
  return out
}
// [/feature:pdfannot2]
