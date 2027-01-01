// Ausfüllkästchen: Inhalt und Aussehen einer Auswahl in eine Richtung fortsetzen. Ohne Oberfläche (tests/officeFill.test.ts).
import { keyOf, moveFormula } from './formula.ts'
import { type Series, seriesFor } from './gestures.ts'
import type { Box } from './grid.ts'
import { type Cell, type Content, isDay, type Op, type Sheet, type Style } from './table.ts'
import { fixedError } from './table.ts' // [feature:xlsxkeep]

const LISTS = [
  ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'], ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
  ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
]
type Value = Cell['v']
/** Wert an Stelle i der Reihe (0 = erster vorhandener); dir: 1 vorwärts, -1 bei Fortsetzung nach oben oder links */
type Next = (i: number) => Value
const tidy = (x: number) => Number(x.toPrecision(12))
const even = (a: number[]) => a.slice(1).every((x, i) => tidy(x - a[i]) === tidy(a[1] - a[0]))

/** Datumsreihe wie in der Vorschau (gestures.ts); ohne erkennbaren Abstand die Ausgleichsgerade */
function dates(a: number[], dir: 1 | -1): Next {
  const s = seriesFor(a, true, dir)[0]
  return a.length === 1 || s.found ? i => s.next(i - a.length + 1) : trend(a)
}
/** Ausgleichsgerade; bei gleichmäßigen Abständen genau die Reihe */
function trend(a: number[]): Next {
  if (even(a)) return i => tidy(a[0] + i * (a[1] - a[0]))
  const n = a.length, mx = (n - 1) / 2, my = a.reduce((x, y) => x + y, 0) / n
  const k = a.reduce((x, y, i) => x + (i - mx) * (y - my), 0) / a.reduce((x, _, i) => x + (i - mx) ** 2, 0)
  return i => tidy(my + k * (i - mx))
}
function texts(a: string[], dir: 1 | -1): Next | null {
  const low = a.map(x => x.trim().toLowerCase())
  const list = LISTS.find(l => low.every(x => l.some(y => y.toLowerCase() === x)))
  const step = (n: number[], len?: number): number | null => {
    if (n.length === 1) return dir
    const d = n.slice(1).map((x, i) => len ? (x - n[i] + len) % len : x - n[i])
    return d.every(x => x === d[0]) ? (len && d[0] > len / 2 ? d[0] - len : d[0]) : null
  }
  if (list) {
    const n = low.map(x => list.findIndex(y => y.toLowerCase() === x)), k = step(n, list.length), up = a[0] === a[0].toUpperCase() && a[0].length > 1, down = a[0] === a[0].toLowerCase()
    if (k != null) return i => { const x = list[(((n[0] + i * k) % list.length) + list.length) % list.length]; return up ? x.toUpperCase() : down ? x.toLowerCase() : x }
  }
  // Nummer am Ende („Woche 1“), sonst am Anfang („1. Quartal“)
  for (const [rx, tail] of [[/^(.*?)(\d{1,15})$/s, true], [/^(\d{1,15})(\D.*)$/s, false]] as const) {
    const m = a.map(x => rx.exec(x))
    if (!m.every(x => x)) continue
    const word = m.map(x => x![tail ? 1 : 2]), digits = m.map(x => x![tail ? 2 : 1]), k = step(digits.map(Number))
    if (word.some(x => x !== word[0]) || k == null) continue
    const width = digits[0][0] === '0' ? digits[0].length : 0
    return i => { const n = String(Math.abs(Number(digits[0]) + i * k)).padStart(width, '0'); return tail ? word[0] + n : n + word[0] }
  }
  return null
}
const kept = (c: Cell | null): boolean => false
  || !!fixedError(c) // [feature:xlsxkeep]
const kind = (c: Cell | null): string => kept(c) ? 'f' : !c || c.f !== undefined || c.v === undefined ? 'f' : typeof c.v === 'number' ? isDay(c.s?.nf) ? 'date' : 'num' : typeof c.v === 'string' ? 'text' : 'bool'

/** Gewählte Reihe statt der wahrscheinlichsten */
export type Pick = { k: Series['k']; step: number }
const choices = (list: (Cell | null)[], dir: 1 | -1): Series[] => { const k = kind(list[0]); return (k === 'num' || k === 'date') && list.every(c => kind(c) === k) ? seriesFor(list.map(c => c!.v), k === 'date', dir) : [] }

/** Eine Zeile oder Spalte fortsetzen. list: vorhandene Zellen in Ziehrichtung; count: eine einzelne Zahl hochzählen statt wiederholen. */
export function extend(list: (Cell | null)[], n: number, dir: 1 | -1, count = false, pick?: Pick): (Value | undefined)[] {
  const L = list.length, out: (Value | undefined)[] = new Array(n), chosen = pick && choices(list, dir).find(x => x.k === pick.k && x.step === pick.step)
  if (chosen) return Array.from({ length: n }, (_, i) => chosen.next(i + 1))
  // Gleichartige Nachbarn bilden je eine eigene Reihe, auch wenn dazwischen Text steht („Miete“, 1, „Strom“, 5)
  for (let a = 0; a < L;) {
    const k = kind(list[a])
    let e = a + 1
    while (e < L && kind(list[e]) === k) e++
    const len = e - a, v = list.slice(a, e).map(c => c?.v)
    const next: Next | null = k === 'num' ? len > 1 ? trend(v as number[]) : count ? i => tidy((v[0] as number) + i * dir) : null
      : k === 'date' ? dates(v as number[], dir) : k === 'text' ? texts(v as string[], dir) : null
    for (let i = 0; i < n; i++) { const p = i % L; if (p >= a && p < e && k !== 'f') out[i] = next ? next((Math.floor(i / L) + 1) * len + p - a) : v[p - a] }
    a = e
  }
  return out
}

/** Wohin gezogen wird: der Bereich, der dazukommt, und die Richtung; null, wenn der Zeiger noch in der Auswahl ist. */
export function fillTarget(src: Box, row: number, col: number): { box: Box; axis: 'row' | 'col'; dir: 1 | -1 } | null {
  const dr = row > src.r2 ? row - src.r2 : row < src.r1 ? row - src.r1 : 0, dc = col > src.c2 ? col - src.c2 : col < src.c1 ? col - src.c1 : 0
  if (!dr && !dc) return null
  if (Math.abs(dr) >= Math.abs(dc)) return { axis: 'row', dir: dr > 0 ? 1 : -1, box: dr > 0 ? { ...src, r1: src.r2 + 1, r2: row } : { ...src, r1: row, r2: src.r1 - 1 } }
  return { axis: 'col', dir: dc > 0 ? 1 : -1, box: dc > 0 ? { ...src, c1: src.c2 + 1, c2: col } : { ...src, c1: col, c2: src.c1 - 1 } }
}
export type FillTo = NonNullable<ReturnType<typeof fillTarget>>
/** Reihen zur Auswahl, die wahrscheinlichste zuerst: aus der ersten Zeile oder Spalte der Quelle, die mehrere zulässt */
export function fillChoices(s: Sheet, src: Box, to: FillTo): Series[] {
  const row = to.axis === 'row', L = row ? src.r2 - src.r1 + 1 : src.c2 - src.c1 + 1
  for (let x = row ? src.c1 : src.r1; x <= (row ? src.c2 : src.r2); x++) {
    const list = Array.from({ length: L }, (_, i) => { const at = to.dir > 0 ? (row ? src.r1 : src.c1) + i : (row ? src.r2 : src.c2) - i; return s.cells[row ? keyOf(at, x) : keyOf(x, at)] ?? null }), all = choices(list, to.dir)
    if (all.length > 1) return all
  }
  return []
}
/** Startwerte und Ziel zusammen markiert: Wo enden die Startwerte, wohin wird ausgefüllt? null: nichts auszufüllen */
export function fillWithin(s: Sheet, b: Box): { src: Box; to: FillTo } | null {
  const full = (r: number, c: number) => { const x = s.cells[keyOf(r, c)]; return !!x && (x.v !== undefined || x.f !== undefined) }
  const row = (r: number) => { for (let c = b.c1; c <= b.c2; c++) if (full(r, c)) return true; return false }, col = (c: number) => { for (let r = b.r1; r <= b.r2; r++) if (full(r, c)) return true; return false }
  let r = b.r1; while (r <= b.r2 && row(r)) r++
  if (r > b.r1 && r <= b.r2) return { src: { ...b, r2: r - 1 }, to: { axis: 'row', dir: 1, box: { ...b, r1: r } } }
  let c = b.c1; while (c <= b.c2 && col(c)) c++
  return c > b.c1 && c <= b.c2 ? { src: { ...b, c2: c - 1 }, to: { axis: 'col', dir: 1, box: { ...b, c1: c } } } : null
}
export function fillOps(s: Sheet, src: Box, to: FillTo, count = false, pick?: Pick): Op[] {
  const val: Record<string, Content | null> = {}, style: Record<string, Style> = {}, old: Record<string, null> = {}
  const row = to.axis === 'row', L = row ? src.r2 - src.r1 + 1 : src.c2 - src.c1 + 1, n = row ? to.box.r2 - to.box.r1 + 1 : to.box.c2 - to.box.c1 + 1
  for (let x = row ? src.c1 : src.r1; x <= (row ? src.c2 : src.r2); x++) {
    const from = (i: number) => to.dir > 0 ? (row ? src.r1 : src.c1) + i : (row ? src.r2 : src.c2) - i
    const list = Array.from({ length: L }, (_, i) => s.cells[row ? keyOf(from(i), x) : keyOf(x, from(i))] ?? null), next = extend(list, n, to.dir, count, pick)
    for (let i = 0; i < n; i++) {
      const c = list[i % L], at = from(L + i), by = at - from(i % L), k = row ? keyOf(at, x) : keyOf(x, at)
      val[k] = c?.f !== undefined ? { f: moveFormula(c.f, row ? by : 0, row ? 0 : by) } : next[i] !== undefined ? { v: next[i] } : null
      if (kept(c)) val[k] = { v: c!.v }
      if (s.cells[k]?.s) old[k] = null
      if (c?.s) style[k] = c.s
    }
  }
  const out: Op[] = []
  if (Object.keys(old).length) out.push({ t: 'style', s: s.id, c: old })
  out.push({ t: 'val', s: s.id, c: val })
  if (Object.keys(style).length) out.push({ t: 'style', s: s.id, c: style })
  return out
}
/** Doppelklick: so weit, wie die Spalte daneben gefüllt ist (links, sonst rechts); -1: keine. */
export function fillDownTo(has: (r: number, c: number) => boolean, src: Box): number {
  for (const c of [src.c1 - 1, src.c2 + 1]) {
    if (c < 0 || !has(src.r2 + 1, c)) continue
    let r = src.r2 + 1
    while (has(r + 1, c)) r++
    return r
  }
  return -1
}
