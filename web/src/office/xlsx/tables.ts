// [feature:tableformat]
// Tabellen (Tabellenbereiche) einer Excel-Datei über Name, Lage und Vorlage hinaus: Filter je Tabelle, berechnete Spalten, gemerkte Summenzeile
import { keyOf, moveFormula, parseTab } from '../formula.ts'
import { findName } from '../names.ts'
import { hiddenRows } from '../rows.ts'
import { bakedStyles } from '../tableLook.ts'
import { spotOf, spotsOf } from '../tabRows.ts'
import { columnLine, totalFormula } from '../tabOps.ts'
import type { TabCol } from '../tabSteps.ts'
import type { Cell, Sheet, Table, Values } from '../table.ts'
import { type Book, readFormula, type Target, writeFormula } from './formulas.ts'
import { autoFilter, LayoutReader, type TabFilter } from './layout.ts'
import type { Notes } from './notes.ts'
import { attr, esc, escAttr, flag, unescapeX } from './xml.ts'

/** Funktionen der Summenzeile, wie Excel sie in der Tabelle nennt */
const FNS: Record<string, string> = { 101: 'average', 102: 'countNums', 103: 'count', 104: 'max', 105: 'min', 107: 'stdDev', 109: 'sum', 110: 'var' }
const NUMBER = new Map(Object.entries(FNS).map(([n, f]) => [f.toLowerCase(), Number(n)])), low = (s: string) => s.toLowerCase()

// ---------------- Lesen ----------------

interface Column { name: string; fn?: string; label?: string; calc?: string; total?: string }
/** Liest einen Teil xl/tables/tableN.xml */
export class TableReader {
  name = ''; cols: Column[] = []; total = false; filter: TabFilter | null = null
  private buttons = 0; private hidden = 0; private out: 'calc' | 'total' | null = null
  private readonly inner: LayoutReader
  constructor(sheet: Sheet, notes: Notes) { this.inner = new LayoutReader(sheet, notes) }
  open(n: string, a: string) {
    if (n === 'table') { if (this.name) return; /* x14:table: Alternativtext */ this.name = unescapeX(attr(a, 'displayName') ?? attr(a, 'name') ?? ''); this.total = Number(attr(a, 'totalsRowCount') ?? 0) > 0 }
    else if (n === 'tableColumn') this.cols.push({ name: unescapeX(attr(a, 'name') ?? ''), fn: attr(a, 'totalsRowFunction'), ...(attr(a, 'totalsRowLabel') !== undefined ? { label: unescapeX(attr(a, 'totalsRowLabel')!) } : {}) })
    else if (n === 'calculatedColumnFormula' || n === 'totalsRowFormula') this.out = n[0] === 'c' ? 'calc' : 'total'
    else { if (n === 'filterColumn') { this.buttons++; if (flag(a, 'hiddenButton')) this.hidden++ } this.inner.open(n, a, -1) }
  }
  text(s: string) { const c = this.cols[this.cols.length - 1]; if (this.out && c) c[this.out] = (c[this.out] ?? '') + s }
  close(n: string) {
    if (n === 'calculatedColumnFormula' || n === 'totalsRowFormula') this.out = null
    if (n === 'table') { const f = this.inner.found; if (f) this.filter = {
      f, buttons: this.hidden < f.box.c2 - f.box.c1 + 1, mixed: this.hidden > 0 && this.hidden < f.box.c2 - f.box.c1 + 1 } }
  }
}
/** Nach dem Eintragen der Namen: Gelesenes an die Tabellen hängen. sheets: Nummer des Blatts in der Mappe */
export function finishTables(t: Table, list: { x: TableReader; sheet: number; name: string }[], book: Book, notes: Notes) {
  for (const { x, sheet, name } of list) {
    const k = findName(t.names, x.name), n = k === undefined ? undefined : t.names![k], at = k === undefined ? null : spotOf(t, k)
    if (!n?.cols || !at || k === undefined) continue
    const col: Record<string, TabCol> = {}, hide = x.filter?.hide ?? {}
    if (x.filter && at.head >= 0 && (x.filter.buttons || Object.keys(hide).length)) { n.fb = true; if (x.filter.mixed) notes.add('filter', name) }
    x.cols.slice(0, n.cols.length).forEach((c, i) => {
      const y: TabCol = {}, h = n.fb && hide[at.box.c1 + i], any = () => { for (let r = at.r1; r <= at.r2; r++) if (at.sheet.cells[keyOf(r, at.box.c1 + i)]?.f !== undefined) return true; return false }
      if (h && h.length) y.h = h
      if (c.calc !== undefined && any()) y.k = true
      if (!x.total) {
        const f = c.fn && NUMBER.get(low(c.fn)), own = c.total !== undefined ? readFormula(unescapeX(c.total), book, { sheet, row: at.box.r2 + 1, col: at.box.c1 + i }, false).f : null
        if (f) y.t = { f: totalFormula(k, n.cols![i], f) }; else if (own != null) y.t = { f: own }; else if (c.label !== undefined) y.t = { v: c.label }
      }
      if (Object.keys(y).length) col[i] = y
    })
    if (Object.keys(col).length) n.col = col
  }
}
/** Nach dem Nachrechnen: Blendet ein Filter andere Zeilen aus als in Excel, gilt er ohne Auswahl */
export function checkTableFilters(t: Table, values: Values, read: Map<string, LayoutReader>, notes: Notes) {
  const now = hiddenRows(t, values)
  for (const x of spotsOf(t)) {
    const file = read.get(x.sheet.id)?.hidden, set = now[x.sheet.id]
    if (!file || !Object.values(x.n.col ?? {}).some(c => c.h)) continue
    let same = true
    for (let r = x.r1; same && r <= x.r2; r++) same = file.has(r) === !!set?.has(r)
    if (same) continue
    for (const [i, c] of Object.entries(x.n.col!)) { delete c.h; if (!Object.keys(c).length) delete x.n.col![i] }
    if (!Object.keys(x.n.col!).length) delete x.n.col
    notes.add('filter', x.sheet.name)
  }
}

// ---------------- Schreiben ----------------

/** Filterknöpfe einer Tabelle als <autoFilter>; leer: ohne */
export function tableFilter(t: Table, values: Values, name: string): string {
  const x = spotOf(t, name)
  if (!x?.n.fb || x.head < 0) return ''
  return autoFilter(x.sheet, values[x.sheet.id] ?? new Map(), { r1: x.head, r2: x.r2, c1: x.box.c1, c2: x.box.c2 }, Object.fromEntries(Object.entries(x.n.col ?? {}).flatMap(([i, c]) => c.h ? [[x.box.c1 + Number(i), c.h]] : [])), t.lang ?? 'de')
}
/** Text in einem Attribut, der wie ein geschütztes Zeichen aussieht (_x0041_), ist sonst nach dem Lesen ein anderer */
export const escName = (s: string) => escAttr(s.replace(/_x[0-9A-Fa-f]{4}_/g, '_x005F$&'))
/** Ende jedes <tableColumn> nach dem Namen. cols: Überschriften in der Datei; formula: geschriebene Formel einer Zelle; env: Umgebung für die gemerkte Summenzeile */
export function columnEnds(t: Table, name: string, cols: string[], formula: (key: string) => string | undefined, env: (row: number, col: number) => Target): { ends: string[]; /** Die Summenzeile war schon einmal eingeschaltet */ kept: boolean } {
  const x = spotOf(t, name)!, totalOf = (f: string, col: string) => { const m = /^SUBTOTAL\((10[1-579]|110),(.*)\)$/i.exec(f); try { const r = m && parseTab(m[2]); return m && r && low(r.tab) === low(name) && !r.parts.length && r.to == null && low(r.from ?? '') === low(col) ? FNS[m[1]] : undefined } catch { return undefined } }
  const old = x.total < 0 && Object.values(x.n.col ?? {}).some(c => c.t)
  const ends = cols.map((c, i) => {
    const col = x.box.c1 + i, k = keyOf(x.total, col), cell: Cell | undefined = x.total >= 0 ? x.sheet.cells[k] : x.n.col?.[i]?.t
    const f = x.total >= 0 ? formula(k) : cell?.f !== undefined ? writeFormula(cell.f, env(x.box.r2 + 1, col))?.f : undefined, fn = f === undefined ? undefined : totalOf(f, c)
    const sum = fn ? ` totalsRowFunction="${fn}"` : f !== undefined ? ' totalsRowFunction="custom"' : cell?.f === undefined && typeof cell?.v === 'string' ? ` totalsRowLabel="${escName(cell.v)}"` : ''
    // Excel nennt die Formel so, wie sie in der ersten Datenzeile steht
    const line = x.n.col?.[i]?.k ? columnLine(x.sheet, x, col) : null, there = line && formula(keyOf(line.r, col)), moved = there ? moveFormula(there, x.r1 - line!.r, 0) : undefined, calc = moved?.includes('#REF!') ? undefined : moved, inner = (calc !== undefined ? `<calculatedColumnFormula>${esc(calc)}</calculatedColumnFormula>` : '') + (f !== undefined && !fn ? `<totalsRowFormula>${esc(f)}</totalsRowFormula>` : '')
    return `${sum}${inner ? `>${inner}</tableColumn>` : '/>'}`
  })
  return { ends, kept: old }
}
/** Tabellen, die Excel so nicht kennt (verbundene Zellen darin, Überlauf, Überschneidung): Ihr Aussehen steht dann in den Zellen */
export function bakeRest(t: Table, values: Values, written: Set<string>, notes: Notes): Table {
  const rest = spotsOf(t).filter(x => !written.has(x.name))
  if (!rest.length) return t
  const hidden = hiddenRows(t, values)
  return { ...t, sheets: t.sheets.map(s => {
    const mine = rest.filter(x => x.sheet === s)
    if (!mine.length) return s
    notes.add('exportTable', s.name, mine.length)
    const cells = { ...s.cells }
    for (const [k, add] of Object.entries(bakedStyles(t, s, hidden[s.id], mine.map(x => x.name)))) cells[k] = { ...cells[k], s: { ...add, ...cells[k]?.s } }
    return { ...s, cells }
  }) }
}
// [/feature:tableformat]
