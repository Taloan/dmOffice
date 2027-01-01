// Bild, Diagramm, SmartArt oder Form für die Zwischenablage: HTML mit Kennung und Bild, dazu eine PNG-Datei, damit das Kopierte auch in Dokumenten und fremden Programmen ankommt.
// Diagramm und SmartArt führen zusätzlich ihre Beschreibung mit; ein Dokument, das sie versteht, zeichnet sie selbst (doc/figureClip.ts).
import type { ReactElement } from 'react'
import type { Value } from './formula.ts'
import { type ImageFile, type Pic, picHtml, toBase64 } from './images.ts'
import type { Sheet } from './table.ts'
import { featureOn } from '../api'
import { ChartFace } from './ChartView' // [feature:tablecharts]
import { SmartArtView } from './SmartArtView' // [feature:tablesmartart]
// [feature:docchart]
import { figureOf } from './doc/figureClip.ts'
import { okData, okDef, okSize, sheetOf } from './doc/figureData.ts'
import { lang } from '../i18n'
// [/feature:docchart]

export interface PicSource { pic: Pic; file?: ImageFile; token: string; sheet: Sheet; vals: Map<string, Value> | undefined; theme?: string[]; /** Stand eines Kontrollkästchens */ state?: number }

const MAX_SIDE = 4000
/** Gezeichnetes in Originalgröße; null: nichts davon ist zeichenbar */
function face({ pic: p, sheet, vals, theme, state }: PicSource): ReactElement | null {
  void [sheet, vals, theme, state] // je nach Schalter braucht nicht jede Art alles
  if (p.ch) return <ChartFace chart={p.ch} sheet={sheet} vals={vals} w={p.w} h={p.h} /> // [feature:tablecharts]
  if (p.sa) return <SmartArtView sa={p.sa} w={p.w} h={p.h} /> // [feature:tablesmartart]
  return null
}
const XHTML = 'xmlns="http://www.w3.org/1999/xhtml"'
/** Eigenständiges SVG: mit Namensraum, auch für Text und Kästchen darin */
export function standalone(markup: string, w: number, h: number): string {
  const svg = markup.startsWith('<svg') ? markup : `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`
  return svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/(<foreignObject[^>]*>)<div /g, `$1<div ${XHTML} `)
}
async function png(src: string, draw: (img: HTMLImageElement) => { w: number; h: number; x: number; y: number; W: number; H: number }): Promise<Blob> {
  const img = new Image(); img.src = src; await img.decode()
  const { w, h, x, y, W, H } = draw(img), k = Math.min(1, MAX_SIDE / Math.max(w, h)), canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k))
  canvas.getContext('2d')!.drawImage(img, x * k, y * k, W * k, H * k)
  const blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok, 'image/png'))
  if (!blob) throw new Error('png')
  return blob
}
/** Das Sichtbare als PNG: Gezeichnetes in doppelter Auflösung, von einem Bild der Ausschnitt */
async function picture(s: PicSource): Promise<Blob> {
  const { pic: p, file } = s
  if (file) { const [l, t, r, b] = p.crop ?? [0, 0, 0, 0]; return png(`data:${file.mime};base64,${file.data}`, i => ({ w: i.naturalWidth * (1 - l - r), h: i.naturalHeight * (1 - t - b), x: -l * i.naturalWidth, y: -t * i.naturalHeight, W: i.naturalWidth, H: i.naturalHeight })) }
  const el = face(s)
  if (!el) throw new Error('face')
  const { renderToStaticMarkup } = await import('react-dom/server'), svg = standalone(renderToStaticMarkup(el), p.w, p.h), w = p.w * 2, h = p.h * 2
  // Als data:, nicht als blob: Sonst gibt der Browser eine Fläche mit HTML darin (Text in Formen) nicht heraus
  return png(`data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`, () => ({ w, h, x: 0, y: 0, W: w, H: h }))
}

/** HTML zum Kopierten; img: das fertige PNG von Gezeichnetem */
export function clipHtml(s: PicSource, img?: string): string {
  const inner = picHtml(s.token, s.file ?? (img ? { name: '', mime: 'image/png', data: img } : undefined), s.pic)
  // [feature:docchart]
  const f = featureOn('docchart') ? figureOf(s.pic, s.sheet, s.vals, lang) : null
  if (f) return `<div data-chartfig="${f.json}" data-w="${f.w}" data-h="${f.h}">${inner}</div>`
  // [/feature:docchart]
  return inner
}
// [feature:docchart]
/** Diagramm oder SmartArt aus dem HTML der Zwischenablage als PNG; null: keines darin oder eines, dessen Daten nur in seinem Dokument stehen */
export function figurePng(html: string | undefined): Promise<Blob> | null {
  if (!html || !html.includes('data-chartfig')) return null
  const el = new DOMParser().parseFromString(html, 'text/html').querySelector<HTMLElement>('[data-chartfig]')
  try {
    const x = JSON.parse(el?.dataset.chartfig ?? ''), w = Number(el!.dataset.w), h = Number(el!.dataset.h), data = String(x.data ?? '')
    if (x.table || !okDef(x.def) || !okSize(w) || !okSize(h) || !okData(data)) return null
    const own = sheetOf(data), pic = { f: '', r: 0, c: 0, x: 0, y: 0, w, h, ...(x.kind === 'chart' ? { ch: x.def } : { sa: x.def }) } as Pic
    return picture({ pic, token: '', sheet: own.sheet, vals: own.vals })
  } catch { return null }
}
// [/feature:docchart]
/** Bild und HTML in die Zwischenablage. Liefert das PNG von Gezeichnetem als Base64; wirft, wenn der Browser es nicht zulässt oder still() inzwischen falsch ist */
export async function writeClip(s: PicSource, still: () => boolean): Promise<string | undefined> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('clipboard')
  // Der Aufruf muss gleich nach dem Klick kommen, die Inhalte dürfen nachkommen
  const made = picture(s).then(async blob => { if (!still()) throw new Error('late'); return { blob, data: s.file ? undefined : toBase64(new Uint8Array(await blob.arrayBuffer())) } })
  const html = made.then(m => new Blob([clipHtml(s, m.data)], { type: 'text/html' })), image = made.then(m => m.blob)
  html.catch(() => {}); image.catch(() => {})
  await navigator.clipboard.write([new ClipboardItem({ 'text/html': html, 'image/png': image })])
  return (await made).data
}
