// Rechnende Tabelle im Dokument (Knoten „calc“): Inhalt ist ein Blatt der Tabelle (office/table.ts) mit denselben Formeln und Formaten.
// Jede Änderung ist ein CalcStep mit den Einzelschritten (Op) der Tabelle, nie die ganze Tabelle. Ohne Oberfläche (tests/officeCalc.test.ts).
import { type DOMOutputSpec, DOMSerializer, Fragment, type Node, Slice } from 'prosemirror-model'
import { type Mappable, Mapping, Step, StepMap, StepResult } from 'prosemirror-transform'
import { readOps, rebase } from '../collab.ts'
import { boxOf, isError, keyOf, type Lang, moveFormula, parse, parseKey, refSpans, type Value, writeRef } from '../formula.ts'
import { extraOf, isOutside, withExtra, writeExtra } from '../clipExtra.ts'
import { isShareId } from '../clipShare.ts'
import { type Box, type Clip, COL_W, run } from '../grid.ts'
import { newFileId } from '../images.ts'
import { inverse, sortedRow } from '../layout.ts'
import { mergesOf } from '../merge.ts'
import { hiddenSet } from '../hide.ts'
import { findName } from '../names.ts'
import { hiddenRows } from '../rows.ts'
import { apply, type Cell, compute, decoration, detailOf, errorText, formatColor, MAX_COLS, MAX_ROWS, type Op, readLink, type Sheet, show, sideOf, type Style, type Table, type Values } from '../table.ts'
// [feature:cellformat]
import { diagonalFill, lineCss, stronger } from '../cellLook.ts'
import { isLine, type Line, readFormat, struck } from '../table.ts'
// [/feature:cellformat]

/** Linien: um alle Zellen, nur zwischen den Zeilen, keine */
export type Lines = 'all' | 'rows' | 'none'
/** rows, cols: so viele Zeilen und Spalten hat die Tabelle mindestens; priv: Spalten, die nur im Editor zu sehen sind */
export interface CalcAttrs { id: string; table: Table; priv: number[]; rows: number; cols: number; lines: Lines }
/** Mehr zeichnet der Browser nicht mehr flüssig als Teil des Textes */
export const CALC_ROWS = 1000, CALC_COLS = 40, CALC_CELLS = 20000
export const calcId = () => [...crypto.getRandomValues(new Uint8Array(10))].map(b => (b % 36).toString(36)).join('')
/** Breite des Textes auf A4 */
export const TEXT_W = 606

/** Sprache der Zahlen und Meldungen; der Editor setzt sie beim Start */
export const look = { lang: 'de' as Lang }

// ---------------- Prüfen ----------------

const HEX = /^#[0-9a-f]{6}$/i, isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const bool = (v: unknown) => typeof v === 'boolean', int = (a: number, b: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b
// [feature:cellformat]
const line = isLine
// [feature:cellformat:else]
// const line = int(1, 2)
// [/feature:cellformat]
const hex = (v: unknown) => typeof v === 'string' && HEX.test(v)
const STYLE: Record<string, (v: any) => boolean> = {
  b: bool, i: bool, u: bool, st: bool, wrap: bool, c: hex, bg: hex, bt: line, br: line, bb: line, bl: line,
  ff: v => typeof v === 'string' && /^[\p{L}\p{N} _-]{1,60}$/u.test(v), 
  // [feature:cellformat]
  fs: v => typeof v === 'number' && v >= 1 && v <= 400,
  // [feature:cellformat:else]
  // fs: v => typeof v === 'number' && v >= 4 && v <= 200,
  // [/feature:cellformat]
  // [feature:cellformat]
  btc: hex, brc: hex, bbc: hex, blc: hex, dc: hex, dd: line, du: line, ud: bool, vp: v => v === 'sup' || v === 'sub',
  al: v => ['left', 'center', 'right', 'justify', 'dist'].includes(v),
  // [feature:cellformat:else]
  // al: v => ['left', 'center', 'right'].includes(v),
  // [/feature:cellformat]
  va: v => ['top', 'middle'].includes(v),
  // [feature:cellformat]
  nf: v => isObject(v) && v.k === 'code' ? !!readFormat(v) : isObject(v) && ['num', 'cur', 'pct', 'date', 'text'].includes(v.k as string) && (v.d === undefined || int(0, 20)(v.d)) && (v.cur === undefined || typeof v.cur === 'string' && /^[A-Z]{3}$/.test(v.cur)),
  // [feature:cellformat:else]
  // nf: v => isObject(v) && ['num', 'cur', 'pct', 'date', 'text'].includes(v.k as string) && (v.d === undefined || int(0, 10)(v.d)) && (v.cur === undefined || typeof v.cur === 'string' && /^[A-Z]{3}$/.test(v.cur)),
  // [/feature:cellformat]
}
/** Angaben, die nicht ins Blatt dürfen. Unbekannte einfache Angaben bleiben erhalten (neuere Version), sie werden nirgends verwendet. */
const wrongStyle = (s: Record<string, unknown>) => Object.entries(s).filter(([k, v]) => v !== null && v !== undefined && (Object.hasOwn(STYLE, k) ? !STYLE[k](v) : typeof v === 'object')).map(([k]) => k)
const okKey = (k: string) => { if (!/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(k)) return false; const p = parseKey(k); return p.row < MAX_ROWS && p.col < MAX_COLS }
const okValue = (v: unknown) => typeof v === 'string' ? v.length <= 32000 : typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean'

const isRow = (k: string) => /^\d{1,6}$/.test(k) && Number(k) < MAX_ROWS, isCol = (k: string) => /^\d{1,3}$/.test(k) && Number(k) < MAX_COLS
const entries = (x: unknown): [string, unknown][] => isObject(x) ? Object.entries(x) : []
const okHeight = ([k, h]: [string, unknown]) => isRow(k) && typeof h === 'number' && h > 0 && h < 10000
const okMerge = ([k, m]: [string, unknown]) => okKey(k) && Array.isArray(m) && m.length === 2 && int(1, CALC_ROWS - parseKey(k).row)(m[0]) && int(1, CALC_COLS - parseKey(k).col)(m[1]) && m[0] * m[1] > 1
const okRule = ([k, v]: [string, unknown]) => isCol(k) && Array.isArray(v) && v.every(x => typeof x === 'string')
const okFilter = (f: unknown): f is NonNullable<Sheet['filter']> => isObject(f) && int(0, MAX_ROWS)(f.r) && int(f.r as number, MAX_ROWS)(f.r2) && int(0, MAX_COLS)(f.c1) && int(f.c1 as number, MAX_COLS)(f.c2)
const okFreeze = (f: unknown): f is NonNullable<Sheet['freeze']> => isObject(f) && int(0, MAX_ROWS)(f.r) && int(0, MAX_COLS)(f.c) && (f.r as number) + (f.c as number) > 0
/** Neben den Zellen: Höhen, verbundene Zellen, Filter, Fixierung */
function tidyExtras(s: Sheet): Partial<Sheet> {
  const rows = Object.fromEntries(entries(s.rows).filter(okHeight)), merges = Object.fromEntries(entries(s.merges).filter(okMerge)), f = s.filter, hide = okFilter(f) ? Object.fromEntries(entries(f.hide).filter(okRule)) : {}
  return { ...(Object.keys(rows).length ? { rows: rows as Sheet['rows'] } : {}), ...(Object.keys(merges).length ? { merges: merges as Sheet['merges'] } : {}), ...(okFreeze(s.freeze) ? { freeze: { r: s.freeze.r, c: s.freeze.c } } : {}),
    ...(okFilter(f) ? { filter: { r: f.r, r2: f.r2, c1: f.c1, c2: f.c2, ...(Object.keys(hide).length ? { hide: hide as Record<string, string[]> } : {}) } } : {}) }
}
const okExtras = (s: Record<string, unknown>) => (s.rows === undefined || isObject(s.rows) && entries(s.rows).every(okHeight)) && (s.merges === undefined || isObject(s.merges) && entries(s.merges).every(okMerge)) && (s.freeze === undefined || okFreeze(s.freeze))
  && (s.filter === undefined || okFilter(s.filter) && ((s.filter as { hide?: unknown }).hide === undefined || isObject((s.filter as { hide?: unknown }).hide) && entries((s.filter as { hide?: unknown }).hide).every(okRule)))

/** Blatt mit nur gültigen Angaben (Datei, Zwischenablage, fremder Schritt) */
export function tidySheet(s: Sheet): Sheet {
  const cells: Record<string, Cell> = {}
  for (const [k, c] of Object.entries(s.cells)) {
    if (!okKey(k) || !isObject(c)) continue
    const out: Cell = {}, l = readLink(c.l)
    if (typeof c.f === 'string' && c.f.length <= 8000) out.f = c.f; else if (okValue(c.v)) out.v = c.v as Cell['v']
    if (isObject(c.s)) { const bad = wrongStyle(c.s), st = Object.fromEntries(Object.entries(c.s).filter(([p, v]) => v != null && !bad.includes(p))) as Style; if (Object.keys(st).length) out.s = st }
    if (l) out.l = l
    if (Object.keys(out).length) cells[k] = out
  }
  const cols = Object.fromEntries(Object.entries(s.cols ?? {}).filter(([k, w]) => /^\d{1,3}$/.test(k) && typeof w === 'number' && w >= 8 && w <= 2000))
  return { id: s.id, name: s.name, cells, ...(Object.keys(cols).length ? { cols } : {}), ...tidyExtras(s) }
}
export function okTable(t: unknown): t is Table {
  if (!isObject(t) || t.format !== 'dmtable' || t.version !== 1 || t.lang !== undefined && t.lang !== 'de' && t.lang !== 'en' || !Array.isArray(t.sheets) || t.sheets.length !== 1) return false
  const s = t.sheets[0] as unknown
  if (!isObject(s) || typeof s.id !== 'string' || !s.id || typeof s.name !== 'string' || !s.name || !isObject(s.cells) || s.cols !== undefined && !isObject(s.cols)) return false
  if (!Object.entries(s.cols ?? {}).every(([k, w]) => /^\d{1,3}$/.test(k) && typeof w === 'number' && w >= 8 && w <= 2000) || !okExtras(s)) return false
  const list = Object.entries(s.cells)
  return list.length <= CALC_CELLS && list.every(([k, c]) => okKey(k) && isObject(c) && (c.v === undefined || okValue(c.v)) && (c.f === undefined || typeof c.f === 'string' && c.f.length <= 8000)
    && (c.s === undefined || isObject(c.s) && !wrongStyle(c.s).length) && (c.l === undefined || !!readLink(c.l)))
}
export const okPriv = (p: unknown): p is number[] => Array.isArray(p) && p.every((x, i) => int(0, MAX_COLS - 1)(x) && (!i || x > p[i - 1]))

// ---------------- Größe und Werte ----------------

/** Sichtbarer Bereich: die festgelegte Größe, erweitert um alles mit Inhalt. Nur gefärbte Zellen außerhalb zählen nicht. */
export function sizeOf(a: Pick<CalcAttrs, 'table' | 'rows' | 'cols'>): { rows: number; cols: number } {
  let { rows, cols } = a
  for (const [k, c] of Object.entries(a.table.sheets[0].cells)) if (c.f !== undefined || c.v !== undefined) { const p = parseKey(k); rows = Math.max(rows, p.row + 1); cols = Math.max(cols, p.col + 1) }
  for (const m of mergesOf(a.table.sheets[0]).list) { rows = Math.max(rows, m.r2 + 1); cols = Math.max(cols, m.c2 + 1) }
  return { rows, cols }
}
export const fits = (a: Pick<CalcAttrs, 'table' | 'rows' | 'cols'>) => { const s = sizeOf(a); return s.rows <= CALC_ROWS && s.cols <= CALC_COLS && Object.keys(a.table.sheets[0].cells).length <= CALC_CELLS }
const known = new WeakMap<Table, { day: string; v: Values }>()
function allValues(t: Table): Values {
  const day = new Date().toDateString(), x = known.get(t)
  if (x?.day === day) return x.v
  const v = compute(t); known.set(t, { day, v })
  return v
}
const spillsOf = (t: Table) => detailOf(allValues(t))?.spill
/** Werte aller Zellen; gemerkt, bis sich die Tabelle oder der Tag ändert */
export const valuesOf = (t: Table): Map<string, Value> => allValues(t)[t.sheets[0].id]
const NONE: ReadonlySet<number> = new Set()
/** Ausgefilterte Zeilen; only: nur durch Regeln auf diesen Spalten */
export function filteredRows(t: Table, only?: number[]): ReadonlySet<number> {
  const s = t.sheets[0], hide = s.filter?.hide
  if (!hide) return NONE
  const part = only && Object.fromEntries(Object.entries(hide).filter(([c]) => only.includes(Number(c))))
  return hiddenRows(part ? { ...t, sheets: [{ ...s, filter: { ...s.filter!, hide: part } }] } : t, allValues(t))[s.id] ?? NONE
}
export const cellText = (a: Pick<CalcAttrs, 'table'>, key: string): string => show(valuesOf(a.table).get(key), a.table.sheets[0].cells[key]?.s?.nf, look.lang)
/** Wert für den Text: eine leere Zelle gilt wie in Formeln als 0 */
export const fieldText = (a: Pick<CalcAttrs, 'table'>, key: string): string => show(valuesOf(a.table).get(key) ?? 0, a.table.sheets[0].cells[key]?.s?.nf, look.lang)

// ---------------- Einzelschritt ----------------

type Extra = Partial<Pick<CalcAttrs, 'priv' | 'rows' | 'cols' | 'lines'>>
/** Wohin eine Zelle durch die Schritte wandert; null: gelöscht */
export function follow(key: string, sheet: string, ops: Op[]): string | null {
  let p = parseKey(key)
  for (const o of ops) if (o.t === 'sort' && o.s === sheet) p = { ...p, row: sortedRow(o, inverse(o.from), p.row, p.col) }
  else if ((o.t === 'ins' || o.t === 'del') && o.s === sheet) {
    const v = p[o.axis]
    if (o.t === 'del' && v >= o.at && v < o.at + o.n) return null
    if (v >= o.at) p = { ...p, [o.axis]: o.t === 'ins' ? v + o.n : v - o.n }
  }
  return keyOf(p.row, p.col)
}
/** Größe nach einer eingefügten oder gelöschten Zeile oder Spalte */
const resized = (size: number, o: Extract<Op, { t: 'ins' | 'del' }>) => Math.max(1, size + (o.t === 'ins' ? o.at < size ? o.n : 0 : -Math.max(0, Math.min(size, o.at + o.n) - o.at)))
const movedCols = (priv: number[], o: Op, sheet: string) => priv.flatMap(c => { const k = follow(keyOf(0, c), sheet, [o]); return k ? [parseKey(k).col] : [] })
/** Schritte auf Tabelle, Größe und interne Spalten anwenden */
export function change(a: CalcAttrs, ops: Op[], set: Extra = {}): CalcAttrs {
  let { table, priv, rows, cols } = a
  for (const o of ops) {
    // Nur ein Blatt: Schritte für weitere Blätter gibt es hier nicht
    if (o.t === 'addSheet' || o.t === 'delSheet' || o.t === 'name') continue
    table = apply(table, o)
    if (o.t !== 'ins' && o.t !== 'del' || o.s !== table.sheets[0].id) continue
    if (o.axis === 'row') rows = resized(rows, o)
    else { cols = resized(cols, o); priv = movedCols(priv, o, o.s) }
  }
  return { ...a, table, priv, rows, cols, ...set }
}
const KEYS = ['priv', 'rows', 'cols', 'lines'] as const
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Was ein Schritt an der Tabelle ändert: erst die Einzelschritte, dann die übrigen Angaben */
export interface Change { ops: Op[]; set: Extra }
/** Angaben nach den Schritten eines anderen: Größe und interne Spalten wandern mit */
function movedSet(set: Extra, ops: Op[]): Extra {
  const out = { ...set }
  for (const o of ops) {
    if (o.t !== 'ins' && o.t !== 'del') continue
    if (o.axis === 'row') { if (out.rows !== undefined) out.rows = resized(out.rows, o); continue }
    if (out.cols !== undefined) out.cols = resized(out.cols, o)
    if (out.priv) out.priv = movedCols(out.priv, o, o.s)
  }
  return out
}
/** mine und theirs wurden auf demselben Stand gemacht, theirs gilt zuerst. Liefert beide so, dass sie nach dem jeweils anderen dasselbe meinen.
 * undo: mine nimmt etwas zurück und weicht dem, was ein anderer inzwischen geändert hat. */
export function crossCalc(mine: Change, theirs: Change, undo: boolean): { mine: Change; theirs: Change } {
  const s = [...mine.ops, ...theirs.ops].flatMap(o => 's' in o ? [o.s] : [])[0] ?? '', bones: Table = { format: 'dmtable', version: 1, sheets: [{ id: s, name: '', cells: {} }] }, after: Op[] = []
  let ops = mine.ops
  for (const o of theirs.ops) { const r = rebase(bones, [ops], o, undo); ops = r.groups[0]; after.push(...r.theirs) }
  const a = movedSet(mine.set, after), b = movedSet(theirs.set, ops)
  for (const k of KEYS) {
    if (a[k] === undefined || b[k] === undefined) continue
    if (undo) delete a[k]
    // Wer eine Spalte als intern kennzeichnet, verlässt sich darauf: Im Zweifel bleibt sie es
    else if (k === 'priv') a.priv = b.priv = [...new Set([...a.priv!, ...b.priv!])].sort((x, y) => x - y)
    else delete b[k]
  }
  return { mine: { ops, set: a }, theirs: { ops: after, set: b } }
}

/** Verschiebt keine Stelle im Text. Nennt beim Anpassen anderer Schritte, was sich in welcher Tabelle geändert hat. */
export class CalcMap extends StepMap {
  readonly step: CalcStep; readonly turned: boolean
  constructor(step: CalcStep, turned = false) {
    // Ohne Bereiche gäbe StepMap immer dasselbe gemeinsame Objekt zurück
    super([0, 0, 0]); (this as unknown as { ranges: number[] }).ranges = []
    this.step = step; this.turned = turned
  }
  get tag() { return this.turned ? -this.step.tag : this.step.tag }
  get change(): Change { return this.turned ? this.step.backward() : this.step }
  invert() { return new CalcMap(this.step, !this.turned) }
}
/** Änderungen an einer Tabelle innerhalb einer Folge von Schritten. Ein Schritt und seine Rücknahme heben sich auf; was dazwischen liegt, gilt so, als hätte es beide nicht gegeben. */
export function changesFor(mapping: Mappable, id: string): Change[] {
  const maps = mapping instanceof Mapping ? mapping.maps.slice(mapping.from, mapping.to) : [mapping], list = maps.filter((m): m is CalcMap => m instanceof CalcMap && m.step.id === id)
  const part = (from: number, to: number): Change[] => {
    const out: Change[] = []
    for (let i = from; i < to; i++) {
      const m = list[i]
      let k = i + 1
      while (k < to && list[k].tag !== -m.tag) k++
      if (k >= to) { out.push(m.change); continue }
      let own = m.invert().change
      for (const c of part(i + 1, k)) { const r = crossCalc(own, c, false); out.push(r.theirs); own = r.mine }
      i = k
    }
    return out
  }
  return part(0, list.length)
}
/** Wohin eine Zelle durch Änderungen anderer wandert; null: gelöscht */
export function followAll(key: string, list: Change[]): string | null {
  for (const c of list) for (const o of c.ops) { const to: string | null = 's' in o ? follow(key, o.s, [o]) : key; if (to === null) return null; key = to }
  return key
}

let tags = 0
export class CalcStep extends Step {
  pos: number; ops: Op[]; set: Extra
  /** Nummer der Tabelle, bekannt nach dem Anwenden */
  id = ''
  /** Verbindet einen Schritt mit seiner Rücknahme, auch nach dem Anpassen beider */
  tag = ++tags
  /** Nimmt etwas zurück (Rückgängig, Wiederholen) */
  undoes = false
  private back: Change | null = null
  private old: CalcAttrs | null = null
  constructor(pos: number, ops: Op[], set: Extra = {}) { super(); this.pos = pos; this.ops = ops; this.set = set }
  apply(doc: Node): StepResult {
    const n = doc.nodeAt(this.pos)
    if (n?.type.name !== 'calc') return StepResult.fail('Keine rechnende Tabelle')
    this.id = n.attrs.id
    if (!this.back) this.old = n.attrs as CalcAttrs
    const a = change(n.attrs as CalcAttrs, this.ops, this.set)
    return fits(a) ? StepResult.fromReplace(doc, this.pos, this.pos + 1, new Slice(Fragment.from(n.type.create(a, null, n.marks)), 0, 0)) : StepResult.fail('Zu groß')
  }
  getMap(): StepMap { return new CalcMap(this) }
  /** Was diesen Schritt zurücknimmt, auf dem Stand, auf dem er zuletzt galt */
  backward(): Change {
    if (!this.back && this.old) { this.back = this.reverse(this.old); this.old = null }
    return this.back ?? { ops: [], set: {} }
  }
  private reverse(old: CalcAttrs): Change {
    const back = run(old.table, this.ops).step.back, now = change(change(old, this.ops, this.set), back)
    return { ops: back, set: Object.fromEntries(KEYS.filter(k => !same(now[k], old[k])).map(k => [k, old[k]])) }
  }
  invert(doc: Node): Step {
    const old = doc.nodeAt(this.pos)!.attrs as CalcAttrs, b = this.reverse(old), s = new CalcStep(this.pos, b.ops, b.set)
    return Object.assign(s, { id: old.id, tag: -this.tag, undoes: true, back: { ops: this.ops, set: this.set } })
  }
  map(mapping: Mappable): Step | null {
    const p = mapping.mapResult(this.pos, 1), list = changesFor(mapping, this.id)
    if (p.deletedAfter) return null
    let me: Change = { ops: this.ops, set: this.set }, back = list.length ? this.backward() : this.back
    for (const c of list) { const r = crossCalc(me, c, this.undoes); back = crossCalc(back!, r.theirs, this.undoes).mine; me = r.mine }
    return Object.assign(new CalcStep(p.pos, me.ops, me.set), { id: this.id, tag: this.tag, undoes: this.undoes, back, old: this.old })
  }
  toJSON() { return { stepType: 'calc', pos: this.pos, ops: this.ops, ...(Object.keys(this.set).length ? { set: this.set } : {}) } }
  /** Auch aus fremder Hand: Ungültiges fällt weg */
  static fromJSON(_s: unknown, j: any): CalcStep {
    if (!Number.isInteger(j?.pos) || j.pos < 0) throw new RangeError('Ungültiger Schritt')
    const ops = readOps(j.ops).flatMap((o): Op[] => {
      // Bilder, Kommentare, Ausgeblendetes und Eingaberegeln gibt es nur in eigenständigen Tabellen
      if (o.t === 'check' || o.t === 'cond' || o.t === 'image' || o.t === 'file' || o.t === 'comment' || o.t === 'hide' || o.t === 'state') return []
      if (o.t === 'val') { const c = Object.entries(o.c).filter(([k, x]) => okKey(k) && (x === null || x.f !== undefined || x.v === undefined || okValue(x.v))); return [{ ...o, c: Object.fromEntries(c) }] }
      if (o.t === 'style') return [{ ...o, c: Object.fromEntries(Object.entries(o.c).filter(([k]) => okKey(k)).map(([k, s]) => { if (!s) return [k, s]; const bad = wrongStyle(s as Record<string, unknown>); return [k, Object.fromEntries(Object.entries(s).filter(([p]) => !bad.includes(p)))] })) as Record<string, Style | null> }]
      if (o.t === 'width') return [{ ...o, c: Object.fromEntries(Object.entries(o.c).filter(([, w]) => w === null || w >= 8 && w <= 2000)) }]
      return [o]
    })
    const s = isObject(j.set) ? j.set : {}, set: Extra = {}
    if (okPriv(s.priv)) set.priv = s.priv
    if (int(1, CALC_ROWS)(s.rows)) set.rows = s.rows as number
    if (int(1, CALC_COLS)(s.cols)) set.cols = s.cols as number
    if (['all', 'rows', 'none'].includes(s.lines as string)) set.lines = s.lines as Lines
    return new CalcStep(j.pos, ops, set)
  }
}
Step.jsonID('calc', CalcStep)

// ---------------- Fassung für andere ----------------

const fixed = (c: Cell, v: Value | undefined): Cell => ({ v: v == null ? '' : isError(v) ? errorText(v, look.lang) : v, ...(c.s ? { s: c.s } : {}) })
/** Formeln durch ihren Wert ersetzen, wenn der Bezug zutrifft (auch unlesbare Formeln) */
function settle(t: Table, s: Sheet, vals: Map<string, Value>, hit: (r: { sheet: string | null; r1: number; r2: number; c1: number; c2: number }) => boolean): Record<string, Cell> {
  const last = Object.keys(s.cells).reduce((m, k) => Math.max(m, parseKey(k).row), 0)
  const spills = spillsOf(t)?.[s.id], more: Record<string, Cell> = {}
  const cells = Object.fromEntries(Object.entries(s.cells).map(([k, c]) => {
    if (c.f === undefined) return [k, c]
    let fix = true
    // Namen und berechnete Bezüge (INDIREKT) können überall hin zeigen: Ergebnis festhalten
    try { const p = parse(c.f); fix = p.dynamic || p.names.some(n => !n || findName(t.names, n) !== undefined) || p.refs.some(r => hit({ sheet: r.sheet, ...boxOf(r, last) })) } catch { /* unlesbar: ebenso */ }
    const b = fix && spills?.get(k)
    if (b) for (let r = b.r1; r <= b.r2; r++) for (let x = b.c1; x <= b.c2; x++) { const id = keyOf(r, x); if (id !== k && vals.get(id) != null) more[id] = fixed(s.cells[id] ?? {}, vals.get(id)) }
    return [k, fix ? fixed(c, vals.get(k)) : c]
  }))
  return { ...cells, ...more }
}
/** Ohne interne Spalten und ohne Verknüpfungen; Formeln, die davon abhängen, werden zu festen Werten. null: keine Spalte übrig.
 * Zeilen, die ein Filter auf einer internen Spalte ausblendet, fehlen ebenfalls: Ohne die Spalte wären sie wieder zu sehen.
 * seen: nur, was auf dem Blatt zu sehen ist, also ohne alle ausgefilterten Zeilen und ohne Filter. ops: wohin die Zellen wandern */
export function publish(a: CalcAttrs, seen = false): { attrs: CalcAttrs; ops: Op[] } | null {
  // Auswahllisten und Regeln können Werte interner Spalten nennen; im Dokument gibt es sie nicht, also nie mitgeben
  // Kommentare und Ausgeblendetes einer Tabellendatei gehören nie in den Stand für Ansehende
  const { checks: _checks, conds: _conds, comments: _c, hidden: _h, state: _s, ...sheet } = a.table.sheets[0], vals = valuesOf(a.table), hide = new Set(a.priv), size = sizeOf(a)
  let cells = Object.fromEntries(Object.entries(sheet.cells).map(([k, c]) => { const { l, x, ...rest } = c; void l; void x; return [k, rest] })) as Record<string, Cell>
  const gone = [...(seen ? filteredRows(a.table) : a.priv.length ? filteredRows(a.table, a.priv) : NONE)].filter(r => r < size.rows)
  if (!hide.size && !gone.length) { const { filter, ...rest } = sheet; return { attrs: { ...a, table: { ...a.table, sheets: [{ ...(seen || !filter ? rest : sheet), cells }] } }, ops: [] } }
  const left = Array.from({ length: size.cols }, (_, c) => c).filter(c => !hide.has(c))
  if (!left.length) return null
  cells = settle(a.table, { ...sheet, cells }, vals, r => a.priv.some(c => c >= r.c1 && c <= r.c2))
  for (const k of Object.keys(cells)) if (hide.has(parseKey(k).col)) delete cells[k]
  const { names: _names, ...plain } = a.table; void _names
  const ops: Op[] = [...[...a.priv].reverse().map(c => ({ t: 'del', s: sheet.id, axis: 'col', at: c, n: 1 }) as Op), ...gone.sort((x, y) => y - x).map(r => ({ t: 'del', s: sheet.id, axis: 'row', at: r, n: 1 }) as Op)]
  let table = ops.reduce(apply, { ...plain, sheets: [{ ...sheet, cells }] } as Table)
  if (seen) { const { filter: _, ...rest } = table.sheets[0]; table = { ...table, sheets: [rest] } }
  // Gegenprobe: Was jetzt anders rechnet (etwa mit SPALTE), wird ebenfalls zum festen Wert
  const want = new Map([...vals].flatMap(([k, v]) => { const to = follow(k, sheet.id, ops); return to ? [[to, v] as const] : [] }))
  for (;;) {
    const now = valuesOf(table), off = Object.entries(table.sheets[0].cells).filter(([k, c]) => c.f !== undefined && !same(now.get(k), want.get(k)))
    if (!off.length) break
    table = { ...table, sheets: [{ ...table.sheets[0], cells: { ...table.sheets[0].cells, ...Object.fromEntries(off.map(([k, c]) => [k, fixed(c, want.get(k))])) } }] }
  }
  // Die übrigen Spalten teilen sich die ganze Breite
  const w = (c: number) => sheet.cols?.[c] ?? COL_W, all = Array.from({ length: size.cols }, (_, c) => w(c)).reduce((x, y) => x + y, 0), part = left.reduce((x, c) => x + w(c), 0)
  table = { ...table, sheets: [{ ...table.sheets[0], cols: Object.fromEntries(left.map((c, i) => [i, Math.min(2000, Math.round(w(c) * all / part))])) }] }
  return { attrs: { ...a, table, priv: [], rows: Math.max(1, size.rows - gone.length), cols: left.length }, ops }
}
export const publicCalc = (a: CalcAttrs): CalcAttrs | null => publish(a)?.attrs ?? null
/** Ein Blatt aus einer Tabellendatei; Formeln auf andere Blätter werden zu festen Werten. fixed: so viele waren es */
export function fromSheet(t: Table, sheet: Sheet, id: string): { attrs: CalcAttrs; fixed: number } {
  const vals = compute(t)[sheet.id], own = sheet.name.toLowerCase()
  const cells = settle(t, sheet, vals, r => r.sheet !== null && r.sheet.toLowerCase() !== own)
  const n = Object.entries(sheet.cells).filter(([k, c]) => c.f !== undefined && cells[k].f === undefined).length
  const table: Table = { format: 'dmtable', version: 1, ...(t.lang ? { lang: t.lang } : {}), sheets: [tidySheet({ ...sheet, cells })] }
  // Ausgeblendete Spalten werden zu internen: im Editor da, beim Lesen und Drucken nicht
  const size = sizeOf({ table, rows: 1, cols: 1 }), priv = [...hiddenSet(sheet.hidden?.col)].filter(c => c < size.cols)
  return { attrs: { id, table, priv: priv.length < size.cols ? priv : [], ...size, lines: 'all' }, fixed: n }
}

/** Zeile unter row einfügen: Aussehen und Formeln wie in row; Summen, die mit row enden, nehmen die neue Zeile auf. */
export function rowBelow(s: Sheet, row: number): Op[] {
  const ins: Op = { t: 'ins', s: s.id, axis: 'row', at: row + 1, n: 1 }, val: Record<string, { f: string }> = {}, style: Record<string, Style> = {}
  const after = apply({ format: 'dmtable', version: 1, sheets: [s] }, ins).sheets[0]
  for (const [k, c] of Object.entries(after.cells)) {
    const p = parseKey(k)
    if (p.row === row && c.s) style[keyOf(row + 1, p.col)] = c.s
    if (c.f === undefined) continue
    if (p.row === row) val[keyOf(row + 1, p.col)] = { f: moveFormula(c.f, 1, 0) }
    else if (p.row > row + 1) {
      let f = c.f
      for (const x of refSpans(c.f, 'en').reverse()) if (x.ref.sheet === null && x.ref.b && x.ref.b.row === row && x.ref.a.row !== null && x.ref.a.row <= row) f = f.slice(0, x.from) + writeRef({ ...x.ref, b: { ...x.ref.b, row: row + 1 } }) + f.slice(x.to)
      if (f !== c.f) val[k] = { f }
    }
  }
  return [ins, ...(Object.keys(val).length ? [{ t: 'val', s: s.id, c: val } as Op] : []), ...(Object.keys(style).length ? [{ t: 'style', s: s.id, c: style } as Op] : [])]
}

// ---------------- Kopierter Bereich ----------------

/** Bereich als HTML für andere Programme, andere Tabellen und Dokumente; ohne interne Spalten und ausgefilterte Zeilen. Rahmen nur, wo welche gesetzt sind (Excel übernimmt sonst die Gitterlinien). Formeln, die den Bereich verlassen, werden zu festen Werten. */
export function boxHtml(table: Table, sheetId: string, priv: number[], b: Box, share?: string): string {
  const i = table.sheets.findIndex(s => s.id === sheetId), sheet = table.sheets[i], all = allValues(table), vals = all[sheetId], cells: Record<string, Cell> = {}, hidden = hiddenRows(table, all)[sheetId]
  const lines = Array.from({ length: b.r2 - b.r1 + 1 }, (_, r) => b.r1 + r).filter(r => !hidden?.has(r)), short = lines.length <= b.r2 - b.r1
  if (!lines.length) return ''
  const free = settle(table, sheet, vals, r => short || r.sheet !== null || r.r1 < b.r1 || r.r2 > b.r2 || r.c1 < b.c1 || r.c2 > b.c2)
  for (const [n, r] of lines.entries()) for (let c = b.c1; c <= b.c2; c++) { const x = free[keyOf(r, c)]; if (x) cells[keyOf(n, c - b.c1)] = x.f === undefined ? x : { ...x, f: moveFormula(x.f, -b.r1, -b.c1) } }
  const cols = Object.fromEntries(Object.entries(sheet.cols ?? {}).flatMap(([k, w]) => Number(k) >= b.c1 && Number(k) <= b.c2 ? [[Number(k) - b.c1, w]] : []))
  const rows = Object.fromEntries(lines.flatMap((r, n) => sheet.rows?.[r] ? [[n, sheet.rows[r]]] : []))
  const merges = short ? {} : Object.fromEntries(mergesOf(sheet).list.filter(m => m.r1 >= b.r1 && m.r2 <= b.r2 && m.c1 >= b.c1 && m.c2 <= b.c2).map(m => [keyOf(m.r1 - b.r1, m.c1 - b.c1), [m.r2 - m.r1 + 1, m.c2 - m.c1 + 1] as [number, number]]))
  const a: CalcAttrs = { id: calcId(), table: { format: 'dmtable', version: 1, ...(table.lang ? { lang: table.lang } : {}), sheets: [tidySheet({ id: sheet.id, name: sheet.name, cells, cols, rows, merges })] }, priv: priv.filter(c => c >= b.c1 && c <= b.c2).map(c => c - b.c1), rows: lines.length, cols: b.c2 - b.c1 + 1, lines: 'all' }
  if (a.rows > CALC_ROWS || a.cols > CALC_COLS || !fits(a)) return ''
  const more = priv.length ? null : extraOf(sheet, b, lines), extra = more && writeExtra(more)
  const el = DOMSerializer.renderSpec(document, publicSpec(a, true, more?.links)).dom as HTMLElement
  if (extra) el.setAttribute('data-extra', extra)
  if (share) el.setAttribute('data-clip', share)
  return el.outerHTML
}
/** extra: mit Links und der Kennung der Kommentare; die rechnende Tabelle im Dokument kennt beides nicht */
export function readBox(html: string, extra = true): Clip | null {
  if (!html.includes('data-calc')) return null
  const el = new DOMParser().parseFromString(html, 'text/html').querySelector<HTMLElement>('table[data-calc]'), a = el && readCalc(el, calcId)
  if (!a) return null
  const { cells } = a.table.sheets[0], { rows, cols } = sizeOf(a), merges = mergesOf(a.table.sheets[0]).list
  const clip: Clip = { text: '', sheet: '', ...(merges.length ? { merges } : {}), box: { r1: 0, c1: 0, r2: rows - 1, c2: cols - 1 }, cells: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_x, c) => cells[keyOf(r, c)] ?? null)) }
  return extra ? { ...withExtra(clip, el.dataset.extra), ...(isShareId(el.dataset.clip) ? { share: el.dataset.clip } : {}) } : clip
}

// ---------------- Ansicht ----------------

/** Kopfzeilen: Eine fette erste Zeile wiederholt sich auf jeder Seite, auf dem Blatt, im Druck und in Word; reicht ein Verbund daraus nach unten, gehören seine Zeilen dazu. */
export function headRows(a: CalcAttrs): number {
  const { rows, cols } = sizeOf(a), cells = a.table.sheets[0].cells
  const top = Array.from({ length: cols }, (_, c) => c).filter(c => !a.priv.includes(c)).map(c => keyOf(0, c)).filter(k => cellText(a, k))
  if (rows < 2 || !top.length || !top.every(k => cells[k]?.s?.b)) return 0
  const { list } = mergesOf(a.table.sheets[0])
  let n = 1
  for (let again = true; again;) { again = false; for (const m of list) if (m.r1 < n && m.r2 >= n) { n = m.r2 + 1; again = true } }
  return n < rows && n <= 5 ? n : 0
}
/** row: gezeichnete Zeile, ohne ausgefilterte gezählt */
export interface CalcGap { row: number; height: number; head?: number }
const LINE = '#bdbbb8'
// [feature:cellformat]
// [feature:cellformat:else]
// const INK = '#1b1b1b'
// [/feature:cellformat]
/** Als Teil des Textes: Schrift des Dokuments, Breite höchstens die des Textes. edit: mit Adressen und Kennzeichnung der internen Spalten. bare: nur selbst gesetzte Rahmen, ohne die Linien der Tabelle. links: geprüfte Adressen je Zelle, für andere Programme */
export function calcSpec(a: CalcAttrs, o: { edit?: boolean; gaps?: CalcGap[]; data?: string; bare?: boolean; links?: Record<string, string> } = {}): DOMOutputSpec {
  const { rows, cols } = sizeOf(a), sheet = a.table.sheets[0], vals = valuesOf(a.table), priv = new Set(a.priv)
  const widths = Array.from({ length: cols }, (_, c) => sheet.cols?.[c] ?? COL_W), total = widths.reduce((x, y) => x + y, 0)
  const st = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols ? sheet.cells[keyOf(r, c)]?.s : undefined
  const plain = { h: !o.bare && a.lines !== 'none', v: !o.bare && a.lines === 'all' }
  // [feature:cellformat]
  type Side = 'bt' | 'br' | 'bb' | 'bl'
  type Edge = { n: Line; c?: string } | undefined
  const edgeOf = (s: Style | undefined, side: Side): Edge => s?.[side] ? { n: s[side]!, c: s[`${side}c`] } : undefined
  const edge = (one: Edge, two: Edge, on: boolean) => { const e = stronger(one?.n, two?.n) ? one : two; return e ? lineCss(e.n, e.c) : on ? `1px solid ${LINE}` : 'none' }
  // [feature:cellformat:else]
  // const edge = (one: number | undefined, two: number | undefined, on: boolean) => { const w = Math.max(one ?? 0, two ?? 0); return w ? `${w}px solid ${INK}` : on ? `1px solid ${LINE}` : 'none' }
  // [/feature:cellformat]
  const merges = mergesOf(sheet), hidden = filteredRows(a.table), drawn = Array.from({ length: rows }, (_, r) => r).filter(r => !hidden.has(r)), place = new Map(drawn.map((r, i) => [r, i])), breaks = new Set((o.gaps ?? []).map(g => g.row))
  // [feature:cellformat]
  const most = (m: Box, side: Side) => { let w: Edge; const r1 = side === 'bb' ? m.r2 : m.r1, r2 = side === 'bt' ? m.r1 : m.r2, c1 = side === 'br' ? m.c2 : m.c1, c2 = side === 'bl' ? m.c1 : m.c2; for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { const e = edgeOf(st(r, c), side); if (!stronger(w?.n, e?.n)) w = e }; return w }
  // [feature:cellformat:else]
  // const most = (m: Box, side: 'bt' | 'br' | 'bb' | 'bl') => { let w = 0; const r1 = side === 'bb' ? m.r2 : m.r1, r2 = side === 'bt' ? m.r1 : m.r2, c1 = side === 'br' ? m.c2 : m.c1, c2 = side === 'bl' ? m.c1 : m.c2; for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) w = Math.max(w, st(r, c)?.[side] ?? 0); return w }
  // [/feature:cellformat]
  const body: DOMOutputSpec[] = [], head = headRows(a), top: DOMOutputSpec[] = []
  const line = (r: number, live: boolean): DOMOutputSpec => {
    const tds: DOMOutputSpec[] = [], i = place.get(r)!
    for (let c = 0; c < cols; c++) {
      const m = merges.at(r, c), before = m && i > 0 && drawn[i - 1] >= m.r1 && !breaks.has(i)
      // Ein Verbund steht in seiner ersten sichtbaren Zeile; nach einem Seitenwechsel geht er als leere Zelle weiter
      if (m && (before || c > m.c1)) continue
      const rest = m && i > 0 && drawn[i - 1] >= m.r1, box = m ?? { r1: r, r2: r, c1: c, c2: c }
      let tall = 1
      if (m) while (i + tall < drawn.length && drawn[i + tall] <= m.r2 && !breaks.has(i + tall)) tall++
      const key = keyOf(box.r1, c), s = st(box.r1, c), v = vals.get(key), text = rest ? '' : show(v, s?.nf, look.lang), num = typeof v === 'number'
      const al = s?.al || num || typeof v === 'boolean' || isError(v) ? sideOf(s, v) : 'left'
      const css = [
        // [feature:cellformat]
        `border-top:${edge(most(box, 'bt'), edgeOf(st(box.r1 - 1, c), 'bb'), plain.h)}`, `border-bottom:${edge(most(box, 'bb'), edgeOf(st(box.r2 + 1, c), 'bt'), plain.h)}`, `border-left:${edge(most(box, 'bl'), edgeOf(st(box.r1, c - 1), 'br'), plain.v)}`, `border-right:${edge(most(box, 'br'), edgeOf(st(box.r1, box.c2 + 1), 'bl'), plain.v)}`,
        // [feature:cellformat:else]
        // `border-top:${edge(most(box, 'bt'), st(box.r1 - 1, c)?.bb, plain.h)}`, `border-bottom:${edge(most(box, 'bb'), st(box.r2 + 1, c)?.bt, plain.h)}`, `border-left:${edge(most(box, 'bl'), st(box.r1, c - 1)?.br, plain.v)}`, `border-right:${edge(most(box, 'br'), st(box.r1, box.c2 + 1)?.bl, plain.v)}`,
        // [/feature:cellformat]
        ...(tall === 1 && sheet.rows?.[r] ? [`height:${Math.min(900, Math.round(sheet.rows[r]))}px`, ...(s?.va ? [] : ['vertical-align:bottom'])] : []),
        // [feature:cellformat]
        ...(s?.al === 'justify' || s?.al === 'dist' ? ['text-align:justify', ...(s.al === 'dist' ? ['text-align-last:justify'] : [])] : [`text-align:${al}`]), ...(s?.dd || s?.du ? [`background-image:${diagonalFill(s)}`] : []),
        // [feature:cellformat:else]
        // `text-align:${al}`,
        // [/feature:cellformat]
        ...(num ? ['white-space:nowrap'] : []), ...(s?.bg ? [`background-color:${s.bg}`] : []), ...(isError(v) ? ['color:#c4314b'] : formatColor(v, s?.nf) ?? s?.c ? [`color:${formatColor(v, s?.nf) ?? s?.c}`] : []), ...(s?.va ? [`vertical-align:${s.va}`] : []),
        ...(s?.b ? ['font-weight:700'] : []), ...(s?.i ? ['font-style:italic'] : []), ...(decoration(s) ? [`text-decoration:${decoration(s)}`] : []),
        ...(s?.ff ? [`font-family:"${s.ff}"`] : []), ...(s?.fs ? [`font-size:${s.fs}pt`] : []),
      ].join(';')
      const plainLines = text.split('\n').flatMap((x, i): (DOMOutputSpec | string)[] => i ? [['br'], x] : x ? [x] : [])
      // [feature:cellformat]
      // Hoch- und tiefgestellt, durchgestrichen neben doppelter Unterstreichung: eigenes Element um den Text
      const raised = s?.vp && text ? [['span', { style: `vertical-align:${s.vp === 'sup' ? 'super' : 'sub'};font-size:65%;line-height:0` }, ...plainLines] as unknown as DOMOutputSpec] : plainLines, lines = struck(s) && text ? [['span', { style: 'text-decoration:line-through' }, ...raised] as unknown as DOMOutputSpec] : raised
      // [feature:cellformat:else]
      // const lines = plainLines
      // [/feature:cellformat]
      const href = text && o.links?.[key], inner = href && isOutside(href) ? [['a', { href }, ...lines] as unknown as DOMOutputSpec] : lines
      tds.push(['td', { style: css, ...(box.c2 > c ? { colspan: String(box.c2 - c + 1) } : {}), ...(tall > 1 ? { rowspan: String(tall) } : {}), ...(o.edit ? { ...(live ? { 'data-k': key } : {}), ...(priv.has(c) ? { class: 'dm-priv' } : {}) } : {}) }, ...inner] as unknown as DOMOutputSpec)
    }
    return ['tr', ...(live ? merges.list.some(m => i > 0 && m.r1 < r && m.r2 >= r && drawn[i - 1] >= m.r1) ? [{ class: 'dm-inside' }] : [] : [{ class: 'dm-gap dm-again', 'aria-hidden': 'true' }]), ...tds] as unknown as DOMOutputSpec
  }
  for (const [i, r] of drawn.entries()) {
    for (const g of o.gaps ?? []) if (g.row === i) {
      body.push(['tr', { class: 'dm-gap' }, ['td', { colspan: String(cols), style: `height:${g.height - (g.head ?? 0)}px` }]])
      if (g.head) for (let h = 0; h < head; h++) if (!hidden.has(h)) body.push(line(h, false))
    }
    ;(r < head ? top : body).push(line(r, true))
  }
  return ['table', { class: 'dm-calc', style: `width:${total}px;max-width:100%`, ...(o.data ? { 'data-calc': o.data } : {}) },
    ['colgroup', ...widths.map(w => ['col', { style: `width:${Math.round(w / total * 10000) / 100}%` }] as DOMOutputSpec)], ...(top.length ? [['thead', ...top]] : []), ['tbody', ...body]] as unknown as DOMOutputSpec
}
/** Für Druck und Zwischenablage: nie mit internen Spalten oder ausgefilterten Zeilen */
export function publicSpec(a: CalcAttrs, bare = false, links?: Record<string, string>): DOMOutputSpec {
  const p = publish(a, true)?.attrs
  return p ? calcSpec(p, { data: JSON.stringify(p), bare, links }) : ['div']
}
export function publicText(a: CalcAttrs): string {
  const p = publish(a, true)?.attrs
  if (!p) return ''
  const { rows, cols } = sizeOf(p)
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_x, c) => cellText(p, keyOf(r, c)).replace(/[\t\n]/g, ' ')).join('\t')).join('\n')
}
/** In diesem Fenster kopierte Tabellen samt interner Spalten und ausgefilterter Zeilen; nach außen geht nur die Nummer */
const kept = new Map<string, CalcAttrs>()
export function keep(a: CalcAttrs): string { const id = newFileId(); kept.set(id, a); if (kept.size > 20) kept.delete(kept.keys().next().value!); return id }
/** Aus eingefügtem HTML; false: keine gültige Tabelle */
export function readCalc(el: HTMLElement, id: () => string): CalcAttrs | false {
  const own = kept.get(el.dataset.keep ?? '')
  if (own) return own
  try {
    const x = JSON.parse(el.dataset.calc!)
    if (!Array.isArray(x.table?.sheets) || x.table.sheets.length !== 1 || !isObject(x.table.sheets[0]?.cells)) return false
    const table = { ...x.table, sheets: [tidySheet(x.table.sheets[0])] }, size = { rows: int(1, CALC_ROWS)(x.rows) ? x.rows : 1, cols: int(1, CALC_COLS)(x.cols) ? x.cols : 1 }
    if (!okTable(table) || !fits({ table, ...size })) return false
    return { id: typeof x.id === 'string' && /^[a-z0-9]{4,40}$/.test(x.id) ? x.id : id(), table, priv: okPriv(x.priv) ? x.priv : [], ...size, lines: ['all', 'rows', 'none'].includes(x.lines) ? x.lines : 'all' }
  } catch { return false }
}
