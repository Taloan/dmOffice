// [feature:tableformat]
// Was ein Tabellenbereich zum Aussehen seiner Zellen beiträgt. Es entsteht beim Zeichnen aus Vorlage und Lage und steht nie in den Zellen;
// Streifen zählen nur sichtbare Zeilen. Reihenfolge je Angabe: bedingte Formatierung, eigenes Format der Zelle, Tabelle, Standard.
import { keyOf } from './formula.ts'
import { hiddenSet } from './hide.ts'
import { setStyles } from './cellStyles.ts'
import type { Sheet, Style, Table } from './table.ts'
import { type Edge, type Part, type PartName, PARTS, rulesFor, type TableRules } from './tableStyles.ts'
import { tableFormat } from './tabMode.ts'
import { spotAt, spotsOf, type TabSpot } from './tabRows.ts'
import { THEME } from './xlsx/format.ts'

/** e: Linien. Eine Kante zwischen zwei Zellen steht nur an einer von beiden, damit sie nicht doppelt gezeichnet wird */
export interface TableCellLook { b?: true; i?: true; u?: true; st?: true; c?: string; bg?: string; e?: { t?: Edge; r?: Edge; b?: Edge; l?: Edge } }
/** at: Beitrag der Tabelle zu einer Zelle; tableAt: Tabelle an dieser Stelle, auch ohne Vorlage */
export interface TableView { at(row: number, col: number): TableCellLook | null; tableAt(row: number, col: number): TabSpot | null; tables: TabSpot[] }

type Side = 't' | 'r' | 'b' | 'l'
/** Teile, zu denen eine Zeile oder Spalte gehört: k Art, s Stelle im Streifen (Streifen 1 oder 2, darin Anfang und Ende) */
interface Line { k: 'head' | 'total' | 'data'; s: 1 | 2; from: boolean; to: boolean; first: boolean; last: boolean; /** erste und letzte Zeile der Daten */ top: boolean; end: boolean }
const RANK = new Map(PARTS.map((x, i) => [x, i]))
/** Lage einer Zelle in einem Teil: an welchen Seiten er endet */
type Place = Record<Side, boolean>

function drawer(x: TabSpot, r: TableRules, off: ReadonlySet<number>, offCol: ReadonlySet<number>): (row: number, col: number) => TableCellLook | null {
  const { box } = x, ts = x.n.ts!, cache = new Map<string, TableCellLook | null>()
  // Sichtbare Zeilen und Spalten, durchgezählt; −1 ausgeblendet
  const index = (from: number, to: number, hidden: ReadonlySet<number>) => { const at = new Int32Array(Math.max(0, to - from + 1)), list: number[] = []; for (let i = from; i <= to; i++) { at[i - from] = hidden.has(i) ? -1 : list.length; if (!hidden.has(i)) list.push(i) } return { at, list } }
  const rows = index(x.r1, x.r2, off), cols = index(box.c1, box.c2, offCol), headOn = x.head >= 0 && !off.has(x.head), totalOn = x.total >= 0 && !off.has(x.total)
  const stripe = (i: number, a: number, b: number): Pick<Line, 's' | 'from' | 'to'> => { const m = i % (a + b); return m < a ? { s: 1, from: m === 0, to: m === a - 1 } : { s: 2, from: m === a, to: m === a + b - 1 } }
  const nRows = rows.list.length, nCols = cols.list.length
  const rowLine = (row: number): Line | null => {
    if (row === x.head) return { k: 'head', s: 1, from: true, to: true, first: true, last: !nRows && !totalOn, top: false, end: false }
    if (row === x.total) return { k: 'total', s: 1, from: true, to: true, first: !nRows && !headOn, last: true, top: false, end: false }
    const i = rows.at[row - x.r1]
    return i === undefined || i < 0 ? null : { k: 'data', ...stripe(i, r.n.row1, r.n.row2), first: !i && !headOn, last: i === nRows - 1 && !totalOn, top: !i, end: i === nRows - 1 }
  }
  const colLine = (col: number): Line | null => { const i = cols.at[col - box.c1]; return i === undefined || i < 0 ? null : { k: 'data', ...stripe(i, r.n.col1, r.n.col2), first: !i, last: i === nCols - 1, top: !i, end: i === nCols - 1 } }
  /** Nachbar auf dem Bildschirm */
  const beside = (row: number, d: 1 | -1): number | null => {
    if (row === x.head) return d < 0 ? null : nRows ? rows.list[0] : totalOn ? x.total : null
    if (row === x.total) return d > 0 ? null : nRows ? rows.list[nRows - 1] : headOn ? x.head : null
    const i = rows.at[row - x.r1] + d
    return i < 0 ? headOn ? x.head : null : i >= nRows ? totalOn ? x.total : null : rows.list[i]
  }
  /** Teile, die für die Zelle gelten, der wichtigste zuletzt, mit ihren Rändern */
  const parts = (a: Line, c: Line): [PartName, Part, Place][] => {
    const out: [PartName, Part, Place][] = [], add = (n: PartName, place: Place) => { const p = r.p[n]; if (p) out.push([n, p, place]) }, data = a.k === 'data'
    add('whole', { t: a.first, b: a.last, l: c.first, r: c.last })
    if (data && ts.cs) add(c.s === 1 ? 'col1' : 'col2', { t: a.top, b: a.end, l: c.from, r: c.to || c.last })
    if (data && ts.rs) add(a.s === 1 ? 'row1' : 'row2', { t: a.from, b: a.to || a.end, l: c.first, r: c.last })
    if (ts.lc && c.last) add('last', { t: a.first, b: a.last, l: true, r: true })
    if (ts.fc && c.first) add('first', { t: a.first, b: a.last, l: true, r: true })
    if (a.k === 'head') { add('head', { t: true, b: true, l: c.first, r: c.last }); if (ts.lc && c.last) add('headLast', ALL); if (ts.fc && c.first) add('headFirst', ALL) }
    if (a.k === 'total') { add('total', { t: true, b: true, l: c.first, r: c.last }); if (ts.lc && c.last) add('totalLast', ALL); if (ts.fc && c.first) add('totalFirst', ALL) }
    return out
  }
  const edgeOf = (l: [PartName, Part, Place][], s: Side): [Edge, number] | null => {
    let out: [Edge, number] | null = null
    for (const [n, p, at] of l) { const e = at[s] ? p.e?.[s] : p.e?.[s === 't' || s === 'b' ? 'h' : 'v']; if (e) out = [e, RANK.get(n)!] }
    return out
  }
  const key = (l: Line | null) => l ? l.k[0] + l.s + (l.from ? 1 : 0) + (l.to ? 1 : 0) + (l.first ? 1 : 0) + (l.last ? 1 : 0) + (l.top ? 1 : 0) + (l.end ? 1 : 0) : '-'
  return (row, col) => {
    const a = rowLine(row), c = colLine(col)
    if (!a || !c) return null
    const up = beside(row, -1), down = beside(row, 1), i = cols.at[col - box.c1], above = up == null ? null : rowLine(up), below = down == null ? null : rowLine(down), left = i ? colLine(cols.list[i - 1]) : null, right = i < nCols - 1 ? colLine(cols.list[i + 1]) : null
    const k = [above, a, below, left, c, right].map(key).join()
    let look = cache.get(k)
    if (look !== undefined) return look
    const mine = parts(a, c), e: NonNullable<TableCellLook['e']> = {}
    look = {}
    for (const [, p] of mine) { if (p.b) look.b = true; if (p.i) look.i = true; if (p.u) look.u = true; if (p.st) look.st = true; if (p.c) look.c = p.c; if (p.bg) look.bg = p.bg }
    // Zwei Zellen teilen sich eine Kante: Der wichtigere Teil gewinnt, sonst die Zelle unten oder rechts
    for (const [s, o, n] of [['t', 'b', above && parts(above, c)], ['b', 't', below && parts(below, c)], ['l', 'r', left && parts(a, left)], ['r', 'l', right && parts(a, right)]] as const) {
      const own = edgeOf(mine, s), other = n && edgeOf(n, o)
      if (own && (!other || (s === 't' || s === 'l' ? own[1] >= other[1] : own[1] > other[1]))) e[s] = own[0]
    }
    if (Object.keys(e).length) look.e = e
    if (!Object.keys(look).length) look = null
    cache.set(k, look)
    return look
  }
}
const ALL: Place = { t: true, r: true, b: true, l: true }

/** hidden: ausgefilterte Zeilen des Blatts (hiddenRows). null: keine Tabelle auf dem Blatt oder Schalter aus */
export function tableView(t: Table, s: Sheet, hidden?: ReadonlySet<number>): TableView | null {
  const tables = tableFormat() ? spotsOf(t, s.id) : []
  if (!tables.length) return null
  const byHand = hiddenSet(s.hidden?.row), off = !hidden?.size ? byHand : byHand.size ? new Set([...byHand, ...hidden]) : hidden, offCol = hiddenSet(s.hidden?.col), theme = t.keep?.th ?? THEME, draw = new Map<TabSpot, ((row: number, col: number) => TableCellLook | null) | null>()
  return {
    tables, tableAt: (row, col) => spotAt(tables, row, col),
    at(row, col) {
      const x = spotAt(tables, row, col)
      if (!x) return null
      let d = draw.get(x)
      if (d === undefined) { const r = rulesFor(x.n.ts, theme); draw.set(x, d = r && drawer(x, r, off, offCol)) }
      return d ? d(row, col) : null
    },
  }
}
/** Schrift und Füllung der Zelle mit dem Beitrag der Tabelle; Linien zeichnet der Aufrufer aus look.e, wo die Zelle an dieser Seite keine eigene hat */
export function withTable(look: TableCellLook | null | undefined, s: Style | undefined): Style | undefined {
  if (!look) return s
  const { e: _, ...rest } = look
  return Object.keys(rest).length ? { ...rest, ...s } : s
}
/** Farbe und CSS einer Tabellenlinie */
export const edgeCss = (e: Edge): string => `${e.w}px ${e.k} ${e.c}`

/** Aussehen der Tabellen als gewöhnliches Format, nur wo die Zelle nichts Eigenes hat (In Bereich umwandeln, Dateien ohne Tabellenvorlagen). only: Namen der Tabellen */
export function bakedStyles(t: Table, s: Sheet, hidden?: ReadonlySet<number>, only?: string[]): Record<string, Style> {
  const v = tableView(t, s, hidden), out: Record<string, Style> = {}
  for (const x of v?.tables ?? []) {
    if (only && !only.includes(x.name) || !x.n.ts?.n) continue
    for (let r = x.box.r1; r <= x.box.r2; r++) for (let c = x.box.c1; c <= x.box.c2; c++) {
      const look = v!.at(r, c)
      if (!look) continue
      const k = keyOf(r, c), own = s.cells[k]?.s, { e, ...rest } = look, all: Style = { ...rest, ...setStyles(e ?? {}) }, add = Object.fromEntries(Object.entries(all).filter(([p]) => !(own && p in own)))
      if (Object.keys(add).length) out[k] = add
    }
  }
  return out
}
/** Für Formate ohne Tabellenvorlagen (ODS): dieselbe Tabelle mit dem Aussehen in den Zellen */
export function bakeTables(t: Table, hidden: Record<string, ReadonlySet<number>> = {}): Table {
  if (!tableFormat() || !Object.values(t.names ?? {}).some(n => n.ts?.n)) return t
  return { ...t, sheets: t.sheets.map(s => {
    const add = bakedStyles(t, s, hidden[s.id]), keys = Object.keys(add)
    if (!keys.length) return s
    const cells = { ...s.cells }
    for (const k of keys) cells[k] = { ...cells[k], s: { ...add[k], ...cells[k]?.s } }
    return { ...s, cells }
  }) }
}
// [/feature:tableformat]
