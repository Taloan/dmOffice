// Zusammenhängende Listen im Blatt: Bereich und Überschriften erkennen, sortieren, filtern.
import { boxOf, isError, keyOf, type Lang, moveFormula, parse, parseKey, type Value } from './formula.ts'
import type { Box } from './grid.ts'
import { hiddenSet } from './hide.ts'
import type { Filter } from './layout.ts'
import { tabBox } from './names.ts'
import { filterRows } from './tabRows.ts' // [feature:tableformat]
import { apply, type Op, type Sheet, type Style, type Table, type Values } from './table.ts'

type Vals = Map<string, Value>
const full = (vals: Vals, r: number, c: number) => { const v = vals.get(keyOf(r, c)); return v != null && v !== '' }

/** Zusammenhängender Bereich um eine Zelle, begrenzt durch leere Zeilen und Spalten; null: Umgebung leer */
export function regionAt(vals: Vals, row: number, col: number): Box | null {
  const rows = new Map<number, number[]>()
  for (const [k, v] of vals) { if (v == null || v === '') continue; const p = parseKey(k), l = rows.get(p.row); if (l) l.push(p.col); else rows.set(p.row, [p.col]) }
  const b = { r1: row, r2: row, c1: col, c2: col }, has = (r: number) => rows.get(r)?.some(c => c >= b.c1 - 1 && c <= b.c2 + 1)
  for (let again = true; again;) {
    again = false
    while (b.r1 > 0 && has(b.r1 - 1)) { b.r1--; again = true }
    while (has(b.r2 + 1)) { b.r2++; again = true }
    for (let r = b.r1; r <= b.r2; r++) for (const c of rows.get(r) ?? []) { if (c === b.c1 - 1) { b.c1--; again = true } else if (c === b.c2 + 1) { b.c2++; again = true } }
  }
  // Leere Ränder weg (die Ausgangszelle kann neben der Liste liegen)
  const any = (r1: number, r2: number, c1: number, c2: number) => { for (let r = r1; r <= r2; r++) if (rows.get(r)?.some(c => c >= c1 && c <= c2)) return true; return false }
  while (b.r1 < b.r2 && !any(b.r1, b.r1, b.c1, b.c2)) b.r1++
  while (b.r2 > b.r1 && !any(b.r2, b.r2, b.c1, b.c2)) b.r2--
  while (b.c1 < b.c2 && !any(b.r1, b.r2, b.c1, b.c1)) b.c1++
  while (b.c2 > b.c1 && !any(b.r1, b.r2, b.c2, b.c2)) b.c2--
  return any(b.r1, b.r2, b.c1, b.c2) ? b : null
}
/** Erste Zeile sind Überschriften: nur Texte, und darunter steht anderes als Text oder die Zeile sieht anders aus */
export function hasHeader(s: Sheet, vals: Vals, b: Box): boolean {
  if (b.r2 <= b.r1) return false
  let texts = 0, differs = false
  for (let c = b.c1; c <= b.c2; c++) {
    const k = keyOf(b.r1, c), v = vals.get(k), under = vals.get(keyOf(b.r1 + 1, c)), a = s.cells[k]?.s, z = s.cells[keyOf(b.r1 + 1, c)]?.s
    if (v == null || v === '') continue
    if (typeof v !== 'string' || s.cells[k]?.f !== undefined) return false
    texts++
    if (under != null && typeof under !== 'string' || !!a?.b !== !!z?.b || (a?.bg ?? '') !== (z?.bg ?? '') && !!a?.bg) differs = true
  }
  return texts > 0 && differs
}
/** Summenzeile: eine Formel rechnet mit mehreren Zeilen darüber in derselben Spalte */
export function isTotal(s: Sheet, row: number, c1: number, c2: number): boolean {
  for (let c = c1; c <= c2; c++) {
    const f = s.cells[keyOf(row, c)]?.f
    if (f === undefined) continue
    try { if (parse(f).refs.some(r => { const b = boxOf(r, row - 1); return (r.sheet == null || r.sheet === s.name) && r.a.row != null && b.c1 <= c && b.c2 >= c && b.r2 < row && b.r2 > b.r1 && b.r2 >= row - 2 })) return true } catch { /* unvollständig */ }
  }
  return false
}
/** Wie weit die Formeln einer Zeile mit mehreren Zeilen darüber in derselben Spalte rechnen: letzte dieser Zeilen; -1: gar nicht, oder sie setzen nur die Formel darüber fort (laufende Summe) */
function sumsTo(s: Sheet, row: number, c1: number, c2: number): number {
  let end = -1
  for (let c = c1; c <= c2; c++) {
    const f = s.cells[keyOf(row, c)]?.f, above = s.cells[keyOf(row - 1, c)]?.f
    if (f === undefined || above !== undefined && moveFormula(above, 1, 0) === f) continue
    try { for (const r of parse(f).refs) { const b = boxOf(r, row - 1); if ((r.sheet == null || r.sheet === s.name) && r.a.row != null && b.c1 <= c && b.c2 >= c && b.r2 < row && b.r2 > b.r1) end = Math.max(end, b.r2) } } catch { /* unvollständig */ }
  }
  return end
}
/** Daten eines Bereichs ohne Überschrift und Summenzeilen. Mehrere Summenzeilen untereinander (Summe, Mittelwert) zählen, wenn jede bis an die erste heranreicht */
export function dataOf(s: Sheet, b: Box, header: boolean): Box {
  const r1 = b.r1 + (header ? 1 : 0)
  let first = -1
  for (let t = b.r2, least = Infinity; t > r1; t--) {
    const end = sumsTo(s, t, b.c1, b.c2)
    if (end < 0) break
    least = Math.min(least, end)
    if (least >= t - 2) first = t
  }
  if (first > 0) return { ...b, r1, r2: first - 1 }
  return { ...b, r1, r2: b.r2 > r1 && isTotal(s, b.r2, b.c1, b.c2) ? b.r2 - 1 : b.r2 }
}

// ---------------- Sortieren ----------------

export interface SortKey { col: number; desc: boolean }
const rank = (v: Value | undefined) => v == null || v === '' ? 4 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3
/** Schritt zum Sortieren der Daten in b (ohne Überschrift); null: schon in dieser Reihenfolge. Leere Zellen stehen immer am Ende. */
export function sortOp(s: Sheet, vals: Vals, b: Box, keys: SortKey[], lang: Lang): Op | null {
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' }), off = hiddenSet(s.hidden?.row), n = b.r2 - b.r1 + 1
  const by = keys.map(k => Array.from({ length: n }, (_, i) => vals.get(keyOf(b.r1 + i, k.col))))
  // Von Hand ausgeblendete Zeilen bleiben an ihrem Platz
  const shown = Array.from({ length: n }, (_, i) => i).filter(i => !off.has(b.r1 + i)), sorted = [...shown].sort((x, y) => {
    for (let i = 0; i < keys.length; i++) {
      const p = by[i][x], q = by[i][y], a = rank(p), z = rank(q), d = a !== z ? a - z : a === 0 ? (p as number) - (q as number) : a === 1 ? collator.compare(p as string, q as string) : a === 2 ? Number(p) - Number(q) : 0
      if (d) return a === 4 || z === 4 || !keys[i].desc ? d : -d
    }
    return x - y
  })
  const from = Array.from({ length: n }, (_, i) => i)
  shown.forEach((x, i) => { from[x] = sorted[i] })
  if (from.every((x, i) => x === i)) return null
  return { t: 'sort', s: s.id, r: b.r1, c1: b.c1, c2: b.c2, from, ...(striped(s, b) ? { keep: true } : {}) }
}
/** Abwechselnd gefärbte Zeilen: Die Farben bleiben beim Sortieren am Platz */
function striped(s: Sheet, b: Box): boolean {
  const n = b.r2 - b.r1 + 1
  if (n < 3) return false
  const color = (i: number) => { const x = s.cells[keyOf(b.r1 + i, b.c1)]?.s?.bg ?? ''; for (let c = b.c1 + 1; c <= b.c2; c++) if ((s.cells[keyOf(b.r1 + i, c)]?.s?.bg ?? '') !== x) return null; return x }
  const two = [color(0), color(1)]
  if (two[0] == null || two[1] == null || two[0] === two[1]) return false
  for (let i = 2; i < n; i++) if (color(i) !== two[i % 2]) return false
  return true
}

// ---------------- Filtern ----------------

/** Wert unabhängig von Sprache und Zahlenformat */
export const filterKey = (v: Value | undefined): string => v == null || v === '' ? '' : typeof v === 'number' ? 'n' + v : typeof v === 'string' ? 's' + v : isError(v) ? 'e' + v.err : 'b' + v
/** Letzte Zeile des Filters: Darunter angefügte Zeilen gehören dazu, eine Summenzeile nicht */
export function filterEnd(s: Sheet, vals: Vals, f: Filter): number {
  let r = f.r2
  const any = (x: number) => { for (let c = f.c1; c <= f.c2; c++) if (full(vals, x, c)) return true; return false }
  while (any(r + 1) && !isTotal(s, r + 1, f.c1, f.c2)) r++
  return r
}
/** Ein Filter mit Überschriftenzeile, gleich ob vom Blatt oder von einer Tabelle. r1 bis r2 Daten, c1 bis c2 Spalten mit Knopf, hide nach Spalte des Blatts */
export interface FilterSpot { /** Tabelle; ohne: Filter des Blatts */ tab?: string; head: number; r1: number; r2: number; c1: number; c2: number; hide: Record<string, string[]>; set(col: number, hide: string[] | null): Op; /** alle Zeilen zeigen; leer, wenn nichts ausgefiltert ist */ clear(): Op[] }
export function sheetSpots(s: Sheet, vals: Vals): FilterSpot[] {
  const f = s.filter, hide = f?.hide ?? {}, step = (c: Record<string, string[] | null>): Op => ({ t: 'rule', s: s.id, c })
  return f ? [{ head: f.r, r1: f.r + 1, r2: filterEnd(s, vals, f), c1: f.c1, c2: f.c2, hide, set: (c, h) => step({ [c]: h?.length ? h : null }), clear: () => Object.keys(hide).length ? [step(Object.fromEntries(Object.keys(hide).map(c => [c, null])))] : [] }] : []
}
/** Ausgefilterte Zeilen je Blatt */
export function hiddenRows(t: Table, values: Values): Record<string, Set<number>> {
  const out: Record<string, Set<number>> = {}
  for (const s of t.sheets) {
    // [feature:tableformat]
    const own = filterRows(t, s, values[s.id])
    if (own.size) out[s.id] = own
    if (!s.filter?.hide) continue
    const vals = values[s.id], set = out[s.id] = own
    // [feature:tableformat:else]
    // if (!s.filter?.hide) continue
    // const vals = values[s.id], set = out[s.id] = new Set<number>()
    // [/feature:tableformat]
    const end = filterEnd(s, vals, s.filter), rules = Object.entries(s.filter.hide).map(([c, v]) => [Number(c), new Set(v)] as const)
    for (let r = s.filter.r + 1; r <= end; r++) if (rules.some(([c, x]) => x.has(filterKey(vals.get(keyOf(r, c)))))) set.add(r)
  }
  return out
}
/** Beschriftung einer Summenzeile, die erst noch ihre Formeln bekommt */
const TOTAL = /^\s*(?:(?:gesamt|zwischen)?summe|gesamt(?:betrag)?|insgesamt|ergebnis|(?:grand |sub)?total|sum|average|mittelwert|durchschnitt|anzahl|count)\b/i
/**
 * Direkt unter einen Tabellenbereich geschrieben (ops), gehört die Zeile dazu: Formeln, die in seiner letzten Zeile genauso weitergehen wie in der darüber,
 * und das Aussehen der letzten Zeile gehen mit – wie in Excel. Leer, wenn es keine solche Zeile ist.
 */
export function continueOps(t: Table, id: string, row: number, col: number, ops: Op[]): Op[] {
  const s = t.sheets.find(x => x.id === id)
  if (!s || !row) return []
  for (const [k, n] of Object.entries(t.names ?? {})) {
    if (!n.cols || n.fix || n.total) continue
    const old = tabBox(t, k, isTotal), d1 = old ? old.b.r1 + (n.head === false ? 0 : 1) : 0
    if (!old || old.sheet !== s || old.b.r2 !== row - 1 || row - 1 < d1 || col < old.b.c1 || col > old.b.c2) continue
    const next = ops.reduce(apply, t), sheet = next.sheets.find(x => x.id === id)!
    const typed = sheet.cells[keyOf(row, col)]
    if (tabBox(next, k, isTotal)?.b.r2 !== row || typed?.f !== undefined || typeof typed?.v === 'string' && TOTAL.test(typed.v)) return []
    const val: Record<string, { f: string }> = {}, style: Record<string, Style> = {}
    for (let c = old.b.c1; c <= old.b.c2; c++) {
      const key = keyOf(row, c), now = sheet.cells[key], last = s.cells[keyOf(row - 1, c)], before = row - 2 >= d1 ? s.cells[keyOf(row - 2, c)]?.f : undefined
      if (last?.f !== undefined && now?.f === undefined && now?.v === undefined && (row - 2 < d1 || before !== undefined && moveFormula(before, 1, 0) === last.f)) val[key] = { f: moveFormula(last.f, 1, 0) }
      const add = Object.entries(last?.s ?? {}).filter(([x]) => !Object.hasOwn(now?.s ?? {}, x))
      if (add.length) style[key] = Object.fromEntries(add) as Style
    }
    return [...(Object.keys(val).length ? [{ t: 'val', s: id, c: val } as Op] : []), ...(Object.keys(style).length ? [{ t: 'style', s: id, c: style } as Op] : [])]
  }
  return []
}
