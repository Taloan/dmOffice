// [feature:cellformat]
// „Zellen formatieren“ ohne Oberfläche: gemeinsame Eigenschaften einer Auswahl, Schritte aus den Änderungen, Kategorien der Zahlenformate
// und Formatcodes in der Sprache des Benutzers. Geprüft in tests/officeCellFormat.test.ts.
import { stronger } from './cellLook.ts'
import type { Lang } from './formula.ts'
import { type Box, type Edges, edgeOps, rowsOf } from './grid.ts'
import { keyOf, parseKey } from './formula.ts'
import { isCovered, mergeOps, mergesOf, unmergeOps } from './merge.ts'
import { codeInfo, isCode, literal, parseCode, plainFormat, shownCode } from './numberCode.ts'
import { apply, type Line, type NumberFormat, type Op, type Sheet, type Style, type Table } from './table.ts'
import { writeFormat } from './xlsx/format.ts'

// ---------------- Kategorien ----------------

export type Category = 'general' | 'num' | 'cur' | 'date' | 'time' | 'pct' | 'frac' | 'sci' | 'text' | 'custom'
export const CATEGORIES: Category[] = ['general', 'num', 'cur', 'date', 'time', 'pct', 'frac', 'sci', 'text', 'custom']
/** Einstellungen einer Kategorie. code: bei Datum, Uhrzeit, Bruch und Benutzerdefiniert; bei Datum fehlt er für das gewöhnliche Datum */
export interface NumberSettings { cat: Category; d?: number; group?: boolean; cur?: string; red?: boolean; code?: string }

/** Auswahl der Datumsformen; '' ist das gewöhnliche Datum */
export const dateCodes = (lang: Lang): string[] => {
  const dot = lang === 'de' ? '\\.' : ''
  return ['', 'dd/mm/yy', 'd/m/yyyy', 'yyyy-mm-dd', `d${dot} mmm yyyy`, `d${dot} mmmm yyyy`, `ddd, dd/mm/yyyy`, `dddd, d${dot} mmmm yyyy`, `d${dot} mmm`, 'mmm yy', 'mmmm yyyy', 'dd/mm/yyyy hh:mm', 'dd/mm/yyyy hh:mm:ss']
}
export const TIME_CODES = ['hh:mm', 'hh:mm:ss', 'h:mm AM/PM', 'h:mm:ss AM/PM', '[h]:mm', '[h]:mm:ss', 'mm:ss', 'mm:ss.0']
/** Bis zu einer, zwei und drei Stellen, danach feste Nenner */
export const FRACTION_CODES = ['# ?/?', '# ??/??', '# ???/???', '# ?/2', '# ?/4', '# ?/8', '# ??/16', '# ?/10', '# ??/100']

const tail = (d = 0) => d > 0 ? '.' + '0'.repeat(Math.min(d, 20)) : ''
const red = (code: string) => `${code};[Red]-${code}`
/** Einstellungen → Zahlenformat; undefined ist „Standard“ */
export function formatOf(x: NumberSettings): NumberFormat | undefined {
  const own = (code: string): NumberFormat => ({ k: 'code', code })
  switch (x.cat) {
    case 'num': { const d = x.d ?? 2, base = (x.group === false ? '0' : '#,##0') + tail(d); return x.red ? own(red(base)) : x.group === false ? own(base) : { k: 'num', d } }
    case 'cur': { const nf: NumberFormat = { k: 'cur', cur: x.cur ?? 'EUR', ...((x.d ?? 2) !== 2 ? { d: x.d } : {}) }; return x.red ? own(red(String(writeFormat(nf)))) : nf }
    case 'pct': { const d = x.d ?? 0; return x.red ? own(red(`0${tail(d)}%`)) : { k: 'pct', d } }
    case 'sci': return own(`0${tail(x.d ?? 2)}E+00`)
    case 'date': return x.code ? own(x.code) : { k: 'date' }
    case 'time': return own(x.code ?? TIME_CODES[0])
    case 'frac': return own(x.code ?? FRACTION_CODES[0])
    case 'text': return { k: 'text' }
    case 'custom': return x.code ? plainFormat(x.code)?.nf ?? (plainFormat(x.code) ? undefined : own(x.code)) : undefined
    default: return undefined
  }
}
/** Zahlenformat → Einstellungen. Was die Einstellungen nicht genau wiedergeben, ist benutzerdefiniert. */
export function settingsOf(nf: NumberFormat | undefined): NumberSettings {
  if (!nf) return { cat: 'general' }
  if (nf.k === 'num') return { cat: 'num', d: nf.d ?? 2, group: true, red: false }
  if (nf.k === 'cur') return { cat: 'cur', d: nf.d ?? 2, cur: nf.cur ?? 'EUR', red: false }
  if (nf.k === 'pct') return { cat: 'pct', d: nf.d ?? 0, red: false }
  if (nf.k !== 'code') return { cat: nf.k }
  const code = nf.code!, i = codeInfo(code), one = !code.replace(/"[^"]*"|\\./g, '').includes(';')
  if (!i) return { cat: 'custom', code }
  if (one && i.k === 'date') return { cat: i.day ? 'date' : 'time', code }
  if (one && i.k === 'frac') return { cat: 'frac', code }
  const m = /^(.*);\[Red\]\\?-(.*)$/i.exec(code), base = m && m[1].replace(/\\ /g, ' ') === m[2].replace(/\\ /g, ' ') ? m[1] : null, plain = base ? plainFormat(base)?.nf : undefined, pct = base && /^(?:#,##)?0(?:\.(0{1,20}))? ?%$/.exec(base.replace(/\\ /g, ' '))
  if (pct) return { cat: 'pct', d: pct[1]?.length ?? 0, red: true }
  const tries: NumberSettings[] = [...(plain ? [{ ...settingsOf(plain), red: true }] : []), { cat: 'num', d: i.d, group: false, red: false }, { cat: 'num', d: i.d, group: false, red: true }, { cat: 'sci', d: i.d }]
  for (const x of tries) { const y = formatOf(x); if (y?.code === code || x.red && plain && y?.code?.replace(/\\ /g, ' ') === code.replace(/\\ /g, ' ').replace(/;\[Red\]\\-/i, ';[Red]-')) return x }
  return { cat: 'custom', code }
}
/** Kategorie für die Anzeige im Menüband: großzügiger als settingsOf, „0,00 kg“ ist trotzdem benutzerdefiniert */
export const categoryOf = (nf: NumberFormat | undefined): Category => {
  const { cat } = settingsOf(nf), i = cat === 'custom' ? codeInfo(nf!.code!) : null
  return i?.k === 'date' ? i.day ? 'date' : 'time' : i?.k === 'frac' ? 'frac' : i?.k === 'sci' ? 'sci' : i?.pct ? 'pct' : cat
}
/** Sprachneutraler Code eines Formats, auch der einfachen Arten: Ausgangspunkt für „Benutzerdefiniert“ */
export function codeOf(nf: NumberFormat | undefined): string {
  if (!nf) return 'General'
  const x = nf.k === 'code' ? nf.code! : writeFormat(nf)
  return typeof x === 'string' ? x : nf.k === 'text' ? '@' : 'dd/mm/yyyy'
}

// ---------------- Codes in der Sprache des Benutzers ----------------

const COLORS: [string, string][] = [['Black', 'Schwarz'], ['White', 'Weiß'], ['Red', 'Rot'], ['Green', 'Grün'], ['Blue', 'Blau'], ['Yellow', 'Gelb'], ['Magenta', 'Magenta'], ['Cyan', 'Zyan'], ['Color', 'Farbe']]
const bracketTo = (raw: string, from: 0 | 1): string => {
  const inner = raw.slice(1, -1)
  if (inner[0] === '$') return raw
  if (/^[<>=]/.test(inner)) return `[${from ? inner.replace(',', '.') : inner.replace('.', ',')}]`
  const m = /^(\p{L}+)( ?\d*)$/u.exec(inner), c = m && COLORS.find(x => x[from].toLowerCase() === m[1].toLowerCase())
  return c ? `[${c[1 - from]}${m[2]}]` : raw
}
/** Stücke, die in beiden Sprachen gleich zu lesen sind: "fester Text", \x, _x, *x, [Klammer], sonst einzelne Zeichen */
const PIECES = /"[^"]*"?|[\\_*][\s\S]?|\[[^\]]*\]?|[\s\S]/g
/** Zeichen, die eine Zahl auch ohne \ als festen Text zeigt */
const LOOSE: Record<Lang, RegExp> = { de: /^[^\x00-\x7f]$|^[acfiklopqruvwxz:]$/i, en: /^[^\x00-\x7f]$|^[acfijklopqrtuvwxz:]$/i }
/** Gespeicherter Code → Schreibweise im Eingabefeld */
export function localCode(code: string, lang: Lang): string {
  const p = parseCode(shownCode(code, lang))
  if (!p) return code
  const parts = new Set(['y', 'm', 'd', 'h', 'min', 's', 'el'])
  // Der Code selbst, nicht sein zerlegter Ersatz (Kurzform m/d/yy h:mm)
  return [...p.nums, ...(p.text ? [p.text] : [])].map(x => x.toks.map((y, i) => {
    const c = y.raw[0] === '\\' ? y.raw.slice(1) : ''
    if (c === ' ' || c === '-' || x.k !== 'date' && LOOSE[lang].test(c)) return c
    if (lang === 'en') return y.raw
    if (y.raw[0] === '[') return bracketTo(y.raw, 0)
    if (y.t === 'lit' && /^[jt]$/i.test(y.raw)) return '\\' + y.raw
    switch (y.t) {
      case 'y': return 'J'.repeat(y.raw.length)
      case 'm': return 'M'.repeat(y.raw.length)
      case 'd': return 'T'.repeat(y.raw.length)
      case 'min': case 'h': case 's': return y.raw.toLowerCase()
      case 'gen': return y.raw && 'Standard'
      case 'sep': return '.'
      case 'frac': return y.raw.replace('.', ',')
    }
    if (y.raw === '.') return x.k === 'date' ? '.' : ','
    if (y.raw === ',') return x.k === 'date' ? ',' : '.'
    if (x.k === 'date' && y.raw === '\\/') return '/'
    // „T. MMMM“: Der Punkt steht nicht zwischen zwei Teilen des Datums und bleibt beim Zurücklesen fester Text
    if (x.k === 'date' && y.raw === '\\.' && !(parts.has(x.toks[i - 1]?.t) && parts.has(x.toks[i + 1]?.t))) return '.'
    return y.raw
  }).join('')).join(';')
}
/** Was der Benutzer meint, so schreiben, wie es in der Datei steht: 0:00 als 0\:00, e+ als E+, mm-dd-yy als mm\-dd\-yy */
function tidy(code: string): string {
  const sections: string[][] = [[]]
  for (const x of code.match(PIECES) ?? []) if (x === ';') sections.push([]); else sections[sections.length - 1].push(x)
  return literal(sections.map(l => {
    const bare = l.map(x => x.length === 1 ? x : ' ').join('').replace(/general|AM\/PM|A\/P/gi, m => ' '.repeat(m.length))
    if (/[ymdhs]/i.test(bare) || l.some(x => /^\[(h+|m+|s+)\]$/i.test(x))) return l.join('')
    return l.map((x, i) => x === ':' && /[\d#?]/.test(bare.slice(i)) ? '\\:' : x === 'e' && /^[+-]$/.test(l[i + 1] ?? '') ? 'E' : x).join('')
  }).join(';'))
}
/** Eingabe → gespeicherter Code; er kann ungültig sein, das prüft readCustom */
export function neutralCode(text: string, lang: Lang): string {
  if (lang === 'en') return tidy(text.trim())
  const sections: string[][] = [[]]
  for (const x of text.trim().match(PIECES) ?? []) if (x === ';') sections.push([]); else sections[sections.length - 1].push(x)
  return tidy(sections.map(l => {
    const bare = l.map(x => x.length === 1 ? x : ' ').join('').replace(/standard/gi, '        ').replace(/AM\/PM|A\/P/gi, m => ' '.repeat(m.length)), isDate = /[tjmhsdy]/i.test(bare.replace(/e[+-]/gi, '  ')) || l.some(x => /^\[(h+|m+|s+)\]$/i.test(x))
    let out = ''
    for (let i = 0; i < l.length; i++) {
      const x = l[i], rest = l.slice(i, i + 8).join('')
      if (x.length > 1) { out += x[0] === '[' ? bracketTo(x, 1) : x; continue }
      if (/^standard/i.test(rest)) { out += 'General'; i += 7; continue }
      const half = /^(AM\/PM|A\/P)/i.exec(rest)
      if (half) { out += half[0].toUpperCase(); i += half[0].length - 1; continue }
      if (!isDate) { out += x === ',' ? '.' : x === '.' ? ',' : x; continue }
      const between = /[tjmhsdy\]]/i.test((l[i - 1] ?? '').slice(-1)) && /^[tjmhsdy]/i.test(l[i + 1] ?? '')
      out += /t/i.test(x) ? 'd' : /j/i.test(x) ? 'y' : /[mhsdy]/i.test(x) ? x.toLowerCase() : x === '.' ? between ? '/' : '\\.' : x === '/' ? '\\/' : x === ',' && /s|\]/i.test((l[i - 1] ?? '').slice(-1)) && l[i + 1] === '0' ? '.' : x
    }
    return out
  }).join(';'))
}
/** Eingabe im Feld „Benutzerdefiniert“ prüfen; null: ungültig. nf fehlt bei „Standard“ */
export function readCustom(text: string, lang: Lang): { nf?: NumberFormat } | null {
  const code = neutralCode(text, lang)
  if (!isCode(code)) return null
  const nf = formatOf({ cat: 'custom', code })
  return nf ? { nf } : {}
}

// ---------------- Gemeinsame Eigenschaften ----------------

/** s: was alle Zellen gleich haben (fehlt eine Angabe, hat sie keine); mixed: worin sie sich unterscheiden */
export interface Common { s: Style; mixed: Set<keyof Style> }
const same = (a: unknown, b: unknown) => a === b || typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b)
/** keys: die Zellen, auf die auch die Änderungen gehen; verdeckte Zellen eines Verbunds zählen nicht */
export function commonStyle(sheet: Sheet, keys: string[]): Common {
  const merges = mergesOf(sheet), mixed = new Set<keyof Style>()
  let s: Style | null = null, last: Style | undefined | null = null
  for (const k of keys) {
    const x = sheet.cells[k]?.s
    if (x === last) continue
    if (merges.list.length) { const p = parseKey(k); if (isCovered(merges, p.row, p.col)) continue }
    last = x
    if (!s) { s = { ...x }; continue }
    for (const n of new Set([...Object.keys(s), ...Object.keys(x ?? {})]) as Set<keyof Style>) if (!mixed.has(n) && !same(s[n], x?.[n])) { mixed.add(n); delete s[n] }
  }
  return { s: s ?? {}, mixed }
}
export type EdgeName = keyof Edges
export type Edge = { n: Line; c?: string } | null | 'mixed'
/** Ganze Spalten enden unten nicht, ganze Zeilen rechts nicht: Dort gibt es keine äußere Kante */
export interface Open { bottom?: boolean; right?: boolean }
export const openOf = (whole: 'row' | 'col' | 'all' | undefined): Open => ({ ...(whole === 'col' || whole === 'all' ? { bottom: true } : {}), ...(whole === 'row' || whole === 'all' ? { right: true } : {}) })
/** Kanten eines Bereichs, wie sie zu sehen sind; h und v fehlen, wenn es keine inneren gibt. keys: seine sichtbaren Zellen */
export function commonEdges(sheet: Sheet, b: Box, keys?: string[], open: Open = {}): Partial<Record<EdgeName, Edge>> {
  const out: Partial<Record<EdgeName, Edge>> = {}, merges = mergesOf(sheet), st = (r: number, c: number): Style | undefined => r < 0 || c < 0 ? undefined : sheet.cells[keyOf(r, c)]?.s
  const see = (k: EdgeName, n: Line | undefined, c: string | undefined) => { const x: Edge = n ? { n, ...(c ? { c } : {}) } : null, o = out[k]; if (o === undefined) out[k] = x; else if (o !== 'mixed' && !same(o, x)) out[k] = 'mixed' }
  const line = (k: EdgeName, one: [Line | undefined, string | undefined], two: [Line | undefined, string | undefined]) => see(k, ...(stronger(one[0], two[0]) ? one : two))
  const rows = rowsOf(b, keys)
  for (const [i, r] of rows.entries()) for (let c = b.c1; c <= b.c2; c++) {
    const s = st(r, c), m = merges.list.length ? merges.at(r, c) : null
    if (!m || r === m.r1) { const o = st(i ? rows[i - 1] : r - 1, c); line(!i ? 'top' : 'h', [s?.bt, s?.btc], [o?.bb, o?.bbc]) }
    if (!m || c === m.c1) { const o = st(r, c - 1); line(c === b.c1 ? 'left' : 'v', [s?.bl, s?.blc], [o?.br, o?.brc]) }
    if (i === rows.length - 1 && !open.bottom) { const o = st(r + 1, c); line('bottom', [s?.bb, s?.bbc], [o?.bt, o?.btc]) }
    if (c === b.c2 && !open.right) { const o = st(r, c + 1); line('right', [s?.br, s?.brc], [o?.bl, o?.blc]) }
    if (!m || r === m.r1 && c === m.c1) { see('dd', s?.dd, s?.dc); see('du', s?.du, s?.dc) }
  }
  return out
}

// ---------------- Schritte ----------------

/** Nur, was im Dialog geändert wurde. style: null entfernt eine Angabe. merge: verbinden oder lösen */
export interface CellChanges { style?: { [K in keyof Style]?: Style[K] | null }; edges?: Edges; merge?: boolean }
/**
 * Die Schritte für alle Zellen, zusammen ein Schritt für Rückgängig (g.apply bzw. do_ mit der ganzen Liste).
 * box: der Bereich wie bei range(); keys: seine sichtbaren Zellen wie bei restyle(). dropped: so viele Inhalte entfallen beim Verbinden.
 */
export function formatOps(sheet: Sheet, box: Box, keys: string[], ch: CellChanges, open: Open = {}): { ops: Op[]; dropped: number } {
  const c: Record<string, Style> = {}, change = Object.entries(ch.style ?? {}).filter(([, v]) => v !== undefined)
  if (change.length) for (const k of keys) {
    const old = sheet.cells[k]?.s as Record<string, unknown> | undefined, patch: Record<string, unknown> = Object.fromEntries(change)
    const gone = (n: keyof Style) => { if (old?.[n] !== undefined && patch[n] === undefined) patch[n] = null }
    if (patch.u === null || patch.u === false) gone('ud')
    if (patch.u === true && !('ud' in patch)) gone('ud')
    // Umbrechen und Anpassen schließen sich aus; ein Einzug braucht eine Seite
    if (patch.wrap) gone('fit'); else if (patch.fit) gone('wrap')
    if (typeof patch.ind === 'number' && patch.ind > 0 && patch.al === undefined && !['left', 'right', 'dist'].includes(old?.al as string)) patch.al = 'left'
    for (const [n, v] of Object.entries(patch)) if (v === null || v === false ? old?.[n] === undefined : same(old?.[n], v)) delete patch[n]; else if (v === false) patch[n] = null
    if (Object.keys(patch).length) c[k] = patch as Style
  }
  // Am offenen Ende steht höchstens eine innere Linie, die mit den anderen entfällt
  const edges = ch.edges && { ...ch.edges, ...(open.bottom ? { bottom: ch.edges.h === null ? null : undefined } : {}), ...(open.right ? { right: ch.edges.v === null ? null : undefined } : {}) }
  if (edges) for (const op of edgeOps(sheet, box, edges, keys)) if (op.t === 'style') for (const [k, x] of Object.entries(op.c)) c[k] = { ...c[k], ...x } as Style
  const ops: Op[] = Object.keys(c).length ? [{ t: 'style', s: sheet.id, c }] : []
  if (ch.merge === undefined) return { ops, dropped: 0 }
  if (!ch.merge) return { ops: [...ops, ...unmergeOps(sheet, box)], dropped: 0 }
  // Der Inhalt zieht mit seinem Zahlenformat nach oben links: mit dem neuen, nicht mit dem bisherigen
  const now = ops.length ? apply({ format: 'dmtable', version: 1, sheets: [sheet] } as Table, ops[0]).sheets[0] : sheet, m = mergeOps(now, box)
  return { ops: [...ops, ...m.ops], dropped: m.dropped }
}

// ---------------- Verhalten der Felder im Dialog ----------------

/** Die markierten Zellen unterscheiden sich in dieser Angabe */
export const MIXED = Symbol('gemischt')
export type Seen<T> = T | undefined | typeof MIXED
export type StylePatch = NonNullable<CellChanges['style']>

/** Vorschläge für „Benutzerdefiniert“ */
export const CUSTOM_CODES = ['General', '0', '0.00', '#,##0', '#,##0.00', '#,##0;[Red]-#,##0', '#,##0.00;[Red]-#,##0.00', '0%', '0.00%', '0.00E+00', '# ?/?', 'dd/mm/yyyy', 'd\\. mmmm yyyy', 'mmm yy', 'hh:mm', '[h]:mm', 'dd/mm/yyyy hh:mm', '0.00" kg"', '000000', '@']
/** Einstellungen beim Wechsel der Kategorie; „Benutzerdefiniert“ beginnt mit dem Code des bisherigen Formats */
export function pickCategory(from: NumberSettings | null, cat: Category): NumberSettings {
  if (from?.cat === cat) return from
  switch (cat) {
    case 'num': return { cat, d: 2, group: true, red: false }
    case 'cur': return { cat, d: 2, cur: 'EUR', red: false }
    case 'pct': return { cat, d: 0, red: false }
    case 'sci': return { cat, d: 2 }
    case 'time': return { cat, code: TIME_CODES[0] }
    case 'frac': return { cat, code: FRACTION_CODES[0] }
    case 'custom': return { cat, code: codeOf(from ? formatOf(from) : undefined) }
    default: return { cat }
  }
}
/** Angaben, die eine Änderung nach sich zieht, damit der Dialog zeigt, was danach in den Zellen steht. now: bisheriger Stand der Felder */
export function follow(p: StylePatch, now: (k: keyof Style) => unknown): StylePatch {
  const out = { ...p }, sides = ['left', 'right', 'dist']
  if (p.wrap && now('fit')) out.fit = null
  if (p.fit && now('wrap')) out.wrap = null
  if (p.ind && !('al' in p) && now('al') !== MIXED && !sides.includes(now('al') as string)) out.al = 'left'
  if ('al' in p && !sides.includes(p.al as string) && now('ind') && !p.ind) out.ind = null
  return out
}
/** Zahl aus einem Eingabefeld, mit Komma oder Punkt; null: ungültig */
export function readNumber(text: string, min: number, max: number, whole = true): number | null {
  const s = text.trim().replace('−', '-').replace(',', '.').replace(/\s*[°%]$/, ''), n = Number(s)
  return /^-?\d+(\.\d{1,2})?$/.test(s) && n >= min && n <= max && (!whole || Number.isInteger(n)) ? n : null
}
/** Farbe aus dem Eingabefeld: #RRGGBB oder #RGB, auch ohne # */
export function readHex(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())
  return m ? '#' + (m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1]).toUpperCase() : null
}
export type EdgeMap = Partial<Record<EdgeName, Edge>>
type Pen = { n: Line; c?: string } | null
const onEdge = (now: EdgeMap, k: EdgeName, x: Pen): Edges => {
  // Beide Diagonalen haben eine gemeinsame Linienart und Farbe, mehr kennt auch Excel nicht
  const other = k === 'dd' ? 'du' : k === 'du' ? 'dd' : null, o = other && x ? now[other] : null
  return { [k]: x, ...(other && o && !same(o, x) ? { [other]: x } : {}) }
}
/** Klick auf eine Kante: Linie setzen; steht sie dort schon genau so, wird sie entfernt. pen null: „Keine“ */
export const clickEdge = (now: EdgeMap, k: EdgeName, pen: Pen): Edges => { const x = now[k]; return onEdge(now, k, pen && x && x !== 'mixed' && x.n === pen.n && x.c === pen.c ? null : pen) }
/** Schnellwahl: none entfernt alles, auch die Diagonalen */
export function presetEdges(now: EdgeMap, k: 'none' | 'outer' | 'in', pen: Pen): Edges {
  const names = (k === 'none' ? Object.keys(now) : (k === 'outer' ? ['top', 'right', 'bottom', 'left'] : ['h', 'v']).filter(x => x in now)) as EdgeName[]
  return Object.fromEntries(names.map(x => [x, k === 'none' ? null : pen]))
}
/** Kante an einer Stelle der Vorschau (w × h); innere Kanten liegen in der Mitte. near: Fangweite in Pixeln */
export function edgeAt(x: number, y: number, w: number, h: number, now: EdgeMap, near = 10): EdgeName | null {
  const inH = 'h' in now, inV = 'v' in now, list: [EdgeName, number][] = [['top', Math.abs(y)], ['bottom', Math.abs(h - y)], ['left', Math.abs(x)], ['right', Math.abs(w - x)], ...(inH ? [['h', Math.abs(y - h / 2)] as [EdgeName, number]] : []), ...(inV ? [['v', Math.abs(x - w / 2)] as [EdgeName, number]] : [])]
  const best = list.reduce((a, b) => b[1] < a[1] ? b : a)
  if (best[1] <= near) return best[0]
  // Diagonalen je Zelle
  const cw = inV ? w / 2 : w, ch = inH ? h / 2 : h, u = x % cw, v = y % ch, len = Math.hypot(cw, ch), down = Math.abs(u * ch - v * cw) / len, up = Math.abs(u * ch + v * cw - cw * ch) / len
  return Math.min(down, up) > near ? null : down <= up ? 'dd' : 'du'
}
/** Kontrollkästchen „Zellen verbinden“: Bereich ist genau ein Verbund, enthält einen (mixed) oder keinen */
export function mergeState(sheet: Sheet, b: Box): boolean | 'mixed' {
  const l = mergesOf(sheet).list.filter(m => m.r1 <= b.r2 && m.r2 >= b.r1 && m.c1 <= b.c2 && m.c2 >= b.c1)
  return l.length === 1 && l[0].r1 === b.r1 && l[0].c1 === b.c1 && l[0].r2 === b.r2 && l[0].c2 === b.c2 || (l.length ? 'mixed' : false)
}
// [/feature:cellformat]
