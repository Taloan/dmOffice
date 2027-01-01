// Die Funktionen der Tabelle: Rechnen, Logik, Nachschlagen, Text, Datum. Statistik, Finanzen und Datenbank stehen in functionsStat.ts und functionsFinance.ts.
// Aufbau eines Eintrags: Def in evaluate.ts. Fachliche Vorlage ist die Hilfe von Excel; Werte prüft tests/officeFunctions.test.ts.
import { Area, compare, criterion, Ctx, type Def, fail, findIn, Fn, globFind, globMatch, globOf, hasWild, type Lazy, MAX_CELLS, type Res, roundTo, short, toBool, toNum, toText, Union } from './evaluate.ts'
import { type Box, colName, dateSerial, fromLocal, isError, type Matrix, type Node, parse, quoteSheet, serialDate, toLocal, type Value } from './formula.ts'
import { FINANCE } from './functionsFinance.ts'
import { STAT, reduceBy } from './functionsStat.ts'
import { formatCode, parseText } from './textFormat.ts'

const ANY = 255
export const def = (args: string, min: number, max: number, fn: Def['fn'], err = false): Def => ({ args, min, max, fn, ...(err ? { err } : {}) })
/** Eine Zahl hinein, eine heraus */
const one = (fn: (x: number) => number): Def => def('s', 1, 1, ([x], c) => fn(c.num(x)))
const bad = (ok: boolean, err = '#NUM!') => { if (!ok) throw fail(err) }
const tidy = (x: number) => Number.isInteger(x) ? x + 0 : Number(x.toPrecision(15))
const multi = (r: unknown): r is Matrix => Array.isArray(r)
const matrix = (rows: number, cols: number, at: (r: number, c: number) => Value): Matrix => {
  bad(rows >= 1 && cols >= 1, '#CALC!'); bad(rows * cols <= MAX_CELLS)
  const m: Matrix = new Array(rows)
  for (let r = 0; r < rows; r++) { const l: Value[] = m[r] = new Array(cols); for (let c = 0; c < cols; c++) l[c] = at(r, c) }
  return m
}
/** Argument fehlt oder ist ausgelassen („a;;b“) */
const none = (r: Res | undefined) => r === undefined || r === null

// ---------------- Bedingungen ----------------

/** Zeilenweise Treffer der Bedingungspaare (Bereich, Bedingung); alle Bereiche gleich groß */
function where(pairs: (Res | undefined)[], c: Ctx): { hit: Uint8Array; rows: number; cols: number } {
  let out: { hit: Uint8Array; rows: number; cols: number } | null = null
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const m = c.rows(pairs[i]!), test = criterion(c.cell(pairs[i + 1]!), c.lang), cols = m[0].length
    if (!out) out = { hit: new Uint8Array(m.length * cols).fill(1), rows: m.length, cols }
    if (out.rows !== m.length || out.cols !== cols) throw fail('#VALUE!')
    for (let r = 0, k = 0; r < m.length; r++) for (let x = 0; x < cols; x++, k++) if (out.hit[k] && !test(m[r][x])) out.hit[k] = 0
  }
  return out ?? { hit: new Uint8Array(0), rows: 0, cols: 0 }
}
/** Zahlen an den Trefferstellen. Wie in Excel zählt bei SUMMEWENN nur die erste Zelle des Summenbereichs, die Größe kommt vom Bedingungsbereich. */
function picked(r: Res, w: ReturnType<typeof where>, c: Ctx, strict: boolean): number[] {
  const m = !strict && r instanceof Area ? c.read(r.sheet, r.b.r1, r.b.c1, r.b.r1 + w.rows - 1, r.b.c1 + w.cols - 1) : c.rows(r), out: number[] = []
  if (strict && (m.length !== w.rows || m[0].length !== w.cols)) throw fail('#VALUE!')
  for (let k = 0; k < w.hit.length; k++) if (w.hit[k]) { const v = m[Math.floor(k / w.cols)]?.[k % w.cols]; if (typeof v === 'number') out.push(v); else if (isError(v)) throw v }
  return out
}
const even = (a: unknown[]) => bad(a.length % 2 === 0, '#VALUE!')
const ifs = (fn: (n: number[]) => number): Def => def('rrs' + 'rs'.repeat(126), 3, ANY, ([x, ...p], c) => { even(p); return fn(picked(x!, where(p, c), c, true)) })
const sum = (a: number[]) => { let s = 0; for (const x of a) s += x; return s }
const mean = (a: number[]) => { if (!a.length) throw fail('#DIV/0!'); return sum(a) / a.length }
const most = (a: number[]) => a.length ? a.reduce((x, y) => Math.max(x, y)) : 0, least = (a: number[]) => a.length ? a.reduce((x, y) => Math.min(x, y)) : 0

/** Zellen für TEILERGEBNIS und AGGREGAT. nested: andere Teilergebnisse weglassen, hidden: ausgefilterte (bei all auch von Hand ausgeblendete) Zeilen */
function cellsOf(list: (Res | undefined)[], c: Ctx, nested: boolean, hidden: boolean, all: boolean): Value[] {
  const out: Value[] = []
  for (const r of list.flatMap(x => x instanceof Union ? x.list : [x])) {
    if (!(r instanceof Area)) throw fail('#VALUE!')
    const b = c.trim(r), m = c.rows(r), { src } = c
    m.forEach((line, y) => line.forEach((v, x) => {
      if (v == null) return
      const inner = !!src.nested?.(r.sheet, b.r1 + y, b.c1 + x)
      if (nested && inner || hidden && !inner && src.skip?.(r.sheet, b.r1 + y, b.c1 + x, all)) return
      out.push(v)
    }))
  }
  return out
}

// ---------------- Runden und Teiler ----------------

const step = (how: (n: number) => number, zero: () => number): Def => def('s', 2, 2, ([a, b], c) => {
  const x = c.num(a), s = c.num(b)
  if (!x) return 0
  if (!s) return zero()
  bad(!(x > 0 && s < 0))
  return tidy(how(tidy(x / s)) * s)
})
/** OBERGRENZE.MATHEMATIK und Verwandte: Vorzeichen des Schritts ohne Bedeutung; away: negative Zahlen von null weg */
const precise = (how: (n: number) => number): Def => def('s', 1, 3, ([a, b, m], c) => {
  const x = c.num(a), s = Math.abs(none(b) ? 1 : c.num(b))
  if (!x || !s) return 0
  const away = x < 0 && c.num(m) !== 0
  return tidy((away ? -how(tidy(-x / s)) : how(tidy(x / s))) * s)
})
const whole = (a: (Res | undefined)[], c: Ctx) => c.numbers(a).map(x => { bad(x >= 0); return Math.floor(x) })
const gcd = (a: number, b: number): number => { while (b) [a, b] = [b, a % b]; return a }
const choose = (n: number, k: number) => { bad(n >= 0 && k >= 0 && n >= k); let x = 1; for (let i = 1, m = Math.min(k, n - k); i <= m && Number.isFinite(x); i++) x = x * (n - m + i) / i; return Math.round(x) === tidy(x) || x > 1e15 ? x : Math.round(x) }
const factorial = (n: number, by = 1) => { let x = 1; for (let i = n; i > 1 && Number.isFinite(x); i -= by) x *= i; return x }
const power = (x: number, y: number) => { if (!x && !y) throw fail('#NUM!'); if (!x && y < 0) throw fail('#DIV/0!'); return x ** y }
const ROMAN: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
const roman = (n: number) => ROMAN.reduce((s, [v, t]) => { while (n >= v) { s += t; n -= v } return s }, '')
/** Zweier- und Sechzehnersystem: 10 Stellen, negative Zahlen im Zweierkomplement */
const toBase = (radix: number, limit: number): Def => def('s', 1, 2, ([a, p], c) => {
  const n = c.int(a), max = radix ** 10; bad(n >= -limit && n < limit)
  const s = (n < 0 ? n + max : n).toString(radix).toUpperCase()
  if (none(p) || n < 0) return s
  const len = c.int(p); bad(len >= s.length && len <= 10); return s.padStart(len, '0')
})
const ofBase = (radix: number, rx: RegExp): Def => def('s', 1, 1, ([a], c) => { const s = c.text(a); bad(rx.test(s)); const n = parseInt(s || '0', radix), max = radix ** 10; return n >= max / 2 ? n - max : n })

function lu(m: Matrix, c: Ctx): { a: number[][]; det: number; perm: number[] } {
  const n = m.length; bad(m[0].length === n, '#VALUE!'); bad(n <= 200); c.spend(n ** 3)
  const a = m.map(r => r.map(v => { if (typeof v !== 'number') throw isError(v) ? v : fail('#VALUE!'); return v })), perm = a.map((_, i) => i)
  let det = 1
  for (let k = 0; k < n; k++) {
    let p = k; for (let i = k + 1; i < n; i++) if (Math.abs(a[i][k]) > Math.abs(a[p][k])) p = i
    if (!a[p][k]) return { a, det: 0, perm }
    if (p !== k) { [a[p], a[k]] = [a[k], a[p]]; [perm[p], perm[k]] = [perm[k], perm[p]]; det = -det }
    det *= a[k][k]
    for (let i = k + 1; i < n; i++) { const f = a[i][k] /= a[k][k]; for (let j = k + 1; j < n; j++) a[i][j] -= f * a[k][j] }
  }
  return { a, det, perm }
}

// ---------------- Datum ----------------

/** Jahr, Monat, Tag wie in Excel: 0 ist der „0. Januar 1900“, 60 der 29.02.1900, den es nicht gab */
export function ymd(n: number): [number, number, number] {
  n = Math.floor(n)
  if (n < 0 || n > 2958465) throw fail('#NUM!')
  if (n === 0) return [1900, 1, 0]
  if (n === 60) return [1900, 2, 29]
  const d = serialDate(n)
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
}
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
export const dayOf = (r: Res | undefined, c: Ctx) => { const n = Math.floor(c.num(r)); bad(n >= 0 && n <= 2958465); return n }
const time = (r: Res | undefined, c: Ctx) => { const x = c.num(r); bad(x >= 0 && x < 2958466); return Math.round(x * 86400) % 86400 }
const serial = (y: number, m: number, d: number) => { const n = dateSerial(y, m, d); bad(n >= 0 && n <= 2958465); return n }
const addMonths = (n: number, months: number, end: boolean) => { const [y, m, d] = ymd(n), k = y * 12 + m - 1 + months, Y = Math.floor(k / 12), M = k % 12 + 1; bad(Y >= 1900 && Y < 10000); const last = lastDay(Y, M); return serial(Y, M, end ? last : Math.min(Math.max(1, d), last)) }
/** 0 = Sonntag */
const weekday = (n: number) => (Math.floor(n) + 6) % 7
const isoWeek = (d: number) => { const thursday = d - (d + 5) % 7 + 3; return Math.floor((thursday - serial(Math.max(1900, ymd(Math.max(0, thursday))[0]), 1, 1)) / 7) + 1 }
/** Freie Wochentage ab Montag: Nummer 1–7 (zwei Tage, 1 = Sa und So), 11–17 (ein Tag, 11 = So) oder Text „0000011“ */
function weekend(r: Res | undefined, c: Ctx): boolean[] {
  const v = none(r) ? 1 : c.one(r!)
  if (typeof v === 'string' && /^[01]{7}$/.test(v)) return [...v].map(x => x === '1')
  const n = Math.trunc(typeof v === 'string' ? NaN : toNum(v)), free = n >= 1 && n <= 7 ? [(n + 4) % 7, (n + 5) % 7] : n >= 11 && n <= 17 ? [(n - 5) % 7] : null
  if (!free) throw fail(typeof v === 'string' ? '#VALUE!' : '#NUM!')
  return Array.from({ length: 7 }, (_, i) => free.includes(i))
}
const holidays = (r: Res | undefined, c: Ctx) => new Set(none(r) ? [] : c.rows(r!).flat().filter(v => v != null && v !== '').map(v => Math.floor(toNum(v, c.lang))))
function workdays(from: number, to: number, off: boolean[], free: Set<number>): number {
  const a = Math.min(from, to), b = Math.max(from, to), days = b - a + 1, open = (n: number) => !off[(n + 5) % 7]
  let n = Math.floor(days / 7) * off.filter(x => !x).length
  for (let d = a + Math.floor(days / 7) * 7; d <= b; d++) if (open(d)) n++
  for (const h of free) if (h >= a && h <= b && open(h)) n--
  return from > to ? -n : n
}
function workday(from: number, n: number, off: boolean[], free: Set<number>, c: Ctx): number {
  bad(off.some(x => !x), '#VALUE!')
  let d = from
  const dir = n < 0 ? -1 : 1
  while (n) { d += dir; c.spend(1); bad(d >= 0 && d <= 2958465); if (!off[(d + 5) % 7] && !free.has(d)) n -= dir }
  return d
}
const days360 = (a: [number, number, number], b: [number, number, number], euro: boolean) => {
  let [y1, m1, d1] = a, [y2, m2, d2] = b
  if (euro) { d1 = Math.min(d1, 30); d2 = Math.min(d2, 30) }
  else {
    if (d1 === 31 || m1 === 2 && d1 === lastDay(y1, 2)) d1 = 30
    if (d2 === 31) { if (d1 < 30) { d2 = 1; m2++ } else d2 = 30 }
  }
  return (y2 - y1) * 360 + (m2 - m1) * 30 + d2 - d1
}
const leap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
/** Anteil am Jahr; basis 0: 30/360 (USA), 1: taggenau, 2: taggenau/360, 3: taggenau/365, 4: 30/360 (Europa) */
export function yearPart(x: number, y: number, basis: number): number {
  bad(basis >= 0 && basis <= 4)
  const a = Math.min(x, y), b = Math.max(x, y), [y1, m1, d1] = ymd(a), [y2, m2, d2] = ymd(b)
  if (a === b) return 0
  if (basis === 2) return (b - a) / 360
  if (basis === 3) return (b - a) / 365
  if (basis === 4) return days360([y1, m1, d1], [y2, m2, d2], true) / 360
  if (basis === 0) {
    const end1 = m1 === 2 && d1 === lastDay(y1, 2), end2 = m2 === 2 && d2 === lastDay(y2, 2)
    const q = end1 || d1 === 31 ? 30 : d1, r = end1 && end2 ? 30 : d2 === 31 && q === 30 ? 30 : d2
    return ((y2 - y1) * 360 + (m2 - m1) * 30 + r - q) / 360
  }
  if (y1 === y2 || (y2 - y1 === 1 && (m1 > m2 || (m1 === m2 && d1 >= d2)))) {
    const feb = (y: number) => leap(y) && serial(y, 2, 29) >= a && serial(y, 2, 29) <= b
    return (b - a) / (y1 === y2 ? (leap(y1) ? 366 : 365) : feb(y1) || feb(y2) ? 366 : 365)
  }
  return (b - a) / ((serial(y2 + 1, 1, 1) - serial(y1, 1, 1)) / (y2 - y1 + 1))
}
function dateDif(x: number, y: number, unit: string): number {
  bad(x <= y)
  const [y1, m1, d1] = ymd(x), [y2, m2, d2] = ymd(y), days = d2 - d1, months = (y2 - y1) * 12 + m2 - m1 - (days < 0 ? 1 : 0)
  switch (unit) {
    case 'd': return y - x
    case 'm': return months
    case 'y': return Math.floor(months / 12)
    case 'ym': return months % 12
    case 'md': return days < 0 ? days + lastDay(m2 === 1 ? y2 - 1 : y2, m2 === 1 ? 12 : m2 - 1) : days
    case 'yd': { const s = serial(y2, m1, Math.max(1, d1)); return y - (s <= y ? s : serial(y2 - 1, m1, Math.max(1, d1))) }
    default: throw fail('#NUM!')
  }
}
const dateText = (c: Ctx, r: Res | undefined) => { const v = c.one(r!), x = typeof v === 'string' ? parseText(v, c.lang) : null; if (x == null || !/\d\s*[-./:]\s*\d|\p{L}{3}/u.test(v as string) || /^\s*[+-]?\d+[.,]\d+\s*$/.test(v as string)) throw fail('#VALUE!'); return x }

// ---------------- Text ----------------

const cp1252 = new TextDecoder('windows-1252')
let codes: Map<string, number> | null = null
/** Alle Fundstellen eines der Trennzeichen, ohne Überschneidung */
function cuts(s: string, marks: string[], fold: boolean): { at: number; n: number }[] {
  const t = fold ? s.toLowerCase() : s, m = marks.map(x => fold ? x.toLowerCase() : x).filter(Boolean), out: { at: number; n: number }[] = []
  for (let i = 0; m.length;) {
    let best: { at: number; n: number } | null = null
    for (const x of m) { const at = t.indexOf(x, i); if (at >= 0 && (!best || at < best.at || at === best.at && x.length > best.n)) best = { at, n: x.length } }
    if (!best) break
    out.push(best); i = best.at + best.n
  }
  return out
}
const around = (before: boolean): Def => def('srssss', 2, 6, ([a, d, n, mode, end, other], c) => {
  if (isError(a)) throw a
  const s = c.text(a), marks = c.rows(d!).flat().map(v => toText(v, c.lang)), k = none(n) ? 1 : c.int(n), all = cuts(s, marks, c.num(mode) === 1)
  bad(k !== 0 && Math.abs(k) <= Math.max(1, s.length), '#VALUE!')
  // Leeres Trennzeichen trifft sofort am Anfang (bei negativer Nummer am Ende)
  if (marks.includes('')) return (k > 0) === before ? '' : s
  if (c.num(end) === 1) { if (k > 0) all.push({ at: s.length, n: 0 }); else all.unshift({ at: 0, n: 0 }) }
  const hit = all[k > 0 ? k - 1 : all.length + k]
  if (!hit) { if (none(other)) throw fail('#N/A'); return c.one(other!) }
  return before ? s.slice(0, hit.at) : s.slice(hit.at + hit.n)
}, true)
const split = (s: string, marks: string[], fold: boolean, skip: boolean): string[] => { const out: string[] = []; let at = 0; for (const x of cuts(s, marks, fold)) { out.push(s.slice(at, x.at)); at = x.at + x.n } out.push(s.slice(at)); return skip ? out.filter(Boolean) : out }
function fixed(x: number, d: number, plain: boolean, de: boolean): string {
  bad(d <= 127)
  const s = roundTo(Math.abs(x), d).toFixed(Math.max(0, Math.min(100, d))), [w, f] = s.split('.'), g = plain ? w : w.replace(/\B(?=(\d{3})+$)/g, de ? '.' : ',')
  return (x < 0 && /[1-9]/.test(s) ? '-' : '') + g + (f ? (de ? ',' : '.') + f : '')
}
const count = (r: Res | undefined, c: Ctx, missing?: number) => { const n = r === undefined && missing !== undefined ? missing : c.int(r); bad(n >= 0, '#VALUE!'); return n }

// ---------------- Nachschlagen ----------------

const cut = (r: Res, b: Box, c: Ctx): Res => {
  if (r instanceof Area) return new Area(r.sheet, { r1: r.b.r1 + b.r1, c1: r.b.c1 + b.c1, r2: r.b.r1 + b.r2, c2: r.b.c1 + b.c2 })
  const m = c.rows(r)
  return b.r1 === b.r2 && b.c1 === b.c2 ? m[b.r1][b.c1] : m.slice(b.r1, b.r2 + 1).map(l => l.slice(b.c1, b.c2 + 1))
}
const sizeOf = (r: Res, c: Ctx) => { if (r instanceof Area) return { rows: r.rows, cols: r.cols }; const m = c.rows(r); return { rows: m.length, cols: m[0].length } }
const lookup = (down: boolean): Def => def('srss', 3, 4, ([x, t, n, near], c) => {
  const i = c.int(n), size = sizeOf(t!, c)
  bad(i >= 1, '#VALUE!'); bad(i <= (down ? size.cols : size.rows), '#REF!')
  const m = c.rows(t!), at = findIn(c.one(x!), m, down ? 'col' : 'row', 0, near === undefined || c.bool(near) ? 1 : 0)
  if (at < 0) throw fail('#N/A')
  const v = (down ? m[at][i - 1] : m[i - 1]?.[at]) ?? null
  if (isError(v)) throw v
  return v
})
/** Suche von XVERWEIS und XVERGLEICH. mode 0 genau, -1 sonst nächstkleinerer, 1 sonst nächstgrößerer, 2 mit Platzhaltern; dir -1: von hinten */
function xfind(x: Value, r: Res, mode: number, dir: number, c: Ctx): number {
  bad([-1, 0, 1, 2].includes(mode) && [1, -1, 2, -2].includes(dir), '#VALUE!')
  const m = c.rows(r), down = m[0].length === 1
  if (!down && m.length !== 1) throw fail('#VALUE!')
  if (isError(x)) throw x
  if (!mode && dir > 0 && x != null) return findIn(x, m, down ? 'col' : 'row', 0, 0, false)
  const list = down ? m.map(l => l[0]) : m[0], g = mode === 2 && typeof x === 'string' && hasWild(x) ? globOf(x) : null
  let best = -1
  for (let k = 0; k < list.length; k++) {
    const i = dir === -1 ? list.length - 1 - k : k, v = list[i]
    if (g) { if (typeof v === 'string' && globMatch(g, v.toLowerCase())) return i; continue }
    if (x == null ? v == null : v != null && typeof v === typeof x && !isError(v) && compare(v, x) === 0) return i
    if (Math.abs(mode) !== 1 || v == null || isError(v) || typeof v !== typeof x) continue
    const d = compare(v, x); if ((mode < 0 ? d < 0 : d > 0) && (best < 0 || (mode < 0 ? compare(v, list[best]) > 0 : compare(v, list[best]) < 0))) best = i
  }
  return best
}
const order = (a: Value, b: Value, desc: boolean) => {
  const rank = (v: Value) => v == null ? 4 : isError(v) ? 3 : 0, x = rank(a), y = rank(b)
  return x || y ? x - y : compare(a, b) * (desc ? -1 : 1)
}
const flip = (m: Matrix): Matrix => m[0].map((_, i) => m.map(r => r[i]))
const sortDir = (n: number) => { bad(n === 1 || n === -1, '#VALUE!'); return n < 0 }
const span = (n: number, from: Res | undefined, c: Ctx, drop: boolean): [number, number] => {
  if (none(from)) return [0, n]
  const k = c.int(from)
  if (!drop) bad(k !== 0, '#CALC!')
  const r: [number, number] = drop ? (k >= 0 ? [Math.min(k, n), n] : [0, Math.max(0, n + k)]) : k >= 0 ? [0, Math.min(k, n)] : [Math.max(0, n + k), n]
  bad(r[1] > r[0], '#CALC!'); return r
}
const portion = (drop: boolean): Def => def('rss', 2, 3, ([a, r, k], c) => { const m = c.rows(a!), [r1, r2] = span(m.length, r, c, drop), [c1, c2] = span(m[0].length, k, c, drop); return m.slice(r1, r2).map(l => l.slice(c1, c2)) })
const pickLines = (n: number, list: Res[], c: Ctx) => c.numbers(list).map(x => { const i = Math.trunc(x); bad(i !== 0 && Math.abs(i) <= n, '#VALUE!'); return i > 0 ? i - 1 : n + i })
const toLine = (a: (Res | undefined)[], c: Ctx): Value[] => { const m = c.rows(a[0]!), skip = c.int(a[1]), list = (c.bool(a[2]) ? flip(m) : m).flat().filter(v => !((skip & 1) && v == null || (skip & 2) && isError(v))); bad(list.length > 0, '#CALC!'); return list }
const wrap = (rows: boolean): Def => def('rss', 2, 3, ([a, n, pad], c) => {
  const m = c.rows(a!), k = c.int(n), fill = pad === undefined ? fail('#N/A') : c.cell(pad); bad(m.length === 1 || m[0].length === 1, '#VALUE!'); bad(k >= 1)
  const list = m.flat(), out = matrix(Math.ceil(list.length / k), k, (r, x) => r * k + x < list.length ? list[r * k + x] : fill)
  return rows ? out : flip(out)
})
/** Adresse in einem Text: INDIREKT */
function reference(s: string, a1: boolean, c: Ctx): Res {
  const own = c.src.own
  if (!a1) {
    const m = /^(?:('(?:[^']|'')+'|[^'!]+)!)?[RZ](\[-?\d+\]|\d+)?[CS](\[-?\d+\]|\d+)?$/i.exec(s.trim()), at = (x: string | undefined, o: number | undefined) => x === undefined || x[0] === '[' ? (o ?? 0) + Number(x?.slice(1, -1) ?? 0) : Number(x) - 1
    if (!m) throw fail('#REF!')
    const r = at(m[2], own?.row), k = at(m[3], own?.col); bad(r >= 0 && k >= 0, '#REF!')
    return new Area(m[1] === undefined ? null : m[1].replace(/^'|'$/g, '').replace(/''/g, "'"), { r1: r, c1: k, r2: r, c2: k })
  }
  let n: Node
  try { n = parse(fromLocal(s.trim(), c.lang ?? 'de')).node } catch { throw fail('#REF!') }
  if (n.t !== 'ref' && n.t !== 'name' && n.t !== 'tab') throw fail('#REF!')
  const old = c.env; c.env = null
  try { const r = c.eval(n); if (!(r instanceof Area)) throw fail('#REF!'); return r } catch (e) { throw isError(e) ? fail('#REF!') : e } finally { c.env = old }
}
const place = (row: boolean): Lazy => ([n], c) => {
  if (!n) { if (!c.src.own) throw fail('#VALUE!'); return (row ? c.src.own.row : c.src.own.col) + 1 }
  const r = c.eval(n)
  if (!(r instanceof Area)) throw fail('#VALUE!')
  const b = c.trim(r), size = row ? b.r2 - b.r1 + 1 : r.cols, from = row ? b.r1 : b.c1
  if (size === 1) return from + 1
  return row ? matrix(size, 1, i => from + i + 1) : matrix(1, size, (_, i) => from + i + 1)
}
const kindOf = (r: Res | undefined, c: Ctx): Value => r === undefined ? null : c.cell(r)

// ---------------- Verzeichnis ----------------

const A1_TYPES: Record<string, number> = { '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#SPILL!': 9, '#CALC!': 14 }
const is = (fn: (v: Value) => boolean) => def('s', 1, 1, ([x], c) => fn(kindOf(x, c)), true)
const logic = (fn: (a: boolean[]) => boolean): Def => def('r', 1, ANY, (a, c) => {
  const out: boolean[] = []
  for (const x of a) if (x instanceof Area || x instanceof Union || multi(x)) { for (const l of c.rows(x)) for (const v of l) if (isError(v)) throw v; else if (v != null && typeof v !== 'string') out.push(!!v) } else if (x !== null) out.push(toBool(x as Value, c.lang))
  if (!out.length) throw fail('#VALUE!')
  return fn(out)
})

export const FN: Record<string, Def> = {
  ...STAT, ...FINANCE,
  // ---- Rechnen ----
  SUM: def('r', 1, ANY, (a, c) => sum(c.numbers(a))),
  PRODUCT: def('r', 1, ANY, (a, c) => { const n = c.numbers(a); return n.length ? n.reduce((x, y) => x * y, 1) : 0 }),
  SUMSQ: def('r', 1, ANY, (a, c) => sum(c.numbers(a).map(x => x * x))),
  SUMPRODUCT: def('a', 1, ANY, (a, c) => {
    const m = a.map(x => c.rows(x!)), R = m[0].length, C = m[0][0].length; bad(m.every(x => x.length === R && x[0].length === C), '#VALUE!')
    let s = 0
    for (let r = 0; r < R; r++) for (let k = 0; k < C; k++) { let p = 1; for (const x of m) { const v = x[r][k]; if (isError(v)) throw v; p *= typeof v === 'number' ? v : 0 } s += p }
    return s
  }),
  ...Object.fromEntries(([['SUMX2MY2', (x, y) => x * x - y * y], ['SUMX2PY2', (x, y) => x * x + y * y], ['SUMXMY2', (x, y) => (x - y) ** 2]] as [string, (x: number, y: number) => number][]).map(([n, fn]) => [n, def('a', 2, 2, ([a, b], c) => {
    const x = c.rows(a!).flat(), y = c.rows(b!).flat(); bad(x.length === y.length, '#N/A')
    return sum(x.map((v, i) => { const w = y[i]; if (isError(v)) throw v; if (isError(w)) throw w; return typeof v === 'number' && typeof w === 'number' ? fn(v, w) : 0 }))
  })])),
  SUMIF: def('rsr', 2, 3, ([r, k, s], c) => sum(picked(s ?? r!, where([r, k], c), c, false))),
  AVERAGEIF: def('rsr', 2, 3, ([r, k, s], c) => mean(picked(s ?? r!, where([r, k], c), c, false))),
  COUNTIF: def('rs', 2, 2, (a, c) => { let n = 0; for (const x of where(a, c).hit) n += x; return n + beyond(a, c) }),
  COUNTIFS: def('rs'.repeat(127), 2, ANY, (a, c) => { even(a); let n = 0; for (const x of where(a, c).hit) n += x; return n + beyond(a, c) }),
  SUMIFS: ifs(sum), AVERAGEIFS: ifs(mean), MAXIFS: ifs(most), MINIFS: ifs(least),
  SUBTOTAL: def('sr', 2, ANY, ([f, ...a], c) => { const code = c.int(f), k = code > 100 ? code - 100 : code; bad(k >= 1 && k <= 11, '#VALUE!'); return reduceBy(k, cellsOf(a, c, true, true, code > 100)) }),
  AGGREGATE: def('ssa', 3, ANY, ([f, o, ...a], c) => {
    const k = c.int(f), opt = none(o) ? 0 : c.int(o); bad(k >= 1 && k <= 19 && opt >= 0 && opt <= 7, '#VALUE!')
    const noErrors = opt === 2 || opt === 3 || opt === 6 || opt === 7, ranks = k >= 14, list = ranks ? a.slice(0, 1) : a
    if (ranks) bad(a.length === 2, '#VALUE!')
    const cells = ranks && !(list[0] instanceof Area) && !(list[0] instanceof Union) ? c.rows(list[0]!).flat() : cellsOf(list, c, opt < 4, opt === 1 || opt === 3 || opt === 5 || opt === 7, true)
    return reduceBy(k, noErrors ? cells.filter(v => !isError(v)) : cells, ranks ? c.num(a[1]) : undefined)
  }),
  ROUND: def('s', 1, 2, ([x, d], c) => roundTo(c.num(x), c.num(d))),
  ROUNDUP: def('s', 1, 2, ([x, d], c) => roundTo(c.num(x), c.num(d), Math.ceil)),
  ROUNDDOWN: def('s', 1, 2, ([x, d], c) => roundTo(c.num(x), c.num(d), Math.floor)),
  TRUNC: def('s', 1, 2, ([x, d], c) => roundTo(c.num(x), c.num(d), Math.floor)),
  INT: one(Math.floor), ABS: one(Math.abs), SIGN: one(x => Math.sign(x) + 0),
  MROUND: def('s', 2, 2, ([a, b], c) => { const x = c.num(a), m = c.num(b); if (!x || !m) return 0; bad((x > 0) === (m > 0)); return tidy(Math.round(tidy(x / m)) * m) }),
  EVEN: one(x => Math.sign(x) * 2 * Math.ceil(tidy(Math.abs(x) / 2)) + 0),
  ODD: one(x => x === 0 ? 1 : Math.sign(x) * (2 * Math.ceil(tidy((Math.abs(x) - 1) / 2)) + 1)),
  CEILING: step(Math.ceil, () => 0), FLOOR: step(Math.floor, () => { throw fail('#DIV/0!') }),
  'CEILING.MATH': precise(Math.ceil), 'FLOOR.MATH': precise(Math.floor), 'CEILING.PRECISE': { ...precise(Math.ceil), max: 2 }, 'FLOOR.PRECISE': { ...precise(Math.floor), max: 2 }, 'ISO.CEILING': { ...precise(Math.ceil), max: 2 },
  MOD: def('s', 2, 2, ([a, b], c) => { const x = c.num(a), y = c.num(b); bad(y !== 0, '#DIV/0!'); const r = x - y * Math.floor(x / y); return Math.abs(r) >= Math.abs(y) ? 0 : r }),
  QUOTIENT: def('s', 2, 2, ([a, b], c) => { const y = c.num(b); bad(y !== 0, '#DIV/0!'); return Math.trunc(tidy(c.num(a) / y)) + 0 }),
  SQRT: one(x => { bad(x >= 0); return Math.sqrt(x) }), SQRTPI: one(x => { bad(x >= 0); return Math.sqrt(x * Math.PI) }),
  POWER: def('s', 2, 2, ([a, b], c) => power(c.num(a), c.num(b))),
  GCD: def('r', 1, ANY, (a, c) => whole(a, c).reduce(gcd, 0)),
  LCM: def('r', 1, ANY, (a, c) => whole(a, c).reduce((x, y) => x && y ? x / gcd(x, y) * y : 0)),
  FACT: one(x => { bad(x >= 0); return factorial(Math.floor(x)) }), FACTDOUBLE: one(x => { bad(x >= -1); return factorial(Math.floor(x), 2) }),
  COMBIN: def('s', 2, 2, ([n, k], c) => choose(c.int(n), c.int(k))),
  COMBINA: def('s', 2, 2, ([n, k], c) => { const x = c.int(n), y = c.int(k); bad(x >= 0 && y >= 0); return y ? choose(x + y - 1, y) : 1 }),
  PERMUT: def('s', 2, 2, ([n, k], c) => { const x = c.int(n), y = c.int(k); bad(x >= 0 && y >= 0 && x >= y); let p = 1; for (let i = 0; i < y && Number.isFinite(p); i++) p *= x - i; return p }),
  PERMUTATIONA: def('s', 2, 2, ([n, k], c) => { const x = c.int(n), y = c.int(k); bad(x >= 0 && y >= 0); return x ** y }),
  MULTINOMIAL: def('r', 1, ANY, (a, c) => { let n = 0, p = 1; for (const x of whole(a, c)) { n += x; p *= choose(n, x) } return p }),
  EXP: one(Math.exp), LN: one(x => { bad(x > 0); return Math.log(x) }), LOG10: one(x => { bad(x > 0); return Math.log10(x) }),
  LOG: def('s', 1, 2, ([a, b], c) => { const x = c.num(a), y = b === undefined ? 10 : c.num(b); bad(x > 0 && y > 0); bad(y !== 1, '#DIV/0!'); return y === 10 ? Math.log10(x) : y === 2 ? Math.log2(x) : tidy(Math.log(x) / Math.log(y)) }),
  PI: def('s', 0, 0, () => Math.PI), RADIANS: one(x => x * Math.PI / 180), DEGREES: one(x => x * 180 / Math.PI),
  SIN: one(Math.sin), COS: one(Math.cos), TAN: one(Math.tan), ASIN: one(Math.asin), ACOS: one(Math.acos), ATAN: one(Math.atan),
  ATAN2: def('s', 2, 2, ([a, b], c) => { const x = c.num(a), y = c.num(b); bad(x !== 0 || y !== 0, '#DIV/0!'); return Math.atan2(y, x) }),
  SINH: one(Math.sinh), COSH: one(Math.cosh), TANH: one(Math.tanh), ASINH: one(Math.asinh), ACOSH: one(Math.acosh), ATANH: one(Math.atanh),
  COT: one(x => { bad(x !== 0, '#DIV/0!'); return 1 / Math.tan(x) }), ACOT: one(x => Math.PI / 2 - Math.atan(x)), SEC: one(x => 1 / Math.cos(x)), CSC: one(x => { bad(x !== 0, '#DIV/0!'); return 1 / Math.sin(x) }),
  RAND: def('s', 0, 0, (_, c) => random(c)),
  RANDBETWEEN: def('s', 2, 2, ([a, b], c) => { const x = Math.ceil(c.num(a)), y = Math.floor(c.num(b)); bad(x <= y); return x + Math.floor(random(c) * (y - x + 1)) }),
  RANDARRAY: def('s', 0, 5, ([r, k, a, b, w], c) => {
    const x = none(a) ? 0 : c.num(a), y = none(b) ? 1 : c.num(b), int = c.bool(w); bad(x <= y, '#VALUE!')
    return matrix(none(r) ? 1 : c.int(r), none(k) ? 1 : c.int(k), () => int ? Math.ceil(x) + Math.floor(random(c) * (Math.floor(y) - Math.ceil(x) + 1)) : x + random(c) * (y - x))
  }),
  SEQUENCE: def('s', 1, 4, ([r, k, a, s], c) => { const cols = none(k) ? 1 : c.int(k), from = none(a) ? 1 : c.num(a), by = none(s) ? 1 : c.num(s); return matrix(none(r) ? 1 : c.int(r), cols, (y, x) => tidy(from + (y * cols + x) * by)) }),
  ROMAN: def('s', 1, 2, ([a, f], c) => { const n = c.int(a), v = f === undefined ? 0 : c.one(f); bad(n >= 0 && n < 4000 && (v == null || v === 0 || v === true), '#VALUE!'); return roman(n) }),
  ARABIC: def('s', 1, 1, ([a], c) => {
    const s = c.text(a).trim().toUpperCase(), m = /^(-?)([MDCLXVI]*)$/.exec(s); if (!m) throw fail('#VALUE!')
    const v = [...m[2]].map(x => ROMAN.find(r => r[1] === x)![0])
    return (m[1] ? -1 : 1) * sum(v.map((x, i) => x < (v[i + 1] ?? 0) ? -x : x)) + 0
  }),
  BASE: def('s', 2, 3, ([a, b, l], c) => { const n = c.int(a), r = c.int(b), k = c.int(l); bad(n >= 0 && n < 2 ** 53 && r >= 2 && r <= 36 && k >= 0 && k <= 255); return n.toString(r).toUpperCase().padStart(k, '0') }),
  DECIMAL: def('s', 2, 2, ([a, b], c) => { const s = c.text(a).trim().toUpperCase(), r = c.int(b); bad(r >= 2 && r <= 36 && s.length <= 255); let n = 0; for (const x of s) { const d = parseInt(x, 36); bad(d < r); n = n * r + d } return n }),
  DEC2BIN: toBase(2, 512), DEC2HEX: toBase(16, 2 ** 39), BIN2DEC: ofBase(2, /^[01]{0,10}$/), HEX2DEC: ofBase(16, /^[0-9a-f]{0,10}$/i),
  MMULT: def('a', 2, 2, ([a, b], c) => {
    const x = c.rows(a!), y = c.rows(b!), n = (v: Value) => { if (typeof v !== 'number') throw isError(v) ? v : fail('#VALUE!'); return v }; bad(x[0].length === y.length, '#VALUE!'); c.spend(x.length * y.length * y[0].length)
    return matrix(x.length, y[0].length, (r, k) => sum(y.map((l, i) => n(x[r][i]) * n(l[k]))))
  }),
  MDETERM: def('a', 1, 1, ([a], c) => tidy(lu(c.rows(a!), c).det)),
  MINVERSE: def('a', 1, 1, ([a], c) => {
    const { a: f, det, perm } = lu(c.rows(a!), c), n = f.length; bad(!!det)
    return flip(Array.from({ length: n }, (_, k) => {
      const x = perm.map(p => p === k ? 1 : 0)
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) x[i] -= f[i][j] * x[j]
      for (let i = n - 1; i >= 0; i--) { for (let j = i + 1; j < n; j++) x[i] -= f[i][j] * x[j]; x[i] /= f[i][i] }
      return x
    }))
  }),
  MUNIT: def('s', 1, 1, ([n], c) => { const k = c.int(n); bad(k >= 1, '#VALUE!'); return matrix(k, k, (r, x) => r === x ? 1 : 0) }),
  // ---- Logik ----
  AND: logic(a => a.every(Boolean)), OR: logic(a => a.some(Boolean)), XOR: logic(a => a.filter(Boolean).length % 2 === 1),
  NOT: def('s', 1, 1, ([x], c) => !c.bool(x)), TRUE: def('s', 0, 0, () => true), FALSE: def('s', 0, 0, () => false),
  // ---- Auskunft ----
  ISBLANK: is(v => v === null), ISERROR: is(v => isError(v)), ISERR: is(v => isError(v) && v.err !== '#N/A'), ISNA: is(v => isError(v) && v.err === '#N/A'), ISNUMBER: is(v => typeof v === 'number'), ISTEXT: is(v => typeof v === 'string'),
  ISNONTEXT: is(v => typeof v !== 'string'), ISLOGICAL: is(v => typeof v === 'boolean'),
  ISEVEN: def('s', 1, 1, ([x], c) => { bad(typeof c.one(x!) !== 'boolean', '#VALUE!'); return Math.trunc(c.num(x)) % 2 === 0 }), ISODD: def('s', 1, 1, ([x], c) => { bad(typeof c.one(x!) !== 'boolean', '#VALUE!'); return Math.trunc(c.num(x)) % 2 !== 0 }),
  N: def('r', 1, 1, ([x], c) => { const v = c.one(x!); return typeof v === 'number' ? v : v === true ? 1 : 0 }), T: def('r', 1, 1, ([x], c) => { const v = c.one(x!); return typeof v === 'string' ? v : '' }),
  NA: def('s', 0, 0, () => { throw fail('#N/A') }),
  TYPE: def('r', 1, 1, ([x], c) => { if (x instanceof Fn) return 128; if (multi(x) || x instanceof Area && x.rows * x.cols > 1) return 64; const v = kindOf(x, c); return isError(v) ? 16 : typeof v === 'string' ? 2 : typeof v === 'boolean' ? 4 : 1 }, true),
  'ERROR.TYPE': def('s', 1, 1, ([x], c) => { const v = kindOf(x, c), n = isError(v) ? A1_TYPES[v.err] : undefined; bad(!!n, '#N/A'); return n! }, true),
  // ---- Nachschlagen ----
  VLOOKUP: lookup(true), HLOOKUP: lookup(false),
  LOOKUP: def('saa', 2, 3, ([x, a, r], c) => {
    const m = c.rows(a!), down = m.length >= m[0].length, i = findIn(c.one(x!), m, down ? 'col' : 'row', 0, 1)
    if (i < 0) throw fail('#N/A')
    const t = r === undefined ? m : c.rows(r), v = r === undefined ? (down ? m[i][m[0].length - 1] : m[m.length - 1][i]) : t.length === 1 ? t[0][i] : t[i]?.[0]
    if (v === undefined) throw fail('#N/A')
    if (isError(v)) throw v
    return v
  }),
  MATCH: def('srs', 2, 3, ([x, a, k], c) => { const m = c.rows(a!), mode = k === undefined ? 1 : Math.sign(c.num(k)), down = m[0].length === 1; if (!down && m.length !== 1) throw fail('#N/A'); const i = findIn(c.one(x!), m, down ? 'col' : 'row', 0, mode); if (i < 0) throw fail('#N/A'); return i + 1 }),
  XMATCH: def('srss', 2, 4, ([x, a, m, s], c) => { const i = xfind(c.one(x!), a!, none(m) ? 0 : c.num(m), none(s) ? 1 : c.num(s), c); if (i < 0) throw fail('#N/A'); return i + 1 }),
  XLOOKUP: def('srrrss', 3, 6, ([x, a, r, other, m, s], c) => {
    for (const v of [x, a, r, m, s]) if (isError(v)) throw v
    const i = xfind(c.one(x!), a!, none(m) ? 0 : c.num(m), none(s) ? 1 : c.num(s), c), size = sizeOf(r!, c), down = sizeOf(a!, c).cols === 1
    if (i < 0) { if (none(other)) throw fail('#N/A'); if (isError(other)) throw other; return other! }
    if (down ? i >= size.rows : i >= size.cols) throw fail('#VALUE!')
    return cut(r!, down ? { r1: i, r2: i, c1: 0, c2: size.cols - 1 } : { r1: 0, r2: size.rows - 1, c1: i, c2: i }, c)
  }, true),
  INDEX: def('asss', 2, 4, ([a, r, k, n], c) => {
    if (a instanceof Union) { const i = none(n) ? 1 : c.int(n); bad(i >= 1 && i <= a.list.length, '#REF!'); a = a.list[i - 1] } else bad(none(n) || c.int(n) === 1, '#REF!')
    const size = sizeOf(a!, c)
    let row = c.int(r), col = c.int(k)
    if (k === undefined && size.rows === 1) { col = row; row = 1 }
    bad(row >= 0 && col >= 0, '#VALUE!'); bad(row <= size.rows && col <= size.cols, '#REF!')
    return cut(a!, { r1: row ? row - 1 : 0, r2: row ? row - 1 : size.rows - 1, c1: col ? col - 1 : 0, c2: col ? col - 1 : size.cols - 1 }, c)
  }),
  OFFSET: def('rssss', 3, 5, ([a, r, k, h, w], c) => {
    if (!(a instanceof Area)) throw fail('#VALUE!')
    const H = none(h) ? a.rows : c.int(h), W = none(w) ? a.cols : c.int(w), r0 = a.b.r1 + c.int(r), c0 = a.b.c1 + c.int(k); bad(H !== 0 && W !== 0, '#REF!')
    const b = { r1: H < 0 ? r0 + H + 1 : r0, r2: H < 0 ? r0 : r0 + H - 1, c1: W < 0 ? c0 + W + 1 : c0, c2: W < 0 ? c0 : c0 + W - 1 }
    bad(b.r1 >= 0 && b.c1 >= 0 && b.r2 < 1048576 && b.c2 < 16384, '#REF!'); return new Area(a.sheet, b)
  }),
  INDIRECT: def('s', 1, 2, ([s, a1], c) => reference(c.text(s), none(a1) ? a1 === undefined : c.bool(a1), c)),
  ADDRESS: def('s', 2, 5, ([r, k, f, a1, s], c) => {
    const row = c.int(r), col = c.int(k), n = none(f) ? 1 : c.int(f); bad(row >= 1 && col >= 1 && col <= 16384 && row <= 1048576 && n >= 1 && n <= 4, '#VALUE!')
    const fixRow = n === 1 || n === 2, fixCol = n === 1 || n === 3, [R, C] = c.lang === 'en' ? ['R', 'C'] : ['Z', 'S']
    return (none(s) ? '' : quoteSheet(c.text(s)) + '!') + (a1 === undefined || c.bool(a1) ? (fixCol ? '$' : '') + colName(col - 1) + (fixRow ? '$' : '') + row : R + (fixRow ? row : `[${row}]`) + C + (fixCol ? col : `[${col}]`))
  }),
  ROWS: def('r', 1, 1, ([a], c) => sizeOf(a!, c).rows), COLUMNS: def('r', 1, 1, ([a], c) => sizeOf(a!, c).cols),
  AREAS: def('r', 1, 1, ([a]) => a instanceof Union ? a.list.length : 1),
  TRANSPOSE: def('a', 1, 1, ([a], c) => flip(c.rows(a!))),
  HYPERLINK: def('s', 1, 2, ([a, b], c) => b === undefined ? c.one(a!) : c.one(b)),
  SHEETS: def('r', 0, 0, (_, c) => c.src.sheets?.() ?? 1),
  SHEET: def('r', 0, 1, ([a], c) => { const n = c.src.sheet?.(a === undefined ? null : a instanceof Area ? a.sheet : c.text(a)); if (n == null) throw fail('#N/A'); return n }),
  FORMULATEXT: def('r', 1, 1, ([a], c) => { const f = a instanceof Area ? c.src.formula?.(a.sheet, a.b.r1, a.b.c1) : null; if (f == null) throw fail('#N/A'); return '=' + toLocal(f, c.lang ?? 'de') }),
  ISFORMULA: def('r', 1, 1, ([a], c) => { if (!(a instanceof Area)) throw fail('#VALUE!'); return c.src.formula?.(a.sheet, a.b.r1, a.b.c1) != null }),
  FILTER: def('aas', 2, 3, ([a, w, other], c) => {
    const m = c.rows(a!), on = c.rows(w!), yes = (v: Value) => { if (isError(v)) throw v; return toBool(v, c.lang) }, down = on[0].length === 1 && on.length === m.length
    bad(down || on.length === 1 && on[0].length === m[0].length, '#VALUE!')
    const out = (down ? m : flip(m)).filter((_, i) => yes(down ? on[i][0] : on[0][i]))
    if (!out.length) { if (other === undefined) throw fail('#CALC!'); return c.one(other) }
    return down ? out : flip(out)
  }),
  SORT: def('aaas', 1, 4, ([a, i, o, by], c) => {
    const turn = c.bool(by), m = turn ? flip(c.rows(a!)) : c.rows(a!), keys = none(i) ? [1] : c.numbers([i]), dirs = none(o) ? [1] : c.numbers([o])
    bad(keys.every(k => k >= 1 && k <= m[0].length), '#VALUE!'); bad(dirs.length === 1 || dirs.length === keys.length, '#VALUE!')
    const desc = keys.map((_, n) => sortDir(dirs[n] ?? dirs[0])), out = m.map((r, n) => ({ r, n })).sort((x, y) => { for (let n = 0; n < keys.length; n++) { const k = Math.trunc(keys[n]) - 1, d = order(x.r[k], y.r[k], desc[n]); if (d) return d } return x.n - y.n }).map(x => x.r)
    return turn ? flip(out) : out
  }),
  SORTBY: def('aas', 2, ANY, ([a, ...by], c) => {
    const m = c.rows(a!), keys: { v: Value[]; desc: boolean }[] = []; let down = true
    for (let i = 0; i < by.length; i += 2) { const k = c.rows(by[i]!), d = k[0].length === 1 && k.length === m.length; bad(d || k.length === 1 && k[0].length === m[0].length, '#VALUE!'); if (!i) down = d; else bad(d === down, '#VALUE!'); keys.push({ v: k.flat(), desc: sortDir(none(by[i + 1]) ? 1 : c.num(by[i + 1])) }) }
    const out = (down ? m : flip(m)).map((r, n) => ({ r, n })).sort((x, y) => { for (const k of keys) { const d = order(k.v[x.n], k.v[y.n], k.desc); if (d) return d } return x.n - y.n }).map(x => x.r)
    return down ? out : flip(out)
  }),
  UNIQUE: def('ass', 1, 3, ([a, by, once], c) => {
    const turn = c.bool(by), m = turn ? flip(c.rows(a!)) : c.rows(a!), seen = new Map<string, { r: Value[]; n: number }>()
    for (const r of m) { const k = JSON.stringify(r.map(v => typeof v === 'string' ? 's' + v.toLowerCase() : v)), x = seen.get(k); if (x) x.n++; else seen.set(k, { r, n: 1 }) }
    const out = [...seen.values()].filter(x => !c.bool(once) || x.n === 1).map(x => x.r)
    bad(out.length > 0, '#CALC!'); return turn ? flip(out) : out
  }),
  TAKE: portion(false), DROP: portion(true),
  CHOOSECOLS: def('ar', 2, ANY, ([a, ...n], c) => { const m = c.rows(a!), k = pickLines(m[0].length, n as Res[], c); return m.map(r => k.map(i => r[i])) }),
  CHOOSEROWS: def('ar', 2, ANY, ([a, ...n], c) => { const m = c.rows(a!); return pickLines(m.length, n as Res[], c).map(i => m[i]) }),
  HSTACK: def('a', 1, ANY, (a, c) => { const m = a.map(x => c.rows(x!)), R = Math.max(...m.map(x => x.length)); bad(R * sum(m.map(x => x[0].length)) <= MAX_CELLS); return Array.from({ length: R }, (_, r) => m.flatMap(x => x[r] ?? x[0].map(() => fail('#N/A')))) }),
  VSTACK: def('a', 1, ANY, (a, c) => { const m = a.map(x => c.rows(x!)), C = Math.max(...m.map(x => x[0].length)); bad(C * sum(m.map(x => x.length)) <= MAX_CELLS); return m.flatMap(x => x.map(r => Array.from({ length: C }, (_, i) => i < r.length ? r[i] : fail('#N/A')))) }),
  TOCOL: def('ass', 1, 3, (a, c) => toLine(a, c).map(v => [v])), TOROW: def('ass', 1, 3, (a, c) => [toLine(a, c)]),
  WRAPROWS: wrap(true), WRAPCOLS: wrap(false),
  EXPAND: def('asss', 2, 4, ([a, r, k, p], c) => { const m = c.rows(a!), R = none(r) ? m.length : c.int(r), C = none(k) ? m[0].length : c.int(k), pad = p === undefined ? fail('#N/A') : c.cell(p); bad(R >= m.length && C >= m[0].length, '#VALUE!'); return matrix(R, C, (y, x) => m[y] && x < m[0].length ? m[y][x] : pad) }),
  // ---- Text ----
  CONCAT: def('r', 1, ANY, (a, c) => { let s = ''; for (const v of c.values(a)) s = short(s + toText(v, c.lang)); return s }),
  CONCATENATE: def('s', 1, ANY, (a, c) => short(a.map(v => c.text(v)).join(''))),
  TEXTJOIN: def('rsr', 3, ANY, ([d, skip, ...a], c) => {
    const marks = c.rows(d!).flat().map(v => toText(v, c.lang)), drop = c.bool(skip); let s = '', n = 0
    for (const v of c.values(a)) { const t = toText(v, c.lang); if (drop && !t) continue; s = short(n ? s + marks[(n - 1) % marks.length] + t : t); n++ }
    return s
  }),
  LEN: def('s', 1, 1, ([s], c) => c.text(s).length),
  LEFT: def('s', 1, 2, ([s, n], c) => c.text(s).slice(0, count(n, c, 1))),
  RIGHT: def('s', 1, 2, ([s, n], c) => { const t = c.text(s), k = count(n, c, 1); return k ? t.slice(-k) : '' }),
  MID: def('s', 3, 3, ([s, p, n], c) => { const at = c.int(p) - 1, k = count(n, c); bad(at >= 0, '#VALUE!'); return c.text(s).slice(at, at + k) }),
  UPPER: def('s', 1, 1, ([s], c) => short(c.text(s).replace(/[^ß]+/g, x => x.toUpperCase()))), LOWER: def('s', 1, 1, ([s], c) => c.text(s).toLowerCase()),
  PROPER: def('s', 1, 1, ([s], c) => c.text(s).toLowerCase().replace(/\p{L}+/gu, w => w[0] === 'ß' ? w : w[0].toUpperCase() + w.slice(1))),
  TRIM: def('s', 1, 1, ([s], c) => c.text(s).replace(/ {2,}/g, ' ').replace(/^ | $/g, '')),
  // eslint-disable-next-line no-control-regex
  CLEAN: def('s', 1, 1, ([s], c) => c.text(s).replace(/[\x00-\x1F]/g, '')),
  REPT: def('s', 2, 2, ([s, n], c) => { const t = c.text(s), k = count(n, c); bad(t.length * k <= 32767, '#VALUE!'); return t.repeat(t ? k : 0) }),
  CODE: def('s', 1, 1, ([s], c) => { const t = c.text(s); bad(!!t, '#VALUE!'); codes ??= new Map(Array.from({ length: 256 }, (_, i) => [cp1252.decode(new Uint8Array([i])), i])); return codes.get(t[0]) ?? 63 }),
  CHAR: def('s', 1, 1, ([n], c) => { const k = c.int(n); bad(k >= 1 && k <= 255, '#VALUE!'); return cp1252.decode(new Uint8Array([k])) }),
  UNICODE: def('s', 1, 1, ([s], c) => { const t = c.text(s); bad(!!t, '#VALUE!'); return t.codePointAt(0)! }),
  UNICHAR: def('s', 1, 1, ([n], c) => { const k = c.int(n); bad(k >= 1 && k <= 0x10FFFF && !(k >= 0xD800 && k < 0xE000), '#VALUE!'); return String.fromCodePoint(k) }),
  EXACT: def('s', 2, 2, ([a, b], c) => c.text(a) === c.text(b)),
  FIXED: def('s', 1, 3, ([x, d, p], c) => fixed(c.num(x), c.int(d, 2), c.bool(p), c.lang !== 'en')),
  DOLLAR: def('s', 1, 2, ([x, d], c) => { const n = c.num(x), de = c.lang !== 'en', s = fixed(n, c.int(d, 2), false, de); return de ? s + ' €' : s[0] === '-' ? `($${s.slice(1)})` : '$' + s }),
  VALUE: def('s', 1, 1, ([x], c) => { const v = c.one(x!); bad(typeof v !== 'boolean', '#VALUE!'); return toNum(v, c.lang) }),
  NUMBERVALUE: def('s', 1, 3, ([s, d, g], c) => {
    const de = c.lang !== 'en', dec = (c.text(d, de ? ',' : '.') || '')[0], group = (c.text(g, de ? '.' : ',') || '')[0]; bad(!!dec, '#VALUE!')
    let t = c.text(s).replace(/\s/g, ''); const pct = /%*$/.exec(t)![0].length; t = t.slice(0, t.length - pct)
    if (!t) return 0
    const i = t.indexOf(dec), w = i < 0 ? t : t.slice(0, i), f = i < 0 ? '' : t.slice(i + 1), clean = (group ? w.split(group).join('') : w) + (i < 0 ? '' : '.' + f)
    bad(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(clean), '#VALUE!'); return tidy(Number(clean) / 100 ** pct)
  }),
  TEXT: def('s', 2, 2, ([x, f], c) => { const v = c.one(x!); if (typeof v === 'boolean') return toText(v, c.lang); const s = formatCode(typeof v === 'string' ? parseText(v, c.lang) ?? v : toNum(v), c.text(f), c.lang); if (s == null) throw fail('#VALUE!'); return s }),
  SUBSTITUTE: def('s', 3, 4, ([a, b, d, k], c) => {
    const s = c.text(a), old = c.text(b), by = c.text(d); if (k !== undefined) bad(c.num(k) >= 1, '#VALUE!')
    if (!old) return s
    if (k === undefined) { const p = s.split(old); bad(s.length + (p.length - 1) * (by.length - old.length) <= 32767, '#VALUE!'); return p.join(by) }
    let at = -old.length
    for (let n = c.int(k); n > 0; n--) { at = s.indexOf(old, at + old.length); if (at < 0) return s }
    return short(s.slice(0, at) + by + s.slice(at + old.length))
  }),
  REPLACE: def('s', 4, 4, ([a, p, n, b], c) => { const s = c.text(a), at = c.int(p) - 1, k = c.int(n); bad(at >= 0 && k >= 0, '#VALUE!'); return short(s.slice(0, at) + c.text(b) + s.slice(at + k)) }),
  FIND: def('s', 2, 3, ([x, s, p], c) => { const t = c.text(s), from = c.int(p, 1) - 1; bad(from >= 0 && from <= t.length, '#VALUE!'); const i = t.indexOf(c.text(x), from); bad(i >= 0, '#VALUE!'); return i + 1 }),
  SEARCH: def('s', 2, 3, ([x, s, p], c) => { const t = c.text(s).toLowerCase(), q = c.text(x), from = c.int(p, 1) - 1; bad(from >= 0 && from <= t.length, '#VALUE!'); const i = hasWild(q) ? globFind(globOf(q), t, from) : t.indexOf(q.toLowerCase(), from); bad(i >= 0, '#VALUE!'); return i + 1 }),
  TEXTBEFORE: around(true), TEXTAFTER: around(false),
  TEXTSPLIT: def('srrssr', 2, 6, ([a, k, r, skip, mode, pad], c) => {
    const marks = (x: Res | undefined) => none(x) ? [] : c.rows(x!).flat().map(v => toText(v, c.lang)), s = c.text(a), by = marks(k), rows = marks(r), drop = c.bool(skip), fold = c.num(mode) === 1; bad((by.length || rows.length) && ![...by, ...rows].includes('') ? true : false, '#VALUE!')
    const m = (rows.length ? split(s, rows, fold, drop) : [s]).map(l => by.length ? split(l, by, fold, drop) : [l]).filter(l => l.length), C = Math.max(0, ...m.map(l => l.length)), fill = pad === undefined ? fail('#N/A') : c.cell(pad)
    return matrix(m.length, C, (y, x) => x < m[y].length ? m[y][x] : fill)
  }),
  // ---- Datum und Uhrzeit ----
  TODAY: def('s', 0, 0, (_, c) => { const d = c.src.now(); return dateSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()) }),
  NOW: def('s', 0, 0, (_, c) => { const d = c.src.now(); return dateSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400 }),
  DATE: def('s', 3, 3, ([a, b, d], c) => { let y = c.int(a); bad(y >= 0 && y < 10000); if (y < 1900) y += 1900; return serial(y, c.int(b), c.int(d)) }),
  DATEVALUE: def('s', 1, 1, ([s], c) => Math.floor(dateText(c, s))), TIMEVALUE: def('s', 1, 1, ([s], c) => dateText(c, s) % 1),
  TIME: def('s', 3, 3, ([h, m, s], c) => { const x = c.int(h) * 3600 + c.int(m) * 60 + c.int(s); bad(x >= 0); return x % 86400 / 86400 }),
  YEAR: def('s', 1, 1, ([d], c) => ymd(c.num(d))[0]), MONTH: def('s', 1, 1, ([d], c) => ymd(c.num(d))[1]), DAY: def('s', 1, 1, ([d], c) => ymd(c.num(d))[2]),
  HOUR: def('s', 1, 1, ([t], c) => Math.floor(time(t, c) / 3600)), MINUTE: def('s', 1, 1, ([t], c) => Math.floor(time(t, c) / 60) % 60), SECOND: def('s', 1, 1, ([t], c) => time(t, c) % 60),
  WEEKDAY: def('s', 1, 2, ([d, t], c) => { const x = weekday(dayOf(d, c)), k = t === undefined ? 1 : c.int(t); if (k === 1) return x + 1; if (k === 2) return (x + 6) % 7 + 1; if (k === 3) return (x + 6) % 7; bad(k >= 11 && k <= 17); return (x - (k - 10) % 7 + 7) % 7 + 1 }),
  ISOWEEKNUM: def('s', 1, 1, ([d], c) => isoWeek(dayOf(d, c))),
  WEEKNUM: def('s', 1, 2, ([a, t], c) => {
    const d = dayOf(a, c), k = t === undefined ? 1 : c.int(t)
    if (k === 21) return isoWeek(d)
    const first = k === 1 ? 0 : k === 2 ? 1 : k >= 11 && k <= 17 ? (k - 10) % 7 : -1; bad(first >= 0) // erster Tag der Woche: 0 = Sonntag
    const start = serial(ymd(d)[0], 1, 1)
    return Math.floor((d - start + (weekday(start) - first + 7) % 7) / 7) + 1
  }),
  DAYS: def('s', 2, 2, ([b, a], c) => dayOf(b, c) - dayOf(a, c)),
  DAYS360: def('s', 2, 3, ([a, b, e], c) => days360(ymd(dayOf(a, c)), ymd(dayOf(b, c)), c.bool(e))),
  YEARFRAC: def('s', 2, 3, ([a, b, k], c) => yearPart(dayOf(a, c), dayOf(b, c), c.int(k))),
  EDATE: def('s', 2, 2, ([d, n], c) => addMonths(dayOf(d, c), c.int(n), false)), EOMONTH: def('s', 2, 2, ([d, n], c) => addMonths(dayOf(d, c), c.int(n), true)),
  DATEDIF: def('s', 3, 3, ([a, b, u], c) => dateDif(dayOf(a, c), dayOf(b, c), c.text(u).toLowerCase())),
  NETWORKDAYS: def('ssr', 2, 3, ([a, b, h], c) => workdays(dayOf(a, c), dayOf(b, c), weekend(undefined, c), holidays(h, c))),
  'NETWORKDAYS.INTL': def('sssr', 2, 4, ([a, b, w, h], c) => workdays(dayOf(a, c), dayOf(b, c), weekend(w, c), holidays(h, c))),
  WORKDAY: def('ssr', 2, 3, ([a, n, h], c) => workday(dayOf(a, c), c.int(n), weekend(undefined, c), holidays(h, c), c)),
  'WORKDAY.INTL': def('sssr', 2, 4, ([a, n, w, h], c) => workday(dayOf(a, c), c.int(n), weekend(w, c), holidays(h, c), c)),
}
const random = (c: Ctx) => c.src.random ? c.src.random() : Math.random()
/** Bedingungen, die auch leere Zellen treffen (ZÄHLENWENN(A:A;"")): die leeren Zellen hinter dem benutzten Bereich */
function beyond(a: (Res | undefined)[], c: Ctx): number {
  const r = a[0]
  if (!(r instanceof Area)) return 0
  const b = c.trim(r), rest = r.rows * r.cols - (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1)
  if (!rest) return 0
  for (let i = 1; i < a.length; i += 2) if (!criterion(c.cell(a[i]!), c.lang)(null)) return 0
  return rest
}

// ---------------- Funktionen, die nur einen Teil ihrer Argumente ausrechnen ----------------

const NAME = '\u0000'
const catching = (hit: (e: string) => boolean): Lazy => (a, c) => {
  bad(a.length === 2, '#VALUE!')
  let r: Res
  try { r = c.eval(a[0]); if (r instanceof Fn || r instanceof Union) return r; if (!multi(r) && !(r instanceof Area && r.rows * r.cols > 1)) { r = c.one(r); return r } } catch (e) { if (isError(e) && hit(e.err)) return c.eval(a[1]); throw e }
  const m = c.rows(r)
  if (!m.some(l => l.some(v => isError(v) && hit(v.err)))) return r
  return c.lift([m, c.flat(c.eval(a[1]))], ([v, w]) => isError(v) && hit(v.err) ? w : v)
}
const lambda = (a: Node[], c: Ctx): Fn => { const f = c.eval(a[a.length - 1]); if (!(f instanceof Fn)) throw fail('#VALUE!'); return f }
const lines = (cols: boolean): Lazy => (a, c) => { bad(a.length === 2, '#VALUE!'); const m = c.rows(c.eval(a[0])), f = lambda(a, c), out = (cols ? flip(m) : m).map(l => safe(() => c.one(c.invoke(f, [cols ? l.map(v => [v]) : [l]])))); return cols ? [out] : out.map(v => [v]) }
const safe = (fn: () => Value): Value => { try { return fn() } catch (e) { if (isError(e)) return e; throw e } }
const fold = (keep: boolean): Lazy => (a, c) => {
  bad(a.length === 3, '#VALUE!')
  let acc: Res = a[0].t === 'val' && a[0].miss ? null : c.flat(c.eval(a[0]))
  const m = c.rows(c.eval(a[1])), f = lambda(a, c), out = m.map(l => l.map((v): Value => { acc = c.flat(c.invoke(f, [acc, v])); return keep ? c.one(acc) : null }))
  return keep ? out : acc
}

export const LAZY: Record<string, Lazy> = {
  IF: (a, c) => {
    bad(a.length >= 2 && a.length <= 3, '#VALUE!')
    const on = c.flat(c.eval(a[0]))
    if (!multi(on)) return toBool(on, c.lang) ? c.eval(a[1]) : a[2] ? c.eval(a[2]) : false
    const side = (n: Node | undefined, v: Value) => n ? (() => { try { return c.flat(c.eval(n)) } catch (e) { if (isError(e)) return e; throw e } })() : v
    return c.lift([on, side(a[1], true), side(a[2], false)], ([x, y, z]) => toBool(x, c.lang) ? y : z)
  },
  IFERROR: catching(() => true), IFNA: catching(e => e === '#N/A'),
  IFS: (a, c) => {
    bad(a.length >= 2 && a.length % 2 === 0, '#VALUE!')
    let n: Node = { t: 'fn', name: 'NA', args: [] }
    for (let i = a.length - 2; i >= 0; i -= 2) n = { t: 'fn', name: 'IF', args: [a[i], a[i + 1], n] }
    return c.eval(n)
  },
  SWITCH: (a, c) => {
    bad(a.length >= 3, '#VALUE!')
    const x = c.flat(c.eval(a[0])), old = c.env
    let n: Node = a.length % 2 ? { t: 'fn', name: 'NA', args: [] } : a[a.length - 1]
    for (let i = a.length - (a.length % 2 ? 2 : 3); i >= 1; i -= 2) n = { t: 'fn', name: 'IF', args: [{ t: 'bin', op: '=', a: { t: 'name', s: NAME }, b: a[i] }, a[i + 1], n] }
    c.env = { name: NAME, v: x, up: old }
    try { return c.eval(n) } finally { c.env = old }
  },
  CHOOSE: (a, c) => {
    bad(a.length >= 2, '#VALUE!')
    const i = c.flat(c.eval(a[0])), pick = (v: Value) => { const k = Math.trunc(toNum(v, c.lang)); bad(k >= 1 && k < a.length, '#VALUE!'); return a[k] }
    if (!multi(i)) return c.eval(pick(i))
    // WAHL({1;2};B:B;A:A) stellt Spalten um
    if (i.length === 1) { const m = i[0].map(v => c.rows(c.eval(pick(v)))), R = Math.max(...m.map(x => x.length)); if (m.every(x => x[0].length === 1) && R > 1) return matrix(R, m.length, (r, k) => m[k].length === 1 ? m[k][0][0] : m[k][r]?.[0] ?? (r < m[k].length ? null : fail('#N/A'))) }
    return c.lift([i], ([v]) => c.eval(pick(v)))
  },
  ROW: place(true), COLUMN: place(false),
  ISREF: (a, c) => { bad(a.length === 1, '#VALUE!'); try { const r = c.eval(a[0]); return r instanceof Area || r instanceof Union } catch (e) { if (isError(e)) return false; throw e } },
  LET: (a, c) => {
    bad(a.length >= 3 && a.length % 2 === 1, '#VALUE!')
    const old = c.env
    try {
      for (let i = 0; i + 1 < a.length; i += 2) { const n = a[i]; if (n.t !== 'name') throw fail('#NAME?'); const v = c.eval(a[i + 1]); c.env = { name: n.s.toLowerCase(), v, up: c.env } }
      return c.eval(a[a.length - 1])
    } finally { c.env = old }
  },
  LAMBDA: (a, c) => { bad(a.length >= 1, '#VALUE!'); return new Fn(a.slice(0, -1).map(n => { if (n.t !== 'name') throw fail('#VALUE!'); return n.s.toLowerCase() }), a[a.length - 1], c.env) },
  MAP: (a, c) => { bad(a.length >= 2, '#VALUE!'); const f = lambda(a, c); return c.lift(a.slice(0, -1).map(n => c.rows(c.eval(n))), v => c.invoke(f, v)) },
  REDUCE: fold(false), SCAN: fold(true), BYROW: lines(false), BYCOL: lines(true),
  MAKEARRAY: (a, c) => { bad(a.length === 3, '#VALUE!'); const f = lambda(a, c); return matrix(c.int(c.eval(a[0])), c.int(c.eval(a[1])), (r, k) => safe(() => c.one(c.invoke(f, [r + 1, k + 1])))) },
}
