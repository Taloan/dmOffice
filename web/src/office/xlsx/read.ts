// Excel-Datei (.xlsx, .xlsm) lesen. Die Datei selbst bleibt unverändert; Verweise nach außen werden nie abgerufen.
import { type Box, boxOf, isError, keyOf, type Lang, moveFormula, parse, parseKey, type Value } from '../formula.ts'
import { type Cell, type Line, MAX_COLS, MAX_ROWS, newId, type Sheet, type Style, type Table } from '../table.ts'
import { compute } from '../compute.ts'
import { parseText } from '../textFormat.ts'
import { type ColorRef, type FormatInfo, readColor, readFormat, THEME } from './format.ts'
import { readNotes, readPersons, readThreads } from './comments.ts'
import { hiddenSet, oneVisible, type SheetState, type Span, tidySpans } from '../hide.ts'
import { type Place, type Read, readFormula } from './formulas.ts'
import { checkFilters, LayoutReader } from './layout.ts'
// [feature:xlsxkeep]
import { moveSource, readNames, readTableStyles, settle, type Sources } from './names.ts'
// [feature:xlsxkeep:else]
// import { moveSource, readNames, settle, type Sources } from './names.ts'
// [/feature:xlsxkeep]
import { type Limits, LIMITS, Notes, type Note, SheetError } from './notes.ts'
import { fromExcel, MAX_INDENT } from '../turn.ts'
import { CheckReader, dropLists, LISTS } from './checks.ts'
import { CondReader, readDxfs } from './conds.ts'
import type { Book, TableArea } from './checkNames.ts'
import { attr, flag, scan, unescapeX, xmlText } from './xml.ts'
import { relations } from './rels.ts'
import { openZip } from './zip.ts'
import { readDrawing } from './drawing.ts'
import { readChart } from './charts.ts' // [feature:tablecharts]
// [feature:tablelinks]
import { applyLinks, type Hyper } from './links.ts'
// [/feature:tablelinks]
import { type ImageFile, newFileId, picture, readImage, toBase64 } from '../images.ts'
import { MAX_SAVE } from '../files.ts'
// [feature:tableformat]
import { tableFormat } from '../tabMode.ts'
import { filtering } from '../tabRows.ts'
import { CellStyleReader } from './cellStyles.ts'
import { checkTableFilters, finishTables, TableReader } from './tables.ts'
// [/feature:tableformat]
import { cellFormats } from '../table.ts' // [feature:cellformat]
import { errorStyle } from '../table.ts' // [feature:xlsxkeep]
import { lineNamed } from './lines.ts' // [feature:cellformat]
// [feature:xlsxprint]
import { PrintReader, readPrintNames } from './printKeep.ts'
// [/feature:xlsxprint]
import { readExtParts, type Rich, runReader, settleRuns, toFile, usable } from './keep.ts' // [feature:xlsxkeep]
import { type Run, runsFit } from '../runs.ts' // [feature:xlsxkeep]
import { baseFont, FillReader, OwnReader, rareOf, readCalc, readDoc } from './ownKeep.ts' // [feature:xlsxkeep]
import { type BookOwn, fillColor } from '../sheetOwn.ts' // [feature:xlsxkeep]
import { chartXml } from './chartKeep.ts' // [feature:xlsxkeep]
import { exactLook } from './format.ts' // [feature:xlsxkeep]

/** Kopf- und Fußzeilen und Seitenumbrüche: dmOffice speichert sie nicht */
const PRINT_PARTS = new Set(['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter', 'brk'])

export interface Imported { table: Table; notes: Note[] }
/** Formatierungen leerer Zellen darüber hinaus fallen weg (ganze eingefärbte Spalten) */
const EMPTY_STYLES = 50_000
/** Länger als jede Formel, die Excel zulässt, darf auch die gemerkte nicht sein */
const MAX_SOURCE = 8192
const areaOf = (ref: string | undefined): Box | null => { try { const [a, b] = (ref ?? '').toUpperCase().split(':').map(parseKey); return { r1: a.row, c1: a.col, r2: (b ?? a).row, c2: (b ?? a).col } } catch { return null } }

interface Xf extends FormatInfo { s?: Style }
// [feature:xlsxkeep]
/** less: Rahmen, Füllung oder Ausrichtung ist vereinfacht */
interface Xf { less?: true }
// [/feature:xlsxkeep]

// [feature:xlsxprint]
/** keepPrint: Druckeinstellungen und Gliederung ins Blatt übernehmen statt sie als Hinweis zu melden */
export async function readXlsx(data: Uint8Array, lang: Lang, limits: Limits = LIMITS, keepPrint = false): Promise<Imported> {
// [feature:xlsxprint:else]
// export async function readXlsx(data: Uint8Array, lang: Lang, limits: Limits = LIMITS): Promise<Imported> {
// [/feature:xlsxprint]
  const zip = openZip(data, limits), notes = new Notes()
  const load = async (path: string) => { const d = await zip.read(path); return d ? xmlText(d) : null }
  const rels = (path: string) => relations(zip, path)
  const main = [...(await rels('')).values()].find(r => r.type === 'officeDocument')?.target ?? 'xl/workbook.xml'
  if (/\.bin$/i.test(main) || zip.has('mimetype') || /^(word|ppt)\//i.test(main)) throw new SheetError('oldFormat')
  const book = await load(main)
  if (!book) throw new SheetError('broken')

  // ---------------- Arbeitsmappe ----------------
  const list: { name: string; id: string; state?: SheetState }[] = []
  let from1904 = false, defined: string | null = null
  const extIds: string[] = [] // [feature:xlsxkeep]
  const own: BookOwn = {} // [feature:xlsxkeep]
  const book_: Book = { names: new Map(), tables: [], value: (s, k) => { const x = sheets.find(y => y.name.toLowerCase() === s.toLowerCase()); return x && (cached.get(x.id)?.get(k) ?? x.cells[k]?.v) } }
  scan(book, { open(n, a) {
    // Ein Kennwort zum Ändern lässt sich hier nicht prüfen; ohne Kennwort ist es nur eine Empfehlung
    if (n === 'sheet') { const name = attr(a, 'name') ?? ''; const state = attr(a, 'state'); list.push({ name, id: attr(a, 'r:id') ?? '', ...(state === 'hidden' || state === 'veryHidden' ? { state } : {}) }) }
    else if (n === 'workbookPr') from1904 = flag(a, 'date1904')
    else if (n === 'workbookProtection' && flag(a, 'lockStructure')) notes.add('bookProtection')
    else if (n === 'calcPr') { const cp = readCalc(a); if (cp) own.cp = cp } // [feature:xlsxkeep]
    else if (n === 'externalReference') extIds.push(attr(a, 'r:id') ?? '') // [feature:xlsxkeep]
    // [feature:xlsxprint]
    else if (n === 'definedName') { const s = list[Number(attr(a, 'localSheetId') ?? -1)], name = (attr(a, 'name') ?? '').toLowerCase(); defined = s ? `${s.name.toLowerCase()}!${name}` : name; book_.names.set(defined, ''); if ((name === '_xlnm.print_area' || name === '_xlnm.print_titles') && !keepPrint) notes.add('print', s?.name) }
    // [feature:xlsxprint:else]
    // else if (n === 'definedName') { const s = list[Number(attr(a, 'localSheetId') ?? -1)], name = (attr(a, 'name') ?? '').toLowerCase(); defined = s ? `${s.name.toLowerCase()}!${name}` : name; book_.names.set(defined, ''); if ((name === '_xlnm.print_area' || name === '_xlnm.print_titles')) notes.add('print', s?.name) }
    // [/feature:xlsxprint]
  }, text(s) { if (defined !== null) book_.names.set(defined, book_.names.get(defined)! + s) }, close(n) { if (n === 'definedName') defined = null } })
  const bookRels = await rels(main), part = (type: string) => [...bookRels.values()].find(r => r.type === type && !r.external)?.target
  if ([...bookRels.values()].some(r => r.type === 'connections')) notes.add('connections')
  if (zip.names.some(n => n.endsWith('vbaproject.bin'))) notes.add('macros')
  // [feature:xlsxkeep]
  const keep = extIds.length ? await readExtParts(extIds, bookRels, zip) : undefined, extNames = keep?.ext?.map(p => p.name)
  // [/feature:xlsxkeep]

  const persons = new Map<string, string>()
  for (const r of bookRels.values()) if (r.type === 'person' && !r.external) for (const [id, n] of readPersons(await load(r.target) ?? '<x/>')) persons.set(id, n)

  // [feature:xlsxkeep]
  { const top = [...(await rels('')).values()], of = async (type: string) => { const r = top.find(x => x.type === type && !x.external); return r ? await load(r.target).catch(() => null) : null }, doc = readDoc(await of('core-properties'), await of('custom-properties'), await of('extended-properties')); if (doc) own.doc = doc }
  // [/feature:xlsxkeep]

  // ---------------- Texte ----------------
  const strings: string[] = []
  const sst = part('sharedStrings') && await load(part('sharedStrings')!)
// [feature:xlsxkeep]
  const rich = new Map<number, Rich>()
  /** Texte mit Lautschrift */
  const spoken = new Set<number>()
  if (sst) { const h = runReader((s, r) => { if (r) rich.set(strings.length, r); strings.push(s) }, 'si'); scan(sst, { ...h, open(n, a) { if (n === 'rPh') spoken.add(strings.length); h.open(n, a) } }) }
// [feature:xlsxkeep:else]
//   /** Text einer Zelle zusammensetzen; Lautschrift (rPh) gehört nicht dazu */
//   const texts = (done: (s: string, rich: boolean) => void, box: string) => {
//     let s = '', inT = false, skip = 0, runs = 0, fancy = false
//     return {
//       open(n: string) { if (n === box) { s = ''; runs = 0; fancy = false } else if (n === 'rPh') skip++; else if (n === 'r') runs++; else if (n === 'rPr') fancy = true; else if (n === 't') inT = !skip },
//       text(x: string) { if (inT) s += x },
//       close(n: string) { if (n === 't') inT = false; else if (n === 'rPh') skip--; else if (n === box) done(unescapeX(s), runs > 1 && fancy) },
//     }
//   }
//   const rich = new Set<number>()
//   if (sst) scan(sst, texts((s, r) => { if (r) rich.add(strings.length); strings.push(s) }, 'si'))
// [/feature:xlsxkeep]

  // ---------------- Aussehen ----------------
  let theme = THEME
  const themeXml = part('theme') && await load(part('theme')!)
  if (themeXml) {
    const c: string[] = []; let inside = false
    scan(themeXml, { open(n, a) { if (n === 'clrScheme') inside = true; else if (inside && n === 'srgbClr') c.push(attr(a, 'val') ?? '000000'); else if (inside && n === 'sysClr') c.push(attr(a, 'lastClr') ?? (attr(a, 'val') === 'window' ? 'FFFFFF' : '000000')) }, close(n) { if (n === 'clrScheme') inside = false } })
    if (c.length >= 12) theme = [c[1], c[0], c[3], c[2], ...c.slice(4)]
  }
  for (const x of rich.values()) settleRuns(x, theme) // [feature:xlsxkeep]
  const looks: Looks = {} // [feature:tableformat]
  // [feature:tableformat]
  const styleXml = part('styles') && await load(part('styles')!), xfs: Xf[] = styleXml ? readStyles(styleXml, theme, lang, looks) : [], dxfs = styleXml ? readDxfs(styleXml, theme, lang) : []
  // [feature:tableformat:else]
  // const styleXml = part('styles') && await load(part('styles')!), xfs: Xf[] = styleXml ? readStyles(styleXml, theme, lang) : [], dxfs = styleXml ? readDxfs(styleXml, theme, lang) : []
  // [/feature:tableformat]

  if (styleXml) { const bf = baseFont(styleXml); if (bf) own.bf = bf } // [feature:xlsxkeep]

  // ---------------- Blätter ----------------
  // [feature:xlsxkeep]
  const named = await readNames(book, list, bookRels, load, rels, styleXml ? readTableStyles(styleXml, theme) : undefined), sheets: Sheet[] = [], sources: Sources = new Map(), cached = new Map<string, Map<string, Value>>(), layouts = new Map<string, LayoutReader>(), checks = new Map<string, CheckReader>(), conds = new Map<string, CondReader>()
  // [feature:xlsxkeep:else]
  // const named = await readNames(book, list, bookRels, load, rels), sheets: Sheet[] = [], sources: Sources = new Map(), cached = new Map<string, Map<string, Value>>(), layouts = new Map<string, LayoutReader>(), checks = new Map<string, CheckReader>(), conds = new Map<string, CondReader>()
  // [/feature:xlsxkeep]
  const tabs: Parameters<typeof finishTables>[1] = [] // [feature:tableformat]
  let cells = 0, empties = 0, chars = 0
  // ---------------- Bilder ----------------
  const files: Record<string, ImageFile> = {}, media = new Map<string, Promise<string | null>>()
  const image = (target: string) => {
    let m = media.get(target)
    if (!m) media.set(target, m = (async () => {
      const d = await zip.read(target), name = target.replace(/^.*\//, ''), f = d && await convert(d, name)
      if (!f) return null
      const id = newFileId(); files[id] = f
      return id
    })())
    return m
  }
  for (const [nr, x] of list.entries()) {
    const rel = bookRels.get(x.id)
    if (!rel || rel.external) throw new SheetError('broken')
    if (rel.type === 'chartsheet') { notes.add('charts', x.name); continue }
    if (rel.type !== 'worksheet') { notes.add(/macro/i.test(rel.type) ? 'macros' : 'objects', x.name); continue }
    const xml = await load(rel.target)
    if (xml == null) throw new SheetError('broken')
    const sheet: Sheet = { id: newId(), name: x.name, cells: {}, ...(x.state ? { state: x.state } : {}) }, old = new Map<string, Value>(), shared = new Map<string, { read: Read; src: string; row: number; col: number }>()
    const source = new Map<string, string>(), spills = new Map<string, { box: Box; cse: boolean }>()
    let wide: Box[] = []
    const layout = new LayoutReader(sheet, notes), check = new CheckReader(), cond = new CondReader(theme, lang)
    const printer = keepPrint ? new PrintReader() : null // [feature:xlsxprint]
    const tips: { ref: string; tip: string }[] = [] // [feature:xlsxkeep]
    const extra = new OwnReader(theme, i => xfs[i], x.name, notes) // [feature:xlsxkeep]
    const where = (k: string) => `${x.name}!${k}`, widths: { from: number; to: number; px: number }[] = [], heights = new Map<number, number>(), thin: Span[] = [], open = new Set<number>()
    // [feature:tablelinks]
    const hyper: Hyper[] = []
    // [/feature:tablelinks]
    let rest = false // alle Zeilen ohne eigenen Eintrag sind ausgeblendet
    let colW = 64, rowH = 20
    let row = -1, col = -1, lastCol = -1, c = { key: '', t: '', a: '', xf: {} as Xf }, v: string | null = null, f: { a: string; s: string } | null = null, inV = false, inF = false, inline: string | null = null
    let inlineRich: Rich | null = null // [feature:xlsxkeep]
    const finish = () => {
      let value: Value = null
      // [feature:xlsxkeep]
      let runs: Run[] | undefined
      const own = inlineRich
      inlineRich = null
      // [/feature:xlsxkeep]
// [feature:xlsxkeep]
      if (c.t === 's') { const i = Number(v); value = v == null ? null : strings[i] ?? null; const r = v != null ? rich.get(i) : undefined; if (r) { if (usable(r)) runs = r.runs; else notes.add('rich', where(c.key)) }; if (v != null && spoken.has(i)) notes.add('phonetic', where(c.key)) }
// [feature:xlsxkeep:else]
//       if (c.t === 's') { const i = Number(v); value = v == null ? null : strings[i] ?? null; if (v != null && rich.has(i)) notes.add('rich', where(c.key)) }
// [/feature:xlsxkeep]
// [feature:xlsxkeep]
      else if (c.t === 'inlineStr') { value = inline; if (own) runs = own.runs }
// [feature:xlsxkeep:else]
//       else if (c.t === 'inlineStr') value = inline
// [/feature:xlsxkeep]
      else if (c.t === 'str') value = v == null ? null : unescapeX(v)
      else if (c.t === 'b') value = v == null ? null : v.trim() === '1' || v.trim() === 'true'
      else if (c.t === 'e') value = v == null ? null : { err: v.trim() }
      else if (c.t === 'd') value = v == null ? null : parseText(v.trim().replace(/(?:\.\d+)?Z?$/, '')) ?? v
      else if (v != null && v.trim() !== '') { const n = Number(v); if (!Number.isFinite(n)) throw new SheetError('broken'); value = from1904 && c.xf.date ? n + 1462 : n }
      if (value === '' && !f) value = null
      if (row >= MAX_ROWS || col >= MAX_COLS) { if (value != null || f) notes.add('outside', where(c.key)); return }
      const out: Cell = {}, fixed = (why?: Read, src?: string) => {
        if (value == null) { if (src) { out.v = '=' + src; out.x = src; notes.add('formulaText', where(c.key), 1, why && 'why' in why ? why.why : undefined) } return }
        out.v = isError(value) ? value.err : value; if (src && src.length <= MAX_SOURCE) out.x = src
// [feature:xlsxkeep]
        if (why && 'why' in why && !(why.why.k === 'file' && src && src.length <= MAX_SOURCE && extNames && toFile(src, extNames) !== null)) notes.add(why.why.k === 'file' ? 'external' : 'formula', where(c.key), 1, why.why, src)
// [feature:xlsxkeep:else]
//         if (why && 'why' in why) notes.add(why.why.k === 'file' ? 'external' : 'formula', where(c.key), 1, why.why, src)
// [/feature:xlsxkeep]
      }
      // Ergebnis einer Matrixformel, die über mehrere Zellen reicht: steht in deren erster Zelle
      const spill = !f && wide.length > 0 && wide.some(b => row >= b.r1 && row <= b.r2 && col >= b.c1 && col <= b.c2)
      if (spill) { if (value != null) old.set(c.key, value) } else if (f) {
        const si = attr(f.a, 'si'), type = attr(f.a, 't'), src = unescapeX(f.s)
        const at: Place = { sheet: nr, row, col }, box = type === 'array' ? areaOf(attr(f.a, 'ref')) : null, many = !!box && (box.r1 !== box.r2 || box.c1 !== box.c2)
        if (wide.length) wide = wide.filter(b => b.r2 >= row)
        let read: Read | null = null, text = src.trim()
        if (type === 'shared' && si !== undefined && !text) {
          const m = shared.get(si)
          if (m) { text = moveSource(m.src, row - m.row, col - m.col); read = m.read.f == null ? m.read : { f: moveFormula(m.read.f, row - m.row, col - m.col) } }
        } else if (type === 'dataTable') { read = { f: null, why: { k: 'data' } }; text = '' }
        else if (text) { read = readFormula(text, named.book, at, type === 'array'); if (type === 'shared' && si !== undefined) shared.set(si, { read, src: text, row, col }) }
        if (many && read?.f != null && (box!.r2 >= MAX_ROWS || box!.c2 >= MAX_COLS || (box!.r2 - box!.r1 + 1) * (box!.c2 - box!.c1 + 1) > limits.cells || wide.length >= 1000)) read = { f: null, why: { k: 'syntax' } }
        if (text) text = named.book.own(text, nr)
        if (type === 'array' && text) text = `{${text}}`
        if (read?.f != null) { out.f = read.f; source.set(c.key, text); if (value != null) old.set(c.key, value); if (box && box.r1 === row && box.c1 === col && (many || !attr(c.a, 'cm'))) spills.set(c.key, { box, cse: !attr(c.a, 'cm') }); if (many) wide.push(box!) }
        else fixed(read ?? undefined, text)
      } else if (value != null) out.v = isError(value) ? value.err : value
      // [feature:xlsxkeep]
      if (runs && out.f === undefined && runsFit(runs, out.v)) out.rt = runs
      // [/feature:xlsxkeep]
      const filled = out.f !== undefined || out.v !== undefined
      let s = c.xf.s
      // [feature:xlsxkeep]
      if (c.xf.less) notes.add('cellLook', where(c.key))
      if (attr(c.a, 'vm')) notes.add('cellData', where(c.key))
      // Auch an leeren Zellen und Texten zählt das Format: Dort wird später etwas eingetragen
      if (typeof value === 'number') { if (c.xf.time && c.xf.date && !(value % 1)) notes.add('time', where(c.key)); if (c.xf.whole && !Number.isInteger(value) && Math.abs(value) >= 999.5) notes.add('numberFormat', where(c.key)) }
      else if (c.xf.lossy || c.xf.time) notes.add('numberFormat', where(c.key))
      if (value != null && isError(value) && out.v === value.err) s = errorStyle(s)
      // [/feature:xlsxkeep]
      if (filled) {
        if (c.xf.lossy && typeof value === 'number') notes.add('numberFormat', where(c.key))
        if (c.xf.time && typeof value === 'number' && (!c.xf.date || value % 1)) notes.add('time', where(c.key))
        if (c.xf.whole && typeof value === 'number' && !Number.isInteger(value)) s = { ...s, nf: { k: 'num', d: 0 } }
        lastCol = Math.max(lastCol, col)
      } else if (s && ++empties > EMPTY_STYLES) { notes.add('emptyFormat', empties === EMPTY_STYLES + 1 ? where(c.key) : undefined); return }
      if (s) out.s = s
      if (!filled && !s) extra.empty(c.key) // [feature:xlsxkeep]
      if (!filled && !s) return
      if (++cells > limits.cells) throw new SheetError('tooBig')
      // Ein langer gemeinsamer Text oder eine lange Formel kann in jeder Zelle stehen: auch die Summe ist begrenzt
      if ((chars += (typeof out.v === 'string' ? out.v.length : 0) + (out.f?.length ?? 0) + (out.x?.length ?? 0)) > limits.unpacked) throw new SheetError('tooBig')
      sheet.cells[c.key] = out
    }
// [feature:xlsxkeep]
    const inner = runReader((s, r) => { inline = s; if (r) { settleRuns(r, theme); if (usable(r)) inlineRich = r; else notes.add('rich', where(c.key)) } }, 'is')
// [feature:xlsxkeep:else]
//     const inner = texts((s, r) => { inline = s; if (r) notes.add('rich', where(c.key)) }, 'is')
// [/feature:xlsxkeep]
    scan(xml, {
      open(n, a) {
        if (check.open(n, a) || cond.open(n, a)) return
        if (n === 'hyperlink' && attr(a, 'tooltip')) tips.push({ ref: (attr(a, 'ref') ?? '').toUpperCase(), tip: attr(a, 'tooltip')! }) // [feature:xlsxkeep]
        extra.open(n, a, n === 'row' ? attr(a, 'r') ? Number(attr(a, 'r')) - 1 : row + 1 : row) // [feature:xlsxkeep]
        // Teile, die beim Speichern fehlen würden: als Hinweis, damit die Datei nicht als verlustfrei gilt
        // [feature:xlsxprint]
        if (printer) { printer.open(n, a); if (n === 'sparklineGroup') notes.add('sparklines', x.name) }
        else if ((n === 'row' || n === 'col') && Number(attr(a, 'outlineLevel')) > 0) notes.add('outline', x.name)
        else if (PRINT_PARTS.has(n) || (n === 'pageSetup' && (attr(a, 'orientation') === 'landscape' || (attr(a, 'scale') ?? '100') !== '100'))
          || (n === 'pageSetUpPr' && flag(a, 'fitToPage')) || (n === 'printOptions' && (flag(a, 'gridLines') || flag(a, 'headings')))) notes.add('print', x.name)
        else if (n === 'sparklineGroup') notes.add('sparklines', x.name)
        // [feature:xlsxprint:else]
        // if ((n === 'row' || n === 'col') && Number(attr(a, 'outlineLevel')) > 0) notes.add('outline', x.name)
        // else if (PRINT_PARTS.has(n) || (n === 'pageSetup' && (attr(a, 'orientation') === 'landscape' || (attr(a, 'scale') ?? '100') !== '100'))
        //   || (n === 'pageSetUpPr' && flag(a, 'fitToPage')) || (n === 'printOptions' && (flag(a, 'gridLines') || flag(a, 'headings')))) notes.add('print', x.name)
        // else if (n === 'sparklineGroup') notes.add('sparklines', x.name)
        // [/feature:xlsxprint]
        if (n === 'row') { const r = attr(a, 'r'); row = r ? Number(r) - 1 : row + 1; col = -1; if (!(row >= 0)) throw new SheetError('broken'); const ht = Number(attr(a, 'ht')); if (flag(a, 'hidden')) heights.set(row, 0); else open.add(row); if (!flag(a, 'hidden') && ht > 0) heights.set(row, ht * 4 / 3); layout.open(n, a, row) }
        else if (n === 'c') {
          const r = attr(a, 'r')
          if (r) { try { const p = parseKey(r.toUpperCase()); row = p.row; col = p.col } catch { throw new SheetError('broken') } } else col++
          c = { key: keyOf(row, col), t: attr(a, 't') ?? '', a, xf: xfs[Number(attr(a, 's') ?? 0)] ?? {} }; v = null; f = null; inline = null
        } else if (n === 'v') { inV = true; v = '' } else if (n === 'f') { inF = true; f = { a, s: '' } }
        else if (n === 'sheetFormatPr') { const w = Number(attr(a, 'defaultColWidth')), h = Number(attr(a, 'defaultRowHeight')); if (w > 0) colW = w * 7; if (h > 0) rowH = h * 4 / 3; rest = flag(a, 'zeroHeight')
        }
        else if (n === 'col') {
          const w = Number(attr(a, 'width')), from = Number(attr(a, 'min')) - 1, to = Number(attr(a, 'max')) - 1
          if (flag(a, 'hidden') && from >= 0 && from < MAX_COLS && to >= from) thin.push([from, Math.min(to, MAX_COLS - 1)])
          if (w > 0 && from >= 0) widths.push({ from, to, px: Math.max(24, Math.min(1000, Math.round(w * 7))) })
        // [feature:tablelinks]
        } else if (n === 'hyperlink') hyper.push({ ref: attr(a, 'ref') ?? '', id: attr(a, 'r:id'), location: attr(a, 'location') })
        // [feature:tablelinks:else]
        // } else if (n === 'hyperlink') notes.add('links', where(attr(a, 'ref') ?? ''))
        // [/feature:tablelinks]
        else if (n === 'sheetProtection') { if (flag(a, 'sheet')) notes.add('protection', x.name) }
// [feature:xlsxkeep]
        else if (!layout.open(n, a, row)) inner.open(n, a)
// [feature:xlsxkeep:else]
//         else if (!layout.open(n, a, row)) inner.open(n)
// [/feature:xlsxkeep]
      },
      text(s) {
        printer?.text(s); if (check.text(s) || cond.text(s)) return; if (inV) v += s; else if (inF) f!.s += s; else inner.text(s) },
      close(n) {
        printer?.close(n); if (check.close(n) || cond.close(n)) return; if (n === 'v') inV = false; else if (n === 'f') inF = false; else if (n === 'c') finish(); else inner.close(n) },
    })
    for (const w of widths) for (let i = w.from; i <= Math.min(w.to, MAX_COLS - 1, Math.max(lastCol + 1, w.from)); i++) (sheet.cols ??= {})[i] = w.px
    const cols = tidySpans(thin), off = hiddenSet(cols)
    if (cols.length) sheet.hidden = { col: cols }
    if (rest) for (let i = 0; i < MAX_ROWS; i++) if (!open.has(i)) layout.hidden.add(i)
    // [feature:xlsxprint]
    if (printer) {
      const key = (k: string) => book_.names.get(`${x.name.toLowerCase()}!${k}`), area = key('_xlnm.print_area'), titles = key('_xlnm.print_titles'), names = readPrintNames(area, titles)
      printer.finish(sheet, names)
      if (!names.ok) notes.add('print', x.name)
    }
    // [/feature:xlsxprint]
    sheets.push(sheet); cached.set(sheet.id, old); sources.set(sheet.id, { source, spills })

    // [feature:tablelinks]
    for (const ref of applyLinks(sheet, hyper, await rels(rel.target))) notes.add('links', where(ref))
    // [/feature:tablelinks]
    // [feature:xlsxkeep]
    for (const { ref, tip } of tips) { const b = areaOf(ref); if (b && (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1) <= 2000) for (let i = b.r1; i <= b.r2; i++) for (let j = b.c1; j <= b.c2; j++) { const k = keyOf(i, j); extra.tip(k, sheet.cells[k]?.u, tip) } }
    extra.finish(sheet)
    // [/feature:xlsxkeep]
    for (const r of (await rels(rel.target)).values()) {
      // [feature:tableformat]
      if (r.type === 'table' && tableFormat()) {
        const x2 = new TableReader(sheet, notes)
        if (named.lost.has(r.target)) notes.add('ranges', x.name)
        scan(await load(r.target) ?? '', { open(n, a) { const t = readTableArea(n, a, x.name, book_.tables); if (t) book_.tables.push(t); x2.open(n, a) }, text(s) { x2.text(s) }, close(n) { x2.close(n) } })
        if (x2.filter) layout.tabs.push(x2.filter)
        tabs.push({ x: x2, sheet: nr, name: x.name })
        continue
      }
      // [/feature:tableformat]
// [feature:xlsxkeep]
      if (r.type === 'comments') sheet.comments = { ...readNotes(await load(r.target) ?? '', x.name, notes, theme), ...sheet.comments }
// [feature:xlsxkeep:else]
//       if (r.type === 'comments') sheet.comments = { ...readNotes(await load(r.target) ?? '', x.name, notes), ...sheet.comments }
// [/feature:xlsxkeep]
      else if (r.type === 'threadedComment') sheet.comments = { ...sheet.comments, ...readThreads(await load(r.target) ?? '', persons, x.name, notes) }
      else if (r.type === 'pivotTable') notes.add('pivot', x.name)
      else if (r.type === 'queryTable') notes.add('connections', x.name)
// [feature:xlsxkeep]
      else if (r.type === 'table') { if (named.lost.has(r.target)) notes.add('ranges', x.name); scan(await load(r.target) ?? '', { open(n, a) { const t = readTableArea(n, a, x.name, book_.tables); if (t) book_.tables.push(t); layout.open(n, a, -1) } }) }
// [feature:xlsxkeep:else]
//       else if (r.type === 'table') { notes.add('ranges', x.name); scan(await load(r.target) ?? '', { open(n, a) { const t = readTableArea(n, a, x.name, book_.tables); if (t) book_.tables.push(t); layout.open(n, a, -1) } }) }
// [/feature:xlsxkeep]
      else if (r.type === 'oleObject' || r.type === 'control' || r.type === 'slicer' || r.type === 'timeline') notes.add('objects', x.name)
      else if (r.type === 'drawing' && !r.external) {
        const t = await load(r.target)
        if (!t) continue
        const found = readDrawing(t, await rels(r.target), { row: i => heights.get(i) ?? (rest && !open.has(i) ? 0 : rowH), col: i => off.has(i) ? 0 : widths.find(w => i >= w.from && i <= w.to)?.px ?? colW }, { rows: MAX_ROWS, cols: MAX_COLS })
        notes.add('charts', x.name, found.charts); notes.add('objects', x.name, found.objects); notes.add('imagesLinked', x.name, found.linked); notes.add('images', x.name, found.other)
        for (const p of found.pics) {
          const at = where(keyOf(p.at.r, p.at.c))
          if (p.at.r >= MAX_ROWS || p.at.c >= MAX_COLS) { notes.add('outside', at); continue }
          if (p.turned) notes.add('imagesTurned', at)
          if (p.look) notes.add('imagesLook', at) // [feature:xlsxkeep]
          if (p.act) notes.add('imageLinks', at) // [feature:xlsxkeep]
          const id = await image(p.target)
          if (id) (sheet.images ??= {})['p' + newId()] = { f: id, ...p.at }; else notes.add('images', at)
        }
        // [feature:tablecharts]
        for (const p of found.frames) {
          const ch = p.at.r < MAX_ROWS && p.at.c < MAX_COLS ? readChart(await load(p.target) ?? '', x.name) : null
          // [feature:xlsxkeep]
          const cx = ch ? chartXml(await load(p.target) ?? '', x.name, list.map(y => y.name)) : null
          if (cx === false) notes.add('chartLook', x.name)
          if (ch) (sheet.images ??= {})['p' + newId()] = { f: '', ...p.at, ch, ...(cx ? { cx } : {}) }; else notes.add('charts', x.name)
          // [feature:xlsxkeep:else]
          // if (ch) (sheet.images ??= {})['p' + newId()] = { f: '', ...p.at, ch }; else notes.add('charts', x.name)
          // [/feature:xlsxkeep]
        }
        // [/feature:tablecharts]
        // [feature:tablesmartart]
        for (const p of found.smart) if (p.at.r < MAX_ROWS && p.at.c < MAX_COLS) (sheet.images ??= {})['p' + newId()] = { f: '', ...p.at, sa: p.sa }
        // [/feature:tablesmartart]
      }
    }
    if (sheet.comments && !Object.keys(sheet.comments).length) delete sheet.comments
    layout.finish(old, lang); layouts.set(sheet.id, layout); checks.set(sheet.id, check); conds.set(sheet.id, cond)
  }
  if (!sheets.length) throw new SheetError('broken')
  const table: Table = oneVisible({ format: 'dmtable', version: 1, lang, sheets })
  // [feature:xlsxkeep]
  { const nm = named.finish(table, !!keep, notes); if (nm.length) own.nm = nm }
  if (keep || Object.keys(own).length) table.keep = { ...keep, ...own }
  // [feature:xlsxkeep:else]
  // named.finish(table)
  // [/feature:xlsxkeep]
  // [feature:tableformat]
  if (tableFormat()) {
    finishTables(table, tabs, named.book, notes)
    const th = theme.slice(0, 12).map(c => c.toUpperCase()), cs = usedFirst(looks.own, table)
    if (th.join() !== THEME.join() && th.every(c => /^[0-9A-F]{6}$/.test(c))) table.keep = { ...table.keep, th }
    if (cs) table.keep = { ...table.keep, cs }
  }
  // [/feature:tableformat]
  settle(table, cached, sources, notes)
  // Regeln stehen nach dem Auflösen mit gewöhnlichen Bereichen da und rechnen mit ganzen Bereichen
  for (const [i, x] of list.entries()) { const s = sheets.find(y => y.name === x.name); if (!s) continue; const read = (f: string) => readFormula(f, { ...named.book, body: undefined }, { sheet: i, row: 0, col: 0 }, true); checks.get(s.id)!.finish(s, book_, read, notes); conds.get(s.id)!.finish(s, { dxfs, book: book_, theme, lang, read }, notes) }
  if (sheets.some(s => s.name === LISTS)) dropLists(table, compute(table))
  if (Object.keys(files).length) await fitImages(table, files, notes)
  if (tableFormat() && filtering(table)) checkTableFilters(table, compute(table), layouts, notes) // [feature:tableformat]
  if (sheets.some(s => s.filter?.hide)) checkFilters(table, compute(table), layouts, notes)
  return { table, notes: notes.list() }
}

/** Anfang eines Tabellenbereichs; seine Spalten kommen dem letzten hinzu */
function readTableArea(n: string, a: string, sheet: string, list: TableArea[]): TableArea | null {
  if (n === 'tableColumn') list[list.length - 1]?.cols.push(unescapeX(attr(a, 'name') ?? ''))
  if (n !== 'table') return null
  try { const b = boxOf(parse(attr(a, 'ref') ?? '').refs[0], 0); return { name: attr(a, 'displayName') ?? attr(a, 'name') ?? '', sheet, ...b, head: attr(a, 'headerRowCount') !== '0', total: Number(attr(a, 'totalsRowCount') ?? 0) > 0, cols: [] } } catch { return null }
}

/** Bilddatei übernehmen: Art nach dem Inhalt, nicht nach dem Namen. Andere Rasterformate wandelt der Browser um, wenn er sie lesen kann. */
async function convert(d: Uint8Array, name: string, edge?: number, keep?: number): Promise<ImageFile | null> {
  const p = picture(d), other: Record<string, string> = { bmp: 'image/bmp', dib: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif', heic: 'image/heic' }, mime = p?.mime ?? other[name.replace(/^.*\./, '').toLowerCase()]
  if (!mime) return null
  if (typeof createImageBitmap === 'undefined') return p && { name, mime, data: toBase64(d) }
  return readImage(new File([d as BlobPart], name, { type: mime }), edge, keep).catch(() => null)
}
/** Passt die Tabelle mit den Bildern nicht in eine Datei, werden sie verkleinert; was dann noch zu viel ist, fehlt. */
async function fitImages(t: Table, files: Record<string, ImageFile>, notes: Notes) {
  const room = MAX_SAVE - 4096 - new TextEncoder().encode(JSON.stringify(t)).length, size = () => Object.values(files).reduce((s, f) => s + f.data.length + f.name.length * 3 + 100, 0)
  for (const [edge, keep] of [[1600, 500_000], [1000, 150_000]]) {
    if (size() <= room || typeof createImageBitmap === 'undefined') break
    for (const [id, f] of Object.entries(files)) { const x = f.data.length * .75 > keep && await convert(Uint8Array.from(atob(f.data), c => c.charCodeAt(0)), f.name, edge, keep); if (x && x.data.length < f.data.length) { files[id] = x; notes.add('imagesSmaller') } }
  }
  for (let left = room, l = Object.entries(files).sort((a, b) => a[1].data.length - b[1].data.length), i = 0; i < l.length; i++) {
    left -= l[i][1].data.length + l[i][1].name.length * 3 + 100
    if (left >= 0) continue
    delete files[l[i][0]]
    for (const s of t.sheets) for (const [id, p] of Object.entries(s.images ?? {})) if (p.f === l[i][0]) { delete s.images![id]; notes.add('imagesBig', `${s.name}!${keyOf(p.r, p.c)}`) }
  }
  if (Object.keys(files).length) t.files = files
}

// [feature:tableformat]
/** own: eigene Zellvorlagen der Mappe */
interface Looks { own?: Record<string, Style>; /** Grundschrift im Design */ fd?: string }
/** Höchstens 200 eigene Vorlagen, benutzte zuerst: Manche Mappen schleppen Tausende mit */
function usedFirst(own: Record<string, Style> | undefined, t: Table): Record<string, Style> | undefined {
  if (!own) return undefined
  const used = new Set(t.sheets.flatMap(s => Object.values(s.cells).map(c => c.s?.cs)))
  return Object.fromEntries(Object.entries(own).sort((a, b) => Number(used.has(b[0])) - Number(used.has(a[0]))).slice(0, 200))
}
function readStyles(xml: string, theme: string[], lang: Lang, looks: Looks): Xf[] {
  const styles = new CellStyleReader(), bases: Style[] = []
// [feature:tableformat:else]
// function readStyles(xml: string, theme: string[], lang: Lang): Xf[] {
// [/feature:tableformat]
  const codes = new Map<number, string>(), fonts: { name?: string; size?: number; s: Style }[] = [], fills: (string | undefined)[] = [], borders: Style[] = [], out: Xf[] = []
  const xfs: { a: string; align: string; base: boolean }[] = []
  // [feature:cellformat]
  /** Diagonalen gelten nur mit den Angaben am Rahmen */
  const cross: { up: boolean; down: boolean; n?: Line; c?: string }[] = []
  // [/feature:cellformat]
  const color = (a: string): ColorRef => { const n = (k: string) => { const v = attr(a, k); return v === undefined ? undefined : Number(v) }; return { rgb: attr(a, 'rgb'), theme: n('theme'), indexed: n('indexed'), tint: n('tint'), auto: flag(a, 'auto') } }
  let at = '', pattern = '', fg: string | undefined
  // [feature:xlsxkeep]
  /** Je Füllung, Schrift und Rahmen: Was dmOffice so nicht zeigt */
  const fill = new FillReader(theme), fx: (string | undefined)[] = [], less = { font: new Set<number>(), fill: new Set<number>(), border: new Set<number>() }, unders: (string | undefined)[] = [], prots: string[] = []
  let lined = false
  // [/feature:xlsxkeep]
  const path: string[] = []
  /** Verweise auf das Design: je Schrift Farbe und Art, je Füllung und Rahmenseite die Farbe */
  scan(xml, {
    open(n, a) {
      const up = path[path.length - 1]; path.push(n)
      // Formate für bedingte Formatierung (dxfs) haben denselben Aufbau, gehören aber nicht dazu
      if (path.includes('dxfs') || path.includes('tableStyles')) return
      if (n === 'cellStyle') styles.open(a) // [feature:tableformat]
      // [feature:xlsxkeep]
      if (path.includes('fills')) fill.open(n, a)
      else if (n === 'protection' && up === 'xf') prots[xfs.length - 1] = a
      else if (up === 'font') { if (n === 'u') unders[fonts.length - 1] = attr(a, 'val'); if (['outline', 'shadow', 'condense', 'extend'].includes(n) && flag(a, 'val', true) || !exactLook() && (n === 'vertAlign' && (attr(a, 'val') ?? 'baseline') !== 'baseline' || n === 'u' && /^double/.test(attr(a, 'val') ?? ''))) less.font.add(fonts.length - 1) }
      else if (!exactLook() && up === 'border') { const st = attr(a, 'style'); if (st && st !== 'none' && (n === 'diagonal' || st !== 'thin' && st !== 'medium')) less.border.add(borders.length - 1); lined = !!st && st !== 'none' }
      else if (!exactLook() && lined && n === 'color' && path[path.length - 3] === 'border') { const c = color(a), x = readColor(c, theme); if (x && x !== '#000000' && !(c.theme === 1 && !c.tint) && c.indexed !== 64) less.border.add(borders.length - 1) }
      // [/feature:xlsxkeep]
      if (n === 'numFmt') codes.set(Number(attr(a, 'numFmtId')), attr(a, 'formatCode') ?? '')
      else if (n === 'font' && up === 'fonts') fonts.push({ s: {} })
      else if (up === 'font' && fonts.length) {
        const f = fonts[fonts.length - 1]
        if (n === 'b') { if (flag(a, 'val', true)) f.s.b = true } else if (n === 'i') { if (flag(a, 'val', true)) f.s.i = true } else if (n === 'strike') { if (flag(a, 'val', true)) f.s.st = true }
        else if (cellFormats.on && n === 'vertAlign') { const v = attr(a, 'val'); if (v === 'superscript') f.s.vp = 'sup'; else if (v === 'subscript') f.s.vp = 'sub' } // [feature:cellformat]
        else if (cellFormats.on && n === 'u' && /^double/.test(attr(a, 'val') ?? '')) { f.s.u = true; f.s.ud = true } // [feature:cellformat]
        else if (n === 'u') { if (attr(a, 'val') !== 'none') f.s.u = true } else if (n === 'sz') f.size = Number(attr(a, 'val')); else if (n === 'name') f.name = attr(a, 'val')
        else if (n === 'color') { const c = color(a), x = readColor(c, theme); if (x && x !== '#000000' && !(c.theme === 1 && !c.tint) && c.indexed !== 64) f.s.c = x }
      } else if (n === 'fill' && up === 'fills') { fills.push(undefined); pattern = ''; fg = undefined }
      else if (n === 'patternFill') pattern = attr(a, 'patternType') ?? 'none'
      else if (n === 'fgColor' && pattern === 'solid') { const c = color(a); fg = c.indexed === 64 ? undefined : readColor(c, theme); fills[fills.length - 1] = fg }
      // [feature:cellformat]
      else if (cellFormats.on && n === 'border' && up === 'borders') { borders.push({}); cross.push({ up: flag(a, 'diagonalUp'), down: flag(a, 'diagonalDown') }); at = '' }
      else if (cellFormats.on && up === 'border' && borders.length) {
        at = { top: 'bt', right: 'br', end: 'br', bottom: 'bb', left: 'bl', start: 'bl', diagonal: 'd' }[n] ?? ''
        const l = lineNamed(attr(a, 'style'))
        if (!l) at = ''; else if (at === 'd') cross[cross.length - 1].n = l; else if (at) (borders[borders.length - 1] as Record<string, Line>)[at] = l
      } else if (cellFormats.on && n === 'color' && path[path.length - 3] === 'border' && at) {
        const c = color(a), x = readColor(c, theme)
        if (x && x !== '#000000' && !(c.theme === 1 && !c.tint) && c.indexed !== 64) { if (at === 'd') cross[cross.length - 1].c = x; else (borders[borders.length - 1] as Record<string, string>)[at + 'c'] = x }
      }
      // [/feature:cellformat]
      else if (n === 'border' && up === 'borders') borders.push({})
      else if (up === 'border' && borders.length) {
        at = { top: 'bt', right: 'br', end: 'br', bottom: 'bb', left: 'bl', start: 'bl' }[n] ?? ''
        const st = attr(a, 'style')
        if (at && st && st !== 'none') (borders[borders.length - 1] as Record<string, Line>)[at] = /^(medium|thick|double|slantDashDot)/.test(st) ? 2 : 1
      } else if (n === 'xf') xfs.push({ a, align: '', base: up !== 'cellXfs' })
      else if (n === 'alignment' && up === 'xf') xfs[xfs.length - 1].align = a
    },
    // [feature:xlsxkeep]
    close(n) { path.pop(); if (n === 'fill' && path[path.length - 1] === 'fills' && !path.includes('dxfs')) { const x = fill.close(); fx[fills.length - 1] = x.fx; if (x.lost) less.fill.add(fills.length - 1) } },
    // [feature:xlsxkeep:else]
    // close() { path.pop() },
    // [/feature:xlsxkeep]
  })
  cross.forEach((x, i) => { if (x.n && (x.up || x.down)) Object.assign(borders[i], x.down ? { dd: x.n } : {}, x.up ? { du: x.n } : {}, x.c ? { dc: x.c } : {}) }) // [feature:cellformat]
  // Schrift der Formatvorlage „Standard“: Was ihr entspricht, bekommt unsere Standardschrift
  const num = (a: string, k: string) => Number(attr(a, k) ?? 0), base = xfs.find(x => x.base), normal = fonts[base ? num(base.a, 'fontId') : 0] ?? fonts[0]
  let nr = 0 // [feature:xlsxkeep]
  for (const x of xfs) {
    nr++ // [feature:xlsxkeep]
    // [feature:tableformat]
    if (x.base && !tableFormat()) continue
    // [feature:tableformat:else]
    // if (x.base) continue
    // [/feature:tableformat]
    const font = fonts[num(x.a, 'fontId')], info = readFormat(num(x.a, 'numFmtId'), codes, lang), s: Style = { ...font?.s, ...borders[num(x.a, 'borderId')] }
    if (font?.name && font.name !== normal?.name) s.ff = font.name
    if (font?.size && font.size > 0 && font.size !== normal?.size) s.fs = Math.min(400, font.size)
    const bg = fills[num(x.a, 'fillId')]; if (bg) s.bg = bg
    const h = attr(x.align, 'horizontal'), v = attr(x.align, 'vertical')
    // [feature:xlsxkeep]
    const own = fx[num(x.a, 'fillId')], px = rareOf(x.a, x.align, prots[nr - 1] ?? '', unders[num(x.a, 'fontId')])
    if (own) { s.fx = own; s.bg = fillColor(own) }
    if (px) s.px = px
    const plain = less.font.has(num(x.a, 'fontId')) || less.fill.has(num(x.a, 'fillId')) || less.border.has(num(x.a, 'borderId')) || !exactLook() && (h === 'justify' || h === 'distributed')
    // [/feature:xlsxkeep]
    if (h === 'left' || h === 'right' || h === 'center') s.al = h; else if (h === 'centerContinuous') s.al = 'center'
    if (cellFormats.on && (h === 'justify' || h === 'distributed')) s.al = h === 'justify' ? 'justify' : 'dist' // [feature:cellformat]
    if (v === 'top') s.va = 'top'; else if (v === 'center') s.va = 'middle'
    if (flag(x.align, 'wrapText')) s.wrap = true
    const rot = fromExcel(num(x.align, 'textRotation')), ind = num(x.align, 'indent')
    if (rot) s.rot = rot; if (ind > 0) { s.ind = Math.min(MAX_INDENT, Math.round(ind)); if (!h || h === 'general') s.al = 'left' } if (flag(x.align, 'shrinkToFit') && !s.wrap) s.fit = true
    if (info.nf) s.nf = info.nf
    // [feature:tableformat]
    if (x.base) { bases.push(s); continue }
    if (tableFormat()) { const cs = styles.of(num(x.a, 'xfId')); if (cs !== undefined) s.cs = cs }
    // [/feature:tableformat]
    out.push({ ...info, ...(Object.keys(s).length ? { s } : {}) })
    if (plain) out[out.length - 1].less = true // [feature:xlsxkeep]
  }
  if (tableFormat()) looks.own = styles.own(bases) // [feature:tableformat]
  return out
}
