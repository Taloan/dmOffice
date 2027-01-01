// Raster der Tabelle: Auswahl, Maße und Zwischenablage. Ohne Oberfläche, damit es sich prüfen lässt (tests/officeGrid.test.ts).
import { followChecks } from './checks.ts'
import { followConds } from './conds.ts'
import { type Comment, moveComments } from './comments.ts'
import { colName, fromLocal, keyOf, type Lang, moveFormula, parseKey, quoteSheet, followMove, type Node, parse, type Ref, turnFormula, type Value } from './formula.ts'
import { mergesOf } from './merge.ts' // [feature:cellformat]
import { fixCell } from './layout.ts'
import { movePrint } from './outline.ts' // [feature:xlsxprint]
import { isClock, isDay, show } from './table.ts'
import { cellFormats, type Line } from './table.ts' // [feature:cellformat]
import { errorStyle, fixedError, typedError } from './table.ts' // [feature:xlsxkeep]
// [feature:tablelinks]
import { apply, type Cell, type Content, invert, MAX_COLS, MAX_ROWS, type Op, readInput, type Sheet, type Style, type Table, type Link, type Url, targetOf } from './table.ts'
// [feature:tablelinks:else]
// import { apply, type Cell, type Content, invert, MAX_COLS, MAX_ROWS, type Op, readInput, type Sheet, type Style, type Table, type Link } from './table.ts'
// [/feature:tablelinks]

export interface Pos { row: number; col: number }
export interface Box { r1: number; c1: number; r2: number; c2: number }
/** a: aktive Zelle, f: gegenüberliegende Ecke; whole: ganze Zeilen, ganze Spalten oder das ganze Blatt */
export interface Selection { a: Pos; f: Pos; whole?: 'row' | 'col' | 'all' }

export const ROW_H = 24, COL_W = 96, MIN_W = 24
export const at = (row: number, col: number): Selection => ({ a: { row, col }, f: { row, col } })
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

export function boxOfSel(s: Selection): Box {
  const b = { r1: Math.min(s.a.row, s.f.row), c1: Math.min(s.a.col, s.f.col), r2: Math.max(s.a.row, s.f.row), c2: Math.max(s.a.col, s.f.col) }
  if (s.whole === 'row' || s.whole === 'all') { b.c1 = 0; b.c2 = MAX_COLS - 1 }
  if (s.whole === 'col' || s.whole === 'all') { b.r1 = 0; b.r2 = MAX_ROWS - 1 }
  return b
}
/** Letzte Zeile und Spalte mit Inhalt (-1: leer). */
export function usedOf(s: Sheet): Pos {
  let row = -1, col = -1
  for (const k of [...Object.keys(s.cells), ...Object.keys(s.comments ?? {})]) {
    const p = parseKey(k); if (p.row > row) row = p.row; if (p.col > col) col = p.col }
  return { row, col }
}
/** Ganze Zeilen und Spalten auf den benutzten Bereich begrenzen. min: so viele Zeilen und Spalten mindestens */
export const limit = (b: Box, used: Pos, whole: Selection['whole'], min = 0): Box => ({ ...b,
  r2: whole === 'col' || whole === 'all' ? Math.min(b.r2, Math.max(used.row, min - 1, 0)) : b.r2,
  c2: whole === 'row' || whole === 'all' ? Math.min(b.c2, Math.max(used.col, min ? 25 : 0)) : b.c2 })
export const sizeOf = (b: Box) => (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1)
/** Adressen im Bereich, die es im Blatt gibt (auch bei sehr großen Bereichen schnell). */
export function filled(s: Sheet, b: Box): string[] {
  const inside = (k: string) => { const p = parseKey(k); return p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 }
  return Object.keys(s.cells).filter(inside)
}
export const keysOf = (b: Box): string[] => { const out: string[] = []; for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) out.push(keyOf(r, c)); return out }
export const boxName = (b: Box, whole?: Selection['whole']): string => whole === 'row' ? `${b.r1 + 1}:${b.r2 + 1}` : whole === 'col' ? `${colName(b.c1)}:${colName(b.c2)}`
  : b.r1 === b.r2 && b.c1 === b.c2 ? keyOf(b.r1, b.c1) : `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`
/** Eingabe im Namensfeld („B7“, „A1:C9“) → Auswahl, sonst null. */
export function readPlace(text: string): Selection | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,6})(?::\$?([A-Z]{1,3})\$?(\d{1,6}))?$/.exec(text.trim().toUpperCase())
  if (!m) return null
  const a = parseKey(m[1] + m[2]), f = m[3] ? parseKey(m[3] + m[4]) : a
  return [a, f].every(p => p.row >= 0 && p.row < MAX_ROWS && p.col >= 0 && p.col < MAX_COLS) ? { a, f } : null
}

/** Auswahl nach Rückgängig und Wiederholen: Liegt alles Geänderte schon darin, bleibt sie, sonst der geänderte Block, bei verstreuten Zellen die erste. sel: null nach einem Blattwechsel */
export function changedSel(sel: Selection | null, ops: Op[], sheet: string): Selection | null {
  const keys = [...new Set(ops.flatMap(o => (o.t === 'val' || o.t === 'style') && o.s === sheet ? Object.keys(o.c) : []))], cells = keys.map(parseKey)
  if (!cells.length) return null
  const inside = (b: Box) => cells.every(p => p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2)
  if (sel && inside(boxOfSel(sel))) return sel
  const b = cells.reduce((x, p) => ({ r1: Math.min(x.r1, p.row), c1: Math.min(x.c1, p.col), r2: Math.max(x.r2, p.row), c2: Math.max(x.c2, p.col) }), { r1: Infinity, c1: Infinity, r2: -1, c2: -1 })
  return sizeOf(b) === cells.length ? { a: { row: b.r1, col: b.c1 }, f: { row: b.r2, col: b.c2 } } : { a: cells[0], f: cells[0] }
}
/** Zeilen eines Bereichs ohne die ausgefilterten: So viele löscht „Zeilen löschen“ */
export const shownRows = (hidden: Set<number>, b: Box): number => { let n = b.r2 - b.r1 + 1; for (const r of hidden) if (r >= b.r1 && r <= b.r2) n--; return n }

/** Strg+Pfeil: bis zum Rand des gefüllten Blocks, sonst zum nächsten gefüllten Feld, sonst an den Rand. */
export function jump(has: (r: number, c: number) => boolean, p: Pos, dr: number, dc: number, used: Pos): Pos {
  const inside = (r: number, c: number) => r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLS
  let { row: r, col: c } = p
  if (!inside(r + dr, c + dc)) return p
  if (has(r, c) && has(r + dr, c + dc)) { while (inside(r + dr, c + dc) && has(r + dr, c + dc)) { r += dr; c += dc } return { row: r, col: c } }
  for (r += dr, c += dc; inside(r, c); r += dr, c += dc) {
    if (has(r, c)) return { row: r, col: c }
    if (dr > 0 && r > used.row || dc > 0 && c > used.col) break
  }
  return { row: dr > 0 ? MAX_ROWS - 1 : dr < 0 ? 0 : p.row, col: dc > 0 ? MAX_COLS - 1 : dc < 0 ? 0 : p.col }
}

// ---------------- Spalten ----------------

/** Linke Kante je Spalte; an Stelle n steht die Gesamtbreite. off: ausgeblendete Spalten, sie sind 0 breit */
export function edges(cols: Record<string, number> | undefined, n: number, zoom: number, off?: ReadonlySet<number>): number[] {
  const out = new Array<number>(n + 1); let x = 0
  for (let c = 0; c < n; c++) { out[c] = x; if (!off?.has(c)) x += Math.round((cols?.[c] ?? COL_W) * zoom) }
  out[n] = x
  return out
}
/** Spalte, in der x liegt. */
export function colAt(x: number, e: number[]): number {
  let lo = 0, hi = e.length - 2
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (e[m] <= x) lo = m; else hi = m - 1 }
  return lo
}

/** Lage der Zeilen: alle gleich hoch bis auf die in tall (größere Schrift, Umbruch). */
export function rowLayout(h: number, tall: Map<number, number>) {
  const rows = [...tall.keys()].sort((a, b) => a - b), sum = [0]
  for (const r of rows) sum.push(sum[sum.length - 1] + tall.get(r)! - h)
  /** Anzahl hoher Zeilen vor r */
  const before = (r: number) => { let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m] < r) lo = m + 1; else hi = m } return lo }
  const top = (r: number) => r * h + sum[before(r)]
  const height = (r: number) => tall.get(r) ?? h
  const rowAt = (y: number) => { let lo = 0, hi = MAX_ROWS - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (top(m) <= y) lo = m; else hi = m - 1 } return lo }
  return { top, height, rowAt }
}

// ---------------- Eingabe ----------------

/** Getipptes → Inhalt und, falls es sich daraus ergibt, Zahlenformat. Fehlende schließende Klammern ergänzen. */
export function toContent(raw: string, lang: Lang, style: Style | undefined): { c: Content | null; nf?: Style['nf'] } {
  if (raw[0] === '=' && raw.length > 1 && style?.nf?.k !== 'text') {
    const bare = raw.replace(/"(?:[^"]|"")*"/g, ''), open = bare.split('(').length - bare.split(')').length
    return { c: { f: fromLocal(raw.slice(1) + ')'.repeat(Math.max(0, open)), lang) } }
  }
  // [feature:xlsxkeep]
  const err = style?.nf?.k !== 'text' && typedError(raw, style, lang)
  if (err) return { c: { v: err } }
  // [/feature:xlsxkeep]
  // [feature:cellformat]
  const r = readInput(raw, lang, style?.nf?.k === 'text', style?.nf?.k === 'code' && (isDay(style.nf) || isClock(style.nf)))
  // [feature:cellformat:else]
  // const r = readInput(raw, lang, style?.nf?.k === 'text')
  // [/feature:cellformat]
  return r.v === undefined ? { c: null } : { c: { v: r.v }, nf: style?.nf ? undefined : r.nf }
}
/** Funktionen, deren Ergebnis ein Tag ist */
const DAYS = new Set(['TODAY', 'DATE', 'DATEVALUE', 'EDATE', 'EOMONTH', 'WORKDAY', 'WORKDAY.INTL'])
/** Format einer neuen Formel, deren Ergebnis ein Datum oder eine Uhrzeit ist: aus der Funktion oder aus der Zelle, mit der sie rechnet. t: für Bezüge auf andere Blätter */
export function timeFormat(f: string, s: Sheet, t?: Table): Style['nf'] {
  type NF = Style['nf']
  const cell = (r: Ref): NF => {
    const x = r.sheet == null || r.sheet === s.name ? s : t?.sheets.find(y => y.name.toLowerCase() === r.sheet!.toLowerCase()), nf = x?.cells[keyOf(r.a.row ?? 0, r.a.col ?? 0)]?.s?.nf
    return r.a.row != null && (isDay(nf) || isClock(nf)) ? nf : undefined
  }
  const of = (n: Node): NF => {
    if (n.t === 'ref') return cell(n.r)
    if (n.t === 'bin') {
      const a = of(n.a), b = of(n.b)
      // Datum und Zahl ergeben ein Datum, zwei Daten ihren Abstand in Tagen
      if (n.op === '+') return a && b ? isDay(a) === isDay(b) ? isDay(a) ? undefined : a : NOW : a ?? b
      return n.op === '-' && (!b || isClock(b)) ? a : undefined
    }
    if (n.t !== 'fn') return undefined
    if (DAYS.has(n.name)) return { k: 'date' }
    if (n.name === 'NOW') return NOW
    if (n.name === 'TIME' || n.name === 'TIMEVALUE') return cellFormats.on ? { k: 'code', code: 'hh:mm' } : undefined // [feature:cellformat]
    if (n.name === 'MIN' || n.name === 'MAX' || n.name === 'IFERROR' || n.name === 'IFNA') return n.args[0] && of(n.args[0])
    if (n.name === 'IF') return (n.args[1] && of(n.args[1])) ?? (n.args[2] && of(n.args[2]))
    return undefined
  }
  // [feature:cellformat]
  const NOW: NF = cellFormats.on ? { k: 'code', code: 'dd/mm/yyyy hh:mm' } : { k: 'date' }
  // [feature:cellformat:else]
  // const NOW: NF = { k: 'date' }
  // [/feature:cellformat]
  try { return of(parse(f).node) } catch { return undefined }
}
/** Schritte, um Getipptes in eine oder mehrere Zellen zu schreiben. */
export function typeOps(s: Sheet, cells: Record<string, string>, lang: Lang, t?: Table): Op[] {
  const val: Record<string, Content | null> = {}, style: Record<string, Style> = {}
  for (const [k, raw] of Object.entries(cells)) {
    const x = toContent(raw, lang, s.cells[k]?.s)
    val[k] = x.c
    if (x.c?.f !== undefined && !s.cells[k]?.s?.nf) x.nf = timeFormat(x.c.f, s, t)
    if (x.nf) style[k] = { nf: x.nf }
    if (typeof x.c?.v === 'string' && x.c.v.includes('\n') && !s.cells[k]?.s?.wrap) style[k] = { ...style[k], wrap: true }
  }
  const out: Op[] = []
  if (Object.keys(val).length) out.push({ t: 'val', s: s.id, c: val })
  if (Object.keys(style).length) out.push({ t: 'style', s: s.id, c: style })
  return out
}
/** Texte eines Bereichs, wie sie in den Zellen zu sehen sind, zeilenweise und ohne Leeres */
export function textsIn(s: Sheet, vals: Map<string, Value> | undefined, b: Box, lang: Lang, max: number): string[] {
  const out: string[] = []
  for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2 && out.length < max; c++) { const k = keyOf(r, c), x = show(vals?.get(k), s.cells[k]?.s?.nf, lang).replace(/\s+/g, ' ').trim(); if (x) out.push(x) }
  return out
}
/** Zeigt die Formel an dieser Stelle auf eine Zelle, wenn jetzt eine angeklickt wird? */
export const wantsRef = (text: string, caret: number) => text[0] === '=' && /[=(;,+\-*/^&<>:]\s*$/.test(text.slice(0, caret))
/** Bezug für die Formel, auf einem anderen Blatt mit dessen Namen */
export const refText = (b: Box, whole: Selection['whole'], sheet: string | null) => (sheet == null ? '' : quoteSheet(sheet) + '!') + boxName(b, whole)

// ---------------- Zwischenablage ----------------

/** Text aus Excel und anderen Tabellen: Spalten mit Tabulator, Zeilen mit Umbruch, Felder mit Umbruch in Anführungszeichen. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [[]]; let i = 0
  const s = text.replace(/\r\n?/g, '\n')
  while (i <= s.length) {
    let field = ''
    const quoted = s[i] === '"' ? /^"((?:[^"]|"")*)"(?=[\t\n]|$)/.exec(s.slice(i)) : null
    if (quoted) { field = quoted[1].replace(/""/g, '"'); i += quoted[0].length }
    else { const m = /[\t\n]/g; m.lastIndex = i; const e = m.exec(s)?.index ?? s.length; field = s.slice(i, e); i = e }
    rows[rows.length - 1].push(field)
    if (i >= s.length) break
    if (s[i] === '\n') { if (i === s.length - 1) break; rows.push([]) }
    i++
  }
  return rows
}
export const toTsv = (rows: string[][]) => rows.map(r => r.map(x => /[\t\n"]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x).join('\t')).join('\n')

/** Kopierter Bereich: Text für andere Programme, Zellen (mit Formeln und Aussehen) für die eigene Tabelle. */
export interface Clip { text: string; sheet: string; box: Box; cells: (Cell | null)[][]; cut?: boolean; /** Zeilen, aus denen cells stammt, wenn ausgefilterte fehlen */ rows?: number[]; /** verbundene Zellen, ab der Ecke gezählt */ merges?: Box[]; /** ganze Zeilen oder Spalten */ whole?: 'row' | 'col'; /** Kommentare, ab der Ecke gezählt */ comments?: Record<string, Comment>; /** Kennung, unter der ein anderer Tab die Kommentare bereithält (clipShare.ts) */ share?: string
  /** Werte beim Kopieren, Zelle für Zelle; spills: Formeln, die mehrere Zellen füllen */ vals?: (Value | null)[][]; spills?: string[]; /** Zeilen und Spalten sind getauscht, box und rows noch nicht (pasteSpecial.ts) */ turned?: true }

/** Bereich, den ein Einfügen füllt: Ist er ein Vielfaches des Kopierten, wird es wiederholt. */
export function pasteBox(sel: Box, h: number, w: number): Box {
  const H = sel.r2 - sel.r1 + 1, W = sel.c2 - sel.c1 + 1
  return { r1: sel.r1, c1: sel.c1, r2: Math.min(MAX_ROWS - 1, sel.r1 + (H % h ? h : H) - 1), c2: Math.min(MAX_COLS - 1, sel.c1 + (W % w ? w : W) - 1) }
}
export function pasteOps(t: Table, s: Sheet, sel: Box, clip: Clip): { ops: Op[]; box: Box } {
  const h = clip.cells.length, w = clip.cells[0].length
  // [feature:tablelinks]
  const box = pasteBox(clip.cut ? { ...sel, r2: sel.r1, c2: sel.c1 } : sel, h, w), val: Record<string, Content | null> = {}, style: Record<string, Style | null> = {}, link: Record<string, Link | Url> = {}
  // [feature:tablelinks:else]
  // const box = pasteBox(clip.cut ? { ...sel, r2: sel.r1, c2: sel.c1 } : sel, h, w), val: Record<string, Content | null> = {}, style: Record<string, Style | null> = {}, link: Record<string, Link> = {}
  // [/feature:tablelinks]
  const from = clip.cut ? t.sheets.find(x => x.id === clip.sheet) : undefined
  const move = from && { ...clip.box, from: from.name, into: s.name, rows: box.r1 - clip.box.r1, cols: box.c1 - clip.box.c1 }
  for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) {
    const i = (r - box.r1) % h, j = (c - box.c1) % w, x = clip.cells[i][j], k = keyOf(r, c)
    const wander = (f: string) => clip.turned ? turnFormula(f, { row: clip.rows?.[j] ?? clip.box.r1 + j, col: clip.box.c1 + i }, { row: r, col: c }) : moveFormula(f, r - (clip.rows?.[i] ?? clip.box.r1 + i), c - clip.box.c1 - j)
    // Ausgeschnitten: die Formel meint weiter dieselben Zellen, auch wenn diese mit umziehen; kopiert: Bezüge wandern mit
    val[k] = x?.f !== undefined ? { f: move ? followMove(x.f, move.from, s.name, move) : wander(x.f) } : x?.v !== undefined ? { v: x.v, ...(move && x.x ? { x: followMove(x.x, move.from, s.name, move) } : {}) } : null
    style[k] = x?.s ?? null
    // [feature:tablelinks]
    if (targetOf(x)) link[k] = targetOf(x)!
    // [feature:tablelinks:else]
    // if (x?.l) link[k] = x.l
    // [/feature:tablelinks]
  }
  const ops: Op[] = []
  if (from && move) {
    ops.push(...followChecks(t, (f, name) => followMove(f, name, name, move)), ...followConds(t, (f, name) => followMove(f, name, name, move)))
    // Formeln an anderer Stelle, die auf die verschobenen Zellen zeigen
    for (const x of t.sheets) {
      const c: Record<string, Content> = {}, inBox = (b: Box, k: string) => { const p = parseKey(k); return p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 }
      for (const [k, cell] of Object.entries(x.cells)) {
        if (cell.f === undefined && !cell.x || x.id === from.id && inBox(clip.box, k) || x.id === s.id && inBox(box, k)) continue
        const now = fixCell<Content>(cell.f !== undefined ? { f: cell.f } : { v: cell.v, x: cell.x }, f => followMove(f, x.name, x.name, move))
        if (now.f !== cell.f || now.x !== cell.x) c[k] = now
      }
      if (Object.keys(c).length) ops.push({ t: 'val', s: x.id, c })
      // [feature:tablelinks]
      const links = Object.keys(c).filter(k => targetOf(x.cells[k]))
      if (links.length) ops.push({ t: 'link', s: x.id, c: Object.fromEntries(links.map(k => [k, targetOf(x.cells[k])!])) })
      // [feature:tablelinks:else]
      // const links = Object.keys(c).filter(k => x.cells[k].l)
      // if (links.length) ops.push({ t: 'link', s: x.id, c: Object.fromEntries(links.map(k => [k, x.cells[k].l!])) })
      // [/feature:tablelinks]
    }
    // Namen und Tabellenbereiche, die ganz mit umziehen
    const names = Object.entries(t.names ?? {}).flatMap(([k, x]) => { const f = followMove(x.f, '\0', '\0', move); return f === x.f ? [] : [[k, { ...x, f }] as const] })
    if (names.length) ops.push({ t: 'name', c: Object.fromEntries(names) })
    const gone = keysOf(clip.box).filter(k => from.cells[k])
    if (gone.length) ops.push({ t: 'val', s: from.id, c: Object.fromEntries(gone.map(k => [k, null])) }, { t: 'style', s: from.id, c: Object.fromEntries(gone.map(k => [k, null])) })
  }
  // Aussehen ersetzen, nicht mischen: erst leeren, dann setzen
  const had = Object.keys(style).filter(k => s.cells[k]?.s)
  if (had.length) ops.push({ t: 'style', s: s.id, c: Object.fromEntries(had.map(k => [k, null])) })
  ops.push({ t: 'val', s: s.id, c: val })
  const set = Object.entries(style).filter(([, x]) => x)
  if (set.length) ops.push({ t: 'style', s: s.id, c: Object.fromEntries(set) })
  if (Object.keys(link).length) ops.push({ t: 'link', s: s.id, c: link })
  // [feature:xlsxprint]
  if (from && move && from.id === s.id) { const p = movePrint(s, clip.box, clip.whole, move.rows, move.cols); if (p) ops.push(p) }
  // [/feature:xlsxprint]
  if (from) ops.push(...moveComments(from, clip.box, s, box))
  return { ops, box }
}
/** Format übertragen: nur das Aussehen, der Inhalt bleibt. */
/** Formatierung entfernen */
export function noLook(s: Sheet, keys: string[]): Op[] {
  const out: Op[] = [{ t: 'style', s: s.id, c: Object.fromEntries(keys.map(k => [k, null])) }]
  // [feature:xlsxkeep]
  // Ein fester Fehlerwert bleibt einer
  const bad = keys.filter(k => fixedError(s.cells[k]))
  if (bad.length) out.push({ t: 'style', s: s.id, c: Object.fromEntries(bad.map(k => [k, errorStyle()])) })
  // [/feature:xlsxkeep]
  return out
}
export function paintOps(s: Sheet, box: Box, from: (Style | null)[][]): Op[] {
  const set: Record<string, Style> = {}, old: Record<string, null> = {}
  for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) {
    const k = keyOf(r, c), x = from[(r - box.r1) % from.length][(c - box.c1) % from[0].length]
    if (s.cells[k]?.s) old[k] = null
    if (x) set[k] = x
    if (fixedError(s.cells[k])) set[k] = errorStyle(x) // [feature:xlsxkeep]
  }
  return [...(Object.keys(old).length ? [{ t: 'style', s: s.id, c: old } as Op] : []), ...(Object.keys(set).length ? [{ t: 'style', s: s.id, c: set } as Op] : [])]
}
// [feature:cellformat]
/** in: nur die Linien zwischen den Zellen */
export type Border = 'all' | 'outer' | 'thick' | 'top' | 'right' | 'bottom' | 'left' | 'none' | 'in'
// [feature:cellformat:else]
// export type Border = 'all' | 'outer' | 'thick' | 'top' | 'right' | 'bottom' | 'left' | 'none'
// [/feature:cellformat]
// [feature:cellformat]
/** Kanten eines Bereichs: außen vier, innen h (waagerecht) und v (senkrecht), Diagonalen dd und du. Fehlt eine, bleibt sie, wie sie ist; null entfernt sie. */
export type Edges = Partial<Record<'top' | 'right' | 'bottom' | 'left' | 'h' | 'v' | 'dd' | 'du', { n: Line; c?: string } | null>>
/** Rahmen um und in einem Bereich. Die gemeinsame Kante mit der Nachbarzelle steht nur an einer der beiden Zellen. line: Linie statt der dünnen */
export function borderOps(s: Sheet, b: Box, kind: Border, line?: { n: Line; c?: string }): Op[] {
  const x = kind === 'none' ? null : line ?? { n: kind === 'thick' ? 2 as Line : 1 as Line }, all = kind === 'all' || kind === 'none', outer = all || kind === 'outer' || kind === 'thick'
  return edgeOps(s, b, {
    ...(outer || kind === 'top' ? { top: x } : {}), ...(outer || kind === 'right' ? { right: x } : {}), ...(outer || kind === 'bottom' ? { bottom: x } : {}), ...(outer || kind === 'left' ? { left: x } : {}),
    ...(all || kind === 'in' ? { h: x, v: x } : {}), ...(kind === 'none' ? { dd: null, du: null } : {}),
  })
}
/** Zeilen eines Bereichs, die zu keys gehören (ohne ausgefilterte); ohne keys alle */
export const rowsOf = (b: Box, keys?: string[]): number[] => keys ? [...new Set(keys.map(k => parseKey(k).row))].filter(r => r >= b.r1 && r <= b.r2).sort((x, y) => x - y) : Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => b.r1 + i)
/** Einzelne Kanten eines Bereichs setzen oder entfernen, ohne die übrigen zu ändern. keys: seine sichtbaren Zellen, ausgefilterte Zeilen bleiben unberührt */
export function edgeOps(s: Sheet, b: Box, e: Edges, keys?: string[]): Op[] {
  type Side = 't' | 'r' | 'b' | 'l'
  const c: Record<string, Style> = {}, no = null as unknown as undefined, merges = mergesOf(s)
  const put = (r: number, col: number, x: Style) => { const k = keyOf(r, col); c[k] = { ...c[k], ...x } }
  const has = (r: number, col: number, side: Side) => r >= 0 && col >= 0 && r < MAX_ROWS && col < MAX_COLS && !!s.cells[keyOf(r, col)]?.s?.[`b${side}`]
  const clear = (r: number, col: number, side: Side) => { if (has(r, col, side)) put(r, col, { [`b${side}`]: no, ...(s.cells[keyOf(r, col)]?.s?.[`b${side}c`] ? { [`b${side}c`]: no } : {}) }) }
  /** Kante setzen; Farbe nur anfassen, wenn es eine gibt oder gab */
  const set = (r: number, col: number, side: Side, x: { n: Line; c?: string } | null) => x ? put(r, col, { [`b${side}`]: x.n, ...(x.c ? { [`b${side}c`]: x.c } : s.cells[keyOf(r, col)]?.s?.[`b${side}c`] ? { [`b${side}c`]: no } : {}) }) : clear(r, col, side)
  const rows = rowsOf(b, keys)
  for (const [i, r] of rows.entries()) for (let col = b.c1; col <= b.c2; col++) {
    // Innenlinien eines Verbunds gibt es nicht
    const m = merges.at(r, col), top = !i ? e.top : m && r > m.r1 && e.h ? undefined : e.h, left = col === b.c1 ? e.left : m && col > m.c1 && e.v ? undefined : e.v
    if (top !== undefined) { set(r, col, 't', top); clear(i ? rows[i - 1] : r - 1, col, 'b') }
    if (left !== undefined) { set(r, col, 'l', left); clear(r, col - 1, 'r') }
    if (i === rows.length - 1 && e.bottom !== undefined) { set(r, col, 'b', e.bottom); clear(r + 1, col, 't') }
    if (col === b.c2 && e.right !== undefined) { set(r, col, 'r', e.right); clear(r, col + 1, 'l') }
    if (m && (m.r1 !== r || m.c1 !== col)) continue
    const own = s.cells[keyOf(r, col)]?.s
    for (const k of ['dd', 'du'] as const) { const x = e[k]; if (x) put(r, col, { [k]: x.n, ...(x.c ? { dc: x.c } : own?.dc ? { dc: no } : {}) }); else if (x === null && own?.[k]) put(r, col, { [k]: no }) }
    if (own?.dc && !(e.dd === undefined ? own.dd : e.dd) && !(e.du === undefined ? own.du : e.du)) put(r, col, { dc: no })
  }
  return Object.keys(c).length ? [{ t: 'style', s: s.id, c }] : []
}
// [feature:cellformat:else]
// /** Rahmen um und in einem Bereich. Die gemeinsame Kante mit der Nachbarzelle steht nur an einer der beiden Zellen. */
// export function borderOps(s: Sheet, b: Box, kind: Border): Op[] {
//   const c: Record<string, Style> = {}, no = null as unknown as undefined
//   const put = (r: number, col: number, x: Style) => { if (r >= 0 && col >= 0 && r < MAX_ROWS && col < MAX_COLS) { const k = keyOf(r, col); c[k] = { ...c[k], ...x } } }
//   const w = kind === 'none' ? no : kind === 'thick' ? 2 : 1, all = kind === 'all' || kind === 'none', outer = all || kind === 'outer' || kind === 'thick'
//   for (let r = b.r1; r <= b.r2; r++) for (let col = b.c1; col <= b.c2; col++) {
//     if (r === b.r1 ? outer || kind === 'top' : all) { put(r, col, { bt: w }); if (s.cells[keyOf(r - 1, col)]?.s?.bb) put(r - 1, col, { bb: no }) }
//     if (col === b.c1 ? outer || kind === 'left' : all) { put(r, col, { bl: w }); if (col && s.cells[keyOf(r, col - 1)]?.s?.br) put(r, col - 1, { br: no }) }
//     if (r === b.r2 && (outer || kind === 'bottom') || kind === 'none') { put(r, col, { bb: w }); if (r === b.r2 && s.cells[keyOf(r + 1, col)]?.s?.bt) put(r + 1, col, { bt: no }) }
//     if (col === b.c2 && (outer || kind === 'right') || kind === 'none') { put(r, col, { br: w }); if (col === b.c2 && s.cells[keyOf(r, col + 1)]?.s?.bl) put(r, col + 1, { bl: no }) }
//   }
//   return [{ t: 'style', s: s.id, c }]
// }
// [/feature:cellformat]
/** Text aus einem anderen Programm einfügen. */
export function pasteText(s: Sheet, sel: Box, text: string, lang: Lang): { ops: Op[]; box: Box } {
  const rows = parseTsv(text), h = rows.length, w = Math.max(...rows.map(r => r.length)), box = pasteBox(sel, h, w), cells: Record<string, string> = {}
  for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) cells[keyOf(r, c)] = rows[(r - box.r1) % h][(c - box.c1) % w] ?? ''
  return { ops: typeOps(s, cells, lang), box }
}

// ---------------- Rückgängig ----------------

/** Ein Arbeitsschritt des Benutzers: die Einzelschritte und das, was sie aufhebt. */
export interface Step { done: Op[]; back: Op[] }
/** Einzelschritte nacheinander anwenden und das Gegenstück dazu sammeln. */
export function run(t: Table, ops: Op[]): { table: Table; step: Step } {
  const back: Op[][] = []
  for (const op of ops) { back.unshift(invert(t, op)); t = apply(t, op) }
  return { table: t, step: { done: ops, back: back.flat() } }
}
