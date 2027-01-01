// Alle Formeln einer Tabelle rechnen: Reihenfolge, Zirkel, Überlauf, Namen und Tabellenbereiche. Die einzelne Formel rechnet evaluate.ts.
// Ohne Rekursion über Zellen, damit lange Ketten (laufender Saldo) nicht den Stapel sprengen.
import { type Box, boxOf, type CellError, evaluate, evaluateAll, isError, keyOf, type Matrix, type Node, type Parsed, parse, parseKey, type Source, type TabRef, type Value } from './formula.ts'
import { hiddenSet } from './hide.ts'
import { parsed, findName, tabArea, tabBox } from './names.ts'
import { hiddenRows, isTotal } from './rows.ts'
import { filtering } from './tabRows.ts' // [feature:tableformat]
import { type Cell, MAX_COLS, MAX_ROWS, plainValue, type Sheet, type Table, type Values } from './table.ts'

/** Was ein Durchgang neben den Werten ergibt. Je Blatt (Id): spill Überlauf je Anker, over Zelle im Überlauf → Anker */
export interface Detail { spill: Record<string, Map<string, Box>>; over: Record<string, Map<string, string>>; trace?: Trace }
/** Beim Umwandeln: moving Zellen, die von Datum, Uhrzeit oder Zufall abhängen; reads tatsächlich gelesene Bereiche; Schlüssel „Blatt-Id!A1“ */
export interface Trace { moving: Set<string>; reads: Map<string, { s: string; b: Box }[]> }
const details = new WeakMap<Values, Detail>()
export const detailOf = (v: Values): Detail | undefined => details.get(v)
/** Zelle gehört zum Überlauf einer anderen: deren Adresse */
export const spillOwner = (v: Values, sheet: string, key: string): string | undefined => details.get(v)?.over[sheet]?.get(key)

/** Aufwand aller Formeln zusammen (gelesene und berechnete Werte) */
const BUDGET = 1e9
const fail = (err: string): CellError => ({ err })
const low = (s: string) => s.toLowerCase()

/** TEILERGEBNIS 101 bis 111 und AGGREGAT lassen auch von Hand ausgeblendete Zeilen weg */
const byHand = (s: Sheet, row: number) => hiddenSet(s.hidden?.row).has(row)
const marks = new Map<string, boolean>()
/** Zellen, die selbst TEILERGEBNIS oder AGGREGAT enthalten, zählen in einem anderen nicht mit (Text in Anführungszeichen außen vor). */
const subtotal = (c: Cell | undefined): boolean => {
  const f = c?.f
  if (f === undefined || !/SUBTOTAL|AGGREGATE/.test(f)) return false
  let x = marks.get(f)
  if (x === undefined) { if (marks.size > 5000) marks.clear(); marks.set(f, x = /(?<![\p{L}\p{N}_.])(?:SUBTOTAL|AGGREGATE)\(/u.test(f.replace(/"(?:[^"]|"")*"/g, '""'))) }
  return x
}

/** Alle Werte des Stands je Blatt. TEILERGEBNIS lässt ausgefilterte Zeilen weg; was der Filter ausblendet, richtet sich nach den Werten ohne Filter. */
export function compute(t: Table, now: () => Date = () => new Date(), trace = false): Values {
  const all = computeAll(t, now, trace)
  // [feature:tableformat]
  if (!filtering(t) || !t.sheets.some(s => Object.values(s.cells).some(subtotal))) return all
  // [feature:tableformat:else]
  // if (!t.sheets.some(s => s.filter?.hide) || !t.sheets.some(s => Object.values(s.cells).some(subtotal))) return all
  // [/feature:tableformat]
  return computeAll(t, now, trace, hiddenRows(t, all))
}


// ---------------- Ein Durchgang ----------------

/** Spalte: v Werte, rows Zeilen mit Formeln (aufsteigend), st ihr Zustand (0 offen, 1 in Arbeit, 2 fertig), done: so viele sind von Anfang an fertig */
interface Column { v: Map<number, Value>; rows: number[]; st: Uint8Array; done: number; moving: Set<number> }
interface Grid { s: Sheet; cols: Map<number, Column>; /** Spalten mit Formeln */ forms: number[]; last: number; matrices: Map<string, Matrix>; size: number; /** Überläufe: angenommene und in diesem Durchgang entstandene */ assumed: [number, number, Box][] }
interface Spot { g: Grid; row: number; col: number; c: Column; i: number }
interface Area { g: Grid; b: Box }
interface Job extends Spot { p: Parsed; areas: Area[]; /** Wie weit die Bereiche geprüft sind */ a: number; k: number; n: number }
/** Ein Bereich enthält noch nicht gerechnete Formeln: erst diese, dann noch einmal */
class Need { readonly a: Area; constructor(a: Area) { this.a = a } }

const lower = (a: number[], x: number) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m } return lo }
const cross = (a: Box, b: Box) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2

function computeAll(t: Table, now: () => Date, tracing: boolean, hidden: Record<string, Set<number>> = {}): Values {
  /** Anker, die in keinem Durchgang mehr überlaufen dürfen, mit ihrem Fehler */
  const broken = new Map<string, string>()
  let assumed: Record<string, Map<string, Box>> = {}
  for (let round = 0; ; round++) {
    const r = pass(t, now, tracing, hidden, assumed, broken)
    const anchors = [...new Set([...Object.keys(r.detail.spill), ...Object.keys(assumed)])].flatMap(s => [...new Set([...r.detail.spill[s]?.keys() ?? [], ...assumed[s]?.keys() ?? []])].map(k => [s, k] as const))
    const same = (a: Box | undefined, b: Box | undefined) => a === b || !!a && !!b && a.r2 === b.r2 && a.c2 === b.c2
    const moved = anchors.filter(([s, k]) => !same(r.detail.spill[s]?.get(k), assumed[s]?.get(k)))
    if (!moved.length && !r.again) { details.set(r.values, r.detail); return r.values }
    // Ein Überlauf, der von sich selbst abhängt, kommt nie zur Ruhe
    for (const [s, k] of moved) { if (isError(r.values[s]?.get(k)) && (r.values[s].get(k) as CellError).err === '#CIRC!') broken.set(s + '!' + k, '#CIRC!'); else if (round > 4) broken.set(s + '!' + k, '#SPILL!') }
    assumed = r.detail.spill
  }
}

function pass(t: Table, now: () => Date, tracing: boolean, hidden: Record<string, Set<number>>, assumed: Record<string, Map<string, Box>>, broken: Map<string, string>): { values: Values; detail: Detail; again: boolean } {
  const grids = new Map<string, Grid>(), byId = new Map<string, Grid>(), values: Values = {}, detail: Detail = { spill: {}, over: {}, ...(tracing ? { trace: { moving: new Set(), reads: new Map() } } : {}) }
  const budget = { left: BUDGET }, used = { row: 0, col: 0 }, { trace } = detail
  let again = false
  for (const s of t.sheets) {
    const g: Grid = { s, cols: new Map(), forms: [], last: -1, matrices: new Map(), size: 0, assumed: [...assumed[s.id] ?? []].map(([k, b]) => { const p = parseKey(k); return [p.row, p.col, b] }) }
    if (!grids.has(low(s.name))) grids.set(low(s.name), g)
    byId.set(s.id, g); values[s.id] = new Map()
    for (const k in s.cells) {
      const x = s.cells[k]
      if (x.f === undefined && x.v === undefined) continue
      const p = parseKey(k); let c = g.cols.get(p.col)
      if (!c) g.cols.set(p.col, c = { v: new Map(), rows: [], st: new Uint8Array(0), done: 0, moving: new Set() })
      if (p.row > g.last) g.last = p.row
      if (p.col > used.col) used.col = p.col
      if (x.f === undefined) { const v = plainValue(x); c.v.set(p.row, v); values[s.id].set(k, v) } else c.rows.push(p.row)
    }
    for (const [i, c] of g.cols) if (c.rows.length) { c.rows.sort((a, b) => a - b); c.st = new Uint8Array(c.rows.length); g.forms.push(i) }
    g.forms.sort((a, b) => a - b)
    for (const [, , b] of g.assumed) { used.row = Math.max(used.row, b.r2); used.col = Math.max(used.col, b.c2); g.last = Math.max(g.last, b.r2) }
    used.row = Math.max(used.row, g.last)
  }
  const boxes = new Map<string, ReturnType<typeof tabBox>>()
  const box = (name: string) => { let b = boxes.get(name); if (b === undefined) boxes.set(name, b = tabBox(t, name, isTotal)); return b }

  /** Nächste noch nicht gerechnete Formel in einem Bereich ab der gemerkten Stelle; die eigene zählt mit (Zirkel) */
  const open = (a: Area, from: { k: number; n: number }): Spot | null => {
    const { g, b } = a
    for (; from.k < g.forms.length; from.k++, from.n = -1) {
      const col = g.forms[from.k]
      if (col < b.c1) continue
      if (col > b.c2) { from.k = g.forms.length; break }
      const c = g.cols.get(col)!
      while (c.done < c.rows.length && c.st[c.done] === 2) c.done++
      for (let i = Math.max(c.done, from.n < 0 ? lower(c.rows, b.r1) : from.n); i < c.rows.length && c.rows[i] <= b.r2; i++) if (c.st[i] !== 2) { from.n = i; return { g, row: c.rows[i], col, c, i } }
    }
    for (const [row, col, x] of g.assumed) if (cross(x, b)) { const s = spotAt(g, row, col); if (s && s.c.st[s.i] !== 2) return s }
    return null
  }
  const spotAt = (g: Grid, row: number, col: number): Spot | null => { const c = g.cols.get(col); if (!c) return null; const i = lower(c.rows, row); return c.rows[i] === row ? { g, row, col, c, i } : null }
  const matrix = (g: Grid, r1: number, c1: number, r2: number, c2: number): Matrix => {
    const big = (r2 - r1) * (c2 - c1 + 1) > 8, id = big ? `${r1},${c1},${r2},${c2}` : ''
    const old = big ? g.matrices.get(id) : undefined
    if (old) return old
    const m: Matrix = new Array(r2 - r1 + 1), w = c2 - c1 + 1
    for (let r = 0; r < m.length; r++) m[r] = new Array(w).fill(null)
    for (let c = c1; c <= c2; c++) { const v = g.cols.get(c)?.v; if (!v?.size) continue; if (v.size < m.length) { for (const [r, x] of v) if (r >= r1 && r <= r2) m[r - r1][c - c1] = x } else for (let r = r1; r <= r2; r++) { const x = v.get(r); if (x !== undefined) m[r - r1][c - c1] = x } }
    // Merken, damit SVERWEIS & Co. denselben Bereich nicht tausendfach neu lesen; die Grenze hält den Speicher klein
    if (big) { g.size += m.length * w; if (g.size > 4e6) { g.matrices.clear(); g.size = m.length * w } g.matrices.set(id, m) }
    return m
  }

  // Für alle Formeln dieselbe Umgebung, nur die eigene Zelle wechselt
  let at: Job, shifting = false, reads: { s: string; b: Box }[] = []
  const own = { row: 0, col: 0 }, names = new Map<string, Node | null>()
  const grid = (name: string | null): Grid | undefined => name == null ? at.g : grids.get(low(name))
  const ready = (g: Grid, b: Box) => {
    if (open({ g, b }, { k: 0, n: -1 })) throw new Need({ g, b })
    if (!trace) return
    reads.push({ s: g.s.id, b })
    if (!shifting) for (let c = b.c1; c <= b.c2 && !shifting; c++) { const m = g.cols.get(c)?.moving; if (m?.size) for (const r of m) if (r >= b.r1 && r <= b.r2) { shifting = true; break } }
  }
  const src: Source = {
    lang: t.lang, own, budget, used: () => used,
    now: () => { shifting = true; return now() }, random: () => { shifting = true; return Math.random() },
    lastRow: n => grid(n)?.last ?? 0,
    skip: (n, r, _c, all) => { const g = grid(n); return !!g && (!!hidden[g.s.id]?.has(r) || all && byHand(g.s, r)) },
    nested: (n, r, c) => subtotal(grid(n)?.s.cells[keyOf(r, c)]),
    range: (n, r1, c1, r2, c2) => { const g = grid(n); if (!g) return null; ready(g, { r1, c1, r2, c2 }); return matrix(g, r1, c1, r2, c2) },
    name: s => { const k = findName(t.names, s); if (k === undefined || t.names![k].cols) { if (k === undefined) return null; return { t: 'tab', x: { tab: k, parts: [], from: null, to: null } } } let n = names.get(k); if (n === undefined) names.set(k, n = parsed(t.names![k].f)?.node ?? null); return n },
    tab: (x: TabRef) => { const a = tabArea(t, x, box, { sheet: at.g.s, row: at.row, col: at.col }); if (typeof a === 'string') throw fail(a); return a },
    spill: (n, row, col) => { const g = grid(n), s = g && spotAt(g, row, col); if (!s) return null; if (s.c.st[s.i] !== 2) throw new Need({ g, b: { r1: row, r2: row, c1: col, c2: col } }); if (trace && s.c.moving.has(row)) shifting = true; return detail.spill[g.s.id]?.get(keyOf(row, col)) ?? { r1: row, r2: row, c1: col, c2: col } },
    formula: (n, r, c) => grid(n)?.s.cells[keyOf(r, c)]?.f ?? null,
    sheet: n => { const g = grid(n), i = g ? t.sheets.indexOf(g.s) : -1; return i < 0 ? null : i + 1 }, sheets: () => t.sheets.length,
  }

  const job = (s: Spot): Job | null => {
    const p = parsed(s.g.s.cells[keyOf(s.row, s.col)].f!)
    if (!p) return null
    const areas: Area[] = []
    for (const r of p.refs) { const g = r.sheet == null ? s.g : grids.get(low(r.sheet)); if (g) areas.push({ g, b: boxOf(r, g.last) }) }
    return { ...s, p, areas, a: 0, k: 0, n: -1 }
  }
  const finish = (s: Spot, v: Value) => { s.c.v.set(s.row, v); values[s.g.s.id].set(keyOf(s.row, s.col), v); s.c.st[s.i] = 2 }
  /** Ergebnis mit mehreren Werten in die freien Zellen daneben und darunter schreiben */
  const spread = (s: Spot, m: Matrix): Value => {
    const { g } = s, key = keyOf(s.row, s.col), b = { r1: s.row, c1: s.col, r2: s.row + m.length - 1, c2: s.col + m[0].length - 1 }
    if (b.r2 >= MAX_ROWS || b.c2 >= MAX_COLS) return fail('#SPILL!')
    const own = (r: number, c: number) => r === s.row && c === s.col
    for (let c = b.c1; c <= b.c2; c++) { const x = g.cols.get(c); if (!x) continue; for (let i = lower(x.rows, b.r1); i < x.rows.length && x.rows[i] <= b.r2; i++) if (!own(x.rows[i], c)) return fail('#SPILL!') }
    for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (!own(r, c)) { const x = g.s.cells[keyOf(r, c)]; if (x && (x.v !== undefined || x.f !== undefined)) return fail('#SPILL!') }
    for (const [k, [h, w]] of Object.entries(g.s.merges ?? {})) { const p = parseKey(k); if (cross(b, { r1: p.row, c1: p.col, r2: p.row + h - 1, c2: p.col + w - 1 })) return fail('#SPILL!') }
    const spills = detail.spill[g.s.id] ??= new Map(), over = detail.over[g.s.id] ??= new Map()
    // Treffen sich zwei Überläufe, behält der obere (bei gleicher Zeile der linke) den Platz, unabhängig von der Reihenfolge beim Rechnen
    for (const [k, x] of spills) if (cross(b, x)) {
      if (x.r1 < s.row || x.r1 === s.row && x.c1 < s.col) return fail('#SPILL!')
      broken.set(g.s.id + '!' + k, '#SPILL!'); again = true; return m[0][0]
    }
    spills.set(key, b)
    for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (!own(r, c)) {
      let x = g.cols.get(c); if (!x) g.cols.set(c, x = { v: new Map(), rows: [], st: new Uint8Array(0), done: 0, moving: new Set() })
      const v = m[r - b.r1][c - b.c1], k = keyOf(r, c)
      x.v.set(r, v); values[g.s.id].set(k, v); over.set(k, key); if (shifting) x.moving.add(r)
    }
    g.last = Math.max(g.last, b.r2); used.row = Math.max(used.row, b.r2); used.col = Math.max(used.col, b.c2)
    return m[0][0]
  }
  const run = (first: Spot) => {
    const start = job(first)
    if (!start) { finish(first, fail('#NAME?')); return }
    const stack = [start]; first.c.st[first.i] = 1
    while (stack.length) {
      const x = stack[stack.length - 1]
      let next: Spot | null = null
      while (x.a < x.areas.length && !(next = open(x.areas[x.a], x))) { x.a++; x.k = 0; x.n = -1 }
      if (next) {
        if (next.c.st[next.i] === 1) { finish(x, fail('#CIRC!')); stack.pop(); continue }
        const j = job(next)
        if (j) { next.c.st[next.i] = 1; stack.push(j) } else finish(next, fail('#NAME?'))
        continue
      }
      at = x; own.row = x.row; own.col = x.col; shifting = false; reads = []
      const id = x.g.s.id + '!' + keyOf(x.row, x.col), err = broken.get(id)
      let v: Value | Matrix
      if (err) v = fail(err)
      else try { v = evaluateAll(x.p.node, src) } catch (e) { if (e instanceof Need) { x.areas.push(e.a); x.a = x.areas.length - 1; x.k = 0; x.n = -1; continue } throw e }
      finish(x, Array.isArray(v) ? spread(x, v) : v); stack.pop()
      if (trace) { trace.reads.set(id, reads); if (shifting) { trace.moving.add(id); x.c.moving.add(x.row) } }
    }
  }
  for (const g of byId.values()) for (const col of [...g.forms]) { const c = g.cols.get(col)!; for (let i = 0; i < c.rows.length; i++) if (!c.st[i]) run({ g, row: c.rows[i], col, c, i }) }
  return { values, detail, again }
}

const ends = new WeakMap<Map<string, Value>, number>()
/** Letzte Zeile mit einem Wert */
export const lastRowOf = (m: Map<string, Value> | undefined): number => { if (!m) return 0; let n = ends.get(m); if (n === undefined) { n = 0; for (const k of m.keys()) n = Math.max(n, parseKey(k).row); ends.set(m, n) } return n }
/** Umgebung, um eine Formel auf dem Blatt own für die Zelle at aus schon gerechneten Werten zu rechnen, ohne dass sie darin steht */
export function around(t: Table, values: Values, own: Sheet, at: { row: number; col: number }, now: () => Date = () => new Date()): Source & { range: NonNullable<Source['range']> } {
  const find = (n: string | null) => n == null ? own : t.sheets.find(s => low(s.name) === low(n)), last = (s: Sheet) => lastRowOf(values[s.id])
  let hidden: Record<string, Set<number>> | undefined
  return {
    now, lang: t.lang, own: at, lastRow: n => { const s = find(n); return s ? last(s) : 0 }, used: () => ({ row: Math.max(0, ...t.sheets.map(last)), col: MAX_COLS - 1 }), budget: { left: 2e7 },
    skip: (n, r, _c, all) => { const s = find(n); return !!s && (!!(hidden ??= hiddenRows(t, values))[s.id]?.has(r) || all && byHand(s, r)) }, nested: (n, r, c) => subtotal(find(n)?.cells[keyOf(r, c)]),
    range: (n, r1, c1, r2, c2) => { const s = find(n), m = s && values[s.id]; return s ? Array.from({ length: r2 - r1 + 1 }, (_, r) => Array.from({ length: c2 - c1 + 1 }, (_x, c) => m?.get(keyOf(r1 + r, c1 + c)) ?? null)) : null },
    name: s => { const k = findName(t.names, s); return k === undefined ? null : t.names![k].cols ? { t: 'tab', x: { tab: k, parts: [], from: null, to: null } } : parsed(t.names![k].f)?.node ?? null },
    tab: x => { const a = tabArea(t, x, n => tabBox(t, n, isTotal), { sheet: own, ...at }); if (typeof a === 'string') throw fail(a); return a },
    spill: (n, r, c) => { const s = find(n); return !s || s.cells[keyOf(r, c)]?.f === undefined ? null : details.get(values)?.spill[s.id]?.get(keyOf(r, c)) ?? { r1: r, r2: r, c1: c, c2: c } },
    formula: (n, r, c) => find(n)?.cells[keyOf(r, c)]?.f ?? null, sheet: n => { const s = find(n), i = s ? t.sheets.indexOf(s) : -1; return i < 0 ? null : i + 1 }, sheets: () => t.sheets.length,
  }
}
/** Dieselben Werte mit weiteren Blättern; Überläufe bleiben bekannt */
export const withSheets = (v: Values, more: Values): Values => { const out = { ...v, ...more }, d = details.get(v); if (d) details.set(out, d); return out }

/** Vorläufiges Ergebnis einer Formel, die gerade geschrieben wird; null, solange sie unvollständig ist oder sich selbst meint. */
export function preview(t: Table, values: Values, sheet: string, key: string, f: string, now: () => Date = () => new Date()): Value {
  let p: Parsed
  try { p = parse(f) } catch { return null }
  const own = t.sheets.find(s => s.id === sheet), at = parseKey(key)
  if (!own) return null
  class Self {}
  const env = around(t, values, own, at, now)
  try {
    const v = evaluate(p.node, { ...env, range: (n, r1, c1, r2, c2) => {
      if ((n == null || low(n) === low(own.name)) && at.row >= r1 && at.row <= r2 && at.col >= c1 && at.col <= c2) throw new Self()
      return env.range(n, r1, c1, r2, c2)
    } })
    return isError(v) && v.err === '#NAME?' ? null : v
  } catch (e) { if (e instanceof Self) return null; throw e }
}
