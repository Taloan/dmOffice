// Tabelle als .xlsx schreiben: Formeln mit Ergebnissen, Aussehen, Breiten und Höhen, Fixierung, verbundene Zellen, Filter, Bilder, Ausgeblendetes, Kommentare. Verknüpfungen zu Quellen (l) gehen nicht mit hinaus.
import { compute, detailOf } from '../compute.ts'
import { FUNCTIONS, isError, keyOf, parseKey, renameInFormula } from '../formula.ts'
import { UNSUPPORTED } from '../functionNames.ts'
import { COL_W } from '../grid.ts'
import { hiddenSet, shownSheets } from '../hide.ts'
import { hiddenRows } from '../rows.ts'
import { type Cell, MAX_COLS, plainValue, type Style, type Table, type Values } from '../table.ts'
import type { Line } from '../table.ts' // [feature:cellformat]
import type { CondStyle } from '../conds.ts'
import { writeFormat } from './format.ts'
import { MAX_INDENT, toExcel, turnOf } from '../turn.ts'
import { withLists, writeChecks } from './checks.ts'
import { dxfXml, writeConds } from './conds.ts'
import { type CommentXml, Persons, writeComments } from './comments.ts'
import { Media, writeDrawing } from './drawing.ts'
import { CHART_TYPE, ChartParts } from './charts.ts' // [feature:tablecharts]
import { type Target, whyNot, writeFormula } from './formulas.ts'
import { writeLayout } from './layout.ts'
// [feature:tablelinks]
import { writeLinks } from './links.ts'
// [/feature:tablelinks]
import { writeNames, writeSource } from './names.ts'
import { findName } from '../names.ts'
import { type Note, Notes } from './notes.ts'
import { esc, escAttr } from './xml.ts'
// [feature:tableformat]
import { cleanHeads } from '../tabOps.ts'
import { tableFormat } from '../tabMode.ts'
import { BUILTIN_STYLE } from '../runs.ts'
import { CellStyleWriter } from './cellStyles.ts'
import { THEME } from './format.ts'
import { bakeRest } from './tables.ts'
import { themeXml } from './theme.ts'
// [/feature:tableformat]
import { levelCols, levelRows, printNames, printSheet } from './printKeep.ts' // [feature:xlsxprint]
import { runsXml, toFile } from './keep.ts' // [feature:xlsxkeep]
import { runsFit, type Run, type TableStyleElement } from '../runs.ts' // [feature:xlsxkeep]
import { calcXml, colsXml, docFiles, fillXml, ownRows, ownSheet, rare, rowXml } from './ownKeep.ts' // [feature:xlsxkeep]
import { makeZip } from './zip.ts'
import { lineXml } from './lines.ts' // [feature:cellformat]

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006/', MS = 'http://schemas.microsoft.com/office/2017/10/relationships/'
/** Funktionen, die Excel kennt; andere in einer gemerkten Formel ließen sich dort nicht öffnen */
const KNOWN = new Set([...FUNCTIONS('en'), ...Object.keys(UNSUPPORTED), 'TRUE', 'FALSE', 'SINGLE', 'ANCHORARRAY'])
/** Damit Excel eine Matrixformel als überlaufende Formel führt und keine geschweiften Klammern zeigt */
const META = `<metadata xmlns="${MAIN}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`

/** Namen, die Excel annimmt: höchstens 31 Zeichen, ohne []:*?/\, kein Apostroph am Rand, eindeutig */
function sheetNames(t: Table, notes: Notes): string[] {
  const taken = new Set<string>()
  return t.sheets.map(s => {
    // eslint-disable-next-line no-control-regex
    const base = s.name.replace(/[[\]:*?/\\\x00-\x1F]/g, '_').slice(0, 31).replace(/^'|'$/g, '_').trim() || 'Sheet'
    let n = /^history$/i.test(base) ? base + '_' : base
    for (let i = 2; taken.has(n.toLowerCase()); i++) { const tail = ` (${i})`; n = base.slice(0, 31 - tail.length) + tail }
    taken.add(n.toLowerCase())
    if (n !== s.name) notes.add('sheetName', s.name)
    return n
  })
}

class Styles {
  private readonly sets = { fonts: new Map<string, number>(), fills: new Map<string, number>(), borders: new Map<string, number>(), formats: new Map<string, number>(), xfs: new Map<string, number>() }
  private readonly seen = new Map<string, number>()
  private readonly dxfs = new Map<string, number>()
  /** Format einer bedingten Formatierung */
  dxf(s: CondStyle | undefined): number | undefined { return s && Object.keys(s).length ? Styles.put(this.dxfs, dxfXml(s)) : undefined }
  private static put(m: Map<string, number>, x: string) { let i = m.get(x); if (i === undefined) m.set(x, i = m.size); return i }
  // [feature:xlsxkeep]
  private readonly tableStyles = new Map<string, string>()
  /** Eigene Vorlage eines Tabellenbereichs; gleiche Namen gehen nur einmal in die Datei */
  tableStyle(name: string, parts: TableStyleElement[]) {
    if (this.tableStyles.has(name)) return
    this.tableStyles.set(name, `<tableStyle name="${escAttr(name)}" count="${parts.length}">${parts.map(p => `<tableStyleElement type="${p.t}"${p.s ? ` size="${p.s}"` : ''} dxfId="${Styles.put(this.dxfs, p.d)}"/>`).join('')}</tableStyle>`)
  }
  // [/feature:xlsxkeep]
  /** Design der Ausgangsdatei: Farben und Schriften, die darauf verweisen, tun es weiter */
  /** Grundschrift: die der Ausgangsdatei, sonst die des Editors */
  private readonly base: { ff: string; fs: number }
  constructor(base = { ff: 'Segoe UI', fs: 10 }) { this.base = base; this.of(undefined); Styles.put(this.sets.fills, '<fill><patternFill patternType="gray125"/></fill>') }
  // [feature:tableformat]
  /** Zellvorlagen dieser Mappe */
  cell: CellStyleWriter | null = null
  private bases: string[] = []
  /** Formate der benutzten Vorlagen; vor dem Schreiben der Listen, weil sie eigene Schriften und Füllungen brauchen */
  private prepare() {
    this.cell?.keepOwn()
    if (!this.cell?.used) return
    this.linkFont ??= Styles.put(this.sets.fonts, `<font><u/><sz val="${this.base.fs}"/><color rgb="FF0563C1"/><name val="${escAttr(this.base.ff)}"/></font>`)
    this.bases = this.cell.xfs(s => { const i = this.of({ ...s, cs: undefined }); return [...this.sets.xfs.keys()][i] })
  }
  // [/feature:tableformat]
  // [feature:tablelinks]
  /** Schrift der Formatvorlage „Link“, sobald eine Zelle einen Link trägt */
  private linkFont: number | undefined
  /** Format einer Zelle mit Link: Formatvorlage „Link“ (blau, unterstrichen), eigene Farbe der Zelle bleibt */
  link(s: Style | undefined): number {
    this.linkFont ??= Styles.put(this.sets.fonts, `<font><u/><sz val="${this.base.fs}"/><color rgb="FF0563C1"/><name val="${escAttr(this.base.ff)}"/></font>`)
    return this.of({ ...s, u: true, c: s?.c ?? '#0563C1' }, 1)
  }
  // [/feature:tablelinks]
  of(s: Style | undefined, base = 0): number {
    if (!base && s?.cs !== undefined) base = this.cell?.index(s.cs) ?? 0 // [feature:tableformat]
    const key = JSON.stringify(s ?? {}) + (base ? '|' + base : ''), known = this.seen.get(key)
    if (known !== undefined) return known
    const rgb = (c: string | undefined) => { const m = /^#([0-9a-f]{6})$/i.exec(c ?? ''); return m ? `rgb="FF${m[1].toUpperCase()}"` : null }, { fonts, fills, borders, formats, xfs } = this.sets, put = Styles.put
    // [feature:cellformat]
    const under = `${s?.u ? s.ud ? '<u val="double"/>' : '<u/>' : ''}${s?.vp ? `<vertAlign val="${s.vp === 'sup' ? 'superscript' : 'subscript'}"/>` : ''}`
    // [feature:cellformat:else]
    // const under = s?.u ? '<u/>' : ''
    // [/feature:cellformat]
    // [feature:xlsxkeep]
    const odd = rare(s), line = odd.acc && s?.u ? under.replace(/<u(?: val="double")?\/>/, `<u val="${under.includes('double') ? 'double' : 'single'}Accounting"/>`) : under
    // [feature:xlsxkeep:else]
    // const line = under
    // [/feature:xlsxkeep]
    // Grundschrift wie im Editor; die Schriftliste dort enthält sie nicht, so bleibt jede gewählte Schrift erkennbar
    const font = put(fonts, `<font>${s?.b ? '<b/>' : ''}${s?.i ? '<i/>' : ''}${s?.st ? '<strike/>' : ''}${line}<sz val="${s?.fs && s.fs > 0 && s.fs <= 409 ? s.fs : this.base.fs}"/><color ${rgb(s?.c) ?? 'rgb="FF000000"'}/><name val="${escAttr(s?.ff?.slice(0, 31) || this.base.ff)}"/></font>`)
    let look: string | null = null
    look = fillXml(s) // [feature:xlsxkeep]
    const bg = rgb(s?.bg), fill = put(fills, look ?? (bg ? `<fill><patternFill patternType="solid"><fgColor ${bg}/><bgColor indexed="64"/></patternFill></fill>` : '<fill><patternFill patternType="none"/></fill>'))
    // [feature:cellformat]
    const side = (n: string, x: Line | undefined, c?: string) => lineXml(n, x, rgb(c) ? c : undefined, 'rgb="FF000000"') || `<${n}/>`
    // Excel kennt für beide Diagonalen nur eine Linienart
    const border = put(borders, `<border${s?.du ? ' diagonalUp="1"' : ''}${s?.dd ? ' diagonalDown="1"' : ''}>${side('left', s?.bl, s?.blc)}${side('right', s?.br, s?.brc)}${side('top', s?.bt, s?.btc)}${side('bottom', s?.bb, s?.bbc)}${side('diagonal', s?.dd ?? s?.du, s?.dc)}</border>`)
    // [feature:cellformat:else]
    // const side = (n: string, x: number | undefined) => x ? `<${n} style="${x > 1 ? 'medium' : 'thin'}"><color rgb="FF000000"/></${n}>` : `<${n}/>`
    // const border = put(borders, `<border>${side('left', s?.bl)}${side('right', s?.br)}${side('top', s?.bt)}${side('bottom', s?.bb)}<diagonal/></border>`)
    // [/feature:cellformat]
    const code = writeFormat(s?.nf), format = typeof code === 'number' ? code : 164 + put(formats, code)
    const align = [
      s?.al === 'justify' ? 'horizontal="justify"' : s?.al === 'dist' ? 'horizontal="distributed"' : '', // [feature:cellformat]
      odd.h ? `horizontal="${odd.h}"` : '', odd.v ? `vertical="${odd.v}"` : '', odd.order ? `readingOrder="${odd.order}"` : '', // [feature:xlsxkeep]
      s?.al && ['left', 'center', 'right'].includes(s.al) ? `horizontal="${s.al}"` : '', s?.va === 'top' ? 'vertical="top"' : s?.va === 'middle' ? 'vertical="center"' : '', s?.wrap ? 'wrapText="1"' : '', turnOf(s) ? `textRotation="${toExcel(turnOf(s))}"` : '', s?.ind && s.ind > 0 ? `indent="${Math.min(MAX_INDENT, Math.round(s.ind))}"` : '', s?.fit && !s.wrap ? 'shrinkToFit="1"' : ''].filter(Boolean).filter((x, i, l) => l.findIndex(y => y.split('=')[0] === x.split('=')[0]) === i).join(' ')
    let more = '', inner = ''
    more = odd.attrs + (odd.prot ? ' applyProtection="1"' : ''); inner = odd.prot // [feature:xlsxkeep]
    const i = put(xfs, `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="${base}"${format ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${more}${align || inner ? `${align ? ' applyAlignment="1"' : ''}>${align ? `<alignment ${align}/>` : ''}${inner}</xf>` : '/>'}`)
    this.seen.set(key, i)
    return i
  }
  xml(): string {
    this.prepare() // [feature:tableformat]
    const { fonts, fills, borders, formats, xfs } = this.sets, block = (n: string, m: Map<string, number>) => `<${n} count="${m.size}">${[...m.keys()].join('')}</${n}>`
    return `${HEAD}<styleSheet xmlns="${MAIN}">${formats.size ? `<numFmts count="${formats.size}">${[...formats].map(([c, i]) => `<numFmt numFmtId="${164 + i}" formatCode="${escAttr(c)}"/>`).join('')}</numFmts>` : ''}${block('fonts', fonts)}${block('fills', fills)}${block('borders', borders)
      }${this.baseStyles(block('cellXfs', xfs))}${this.dxfs.size ? block('dxfs', this.dxfs) : ''}${this.ownTableStyles()}</styleSheet>`
  }
  private ownTableStyles(): string {
    // [feature:xlsxkeep]
    if (this.tableStyles.size) return `<tableStyles count="${this.tableStyles.size}" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16">${[...this.tableStyles.values()].join('')}</tableStyles>`
    // [/feature:xlsxkeep]
    return ''
  }
  private baseStyles(cellXfs: string): string {
    // [feature:tableformat]
    if (this.bases.length) return `<cellStyleXfs count="${this.bases.length + 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="${this.linkFont}" fillId="0" borderId="0" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="0" applyProtection="0"/>${this.bases.join('')}</cellStyleXfs>${cellXfs}<cellStyles count="${this.bases.length + 2}">${this.cell!.names().join('')}<cellStyle name="Hyperlink" xfId="1" builtinId="8"/><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
    // [/feature:tableformat]
    // [feature:tablelinks]
    if (this.linkFont !== undefined) return `<cellStyleXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="${this.linkFont}" fillId="0" borderId="0" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="0" applyProtection="0"/></cellStyleXfs>${cellXfs}<cellStyles count="2"><cellStyle name="Hyperlink" xfId="1" builtinId="8"/><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
    // [/feature:tablelinks]
    return `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${cellXfs}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
  }
}

/** Formel einer Eingaberegel: Excel nimmt dort keine strukturierten Verweise, sie werden zu gewöhnlichen Bezügen */
const writeRule = (f: string, env: Target, rename: (f: string) => string): string | null => { const x = writeFormula(f, { ...env, table: k => env.table(k) === null ? null : false }); return x && rename(x.f) }

/** Das Design geht nur mit, solange seine Farben die der Tabelle sind (siehe unten bei der Mappe) */
export async function writeXlsx(table: Table, results: Values = compute(table)): Promise<{ data: Uint8Array; notes: Note[] }> {
  // [feature:tableformat]
  if (tableFormat()) { const x = cleanHeads(table); if (x !== table) { table = x; results = compute(x) } }
  const { t: listed, values } = withLists(table, results), notes = new Notes(), t = tableFormat() ? bakeRest(listed, values, new Set(writeNames(listed, values, f => f).tables.map(x => x.name)), notes) : listed
  // [feature:tableformat:else]
  // const { t, values } = withLists(table, results)
  // const notes = new Notes()
  // [/feature:tableformat]
  let font: { ff: string; fs: number } | undefined
  font = table.keep?.bf // [feature:xlsxkeep]
  const names = sheetNames(t, notes), styles = new Styles(font), strings = new Map<string, number>(), files: [string, string | Uint8Array][] = []
  const renamed = t.sheets.map((s, i) => [s.name, names[i]]).filter(([a, b]) => a !== b)
  // In zwei Schritten, damit zwei Namen ihre Plätze tauschen können
  const rename = (f: string) => { let x = f; renamed.forEach(([a], i) => { x = renameInFormula(x, a, `${i}`) }); renamed.forEach(([, b], i) => { x = renameInFormula(x, `${i}`, b) }); return x }
  const text = (s: string, at: string) => { if (s.length > 32767) { notes.add('longText', at); s = s.slice(0, 32767) } let i = strings.get(s); if (i === undefined) strings.set(s, i = strings.size); return i }
  if (tableFormat()) styles.cell = new CellStyleWriter(t) // [feature:tableformat]
  let uses = 0, meta = false
  // [feature:xlsxkeep]
  const extNames = table.keep?.ext?.map(p => p.name) ?? []
  const richStr = (runs: Run[]) => { const key = '\u0000R' + JSON.stringify(runs); let i = strings.get(key); if (i === undefined) strings.set(key, i = strings.size); return i }
  // [/feature:xlsxkeep]
  const named = writeNames(t, values, f => rename(f)), detail = detailOf(values), parts: string[] = []
  for (const x of named.tables) { const ts = t.names?.[x.name]?.ts; if (ts?.n && ts.x) styles.tableStyle(ts.n, ts.x) } // [feature:xlsxkeep]
  const hidden = hiddenRows(t, values), filters: string[] = [], linked: string[][] = [], media = new Media(t), drawings: string[] = [], remarks: CommentXml[] = [], persons = new Persons(), first = Math.max(0, t.sheets.indexOf(shownSheets(t)[0]))
  const charts = new ChartParts(values, t.lang ?? 'de', new Map(t.sheets.map((s, i) => [s.id, names[i]]))) // [feature:tablecharts]
  charts.book = { sheets: t.sheets.map(s => s.name), rename } // [feature:xlsxkeep]
  for (const [n, s] of t.sheets.entries()) {
    // [feature:tablecharts]
    const d = await writeDrawing(s, media, notes, charts)
    // [feature:tablecharts:else]
    // const d = await writeDrawing(s, media, notes)
    // [/feature:tablecharts]
    const c = writeComments(s, persons, n + 1), links: string[] = []
    if (c) {
      remarks[n] = c
      files.push([`xl/comments${n + 1}.xml`, c.notes], [`xl/drawings/vmlDrawing${n + 1}.vml`, c.vml], ...(c.threads ? [[`xl/threadedComments/threadedComment${n + 1}.xml`, c.threads] as [string, string]] : []))
      links.push(`<Relationship Id="rId2" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing${n + 1}.vml"/><Relationship Id="rId3" Type="${REL}/comments" Target="../comments${n + 1}.xml"/>`, c.threads ? `<Relationship Id="rId4" Type="${MS}threadedComment" Target="../threadedComments/threadedComment${n + 1}.xml"/>` : '')
    }
    if (d) links.push(`<Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${drawings.filter(Boolean).length + 1}.xml"/>`)
    linked[n] = links
    if (!d) continue
    const file = `drawing${drawings.filter(Boolean).length + 1}.xml`
    drawings[n] = file
    files.push([`xl/drawings/${file}`, d.xml], [`xl/drawings/_rels/${file}.rels`, d.rels])
  }
  files.push(...media.files)
  files.push(...charts.files) // [feature:tablecharts]
  t.sheets.forEach((s, n) => {
    const rows = new Map<number, { col: number; k: string }[]>(), out: string[] = [], spills = detail?.spill[s.id], over = detail?.over[s.id], formulas = new Map<string, string>(), arrays = new Set<string>()
    // Auch die Zellen eines Überlaufs, die selbst nichts enthalten
    for (const k of new Set([...Object.keys(s.cells), ...over?.keys() ?? []])) { const p = parseKey(k), r = rows.get(p.row); if (r) r.push({ col: p.col, k }); else rows.set(p.row, [{ col: p.col, k }]) }
    const layout = writeLayout(s, values[s.id] ?? new Map(), hidden[s.id] ?? new Set(), t.lang ?? 'de')
    for (const r of layout.rows) if (r >= 0 && r < 1048576 && !rows.has(r)) rows.set(r, [])
    for (const r of levelRows(s)) if (!rows.has(r)) rows.set(r, []) // [feature:xlsxprint]
    // [feature:xlsxkeep]
    for (const r of ownRows(s)) if (!rows.has(r)) rows.set(r, [])
    const bare = new Set((s.own?.pl ?? []).filter(k => !s.cells[k] && !over?.has(k))), rowOf = rowXml(s, x => styles.of(x))
    for (const k of bare) { const p = parseKey(k), r = rows.get(p.row); if (r) r.push({ col: p.col, k }); else rows.set(p.row, [{ col: p.col, k }]) }
    // [/feature:xlsxkeep]
    filters.push(...printNames(s, names[n], n)) // [feature:xlsxprint]
    const tabs = named.tables.filter(x => x.sheet === s.id), inTable = tabs.find(x => x.filter)
    if (layout.filter && !inTable) filters.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${n}" hidden="1">${esc(`'${names[n].replace(/'/g, "''")}'!${layout.filter}`)}</definedName>`)
    for (const [row, list] of [...rows].sort((a, b) => a[0] - b[0])) {
      let head = layout.row(row)
      head = rowOf(row, head) // [feature:xlsxkeep]
      out.push(`<row r="${row + 1}"${head}>`)
      for (const { k, col } of list.sort((a, b) => a.col - b.col)) {
        if (bare.has(k)) { out.push(`<c r="${k}"/>`); continue } // [feature:xlsxkeep]
        // [feature:tablelinks]
        const c: Cell = s.cells[k] ?? {}, st = c.u ? styles.link(c.s) : styles.of(c.s), at = `${s.name}!${k}`, spill = spills?.get(k), env = c.f !== undefined || c.x ? named.target(s, row, col) : null
        // [feature:tablelinks:else]
        // const c: Cell = s.cells[k] ?? {}, st = styles.of(c.s), at = `${s.name}!${k}`, spill = spills?.get(k), env = c.f !== undefined || c.x ? named.target(s, row, col) : null
        // [/feature:tablelinks]
        if (c.s?.dd && c.s.du && c.s.dd !== c.s.du) notes.add('diagonals', at) // [feature:cellformat]
// [feature:xlsxkeep]
        const conv = c.x && c.v !== undefined ? toFile(c.x, extNames) : null, f = c.f !== undefined ? writeFormula(c.f, env!, !!spill) : c.x && c.v !== undefined ? (conv !== null ? writeSource(conv, env!, n => KNOWN.has(n), extNames.length > 0) : writeSource(c.x, env!, n => KNOWN.has(n))) : null
// [feature:xlsxkeep:else]
//         const f = c.f !== undefined ? writeFormula(c.f, env!, !!spill) : c.x && c.v !== undefined ? writeSource(c.x, env!, n => KNOWN.has(n)) : null
// [/feature:xlsxkeep]
        if (f?.array) { meta = true; arrays.add(k) }
        const head = `<c r="${keyOf(row, col)}"${st ? ` s="${st}"` : ''}${f?.array ? ' cm="1"' : ''}`
        let v = c.f === undefined && !over?.has(k) ? plainValue(c) : values[s.id]?.get(k)
        if (c.f !== undefined && f == null) { v = '=' + c.f; notes.add('exportFormula', at, 1, whyNot(c.f, n => findName(t.names, n) !== undefined)) }
        // Ergebniszeile: Excel öffnet die Datei nur, wenn dort Text oder eine Formel steht. Eine feste Zahl wird deshalb zur Formel mit diesem Wert
        const fixed = f == null && v != null && typeof v !== 'string' && !(typeof v === 'number' && !Number.isFinite(v)) && tabs.some(x => x.total(row, col)) ? isError(v) ? v.err === '#CIRC!' ? '0' : v.err : typeof v === 'boolean' ? v ? 'TRUE' : 'FALSE' : String(v) : null
        if (f) formulas.set(k, rename(f.f)); else if (fixed !== null) formulas.set(k, fixed)
        const formula = f == null ? fixed === null ? '' : `<f>${esc(fixed)}</f>` : `<f${f.array ? ` t="array" ref="${keyOf(row, col)}${spill ? ':' + keyOf(spill.r2, spill.c2) : ''}"` : ''}>${esc(rename(f.f))}</f>`
        if (v == null || (typeof v === 'number' && !Number.isFinite(v))) out.push(formula ? `${head}>${formula}</c>` : st ? `${head}/>` : '')
        else if (isError(v)) out.push(v.err === '#CIRC!' ? `${head}>${formula}<v>0</v></c>` : `${head} t="e">${formula}<v>${esc(v.err)}</v></c>`)
        else if (typeof v === 'boolean') out.push(`${head} t="b">${formula}<v>${v ? 1 : 0}</v></c>`)
        else if (typeof v === 'number') out.push(`${head}>${formula}<v>${v}</v></c>`)
        else if (formula) out.push(`${head} t="str">${formula}<v>${esc(v.slice(0, 32767))}</v></c>`)
        else if (c.rt && runsFit(c.rt, v) && v.length <= 32767) { uses++; out.push(`${head} t="s"><v>${richStr(c.rt)}</v></c>`) } // [feature:xlsxkeep]
        else { uses++; out.push(`${head} t="s"><v>${text(v, at)}</v></c>`) }
      }
      out.push('</row>')
    }
    const cols = Object.entries(s.cols ?? {}).map(([k, w]) => [Number(k) + 1, Number(k) + 1, w]).filter(([k, , w]) => k >= 1 && k <= 16384 && w > 0).sort((a, b) => a[0] - b[0]), off = hiddenSet(s.hidden?.col)
    // Ausgeblendete Spalten ohne eigene Breite zusammengefasst, hinter der letzten möglichen Spalte bis zum Ende von Excel
    for (const [a, b] of s.hidden?.col ?? []) for (let i = a, from = -1; i <= b + 1; i++) { const free = i <= b && s.cols?.[i] === undefined; if (free && from < 0) from = i; else if (!free && from >= 0) { cols.push([from + 1, i === MAX_COLS ? 16384 : i, COL_W]); from = -1 } }
    cols.sort((a, b) => a[0] - b[0])
    levelCols(cols as [number, number, number][], s, COL_W) // [feature:xlsxprint]
    const width = (px: number) => Number(Math.min(255, px / 7).toFixed(4))
    // [feature:xlsxkeep]
    const wide = colsXml(s, cols as [number, number, number][], width, i => off.has(i), x => styles.of(x))
    // [feature:xlsxkeep:else]
    // const wide = cols.length ? `<cols>${cols.map(([k, to, w]) => `<col min="${k}" max="${to}" width="${width(w)}"${off.has(k - 1) ? ' hidden="1"' : ''} customWidth="1"/>`).join('')}</cols>` : ''
    // [/feature:xlsxkeep]
    // [feature:tablelinks]
    const hyper = writeLinks(s)
    linked[n].push(...hyper.rels)
    // [/feature:tablelinks]
    const cf = writeConds(s, n, (f, p) => writeRule(f, named.target(s, p.row, p.col), rename), x => styles.dxf(x), notes)
    files.push([`xl/worksheets/sheet${n + 1}.xml`, `${HEAD}<worksheet xmlns="${MAIN}"${linked[n].length || tabs.length ? ` xmlns:r="${REL}"` : ''}>${layout.pr}<sheetViews><sheetView${n === first ? ' tabSelected="1"' : ''} workbookViewId="0"${layout.pane ? `>${layout.pane}</sheetView>` : '/>'}</sheetViews><sheetFormatPr defaultColWidth="${width(COL_W)}" defaultRowHeight="15"${layout.rest}/>${
      // [feature:tablelinks]
      wide}<sheetData>${out.join('')}</sheetData>${inTable ? '' : layout.autoFilter}${layout.after}${cf.main}${writeChecks(s, (f, p) => writeRule(f, named.target(s, p.row, p.col), rename), notes)}${hyper.xml}${drawings[n] ? '<drawing r:id="rId1"/>' : ''}${remarks[n] ? '<legacyDrawing r:id="rId2"/>' : ''}${tabs.length ? `<tableParts count="${tabs.length}">${tabs.map((_, i) => `<tablePart r:id="rIdT${i + 1}"/>`).join('')}</tableParts>` : ''}${cf.ext}</worksheet>`])
      // [feature:tablelinks:else]
      // wide}<sheetData>${out.join('')}</sheetData>${inTable ? '' : layout.autoFilter}${layout.after}${cf.main}${writeChecks(s, (f, p) => writeRule(f, named.target(s, p.row, p.col), rename), notes)}${drawings[n] ? '<drawing r:id="rId1"/>' : ''}${remarks[n] ? '<legacyDrawing r:id="rId2"/>' : ''}${tabs.length ? `<tableParts count="${tabs.length}">${tabs.map((_, i) => `<tablePart r:id="rIdT${i + 1}"/>`).join('')}</tableParts>` : ''}${cf.ext}</worksheet>`])
      // [/feature:tablelinks]
    // [feature:xlsxprint]
    { const f = files[files.length - 1]; f[1] = printSheet(f[1] as string, s) }
    // [/feature:xlsxprint]
    { const f = files[files.length - 1]; f[1] = ownSheet(f[1] as string, s) } // [feature:xlsxkeep]
    linked[n].push(...tabs.map((x, i) => { parts.push(HEAD + x.xml(layout.autoFilter, k => formulas.get(k), k => arrays.has(k) ? undefined : formulas.get(k))); return `<Relationship Id="rIdT${i + 1}" Type="${REL}/table" Target="../tables/table${parts.length}.xml"/>` }))
    if (linked[n].length) files.push([`xl/worksheets/_rels/sheet${n + 1}.xml.rels`, `${HEAD}<Relationships xmlns="${PACK}relationships">${linked[n].join('')}</Relationships>`])
  })
  parts.forEach((x, i) => files.push([`xl/tables/table${i + 1}.xml`, x]))
  if (meta) files.push(['xl/metadata.xml', HEAD + META])
  // [feature:xlsxkeep]
  const extParts = table.keep?.ext ?? []
  extParts.forEach((p, i) => { files.push([`xl/externalLinks/externalLink${i + 1}.xml`, p.xml]); if (p.rels) files.push([`xl/externalLinks/_rels/externalLink${i + 1}.xml.rels`, p.rels]) })
  // [/feature:xlsxkeep]
  const definedNames = [...filters, ...named.defined]
  // [feature:xlsxkeep]
  const seen = new Set(definedNames.map(d => (/ name="([^"]*)"/.exec(d)?.[1] ?? '').toLowerCase() + '!' + (/ localSheetId="(\d+)"/.exec(d)?.[1] ?? ''))), nm = table.keep?.nm ?? [], odd = new Set(nm.map(x => x.n.toLowerCase()))
  for (const x of nm) {
    const at = x.s === undefined ? -1 : t.sheets.findIndex(s => s.id === x.s), key = `${escAttr(x.n).toLowerCase()}!${at < 0 ? '' : at}`
    // Mit dem Blatt verschwinden seine Namen, wie in Excel
    if (x.s !== undefined && at < 0 || seen.has(key)) continue
    const env = named.target(t.sheets[at] ?? null as never, 0, 0), f = writeSource(x.f, { ...env, name: s => env.name(s) ?? (odd.has(s.toLowerCase()) ? { key: s, many: false } : null) }, n => KNOWN.has(n), extNames.length > 0)
    if (!f) { notes.add('names'); continue }
    seen.add(key)
    definedNames.push(`<definedName name="${escAttr(x.n)}"${x.c ? ` comment="${escAttr(x.c)}"` : ''}${at < 0 ? '' : ` localSheetId="${at}"`}${x.h ? ' hidden="1"' : ''}>${esc(rename(f.f))}</definedName>`)
  }
  const doc = docFiles(table.keep?.doc)
  // [/feature:xlsxkeep]
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.', rels = t.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join(''), k = t.sheets.length
  const people = persons.xml()
  let calc = ''
  calc = calcXml(table.keep?.cp) // [feature:xlsxkeep]
  if (people) files.push(['xl/persons/person.xml', people])
  files.unshift(
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PACK}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${
      ['png', 'jpeg', 'gif'].filter(x => media.files.some(([n]) => n.endsWith('.' + x))).map(x => `<Default Extension="${x}" ContentType="image/${x}"/>`).join('')}<Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/>${
      t.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}worksheet+xml"/>`).join('')}${remarks.some(Boolean) ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : ''}${remarks.flatMap((c, i) => [`<Override PartName="/xl/comments${i + 1}.xml" ContentType="${type}comments+xml"/>`, c.threads ? `<Override PartName="/xl/threadedComments/threadedComment${i + 1}.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"/>` : '']).join('')}${people ? '<Override PartName="/xl/persons/person.xml" ContentType="application/vnd.ms-excel.person+xml"/>' : ''}${drawings.filter(Boolean).map(x => `<Override PartName="/xl/drawings/${x}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${type}styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${type}sharedStrings+xml"/>${parts.map((_, i) => `<Override PartName="/xl/tables/table${i + 1}.xml" ContentType="${type}table+xml"/>`).join('')}${meta ? `<Override PartName="/xl/metadata.xml" ContentType="${type}sheetMetadata+xml"/>` : ''}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PACK}relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    // fullCalcOnLoad: Excel rechnet beim Öffnen selbst nach
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView${first ? ` firstSheet="${first}" activeTab="${first}"` : ''}/></bookViews><sheets>${names.map((x, i) => `<sheet name="${escAttr(x)}" sheetId="${i + 1}"${t.sheets[i].state ? ` state="${t.sheets[i].state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${definedNames.length ? `<definedNames>${definedNames.join('')}</definedNames>` : ''}<calcPr calcId="191029"${calc} fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PACK}relationships">${rels}<Relationship Id="rId${k + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${k + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>${people ? `<Relationship Id="rId${k + 3}" Type="${MS}person" Target="persons/person.xml"/>` : ''}${meta ? `<Relationship Id="rId${k + 4}" Type="${REL}/sheetMetadata" Target="metadata.xml"/>` : ''}</Relationships>`],
    ['xl/styles.xml', styles.xml()],
// [feature:xlsxkeep]
    ['xl/sharedStrings.xml', `${HEAD}<sst xmlns="${MAIN}" count="${uses}" uniqueCount="${strings.size}">${[...strings.keys()].map(s => s.startsWith('\u0000R') ? `<si>${runsXml(JSON.parse(s.slice(2)))}</si>` : `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`],
// [feature:xlsxkeep:else]
//     ['xl/sharedStrings.xml', `${HEAD}<sst xmlns="${MAIN}" count="${uses}" uniqueCount="${strings.size}">${[...strings.keys()].map(s => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`],
// [/feature:xlsxkeep]
  )
  // [feature:tableformat]
  // Tabellen- und Zellvorlagen nennen Farben des Designs
  if (tableFormat() && (table.keep?.th || styles.cell?.themed || named.tables.some(x => BUILTIN_STYLE.test(t.names![x.name].ts?.n ?? '')))) {
    const patch = (name: string, end: string, more: string) => { const f = files.find(x => x[0] === name)!; f[1] = (f[1] as string).replace(end, () => more + end) }
    files.push(['xl/theme/theme1.xml', themeXml(table.keep?.th ?? THEME)])
    patch('[Content_Types].xml', '</Types>', '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>')
    patch('xl/_rels/workbook.xml.rels', '</Relationships>', `<Relationship Id="rIdTheme" Type="${REL}/theme" Target="theme/theme1.xml"/>`)
  }
  // [/feature:tableformat]
  // [feature:tablecharts]
  if (charts.files.length) { const f = files.find(x => x[0] === '[Content_Types].xml')!; f[1] = (f[1] as string).replace('</Types>', () => charts.files.map(([n]) => `<Override PartName="/${n}" ContentType="${CHART_TYPE}"/>`).join('') + '</Types>') }
  // [/feature:tablecharts]
  // [feature:xlsxkeep]
  if (doc.files.length) {
    files.push(...doc.files)
    for (const [name, end, more] of [['[Content_Types].xml', '</Types>', doc.types], ['_rels/.rels', '</Relationships>', doc.rels]]) { const f = files.find(x => x[0] === name)!; f[1] = (f[1] as string).replace(end, () => more + end) }
  }
  if (extParts.length) {
    const patch = (name: string, from: string, add: string) => { const f = files.find(x => x[0] === name); if (f && typeof f[1] === 'string') f[1] = f[1].replace(from, () => add + from) }
    patch('[Content_Types].xml', '</Types>', extParts.map((_, i) => `<Override PartName="/xl/externalLinks/externalLink${i + 1}.xml" ContentType="${type}externalLink+xml"/>`).join(''))
    patch('xl/_rels/workbook.xml.rels', '</Relationships>', extParts.map((_, i) => `<Relationship Id="rIdX${i + 1}" Type="${REL}/externalLink" Target="externalLinks/externalLink${i + 1}.xml"/>`).join(''))
    patch('xl/workbook.xml', definedNames.length ? '<definedNames>' : '<calcPr', `<externalReferences>${extParts.map((_, i) => `<externalReference r:id="rIdX${i + 1}"/>`).join('')}</externalReferences>`)
  }
  // [/feature:xlsxkeep]
  return { data: await makeZip(files), notes: notes.list() }
}
