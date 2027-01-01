// Auswahl und offene Eingabe mitführen, wenn Zeilen oder Spalten dazukommen, entfallen oder umsortiert werden (eigene oder fremde Schritte).
import type { Pos, Selection } from './grid.ts'
import { inverse, shiftSpan, sortedRow } from './layout.ts'
import { MAX_COLS, MAX_ROWS, type Op } from './table.ts'

const lim = (p: Pos): Pos => ({ row: Math.min(p.row, MAX_ROWS - 1), col: Math.min(p.col, MAX_COLS - 1) })
/** Neue Stelle der Zelle; null: gelöscht */
export function movedPos(p: Pos, op: Op, sheet: string): Pos | null {
  if (!('s' in op) || op.s !== sheet) return p
  if (op.t === 'sort') return { ...p, row: sortedRow(op, inverse(op.from), p.row, p.col) }
  if (op.t !== 'ins' && op.t !== 'del') return p
  const x = shiftSpan(p[op.axis], p[op.axis], op.at, op.t === 'ins' ? op.n : -op.n)
  return x && lim({ ...p, [op.axis]: x[0] })
}
/** Bereiche behalten ihren Inhalt; nach dem Sortieren folgt nur eine einzelne Zelle. Ganz gelöscht: die Zelle an derselben Stelle */
export function movedSel(s: Selection, op: Op, sheet: string): Selection {
  if (!('s' in op) || op.s !== sheet || s.whole === 'all') return s
  const single = s.a.row === s.f.row && s.a.col === s.f.col && !s.whole
  if (op.t === 'sort') { if (!single) return s; const p = movedPos(s.a, op, sheet)!; return { ...s, a: p, f: p } }
  if (op.t !== 'ins' && op.t !== 'del' || s.whole && s.whole !== op.axis) return s
  const k = op.axis, lo = Math.min(s.a[k], s.f[k]), hi = Math.max(s.a[k], s.f[k]), x = shiftSpan(lo, hi, op.at, op.t === 'ins' ? op.n : -op.n), up = s.a[k] <= s.f[k]
  const [a, f] = x ? up ? x : [x[1], x[0]] : [op.at, op.at]
  return { ...s, a: lim({ ...s.a, [k]: a }), f: lim({ ...s.f, [k]: f }) }
}
