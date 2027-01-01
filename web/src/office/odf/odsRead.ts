// Tabelle aus einer OpenDocument-Datei (.ods) lesen. Die Datei selbst bleibt unverändert; Verweise nach außen werden nie abgerufen.
import { type Box, dateSerial, isError, keyOf, type Lang, type Value } from '../formula.ts'
import { hiddenSet, oneVisible, type Span, tidySpans } from '../hide.ts'
import { type ImageFile, newFileId, picture, toBase64 } from '../images.ts'
import { MAX_SAVE } from '../files.ts'
import { newCommentId } from '../comments.ts'
import { type Cell, MAX_COLS, MAX_ROWS, newId, readUrl, type Sheet, type Style, type Table } from '../table.ts'
import { type Imported } from '../xlsx/read.ts'
import { nameBook, type Place, type Read, readFormula } from '../xlsx/formulas.ts'
import { type Sources, settle } from '../xlsx/names.ts'
import { type Limits, LIMITS, Notes, SheetError } from '../xlsx/notes.ts'
import { openZip } from '../xlsx/zip.ts'
import { scan, xmlText } from '../xlsx/xml.ts'
import { odfToExcel } from './formula.ts'
import { cellStyle, OdfStyles } from './styles.ts'
import { ODS_MIME } from './zip.ts'
import { cellFormats, isClock } from '../table.ts' // [feature:cellformat]
import { errorStyle } from '../table.ts' // [feature:xlsxkeep]
import { attrs, px } from './xml.ts'

const MAX_SOURCE = 8192, EMPTY_STYLES = 50_000, MAX_MERGES = 2000, MAX_FROZEN = 100, COL_W = 96, ROW_H = 24
const ERROR = /^(#DIV\/0!|#N\/A|#NAME\?|#NULL!|#NUM!|#REF!|#VALUE!)$/
const ERR_CODES: Record<string, string> = { '502': '#VALUE!', '503': '#NUM!', '504': '#VALUE!', '507': '#VALUE!', '508': '#VALUE!', '509': '#VALUE!', '510': '#VALUE!', '511': '#VALUE!', '519': '#VALUE!', '522': '#VALUE!', '523': '#NUM!', '524': '#REF!', '525': '#NAME?', '532': '#DIV/0!', '32767': '#N/A' }

/** „2026-12-15“ oder „2026-12-15T10:30:00“ als Seriennummer */
export function dateValue(s: string): number | null {
  const m = /^(-?\d{1,4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?/.exec(s.trim())
  if (!m) return null
  const day = dateSerial(Number(m[1]), Number(m[2]), Number(m[3]))
  return typeof day !== 'number' || !Number.isFinite(day) ? null : day + (Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0) + Number('0.' + (m[7] ?? 0))) / 86400
}
/** „PT10H30M00S“ als Bruchteil eines Tages */
export function timeValue(s: string): number | null {
  const m = /^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(s.trim())
  return m ? (Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)) / 86400 : null
}
const colIx = (s: string): number => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
const cellAt = (s: string): { r: number; c: number } | null => { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(s); return m ? { r: Number(m[2]) - 1, c: colIx(m[1]) } : null }
/** „$Blatt.A1:.C3“ oder „Blatt.A1:Blatt.C3“ */
function rangeOf(s: string | undefined): { sheet?: string; a: { r: number; c: number }; b: { r: number; c: number } } | null {
  const m = /^\$?(?:'((?:[^']|'')+)'|([^.'\s:]+))?\.(\$?[A-Za-z]{1,3}\$?\d+)(?::\$?(?:'(?:[^']|'')+'|[^.'\s:]+)?\.(\$?[A-Za-z]{1,3}\$?\d+))?$/.exec(s ?? '')
  const a = m && cellAt(m[3]), b = m && cellAt(m[4] ?? m[3])
  return m && a && b ? { sheet: (m[1] ?? m[2])?.replace(/''/g, "'"), a, b } : null
}

interface Parsed { value: Value; f?: string; text: string; array?: Box; spans?: [number, number]; style?: Style; fmt: { time?: boolean; date?: boolean; lossy?: boolean; whole?: boolean }; link?: string; remark?: { t: string; by?: string; at?: string }; vt: string }
interface Height { at: number; n: number; px: number }
interface Frame { href: string; x: number; y: number; w: number; h: number; at: { r: number; c: number } | null; alt?: string }
interface Open { sheet: Sheet; id: number; old: Map<string, Value>; source: Map<string, string>; spills: Map<string, { box: Box; cse: boolean }>; wide: Box[]; hidden: Span[]; cols: { from: number; n: number; style?: string; hidden: boolean }[]; frames: Frame[]; heights: Height[] }

export async function readOds(data: Uint8Array, lang: Lang, limits: Limits = LIMITS): Promise<Imported> {
  const zip = openZip(data, limits), notes = new Notes()
  const load = async (path: string) => { const d = await zip.read(path); return d ? xmlText(d) : null }
  const mime = await zip.read('mimetype')
  if (!mime) throw new SheetError('broken')
  if (!new TextDecoder().decode(mime).startsWith(ODS_MIME)) throw new SheetError('oldFormat')
  if ((await load('META-INF/manifest.xml'))?.includes('encryption-data')) throw new SheetError('password')
  const content = await load('content.xml')
  if (!content) throw new SheetError('broken')
  const st = new OdfStyles(), stylesXml = await load('styles.xml')
  if (stylesXml) st.read(stylesXml)
  st.read(content)
  const base = st.resolve('table-cell', 'Default').p
  const freeze = await readSettings(await load('settings.xml'))

  const sheets: Sheet[] = [], sources: Sources = new Map(), cached = new Map<string, Map<string, Value>>(), names: string[] = [], tmp: Open[] = []
  const files: Record<string, ImageFile> = {}, media = new Map<string, string | null>()
  const known = [...content.matchAll(/<table:table\s[^>]*?table:name="([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
  const book = nameBook([], new Map(), known, () => '').book
  let cells = 0, empties = 0, chars = 0
  let o: Open | null = null, depth = 0 // depth: Verschachtelung von table:table; innere Tabellen zählen nicht
  let row = -1, rowRep = 1, rowHidden = false, col = 0, rowCells: { col: number; n: number; p: Parsed }[] = []
  let cell: { a: Record<string, string>; paras: string[]; cur: string | null; link?: string; spans: number; remark: { by?: string; at?: string; paras: string[]; cur: string | null; part: string } | null; frames: Frame[]; vis: boolean } | null = null
  let frame: Frame | null = null, inFrame = 0, ann = false, inNames = 0
  const where = (k: string) => `${o!.sheet.name}!${k}`

  const style = (family: string, n: string | undefined, def?: string) => st.resolve(family, n ?? def)

  const make = (): Parsed | null => {
    const c = cell!, a = c.a
    let vt = a['office:value-type'] ?? '', value: Value = null
    const text = c.paras.join('\n')
    const f = a['table:formula']
    const cs = style('table-cell', a['table:style-name'] ?? colStyle(col) ?? 'Default')
    const fmt = { ...st.format(cs.data) }
    if (a['calcext:value-type'] === 'error') value = { err: ERROR.test(text) ? text : /^Err:(\d+)/.exec(text) ? ERR_CODES[/^Err:(\d+)/.exec(text)![1]] ?? '#VALUE!' : '#VALUE!' }
    else if (vt === 'float' || vt === 'percentage' || vt === 'currency') { const n = Number(a['office:value']); value = Number.isFinite(n) && a['office:value'] !== undefined ? n : null }
    else if (vt === 'date') value = dateValue(a['office:date-value'] ?? '')
    else if (vt === 'time') value = timeValue(a['office:time-value'] ?? '')
    else if (vt === 'boolean') value = a['office:boolean-value'] === 'true'
    else if (vt === 'string' || (!vt && text)) { value = a['office:string-value'] ?? text; vt = 'string' }
    if (typeof value === 'string' && f && ERROR.test(value)) value = { err: value }
    if (value === '' && !f) value = null
    if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean' && !isError(value)) value = null
    let s: Style = cellStyle(cs.p, base)
    if (vt === 'date' && !fmt.date) { fmt.date = true; if (!fmt.nf) s = { ...s, nf: { k: 'date' } } } 
    if (vt === 'time') fmt.time = true
    if (cellFormats.on && vt === 'time') { fmt.time = false; if (!isClock(fmt.nf)
    ) fmt.nf = { k: 'code', code: '[h]:mm:ss' } } // [feature:cellformat]
    if (fmt.nf) s = { ...s, nf: fmt.nf }
    if (vt === 'percentage' && !fmt.nf) s = { ...s, nf: { k: 'pct', d: 0 } }
    if (fmt.whole && typeof value === 'number' && !Number.isInteger(value)) s = { ...s, nf: { k: 'num', d: 0 } }
    const p: Parsed = { value, text: '', style: Object.keys(s).length ? s : undefined, fmt, vt }
    if (f) p.f = f
    const sp: [number, number] = [Number(a['table:number-rows-spanned'] ?? 1) || 1, Number(a['table:number-columns-spanned'] ?? 1) || 1]
    if (sp[0] > 1 || sp[1] > 1) p.spans = sp
    const mr = Number(a['table:number-matrix-rows-spanned'] ?? 0), mc = Number(a['table:number-matrix-columns-spanned'] ?? 0)
    if (f && (mr > 0 || mc > 0)) p.array = { r1: row, r2: row + Math.max(1, mr) - 1, c1: col, c2: col + Math.max(1, mc) - 1 }
    if (c.link && typeof value === 'string' && value.length > 0) p.link = c.link
    if (c.remark && c.remark.paras.length) p.remark = { t: c.remark.paras.join('\n').slice(0, 32767), ...(c.remark.by ? { by: c.remark.by } : {}), ...(c.remark.at && !Number.isNaN(Date.parse(c.remark.at)) ? { at: c.remark.at } : {}) }
    return p
  }
  const colStyle = (i: number) => { const d = o!.cols.find(x => i >= x.from && i < x.from + x.n); return d?.style }

  /** Eine gelesene Zelle an ihren Platz setzen */
  const put = (r: number, c: number, p: Parsed) => {
    const x = o!, sheet = x.sheet, key = keyOf(r, c)
    if (r >= MAX_ROWS || c >= MAX_COLS) { if (p.value !== null || p.f) notes.add('outside', where(key)); return }
    if (p.remark) sheet.comments = { ...sheet.comments, [key]: { id: newCommentId(), ...p.remark } }
    const out: Cell = {}
    let value = p.value
    const f = p.f
    const spill = !f && x.wide.length > 0 && x.wide.some(b => r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2)
    if (spill) { if (value != null) x.old.set(key, value) }
    else if (f) {
      const at: Place = { sheet: x.id, row: r, col: c }, many = !!p.array && (p.array.r1 !== p.array.r2 || p.array.c1 !== p.array.c2)
      let text = odfToExcel(f), read: Read | null = null
      if (text === null) read = { f: null, why: { k: /file:|#/i.test(f) ? 'file' : 'syntax' } }
      else read = readFormula(text, book, at, !!p.array)
      if (many && read.f != null && (p.array!.r2 >= MAX_ROWS || p.array!.c2 >= MAX_COLS || (p.array!.r2 - p.array!.r1 + 1) * (p.array!.c2 - p.array!.c1 + 1) > limits.cells || x.wide.length >= 1000)) read = { f: null, why: { k: 'syntax' } }
      if (x.wide.length) x.wide = x.wide.filter(b => b.r2 >= r)
      const src = text ?? ''
      if (p.array && src) text = `{${src}}`
      if (read.f != null) { out.f = read.f; x.source.set(key, text ?? ''); if (value != null) x.old.set(key, value); if (p.array) x.spills.set(key, { box: p.array, cse: true }); if (many) x.wide.push(p.array!) }
      else {
        const why = read.why
        if (value == null) { if (src) { out.v = '=' + src; out.x = src; notes.add('formulaText', where(key), 1, why) } }
        else { out.v = isError(value) ? value.err : value; if (src && src.length <= MAX_SOURCE) out.x = src; notes.add(why.k === 'file' ? 'external' : 'formula', where(key), 1, why, src || undefined) }
      }
    } else if (value != null) out.v = isError(value) ? value.err : value
    const filled = out.f !== undefined || out.v !== undefined
    let s = p.style
    if (filled) {
      if (p.fmt.lossy && typeof value === 'number') notes.add('numberFormat', where(key))
      if (p.fmt.time && typeof value === 'number' && (!p.fmt.date || value % 1)) notes.add('time', where(key))
    } else if (s && ++empties > EMPTY_STYLES) { notes.add('emptyFormat', empties === EMPTY_STYLES + 1 ? where(key) : undefined); return }
    if (value != null && isError(value) && out.v === value.err) s = errorStyle(s) // [feature:xlsxkeep]
    if (s) out.s = s
    if (p.link && out.v !== undefined && out.f === undefined) { const u = readUrl(p.link.startsWith('#') ? internal(p.link) : p.link); if (u) out.u = u; else notes.add('links', where(key)) }
    if (!filled && !s) { if (p.spans && !spill) { /* leere verbundene Zelle */ } else return }
    if (filled && ++cells > limits.cells) throw new SheetError('tooBig')
    if (typeof out.v === 'string') { chars += out.v.length; if (chars > limits.unpacked) throw new SheetError('tooBig') }
    if (p.spans) {
      const [h, w] = p.spans, m = (sheet.merges ??= {})
      if (r + h > MAX_ROWS || c + w > MAX_COLS || Object.keys(m).length >= MAX_MERGES) notes.add('merged', where(key)); else m[key] = [h, w]
    }
    if (filled || s) sheet.cells[key] = out
  }
  const internal = (h: string) => { const m = /^#\$?(?:'((?:[^']|'')+)'|([^.]+))\.(\$?[A-Za-z]{1,3}\$?\d+)$/.exec(h); if (!m) return ''; const n = (m[1] ?? m[2]).replace(/''/g, "'"); return `${/[^\p{L}\p{N}_]/u.test(n) ? `'${n.replace(/'/g, "''")}'` : n}!${m[3]}` }

  scan(content, {
    open(n, raw) {
      if (inNames) { inNames++; return }
      if (n === 'named-expressions' && o) { notes.add('odfNames', o.sheet.name); inNames = 1; return }
      if (n === 'named-expressions') { inNames = 1; notes.add('odfNames'); return }
      if (n === 'table' ) {
        depth++
        if (depth > 1) return
        const a = attrs(raw), name = (a['table:name'] ?? `Sheet${sheets.length + 1}`).slice(0, 100)
        let unique = name; for (let i = 2; names.includes(unique.toLowerCase()); i++) unique = `${name} (${i})`
        names.push(unique.toLowerCase())
        const sheet: Sheet = { id: newId(), name: unique, cells: {} }
        const ts = st.resolve('table', a['table:style-name'])
        if (ts.p['table.display'] === 'false') sheet.state = 'hidden'
        if (a['table:protected'] === 'true') notes.add('protection')
        o = { sheet, id: sheets.length, old: new Map(), source: new Map(), spills: new Map(), wide: [], hidden: [], cols: [], frames: [], heights: [] }
        sheets.push(sheet); cached.set(sheet.id, o.old); sources.set(sheet.id, { source: o.source, spills: o.spills }); tmp.push(o)
        row = -1; col = 0
        return
      }
      if (!o || depth > 1) return
      if (n === 'table-column') {
        const a = attrs(raw), rep = Math.max(1, Number(a['table:number-columns-repeated'] ?? 1) || 1),
        from = o.cols.reduce((m, x) => m + x.n, 0)
        const s = a['table:style-name'], cs = st.resolve('table-column', s), w = px(cs.p['table-column.column-width'])
        const hid = a['table:visibility'] === 'collapse' || a['table:visibility'] === 'filter'
        o.cols.push({ from, n: rep, style: a['table:default-cell-style-name'], hidden: hid })
        for (let i = from; i < Math.min(from + rep, MAX_COLS); i++) if (w && w > 0 && Math.round(w) !== 96) (o.sheet.cols ??= {})[i] = Math.max(24, Math.min(2000, Math.round(w)))
        if (hid && from < MAX_COLS) o.sheet.hidden = { ...o.sheet.hidden, col: tidySpans([...o.sheet.hidden?.col ?? [], [from, Math.min(from + rep, MAX_COLS) - 1]]) }
        return
      }
      if (n === 'table-row') {
        const a = attrs(raw)
        row++; col = 0; rowCells = []
        rowRep = Math.max(1, Number(a['table:number-rows-repeated'] ?? 1) || 1)
        rowHidden = a['table:visibility'] === 'collapse' || a['table:visibility'] === 'filter'
        const rs = st.resolve('table-row', a['table:style-name']), h = px(rs.p['table-row.row-height'])
        if (rs.p['table-row.use-optimal-row-height'] !== 'true' && h && h > 0) o.heights.push({ at: row, n: rowRep, px: Math.max(12, Math.min(600, Math.round(h))),
        })
        if (a['table:visibility'] === 'filter') notes.add('filter', o.sheet.name)
        if (rowHidden && row < MAX_ROWS) o.hidden.push([row, Math.min(row + rowRep, MAX_ROWS) - 1])
        return
      }
      if (n === 'table-cell' || n === 'covered-table-cell') {
        const a = attrs(raw)
        cell = { a, paras: [], cur: null, spans: 0, remark: null, frames: [], vis: false,
        }
        return
      }
      if (n === 'database-range' ) {
        const a = attrs(raw), r = rangeOf(a['table:target-range-address'])
        if (a['table:display-filter-buttons'] === 'true' && r) { const target = tmp.find(x => x.sheet.name === (r.sheet ?? '')) ?? o; if (!target.sheet.filter && r.b.r > r.a.r && r.b.r < MAX_ROWS && r.b.c < MAX_COLS) target.sheet.filter = { r: r.a.r, r2: r.b.r, c1: r.a.c, c2: r.b.c } }
        return
      }
      if (n === 'data-pilot-table') { notes.add('pivot', o.sheet.name); return }
      if (n === 'conditional-formats' || n === 'conditional-format') { if (n === 'conditional-format') notes.add('condition', o.sheet.name); return }
      if (n === 'content-validation') { notes.add('validation', o.sheet.name); return }
      if (n === 'script' || n === 'scripts') { if (n === 'script') notes.add('macros'); return }
      if (cell) {
        const a = attrs(raw)
        if (n === 'annotation') { ann = true; cell.remark = { paras: [], cur: null, part: '' } ; return }
        if (ann && cell.remark) {
          if (n === 'creator') cell.remark.part = 'by'; else if (n === 'date') cell.remark.part = 'at'
          else if (n === 'p') cell.remark.cur = ''
          else if (n === 's') cell.remark.cur = (cell.remark.cur ?? '') + ' '.repeat(Number(a['text:c'] ?? 1) || 1)
          else if (n === 'line-break') cell.remark.cur = (cell.remark.cur ?? '') + '\n'
          return
        }
      }
      if (n === 'frame') { inFrame++; if (inFrame === 1) { const a = attrs(raw); frame = { href: '', x: px(a['svg:x']) ?? 0, y: px(a['svg:y']) ?? 0, w: px(a['svg:width']) ?? 0, h: px(a['svg:height']) ?? 0, at: cell ? { r: row, c: col } : null }
      } return }
      if (frame) {
        const a = attrs(raw)
        if (n === 'image') frame.href = a['xlink:href'] ?? ''
        else if (n === 'object' || n === 'object-ole') { notes.add('charts', o.sheet.name); frame = null }
        else if (n === 'desc' || n === 'title') { /* Text unten */ }
        return
      }
      if (cell) {
        const a = attrs(raw)
        if (n === 'p' || n === 'h') cell.cur = ''
        else if (n === 's') cell.cur = (cell.cur ?? '') + ' '.repeat(Math.min(1000, Number(a['text:c'] ?? 1) || 1))
        else if (n === 'tab') cell.cur = (cell.cur ?? '') + '\t'
        else if (n === 'line-break') cell.cur = (cell.cur ?? '') + '\n'
        else if (n === 'a') cell.link ??= a['xlink:href']
        else if (n === 'span') { if (a['text:style-name'] && st.styles.get(`text:${a['text:style-name']}`)) cell.spans++ }
        else if (n === 'custom-shape' || n === 'rect' || n === 'ellipse' || n === 'line' || n === 'polygon' || n === 'path' || n === 'control') notes.add('objects', o.sheet.name)
      } else if (n === 'custom-shape' || n === 'rect' || n === 'ellipse' || n === 'line' || n === 'control'
      ) notes.add('objects', o.sheet.name)
    },
    text(s) {
      if (inNames || !o) return
      if (ann && cell?.remark) {
        const r = cell.remark
        if (r.part === 'by') r.by = (r.by ?? '') + s; else if (r.part === 'at') r.at = (r.at ?? '') + s
        else if (r.cur !== null) r.cur += s.replace(/[ \t\r\n]+/g, ' ').replace(r.cur === '' ? /^ / : /^$/, '')
        return
      }
      if (cell && cell.cur !== null && !inFrame) cell.cur += s.replace(/[ \t\r\n]+/g, ' ').replace(cell.cur === '' ? /^ / : /^$/, '')
      else if (frame) { /* Beschreibung des Bildes */ frame.alt = ((frame.alt ?? '') + s).slice(0, 500) }
    },
    close(n) {
      if (inNames) { inNames--; return }
      if (n === 'table') { depth--; if (depth === 0) o = null; return }
      if (!o || depth > 1) return
      if (n === 'frame') {
        inFrame = Math.max(0, inFrame - 1)
        if (inFrame === 0 && frame) { if (frame.href) (cell ? cell.frames : o.frames).push(frame); frame = null }
        return
      }
      if (ann && cell?.remark) {
        const r = cell.remark
        if (n === 'annotation') ann = false
        else if (n === 'p' && r.cur !== null) { r.paras.push(r.cur); r.cur = null }
        else if (n === 'creator' || n === 'date') r.part = ''
        return
      }
      if (cell && !inFrame) {
        if ((n === 'p' || n === 'h') && cell.cur !== null) { cell.paras.push(cell.cur); cell.cur = null; return }
      }
      if ((n === 'table-cell' || n === 'covered-table-cell') && cell) {
        const c = cell, rep = Math.max(1, Number(c.a['table:number-columns-repeated'] ?? 1) || 1)
        const p = make()
        o.frames.push(...c.frames)
        if (n === 'covered-table-cell') {
          // Unter einem Verbund zählt nur, was dort drin steht
          cell = null
          if (p && (p.value !== null || p.f || p.remark)) { p.spans = undefined; if (c.spans) notes.add('rich', where(keyOf(row, col))); rowCells.push({ col, n: Math.min(rep, MAX_COLS - col > 0 ? MAX_COLS - col : 1), p }) }
          col += rep
          return
        }
        if (c.spans) notes.add('rich', where(keyOf(row, col)))
        cell = null
        const has = p && (p.value !== null || p.f || p.remark || p.spans)
        if (p) {
          if (!has && !p.style) { /* leer */ }
          else rowCells.push({ col, n: has ? Math.min(rep, MAX_COLS - col > 0 ? MAX_COLS - col : 1) : Math.min(rep, MAX_COLS - col > 0 ? MAX_COLS - col : 1), p })
        }
        col += rep
        return
      }
      if (n === 'table-row') {
        const total = rowCells.reduce((m, x) => m + x.n, 0)
        for (let rr = 0; rr < rowRep; rr++) {
          const r = row + rr
          if (r >= MAX_ROWS) { if (rowCells.some(x => x.p.value !== null || x.p.f)) notes.add('outside', where(keyOf(r, 0))); break }
          if (rr > 0 && !rowCells.some(x => x.p.value !== null || x.p.f || x.p.style) ) continue
          if (rr > 0 && total * (rowRep - 1) > limits.cells) { notes.add('outside', where(keyOf(r, 0))); break }
          for (const x of rowCells) for (let i = 0; i < x.n; i++) { if (rr > 0 && x.p.remark) { put(r, x.col + i, { ...x.p, remark: undefined }) } else put(r, x.col + i, x.p) }
        }
        row += rowRep - 1
        return
      }
    },
  })
  if (!sheets.length) throw new SheetError('broken')

  // ---------------- je Blatt: Höhen, Ausgeblendetes, Fixierung, Bilder ----------------
  let room = MAX_SAVE - 4096 - new TextEncoder().encode(JSON.stringify(sheets)).length
  for (const x of tmp) {
    const s = x.sheet, keys = Object.keys(s.cells).map(k => { const p = /^([A-Z]+)(\d+)$/.exec(k)!; return { r: Number(p[2]) - 1, c: colIx(p[1]) } })
    const lastCol = keys.reduce((m, k) => Math.max(m, k.c), -1), lastRow = keys.reduce((m, k) => Math.max(m, k.r), -1)
    if (s.cols) { for (const k of Object.keys(s.cols)) if (Number(k) > lastCol) delete s.cols[k]; if (!Object.keys(s.cols).length) delete s.cols }
    for (const h of x.heights) for (let r = h.at; r < Math.min(h.at + h.n, MAX_ROWS, lastRow + 1); r++) (s.rows ??= {})[r] = h.px
    if (x.hidden.length) s.hidden = { ...s.hidden, row: tidySpans(x.hidden) }
    if (s.merges && !Object.keys(s.merges).length) delete s.merges
    if (s.comments && !Object.keys(s.comments).length) delete s.comments
    const f = freeze.get(s.name)
    if (f && (f.r || f.c)) { if (f.r > MAX_FROZEN || f.c > MAX_FROZEN) notes.add('frozen', s.name); else s.freeze = f }
  }
  // Bilder: Lage aus dem Abstand vom Blattanfang (LibreOffice) in Zelle und Abstand darin umrechnen
  for (const x of tmp) {
    const s = x.sheet, offCol = hiddenSet(s.hidden?.col), offRow = hiddenSet(s.hidden?.row)
    const colW = (i: number) => offCol.has(i) ? 0 : s.cols?.[i] ?? COL_W, rowH = (i: number) => offRow.has(i) ? 0 : s.rows?.[i] ?? ROW_H
    for (const f of x.frames) {
      const href = f.href
      if (/^(https?:|file:|\.\.)/i.test(href) || href.startsWith('/')) { notes.add('imagesLinked', s.name); continue }
      let id = media.get(href)
      if (id === undefined) {
        const d = await zip.read(href.replace(/^\.\//, ''))
        const p = d && picture(d)
        if (!d || !p) { media.set(href, null); notes.add('images', s.name); continue }
        if (d.length * 1.4 > room) { media.set(href, null); notes.add('imagesBig', s.name); continue }
        room -= Math.ceil(d.length * 1.4) + 200
        id = newFileId(); files[id] = { name: href.replace(/^.*\//, ''), mime: p.mime, data: toBase64(d) }; media.set(href, id)
        if (p.turned) notes.add('imagesTurned', s.name)
      } else if (id === null) { notes.add('images', s.name); continue }
      let r = f.at?.r ?? 0, c = f.at?.c ?? 0, left = 0, top = 0
      if (!f.at) { for (let t = 0; t < MAX_COLS && left + colW(t) <= f.x; t++) { left += colW(t); c = t + 1 } for (let t = 0; t < MAX_ROWS && top + rowH(t) <= f.y; t++) { top += rowH(t); r = t + 1 } }
      else { for (let t = 0; t < c; t++) left += colW(t); for (let t = 0; t < r; t++) top += rowH(t) }
      if (r >= MAX_ROWS || c >= MAX_COLS || f.w < 1 || f.h < 1) { notes.add('outside', s.name); continue }
      const dx = Math.round(f.x - left), dy = Math.round(f.y - top)
      ;(s.images ??= {})['p' + newId()] = { f: id, r, c, x: dx > 0 && dx < colW(c) ? dx : 0, y: dy > 0 && dy < rowH(r) ? dy : 0, w: Math.max(8, Math.min(20000, Math.round(f.w))), h: Math.max(8, Math.min(20000, Math.round(f.h))), ...(f.alt?.trim() ? { alt: f.alt.trim() } : {}) }
    }
  }
  if (st.headers) notes.add('print')
  const table: Table = oneVisible({ format: 'dmtable', version: 1, lang, sheets })
  settle(table, cached, sources, notes)
  if (Object.keys(files).length) table.files = files
  return { table, notes: notes.list() }
}

/** Fixierte Zeilen und Spalten je Blatt aus settings.xml */
async function readSettings(xml: string | null): Promise<Map<string, { r: number; c: number }>> {
  const out = new Map<string, { r: number; c: number }>()
  if (!xml) return out
  const stack: string[] = []
  let sheet = '', item = '', vals: Record<string, string> = {}, tables = 0
  try {
    scan(xml, {
      open(n, raw) {
        const a = attrs(raw)
        if (n === 'config-item-map-named') { stack.push(a['config:name'] ?? ''); if (a['config:name'] === 'Tables') tables = stack.length }
        else if (n === 'config-item-map-entry') { stack.push(a['config:name'] ?? ''); if (tables && stack.length === tables + 1) { sheet = a['config:name'] ?? ''; vals = {} } }
        else if (n === 'config-item-map-indexed' || n === 'config-item-set') stack.push(a['config:name'] ?? '')
        else if (n === 'config-item') item = a['config:name'] ?? ''
      },
      text(s) { if (item && tables && stack.length === tables + 1) vals[item] = (vals[item] ?? '') + s },
      close(n) {
        if (n === 'config-item') item = ''
        else if (n === 'config-item-map-entry' || n === 'config-item-map-named' || n === 'config-item-map-indexed' || n === 'config-item-set') {
          if (n === 'config-item-map-entry' && tables && stack.length === tables + 1 && sheet) {
            const c = vals.HorizontalSplitMode === '2' ? Math.round(Number(vals.HorizontalSplitPosition)) : 0, r = vals.VerticalSplitMode === '2' ? Math.round(Number(vals.VerticalSplitPosition)) : 0
            if ((c > 0 || r > 0) && Number.isFinite(c + r)) out.set(sheet, { r: Math.max(0, r), c: Math.max(0, c) })
          }
          if (stack.length === tables && n === 'config-item-map-named') tables = 0
          stack.pop()
        }
      },
    })
  } catch { /* Ansicht ist nicht wichtig */ }
  return out
}
