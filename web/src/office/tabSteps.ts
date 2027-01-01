// [feature:tableformat]
// Tabellenbereiche ändern: Schritt tab (Lage, Schalter, Spalten) und ren (umbenennen, Formeln gehen mit). Beide lassen sich umkehren und an
// gleichzeitige Schritte anderer anpassen. Was der Anwender damit macht (anlegen, erweitern, Summenzeile …), steht in tabOps.ts.
import { type Box, boxOf, colName, keyOf, parseTab, quoteSheet, renameInFormula, rewrite, shiftFormula } from './formula.ts'
import { fixCell, shiftIndex } from './layout.ts'
import { mapChecks, mapRule } from './checks.ts'
import { mapConds, renameInCondOp } from './conds.ts'
import { findName, type Name, type Names, refOf, tabBox, validName } from './names.ts'
import { isTotal } from './rows.ts'
import { readTableStyle, type TableStyle } from './runs.ts'
import { type Cell, MAX_COLS, MAX_ROWS, type Op, readStyle, type Sheet, type Style, type Table } from './table.ts'
import { tabText } from './xlsx/formulas.ts'

/** Eine Spalte eines Tabellenbereichs. h ausgefilterte Werte (filterKey); k berechnete Spalte: neue Zeilen bekommen ihre Formel;
 * t Ergebniszelle, solange die Summenzeile aus ist; was: Name vor dem letzten Umbenennen, damit gleichzeitig getippte Formeln ihn noch finden */
export interface TabCol { h?: string[]; k?: true; t?: TotalCell; was?: string }
export interface TotalCell { f?: string; v?: string | number; s?: Style }
/** null: Angabe entfernen. r1 bis c2: neue Lage, jeder Rand für sich, damit eine Spalte rechts und eine Zeile unten gleichzeitig dazukommen können */
export interface TabPatch { r1?: number; c1?: number; r2?: number; c2?: number; head?: boolean; total?: true | null; fix?: true | null; fb?: true | null; ts?: TableStyle | null }
export interface TabColPatch { n?: string; h?: string[] | null; k?: true | null; t?: TotalCell | null; was?: string | null }
/** s Blatt des Bereichs, n sein Name; col: Spalte des Blatts (nicht des Bereichs) */
export interface TabStep { t: 'tab'; s: string; n: string; p?: TabPatch; col?: Record<string, TabColPatch> }
/** cols: bisheriger Spaltenname → neuer, alle auf einmal (zwei können tauschen) */
export interface RenStep { t: 'ren'; n: string; to?: string; cols?: Record<string, string> }

const low = (s: string) => s.toLowerCase(), MAX_HIDE = 100000
export const EDGES = ['r1', 'c1', 'r2', 'c2'] as const
export const rangeText = (sheet: string, b: Box) => { const p = (r: number, c: number) => `$${colName(c)}$${r + 1}`; return `${quoteSheet(sheet)}!${p(b.r1, b.c1)}:${p(b.r2, b.c2)}` }
/** Lage laut Eintrag, ohne Angefügtes */
export const promised = (n: Pick<Name, 'f'> | undefined): Box | null => { const r = n && refOf(n as Name); return r && r.a.row != null ? boxOf(r, 0) : null }

// ---------------- Lesen ----------------

const texts = (v: unknown): string[] | undefined => Array.isArray(v) && v.length > 0 && v.length <= MAX_HIDE && v.every(x => typeof x === 'string') ? v as string[] : undefined
function readTotal(x: unknown): TotalCell | undefined {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o) return undefined
  const s = readStyle(o.s), t: TotalCell = { ...(typeof o.f === 'string' && o.f ? { f: o.f } : typeof o.v === 'string' || typeof o.v === 'number' && Number.isFinite(o.v) ? { v: o.v } : {}), ...(s ? { s } : {}) }
  return Object.keys(t).length ? t : undefined
}
const readCol = (x: unknown): TabCol | undefined => {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o) return undefined
  const h = texts(o.h), t = readTotal(o.t), c: TabCol = { ...(h ? { h } : {}), ...(o.k === true ? { k: true } : {}), ...(t ? { t } : {}), ...(typeof o.was === 'string' && o.was && o.was.length <= 255 ? { was: o.was } : {}) }
  return Object.keys(c).length ? c : undefined
}
/** Angaben aus der Datei an einen gelesenen Eintrag hängen */
export function readTabCols(n: Name, o: Record<string, unknown>): Name {
  if (!n.cols) return n
  if (o.fb === true) n.fb = true
  if (typeof o.col === 'object' && o.col && !Array.isArray(o.col)) n.col = Object.fromEntries(Object.entries(o.col).flatMap(([k, v]) => { const c = /^\d{1,5}$/.test(k) ? readCol(v) : undefined; return c ? [[String(Number(k)), c]] : [] }))
  return tidyTab(n)
}
/** Ohne Überschriften kein Filter, ohne Filterknöpfe nichts ausgefiltert; leere Angaben und Spalten außerhalb fallen weg */
function tidyTab(n: Name): Name {
  if (n.head === false) delete n.fb
  if (!n.col) return n
  const col: Record<string, TabCol> = {}
  for (const [k, x] of Object.entries(n.col).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    if (Number(k) >= n.cols!.length) continue
    const { h, ...rest } = x, c = n.fb && h?.length ? { h, ...rest } : rest
    if (Object.keys(c).length) col[k] = c
  }
  if (Object.keys(col).length) n.col = col; else delete n.col
  return n
}
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
/** Schritt aus einer Sendung, nur Gültiges */
export function readTabStep(o: Record<string, unknown>): (TabStep | RenStep)[] {
  const key = (k: unknown): k is string => typeof k === 'string' && !!k && k.length <= 255 && !k.startsWith('__')
  if (!key(o.n)) return []
  if (o.t === 'ren') {
    const cols = isObject(o.cols) ? Object.entries(o.cols).filter((x): x is [string, string] => !!x[0] && typeof x[1] === 'string' && !!x[1] && x[1].length <= 255) : [], to = typeof o.to === 'string' && validName(o.to) && key(o.to) ? o.to : undefined
    return to || cols.length ? [{ t: 'ren', n: o.n, ...(to ? { to } : {}), ...(cols.length ? { cols: Object.fromEntries(cols) } : {}) }] : []
  }
  if (typeof o.s !== 'string') return []
  const p: TabPatch = {}, x = isObject(o.p) ? o.p : {}, col: Record<string, TabColPatch> = {}
  for (const k of EDGES) if (Number.isInteger(x[k]) && (x[k] as number) >= 0 && (x[k] as number) < (k[0] === 'r' ? MAX_ROWS : MAX_COLS)) p[k] = x[k] as number
  if (typeof x.head === 'boolean') p.head = x.head
  for (const k of ['total', 'fix', 'fb'] as const) if (x[k] === true || x[k] === null) p[k] = x[k] as true | null
  if (x.ts === null) p.ts = null; else if (x.ts !== undefined) { const ts = readTableStyle(x.ts); if (ts) p.ts = ts }
  if (isObject(o.col)) for (const [k, v] of Object.entries(o.col)) {
    if (!/^\d{1,5}$/.test(k) || !isObject(v)) continue
    const c: TabColPatch = {}, r = readCol(v) ?? {}
    if (typeof v.n === 'string' && v.n.length <= 255) c.n = v.n
    for (const q of ['h', 'k', 't', 'was'] as const) if (v[q] === null) c[q] = null; else if (r[q] !== undefined) Object.assign(c, { [q]: r[q] })
    if (Object.keys(c).length) col[k] = c
  }
  return Object.keys(p).length || Object.keys(col).length ? [{ t: 'tab', s: o.s, n: o.n, ...(Object.keys(p).length ? { p } : {}), ...(Object.keys(col).length ? { col } : {}) }] : []
}

// ---------------- Schritt tab ----------------

const patched = (old: Name, op: TabStep): Name | null => {
  const b = promised(old)
  if (!old.cols || !b) return null
  let n: Name = { ...old }, c1 = b.c1
  const { p } = op, to = { ...b }
  for (const k of EDGES) if (p?.[k] !== undefined) to[k] = p[k]
  if (EDGES.some(k => to[k] !== b[k]) && to.r1 <= to.r2 && to.c1 <= to.c2) {
    // Spalten bleiben an ihrer Stelle im Blatt
    const col: Record<string, TabCol> = {}, cols = Array.from({ length: to.c2 - to.c1 + 1 }, (_, i) => { const j = to.c1 + i - b.c1; if (old.col?.[j]) col[i] = old.col[j]; return old.cols![j] ?? '' })
    n = { ...n, f: rangeText(refOf(old)!.sheet!, to), cols, col }; c1 = to.c1
  }
  if (p?.head === false) n.head = false; else if (p?.head) delete n.head
  for (const k of ['total', 'fix', 'fb', 'ts'] as const) if (p?.[k] === null) delete n[k]; else if (p?.[k] !== undefined) Object.assign(n, { [k]: p[k] })
  for (const [k, x] of Object.entries(op.col ?? {})) {
    const i = Number(k) - c1
    if (i < 0 || i >= n.cols!.length) continue
    if (x.n !== undefined && x.n !== n.cols![i]) n.cols = n.cols!.map((y, j) => j === i ? x.n! : y)
    const c = { ...n.col?.[i] }
    for (const q of ['h', 'k', 't', 'was'] as const) if (x[q] === null) delete c[q]; else if (x[q] !== undefined) Object.assign(c, { [q]: x[q] })
    n.col = { ...n.col, [i]: c }
  }
  return tidyTab(n)
}
export function applyTab(t: Table, op: TabStep): Table {
  const old = t.names?.[op.n], n = old && patched(old, op)
  return n ? { ...t, names: { ...t.names, [op.n]: n } } : t
}
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
/** Schritt, der aus after wieder before macht; null: kein Unterschied */
export function tabDiff(s: string, name: string, before: Name, after: Name): TabStep | null {
  const p: TabPatch = {}, col: Record<string, TabColPatch> = {}, a = promised(before), b = promised(after)
  if (!a || !b) return null
  for (const k of EDGES) if (a[k] !== b[k]) p[k] = a[k]
  if ((before.head === false) !== (after.head === false)) p.head = before.head !== false
  for (const k of ['total', 'fix', 'fb', 'ts'] as const) if (!same(before[k], after[k])) Object.assign(p, { [k]: before[k] ?? null })
  before.cols!.forEach((n, i) => {
    const c = a.c1 + i, j = c - b.c1, x: TabColPatch = {}, old = before.col?.[i] ?? {}, now = after.col?.[j] ?? {}
    if (n !== (after.cols![j] ?? '')) x.n = n
    for (const q of ['h', 'k', 't', 'was'] as const) if (!same(old[q], now[q])) Object.assign(x, { [q]: old[q] ?? null })
    if (Object.keys(x).length) col[c] = x
  })
  return Object.keys(p).length || Object.keys(col).length ? { t: 'tab', s, n: name, ...(Object.keys(p).length ? { p } : {}), ...(Object.keys(col).length ? { col } : {}) } : null
}
export function invertTab(t: Table, op: TabStep): TabStep[] {
  const old = t.names?.[op.n], n = old && patched(old, op), back = n && tabDiff(op.s, op.n, old, n)
  return back ? [back] : []
}

// ---------------- Schritt ren ----------------

/** Formel nach dem Umbenennen. own: Sie steht im Bereich, dort geht [@Ort] auch ohne seinen Namen */
export function renTab(f: string, op: RenStep, own: boolean): string {
  if (!(own && f.includes('[')) && !low(f).includes(low(op.n))) return f
  const cols = new Map(Object.entries(op.cols ?? {}).map(([k, v]) => [low(k), v])), col = (c: string | null) => c == null ? null : cols.get(low(c)) ?? c
  try {
    return rewrite(f, 'en', (k, s) => {
      if (k === 'name') return op.to && low(s) === low(op.n) ? op.to : undefined
      if (k !== 'tab') return undefined
      const x = parseTab(s)
      if (x.tab ? low(x.tab) !== low(op.n) : !own) return undefined
      const y = { ...x, tab: x.tab && op.to ? op.to : x.tab, from: col(x.from), to: col(x.to) }
      return y.tab === x.tab && y.from === x.from && y.to === x.to ? undefined : tabText(y)
    })
  } catch { return f }
}
const mapCol = (col: Record<string, TabCol> | undefined, fix: (f: string) => string): Record<string, TabCol> | undefined => {
  let changed = false
  const out = col && Object.fromEntries(Object.entries(col).map(([k, x]) => { const f = x.t?.f === undefined ? undefined : fix(x.t.f); if (f === x.t?.f) return [k, x]; changed = true; return [k, { ...x, t: { ...x.t, f } }] }))
  return changed ? out : col
}
/** Alle Formeln eines Eintrags umschreiben */
export const mapName = (n: Name, fix: (f: string) => string): Name => { const f = fix(n.f), col = mapCol(n.col, fix); return f === n.f && col === n.col ? n : { ...n, f, ...(col ? { col } : {}) } }
/** Was an dem Schritt auf diesem Stand gilt: freier Name, vorhandene Spalten, keine doppelten danach */
function valid(t: Table, op: RenStep): RenStep | null {
  const n = t.names?.[op.n]
  if (!n?.cols) return null
  const other = op.to === undefined ? undefined : findName(t.names, op.to), to = op.to !== undefined && op.to !== op.n && validName(op.to) && (other === undefined || other === op.n) ? op.to : undefined
  if (op.to !== undefined && op.to !== op.n && to === undefined) return null
  const map = new Map(Object.entries(op.cols ?? {}).map(([k, v]) => [low(k), v])), cols: Record<string, string> = {}
  for (const c of n.cols) { const x = c ? map.get(low(c)) : undefined; if (x !== undefined && x !== c) cols[c] = x }
  const now = n.cols.map(c => cols[c] ?? c).filter(Boolean).map(low), ok = Object.keys(cols).length > 0 && new Set(now).size === now.length
  return to || ok ? { t: 'ren', n: op.n, ...(to ? { to } : {}), ...(ok ? { cols } : {}) } : null
}
export function applyRen(t: Table, step: RenStep): Table {
  const op = valid(t, step)
  if (!op) return t
  const old = t.names![op.n], box = tabBox(t, op.n, isTotal), key = op.to ?? op.n, col: Record<string, TabCol> = { ...old.col }
  const cols = old.cols!.map((c, i) => { const x = op.cols?.[c]; if (x === undefined) return c; col[i] = { ...col[i], was: c }; return x })
  const names: Names = Object.fromEntries(Object.entries(t.names!).map(([k, n]) => {
    const own = k === op.n, x = mapName(n, f => renTab(f, op, own && f !== n.f))
    return own ? [key, { ...x, cols, ...(Object.keys(col).length ? { col: Object.fromEntries(Object.entries(col).map(([i, c]) => [i, { ...x.col?.[i], ...(c.was !== undefined ? { was: c.was } : {}) }])) } : {}) }] : [k, x]
  }))
  const inside = (s: Sheet, k: string) => { if (!box || box.sheet.id !== s.id) return false; const m = /^([A-Z]+)(\d+)$/.exec(k), r = m ? Number(m[2]) - 1 : -1; if (r < box.b.r1 || r > box.b.r2) return false; for (let c = box.b.c1; c <= box.b.c2; c++) if (keyOf(r, c) === k) return true; return false }
  return { ...t, names, sheets: t.sheets.map(s => {
    let cells: Record<string, Cell> | null = null
    for (const [k, c] of Object.entries(s.cells)) {
      const f = c.f ?? c.x
      if (f === undefined || !f.includes('[') && !low(f).includes(low(op.n))) continue
      const own = f.includes('[') && inside(s, k), x = fixCell(c, y => renTab(y, op, own))
      if (x.f !== c.f || x.x !== c.x) (cells ??= { ...s.cells })[k] = x
    }
    const fix = (f: string) => renTab(f, op, false), checks = mapChecks(s.checks, fix), conds = mapConds(s.conds, fix)
    return { ...s, ...(cells ? { cells } : {}), ...(checks ? { checks } : {}), ...(conds ? { conds } : {}) }
  }) }
}
/** Zurück umbenennen und den davor gemerkten Namen wieder eintragen */
export function invertRen(t: Table, step: RenStep): Op[] {
  const op = valid(t, step)
  if (!op) return []
  const back: RenStep = { t: 'ren', n: op.to ?? op.n, ...(op.to ? { to: op.n } : {}), ...(op.cols ? { cols: Object.fromEntries(Object.entries(op.cols).map(([a, b]) => [b, a])) } : {}) }
  const old = t.names![op.n], now = applyRen(applyRen(t, op), back).names![op.n], box = tabBox(t, op.n, isTotal), was = box && now && tabDiff(box.sheet.id, op.n, old, now)
  return [back, ...(was ? [was] : [])]
}

// ---------------- Mitführen ----------------

/** Spaltenangaben nach dem Einfügen oder Löschen: x davor, y danach (names.ts hat Bezug und Überschriften schon angepasst) */
export function shiftTab(x: Name, y: Name, sheet: string, axis: 'row' | 'col', at: number, n: number): Name {
  const a = promised(x), r = refOf(x)
  let col = x.col
  if (axis === 'col' && a && r?.sheet != null && low(r.sheet) === low(sheet)) {
    const b = promised(y)
    col = b ? Object.fromEntries(Object.entries(x.col!).flatMap(([k, c]) => { const to = shiftIndex(a.c1 + Number(k), at, n); return to == null ? [] : [[String(to - b.c1), c]] })) : {}
  }
  col = mapCol(col, f => shiftFormula(f, sheet, r?.sheet != null && low(r.sheet) === low(sheet), axis, at, n))
  const { col: _, ...rest } = y
  return col && Object.keys(col).length ? { ...rest, col } : rest
}
/** Formeln eines Schritts tab umschreiben, etwa für ein umbenanntes Blatt */
export const mapTabStep = (op: TabStep, fix: (f: string) => string): TabStep => ({ ...op, ...(op.col ? { col: Object.fromEntries(Object.entries(op.col).map(([k, x]) => [k, x.t?.f === undefined ? x : { ...x, t: { ...x.t, f: fix(x.t.f) } }])) } : {}) })
/** Schritt tab oder ren nach einem anderen (transform in table.ts). name: Blatt von done; own: Beide meinen dasselbe Blatt */
export function shiftTabStep(op: TabStep, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): TabStep | null {
  const { p, col, ...rest } = op, q: TabPatch = { ...p }
  // Ist die Zeile oder Spalte am Rand gelöscht, gilt die nächste innerhalb
  if (own) for (const k of axis === 'row' ? ['r1', 'r2'] as const : ['c1', 'c2'] as const) if (q[k] !== undefined) q[k] = Math.max(0, shiftIndex(q[k]!, at, n) ?? (k[1] === '1' ? at : at - 1))
  const c = col && Object.fromEntries(Object.entries(col).flatMap(([k, x]): [string, TabColPatch][] => {
    const to = own && axis === 'col' ? shiftIndex(Number(k), at, n) : Number(k)
    return to == null ? [] : [[String(to), x.t?.f === undefined ? x : { ...x, t: { ...x.t, f: shiftFormula(x.t.f, name, own, axis, at, n) } }]]
  }))
  return Object.keys(q).length || c && Object.keys(c).length ? { ...rest, ...(Object.keys(q).length ? { p: q } : {}), ...(c && Object.keys(c).length ? { col: c } : {}) } : null
}
/** op nach dem Umbenennen durch einen anderen */
export function afterRen(op: Op, done: RenStep, first: boolean): Op | null {
  const fix = (f: string) => renTab(f, done, false), tab = (n: string) => done.to && low(n) === low(done.n) ? done.to : n
  const cells = <T extends { f?: string; x?: string } | null>(c: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x && fixCell(x, fix)]))
  switch (op.t) {
    case 'val': return { ...op, c: cells(op.c) }
    case 'check': return op.rule ? { ...op, rule: mapRule(op.rule, fix) } : op
    case 'cond': return renameInCondOp(op, fix)
    case 'addSheet': return { ...op, sheet: { ...op.sheet, cells: cells(op.sheet.cells) as Record<string, Cell>, ...(op.sheet.checks ? { checks: mapChecks(op.sheet.checks, fix) } : {}), ...(op.sheet.conds ? { conds: mapConds(op.sheet.conds, fix) } : {}) } }
    case 'name': return { ...op, c: Object.fromEntries(Object.entries(op.c).map(([k, n]) => [tab(k), n && mapName(n, fix)])) }
    case 'tab': return { ...mapTabStep(op, fix), n: tab(op.n) }
    case 'ren': {
      if (low(op.n) !== low(done.n)) return op
      // Beide benennen dasselbe um: Der spätere Schritt gilt
      const names = new Map(Object.entries(done.cols ?? {}).map(([a, b]) => [low(a), b])), to = first && done.to ? undefined : op.to
      const cols = Object.fromEntries(Object.entries(op.cols ?? {}).flatMap(([a, b]) => { const now = names.get(low(a)); return now === undefined ? [[a, b]] : first ? [] : [[now, b]] }))
      return to || Object.keys(cols).length ? { t: 'ren', n: tab(op.n), ...(to ? { to } : {}), ...(Object.keys(cols).length ? { cols } : {}) } : null
    }
    default: return op
  }
}
/** Was ein anderer inzwischen geändert hat, fasst Rückgängig nicht mehr an */
export function yieldTab(op: TabStep | RenStep, done: Op): Op[] {
  if (op.t === 'ren') {
    if (done.t !== 'ren' || low(done.n) !== low(op.n)) return [op]
    const cols = Object.fromEntries(Object.entries(op.cols ?? {}).filter(([k]) => !Object.keys(done.cols ?? {}).some(x => low(x) === low(k)))), to = done.to ? undefined : op.to
    return to || Object.keys(cols).length ? [{ t: 'ren', n: op.n, ...(to ? { to } : {}), ...(Object.keys(cols).length ? { cols } : {}) }] : []
  }
  if (done.t !== 'tab' || done.n !== op.n) return [op]
  const left = <T extends object>(a: T | undefined, b: object | undefined): T | undefined => { const o = Object.fromEntries(Object.entries(a ?? {}).filter(([k]) => !b || !(k in b))); return Object.keys(o).length ? o as T : undefined }
  const p = left(op.p, done.p), col = Object.fromEntries(Object.entries(op.col ?? {}).flatMap(([k, x]) => { const y = left(x, done.col?.[k]); return y ? [[k, y]] : [] }))
  return p || Object.keys(col).length ? [{ t: 'tab', s: op.s, n: op.n, ...(p ? { p } : {}), ...(Object.keys(col).length ? { col } : {}) }] : []
}
/** Einen großen Schritt nach Spalten teilen (Filterlisten) */
export function splitTab(op: TabStep): TabStep[] {
  const cols = Object.entries(op.col ?? {})
  return cols.length < 2 && !(cols.length && op.p) ? [op] : [...(op.p ? [{ t: 'tab', s: op.s, n: op.n, p: op.p } as TabStep] : []), ...cols.map(([k, x]): TabStep => ({ t: 'tab', s: op.s, n: op.n, col: { [k]: x } }))]
}
/** Blatt umbenannt */
export const renameTabStep = (op: TabStep, from: string, to: string): TabStep => mapTabStep(op, f => renameInFormula(f, from, to))
// [/feature:tableformat]
