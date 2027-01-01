// Eingaberegeln: Auswahllisten und erlaubte Werte je Zelle. Eine Zelle hat höchstens eine Regel, gespeichert je Regel mit ihren Bereichen.
// Reine Rechnung (tests/officeChecks.test.ts); Oberfläche in ChecksUi.tsx, Excel in xlsx/checks.ts.
import { type Area, areasOf, commonAreas, cutAreas, joinAreas, readAreas, within } from './areas.ts'
import { shiftAreas } from './areas.ts'
import { around, lastRowOf } from './compute.ts'
import { boxOf, evaluate, isError, keyOf, type Lang, moveFormula, parse, type Parsed, parseKey, type Ref, refSpans, renameInFormula, shiftFormula, type Value, writeRef } from './formula.ts'
import type { Box } from './grid.ts'
import { findName, refOf, tabArea, tabBox } from './names.ts'
import { isTotal } from './rows.ts'
import { type Cell, MAX_COLS, MAX_ROWS, type NumberFormat, type Op, readFormat, show, type Sheet, type Style, type Table, type Values } from './table.ts'
import { parseText } from './textFormat.ts'

export type Compare = 'between' | 'outside' | '=' | '<>' | '>' | '<' | '>=' | '<='
export const COMPARES: Compare[] = ['between', 'outside', '=', '<>', '>', '<', '>=', '<=']
export const KINDS = ['list', 'num', 'int', 'date', 'time', 'len', 'formula', 'any'] as const
export type CheckKind = typeof KINDS[number]
/** Eintrag einer festen Liste, mit seiner Anzeige */
export interface Item { v: string | number | boolean; nf?: NumberFormat }
/**
 * list: feste Werte; a: sonst die Quelle der Liste, der erste Vergleichswert oder die eigene Formel, b: der zweite Vergleichswert (gespeicherte Form ohne „=“).
 * at: Zelle, für die a und b geschrieben sind; für jede andere wandern relative Bezüge mit. any: alles erlaubt, nur der Hinweis erscheint.
 * full: leer nicht erlaubt; quiet: ohne Pfeil. bad: Ungültiges ablehnen (ohne Angabe), nachfragen, nur hinweisen oder ohne Meldung zulassen.
 */
export interface CheckRule { k: CheckKind; list?: Item[]; a?: string; b?: string; op?: Compare; at?: string; full?: true; quiet?: true; hint?: string; hintTitle?: string; bad?: 'warn' | 'info' | 'off'; msg?: string; msgTitle?: string }
export interface Check extends CheckRule { on: Area[] }
export type Checks = Record<string, Check>
/** Bereichen eine Regel geben (id null: keine); rule: ihre Angaben, für alle ihre Zellen. Andere Regeln geben die Bereiche ab. */
export type CheckOp = { t: 'check'; s: string; on: Area[]; id: string | null; rule?: CheckRule }

export const MAX_ITEMS = 2000
const isKey = (k: unknown): k is string => typeof k === 'string' && /^[A-Z]{1,3}[1-9]\d{0,6}$/.test(k), isText = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max
export const isCheckId = (k: unknown): k is string => typeof k === 'string' && /^[a-z][a-z0-9]{3,39}$/.test(k)
const readItem = (x: unknown): Item[] => { const v = (x as Item | null)?.v, nf = (x as Item | null)?.nf; return typeof v === 'string' && v !== '' && v.length < 32768 || typeof v === 'number' && Number.isFinite(v) || typeof v === 'boolean' ? [{ v, ...(readFormat(nf) ? { nf: readFormat(nf) } : {}) }] : [] }
/** Nur bekannte, gültige Angaben */
export function readRule(x: unknown): CheckRule | null {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o || !KINDS.includes(o.k as CheckKind)) return null
  const out: CheckRule = { k: o.k as CheckKind }
  if (out.k === 'list' && Array.isArray(o.list)) out.list = o.list.slice(0, MAX_ITEMS).flatMap(readItem)
  else if (isText(o.a, 8192)) out.a = o.a
  if (isText(o.b, 8192)) out.b = o.b
  if (COMPARES.includes(o.op as Compare)) out.op = o.op as Compare
  if (isKey(o.at)) out.at = o.at
  if (o.full === true) out.full = true
  if (o.quiet === true) out.quiet = true
  if (o.bad === 'warn' || o.bad === 'info' || o.bad === 'off') out.bad = o.bad
  for (const [k, max] of [['hint', 1000], ['hintTitle', 100], ['msg', 1000], ['msgTitle', 100]] as const) if (isText(o[k], max)) out[k] = o[k] as string
  return out.k === 'any' || out.list || out.a !== undefined ? out : null
}
/** Regeln aus einer Datei oder einem neuen Blatt; Ungültiges fällt weg */
export function readChecks(x: unknown): Checks | undefined {
  if (typeof x !== 'object' || !x || Array.isArray(x)) return undefined
  const out: Checks = {}
  for (const [id, y] of Object.entries(x)) { const rule = isCheckId(id) ? readRule(y) : null, on = rule && readAreas((y as Check).on, MAX_ROWS, MAX_COLS); if (rule && on?.length) out[id] = { ...rule, on } }
  return Object.keys(out).length ? out : undefined
}
export function readCheckOp(o: Record<string, unknown>): CheckOp[] {
  const on = readAreas(o.on, MAX_ROWS, MAX_COLS), rule = o.rule === undefined ? undefined : readRule(o.rule)
  return typeof o.s === 'string' && on && rule !== null && (o.id === null || isCheckId(o.id)) ? [{ t: 'check', s: o.s, on, id: o.id as string | null, ...(rule ? { rule } : {}) }] : []
}

// ---------------- Einzelschritte ----------------

const ruleOf = ({ on: _, ...rule }: Check): CheckRule => rule
export function applyCheck(checks: Checks | undefined, op: CheckOp): Checks | undefined {
  // Die Regel gibt es nicht mehr: nichts tun, statt Zellen ihre andere zu nehmen
  if (op.id != null && !op.rule && !checks?.[op.id]) return checks
  const out: Checks = {}
  for (const [id, x] of Object.entries(checks ?? {})) { const on = cutAreas(x.on, op.on); if (id === op.id || on.length) out[id] = on === x.on ? x : { ...x, on } }
  if (op.id != null) { const old = out[op.id], on = op.on.length ? joinAreas([...old?.on ?? [], ...op.on]) : old?.on ?? []; if (on.length) out[op.id] = { ...(op.rule ?? ruleOf(old!)), on }; else delete out[op.id] }
  return out
}
export function invertCheck(s: Sheet, op: CheckOp): CheckOp[] {
  const old = s.checks ?? {}, out: CheckOp[] = [], mine = op.id != null ? old[op.id] : undefined
  if (op.id != null && !op.rule && !mine) return []
  const had = Object.values(old).flatMap(x => x.on), free = cutAreas(op.on, had)
  if (free.length) out.push({ t: 'check', s: s.id, on: free, id: null })
  for (const [id, x] of Object.entries(old)) { const on = commonAreas(x.on, op.on); if (id === op.id ? op.rule : on.length) out.push({ t: 'check', s: s.id, on: joinAreas(on), id, rule: ruleOf(x) }) }
  return out
}
export const mapRule = <T extends CheckRule>(x: T, fix: (f: string) => string): T => { const a = x.a && fix(x.a), b = x.b && fix(x.b); return a === x.a && b === x.b ? x : { ...x, ...(a ? { a } : {}), ...(b ? { b } : {}) } }
export const mapChecks = (c: Checks | undefined, fix: (f: string) => string): Checks | undefined => c && Object.fromEntries(Object.entries(c).map(([id, x]) => [id, mapRule(x, fix)]))
export const renameInRule = (x: CheckRule, from: string, to: string) => mapRule(x, f => renameInFormula(f, from, to))
/** Nach dem Einfügen (n > 0) oder Löschen von Zeilen und Spalten auf dem Blatt name; own: Die Regel gehört zu diesem Blatt */
export function shiftRule<T extends CheckRule>(x: T, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): T {
  let out = x
  if (own && x.at) {
    const p = parseKey(x.at), v = p[axis]
    // Die Zelle, für die die Formel geschrieben ist, entfällt: für die erste dahinter umschreiben
    const by = n < 0 && v >= at && v < at - n ? at - n - v : 0, to = v + by < at ? v : v + by + n
    if (by) out = mapRule(out, f => moveFormula(f, axis === 'row' ? by : 0, axis === 'row' ? 0 : by))
    out = { ...out, at: axis === 'row' ? keyOf(to, p.col) : keyOf(p.row, to) }
  }
  return mapRule(out, f => shiftFormula(f, name, own, axis, at, n))
}
export function shiftChecks(c: Checks | undefined, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): Checks | undefined {
  if (!c) return undefined
  const out: Checks = {}
  for (const [id, x] of Object.entries(c)) { const on = own ? shiftAreas(x.on, axis, at, n, axis === 'row' ? MAX_ROWS : MAX_COLS) : x.on, y = shiftRule(x, name, own, axis, at, n); if (on.length) out[id] = on === x.on ? y : { ...y, on } }
  return out
}
export const shiftCheckOp = (op: CheckOp, name: string, own: boolean, axis: 'row' | 'col', at: number, n: number): CheckOp | null => {
  const on = own ? shiftAreas(op.on, axis, at, n, axis === 'row' ? MAX_ROWS : MAX_COLS) : op.on
  return op.on.length && !on.length ? null : { ...op, on, ...(op.rule ? { rule: shiftRule(op.rule, name, own, axis, at, n) } : {}) }
}
/** Schritte, die alle Regeln aus before wiederherstellen, soweit sie in now fehlen oder anders sind */
export const restoreChecks = (s: string, before: Checks | undefined, now: Checks | undefined): CheckOp[] => Object.entries(before ?? {}).flatMap(([id, x]): CheckOp[] => JSON.stringify(x) === JSON.stringify(now?.[id]) ? [] : [{ t: 'check', s, on: JSON.stringify(x.on) === JSON.stringify(now?.[id]?.on) ? [] : x.on, id, rule: ruleOf(x) }])
/** Rückgängig lässt Zellen aus, deren Regel inzwischen ein anderer geändert hat */
export const yieldCheck = (op: CheckOp, done: CheckOp): CheckOp[] => {
  const on = cutAreas(op.on, done.on), { rule, ...rest } = op, mine = op.id === done.id && !!done.rule ? undefined : rule
  return on.length || mine && !op.on.length ? [{ ...rest, on, ...(mine ? { rule: mine } : {}) }] : []
}

// ---------------- Auswerten ----------------

export function checkAt(s: Sheet, row: number, col: number): { id: string; rule: Check } | null {
  for (const id in s.checks) if (within(s.checks[id].on, row, col)) return { id, rule: s.checks[id] }
  return null
}
const lastRows = new WeakMap<Sheet, number>()
const lastRow = (s: Sheet) => { let n = lastRows.get(s); if (n === undefined) { n = 0; for (const k in s.cells) n = Math.max(n, parseKey(k).row); lastRows.set(s, n) } return n }
const known = new Map<string, Parsed | null>()
const parsed = (f: string): Parsed | null => { let p = known.get(f); if (p === undefined) { try { p = parse(f) } catch { p = null } if (known.size > 5000) known.clear(); known.set(f, p) } return p }
const sheetOf = (t: Table, own: Sheet, name: string | null) => name == null ? own : t.sheets.find(x => x.name.toLowerCase() === name.toLowerCase())

/** Eine Formel für eine Zelle ausrechnen, ohne dass sie darin steht. own: Wert dieser Zelle statt des eingetragenen. undefined: nicht lesbar */
export function evalAt(t: Table, values: Values, s: Sheet, p: { row: number; col: number }, f: string, own?: Value): Value | undefined {
  const x = parsed(f)
  if (!x) return undefined
  const env = around(t, values, s, p)
  return evaluate(x.node, own === undefined ? env : { ...env, range: (n, r1, c1, r2, c2) => {
    const m = env.range(n, r1, c1, r2, c2)
    if (m && sheetOf(t, s, n) === s && p.row >= r1 && p.row <= r2 && p.col >= c1 && p.col <= c2) m[p.row - r1][p.col - c1] = own
    return m
  } })
}
/** Formel einer Regel, umgeschrieben für die Zelle p */
export const ruleFormula = (x: CheckRule, k: 'a' | 'b', p: { row: number; col: number }): string | undefined => { const f = x[k]; if (f === undefined || !x.at) return f; const o = parseKey(x.at); return o.row === p.row && o.col === p.col ? f : moveFormula(f, p.row - o.row, p.col - o.col) }

/**
 * Bereich, aus dem eine Liste für die Zelle p stammt: ein Bezug, ein Name, die Spalte eines Tabellenbereichs oder ein Überlauf (A1#).
 * Auch WENN(…; Bereich; Bereich): So hängt eine Liste von einer anderen Zelle ab. name: Name, hinter dem der Bezug steht; tab: aus einem Tabellenbereich
 */
export function sourceOf(t: Table, values: Values, s: Sheet, x: CheckRule, p: { row: number; col: number }): { sheet: Sheet; box: Box; name?: string; tab?: true; spill?: true } | null {
  const f = x.list ? undefined : ruleFormula(x, 'a', p), env = around(t, values, s, p)
  let node = f === undefined ? undefined : parsed(f)?.node, name: string | undefined
  for (let i = 0; i < 20 && (node?.t === 'fn' && node.name === 'IF' || node?.t === 'name'); i++) {
    if (node.t === 'name') { name = findName(t.names, node.s); node = env.name!(node.s) ?? undefined; continue }
    const c = evaluate(node.args[0], env)
    node = isError(c) ? undefined : node.args[c && c !== '' && c !== 'FALSE' ? 1 : 2]
  }
  if (node?.t === 'tab') {
    const a = tabArea(t, node.x, k => tabBox(t, k, isTotal), { sheet: s, ...p }), sheet = typeof a === 'string' ? undefined : sheetOf(t, s, a.sheet)
    return sheet && typeof a !== 'string' ? { sheet, box: a.box, tab: true } : null
  }
  const spill = node?.t === 'un' && node.op === '#' && node.a.t === 'ref', ref = node?.t === 'ref' ? node.r : spill && node?.t === 'un' && node.a.t === 'ref' ? node.a.r : null, sheet = ref && sheetOf(t, s, ref.sheet)
  if (!ref || !sheet) return null
  const b = spill ? env.spill!(ref.sheet, ref.a.row ?? 0, ref.a.col) : boxOf(ref, Math.max(lastRow(sheet), lastRowOf(values[sheet.id])))
  return b && { sheet, box: { r1: b.r1, r2: b.r2, c1: b.c1, c2: b.c2 }, ...(spill ? { spill: true } : name !== undefined ? { name } : {}) }
}
const EMPTY: Item[] = []
/** Einträge einer Liste für die Zelle p, ohne leere Zellen und jeden nur einmal */
export function itemsOf(t: Table, values: Values, s: Sheet, x: CheckRule, p: { row: number; col: number }): Item[] {
  if (x.k !== 'list') return EMPTY
  if (x.list) return x.list
  const src = sourceOf(t, values, s, x, p)
  return src ? itemsIn(src.sheet, values, src.box) : EMPTY
}
export function itemsIn(s: Sheet, values: Values, b: Box, max = MAX_ITEMS): Item[] {
  const out: Item[] = [], seen = new Set<string>(), v = values[s.id]
  for (let r = b.r1; r <= Math.min(b.r2, Math.max(lastRow(s), lastRowOf(v))); r++) for (let c = b.c1; c <= b.c2; c++) {
    const k = keyOf(r, c), x = v?.get(k)
    if (x == null || x === '' || isError(x) || out.length >= max) continue
    const id = typeof x + x
    if (!seen.has(id)) { seen.add(id); const nf = s.cells[k]?.s?.nf; out.push({ v: x, ...(nf ? { nf } : {}) }) }
  }
  return out
}
export const itemText = (x: Item, lang: Lang) => show(x.v, x.nf, lang)
const plain = (v: string | number | boolean) => String(v).toLowerCase()
/** Eintrag, der gemeint ist: gleicher Wert oder gleich angezeigt, Groß- und Kleinschreibung egal */
export function findItem(items: Item[], v: Value, text: string | null, lang: Lang): Item | undefined {
  if (v == null || isError(v)) return undefined
  const p = plain(v), w = text?.trim().toLowerCase()
  return items.find(x => x.v === v) ?? items.find(x => plain(x.v) === p) ?? (w ? items.find(x => itemText(x, lang).toLowerCase() === w) : undefined)
}
/** Einträge zum Getippten: erst genau gleiche, dann am Anfang, am Wortanfang und irgendwo darin passende */
export function matching(items: Item[], word: string, lang: Lang): { x: Item; text: string }[] {
  const w = word.trim().toLowerCase(), all = items.map(x => ({ x, text: itemText(x, lang) }))
  if (!w) return all
  const rank = (s: string) => { const i = s.indexOf(w); return i < 0 ? 4 : s === w ? 0 : i === 0 ? 1 : /[\s\-/(.,]/.test(s[i - 1]) ? 2 : 3 }
  return all.map(y => ({ y, r: rank(y.text.toLowerCase()) })).filter(z => z.r < 4).sort((a, b) => a.r - b.r).map(z => z.y)
}

const numberOf = (k: CheckKind, v: Value, lang: Lang | undefined): number | null => typeof v === 'number' ? v : typeof v === 'string' && (k === 'date' || k === 'time') ? parseText(v, lang) : null
/** Passt der Wert zur Regel? */
export function fits(t: Table, values: Values, s: Sheet, x: CheckRule, p: { row: number; col: number }, v: Value, items?: Item[]): boolean {
  if (x.k === 'any') return true
  if (v == null || v === '') return !x.full
  if (isError(v)) return false
  if (x.k === 'list') { const l = items ?? itemsOf(t, values, s, x, p); return !!findItem(l, v, null, 'en') }
  if (x.k === 'formula') { const r = x.a === undefined ? true : evalAt(t, values, s, p, ruleFormula(x, 'a', p)!, v); return r === undefined || !isError(r) && r !== false && r !== 0 && r !== '' && r !== null }
  const n = x.k === 'len' ? String(v).length : numberOf(x.k, v, t.lang)
  if (n == null || x.k === 'int' && !Number.isInteger(n) || (x.k === 'date' || x.k === 'time') && n < 0) return false
  const by = (k: 'a' | 'b') => { const f = ruleFormula(x, k, p), r = f === undefined ? null : evalAt(t, values, s, p, f, v); return r == null || isError(r) ? null : numberOf('date', r, t.lang) }
  const a = by('a'), op = x.op ?? 'between'
  if (a == null) return true
  // Gleitkommazahlen: 0,1 + 0,2 gilt als 0,3
  const d = Number((n - a).toPrecision(12)), near = Math.abs(d) < 1e-9
  if (op === '=') return near; if (op === '<>') return !near
  if (op === '>') return d > 0 && !near; if (op === '<') return d < 0 && !near
  if (op === '>=') return d > 0 || near; if (op === '<=') return d < 0 || near
  const b = by('b')
  if (b == null) return true
  const lo = Math.min(a, b), hi = Math.max(a, b), inside = n >= lo - 1e-9 && n <= hi + 1e-9
  return op === 'between' ? inside : !inside
}
/** Zellen, deren Inhalt nicht zu ihrer Regel passt, Zeile für Zeile */
export function misfits(t: Table, values: Values, s: Sheet): string[] {
  if (!s.checks) return []
  const out: { k: string; row: number; col: number }[] = [], lists = new Map<string, { v: Set<string>; p: Set<string> }>()
  for (const k in s.cells) {
    const c = s.cells[k], v = values[s.id]?.get(k)
    if (c.v === undefined && c.f === undefined || v == null || v === '') continue
    const p = parseKey(k), x = checkAt(s, p.row, p.col)?.rule
    if (!x) continue
    if (x.k === 'list') {
      // Dieselbe Liste für viele Zellen nur einmal lesen
      const key = x.list ? JSON.stringify(x.list) : /\bIF\(/.test(x.a!) ? null : ruleFormula(x, 'a', p)!
      let l = key === null ? undefined : lists.get(key)
      if (!l) { const items = itemsOf(t, values, s, x, p); l = { v: new Set(items.map(i => plain(i.v))), p: new Set() }; if (key !== null) lists.set(key, l) }
      if (isError(v) || !l.v.has(plain(v))) out.push({ k, ...p })
    } else if (!fits(t, values, s, x, p, v)) out.push({ k, ...p })
  }
  return out.sort((a, b) => a.row - b.row || a.col - b.col).map(x => x.k)
}

// ---------------- Regeln anlegen und mitnehmen ----------------

export const newCheckId = () => 'r' + Math.random().toString(36).slice(2, 11).padEnd(6, '0')
/** Bereichen eine Regel geben; viele Bereiche in mehreren Schritten */
export const assign = (s: string, on: Area[], id: string | null, rule?: CheckRule): Op[] => {
  const out: Op[] = []
  for (let i = 0; i < Math.max(1, on.length); i += 2000) out.push({ t: 'check', s, on: on.slice(i, i + 2000), id, ...(rule ? { rule } : {}) })
  return out
}
/** Regeln beim Ausfüllen und Einfügen: from nennt zu jeder Zelle des Ziels die Zelle, deren Regel sie bekommt. src: Blatt, aus dem sie stammt */
export function carryChecks(into: Sheet, box: Box, src: Sheet, from: (r: number, c: number) => { row: number; col: number } | null): Op[] {
  if (!src.checks && !into.checks) return []
  const by = new Map<string | null, { row: number; col: number }[]>(), same = src.id === into.id
  for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) {
    const p = from(r, c)
    if (!p) continue
    const id = checkAt(src, p.row, p.col)?.id ?? null, had = checkAt(into, r, c)?.id ?? null
    if (id === had && (same || id === null)) continue
    const l = by.get(id); if (l) l.push({ row: r, col: c }); else by.set(id, [{ row: r, col: c }])
  }
  return [...by].flatMap(([id, cells]) => {
    const on = areasOf(cells)
    if (id === null || same) return assign(into.id, on, id)
    // Auf einem anderen Blatt: feste Bezüge meinen weiter das Blatt, aus dem die Regel stammt
    const { on: _, ...rule } = src.checks![id], there = Object.entries(into.checks ?? {}).find(([, x]) => sameRule(x, qualify(rule, src.name)))
    return there ? assign(into.id, on, there[0]) : assign(into.id, on, newCheckId(), qualify(rule, src.name))
  })
}
const sameRule = ({ on: _, ...a }: Check, b: CheckRule) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
const qualify = (x: CheckRule, name: string) => mapRule(x, f => rewrite(f, r => r.sheet === null && r.a.absCol && (r.a.absRow || r.a.row === null) ? { ...r, sheet: name } : r))
function rewrite(f: string, fn: (r: Ref) => Ref): string {
  for (const x of refSpans(f, 'en').reverse()) f = f.slice(0, x.from) + writeRef(fn(x.ref)) + f.slice(x.to)
  return f
}

/** Wert an die Liste anhängen: in die erste freie Zelle ihres Bereichs, sonst in die Zelle dahinter. null: kein Platz */
export function addItem(t: Table, values: Values, s: Sheet, id: string, p: { row: number; col: number }, item: Item): Op[] | null {
  const { on: _, ...rule } = s.checks![id]
  if (rule.list) return rule.list.length >= MAX_ITEMS ? null : assign(s.id, [], id, { ...rule, list: [...rule.list, item] })
  const src = sourceOf(t, values, s, rule, p)
  // Das Ergebnis einer Formel lässt sich nicht von Hand ergänzen
  if (!src || src.spill || src.box.r2 > src.box.r1 && src.box.c2 > src.box.c1) return null
  const { sheet, box } = src, down = box.c1 === box.c2, empty = (i: number) => { const c = sheet.cells[cell(i)]; return !c || c.v === undefined && c.f === undefined }
  const first = down ? box.r1 : box.c1, last = down ? box.r2 : box.c2, cell = (i: number) => down ? keyOf(i, box.c1) : keyOf(box.r1, i)
  let i = last
  while (i >= first && empty(i)) i--
  i++
  if (i >= (down ? MAX_ROWS : MAX_COLS) || !empty(i)) return null
  const look: Style | undefined = i > first ? sheet.cells[cell(i - 1)]?.s : undefined, style = { ...look, ...(item.nf ? { nf: item.nf } : {}) }
  const out: Op[] = [{ t: 'val', s: sheet.id, c: { [cell(i)]: { v: item.v } } }, ...(Object.keys(style).length && !sheet.cells[cell(i)]?.s ? [{ t: 'style', s: sheet.id, c: { [cell(i)]: style } } as Op] : [])]
  // Ein Tabellenbereich wächst von selbst bis zur nächsten gefüllten Zeile, außer seine Größe ist festgelegt
  if (src.tab) return i > last && (!down || Object.keys(t.names ?? {}).some(k => { const n = t.names![k], a = n.cols && (n.fix || n.total) && tabBox(t, k, isTotal); return a && a.sheet === sheet && a.b.c1 <= box.c1 && a.b.c2 >= box.c2 && last >= a.b.r1 && last <= a.b.r2 })) ? null : out
  const grown = (y: Ref): Ref => ({ ...y, b: { ...(y.b ?? y.a), ...(down ? { row: i } : { col: i }) } })
  if (i > last && src.name !== undefined) { const n = t.names![src.name], r = refOf(n); return r ? [...out, { t: 'name', c: { [src.name]: { ...n, f: writeRef(grown(r)) } } }] : null }
  // Alle Regeln mit diesem Bereich wachsen mit
  if (i > last) for (const x of t.sheets) for (const [k, { on: _o, ...r }] of Object.entries(x.checks ?? {})) {
    if (r.k !== 'list' || !r.a) continue
    const a = rewrite(r.a, y => {
      if (sheetOf(t, x, y.sheet) !== sheet || !y.a.absCol || !y.a.absRow || y.a.row == null) return y
      const b = boxOf(y, 0)
      return b.r1 === box.r1 && b.r2 === box.r2 && b.c1 === box.c1 && b.c2 === box.c2 ? grown(y) : y
    })
    if (a !== r.a) out.push(...assign(x.id, [], k, { ...r, a }))
  }
  return out
}
/** Mit ausgeschnittenen Zellen ziehen auch die Bezüge der Regeln um; fix schreibt eine Formel auf dem Blatt name um */
export const followChecks = (t: Table, fix: (f: string, name: string) => string): Op[] => t.sheets.flatMap(s => Object.entries(s.checks ?? {}).flatMap(([id, { on: _, ...rule }]) => { const to = mapRule(rule, f => fix(f, s.name)); return to === rule ? [] : assign(s.id, [], id, to) }))

export interface ListSource { ref: string; name: string; n: number; score: number }
/** Listen, die sich als Quelle anbieten: gefüllte Spalten mit Überschrift auf den anderen Blättern. Vorn steht, was zu den vorhandenen Werten passt. */
export function listSources(t: Table, values: Values, own: Sheet, have: Item[], ref: (s: Sheet, b: Box) => string): ListSource[] {
  const out: ListSource[] = []
  for (const s of t.sheets) {
    if (s === own || Object.keys(s.cells).length > 20000) continue
    const cols = new Map<number, number[]>(), v = values[s.id]
    for (const [k, x] of v) if (x != null && x !== '' && !isError(x)) { const p = parseKey(k), l = cols.get(p.col); if (l) l.push(p.row); else cols.set(p.col, [p.row]) }
    for (const [c, rows] of [...cols].sort((a, b) => a[0] - b[0])) {
      rows.sort((a, b) => a - b)
      // Längstes zusammenhängendes Stück der Spalte, seine erste Zeile ist die Überschrift
      let best = [0, 0], from = 0
      for (let i = 1; i <= rows.length; i++) if (i === rows.length || rows[i] !== rows[i - 1] + 1) { if (i - from > best[1] - best[0]) best = [from, i]; from = i }
      const r1 = rows[best[0]], r2 = rows[best[1] - 1]
      if (r2 - r1 < 2 || out.length >= 200) continue
      const b = { r1: r1 + 1, r2, c1: c, c2: c }, items = itemsIn(s, values, b), head = v.get(keyOf(r1, c)), set = new Set(items.map(x => plain(x.v)))
      if (typeof head !== 'string' || items.length < (r2 - r1) * .9) continue
      out.push({ ref: ref(s, b), name: head, n: items.length, score: have.length ? have.filter(x => set.has(plain(x.v))).length / have.length : 0 })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}
/** Schritte für einen gewählten Eintrag: Wert und, solange die Zelle kein eigenes Zahlenformat hat, dessen Anzeige */
export const takeOps = (s: Sheet, key: string, x: Item): Op[] => {
  const c: Cell | undefined = s.cells[key]
  return [{ t: 'val', s: s.id, c: { [key]: { v: x.v } } }, ...(x.nf && !c?.s?.nf ? [{ t: 'style', s: s.id, c: { [key]: { nf: x.nf } } } as Op] : [])]
}
