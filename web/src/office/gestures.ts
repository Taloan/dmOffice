// Handgriffe der Tabelle, ohne Oberfläche: Summe greifen, Reihe mit Vorschau, Lücke aufziehen, Betrag aufteilen.
// Jede Funktion liefert, was beim Ziehen angezeigt wird, und die Schritte (Op) zum Loslassen. Bedienung: docs/dmtable-handgriffe.md
import { boxOf, dateSerial, isError, keyOf, parse, parseKey, quoteSheet, serialDate, type Value } from './formula.ts'
import type { Box } from './grid.ts'
import { type Cell, decimalsOf, isClock, isDay, isPct, MAX_COLS, MAX_ROWS, type NumberFormat, type Op, type Sheet, type Style, type Table } from './table.ts'

const inside = (b: Box, row: number, col: number) => row >= b.r1 && row <= b.r2 && col >= b.c1 && col <= b.c2

// ---------------- Summe greifen ----------------

/** Überschneidungen entfernen (sonst zählte eine Zelle doppelt) und Nachbarn zusammenlegen: einzeln angeklickte A1, A2, A3 werden A1:A3 */
export function tidyBoxes(list: Box[]): Box[] {
  let out: Box[] = []
  for (const raw of list) {
    let rest: Box[] = [{ r1: Math.min(raw.r1, raw.r2), r2: Math.max(raw.r1, raw.r2), c1: Math.min(raw.c1, raw.c2), c2: Math.max(raw.c1, raw.c2) }]
    for (const o of out) rest = rest.flatMap(b => {
      if (b.r2 < o.r1 || b.r1 > o.r2 || b.c2 < o.c1 || b.c1 > o.c2) return [b]
      const r1 = Math.max(b.r1, o.r1), r2 = Math.min(b.r2, o.r2)
      return [{ ...b, r2: o.r1 - 1 }, { ...b, r1: o.r2 + 1 }, { r1, r2, c1: b.c1, c2: o.c1 - 1 }, { r1, r2, c1: o.c2 + 1, c2: b.c2 }].filter(x => x.r1 <= x.r2 && x.c1 <= x.c2)
    })
    out.push(...rest)
  }
  for (let again = true; again;) {
    again = false
    for (let i = 0; i < out.length && !again; i++) for (let k = i + 1; k < out.length; k++) {
      const a = out[i], b = out[k]
      const below = a.c1 === b.c1 && a.c2 === b.c2 && (a.r2 + 1 === b.r1 || b.r2 + 1 === a.r1), beside = a.r1 === b.r1 && a.r2 === b.r2 && (a.c2 + 1 === b.c1 || b.c2 + 1 === a.c1)
      if (!below && !beside) continue
      out[i] = { r1: Math.min(a.r1, b.r1), r2: Math.max(a.r2, b.r2), c1: Math.min(a.c1, b.c1), c2: Math.max(a.c2, b.c2) }
      out = out.filter((_, x) => x !== k); again = true; break
    }
  }
  return out
}
export const boxText = (b: Box): string => b.r1 === 0 && b.r2 >= MAX_ROWS - 1 ? `${keyOf(0, b.c1).slice(0, -1)}:${keyOf(0, b.c2).slice(0, -1)}`
  : b.r1 === b.r2 && b.c1 === b.c2 ? keyOf(b.r1, b.c1) : `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`

export type Total = 'SUM' | 'AVERAGE' | 'COUNT'
/** inside: Ziel liegt in der Auswahl; circular: Die Auswahl rechnet selbst mit dem Ziel; empty: nichts markiert */
export type TotalResult = { ok: true; formula: string; key: string; replaces: boolean; ops: Op[] } | { ok: false; why: 'inside' | 'circular' | 'empty' }

/** Summe (Mittelwert, Anzahl) der Auswahl from in die Zielzelle legen. Das Zahlenformat der ersten Zahl kommt mit, wenn das Ziel noch keins hat. */
export function totalAt(t: Table, from: { s: string; boxes: Box[] }, to: { s: string; row: number; col: number }, fn: Total = 'SUM'): TotalResult {
  const source = t.sheets.find(s => s.id === from.s), target = t.sheets.find(s => s.id === to.s), boxes = tidyBoxes(from.boxes)
  if (!source || !target || !boxes.length) return { ok: false, why: 'empty' }
  if (source === target && boxes.length === 1) boxes[0] = ownLine(source, boxes[0], to)
  if (source === target && boxes.some(b => inside(b, to.row, to.col))) return { ok: false, why: 'inside' }
  if (dependsOn(t, source, boxes, target, to.row, to.col)) return { ok: false, why: 'circular' }
  const sheet = source === target ? '' : quoteSheet(source.name) + '!', formula = `${fn}(${boxes.map(b => sheet + boxText(b)).join(',')})`
  const key = keyOf(to.row, to.col), old = target.cells[key], ops: Op[] = [{ t: 'val', s: target.id, c: { [key]: { f: formula } } }]
  const nf = fn === 'COUNT' || old?.s?.nf ? undefined : firstFormat(source, boxes)
  if (nf) ops.push({ t: 'style', s: target.id, c: { [key]: { nf } } })
  return { ok: true, formula, key, replaces: old?.v !== undefined || old?.f !== undefined, ops }
}
/** Einkauf, Anzahl und ihr Produkt zusammen markiert: Unter einer Spalte zählt nur diese Spalte, neben einer Zeile nur diese Zeile. Sonst
 * gingen Beträge doppelt ein, einmal selbst und einmal verrechnet. Rechnet im Block nichts quer, bleibt es beim ganzen Block. */
function ownLine(s: Sheet, b: Box, to: { row: number; col: number }): Box {
  const below = to.row > b.r2 && to.col >= b.c1 && to.col <= b.c2 && b.c1 < b.c2, beside = to.col > b.c2 && to.row >= b.r1 && to.row <= b.r2 && b.r1 < b.r2
  if (!below && !beside) return b
  const twice = Object.entries(s.cells).some(([k, c]) => {
    const p = parseKey(k)
    if (c.f === undefined || !inside(b, p.row, p.col)) return false
    let refs
    try { refs = parse(c.f).refs } catch { return false }
    return refs.some(r => {
      if (r.sheet != null && r.sheet.toLowerCase() !== s.name.toLowerCase()) return false
      const x = boxOf(r, MAX_ROWS - 1), m = { r1: Math.max(x.r1, b.r1), r2: Math.min(x.r2, b.r2), c1: Math.max(x.c1, b.c1), c2: Math.min(x.c2, b.c2) }
      return m.r1 <= m.r2 && m.c1 <= m.c2 && (below ? m.c1 !== p.col || m.c2 !== p.col : m.r1 !== p.row || m.r2 !== p.row)
    })
  })
  return !twice ? b : below ? { ...b, c1: to.col, c2: to.col } : { ...b, r1: to.row, r2: to.row }
}
function firstFormat(s: Sheet, boxes: Box[]): NumberFormat | undefined {
  let best: { at: number; nf?: NumberFormat } | null = null
  for (const [k, c] of Object.entries(s.cells)) {
    if (typeof c.v !== 'number' && c.f === undefined) continue
    const p = parseKey(k), b = boxes.findIndex(x => inside(x, p.row, p.col))
    if (b < 0) continue
    const at = (b * MAX_ROWS + p.row) * MAX_COLS + p.col
    if (!best || at < best.at) best = { at, nf: c.s?.nf }
  }
  return best?.nf
}
/** Hängt eine Formel in den Bereichen (auch über andere Formeln) von der Zelle ab? */
function dependsOn(t: Table, sheet: Sheet, boxes: Box[], target: Sheet, row: number, col: number): boolean {
  const formulas = new Map(t.sheets.map(s => [s.id, Object.entries(s.cells).filter(([, c]) => c.f !== undefined).map(([k, c]) => ({ ...parseKey(k), f: c.f! }))]))
  const seen = new Set<object>(), open = boxes.map(b => ({ s: sheet, b }))
  while (open.length) {
    const x = open.pop()!
    for (const c of formulas.get(x.s.id)!) {
      if (seen.has(c) || !inside(x.b, c.row, c.col)) continue
      seen.add(c)
      let refs
      try { refs = parse(c.f).refs } catch { continue }
      for (const r of refs) {
        const s = r.sheet == null ? x.s : t.sheets.find(y => y.name.toLowerCase() === r.sheet!.toLowerCase())
        if (!s) continue
        const b = boxOf(r, MAX_ROWS - 1)
        if (s === target && inside(b, row, col)) return true
        open.push({ s, b })
      }
    }
  }
  return false
}

// ---------------- Reihe mit Vorschau ----------------

/** days 1 = täglich, 7 = wöchentlich; months 1 = monatlich, 12 = jährlich; number: Schrittweite; copy: Werte wiederholen. step trägt bei Datum und Zahl die Richtung. */
export interface Series {
  k: 'copy' | 'number' | 'days' | 'workdays' | 'months'
  step: number
  /** aus mehreren Startwerten abgelesen, nicht nur angeboten */
  found?: true
  /** i-ter neuer Wert, ab 1; undefined: gibt es nicht (Datum außerhalb des Kalenders) */
  next(i: number): Cell['v']
}
const tidy = (x: number) => Number(x.toPrecision(12))
const evenly = (a: number[]) => a.length > 1 && a.slice(1).every((x, i) => tidy(x - a[i]) === tidy(a[1] - a[0]))
const isWeekend = (d: number) => [0, 6].includes(serialDate(d).getUTCDay())
const inCalendar = (d: number) => d >= 1 && d < 2958466 ? d : undefined
const lastDay = (m: number) => new Date(Date.UTC(Math.floor(m / 12), m % 12 + 1, 0)).getUTCDate()

/**
 * Mögliche Fortsetzungen, die wahrscheinlichste zuerst; die übrigen wechselt Tab oder die Auswahl nach dem Loslassen.
 * values: vorhandene Werte in Ziehrichtung (beim Ziehen nach oben also von unten); dir: -1 beim Ziehen nach oben oder links.
 */
export function seriesFor(values: Cell['v'][], date: boolean, dir: 1 | -1 = 1): Series[] {
  const L = values.length
  if (!L) return []
  const copy: Series = { k: 'copy', step: 0, next: i => values[(i - 1) % L] }
  if (!values.every((v): v is number => typeof v === 'number')) return [copy]
  const a = values as number[], last = a[L - 1]
  if (!date) {
    const number = (step: number): Series => ({ k: 'number', step, next: i => tidy(last + i * step) })
    return L === 1 ? [copy, number(dir)] : evenly(a) && a[1] !== a[0] ? [number(tidy(a[1] - a[0])), copy] : [copy]
  }
  const whole = a.map(Math.floor), time = last - whole[L - 1], end = whole[L - 1]
  const at = whole.map(n => { const x = serialDate(n); return { m: x.getUTCFullYear() * 12 + x.getUTCMonth(), d: x.getUTCDate() } })
  const days = (step: number): Series => ({ k: 'days', step, next: i => inCalendar(end + i * step + time) })
  const workdays: Series = { k: 'workdays', step: dir, next: i => {
    // volle Wochen überspringen, den Rest Tag für Tag
    let d = end, n = i
    while (n > 0) { if (n > 5 && !isWeekend(d)) { const w = Math.floor((n - 1) / 5); d += w * 7 * dir; n -= w * 5; continue } d += dir; if (inCalendar(d) === undefined) return undefined; if (!isWeekend(d)) n-- }
    return inCalendar(d + time)
  } }
  // Der Tag bleibt gemerkt: 31.01. → 28.02. → 31.03.; zeigen mehrere Startwerte nur Monatsletzte, bleibt es beim Monatsletzten
  const day = Math.max(...at.map(x => x.d)), ends = L > 1 && at.every(x => x.d === lastDay(x.m))
  const months = (step: number): Series => ({ k: 'months', step, next: i => {
    const m = at[L - 1].m + i * step
    if (m < 1900 * 12 || m >= 10000 * 12) return undefined
    return dateSerial(Math.floor(m / 12), m % 12 + 1, ends ? lastDay(m) : Math.min(day, lastDay(m))) + time
  } })
  const usual = [days(dir), workdays, days(7 * dir), months(dir), months(12 * dir)]
  if (L === 1) return [...usual, copy]
  const found: Series[] = [], monthStep = at[1].m - at[0].m
  if (monthStep && evenly(at.map(x => x.m)) && at.every(x => ends || x.d === Math.min(day, lastDay(x.m)))) found.push(months(monthStep))
  if (evenly(whole) && whole[1] !== whole[0]) found.push(days(whole[1] - whole[0]))
  if (whole.every((d, i) => !isWeekend(d) && (!i || countWorkdays(whole[i - 1], d) === dir))) found.push(workdays)
  return [...found.map(x => ({ ...x, found: true as const })), ...usual, copy].filter((x, i, all) => all.findIndex(y => y.k === x.k && y.step === x.step) === i)
}
/** Arbeitstage von a nach b, für nahe beieinander liegende Tage (weiter weg: 0) */
const countWorkdays = (a: number, b: number): number => { if (Math.abs(b - a) > 4) return 0; let n = 0; const dir = Math.sign(b - a); for (let d = a; d !== b;) { d += dir; if (!isWeekend(d)) n += dir } return n }

/** Die ersten Werte für die Vorschau am Zeiger */
export const previewOf = (s: Series, n: number): Cell['v'][] => Array.from({ length: n }, (_, i) => s.next(i + 1))

// ---------------- Lücke aufziehen ----------------

/**
 * Leere Zeilen oder Spalten vor at einfügen. distance: gezogene Strecke, size: Höhe bzw. Breite einer Zeile/Spalte (beide in Pixeln);
 * eine halbe Zeile zählt schon. Zurück über den Anfang gezogen: n = 0, keine Schritte.
 */
export function gapAt(s: Sheet, axis: 'row' | 'col', at: number, distance: number, size: number): { n: number; ops: Op[] } {
  const keys = Object.keys(s.cells).map(k => ({ k, ...parseKey(k) })), used = keys.reduce((m, p) => Math.max(m, p[axis]), -1)
  // Vorhandenes darf nicht über den Rand der Tabelle hinausgeschoben werden
  const room = (axis === 'row' ? MAX_ROWS : MAX_COLS) - Math.max(used + 1, at), n = Math.max(0, Math.min(room, Math.round(distance / size)))
  if (!n) return { n: 0, ops: [] }
  const ops: Op[] = [{ t: 'ins', s: s.id, axis, at, n }], other = axis === 'row' ? 'col' : 'row'
  // Aussehen übernehmen, wo die Nachbarn auf beiden Seiten gleich aussehen; unter einer Überschrift bleibt die Lücke damit schlicht
  const style: Record<string, Style> = {}
  for (const p of keys) {
    if (p[axis] !== at - 1) continue
    const here = s.cells[p.k].s, next = s.cells[axis === 'row' ? keyOf(at, p.col) : keyOf(p.row, at)]?.s
    if (!here || !next || !same(here, next)) continue
    for (let i = 0; i < n; i++) style[axis === 'row' ? keyOf(at + i, p[other]) : keyOf(p[other], at + i)] = here
  }
  if (Object.keys(style).length) ops.push({ t: 'style', s: s.id, c: style })
  const width = axis === 'col' && at > 0 ? s.cols?.[at - 1] : undefined
  if (width !== undefined && width === s.cols?.[at]) ops.push({ t: 'width', s: s.id, c: Object.fromEntries(Array.from({ length: n }, (_, i) => [at + i, width])) })
  return { n, ops }
}
const sorted = (x: unknown): unknown => x && typeof x === 'object' ? Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, sorted(v)]) : x
const same = (a: Style, b: Style) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

// ---------------- Betrag aufteilen ----------------

/** Nachkommastellen, auf die ein Wert mit diesem Format geteilt wird (Euro: 2; 12 %: 2, weil 0,12 gespeichert ist) */
export const splitDigits = (nf: NumberFormat | undefined): number => isPct(nf) ? (decimalsOf(nf) ?? 0) + 2 : decimalsOf(nf) ?? 2

/** Betrag auf n Teile, jeder auf digits Stellen gerundet; der letzte gleicht aus, die Summe bleibt genau der Betrag. */
export function splitAmount(amount: number, n: number, digits = 2): number[] {
  if (!(n >= 1)) return []
  const f = 10 ** digits, units = Number((Math.abs(amount) * f).toPrecision(15)), sign = amount < 0 ? -1 : 1
  let each = Math.round(units / n)
  // Sehr kleine Beträge auf viele Zellen: nie mehr verteilen, als da ist
  if (each * (n - 1) > units) each = Math.floor(units / n)
  const out = Array.from({ length: n }, () => sign * each / f || 0)
  out[n - 1] = Number((sign * Number((units - each * (n - 1)).toPrecision(15)) / f).toPrecision(15)) || 0
  return out
}

export interface Split { n: number; each: number; last: number; /** so viele gefüllte Zellen werden überschrieben */ replaces: number; ops: Op[] }
/**
 * Betrag der Zelle from auf die Zellen von box (eine Zeile oder eine Spalte) verteilen; die Ausgangszelle bleibt stehen.
 * value: ihr gerechneter Wert. null: kein Betrag, oder das Ziel ist keine einzelne Zeile/Spalte oder enthält die Ausgangszelle.
 */
export function splitTo(s: Sheet, from: { row: number; col: number }, value: Value | undefined, box: Box): Split | null {
  if (typeof value !== 'number' || isError(value) || (box.r1 !== box.r2 && box.c1 !== box.c2) || box.r1 > box.r2 || box.c1 > box.c2 || inside(box, from.row, from.col)) return null
  const nf = s.cells[keyOf(from.row, from.col)]?.s?.nf
  if (isDay(nf) || isClock(nf) || nf?.k === 'text') return null
  const keys: string[] = []
  for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) keys.push(keyOf(r, c))
  const parts = splitAmount(value, keys.length, splitDigits(nf)), ops: Op[] = [{ t: 'val', s: s.id, c: Object.fromEntries(keys.map((k, i) => [k, { v: parts[i] }])) }]
  const plain = nf ? keys.filter(k => !s.cells[k]?.s?.nf) : []
  if (plain.length) ops.push({ t: 'style', s: s.id, c: Object.fromEntries(plain.map(k => [k, { nf }])) })
  return { n: keys.length, each: parts[0], last: parts[parts.length - 1], replaces: keys.filter(k => s.cells[k]?.v !== undefined || s.cells[k]?.f !== undefined).length, ops }
}
