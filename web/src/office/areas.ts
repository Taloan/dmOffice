// Bereiche, für die Eingaberegeln und bedingte Formatierungen gelten: vereinigen, ausschneiden, mit Zeilen und Spalten mitwandern.
import { keyOf, parseKey } from './formula.ts'
import { shiftSpan } from './layout.ts'

/** Erste Zeile, erste Spalte, letzte Zeile, letzte Spalte */
export type Area = [number, number, number, number]
export const MAX_AREAS = 5000

const whole = (n: unknown, max: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < max
export const readAreas = (x: unknown, rows: number, cols: number): Area[] | null => Array.isArray(x) && x.length <= MAX_AREAS
  && x.every(a => Array.isArray(a) && a.length === 4 && whole(a[0], rows) && whole(a[1], cols) && whole(a[2], rows) && whole(a[3], cols) && a[0] <= a[2] && a[1] <= a[3]) ? x.map(a => [...a] as Area) : null

export const within = (on: Area[], r: number, c: number) => on.some(a => r >= a[0] && r <= a[2] && c >= a[1] && c <= a[3])
export const meets = (a: Area, b: Area) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
export const common = (a: Area, b: Area): Area | null => meets(a, b) ? [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])] : null
export const commonAreas = (on: Area[], by: Area[]): Area[] => on.flatMap(a => by.flatMap((b): Area[] => { const m = common(a, b); return m ? [m] : [] }))
/** on ohne das, was by überdeckt; unverändert dieselbe Liste */
export function cutAreas(on: Area[], by: Area[]): Area[] {
  let out = on
  for (const b of by) if (out.some(a => meets(a, b))) out = out.flatMap(a => {
    const m = common(a, b)
    if (!m) return [a]
    const parts: Area[] = [[a[0], a[1], m[0] - 1, a[3]], [m[2] + 1, a[1], a[2], a[3]], [m[0], a[1], m[2], m[1] - 1], [m[0], m[3] + 1, m[2], a[3]]]
    return parts.filter(p => p[0] <= p[2] && p[1] <= p[3])
  })
  return out
}
/** Aneinandergrenzende Bereiche zusammenfassen; keiner überschneidet sich mit einem anderen */
export function joinAreas(list: Area[]): Area[] {
  let out: Area[] = []
  for (const a of list) out.push(...cutAreas([a], out))
  for (const [x, y, lo, hi] of [[1, 3, 0, 2], [0, 2, 1, 3]] as const) {
    const next: Area[] = []
    for (const a of out.sort((p, q) => p[x] - q[x] || p[y] - q[y] || p[lo] - q[lo])) {
      const b = next[next.length - 1]
      if (b && b[x] === a[x] && b[y] === a[y] && b[hi] + 1 === a[lo]) b[hi] = a[hi]; else next.push([...a])
    }
    out = next
  }
  return out
}
export function shiftAreas(on: Area[], axis: 'row' | 'col', at: number, n: number, max: number): Area[] {
  const i = axis === 'row' ? 0 : 1
  return on.flatMap(a => {
    const s = shiftSpan(a[i], a[i + 2], at, n)
    if (!s || s[0] >= max) return []
    const out: Area = [...a]; out[i] = s[0]; out[i + 2] = Math.min(max - 1, s[1])
    return [out]
  })
}
/** Einzelne Zellen zu Bereichen: erst zu Spaltenstücken, dann nebeneinander */
export const areasOf = (cells: { row: number; col: number }[]): Area[] => {
  const runs: Area[] = []
  for (const p of [...cells].sort((a, b) => a.col - b.col || a.row - b.row)) { const l = runs[runs.length - 1]; if (l && l[1] === p.col && l[2] + 1 === p.row) l[2]++; else runs.push([p.row, p.col, p.row, p.col]) }
  const out: Area[] = []
  for (const a of runs.sort((p, q) => p[0] - q[0] || p[2] - q[2] || p[1] - q[1])) { const b = out[out.length - 1]; if (b && b[0] === a[0] && b[2] === a[2] && b[3] + 1 === a[1]) b[3] = a[3]; else out.push(a) }
  return out
}
/** Ecke oben links um alle Bereiche: Darauf beziehen sich in Excel die Formeln einer Regel */
export const cornerOf = (on: Area[]) => ({ row: on.reduce((m, a) => Math.min(m, a[0]), Infinity), col: on.reduce((m, a) => Math.min(m, a[1]), Infinity) })

/** „A1:B5 D7“; rows und cols: Größe des Blatts in der Schreibweise, in der es steht (Excel hat mehr Zeilen und Spalten) */
export function parseAreas(text: string, rows: number, cols: number): Area[] | null {
  const out: Area[] = []
  for (const x of text.trim().toUpperCase().split(/[\s;,]+/)) {
    const cell = /^\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/.exec(x), col = /^\$?([A-Z]{1,3}):\$?([A-Z]{1,3})$/.exec(x), row = /^\$?(\d{1,7}):\$?(\d{1,7})$/.exec(x)
    const [a, b] = cell ? [parseKey(cell[1] + cell[2]), parseKey(cell[3] ? cell[3] + cell[4] : cell[1] + cell[2])] : col ? [parseKey(col[1] + 1), { ...parseKey(col[2] + 1), row: rows - 1 }] : row ? [{ row: Number(row[1]) - 1, col: 0 }, { row: Number(row[2]) - 1, col: cols - 1 }] : []
    if (!a || !b) return null
    const r: Area = [Math.min(a.row, b.row), Math.min(a.col, b.col), Math.min(rows - 1, Math.max(a.row, b.row)), Math.min(cols - 1, Math.max(a.col, b.col))]
    if (r[0] < 0 || r[0] >= rows || r[1] >= cols) continue
    out.push(r)
  }
  return out
}
export const areaName = (a: Area, rows: number): string => a[0] === 0 && a[2] >= rows - 1 ? `${keyOf(0, a[1]).slice(0, -1)}:${keyOf(0, a[3]).slice(0, -1)}` : a[0] === a[2] && a[1] === a[3] ? keyOf(a[0], a[1]) : `${keyOf(a[0], a[1])}:${keyOf(a[2], a[3])}`
