// Was ein Excel-Blatt neben den Zellen hat: Zeilenhöhen, Fixierung, verbundene Zellen und Filter, in beide Richtungen.
import { boxOf, colName, isError, keyOf, type Lang, dayParts, parse, parseKey, type Value } from '../formula.ts'
import type { Box } from '../grid.ts'
import { hiddenSet, type Span, tidySpans, withSpans } from '../hide.ts'
import { filterEnd, filterKey, hiddenRows } from '../rows.ts'
import { isDay, MAX_COLS, MAX_ROWS, type NumberFormat, type Sheet, show, type Table } from '../table.ts'
import type { Notes } from './notes.ts'
import { attr, escAttr, flag } from './xml.ts'

type Vals = Map<string, Value>
/** Höhe in Pixeln, Grenzen wie beim Ziehen im Editor; Excel lässt höchstens 409 Punkt zu */
const heightPx = (pt: number) => Math.max(12, Math.min(600, Math.round(pt * 4 / 3)))
const MAX_MERGES = 2000, MAX_FROZEN = 100
const area = (ref: string | undefined): Box | null => {
  if (!/^\$?[A-Z]+\$?\d+(:\$?[A-Z]+\$?\d+)?$/i.test(ref ?? '')) return null
  try { const r = parse(ref!).refs[0], b = boxOf(r, MAX_ROWS); return { r1: b.r1, r2: b.r2, c1: b.c1, c2: b.c2 } } catch { return null }
}

/** vals: angekreuzte Werte als angezeigter Text, Datumsangaben als „d2026-12-15“, „d2026-12“ oder „d2026“; null: andere Regel (Vergleich, Farbe, Zeitraum …) */
interface Rule { col: number; vals: Set<string> | null; blank: boolean }
interface FoundFilter { box: Box; rules: Rule[] }
// [feature:tableformat]
/** Filter eines Tabellenbereichs; buttons: Knöpfe sind zu sehen, mixed: nicht alle; hide steht nach LayoutReader.finish() fest */
export interface TabFilter { f: FoundFilter; buttons: boolean; mixed: boolean; hide?: Record<string, string[]>
}
// [/feature:tableformat]

export class LayoutReader {
  readonly hidden = new Set<number>()
  // [feature:tableformat]
  /** Filter der Tabellenbereiche auf diesem Blatt */
  readonly tabs: TabFilter[] = []
  get found(): FoundFilter | undefined { return this.filters[0] }
  // [/feature:tableformat]
  private readonly filters: FoundFilter[] = []
  private top = { row: 0, col: 0 }
  private views = 0
  private over = false
  private col = -1
  private readonly sheet: Sheet
  private readonly notes: Notes
  constructor(sheet: Sheet, notes: Notes) { this.sheet = sheet; this.notes = notes }

  /** true: Das Element gehört hierher. row: Zeile, zu der ein Element <row> gehört */
  open(n: string, a: string, row: number): boolean {
    const { sheet, notes } = this
    // Eigene Ansichten einzelner Benutzer führen eine zweite Fixierung und einen zweiten Filter; danach folgen noch die verbundenen Zellen
    if (n === 'customSheetViews') this.over = true
    else if (n === 'table') this.over = false
    else if (this.over && n !== 'mergeCell') return false
    else if (n === 'row') {
      const ht = Number(attr(a, 'ht'))
      if (row >= MAX_ROWS) return true
      if (flag(a, 'hidden')) this.hidden.add(row)
      // Ohne customHeight hat Excel die Höhe aus dem Inhalt berechnet, das geschieht hier ebenso
      if (flag(a, 'customHeight') && ht > 0) (sheet.rows ??= {})[row] = heightPx(ht)
    } else if (n === 'sheetView') { this.views++; try { this.top = parseKey((attr(a, 'topLeftCell') ?? 'A1').toUpperCase()) } catch { this.top = { row: 0, col: 0 } } }
    else if (n === 'pane') {
      if (this.views > 1 || !/^frozen/.test(attr(a, 'state') ?? '')) return true
      // Ist das Blatt beim Fixieren gerollt, beginnt der feste Teil nicht bei A1
      const part = (k: string, from: number) => { const x = Math.round(Number(attr(a, k) ?? 0)); return x > 0 ? from + x : 0 }, r = part('ySplit', this.top.row), c = part('xSplit', this.top.col)
      if (r > MAX_FROZEN || c > MAX_FROZEN) notes.add('frozen', sheet.name); else if (r || c) sheet.freeze = { r, c }
    } else if (n === 'mergeCell') {
      const ref = attr(a, 'ref'), b = area(ref), m = sheet.merges ??= {}
      if (!b || b.r2 >= MAX_ROWS || b.c2 >= MAX_COLS || Object.keys(m).length >= MAX_MERGES) notes.add('merged', `${sheet.name}!${ref ?? ''}`)
      else if (b.r2 > b.r1 || b.c2 > b.c1) m[keyOf(b.r1, b.c1)] = [b.r2 - b.r1 + 1, b.c2 - b.c1 + 1]
    } else if (n === 'autoFilter') { const b = area(attr(a, 'ref')); this.col = -1; if (b && b.r1 < MAX_ROWS && b.c1 < MAX_COLS) this.filters.push({ box: { ...b, r2: Math.min(b.r2, MAX_ROWS - 1), c2: Math.min(b.c2, MAX_COLS - 1) }, rules: [] }) }
    else if (n === 'filterColumn') this.col = Number(attr(a, 'colId') ?? -1)
    else {
      const f = this.filters[this.filters.length - 1], rule = f?.rules[f.rules.length - 1]
      if (n === 'filters') this.add({ vals: new Set(), blank: flag(a, 'blank') })
      else if (n === 'filter') rule?.vals?.add((attr(a, 'val') ?? '').toLowerCase())
      else if (n === 'dateGroupItem') rule?.vals?.add('d' + ['year', 'month', 'day'].map(k => attr(a, k)).filter(Boolean).join('-'))
      else if (/^(customFilters|top10|dynamicFilter|colorFilter|iconFilter)$/.test(n)) this.add({ vals: null, blank: false })
      else return false
    }
    return true
  }
  private add(r: Omit<Rule, 'col'>) { const f = this.filters[this.filters.length - 1]; if (f && this.col >= 0) f.rules.push({ ...r, col: f.box.c1 + this.col }) }

  /** Am Ende eines Blatts. cached: gespeicherte Ergebnisse der Formeln */
  finish(cached: Vals, lang: Lang) {
    const { sheet, notes, filters, hidden } = this
    if (sheet.merges && !Object.keys(sheet.merges).length) delete sheet.merges
    const f = filters[0], done = new Set<number>()
    if (filters.length > 1) notes.add('filters', sheet.name, filters.length - 1)
    if (f) {
      const { r1, r2, c1, c2 } = f.box, vals = new Map<string, Value>(Object.entries(sheet.cells).map(([k, c]) => [k, cached.get(k) ?? c.v ?? null]))
      sheet.filter = { r: r1, r2, c1, c2 }
      if (f.rules.length) {
        let shared = false
        shared = this.tabs.some(x => x.f.rules.length) // [feature:tableformat]
        const end = Math.max(r2, filterEnd(sheet, vals, sheet.filter)), hide = this.keysFor(f, vals, end, lang, shared)
        for (let r = r1 + 1; r <= end; r++) if (hidden.has(r)) done.add(r)
        if (!hide) notes.add('filter', sheet.name)
        else if (Object.keys(hide).length) { sheet.filter.hide = hide; if (f.rules.some(x => !x.vals)) notes.add('filterRule', sheet.name) }
      }
    }
    // [feature:tableformat]
    if (this.tabs.length) {
      const vals = new Map<string, Value>(Object.entries(sheet.cells).map(([k, c]) => [k, cached.get(k) ?? c.v ?? null]))
      for (const x of this.tabs) {
        if (!x.f.rules.length) continue
        const hide = this.keysFor(x.f, vals, x.f.box.r2, lang, this.tabs.filter(y => y.f.rules.length).length + (f?.rules.length ? 1 : 0) > 1)
        for (let r = x.f.box.r1 + 1; r <= x.f.box.r2; r++) if (hidden.has(r)) done.add(r)
        if (!hide) notes.add('filter', sheet.name)
        else if (Object.keys(hide).length) { x.hide = hide; if (x.f.rules.some(y => !y.vals)) notes.add('filterRule', sheet.name) }
      }
    }
    // [/feature:tableformat]
    // Was kein Filter erklärt, ist von Hand ausgeblendet
    sheet.hidden = withSpans(sheet.hidden, 'row', tidySpans([...hidden].filter(r => !done.has(r)).map((r): Span => [r, r])))
    if (!sheet.hidden) delete sheet.hidden
  }
  /** Ausgeblendete Werte je Spalte, abgelesen an den ausgeblendeten Zeilen; null: lässt sich so nicht ausdrücken. */
  private keysFor(f: FoundFilter, vals: Vals, end: number, lang: Lang, shared = false): Record<string, string[]> | null {
    const rows = Array.from({ length: end - f.box.r1 }, (_, i) => f.box.r1 + 1 + i), at = (r: number, c: number) => vals.get(keyOf(r, c)), key = (r: number, c: number) => filterKey(at(r, c))
    // Blenden mehrere Spalten aus, sagt erst die Liste der angekreuzten Werte, welche von ihnen es war
    const listed = (x: Rule, r: number) => {
      const v = at(r, x.col), nf = this.sheet.cells[keyOf(r, x.col)]?.s?.nf
      if (v == null || v === '') return x.blank
      if (typeof v === 'number' && isDay(nf)) { const { y, m, d } = dayParts(Math.floor(v)), p = [y, m + 1, d]; if ([1, 2, 3].some(n => x.vals?.has('d' + p.slice(0, n).join('-')))) return true }
      return !!x.vals && [String(isError(v) ? v.err : v), show(v, nf, lang), show(v, nf, 'en')].some(s => x.vals!.has(s.toLowerCase()))
    }
    for (const strict of shared || f.rules.length > 1 ? [true, false] : [false]) {
      const out: Record<string, string[]> = {}
      for (const x of f.rules) {
        const open = new Set(rows.filter(r => !this.hidden.has(r)).map(r => key(r, x.col)))
        const l = [...new Set(rows.filter(r => this.hidden.has(r) && !(strict && x.vals && listed(x, r))).map(r => key(r, x.col)))].filter(k => !open.has(k))
        if (l.length) out[x.col] = l
      }
      const off = (r: number) => f.rules.some(x => out[x.col]?.includes(key(r, x.col)))
      // Eine Zeile kann auch der Filter einer Tabelle daneben ausblenden
      if (rows.every(r => off(r) === this.hidden.has(r) || strict && shared && !off(r))) return out
    }
    return null
  }
}
/** Nach dem Nachrechnen: Trifft ein Filter andere Zeilen als in Excel, gilt er ohne Auswahl. */
export function checkFilters(t: Table, values: Record<string, Vals>, read: Map<string, LayoutReader>, notes: Notes) {
  const now = hiddenRows(t, values)
  for (const s of t.sheets) {
    const set = now[s.id], file = read.get(s.id)!.hidden
    if (set && s.filter && ([...set].some(r => !file.has(r)) || [...file].some(r => !set.has(r) && r > s.filter!.r && r <= filterEnd(s, values[s.id], s.filter!)))) { delete s.filter.hide; notes.add('filter', s.name) }
  }
}

// ---------------- Schreiben ----------------

const ref = (b: Box, abs = '') => [[b.r1, b.c1], [b.r2, b.c2]].map(([r, c]) => `${abs}${colName(c)}${abs}${r + 1}`).join(':')

export interface LayoutXml {
  /** Zeilen, die auch ohne Zellen in die Datei gehören */ rows: number[]; row: (r: number) => string
  /** in sheetFormatPr */ rest: string
  /** vor sheetViews */ pr: string; /** in sheetView */ pane: string; /** nach sheetData */ autoFilter: string; /** nach autoFilter */ after: string
  /** Bereich des Filters für den Namen, den Excel dazu führt */ filter: string | null
}
/** Filterknöpfe über box (Überschriften und Daten) mit den angekreuzten Werten; hide: ausgeblendete Werte je Spalte */
export function autoFilter(s: Sheet, vals: Vals, box: Box, hide: Record<string, string[]>, lang: Lang): string {
  const cols = Object.entries(hide).filter(([k]) => Number(k) >= box.c1 && Number(k) <= box.c2).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, off]) => {
    const col = Number(k), not = new Set(off), seen = new Set<string>(), list: string[] = []
    let blank = false
    for (let i = box.r1 + 1; i <= box.r2; i++) {
      const v = vals.get(keyOf(i, col)), key = filterKey(v)
      if (not.has(key)) continue
      if (key === '') blank = true; else { const x = shown(v as Exclude<Value, null>, s.cells[keyOf(i, col)]?.s?.nf, lang); if (!seen.has(x)) { seen.add(x); list.push(x) } }
    }
    // Datumsgruppen stehen nach den einzelnen Werten
    return `<filterColumn colId="${col - box.c1}"><filters${blank ? ' blank="1"' : ''}>${list.sort((a, b) => Number(a.startsWith('<d')) - Number(b.startsWith('<d'))).join('')}</filters></filterColumn>`
  })
  return `<autoFilter ref="${ref(box)}"${cols.length ? `>${cols.join('')}</autoFilter>` : '/>'}`
}
export function writeLayout(s: Sheet, vals: Vals, hidden: Set<number>, lang: Lang): LayoutXml {
  const heights = new Map(Object.entries(s.rows ?? {}).map(([k, h]) => [Number(k), h] as const).filter(([, h]) => h > 0)), { r, c } = s.freeze ?? { r: 0, c: 0 }
  const which = r && c ? 'bottomRight' : r ? 'bottomLeft' : 'topRight', merges = Object.entries(s.merges ?? {}).map(([k, [h, w]]) => { const p = parseKey(k); return ref({ r1: p.row, c1: p.col, r2: p.row + h - 1, c2: p.col + w - 1 }) })
  let filter = '', box: Box | null = null
  if (s.filter) {
    const f = s.filter; box = { r1: f.r, r2: Math.max(f.r, filterEnd(s, vals, f)), c1: f.c1, c2: f.c2 }
    filter = autoFilter(s, vals, box, f.hide ?? {}, lang)
  }
  // Bis zum Ende ausgeblendet: Excel merkt sich das für alle Zeilen ohne eigenen Eintrag, dafür braucht jede sichtbare einen
  const off = hiddenSet(s.hidden?.row), tail = s.hidden?.row?.find(x => x[1] === MAX_ROWS - 1)?.[0], own = tail === undefined ? [...off] : [...off].filter(i => i < tail), seen = tail === undefined ? [] : Array.from({ length: tail }, (_, i) => i)
  return {
    rows: [...heights.keys(), ...hidden, ...own, ...seen], rest: tail === undefined ? '' : ' zeroHeight="1"',
    row: i => `${hidden.has(i) || off.has(i) ? ' hidden="1"' : ''}${heights.has(i) ? ` ht="${Math.min(409, heights.get(i)! * .75)}" customHeight="1"` : ''}`,
    pr: hidden.size ? '<sheetPr filterMode="1"/>' : '',
    pane: r || c ? `<pane${c ? ` xSplit="${c}"` : ''}${r ? ` ySplit="${r}"` : ''} topLeftCell="${keyOf(r, c)}" activePane="${which}" state="frozen"/><selection pane="${which}"/>` : '',
    autoFilter: filter, after: (merges.length ? `<mergeCells count="${merges.length}">${merges.map(x => `<mergeCell ref="${x}"/>`).join('')}</mergeCells>` : ''),
    filter: box && ref(box, '$'),
  }
}
/** Ein angekreuzter Wert: Excel vergleicht mit dem angezeigten Text, bei Datumsangaben mit dem Tag. Tag 0 (00.01.1900) steht als Text da: Eine Datei mit day="0" öffnet Excel nicht. */
function shown(v: Exclude<Value, null>, nf: NumberFormat | undefined, lang: Lang): string {
  if (typeof v === 'number' && Math.floor(v) !== 0 && isDay(nf) && (nf?.k === 'date' || Number.isInteger(v))) { const { y, m, d } = dayParts(Math.floor(v)); return `<dateGroupItem year="${y}" month="${m + 1}" day="${d}" dateTimeGrouping="day"/>` }
  return `<filter val="${escAttr(isError(v) ? v.err : typeof v === 'boolean' ? String(v).toUpperCase() : show(v, nf, lang))}"/>`
}
