// [feature:tablecharts]
// Diagramme über den Zellen: Sie liegen wie Bilder auf dem Blatt (images, Feld ch, Datei '') und zeigen die Werte eines Bereichs desselben Blatts.
// Der Bereich wandert beim Einfügen und Löschen von Zeilen und Spalten mit; die Werte kommen aus der Berechnung, nie aus einer Kopie.
import { keyOf, parseKey, shiftFormula, type Value } from './formula.ts'
import type { Box } from './grid.ts'
import { isClock, isDay, type NumberFormat, type Sheet } from './table.ts'

export type ChartKind = 'col' | 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'scatter'
export const CHART_KINDS: ChartKind[] = ['col', 'bar', 'line', 'area', 'pie', 'donut', 'scatter']
export type LegendAt = 'bottom' | 'right' | 'top' | 'none'
/**
 * k Art; src Bereich auf demselben Blatt („A1:C10“), leer: Der Bereich ist gelöscht; title Überschrift; rows Datenreihen stehen in Zeilen statt in Spalten;
 * stack Säulen, Balken, Linien und Flächen gestapelt; legend ohne Angabe unten; labels Werte an den Punkten
 */
export interface Chart { k: ChartKind; src: string; title?: string; rows?: boolean; stack?: boolean; legend?: Exclude<LegendAt, 'bottom'>; labels?: boolean }
export const MAX_SERIES = 50, MAX_CATS = 2000, MAX_TITLE = 200

const RANGE = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})(?::\$?([A-Z]{1,3})\$?([1-9]\d{0,6}))?$/
export function rangeBox(src: string): Box | null {
  const m = RANGE.exec(src.trim().toUpperCase())
  if (!m) return null
  const a = parseKey(m[1] + m[2]), b = parseKey((m[3] ?? m[1]) + (m[4] ?? m[2]))
  if (a.row >= 100000 || b.row >= 100000 || a.col >= 702 || b.col >= 702) return null
  return { r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) }
}
export const boxRange = (b: Box) => b.r1 === b.r2 && b.c1 === b.c2 ? keyOf(b.r1, b.c1) : `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`

const KEYS = ['k', 'src', 'title', 'rows', 'stack', 'legend', 'labels']
export function isChart(x: unknown): x is Chart {
  const o = x as Chart | null
  if (typeof o !== 'object' || !o || Array.isArray(o) || !CHART_KINDS.includes(o.k) || typeof o.src !== 'string') return false
  if (o.src !== '' && (!rangeBox(o.src) || o.src !== boxRange(rangeBox(o.src)!))) return false
  if (o.title !== undefined && (typeof o.title !== 'string' || o.title.length > MAX_TITLE)) return false
  if (o.legend !== undefined && o.legend !== 'none' && o.legend !== 'right' && o.legend !== 'top') return false
  return (['rows', 'stack', 'labels'] as const).every(k => o[k] === undefined || typeof o[k] === 'boolean') && Object.keys(o).every(k => KEYS.includes(k))
}

/** Zeilen oder Spalten eingefügt (n > 0) oder gelöscht: Der Bereich folgt seinen Zellen, wie ein Bezug in einer Formel. Ganz gelöscht: src leer. */
export function shiftChart(c: Chart, axis: 'row' | 'col', at: number, n: number): Chart {
  if (!c.src) return c
  const to = shiftFormula(c.src, '', true, axis, at, n), b = rangeBox(to), src = b ? boxRange(b) : ''
  return src === c.src ? c : { ...c, src }
}

/** Eine Datenreihe: Name, Werte je Rubrik (null: leer oder kein Zahlwert) und das Zahlenformat ihrer ersten Zahl */
export interface ChartSeries { name: string; vals: (number | null)[]; nf?: NumberFormat }
/** cats: Rubriken (Achse oder Kreisteile); xs: Werte der waagerechten Achse beim Punktdiagramm (xnf ihr Format); cut: Bereich war größer als darstellbar */
export interface ChartData { cats: string[]; series: ChartSeries[]; xs?: (number | null)[]; xnf?: NumberFormat; cut?: boolean; refs?: ChartRefs }
/** Lage der Teile im Blatt (für die Bezüge in einer Excel-Datei): Name je Reihe, Rubriken, Werte je Reihe, waagerechte Werte beim Punktdiagramm */
export interface ChartRefs { names: (Box | null)[]; cats: Box | null; vals: Box[]; xs: Box | null }

const blank = (v: Value | undefined) => v == null || v === ''
const isText = (v: Value | undefined) => typeof v === 'string' && v.trim() !== ''
const numberOf = (v: Value | undefined): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null

/**
 * Werte des Bereichs → Reihen, wie in Excel: Enthält die erste Zeile (ohne die Ecke) nur Text, sind das die Namen der Reihen;
 * enthält die erste Spalte Text oder Datumswerte, sind das die Rubriken. Ist die Ecke leer, gilt beides. rows tauscht Zeilen und Spalten.
 * label: Text einer Zelle so, wie sie im Raster erscheint (Datum, Währung).
 */
export function chartData(c: Chart, sheet: Sheet, vals: Map<string, Value> | undefined, label: (v: Value | undefined, nf: NumberFormat | undefined) => string): ChartData {
  const b = c.src ? rangeBox(c.src) : null
  if (!b) return { cats: [], series: [] }
  const nR = b.r2 - b.r1 + 1, nC = b.c2 - b.c1 + 1
  const v = (r: number, col: number): Value | undefined => vals?.get(keyOf(b.r1 + r, b.c1 + col)) ?? null
  const nf = (r: number, col: number) => sheet.cells[keyOf(b.r1 + r, b.c1 + col)]?.s?.nf
  const range = (n: number, from: number) => Array.from({ length: Math.max(0, n - from) }, (_, i) => i + from)
  const both = nR > 1 && nC > 1, corner = both && blank(v(0, 0))
  // Erste Zeile ohne Ecke: nur Text oder leer, mindestens ein Text. Bei einer einzigen Spalte zählt die Zelle oben.
  const top = nR > 1 && range(nC, nC > 1 ? 1 : 0).every(j => !numberOf(v(0, j)) && v(0, j) !== 0) && range(nC, nC > 1 ? 1 : 0).some(j => isText(v(0, j)))
  const onDay = (x: NumberFormat | undefined) => isDay(x) || isClock(x)
  const left = nC > 1 && range(nR, nR > 1 ? 1 : 0).some(i => isText(v(i, 0)) || numberOf(v(i, 0)) !== null && onDay(nf(i, 0))) && range(nR, nR > 1 ? 1 : 0).every(i => !(numberOf(v(i, 0)) !== null && !onDay(nf(i, 0))))
  const headRow = top || corner, headCol = left || corner
  // In Reihen gedacht: s Reihe, k Rubrik. Mit rows sind die Reihen Zeilen: Ihr Name steht in der ersten Spalte, die Rubriken in der ersten Zeile
  const nS = c.rows ? nR : nC, nK = c.rows ? nC : nR
  const sFirst = c.rows ? (headRow ? 1 : 0) : (headCol ? 1 : 0), kFirst = c.rows ? (headCol ? 1 : 0) : (headRow ? 1 : 0)
  const at = (s: number, k: number): [number, number] => c.rows ? [s, k] : [k, s]
  const hasNames = c.rows ? headCol : headRow, hasCats = c.rows ? headRow : headCol
  const cut = nS - sFirst > MAX_SERIES || nK - kFirst > MAX_CATS
  const ks = range(Math.min(nK, kFirst + MAX_CATS), kFirst)
  let ss = range(Math.min(nS, sFirst + MAX_SERIES), sFirst)
  const cats = ks.map(k => hasCats ? label(v(...at(sFirst - 1, k)), nf(...at(sFirst - 1, k))) : String(k - kFirst + 1))
  let xs: (number | null)[] | undefined, xnf: NumberFormat | undefined
  if (c.k === 'scatter' && !hasCats && ss.length > 1) {
    // Punktdiagramm: Die erste Reihe aus Zahlen liefert die waagerechte Achse
    const x0 = ss[0]; ss = ss.slice(1)
    xs = ks.map(k => numberOf(v(...at(x0, k)))); xnf = ks.map(k => nf(...at(x0, k))).find(Boolean)
  }
  const line = (s: number): Box | null => { if (!ks.length) return null; const [r1, c1] = at(s, ks[0]), [r2, c2] = at(s, ks[ks.length - 1]); return { r1: b.r1 + r1, c1: b.c1 + c1, r2: b.r1 + r2, c2: b.c1 + c2 } }
  const cell = (s: number, k: number): Box => { const [r, col] = at(s, k); return { r1: b.r1 + r, c1: b.c1 + col, r2: b.r1 + r, c2: b.c1 + col } }
  const refs: ChartRefs = { names: ss.map(s => hasNames ? cell(s, kFirst - 1) : null), cats: hasCats ? line(sFirst - 1) : null, vals: ss.map(s => line(s)!).filter(Boolean), xs: xs ? line(sFirst) : null }
  const series = ss.map((s, i) => {
    const name = hasNames ? label(v(...at(s, kFirst - 1)), nf(...at(s, kFirst - 1))) : ''
    const first = ks.find(k => numberOf(v(...at(s, k))) !== null), f = first === undefined ? undefined : nf(...at(s, first))
    return { name: name || `${i + 1}`, vals: ks.map(k => numberOf(v(...at(s, k)))), ...(f ? { nf: f } : {}) } as ChartSeries
  })
  return { cats, series, ...(xs ? { xs, ...(xnf ? { xnf } : {}) } : {}), ...(cut ? { cut } : {}), refs }
}

/** Vorschlag beim Einfügen: Reihen in Zeilen, wenn es mehr Spalten als Zeilen gibt (wie Excel) */
export const defaultRows = (b: Box) => b.c2 - b.c1 > b.r2 - b.r1

/** Teilung einer Achse mit runden Schritten (1, 2, 2,5, 5 × 10^n); die Null liegt immer im Bereich, wenn die Werte nicht weit davon entfernt sind */
export function niceTicks(lo: number, hi: number, want = 6): { min: number; max: number; step: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1 }
  if (lo > hi) [lo, hi] = [hi, lo]
  // Wie Excel: beginnt bei null, solange die Werte nicht eng beieinander weit weg von null liegen
  if (lo > 0 && lo < hi * 5 / 6) lo = 0
  if (hi < 0 && hi > lo * 5 / 6) hi = 0
  if (hi === lo) { if (hi === 0) hi = 1; else if (hi > 0) lo = 0; else hi = 0 }
  // Kleinster runder Schritt, mit dem höchstens want Abschnitte entstehen
  const raw = (hi - lo) / Math.max(1, want), mag = 10 ** Math.floor(Math.log10(raw))
  const fix = (x: number) => Number(x.toPrecision(12))
  const step = [1, 2, 2.5, 5, 10, 20].map(f => f * mag).find(st => Math.ceil(hi / st - 1e-9) - Math.floor(lo / st + 1e-9) <= want) ?? 20 * mag
  return { min: fix(Math.floor(lo / step + 1e-9) * step), max: fix(Math.ceil(hi / step - 1e-9) * step), step: fix(step) }
}
/** Ticks einer Teilung */
export const ticksOf = (t: { min: number; max: number; step: number }) => Array.from({ length: Math.round((t.max - t.min) / t.step) + 1 }, (_, i) => Number((t.min + i * t.step).toPrecision(12)))

/** Spanne der Werte, gestapelt getrennt nach positiven und negativen Anteilen je Rubrik */
export function valueSpan(d: ChartData, stack: boolean): { lo: number; hi: number } | null {
  let lo = Infinity, hi = -Infinity
  if (stack) d.cats.forEach((_, k) => { let p = 0, n = 0; for (const s of d.series) { const x = s.vals[k]; if (x == null) continue; if (x >= 0) p += x; else n += x } lo = Math.min(lo, n, p); hi = Math.max(hi, p, n) })
  else for (const s of d.series) for (const x of s.vals) if (x != null) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
  return lo === Infinity ? null : { lo, hi }
}

/** Nachkommastellen, mit denen sich die Teilstriche unterscheiden */
export const stepDecimals = (step: number) => (step.toFixed(10).replace(/0+$/, '').split('.')[1] ?? '').length

/** Farben der Reihen, wie die Standardfarben von Office: So sehen Diagramme nach dem Speichern als Excel-Datei gleich aus */
export const CHART_COLORS = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47', '#264478', '#9E480E', '#636363', '#997300', '#255E91', '#43682B']
export const chartColor = (i: number) => CHART_COLORS[i % CHART_COLORS.length]
// [/feature:tablecharts]
