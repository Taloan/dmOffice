// [feature:xlsxprint]
// Druckeinstellungen und Gliederung einer Excel-Datei: aus dem Blatt lesen (PrintReader) und beim Speichern wieder schreiben (printXml, rowOutline, printNames).
// Geprüft wird alles in outline.ts (readPrint, readOutline).
import { colName, parseKey, quoteSheet } from '../formula.ts'
import { MAX_COLS, MAX_ROWS, type Sheet } from '../table.ts'
import { hiddenSet } from '../hide.ts'
import { type Area, MAX_LEVEL, type Outline, readOutline, readPrint } from '../outline.ts'
import { attr, esc, escAttr, flag } from './xml.ts'

const HF = ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter']
/** Die genannten Angaben eines Elements, ohne Namensraum-Verweise (r:id, Drucker) */
const plain = (a: string, keep: string[]): Record<string, string> => { const o: Record<string, string> = {}; for (const k of keep) { const v = attr(a, k); if (v !== undefined) o[k] = v } return o }
const PAGE = ['paperSize', 'scale', 'firstPageNumber', 'fitToWidth', 'fitToHeight', 'pageOrder', 'orientation', 'usePrinterDefaults', 'blackAndWhite', 'draft', 'cellComments', 'useFirstPageNumber', 'errors', 'horizontalDpi', 'verticalDpi', 'copies']
const MARGINS = ['left', 'right', 'top', 'bottom', 'header', 'footer']
const OPTS = ['horizontalCentered', 'verticalCentered', 'headings', 'gridLines', 'gridLinesSet']
const HFA = ['differentOddEven', 'differentFirst', 'scaleWithDoc', 'alignWithMargins']

/** Liest beim Durchlaufen eines Blatts die Gliederung und die Druckangaben mit (open/text/close wie die anderen Leser) */
export class PrintReader {
  private row = -1; private tag = ''; private buf = ''; private brk: 'rowBreaks' | 'colBreaks' | '' = ''
  private lr: Record<string, number> = {}; private lc: Record<string, number> = {}
  private raw: Record<string, unknown> = {}; private hf: Record<string, string> = {}; private rb: number[] = []; private cb: number[] = []
  private out: Record<string, unknown> = {}

  open(n: string, a: string): void {
    if (n === 'row') {
      const r = attr(a, 'r'); this.row = r ? Number(r) - 1 : this.row + 1
      const l = Number(attr(a, 'outlineLevel') ?? 0)
      if (l > 0 && this.row >= 0 && this.row < MAX_ROWS) this.lr[this.row] = Math.min(l, MAX_LEVEL)
    } else if (n === 'col') {
      const l = Number(attr(a, 'outlineLevel') ?? 0), from = Number(attr(a, 'min')) - 1, to = Number(attr(a, 'max')) - 1
      if (l > 0 && from >= 0 && to >= from) for (let i = from; i <= Math.min(to, MAX_COLS - 1, from + 1023); i++) this.lc[i] = Math.min(l, MAX_LEVEL)
    } else if (n === 'outlinePr') { if (!flag(a, 'summaryBelow', true)) this.out.above = true; if (!flag(a, 'summaryRight', true)) this.out.left = true }
    else if (n === 'pageSetUpPr') { if (flag(a, 'fitToPage')) this.raw.fit = true }
    else if (n === 'printOptions') this.raw.opts = plain(a, OPTS)
    else if (n === 'pageMargins') this.raw.margins = plain(a, MARGINS)
    else if (n === 'pageSetup') this.raw.page = plain(a, PAGE)
    else if (n === 'headerFooter') Object.assign(this.hf, plain(a, HFA))
    else if (HF.includes(n)) { this.tag = n; this.buf = '' }
    else if (n === 'rowBreaks' || n === 'colBreaks') this.brk = n
    else if (n === 'brk' && this.brk && flag(a, 'man')) { const id = Number(attr(a, 'id')); if (id > 0) (this.brk === 'rowBreaks' ? this.rb : this.cb).push(id) }
  }
  text(s: string): void { if (this.tag) this.buf += s }
  close(n: string): void {
    if (n === this.tag) { this.hf[n] = this.buf; this.tag = '' }
    else if (n === 'rowBreaks' || n === 'colBreaks') this.brk = ''
  }
  /** Ergänzt das Blatt; names stammt aus den Namen der Arbeitsmappe (Druckbereich, Wiederholungszeilen) */
  finish(sheet: Sheet, names: { area?: Area[]; rows?: [number, number]; cols?: [number, number] }): void {
    const o = readOutline({ ...(Object.keys(this.lr).length ? { row: this.lr } : {}), ...(Object.keys(this.lc).length ? { col: this.lc } : {}), ...this.out })
    if (o) sheet.outline = o
    const p = readPrint({ ...this.raw, ...names, hf: this.hf, rowBreaks: this.rb, colBreaks: this.cb })
    if (p) sheet.print = p
  }
}

// ---------------- Namen: Druckbereich und Wiederholungszeilen ----------------

const SHEET = `(?:'(?:[^']|'')+'|[^!,]+)`
/** Teilt an Kommas außerhalb von Anführungszeichen */
const parts = (s: string): string[] => {
  const l: string[] = []
  let cur = '', q = false
  for (const c of s) { if (c === "'") q = !q; if (c === ',' && !q) { l.push(cur); cur = '' } else cur += c }
  l.push(cur)
  return l.map(x => x.trim()).filter(Boolean)
}
const bare = (x: string) => x.replace(new RegExp(`^${SHEET}!`), '').replace(/\$/g, '').toUpperCase()
const colIndex = (s: string) => parseKey(`${s}1`).col
/** Von Anfang bis Ende, gezählt ab 0. Excels Blatt ist größer als unseres: Dahinter endet der Bereich am Rand; null: Er liegt ganz dahinter */
const within = (a: number, b: number, max: number): [number, number] | null => a < max ? [a, Math.min(b, max - 1)] : null
export interface PrintNames { area?: Area[]; rows?: [number, number]; cols?: [number, number]; ok: boolean }
/** ok: alles ließ sich übernehmen */
export function readPrintNames(area: string | undefined, titles: string | undefined): PrintNames {
  const out: PrintNames = { ok: true }
  try {
    for (const x of area ? parts(area) : []) {
      const y = bare(x), m = /^([A-Z]{1,3})(\d{1,7})(?::([A-Z]{1,3})(\d{1,7}))?$/.exec(y), r = /^(\d{1,7}):(\d{1,7})$/.exec(y), c = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(y)
      // Ganze Zeilen oder Spalten; der Druck nimmt davon, was benutzt ist
      const a = m ? parseKey(`${m[1]}${m[2]}`) : null, b = m?.[3] ? parseKey(`${m[3]}${m[4]}`) : a
      const rows = r ? within(Number(r[1]) - 1, Number(r[2]) - 1, MAX_ROWS) : c ? [0, MAX_ROWS - 1] : a && within(a.row, b!.row, MAX_ROWS)
      const cols = c ? within(colIndex(c[1]), colIndex(c[2]), MAX_COLS) : r ? [0, MAX_COLS - 1] : a && within(a.col, b!.col, MAX_COLS)
      if (rows && cols) (out.area ??= []).push([rows[0], cols[0], rows[1], cols[1]]); else out.ok = false
    }
    for (const x of titles ? parts(titles) : []) {
      const r = /^(\d{1,7}):(\d{1,7})$/.exec(bare(x)), c = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(bare(x))
      const rows = r && !out.rows && within(Number(r[1]) - 1, Number(r[2]) - 1, MAX_ROWS), cols = c && !out.cols && within(colIndex(c[1]), colIndex(c[2]), MAX_COLS)
      if (rows) out.rows = rows
      else if (cols) out.cols = cols
      else out.ok = false
    }
  } catch { out.ok = false }
  return out
}

// ---------------- Schreiben ----------------

const attrs = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')
const MARGIN_DEFAULT = { left: '0.7', right: '0.7', top: '0.75', bottom: '0.75', header: '0.3', footer: '0.3' }
/** pr: Anteil für sheetPr (nach tabColor); xml: Ausgabe nach den Hyperlinks (Druckoptionen bis Spaltenumbrüche) */
export function printXml(s: Sheet): { pr: string; xml: string } {
  const p = s.print, o = s.outline
  const outlinePr = o && (o.above || o.left) ? `<outlinePr${o.above ? ' summaryBelow="0"' : ''}${o.left ? ' summaryRight="0"' : ''}/>` : ''
  let xml = ''
  if (p) {
    if (p.opts) xml += `<printOptions${attrs(p.opts)}/>`
    if (p.margins || p.page) xml += `<pageMargins${attrs({ ...MARGIN_DEFAULT, ...p.margins })}/>`
    if (p.page) xml += `<pageSetup${attrs(p.page)}/>`
    if (p.hf) {
      const flags = Object.fromEntries(Object.entries(p.hf).filter(([k]) => !HF.includes(k)))
      xml += `<headerFooter${attrs(flags)}>${HF.filter(k => p.hf![k] !== undefined).map(k => `<${k}>${esc(p.hf![k])}</${k}>`).join('')}</headerFooter>`
    }
    if (p.rowBreaks) xml += `<rowBreaks count="${p.rowBreaks.length}" manualBreakCount="${p.rowBreaks.length}">${p.rowBreaks.map(i => `<brk id="${i}" max="16383" man="1"/>`).join('')}</rowBreaks>`
    if (p.colBreaks) xml += `<colBreaks count="${p.colBreaks.length}" manualBreakCount="${p.colBreaks.length}">${p.colBreaks.map(i => `<brk id="${i}" max="1048575" man="1"/>`).join('')}</colBreaks>`
  }
  return { pr: outlinePr + (p?.fit ? '<pageSetUpPr fitToPage="1"/>' : ''), xml }
}
/** Höchste Ebenen für sheetFormatPr */
export const levelAttrs = (o: Outline | undefined): string => {
  const r = Math.max(0, ...Object.values(o?.row ?? {})), c = Math.max(0, ...Object.values(o?.col ?? {}))
  return `${r ? ` outlineLevelRow="${r}"` : ''}${c ? ` outlineLevelCol="${c}"` : ''}`
}
/** Attribute einer Zeile oder Spalte: Ebene, und zugeklappt bei dem Eintrag, der neben einer ganz ausgeblendeten Gruppe steht */
export function levelOf(s: Sheet, axis: 'row' | 'col'): (i: number) => string {
  const lv = s.outline?.[axis]
  if (!lv) return () => ''
  const off = hiddenSet(s.hidden?.[axis]), above = axis === 'row' ? !!s.outline!.above : !!s.outline!.left
  return i => {
    const l = lv[i] ?? 0, j = above ? i + 1 : i - 1, near = lv[j] ?? 0
    return `${l ? ` outlineLevel="${l}"` : ''}${near > l && off.has(j) ? ' collapsed="1"' : ''}`
  }
}
/** Namen für Druckbereich und Wiederholungszeilen, mit dem Blattnamen der Datei */
export function printNames(s: Sheet, sheet: string, index: number): string[] {
  const p = s.print, q = quoteSheet(sheet), out: string[] = []
  if (!p) return out
  const cell = (r: number, c: number) => `$${colName(c)}$${r + 1}`
  const span = (a: Area) => a[0] === 0 && a[2] === MAX_ROWS - 1 ? `$${colName(a[1])}:$${colName(a[3])}` : a[1] === 0 && a[3] === MAX_COLS - 1 ? `$${a[0] + 1}:$${a[2] + 1}` : null
  if (p.area) out.push(`<definedName name="_xlnm.Print_Area" localSheetId="${index}">${esc(p.area.map(a => `${q}!${span(a) ?? cell(a[0], a[1])}${span(a) || a[0] === a[2] && a[1] === a[3] ? '' : ':' + cell(a[2], a[3])}`).join(','))}</definedName>`)
  const t = [...(p.cols ? [`${q}!$${colName(p.cols[0])}:$${colName(p.cols[1])}`] : []), ...(p.rows ? [`${q}!$${p.rows[0] + 1}:$${p.rows[1] + 1}`] : [])]
  if (t.length) out.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${esc(t.join(','))}</definedName>`)
  return out
}
/** Zeilen mit Ebene und die Zeilen daneben (Knopf), die auch ohne Zellen in die Datei gehören */
export const levelRows = (s: Sheet): number[] => {
  const lv = s.outline?.row, above = !!s.outline?.above
  return lv ? [...new Set(Object.keys(lv).flatMap(k => [Number(k), Number(k) + (above ? -1 : 1)]))].filter(i => i >= 0 && i < MAX_ROWS) : []
}
/** Spalten mit Ebene (und die daneben) brauchen einen eigenen Eintrag: Bereiche werden an ihnen geteilt, fehlende kommen mit Standardbreite dazu */
export function levelCols(cols: [number, number, number][], s: Sheet, wide: number): void {
  const lv = s.outline?.col, left = !!s.outline?.left
  if (!lv) return
  const need = [...new Set(Object.keys(lv).flatMap(k => [Number(k), Number(k) + (left ? -1 : 1)]))].filter(i => i >= 0 && i < MAX_COLS).sort((a, b) => a - b)
  for (const i of need) {
    const at = cols.findIndex(([a, b]) => a <= i + 1 && b >= i + 1)
    if (at < 0) { cols.push([i + 1, i + 1, wide]); continue }
    const [a, b, w] = cols[at]
    if (a === i + 1 && b === i + 1) continue
    cols.splice(at, 1, ...([[a, i, w], [i + 1, i + 1, w], [i + 2, b, w]] as [number, number, number][]).filter(([x, y]) => x <= y))
  }
  cols.sort((a, b) => a[0] - b[0])
}
/** Ergänzt das fertige Blatt um Gliederung und Druckangaben (Stellen nach der Reihenfolge von Excel) */
export function printSheet(xml: string, s: Sheet): string {
  const { pr, xml: tail } = printXml(s), row = levelOf(s, 'row'), col = levelOf(s, 'col')
  let out = xml
  if (pr) out = out.includes('<sheetPr filterMode="1"/>') ? out.replace('<sheetPr filterMode="1"/>', () => `<sheetPr filterMode="1">${pr}</sheetPr>`) : out.replace('<sheetViews>', () => `<sheetPr>${pr}</sheetPr><sheetViews>`)
  const lv = levelAttrs(s.outline)
  if (lv) out = out.replace('<sheetFormatPr', () => `<sheetFormatPr${lv}`)
  if (s.outline?.row) out = out.replace(/<row r="(\d+)"/g, (m, r: string) => `${m}${row(Number(r) - 1)}`)
  if (s.outline?.col) out = out.replace(/<col min="(\d+)" max="(\d+)"/g, (m, a: string, b: string) => `${m}${a === b ? col(Number(a) - 1) : ''}`)
  if (tail) {
    const at = ['<drawing ', '<legacyDrawing ', '<tableParts', '<extLst', '</worksheet>'].map(k => out.indexOf(k)).filter(i => i >= 0).sort((a, b) => a - b)[0]
    out = out.slice(0, at) + tail + out.slice(at)
  }
  return out
}
// [/feature:xlsxprint]
