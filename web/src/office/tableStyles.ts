// [feature:tableformat]
// Aussehen der Tabellenbereiche als Regeln: die 60 eingebauten Vorlagen (Hell, Mittel, Dunkel) nach den Farben des Designs und eigene aus einer
// Excel-Datei. Nichts davon steht in den Zellen, tableLook.ts rechnet es beim Zeichnen aus.
import type { TableStyle, TableStyleElement } from './runs.ts'
import { THEME } from './xlsx/format.ts'
import { tint } from './xlsx/tint.ts'
import { attr, scan } from './xlsx/xml.ts'

/** w Stärke (1 dünn, 2 mittel, 3 dick) */
export interface Edge { w: 1 | 2 | 3; k: 'solid' | 'double'; c: string }
/** v, h: Linien zwischen den Spalten und Zeilen des Teils */
export interface Part { b?: true; i?: true; u?: true; st?: true; c?: string; bg?: string; e?: Partial<Record<'t' | 'r' | 'b' | 'l' | 'v' | 'h', Edge>> }
export const PARTS = ['whole', 'col1', 'col2', 'row1', 'row2', 'last', 'first', 'head', 'total', 'headFirst', 'headLast', 'totalFirst', 'totalLast'] as const
export type PartName = typeof PARTS[number]
/** n: so viele Zeilen oder Spalten umfasst ein Streifen */
export interface TableRules { p: Partial<Record<PartName, Part>>; n: { row1: number; row2: number; col1: number; col2: number } }

/** Alle eingebauten Vorlagen in der Reihenfolge der Auswahl */
export const TABLE_STYLES: { n: string; group: 'light' | 'medium' | 'dark' }[] = ([['light', 'Light', 21], ['medium', 'Medium', 28], ['dark', 'Dark', 11]] as const).flatMap(([group, x, n]) => Array.from({ length: n }, (_, i) => ({ n: `TableStyle${x}${i + 1}`, group })))
export const DEFAULT_STYLE = 'TableStyleMedium2'

const W = 0, K = 1
function builtin(name: string, theme: string[]): TableRules | null {
  const m = /^TableStyle(Light|Medium|Dark)(\d{1,2})$/.exec(name), n = m ? Number(m[2]) : 0
  if (!m || n < 1 || n > { Light: 21, Medium: 28, Dark: 11 }[m[1]]!) return null
  const col = (i: number, t = 0) => tint(theme[i], t), edge = (w: Edge['w'], c: string, k: Edge['k'] = 'solid'): Edge => ({ w, k, c })
  // Je Reihe sieben: zuerst ohne Farbe, dann die sechs Akzente
  const at = (n - 1) % 7, A = at ? 3 + at : K, tone = (t: number, plain: number) => at ? col(A, t) : col(W, plain), main = col(A), white = col(W), black = col(K), b = true as const
  const box = (x: Edge) => ({ t: x, r: x, b: x, l: x }), out = (p: TableRules['p']): TableRules => ({ p, n: { row1: 1, row2: 1, col1: 1, col2: 1 } }), stripes = (bg: string) => ({ row1: { bg }, col1: { bg } })
  if (m[1] === 'Light') {
    const thin = edge(1, main)
    if (n <= 7) return out({ whole: { c: at ? col(A, -0.25) : black, e: { t: thin, b: thin } }, head: { b, e: { b: thin } }, total: { b, e: { t: thin } }, first: { b }, last: { b }, ...stripes(tone(0.8, -0.15)) })
    if (n <= 14) return out({ whole: { c: black, e: box(thin) }, head: { b, c: white, bg: main }, total: { b, e: { t: edge(3, main, 'double') } }, first: { b }, last: { b }, row1: { e: { t: thin } }, row2: { e: { t: thin } }, col1: { e: { l: thin } }, col2: { e: { l: thin } } })
    return out({ whole: { c: black, e: { ...box(thin), v: thin, h: thin } }, head: { b, e: { b: edge(2, main) } }, total: { b, e: { t: edge(3, main, 'double') } }, first: { b }, last: { b }, ...stripes(tone(0.8, -0.15)) })
  }
  if (m[1] === 'Medium') {
    const strong = { b, c: white, bg: main }
    if (n <= 7) { const soft = edge(1, at ? col(A, 0.4) : black); return out({ whole: { c: black, e: { ...box(soft), h: soft } }, head: strong, total: { b, e: { t: edge(3, main, 'double') } }, first: { b }, last: { b }, ...stripes(tone(0.8, -0.15)) }) }
    if (n <= 14) { const thin = edge(1, white), thick = edge(3, white); return out({ whole: { c: black, bg: tone(0.8, -0.15), e: { v: thin, h: thin } }, head: { ...strong, e: { b: thick } }, total: { ...strong, e: { t: thick } }, first: strong, last: strong, ...stripes(tone(0.6, -0.35)) }) }
    if (n <= 21) {
      const thin = edge(1, black), mid = edge(2, black)
      return out({ whole: { c: black, e: at ? { t: mid, b: mid } : { t: mid, b: mid, l: thin, r: thin, v: thin, h: thin } }, head: { ...strong, e: { b: mid } }, total: { e: { t: edge(3, black, 'double') } }, first: strong, last: strong, ...stripes(col(W, -0.15)) })
    }
    const soft = edge(1, at ? col(A, 0.4) : black)
    return out({ whole: { c: black, bg: tone(0.8, -0.15), e: { ...box(soft), v: soft, h: soft } }, head: { b, c: black }, total: { b, e: { t: edge(2, main) } }, first: { b }, last: { b }, ...stripes(tone(0.6, -0.35)) })
  }
  const mid = edge(2, white), head = { b, c: white, bg: black, e: { b: mid } }
  if (n === 1) { const side = { b, c: white, bg: col(K, 0.25) }; return out({ whole: { c: white, bg: col(K, 0.45) }, head, total: { b, c: white, bg: col(K, 0.15), e: { t: mid } }, first: { ...side, e: { r: mid } }, last: { ...side, e: { l: mid } }, ...stripes(col(K, 0.25)) }) }
  if (n <= 7) { const side = { b, c: white, bg: col(A, -0.25) }; return out({ whole: { c: white, bg: main }, head, total: { b, c: white, bg: col(A, -0.5), e: { t: mid } }, first: { ...side, e: { r: mid } }, last: { ...side, e: { l: mid } }, ...stripes(col(A, -0.25)) }) }
  const end = edge(3, black, 'double')
  if (n === 8) return out({ whole: { c: black, bg: col(W, -0.15) }, head: { c: white, bg: black }, total: { b, c: black, e: { t: end } }, first: { b, c: black }, last: { b, c: black }, ...stripes(col(W, -0.35)) })
  const i = 4 + (n - 9) * 2
  return out({ whole: { c: black, bg: col(i, 0.8) }, head: { c: white, bg: col(i + 1) }, total: { b, e: { t: end } }, first: { b }, last: { b }, ...stripes(col(i, 0.6)) })
}

// ---------------- Eigene Vorlagen ----------------

const TYPE: Record<string, PartName> = { wholeTable: 'whole', headerRow: 'head', totalRow: 'total', firstColumn: 'first', lastColumn: 'last', firstRowStripe: 'row1', secondRowStripe: 'row2', firstColumnStripe: 'col1', secondColumnStripe: 'col2', firstHeaderCell: 'headFirst', lastHeaderCell: 'headLast', firstTotalCell: 'totalFirst', lastTotalCell: 'totalLast' }
const SIDE: Record<string, keyof NonNullable<Part['e']>> = { top: 't', right: 'r', end: 'r', bottom: 'b', left: 'l', start: 'l', vertical: 'v', horizontal: 'h' }
/** Format eines Teils (dxf): Schrift, einfarbige Füllung und Linien. Verläufe, Muster und Zahlenformate zeichnet dmOffice nicht */
export function readPart(d: string): Part {
  const out: Part = {}, path: string[] = [], rgb = (a: string) => { const m = /^(?:[0-9A-F]{2})?([0-9A-F]{6})$/i.exec(attr(a, 'rgb') ?? ''); return m ? '#' + m[1].toUpperCase() : undefined }, on = (a: string) => !/^(0|false|none)$/.test(attr(a, 'val') ?? '')
  let side: { w: Edge['w']; k: Edge['k']; at: keyof NonNullable<Part['e']> } | null = null, pattern = '', fg: string | undefined, bg: string | undefined
  scan(d, {
    open(n, a) {
      const up = path[path.length - 1]; path.push(n)
      if (up === 'font') { const k = ({ b: 'b', i: 'i', u: 'u', strike: 'st' } as const)[n]; if (k) { if (on(a)) out[k] = true } else if (n === 'color') out.c = rgb(a) ?? out.c }
      else if (n === 'patternFill') pattern = attr(a, 'patternType') ?? 'solid'
      else if (up === 'patternFill') { if (n === 'fgColor') fg = rgb(a); else if (n === 'bgColor') bg = rgb(a) }
      else if (up === 'border' && SIDE[n]) {
        const s = attr(a, 'style') ?? 'none'
        side = s === 'none' ? null : { at: SIDE[n], k: s === 'double' ? 'double' : 'solid', w: s === 'double' || s === 'thick' ? 3 : /^(medium|slantDashDot)/.test(s) ? 2 : 1 }
        if (side) (out.e ??= {})[side.at] = { w: side.w, k: side.k, c: '#000000' }
      } else if (n === 'color' && side && SIDE[up ?? '']) out.e![side.at]!.c = rgb(a) ?? '#000000'
    },
    close() { path.pop() },
  })
  // In einem dxf steht die Füllfarbe einer einfarbigen Fläche an der Stelle der Hintergrundfarbe
  if (pattern && pattern !== 'none' && (bg ?? fg)) out.bg = bg ?? fg
  return out
}
const own = (x: TableStyleElement[]): TableRules => {
  const r: TableRules = { p: {}, n: { row1: 1, row2: 1, col1: 1, col2: 1 } }
  for (const e of x) { const k = TYPE[e.t]; if (!k) continue; r.p[k] = readPart(e.d); if (e.s && k in r.n) r.n[k as 'row1'] = e.s }
  return r
}
const cache = new Map<string, TableRules | null>()
/** Regeln einer Vorlage; null: ohne. theme: Farben des Designs der Mappe (Keep.th) */
export function rulesFor(ts: TableStyle | undefined, theme: string[] = THEME): TableRules | null {
  if (!ts?.n) return null
  if (ts.x) return own(ts.x)
  const key = ts.n + '|' + theme.join()
  let r = cache.get(key)
  if (r === undefined) { if (cache.size > 500) cache.clear(); cache.set(key, r = builtin(ts.n, theme)) }
  return r
}
// [/feature:tableformat]
