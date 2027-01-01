// Verbundene Zellen: wo sie liegen, Auswahl darauf erweitern, verbinden und lösen. Gespeichert je Blatt als Zelle oben links → Zeilen und Spalten.
import { keyOf, parseKey } from './formula.ts'
import type { Box } from './grid.ts'
import type { Merges } from './layout.ts'
// [feature:tablelinks]
import { type Cell, type Content, type Link, type Op, type Sheet, type Style, type Url, targetOf } from './table.ts'
// [feature:tablelinks:else]
// import type { Cell, Content, Link, Op, Sheet, Style } from './table.ts'
// [/feature:tablelinks]

export interface Merged {
  list: Box[]
  /** Verbund, zu dem die Zelle gehört */
  at(row: number, col: number): Box | null
  /** Bereich so erweitern, dass kein Verbund angeschnitten wird */
  grow(b: Box): Box
}
const meet = (a: Box, b: Box) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2
const NONE: Merged = { list: [], at: () => null, grow: b => b }
const known = new WeakMap<Merges, Merged>()
export function mergesOf(s: Sheet): Merged {
  if (!s.merges) return NONE
  let m = known.get(s.merges)
  if (m) return m
  const list: Box[] = []
  // Feste Reihenfolge: Überschneiden sich zwei gleichzeitig verbundene Bereiche, gilt überall derselbe
  for (const [k, [h, w]] of Object.entries(s.merges).sort(([a], [b]) => a < b ? -1 : 1)) {
    const p = parseKey(k), b = { r1: p.row, c1: p.col, r2: p.row + h - 1, c2: p.col + w - 1 }
    if (!list.some(x => meet(x, b))) list.push(b)
  }
  m = {
    list, at: (r, c) => list.find(b => r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2) ?? null,
    grow: b => { for (let again = true; again;) { again = false; for (const x of list) if (meet(x, b) && (x.r1 < b.r1 || x.r2 > b.r2 || x.c1 < b.c1 || x.c2 > b.c2)) { b = { r1: Math.min(b.r1, x.r1), c1: Math.min(b.c1, x.c1), r2: Math.max(b.r2, x.r2), c2: Math.max(b.c2, x.c2) }; again = true } } return b },
  }
  known.set(s.merges, m)
  return m
}
/** Zelle unter einem Verbund, also nicht seine erste */
export const isCovered = (m: Merged, row: number, col: number) => { const b = m.at(row, col); return !!b && (b.r1 !== row || b.c1 !== col) }

const touched = (s: Sheet, box: Box) => Object.keys(s.merges ?? {}).filter(k => { const p = parseKey(k), [h, w] = s.merges![k]; return meet(box, { r1: p.row, c1: p.col, r2: p.row + h - 1, c2: p.col + w - 1 }) })
/** Verbund im Bereich lösen; leer, wenn es dort keinen gibt */
export function unmergeOps(s: Sheet, box: Box): Op[] {
  const keys = touched(s, box)
  return keys.length ? [{ t: 'merge', s: s.id, c: Object.fromEntries(keys.map(k => [k, null])) }] : []
}
/** Bereich verbinden, mit rows jede Zeile für sich. Es bleibt der erste Inhalt, er rückt nach oben links; dropped: so viele weitere Inhalte entfallen. */
export function mergeOps(s: Sheet, box: Box, o: { rows?: boolean; center?: boolean } = {}): { ops: Op[]; dropped: number } {
  // [feature:tablelinks]
  const merge: Record<string, [number, number] | null> = Object.fromEntries(touched(s, box).map(k => [k, null])), val: Record<string, Content | null> = {}, style: Record<string, Style> = {}, link: Record<string, Link | Url> = {}
  // [feature:tablelinks:else]
  // const merge: Record<string, [number, number] | null> = Object.fromEntries(touched(s, box).map(k => [k, null])), val: Record<string, Content | null> = {}, style: Record<string, Style> = {}, link: Record<string, Link> = {}
  // [/feature:tablelinks]
  const parts = o.rows ? Array.from({ length: box.r2 - box.r1 + 1 }, (_, i) => ({ ...box, r1: box.r1 + i, r2: box.r1 + i })) : [box], by = new Map<number, [string, Cell, number, number][]>()
  for (const [k, c] of Object.entries(s.cells)) {
    if (c.v === undefined && c.f === undefined || c.v === '') continue
    const p = parseKey(k)
    if (p.row < box.r1 || p.row > box.r2 || p.col < box.c1 || p.col > box.c2) continue
    const i = o.rows ? p.row - box.r1 : 0; by.set(i, [...by.get(i) ?? [], [k, c, p.row, p.col]])
  }
  let dropped = 0
  parts.forEach((b, i) => {
    const h = b.r2 - b.r1 + 1, w = b.c2 - b.c1 + 1, first = keyOf(b.r1, b.c1)
    if (h * w < 2) return
    merge[first] = [h, w]
    const full = (by.get(i) ?? []).sort((x, y) => x[2] - y[2] || x[3] - y[3])
    if (full.length && full[0][0] !== first) {
      const c = full[0][1]
      val[first] = c.f !== undefined ? { f: c.f } : { v: c.v, ...(c.x ? { x: c.x } : {}) }; val[full[0][0]] = null
      // [feature:tablelinks]
      if (targetOf(c)) link[first] = targetOf(c)!
      // [feature:tablelinks:else]
      // if (c.l) link[first] = c.l
      // [/feature:tablelinks]
      if (c.s?.nf) style[first] = { nf: c.s.nf }
    }
    for (const x of full.slice(1)) val[x[0]] = null
    dropped += Math.max(0, full.length - 1)
    if (o.center) style[first] = { ...style[first], al: 'center' }
  })
  const ops: Op[] = []
  if (Object.keys(val).length) ops.push({ t: 'val', s: s.id, c: val })
  if (Object.keys(link).length) ops.push({ t: 'link', s: s.id, c: link })
  if (Object.keys(style).length) ops.push({ t: 'style', s: s.id, c: style })
  // Kommentare verdeckter Zellen ziehen in die sichtbare um, als Antwort, wenn dort schon einer steht
  for (const b of parts) {
    const first = keyOf(b.r1, b.c1), l = Object.keys(s.comments ?? {}).filter(k => { const p = parseKey(k); return k !== first && p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 })
    if (!l.length || (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1) < 2) continue
    ops.push({ t: 'comment', s: s.id, c: Object.fromEntries(l.map(k => [k, null])) }, ...l.map((k): Op => ({ t: 'comment', s: s.id, c: { [first]: s.comments![k] } })))
  }
  if (Object.values(merge).some(x => x)) ops.push({ t: 'merge', s: s.id, c: merge })
  return { ops, dropped }
}
