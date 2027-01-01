// [feature:officeprint]
// Tabellen drucken: aus den Blättern, den Werten und der Einrichtung entstehen Seiten als HTML (Vorschau und Druck nutzen dasselbe).
// Jede Seite hat feste Maße; die Zellen liegen darauf an festen Stellen und werden gemeinsam verkleinert.
import { hiddenSet } from './hide.ts'
import { type Box, keyOf, parseKey, isError, colName, type Value } from './formula.ts'
import { mergesOf } from './merge.ts'
import { type Area, type Print } from './outline.ts'
import { type Band3, bandsFor, type HeadFoot, HEAD_H, HEAD_W, PAPERS, pageSize, planSheet, type SheetPlan, type Setup, type PagePlan } from './printPlan.ts'
import type { Pic } from './images.ts'
import { type Cell, decoration, formatColor, MAX_COLS, MAX_ROWS, type Sheet, show, sideOf, type Style, type Table, wraps } from './table.ts'
// [feature:cellformat]
import { diagonalSvg, fontShare, lineCss, stretch, vpShift } from './cellLook.ts'
import { type Line, struck } from './table.ts'
// [/feature:cellformat]
import type { CondLook, CondView } from './conds.ts'
import { edgeCss, type TableView, withTable } from './tableLook.ts' // [feature:tableformat]

const COL_W = 96, ROW_H = 24, SIZE = 10
const FONT = '"Segoe UI", "Segoe UI Web (West European)", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", sans-serif'
const SERIF = new Set(['Cambria', 'Georgia', 'Times New Roman']), MONO = new Set(['Courier New'])
const family = (st?: Style) => st?.ff ? `'${st.ff.replace(/["'\\]/g, '')}', ${SERIF.has(st.ff) ? 'serif' : MONO.has(st.ff) ? 'monospace' : 'sans-serif'}` : FONT.replace(/"/g, "'")
const px = (st?: Style) => (st?.fs ?? SIZE) * 4 / 3
// [feature:cellformat]
const glyphs = (st?: Style) => px(st) * fontShare(st)
// [feature:cellformat:else]
// const glyphs = px
// [/feature:cellformat]
const lineH = (st?: Style) => Math.round(px(st) * 1.35)
const INDENT = 12
const esc = (s: string) => s.replace(/[&<>"]/g, c => c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;')

/** Breite eines Texts in Pixeln bei 100 % */
export type Measure = (text: string, st?: Style) => number
let ruler: CanvasRenderingContext2D | null | undefined
/** Mit dem Browser messen, ohne ihn (Tests) schätzen */
export const measureText: Measure = (text, st) => {
  if (ruler === undefined) { try { ruler = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d') } catch { ruler = null } }
  if (!ruler) return text.length * glyphs(st) * 0.55
  ruler.font = `${st?.i ? 'italic ' : ''}${st?.b ? '700 ' : ''}${glyphs(st)}px ${family(st)}`
  return ruler.measureText(text).width
}
/** Zeilen, in die ein Text bei der Breite umbricht */
export function wrapLines(text: string, width: number, st: Style | undefined, measure: Measure): string[] {
  const out: string[] = []
  for (const part of text.split('\n')) {
    let line = ''
    for (const word of part.split(/(?<= )/)) {
      if (line && measure((line + word).trimEnd(), st) > width) { out.push(line); line = '' }
      line += word
    }
    out.push(line)
  }
  return out
}

export interface SheetJob {
  sheet: Sheet; vals: Map<string, Value>
  /** Zeilen, die ein Filter ausblendet */
  off?: ReadonlySet<number>
  /** Auswahl: nur dieser Bereich (ohne Druckbereich, Titel und Umbrüche) */
  box?: Box | null
  setup: Setup
  cond?: CondView | null
  // [feature:tableformat]
  /** Aussehen der Tabellen auf dem Blatt (tableView) */
  tab?: TableView | null
  // [/feature:tableformat]
}
/** draw: SVG eines gezeichneten Objekts (Diagramm, SmartArt) in der Größe w × h; null: nicht druckbar */
/** glyph: SVG eines Symbols der bedingten Formatierung */
export interface Job { glyph?: (set: string, i: number) => string }
export interface Job { table: Table; sheets: SheetJob[]; file: string; now: Date; lang: 'de' | 'en'; measure?: Measure; draw?: (p: Pic, j: SheetJob) => string | null }
export interface Built { pages: string[]; css: string; count: number; /** Papier je Seite in Pixeln */ sizes: { w: number; h: number }[] }

const isEmpty = (c: Cell | undefined, v: Value | undefined) => (v == null || v === '') && !c?.s?.bg && !c?.s?.bt && !c?.s?.br && !c?.s?.bb && !c?.s?.bl
  && !c?.s?.dd && !c?.s?.du // [feature:cellformat]
/** Der benutzte Bereich: Werte, Füllungen und Rahmen, Verbundene und Bilder in ihrer ganzen Größe */
export function usedArea(j: SheetJob, measure: Measure = measureText): Area | null {
  let r = -1, c = -1
  const see = (row: number, col: number) => { if (row > r) r = row; if (col > c) c = col }
  for (const [k, cell] of Object.entries(j.sheet.cells)) if (!isEmpty(cell, j.vals.get(k))) { const p = parseKey(k); see(p.row, p.col) }
  for (const k of j.vals.keys()) if (!isEmpty(j.sheet.cells[k], j.vals.get(k))) { const p = parseKey(k); see(p.row, p.col) }
  for (const m of mergesOf(j.sheet).list) if (!isEmpty(j.sheet.cells[keyOf(m.r1, m.c1)], j.vals.get(keyOf(m.r1, m.c1)))) see(m.r2, m.c2)
  const pics = Object.values(j.sheet.images ?? {}), z = pics.length ? sizesOf(j, measure) : null
  if (z) for (const p of pics) {
    see(p.r, p.c)
    if (z.rowH(p.r) && z.colW(p.c)) see(reach(z.rowH, p.r, p.y + p.h, MAX_ROWS), reach(z.colW, p.c, p.x + p.w, MAX_COLS))
  }
  for (const x of j.tab?.tables ?? []) if (x.n.ts?.n) see(x.box.r2, x.box.c2) // [feature:tableformat]
  return r < 0 || c < 0 ? null : [0, 0, r, c]
}

/** Die letzte Zeile oder Spalte, die ein Objekt berührt, das in from beginnt und dort bis len reicht */
function reach(size: (i: number) => number, from: number, len: number, max: number): number {
  let i = from
  for (let left = len - size(i); left > 0 && i < max - 1; left -= size(i)) i++
  return i
}
/** Abstand einer Zeile oder Spalte vom Anfang des Blatts */
function startsOf(size: (i: number) => number): (i: number) => number {
  const at = [0]
  return i => { for (let n = at.length; n <= i; n++) at.push(at[n - 1] + size(n - 1)); return at[i] }
}

/** Ein Druckbereich aus ganzen Spalten oder Zeilen reicht so weit wie der Inhalt */
const filled = ([r1, c1, r2, c2]: Area, used: Area | null): Area => [r1, c1, r2 === MAX_ROWS - 1 ? Math.max(r1, used?.[2] ?? 0) : r2, c2 === MAX_COLS - 1 ? Math.max(c1, used?.[3] ?? 0) : c2]

/** Höhe und Breite je Zeile und Spalte; Zeilen ohne feste Höhe passen sich dem Inhalt an (größere Schrift, Umbruch) */
export function sizesOf(j: SheetJob, measure: Measure) {
  const s = j.sheet, offR = hiddenSet(s.hidden?.row), offC = hiddenSet(s.hidden?.col), merges = mergesOf(s)
  const colW = (c: number) => offC.has(c) ? 0 : s.cols?.[c] ?? COL_W
  const byRow = new Map<number, number[]>()
  for (const k of new Set([...Object.keys(s.cells), ...j.vals.keys()])) { const p = parseKey(k); let l = byRow.get(p.row); if (!l) byRow.set(p.row, l = []); l.push(p.col) }
  const rows = new Map<number, number>()
  const rowH = (r: number): number => {
    if (offR.has(r) || j.off?.has(r)) return 0
    const own = s.rows?.[r]
    if (own) return own
    let h = ROW_H, m = rows.get(r)
    if (m !== undefined) return m
    for (const c of byRow.get(r) ?? []) {
      const k = keyOf(r, c), cell = s.cells[k], v = j.vals.get(k), st = cell?.s
      if (v == null || v === '' || merges.at(r, c) || colW(c) === 0) continue
      const lh = lineH(st), one = Math.max(ROW_H, lh + 6)
      h = Math.max(h, one)
      if (wraps(st) && typeof v === 'string') h = Math.max(h, wrapLines(v, colW(c) - 7 - (st?.ind ?? 0) * INDENT, st, measure).length * lh + 6)
      else if (typeof v === 'string' && v.includes('\n') && st?.wrap) h = Math.max(h, v.split('\n').length * lh + 6)
    }
    rows.set(r, h)
    return h
  }
  return { rowH, colW, byRow, offR, offC, merges }
}

const fillOf = (c: CondLook | null | undefined, st: Style | undefined): Style | undefined => c?.s ? { ...st, ...c.s } as Style : st

/** Die Seiten eines Blatts: Plan und Einteilung der Zeilen und Spalten */
export function planOf(j: SheetJob, measure: Measure): { plan: SheetPlan; area: Area[]; top: (r: number) => number; left: (c: number) => number } & ReturnType<typeof sizesOf> {
  const z = sizesOf(j, measure), p: Print | undefined = j.box ? undefined : j.sheet.print
  const area: Area[] = j.box ? [[j.box.r1, j.box.c1, j.box.r2, j.box.c2]] : p?.area?.length ? p.area.map(a => filled(a, usedArea(j, measure))) : (a => a ? [a] : [])(usedArea(j, measure))
  const plan = area.length ? planSheet({ area, rowSize: z.rowH, colSize: z.colW, rows: p?.rows, cols: p?.cols, rowBreaks: p?.rowBreaks, colBreaks: p?.colBreaks }, j.setup) : { scale: 1, pages: [] }
  return { plan, area, top: startsOf(z.rowH), left: startsOf(z.colW), ...z }
}

const pageClass = (s: Setup) => `p-${s.paper}-${s.land ? 'l' : 'h'}`
const sizeCss = (s: Setup) => { const [w, h] = PAPERS[s.paper]; return `${s.land ? h : w}mm ${s.land ? w : h}mm` }
const mm = (v: number) => `${Math.round(v * 100) / 100}mm`
const bandHtml = (b: Band3, side: 'head' | 'foot', s: Setup) => {
  if (!b.l && !b.c && !b.r) return ''
  const m = s.margins, y = side === 'head' ? `top:${mm(s.header)}` : `bottom:${mm(s.footer)}`
  return `<div class="hf" style="${y};left:${mm(m[3])};right:${mm(m[1])}"><span>${esc(b.l)}</span><span style="text-align:center">${esc(b.c)}</span><span style="text-align:right">${esc(b.r)}</span></div>`
}

/** Eine Seite als HTML */
function pageHtml(j: SheetJob, z: ReturnType<typeof planOf>, pg: PagePlan, scale: number, head: Band3, foot: Band3, measure: Measure, table: Table, draw: Job['draw'], glyph: Job['glyph']): string {
  const s = j.setup, size = pageSize(s), hw = s.heads ? HEAD_W : 0, hh = s.heads ? HEAD_H : 0
  const { rowH, colW, byRow, merges } = z
  const rowsSeg: [number, number][] = [...(pg.titleRows ? [pg.titleRows] : []), pg.r], colsSeg: [number, number][] = [...(pg.titleCols ? [pg.titleCols] : []), pg.c]
  // Lage der sichtbaren Zeilen und Spalten
  const xs = new Map<number, number>(), ys = new Map<number, number>(), colList: number[] = [], rowList: number[] = []
  let X = hw, Y = hh
  for (const [a, b] of colsSeg) for (let c = a; c <= b; c++) { const w = colW(c); if (w > 0) { xs.set(c, X); X += w; colList.push(c) } }
  for (const [a, b] of rowsSeg) for (let r = a; r <= b; r++) { const h = rowH(r); if (h > 0) { ys.set(r, Y); Y += h; rowList.push(r) } }
  const W = X, H = Y
  const out: string[] = []
  const onPage = (r: number, c: number) => ys.has(r) && xs.has(c)
  // Gitternetz
  if (s.grid && colList.length && rowList.length) {
    let d = ''
    for (const r of rowList) d += `M${hw} ${ys.get(r)! + rowH(r) - 0.5}H${W}`
    d += `M${hw} ${hh + 0.5}H${W}`
    for (const c of colList) d += `M${xs.get(c)! + colW(c) - 0.5} ${hh}V${H}`
    d += `M${hw + 0.5} ${hh}V${H}`
    out.push(`<svg class="gl" width="${W}" height="${H}"><path d="${d}" stroke="#bdbdbd" stroke-width="1" fill="none"/></svg>`)
  }
  // Zellen
  const drawn = new Set<string>()
  const cellBox = (r: number, c: number): { x: number; y: number; w: number; h: number; m: Box | null } | null => {
    const m = merges.at(r, c)
    if (!m) return onPage(r, c) ? { x: xs.get(c)!, y: ys.get(r)!, w: colW(c), h: rowH(r), m: null } : null
    // Verbund: die sichtbaren Teile dieser Seite
    const cs = colList.filter(x => x >= m.c1 && x <= m.c2), rs = rowList.filter(x => x >= m.r1 && x <= m.r2)
    if (!cs.length || !rs.length) return null
    const last = (l: number[], n: Map<number, number>, f: (i: number) => number) => n.get(l[l.length - 1])! + f(l[l.length - 1])
    return { x: xs.get(cs[0])!, y: ys.get(rs[0])!, w: last(cs, xs, colW) - xs.get(cs[0])!, h: last(rs, ys, rowH) - ys.get(rs[0])!, m }
  }
  const empty = (r: number, c: number) => { const k = keyOf(r, c); const v = j.vals.get(k); return (v == null || v === '') && !merges.at(r, c) }
  const fills: string[] = [], texts: string[] = []
  const entries: [number, number][] = []
  const conds = !!j.cond
  for (const r of rowList) {
    // [feature:tableformat]
    // Eine Tabelle zeichnet auch Zellen, in denen nichts steht
    const inTab = !conds && j.tab?.tables.some(x => x.n.ts?.n && r >= x.box.r1 && r <= x.box.r2) ? j.tab : null, own = inTab ? new Set(byRow.get(r)) : null
    const cs = conds ? colList : own ? colList.filter(c => own.has(c) || inTab!.tableAt(r, c)) : (byRow.get(r) ?? []).filter(c => xs.has(c)).sort((a, b) => a - b)
    // [feature:tableformat:else]
    // const cs = conds ? colList : (byRow.get(r) ?? []).filter(c => xs.has(c)).sort((a, b) => a - b)
    // [/feature:tableformat]
    for (const c of cs) entries.push([r, c])
  }
  // Verbunde, die vor der Seite beginnen, mitzeichnen
  for (const m of merges.list) if (!xs.has(m.c1) || !ys.has(m.r1)) { const r = rowList.find(x => x >= m.r1 && x <= m.r2), c = colList.find(x => x >= m.c1 && x <= m.c2); if (r !== undefined && c !== undefined) entries.push([r, c]) }
  for (const [r, c] of entries) {
    const m = merges.at(r, c), or = m ? m.r1 : r, oc = m ? m.c1 : c
    const key = keyOf(or, oc)
    if (drawn.has(key)) continue
    if (m && (m.r1 !== r || m.c1 !== c) && xs.has(m.c1) && ys.has(m.r1)) continue // wird von der ersten Zelle gezeichnet
    drawn.add(key)
    const b = cellBox(or, oc) ?? cellBox(r, c)
    if (!b) continue
    // [feature:tableformat]
    const cell = j.sheet.cells[key], v = j.vals.get(key), look = j.cond?.at(or, oc) ?? null, tab = j.tab?.at(or, oc), st = fillOf(look, withTable(tab, cell?.s))
    // [feature:tableformat:else]
    // const cell = j.sheet.cells[key], v = j.vals.get(key), look = j.cond?.at(or, oc) ?? null, st = fillOf(look, cell?.s)
    // [/feature:tableformat]
    const boxCss = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`
    if (st?.bg) fills.push(`<div class="c" style="${boxCss};background:${st.bg}"></div>`)
    // [feature:cellformat]
    const line = (side: 'top' | 'right' | 'bottom' | 'left', n: Line | undefined, color: string | undefined) => n ? `border-${side}:${lineCss(n, color)};` : ''
    const sides = [line('top', st?.bt, st?.btc), line('right', st?.br, st?.brc), line('bottom', st?.bb, st?.bbc), line('left', st?.bl, st?.blc)], cross = diagonalSvg(st)
    if (cross) fills.push(`<div class="c" style="${boxCss}">${cross}</div>`)
    // [feature:cellformat:else]
    // const line = (side: 'top' | 'right' | 'bottom' | 'left', n: 1 | 2 | undefined) => n ? `border-${side}:${n}px solid #1b1b1b;` : ''
    // const sides = [line('top', st?.bt), line('right', st?.br), line('bottom', st?.bb), line('left', st?.bl)]
    // [/feature:cellformat]
    // [feature:tableformat]
    // Eigene Linien der Zelle gehen denen der Tabelle vor
    const edge = tab?.e
    if (edge) (['top', 'right', 'bottom', 'left'] as const).forEach((side, i) => { const e = [edge.t, edge.r, edge.b, edge.l][i]; if (!sides[i] && e) sides[i] = `border-${side}:${edgeCss(e)};` })
    // [/feature:tableformat]
    const border = sides.join('')
    if (border) fills.push(`<div class="c" style="${boxCss};${border}"></div>`)
    if (look?.bar && v != null && typeof v === 'number') {
      const { from, to, c: col, solid } = look.bar
      fills.push(`<div class="c" style="left:${b.x + b.w * Math.min(from, to)}px;top:${b.y + 2}px;width:${Math.abs(to - from) * b.w}px;height:${Math.max(1, b.h - 5)}px;background:${solid ? col : `linear-gradient(90deg,${col},#fff)`};opacity:.8"></div>`)
    }
    // Das Symbol steht links in der Zelle, ohne den Wert an dessen Stelle
    const mark = look?.icon && glyph ? Math.round(Math.max(8, Math.min(14, b.h - 6))) : 0
    if (mark) {
      const side = look!.bare ? sideOf(st, v ?? '') : 'left', x = side === 'center' ? (b.w - mark) / 2 : side === 'right' ? b.w - mark - 4 : 3, y = st?.va === 'top' ? 2 : st?.va === 'middle' ? (b.h - 1 - mark) / 2 : b.h - mark - 4
      texts.push(`<div class="c" style="left:${b.x + x}px;top:${b.y + Math.max(1, y)}px;width:${mark}px;height:${mark}px">${glyph!(look!.icon!.set, look!.icon!.i)}</div>`)
    }
    if (v == null || v === '' || look?.bare) continue
    let text = show(v, st?.nf, table.lang ?? 'de'), width = b.w
    const al = sideOf(st, v)
    const ind = (st?.ind ?? 0) * INDENT
    if (!wraps(st)) text = text.split('\n')[0]
    if (typeof v === 'number' && measure(text, st) > b.w - 5 - ind - mark) text = '#'.repeat(Math.max(1, Math.floor((b.w - 6) / Math.max(1, measure('#', st)))))
    // Langer Text reicht in leere Nachbarzellen
    if (typeof v === 'string' && !wraps(st) && !st?.fit && !m && al === 'left') {
      let need = measure(text, st) + 8 + ind
      const at = colList.indexOf(oc)
      for (let n = at + 1; width < need && n < colList.length && empty(or, colList[n]); n++) width += colW(colList[n])
    }
    const va = st?.va === 'top' ? 'flex-start' : st?.va === 'middle' ? 'center' : 'flex-end'
    const jc = al === 'left' ? 'flex-start' : al === 'right' ? 'flex-end' : 'center'
    const color = isError(v) ? '#C4314B' : formatColor(v, st?.nf) ?? st?.c ?? (cell?.u ? '#0563C1' : '#1b1b1b')
    let deco = decoration(st, !!cell?.u)?.trim() ?? ''
    // [feature:cellformat]
    // Blocksatz und verteilter Text: jede Zeile für sich, damit nur die richtigen gestreckt werden
    let lines = typeof v === 'string' && (st?.al === 'justify' || st?.al === 'dist') ? text.split('\n').flatMap(p => wrapLines(p, b.w - 7 - ind, st, measure).map((x, i, l) => `<div${stretch(st, x, i === l.length - 1) ? ' style="white-space:nowrap;text-align:justify;text-align-last:justify"' : ''}>${esc(x.trimEnd()) || '&nbsp;'}</div>`)).join('') : null
    const drop = vpShift(st) * px(st), inner = `<span style="${lines === null ? 'max-width:100%' : 'width:100%'}${drop ? `;position:relative;top:${Math.round(drop * 10) / 10}px` : ''}${struck(st, !!cell?.u) ? ';text-decoration:line-through' : ''}">${lines ?? esc(text)}</span>`
    // [feature:cellformat:else]
    // const inner = `<span style="max-width:100%">${esc(text)}</span>`
    // [/feature:cellformat]
    const rot = st?.rot && st.rot !== 255 ? `transform:rotate(${-st.rot}deg);` : ''
    texts.push(`<div class="t" style="left:${b.x}px;top:${b.y}px;width:${width}px;height:${b.h}px;align-items:${va};justify-content:${jc};font:${st?.i ? 'italic ' : ''}${st?.b ? '700 ' : ''}${glyphs(st)}px/${lineH(st)}px ${family(st)};color:${color};${deco ? `text-decoration:${deco};` : ''}padding:0 ${al === 'right' ? 4 + ind : 4}px 1px ${(al === 'left' ? 3 + ind : 3) + mark}px;text-align:${al};white-space:${wraps(st) ? 'pre-wrap' : 'pre'};${wraps(st) ? 'overflow-wrap:anywhere;' : ''}${rot}">${inner}</div>`)
  }
  // Bilder
  const pics: string[] = []
  /** Ein Objekt über den Seitenrand hinaus steht auf jeder Seite, die es berührt, mit seinem Teil */
  const put = (p: Pic, html: string, cut = true) => {
    const x = z.left(p.c) + p.x, y = z.top(p.r) + p.y
    for (const [r1, r2] of rowsSeg) for (const [c1, c2] of colsSeg) {
      const x0 = z.left(c1), y0 = z.top(r1), w = z.left(c2 + 1) - x0, h = z.top(r2 + 1) - y0
      if (x >= x0 + w || y >= y0 + h || x + p.w <= x0 || y + p.h <= y0) continue
      const c = colList.find(n => n >= c1 && n <= c2), r = rowList.find(n => n >= r1 && n <= r2)
      if (c === undefined || r === undefined) continue
      const ox = xs.get(c)!, oy = ys.get(r)!, whole = x >= x0 && y >= y0 && x + p.w <= x0 + w && y + p.h <= y0 + h
      const own = (l: number, t: number) => `<div class="c" style="left:${l}px;top:${t}px;width:${p.w}px;height:${p.h}px${cut ? ';overflow:hidden' : ''}">${html}</div>`
      pics.push(whole ? own(ox + x - x0, oy + y - y0) : `<div class="c" style="left:${ox}px;top:${oy}px;width:${w}px;height:${h}px;overflow:hidden">${own(x - x0, y - y0)}</div>`)
    }
  }
  for (const p of Object.values(j.sheet.images ?? {})) {
    if (!rowH(p.r) || !colW(p.c)) continue
    if (!p.f) { const svg = draw?.(p, j); if (svg) put(p, svg); continue }
    const f = table.files?.[p.f]
    if (!f) continue
    const [l, t0, r_, b_] = p.crop ?? [0, 0, 0, 0], iw = p.w / (1 - l - r_), ih = p.h / (1 - t0 - b_)
    put(p, `<img alt="${esc(p.alt ?? '')}" src="data:${esc(f.mime)};base64,${f.data}" style="position:absolute;left:${-l * iw}px;top:${-t0 * ih}px;width:${iw}px;height:${ih}px">`)
  }
  // Köpfe der Zeilen und Spalten
  const heads: string[] = []
  if (s.heads) {
    for (const c of colList) heads.push(`<div class="h" style="left:${xs.get(c)}px;top:0;width:${colW(c)}px;height:${HEAD_H}px">${colName(c)}</div>`)
    for (const r of rowList) heads.push(`<div class="h" style="left:0;top:${ys.get(r)}px;width:${HEAD_W}px;height:${rowH(r)}px">${r + 1}</div>`)
  }
  const bw = W * scale, bh = H * scale
  const ox = s.centerH ? Math.max(0, (size.textW - bw) / 2) : 0, oy = s.centerV ? Math.max(0, (size.textH - bh) / 2) : 0
  const body = `<div class="body" style="left:${mm(s.margins[3])};top:${mm(s.margins[0])};width:${size.textW}px;height:${size.textH}px"><div class="sheet" style="left:${ox}px;top:${oy}px;width:${W}px;height:${H}px;transform:scale(${scale})">${out.join('')}${fills.join('')}${texts.join('')}${pics.join('')}${heads.join('')}</div></div>`
  return `<section class="pg ${pageClass(s)}">${body}${bandHtml(head, 'head', s)}${bandHtml(foot, 'foot', s)}</section>`
}

// contain: Der Browser verteilt beim Drucken sonst das noch nicht verkleinerte Blatt. Ist es breiter als das Papier, druckt er alle Seiten kleiner; ist es höher, fehlen die Zeilen dahinter.
const CSS = `*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
.pg{position:relative;overflow:hidden;background:#fff;color:#1b1b1b;font-family:${FONT};break-after:page;page-break-after:always}
.pg:last-child{break-after:auto;page-break-after:auto}
.body{position:absolute;overflow:hidden;contain:strict}
.sheet{position:absolute;transform-origin:0 0}
.c{position:absolute}.gl{position:absolute;left:0;top:0}
.t{position:absolute;display:flex;overflow:hidden;font-variant-numeric:tabular-nums}
.t>span{display:block}
.h{position:absolute;display:flex;align-items:center;justify-content:center;background:#efefef;border:1px solid #c8c8c8;font:12px ${FONT};color:#444}
.hf{position:absolute;display:grid;grid-template-columns:1fr 1fr 1fr;font:10pt Arial,sans-serif;color:#444;white-space:pre}
img{max-width:none}`

/** Alle Seiten des Auftrags: Tabellen in der Reihenfolge der Blätter, durchgehend nummeriert */
export function buildPages(job: Job): Built {
  const measure = job.measure ?? measureText
  const planned = job.sheets.map(j => ({ j, z: planOf(j, measure) }))
  const total = planned.reduce((n, x) => n + x.z.plan.pages.length, 0)
  const pages: string[] = [], sizes: { w: number; h: number }[] = [], kinds = new Map<string, Setup>()
  let n = 0
  const first = planned.find(x => x.z.plan.pages.length)?.j.setup.first ?? 1
  for (const { j, z } of planned) {
    z.plan.pages.forEach((pg, i) => {
      n++
      const hf: HeadFoot = j.setup.hf
      const { head, foot } = bandsFor(hf, n, { pages: total + first - 1, file: job.file, sheet: j.sheet.name, now: job.now, lang: job.lang }, first, i === 0)
      pages.push(pageHtml(j, z, pg, z.plan.scale, head, foot, measure, job.table, job.draw, job.glyph))
      const ps = pageSize(j.setup); sizes.push({ w: ps.w, h: ps.h })
      kinds.set(pageClass(j.setup), j.setup)
    })
  }
  const css = CSS + [...kinds].map(([k, s]) => { const p = pageSize(s); return `@page ${k}{size:${sizeCss(s)};margin:0}.${k}{page:${k};width:${p.w}px;height:${p.h}px}` }).join('')
  return { pages, css, count: pages.length, sizes,
  }
}

/** Ganzes Dokument zum Drucken */
export const printDocument = (b: Built, title: string): string => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${b.css}</style></head><body>${b.pages.join('')}</body></html>`
// [/feature:officeprint]
