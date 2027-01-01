// Was ein Blatt neben den Zellen hat und beim Einfügen und Löschen von Zeilen und Spalten mitwandert: Filter, Fixierung, Höhen, verbundene Zellen.
// Dazu das Umordnen von Zeilen (Sortieren). Reine Rechnung, angewendet in table.ts.
import { followRow, keyOf, parseKey } from './formula.ts'
import type { Cell, Content, Op, Sheet, Style } from './table.ts'

/** Überschriften in Zeile r, Daten bis r2 (darunter Angefügtes gehört dazu, siehe rows.ts). hide: ausgeblendete Werte je Spalte (Schreibweise: filterKey) */
export interface Filter { r: number; r2: number; c1: number; c2: number; hide?: Record<string, string[]> }
/** Ober- und unterhalb bzw. links und rechts fixiert: Anzahl Zeilen und Spalten ab dem Anfang */
export interface Freeze { r: number; c: number }
/** Verbundene Zellen: Zelle oben links → Zeilen und Spalten */
export type Merges = Record<string, [number, number]>
type Axis = 'row' | 'col'

/** n > 0: eingefügt, n < 0: gelöscht, jeweils ab at */
export const shiftIndex = (v: number, at: number, n: number): number | null => v < at ? v : n < 0 && v < at - n ? null : v + n
/** Bereich von bis; null: ganz gelöscht */
export function shiftSpan(a: number, b: number, at: number, n: number): [number, number] | null {
  if (n > 0) return [a < at ? a : a + n, b < at ? b : b + n]
  const x = shiftIndex(a, at, n) ?? at, y = shiftIndex(b, at, n) ?? at - 1
  return x <= y ? [x, y] : null
}
export function shiftFilter(f: Filter | undefined, axis: Axis, at: number, n: number): Filter | undefined {
  if (!f) return undefined
  if (axis === 'row') { const r = shiftIndex(f.r, at, n); return r == null ? undefined : { ...f, r, r2: Math.max(r, shiftSpan(f.r, f.r2, at, n)![1]) } }
  const c = shiftSpan(f.c1, f.c2, at, n)
  if (!c) return undefined
  const hide = f.hide && Object.fromEntries(Object.entries(f.hide).flatMap(([k, v]) => { const to = shiftIndex(Number(k), at, n); return to == null ? [] : [[to, v]] }))
  return { r: f.r, r2: f.r2, c1: c[0], c2: c[1], ...(hide && Object.keys(hide).length ? { hide } : {}) }
}
export function shiftFreeze(f: Freeze | undefined, axis: Axis, at: number, n: number): Freeze | undefined {
  if (!f) return undefined
  const k = axis === 'row' ? 'r' : 'c', v = f[k], x = { ...f, [k]: at >= v ? v : n > 0 ? v + n : v - (Math.min(v, at - n) - at) }
  return x.r || x.c ? x : undefined
}
export function shiftMerges(m: Merges | undefined, axis: Axis, at: number, n: number): Merges | undefined {
  if (!m) return undefined
  const out: Merges = {}, i = axis === 'row' ? 0 : 1
  for (const [k, size] of Object.entries(m)) {
    const p = parseKey(k), x = shiftSpan(p[axis], p[axis] + size[i] - 1, at, n)
    if (!x) continue
    const s: [number, number] = [...size]; s[i] = x[1] - x[0] + 1
    if (s[0] * s[1] > 1) out[axis === 'row' ? keyOf(x[0], p.col) : keyOf(p.row, x[0])] = s
  }
  return Object.keys(out).length ? out : undefined
}

/** Formel und Ausgangsformel einer Zelle umschreiben */
export const fixCell = <T extends Content>(c: T, fix: (f: string) => string): T => {
  if (c.f !== undefined) { const f = fix(c.f); return f === c.f ? c : { ...c, f } }
  if (!c.x) return c
  const x = fix(c.x); return x === c.x ? c : { ...c, x }
}

// ---------------- Zeilen umordnen ----------------

/** Zeile r + i bekommt den Inhalt der bisherigen Zeile r + from[i], nur in den Spalten c1 bis c2. Rahmen bleiben an ihrem Platz, mit keep auch
 * die Füllfarbe (abwechselnd gefärbte Zeilen). Bezüge auf die eigene Zeile wandern mit. */
export type Sort = Extract<Op, { t: 'sort' }>
export const inverse = (from: number[]) => { const out = new Array<number>(from.length); from.forEach((x, i) => { out[x] = i }); return out }
/** Neue Zeile zu einer bisherigen */
export const sortedRow = (op: Sort, inv: number[], row: number, col: number) => col >= op.c1 && col <= op.c2 && row >= op.r && row < op.r + op.from.length ? op.r + inv[row - op.r] : row
/** Aussehen aufteilen: was am Platz bleibt, was mitwandert */
export function splitStyle(s: Style | undefined, keep: boolean | undefined): [Style, Style] {
  const stay: Record<string, unknown> = {}, go: Record<string, unknown> = {}
  // [feature:cellformat]
  // Die Farbe einer Linie gehört zur Linie
  const line = /^b[tblr]c?$/
  // [feature:cellformat:else]
  // const line = /^b[tblr]$/
  // [/feature:cellformat]
  for (const [k, v] of Object.entries(s ?? {})) (line.test(k) || keep && k === 'bg' ? stay : go)[k] = v
  return [stay as Style, go as Style]
}
export function sortCells(s: Sheet, op: Sort): Record<string, Cell> {
  const inv = inverse(op.from), out: Record<string, Cell> = {}
  const add = (k: string, c: Cell) => { const x = out[k]; out[k] = { ...x, ...c, ...(x?.s || c.s ? { s: { ...x?.s, ...c.s } } : {}) } }
  for (const [k, c] of Object.entries(s.cells)) {
    const p = parseKey(k), row = sortedRow(op, inv, p.row, p.col)
    if (row === p.row) { add(k, c); continue }
    const [stay, go] = splitStyle(c.s, op.keep), { s: _, ...rest } = c
    if (Object.keys(stay).length) add(k, { s: stay })
    add(keyOf(row, p.col), { ...fixCell(rest, f => followRow(f, s.name, p.row, row)), ...(Object.keys(go).length ? { s: go } : {}) })
  }
  for (const [k, c] of Object.entries(out)) if (!Object.keys(c).length) delete out[k]
  return out
}
/** Angaben je Zelle (Kommentare) wandern mit ihrer Zeile */
export const sortKeys = <T>(c: Record<string, T>, op: Sort): Record<string, T> => { const inv = inverse(op.from); return Object.fromEntries(Object.entries(c).map(([k, x]) => { const p = parseKey(k); return [keyOf(sortedRow(op, inv, p.row, p.col), p.col), x] })) }
/** Ein Schritt, der auf dem unsortierten Stand gemacht wurde, nach dem Sortieren */
export function afterSort(op: Op, done: Sort, name: string): Op | null {
  const inv = inverse(done.from), to = (k: string) => { const p = parseKey(k); return keyOf(sortedRow(done, inv, p.row, p.col), p.col) }
  if (op.t === 'val') return { ...op, c: Object.fromEntries(Object.entries(op.c).map(([k, x]): [string, Content | null] => { const n = to(k); return [n, n === k || !x ? x : fixCell(x, f => followRow(f, name, parseKey(k).row, parseKey(n).row))] })) }
  if (op.t === 'link') return { ...op, c: Object.fromEntries(Object.entries(op.c).map(([k, x]) => [to(k), x])) }
  if (op.t === 'comment') return { ...op, c: sortKeys(op.c, done) }
  if (op.t === 'style') {
    const c: Record<string, Style | null> = {}
    for (const [k, x] of Object.entries(op.c)) {
      const n = to(k)
      if (n === k || !x) { c[n] = x; continue }
      const [stay, go] = splitStyle(x, done.keep)
      if (Object.keys(stay).length) c[k] = { ...c[k], ...stay }
      if (Object.keys(go).length) c[n] = { ...c[n], ...go }
    }
    return { ...op, c }
  }
  if (op.t === 'sort') {
    if (op.c1 > done.c2 || op.c2 < done.c1 || op.r >= done.r + done.from.length || done.r >= op.r + op.from.length) return op
    // Zwei sortieren gleichzeitig: Der spätere Schritt gilt, wenn er denselben Bereich meint
    if (op.c1 !== done.c1 || op.c2 !== done.c2) return null
    const from = op.from.map(x => sortedRow(done, inv, op.r + x, op.c1) - op.r)
    return from.every(x => x >= 0 && x < from.length) ? { ...op, from } : null
  }
  return op
}
const overlap = (a: Sort, b: Sort) => a.c1 <= b.c2 && b.c1 <= a.c2 && a.r < b.r + b.from.length && b.r < a.r + a.from.length
/** Zurück auf den Stand vor dem Sortieren, für Umrechnungen: kein Sortieren eines Benutzers */
const unsort = (x: Sort): Sort => ({ ...x, from: inverse(x.from), via: true })
/** Zwei sortieren zugleich, b gilt zuerst: beide so, dass sie nach dem jeweils anderen dasselbe meinen. yields: Rückgängig lässt stehen, was ein anderer seither sortiert hat.
 * null: Sie berühren sich nicht */
export function crossSort(a: Sort, b: Sort, yields: boolean): { mine: Sort[]; theirs: Sort[] } | null {
  if (!overlap(a, b)) return null
  if (a.via) return { mine: [unsort(b), a, { ...b, via: true }], theirs: [b] }
  // Derselbe Bereich: Der spätere Schritt gilt, vom früheren bleibt danach nichts. Sonst bleibt der frühere
  const x = yields && !b.via ? null : afterSort(a, b, '') as Sort | null
  return x ? { mine: [x], theirs: [] } : { mine: [], theirs: [unsort(a), b] }
}
/** Umrechnungen, die aufeinander folgen, zusammenfassen; heben sie sich auf, entfallen sie */
export function tidySorts(ops: Op[]): Op[] {
  if (!ops.some(x => x.t === 'sort')) return ops
  const out: Op[] = [], still = (x: Op) => x.t === 'sort' && !!x.via && x.from.every((v, i) => v === i)
  for (const x of ops) {
    const y = out[out.length - 1]
    if (still(x)) continue
    if (x.t !== 'sort' || !x.via || y?.t !== 'sort' || !y.via || x.s !== y.s || x.c1 !== y.c1 || x.c2 !== y.c2 || x.r > y.r + y.from.length || y.r > x.r + x.from.length) { out.push(x); continue }
    const r = Math.min(x.r, y.r), n = Math.max(x.r + x.from.length, y.r + y.from.length) - r, at = (q: Sort, i: number) => i >= q.r && i < q.r + q.from.length ? q.r + q.from[i - q.r] : i
    const one: Op = { ...x, r, from: Array.from({ length: n }, (_, i) => at(y, at(x, r + i)) - r) }
    if (still(one)) out.pop(); else out[out.length - 1] = one
  }
  return out
}
/** Das Sortieren selbst nach dem Einfügen (n > 0) oder Löschen (n < 0) von Zeilen und Spalten */
export function shiftSort(op: Sort, axis: Axis, at: number, n: number): Sort | null {
  if (axis === 'col') { const c = shiftSpan(op.c1, op.c2, at, n); return c && { ...op, c1: c[0], c2: c[1] } }
  const len = op.from.length
  if (at >= op.r + len) return op
  const r = shiftSpan(op.r, op.r + len - 1, at, n)
  if (!r) return null
  const from = op.from.flatMap(x => { const y = shiftIndex(op.r + x, at, n); return y == null ? [] : [y - r[0]] })
  // Neue Zeilen mittendrin kommen ans Ende
  if (n > 0 && at > op.r) for (let i = 0; i < n; i++) from.push(at + i - r[0])
  return { ...op, r: r[0], from }
}
