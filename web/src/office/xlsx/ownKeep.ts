// [feature:xlsxkeep]
// Mitnehmen, was dmOffice nicht zeigt: Angaben des Blatts (OwnReader, colsXml, ownSheet), Eigenschaften der Datei und seltenes Aussehen. Modell und Prüfung: ../sheetOwn.ts
import { keyOf, parseKey } from '../formula.ts'
import { type Attrs, CALC, type Doc, fillColor, FORMAT, IGNORE, isDocXml, isFill, LAST_COL, type Own, pickAttrs, readOwn, SPLIT, VIEW } from '../sheetOwn.ts'
import { COL_W } from '../grid.ts'
import { MAX_COLS, MAX_ROWS, type Sheet, type Style } from '../table.ts'
import { type ColorRef, readColor } from './format.ts'
import type { Notes } from './notes.ts'
import { attr, esc, escAttr, flag, scan } from './xml.ts'

export const colorOf = (a: string): ColorRef => { const n = (k: string) => { const v = attr(a, k); return v === undefined ? undefined : Number(v) }; return { rgb: attr(a, 'rgb'), theme: n('theme'), indexed: n('indexed'), tint: n('tint'), auto: flag(a, 'auto') } }
const some = (a: string, keys: Record<string, RegExp>): Attrs | undefined => pickAttrs(Object.fromEntries(Object.keys(keys).flatMap(k => { const v = attr(a, k); return v === undefined ? [] : [[k, v]] })), keys)
const xmlOf = (o: Attrs | undefined) => Object.entries(o ?? {}).map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')

// ---------------- Lesen ----------------

/** Teile eines Blatts, die dmOffice weder kennt noch mitgeben kann */
const UNKNOWN = new Set(['picture', 'legacyDrawingHF', 'scenarios', 'customSheetView', 'protectedRanges', 'dataRefs'])
/** Mehr Zeilen mit eigenem Format und mehr Zellen ohne führt die Tabelle nicht */
const MAX_LIST = 20_000
/** Grenzen, auf die der Editor Breiten (Pixel) und Höhen (Pixel) zieht */
const W = [24, 1000], H = [12, 600]

interface Look { s?: Style; less?: boolean; lossy?: boolean; time?: boolean }
export class OwnReader {
  private readonly own: Own = { f: {} }
  private view = 0
  private rows = 0
  private readonly plain: string[] = []
  private readonly theme: string[]
  private readonly xf: (i: number) => Look | undefined
  private col = -1
  private readonly name: string
  private readonly notes: Notes
  constructor(theme: string[], xf: (i: number) => Look | undefined, name: string, notes: Notes) { this.theme = theme; this.xf = xf; this.name = name; this.notes = notes }
  /** Format einer ganzen Zeile oder Spalte; was daran vereinfacht ist, steht in den Hinweisen */
  private style(i: number): Style | undefined {
    const x = this.xf(i)
    if (x?.less) this.notes.add('cellLook', this.name)
    if (x?.lossy || x?.time) this.notes.add('numberFormat', this.name)
    return x?.s
  }
  /** row: Zeile eines Elements <row> */
  open(n: string, a: string, row: number): void {
    const o = this.own
    if (n === 'row') {
      const s = flag(a, 'customFormat') ? this.style(Number(attr(a, 's') ?? 0)) : undefined, ht = Number(attr(a, 'ht')), px = Math.round(ht * 4 / 3)
      if (row >= MAX_ROWS) return
      if (s && ++this.rows <= MAX_LIST) { const l = o.rs ??= [], p = l[l.length - 1]; if (p && p[1] === row - 1 && p[2] === s) p[1] = row; else l.push([row, row, s]) } else if (s) this.notes.add('emptyFormat', this.name)
      if (flag(a, 'customHeight') && ht > 0 && (px < H[0] || px > H[1])) (o.xh ??= {})[row] = ht
    } else if (n === 'col') {
      const w = Number(attr(a, 'width')), from = Number(attr(a, 'min')) - 1, to = Math.min(LAST_COL, Number(attr(a, 'max')) - 1), px = Math.round(w * 7)
      // Excel nennt die Spalten der Reihe nach; Doppeltes zählt nicht
      if (!(from > this.col && to >= from)) return
      this.col = to
      const s = this.style(Number(attr(a, 'style') ?? 0))
      if (s) (o.cs ??= []).push([from, to, s])
      if (w > 0) { (o.w ??= []).push([from, to, w]); if (px < W[0] || px > W[1]) for (let i = from; i <= Math.min(to, MAX_COLS - 1); i++) (o.xw ??= {})[i] = w }
    } else if (n === 'sheetFormatPr') o.f = some(a, FORMAT) ?? {}
    else if (n === 'sheetView') { if (!this.view++) o.v = some(a, VIEW) }
    else if (n === 'pane') { if (this.view === 1 && !/^frozen/.test(attr(a, 'state') ?? '')) o.split = some(a, SPLIT) }
    else if (n === 'tabColor') o.tab = readColor(colorOf(a), this.theme)
    else if (n === 'ignoredError') { const k = some(a, IGNORE), l = areas(attr(a, 'sqref') ?? ''); if (k && l.length) (o.ig ??= []).push({ a: l, k }) }
    else if (UNKNOWN.has(n)) { this.notes.add('extras', this.name); if (n === 'customSheetView') this.view = 9 }
  }
  /** Leere Zelle, die in der Datei ohne Format steht */
  empty(key: string): void { if (this.plain.length <= MAX_LIST) this.plain.push(key) }
  tip(key: string, u: string | undefined, t: string | undefined): void { if (u && t) (this.own.tip ??= {})[key] = { u, t: t.slice(0, 255) } }
  finish(sheet: Sheet): void {
    const o = this.own, inside = (l: [number, number, Style][] | undefined) => { const s = new Set<number>(); for (const [a, b] of l ?? []) for (let i = a; i <= b; i++) s.add(i); return s }, inCol = inside(o.cs), inRow = inside(o.rs)
    const pl = o.cs || o.rs ? this.plain.filter(k => { const p = parseKey(k); return inCol.has(p.col) || inRow.has(p.row) }) : []
    if (pl.length > MAX_LIST) this.notes.add('emptyFormat', this.name)
    if (pl.length) o.pl = pl
    // Breiten, die schon als Spalten der Tabelle dastehen, nicht doppelt
    o.w = o.w?.flatMap(([a, b, w]) => { let i = a; while (i <= b && sheet.cols?.[i] !== undefined) i++; return i <= b ? [[i, b, w]] : [] })
    if (o.f?.defaultColWidth === '13.7143' && o.f.defaultRowHeight === '15' && Object.keys(o.f).length === 2) delete o.f // von dmOffice geschrieben
    const own = readOwn(o)
    if (own) sheet.own = own
  }
}
function areas(ref: string): [number, number, number, number][] {
  return ref.split(/\s+/).flatMap((x): [number, number, number, number][] => { const m = /^([A-Z]{1,3}\d{1,7})(?::([A-Z]{1,3}\d{1,7}))?$/.exec(x); if (!m) return []; const a = parseKey(m[1]), b = parseKey(m[2] ?? m[1]); return [[a.row, a.col, b.row, b.col]] })
}

/** Füllung als kurzer Text (isFill), während die Formatliste gelesen wird. solid und none bleiben bei der gewöhnlichen Hintergrundfarbe */
export class FillReader {
  private head = ''; private fg = '-'; private bg = '-'; private stops: string[] = []; private at = '0'
  private readonly theme: string[]
  constructor(theme: string[]) { this.theme = theme }
  open(n: string, a: string): void {
    const c = () => readColor(colorOf(a), this.theme)?.slice(1).toUpperCase() ?? '-', num = (k: string) => String(Number(attr(a, k) ?? 0) || 0)
    if (n === 'fill') { this.head = ''; this.fg = this.bg = '-'; this.stops = [] }
    else if (n === 'patternFill') { const p = attr(a, 'patternType') ?? 'none'; if (p !== 'none' && p !== 'solid') this.head = `p:${p}` }
    else if (n === 'fgColor') this.fg = c(); else if (n === 'bgColor') this.bg = c()
    else if (n === 'gradientFill') this.head = attr(a, 'type') === 'path' ? `r:${['left', 'right', 'top', 'bottom'].map(num).join(',')}` : `l:${num('degree')}`
    else if (n === 'stop') this.at = num('position'); else if (n === 'color' && this.head && this.head[0] !== 'p') this.stops.push(`${this.at}=${c()}`)
  }
  /** Am Ende einer Füllung; lost: Verlauf oder Muster, das sich nicht festhalten lässt */
  close(): { fx?: string; lost?: true } {
    if (!this.head) return {}
    const fx = this.head[0] === 'p' ? `${this.head}:${this.fg}:${this.bg}` : `${this.head}:${this.stops.join(',')}`
    return isFill(fx) ? { fx } : { lost: true }
  }
}
export const fillXml = (s: Style | undefined): string | null => {
  if (!s?.fx || !isFill(s.fx) || s.bg?.toUpperCase() !== fillColor(s.fx)) return null
  const p = s.fx.split(':'), color = (n: string, c: string, auto: string) => `<${n} ${c === '-' ? auto : `rgb="FF${c}"`}/>`
  if (p[0] === 'p') return `<fill><patternFill patternType="${p[1]}">${color('fgColor', p[2], 'indexed="64"')}${color('bgColor', p[3], 'indexed="65"')}</patternFill></fill>`
  const box = p[1].split(','), head = p[0] === 'l' ? `degree="${p[1]}"` : `type="path" ${['left', 'right', 'top', 'bottom'].map((k, i) => `${k}="${box[i]}"`).join(' ')}`
  return `<fill><gradientFill ${head}>${p[2].split(',').map(x => { const [at, c] = x.split('='); return `<stop position="${at}"><color rgb="FF${c}"/></stop>` }).join('')}</gradientFill></fill>`
}
/** Seltene Angaben eines Formats (isRare); alignment und protection: Inneres der Elemente */
export function rareOf(xf: string, alignment: string, protection: string, under: string | undefined): string {
  const h = attr(alignment, 'horizontal'), v = attr(alignment, 'vertical'), r = attr(alignment, 'readingOrder')
  return `${flag(protection, 'locked', true) ? '' : 'u'}${flag(protection, 'hidden') ? 'h' : ''}${flag(xf, 'quotePrefix') ? 'q' : ''}${h === 'fill' ? 'f' : h === 'centerContinuous' ? 'c' : ''}${v === 'justify' ? 'j' : v === 'distributed' ? 'd' : ''}${r === '1' ? 'l' : r === '2' ? 'r' : ''}${/Accounting$/.test(under ?? '') ? 'a' : ''}`
}
/** Welche der seltenen Angaben neben dem heutigen Aussehen noch gelten */
export const rare = (s: Style | undefined) => {
  const has = (c: string) => !!s?.px?.includes(c)
  return { attrs: has('q') ? ' quotePrefix="1"' : '', prot: has('u') || has('h') ? `<protection${has('u') ? ' locked="0"' : ''}${has('h') ? ' hidden="1"' : ''}/>` : '', h: has('f') && !s!.al ? 'fill' : has('c') && s!.al === 'center' ? 'centerContinuous' : '', v: s?.va ? '' : has('j') ? 'justify' : has('d') ? 'distributed' : '', order: has('l') ? 1 : has('r') ? 2 : 0, acc: has('a') }
}

// ---------------- Schreiben ----------------

/** Breite einer Spalte ohne eigene Angabe, in Zeichen */
export const defaultWidth = (s: Sheet, own: number): number => {
  const f = s.own?.f
  if (!f) return own
  // baseColWidth zählt Zeichen: 7 Pixel je Ziffer, 5 Rand, aufgerundet auf 8 Pixel (8 → 64 Pixel, 10 → 80), wie Excel sie dann anzeigt
  return Number(f.defaultColWidth) || Math.floor(Math.ceil(((Number(f.baseColWidth) || 8) * 7 + 5) / 8) * 8 / 7 * 256) / 256
}
/** <cols>: Spalten der Tabelle [von, bis, Pixel] (ab 1), dazu Breiten hinter den Daten und Formate ganzer Spalten */
export function colsXml(s: Sheet, cols: [number, number, number][], width: (px: number) => number, off: (i: number) => boolean, style: (s: Style) => number): string {
  const o = s.own, own = (i: number, px: number) => { const w = o?.xw?.[i - 1]; return w !== undefined && px === Math.max(W[0], Math.min(W[1], Math.round(w * 7))) ? w : width(px) }
  const cuts = [...new Set([...cols.flatMap(([a, b]) => [a, b + 1]), ...[...o?.w ?? [], ...o?.cs ?? []].flatMap(([a, b]) => [a + 1, b + 2])])].sort((x, y) => x - y), base = defaultWidth(s, width(COL_W))
  // Gleiche Nachbarn bleiben ein Eintrag, sonst zerfiele ein Bereich mit jedem Speichern weiter. Gliederungen trägt der Druckteil je Spalte nach
  const out: { a: number; b: number; look: string }[] = [], level = (i: number) => s.outline?.col?.[i - 1]
  /** Eintrag, in dem i liegt; i steigt von Aufruf zu Aufruf */
  const walk = <T>(l: [number, number, T][] = []) => { let k = 0; return (i: number): T | undefined => { while (k < l.length && l[k][1] < i) k++; return k < l.length && l[k][0] <= i ? l[k][2] : undefined } }, wides = walk(o?.w), looks = walk(o?.cs)
  let c = 0
  cuts.slice(0, -1).forEach((a, i) => {
    const b = cuts[i + 1] - 1
    while (c < cols.length && cols[c][1] < a) c++
    const at = c < cols.length && cols[c][0] <= a ? cols[c] : undefined, set = at && s.cols?.[a - 1] !== undefined, wide = set ? undefined : wides(a - 1), look = looks(a - 1), st = look ? style(look) : 0
    if (!at && wide === undefined && !st) return
    const last = out[out.length - 1], text = ` width="${set ? own(a, at[2]) : wide ?? base}"${st ? ` style="${st}"` : ''}${at && off(a - 1) ? ' hidden="1"' : ''}${at || wide !== undefined ? ' customWidth="1"' : ''}`
    if (last?.b === a - 1 && last.look === text && !level(last.a) && !level(a)) last.b = b; else out.push({ a, b, look: text })
  })
  return out.length ? `<cols>${out.map(x => `<col min="${x.a}" max="${x.b}"${x.look}/>`).join('')}</cols>` : ''
}
/** Zeilen mit eigenem Format und Zellen ohne, die auch ohne Inhalt in die Datei gehören */
export const ownRows = (s: Sheet): number[] => { const out: number[] = []; for (const [a, b] of s.own?.rs ?? []) for (let i = a; i <= b && out.length < MAX_LIST; i++) out.push(i); return out }
/** Attribute einer Zeile: Format und genaue Höhe; attrs: was schon dasteht */
export function rowXml(s: Sheet, style: (s: Style) => number): (row: number, attrs: string) => string {
  const o = s.own
  if (!o?.rs && !o?.xh) return (_, attrs) => attrs
  const looks = new Map<number, number>()
  for (const [a, b, st] of o.rs ?? []) { const i = style(st); if (i) for (let r = a; r <= b; r++) looks.set(r, i) }
  return (row, attrs) => {
    const ht = o.xh?.[row], st = looks.get(row)
    if (ht !== undefined && s.rows?.[row] === Math.max(H[0], Math.min(H[1], Math.round(ht * 4 / 3)))) attrs = attrs.replace(/ ht="[^"]*"/, ` ht="${Math.min(409.5, ht)}"`)
    return attrs + (st ? ` s="${st}" customFormat="1"` : '')
  }
}
/** Ergänzt das fertige Blatt um Ansicht, Standardmaße, Registerfarbe und übergangene Fehler */
export function ownSheet(xml: string, s: Sheet): string {
  const o = s.own
  if (!o) return xml
  let out = xml
  if (o.f) out = out.replace(/ defaultColWidth="[^"]*" defaultRowHeight="[^"]*"/, () => xmlOf({ defaultRowHeight: '15', ...o.f }))
  if (o.v) out = out.replace(' workbookViewId="0"', () => `${xmlOf(o.v)} workbookViewId="0"`)
  if (o.split && !s.freeze) out = out.replace(/(<sheetView [^>]*)\/>/, (_, h: string) => `${h}><pane${xmlOf(o.split)}/></sheetView>`)
  if (o.tab) { const c = `<tabColor rgb="FF${o.tab.slice(1).toUpperCase()}"/>`, m = /<sheetPr([^>]*?)(\/?)>/.exec(out); out = m ? out.replace(m[0], () => m[2] ? `<sheetPr${m[1]}>${c}</sheetPr>` : m[0] + c) : out.replace('<sheetViews>', () => `<sheetPr>${c}</sheetPr><sheetViews>`) }
  if (o.ig) {
    const x = `<ignoredErrors>${o.ig.map(e => `<ignoredError sqref="${e.a.map(([a, b, c, d]) => a === c && b === d ? keyOf(a, b) : `${keyOf(a, b)}:${keyOf(c, d)}`).join(' ')}"${xmlOf(e.k)}/>`).join('')}</ignoredErrors>`
    out = out.replace(/(?:<drawing [^>]*\/>)?(?:<legacyDrawing [^>]*\/>)?(?:<tableParts [^]*<\/tableParts>)?(?:<extLst>(?:(?!<extLst>)[^])*<\/extLst>)?<\/worksheet>$/, m => x + m)
  }
  return out
}

// ---------------- Mappe ----------------

/** Schrift der Formatvorlage „Standard“; undefined: die von dmOffice */
export function baseFont(xml: string): { ff: string; fs: number } | undefined {
  const block = /<((?:\w+:)?fonts)\b[^>]*>[^]*?<\/\1>/.exec(xml)?.[0], id = Number(/<(?:\w+:)?cellStyleXfs\b[^>]*>\s*<(?:\w+:)?xf\b[^>]*?\sfontId="(\d+)"/.exec(xml)?.[1] ?? 0), l: { ff?: string; fs?: number }[] = []
  if (!block) return undefined
  scan(block, { open(n, a) { if (n === 'font') l.push({}); else if (n === 'name' && l.length) l[l.length - 1].ff = attr(a, 'val'); else if (n === 'sz' && l.length) l[l.length - 1].fs = Number(attr(a, 'val')) } })
  const f = l[id] ?? l[0]
  return f?.ff && f.fs && f.fs > 0 && !(f.ff === 'Segoe UI' && f.fs === 10) ? { ff: f.ff, fs: f.fs } : undefined
}

export const readCalc = (a: string): Attrs | undefined => some(a, CALC)
export const calcXml = (cp: Attrs | undefined) => xmlOf(cp)
/** docProps: core und custom unverändert, aus app nur Firma und Vorgesetzte Person (der Rest beschreibt den Inhalt und stimmt nicht mehr) */
export function readDoc(core: string | null, custom: string | null, app: string | null): Doc | undefined {
  const out: Doc = {}
  const bare = (x: string | null) => x?.replace(/<!--[^]*?-->/g, '').replace(/^\uFEFF?\s*(?:<\?xml[^>]*\?>)?\s*/, '').trimEnd(), own = bare(custom)
  // Wer zuletzt gespeichert hat und wann, gilt für die neue Datei nicht mehr
  const c = bare(core)?.replace(/<([\w.-]+:)?(lastModifiedBy|modified)\b[^>]*(?:\/>|>[^<]*<\/\1?\2>)/g, '')
  if (isDocXml(c)) out.core = c
  if (isDocXml(own)) out.custom = own
  if (app) { let at = ''; scan(app, { open(n) { at = n }, text(s) { if (at === 'Company') out.co = ((out.co ?? '') + s).slice(0, 255); else if (at === 'Manager') out.mg = ((out.mg ?? '') + s).slice(0, 255) }, close() { at = '' } }) }
  return Object.keys(out).length ? out : undefined
}
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export function docFiles(d: Doc | undefined): { files: [string, string][]; types: string; rels: string } {
  const files: [string, string][] = [], O = 'http://schemas.openxmlformats.org/officeDocument/2006/', V = 'application/vnd.openxmlformats-officedocument.'
  let types = '', rels = ''
  const add = (name: string, xml: string, type: string, rel: string) => { files.push([`docProps/${name}`, xml]); types += `<Override PartName="/docProps/${name}" ContentType="${type}"/>`; rels += `<Relationship Id="rIdD${files.length}" Type="${rel}" Target="docProps/${name}"/>` }
  if (d?.core) add('core.xml', HEAD + d.core, 'application/vnd.openxmlformats-package.core-properties+xml', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties')
  if (d?.co || d?.mg) add('app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="${O}extended-properties"><Application>dmOffice</Application>${d.mg ? `<Manager>${esc(d.mg)}</Manager>` : ''}${d.co ? `<Company>${esc(d.co)}</Company>` : ''}</Properties>`, `${V}extended-properties+xml`, `${O}relationships/extended-properties`)
  if (d?.custom) add('custom.xml', HEAD + d.custom, `${V}custom-properties+xml`, `${O}relationships/custom-properties`)
  return { files, types, rels }
}
// [/feature:xlsxkeep]
