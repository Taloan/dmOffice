// [feature:tablepivot]
// Pivot: fasst eine Liste nach den Werten einer Spalte (Zeilen) und optional einer zweiten (Spalten) zusammen.
// Das Ergebnis besteht aus gewöhnlichen Formeln mit Überlauf (EINDEUTIG, SUMMEWENNS …) auf einem neuen Blatt:
// Es bleibt ohne Aktualisieren auf dem Stand der Liste, neue Einträge erscheinen von selbst, und Excel rechnet es genauso.
import { colName, keyOf, quoteSheet, type Value } from './formula.ts'
import type { Box } from './grid.ts'
import type { Cell, NumberFormat, Style } from './table.ts'

export type PivotFn = 'SUM' | 'COUNT' | 'AVERAGE' | 'MIN' | 'MAX'
export const PIVOT_FNS: PivotFn[] = ['SUM', 'COUNT', 'AVERAGE', 'MIN', 'MAX']
/** box: Liste samt Überschriftenzeile; row, col, val: Spaltennummer im Blatt; col fehlt: nur Zeilen */
export interface PivotPlan { sheet: string; box: Box; row: number; col?: number; val: number; fn: PivotFn }
/** Beschriftungen in der Sprache der Tabelle: Überschrift der Werte („Summe von Betrag“), Gesamtergebnis, Name der Zeilen-Spalte */
export interface PivotWords { title: string; total: string; /** Überschrift der Zeilen-Spalte */ rowName: string }

/** Höchstens so viele Zeilen und Spalten erhalten im Voraus das Zahlenformat der Werte */
const MAX_FORMAT_ROWS = 2000, MAX_FORMAT_COLS = 200

const str = (s: string) => `"${s.replace(/"/g, '""')}"`
const ref = (p: PivotPlan, c: number) => `${quoteSheet(p.sheet)}!$${colName(c)}$${p.box.r1 + 2}:$${colName(c)}$${p.box.r2 + 1}`
/** Verschiedene Werte einer Spalte ohne leere, sortiert */
const distinct = (r: string) => `SORT(UNIQUE(FILTER(${r},${r}<>"")))`
/** Bedingung, die genau diesen Wert trifft: Text mit *, ? oder ~ wäre sonst ein Muster, Text mit < > = ein Vergleich */
const EXACT = 'LAMBDA(x,IF(ISTEXT(x),"="&SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(x,"~","~~"),"*","~*"),"?","~?"),x))'

/** Formeln und Aussehen des Ergebnisblatts (Schlüssel wie A1) */
export function pivotCells(p: PivotPlan, w: PivotWords, nf?: NumberFormat, sizes?: { rows: number; cols: number }): Record<string, Cell> {
  const R = ref(p, p.row), V = ref(p, p.val), C = p.col === undefined ? undefined : ref(p, p.col)
  // Namen in LET nie r oder c: Excel liest sie als Zeile und Spalte (Z1S1)
  const crit = C ? `${R},zk,${C},sk` : `${R},zk`
  const agg = p.fn === 'COUNT' ? 'anz' : p.fn === 'AVERAGE' ? `IFERROR(AVERAGEIFS(${V},${crit}),"")` : `${p.fn === 'SUM' ? 'SUMIFS' : p.fn === 'MIN' ? 'MINIFS' : 'MAXIFS'}(${V},${crit})`
  const lets = [`gleich,${EXACT}`, `zk,VSTACK(MAP(${distinct(R)},gleich),"<>")`, ...(C ? [`sk,HSTACK(MAP(TRANSPOSE(${distinct(C)}),gleich),"<>")`] : []), `anz,COUNTIFS(${crit},${V},"<>")`]
  const bold: Style = { b: true }
  const cells: Record<string, Cell> = {
    A2: { f: `VSTACK(${distinct(R)},${str(w.total)})` },
    B2: { f: `LET(${lets.join(',')},IF(anz=0,"",${agg}))` },
  }
  if (C) { cells.A1 = { v: w.title, s: bold }; cells.B1 = { f: `HSTACK(TRANSPOSE(${distinct(C)}),${str(w.total)})`, s: bold } }
  else { cells.A1 = { v: w.rowName, s: bold }; cells.B1 = { v: w.title, s: bold } }
  // Spalten im Voraus beschriften: Überlauf übernimmt das Aussehen der Zelle, in die er reicht
  if (C) for (let c = 2; c <= Math.min(1 + (sizes?.cols ?? 0) + 1, MAX_FORMAT_COLS); c++) cells[keyOf(0, c)] = { s: bold }
  // Zahlenformat der Werte (Anzahl ist immer eine ganze Zahl)
  const f = p.fn === 'COUNT' ? undefined : nf
  if (f) for (let r = 1; r <= Math.min((sizes?.rows ?? 0) + 1, MAX_FORMAT_ROWS); r++) for (let c = 1; c <= Math.min((C ? sizes?.cols ?? 0 : 0) + 1, MAX_FORMAT_COLS); c++) { const k = keyOf(r, c); cells[k] = { ...cells[k], s: { ...cells[k]?.s, nf: f } } }
  return cells
}

/** Wie viele verschiedene Einträge eine Spalte der Liste gerade hat */
export function countDistinct(vals: Map<string, Value> | undefined, box: Box, col: number): number {
  const seen = new Set<string>()
  for (let r = box.r1 + 1; r <= box.r2; r++) { const v = vals?.get(keyOf(r, col)); if (v != null && v !== '') seen.add(typeof v === 'string' ? 's' + v.toLowerCase() : typeof v + String(v)) }
  return seen.size
}

/** Überschriften der Liste; leere Überschrift: Spaltenname („Spalte C“) */
export function pivotHeaders(vals: Map<string, Value> | undefined, box: Box, unnamed: (col: string) => string): { col: number; name: string }[] {
  return Array.from({ length: box.c2 - box.c1 + 1 }, (_, i) => {
    const c = box.c1 + i, v = vals?.get(keyOf(box.r1, c))
    return { col: c, name: v == null || v === '' || typeof v === 'object' ? unnamed(colName(c)) : String(v) }
  })
}

/** Vorschlag: Zeilen = erste Spalte mit Text, Werte = letzte Spalte mit Zahlen */
export function pivotGuess(vals: Map<string, Value> | undefined, box: Box): { row: number; val: number } {
  const kind = (c: number) => { let n = 0, s = 0; for (let r = box.r1 + 1; r <= Math.min(box.r2, box.r1 + 50); r++) { const v = vals?.get(keyOf(r, c)); if (typeof v === 'number') n++; else if (typeof v === 'string' && v) s++ } return { n, s } }
  const cols = Array.from({ length: box.c2 - box.c1 + 1 }, (_, i) => ({ c: box.c1 + i, ...kind(box.c1 + i) }))
  const row = cols.find(x => x.s >= x.n && x.s > 0)?.c ?? box.c1
  const val = [...cols].reverse().find(x => x.n > x.s && x.c !== row)?.c ?? cols.find(x => x.c !== row)?.c ?? row
  return { row, val }
}
// [/feature:tablepivot]
