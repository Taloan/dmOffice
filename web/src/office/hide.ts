// Von Hand ausgeblendete Zeilen und Spalten je Blatt, getrennt vom Filter (rows.ts). Nur eine Frage der Anzeige: Die Inhalte stehen weiter in der Datei.
import type { Selection } from './grid.ts'
import { shiftSpan } from './layout.ts'
import { MAX_COLS, MAX_ROWS, type Op, type Sheet, type Table } from './table.ts'

type Axis = 'row' | 'col'
/** von bis (einschließlich); aufsteigend, ohne Überschneidung und ohne aneinandergrenzende Bereiche */
export type Span = [number, number]
export interface Hidden { row?: Span[]; col?: Span[] }
export type HideOp = Extract<Op, { t: 'hide' }>

export function tidySpans(l: Span[]): Span[] {
  const out: Span[] = []
  for (const [a, b] of [...l].sort((x, y) => x[0] - y[0])) { const z = out[out.length - 1]; if (z && a <= z[1] + 1) z[1] = Math.max(z[1], b); else out.push([a, b]) }
  return out
}
export const cutSpans = (l: Span[], at: number, to: number): Span[] => l.flatMap(([a, b]): Span[] => b < at || a > to ? [[a, b]] : [...(a < at ? [[a, at - 1] as Span] : []), ...(b > to ? [[to + 1, b] as Span] : [])])
export const withSpans = (h: Hidden | undefined, axis: Axis, l: Span[]): Hidden | undefined => { const { [axis]: _, ...rest } = h ?? {}; const out: Hidden = l.length ? { ...rest, [axis]: l } : rest; return out.row || out.col ? out : undefined }

export const applyHide = (h: Hidden | undefined, op: HideOp) => {
  const old = h?.[op.axis] ?? [], end = op.at + op.n - 1
  return withSpans(h, op.axis, op.on ? tidySpans([...old, [op.at, end]]) : cutSpans(old, op.at, end))
}
export const shiftHidden = (h: Hidden | undefined, axis: Axis, at: number, n: number): Hidden | undefined => h?.[axis]
  ? withSpans(h, axis, tidySpans(h[axis].flatMap(([a, b]) => { const x = shiftSpan(a, b, at, n), max = axis === 'row' ? MAX_ROWS : MAX_COLS
  // Bis zum Ende ausgeblendet bleibt es auch, wenn davor etwas wegfällt
  return x && x[0] < max ? [[x[0], Math.min(x[1], max - 1)] as Span] : [] }))) : h
/** Schritte, die aus now wieder old machen */
export function hideDiff(s: string, old: Hidden | undefined, now: Hidden | undefined): Op[] {
  const out: Op[] = [], less = (a: Span[], b: Span[]) => b.reduce((l, [x, y]) => cutSpans(l, x, y), a)
  for (const axis of ['row', 'col'] as const) {
    const a = old?.[axis] ?? [], b = now?.[axis] ?? [], put = (l: Span[], on: boolean) => out.push(...l.map(([x, y]): Op => ({ t: 'hide', s, axis, at: x, n: y - x + 1, on })))
    put(less(b, a), false); put(less(a, b), true)
  }
  return out
}
/** Aus- oder einblenden, ohne Schritte, die nichts ändern */
export const hideOps = (s: Sheet, axis: Axis, at: number, to: number, on: boolean): Op[] => hideDiff(s.id, applyHide(s.hidden, { t: 'hide', s: s.id, axis, at, n: to - at + 1, on }), s.hidden)
export const spansIn = (l: Span[] | undefined, at: number, to: number): Span[] => (l ?? []).filter(([a, b]) => a <= to && b >= at)

const sets = new WeakMap<Span[], Set<number>>()
export function hiddenSet(l: Span[] | undefined): ReadonlySet<number> {
  if (!l) return NONE
  let s = sets.get(l)
  if (!s) { s = new Set(); for (const [a, b] of l) for (let i = a; i <= b; i++) s.add(i); sets.set(l, s) }
  return s
}
const NONE: ReadonlySet<number> = new Set()

/** Nächste sichtbare Zeile oder Spalte ab v in Richtung dir, sonst die nächste in der Gegenrichtung; ist alles ausgeblendet: v */
export function visible(v: number, dir: number, off: ReadonlySet<number>, max: number): number {
  for (const d of dir < 0 ? [-1, 1] : [1, -1]) for (let i = v; i >= 0 && i < max; i += d) if (!off.has(i)) return i
  return v
}
/** So viele Zeilen oder Spalten gehören ins Raster, damit n davon sichtbar sind. Reicht das Ausgeblendete bis zum Ende, hört das Raster davor auf. */
export function reach(n: number, l: Span[] | undefined, max: number): number {
  for (const [a, b] of l ?? []) if (b === max - 1) return Math.min(n, a); else if (a < n) n += b - a + 1
  return Math.min(n, max)
}
/** Ausgeblendetes, das sich von einer Auswahl aus einblenden lässt: darin, sonst direkt daneben */
export const near = (l: Span[] | undefined, at: number, to: number): Span[] => { const x = spansIn(l, at, to); return x.length ? x : spansIn(l, at - 1, to + 1) }

/** Auswahl auf der ersten sichtbaren Zelle */
export const startAt = (s: Sheet): Selection => { const row = visible(0, 1, hiddenSet(s.hidden?.row), MAX_ROWS), col = visible(0, 1, hiddenSet(s.hidden?.col), MAX_COLS); return { a: { row, col }, f: { row, col } } }
/** Sichtbares Blatt neben diesem, zuerst rechts */
export const nextSheet = (t: Table, id: string): Sheet | undefined => { const i = t.sheets.findIndex(s => s.id === id); return t.sheets.slice(i + 1).find(s => !s.state) ?? t.sheets.slice(0, Math.max(0, i)).reverse().find(s => !s.state) }

/** Nur gültige Angaben aus einer Datei oder Sendung */
export function readHidden(x: unknown): Hidden | undefined {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o) return undefined
  let out: Hidden | undefined
  for (const [axis, max] of [['row', MAX_ROWS], ['col', MAX_COLS]] as const) {
    const l = o[axis]
    if (Array.isArray(l) && l.length) out = withSpans(out, axis, tidySpans(l.filter((x): x is Span => Array.isArray(x) && x.length === 2 && x.every(Number.isInteger) && x[0] >= 0 && x[1] >= x[0] && x[1] < max).map(([a, b]) => [a, b])))
  }
  return out
}

// ---------------- Tabellenblätter ----------------

/** veryHidden: in Excel nur über die Programmierung (VBA) ein- und ausblendbar */
export type SheetState = 'hidden' | 'veryHidden'
/** Ein Blatt bleibt immer sichtbar, auch wenn zwei gleichzeitig ausblenden oder löschen */
export const oneVisible = (t: Table): Table => t.sheets.some(s => !s.state) ? t : { ...t, sheets: t.sheets.map((s, i) => { if (i) return s; const { state: _, ...x } = s; return x }) }
export const shownSheets = (t: Table) => t.sheets.filter(s => !s.state)
