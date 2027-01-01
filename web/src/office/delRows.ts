// Zeilen löschen, während ein anderer zugleich nur einige Spalten sortiert: Danach ist eine Zeile nicht mehr eine. Gelöscht wird, was der Löschende sah,
// in den sortierten Spalten also an anderer Stelle als im Rest des Blatts. Reine Rechnung, angewendet in table.ts.
import { inverse, type Sort, sortedRow } from './layout.ts'
import { MAX_COLS, MAX_ROWS, type Op } from './table.ts'

/** In den Spalten von bis stehen die gelöschten Zeilen woanders: rows[i] statt at + i */
export type Band = [c1: number, c2: number, rows: number[]]
export type Del = Extract<Op, { t: 'ins' | 'del' }>

const whole = (n: unknown, max: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < max
export function readBands(x: unknown, n: number): Band[] | undefined {
  if (!Array.isArray(x) || x.length > MAX_COLS) return undefined
  let last = -1
  const ok = x.every(b => { const y = Array.isArray(b) && b.length === 3 && whole(b[0], MAX_COLS) && whole(b[1], MAX_COLS) && b[0] > last && b[0] <= b[1] && Array.isArray(b[2]) && b[2].length === n && b[2].every((r: unknown) => whole(r, MAX_ROWS)) && new Set(b[2]).size === n; if (y) last = b[1] as number; return y })
  return ok && x.length ? x as Band[] : undefined
}
const plain = (op: Del) => Array.from({ length: op.n }, (_, i) => op.at + i)
/** Gelöschte Zeilen in einer Spalte */
export const rowsIn = (op: Del, col: number): number[] => op.b?.find(b => col >= b[0] && col <= b[1])?.[2] ?? plain(op)
/** Stelle einer Zeile, nachdem die Zeilen gone (aufsteigend) gelöscht sind; null: selbst gelöscht */
export function rowAfter(gone: number[], row: number): number | null {
  let lo = 0, hi = gone.length
  while (lo < hi) { const m = (lo + hi) >> 1; if (gone[m] < row) lo = m + 1; else hi = m }
  return gone[lo] === row ? null : row - lo
}
const up = (l: number[]) => [...l].sort((a, b) => a - b)
/** Dasselbe als gewöhnliches Löschen: vorher rücken die Zeilen in ihren Spalten zusammen */
export function unband(op: Del): Op[] {
  const { b, ...del } = op
  return [...(b ?? []).map(([c1, c2, rows]): Op => {
    const r = Math.min(op.at, ...minMax(rows)), end = Math.max(op.at + op.n - 1, ...minMax(rows)), gone = new Set(rows), from: number[] = []
    let next = r
    for (let i = r; i <= end; i++) { if (i >= op.at && i < op.at + op.n) { from.push(rows[i - op.at] - r); continue } while (gone.has(next)) next++; from.push(next++ - r) }
    return { t: 'sort', s: op.s, r, c1, c2, from, via: true }
  }), del]
}
const minMax = (l: number[]) => l.reduce(([a, z], v): [number, number] => [Math.min(a, v), Math.max(z, v)], [Infinity, -Infinity] as [number, number])
/** Spaltenabschnitte, in denen jeder der Schritte überall dieselben Zeilen meint */
function parts(...l: { b?: Band[] }[]): [number, number][] {
  const cuts = [...new Set([0, MAX_COLS, ...l.flatMap(x => x.b ?? []).flatMap(b => [b[0], b[1] + 1])])].sort((a, b) => a - b)
  return cuts.slice(1).map((c, i) => [cuts[i], c - 1])
}
/** Schritte aus Paaren: main[i] Zeile des Blatts, dazu je Abschnitt ihre Zeile dort. Von unten nach oben, zusammenhängende in einem */
function build(op: Del, main: number[], bands: Band[], more: (i: number[]) => Partial<Del>): Del[] {
  const out: Del[] = []
  let to = main.length, now = bands
  while (to > 0) {
    let a = to - 1; while (a > 0 && main[a - 1] === main[a] - 1) a--
    const at = main[a], idx = Array.from({ length: to - a }, (_, i) => a + i), b: Band[] = []
    for (const [c1, c2, rows] of now) { const l = rows.slice(a, to), y = b[b.length - 1]; if (l.every((v, i) => v === at + i)) continue; if (y && y[1] === c1 - 1 && y[2].every((v, i) => v === l[i])) y[1] = c2; else b.push([c1, c2, l]) }
    const { b: _, ...rest } = op
    out.push({ ...rest, at, n: to - a, ...(b.length ? { b } : {}), ...more(idx) })
    if (a > 0) now = now.map(([c1, c2, rows]): Band => { const gone = up(rows.slice(a, to)); return [c1, c2, rows.slice(0, a).map(r => rowAfter(gone, r)!)] })
    to = a
  }
  return out
}
/** Löschen nach dem Sortieren eines anderen */
export function delAfterSort(op: Del, done: Sort): Del {
  if (op.at >= done.r + done.from.length && !op.b || op.at + op.n <= done.r && !op.b) return op
  const inv = inverse(done.from), bands = parts(op, { b: [[done.c1, done.c2, []]] }).map(([a, z]): Band => [a, z, a < done.c1 || a > done.c2 ? rowsIn(op, a) : rowsIn(op, a).map(r => sortedRow(done, inv, r, a))])
  return build(op, plain(op), bands, () => ({}))[0]
}
/** Löschen, nachdem ein anderer Zeilen gelöscht hat. keep: die Nummern der übrigen Zeilen von op. Was einer schon gelöscht hat, löscht der andere nicht noch einmal */
export function delAfterDel(op: Del, done: Del, more: (keep: number[]) => Partial<Del>): Del[] {
  const l = parts(op, done).map(([a, z]) => ({ a, z, mine: rowsIn(op, a), gone: up(rowsIn(done, a)) })), main = plain(op), theirs = plain(done), hit = (i: number) => rowAfter(theirs, main[i]) === null || l.some(p => rowAfter(p.gone, p.mine[i]) === null)
  const keep = main.map((_, i) => i).filter(i => !hit(i))
  return build(op, keep.map(i => rowAfter(theirs, main[i])!), l.map((p): Band => [p.a, p.z, keep.map(i => rowAfter(p.gone, p.mine[i])!)]), idx => more(idx.map(i => keep[i])))
}
/** Stellen beider Schritte, die dieselbe Zeile oder Spalte löschen */
export function absorbed(op: Del, done: Del): [number, number][] {
  const theirs = plain(done), l = op.b || done.b ? parts(op, done).map(([a]) => ({ mine: rowsIn(op, a), gone: new Map(rowsIn(done, a).map((r, j) => [r, j])) })) : []
  return plain(op).flatMap((r, i): [number, number][] => { const j = rowAfter(theirs, r) === null ? r - done.at : l.map(p => p.gone.get(p.mine[i])).find(x => x !== undefined); return j === undefined ? [] : [[i, j]] })
}
/** Löschen, nachdem ein anderer Zeilen eingefügt hat */
export function delAfterIns(op: Del, done: Del, more: (keep: number[]) => Partial<Del>): Del[] {
  const to = (r: number) => r < done.at ? r : r + done.n
  return build(op, plain(op).map(to), (op.b ?? []).map(([a, z, rows]): Band => [a, z, rows.map(to)]), more)
}
/** Ein Sortieren, nachdem ein anderer Zeilen gelöscht hat, die in dessen Spalten nicht überall dieselben sind; null: Es passt nicht mehr dazu */
export function sortAfterDel(op: Sort, done: Del): Sort | null {
  const l = parts(op as { b?: Band[] }, done).filter(([a, z]) => a <= op.c2 && z >= op.c1).map(([a]) => up(rowsIn(done, a)))
  if (l.some(x => x.some((r, i) => r !== l[0][i]))) return null
  const from = op.from.flatMap(x => rowAfter(l[0], op.r + x) ?? [])
  if (!from.length) return null
  // Zeilen darüber rücken den Bereich nach oben
  const r = op.r - l[0].filter(v => v < op.r).length
  return { ...op, r, from: from.map(x => x - r) }
}
