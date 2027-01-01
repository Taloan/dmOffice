// Bedingte Formatierung: Regeln mit ihren Bereichen und das Aussehen, das sich daraus für eine Zelle ergibt.
// Reine Rechnung (tests/officeConds.test.ts); Oberfläche in CondsUi.tsx, Excel in xlsx/conds.ts.
import { type Area, areasOf, cornerOf, cutAreas, joinAreas, meets, readAreas, within } from './areas.ts'
import { shiftAreas } from './areas.ts'
import { COMPARES, type Compare, evalAt } from './checks.ts'
import { isError, keyOf, moveFormula, parseKey, renameInFormula, shiftFormula, type Value } from './formula.ts'
import type { Box } from './grid.ts'
import { type Line, MAX_COLS, MAX_ROWS, type NumberFormat, type Op, readFormat, type Sheet, type Table, type Values } from './table.ts'
import { isLine } from './table.ts' // [feature:cellformat]

export const COND_KINDS = ['cell', 'text', 'date', 'blank', 'error', 'dup', 'top', 'avg', 'formula', 'scale', 'bar', 'icons'] as const
export type CondKind = typeof COND_KINDS[number]
export const PERIODS = ['yesterday', 'today', 'tomorrow', 'last7Days', 'lastWeek', 'thisWeek', 'nextWeek', 'lastMonth', 'thisMonth', 'nextMonth'] as const
export type Period = typeof PERIODS[number]
/** Nur was die Regel ändert; false hebt die Angabe der Zelle auf */
export interface CondStyle { b?: boolean; i?: boolean; u?: boolean; st?: boolean; c?: string; bg?: string; bt?: Line; br?: Line; bb?: Line; bl?: Line; nf?: NumberFormat
  btc?: string; brc?: string; bbc?: string; blc?: string // [feature:cellformat]
}
/** Stelle einer Farbskala, Ende eines Balkens oder Schwelle eines Symbols. v: Formel; auto: kleinster oder größter Wert, mindestens bis 0 */
export interface Point { t: 'min' | 'max' | 'auto' | 'num' | 'pct' | 'pctl'; v?: string; c?: string; /** erst über der Schwelle */ over?: true }
/**
 * n: Reihenfolge, die kleinste zuerst. a, b: Vergleichswert, Text oder Formel (gespeicherte Form ohne „=“), geschrieben für die Zelle at.
 * not: kehrt um (enthält nicht, nicht leer, kein Fehler, eindeutig, unter dem Durchschnitt, unterste). how: wo der Text steht.
 */
export interface CondRule {
  k: CondKind; n: number; op?: Compare; a?: string; b?: string; at?: string; not?: true; how?: 'start' | 'end'; when?: Period
  top?: number; pct?: true; /** Durchschnitt: gleich zählt mit */ eq?: true; /** Standardabweichungen */ dev?: number
  pts?: Point[]; set?: string; rev?: true; /** nur Balken oder Symbol, ohne den Wert */ bare?: true; c?: string; neg?: string; solid?: true
  s?: CondStyle; stop?: true
}
export interface Cond extends CondRule { on: Area[] }
export type Conds = Record<string, Cond>
/** Eine Regel anlegen, ganz ersetzen oder (null) löschen */
export type CondOp = { t: 'cond'; s: string; id: string; rule: Cond | null }

// ---------------- Symbole ----------------

type Glyph = [shape: 'arrow' | 'disc' | 'light' | 'sign' | 'mark' | 'flag' | 'bars' | 'pie' | 'star' | 'tri' | 'boxes', color: string, kind: number]
const R = '#D13438', Y = '#F2B705', G = '#2E9E4F', N = '#7A7A7A', B = '#3B78C4'
const arrows = (turn: number[], c: string[]): Glyph[] => turn.map((x, i) => ['arrow', c[i], x])
/** Vom kleinsten zum größten Wert; arrow: Grad, um die der Pfeil nach oben gedreht ist */
export const ICONS: Record<string, Glyph[]> = {
  '3Arrows': arrows([180, 90, 0], [R, Y, G]), '3ArrowsGray': arrows([180, 90, 0], [N, N, N]), '3Triangles': [['tri', R, 180], ['tri', Y, -1], ['tri', G, 0]],
  '3TrafficLights1': [['disc', R, 0], ['disc', Y, 0], ['disc', G, 0]], '3TrafficLights2': [['light', R, 0], ['light', Y, 0], ['light', G, 0]], '3Signs': [['sign', R, 0], ['sign', Y, 1], ['sign', G, 2]],
  '3Symbols': [['mark', R, 10], ['mark', Y, 11], ['mark', G, 12]], '3Symbols2': [['mark', R, 0], ['mark', Y, 1], ['mark', G, 2]], '3Flags': [['flag', R, 0], ['flag', Y, 0], ['flag', G, 0]], '3Stars': [['star', Y, 0], ['star', Y, 1], ['star', Y, 2]],
  '4Arrows': arrows([180, 135, 45, 0], [R, Y, Y, G]), '4ArrowsGray': arrows([180, 135, 45, 0], [N, N, N, N]), '4RedToBlack': [['disc', '#3B3B3B', 0], ['disc', '#9B9B9B', 0], ['disc', '#E89A9C', 0], ['disc', R, 0]], '4Rating': [['bars', B, 1], ['bars', B, 2], ['bars', B, 3], ['bars', B, 4]],
  '4TrafficLights': [['disc', '#3B3B3B', 0], ['disc', R, 0], ['disc', Y, 0], ['disc', G, 0]],
  '5Arrows': arrows([180, 135, 90, 45, 0], [R, Y, Y, Y, G]), '5ArrowsGray': arrows([180, 135, 90, 45, 0], [N, N, N, N, N]), '5Rating': [['bars', B, 0], ['bars', B, 1], ['bars', B, 2], ['bars', B, 3], ['bars', B, 4]],
  '5Quarters': [['pie', '#3B3B3B', 0], ['pie', '#3B3B3B', 1], ['pie', '#3B3B3B', 2], ['pie', '#3B3B3B', 3], ['pie', '#3B3B3B', 4]], '5Boxes': [['boxes', B, 0], ['boxes', B, 1], ['boxes', B, 2], ['boxes', B, 3], ['boxes', B, 4]],
}
export const evenPoints = (set: string): Point[] => ICONS[set].map((_, i, l) => ({ t: 'pct', v: String(Math.round(i * 100 / l.length)) }))

// ---------------- Lesen ----------------

const HEX = /^#[0-9a-f]{6}$/i, isText = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 8192, isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
export function readCondStyle(x: unknown): CondStyle | undefined {
  if (typeof x !== 'object' || !x) return undefined
  const o = x as Record<string, unknown>, out: Record<string, unknown> = {}
  for (const k of ['b', 'i', 'u', 'st']) if (typeof o[k] === 'boolean') out[k] = o[k]
  for (const k of ['c', 'bg']) if (typeof o[k] === 'string' && HEX.test(o[k] as string)) out[k] = o[k]
  for (const k of ['btc', 'brc', 'bbc', 'blc']) if (typeof o[k] === 'string' && HEX.test(o[k] as string)) out[k] = o[k] // [feature:cellformat]
  // [feature:cellformat]
  for (const k of ['bt', 'br', 'bb', 'bl']) if (isLine(o[k])) out[k] = o[k]
  // [feature:cellformat:else]
  // for (const k of ['bt', 'br', 'bb', 'bl']) if (o[k] === 1 || o[k] === 2) out[k] = o[k]
  // [/feature:cellformat]
  const nf = readFormat(o.nf)
  if (nf) out.nf = nf
  return Object.keys(out).length ? out as CondStyle : undefined
}
export function readCond(x: unknown): Cond | null {
  const o = x as Record<string, unknown> | null, on = o && typeof o === 'object' ? readAreas(o.on, MAX_ROWS, MAX_COLS) : null
  if (!o || !on?.length || !COND_KINDS.includes(o.k as CondKind) || !isNum(o.n)) return null
  const out: Cond = { k: o.k as CondKind, n: o.n, on }
  if (COMPARES.includes(o.op as Compare)) out.op = o.op as Compare
  if (isText(o.a)) out.a = o.a
  if (isText(o.b)) out.b = o.b
  if (typeof o.at === 'string' && /^[A-Z]{1,3}[1-9]\d{0,6}$/.test(o.at)) out.at = o.at
  if (o.how === 'start' || o.how === 'end') out.how = o.how
  if (PERIODS.includes(o.when as Period)) out.when = o.when as Period
  if (isNum(o.top) && o.top >= 1 && o.top <= 100000) out.top = Math.round(o.top)
  if (isNum(o.dev) && o.dev >= 1 && o.dev <= 9) out.dev = Math.round(o.dev)
  for (const k of ['not', 'pct', 'eq', 'rev', 'bare', 'solid', 'stop'] as const) if (o[k] === true) out[k] = true
  for (const k of ['c', 'neg'] as const) if (typeof o[k] === 'string' && HEX.test(o[k] as string)) out[k] = o[k] as string
  if (Array.isArray(o.pts) && o.pts.length <= 5) out.pts = o.pts.flatMap((p): Point[] => p && ['min', 'max', 'auto', 'num', 'pct', 'pctl'].includes(p.t) ? [{ t: p.t, ...(isText(p.v) ? { v: p.v } : {}), ...(typeof p.c === 'string' && HEX.test(p.c) ? { c: p.c } : {}), ...(p.over === true ? { over: true } : {}) }] : [])
  if (typeof o.set === 'string' && Object.hasOwn(ICONS, o.set)) out.set = o.set
  const s = readCondStyle(o.s)
  if (s) out.s = s
  const p = out.pts
  if (out.k === 'scale' ? !p || p.length < 2 || p.length > 3 || p.some(y => !y.c) : out.k === 'bar' ? p?.length !== 2 || !out.c : out.k === 'icons' ? !out.set || p?.length !== ICONS[out.set].length : out.k === 'date' ? !out.when : (out.k === 'cell' || out.k === 'text' || out.k === 'formula') && out.a === undefined) return null
  return out
}
export const isCondId = (k: unknown): k is string => typeof k === 'string' && /^[a-z][a-z0-9]{3,39}$/.test(k)
export function readConds(x: unknown): Conds | undefined {
  if (typeof x !== 'object' || !x || Array.isArray(x)) return undefined
  const out: Conds = {}
  for (const [id, y] of Object.entries(x)) { const c = isCondId(id) ? readCond(y) : null; if (c) out[id] = c }
  return Object.keys(out).length ? out : undefined
}
export function readCondOp(o: Record<string, unknown>): CondOp[] {
  const rule = o.rule === null ? null : readCond(o.rule)
  return typeof o.s === 'string' && isCondId(o.id) && (rule || o.rule === null) ? [{ t: 'cond', s: o.s, id: o.id, rule }] : []
}

// ---------------- Einzelschritte ----------------

export function applyCond(list: Conds | undefined, op: CondOp): Conds | undefined {
  if (op.rule) return { ...list, [op.id]: op.rule }
  if (!list?.[op.id]) return list
  const { [op.id]: _, ...out } = list
  return out
}
export const invertCond = (s: Sheet, op: CondOp): CondOp[] => [{ t: 'cond', s: s.id, id: op.id, rule: s.conds?.[op.id] ?? null }]
export function mapCond<T extends CondRule>(x: T, fix: (f: string) => string): T {
  const one = (f: string | undefined) => f === undefined ? undefined : fix(f), a = one(x.a), b = one(x.b), v = x.pts?.map(p => one(p.v))
  if (a === x.a && b === x.b && !v?.some((y, i) => y !== x.pts![i].v)) return x
  return { ...x, ...(a !== undefined ? { a } : {}), ...(b !== undefined ? { b } : {}), ...(v ? { pts: x.pts!.map((p, i) => v[i] === undefined ? p : { ...p, v: v[i] }) } : {}) }
}
export const mapConds = (c: Conds | undefined, fix: (f: string) => string): Conds | undefined => c && Object.fromEntries(Object.entries(c).map(([id, x]) => [id, mapCond(x, fix)]))
/** Regel so geschrieben, dass sich ihre Formeln auf die Ecke des Bereichs beziehen, etwa nachdem Zellen herausgeschnitten wurden */
export function atCorner(x: Cond): Cond {
  const o = cornerOf(x.on), p = x.at ? parseKey(x.at) : o, down = o.row - p.row, right = o.col - p.col
  if (!down && !right) return x
  const out = mapCond(x, f => moveFormula(f, down, right))
  // Bezüge außerhalb des Blatts lassen sich nicht umschreiben
  return /#REF!/.test(JSON.stringify(out)) ? x : { ...out, at: keyOf(o.row, o.col) }
}
/** Bezugszelle der Formeln einer schon umgeschriebenen Regel, solange sie von der Ecke des Bereichs abweicht: Dort würden Bezüge über den Blattrand reichen */
export function offCorner(x: Cond): string | null { const o = cornerOf(x.on); return x.at && x.at !== keyOf(o.row, o.col) && mapCond(x, f => moveFormula(f, 1, 1)) !== x ? x.at : null }
/** Nach dem Einfügen (n > 0) oder Löschen auf dem Blatt name; null: kein Bereich übrig */
function shiftCond(x: Cond, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): Cond | null {
  let out = x
  if (own) {
    const on = shiftAreas(x.on, axis, at, n, axis === 'row' ? MAX_ROWS : MAX_COLS)
    if (!on.length) return null
    if (x.at) {
      const p = parseKey(x.at), v = p[axis], by = n < 0 && v >= at && v < at - n ? at - n - v : 0, to = v + by < at ? v : v + by + n
      if (by) out = mapCond(out, f => moveFormula(f, axis === 'row' ? by : 0, axis === 'row' ? 0 : by))
      out = { ...out, at: axis === 'row' ? keyOf(to, p.col) : keyOf(p.row, to) }
    }
    out = { ...out, on }
  }
  return mapCond(out, f => shiftFormula(f, name, own, axis, at, n))
}
export function shiftConds(c: Conds | undefined, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): Conds | undefined {
  return c && Object.fromEntries(Object.entries(c).flatMap(([id, x]) => { const y = shiftCond(x, name, own, axis, at, n); return y ? [[id, y]] : [] }))
}
export const shiftCondOp = (op: CondOp, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): CondOp => op.rule ? { ...op, rule: shiftCond(op.rule, name, own, axis, at, n) } : op
export const renameInCondOp = (op: CondOp, fix: (f: string) => string): CondOp => op.rule ? { ...op, rule: mapCond(op.rule, fix) } : op
export const restoreConds = (s: string, before: Conds | undefined, now: Conds | undefined): CondOp[] => Object.entries(before ?? {}).flatMap(([id, c]): CondOp[] => JSON.stringify(c) === JSON.stringify(now?.[id]) ? [] : [{ t: 'cond', s, id, rule: c }])

// ---------------- Auswerten ----------------

/** Was die Regeln an einer Zelle ändern. bar: Anteile der Zellbreite; icon: Symbol i aus dem Satz; bare: ohne den Wert */
export interface CondLook { s?: CondStyle; bar?: { from: number; to: number; zero: number | null; c: string; solid: boolean }; icon?: { set: string; i: number }; bare?: true }

const textOf = (v: Value) => v == null ? '' : typeof v === 'boolean' ? v ? 'TRUE' : 'FALSE' : isError(v) ? '' : String(v)
const rank = (v: Value) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2
/** Wie Excel: Zahlen vor Texten vor Wahrheitswerten, Groß- und Kleinschreibung zählt nicht, leer gilt als 0 oder als leerer Text */
function compare(v: Value, w: Value): number {
  if (v == null) v = typeof w === 'string' ? '' : 0
  if (w == null) w = typeof v === 'string' ? '' : 0
  if (typeof v === 'number' && typeof w === 'number') { const d = Number((v - w).toPrecision(12)); return Math.abs(d) < 1e-9 ? 0 : Math.sign(d) }
  if (rank(v) !== rank(w)) return rank(v) - rank(w)
  const a = textOf(v).toLowerCase(), b = textOf(w).toLowerCase()
  return a === b ? 0 : a.localeCompare(b) || (a < b ? -1 : 1)
}
const mix = (a: string, b: string, t: number) => '#' + [1, 3, 5].map(i => { const x = parseInt(a.slice(i, i + 2), 16), y = parseInt(b.slice(i, i + 2), 16); return (x + Math.trunc((y - x) * t)).toString(16).padStart(2, '0') }).join('')
/** Tag der Woche, 0 = erster Tag */
const weekday = (day: number, monday: boolean) => ((Math.floor(day) + (monday ? 5 : 6)) % 7 + 7) % 7
/** Liegt der Tag im Zeitraum? Deutsche Tabellen zählen die Woche ab Montag, andere ab Sonntag. */
export function inPeriod(day: number, today: number, when: Period, monday: boolean): boolean {
  const d = Math.floor(day), n = d - today
  const month = (x: number) => { const y = new Date(Date.UTC(1899, 11, 30) + x * 864e5); return y.getUTCFullYear() * 12 + y.getUTCMonth() }
  switch (when) {
    case 'yesterday': return n === -1
    case 'today': return n === 0
    case 'tomorrow': return n === 1
    case 'last7Days': return n <= 0 && n >= -6
    case 'lastWeek': case 'thisWeek': case 'nextWeek': { const from = -weekday(today, monday) + (when === 'lastWeek' ? -7 : when === 'nextWeek' ? 7 : 0); return n >= from && n < from + 7 }
    default: return month(d) - month(today) === (when === 'lastMonth' ? -1 : when === 'nextMonth' ? 1 : 0)
  }
}

export interface CondView { at(row: number, col: number): CondLook | null }
/** Aussehen der Zellen eines Blatts; gerechnet wird erst, wenn eine Zelle zu sehen ist */
export function condView(t: Table, values: Values, s: Sheet): CondView | null {
  const rules = Object.entries(s.conds ?? {}).sort(([a, x], [b, y]) => x.n - y.n || (a < b ? -1 : 1)).map(([, x]) => ({ x, box: hull(x.on), o: x.at ? parseKey(x.at) : cornerOf(x.on), memo: new Map<string, unknown>() }))
  if (!rules.length) return null
  type Rule = typeof rules[number]
  const vals = values[s.id] ?? new Map<string, Value>(), done = new Map<string, CondLook | null>()
  let filled: { row: number; col: number; v: Value }[] | null = null, today: number | null = null
  const once = <T,>(r: Rule, k: string, make: () => T): T => { if (!r.memo.has(k)) r.memo.set(k, make()); return r.memo.get(k) as T }
  const valuesIn = (r: Rule) => once(r, 'values', () => {
    filled ??= [...vals].flatMap(([k, v]) => v == null || v === '' ? [] : [{ ...parseKey(k), v }])
    const b = r.box
    return filled.filter(x => x.row >= b[0] && x.row <= b[2] && x.col >= b[1] && x.col <= b[3] && (r.x.on.length === 1 || within(r.x.on, x.row, x.col))).map(x => x.v)
  })
  const numbers = (r: Rule) => once(r, 'numbers', () => valuesIn(r).filter((v): v is number => typeof v === 'number').sort((a, b) => a - b))
  const run = (f: string, r: Rule, p: { row: number; col: number }): Value | undefined => evalAt(t, values, s, p, p.row === r.o.row && p.col === r.o.col ? f : moveFormula(f, p.row - r.o.row, p.col - r.o.col))
  const value = (r: Rule, p: { row: number; col: number }, k: 'a' | 'b'): Value | undefined => {
    const f = r.x[k]
    if (f === undefined) return null
    // Feste Werte nur einmal rechnen
    return /^(?:-?[\d.]+|"[^"]*")$/.test(f) ? once(r, k, () => evalAt(t, values, s, p, f)) : run(f, r, p)
  }
  const spot = (r: Rule, i: number): number | null => once(r, 'pt' + i, () => {
    const p = r.x.pts![i], l = numbers(r)
    if (!l.length) return null
    const lo = l[0], hi = l[l.length - 1]
    if (p.t === 'min') return lo
    if (p.t === 'max') return hi
    if (p.t === 'auto') return i ? Math.max(0, hi) : Math.min(0, lo)
    const v = p.v === undefined ? 0 : evalAt(t, values, s, r.o, p.v)
    if (typeof v !== 'number') return null
    if (p.t === 'num') return v
    const share = Math.max(0, Math.min(1, v / 100))
    if (p.t === 'pct') return lo + (hi - lo) * share
    const x = (l.length - 1) * share, j = Math.floor(x)
    return l[j] + (x > j ? (l[j + 1] - l[j]) * (x - j) : 0)
  })
  function hit(r: Rule, p: { row: number; col: number }, v: Value): boolean {
    const { x } = r, no = !!x.not
    switch (x.k) {
      case 'blank': return (!isError(v) && textOf(v).trim() === '') !== no
      case 'error': return isError(v) !== no
      case 'cell': {
        if (isError(v)) return false
        const a = value(r, p, 'a'), op = x.op ?? 'between'
        if (a === undefined || isError(a)) return false
        const d = compare(v, a)
        if (op === '=') return d === 0; if (op === '<>') return d !== 0
        if (op === '>') return d > 0; if (op === '<') return d < 0; if (op === '>=') return d >= 0; if (op === '<=') return d <= 0
        const b = value(r, p, 'b')
        if (b === undefined || isError(b)) return false
        const [lo, hi] = compare(a, b) <= 0 ? [a, b] : [b, a]
        return (compare(v, lo) >= 0 && compare(v, hi) <= 0) === (op === 'between')
      }
      case 'text': {
        const a = value(r, p, 'a')
        if (a === undefined || isError(a)) return false
        const w = textOf(a).toLowerCase(), y = textOf(v).toLowerCase()
        if (!w) return false
        return (x.how === 'start' ? y.startsWith(w) : x.how === 'end' ? y.endsWith(w) : y.includes(w)) !== no
      }
      case 'date': {
        if (typeof v !== 'number') return false
        if (today === null) { const d = evalAt(t, values, s, p, 'TODAY()'); today = typeof d === 'number' ? d : 0 }
        return inPeriod(v, today, x.when!, (t.lang ?? 'de') === 'de')
      }
      case 'dup': {
        if (v == null || v === '' || isError(v)) return false
        const key = (y: Value) => isError(y) ? '!' : textOf(y).toLowerCase(), n = once(r, 'dup', () => { const m = new Map<string, number>(); for (const y of valuesIn(r)) { const k = key(y); m.set(k, (m.get(k) ?? 0) + 1) } return m })
        return ((n.get(key(v)) ?? 0) > 1) !== no
      }
      case 'top': {
        if (typeof v !== 'number') return false
        const l = numbers(r), n = Math.min(l.length, Math.max(1, x.pct ? Math.floor(l.length * (x.top ?? 10) / 100) : x.top ?? 10))
        return no ? v <= l[n - 1] : v >= l[l.length - n]
      }
      case 'avg': {
        if (typeof v !== 'number') return false
        const { mean, dev } = once(r, 'avg', () => { const l = numbers(r), m = l.reduce((a, b) => a + b, 0) / l.length; return { mean: m, dev: Math.sqrt(l.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, l.length - 1)) } })
        const d = compare(v, mean + (no ? -1 : 1) * (x.dev ?? 0) * dev)
        return d === 0 ? !!x.eq : no ? d < 0 : d > 0
      }
      case 'formula': { const y = value(r, p, 'a'); return y !== undefined && y !== null && !isError(y) && y !== false && y !== 0 && typeof y !== 'string' }
      default: return false
    }
  }
  function look(row: number, col: number): CondLook | null {
    const out: CondLook = {}, p = { row, col }
    let v: Value | undefined, any = false
    for (const r of rules) {
      const { x, box: b } = r
      if (row < b[0] || row > b[2] || col < b[1] || col > b[3] || x.on.length > 1 && !within(x.on, row, col)) continue
      if (v === undefined) v = vals.get(keyOf(row, col)) ?? null
      if (x.k === 'scale' || x.k === 'bar' || x.k === 'icons') {
        if (typeof v !== 'number') continue
        const at = x.pts!.map((_, i) => spot(r, i))
        if (x.k === 'icons') {
          if (out.icon || at.slice(1).some(y => y === null)) continue
          let i = 0
          for (let j = 1; j < at.length; j++) if (x.pts![j].over ? compare(v, at[j]!) > 0 : compare(v, at[j]!) >= 0) i = j
          out.icon = { set: x.set!, i: x.rev ? at.length - 1 - i : i }
        } else if (at.some(y => y === null)) continue
        else if (x.k === 'scale') {
          if (out.s?.bg) continue
          const l = at as number[]; let i = 0
          while (i < l.length - 2 && v > l[i + 1]) i++
          const w = l[i + 1] - l[i]
          out.s = { ...out.s, bg: mix(x.pts![i].c!, x.pts![i + 1].c!, w > 0 ? Math.max(0, Math.min(1, (v - l[i]) / w)) : v >= l[i + 1] ? 1 : 0) }
        } else {
          if (out.bar) continue
          const [lo, hi] = at as [number, number], w = hi - lo, share = (y: number) => w > 0 ? Math.max(0, Math.min(1, (y - lo) / w)) : y >= hi ? 1 : 0, zero = lo < 0 && hi > 0 ? share(0) : null, me = share(v)
          // Nur negative Werte: Balken von rechts
          const start = zero ?? (hi <= 0 && lo < 0 ? 1 : 0)
          out.bar = { from: Math.min(start, me), to: Math.max(start, me), zero, c: v < 0 ? x.neg ?? x.c! : x.c!, solid: !!x.solid }
        }
        if (x.bare) out.bare = true
        any = true
      } else if (hit(r, p, v)) {
        if (x.s) { out.s = { ...x.s, ...out.s }; any = true }
        if (x.stop) break
      }
    }
    return any ? out : null
  }
  return { at(row, col) { const k = keyOf(row, col); let x = done.get(k); if (x === undefined) done.set(k, x = look(row, col)); return x } }
}
const hull = (on: Area[]): Area => on.reduce((m, a) => [Math.min(m[0], a[0]), Math.min(m[1], a[1]), Math.max(m[2], a[2]), Math.max(m[3], a[3])], [...on[0]] as Area)

// ---------------- Anlegen und mitnehmen ----------------

export const newCondId = () => 'c' + Math.random().toString(36).slice(2, 11).padEnd(6, '0')
export const ordered = (s: Sheet): [string, Cond][] => Object.entries(s.conds ?? {}).sort(([a, x], [b, y]) => x.n - y.n || (a < b ? -1 : 1))
/** Nummer vor allen anderen: Eine neue Regel gilt zuerst */
export const firstNumber = (s: Sheet) => Object.values(s.conds ?? {}).reduce((m, x) => Math.min(m, x.n), 1) - 1
export const setCond = (s: string, id: string, rule: Cond | null): Op => ({ t: 'cond', s, id, rule })
/** Regel eine Stelle nach vorn (-1) oder hinten (1) */
export function moveCond(s: Sheet, id: string, by: -1 | 1): Op[] {
  const list = ordered(s), i = list.findIndex(([k]) => k === id), to = i + by
  if (i < 0 || to < 0 || to >= list.length) return []
  const past = list[to + by]?.[1].n, n = list[to][1].n, mid = past === undefined ? n + by : (n + past) / 2
  if (mid !== n && mid !== past) return [setCond(s.id, id, { ...list[i][1], n: mid })]
  // Gleiche Nummern, etwa aus zwei gleichzeitigen Änderungen: alle neu zählen
  const next = [...list]; next.splice(to, 0, ...next.splice(i, 1))
  return next.flatMap(([k, x], j) => x.n === j + 1 ? [] : [setCond(s.id, k, { ...x, n: j + 1 })])
}
/** Bereiche aus allen Regeln nehmen; Regeln ohne Bereich entfallen */
export const dropConds = (s: Sheet, on: Area[]): Op[] => Object.entries(s.conds ?? {}).flatMap(([id, x]) => { const left = cutAreas(x.on, on); return left === x.on ? [] : [setCond(s.id, id, left.length ? { ...x, on: left } : null)] })
const bareJson = ({ on: _, n: _n, ...x }: Cond) => JSON.stringify(Object.entries(x).sort())
/** Regeln beim Ausfüllen und Einfügen: from nennt zu jeder Zelle des Ziels die Zelle, deren Aussehen sie bekommt. src: Blatt, aus dem sie stammt */
export function carryConds(into: Sheet, box: Box, src: Sheet, from: (r: number, c: number) => { row: number; col: number } | null): Op[] {
  const same = src.id === into.id, rules = Object.entries(src.conds ?? {}), goal: Area = [box.r1, box.c1, box.r2, box.c2]
  if (!rules.length && !Object.values(into.conds ?? {}).some(x => x.on.some(a => meets(a, goal)))) return []
  const gain = new Map<string, { row: number; col: number }[]>(), lose = new Map<string, { row: number; col: number }[]>(), push = (m: typeof gain, id: string, p: { row: number; col: number }) => { const l = m.get(id); if (l) l.push(p); else m.set(id, [p]) }
  const mine = Object.entries(into.conds ?? {}).filter(([, x]) => x.on.some(a => meets(a, goal)))
  for (let row = box.r1; row <= box.r2; row++) for (let col = box.c1; col <= box.c2; col++) {
    const p = from(row, col)
    if (!p) continue
    for (const [id, x] of mine) if (within(x.on, row, col) && !(same && within(x.on, p.row, p.col))) push(lose, id, { row, col })
    for (const [id, x] of rules) if (within(x.on, p.row, p.col) && !(same && within(x.on, row, col))) push(gain, id, { row, col })
  }
  const now = new Map<string, Cond | null>(), area = (id: string) => now.has(id) ? now.get(id)?.on ?? [] : into.conds?.[id]?.on ?? []
  for (const [id, cells] of lose) { const on = cutAreas(area(id), areasOf(cells)); now.set(id, on.length ? { ...into.conds![id], on } : null) }
  let n = into.conds ? Math.max(...Object.values(into.conds).map(x => x.n)) : 0
  for (const [id, cells] of [...gain].sort(([a], [b]) => src.conds![a].n - src.conds![b].n)) {
    const x = src.conds![id], to = same ? id : Object.entries(into.conds ?? {}).find(([, y]) => bareJson(y) === bareJson(x))?.[0] ?? newCondId(), old = into.conds?.[to]
    now.set(to, { ...(old ?? { ...x, n: ++n }), on: joinAreas([...area(to), ...areasOf(cells)]) })
  }
  return [...now].map(([id, c]) => setCond(into.id, id, c))
}
/** Mit ausgeschnittenen Zellen ziehen auch die Bezüge der Regeln um */
export const followConds = (t: Table, fix: (f: string, name: string) => string): Op[] => t.sheets.flatMap(s => Object.entries(s.conds ?? {}).flatMap(([id, x]) => { const to = mapCond(x, f => fix(f, s.name)); return to === x ? [] : [setCond(s.id, id, to)] }))
export const renameInConds = (c: Conds | undefined, from: string, to: string) => mapConds(c, f => renameInFormula(f, from, to))
