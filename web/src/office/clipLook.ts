// Zellen aus Excel: Aussehen, Link und Wert aus dem HTML der Zwischenablage. Formeln und bedingte Formatierungen legt Excel dort nicht ab.
import { colorOf, type Css, cssOf, fillOf, rulesOf } from './clipCss.ts'
import { lineOf, LINES } from './cellLook.ts' // [feature:cellformat]
import { type Box, type Lang, moveFormula, parseKey } from './formula.ts'
import { type Clip, MIN_W, parseTsv, toContent } from './grid.ts'
import { type Cell, cellFormats, type NumberFormat, type Op, readStyle, readUrl, type Sheet, show, type Style } from './table.ts'
import { readFormat } from './xlsx/format.ts'

/** num: Wert der Zelle, wenn das HTML ihn neben der Anzeige nennt (LibreOffice sdval, ältere Excel-Versionen x:num) */
export interface Look { s?: Style; u?: string; num?: number }

/** Angaben, die in CSS mit \ geschützt sind: \0022 ist ", \. ist . */
const plain = (v: string) => v.replace(/^"([\s\S]*)"$/, '$1').replace(/\\([0-9a-fA-F]{4}) ?|\\([\s\S])/g, (_, hex?: string, c?: string) => hex ? String.fromCharCode(parseInt(hex, 16)) : c!)
const NAMED: Record<string, string> = { general: 'General', fixed: '0.00', standard: '#,##0.00', percent: '0.00%', scientific: '0.00E+00', 'short date': 'mm-dd-yy', 'short time': 'h:mm', 'medium time': 'h:mm AM/PM', 'long time': 'h:mm:ss' }
/** Zahlenformat; Excel schreibt es immer mit Punkt als Dezimalzeichen, gleich in welcher Sprache es läuft */
function formatOf(v: string | undefined, lang: Lang): NumberFormat | undefined {
  if (!v) return undefined
  const x = plain(v), code = NAMED[x.toLowerCase()] ?? x
  if (code === 'General' || code.length > 255) return undefined
  if (code === 'mm-dd-yy') return { k: 'date' }
  return readFormat(999, new Map([[999, code]]), lang).nf
}
const pt = (v: string | undefined) => { const m = /^([\d.]+)(pt|px)$/i.exec(v?.trim() ?? ''); return m ? Number(m[1]) * (m[2].toLowerCase() === 'px' ? 0.75 : 1) : undefined }
const family = (v: string | undefined) => v?.split(',')[0].replace(/["']/g, '').trim()

const SIDES = [['top', 'bt'], ['right', 'br'], ['bottom', 'bb'], ['left', 'bl']] as const
const KIND: Record<string, string> = { hairline: 'hair', dotted: 'dotted', 'dot-dot-dash': 'dashDotDot', 'dot-dash': 'dashDot', dashed: 'dashed', solid: 'thin', double: 'double', 'dot-dash-slanted': 'slantDashDot' }
/** „1.0pt solid windowtext“ als Linie und Farbe */
function edgeOf(v: string | undefined): { n: number; c?: string } | null {
  const kind = /(?:^|\s)(hairline|dotted|dot-dot-dash|dot-dash-slanted|dot-dash|dashed|solid|double)(?:\s|$)/i.exec(v ?? '')?.[1].toLowerCase()
  if (!kind) return null
  const w = pt(/[\d.]+p[tx]/i.exec(v!)?.[0]) ?? 0.5, c = colorOf(v!.replace(kind, ''))
  // [feature:cellformat]
  if (cellFormats.on) {
    const name = kind === 'solid' ? w >= 1.5 ? 'thick' : w >= 1 ? 'medium' : 'thin' : w >= 1 && (kind === 'dashed' || kind === 'dot-dash' || kind === 'dot-dot-dash') ? 'medium' + KIND[kind][0].toUpperCase() + KIND[kind].slice(1) : KIND[kind]
    return { n: lineOf(LINES.find(l => l.name === name)?.n ?? 1).n, ...(c && c !== '#000000' ? { c } : {}) }
  }
  // [/feature:cellformat]
  return { n: w >= 1 ? 2 : 1 }
}

/** Liest eine Zelle; gleiche Klassen und Angaben werden nur einmal gerechnet */
export function lookReader(doc: Document, lang: Lang): (td: Element) => Look {
  const rules = rulesOf(doc), base = rules.get('td') ?? {}, known = new Map<string, Style | undefined>()
  // Die Standardschrift der Mappe bleibt weg: Sonst stünde jede Zelle in einer anderen Schrift als der Rest der Tabelle
  const usual = { ff: family(base['font-family']), fs: pt(base['font-size']) }
  const styleOf = (c: Css): Style | undefined => {
    const s: Record<string, unknown> = {}, ff = family(c['font-family']), fs = pt(c['font-size']), deco = c['text-decoration'] ?? '', ink = colorOf(c.color), al = c['text-align']?.toLowerCase(), va = c['vertical-align']?.toLowerCase()
    if (Number(c['font-weight']) >= 600 || c['font-weight'] === 'bold') s.b = true
    if (c['font-style'] === 'italic') s.i = true
    if (/underline/.test(deco)) { s.u = true; if (/double/.test(c['text-underline-style'] ?? '') && cellFormats.on) s.ud = true }
    if (/line-through/.test(deco)) s.st = true
    if (ff && ff !== usual.ff) s.ff = ff
    if (fs && fs !== usual.fs) s.fs = Math.round(fs * 2) / 2
    if (ink && ink !== '#000000') s.c = ink
    const bg = fillOf(c)
    if (bg) s.bg = bg
    if (al === 'left' || al === 'center' || al === 'right' || al === 'justify') s.al = al
    if (va === 'top' || va === 'middle') s.va = va
    if (c['white-space'] === 'normal') s.wrap = true
    const rot = Number(c['mso-rotate'] ?? 0), ind = Number(c['mso-char-indent-count'] ?? 0)
    if (rot) s.rot = rot
    if (ind) s.ind = ind
    for (const [side, k] of SIDES) { const e = edgeOf(c['border-' + side] ?? c.border); if (e) { s[k] = e.n; if (e.c) s[k + 'c'] = e.c } }
    s.nf = formatOf(c['mso-number-format'], lang)
    return readStyle(s)
  }
  return td => {
    const key = `${td.getAttribute('class') ?? ''}|${(td.getAttribute('style') ?? '').replace(/(?:^|;)\s*(?:width|height)\s*:[^;]*/gi, '')}`
    if (!known.has(key)) known.set(key, styleOf(cssOf(td, rules)))
    const s = known.get(key), struck = !!td.querySelector('s,strike,del') && td.querySelector('s,strike,del')!.textContent === td.textContent, u = readUrl(td.querySelector('a[href]')?.getAttribute('href')), num = numberIn(td)
    return { ...(s || struck ? { s: struck ? { ...s, st: true } : s } : {}), ...(u && !u.includes('!') ? { u } : {}), ...(num !== undefined ? { num } : {}) }
  }
}
/** Genauer Wert neben der Anzeige */
export function numberIn(td: Element): number | undefined {
  const v = (td.getAttribute('sdval') ?? td.getAttribute('x:num') ?? '').trim(), n = Number(/^-?\d+,\d+(?:E[+-]?\d+)?$/i.test(v) ? v.replace(',', '.') : v)
  return v && Number.isFinite(n) ? n : undefined
}

/** Passt der genaue Wert zur Anzeige? Er darf sich nur um das unterscheiden, was das Runden wegnimmt, sonst gilt die Anzeige */
export function fitsText(n: number, text: string, lang: Lang): boolean {
  const x = toContent(text, lang, undefined), v = x.c?.v
  if (typeof v !== 'number') return false
  if (near(show(n, x.nf, lang), text)) return true
  const k = x.nf?.k
  // Ein Tag ohne Uhrzeit, eine Uhrzeit ohne Sekunden
  if (k && k !== 'num' && k !== 'cur' && k !== 'pct') return Math.abs(n - v) < (Number.isInteger(v) ? 1 : 1 / 1440)
  const m = (lang === 'de' ? /,(\d+)/ : /\.(\d+)/).exec(text)
  return Math.abs(n - v) <= 10 ** -((m?.[1].length ?? 0) + (/%/.test(text) ? 2 : 0)) / 2 * (1 + 1e-9) + Math.abs(v) * 1e-14
}

const near = (a: string, b: string) => a.replace(/[\s\u00a0\u202f]+/g, ' ').trim() === b.replace(/[\s\u00a0\u202f]+/g, ' ').trim()
/** Inhalt einer Zelle aus Anzeige, Zahlenformat und genauem Wert. Das Format gilt nur, wenn es mit dem Wert wieder dieselbe Anzeige ergibt */
function cellOf(text: string, look: Look | null, lang: Lang, links: boolean): Cell | null {
  const { nf, ...rest } = look?.s ?? {}, asText = nf?.k === 'text', x = toContent(text, lang, asText ? { nf } : undefined)
  let c: Cell = x.c ? { ...x.c } : {}, own = asText ? nf : x.nf
  if (text && !asText && c.f === undefined) {
    const typed = typeof c.v === 'number' ? c.v : undefined
    if (nf) {
      const tries = [look?.num, typed]
      // „12 Stk“, „49,000 EUR“: die Zahl darin, wenn das Format den Rest dazu schreibt
      if (typed === undefined) { const n = toContent(text.replace(/[^\d.,+\-%]/g, ''), lang, undefined).c?.v; if (typeof n === 'number') tries.push(n) }
      const v = tries.find(v => v !== undefined && near(show(v, nf, lang), text))
      if (v !== undefined) { c = { v }; own = nf }
    } else if (look?.num !== undefined && typed !== undefined && fitsText(look.num, text, lang)) c = { v: look.num }
  }
  const s: Style = { ...rest, ...(own ? { nf: own } : {}), ...(typeof c.v === 'string' && c.v.includes('\n') ? { wrap: true } : {}) }
  if (Object.keys(s).length) c.s = s
  if (links && look?.u && c.f === undefined && c.v !== undefined) c.u = look.u
  return Object.keys(c).length ? c : null
}

/** Genaue Werte statt der gerundeten Anzeige, wo der Text eine Zahl ist */
export const exactOps = (ops: Op[], box: Box, nums: (number | undefined)[][]): Op[] => ops.map(o => {
  if (o.t !== 'val') return o
  const w = Math.max(1, ...nums.map(r => r?.length ?? 0))
  return { ...o, c: Object.fromEntries(Object.entries(o.c).map(([k, x]) => { const p = parseKey(k), n = nums[(p.row - box.r1) % nums.length]?.[(p.col - box.c1) % w]; return [k, typeof x?.v === 'number' && n !== undefined ? { ...x, v: n } : x] })) } as Op
})
/** Spaltenbreiten nur für Spalten, die sonst leer sind und noch keine eigene Breite haben: Einfügen verschiebt nichts, was schon da ist */
export function freshWidths(s: Sheet, box: Box, cols: (number | null)[]): Op[] {
  const used = new Set(Object.keys(s.cells).map(parseKey).filter(p => p.row < box.r1 || p.row > box.r2).map(p => p.col)), c: Record<string, number> = {}
  cols.forEach((w, i) => { const at = box.c1 + i; if (w && at <= box.c2 && !s.cols?.[at] && !used.has(at)) c[at] = Math.max(MIN_W, Math.min(1000, Math.round(w))) })
  return Object.keys(c).length ? [{ t: 'width', s: s.id, c }] : []
}

/** Eingefügte Tabelle mit Aussehen als kopierter Bereich. at: Hier wird eingefügt, damit eine als Text mitgebrachte Formel dieselben Zellen meint */
export function clipOf(text: string, looks: (Look | null)[][], merges: Box[], at: { row: number; col: number }, lang: Lang, links: boolean, owns: { row: number; clip: Clip }[] = []): Clip {
  // Leere Zeilen am Ende fehlen im Text
  const rows = parseTsv(text), h = Math.max(rows.length, ...owns.map(o => o.row + o.clip.cells.length)), w = Math.max(1, ...rows.map(r => r.length), ...owns.map(o => o.clip.cells[0].length))
  const cells = Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_x, c) => cellOf(rows[r]?.[c] ?? '', looks[r]?.[c] ?? null, lang, links)))
  // Der Rahmen eines Verbunds steht an seiner Ecke; rechts und unten gehört er an die Zellen am Rand
  for (const m of merges) {
    const s = cells[m.r1]?.[m.c1]?.s as Record<string, unknown> | undefined
    if (!s) continue
    for (let r = m.r1; r <= Math.min(m.r2, h - 1); r++) for (let c = m.c1; c <= Math.min(m.c2, w - 1); c++) {
      if (r === m.r1 && c === m.c1) continue
      const e: Record<string, unknown> = {}
      for (const [k, on] of [['bt', r === m.r1], ['br', c === m.c2], ['bb', r === m.r2], ['bl', c === m.c1]] as const) if (on && s[k]) { e[k] = s[k]; if (s[k + 'c']) e[k + 'c'] = s[k + 'c'] }
      cells[r][c] = Object.keys(e).length ? { s: e as Style } : null
    }
  }
  // Rechnende Tabellen von dmOffice darin: ihre Formeln zählen ab ihrer eigenen Ecke
  for (const o of owns) o.clip.cells.forEach((r, i) => r.forEach((x, c) => { cells[o.row + i][c] = x?.f === undefined ? x : { ...x, f: moveFormula(x.f, at.row + o.row, at.col) } }))
  return { text, sheet: '', box: { r1: at.row, c1: at.col, r2: at.row + h - 1, c2: at.col + w - 1 }, cells, ...(merges.length ? { merges } : {}) }
}
