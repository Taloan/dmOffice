// Datenüberprüfung in Excel-Dateien: lesen in beiden Schreibweisen (dataValidations und die Erweiterung x14 in extLst), schreiben als dataValidations.
import { type Area, cornerOf, parseAreas } from '../areas.ts'
import { assign, type Check, type CheckKind, type CheckRule, type Compare, type Item, itemsOf, MAX_ITEMS, newCheckId, ruleFormula } from '../checks.ts'
import { withSheets } from '../compute.ts'
import { colName, keyOf, quoteSheet } from '../formula.ts'
import { apply, freeName, MAX_COLS, MAX_ROWS, type Sheet, type Table, type Values } from '../table.ts'
import { type Book, resolveNames } from './checkNames.ts'
import type { Notes } from './notes.ts'
import { attr, esc, escAttr, flag, unescapeX } from './xml.ts'

const XL_ROWS = 1048576, XL_COLS = 16384
const TYPES: Record<string, CheckKind> = { none: 'any', list: 'list', decimal: 'num', whole: 'int', date: 'date', time: 'time', textLength: 'len', custom: 'formula' }
export const OPS: Record<string, Compare> = { between: 'between', notBetween: 'outside', equal: '=', notEqual: '<>', greaterThan: '>', lessThan: '<', greaterThanOrEqual: '>=', lessThanOrEqual: '<=' }
export const back = <T extends string>(m: Record<string, T>) => Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a])) as Record<T, string>

interface Raw { a: string; sqref: string; f1: string; f2: string }
export const ownAreas = (sqref: string): Area[] => (parseAreas(sqref, XL_ROWS, XL_COLS) ?? []).flatMap(([r1, c1, r2, c2]): Area[] => r1 >= MAX_ROWS || c1 >= MAX_COLS ? [] : [[r1, c1, Math.min(r2, MAX_ROWS - 1), Math.min(c2, MAX_COLS - 1)]])
/** Erste Fundstelle, so wie sie sich im Blatt zeigen lässt */
export const placeOf = (sheet: string, sqref: string) => `${sheet}!${sqref.trim().split(/\s+/)[0].replace(/\$/g, '') || 'A1'}`
/** Ecke der Datei, auch wenn sie außerhalb der größten Tabelle liegt */
export const baseOf = (sqref: string) => cornerOf(parseAreas(sqref, XL_ROWS, XL_COLS) ?? [])

/** Sammelt die Regeln eines Blatts; aufgelöst werden sie, wenn alle Blätter, Namen und Tabellenbereiche bekannt sind. */
export class CheckReader {
  readonly found: Raw[] = []
  private now: Raw | null = null
  private part: 'f1' | 'f2' | 'sqref' | null = null
  open(n: string, a: string): boolean {
    if (n === 'dataValidation') { this.now = { a, sqref: attr(a, 'sqref') ?? '', f1: '', f2: '' }; this.found.push(this.now) }
    else if (!this.now) return false
    else if (n === 'formula1') this.part = 'f1'; else if (n === 'formula2') this.part = 'f2'; else if (n === 'sqref') this.part = 'sqref'
    return true
  }
  text(s: string): boolean { if (!this.now) return false; if (this.part) this.now[this.part] += s; return true }
  close(n: string): boolean {
    if (!this.now) return false
    if (n === 'dataValidation') { this.now = null; this.part = null } else if (n === 'formula1' || n === 'formula2' || n === 'sqref') this.part = null
    return true
  }

  finish(sheet: Sheet, book: Book, read: (f: string) => { f: string | null }, notes: Notes) {
    for (const x of this.found) {
      const at = placeOf(sheet.name, x.sqref), on = ownAreas(x.sqref), type = attr(x.a, 'type') ?? 'none', k = TYPES[type]
      if (!on.length || !k) { notes.add('validation', at); continue }
      const corner = baseOf(x.sqref), text = (n: string) => unescapeX(attr(x.a, n) ?? '').replace(/\r\n?/g, '\n'), rule: CheckRule = { k }
      const formula = (s: string) => { const r = resolveNames(unescapeX(s), sheet.name, book)
        if (r.fixed) notes.add('validationFixed', at); return read(r.f).f }
      if (k === 'list') {
        const fixed = /^\s*"((?:[^"]|"")*)"\s*$/s.exec(x.f1)
        if (fixed) rule.list = fixed[1].replace(/""/g, '"').split(',').map(s => s.trim()).filter(Boolean).slice(0, MAX_ITEMS).map(literal)
        else { const f = formula(x.f1); if (!f || /#REF!/.test(f)) { notes.add(/#REF!/.test(f ?? x.f1) ? 'validationGone' : 'validation', at); continue } rule.a = f
        }
      } else if (k !== 'any') {
        const a = formula(x.f1), b = x.f2.trim() ? formula(x.f2) : undefined, op = OPS[attr(x.a, 'operator') ?? 'between'] ?? 'between'
        if (!a || b === null) { notes.add('validation', at); continue }
        rule.a = a; if (b !== undefined) rule.b = b
        if (k !== 'formula') rule.op = op
      }
      if (rule.a) rule.at = keyOf(corner.row, corner.col)
      if (!flag(x.a, 'allowBlank') && k !== 'any') rule.full = true
      if (k === 'list' && flag(x.a, 'showDropDown')) rule.quiet = true
      if (flag(x.a, 'showInputMessage')) { const h = text('prompt'), t = text('promptTitle'); if (h) rule.hint = h; if (t) rule.hintTitle = t }
      if (!flag(x.a, 'showErrorMessage')) rule.bad = 'off'
      else { const s = attr(x.a, 'errorStyle'); if (s === 'warning') rule.bad = 'warn'; else if (s === 'information') rule.bad = 'info'; const m = text('error'), t = text('errorTitle'); if (m) rule.msg = m; if (t) rule.msgTitle = t }
      if (k === 'any' && !rule.hint && !rule.hintTitle) continue
      // Über die Einzelschritte, damit jede Zelle höchstens eine Regel hat
      for (const op of assign(sheet.id, on, newCheckId(), rule)) Object.assign(sheet, apply({ format: 'dmtable', version: 1, sheets: [sheet] }, op).sheets[0])
    }
  }
}
/** Feste Werte stehen als Text in der Datei; Zahlen werden beim Auswählen zu Zahlen */
const literal = (s: string): Item => ({ v: /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(s) ? Number(s) : s })

// ---------------- Schreiben ----------------

const name = (a: Area) => { const r2 = a[2] >= MAX_ROWS - 1 ? XL_ROWS : a[2] + 1; return a[0] === a[2] && a[1] === a[3] ? keyOf(a[0], a[1]) : `${keyOf(a[0], a[1])}:${colName(a[3])}${r2}` }
export const sqrefOf = (on: Area[]) => [...on].sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(name).join(' ')
/** Blatt, auf dem feste Listen stehen, die Excel nicht in die Regel selbst schreiben kann; beim Einlesen werden sie wieder zu festen Listen */
export const LISTS = '_dmOffice'

const direct = (list: Item[]) => {
  const texts = list.map(i => String(i.v)), all = texts.join(',')
  return all.length <= 255 && texts.every((t, i) => t.trim() === t && !/[,"\n]/.test(t) && !list[i].nf && typeof list[i].v !== 'boolean' && literal(t).v === list[i].v) ? `"${all}"` : null
}
/** Feste Listen, die nicht in die Regel passen (Komma im Text, Datum, über 255 Zeichen), stehen je in einer Spalte eines ausgeblendeten Blatts. */
export function withLists(t: Table, values: Values): { t: Table; values: Values } {
  const cols: string[] = [], own: Sheet = { id: '_lists', name: t.sheets.some(s => s.name === LISTS) ? freeName(t, LISTS) : LISTS, cells: {}, state: 'hidden' }, vals: Values[string] = new Map()
  const move = (x: Check): Check => {
    if (!x.list?.length || direct(x.list) !== null) return x
    const key = JSON.stringify(x.list), { list, ...rest } = x
    let c = cols.indexOf(key)
    if (c < 0) { c = cols.push(key) - 1; list.forEach((i, r) => { const k = keyOf(r, c); own.cells[k] = { v: i.v, ...(i.nf ? { s: { nf: i.nf } } : {}) }; vals.set(k, i.v) }) }
    return { ...rest, a: `${quoteSheet(own.name)}!$${colName(c)}$1:$${colName(c)}$${list.length}` }
  }
  const sheets = t.sheets.map(s => s.checks ? { ...s, checks: Object.fromEntries(Object.entries(s.checks).map(([id, x]) => [id, move(x)])) } : s)
  return cols.length ? { t: { ...t, sheets: [...sheets, own] }, values: withSheets(values, { [own.id]: vals }) } : { t, values }
}
/** write: Formel für die Datei, geschrieben für die Zelle p */
export function writeChecks(s: Sheet, write: (f: string, p: { row: number; col: number }) => string | null, notes: Notes): string {
  const out: string[] = []
  for (const x of Object.values(s.checks ?? {})) { const rule = oneRule(x, write); if (rule) out.push(rule); else notes.add('exportCheck', `${s.name}!${name(x.on[0])}`)
    // Beim nächsten Öffnen gälte die Liste als verloren und die Datei wäre gesperrt: Das gehört gleich gesagt
  }
  return out.length ? `<dataValidations count="${out.length}">${out.join('')}</dataValidations>` : ''
}
function oneRule(x: Check, write: (f: string, p: { row: number; col: number }) => string | null): string | null {
  const corner = cornerOf(x.on), f = (k: 'a' | 'b') => { const y = ruleFormula(x, k, corner); return y === undefined ? '' : write(y, corner) }
  const a = x.list ? x.list.length ? direct(x.list) : null : (
    f('a')), b = !x.list && (x.op === undefined || x.op === 'between' || x.op === 'outside') ? f('b') : ''
  if (a === null || b === null || x.k !== 'any' && !a) return null
  const text = (n: string, v: string | undefined, max: number) => v ? ` ${n}="${escAttr(v.slice(0, max))}"` : ''
  return `<dataValidation${x.k === 'any' ? '' : ` type="${back(TYPES)[x.k]}"`}${x.bad === 'warn' ? ' errorStyle="warning"' : x.bad === 'info' ? ' errorStyle="information"' : ''}${x.op && x.op !== 'between' ? ` operator="${back(OPS)[x.op]}"` : ''}${x.full ? '' : ' allowBlank="1"'}${x.quiet ? ' showDropDown="1"' : ''}${(x.hint || x.hintTitle)
    ? ' showInputMessage="1"' : ''}${x.bad === 'off' ? '' : ' showErrorMessage="1"'
    }${text('errorTitle', x.msgTitle, 32)}${text('error', x.msg, 225)}${text('promptTitle', x.hintTitle, 32)}${text('prompt', x.hint, 255)} sqref="${sqrefOf(x.on)}"${a ? `><formula1>${esc(a)}</formula1>${b ? `<formula2>${esc(b)}</formula2>` : ''}</dataValidation>` : '/>'}`
}
/** Feste Listen vom eigenen Blatt zurück in die Regeln holen; das Blatt entfällt */
export function dropLists(t: Table, values: Values) {
  const own = t.sheets.find(s => s.name === LISTS)
  if (!own || t.sheets.length < 2) return
  const used = t.sheets.some(s => s !== own && Object.values(s.cells).some(c => c.f?.includes(LISTS + '!')))
  if (used) return
  for (const s of t.sheets) for (const x of Object.values(s.checks ?? {})) if (x.k === 'list' && x.a?.startsWith(LISTS + '!')) { x.list = itemsOf(t, values, s, x, { row: x.on[0][0], col: x.on[0][1] }); delete x.a; delete x.at }
  t.sheets = t.sheets.filter(s => s !== own)
}
