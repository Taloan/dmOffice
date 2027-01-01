// Definierte Namen und Tabellenbereiche aus Excel: „MwSt“, „Kunden[Ort]“. Sie gelten für die ganze Tabelle (Begründung: docs/dmtable-excel.md).
// Das Ende eines Tabellenbereichs ist kein fester Wert: Darunter Angefügtes gehört dazu, eine Summenzeile nicht.
import { boxOf, type Box, keyOf, moveFormula, type Parsed, parse, type Ref, renameInFormula, shiftFormula, type TabRef, writeRef } from './formula.ts'
import { shiftIndex } from './layout.ts'
import type { Sheet, Table } from './table.ts'
import { readTableStyle, type TableStyle } from './runs.ts' // [feature:xlsxkeep]
import { tableFormat } from './tabMode.ts' // [feature:tableformat]
import { mapName, readTabCols, shiftTab, type TabCol } from './tabSteps.ts' // [feature:tableformat]

/** f: Bezug (immer mit Blatt), fester Wert oder Formel. cols macht daraus einen Tabellenbereich: die Überschriften, wie Formeln sie nennen.
 * head false: ohne Überschriften; total: letzte Zeile sind Ergebnisse; fix: wächst nicht, weil schon in Excel direkt darunter etwas stand */
// [feature:xlsxkeep]
export interface Name { f: string; cols?: string[]; head?: boolean; total?: boolean; fix?: boolean; /** Stil des Tabellenbereichs aus Excel */ ts?: TableStyle }
// [feature:xlsxkeep:else]
// export interface Name { f: string; cols?: string[]; head?: boolean; total?: boolean; fix?: boolean }
// [/feature:xlsxkeep]
// [feature:xlsxkeep]
/** lo: Blatt (Id), auf dem der Name in der Excel-Datei gilt, nm wie er dort heißt; cm Kommentar, hi ausgeblendet */
export interface Name { lo?: string; nm?: string; cm?: string; hi?: true }
// [/feature:xlsxkeep]
// [feature:tableformat]
/** fb: Filterknöpfe auf der Überschriftenzeile; col: Angaben je Spalte, Schlüssel = Abstand von der ersten (tabSteps.ts) */
export interface Name { fb?: true; col?: Record<string, TabCol> }
// [/feature:tableformat]
export type Names = Record<string, Name>

const low = (s: string) => s.toLowerCase()
const cache = new Map<string, Parsed | null>()
/** Formel zerlegen und merken; null: nicht lesbar */
export function parsed(f: string): Parsed | null {
  let p = cache.get(f)
  if (p === undefined) { try { p = parse(f) } catch { p = null } if (cache.size > 20000) cache.clear(); cache.set(f, p) }
  return p
}
export const findName = (names: Names | undefined, s: string): string | undefined => names && (Object.hasOwn(names, s) ? s : Object.keys(names).find(k => low(k) === low(s)))
/** Wie in Excel: Buchstabe, _ oder \ am Anfang, kein Bezug, höchstens 255 Zeichen */
export const validName = (s: string) => /^[\p{L}_\\][\p{L}\p{N}_.\\?]{0,254}$/u.test(s) && !/^(?:[A-Z]{1,3}\d{1,7}|[RCZS]|R\d*C\d*|Z\d*S\d*|TRUE|FALSE|WAHR|FALSCH)$/i.test(s)
/** Der Bezug eines Namens, wenn er nur aus einem besteht */
export const refOf = (n: Name): Ref | null => { const x = parsed(n.f)?.node; return x?.t === 'ref' ? x.r : null }

const filled = (s: Sheet, r: number, c: number) => { const x = s.cells[keyOf(r, c)]; return !!x && (x.f !== undefined || x.v !== undefined && x.v !== '') }
const wholeColumn = (f: string | undefined, tab: string) => !!f && f.includes('[') && !!parsed(f)?.names.some(n => low(n) === low(tab)) && !/\[\s*(?:@|\[?#This Row)/i.test(f)
/** Lage eines Tabellenbereichs samt Überschriften und Angefügtem. end: Summenzeile an der Stelle row erkennen (rows.ts) */
export function tabBox(t: Table, name: string, isTotal: (s: Sheet, row: number, c1: number, c2: number) => boolean): { sheet: Sheet; b: Box } | null {
  const n = t.names?.[name], r = n && refOf(n), sheet = r && t.sheets.find(s => low(s.name) === low(r.sheet ?? ''))
  if (!n?.cols || !r || !sheet || r.a.row == null) return null
  const b = boxOf(r, 0)
  // [feature:tableformat]
  let others: Box[] | undefined
  const near = () => others ??= tableFormat() ? Object.entries(t.names!).flatMap(([k, y]) => { const p = k !== name && y.cols ? refOf(y) : null; return p && p.a.row != null && low(p.sheet ?? '') === low(sheet.name) ? [boxOf(p, 0)] : [] }) : []
  // [/feature:tableformat]
  if (!n.fix && !n.total) for (;;) {
    const row = b.r2 + 1
    let any = false, sum = false, on = false
    for (let c = b.c1; c <= b.c2; c++) if (filled(sheet, row, c)) {
      any = true
      const f = sheet.cells[keyOf(row, c)].f, above = f === undefined ? undefined : sheet.cells[keyOf(row - 1, c)]?.f
      // Geht eine Formel genauso weiter wie in der Zeile darüber, ist es eine Zeile wie jede andere
      if (above !== undefined && (above === f || moveFormula(above, 1, 0) === f)) on = true
      // Eine Formel über die ganze Spalte ist sonst die Summe darunter
      else if (wholeColumn(f, name)) sum = true
    }
    if (any && near().some(o => o.r1 <= row && o.r2 >= row && o.c1 <= b.c2 && o.c2 >= b.c1)) break // [feature:tableformat]
    if (!any || !on && (sum || isTotal(sheet, row, b.c1, b.c2))) break
    b.r2 = row
  }
  return { sheet, b }
}
/** Zellen eines strukturierten Verweises. Fehler: #REF! gibt es nicht, #VALUE! die eigene Zeile gehört nicht dazu */
export function tabArea(t: Table, x: TabRef, box: (name: string) => ReturnType<typeof tabBox>, own: { sheet: Sheet; row: number; col: number } | null): { sheet: string; box: Box } | string {
  let name = x.tab ? findName(t.names, x.tab) : undefined
  if (!x.tab && own) name = Object.keys(t.names ?? {}).find(k => { const a = t.names![k].cols && box(k); return a && a.sheet === own.sheet && own.row >= a.b.r1 && own.row <= a.b.r2 && own.col >= a.b.c1 && own.col <= a.b.c2 })
  const n = name !== undefined ? t.names![name] : undefined, a = name !== undefined && n?.cols ? box(name) : null
  if (!n?.cols || !a) return '#REF!'
  const { sheet, b } = a, head = n.head !== false, d1 = b.r1 + (head ? 1 : 0), d2 = Math.max(d1, b.r2 - (n.total ? 1 : 0))
  const column = (s: string): number => {
    const i = n.cols!.findIndex(c => low(c) === low(s))
    if (i >= 0) return i
    // Inzwischen umbenannte Überschrift
    if (head) for (let c = b.c1; c <= b.c2; c++) if (low(String(sheet.cells[keyOf(b.r1, c)]?.v ?? '')) === low(s)) return c - b.c1
    // [feature:tableformat]
    for (const [k, c] of Object.entries(n.col ?? {})) if (c.was !== undefined && low(c.was) === low(s)) return Number(k)
    // [/feature:tableformat]
    return -1
  }
  let c1 = b.c1, c2 = b.c2
  if (x.from != null) { const i = column(x.from), k = x.to == null ? i : column(x.to); if (i < 0 || k < 0) return '#REF!'; c1 = b.c1 + Math.min(i, k); c2 = Math.min(b.c2, b.c1 + Math.max(i, k)); if (c1 > b.c2) return '#REF!' }
  let r1 = Infinity, r2 = -1
  const add = (x1: number, x2: number) => { r1 = Math.min(r1, x1); r2 = Math.max(r2, x2) }
  for (const p of x.parts.length ? x.parts : ['data']) {
    if (p === 'data') add(d1, d2)
    else if (p === 'all') add(b.r1, b.r2)
    else if (p === 'headers') { if (!head) return '#REF!'; add(b.r1, b.r1) }
    else if (p === 'totals') { if (!n.total) return '#REF!'; add(b.r2, b.r2) }
    else if (p === 'this row') { if (!own || own.row < d1 || own.row > d2) return '#VALUE!'; add(own.row, own.row) }
    else return '#REF!'
  }
  return { sheet: sheet.name, box: { r1, r2, c1, c2 } }
}

/** Zellen, für die ein Name steht, mit dem inzwischen Angefügten; null: fester Wert oder Formel */
export function placeOf(t: Table, name: string, isTotal: Parameters<typeof tabBox>[2]): { sheet: string; box: Box } | null {
  const n = t.names![name], x = parsed(n.f)?.node
  if (n.cols) { const a = tabBox(t, name, isTotal); return a && { sheet: a.sheet.name, box: a.b } }
  if (x?.t === 'ref') return { sheet: x.r.sheet ?? '', box: boxOf(x.r, 99999) }
  const a = x?.t === 'tab' ? tabArea(t, x.x, k => tabBox(t, k, isTotal), null) : null
  return a && typeof a !== 'string' ? a : null
}

// ---------------- Mitführen ----------------

const each = (names: Names, fn: (n: Name) => Name): Names => { let same = true; const out = Object.fromEntries(Object.entries(names).map(([k, n]) => { const x = fn(n); if (x !== n) same = false; return [k, x] })); return same ? names : out }
/** Zeilen oder Spalten eingefügt (n > 0) oder gelöscht: Bezüge und Spaltennamen anpassen */
// [feature:tableformat]
export function shiftName(x: Name, sheet: string, axis: 'row' | 'col', at: number, n: number): Name { const y = shiftOne(x, sheet, axis, at, n); return x.col ? shiftTab(x, y, sheet, axis, at, n) : y }
function shiftOne(x: Name, sheet: string, axis: 'row' | 'col', at: number, n: number): Name {
// [feature:tableformat:else]
// export function shiftName(x: Name, sheet: string, axis: 'row' | 'col', at: number, n: number): Name {
// [/feature:tableformat]
  const f = shiftFormula(x.f, sheet, false, axis, at, n), r = x.cols && axis === 'col' ? refOf(x) : null
  if (!r || r.sheet == null || low(r.sheet) !== low(sheet)) return f === x.f ? x : { ...x, f }
  const c1 = Math.min(r.a.col, (r.b ?? r.a).col), cols = [...x.cols!]
  if (n < 0) { const left = cols.filter((_, i) => shiftIndex(c1 + i, at, n) != null); return left.length === cols.length && f === x.f ? x : { ...x, f, cols: left } }
  if (at > c1 && at < c1 + cols.length) cols.splice(at - c1, 0, ...Array.from({ length: n }, () => '')); else if (f === x.f) return x
  return { ...x, f, cols }
}
export const shiftNames = (names: Names, sheet: string, axis: 'row' | 'col', at: number, n: number): Names => each(names, x => shiftName(x, sheet, axis, at, n))
// [feature:tableformat]
export const renameName = (x: Name, from: string, to: string): Name => mapName(x, f => renameInFormula(f, from, to))
// [feature:tableformat:else]
// export const renameName = (x: Name, from: string, to: string): Name => { const f = renameInFormula(x.f, from, to); return f === x.f ? x : { ...x, f } }
// [/feature:tableformat]
export const renameNames = (names: Names, from: string, to: string): Names => each(names, x => renameName(x, from, to))
/** Nur bekannte, gültige Angaben */
export function readName(x: unknown): Name | undefined {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o || typeof o.f !== 'string') return undefined
  const n: Name = { f: o.f }
  if (Array.isArray(o.cols) && o.cols.length <= 16384 && o.cols.every(c => typeof c === 'string')) n.cols = o.cols as string[]
  if (o.head === false) n.head = false
  if (o.total === true) n.total = true
  if (o.fix === true) n.fix = true
  // [feature:xlsxkeep]
  if (typeof o.lo === 'string' && o.lo && o.lo.length <= 40) { n.lo = o.lo; if (typeof o.nm === 'string' && validName(o.nm)) n.nm = o.nm }
  if (typeof o.cm === 'string' && o.cm && o.cm.length <= 255) n.cm = o.cm
  if (o.hi === true) n.hi = true
  if (n.cols && 'ts' in o) { const ts = readTableStyle(o.ts); if (ts) n.ts = ts }
  // [/feature:xlsxkeep]
  // [feature:tableformat]
  readTabCols(n, o)
  // [/feature:tableformat]
  return n
}
export function readNames(x: unknown): Names | undefined {
  if (typeof x !== 'object' || !x || Array.isArray(x)) return undefined
  const out = Object.fromEntries(Object.entries(x).flatMap(([k, v]) => { const n = k && k.length <= 255 && !k.startsWith('__') ? readName(v) : undefined; return n ? [[k, n]] : [] }))
  return Object.keys(out).length ? out : undefined
}
export { writeRef }
