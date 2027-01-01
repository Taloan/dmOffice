// Definierte Namen und Tabellenbereiche einer Excel-Datei lesen und schreiben; danach das Nachrechnen der ganzen Datei (docs/dmtable-excel.md).
import { compute, detailOf } from '../compute.ts'
import { type Box, boxOf, colName, isError, keyOf, moveFormula, parseKey, parseTab, quoteSheet, type Ref, rewrite, type Value } from '../formula.ts'
import { findName, type Names, refOf, tabArea, tabBox, validName } from '../names.ts'
import { isTotal } from '../rows.ts'
import { type Cell, MAX_COLS, MAX_ROWS, type Sheet, type Table, type Values } from '../table.ts'
import { type Book, type Defined, nameBook, tabText, type Target, writeFormula } from './formulas.ts'
import type { Notes } from './notes.ts'
import type { Rel } from './rels.ts'
import { BUILTIN_STYLE, readTableStyle, type TableStyle, type TableStyleElement, validDxf } from '../runs.ts' // [feature:xlsxkeep]
import { readColor } from './format.ts' // [feature:xlsxkeep]
import { UNSUPPORTED } from '../functionNames.ts' // [feature:xlsxkeep]
import { FUNCTIONS } from '../formula.ts' // [feature:xlsxkeep]
import { isOddName, type OddName } from '../sheetOwn.ts' // [feature:xlsxkeep]
import { tableFormat } from '../tabMode.ts' // [feature:tableformat]
import { columnEnds, escName, tableFilter } from './tables.ts' // [feature:tableformat]
import { attr, escAttr, flag, esc, scan, unescapeX } from './xml.ts'

const MAX_NAMES = 2000, low = (s: string) => s.toLowerCase()
const span = (b: Box) => `$${colName(b.c1)}$${b.r1 + 1}:$${colName(b.c2)}$${b.r2 + 1}`

// ---------------- Lesen ----------------

// [feature:xlsxkeep]
export interface NamesReader { book: Book; /** Wenn alle Zellen gelesen sind: Namen eintragen. ext: Die Verweise auf andere Dateien gehen mit. Rückgabe: Namen, die dmOffice nicht rechnen kann */ finish(t: Table, ext: boolean, notes: Notes): OddName[]; /** Teile (Pfade) von Tabellenbereichen, die nicht vollständig übernommen sind */ lost: Set<string> }
// [feature:xlsxkeep:else]
// export interface NamesReader { book: Book; /** Wenn alle Zellen gelesen sind: Namen eintragen */ finish(t: Table): void }
// [/feature:xlsxkeep]
// [feature:xlsxkeep]
const DXF_KEEP = new Set(['font', 'b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme', 'numFmt', 'fill', 'patternFill', 'fgColor', 'bgColor', 'gradientFill', 'stop', 'alignment', 'border', 'left', 'right', 'top', 'bottom', 'diagonal', 'vertical', 'horizontal', 'start', 'end', 'protection'])
/** Eigene Tabellenvorlagen aus styles.xml mit ihren Formaten; Farben aus dem Design der Datei werden zu festen Farben, damit sie in jeder Datei gleich aussehen */
export function readTableStyles(xml: string, theme: string[]): Map<string, TableStyleElement[]> {
  const dxfs: (string | undefined)[] = [], styles = new Map<string, TableStyleElement[]>()
  let inDxfs = false, out: string | null = null, skip = 0, now: { name?: string; parts: TableStyleElement[]; ok: boolean } | null = null
  const num = (a: string, k: string) => { const v = attr(a, k); return v === undefined || !/^-?[\d.]+$/.test(v) ? undefined : Number(v) }
  scan(xml, {
    open(n, a) {
      if (out !== null) {
        if (skip || !DXF_KEEP.has(n)) { skip++; return }
        if (n === 'color' || n === 'fgColor' || n === 'bgColor') {
          const c = flag(a, 'auto') ? undefined : readColor({ rgb: attr(a, 'rgb'), theme: num(a, 'theme'), indexed: num(a, 'indexed'), tint: num(a, 'tint') }, theme)
          if (!c && !flag(a, 'auto')) { skip++; return }
          out += `<${n} ${c ? `rgb="FF${c.slice(1)}"` : 'auto="1"'}>`
        } else out += `<${n}${a.trimEnd()}>`
      } else if (n === 'dxfs') inDxfs = true
      else if (inDxfs && n === 'dxf') { out = ''; skip = 0 }
      else if (n === 'tableStyle') now = { name: attr(a, 'name'), parts: [], ok: true }
      else if (n === 'tableStyleElement' && now) {
        const t = attr(a, 'type'), id = num(a, 'dxfId'), size = num(a, 'size'), d = id === undefined ? '<dxf></dxf>' : dxfs[id]
        if (!t || !d) now.ok = false
        else now.parts.push({ t, ...(size && size !== 1 ? { s: size } : {}), d })
      }
    },
    close(n) {
      if (out !== null) {
        if (skip) skip--
        else if (n === 'dxf') { const d = `<dxf>${out}</dxf>`; dxfs.push(validDxf(d) ? d : undefined); out = null }
        else out += `</${n}>`
      } else if (n === 'dxfs') inDxfs = false
      else if (n === 'tableStyle' && now) { if (now.ok && now.name && now.parts.length && !BUILTIN_STYLE.test(now.name) && !styles.has(now.name)) styles.set(now.name, now.parts); now = null }
    },
  })
  return styles
}
export async function readNames(book: string, list: { name: string; id: string }[], bookRels: Map<string, Rel>, load: (path: string) => Promise<string | null>, rels: (path: string) => Promise<Map<string, Rel>>, own = new Map<string, TableStyleElement[]>()): Promise<NamesReader> {
// [feature:xlsxkeep:else]
// export async function readNames(book: string, list: { name: string; id: string }[], bookRels: Map<string, Rel>, load: (path: string) => Promise<string | null>, rels: (path: string) => Promise<Map<string, Rel>>): Promise<NamesReader> {
// [/feature:xlsxkeep]
  const defined: Defined[] = [], links: string[] = []
  let now: { name: string; local: number | null; text: string } | null = null, left = 0
  // [feature:xlsxkeep]
  /** Bereiche des Spezialfilters: unverändert mitnehmen, nicht anbieten */
  const special: Defined[] = []
  let built = false
  // [/feature:xlsxkeep]
  scan(book, {
    open(n, a) {
      if (n === 'externalReference') links.push(attr(a, 'r:id') ?? '')
      else if (n === 'definedName') {
        const name = unescapeX(attr(a, 'name') ?? ''), local = attr(a, 'localSheetId')
        // Druckbereiche, Filter und Hilfsnamen von Excel
        now = /^_xl/i.test(name) || flag(a, 'function') || flag(a, 'vbProcedure') || !name ? null : { name, local: local === undefined ? null : Number(local), text: '' }
        // [feature:xlsxkeep]
        if (!now && /^_xlnm\.(?:Criteria|Extract|Database)$/i.test(name)) { now = { name, local: local === undefined ? null : Number(local), text: '' }; built = true }
        if (now) { const c = attr(a, 'comment'); if (c) (now as Defined).note = c.slice(0, 255); if (flag(a, 'hidden')) (now as Defined).off = true } else if (name && !/^_xl/i.test(name)) left++
        // [/feature:xlsxkeep]
      }
    },
    text(s) { if (now) now.text += s },
    // [feature:xlsxkeep]
    close(n) { if (n === 'definedName' && now) { if (defined.length + special.length < MAX_NAMES) (built ? special : defined).push(now); else left++; now = null; built = false } },
    // [feature:xlsxkeep:else]
    // close(n) { if (n === 'definedName' && now) { if (defined.length < MAX_NAMES) defined.push(now); else left++; now = null } },
    // [/feature:xlsxkeep]
  })
  const files: string[] = []
  for (const id of links) {
    const rel = bookRels.get(id), target = rel && !rel.external ? [...(await rels(rel.target)).values()].find(r => r.external)?.href ?? '' : ''
    let name = target.replace(/[?#].*$/, '').replace(/^.*[\\/]/, '')
    try { name = decodeURIComponent(name) } catch { /* bleibt, wie es dasteht */ }
    files.push(name)
  }
  const tables = new Map<string, string>(), ranges: Names = {}
  const lost = new Set<string>() // [feature:xlsxkeep]
  for (const x of list) {
    const rel = bookRels.get(x.id)
    if (rel?.type !== 'worksheet' || rel.external) continue
    for (const r of (await rels(rel.target)).values()) {
      if (r.type !== 'table' || r.external || tables.size >= MAX_NAMES) continue
      let name = '', ref = '', head = true, total = false
      const cols: string[] = []
      let style: TableStyle | undefined // [feature:xlsxkeep]
      scan(await load(r.target) ?? '', { open(n, a) {
        if (n === 'table' && !name) { name = unescapeX(attr(a, 'displayName') ?? attr(a, 'name') ?? ''); ref = attr(a, 'ref') ?? ''; head = attr(a, 'headerRowCount') !== '0'; total = Number(attr(a, 'totalsRowCount') ?? 0) > 0 }
        else if (n === 'tableStyleInfo') { const o = { n: attr(a, 'name'), rs: flag(a, 'showRowStripes'), cs: flag(a, 'showColumnStripes'), fc: flag(a, 'showFirstColumn'), lc: flag(a, 'showLastColumn') }; style = readTableStyle({ ...o, x: o.n ? own.get(o.n) : undefined }); if (o.n && style?.n !== o.n) lost.add(r.target) } // [feature:xlsxkeep]
        else if (n === 'tableColumn') cols.push(unescapeX(attr(a, 'name') ?? ''))
      } })
      // [feature:xlsxkeep]
      if (!validName(name) || tables.has(low(name)) || !/^[A-Z]{1,3}\d+(:[A-Z]{1,3}\d+)?$/i.test(ref)) lost.add(r.target)
      // [/feature:xlsxkeep]
      if (!validName(name) || tables.has(low(name)) || !/^[A-Z]{1,3}\d+(:[A-Z]{1,3}\d+)?$/i.test(ref)) continue
      tables.set(low(name), name)
      ranges[name] = { f: `${quoteSheet(x.name)}!${ref.toUpperCase().replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`, cols, ...(head ? {} : { head }), ...(total ? { total } : {}) }
      if (style) ranges[name].ts = style // [feature:xlsxkeep]
    }
  }
  const bodies = Object.entries(ranges).flatMap(([tab, n]) => { const r = refOf(n); if (!r) return []; const b = boxOf(r, 0); return n.cols!.length === b.c2 - b.c1 + 1 ? [{ tab, cols: n.cols!, sheet: low(r.sheet!), c1: b.c1, c2: b.c2, r1: b.r1 + (n.head === false ? 0 : 1), r2: b.r2 - (n.total ? 1 : 0) }] : [] })
  const body = (sheet: number, r: Ref): string | undefined => {
    if (!r.b || ![r.a, r.b].every(e => e.row != null && e.absRow && e.absCol)) return undefined
    const b = boxOf(r, 0), name = low(list[sheet]?.name ?? ''), x = bodies.find(x => x.sheet === name && x.r1 === b.r1 && x.r2 === b.r2 && x.c1 <= b.c1 && x.c2 >= b.c2)
    if (!x) return undefined
    const all = x.c1 === b.c1 && x.c2 === b.c2 && b.c1 !== b.c2
    return tabText({ tab: x.tab, parts: [], from: all ? null : x.cols[b.c1 - x.c1], to: all || b.c1 === b.c2 ? null : x.cols[b.c2 - x.c1] })
  }
  // [feature:xlsxkeep]
  const { book: b, names, keys } = nameBook(defined, tables, list.map(x => x.name), n => files[n - 1] ?? '', body)
  // [feature:xlsxkeep:else]
  // const { book: b, names } = nameBook(defined, tables, list.map(x => x.name), n => files[n - 1] ?? '', body)
  // [/feature:xlsxkeep]
  // [feature:xlsxkeep]
  return { book: b, lost, finish(t, ext, notes) {
    const plain = names(), odd: OddName[] = [], ids = list.map(x => t.sheets.find(s => s.name === x.name)?.id)
    if (left) notes.add('names', undefined, left)
    const known = new Set([...defined.map(d => low(d.name)), ...tables.keys()])
    for (const d of [...defined, ...special]) {
      const id = d.local === null ? undefined : ids[d.local]
      if (Object.hasOwn(plain, keys.get(d) ?? '')) continue
      const f = carried(d.text, ext, list.map(x => low(x.name)), known)
      if (f === null || !isOddName(d.name) || d.local !== null && !id) notes.add('names')
      else odd.push({ n: d.name, f, ...(id ? { s: id } : {}), ...(d.note ? { c: d.note } : {}), ...(d.off ? { h: true as const } : {}) })
    }
  // [feature:xlsxkeep:else]
  // return { book: b, finish(t) {
  // [/feature:xlsxkeep]
    const all: Names = { ...ranges, ...Object.fromEntries(Object.entries(names()).map(([k, f]) => [k, { f }])) }
    // [feature:xlsxkeep]
    for (const d of defined) { const k = keys.get(d)!, n = Object.hasOwn(plain, k) ? all[k] : undefined, id = d.local === null ? undefined : ids[d.local]; if (n) Object.assign(n, id ? { lo: id, ...(k !== d.name && validName(d.name) ? { nm: d.name } : {}) } : {}, d.note ? { cm: d.note } : {}, d.off ? { hi: true } : {}) }
    if (!Object.keys(all).length) return odd
    // [feature:xlsxkeep:else]
    // if (!Object.keys(all).length) return
    // [/feature:xlsxkeep]
    t.names = all
    // Steht schon in Excel etwas direkt darunter, gehört es nicht dazu
    for (const [k, n] of Object.entries(ranges)) { const r = refOf(n)!, x = tabBox(t, k, isTotal); if (x && x.b.r2 > (r.b ?? r.a).row!) all[k] = { ...n, fix: true } }
    return odd // [feature:xlsxkeep]
  } }
}
// [feature:xlsxkeep]
/** Text eines Namens zum Mitnehmen; null: Er nennt Blätter, Funktionen oder Dateien, die in der gespeicherten Mappe fehlen */
function carried(text: string, ext: boolean, sheets: string[], known: Set<string>): string | null {
  const src = unescapeX(text).trim()
  if (/^(?:'(?:[^']|'')+'|[^'!]+)?!?#REF!$/.test(src)) return '#REF!'
  let ok = !!src && src.length <= 8192
  const bound = new Set([...src.matchAll(/_xlpm\.([\p{L}_][\p{L}\p{N}_.]*)/gu)].map(m => low(m[1])))
  try {
    rewrite(src, 'en', (k, s) => {
      if (k === 'ext') ok &&= ext
      else if (k === 'ref') { const i = s.lastIndexOf('!'); if (i >= 0 && !sheets.includes(low(s[0] === "'" ? s.slice(1, i - 1).replace(/''/g, "'") : s.slice(0, i)))) ok = false }
      else if (k === 'fn' && !/^_XLPM\./i.test(s) && !KNOWN.has(s.replace(/^_XLFN\.(?:_XLWS\.)?/i, '').toUpperCase())) ok = false
      else if (k === 'name' && !/^_xlpm\./i.test(s) && !bound.has(low(s)) && !known.has(low(s))) ok = false
      return undefined
    })
  } catch { return null }
  return ok ? src : null
}
const KNOWN = new Set([...FUNCTIONS('en'), ...Object.keys(UNSUPPORTED), 'TRUE', 'FALSE', 'SINGLE', 'ANCHORARRAY'])
// [/feature:xlsxkeep]
/** Formel der Datei an eine andere Zelle kopieren, auch mit Verweisen auf andere Dateien; leer, wenn sie sich nicht zerlegen lässt */
export function moveSource(src: string, rows: number, cols: number): string {
  try { return moveFormula(rewrite(src, 'en', (k, s) => { if (k !== 'ext') return undefined; const i = s.lastIndexOf('!') + 1; return s.slice(0, i) + (/^\$?[A-Z]{1,3}(\$?\d+)?(:|$)/i.test(s.slice(i)) ? moveFormula(s.slice(i), rows, cols) : s.slice(i)) }), rows, cols) } catch { return '' }
}

// ---------------- Nachrechnen ----------------

/** Je Blatt (Id): source Formel jeder Zelle, wie sie in der Datei steht; spills Bereiche der Matrixformeln (cse: mit Strg+Umschalt+Enter eingegeben) */
export type Sources = Map<string, { source: Map<string, string>; spills: Map<string, { box: Box; cse: boolean }> }>
const sameValue = (a: Value | undefined, b: Value): boolean =>
  // #NAME? steht in Dateien aus Versionen von Excel, die eine Funktion noch nicht kannten
  isError(b) ? b.err === '#NAME?' || isError(a) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-7 * Math.max(1e-3, Math.abs(a), Math.abs(b)) : (a ?? '') === b
/**
 * Kommt bei uns etwas anderes heraus als das gespeicherte Ergebnis, gilt das gespeicherte als fester Wert, die Formel bleibt an der Zelle stehen.
 * Ersetzt wird nur die Ursache; Formeln, die auf ihr aufbauen, bleiben Formeln. Was auch nur mittelbar von Datum, Uhrzeit oder Zufall abhängt, lässt sich nicht vergleichen.
 */
export function settle(table: Table, cached: Map<string, Map<string, Value>>, sources: Sources, notes: Notes, now = new Date()): void {
  const freeze = (s: Sheet, k: string, note: boolean) => {
    const { source, spills } = sources.get(s.id)!, old = cached.get(s.id)!, c = s.cells[k], box = spills.get(k)?.box, src = source.get(k)
    const value = (key: string) => { const v = old.get(key); return (isError(v) ? v.err : v) as Cell['v'] }
    const v = value(k)
    s.cells[k] = { v: v ?? '', ...(c.s ? { s: c.s } : {}), ...(src ? { x: src } : {}) }
    if (box) for (let r = box.r1; r <= Math.min(box.r2, MAX_ROWS - 1); r++) for (let col = box.c1; col <= Math.min(box.c2, MAX_COLS - 1); col++) { const key = keyOf(r, col), x = value(key); if (key !== k && x !== undefined) s.cells[key] = { ...s.cells[key], v: x } }
    if (note) notes.add('differs', `${s.name}!${k}`, 1, undefined, src)
  }
  let first = true
  for (let round = 0; round < 12; round++) {
    const values = compute(table, () => now, true), d = detailOf(values)!, { moving, reads } = d.trace!
    let again = false
    const wrong = new Map<string, { s: Sheet; k: string }>(), spots = new Map<string, Map<number, { row: number; id: string }[]>>()
    for (const s of table.sheets) {
      const old = cached.get(s.id)!, { spills } = sources.get(s.id)!, at = new Map<number, { row: number; id: string }[]>()
      spots.set(s.id, at)
      for (const [k, c] of Object.entries(s.cells)) {
        if (c.f === undefined) continue
        const id = s.id + '!' + k, shape = spills.get(k), got = d.spill[s.id]?.get(k), p = parseKey(k), here = { r1: p.row, r2: p.row, c1: p.col, c2: p.col }
        // Eine einzelne Matrixformel zeigt in Excel nur den ersten Wert, bei uns liefe sie über
        if (first && shape?.cse && shape.box.r1 === shape.box.r2 && shape.box.c1 === shape.box.c2 && got) { s.cells[k] = { ...c, f: `INDEX(${c.f},1,1)` }; again = true; continue }
        if (moving.has(id) || !old.has(k)) continue
        const want = shape?.box ?? here, box = got ?? here
        let ok = sameValue(values[s.id].get(k), old.get(k)!) && (want.r2 === box.r2 && want.c2 === box.c2 || isError(values[s.id].get(k)) && isError(old.get(k)))
        if (ok && got) for (let r = want.r1; ok && r <= want.r2; r++) for (let col = want.c1; ok && col <= want.c2; col++) { const key = keyOf(r, col); if (old.has(key) && !sameValue(values[s.id].get(key), old.get(key)!)) ok = false }
        if (ok) continue
        wrong.set(id, { s, k })
        for (let col = want.c1; col <= want.c2; col++) { let l = at.get(col); if (!l) at.set(col, l = []); for (let r = want.r1; r <= want.r2; r++) l.push({ row: r, id }) }
      }
      for (const l of at.values()) l.sort((a, b) => a.row - b.row)
    }
    first = false
    if (again) { round--; continue }
    if (!wrong.size) return
    const from = (l: { row: number }[], row: number) => { let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m].row < row) lo = m + 1; else hi = m } return lo }
    const leans = (id: string) => (reads.get(id) ?? []).some(({ s, b }) => { for (const [col, l] of spots.get(s) ?? []) if (col >= b.c1 && col <= b.c2) for (let i = from(l, b.r1); i < l.length && l[i].row <= b.r2; i++) if (l[i].id !== id) return true; return false })
    const roots = round === 11 ? [...wrong] : [...wrong].filter(([id]) => !leans(id))
    for (const [, { s, k }] of roots.length ? roots : wrong) freeze(s, k, true)
  }
}

// ---------------- Schreiben ----------------

/** Funktionen der Ergebniszeile, wie Excel sie in der Tabelle nennt */
const TOTALS: Record<string, string> = { 101: 'average', 102: 'countNums', 103: 'count', 104: 'max', 105: 'min', 107: 'stdDev', 109: 'sum', 110: 'var' }
export interface NamesWriter {
  /** Umgebung für Formeln eines Blatts in dieser Zelle */ target(sheet: Sheet, row: number, col: number): Target
  /** <definedName>-Einträge */ defined: string[]
  /** Tabellenbereiche als Teile der Datei; filter: Der Filter des Blatts steckt in diesem */ tables: { sheet: string; name: string; filter: boolean; /** Zelle der Ergebniszeile */ total(row: number, col: number): boolean; /** formula: geschriebene Formel einer Zelle; plain: nur, wenn es keine Matrixformel ist */ xml(filter: string, formula: (key: string) => string | undefined, plain: (key: string) => string | undefined): string }[]
}
/** file: Blätter in einer Formel so nennen wie in der Datei */
export function writeNames(t: Table, values: Values, file: (f: string) => string): NamesWriter {
  const sheetIds = new Map(t.sheets.map(s => [low(s.name), s])), names = t.names ?? {}, details = detailOf(values)
  const boxes = new Map<string, ReturnType<typeof tabBox>>()
  const box = (k: string) => { let b = boxes.get(k); if (b === undefined) boxes.set(k, b = tabBox(t, k, isTotal)); return b }
  const tables: NamesWriter['tables'] = [], real = new Map<string, string[]>(), placed: { sheet: Sheet; b: Box }[] = [], meets = (a: Box, b: Box) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2
  for (const [k, n] of Object.entries(names)) {
    const x = n.cols && validName(k) ? box(k) : null
    if (!x || x.b.r2 >= 1048576 || x.b.c2 >= 16384) continue
    const { sheet: s, b } = x, head = n.head !== false, width = b.c2 - b.c1 + 1
    const cols = Array.from({ length: width }, (_, i) => { const c = s.cells[keyOf(b.r1, b.c1 + i)]; return !head ? n.cols![i] ?? '' : c?.f === undefined && typeof c?.v === 'string' ? c.v : '' })
    if (cols.some(c => !c || c.length > 255) || new Set(cols.map(low)).size < width || b.r2 - b.r1 + 1 < 1 + (head ? 1 : 0) + (n.total ? 1 : 0)) continue
    if (placed.some(p => p.sheet === s && meets(p.b, b))) continue
    if (Object.entries(s.merges ?? {}).some(([m, [h, w]]) => { const p = parseKey(m); return meets(b, { r1: p.row, c1: p.col, r2: p.row + h - 1, c2: p.col + w - 1 }) })) continue
    if ([...details?.spill[s.id]?.values() ?? []].some(m => meets(m, b))) continue
    const f = s.filter, same = !!f && head && f.r === b.r1 && f.c1 >= b.c1 && f.c2 <= b.c2
    if (f && !same && meets(b, { r1: f.r, c1: f.c1, c2: f.c2, r2: f.r2 })) continue
    placed.push({ sheet: s, b }); real.set(low(k), cols)
    const id = placed.length, /** Ergebniszeile: Excel öffnet die Datei nicht, wenn die Zelle eine Formel hat und die Tabelle sie nicht nennt */
      sums = (formula: (key: string) => string | undefined) => cols.map((col, i): [attrs: string, inner?: string] => {
        if (!n.total) return ['']
        const at = keyOf(b.r2, b.c1 + i), c = s.cells[at], f = formula(at)
        if (f !== undefined) {
          const m = /^SUBTOTAL\((10[1-579]|110),([^[\]]*)\[([^[\]#'@]+)\]\)$/i.exec(f), fn = m && low(m[2]) === low(k) && low(m[3]) === low(col) ? TOTALS[m[1]] : undefined
          return fn ? [` totalsRowFunction="${fn}"`] : [' totalsRowFunction="custom"', `<totalsRowFormula>${esc(f)}</totalsRowFormula>`]
        }
        return [c?.f === undefined && typeof c?.v === 'string' ? ` totalsRowLabel="${escAttr(c.v)}"` : '']
      }), /** Steht in allen Zeilen einer Spalte dieselbe Formel, füllt Excel sie in neuen Zeilen selbst aus. Relative Bezüge heißen in jeder Zeile anders und zählen deshalb nicht */
      whole = (plain: (key: string) => string | undefined, col: number): string => {
        const from = b.r1 + (head ? 1 : 0), to = b.r2 - (n.total ? 1 : 0), f = from <= to ? plain(keyOf(from, col)) : undefined
        if (f === undefined || moveSource(f, 1, 0) !== f) return ''
        for (let r = from + 1; r <= to; r++) if (plain(keyOf(r, col)) !== f) return ''
        return `<calculatedColumnFormula>${esc(f)}</calculatedColumnFormula>`
      }
    tables.push({ sheet: s.id, name: k, filter: same, total: (row, col) => !!n.total && row === b.r2 && col >= b.c1 && col <= b.c2, xml: (filter, formula, plain) => { const ends = sums(formula); return `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${id}" name="${escAttr(k)}" displayName="${escAttr(k)}" ref="${span(b).replace(/\$/g, '')}"${head ? '' : ' headerRowCount="0"'}${n.total ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}>${
      same ? n.total ? filter.replace(/^<autoFilter ref="[^"]*"/, `<autoFilter ref="${span({ ...b, r2: b.r2 - 1 }).replace(/\$/g, '')}"`) : filter : ''}<tableColumns count="${width}">${cols.map((c, i) => { const [a, end = ''] = ends[i], inner = whole(plain, b.c1 + i) + end; return `<tableColumn id="${i + 1}" name="${escAttr(c).replace(/\r?\n/g, '_x000a_')}"${a}${inner ? `>${inner}</tableColumn>` : '/>'}` }).join('')}</tableColumns></table>` } })
  }
  // [feature:tableformat]
  if (tableFormat()) for (const x of tables) {
    const cols = real.get(low(x.name))!, old = x.xml, env = (row: number, col: number) => target(box(x.name)!.sheet, row, col)
    x.xml = (filter, formula, plain) => {
      const { ends, kept } = columnEnds(t, x.name, cols, formula, env)
      return old(filter, formula, plain).replace(/ totalsRowShown="0"/, kept ? '' : '$&').replace(/<tableColumns[^]*<\/tableColumns>/, () => `${x.filter ? '' : tableFilter(t, values, x.name)}<tableColumns count="${cols.length}">${cols.map((c, i) => `<tableColumn id="${i + 1}" name="${escName(c).replace(/\r?\n/g, '_x000a_')}"${ends[i]}`).join('')}</tableColumns>`)
    }
  }
  // [/feature:tableformat]
  // [feature:xlsxkeep]
  for (const x of tables) {
    const ts = names[x.name]?.ts
    if (!ts) continue
    const info = `<tableStyleInfo${ts.n ? ` name="${escAttr(ts.n)}"` : ''} showFirstColumn="${ts.fc ? 1 : 0}" showLastColumn="${ts.lc ? 1 : 0}" showRowStripes="${ts.rs ? 1 : 0}" showColumnStripes="${ts.cs ? 1 : 0}"/>`, old = x.xml
    x.xml = (f, g, p) => old(f, g, p).replace(/<\/table>$/, info + '</table>')
  }
  // [/feature:xlsxkeep]
  const good = new Map<string, boolean>(), ranges = Object.keys(names).filter(k => names[k].cols)
  // [feature:xlsxkeep]
  /** Namen, die nur auf einem Blatt gelten: Schlüssel → Blatt und Name in der Datei; cross: auf einem anderen Blatt benutzt, stehen zusätzlich für die ganze Mappe da */
  const local = new Map<string, { id: string; name: string }>(), owned = new Set<string>(), cross = new Set<string>(), alias = new Map<string, string>()
  for (const [k, n] of Object.entries(names)) { const name = n.nm ?? k, at = `${n.lo}!${low(name)}`; if (!n.cols && n.lo && validName(name) && t.sheets.some(s => s.id === n.lo) && !owned.has(at)) { local.set(k, { id: n.lo, name }); owned.add(at) } }
  /** Wie der Name dieses Schlüssels auf dem Blatt heißt */
  const nameOn = (k: string, sheet: Sheet | null): string => {
    const l = local.get(k)
    if (l && sheet?.id === l.id) return l.name
    if (l) cross.add(k)
    // Verdeckt ihn dort ein Name des Blatts, geht nur ein weiterer Name
    if (!sheet || !owned.has(`${sheet.id}!${low(k)}`)) return k
    let a = alias.get(k)
    if (a === undefined) { for (let i = 2; findName(names, a = `${k}_${i}`) !== undefined || [...owned].some(x => x.endsWith('!' + low(a!))); i++); alias.set(k, a) }
    return a
  }
  const home = (k: string): Sheet | null => { const l = local.get(k); return l ? t.sheets.find(s => s.id === l.id)! : null }
  // [/feature:xlsxkeep]
  const target = (sheet: Sheet | null, row: number, col: number): Target => {
    const own = sheet && ranges.find(k => { const x = box(k); return x && x.sheet === sheet && row >= x.b.r1 && row <= x.b.r2 && col >= x.b.c1 && col <= x.b.c2 })
    return {
      sheet: s => sheetIds.has(low(s)), ...(own ? { own } : {}),
      // [feature:xlsxkeep]
      name: s => { const k = findName(names, s); if (k === undefined || names[k].cols || !usable(k)) return null; const r = refOf(names[k]), x = names[k].f, key = nameOn(k, sheet); return { key, many: r ? !!r.b && (r.a.row !== r.b.row || r.a.col !== r.b.col || r.a.row == null) : !/^(?:-?[\d.]+|"(?:[^"]|"")*")$/.test(x) } },
      // [feature:xlsxkeep:else]
      // name: s => { const k = findName(names, s); if (k === undefined || names[k].cols || !usable(k)) return null; const r = refOf(names[k]), x = names[k].f, key = k; return { key, many: r ? !!r.b && (r.a.row !== r.b.row || r.a.col !== r.b.col || r.a.row == null) : !/^(?:-?[\d.]+|"(?:[^"]|"")*")$/.test(x) } },
      // [/feature:xlsxkeep]
      table: s => { const k = findName(names, s); return k === undefined || !names[k].cols || !box(k) ? null : real.has(low(k)) },
      column: (s, c) => { const k = findName(names, s)!, i = names[k].cols!.findIndex(x => low(x) === low(c)), cols = real.get(low(k))!; return i >= 0 ? cols[i] ?? null : cols.find(x => low(x) === low(c)) ?? null },
      cells: x => { const a = tabArea(t, x, box, sheet && { sheet, row, col }); return typeof a === 'string' ? null : a },
    }
  }
  /** Lässt sich dieser Name in die Datei schreiben? Einer, der sich selbst verwendet, gilt währenddessen als möglich */
  const usable = (k: string): boolean => {
    const known = good.get(k)
    if (known !== undefined) return known
    good.set(k, true)
    // [feature:xlsxkeep]
    const ok = validName(k) && !!writeFormula(names[k].f, target(home(k), 0, 0), true)
    // [feature:xlsxkeep:else]
    // const ok = validName(k) && !!writeFormula(names[k].f, target(null, 0, 0), true)
    // [/feature:xlsxkeep]
    good.set(k, ok); return ok
  }
  // [feature:xlsxkeep]
  /** Erst nach allen Formeln abrufen: Dann steht fest, welche Namen auch andere Blätter brauchen */
  const list = (): string[] => {
    const out: [string, string][] = [], add = (name: string, k: string, at: Sheet | null, scope: string) => { const n = names[k], f = writeFormula(n.f, target(at, 0, 0), true); if (f) out.push([low(name), `<definedName name="${escAttr(name)}"${n.cm ? ` comment="${escAttr(n.cm)}"` : ''}${scope}${n.hi ? ' hidden="1"' : ''}>${esc(file(f.f))}</definedName>`]) }
    for (const [k, n] of Object.entries(names)) if (!n.cols && usable(k)) { const l = local.get(k); if (l) add(l.name, k, home(k), ` localSheetId="${t.sheets.findIndex(s => s.id === l.id)}"`); else add(k, k, null, '') }
    // Die Menge wächst dabei: Ein Name kann weitere brauchen
    for (const k of cross) if (usable(k)) add(k, k, null, '')
    for (const [k, a] of alias) add(a, k, null, '')
    return out.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(x => x[1])
  }
  return { target, get defined() { return list() }, tables }
  // [feature:xlsxkeep:else]
  // const defined = Object.entries(names).filter(([k, n]) => !n.cols && usable(k)).sort((a, b) => low(a[0]) < low(b[0]) ? -1 : 1)
  //   .map(([k, n]) => `<definedName name="${escAttr(k)}">${esc(file(writeFormula(n.f, target(null, 0, 0), true)!.f))}</definedName>`)
  // return { target, defined, tables }
  // [/feature:xlsxkeep]
}
/** Gemerkte Formel aus einer Excel-Datei wieder als Formel ausgeben; null: Excel könnte sie nicht mehr lesen */
// [feature:xlsxkeep]
export function writeSource(x: string, t: Target, knows: (fn: string) => boolean, ext = false): { f: string; array: boolean } | null {
// [feature:xlsxkeep:else]
// export function writeSource(x: string, t: Target, knows: (fn: string) => boolean): { f: string; array: boolean } | null {
// [/feature:xlsxkeep]
  const array = x[0] === '{' && x.endsWith('}'), src = array ? x.slice(1, -1) : x
  try {
    const bound = new Set<string>([...src.matchAll(/_xlpm\.([\p{L}_][\p{L}\p{N}_.]*)/gu)].map(m => low(m[1])))
    let ok = true
    const out = rewrite(src, 'en', (k, s) => {
// [feature:xlsxkeep]
      if (k === 'ext') { if (!ext) ok = false }
// [feature:xlsxkeep:else]
//       if (k === 'ext') ok = false
// [/feature:xlsxkeep]
      else if (k === 'ref') { const i = s.lastIndexOf('!'); if (i >= 0 && !t.sheet(s[0] === "'" ? s.slice(1, i - 1).replace(/''/g, "'") : s.slice(0, i))) ok = false }
      else if (k === 'name') { const n = s.replace(/^_xlpm\./, ''), m = bound.has(low(n)) ? null : t.name(n); if (!bound.has(low(n)) && !m && !t.table(n)) ok = false; if (m && low(m.key) !== low(n)) return m.key }
      else if (k === 'fn') { const n = s.replace(/^_XLFN\.(?:_XLWS\.)?/i, ''); if (!/^_XLPM\./i.test(s) && !knows(n)) ok = false }
      else if (k === 'tab') { const y = parseTab(s), tab = y.tab || t.own; if (!tab || !t.table(tab) || [y.from, y.to].some(c => c != null && t.column(tab, c) == null)) ok = false }
      return undefined
    })
    return ok ? { f: out, array } : null
  } catch { return null }
}
