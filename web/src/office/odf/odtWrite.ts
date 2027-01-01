// Dokument als OpenDocument-Datei (.odt) speichern. Formatvorlagen entsprechen dem Aussehen im Editor; was .odt hier noch nicht aufnimmt, steht in den Meldungen.
import type { Node } from 'prosemirror-model'
import type { Doc, DocFile } from '../doc/format.ts'
import { geometry } from '../doc/setup.ts'
import { type Band, emptyBand } from '../doc/setup.ts' // [feature:dochead]
import { type PageSetup, sizeMm } from '../doc/setup.ts' // [feature:docpage]
import { type TocEntry, tocLabel } from '../doc/toc.ts' // [feature:doctoc]
import { picture, redraw } from '../images.ts'
import { type ExportOptions, type WordCell, type WordEdge, type WordTable } from '../docx/write.ts'
import { type Note, Notes } from '../docx/notes.ts'
import { esc, escAttr } from '../xlsx/xml.ts'
import { makeOdfZip, ODT_MIME } from './zip.ts'
import { num } from './xml.ts'
import { outlineSuffix } from './styles.ts' // [feature:doclevels]

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"'
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const INDENT = 48
const GRAY = '#bdbbb8'
const bytes = (f: DocFile) => Uint8Array.from(atob(f.data), c => c.charCodeAt(0))
const px2cm = (px: number) => `${num(px / 96 * 2.54)}cm`
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
const SIZES: Record<string, number> = { title: 26, h1: 20, h2: 16, h3: 13, h4: 11 }

interface Mk { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; sup?: boolean; sub?: boolean; color?: string; marker?: string; size?: number; font?: string }
interface Ctx { /** Platz in Pixeln */ width: number; quote: boolean; /** Nummerierung: Tiefe der Verschachtelung in Listen */ depth: number }

export async function writeOdt(d: Doc, o: ExportOptions = {}): Promise<{ data: Uint8Array; notes: Note[] }> {
  const notes = new Notes(), media: [string, Uint8Array][] = [], manifest: string[] = []
  const PLAIN = 'Standard', IN_LIST = 'List_20_Contents', IN_CELL = 'Table_20_Contents', BAND = ''
  // [feature:docpage]
  const page = d.doc.attrs.page as PageSetup | null | undefined
  let geo = geometry(page)
  // [feature:docpage:else]
  // const geo = geometry()
  // [/feature:docpage]
  const auto: string[] = [], fonts = new Set<string>(['Arial'])
  /** Fremde Schriften mit der eigenen, die sie zeigt */
  const seen = new Map<string, string>()
  /** Gleiche Vorlagen teilen sich einen Namen */
  const autoStyle = (key: string, prefix: string, xml: (name: string) => string) => {
    let n = seen.get(key)
    if (!n) { n = prefix + (seen.size + 1); seen.set(key, n); auto.push(xml(n)) }
    return n
  }

  const style = autoStyle

  // ---------------- Vorlagen ----------------
  const markStyle = (m: Mk): string | null => {
    const keys = Object.keys(m)
    if (!keys.length) return null
    if (m.font) fonts.add(m.font)
    return style('T' + JSON.stringify(m), 'T', n => `<style:style style:name="${n}" style:family="text"><style:text-properties${m.bold ? ' fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"' : ''}${m.italic ? ' fo:font-style="italic"' : ''}${m.underline ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : ''}${m.strike ? ' style:text-line-through-style="solid"' : ''}${m.sup ? ' style:text-position="super 58%"' : m.sub ? ' style:text-position="sub 58%"' : ''}${m.color ? ` fo:color="${m.color}"` : ''}${m.marker ? ` fo:background-color="${m.marker}"` : ''}${m.size ? ` fo:font-size="${num(m.size)}pt"` : ''}${m.font ? ` style:font-name="${escAttr(m.font)}" fo:font-family="${escAttr(m.font)}"` : ''}/></style:style>`)
  }
  let breakNext = false, countOdt = (xml: string) => xml
  /** Absatzvorlage: parent = benannte Vorlage; Ausrichtung, Einzug und Seitenumbruch davor */
  const paraStyle = (parent: string, align: string | null | undefined, indent: number, brk: boolean): string => {
    if (!align && !indent && !brk) return parent
    return style(`P${parent}|${align ?? ''}|${indent}|${brk}`, 'P', n => `<style:style style:name="${n}" style:family="paragraph" style:parent-style-name="${parent}"><style:paragraph-properties${align ? ` fo:text-align="${align}"` : ''}${indent ? ` fo:margin-left="${px2cm(indent * INDENT)}"` : ''}${brk ? ' fo:break-before="page"' : ''}/></style:style>`)
  }
  const takeBreak = () => { const b = breakNext; breakNext = false; return b }

  // ---------------- Bilder ----------------
  const pics = new Map<string, { path: string; w: number; h: number } | null>()
  const addImage = (id: string, raw: Uint8Array, mime: string, w: number, h: number) => {
    const path = `Pictures/${id}.${EXT[mime] ?? 'png'}`
    media.push([path, raw]); manifest.push(`<manifest:file-entry manifest:full-path="${path}" manifest:media-type="${mime}"/>`)
    const r = { path, w, h }; pics.set(id, r); return r
  }
  const used = new Set<string>()
  d.doc.descendants(n => { if (n.type.name === 'image') used.add(n.attrs.file) })
  for (const id of used) {
    const f = d.files[id]
    let raw = f && bytes(f), p = raw && picture(raw)
    if (p?.turned) {
      const x = await (o.convert ?? redraw)(f).catch(() => null), raw2 = x && bytes(x), p2 = raw2 && picture(raw2)
      // Gedrehte Fotos bleiben ohne Umwandlung, wie sie sind
      if (raw2 && p2) { raw = raw2; p = p2 }
    }
    if (p && EXT[p.mime]) addImage(id, raw, p.mime, p.w, p.h)
    else pics.set(id, null)
  }
  let frames = 0
  const frame = (id: string, width: number | null, alt: string, ctx: Ctx, link?: string): string => {
    const p = pics.get(id)
    if (!p) { notes.add('imageMissing'); return '' }
    const natural = Math.min(p.w, ctx.width, geo.textH * p.w / p.h), w = width ? ctx.width * width / 100 : natural, h = w * p.h / p.w
    const n = ++frames
    const xml = `<draw:frame draw:style-name="fr1" draw:name="Image${n}" text:anchor-type="as-char" svg:width="${px2cm(w)}" svg:height="${px2cm(h)}" draw:z-index="${n}"><draw:image xlink:href="${p.path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>${alt ? `<svg:desc>${esc(clean(alt))}</svg:desc>` : ''}</draw:frame>`
    return link ? `<text:a xlink:type="simple" xlink:href="${escAttr(link)}">${xml}</text:a>` : xml
  }

  // ---------------- Text ----------------
  const marksOf = (n: Node): { mk: Mk; link?: string } => {
    const mk: Mk = {}
    let link: string | undefined
    for (const m of n.marks) switch (m.type.name) {
      case 'bold': mk.bold = true; break
      case 'italic': mk.italic = true; break
      case 'underline': mk.underline = true; break
      case 'strike': mk.strike = true; break
      case 'sup': mk.sup = true; break
      case 'sub': mk.sub = true; break
      case 'color': mk.color = m.attrs.hex; break
      case 'marker': mk.marker = m.attrs.hex; break
      case 'size': mk.size = m.attrs.pt; break
      case 'font':
        mk.font = m.attrs.name
        break
      case 'link': link = m.attrs.href; break
    }
    return { mk, link }
  }
  /** Leerzeichen, Tabulatoren und Umbrüche in Text: ODF fasst Leerraum sonst zusammen */
  const spanOf = (_n: Node, mk: Mk): string | null => markStyle(mk)
  const plain = (s: string): string => {
    let out = '', i = 0
    for (const part of clean(s).split(/(\t|\n| {2,}| $|^ )/)) {
      if (part === '\t') out += '<text:tab/>'
      else if (part === '\n') out += '<text:line-break/>'
      else if (/^ +$/.test(part)) out += part.length === 1 && i > 0 && out !== '' && !/[>]$/.test(out) ? ' ' : `<text:s${part.length > 1 ? ` text:c="${part.length}"` : ''}/>`
      else out += esc(part)
      i++
    }
    return out
  }
  let footnotes = 0, ruleOver = (s: string) => s
  const inline = (p: Node, ctx: Ctx): string => {
    let out = ''
    p.forEach(n => {
      const name = n.type.name
      if (n.isText) {
        const { mk, link } = marksOf(n), st = spanOf(n, mk)
        let x = plain(n.text ?? '')
        if (st) x = `<text:span text:style-name="${escAttr(st)}">${x}</text:span>`
        if (link) x = `<text:a xlink:type="simple" xlink:href="${escAttr(link)}">${x}</text:a>`
        out += x
      }
      else if (name === 'br') out += '<text:line-break/>'
      else if (name === 'image') out += frame(n.attrs.file, n.attrs.width, n.attrs.alt, ctx, marksOf(n).link)
      // [feature:docfootnote]
      else if (name === 'footnote') { const k = ++footnotes; out += `<text:note text:id="ftn${k}" text:note-class="footnote"><text:note-citation>${k}</text:note-citation><text:note-body><text:p text:style-name="${BAND}Footnote">${plain(n.attrs.text)}</text:p></text:note-body></text:note>` }
      // [/feature:docfootnote]
      else if (name === 'value') { /* Wertfelder stehen vorher als Text im Dokument (doc/word.ts textFields) */ }
      else notes.add('blocks')
    })
    return out
  }

  // ---------------- Blöcke ----------------
  let lists = 0, tables = 0, usedMulti = false, usedCheck = false
  const align = (n: Node) => n.attrs.align === 'center' || n.attrs.align === 'right' || n.attrs.align === 'justify' ? n.attrs.align as string : null
  const para = (n: Node, ctx: Ctx, parent = PLAIN): string => {
    const sn = paraStyle(ctx.quote ? 'Quotations' : parent, align(n), Number(n.attrs.indent) || 0, takeBreak())
    return `<text:p text:style-name="${sn}">${inline(n, ctx)}</text:p>`
  }
  const wordTable = (t: WordTable, ctx: Ctx): string => {
    const cols = t.cols.map((c, i) => ({ c, i })).filter(x => !x.c.internal), total = cols.reduce((s, x) => s + (x.c.width ?? 96), 0) || 1
    const id = ++tables, widths = cols.map(x => ctx.width * (x.c.width ?? 96) / total)
    const tbl = style(`Tbl${id}`, 'Tbl', n => `<style:style style:name="${n}" style:family="table"><style:table-properties style:width="${px2cm(ctx.width)}" table:align="margins"/></style:style>`)
    const colStyles = widths.map(w => style(`Col${Math.round(w)}`, 'Col', n => `<style:style style:name="${n}" style:family="table-column"><style:table-column-properties style:column-width="${px2cm(w)}"/></style:style>`))
    const head = t.head ?? 0
    // Selbst gesetzte Rahmen gelten für beide Zellen an einer Kante, sonst stünde in der Nachbarzelle die Linie der Tabelle dagegen. h: Kante über, v: Kante links von [Zeile, Spalte]
    const own = new Map<string, WordEdge>(), shown = t.cols.flatMap((x, i) => x.internal ? [] : [i])
    const sides = (r: number, c: number, [rs, cs]: [number, number]) => { const down = Array.from({ length: rs }, (_, i) => r + i), wide = Array.from({ length: cs }, (_, i) => c + i); return { top: wide.map(x => `h${r},${x}`), left: down.map(y => `v${y},${c}`), bottom: wide.map(x => `h${r + rs},${x}`), right: down.map(y => `v${y},${c + cs}`) } }
    const SIDES = ['top', 'left', 'bottom', 'right'] as const
    t.rows.forEach((r, ri) => shown.forEach((i, ci) => { const c = r[i]; if (c?.edges) { const at = sides(ri, ci, c.span ?? [1, 1]); for (const k of SIDES) if (c.edges[k]) for (const x of at[k]) own.set(x, c.edges[k]) } }))
    const borders = (c: WordCell | null, ri: number, ci: number) => {
      const at = sides(ri, ci, c?.span ?? [1, 1]), all = SIDES.map(k => {
        const next = own.get(at[k][0]), e = c?.edges?.[k] ?? (at[k].every(x => own.get(x) === next) ? next : undefined)
        if (!e) return { k, line: t.lines === 'none' || t.lines === 'rows' && (k === 'left' || k === 'right') ? 'none' : `0.5pt solid ${GRAY}`, more: '' }
        const two = e.css === 'double'
        return { k, line: `${two ? 1.5 : e.w * .75}pt ${e.css} ${/^#[0-9a-f]{6}$/i.test(e.color) ? e.color.toLowerCase() : '#000000'}`, more: two ? ` style:border-line-width-${k}="0.5pt 0.5pt 0.5pt"` : '' }
      })
      return all.every(x => x.line === all[0].line && !x.more) ? ` fo:border="${all[0].line}"` : all.map(x => ` fo:border-${x.k}="${x.line}"${x.more}`).join('')
    }
    const cell = (c: WordCell | null, ri: number, ci: number) => {
      const bg = c?.bg ? c.bg.toLowerCase() : '', line = borders(c, ri, ci), span = c?.span
      const sty = style(`Cell|${bg}|${line}`, 'Cell', n => `<style:style style:name="${n}" style:family="table-cell"><style:table-cell-properties fo:padding="0.1cm"${line}${bg ? ` fo:background-color="${bg}"` : ''}/></style:style>`)
      const mk: Mk = { ...(c?.bold ? { bold: true } : {}), ...(c?.italic ? { italic: true } : {}), ...(c?.color ? { color: c.color.toLowerCase() } : {}) }, ts = markStyle(mk)
      const text = plain(c?.text ?? ''), ps = paraStyle(IN_CELL, c?.align && c.align !== 'left' ? c.align : null, 0, false)
      return `<table:table-cell table:style-name="${sty}"${span && span[1] > 1 ? ` table:number-columns-spanned="${span[1]}"` : ''}${span && span[0] > 1 ? ` table:number-rows-spanned="${span[0]}"` : ''} office:value-type="string"><text:p text:style-name="${ps}">${ts ? `<text:span text:style-name="${ts}">${text}</text:span>` : text}</text:p></table:table-cell>`
    }
    const cover = new Set<string>()
    const rows = t.rows.map((r, ri) => {
      let x = '', ci = 0
      for (const [i, c] of r.entries()) {
        if (t.cols[i].internal) continue
        if (cover.has(`${ri},${ci}`)) x += '<table:covered-table-cell/>'
        else {
          x += cell(c, ri, ci)
          if (c?.span) for (let a = 0; a < c.span[0]; a++) for (let b = 0; b < c.span[1]; b++) if (a || b) cover.add(`${ri + a},${ci + b}`)
        }
        ci++
      }
      return `<table:table-row>${x}</table:table-row>`
    })
    return `<table:table table:name="Table${id}" table:style-name="${tbl}">${colStyles.map(c => `<table:table-column table:style-name="${c}"/>`).join('')}${head ? `<table:table-header-rows>${rows.slice(0, head).join('')}</table:table-header-rows>` : ''}${rows.slice(head).join('')}</table:table>`
  }
  const table = (n: Node, ctx: Ctx): string => {
    // Raster mit Zellen, die von oben oder links verbunden sind
    const rows: { cells: { node: Node; r: number; c: number }[] }[] = []
    const occ: boolean[][] = []
    let ncols = 0
    n.forEach((row, _o, ri) => {
      const cells: { node: Node; r: number; c: number }[] = []
      occ[ri] ??= []
      let c = 0
      row.forEach(cell => {
        while (occ[ri][c]) c++
        const cs = Math.max(1, cell.attrs.colspan ?? 1), rs = Math.max(1, cell.attrs.rowspan ?? 1)
        cells.push({ node: cell, r: ri, c })
        for (let y = 0; y < rs; y++) { occ[ri + y] ??= []; for (let x = 0; x < cs; x++) occ[ri + y][c + x] = true }
        ncols = Math.max(ncols, c + cs); c += cs
      })
      rows.push({ cells })
    })
    ncols = Math.max(1, Math.min(ncols, 100))
    const widths: number[] = Array.from({ length: ncols }, () => 0)
    for (const r of rows) for (const { node, c } of r.cells) {
      const w = node.attrs.colwidth as number[] | null, cs = node.attrs.colspan ?? 1
      if (w) for (let k = 0; k < cs && c + k < ncols; k++) if (w[k]) widths[c + k] = w[k]
    }
    const sum = widths.reduce((a, b) => a + b, 0), known = widths.filter(Boolean).length
    const each = known ? sum / known : ctx.width / ncols
    const px = widths.map(w => w || each)
    const scale = Math.min(1, ctx.width / (px.reduce((a, b) => a + b, 0) || 1))
    const id = ++tables
    const brk = takeBreak()
    let tblKey = `Tbl|${brk}`
    const tbl = style(tblKey, 'Tbl', nm => `<style:style style:name="${nm}" style:family="table"><style:table-properties style:width="${px2cm(px.reduce((a, b) => a + b, 0) * scale)}" table:align="margins"${brk ? ' fo:break-before="page"' : ''}/></style:style>`)
    const colStyles = px.map(w => style(`Col${Math.round(w * scale)}`, 'Col', nm => `<style:style style:name="${nm}" style:family="table-column"><style:table-column-properties style:column-width="${px2cm(w * scale)}"/></style:style>`))
    let head = 0
    while (head < rows.length && rows[head].cells.length && rows[head].cells.every(c => c.node.type.name === 'table_header')) head++
    const outRows = rows.map((r, ri) => {
      const at = new Map(r.cells.map(c => [c.c, c.node]))
      let x = ''
      for (let c = 0; c < ncols; c++) {
        const cell = at.get(c)
        if (!cell) { x += '<table:covered-table-cell/>'; continue }
        const bg = typeof cell.attrs.bg === 'string' ? cell.attrs.bg.toLowerCase() : ''
        const sty = style(`Cell|${bg}`, 'Cell', nm => `<style:style style:name="${nm}" style:family="table-cell"><style:table-cell-properties fo:padding="0.1cm" fo:border="0.5pt solid ${GRAY}"${bg ? ` fo:background-color="${bg}"` : ''}/></style:style>`)
        const cs = cell.attrs.colspan ?? 1, rs = cell.attrs.rowspan ?? 1
        const inner = blocks(cell, { ...ctx, width: Math.max(20, px.slice(c, c + cs).reduce((a, b) => a + b, 0) * scale - 16), quote: false }, IN_CELL)
        x += `<table:table-cell table:style-name="${sty}"${cs > 1 ? ` table:number-columns-spanned="${cs}"` : ''}${rs > 1 ? ` table:number-rows-spanned="${rs}"` : ''} office:value-type="string">${inner || `<text:p text:style-name="${IN_CELL}"/>`}</table:table-cell>`
        for (let k = 1; k < cs; k++) { x += '<table:covered-table-cell/>'; c++ }
      }
      return `<table:table-row>${x}</table:table-row>`
    })
    return `<table:table table:name="Table${id}" table:style-name="${tbl}">${colStyles.map(c => `<table:table-column table:style-name="${c}"/>`).join('')}${head ? `<table:table-header-rows>${outRows.slice(0, head).join('')}</table:table-header-rows>` : ''}${outRows.slice(head).join('')}</table:table>`
  }
  const list = (n: Node, ctx: Ctx): string => {
    const t = n.type.name, deep = ctx.depth
    const sn = t === 'ordered_list' ? (n.attrs.numbering === 'multi' ? (usedMulti = true, 'LM') : 'LN') : t === 'check_list' ? (usedCheck = true, 'LC') : 'LB'
    const items: string[] = []
    n.forEach((item, _o, i) => {
      const inner = blocks(item, { ...ctx, depth: deep + 1, width: ctx.width - 36 * (deep + 1) }, IN_LIST, true)
      const mark = t === 'check_list' ? `<text:p text:style-name="${IN_LIST}">${item.attrs.done ? '☑' : '☐'} </text:p>` : ''
      const start = t === 'ordered_list' && i === 0 && n.attrs.order !== 1 ? ` text:start-value="${n.attrs.order}"` : ''
      items.push(`<text:list-item${start}>${mark ? inner.replace(/^<text:p([^>]*)>/, (_x, a) => `<text:p${a}>${item.attrs.done ? '☑' : '☐'} `) : inner}</text:list-item>`)
    })
    ++lists
    return `<text:list text:style-name="${sn}">${items.join('')}</text:list>`
  }
  const blocks = (parent: Node, ctx: Ctx, base = PLAIN, inItem = false): string => {
    let out = ''
    const one = (n: Node) => {
      const t = n.type.name
      switch (t) {
        case 'paragraph': out += para(n, ctx, base); break
        case 'title': out += `<text:p text:style-name="${paraStyle('Title', align(n), Number(n.attrs.indent) || 0, takeBreak())}">${inline(n, ctx)}</text:p>`; break
        case 'heading': { const l = Math.max(1, Math.min(4, n.attrs.level)); out += `<text:h text:style-name="${paraStyle('Heading_20_' + l, align(n), Number(n.attrs.indent) || 0, takeBreak())}" text:outline-level="${l}">${inline(n, ctx)}</text:h>`; break }
        case 'quote': out += blocks(n, { ...ctx, quote: true }, 'Quotations'); break
        case 'rule': out += '<text:p text:style-name="Horizontal_20_Line"/>'; break
        case 'page_break':
          // Word führt den Umbruch vor dem ersten Absatz nicht aus, und ein Absatz trägt nur einen Umbruch: Ganz vorn und vor einem weiteren Umbruch steht deshalb ein leerer Absatz mit Umbruch, den der Leser wieder als Seitenumbruch nimmt
          if (breakNext || parent === d.doc && n === parent.firstChild) out += `<text:p text:style-name="${paraStyle(PLAIN, null, 0, true)}"/>`
          breakNext = true; break
        case 'bullet_list': case 'ordered_list': case 'check_list': out += list(n, ctx); break
        case 'table': out += table(n, ctx); break
        case 'calc': {
          const w = o.blocks?.[t]?.(n)
          if (w) out += wordTable(w, ctx); else notes.add('blocks')
          break
        }
        // [feature:doctoc]
        case 'toc': {
          const entries = n.attrs.entries as TocEntry[]
          out += `<text:table-of-content text:name="TOC" text:protected="false"><text:table-of-content-source text:outline-level="${n.attrs.levels}"/><text:index-body>${entries.map(e => `<text:p text:style-name="${paraStyle(PLAIN, null, Math.max(0, e.l - 1), false)}">${plain(tocLabel(e))}${e.p ? `<text:tab/>${e.p}` : ''}</text:p>`).join('')}</text:index-body></text:table-of-content>`
          break
        }
        // [/feature:doctoc]
        // [feature:docchart]
        case 'chartfig': {
          // Diagramme und SmartArt stehen als Bild
          const f = o.figure
          if (f) { notes.add('figures'); pendingFigures.push([n, ctx, out.length]) } else notes.add('figureMissing')
          out += `\u0000FIG${pendingFigures.length - 1}\u0000`
          break
        }
        // [/feature:docchart]
        default: notes.add('blocks')
      }
    }
    parent.forEach(n => one(n))
    // Zeilenumbruch vor einer Tabelle am Ende ohne folgenden Absatz
    void inItem
    return out
  }
  // [feature:docchart]
  const pendingFigures: [Node, Ctx, number][] = []
  // [/feature:docchart]

  let body = blocks(d.doc, { width: geo.textW, quote: false, depth: 0 })
  if (breakNext) body += `<text:p text:style-name="${paraStyle(PLAIN, null, 0, true)}"/>`
  // [feature:docchart]
  for (const [i, [n, ctx]] of pendingFigures.entries()) {
    const fig = await o.figure!(n)
    let xml = ''
    if (fig) { const id = `fig${i + 1}`; addImage(id, fig.data, 'image/png', fig.w, fig.h); xml = `<text:p text:style-name="${PLAIN}">${frame(id, Math.min(100, Math.round(fig.w / ctx.width * 100)), '', ctx)}</text:p>` } else { notes.add('figureMissing') }
    body = body.replace(`\u0000FIG${i}\u0000`, xml)
  }
  // [/feature:docchart]
  body = body.replace(/\u0000FIG\d+\u0000/g, '')
  if (d.doc.attrs.comments && (Array.isArray(d.doc.attrs.comments) ? d.doc.attrs.comments.length : Object.keys(d.doc.attrs.comments).length)) notes.add('comments')

  // ---------------- Seite, Kopf- und Fußzeile ----------------
  // [feature:docpage]
  const size = page ? sizeMm(page) : { w: 210, h: 297 }
  const mar = page?.m ?? [25, 25, 25, 25]
  // [feature:docpage:else]
  // const size = { w: 210, h: 297 }, mar = [25, 25, 25, 25]
  // [/feature:docpage]
  // [feature:dochead]
  const bandXml = (b: Band | null | undefined, tag: 'header' | 'footer'): string => {
    if (!b || emptyBand(b)) return ''
    const t = (s: string) => s.split(/(\{pages\}|\{page\})/).map(x => x === '{page}' ? '<text:page-number text:select-page="current">1</text:page-number>' : x === '{pages}' ? countOdt('<text:page-count>1</text:page-count>') : plain(x)).join('')
    return `<style:${tag}><text:p text:style-name="${BAND}${tag === 'header' ? 'Header' : 'Footer'}">${t(b.l)}<text:tab/>${t(b.c)}<text:tab/>${t(b.r)}</text:p></style:${tag}>`
  }
  const head = bandXml(d.doc.attrs.head as Band | null, 'header'), foot = bandXml(d.doc.attrs.foot as Band | null, 'footer')
  // [feature:dochead:else]
  // const head = '', foot = ''
  // [/feature:dochead]

  // ---------------- Dateien ----------------
  const HYPH_PARA = '', HYPH_TEXT = ''
  const fontFaces = [...fonts].map(f => `<style:font-face style:name="${escAttr(f)}" svg:font-family="${escAttr(f)}"/>`).join('')
  const SPACE_TEXT = ' fo:margin-top="0cm" fo:margin-bottom="0.28cm" fo:line-height="115%"', SPACE_TITLE = ' fo:margin-top="0cm" fo:margin-bottom="0.4cm"'
  const spaceHead = (_level: number, before: number) => ` fo:margin-top="${before}cm" fo:margin-bottom="0.2cm"`, SPACE_BAND = ''
  const heading = (name: string, display: string, level: number, pt: number, before: number) => `<style:style style:name="${name}" style:display-name="${display}" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard" style:default-outline-level="${level}" style:class="text"><style:paragraph-properties${spaceHead(level, before)} fo:keep-with-next="always"/><style:text-properties fo:font-size="${pt}pt" fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"/></style:style>`
  const textW = px2cm(geo.textW)
  const levels = (kind: 'bullet' | 'number' | 'multi' | 'check') => Array.from({ length: 10 }, (_, i) => {
    const pos = `<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${num(0.9 * (i + 1))}cm" fo:text-indent="-0.6cm" fo:margin-left="${num(0.9 * (i + 1))}cm"/></style:list-level-properties>`
    if (kind === 'bullet') return `<text:list-level-style-bullet text:level="${i + 1}" text:bullet-char="${['•', '◦', '▪'][i % 3]}">${pos}</text:list-level-style-bullet>`
    if (kind === 'check') return `<text:list-level-style-number text:level="${i + 1}" style:num-format="">${pos}</text:list-level-style-number>`
    return `<text:list-level-style-number text:level="${i + 1}" style:num-suffix="." style:num-format="1"${kind === 'multi' ? ` text:display-levels="${i + 1}"` : ''}>${pos}</text:list-level-style-number>`
  }).join('')
  const listStyles = `<text:list-style style:name="LB">${levels('bullet')}</text:list-style><text:list-style style:name="LN">${levels('number')}</text:list-style>${usedMulti ? `<text:list-style style:name="LM">${levels('multi')}</text:list-style>` : ''}${usedCheck ? `<text:list-style style:name="LC">${levels('check')}</text:list-style>` : ''}`
  // [feature:doclevels]
  // Nummern der Überschriften: Gliederung des Dokuments, jede Ebene mit den Nummern der Ebenen darüber
  const outline = () => d.doc.attrs.headnum ? `<text:outline-style style:name="Outline">${Array.from({ length: 10 }, (_, i) => i + 1).map(l => `<text:outline-level-style text:level="${l}" style:num-format="${l <= deepest ? 1 : ''}"${l <= deepest && outlineSuffix(l) ? ` style:num-suffix="${outlineSuffix(l)}"` : ''}${l > 1 && l <= deepest ? ` text:display-levels="${l}"` : ''}><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="${l <= deepest ? 'space' : 'nothing'}"/></style:list-level-properties></text:outline-level-style>`).join('')}</text:outline-style>` : ''
  // [feature:doclevels:else]
  // const outline = () => ''
  // [/feature:doclevels]
  const LO = ''
  let named = ''
  const deepest = 4
  const plainStyles = `${HEAD}<office:document-styles ${NS}${LO} office:version="1.3"><office:font-face-decls>${fontFaces}</office:font-face-decls><office:styles>`
    + (named || `<style:default-style style:family="paragraph"><style:paragraph-properties fo:orphans="2" fo:widows="2"${HYPH_PARA}/><style:text-properties style:font-name="Arial" fo:font-size="11pt" fo:language="${o.lang ?? 'de'}" fo:country="${(o.lang ?? 'de') === 'de' ? 'DE' : 'US'}"${HYPH_TEXT}/></style:default-style>`
    + `<style:style style:name="Standard" style:family="paragraph" style:class="text"><style:paragraph-properties${SPACE_TEXT}/></style:style>`
    + `<style:style style:name="Title" style:display-name="Title" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard" style:class="chapter"><style:paragraph-properties${SPACE_TITLE}/><style:text-properties fo:font-size="${SIZES.title}pt" fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"/></style:style>`
    + [1, 2, 3, 4].map(l => heading(`Heading_20_${l}`, `Heading ${l}`, l, SIZES['h' + l], l === 1 ? 0.5 : 0.4)).join('')
    + `<style:style style:name="Quotations" style:display-name="Quotations" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:margin-left="1cm" fo:margin-right="0cm" fo:text-indent="0cm" fo:border-left="1.5pt solid ${GRAY}" fo:padding-left="0.3cm"/><style:text-properties fo:font-style="italic"/></style:style>`
    + `<style:style style:name="Table_20_Contents" style:display-name="Table Contents" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:paragraph-properties fo:margin-bottom="0cm"/></style:style>`
    + `<style:style style:name="List_20_Contents" style:display-name="List Contents" style:family="paragraph" style:parent-style-name="Standard" style:class="list"><style:paragraph-properties fo:margin-bottom="0.1cm"/></style:style>`
    + `<style:style style:name="Horizontal_20_Line" style:display-name="Horizontal Line" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0.3cm" fo:border-bottom="0.5pt solid #999999" fo:padding="0cm"/></style:style>`
    + `<style:style style:name="Header" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:paragraph-properties${SPACE_BAND}><style:tab-stops><style:tab-stop style:position="${num(geo.textW / 2 / 96 * 2.54)}cm" style:type="center"/><style:tab-stop style:position="${textW}" style:type="right"/></style:tab-stops></style:paragraph-properties><style:text-properties fo:color="#605e5c" fo:font-size="10pt"/></style:style>`
    + `<style:style style:name="Footer" style:family="paragraph" style:parent-style-name="Header" style:class="extra"/>`
    + `<style:style style:name="Footnote" style:display-name="Footnote" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:text-properties fo:font-size="10pt"/></style:style>`
    + `<style:style style:name="Internet_20_link" style:display-name="Internet link" style:family="text"><style:text-properties fo:color="#0563c1" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"/></style:style>`)
    + listStyles + outline()
    + `</office:styles><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="${num(size.w / 10)}cm" fo:page-height="${num(size.h / 10)}cm" style:print-orientation="${size.w > size.h ? 'landscape' : 'portrait'}" fo:margin-top="${num(mar[0] / 10)}cm" fo:margin-right="${num(mar[1] / 10)}cm" fo:margin-bottom="${num(mar[2] / 10)}cm" fo:margin-left="${num(mar[3] / 10)}cm"/></style:page-layout></office:automatic-styles>`
    + `<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1">${head}${foot}</style:master-page></office:master-styles></office:document-styles>`
  const styles = plainStyles
  const content = `${HEAD}<office:document-content ${NS} office:version="1.3"><office:font-face-decls>${fontFaces}</office:font-face-decls><office:automatic-styles>`
    + `<style:style style:name="fr1" style:family="graphic" style:parent-style-name="Graphics"><style:graphic-properties style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline" style:horizontal-pos="center" style:horizontal-rel="paragraph"/></style:style>`
    + auto.join('') + `</office:automatic-styles><office:body><office:text>${body || '<text:p text:style-name="Standard"/>'}</office:text></office:body></office:document-content>`
  const meta = `${HEAD}<office:document-meta ${NS} office:version="1.3"><office:meta><meta:generator>dmOffice</meta:generator></office:meta></office:document-meta>`
  const man = `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${ODT_MIME}"/>${['content.xml', 'styles.xml', 'meta.xml'].map(f => `<manifest:file-entry manifest:full-path="${f}" manifest:media-type="text/xml"/>`).join('')}${manifest.join('')}</manifest:manifest>`
  const data = await makeOdfZip(ODT_MIME, [['content.xml', content], ['styles.xml', styles], ['meta.xml', meta], ['META-INF/manifest.xml', man], ...media])
  void lists; void ruleOver
  return { data, notes: notes.list() }
}
