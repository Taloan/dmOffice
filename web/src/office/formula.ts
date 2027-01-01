// Formeln der Tabelle (.dmtable): zerlegen und Bezüge verschieben; gerechnet wird in evaluate.ts. Ohne Oberfläche, damit es sich prüfen lässt (tests/officeTable.test.ts).
// Gespeichert werden Formeln immer mit englischen Namen, Komma zwischen den Argumenten und Dezimalpunkt; angezeigt wird die Schreibweise der Sprache.

import { GERMAN, SAME_NAME, UNSUPPORTED } from './functionNames.ts'

export interface CellError { err: string }
export type Value = number | string | boolean | null | CellError
export const isError = (v: unknown): v is CellError => typeof v === 'object' && v !== null && 'err' in v
const error = (err: string): CellError => ({ err })

/** Fehlerwerte, die auf Deutsch anders heißen */
export const ERRORS_DE: Record<string, string> = { '#REF!': '#BEZUG!', '#VALUE!': '#WERT!', '#N/A': '#NV', '#NUM!': '#ZAHL!', '#CIRC!': '#ZIRKEL!', '#SPILL!': '#ÜBERLAUF!', '#CALC!': '#KALK!' }
const ENGLISH = Object.fromEntries([...Object.entries(UNSUPPORTED), ...Object.entries(GERMAN)].map(([en, de]) => [de, en]))
export type Lang = 'de' | 'en'
/** Name einer Funktion in der Sprache der Oberfläche */
export const functionName = (en: string, lang: Lang) => lang === 'de' ? GERMAN[en] ?? UNSUPPORTED[en] ?? en : en

// ---------------- Adressen ----------------

export const colName = (c: number): string => { let s = ''; for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s }
export const colIndex = (name: string): number => { let n = 0; for (const ch of name.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
export const keyOf = (row: number, col: number): string => colName(col) + (row + 1)
export function parseKey(key: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(key)
  if (!m) throw new Error('Adresse: ' + key)
  return { row: Number(m[2]) - 1, col: colIndex(m[1]) }
}

// ---------------- Zerlegen ----------------

/** p, n: Stelle und Länge im zerlegten Text (s kann davon abweichen, etwa beim übersetzten Funktionsnamen).
 * fn: Name vor einer Klammer, name: anderer Name; tab: strukturierter Verweis „Kunden[Ort]“; arr: feste Werte {1,2;3,4}; ext: Verweis auf eine andere Datei oder über mehrere Blätter */
interface Token { k: 'num' | 'str' | 'ref' | 'name' | 'fn' | 'op' | 'arg' | 'ws' | 'err' | 'tab' | 'arr' | 'ext'; s: string; p: number; n: number }
const SHEET = `'(?:[^']|'')+'|[\\p{L}_][\\p{L}\\p{N}_.]*`
const REF = new RegExp(`^(?:(${SHEET})!)?(\\$?[A-Za-z]{1,3}\\$?\\d{1,7}(?::\\$?[A-Za-z]{1,3}\\$?\\d{1,7})?|\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3})(?![\\p{L}\\p{N}_(.!\\[])`, 'u')
/** Ganze Zeilen „3:5“ */
const ROWS = new RegExp(`^((?:${SHEET})!)?\\$?(\\d{1,7}):\\$?(\\d{1,7})(?![\\p{L}\\p{N}_(.!])`, 'u')
const EXTERNAL = new RegExp(`^(?:\\[[^\\[\\]]+\\][\\p{L}\\p{N}_. ]*!|'[^'\\[]*\\[(?:[^'\\]]|'')+\\](?:[^']|'')*'!|[\\p{L}_][\\p{L}\\p{N}_.]*:[\\p{L}_][\\p{L}\\p{N}_.]*!|'(?:[^':]|'')+:(?:[^':]|'')+'!)(?:\\$?[A-Za-z]{1,3}\\$?\\d{1,7}(?::\\$?[A-Za-z]{1,3}\\$?\\d{1,7})?|\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3}|[\\p{L}\\p{N}_.\\\\]+)`, 'u')
const PARTS: [string, string][] = [['#Headers', '#Kopfzeilen'], ['#Data', '#Daten'], ['#All', '#Alle'], ['#Totals', '#Ergebnisse'], ['#This Row', '#Diese Zeile']]

/** Länge eines strukturierten Verweises am Anfang von s; 0: keiner. Ein ' schützt das folgende Zeichen. */
function tabLength(s: string): number {
  const m = /^(?:[\p{L}_\\][\p{L}\p{N}_.\\]*)?\[/u.exec(s)
  if (!m) return 0
  for (let i = m[0].length, open = 1; i < s.length; i++) {
    if (s[i] === "'") i++
    else if (s[i] === '[') { if (++open > 2) return 0 } else if (s[i] === ']' && !--open) return i + 1
  }
  return 0
}
/** Feste Werte {…}: Trennzeichen je Sprache. Deutsch trennt Spalten mit „.“ und Zeilen mit „;“. */
const arrayText = (s: string, from: Lang, to: Lang) => from === to ? s : s.split(/("(?:[^"]|"")*")/).map((x, i) => i % 2 ? x
  : from === 'de' ? x.replace(/[.,]/g, c => c === '.' ? ',' : '.').replace(/#(?:BEZUG!|WERT!|NV|ZAHL!)/g, e => Object.keys(ERRORS_DE).find(k => ERRORS_DE[k] === e)!).replace(/\bWAHR\b/gi, 'TRUE').replace(/\bFALSCH\b/gi, 'FALSE')
    : x.replace(/#(?:REF!|VALUE!|N\/A|NUM!)/g, e => ERRORS_DE[e]).replace(/[.,]/g, c => c === ',' ? '.' : ',').replace(/\bTRUE\b/gi, 'WAHR').replace(/\bFALSE\b/gi, 'FALSCH')).join('')
const tabText = (s: string, from: Lang, to: Lang) => from === to ? s : PARTS.reduce((x, [en, de]) => x.replace(new RegExp(`\\[${from === 'de' ? de : en}\\]`, 'gi'), `[${to === 'de' ? de : en}]`), s).replace(/\](\s*)[;,](\s*)\[/g, `]$1${to === 'de' ? ';' : ','}$2[`)

/** open: auch Unfertiges zerlegen (beim Tippen) statt zu werfen */
function tokens(src: string, lang: Lang, open = false): Token[] {
  const out: Token[] = []
  const arg = lang === 'de' ? ';' : ',', number = lang === 'de' ? /^(?:\d+(?:,\d+)?|,\d+)(?:[eE][+-]?\d+)?/ : /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/
  for (let i = 0; i < src.length;) {
    const rest = src.slice(i)
    let m: RegExpExecArray | null, n: number
    const push = (k: Token['k'], s: string, length = s.length) => { out.push({ k, s, p: i, n: length }); i += length }
    if ((m = /^\s+/.exec(rest))) push('ws', m[0])
    else if ((m = /^"(?:[^"]|"")*"/.exec(rest))) push('str', m[0])
    else if ((m = /^#(?:DIV\/0!|REF!|NAME\?|N\/A|VALUE!|NUM!|CIRC!|NULL!|SPILL!|CALC!)/.exec(rest))) push('err', m[0])
    else if (lang === 'de' && (m = /^#(?:BEZUG!|WERT!|NV|ZAHL!|ZIRKEL!|ÜBERLAUF!|KALK!)/i.exec(rest))) { const de = m[0].toUpperCase(); push('err', Object.keys(ERRORS_DE).find(k => ERRORS_DE[k] === de)!, de.length) }
    else if ((m = EXTERNAL.exec(rest))) push('ext', m[0])
    else if ((m = REF.exec(rest))) push('ref', m[0])
    else if ((m = ROWS.exec(rest))) push('ref', `${m[1] ?? ''}$A${m[2]}:$ZZ${m[3]}`, m[0].length)
    else if ((n = tabLength(rest))) push('tab', tabText(rest.slice(0, n), lang, 'en'), n)
    else if ((m = number.exec(rest))) push('num', m[0].replace(',', '.'))
    else if ((m = /^[\p{L}_\\][\p{L}\p{N}_.\\?]*/u.exec(rest))) {
      const up = m[0].toUpperCase(), call = /^\s*\(/.test(rest.slice(m[0].length)), en = lang === 'de' ? ENGLISH[up] ?? up : up
      if (call || en === 'TRUE' || en === 'FALSE') push('fn', en, m[0].length); else push('name', m[0])
    } else if ((m = /^\{(?:[^{}"]|"(?:[^"]|"")*")*\}/.exec(rest))) push('arr', arrayText(m[0], lang, 'en'), m[0].length)
    else if (rest[0] === arg) push('arg', ',', 1)
    else if ((m = /^(?:<=|>=|<>|[-+*/^&=<>%():@#])/.exec(rest))) push('op', m[0])
    else if (open) push(rest[0] === '"' ? 'str' : 'op', rest[0] === '"' ? rest : rest[0])
    else throw new Error('Zeichen: ' + rest[0])
  }
  return out
}
const join = (list: Token[], lang: Lang): string => list.map(x =>
  lang === 'en' ? x.s : x.k === 'num' ? x.s.replace('.', ',') : x.k === 'arg' ? ';' : x.k === 'err' ? ERRORS_DE[x.s] ?? x.s : x.k === 'fn' ? functionName(x.s, 'de') : x.k === 'arr' ? arrayText(x.s, 'en', 'de') : x.k === 'tab' ? tabText(x.s, 'en', 'de') : x.s).join('')

/** Eingabe in der Sprache des Benutzers (ohne „=“) → gespeicherte Form. Nicht zerlegbar: unverändert. */
export function fromLocal(src: string, lang: Lang): string {
  try { return tokens(src, lang).map(x => x.k === 'ref' ? upperRef(x.s) : x.s).join('') } catch { return src }
}
export function toLocal(src: string, lang: Lang): string { try { return join(tokens(src, 'en'), lang) } catch { return src } }
const upperRef = (s: string) => { const i = s.lastIndexOf('!'); return s.slice(0, i + 1) + s.slice(i + 1).toUpperCase() }

/** Ausgangsformel einer Excel-Datei lesbar: ohne die Vorsätze, die nur in der Datei stehen. {…}: Matrixformel */
export const sourceText = (x: string, lang: Lang): string => { const a = x[0] === '{' && x.endsWith('}'), s = '=' + toLocal((a ? x.slice(1, -1) : x).replace(/_xl(?:fn|ws|pm|udf)\./g, ''), lang); return a ? `{${s}}` : s }

// ---------------- Bezüge ----------------

interface End { row: number | null; col: number; absRow: boolean; absCol: boolean }
export interface Ref { sheet: string | null; a: End; b: End | null }

function parseRef(s: string): Ref {
  const i = s.lastIndexOf('!')
  const sheet = i < 0 ? null : s[0] === "'" ? s.slice(1, i - 1).replace(/''/g, "'") : s.slice(0, i)
  const ends = s.slice(i + 1).split(':').map((p): End => {
    const m = /^(\$?)([A-Za-z]+)(\$?)(\d*)$/.exec(p)!
    return { absCol: !!m[1], col: colIndex(m[2]), absRow: !!m[3], row: m[4] ? Number(m[4]) - 1 : null }
  })
  return { sheet, a: ends[0], b: ends[1] ?? null }
}
export const quoteSheet = (name: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`
const endText = (e: End) => (e.absCol ? '$' : '') + colName(e.col) + (e.row == null ? '' : (e.absRow ? '$' : '') + (e.row + 1))
const refText = (r: Ref) => (r.sheet == null ? '' : quoteSheet(r.sheet) + '!') + endText(r.a) + (r.b ? ':' + endText(r.b) : '')

/** Bezüge in einer Formel, wie sie gerade getippt ist (ohne „=“), mit ihrer Stelle im Text. */
export const refSpans = (src: string, lang: Lang): { from: number; to: number; ref: Ref }[] =>
  tokens(src, lang, true).filter(x => x.k === 'ref').map(x => ({ from: x.p, to: x.p + x.n, ref: parseRef(x.s) }))
export const writeRef = (r: Ref) => refText(r)
/** F4: D5 → $D$5 → D$5 → $D5 → D5; bei einem Bereich beide Enden gleich. */
export function cycleRef(r: Ref): Ref {
  const { absRow, absCol, row } = r.a
  // Ganze Spalten (D:D) haben keine Zeile: nur fest oder nicht
  const [c, w] = row == null ? [!absCol, false] : absCol && absRow ? [false, true] : absRow ? [true, false] : absCol ? [false, false] : [true, true]
  const end = (e: End): End => ({ ...e, absCol: c, absRow: w })
  return { ...r, a: end(r.a), b: r.b && end(r.b) }
}

/** Jeden Bezug einer gespeicherten Formel umschreiben; null = der Bezug gibt es nicht mehr (#REF!). */
export function mapRefs(src: string, fn: (r: Ref) => Ref | null): string {
  let list: Token[]
  try { list = tokens(src, 'en') } catch { return src }
  return list.map(x => { if (x.k !== 'ref') return src.slice(x.p, x.p + x.n); const r = fn(parseRef(x.s)); return r ? refText(r) : '#REF!' }).join('')
}

/** Formel Stück für Stück umschreiben; undefined: unverändert. Wirft, wenn sie nicht zerlegbar ist. */
export const rewrite = (src: string, lang: Lang, fn: (k: Token['k'], s: string, at: number) => string | undefined): string => tokens(src, lang).map(x => fn(x.k, x.s, x.p) ?? src.slice(x.p, x.p + x.n)).join('')
/** Formel an eine andere Zelle kopieren: relative Bezüge wandern mit, $ bleibt. */
export function moveFormula(src: string, rows: number, cols: number): string {
  const end = (e: End): End | null => {
    const row = e.row == null || e.absRow ? e.row : e.row + rows, col = e.absCol ? e.col : e.col + cols
    return (row != null && row < 0) || col < 0 ? null : { ...e, row, col }
  }
  return mapRefs(src, r => { const a = end(r.a), b = r.b && end(r.b); return a && (b || !r.b) ? { ...r, a, b } : null })
}

/**
 * Formel beim Tauschen von Zeilen und Spalten von from nach to: Ein relativer Bezug zeigt danach so weit nach unten wie vorher nach rechts und umgekehrt.
 * Ist ein Teil fest ($) oder meint er eine ganze Spalte, meint die Formel weiter genau diese Zellen.
 */
export function turnFormula(src: string, from: { row: number; col: number }, to: { row: number; col: number }): string {
  const free = (e: End | null) => !e || e.row != null && !e.absRow && !e.absCol
  const end = (e: End): End | null => { const row = to.row + e.col - from.col, col = to.col + e.row! - from.row; return row < 0 || col < 0 || col > 16383 ? null : { ...e, row, col } }
  return mapRefs(src, r => { if (!free(r.a) || !free(r.b)) return r; const a = end(r.a), b = r.b && end(r.b); return a && (b || !r.b) ? { ...r, a, b } : null })
}

/** Nach dem Einfügen (n > 0) oder Löschen (n < 0) von Zeilen/Spalten ab at: Bezüge auf dieses Blatt anpassen. own: Die Formel steht selbst dort. */
export function shiftFormula(src: string, sheet: string, own: boolean, axis: 'row' | 'col', at: number, n: number): string {
  const move = (v: number) => v < at ? v : v + n
  return mapRefs(src, r => {
    if (r.sheet == null ? !own : r.sheet !== sheet) return r
    const a = r.a[axis], b = r.b ? r.b[axis] : a
    if (a == null || b == null) return r
    if (n > 0) return { ...r, a: { ...r.a, [axis]: move(a) }, b: r.b && { ...r.b, [axis]: move(b) } }
    const gone = (v: number) => v >= at && v < at - n
    const lo = Math.min(a, b), hi = Math.max(a, b)
    if (gone(lo) && gone(hi)) return null
    const from = gone(lo) ? at : move(lo), to = gone(hi) ? at - 1 : move(hi)
    return { ...r, a: { ...r.a, [axis]: a <= b ? from : to }, b: r.b && { ...r.b, [axis]: a <= b ? to : from } }
  })
}
/** Zellen wurden verschoben: Bezüge, die ganz im verschobenen Bereich liegen, folgen. at/to: Blatt der Formel vorher und nachher. */
export function followMove(src: string, at: string, to: string, m: { from: string; into: string; r1: number; c1: number; r2: number; c2: number; rows: number; cols: number }): string {
  return mapRefs(src, r => {
    const own = r.sheet ?? at, ends = [r.a, r.b ?? r.a]
    const moved = own === m.from && ends.every(e => e.row != null && e.row >= m.r1 && e.row <= m.r2 && e.col >= m.c1 && e.col <= m.c2)
    const end = (e: End): End => moved ? { ...e, row: e.row! + m.rows, col: e.col + m.cols } : e
    const sheet = moved ? m.into : own
    return { sheet: sheet === to && (moved || r.sheet === null) ? null : sheet, a: end(r.a), b: r.b && end(r.b) }
  })
}
/** Die Formel zieht in eine andere Zeile um: Bezüge auf die eigene Zeile folgen, alle anderen bleiben. */
export function followRow(src: string, sheet: string, from: number, to: number): string {
  const end = (e: End): End => e.row === from && !e.absRow ? { ...e, row: to } : e
  return mapRefs(src, r => r.sheet == null || r.sheet === sheet ? { ...r, a: end(r.a), b: r.b && end(r.b) } : r)
}
export const renameInFormula = (src: string, from: string, to: string) => mapRefs(src, r => r.sheet === from ? { ...r, sheet: to } : r)

// ---------------- Ausdruck ----------------

/** Strukturierter Verweis: tab Name des Tabellenbereichs („“: der eigene), parts Teile (headers, data, all, totals, this row), from/to Spalten */
export interface TabRef { tab: string; parts: string[]; from: string | null; to: string | null }
/** miss: Argument ausgelassen („a,,b“); p: Stelle im Text */
export type Node = { t: 'val'; v: Value; miss?: boolean } | { t: 'ref'; r: Ref; p?: number } | { t: 'un'; op: string; a: Node } | { t: 'bin'; op: string; a: Node; b: Node } | { t: 'fn'; name: string; args: Node[]; p?: number }
  | { t: 'name'; s: string; p?: number } | { t: 'tab'; x: TabRef; p?: number } | { t: 'arr'; m: Value[][]; p?: number } | { t: 'call'; f: Node; args: Node[] }

/** refs: feste Bezüge. names: benutzte Namen und Tabellenbereiche. dynamic: Bezüge entstehen erst beim Rechnen (INDIREKT, BEREICH.VERSCHIEBEN). */
export interface Parsed { node: Node; refs: Ref[]; names: string[]; dynamic: boolean }
const LEVELS = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/'], ['^']]
const DYNAMIC = new Set(['INDIRECT', 'OFFSET'])
/** Lesen nur die Lage des Bezugs, nicht den Inhalt: keine Abhängigkeit, also auch kein Zirkel */
const PLACE = new Set(['ROW', 'COLUMN', 'ROWS', 'COLUMNS', 'ISREF', 'AREAS', 'SHEET', 'OFFSET', 'FORMULATEXT', 'ISFORMULA'])
/** Tiefer verschachtelt ist keine Formel aus der Praxis; so bleibt der Stapel klein */
const MAX_DEPTH = 200

/** „[[#Headers],[Ort]:[Land]]“ zerlegen */
export function parseTab(s: string): TabRef {
  const at = s.indexOf('['), x: TabRef = { tab: s.slice(0, at), parts: [], from: null, to: null }
  let body = s.slice(at + 1, -1).trim()
  const plain = (c: string) => c.replace(/'(.)/gs, '$1')
  const column = (c: string) => { if (x.from == null) x.from = plain(c); else if (x.to == null) x.to = plain(c); else throw new Error('Spalten') }
  if (body[0] === '@') { x.parts.push('this row'); body = body.slice(1).trim(); if (!body) return x; if (body[0] !== '[') { column(body); return x } }
  if (body[0] !== '[') { if (body[0] === '#') x.parts.push(body.slice(1).toLowerCase()); else if (body) column(body); return x }
  for (let i = 0; i < body.length;) {
    if (/[\s,:]/.test(body[i])) { i++; continue }
    if (body[i] !== '[') throw new Error('Verweis')
    let e = i + 1
    while (e < body.length && body[e] !== ']') e += body[e] === "'" ? 2 : 1
    if (e >= body.length) throw new Error('Verweis')
    const part = body.slice(i + 1, e); i = e + 1
    if (part[0] === '#') x.parts.push(part.slice(1).toLowerCase()); else if (part[0] === '@') { x.parts.push('this row'); if (part.length > 1) column(part.slice(1)) } else column(part)
  }
  return x
}
function parseArray(s: string): Value[][] {
  const rows: Value[][] = [[]]
  let i = 1, wait = true
  while (i < s.length - 1) {
    const rest = s.slice(i, -1)
    let m: RegExpExecArray | null
    const put = (v: Value) => { if (!wait) throw new Error('Matrix'); rows[rows.length - 1].push(v); wait = false; i += m![0].length }
    if ((m = /^\s+/.exec(rest))) i += m[0].length
    else if ((m = /^"((?:[^"]|"")*)"/.exec(rest))) put(m[1].replace(/""/g, '"'))
    else if ((m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/i.exec(rest))) put(Number(m[0]))
    else if ((m = /^(?:TRUE|FALSE)\b/i.exec(rest))) put(/^t/i.test(m[0]))
    else if ((m = /^#[A-Z/0!?]+/.exec(rest))) put(error(m[0]))
    else if (rest[0] === ',' || rest[0] === ';') { if (wait) throw new Error('Matrix'); wait = true; i++; if (rest[0] === ';') rows.push([]) }
    else throw new Error('Matrix')
  }
  if (wait || rows.some(r => r.length !== rows[0].length)) throw new Error('Matrix')
  return rows
}

export function parse(src: string): Parsed {
  const all = tokens(src, 'en'), refs: Ref[] = [], names: string[] = []
  let dynamic = false, depth = 0, i = 0
  // Ein Leerzeichen zwischen zwei Bezügen bildet die Schnittmenge, sonst bedeutet es nichts
  const list = all.filter((x, n) => {
    if (x.k !== 'ws') return true
    const a = all[n - 1], b = all[n + 1], end = a && (a.k === 'ref' || a.k === 'tab' || a.k === 'name' || a.k === 'op' && a.s === ')'), start = b && (b.k === 'ref' || b.k === 'tab' || b.k === 'name' || b.k === 'fn' || b.k === 'op' && b.s === '(')
    return !!end && !!start
  })
  const isOp = (s: string) => list[i]?.k === 'op' && list[i].s === s
  const need = (s: string) => { if (!isOp(s)) throw new Error('erwartet ' + s); i++ }
  const binary = (level: number): Node => {
    if (level === LEVELS.length) return unary()
    if (!level && ++depth > MAX_DEPTH) throw new Error('zu tief')
    let a = binary(level + 1)
    while (list[i]?.k === 'op' && LEVELS[level].includes(list[i].s)) { const op = list[i++].s; a = { t: 'bin', op, a, b: binary(level + 1) } }
    if (!level) depth--
    return a
  }
  const unary = (): Node => {
    const signs: string[] = []
    while (isOp('-') || isOp('+') || isOp('@')) signs.push(list[i++].s)
    let a = cross()
    while (isOp('%')) { i++; a = { t: 'un', op: '%', a } }
    for (const op of signs.reverse()) a = { t: 'un', op, a }
    return a
  }
  // Bezüge verknüpfen: Schnittmenge mit Leerzeichen, Bereich mit „:“
  const cross = (): Node => { let a = span(); while (list[i]?.k === 'ws') { i++; a = { t: 'bin', op: ' ', a, b: span() } } return a }
  const span = (): Node => { let a = post(); while (isOp(':')) { i++; a = { t: 'bin', op: ':', a, b: post() } } return a }
  const post = (): Node => {
    let a = atom()
    for (;;) {
      if (isOp('#')) { i++; a = { t: 'un', op: '#', a } }
      // LAMBDA(x,x+1)(5)
      else if (isOp('(') && (a.t === 'fn' || a.t === 'call')) { i++; a = { t: 'call', f: a, args: args() } }
      else return a
    }
  }
  const args = (): Node[] => {
    const out: Node[] = []
    if (!isOp(')')) for (;;) {
      out.push(list[i]?.k === 'arg' || isOp(')') ? { t: 'val', v: null, miss: true } : binary(0))
      if (list[i]?.k === 'arg') i++; else break
    }
    need(')')
    return out
  }
  const atom = (): Node => {
    const x = list[i++]
    if (!x) throw new Error('Ende')
    if (x.k === 'num') return { t: 'val', v: Number(x.s) }
    if (x.k === 'str') return { t: 'val', v: x.s.slice(1, -1).replace(/""/g, '"') }
    if (x.k === 'err') return { t: 'val', v: error(x.s) }
    if (x.k === 'ref') { const r = parseRef(x.s); refs.push(r); return { t: 'ref', r, p: x.p } }
    if (x.k === 'arr') return { t: 'arr', m: parseArray(x.s), p: x.p }
    if (x.k === 'tab') { const t = parseTab(x.s); names.push(t.tab); return { t: 'tab', x: t, p: x.p } }
    if (x.k === 'name') { names.push(x.s); return { t: 'name', s: x.s, p: x.p } }
    if (x.k === 'op' && x.s === '(') {
      let a = binary(0)
      while (list[i]?.k === 'arg') { i++; a = { t: 'bin', op: ',', a, b: binary(0) } } // Vereinigung (A1,C1)
      need(')'); return a
    }
    if (x.k === 'fn') {
      if (!isOp('(')) { if (x.s === 'TRUE' || x.s === 'FALSE') return { t: 'val', v: x.s === 'TRUE' }; throw new Error('unerwartet ' + x.s) }
      i++
      if (++depth > MAX_DEPTH) throw new Error('zu tief')
      const a = args(); depth--
      if (DYNAMIC.has(x.s)) dynamic = true
      if (PLACE.has(x.s) && a[0]?.t === 'ref') refs.splice(refs.indexOf(a[0].r), 1)
      return { t: 'fn', name: x.s, args: a, p: x.p }
    }
    throw new Error('unerwartet ' + x.s)
  }
  const node = binary(0)
  if (i < list.length) throw new Error('unerwartet ' + list[i].s)
  return { node, refs, names, dynamic }
}

// ---------------- Rechnen ----------------

/** Datum als fortlaufende Zahl wie in Excel (1 = 01.01.1900, mit dessen Schaltjahrfehler), damit Im- und Export passen. */
export const dateSerial = (y: number, m: number, d: number) => { const u = new Date(0); u.setUTCFullYear(y, m - 1, d); const n = Math.round(u.getTime() / 86400000) + 25569; return n < 61 ? n - 1 : n }
export const serialDate = (n: number) => new Date(Math.round(((n < 60 ? n + 1 : n) - 25569) * 86400000))
/** Tag zum Anzeigen, wie Excel ihn nennt: 0 ist der 00.01.1900, 60 der 29.02.1900. m ab 0, w ab Sonntag (vor März 1900 dort um einen Tag verschoben) */
export function dayParts(n: number): { y: number; m: number; d: number; w: number } {
  const w = (n + 6) % 7
  if (n === 0) return { y: 1900, m: 0, d: 0, w }
  if (n === 60) return { y: 1900, m: 1, d: 29, w }
  const x = serialDate(n)
  return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), w }
}

export type Matrix = Value[][]
export interface Box { r1: number; c1: number; r2: number; c2: number }
export interface Source {
  /** Werte eines Bereichs (schon gerechnet); null = das Blatt gibt es nicht */
  range(sheet: string | null, r1: number, c1: number, r2: number, c2: number): Matrix | null
  /** letzte benutzte Zeile eines Blatts, für ganze Spalten (A:A) */
  lastRow(sheet: string | null): number
  now(): Date
  /** Zelle der Formel, für ZEILE() und SPALTE() ohne Angabe; fehlt sie: #VALUE! */
  own?: { row: number; col: number }
  /** TEILERGEBNIS: Zelle auslassen? Gilt für Zellen, die selbst TEILERGEBNIS enthalten, und für gefilterte Zeilen; hidden: auch von Hand ausgeblendete (101–111) */
  skip?(sheet: string | null, row: number, col: number, hidden: boolean): boolean
  /** Enthält die Zelle selbst TEILERGEBNIS oder AGGREGAT? */
  nested?(sheet: string | null, row: number, col: number): boolean
  /** Sprache der Tabelle für mehrdeutige Texte (textFormat.ts); ohne Angabe Deutsch */
  lang?: Lang
  /** Letzte benutzte Zeile und Spalte der ganzen Tabelle: dahinter ist überall nichts */
  used?(): { row: number; col: number }
  /** Inhalt eines Namens; null: gibt es nicht */
  name?(name: string): Node | null
  /** Zellen eines strukturierten Verweises; null: gibt es nicht */
  tab?(x: TabRef): { sheet: string | null; box: Box } | null
  /** Überlauf der Formel in dieser Zelle (A1#) */
  spill?(sheet: string | null, row: number, col: number): Box | null
  /** Formel einer Zelle (FORMELTEXT, ISTFORMEL) */
  formula?(sheet: string | null, row: number, col: number): string | null
  /** Nummer eines Blatts ab 1 und Anzahl; null: gibt es nicht */
  sheet?(name: string | null): number | null
  sheets?(): number
  /** Für ZUFALLSZAHL: meldet zugleich, dass sich das Ergebnis bei jedem Rechnen ändert */
  random?(): number
  /** Gemeinsame Grenze für den Aufwand aller Formeln eines Durchgangs */
  budget?: { left: number }
}
export function boxOf(r: Ref, lastRow: number): Box {
  const b = r.b ?? r.a, r1 = r.a.row ?? 0, r2 = b.row ?? Math.max(lastRow, 0)
  return { r1: Math.min(r1, r2), r2: Math.max(r1, r2), c1: Math.min(r.a.col, b.col), c2: Math.max(r.a.col, b.col) }
}
export { evaluate, evaluateAll, roundTo } from './evaluate.ts'
export const FUNCTIONS = (lang: Lang) => [...SAME_NAME, ...Object.keys(GERMAN)].filter(n => n !== 'TRUE' && n !== 'FALSE').map(n => functionName(n, lang)).sort()
