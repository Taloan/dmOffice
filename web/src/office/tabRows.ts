// [feature:tableformat]
// Filter der Tabellenbereiche: Jeder hat seinen eigenen (Name.fb, Name.col[i].h); der Filter des Blatts gilt für Listen ohne Tabelle.
import { type Box, keyOf, type Value } from './formula.ts'
import { type Name, tabBox } from './names.ts'
import { filterKey, isTotal } from './rows.ts'
import type { Sheet, Table } from './table.ts'
import { tableFormat } from './tabMode.ts'

type Vals = Map<string, Value>
/** Ein Tabellenbereich an seiner heutigen Stelle samt Angefügtem. box mit Überschriften und Summenzeile, r1 bis r2 nur die Daten */
export interface TabSpot { name: string; n: Name; sheet: Sheet; box: Box; /** Zeile der Überschriften, −1: ohne */ head: number; /** Zeile der Summen, −1: ohne */ total: number; r1: number; r2: number }
export function spotOf(t: Table, name: string): TabSpot | null {
  const n = t.names?.[name], a = n?.cols ? tabBox(t, name, isTotal) : null
  if (!n || !a) return null
  const { b } = a, head = n.head === false ? -1 : b.r1, total = n.total && b.r2 > b.r1 ? b.r2 : -1
  return { name, n, sheet: a.sheet, box: b, head, total, r1: b.r1 + (head < 0 ? 0 : 1), r2: b.r2 - (total < 0 ? 0 : 1) }
}
export const spotsOf = (t: Table, sheet?: string): TabSpot[] => Object.keys(t.names ?? {}).flatMap(k => { const x = t.names![k].cols ? spotOf(t, k) : null; return x && (sheet === undefined || x.sheet.id === sheet) ? [x] : [] })
export const spotAt = (list: TabSpot[], row: number, col: number): TabSpot | null => list.find(x => row >= x.box.r1 && row <= x.box.r2 && col >= x.box.c1 && col <= x.box.c2) ?? null

const rulesOf = (n: Name) => Object.entries(n.col ?? {}).flatMap(([k, c]) => c.h ? [[Number(k), new Set(c.h)] as const] : [])
/** Ist irgendwo etwas ausgefiltert? */
export const filtering = (t: Table): boolean => t.sheets.some(s => s.filter?.hide) || Object.values(t.names ?? {}).some(n => n.col && rulesOf(n).length > 0)
/** Zeilen eines Blatts, die seine Tabellenbereiche ausfiltern */
export function filterRows(t: Table, s: Sheet, vals: Vals): Set<number> {
  const out = new Set<number>()
  for (const [k, n] of Object.entries(t.names ?? {})) {
    const rules = n.cols && n.fb ? rulesOf(n) : [], x = rules.length ? spotOf(t, k) : null
    if (!x || x.sheet !== s) continue
    for (let r = x.r1; r <= x.r2; r++) if (rules.some(([i, h]) => h.has(filterKey(vals.get(keyOf(r, x.box.c1 + i)))))) out.add(r)
  }
  return out
}
/** Beim Lesen: Ein Filter des Blatts auf der Überschriftenzeile einer Tabelle gehört ab jetzt ihr. Überall gleich, damit gemeinsames Bearbeiten beim selben Stand beginnt */
export function moveFilter(t: Table): void {
  if (!tableFormat()) return
  for (const s of t.sheets) {
    const f = s.filter, x = f && spotsOf(t, s.id).find(y => y.head === f.r && f.c1 >= y.box.c1 && f.c2 <= y.box.c2)
    if (!f || !x) continue
    const n: Name = { ...x.n, fb: true }, off = f.c1 - x.box.c1
    for (const [c, h] of Object.entries(f.hide ?? {})) { const i = Number(c) - x.box.c1; if (i >= off && i < n.cols!.length && h.length) n.col = { ...n.col, [i]: { ...n.col?.[i], h } } }
    t.names = { ...t.names, [x.name]: n }
    delete s.filter
  }
}
// [/feature:tableformat]
