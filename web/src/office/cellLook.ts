// [feature:cellformat]
// Aussehen von Zellen, das Raster, Druck und Dokument gemeinsam haben: Linienarten, Diagonalen, hoch- und tiefgestellte Schrift. Ohne Oberfläche.
import { cellFormats, isHex, type Line, type Style } from './table.ts'

/** Farbe von Linien ohne eigene Angabe */
export const INK = '#1b1b1b'
/** Linienarten in der Reihenfolge der Auswahl; name: Bezeichnung in Excel-Dateien */
export const LINES: { n: Line; name: string; w: number; css: 'solid' | 'dashed' | 'dotted' | 'double'; dash?: number[] }[] = [
  { n: 7, name: 'hair', w: 1, css: 'dotted', dash: [1, 1] },
  { n: 5, name: 'dotted', w: 1, css: 'dotted', dash: [2, 2] },
  { n: 11, name: 'dashDotDot', w: 1, css: 'dashed', dash: [8, 2, 2, 2, 2, 2] },
  { n: 9, name: 'dashDot', w: 1, css: 'dashed', dash: [8, 2, 2, 2] },
  { n: 4, name: 'dashed', w: 1, css: 'dashed', dash: [4, 2] },
  { n: 1, name: 'thin', w: 1, css: 'solid' },
  { n: 12, name: 'mediumDashDotDot', w: 2, css: 'dashed', dash: [9, 3, 3, 3, 3, 3] },
  { n: 13, name: 'slantDashDot', w: 2, css: 'dashed', dash: [10, 1, 5, 1] },
  { n: 10, name: 'mediumDashDot', w: 2, css: 'dashed', dash: [9, 3, 3, 3] },
  { n: 8, name: 'mediumDashed', w: 2, css: 'dashed', dash: [9, 3] },
  { n: 3, name: 'medium', w: 2, css: 'solid' },
  { n: 2, name: 'thick', w: 3, css: 'solid' },
  { n: 6, name: 'double', w: 3, css: 'double' },
]
const BY = new Map(LINES.map((x, i) => [x.n, { ...x, rank: i }]))
export const lineOf = (n: Line) => BY.get(n) ?? BY.get(1)!
/** Breite in Pixeln. Ohne den Schalter ist die dicke Linie wie bisher 2 Pixel breit, mit ihm hebt sie sich von der mittleren ab. */
export const lineWidth = (n: Line): number => n === 2 && !cellFormats.on ? 2 : lineOf(n).w
/** Welche von zwei Linien an derselben Kante gilt */
export const stronger = (a: Line | undefined, b: Line | undefined): boolean => (a ? lineOf(a).rank : -1) >= (b ? lineOf(b).rank : -1)
/** Hintergrund eines Streifens, der die Linie darstellt */
export function lineFill(n: Line, color: string | undefined, across: boolean): string {
  const l = lineOf(n), c = color ?? INK
  if (l.css === 'double') return `linear-gradient(${across ? 'to bottom' : 'to right'}, ${c} 1px, transparent 1px 2px, ${c} 2px)`
  if (!l.dash) return c
  let at = 0
  const stops = l.dash.flatMap((d, i) => { const from = at; at += d; return `${i % 2 ? 'transparent' : c} ${from}px ${at}px` })
  return `repeating-linear-gradient(${across ? 'to right' : 'to bottom'}, ${stops.join(', ')})`
}
/** CSS-Angabe für border */
export const lineCss = (n: Line, color: string | undefined): string => `${lineWidth(n)}px ${lineOf(n).css} ${color ?? INK}`
/** Diagonalen als Linien einer SVG-Fläche in der Größe der Zelle */
export function diagonals(s: Style | undefined): { x1: string; y1: string; x2: string; y2: string; stroke: string; strokeWidth: number; strokeDasharray?: string; transform?: string }[] {
  const out: ReturnType<typeof diagonals> = []
  for (const down of [true, false]) {
    const n = down ? s?.dd : s?.du
    if (!n) continue
    const l = lineOf(n), one = { x1: '0', y1: down ? '0' : '100%', x2: '100%', y2: down ? '100%' : '0', stroke: s!.dc ?? INK, ...(l.dash ? { strokeDasharray: l.dash.join(' ') } : {}) }
    if (l.css === 'double') out.push(...[-1, 1].map(d => ({ ...one, strokeWidth: 1, transform: `translate(0 ${d * 1.5})` })))
    else out.push({ ...one, strokeWidth: lineWidth(n) })
  }
  return out
}
export const diagonalSvg = (s: Style | undefined): string => {
  const l = diagonals(s)
  return l.length ? `<svg width="100%" height="100%" style="position:absolute;inset:0">${l.map(x => `<line x1="${x.x1}" y1="${x.y1}" x2="${x.x2}" y2="${x.y2}" stroke="${x.stroke}" stroke-width="${x.strokeWidth}"${x.strokeDasharray ? ` stroke-dasharray="${x.strokeDasharray}"` : ''}${x.transform ? ` transform="${x.transform}"` : ''}/>`).join('')}</svg>` : ''
}
/** Diagonalen als background-image, für Tabellenzellen im Dokument (durchgezogen) */
export const diagonalFill = (s: Style | undefined): string => ([['to top right', s?.dd], ['to bottom right', s?.du]] as [string, Line | undefined][]).flatMap(([to, n]) => {
  if (!n) return []
  const h = lineWidth(n) / 2, c = isHex(s!.dc) ? s!.dc : INK
  return [`linear-gradient(${to}, transparent calc(50% - ${h}px), ${c} calc(50% - ${h}px) calc(50% + ${h}px), transparent calc(50% + ${h}px))`]
}).join(', ')

/** Größe hoch- und tiefgestellter Schrift im Verhältnis zur vollen */
export const SMALL = .65
export const fontShare = (s: Style | undefined): number => s?.vp ? SMALL : 1
/** Verschiebung nach unten in Teilen der vollen Schriftgröße; die Zeile behält ihre Höhe */
export const vpShift = (s: Style | undefined): number => s?.vp === 'sup' ? -.2 : s?.vp === 'sub' ? .2 : 0
/** Blocksatz und verteilter Text: Zeile strecken? Die letzte eines Absatzes nur bei verteiltem Text, ein einzelnes Wort nie */
export const stretch = (s: Style | undefined, line: string, last: boolean): boolean => (s?.al === 'dist' || s?.al === 'justify' && !last) && /\S\s+\S/.test(line)
// [/feature:cellformat]
