// Suchen und Ersetzen über die Blätter einer Tabelle, ohne Oberfläche (tests/officeSearch.test.ts).
import { type Lang, parseKey, toLocal } from './formula.ts'
import { typeOps } from './grid.ts'
import { editCell, type Op, type Sheet, show, type Table, type Values } from './table.ts'

/** exact: Groß- und Kleinschreibung; whole: ganzer Zellinhalt; formulas: in Formeln statt in Ergebnissen; all: alle Blätter */
export interface Search { text: string; exact?: boolean; whole?: boolean; formulas?: boolean; all?: boolean }
export interface Hit { s: string; key: string; row: number; col: number }

const source = (s: Sheet, k: string, lang: Lang) => { const c = s.cells[k]; return c?.f !== undefined ? '=' + toLocal(c.f, lang) : editCell(c, lang) }
const pattern = (q: Search) => { const x = q.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp(q.whole ? `^${x}$` : x, q.exact ? 'gu' : 'giu') }

/** Treffer in Leserichtung, das gezeigte Blatt zuerst. Ausgefilterte Zeilen (hidden) zählen nicht mit. */
export function findAll(t: Table, values: Values, sheet: string, q: Search, lang: Lang, hidden: Record<string, Set<number> | undefined> = {}): Hit[] {
  if (!q.text) return []
  const rx = pattern(q), start = Math.max(0, t.sheets.findIndex(s => s.id === sheet)), out: Hit[] = []
  for (const s of q.all ? [...t.sheets.slice(start), ...t.sheets.slice(0, start)] : [t.sheets[start]]) {
    const hits: Hit[] = []
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.v === undefined && c.f === undefined) continue
      const text = q.formulas && c.f !== undefined
        ? source(s, k, lang) : show(values[s.id]?.get(k), c.s?.nf, lang)
      rx.lastIndex = 0
      if (!rx.test(text)) continue
      const p = parseKey(k)
      if (!hidden[s.id]?.has(p.row)) hits.push({ s: s.id, key: k, ...p })
    }
    out.push(...hits.sort((a, b) => a.row - b.row || a.col - b.col))
  }
  return out
}
/** Ersetzen in den genannten Treffern. Geändert wird der eingegebene Inhalt; Formeln nur mit formulas. n: geänderte Zellen */
export function replaceOps(t: Table, hits: Hit[], q: Search, by: string, lang: Lang): { ops: Op[]; n: number } {
  const rx = pattern(q), bySheet = new Map<string, Record<string, string>>()
  let n = 0
  for (const h of hits) {
    const s = t.sheets.find(x => x.id === h.s), c = s?.cells[h.key]
    if (!s || !c || c.f !== undefined && !q.formulas) continue
    const old = source(s, h.key, lang), text = old.replace(rx, () => by)
    if (text === old) continue
    const m = bySheet.get(h.s) ?? {}; m[h.key] = text; bySheet.set(h.s, m); n++
  }
  return { n, ops: [...bySheet].flatMap(([id, cells]) => typeOps(t.sheets.find(s => s.id === id)!, cells, lang, t)) }
}
