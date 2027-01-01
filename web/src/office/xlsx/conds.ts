// Bedingte Formatierung in Excel-Dateien: lesen (conditionalFormatting samt Erweiterung x14 und dxfs aus styles.xml), schreiben als conditionalFormatting.
// Regeln, die eine Datei auf viele Teilbereiche und mehrere Blöcke zerstückelt hat, kommen als eine Regel mit zusammengefassten Bereichen an.
import { type Area, cornerOf, joinAreas, MAX_AREAS, meets } from '../areas.ts'
import { type Cond, type CondStyle, ICONS, mapCond, newCondId, ordered, type Period, PERIODS, type Point } from '../conds.ts'
import { keyOf, type Lang, moveFormula, parseKey } from '../formula.ts'
import type { Sheet } from '../table.ts'
import { cellFormats } from '../table.ts' // [feature:cellformat]
import { lineNamed, lineXml } from './lines.ts' // [feature:cellformat]
import { back, baseOf, OPS, ownAreas, placeOf, sqrefOf } from './checks.ts'
import { type Book, resolveNames } from './checkNames.ts'
import { type ColorRef, type FormatInfo, readColor, readFormat, writeFormat } from './format.ts'
import { exactLook } from './format.ts' // [feature:xlsxkeep]
import type { Notes } from './notes.ts'
import { attr, esc, escAttr, flag, scan, unescapeX } from './xml.ts'

const ref = (a: string): ColorRef => { const n = (k: string) => { const v = attr(a, k); return v === undefined ? undefined : Number(v) }; return { rgb: attr(a, 'rgb'), theme: n('theme'), indexed: n('indexed'), tint: n('tint'), auto: flag(a, 'auto') } }
const pick = <T,>(m: Record<string, T>, k: string | undefined): T | undefined => k !== undefined && Object.hasOwn(m, k) ? m[k] : undefined
const SIDES: Record<string, 'bt' | 'br' | 'bb' | 'bl'> = { top: 'bt', right: 'br', end: 'br', bottom: 'bb', left: 'bl', start: 'bl' }

// ---------------- Formate (dxf) ----------------

const DAY_CODE = 'dd/mm/yyyy'
/** Zahlenformat einer Regel: Hier zählt für Excel nur der Code, nicht die Nummer (gemessen). mm-dd-yy mit Nummer 14 schrieb dmOffice früher für das gewöhnliche Datum. */
function ruleFormat(a: string, lang: Lang): FormatInfo {
  const id = Number(attr(a, 'numFmtId')), code = attr(a, 'formatCode')
  if (code === undefined || code === DAY_CODE) return readFormat(code ? 14 : id, new Map(), lang)
  const nr = id === 14 ? id : Math.max(id, 164)
  return readFormat(nr, new Map([[nr, code]]), lang)
}
// [feature:xlsxkeep]
/** Formate, von denen nur ein Teil übernommen ist (Farbverlauf, Muster, Linienart, Zahlenformat) */
const rough = new WeakSet<object>()
/** Fehlt etwas von dem, was dieses Element angibt? */
function partly(n: string, a: string, up: string | undefined, lang: Lang): boolean {
  if (n === 'gradientFill') return true
  if (n === 'patternFill') return !['solid', 'none', undefined].includes(attr(a, 'patternType'))
  if (up === 'font') return n === 'u' && /^double|Accounting$/.test(attr(a, 'val') ?? '')
  if (up === 'border' && !exactLook()) return !['thin', 'medium', 'none', undefined].includes(attr(a, 'style'))
  if (n === 'numFmt') return !!ruleFormat(a, lang).lossy
  return false
}
// [/feature:xlsxkeep]
/** Liest die Formate aus styles.xml (dxfs) und die eines einzelnen dxf in der Erweiterung x14 */
export class DxfReader {
  readonly list: CondStyle[] = []
  private cur: CondStyle | null = null
  private readonly path: string[] = []
  private side: 'bt' | 'br' | 'bb' | 'bl' | undefined // [feature:cellformat]
  private pattern = ''
  private fg: string | undefined
  private bg: string | undefined
  private readonly theme: string[]
  private readonly lang: Lang
  constructor(theme: string[], lang: Lang) { this.theme = theme; this.lang = lang }
  open(n: string, a: string) {
    const up = this.path[this.path.length - 1]
    this.path.push(n)
    if (n === 'dxf') { this.cur = {}; return }
    const s = this.cur
    if (!s) return
    if (partly(n, a, up, this.lang)) rough.add(s) // [feature:xlsxkeep]
    if (up === 'font') {
      if (n === 'b') s.b = flag(a, 'val', true); else if (n === 'i') s.i = flag(a, 'val', true); else if (n === 'strike') s.st = flag(a, 'val', true)
      else if (n === 'u') s.u = attr(a, 'val') !== 'none'
      else if (n === 'color') { const x = readColor(ref(a), this.theme); if (x) s.c = x }
    } else if (n === 'patternFill') { this.pattern = attr(a, 'patternType') ?? ''; this.fg = this.bg = undefined }
    else if (up === 'patternFill') { if (n === 'fgColor') this.fg = readColor(ref(a), this.theme); else if (n === 'bgColor') this.bg = readColor(ref(a), this.theme) }
    // [feature:cellformat]
    else if (cellFormats.on && up === 'border') { const k = pick(SIDES, n), l = lineNamed(attr(a, 'style')); this.side = k && l ? k : undefined; if (k && l) s[k] = l }
    else if (cellFormats.on && n === 'color' && this.path[this.path.length - 3] === 'border') { const x = readColor(ref(a), this.theme); if (this.side && x && x !== '#000000') s[`${this.side}c`] = x }
    // [/feature:cellformat]
    else if (up === 'border') { const k = pick(SIDES, n), st = attr(a, 'style'); if (k && st && st !== 'none') s[k] = /^(medium|thick|double|slantDashDot)/.test(st) ? 2 : 1 }
    else if (n === 'numFmt') { const { nf } = ruleFormat(a, this.lang); if (nf) s.nf = nf }
  }
  close(n: string) {
    this.path.pop()
    if (n === 'patternFill' && this.cur && this.pattern !== 'none') { const c = this.bg ?? this.fg; if (c) this.cur.bg = c }
    if (n === 'dxf' && this.cur) { this.list.push(this.cur); this.cur = null }
  }
}
export function readDxfs(xml: string, theme: string[], lang: Lang): CondStyle[] {
  const r = new DxfReader(theme, lang)
  scan(xml, { open: (n, a) => r.open(n, a), close: n => r.close(n) })
  return r.list
}

// ---------------- Lesen ----------------

interface Vo { a: string; v: string }
interface Raw { a: string; f: string[]; vo: Vo[]; colors: string[]; bar?: string; icon?: string; neg?: string; custom?: true; link: string; dxf?: CondStyle }
interface Group { x14: boolean; sqref: string; rules: Raw[] }
interface Item { cond: Cond; areas: Area[]; hull: Area; base: { row: number; col: number }; prio: number; agg: boolean; stat: string; at: boolean }
export interface CondCtx { dxfs: CondStyle[]; book: Book; theme: string[]; lang: Lang; read: (f: string) => { f: string | null } }

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?$/i
const quote = (s: string) => `"${s.replace(/"/g, '""')}"`
const canon = (x: unknown): string => Array.isArray(x) ? `[${x.map(canon).join(',')}]` : x && typeof x === 'object' ? `{${Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${JSON.stringify(k)}:${canon(v)}`).join(',')}}` : JSON.stringify(x)
const hullOf = (on: Area[]): Area => on.reduce((m, a) => [Math.min(m[0], a[0]), Math.min(m[1], a[1]), Math.max(m[2], a[2]), Math.max(m[3], a[3])], [...on[0]] as Area)

/** Sammelt die Regeln eines Blatts; aufgelöst werden sie, wenn Formate, Blätter und Namen bekannt sind. */
export class CondReader {
  readonly groups: Group[] = []
  private g: Group | null = null
  private r: Raw | null = null
  private vo: Vo | null = null
  private ext = 0
  private inDxf = false
  private part: 'f' | 'vof' | 'sqref' | 'id' | null = null
  private dxf: DxfReader | null = null
  private readonly theme: string[]
  private readonly lang: Lang
  constructor(theme: string[], lang: Lang) { this.theme = theme; this.lang = lang }
  open(n: string, a: string): boolean {
    const g = this.g
    if (!g) {
      if (n === 'ext') this.ext++
      else if (n === 'conditionalFormatting') { this.g = { x14: this.ext > 0, sqref: attr(a, 'sqref') ?? '', rules: [] }; this.groups.push(this.g); return true }
      return false
    }
    if (this.inDxf) { this.dxf!.open(n, a); return true }
    const r = this.r
    if (n === 'cfRule') { this.r = { a, f: [], vo: [], colors: [], link: '' }; g.rules.push(this.r) }
    else if (!r) { if (n === 'sqref') this.part = 'sqref' }
    else if (n === 'dxf') { this.inDxf = true; this.dxf = new DxfReader(this.theme, this.lang); this.dxf.open(n, a) }
    else if (n === 'cfvo') { this.vo = { a, v: '' }; r.vo.push(this.vo) }
    else if (n === 'formula' || n === 'f') { if (this.vo) this.part = 'vof'; else { r.f.push(''); this.part = 'f' } }
    else if (n === 'sqref') this.part = 'sqref'
    else if (n === 'id') this.part = 'id'
    else if (n === 'color') r.colors.push(a)
    else if (n === 'negativeFillColor') r.neg = a
    else if (n === 'dataBar') r.bar = a
    else if (n === 'iconSet') r.icon = a
    else if (n === 'cfIcon') r.custom = true
    return true
  }
  text(s: string): boolean {
    const g = this.g, r = this.r
    if (!g) return false
    if (this.part === 'sqref') g.sqref += s
    else if (r && this.part === 'f') r.f[r.f.length - 1] += s
    else if (r && this.part === 'vof') this.vo!.v += s
    else if (r && this.part === 'id') r.link += s
    return true
  }
  close(n: string): boolean {
    if (!this.g) { if (n === 'ext' && this.ext > 0) this.ext--; return false }
    if (this.inDxf) { this.dxf!.close(n); if (n === 'dxf') { this.inDxf = false; this.r!.dxf = this.dxf!.list[0] } return true }
    this.part = null
    if (n === 'cfvo') this.vo = null
    else if (n === 'cfRule') this.r = null
    else if (n === 'conditionalFormatting') { this.g = null; this.r = null; this.vo = null }
    return true
  }

  finish(sheet: Sheet, c: CondCtx, notes: Notes) {
    const links = new Map<string, { r: Raw; sqref: string }>(), used = new Set<string>(), items: Item[] = []
    const idOf = (r: Raw) => attr(r.a, 'id')?.trim().toLowerCase()
    for (const g of this.groups) if (g.x14) for (const r of g.rules) { const id = idOf(r); if (id) links.set(id, { r, sqref: g.sqref }) }
    for (const g of this.groups) if (!g.x14) for (const r of g.rules) {
      const id = r.link.trim().toLowerCase(), over = id ? links.get(id) : undefined
      if (id && over) used.add(id)
      const x = this.make(sheet, c, notes, r, over?.r, g.sqref, items.length)
      if (x) items.push(x)
    }
    for (const g of this.groups) if (g.x14) for (const r of g.rules) { const id = idOf(r); if (id && used.has(id)) continue; const x = this.make(sheet, c, notes, r, undefined, g.sqref, items.length); if (x) items.push(x) }
    if (!items.length) return
    items.sort((p, q) => p.prio - q.prio)
    // Gleiche Regeln auf mehreren Bereichen werden eine; was dazwischen liegt und dieselben Zellen trifft, hält sie auseinander
    const out: Item[] = []
    for (const it of items) {
      let hit = -1
      if (!it.agg) for (let j = out.length - 1; j >= 0; j--) {
        const o = out[j]
        if (!o.agg && o.stat === it.stat && same(it, o)) { hit = j; break }
        if (meets(o.hull, it.hull) && o.areas.some(a => it.areas.some(b => meets(a, b)))) break
      }
      if (hit < 0) { out.push(it); continue }
      const o = out[hit]
      o.areas.push(...it.areas)
      o.hull = hullOf([o.hull, it.hull])
    }
    const conds: NonNullable<Sheet['conds']> = {}
    out.forEach((o, i) => {
      let on = joinAreas(o.areas)
      if (on.length > MAX_AREAS) { notes.add('condition', `${sheet.name}!${keyOf(on[MAX_AREAS][0], on[MAX_AREAS][1])}`); on = on.slice(0, MAX_AREAS) }
      conds[newCondId()] = { ...o.cond, n: i + 1, on, ...(o.at ? { at: keyOf(o.base.row, o.base.col) } : {}) }
    })
    sheet.conds = conds
  }

  private make(sheet: Sheet, c: CondCtx, notes: Notes, r: Raw, over: Raw | undefined, sqref: string, order: number): Item | null {
    const place = placeOf(sheet.name, sqref), on = ownAreas(sqref), base = baseOf(sqref), fail = () => { notes.add('condition', place); return null }
    if (!on.length) return fail()
    const type = attr(r.a, 'type') ?? ''
    const formula = (s: string | undefined): string | null => { if (s === undefined) return null; const y = c.read(resolveNames(unescapeX(s), sheet.name, c.book).f).f; return y && !/#REF!/.test(y) ? y : null }
    const x: Cond = { k: 'cell', n: 0, on }
    const val = (v: Vo) => attr(v.a, 'val') ?? v.v.trim()
    const point = (v: Vo, color?: string): Point | null => {
      const t = attr(v.a, 'type'), s = val(v)
      let p: Point
      if (t === 'min' || t === 'max') p = { t }
      else if (t === 'autoMin' || t === 'autoMax') p = { t: 'auto' }
      else if (t === 'num' || t === 'percent' || t === 'percentile' || t === 'formula') {
        const f = NUMBER.test(s) ? String(Number(s)) : formula(s)
        if (!f) return null
        p = { t: t === 'percent' ? 'pct' : t === 'percentile' ? 'pctl' : 'num', v: f }
      } else return null
      if (color) p.c = color
      return p
    }
    const hex = (a: string | undefined) => a === undefined ? undefined : readColor(ref(a), c.theme)
    const cfvo = (m: Raw) => m.vo
    const f0 = r.f[0] === undefined ? undefined : formula(r.f[0]), f1 = r.f[1] === undefined ? undefined : formula(r.f[1])
    switch (type) {
      case 'cellIs': {
        const op = pick(OPS, attr(r.a, 'operator')), two = op === 'between' || op === 'outside'
        if (!op || !f0 || (two && !f1)) return fail()
        x.k = 'cell'; x.op = op; x.a = f0; if (two) x.b = f1!
        break
      }
      case 'containsText': case 'notContainsText': case 'beginsWith': case 'endsWith': {
        const text = unescapeX(attr(r.a, 'text') ?? '')
        if (!text) return fail()
        x.k = 'text'; x.a = quote(text)
        if (type === 'notContainsText') x.not = true; else if (type === 'beginsWith') x.how = 'start'; else if (type === 'endsWith') x.how = 'end'
        break
      }
      case 'timePeriod': { const when = attr(r.a, 'timePeriod') as Period; if (!PERIODS.includes(when)) return fail(); x.k = 'date'; x.when = when; break }
      case 'containsBlanks': case 'notContainsBlanks': x.k = 'blank'; if (type[0] === 'n') x.not = true; break
      case 'containsErrors': case 'notContainsErrors': x.k = 'error'; if (type[0] === 'n') x.not = true; break
      case 'duplicateValues': case 'uniqueValues': x.k = 'dup'; if (type[0] === 'u') x.not = true; break
      case 'top10': {
        const rank = Number(attr(r.a, 'rank') ?? 10)
        if (!(rank >= 1 && rank <= 100000)) return fail()
        x.k = 'top'; x.top = Math.round(rank); if (flag(r.a, 'percent')) x.pct = true; if (flag(r.a, 'bottom')) x.not = true
        break
      }
      case 'aboveAverage': {
        x.k = 'avg'; if (!flag(r.a, 'aboveAverage', true)) x.not = true; if (flag(r.a, 'equalAverage')) x.eq = true
        const dev = Number(attr(r.a, 'stdDev') ?? 0); if (dev >= 1 && dev <= 9) x.dev = Math.round(dev)
        break
      }
      case 'expression': if (!f0) return fail(); x.k = 'formula'; x.a = f0; break
      case 'colorScale': {
        const vo = cfvo(r), pts = vo.map((v, i) => point(v, hex(r.colors[i])))
        if (vo.length < 2 || vo.length > 3 || vo.length !== r.colors.length || pts.some(p => !p?.c)) return fail()
        x.k = 'scale'; x.pts = pts as Point[]
        break
      }
      case 'dataBar': {
        const vo = over?.vo.length === 2 ? over.vo : cfvo(r), pts = vo.map(v => point(v)), color = hex(r.colors[0]), bar = over?.bar ?? r.bar ?? '', neg = hex(over?.neg)
        if (vo.length !== 2 || pts.some(p => !p) || !color) return fail()
        x.k = 'bar'; x.pts = pts as Point[]; x.c = color
        if (neg) x.neg = neg
        if (over && attr(over.bar ?? '', 'gradient') === '0') x.solid = true
        if (!flag(r.bar ?? bar, 'showValue', true)) x.bare = true
        break
      }
      case 'iconSet': {
        const icon = over?.icon ?? r.icon ?? '', set = attr(icon, 'iconSet') ?? '3TrafficLights1', vo = over?.vo.length ? over.vo : cfvo(r)
        if (!Object.hasOwn(ICONS, set) || vo.length !== ICONS[set].length) return fail()
        const pts = vo.map(v => point(v))
        if (pts.some(p => !p)) return fail()
        x.k = 'icons'; x.set = set; x.pts = (pts as Point[]).map((p, i) => i && attr(vo[i].a, 'gte') === '0' ? { ...p, over: true as const } : p)
        if (flag(icon, 'reverse')) x.rev = true
        if (!flag(r.icon ?? icon, 'showValue', true) || !flag(icon, 'showValue', true)) x.bare = true
        break
      }
      default: return fail()
    }
    const dxf = r.dxf ?? c.dxfs[Number(attr(r.a, 'dxfId'))]
    if (dxf && Object.keys(dxf).length && !['scale', 'bar', 'icons'].includes(x.k)) x.s = dxf
    if (dxf && rough.has(dxf)) notes.add('cellLook', place) // [feature:xlsxkeep]
    if (flag(r.a, 'stopIfTrue')) x.stop = true
    const prio = Number(attr(r.a, 'priority')), has = [x.a, x.b, ...x.pts?.map(p => p.v) ?? []].some(f => f !== undefined && !/^(?:-?[\d.]+|"[^"]*")$/.test(f))
    const item: Item = { cond: x, areas: [...on], hull: hullOf(on), base, prio: prio >= 0 ? prio : 1e9 + order, agg: x.k === 'dup' || x.k === 'top' || x.k === 'avg' || (['scale', 'bar', 'icons'].includes(x.k) && !!x.pts!.some(p => p.t !== 'num')), stat: '', at: has }
    item.stat = canon(strip(mapCond(x, () => '?')))
    return item
  }
}
const strip = ({ on: _o, n: _n, at: _a, ...rest }: Cond) => rest
/** Gleich, wenn die Formeln, auf die Bezugszelle der anderen umgerechnet, übereinstimmen */
function same(it: Item, o: Item): boolean {
  let bad = false
  const move = (x: Item, to: { row: number; col: number }) => mapCond(x.cond, f => { const m = moveFormula(f, to.row - x.base.row, to.col - x.base.col); if (/#REF!/.test(m)) bad = true; return m })
  const a = canon(strip(move(it, o.base))), b = canon(strip(move(o, o.base)))
  return !bad && a === b
}

// ---------------- Schreiben ----------------

const BUILTIN_CODE: Record<number, string> = { 14: DAY_CODE, 49: '@' }
/** Ein Format für dxfs in styles.xml */
export function dxfXml(s: CondStyle): string {
  const rgb = (c: string) => `<color rgb="FF${c.slice(1).toUpperCase()}"/>`
  const font = `${s.b === undefined ? '' : `<b${s.b ? '' : ' val="0"'}/>`}${s.i === undefined ? '' : `<i${s.i ? '' : ' val="0"'}/>`}${s.st === undefined ? '' : `<strike${s.st ? '' : ' val="0"'}/>`}${s.u === undefined ? '' : `<u${s.u ? '' : ' val="none"'}/>`}${s.c ? rgb(s.c) : ''}`
  const code = s.nf ? writeFormat(s.nf) : 0
  let text = typeof code === 'number' ? BUILTIN_CODE[code] : code
  if (s.nf?.k === 'code') text = s.nf.code! // [feature:cellformat]
  const id = typeof code === 'number' ? code : 1000 + [...code].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1000, 7)
  // [feature:cellformat]
  const border = lineXml('left', s.bl, s.blc, 'auto="1"') + lineXml('right', s.br, s.brc, 'auto="1"') + lineXml('top', s.bt, s.btc, 'auto="1"') + lineXml('bottom', s.bb, s.bbc, 'auto="1"')
  // [feature:cellformat:else]
  // const side = (n: string, x: 1 | 2 | undefined) => x ? `<${n} style="${x > 1 ? 'medium' : 'thin'}"><color auto="1"/></${n}>` : ''
  // const border = side('left', s.bl) + side('right', s.br) + side('top', s.bt) + side('bottom', s.bb)
  // [/feature:cellformat]
  return `<dxf>${font ? `<font>${font}</font>` : ''}${text ? `<numFmt numFmtId="${id}" formatCode="${escAttr(text)}"/>` : ''}${s.bg ? `<fill><patternFill><bgColor rgb="FF${s.bg.slice(1).toUpperCase()}"/></patternFill></fill>` : ''}${border ? `<border>${border}</border>` : ''}</dxf>`
}

const X14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main', XM = 'http://schemas.microsoft.com/office/excel/2006/main'
const MAIN_SETS = new Set(['3Arrows', '3ArrowsGray', '3Flags', '3TrafficLights1', '3TrafficLights2', '3Signs', '3Symbols', '3Symbols2', '4Arrows', '4ArrowsGray', '4RedToBlack', '4Rating', '4TrafficLights', '5Arrows', '5ArrowsGray', '5Rating', '5Quarters'])
const GUID = (sheet: number, i: number) => `{${(sheet + 1).toString(16).padStart(8, '0')}-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}}`.toUpperCase()
/** Zeiträume, die Excel selbst auch als Formel mitschreibt */
const PERIOD_FORMULA: Partial<Record<Period, (c: string) => string>> = {
  today: c => `FLOOR(${c},1)=TODAY()`, yesterday: c => `FLOOR(${c},1)=TODAY()-1`, tomorrow: c => `FLOOR(${c},1)=TODAY()+1`,
  last7Days: c => `AND(TODAY()-FLOOR(${c},1)<=6,FLOOR(${c},1)<=TODAY())`,
  thisMonth: c => `AND(MONTH(${c})=MONTH(TODAY()),YEAR(${c})=YEAR(TODAY()))`,
  lastMonth: c => `AND(MONTH(${c})=MONTH(EDATE(TODAY(),0-1)),YEAR(${c})=YEAR(EDATE(TODAY(),0-1)))`,
  nextMonth: c => `AND(MONTH(${c})=MONTH(EDATE(TODAY(),0+1)),YEAR(${c})=YEAR(EDATE(TODAY(),0+1)))`,
}

/** write: Formel für die Datei, geschrieben für die Zelle p; dxf: Nummer des Formats in styles.xml; sheet: Nummer des Blatts */
export function writeConds(s: Sheet, sheet: number, write: (f: string, p: { row: number; col: number }) => string | null, dxf: (x: CondStyle | undefined) => number | undefined, notes: Notes): { main: string; ext: string } {
  const main: string[] = [], ext: string[] = []
  ordered(s).forEach(([, x], i) => {
    const prio = i + 1, corner = cornerOf(x.on), sq = sqrefOf(x.on), cell = keyOf(corner.row, corner.col), o = x.at ? parseKey(x.at) : corner
    const moved = (f: string | undefined): string | null => { if (f === undefined) return null; const m = o.row === corner.row && o.col === corner.col ? f : moveFormula(f, corner.row - o.row, corner.col - o.col); return /#REF!/.test(m) ? null : m }
    const w = (f: string | undefined): string | null => { const m = moved(f); return m === null ? null : write(m, corner) }
    const d = dxf(x.s), head = (type: string, extra = '') => `<cfRule type="${type}"${d === undefined ? '' : ` dxfId="${d}"`} priority="${prio}"${x.stop ? ' stopIfTrue="1"' : ''}${extra}`
    const formulas = (...f: (string | null)[]) => f.map(y => `<formula>${esc(y!)}</formula>`).join('')
    const point = (p: Point, i: number, tag = 'cfvo', gte = false): string | null => {
      const t = p.t === 'auto' ? i === 0 ? 'min' : 'max' : p.t === 'pct' ? 'percent' : p.t === 'pctl' ? 'percentile' : p.t
      if (t === 'min' || t === 'max') return `<${tag} type="${t}"${gte ? ' gte="0"' : ''}/>`
      const v = w(p.v)
      return v === null ? null : `<${tag} type="${t}" val="${escAttr(v)}"${gte ? ' gte="0"' : ''}/>`
    }
    const points = (pts: Point[]) => { const l = pts.map((p, i) => point(p, i, 'cfvo', !!p.over)); return l.some(y => y === null) ? null : l.join('') }
    const rgb = (c: string) => `<color rgb="FF${c.slice(1).toUpperCase()}"/>`
    let xml: string | null = null
    switch (x.k) {
      case 'cell': {
        const two = x.op === 'between' || x.op === 'outside', a = w(x.a), b = two ? w(x.b) : ''
        if (a !== null && b !== null) xml = `${head('cellIs', ` operator="${back(OPS)[x.op ?? 'between']}"`)}>${formulas(a, ...two ? [b] : [])}</cfRule>`
        break
      }
      case 'text': {
        const lit = /^"((?:[^"]|"")*)"$/.exec(x.a ?? ''), a = moved(x.a), how = x.how
        if (a === null) break
        const f = how === 'start' ? `LEFT(${cell},LEN(${a}))=${a}` : how === 'end' ? `RIGHT(${cell},LEN(${a}))=${a}` : `${x.not ? '' : 'NOT('}ISERROR(SEARCH(${a},${cell}))${x.not ? '' : ')'}`, g = write(x.not && how ? `NOT(${f})` : f, corner)
        if (g === null) break
        xml = lit && !(x.not && how)
          ? `${head(x.not ? 'notContainsText' : how === 'start' ? 'beginsWith' : how === 'end' ? 'endsWith' : 'containsText', ` operator="${x.not ? 'notContains' : how === 'start' ? 'beginsWith' : how === 'end' ? 'endsWith' : 'containsText'}" text="${escAttr(lit[1].replace(/""/g, '"'))}"`)}>${formulas(g)}</cfRule>`
          : `${head('expression')}>${formulas(g)}</cfRule>`
        break
      }
      case 'date': {
        const f = PERIOD_FORMULA[x.when!]?.(cell), g = f ? write(f, corner) : null
        xml = `${head('timePeriod', ` timePeriod="${x.when}"`)}${g ? `>${formulas(g)}</cfRule>` : '/>'}`
        break
      }
      case 'blank': { const g = write(x.not ? `LEN(TRIM(${cell}))>0` : `LEN(TRIM(${cell}))=0`, corner); xml = `${head(x.not ? 'notContainsBlanks' : 'containsBlanks')}>${formulas(g)}</cfRule>`; break }
      case 'error': { const g = write(x.not ? `NOT(ISERROR(${cell}))` : `ISERROR(${cell})`, corner); xml = `${head(x.not ? 'notContainsErrors' : 'containsErrors')}>${formulas(g)}</cfRule>`; break }
      case 'dup': xml = `${head(x.not ? 'uniqueValues' : 'duplicateValues')}/>`; break
      case 'top': xml = `${head('top10', ` rank="${x.top ?? 10}"${x.pct ? ' percent="1"' : ''}${x.not ? ' bottom="1"' : ''}`)}/>`; break
      case 'avg': xml = `${head('aboveAverage', `${x.not ? ' aboveAverage="0"' : ''}${x.eq ? ' equalAverage="1"' : ''}${x.dev ? ` stdDev="${x.dev}"` : ''}`)}/>`; break
      case 'formula': { const g = w(x.a); if (g !== null) xml = `${head('expression')}>${formulas(g)}</cfRule>`; break }
      case 'scale': {
        const p = points(x.pts!)
        if (p !== null) xml = `${head('colorScale')}><colorScale>${p}${x.pts!.map(y => rgb(y.c!)).join('')}</colorScale></cfRule>`
        break
      }
      case 'bar': {
        const p = points(x.pts!), id = GUID(sheet, i)
        if (p === null) break
        xml = `${head('dataBar')}><dataBar${x.bare ? ' showValue="0"' : ''}>${p}${rgb(x.c!)}</dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="${X14}"><x14:id>${id}</x14:id></ext></extLst></cfRule>`
        const v14 = x.pts!.map((q, j) => { const t = q.t === 'auto' ? j ? 'autoMax' : 'autoMin' : q.t === 'pct' ? 'percent' : q.t === 'pctl' ? 'percentile' : q.t; return t === 'min' || t === 'max' || t.startsWith('auto') ? `<x14:cfvo type="${t}"/>` : `<x14:cfvo type="${t}"><xm:f>${esc(w(q.v) ?? '0')}</xm:f></x14:cfvo>` }).join('')
        ext.push(`<x14:conditionalFormatting xmlns:xm="${XM}"><x14:cfRule type="dataBar" id="${id}"><x14:dataBar minLength="0" maxLength="100"${x.solid ? ' gradient="0"' : ''}${x.neg ? '' : ' negativeBarColorSameAsPositive="1"'}>${v14}${x.neg ? `<x14:negativeFillColor rgb="FF${x.neg.slice(1).toUpperCase()}"/>` : ''}<x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule><xm:sqref>${sq}</xm:sqref></x14:conditionalFormatting>`)
        break
      }
      case 'icons': {
        const set = x.set!, flags = `${x.rev ? ' reverse="1"' : ''}${x.bare ? ' showValue="0"' : ''}`
        if (MAIN_SETS.has(set)) {
          const p = points(x.pts!)
          if (p !== null) xml = `${head('iconSet')}><iconSet iconSet="${set}"${flags}>${p}</iconSet></cfRule>`
        } else {
          const l = x.pts!.map((q, j) => { const t = q.t === 'auto' ? j ? 'max' : 'min' : q.t === 'pct' ? 'percent' : q.t === 'pctl' ? 'percentile' : q.t, g = q.over ? ' gte="0"' : ''; return t === 'min' || t === 'max' ? `<x14:cfvo type="${t}"${g}/>` : `<x14:cfvo type="${t}"${g}><xm:f>${esc(w(q.v) ?? '0')}</xm:f></x14:cfvo>` })
          ext.push(`<x14:conditionalFormatting xmlns:xm="${XM}"><x14:cfRule type="iconSet" priority="${prio}"${x.stop ? ' stopIfTrue="1"' : ''} id="${GUID(sheet, i)}"><x14:iconSet iconSet="${set}"${flags}>${l.join('')}</x14:iconSet></x14:cfRule><xm:sqref>${sq}</xm:sqref></x14:conditionalFormatting>`)
          xml = ''
        }
        break
      }
    }
    if (xml === null) notes.add('exportCond', `${s.name}!${sq.split(' ')[0]}`)
    else if (xml) main.push(`<conditionalFormatting sqref="${sq}">${xml}</conditionalFormatting>`)
  })
  return { main: main.join(''), ext: ext.length ? `<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="${X14}"><x14:conditionalFormattings>${ext.join('')}</x14:conditionalFormattings></ext></extLst>` : '' }
}
