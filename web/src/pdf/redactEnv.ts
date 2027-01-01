// [feature:pdfprotect]
// PDF-Editor Schwärzen: was dafür den Browser braucht (Seite als Bild, JPEG entpacken, Sichtvergleich vorher/nachher)
import { openPdf, type PDFDocumentProxy } from './engine'
import type { Rect } from './model.ts'
import { leftInside, type RedactEnv, sameLook } from './redact.ts'
import type { Patch } from './redactMarks.ts'
import { canvasSmall, decodeImage, encodeImage, freeCanvas, renderPage } from './render.ts'

const MAX_PX = 24e6
type Done = { ctx: CanvasRenderingContext2D; w: number; h: number; boxes: number[][]; box: (r: Rect) => number[]; at: (x: number, y: number) => number[] }

/** Zeichnet eine Seite ohne ihre Drehung; boxes sind die Bereiche in Bildpunkten */
async function draw(doc: PDFDocumentProxy, page: number, rects: Rect[], dpi: number, max: number, annots: boolean): Promise<Done> {
  const { canvas, viewport: vp, width: w, height: h } = await renderPage(await doc.getPage(page + 1), { dpi, maxPixels: max, maxSide: 16000, rotate: false, annots, round: 'round', read: true })
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  const box = (r: Rect) => {
    const [x1, y1] = vp.convertToViewportPoint(r.x, r.y), [x2, y2] = vp.convertToViewportPoint(r.x + r.w, r.y + r.h)
    return [Math.floor(Math.min(x1, x2)), Math.floor(Math.min(y1, y2)), Math.ceil(Math.max(x1, x2)), Math.ceil(Math.max(y1, y2))]
  }
  return { ctx, w, h, boxes: rects.map(box), box, at: (x, y) => vp.convertToViewportPoint(x, y) as number[] }
}
const free = (d: Done) => freeCanvas(d.ctx.canvas)

/** close() gibt die für die Prüfung geöffneten Dateien wieder frei */
export function browserEnv(onPage?: RedactEnv['onPage']): { env: RedactEnv; close: () => void } {
  const open = new Map<Uint8Array, Promise<PDFDocumentProxy>>()
  const docOf = (b: Uint8Array) => { let d = open.get(b); if (!d) open.set(b, d = openPdf(b)); return d }
  return {
    close: () => { for (const d of open.values()) void d.then(x => x.destroy(), () => undefined); open.clear() },
    env: {
      onPage,
      async raster(bytes, page, rects, dpi) {
        const d = await draw(await docOf(bytes), page, rects, dpi, MAX_PX, false)
        try {
          d.ctx.setTransform(1, 0, 0, 1, 0, 0); d.ctx.globalAlpha = 1; d.ctx.globalCompositeOperation = 'source-over'; d.ctx.fillStyle = '#000'
          d.ctx.strokeStyle = '#000'; d.ctx.lineWidth = 1
          rects.forEach((r: Patch, i) => {
            const [x1, y1, x2, y2] = d.boxes[i], q = r.quad
            if (!q) { d.ctx.fillRect(x1, y1, x2 - x1, y2 - y1); return }
            d.ctx.beginPath()
            for (let k = 0; k < 8; k += 2) { const [x, y] = d.at(q[k], q[k + 1]); if (k) d.ctx.lineTo(x, y); else d.ctx.moveTo(x, y) }
            d.ctx.closePath(); d.ctx.fill(); d.ctx.stroke()
          })
          const { mime, data } = await canvasSmall(d.ctx.canvas, 0.9)
          return mime === 'image/png' ? { png: data, width: d.w, height: d.h } : { jpg: data, width: d.w, height: d.h }
        } finally { free(d) }
      },
      decodeJpeg: bytes => decodeImage(bytes, 'image/jpeg'),
      encodeJpeg: p => encodeImage(p, 0.92),
      async same(before, after, page, rects, keep) {
        const [a, b] = [await draw(await docOf(before), page, rects, 110, 2.5e6, true), await draw(await docOf(after), page, rects, 110, 2.5e6, true)]
        try {
          if (a.w !== b.w || a.h !== b.h) return false
          const pa = a.ctx.getImageData(0, 0, a.w, a.h).data, pb = b.ctx.getImageData(0, 0, b.w, b.h).data
          if (!sameLook(pa, pb, a.w, a.h, a.boxes)) return false
          // Buchstaben ragen oft etwas über ihren Kasten hinaus
          return leftInside(pa, pb, a.w, a.h, a.boxes, keep.map(r => { const g = 0.15 * Math.max(r.w, r.h); return a.box({ x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g }) })) ? 'rest' : true
        } finally { free(a); free(b) }
      },
    },
  }
}
// [/feature:pdfprotect]
