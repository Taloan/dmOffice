// [feature:pdfedit]
// PDF-Editor: Drucken. Die Seiten werden mit hoher Auflösung gezeichnet und über einen unsichtbaren Rahmen gedruckt (wie print.ts der App);
// jede Seite behält ihr Format (Hoch-/Querformat, gedrehte Seiten), die Druckränder bleiben leer.
import { printHtml } from '../print'
import { openPdf } from './engine'
import { freeCanvas, renderPage } from './render.ts'

/** Punkte je Zoll beim Zeichnen für den Druck */
export const PRINT_DPI = 200
const MAX_SIDE = 7000

export interface PrintOptions { /** Nullbasierte Seiten; leer = alle */ pages?: number[]; onProgress?: (done: number, total: number) => void }

/** Seitenformate in Punkt, wie sie gedruckt werden */
export interface PrintPage { w: number; h: number }

/** CSS für Seiten verschiedener Formate: je Format eine benannte Seite (@page) */
export function printHtmlFor(sizes: PrintPage[], images: string[]): string {
  const keys = [...new Set(sizes.map(s => `${Math.round(s.w * 100)}x${Math.round(s.h * 100)}`))]
  const same = keys.length === 1
  const pt = (n: number) => `${Math.round(n * 100) / 100}pt`
  const rules = same
    ? `@page{size:${pt(sizes[0].w)} ${pt(sizes[0].h)};margin:0}`
    : '@page{margin:0}' + keys.map((k, i) => { const s = sizes[sizes.findIndex(x => `${Math.round(x.w * 100)}x${Math.round(x.h * 100)}` === k)]; return `@page f${i}{size:${pt(s.w)} ${pt(s.h)};margin:0}.f${i}{page:f${i}}` }).join('')
  const body = sizes.map((s, i) => {
    const cls = same ? '' : ` f${keys.indexOf(`${Math.round(s.w * 100)}x${Math.round(s.h * 100)}`)}`
    return `<div class="p${cls}" style="width:${pt(s.w)};height:${pt(s.h)}"><img src="${images[i]}" alt=""></div>`
  }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title></title><style>${rules}html,body{margin:0;padding:0;background:#fff}.p{break-after:page;page-break-after:always}.p:last-child{break-after:auto;page-break-after:auto}img{display:block;width:100%;height:100%}</style></head><body>${body}</body></html>`
}

/** Druckt die Seiten dieser PDF-Bytes (Anmerkungen und Formularwerte sind darin schon enthalten) */
export async function printPdf(bytes: Uint8Array, opt: PrintOptions = {}): Promise<number> {
  const doc = await openPdf(bytes)
  const urls: string[] = []
  try {
    const list = opt.pages?.length ? opt.pages.filter(n => n >= 0 && n < doc.numPages) : Array.from({ length: doc.numPages }, (_, i) => i)
    const sizes: PrintPage[] = []
    for (let k = 0; k < list.length; k++) {
      const page = await doc.getPage(list[k] + 1)
      const r = await renderPage(page, { dpi: PRINT_DPI, maxSide: MAX_SIDE })
      const blob = await new Promise<Blob | null>(ok => r.canvas.toBlob(ok, 'image/png'))
      freeCanvas(r.canvas)
      if (!blob) throw new Error('canvas')
      urls.push(URL.createObjectURL(blob)); sizes.push(r.size)
      opt.onProgress?.(k + 1, list.length)
    }
    await printHtml(printHtmlFor(sizes, urls))
    return list.length
  } finally {
    void doc.destroy()
    // Die Bilder werden im Druckrahmen gebraucht, bis der Druckdialog zu ist
    setTimeout(() => urls.forEach(u => URL.revokeObjectURL(u)), 5 * 60_000)
  }
}
// [/feature:pdfedit]
