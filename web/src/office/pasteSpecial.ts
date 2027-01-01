// „Inhalte einfügen“: nur Text, nur Werte, nur Formate, Zeilen und Spalten getauscht. Hier entsteht aus dem Kopierten, was danach den gewöhnlichen Weg des
// Einfügens geht (TableGrid.tsx); so gelten Summenzeilen, Blattschutz und Rückgängig wie sonst.
import type { Check } from './checks.ts'
import { mapChecks } from './checks.ts'
import { type Look, clipOf } from './clipLook.ts'
import { compute, spillOwner } from './compute.ts'
import { type Cond, mapCond } from './conds.ts'
import { type Box, isError, keyOf, type Lang, parseKey, refSpans, type Value } from './formula.ts'
import { type Clip, paintOps, parseTsv, toTsv } from './grid.ts'
import type { HtmlTable } from './htmlTable.ts'
import { isCovered, mergesOf, unmergeOps } from './merge.ts'
import { type Cell, type Op, type Sheet, type Style, type Table, type Values } from './table.ts'
import { errorStyle, fixedError } from './table.ts' // [feature:xlsxkeep]

export type PasteKind = 'all' | 'text' | 'values' | 'formats'
/** swap: Zeilen und Spalten tauschen */
export interface PasteWish { kind: PasteKind; swap: boolean }
export interface Copied { clip: Clip | null; /** gewöhnliche Tabelle aus fremdem HTML */ table: HtmlTable | null; text: string }

export const turnRows = <T, U>(rows: T[][], none: U): (T | U)[][] => Array.from({ length: Math.max(1, ...rows.map(r => r.length)) }, (_, c) => rows.map(r => r[c] ?? none))
const turnBox = (b: Box): Box => ({ r1: b.c1, c1: b.r1, r2: b.c2, c2: b.r2 })
const turnKeys = <T>(x: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(x).map(([k, v]) => { const p = parseKey(k); return [keyOf(p.col, p.row), v] }))
const SIDES: Record<string, string> = { bt: 'bl', bl: 'bt', bb: 'br', br: 'bb', btc: 'blc', blc: 'btc', bbc: 'brc', brc: 'bbc' }
/** Rahmen gehen mit: oben wird links, unten wird rechts */
export const turnStyle = (s: Style): Style => Object.fromEntries(Object.entries(s).map(([k, v]) => [SIDES[k] ?? k, v])) as Style

/** Werte des Kopierten: vom Kopieren gemerkt oder, aus einem anderen Fenster, hier gerechnet. Formeln, die den Bereich verlassen, sind dort schon Werte */
function valuesIn(clip: Clip): (Value | null)[][] {
  if (clip.vals) return clip.vals
  const cells = Object.fromEntries(clip.cells.flatMap((r, i) => r.flatMap((c, j) => c ? [[keyOf(i, j), c] as [string, Cell]] : [])))
  const v = compute({ format: 'dmtable', version: 1, sheets: [{ id: 'kopie', name: 'Kopie', cells }] } as Table).kopie
  return clip.cells.map((r, i) => r.map((_, j) => v?.get(keyOf(i, j)) ?? null))
}
const fixed = (v: Value | null): Cell => v === null || v === undefined ? {} : isError(v) ? { v: v.err
  , s: errorStyle() // [feature:xlsxkeep]
} : { v } as Cell
/** Nur, was in den Zellen steht: Formeln werden zu ihrem Ergebnis; das Zahlenformat bleibt dabei, damit ein Datum lesbar ist */
export function valuesOnly(clip: Clip): Clip {
  const vals = valuesIn(clip)
  const cells = clip.cells.map((r, i) => r.map((c, j): Cell | null => {
    const x: Cell = c?.f === undefined && c?.v !== undefined
      && !fixedError(c) // [feature:xlsxkeep]
      ? { v: c.v } : fixed(vals[i]?.[j] ?? null), nf = c?.s?.nf, s = { ...(nf ? { nf } : {}), ...x.s }
    return x.v === undefined ? null : { v: x.v, ...(Object.keys(s).length ? { s } : {}) }
  }))
  return { text: clip.text, sheet: '', box: clip.box, cells }
}
/** Was beim Kopieren über die Werte zu merken ist: die Werte selbst und wo eine Formel mehrere Zellen füllt */
export function valuesAt(values: Values, sheet: string, keys: string[][], of: (k: string) => Value | null | undefined): Pick<Clip, 'vals' | 'spills'> {
  const spills = [...new Set(keys.flat().flatMap(k => spillOwner(values, sheet, k) ?? []))]
  return { vals: keys.map(r => r.map(k => of(k) ?? null)), ...(spills.length ? { spills } : {}) }
}

/** Zeilen und Spalten tauschen. box und rows bleiben die der Quelle: An ihnen misst pasteOps, wohin die Bezüge der Formeln wandern */
export function turnClip(clip: Clip): Clip {
  // Eine Formel, die mehrere Zellen füllt, füllte sie getauscht in die alte Richtung: Dort kommen die Werte an
  const from = new Set(clip.spills), all = clip.vals ?? [], row = (i: number) => clip.rows?.[i] ?? clip.box.r1 + i
  const cells = clip.cells.map((r, i) => r.map((c, j): Cell | null => {
    const v = all[i]?.[j] ?? null, filled = c?.f === undefined && c?.v === undefined && v !== null || from.has(keyOf(row(i), clip.box.c1 + j))
    const y = filled ? fixed(v) : {}, look = { ...c?.s, ...y.s }, x = filled ? { ...y, ...(Object.keys(look).length ? { s: look } : {}) } : c
    return x?.s ? { ...x, s: turnStyle(x.s) } : x
  }))
  return { sheet: clip.sheet, box: clip.box, ...(clip.rows ? { rows: clip.rows } : {}), turned: true, text: toTsv(turnRows(parseTsv(clip.text), '')), cells: turnRows(cells, null),
    ...(clip.merges ? { merges: clip.merges.map(turnBox) } : {}), ...(clip.comments ? { comments: turnKeys(clip.comments) } : {}) }
}
/** Tabelle ohne Aussehen: Text, Verbund und genaue Werte tauschen */
export const turnTable = (t: HtmlTable): HtmlTable => ({ text: toTsv(turnRows(parseTsv(t.text), '')), size: [t.size[1], t.size[0]], merges: t.merges.map(turnBox), ...(t.nums ? { nums: turnRows(t.nums, undefined) } : {}) })

/** Fremde Tabelle als kopierter Bereich, mit den genauen Werten neben der Anzeige */
function clipFrom(t: HtmlTable, at: { row: number; col: number }, lang: Lang, links: boolean): Clip {
  const none: (Look | null)[][] = [], c = clipOf(t.text, t.looks ?? none, t.merges, at, lang, links, t.owns)
  return t.nums ? { ...c, cells: c.cells.map((r, i) => r.map((x, j) => typeof x?.v === 'number' && t.nums![i]?.[j] !== undefined ? { ...x, v: t.nums![i][j]! } : x)) } : c
}
/** Aus dem Kopierten das Gewünschte machen; null: Das ist nicht dabei, 'big': mehr als max Zellen. at: Ecke, an der eingefügt wird */
export function wished(how: PasteWish, x: Copied, at: { row: number; col: number }, lang: Lang, links: boolean, max: number): Copied | null | 'big' {
  // Von einer zu großen Tabelle ist nur die Größe da, kein Inhalt
  if (!x.clip && x.table && x.table.size[0] * x.table.size[1] > max) return 'big'
  // Getauscht wird aus ungleich langen Zeilen ein volles Rechteck
  if (how.swap && !x.clip && !x.table) { const r = parseTsv(x.text); if (r.length * r.reduce((n, y) => Math.max(n, y.length), 0) > max) return 'big' }
  const { clip, table } = x, turn = (c: Clip) => how.swap ? turnClip(c) : c, only = (c: Clip): Copied => ({ clip: c, table: null, text: c.text })
  if (how.kind === 'text') { const text = clip?.text || table?.text || x.text; return text ? { clip: null, table: null, text: how.swap ? toTsv(turnRows(parseTsv(text), '')) : text } : null }
  if (how.kind === 'values') {
    // In einer Tabelle aus einem Text heraus rechnet jede mitgebrachte für sich
    const own = clip ?? (table ? clipFrom({ ...table, owns: table.owns?.map(o => ({ ...o, clip: valuesOnly(o.clip) })) }, at, lang, false) : null)
    if (own) return only(turn(clip ? valuesOnly(own) : valuesOnly(literal(own))))
    return x.text ? { clip: null, table: null, text: how.swap ? toTsv(turnRows(parseTsv(x.text), '')) : x.text } : null
  }
  const cells = clip ?? (table && (table.looks || table.owns) ? clipFrom(table, at, lang, links) : null)
  if (how.kind === 'formats') return cells?.cells.some(r => r.some(c => c?.s)) || clip ? only(turn(cells!)) : null
  if (!how.swap) return x
  if (cells) return only(turn(cells))
  if (table) return { clip: null, table: turnTable(table), text: '' }
  return x.text ? { clip: null, table: null, text: toTsv(turnRows(parseTsv(x.text), '')) } : null
}
/** Text einer fremden Tabelle, der wie eine Formel aussieht, bleibt Text: Gerechnet hat sie hier noch niemand */
const literal = (clip: Clip): Clip => { const rows = parseTsv(clip.text); return { ...clip, cells: clip.cells.map((r, i) => r.map((c, j) => c?.f === undefined ? c : { v: rows[i]?.[j] || '=' + c.f })) } }

/** Nur Inhalt: Aussehen und Verbund am Ziel bleiben. Ein Zahlenformat kommt nur dorthin, wo keines ist; läge ein Inhalt unter einem Verbund, wird dieser gelöst */
export function contentOnly(into: Sheet, box: Box, ops: Op[]): Op[] {
  const m = mergesOf(into), hidden = (k: string) => { const p = parseKey(k); return isCovered(m, p.row, p.col) }
  const lost = ops.some(o => o.t === 'val' && o.s === into.id && Object.entries(o.c).some(([k, x]) => x && hidden(k)))
  const out = ops.flatMap((o): Op[] => {
    if (o.t !== 'val' && o.t !== 'style') return []
    const c = Object.fromEntries(Object.entries(o.c).flatMap(([k, x]): [string, unknown][] => {
      if (!lost && hidden(k)) return []
      if (o.t === 'val') return [[k, x]]
      const nf = (x as Style | null)?.nf, add: Style = nf && !into.cells[k]?.s?.nf ? { nf } : {}
      if ((x as Style | null)?.px?.includes('e')) add.px = errorStyle(into.cells[k]?.s).px // [feature:xlsxkeep]
      return Object.keys(add).length ? [[k, add]] : []
    }))
    return Object.keys(c).length ? [{ ...o, c } as Op] : []
  })
  return lost ? [...unmergeOps(into, box), ...out] : out
}
/** Nur Aussehen: wie „Format übertragen“, Inhalt und Verbund bleiben */
export const formatsOnly = (into: Sheet, box: Box, clip: Clip): Op[] => paintOps(into, box, clip.cells.map(r => r.map(c => c?.s ?? null)))

/** Regeln, deren Formeln auf andere Zellen zeigen, stimmten getauscht nicht mehr: Sie bleiben zurück. left: Es gab welche */
export function rulesToTurn(s: Sheet, box: Box): { sheet: Sheet; left: boolean } {
  let left = false
  const moves = (f: string) => { try { return refSpans(f, 'en').some(({ ref: r }) => [r.a, r.b ?? r.a].some(e => !e.absCol || e.row !== null && !e.absRow)) } catch { return true } }
  const stays = (on: Check['on'], visit: (seen: (f: string) => string) => void) => {
    let bad = false
    visit(f => { bad ||= moves(f); return f })
    if (bad && on.some(([r1, c1, r2, c2]) => r1 <= box.r2 && r2 >= box.r1 && c1 <= box.c2 && c2 >= box.c1)) left = true
    return !bad
  }
  const checks = s.checks && Object.fromEntries(Object.entries(s.checks).filter(([id, x]) => stays(x.on, f => mapChecks({ [id]: x }, f))))
  const conds = s.conds && Object.fromEntries(Object.entries(s.conds).filter(([, x]) => stays((x as Cond).on, f => mapCond(x, f))))
  return { sheet: { ...s, ...(checks ? { checks } : {}), ...(conds ? { conds } : {}) }, left }
}
