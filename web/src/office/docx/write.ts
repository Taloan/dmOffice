// Dokument als Word-Datei schreiben. Formatvorlagen entsprechen dem Aussehen im Editor (TEXT_CSS in doc/look.ts). Verfasser und Zeitpunkt stehen nicht darin.
import type { Node } from 'prosemirror-model'
import type { Doc, DocFile } from '../doc/format.ts'
import type { Lang } from '../formula.ts'
import { type Comment, repliesOf, type Remark } from '../comments.ts' // [feature:doccomments]
import { escAttr } from '../xlsx/xml.ts'
import { makeZip } from '../xlsx/zip.ts'
import { toBase64 } from '../doc/images.ts'
import { headingAt, headings, type TocEntry } from '../doc/toc.ts' // [feature:doctoc]
import { geometry } from '../doc/setup.ts'
import { type Band, emptyBand } from '../doc/setup.ts' // [feature:dochead]
import type { PageSetup } from '../doc/setup.ts' // [feature:docpage]
import { type Note, Notes } from './notes.ts'
import { CELL_PAD, EMU, INDENT, LIST, type Picture, picture, TWIP } from './tree.ts'

/** Anschluss für Blöcke, die nicht im Schema stehen, z. B. die rechnende Tabelle: Sie wird eine Word-Tabelle mit fertig berechneten, formatierten Werten. */
export interface WordCell { text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; italic?: boolean; color?: string; bg?: string; /** selbst gesetzte Rahmen */ edges?: WordEdges; /** verbunden: Zeilen und Spalten ab hier; die übrigen Zellen darunter sind null */ span?: [number, number] }
/** w: Breite in Pixeln */
export interface WordEdge { css: 'solid' | 'dashed' | 'dotted' | 'double'; w: number; color: string }
export type WordEdges = Partial<Record<'top' | 'left' | 'bottom' | 'right', WordEdge>>
export interface WordTable {
  /** width: Verhältnis der Breiten. internal: interne Spalte; sie steht nie in der Datei, auch nicht ausgeblendet. */
  cols: { width?: number; internal?: boolean }[]
  /** Zellen in der Reihenfolge von cols, interne eingeschlossen */
  rows: (WordCell | null)[][]
  /** So viele Zeilen oben sind Kopfzeilen */
  head?: number
  /** Hilfslinien zwischen den Zellen: alle (ohne Angabe), nur waagrechte oder keine */
  lines?: 'all' | 'rows' | 'none'
}
export interface ExportOptions {
  lang?: Lang
  /** je Knotenart ein Umwandler; null: Block weglassen */
  blocks?: Record<string, (node: Node) => WordTable | null>
  /** WebP und im Bild gedrehte Fotos in PNG oder JPEG umwandeln; ohne Angabe mit den Mitteln des Browsers. Null: geht nicht. */
  convert?: (f: DocFile) => Promise<DocFile | null>
  // [feature:docchart]
  /** Diagramm und SmartArt als PNG-Bild; ohne Angabe oder mit null steht in Word nur ein Hinweis */
  figure?: (node: Node) => Promise<{ data: Uint8Array; w: number; h: number } | null>
  // [/feature:docchart]
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', OFFICE = 'http://schemas.openxmlformats.org/', W = `${OFFICE}wordprocessingml/2006/main`, R = `${OFFICE}officeDocument/2006/relationships`, PACK = `${OFFICE}package/2006/`
const ML = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif' }
const GRAY = 'F3F2F1', LINES = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(n => `<w:${n} w:val="single" w:sz="6" w:space="0" w:color="BDBBB8"/>`).join('')
const hex = (v: string) => v.slice(1).toUpperCase()
const bytes = (f: DocFile) => Uint8Array.from(atob(f.data), c => c.charCodeAt(0))

interface Ctx { /** Platz in Pixel */ width: number; /** Einzug in Twips */ left: number; level: number; quote: boolean; /** Nummer der mehrstufigen Liste, in der wir stehen */ multi?: number }

export async function writeDocx(d: Doc, o: ExportOptions = {}): Promise<{ data: Uint8Array; notes: Note[] }> {
  const set = { quote: 'Quote', cont: 'ListContinue', link: 'Hyperlink', toc: (l: number) => `TOC${l}`, tocTabs: (_l: number) => true, para: (_kept: unknown, xml: string) => xml, cell: (_n: Node, _fill: string | null) => '' }
  const rels: string[] = []
  const notes = new Notes(), media: [string, Uint8Array][] = [], lists: string[] = [], convert = o.convert ?? browserConvert
  const hrefs = new Map<string, string>()
  // Die Gruppe einer Vorlage aus OpenDocument kennt Word nicht
  const rel = (type: string, target: string, external = false) => { const id = `rId${rels.length + 10}`; rels.push(`<Relationship Id="${id}" Type="${R}/${type}" Target="${escAttr(target)}"${external ? ' TargetMode="External"' : ''}/>`); return id }

  // [feature:docpage]
  const geo = geometry(d.doc.attrs.page as PageSetup | null)
  // [feature:docpage:else]
  // const geo = geometry()
  // [/feature:docpage]
  // [feature:doctoc]
  // Mit Verzeichnis bekommt jede Überschrift eine Textmarke, auf die die Einträge zeigen
  let hasToc = false, hIdx = 0
  d.doc.descendants(n => { if (n.type.name === 'toc') hasToc = true; return !hasToc })
  const marked = (i: number, xml: string) => hasToc ? `<w:bookmarkStart w:id="${i + 1}" w:name="_Toc${200000 + i}"/>${xml}<w:bookmarkEnd w:id="${i + 1}"/>` : xml
  // [feature:doctoc:else]
  // let hIdx = 0
  // const marked = (_i: number, xml: string) => xml
  // [/feature:doctoc]

  // ---------------- Bilder ----------------
  const pictures = new Map<string, { id: string; p: Picture; name?: string } | null>()
  d.doc.descendants(n => { if (n.type.name === 'image') pictures.set(n.attrs.file, null) })
  for (const id of pictures.keys()) {
    let f: DocFile | null = d.files[id] ?? null, b = f && bytes(f), p = b && picture(b)
    if (p && (p.mime === 'image/webp' || p.turned)) {
      const x = await convert(f!).catch(() => null), b2 = x && bytes(x), p2 = b2 && picture(b2)
      // Gedrehte Fotos bleiben ohne Umwandlung, wie sie sind; WebP zeigt nicht jedes Word
      if (x && p2 && EXT[p2.mime]) { f = x; b = b2; p = p2 } else if (p.mime === 'image/webp') p = null
    }
    if (!f || !b || !p) continue
    const name = `media/image${media.length + 1}.${EXT[p.mime]}`
    media.push([`word/${name}`, b]); pictures.set(id, { id: rel('image', name), p })
  }
  // [feature:docchart]
  const figs = new Map<Node, string | null>()
  d.doc.descendants(n => { if (n.type.name === 'chartfig') figs.set(n, null) })
  for (const n of figs.keys()) {
    const x = o.figure ? await o.figure(n).catch(() => null) : null, p = x && picture(x.data)
    if (!x || !p || p.mime !== 'image/png') { notes.add('figureMissing'); continue }
    const name = `media/image${media.length + 1}.png`, key = `fig${figs.size}-${media.length}`
    media.push([`word/${name}`, x.data]); pictures.set(key, { id: rel('image', name), p }); figs.set(n, key)
  }
  if ([...figs.values()].some(Boolean)) notes.add('figures')
  // [/feature:docchart]
  let drawings = 0
  function image(n: Node, c: Ctx): string {
    const x = pictures.get(n.attrs.file)
    if (!x) { notes.add('imageMissing', d.files[n.attrs.file]?.name || undefined); return n.attrs.alt ? text(n.attrs.alt) : '' }
    const ratio = x.p.h / x.p.w
    // Wie im Editor: ohne Angabe höchstens so breit wie der Platz und so hoch wie die Seite
    const w = n.attrs.width ? c.width * n.attrs.width / 100 : Math.min(x.p.w, c.width, geo.textH / ratio), cx = Math.max(1, Math.round(w * EMU)), cy = Math.max(1, Math.round(w * ratio * EMU)), id = ++drawings
    const name = `name="Bild ${id}" descr="${escAttr(n.attrs.alt)}"`
    return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" ${name}/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="${OFFICE}drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" ${name}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${x.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  }

  // ---------------- Text ----------------
  const text = (s: string) => s.split(/(\r\n|[\n\r\t\u2011\u00ad])/).map(x => !x ? '' : x === '\t' ? '<w:tab/>' : x === '\u2011' ? '<w:noBreakHyphen/>' : x === '\u00ad' ? '<w:softHyphen/>' : /^[\r\n]/.test(x) ? '<w:br/>' : `<w:t xml:space="preserve">${escAttr(x)}</w:t>`).join('')
  // Reihenfolge der Angaben ist in Word vorgeschrieben
  function runPr(n: Node): string {
    const m = new Map(n.marks.map(x => [x.type.name, x.attrs])), f = escAttr(m.get('font')?.name ?? ''), size = m.get('size')?.pt
    const s = (m.has('link') ? '<w:rStyle w:val="Hyperlink"/>' : '') + (f ? `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>` : '') + (m.has('bold') ? '<w:b/><w:bCs/>' : '') + (m.has('italic') ? '<w:i/><w:iCs/>' : '') + (m.has('strike') ? '<w:strike/>' : '')
      + (m.has('color') ? `<w:color w:val="${hex(m.get('color')!.hex)}"/>` : '') + (size ? `<w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/>` : '') + (m.has('underline') ? '<w:u w:val="single"/>' : '')
      + (m.has('marker') ? `<w:shd w:val="clear" w:color="auto" w:fill="${hex(m.get('marker')!.hex)}"/>` : '') + (m.has('sup') ? '<w:vertAlign w:val="superscript"/>' : m.has('sub') ? '<w:vertAlign w:val="subscript"/>' : '')
    return s && `<w:rPr>${s}</w:rPr>`
  }
  // [feature:doctrack]
  // Nachverfolgte Änderungen: w:ins und w:del mit Verfasser und Zeit, Nummern fortlaufend
  let revs = 0
  const stamp = (t: { by: string; at: string }) => ` w:id="${++revs}" w:author="${escAttr(t.by || (o.lang === 'en' ? 'Unknown' : 'Unbekannt'))}"${t.at ? ` w:date="${escAttr(t.at.replace(/\.\d+Z$/, 'Z'))}"` : ''}`
  /** Lauf in Einfügung und Löschung kleiden; gelöschter Text heißt in Word delText */
  /** whole: Der Lauf ist ein Objekt. Der Text darin gehört nicht zur Änderung und bleibt gewöhnlicher Text. */
  function tracked(n: Node, run: string, whole = false): string {
    const ins = n.marks.find(m => m.type.name === 'ins'), del = n.marks.find(m => m.type.name === 'del')
    if (del) run = `<w:del${stamp(del.attrs as { by: string; at: string })}>${whole ? run : run.replace(/<w:t( [^>]*)?>([^<]*)<\/w:t>/g, '<w:delText$1>$2</w:delText>')}</w:del>`
    return ins ? `<w:ins${stamp(ins.attrs as { by: string; at: string })}>${run}</w:ins>` : run
  }
  // [/feature:doctrack]
  // [feature:doccomments]
  // Kommentare: Word-Nummer je Beitrag; Antworten bekommen dieselbe Stelle wie der Kommentar. open: gerade offene Kommentare
  interface WordComment { wid: number; r: Remark; parent?: number; done?: boolean }
  const wcom: WordComment[] = [], wmap = new Map<string, number[]>(), openC: string[] = []
  const known = (id: string) => !!d.doc.attrs.comments?.[id]
  const startC = (id: string) => {
    const c = d.doc.attrs.comments[id] as Comment, head = wcom.length
    wcom.push({ wid: head, r: c, done: !!c.done })
    for (const [, r] of repliesOf(c)) wcom.push({ wid: wcom.length, r, parent: head, done: !!c.done })
    const ids = wcom.slice(head).map(x => x.wid)
    wmap.set(id, ids)
    return ids.map(i => `<w:commentRangeStart w:id="${i}"/>`).join('')
  }
  const endC = (id: string) => (wmap.get(id) ?? []).map(i => `<w:commentRangeEnd w:id="${i}"/><w:r><w:commentReference w:id="${i}"/></w:r>`).join('')
  /** Textstücke je Kommentar, die noch kommen. Er endet erst hinter dem letzten, denn Word kennt je Kommentar nur eine Stelle, und noch vor dem Absatzende: Word öffnet die Datei nicht, wenn der Verweis außerhalb eines Absatzes steht */
  const ahead = new Map<string, number>()
  d.doc.descendants(n => { if (n.isInline) for (const m of n.marks) if (m.type.name === 'comment') ahead.set(m.attrs.id, (ahead.get(m.attrs.id) ?? 0) + 1) })
  // [feature:doccomments:else]
  // const wcom: never[] = []
  // [/feature:doccomments]
  // [feature:docfootnote]
  const foot: string[] = []
  // [feature:docfootnote:else]
  // const foot: never[] = []
  // [/feature:docfootnote]
  function inline(block: Node, c: Ctx): string {
    let out = '', href: string | null = null
    block.forEach(n => {
      // [feature:doccomments]
      {
        const ids = n.marks.filter(m => m.type.name === 'comment' && known(m.attrs.id)).map(m => m.attrs.id as string)
        for (const id of [...openC]) if (!ids.includes(id) && !ahead.get(id)) { if (href) { out += '</w:hyperlink>'; href = null } out += endC(id); openC.splice(openC.indexOf(id), 1) }
        for (const id of ids) { ahead.set(id, ahead.get(id)! - 1); if (!openC.includes(id) && !wmap.has(id)) { out += startC(id); openC.push(id) } }
      }
      // [/feature:doccomments]
      const to: string | null = n.marks.find(m => m.type.name === 'link')?.attrs.href ?? null
      if (to !== href) {
        if (href) out += '</w:hyperlink>'
        if (to) { if (!hrefs.has(to)) hrefs.set(to, rel('hyperlink', to, true)); out += `<w:hyperlink r:id="${hrefs.get(to)}" w:history="1">` }
        href = to
      }
      // [feature:docfootnote]
      if (n.type.name === 'footnote') { foot.push(n.attrs.text); out += `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${foot.length + 1}"/></w:r>`; return }
      // [/feature:docfootnote]
      // Ein Bild allein in der Zeile bestimmt mit der Schrift seines Laufs deren Höhe: In Kopf- und Fußzeile bleibt es bei der des Absatzes
      const inner = n.isText ? text(n.text!) : n.type.name === 'br' ? '<w:br/>' : n.type.name === 'image' ? image(n, c) : text(n.textContent)
      // [feature:doctrack]
      if (inner) out += tracked(n, `<w:r>${runPr(n)}${inner}</w:r>`)
      // [feature:doctrack:else]
      // if (inner) out += `<w:r>${runPr(n)}${inner}</w:r>`
      // [/feature:doctrack]
    })
    if (href) out += '</w:hyperlink>'
    // [feature:doccomments]
    for (const id of [...openC]) if (!ahead.get(id)) { out += endC(id); openC.splice(openC.indexOf(id), 1) }
    // [/feature:doccomments]
    return out
  }

  // ---------------- Absätze ----------------
  /** Seitenumbruch: gehört in Word zum nächsten Absatz, sonst entstünde dort eine leere Zeile */
  let pageBreak = false
  const JC: Record<string, string> = { center: 'center', right: 'right', justify: 'both', left: 'left' }
  // [feature:doctrack]
  function para(style: string, inner: string, p: { num?: string; border?: string; left?: number; hanging?: number; align?: string | null; after?: number; trk?: { k: string; by: string; at: string } | null } = {}): string {
  // [feature:doctrack:else]
  // function para(style: string, inner: string, p: { num?: string; border?: string; left?: number; hanging?: number; align?: string | null; after?: number } = {}): string {
  // [/feature:doctrack]
    const brk = pageBreak
    pageBreak = false
    let rpr = ''
    const pr = (style ? `<w:pStyle w:val="${style}"/>` : '')
      + (brk ? '<w:pageBreakBefore/>' : '')
      + (p.num ?? '') + (p.border ?? '')
      + (p.after !== undefined ? `<w:spacing w:before="0" w:after="${p.after}"/>` : '')
      + (p.left || p.hanging ? `<w:ind w:left="${p.left ?? 0}"${p.hanging ? ` w:hanging="${p.hanging}"` : ''}/>` : '') + (p.align ? `<w:jc w:val="${JC[p.align]}"/>` : '')
    // Zeichenformat der Absatzmarke: zuerst die nachverfolgte Änderung, dann Schrift und Größe
    if (p.trk) rpr = `<w:${p.trk.k}${stamp(p.trk)}/>` + rpr // [feature:doctrack]
    const mark = rpr && `<w:rPr>${rpr}</w:rPr>`
    return `<w:p>${(pr || mark) && `<w:pPr>${pr}${mark}</w:pPr>`}${inner}</w:p>`
  }
  /** Seitenumbruch als eigener Absatz */
  const BREAK = '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>'
  const flush = () => { if (!pageBreak) return ''; pageBreak = false; return BREAK }
  const STYLE: Record<string, string> = { title: 'Title', paragraph: '' }
  const ownNum = (_n: Node): { num?: string } => ({})
  // [feature:doctrack]
  const inset = (c: Ctx, n: Node) => ({ left: c.left + (n.attrs.indent ?? 0) * INDENT, align: n.attrs.align, trk: n.attrs.trk, ...ownNum(n) })
  // [feature:doctrack:else]
  // const inset = (c: Ctx, n: Node) => ({ left: c.left + (n.attrs.indent ?? 0) * INDENT, align: n.attrs.align, ...ownNum(n) })
  // [/feature:doctrack]
  const within = (c: Ctx, n: Node): Ctx => ({ ...c, width: Math.max(40, c.width - (n.attrs.indent ?? 0) * 36) })
  // [feature:doclevels]
  const newMulti = (start: number) => { lists.push(abstractMulti(lists.length + 1, start)); return lists.length }
  let headList = 0
  const headNum = () => headList ||= (lists.push(abstractHeads(lists.length + 1)), lists.length)
  // [/feature:doclevels]
  const newList = (level: number, start: number | null) => { lists.push(abstract(lists.length + 1, level, start)); return lists.length }
  let bullets = 0

  function blocks(parent: Node, c: Ctx, from = 0): string {
    let out = ''
    const list: Node[] = []
    parent.forEach(n => list.push(n))
    for (let i = from; i < list.length; i++) {
      const n = list[i], name = n.type.name
      if (o.blocks?.[name]) { const t = o.blocks[name](n); if (t) out += flush() + calc(t, c) + para('', '', { after: 0 }) }
      else if (name === 'paragraph' || name === 'title') out += para(name === 'paragraph' && c.quote ? set.quote : name === 'paragraph' && c.level ? set.cont : STYLE[name], inline(n, within(c, n)), inset(c, n))
      // [feature:doclevels]
      else if (name === 'heading') out += para(`Heading${n.attrs.level}`, marked(hIdx++, inline(n, within(c, n))), d.doc.attrs.headnum && !n.attrs.nr ? { ...inset(c, n), num: `<w:numPr><w:ilvl w:val="${n.attrs.level - 1}"/><w:numId w:val="${headNum()}"/></w:numPr>` } : inset(c, n))
      // [feature:doclevels:else]
      // else if (name === 'heading') out += para(`Heading${n.attrs.level}`, marked(hIdx++, inline(n, within(c, n))), inset(c, n))
      // [/feature:doclevels]
      // [feature:docchart]
      else if (name === 'chartfig') { const key = figs.get(n); if (key) out += flush() + para('', '<w:r>' + image({ attrs: { file: key, alt: (n.attrs.def as { title?: string }).title ?? '', width: Math.min(100, Math.max(1, n.attrs.w / c.width * 100)) } } as unknown as Node, c) + '</w:r>', { left: c.left }) }
      // [/feature:docchart]
      // [feature:doctoc]
      else if (name === 'toc') out += flush() + tocXml(n)
      // [/feature:doctoc]
      else if (name === 'quote') out += blocks(n, { ...c, quote: true, width: c.width - 17 })
      else if (name === 'rule') out += para('', '', { left: c.left, border: '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C8C6C4"/></w:pBdr>' })
      // „Seitenumbruch oberhalb“ am nächsten Absatz führt Word nicht aus, wenn der Absatz der erste des Dokuments ist oder schon oben auf einer Seite steht: Ganz vorn und neben einem weiteren Umbruch steht der Umbruch deshalb als eigener Absatz
      else if (name === 'page_break') { out += flush(); if (i === 0 && parent === d.doc || list[i - 1]?.type.name === 'page_break' || list[i + 1]?.type.name === 'page_break') out += BREAK; else pageBreak = true }
      else if (name.endsWith('_list')) out += listBlock(n, c)
      else if (name === 'table') { out += flush() + table(n, c); if (list[i + 1] === undefined || /^(table|calc)$/.test(list[i + 1].type.name) || o.blocks?.[list[i + 1].type.name]) out += para('', '', { after: 0 }) }
      else { notes.add('blocks', name); if (n.textContent) out += para('', `<w:r>${text(n.textContent)}</w:r>`, { left: c.left }) }
    }
    return out
  }
  // [feature:doctoc]
  /** Verzeichnis als Feld TOC mit dem zuletzt bekannten Ergebnis; Word schreibt es auf Wunsch (Rechtsklick, Feld aktualisieren) neu */
  function tocXml(n: Node): string {
    const entries = n.attrs.entries as TocEntry[], all = headings(d.doc), at = (e: TocEntry) => { const pos = headingAt(d.doc, e); return pos === null ? -1 : all.findIndex(h => h.pos === pos) }
    const begin = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-${n.attrs.levels}" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`, end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
    if (!entries.length) return `<w:p>${begin}${end}</w:p>`
    const right = `<w:tab w:val="right" w:leader="dot" w:pos="${Math.round(geo.textW * TWIP)}"/>`
    // Mit Nummer wie in Word: Nummer, Tabulator, Titel; der Titel steht je Ebene etwas weiter rechts
    const tabs = (e: TocEntry) => e.h ? `<w:tabs><w:tab w:val="left" w:pos="${440 * (e.l + (e.l > 2 ? 1 : 0))}"/>${right}</w:tabs>` : e.p && set.tocTabs(e.l) ? `<w:tabs>${right}</w:tabs>` : ''
    return entries.map((e, i) => {
      const k = at(e), inner = `${e.h ? `<w:r>${text(e.h)}<w:tab/></w:r>` : ''}<w:r>${text(e.t)}</w:r>${e.p ? `<w:r><w:tab/></w:r><w:r><w:t>${e.p}</w:t></w:r>` : ''}`
      return `<w:p><w:pPr><w:pStyle w:val="${set.toc(e.l)}"/>${tabs(e)}</w:pPr>${i ? '' : begin}${k >= 0 ? `<w:hyperlink w:anchor="_Toc${200000 + k}" w:history="1">${inner}</w:hyperlink>` : inner}</w:p>`
    }).join('') + `<w:p>${end}</w:p>`
  }
  // [/feature:doctoc]
  function listBlock(list: Node, c: Ctx): string {
    const level = Math.min(8, c.level), left = c.left + LIST, kind = list.type.name
    // [feature:doclevels]
    const multi = kind === 'ordered_list' && list.attrs.numbering === 'multi', nest = multi && c.multi !== undefined && level > 0
    const made = () => multi ? (nest ? c.multi! : newMulti(list.attrs.order)) : kind === 'ordered_list' ? newList(level, list.attrs.order) : kind === 'bullet_list' ? bullets ||= newList(0, null) : 0
    // [feature:doclevels:else]
    // const made = () => kind === 'ordered_list' ? newList(level, list.attrs.order) : kind === 'bullet_list' ? bullets ||= newList(0, null) : 0
    // [/feature:doclevels]
    const id = made()
    let out = ''
    list.forEach(item => {
      const p = item.firstChild!, x = within({ ...c, width: c.width - 26 }, p), inner = inline(p, x), at = left + p.attrs.indent * INDENT
      const box = item.attrs.done !== undefined ? `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${item.attrs.done ? 1 : 0}"/><w14:checkedState w14:val="2611" w14:font="Segoe UI Symbol"/><w14:uncheckedState w14:val="2610" w14:font="Segoe UI Symbol"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:eastAsia="Segoe UI Symbol" w:cs="Segoe UI Symbol"/></w:rPr><w:t>${item.attrs.done ? '☑' : '☐'}</w:t></w:r></w:sdtContent></w:sdt><w:r><w:tab/></w:r>` : ''
      // [feature:doctrack]
      out += para(c.quote ? set.quote : 'ListParagraph', box + inner, { num: id ? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>` : undefined, left: at, hanging: LIST, align: p.attrs.align, ...(p.attrs.trk ? { trk: p.attrs.trk } : {}) })
      // [feature:doctrack:else]
      // out += para(c.quote ? set.quote : 'ListParagraph', box + inner, { num: id ? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>` : undefined, left: at, hanging: LIST, align: p.attrs.align })
      // [/feature:doctrack]
      // [feature:doclevels]
      out += blocks(item, { ...c, left, level: c.level + 1, width: c.width - 26, multi: multi ? id : undefined }, 1)
      // [feature:doclevels:else]
      // out += blocks(item, { ...c, left, level: c.level + 1, width: c.width - 26 }, 1)
      // [/feature:doclevels]
    })
    return out
  }

  // ---------------- Tabellen ----------------
  const tableXml = (grid: number[], left: number, look: { row: boolean; col: boolean }, rows: string, borders = '') =>
    `<w:tbl><w:tblPr><w:tblStyle w:val="dmOfficeTable"/><w:tblW w:w="${grid.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${left ? `<w:tblInd w:w="${left}" w:type="dxa"/>` : ''}${borders}<w:tblLayout w:type="fixed"/><w:tblLook w:val="${look.row ? (look.col ? '06A0' : '0620') : look.col ? '0680' : '0600'}" w:firstRow="${+look.row}" w:lastRow="0" w:firstColumn="${+look.col}" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr><w:tblGrid>${grid.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`
  const cellXml = (width: number, inner: string, x: { span?: number; merge?: 'restart' | 'continue'; bg?: string | null; bind?: string; borders?: string } = {}) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${(x.span ?? 1) > 1 ? `<w:gridSpan w:val="${x.span}"/>` : ''}${x.merge ? `<w:vMerge${x.merge === 'restart' ? ' w:val="restart"' : ''}/>` : ''}${x.borders ?? ''}${x.bg ? `<w:shd w:val="clear" w:color="auto" w:fill="${x.bg}"${x.bind ?? ''}/>` : ''}</w:tcPr>${inner}</w:tc>`

  function table(t: Node, c: Ctx): string {
    interface Spot { node: Node; col: number; cs: number; rs: number; row: number }
    const rows: Spot[][] = Array.from({ length: t.childCount }, () => []), taken: boolean[][] = rows.map(() => [])
    let cols = 1
    t.forEach((row, _, r) => {
      let col = 0
      row.forEach(node => {
        while (taken[r][col]) col++
        const cs = node.attrs.colspan, rs = Math.min(node.attrs.rowspan, rows.length - r), s: Spot = { node, col, cs, rs, row: r }
        for (let i = r; i < r + rs; i++) { rows[i].push(s); for (let k = col; k < col + cs; k++) taken[i][k] = true }
        col += cs; cols = Math.max(cols, col)
      })
    })
    const px: number[] = Array(cols).fill(0)
    for (const row of rows) for (const s of row) (s.node.attrs.colwidth as number[] | null)?.forEach((w, i) => { if (s.col + i < cols) px[s.col + i] ||= w })
    const room = Math.max(60, c.width), known = px.reduce((a, b) => a + b, 0), open = px.filter(w => !w).length
    const rest = open ? Math.max(40, (room - known) / open) : 0, all = known + rest * open, k = Math.min(1, room / all), grid = px.map(w => Math.round((w || rest) * k * TWIP))
    const isHead = (s: Spot) => s.node.type.name === 'table_header', first = rows[0].length > 0 && rows[0].every(isHead), firstCol = rows.every(r => r.some(s => s.col === 0 && isHead(s)))
    let heads = 0
    while (heads < rows.length && rows[heads].length && rows[heads].every(isHead)) heads++
    let xml = ''
    rows.forEach((row, r) => {
      row.sort((a, b) => a.col - b.col)
      let cells = '', at = 0
      const pad = (to: number) => { for (; at < to; at++) cells += cellXml(grid[at], para('', '')) }
      for (const s of row) {
        pad(s.col)
        const w = grid.slice(s.col, s.col + s.cs).reduce((a, b) => a + b, 0), merge = s.rs > 1 ? s.row === r ? 'restart' : 'continue' : undefined
        // Kopfzellen außerhalb der ersten Zeile und Spalte tragen ihr Aussehen selbst
        const own = isHead(s) && !(r < heads || (firstCol && s.col === 0)), bg = s.node.attrs.bg ? hex(s.node.attrs.bg) : own ? GRAY : null
        let inner = s.row === r ? blocks(s.node, { width: Math.max(40, w / TWIP - CELL_PAD), left: 0, level: 0, quote: false }) + flush() : para('', '')
        if (own) inner = bold(inner)
        cells += cellXml(w, inner || para('', ''), { span: s.cs, merge, bg, bind: set.cell(s.node, bg) }); at = s.col + s.cs
      }
      pad(cols)
      xml += `<w:tr><w:trPr><w:cantSplit/>${r < heads ? '<w:tblHeader/>' : ''}</w:trPr>${cells}</w:tr>`
    })
    return tableXml(grid, c.left, { row: first, col: firstCol }, xml)
  }
  /** Fett für Kopfzellen, die keine Vorlage fett macht */
  const bold = (xml: string) => xml.replace(/<w:r>(<w:rPr>)?((?:<w:rStyle [^>]*>)?(?:<w:rFonts [^>]*>)?)(<w:b\/><w:bCs\/>)?/g, (_, pr: string | undefined, a: string) => `<w:r><w:rPr>${a}<w:b/><w:bCs/>${pr ? '' : '</w:rPr>'}`)

  const EDGE = { solid: 'single', dashed: 'dashed', dotted: 'dotted', double: 'double' }
  /** Rahmen einer Zelle; inside: Seiten, die mitten in einem Verbund liegen */
  const edgesXml = (e: WordEdges | undefined, inside: string[]) => {
    const xml = (['top', 'left', 'bottom', 'right'] as const).map(k => { const x = inside.includes(k) ? undefined : e?.[k]; return x ? `<w:${k} w:val="${EDGE[x.css]}" w:sz="${x.css === 'double' ? 4 : x.w * 6}" w:space="0" w:color="${isHex(x.color) ? hex(x.color) : 'auto'}"/>` : '' }).join('')
    return xml && `<w:tcBorders>${xml}</w:tcBorders>`
  }
  function calc(t: WordTable, c: Ctx): string {
    // Ohne eigene Angabe zeichnet die Tabellenvorlage alle Linien: Was hier keine hat, steht ausdrücklich als „keine“ da
    const off = t.lines === 'rows' ? ['left', 'right', 'insideV'] : t.lines === 'none' ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'] : [], bare = off.length ? `<w:tblBorders>${off.map(k => `<w:${k} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`).join('')}</w:tblBorders>` : ''
    const keep = t.cols.map((x, i) => x.internal ? -1 : i).filter(i => i >= 0)
    if (!keep.length || !t.rows.length) return ''
    const sum = keep.reduce((s, i) => s + (t.cols[i].width || 1), 0), grid = keep.map(i => Math.max(150, Math.round((t.cols[i].width || 1) / sum * c.width * TWIP))), head = t.head ?? 0
    const under = (r: number, i: number): [number, number] | null => { for (let y = r; y >= 0; y--) for (let x = i; x >= 0; x--) { const s = t.rows[y][x]?.span; if (s && y + s[0] > r && x + s[1] > i) return [y, x] } return null }, joined = t.rows.some(row => row.some(x => x?.span))
    return tableXml(grid, c.left, { row: head > 0, col: false }, t.rows.map((row, r) => `<w:tr><w:trPr><w:cantSplit/>${r < head ? '<w:tblHeader/>' : ''}</w:trPr>${keep.map((i, k) => {
      const from = joined ? under(r, i) : null, size = from && t.rows[from[0]][from[1]]!.span!, parts = size ? keep.filter(x => x >= from[1] && x < from[1] + size[1]) : [i]
      if (parts[0] !== i) return ''
      const x = from ? t.rows[from[0]][from[1]] : row[i], first = !from || from[0] === r, wide = parts.reduce((s, _, n) => s + grid[k + n], 0), pr = x ? (x.bold || (r > 0 && r < head) ? '<w:b/><w:bCs/>' : '') + (x.italic ? '<w:i/><w:iCs/>' : '') + (isHex(x.color) ? `<w:color w:val="${hex(x.color!)}"/>` : '') : ''
      return cellXml(wide, para('', first && x?.text ? `<w:r>${pr && `<w:rPr>${pr}</w:rPr>`}${text(x.text)}</w:r>` : '', { align: x?.align && x.align !== 'left' ? x.align : null }), { bg: isHex(x?.bg) ? hex(x!.bg!) : r > 0 && r < head ? GRAY : null, span: parts.length, merge: size && size[0] > 1 ? first ? 'restart' : 'continue' : undefined, borders: edgesXml(x?.edges, [...(first ? [] : ['top']), ...(from && size && from[0] + size[0] - 1 > r ? ['bottom'] : [])]) })
    }).join('')}</w:tr>`).join(''), bare)
  }

  // [feature:doccomments]
  const body = blocks(d.doc, { width: geo.textW, left: 0, level: 0, quote: false }) + flush() + (openC.length ? `<w:p>${openC.map(endC).join('')}</w:p>` : '')
  // [feature:doccomments:else]
  // const body = blocks(d.doc, { width: geo.textW, left: 0, level: 0, quote: false }) + flush()
  // [/feature:doccomments]
  const NS = `xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${OFFICE}drawingml/2006/wordprocessingDrawing" xmlns:a="${OFFICE}drawingml/2006/main" xmlns:pic="${OFFICE}drawingml/2006/picture" xmlns:mc="${OFFICE}markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14"`
  // [feature:dochead]
  const bands: [string, string, string][] = []
  const band = (kind: 'header' | 'footer', b: Band | null) => {
    if (emptyBand(b)) return ''
    const name = `${kind}1.xml`
    bands.push([`word/${name}`, bandXml(kind === 'header' ? 'hdr' : 'ftr', b!, Math.round(geo.textW * TWIP)), kind])
    return `<w:${kind}Reference w:type="default" r:id="${rel(kind, name)}"/>`
  }
  const refs = band('header', d.doc.attrs.head) + band('footer', d.doc.attrs.foot)
  // [feature:dochead:else]
  // const refs = ''
  // const bands: [string, string, string][] = []
  // [/feature:dochead]
  // [feature:docfootnote]
  if (foot.length) rel('footnotes', 'footnotes.xml')
  const footXml = `${HEAD}<w:footnotes xmlns:w="${W}"><w:footnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="1"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${foot.map((x, i) => `<w:footnote w:id="${i + 2}"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r>${text(' ' + x)}</w:r></w:p></w:footnote>`).join('')}</w:footnotes>`
  // [/feature:docfootnote]
  // [feature:doccomments]
  const pid = (i: number) => (0x20000000 + i).toString(16).toUpperCase().padStart(8, '0')
  const iso = (at?: string) => { const t = at ? Date.parse(at) : NaN; return Number.isNaN(t) ? '' : ` w:date="${new Date(t).toISOString().replace(/\.\d+Z$/, 'Z')}"` }
  if (wcom.length) { rel('comments', 'comments.xml'); rels.push(`<Relationship Id="rId${rels.length + 10}" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>`) }
  const comXml = `${HEAD}<w:comments xmlns:w="${W}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">${wcom.map(x => `<w:comment w:id="${x.wid}" w:author="${escAttr(x.r.by ?? '')}"${iso(x.r.at)} w:initials="${escAttr((x.r.by ?? '').split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 4).toUpperCase())}"><w:p w14:paraId="${pid(x.wid)}"><w:r><w:annotationRef/></w:r><w:r>${text(x.r.t)}</w:r></w:p></w:comment>`).join('')}</w:comments>`
  const comEx = `${HEAD}<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">${wcom.map(x => `<w15:commentEx w15:paraId="${pid(x.wid)}"${x.parent !== undefined ? ` w15:paraIdParent="${pid(x.parent)}"` : ''} w15:done="${x.done ? 1 : 0}"/>`).join('')}</w15:commentsEx>`
  // [/feature:doccomments]
  // [feature:docpage]
  const sect = `<w:sectPr>${refs}${pageXml(d.doc.attrs.page)}</w:sectPr>`
  // [feature:docpage:else]
  // const sect = `<w:sectPr>${refs}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1410" w:right="1410" w:bottom="1410" w:left="1410" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`
  // [/feature:docpage]
  let numOf = (i: number) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i + 1}"/></w:num>`
  const files: [string, string | Uint8Array][] = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PACK}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(EXT).map(([mime, e]) => `<Default Extension="${e}" ContentType="${mime}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="${ML}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${ML}styles+xml"/><Override PartName="/word/settings.xml" ContentType="${ML}settings+xml"/>${lists.length ? `<Override PartName="/word/numbering.xml" ContentType="${ML}numbering+xml"/>` : ''}${bands.map(([f, , k]) => `<Override PartName="/${f}" ContentType="${ML}${k}+xml"/>`).join('')}${foot.length ? `<Override PartName="/word/footnotes.xml" ContentType="${ML}footnotes+xml"/>` : ''}${wcom.length ? `<Override PartName="/word/comments.xml" ContentType="${ML}comments+xml"/><Override PartName="/word/commentsExtended.xml" ContentType="${ML}commentsExtended+xml"/>` : ''}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PACK}relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${HEAD}<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`],
    ['word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="${PACK}relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/settings" Target="settings.xml"/>${lists.length ? `<Relationship Id="rId3" Type="${R}/numbering" Target="numbering.xml"/>` : ''}${rels.join('')}</Relationships>`],
    ['word/styles.xml', styles(o.lang === 'en' ? 'en-US' : 'de-DE')],
    // [feature:doctrack]
    ['word/settings.xml', `${HEAD}<w:settings xmlns:w="${W}">${d.doc.attrs.track ? '<w:trackRevisions/>' : ''}<w:defaultTabStop w:val="708"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`],
    // [feature:doctrack:else]
    // ['word/settings.xml', `${HEAD}<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="708"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`],
    // [/feature:doctrack]
    ...(lists.length ? [['word/numbering.xml', `${HEAD}<w:numbering xmlns:w="${W}">${lists.join('')}${lists.map((_, i) => numOf(i)).join('')}</w:numbering>`] as [string, string]] : []),
    ...bands.map(([f, xml]) => [f, xml] as [string, string]), // [feature:dochead]
    ...(foot.length ? [['word/footnotes.xml', footXml] as [string, string]] : []), // [feature:docfootnote]
    ...(wcom.length ? [['word/comments.xml', comXml], ['word/commentsExtended.xml', comEx]] as [string, string][] : []), // [feature:doccomments]
    ...media,
  ]
  return { data: await makeZip(files), notes: notes.list() }
}
// [feature:docpage]
/** Papier in Twips (Word-Maße: 1 mm = 56,693 Twips); die Größen aus der Tabelle der Papierformate sind genau */
const TWIPS: Record<string, [number, number]> = { a4: [11906, 16838], a5: [8391, 11906], letter: [12240, 15840] }
export const mmToTwip = (mm: number) => Math.round(mm * 56.6929)
function pageXml(page: PageSetup | null): string {
  const size = page?.size ?? 'a4', [w0, h0] = TWIPS[size] ?? TWIPS.a4, land = !!page?.land, m = (page?.m ?? [25, 25, 25, 25]).map(mmToTwip)
  return `<w:pgSz w:w="${land ? h0 : w0}" w:h="${land ? w0 : h0}"${land ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${m[0]}" w:right="${m[1]}" w:bottom="${m[2]}" w:left="${m[3]}" w:header="708" w:footer="708" w:gutter="0"/>`
}
// [/feature:docpage]

// [feature:dochead]
/** Kopf- oder Fußzeile: eine Zeile mit Text links, in der Mitte und rechts; Seitenzahlen sind Felder, die Word selbst fortschreibt */
function bandXml(tag: 'hdr' | 'ftr', b: Band, width: number): string {
  const pr = '<w:rPr><w:color w:val="605E5C"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>'
  const part = (s: string) => s.split(/(\{pages\}|\{page\})/).map(x => !x ? '' : x === '{page}' ? `<w:fldSimple w:instr=" PAGE "><w:r>${pr}<w:t>1</w:t></w:r></w:fldSimple>` : x === '{pages}' ? `<w:fldSimple w:instr=" NUMPAGES "><w:r>${pr}<w:t>1</w:t></w:r></w:fldSimple>`
    : `<w:r>${pr}<w:t xml:space="preserve">${escAttr(x)}</w:t></w:r>`).join('')
  const tab = `<w:r>${pr}<w:tab/></w:r>`, wide = !!(b.c || b.r)
  const space = '<w:spacing w:before="0" w:after="0"/>'
  return `${HEAD}<w:${tag} xmlns:w="${W}"><w:p><w:pPr><w:tabs><w:tab w:val="center" w:pos="${Math.round(width / 2)}"/><w:tab w:val="right" w:pos="${width}"/></w:tabs>${space}</w:pPr>${part(b.l)}${wide ? tab + part(b.c) + tab + part(b.r) : ''}</w:p></w:${tag}>`
}
// [/feature:dochead]
const isHex = (v: string | undefined) => !!v && /^#[0-9a-f]{6}$/i.test(v)

/** Eine Nummerierung mit allen neun Ebenen, damit sich Punkte in Word ein- und ausrücken lassen. start null: Aufzählung. */
// [feature:doclevels]
const pathText = (l: number) => Array.from({ length: l + 1 }, (_, i) => `%${i + 1}`).join('.') + '.'
const abstractMulti = (id: number, start: number) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${Array.from({ length: 9 }, (_, l) =>
  `<w:lvl w:ilvl="${l}"><w:start w:val="${l === 0 ? start : 1}"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${pathText(l)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + l * 360}" w:hanging="${540 + l * 180}"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>`
/** Überschriften heißen 1., 1.1 und 1.1.1, wie der Editor und .odt sie zeigen */
let headText = pathText
/** Kennung der Vorlage einer Überschrift, für die Ebenen der Nummerierung */
let headStyle = (l: number): string => `Heading${l}`
/** Nennt die Vorlage der Überschrift schon selbst eine Nummerierung? Zwei Ebenen dürfen nicht auf dieselbe Vorlage zeigen. */
let headOwn = (_l: number): boolean => false
let headDeep = 4
const abstractHeads = (id: number) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${Array.from({ length: 9 }, (_, l) =>
  `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="decimal"/>${l < headDeep && !headOwn(l + 1) ? `<w:pStyle w:val="${headStyle(l + 1)}"/>` : ''}<w:lvlText w:val="${headText(l)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${432 + l * 144}" w:hanging="${432 + l * 144}"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>`
// [/feature:doclevels]
const abstract = (id: number, level: number, start: number | null) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, l) =>
  `<w:lvl w:ilvl="${l}"><w:start w:val="${l === level && start !== null ? start : 1}"/><w:numFmt w:val="${start === null ? 'bullet' : 'decimal'}"/><w:lvlText w:val="${start === null ? '•◦▪'[l % 3] : `%${l + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${LIST * (l + 1)}" w:hanging="${LIST}"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>`

function styles(lang: string): string {
  const p = (id: string, name: string, ppr: string, rpr: string, more = '<w:basedOn w:val="Normal"/>') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${more}<w:qFormat/>${ppr && `<w:pPr>${ppr}</w:pPr>`}${rpr && `<w:rPr>${rpr}</w:rPr>`}</w:style>`
  const size = (pt: number) => `<w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/>`, next = '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'
  const h = (l: number, pt: number, before: number, color: string) => p(`Heading${l}`, `heading ${l}`, `<w:keepNext/><w:keepLines/><w:spacing w:before="${before * 20}" w:after="160" w:line="264" w:lineRule="auto"/><w:outlineLvl w:val="${l - 1}"/>`, `<w:b/><w:bCs/>${color && `<w:color w:val="${color}"/>`}${size(pt)}`, next)
  const SPACE_TEXT = '<w:spacing w:after="160" w:line="302" w:lineRule="auto"/>', SPACE_TITLE = '<w:spacing w:after="240" w:line="264" w:lineRule="auto"/>'
  return `${HEAD}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>${size(11)}<w:lang w:val="${lang}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>${SPACE_TEXT}</w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
    + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + p('Title', 'Title', `<w:keepNext/>${SPACE_TITLE}`, `<w:b/><w:bCs/>${size(26)}`, next)
    + h(1, 19, 10, '0B3A75') + h(2, 15, 8, '0B3A75') + h(3, 12.5, 6, '') + h(4, 11, 4, '484644')
    + p('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="9DC3EE"/></w:pBdr>', '<w:color w:val="484644"/>')
    // [feature:doctoc]
    + [1, 2, 3, 4].map(l => p(`TOC${l}`, `toc ${l}`, `<w:spacing w:after="60"/>${l > 1 ? `<w:ind w:left="${(l - 1) * 240}"/>` : ''}`, '')).join('')
    // [/feature:doctoc]
    + p('ListParagraph', 'List Paragraph', '<w:spacing w:after="60"/>', '') + p('ListContinue', 'List Continue', '<w:spacing w:after="60"/>', '')
    + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1565C0"/><w:u w:val="single"/></w:rPr></w:style>'
    + `<w:style w:type="table" w:customStyle="1" w:styleId="dmOfficeTable"><w:name w:val="dmOffice Table"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:tblPr><w:tblBorders>${LINES}</w:tblBorders><w:tblCellMar><w:top w:w="75" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="75" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>${['firstRow', 'firstCol'].map(t => `<w:tblStylePr w:type="${t}"><w:rPr><w:b/><w:bCs/></w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${GRAY}"/></w:tcPr></w:tblStylePr>`).join('')}</w:style></w:styles>`
}

/** Im Browser neu zeichnen: Dabei gilt die Drehung aus der Bilddatei */
async function browserConvert(f: DocFile): Promise<DocFile | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return null
  const bmp = await createImageBitmap(new Blob([bytes(f) as BlobPart], { type: f.mime })), canvas = document.createElement('canvas')
  canvas.width = bmp.width; canvas.height = bmp.height
  canvas.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close()
  const mime = f.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png', blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok, mime, .92))
  return blob && { name: f.name, mime: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) }
}
