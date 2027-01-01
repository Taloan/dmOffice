// Word-Datei lesen. Verweise auf andere Dateien und Adressen werden nie abgerufen.
import { toBase64 } from '../doc/images.ts'
import { byteSize, type Doc, type DocFile, type Files, newFileId, writeDoc } from '../doc/format.ts'
import { FONTS, MAX_INDENT, safeHref, schema } from '../doc/schema.ts'
import { type Comments, MAX_DOC_COMMENTS } from '../doc/commentStore.ts' // [feature:doccomments]
import { MAX_COMMENT, MAX_REPLIES, newCommentId } from '../comments.ts' // [feature:doccomments]
import { entry, MAX_TOC, MAX_TOC_TEXT, type TocEntry, tocMax } from '../doc/toc.ts' // [feature:doctoc]
import { geometry } from '../doc/setup.ts'
import { MARGIN, okPage, type Paper, PAPER_NAMES, type PageSetup, tidyPage } from '../doc/setup.ts' // [feature:docpage]
import { type Band, emptyBand, MAX_BAND } from '../doc/setup.ts' // [feature:dochead]
import { newTrackId, okAt } from '../doc/trackChanges.ts' // [feature:doctrack]
import { attr, scan, xmlText } from '../xlsx/xml.ts'
import { relations } from '../xlsx/rels.ts'
import { openZip } from '../xlsx/zip.ts'
import { DocxError, type DocxLimits, LIMITS, type Note, Notes } from './notes.ts'
import { bandLosses, type BandLook } from './known.ts' // [feature:dochead]
import { tocLoss } from './known.ts' // [feature:doctoc]
import { BLOCKS, CHARS, check, fieldLoss, INLINE, layoutLosses, levelLosses, LOOK, line as drawn, oldPictureLosses, OWN_STYLE, ownBorders, ownPadding, ownQuote, ownRule, SAME, PARAS, partLosses, pictureLosses,
  propertyLosses, RUN, sectionLosses, settingLosses, type Space, tableLosses, tell } from './known.ts'
import { CELL_PAD, type El, EMU, find, INDENT, kid, kids, num, on, path, picture, tree, TWIP, val } from './tree.ts'

export interface ImportOptions {
  /** Bilder verkleinern und fremde Formate umwandeln: readImage aus doc/images.ts. Ohne Angabe bleiben sie, wie sie sind. */
  readImage?: (file: File) => Promise<DocFile | null>
  /** false: ohne Bilder öffnen, wenn das Dokument sonst zu groß ist */
  images?: boolean
  limits?: DocxLimits
}
/** text: fertiger Inhalt der .dmdoc */
export interface ImportedDoc { doc: Doc; text: string; notes: Note[] }

interface Mark { type: string; attrs?: Record<string, unknown> }
interface J { type: string; attrs?: Record<string, unknown>; content?: J[]; marks?: Mark[]; text?: string; /** Einzüge und Abstände der Datei, nur für die Meldungen */ src?: Space; at?: number }
/** Zeichenformat; null hebt eine Vorgabe auf, undefined sagt nichts */
interface R { font?: string | null; size?: number; color?: string | null; mark?: string | null; b?: boolean; i?: boolean; u?: boolean; s?: boolean; va?: 'sup' | 'sub' | null; hide?: boolean; fx?: boolean; lang?: string }
interface P { align?: string; left?: number; hang?: number; first?: number; right?: number; before?: number; after?: number; line?: number | null; ctx?: boolean; keepNext?: boolean; keepLines?: boolean; borders?: El; numId?: string; lvl?: number; outline?: number; breakBefore?: boolean; border?: boolean; tabs?: boolean }
interface Style { id: string; type: string; name: string; based?: string; r: R; p: P; el: El }
interface Level { fmt: string; text: string; start: number; left?: number; hang?: number; first?: number; pStyle?: string; el: El }
type Kind = { t: 'paragraph' } | { t: 'title' } | { t: 'heading'; level: number } | { t: 'quote' }
interface ListInfo { k: 'bullet' | 'ordered' | 'check'; key: string; lvl: number; n: number; done: boolean; /** 1.1.1 */ multi?: boolean }
/** Ein Absatz oder Block auf dem Weg in die Listen und Zitate */
interface Item { nodes: J[]; left: number; list?: ListInfo; cont?: boolean; table?: boolean; quote?: boolean }
type Part = J | 'break' | 'rule'

const HEX = /^[0-9a-f]{6}$/i
/** Was ein Objekt von den Zeichen seines Laufs behält */
const HIGHLIGHT: Record<string, string> = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff' }
const KNOWN = new Map(FONTS.map(f => [f[0].toLowerCase(), f[0]]))
/** Kästchen als Aufzählungszeichen: gedruckte Checkliste */
const BOX = /^[☐□❑❒]$/
const SYMBOL: Record<string, string> = { F0FC: '✓', F0FB: '✗', F0FE: '☑', F0FD: '☒', F0A8: '☐', F06F: '☐', F071: '☐', F072: '☐', F0B7: '•', F0A7: '▪', F0D8: '➢', F0E0: '→', F0DF: '←', F0E8: '➔', F04A: '☺', F04C: '☹', F028: '☎', F02A: '✉' }
const JC: Record<string, string> = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' }
const MAX_COLS = 200, MAX_CELLS = 300_000

export async function readDocx(data: Uint8Array, o: ImportOptions = {}): Promise<ImportedDoc> {
  const limits = o.limits ?? LIMITS, zip = openZip(data, { ...limits, cells: 0 }), notes = new Notes(), left: { n: number; deep?: boolean } = { n: limits.elements }
  const parse = (d: Uint8Array) => {
    const t = tree(d, left, limits.depth)
    return t
  }
  const load = async (p: string | undefined) => { const d = p ? await zip.read(p) : null; return d ? parse(d) : undefined }
  const main = [...(await relations(zip, '')).values()].find(r => r.type === 'officeDocument')?.target ?? 'word/document.xml'
  if (zip.has('mimetype') || /^(xl|ppt)\//i.test(main)) throw new DocxError('oldFormat')
  const whole = await load(main), body = kid(whole, 'body')
  if (!body) throw new DocxError('broken')
  const rels = await relations(zip, main)
  const part = (type: string) => [...rels.values()].find(r => r.type === type && !r.external)?.target
  if (zip.names.some(n => n.endsWith('vbaproject.bin'))) notes.add('macros')
  // Angaben zum Dokument und Teile der Datei, die nicht übernommen werden
  partLosses(notes, zip.names, main)

  // [feature:docfootnote]
  // Fußnoten und Endnoten: Text ohne Formatierung, nur der erste Teil bis 2000 Zeichen
  const rich = new Set<string>()
  const noteTexts = async (type: string, tag: string) => {
    const out = new Map<string, string>(), root = await load(part(type))
    for (const f of kids(root, tag)) {
      const id = attr(f.a, 'w:id'), kind = attr(f.a, 'w:type')
      if (!id || (kind && kind !== 'normal')) continue
      const raw = kids(f, 'p').map(p => find(p, 't').map(t => t.t).join('')), s = raw.join(' ').replace(/\s+/g, ' ').trim().slice(0, 2000)
      if (s) out.set(id, s)
      if (s && (raw.length > 1 || raw.join('').length > 2001 || f.k.some(x => x.n !== 'p') || kids(f, 'p').some(p => p.k.some(x => x.n === 'pPr' ? x.k.length : x.n !== 'r' || !kid(x, 'footnoteRef') && !kid(x, 'endnoteRef') && x.k.some(y => y.n !== 't' && y.n !== 'lastRenderedPageBreak'))))) rich.add(tag + id)
    }
    return out
  }
  const footTexts = await noteTexts('footnotes', 'footnote'), endTexts = await noteTexts('endnotes', 'endnote')
  // [/feature:docfootnote]
  // [feature:doccomments]
  // Kommentare: Beiträge aus comments.xml; Antworten (commentsExtended) hängen am Kommentar. Nur Kommentare mit markiertem Text bleiben.
  const found: Comments = {}, wordIds = new Set<string>(), byWord = new Map<string, string>(), openC = new Set<string>()
  /** Anfang oder Ende eines Kommentars: steht im Absatz, aber auch zwischen Absätzen, Tabellenzeilen und Zellen */
  const range = (x: El) => { const id = byWord.get(attr(x.a, 'w:id') ?? ''); if (!id) return; if (x.n === 'commentRangeStart') openC.add(id); else openC.delete(id) }
  {
    const root = await load(part('comments')), ex = await load(part('commentsExtended')), meta = new Map<string, { parent?: string; done: boolean }>()
    for (const x of kids(ex, 'commentEx')) { const id = attr(x.a, 'w15:paraId'); if (id) meta.set(id, { parent: attr(x.a, 'w15:paraIdParent'), done: attr(x.a, 'w15:done') === '1' || attr(x.a, 'w15:done') === 'true' }) }
    const list = kids(root, 'comment').slice(0, MAX_DOC_COMMENTS * 4).flatMap(c => {
      const ps = kids(c, 'p'), id = attr(c.a, 'w:id'), t = ps.map(p => find(p, 't').map(y => y.t).join('')).join('\n').trim().slice(0, MAX_COMMENT)
      const date = attr(c.a, 'w:date'), by = (attr(c.a, 'w:author') ?? '').slice(0, 200), para = attr(ps[ps.length - 1]?.a ?? '', 'w14:paraId')
      return id && t ? [{ id, t, by, at: date && !Number.isNaN(Date.parse(date)) ? date : undefined, para, ...(para ? meta.get(para) : {}) }] : []
    })
    const paraOf = new Map(list.filter(x => x.para).map(x => [x.para!, x])), top = (x: typeof list[number]): typeof list[number] => { let y = x; for (let i = 0; i < 20 && y.parent && paraOf.has(y.parent); i++) y = paraOf.get(y.parent)!; return y }
    const idOf = new Map<string, string>()
    if (kids(root, 'comment').some(c => c.k.some(x => x.n !== 'p') || kids(c, 'p').some(p => p.k.some(x => x.n !== 'pPr' && x.n !== 'r') || kids(p, 'r').some(r => r.k.some(x => !/^(rPr|t|annotationRef|lastRenderedPageBreak|br|tab)$/.test(x.n)) || kid(r, 'rPr')?.k.some(x => /^(b|i|u|strike|color|highlight|vertAlign)$/.test(x.n) && val(x) !== 'none' && on(x)))))) notes.add('other', '#commentFormat')
    for (const x of list) wordIds.add(x.id)
    for (const x of list) if (!x.parent || !paraOf.has(x.parent)) { if (Object.keys(found).length >= MAX_DOC_COMMENTS) continue; const id = newCommentId(); idOf.set(x.id, id); found[id] = { id, t: x.t, ...(x.by ? { by: x.by } : {}), ...(x.at ? { at: x.at } : {}), ...(x.done ? { done: true as const } : {}) }; byWord.set(x.id, id) }
    for (const x of list) if (x.parent && paraOf.has(x.parent)) { const to = idOf.get(top(x).id), c = to && found[to]; if (c && Object.keys(c.r ?? {}).length < MAX_REPLIES) c.r = { ...c.r, [newCommentId()]: { t: x.t, ...(x.by ? { by: x.by } : {}), ...(x.at ? { at: x.at } : {}) } } }
  }
  /** Kommentare, deren Text im Dokument vorkommt; fehlt bei einem die Stelle, bleibt der Hinweis */
  const anchored = (content: J[]): Comments | null => {
    const live = new Set<string>(), walk = (n: J) => { for (const m of n.marks ?? []) if (m.type === 'comment' && m.attrs) live.add(String(m.attrs.id)); for (const c of n.content ?? []) walk(c) }
    content.forEach(walk)
    const keep = Object.fromEntries(Object.entries(found).filter(([k]) => live.has(k)))
    if (Object.keys(keep).length < Object.keys(found).length) notes.add('comments')
    return Object.keys(keep).length ? keep : null
  }
  // [feature:doccomments:else]
  // const anchored = (_c: J[]): null => null
  // [/feature:doccomments]
  // ---------------- Formatvorlagen ----------------
  const themeRoot = await load(part('theme')), fontScheme = path(themeRoot, 'themeElements', 'fontScheme')
  const themeFont = (t: string, script = 'latin') => attr(path(fontScheme, /^major/i.test(t) ? 'majorFont' : 'minorFont', script)?.a ?? '', 'typeface') || null
  function readR(e: El | undefined): R {
    const r: R = {}
    for (const x of e?.k ?? []) {
      const v = val(x)
      if (x.n === 'rFonts') {
        const t = attr(x.a, 'w:asciiTheme')
        let f = t ? themeFont(t) : attr(x.a, 'w:ascii') ?? attr(x.a, 'w:hAnsi')
        if (f) r.font = f
      }
      else if (x.n === 'sz') {
        const n = num(v); if (n) r.size = Math.min(200, Math.max(4, n / 2))
      }
      else if (x.n === 'color') r.color = v && HEX.test(v) ? '#' + v.toLowerCase() : null
      else if (x.n === 'highlight') { if (v && v !== 'none') r.mark = HIGHLIGHT[v] ?? null; else r.mark ??= null }
      else if (x.n === 'shd') { const f = attr(x.a, 'w:fill'); if (!kid(e, 'highlight') || val(kid(e, 'highlight')) === 'none') r.mark = f && HEX.test(f) ? '#' + f.toLowerCase() : null }
      else if (x.n === 'b') r.b = on(x)
      else if (x.n === 'i') r.i = on(x)
      else if (x.n === 'u') r.u = v !== 'none' && v !== undefined
      else if (x.n === 'strike' || x.n === 'dstrike') r.s = on(x) || (x.n === 'dstrike' && r.s)
      else if (x.n === 'vertAlign') r.va = v === 'superscript' ? 'sup' : v === 'subscript' ? 'sub' : null
      else if (x.n === 'vanish') r.hide = on(x)
      else if (x.n === 'lang') r.lang = v
      else if (/^(caps|smallCaps|outline|shadow|emboss|imprint)$/.test(x.n)) r.fx ||= on(x)
    }
    return r
  }
  function readP(e: El | undefined): P {
    const p: P = {}, jc = val(kid(e, 'jc')), ind = kid(e, 'ind'), np = kid(e, 'numPr'), pb = kid(e, 'pBdr'), sp = kid(e, 'spacing')
    if (jc) p.align = JC[jc] ?? 'left'
    if (ind) {
      p.left = num(attr(ind.a, 'w:left') ?? attr(ind.a, 'w:start'))
      p.hang = num(attr(ind.a, 'w:hanging')) ?? (attr(ind.a, 'w:firstLine') !== undefined ? 0 : undefined)
      p.first = p.hang ? -p.hang : num(attr(ind.a, 'w:firstLine')) ?? (p.hang === 0 ? 0 : undefined)
      p.right = num(attr(ind.a, 'w:right') ?? attr(ind.a, 'w:end'))
    }
    if (sp) {
      const gap = (n: string) => /^(1|true|on)$/.test(attr(sp.a, `w:${n}Autospacing`) ?? '') ? 280 : num(attr(sp.a, `w:${n}Lines`)) ? num(attr(sp.a, `w:${n}Lines`))! * 2.4 : num(attr(sp.a, 'w:' + n)), line = num(attr(sp.a, 'w:line'))
      p.before = gap('before'); p.after = gap('after')
      if (line !== undefined) p.line = /^(exact|atLeast)$/.test(attr(sp.a, 'w:lineRule') ?? '') ? null : line
    }
    p.ctx = on(kid(e, 'contextualSpacing')); p.keepNext = on(kid(e, 'keepNext')); p.keepLines = on(kid(e, 'keepLines'))
    if (pb) p.borders = pb
    if (np) { p.numId = val(kid(np, 'numId')); p.lvl = num(val(kid(np, 'ilvl'))) }
    p.outline = num(val(kid(e, 'outlineLvl')))
    p.breakBefore = on(kid(e, 'pageBreakBefore'))
    if (pb) p.border = ['top', 'bottom', 'between'].some(n => { const v = val(kid(pb, n)); return v && v !== 'none' && v !== 'nil' })
    if (kid(e, 'tabs')) p.tabs = kids(kid(e, 'tabs'), 'tab').some(t => val(t) !== 'clear')
    return p
  }
  const over = <T extends object>(...list: T[]): T => { const out = {} as any; for (const x of list) for (const [k, v] of Object.entries(x)) if (v !== undefined) out[k] = v; return out }
  const styleRoot = await load(part('styles')), styles = new Map<string, Style>(), base: Record<string, string> = {}
  for (const e of kids(styleRoot, 'style')) {
    const id = attr(e.a, 'w:styleId') ?? '', type = attr(e.a, 'w:type') ?? 'paragraph'
    styles.set(id, { id, type, name: (val(kid(e, 'name')) ?? id).toLowerCase(), based: val(kid(e, 'basedOn')), r: readR(kid(e, 'rPr')), p: readP(kid(e, 'pPr')), el: e })
    if (/^(1|true|on)$/.test(attr(e.a, 'w:default') ?? '')) base[type] = id
  }
  /** Unbekannte Angaben in Vorlagen melden, sobald ein Text sie benutzt */
  let told = new Set<string>()
  const useStyle = (id: string | undefined, part: 'pPr' | 'rPr') => {
    if (!told.has(part)) { told.add(part); for (const x of path(defaults, part + 'Default', part)?.k ?? []) check(notes, part === 'pPr' ? PARAS : CHARS, x) }
    if (!id || told.has(part + id)) return
    told.add(part + id)
    for (const s of chain(id)) for (const x of kid(s.el, part)?.k ?? []) check(notes, part === 'pPr' ? PARAS : CHARS, x)
    const s = styles.get(id)
    if (s && id !== base[s.type] && !OWN_STYLE.test(s.name)) notes.add('styleNames', val(kid(s.el, 'name')) ?? id)
  }
  const defaults = kid(styleRoot, 'docDefaults'), r0 = over<R>({ size: 10 }, readR(path(defaults, 'rPrDefault', 'rPr'))), p0 = readP(path(defaults, 'pPrDefault', 'pPr'))
  /** Vorlage und ihre Grundlagen, von der Grundlage zur Vorlage */
  const chains = new Map<string, Style[]>()
  function chain(id: string | undefined): Style[] {
    if (!id) return []
    let c = chains.get(id)
    if (!c) {
      c = []
      for (let s = styles.get(id), seen = new Set<Style>(); s && !seen.has(s); s = s.based ? styles.get(s.based) : undefined) { seen.add(s); c.unshift(s) }
      chains.set(id, c)
    }
    return c
  }
  const merged = new Map<string, { r: R; p: P }>()
  const styled = (id: string | undefined) => {
    let m = merged.get(id ?? '')
    if (!m) { const c = chain(id); merged.set(id ?? '', m = { r: over<R>(...c.map(s => s.r)), p: over<P>(...c.map(s => s.p)) }) }
    return m
  }
  function kindOf(id: string | undefined, p: P): Kind {
    for (const s of [...chain(id)].reverse()) {
      if (s.name === 'title') return { t: 'title' }
      if (/^((intense |dmoffice )?quote)$/.test(s.name)) return { t: 'quote' }
      const h = /^heading ([1-9])$/.exec(s.name)
      if (h) return { t: 'heading', level: Math.min(maxLevel, +h[1]) }
    }
    return p.outline !== undefined && p.outline < 9 ? { t: 'heading', level: Math.min(maxLevel, p.outline + 1) } : { t: 'paragraph' }
  }

  // ---------------- Nummerierungen ----------------
  const numbering = await load(part('numbering')), abstracts = new Map<string, El>(), nums = new Map<string, { abs: string; levels: Map<number, Level>; restart: Map<number, number>; used: boolean }>()
  for (const e of kids(numbering, 'abstractNum')) abstracts.set(attr(e.a, 'w:abstractNumId') ?? '', e)
  const readLevel = (e: El): Level => {
    const ind = path(e, 'pPr', 'ind'), text = val(kid(e, 'lvlText')) ?? ''
    return { el: e, first: num(attr(ind?.a ?? '', 'w:firstLine')), fmt: val(kid(e, 'numFmt')) ?? 'decimal', text, start: num(val(kid(e, 'start'))) ?? 1, left: num(attr(ind?.a ?? '', 'w:left') ?? attr(ind?.a ?? '', 'w:start')), hang: num(attr(ind?.a ?? '', 'w:hanging')), pStyle: val(kid(e, 'pStyle')) }
  }
  for (const e of kids(numbering, 'num')) {
    let abs = val(kid(e, 'abstractNumId')) ?? ''
    // Listenvorlage: Die Ebenen stehen bei der Nummerierung, auf die sie zeigt
    const link = val(kid(abstracts.get(abs), 'numStyleLink'))
    if (link) { const to = styles.get(link)?.p.numId, n = kids(numbering, 'num').find(x => attr(x.a, 'w:numId') === to); abs = val(kid(n, 'abstractNumId')) ?? abs }
    const levels = new Map<number, Level>(), restart = new Map<number, number>()
    for (const l of kids(abstracts.get(abs), 'lvl')) levels.set(num(attr(l.a, 'w:ilvl')) ?? 0, readLevel(l))
    for (const x of kids(e, 'lvlOverride')) {
      const l = num(attr(x.a, 'w:ilvl')) ?? 0, s = num(val(kid(x, 'startOverride')))
      if (kid(x, 'lvl')) levels.set(l, readLevel(kid(x, 'lvl')!))
      if (s !== undefined) restart.set(l, s)
    }
    nums.set(attr(e.a, 'w:numId') ?? '', { abs, levels, restart, used: false })
  }
  // [feature:doclevels]
  let headNum = false
  // [feature:doclevels:else]
  // const headNum = false
  // [/feature:doclevels]
  const counters = new Map<string, number[]>()
  /** Beginn einer nummerierten Liste, wie das Dokument ihn aufnimmt (0 bis 1 000 000). Ein größerer Wert aus der Datei steht mit dem größten da und sperrt: Die Liste zählte sonst anders als in der Datei. */
  const orderOf = (n: number): number => { if (!(n <= 1e6)) notes.add('numberStart'); return Number.isInteger(n) ? Math.min(1e6, Math.max(0, n)) : n > 1e6 ? 1e6 : 1 }
  function count(numId: string, lvl: number): { level: Level; n: number; text: string; fmts: string[] } | null {
    const x = nums.get(numId), level = x?.levels.get(lvl)
    if (!x || !level) return null
    let c = counters.get(x.abs)
    if (!c) counters.set(x.abs, c = [])
    if (!x.used) { x.used = true; for (const [l, s] of x.restart) c[l] = s - 1 }
    for (let l = 0; l < lvl; l++) c[l] ??= x.levels.get(l)?.start ?? 1
    c[lvl] = (c[lvl] ?? level.start - 1) + 1
    c.length = Math.min(c.length, lvl + 1)
    return { level, n: c[lvl], fmts: Array.from({ length: 9 }, (_, l) => x.levels.get(l)?.fmt ?? 'decimal'), text: level.fmt === 'none' ? '' : level.text.replace(/%([1-9])/g, (_, d: string) => format(c[+d - 1] ?? 1, x.levels.get(+d - 1)?.fmt ?? 'decimal')) }
  }

  // ---------------- Bilder ----------------
  const files: Files = {}, media = new Map<string, Promise<{ id: string; w: number; h: number; turned: boolean } | null>>()
  function image(target: string) {
    let m = media.get(target)
    if (!m) media.set(target, m = (async () => {
      const d = await zip.read(target), name = target.replace(/^.*\//, '')
      if (!d) return null
      let p = picture(d), f: DocFile | null = null
      if (o.readImage) {
        f = await o.readImage(new File([d as BlobPart], name, { type: p?.mime ?? ({ bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif', heic: 'image/heic' } as Record<string, string>)[name.replace(/^.*\./, '').toLowerCase()] ?? '' })).catch(() => null)
        // Maße gelten wie im Original; nur bei umgewandelten Formaten sind sie erst jetzt bekannt
        if (f && (!p || f.mime !== p.mime || f.data.length !== Math.ceil(d.length / 3) * 4)) notes.add('imageSmaller', name)
        if (f && !p) p = picture(Uint8Array.from(atob(f.data), c => c.charCodeAt(0)))
      } else if (p) f = { name, mime: p.mime, data: toBase64(d) }
      if (!f || !p) return null
      const id = newFileId()
      files[id] = { name, mime: f.mime, data: f.data }
      return { id, w: p.w, h: p.h, turned: p.turned }
    })())
    return m
  }

  // ---------------- Text ----------------
  const fields: { code: string; result: boolean; href: string | null }[] = []
  const inToc = () => fields.some(f => /^\s*TOC\b/i.test(f.code))
  const fontAttrs = (name: string) => ({ name })
  const font = (name: string | null | undefined) => {
    if (!name) return null
    const key = name.toLowerCase(), f = KNOWN.get(key) ?? SAME[key]
    if (!f) notes.add('fonts', name)
    return f && f !== 'Arial' ? f : null
  }
  const styledLook = false, maxLevel = 4
  function marks(r: R, kind: Kind, href: string | null): Mark[] {
    const m: Mark[] = [], f = font(r.font), plain = kind.t === 'paragraph'
    if (href) m.push({ type: 'link', attrs: { href } })
    if (f) m.push({ type: 'font', attrs: fontAttrs(f) })
    if (r.size && (r.size !== 11 || kind.t === 'heading' || kind.t === 'title')) m.push({ type: 'size', attrs: { pt: r.size } })
    // Schwarz ist die normale Textfarbe
    if (r.color && !(plain && r.color === '#000000')) m.push({ type: 'color', attrs: { hex: r.color } })
    // Titel und Überschriften haben in dmOffice ihre eigene Farbe und sind fett: Was die Datei anders will, steht am Text
    if (r.mark) m.push({ type: 'marker', attrs: { hex: r.mark } })
    if (r.b) m.push({ type: 'bold' })
    if (r.i) m.push({ type: 'italic' })
    if (r.u && !href) m.push({ type: 'underline' })
    if (r.s) m.push({ type: 'strike' })
    if (r.va) m.push({ type: r.va })
    return m
  }
  function push(out: Part[], text: string, m: Mark[]) {
    if (!text) return
    const last = out[out.length - 1]
    if (typeof last === 'object' && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(m)) last.text += text
    else out.push({ type: 'text', text, ...(m.length ? { marks: m } : {}) })
  }
  const link = (raw: string | undefined): string | null => {
    const href = raw && /^(https?|mailto|tel):/i.test(raw.trim()) ? safeHref(raw) : null
    if (raw && !href) notes.add('links')
    return href
  }

  // [feature:doctrack]
  interface Ctx { out: Part[]; after: Item[]; kind: Kind; style?: string; href: string | null; width: number; /** steht schon ein Kästchen am Anfang? */ box?: boolean; /** Änderungsmarken des umgebenden w:ins oder w:del */ track?: Mark[] }
  /** Marke für Einfügung oder Löschung mit Verfasser und Zeit aus Word; jede Änderung bekommt eine eigene Kennung */
  const trackOf = (kind: 'ins' | 'del', x: El): Mark => { const at = attr(x.a, 'w:date') ?? ''; return { type: kind, attrs: { id: newTrackId(), by: (attr(x.a, 'w:author') ?? '').slice(0, 200), at: okAt(at) ? at : '' } } }
  const withTrack = (c: Ctx, m: Mark): Ctx => ({ ...c, track: [...(c.track ?? []).filter(t => t.type !== m.type), m] })
  // [feature:doctrack:else]
  // interface Ctx { out: Part[]; after: Item[]; kind: Kind; style?: string; href: string | null; width: number; /** steht schon ein Kästchen am Anfang? */ box?: boolean }
  // [/feature:doctrack]
  async function inline(e: El, c: Ctx): Promise<void> {
    for (const x of e.k) { check(notes, INLINE, x); switch (x.n) {
      case 'r': await run(x, c); break
      case 'hyperlink': {
        const id = attr(x.a, 'r:id'), anchor = attr(x.a, 'w:anchor'), to = id ? rels.get(id)?.href : undefined
        if (!to && anchor && !inToc()) notes.add('internalLinks')
        await inline(x, { ...c, href: to ? link(to + (anchor && !to.includes('#') ? '#' + anchor : '')) : c.href }); break
      }
      // [feature:doctrack]
      case 'ins': case 'moveTo': await inline(x, withTrack(c, trackOf('ins', x))); break
      case 'del': case 'moveFrom': await inline(x, withTrack(c, trackOf('del', x))); break
      // [feature:doctrack:else]
      // case 'ins': case 'moveTo': notes.add('changes'); await inline(x, c); break
      // case 'del': case 'moveFrom': notes.add('changes'); break
      // [/feature:doctrack]
      case 'smartTag': case 'customXml': case 'bdo': case 'dir': await inline(x, c); break
      case 'AlternateContent': if (x.k[0]) await inline(x.k[0], c); break
      case 'sdt': {
        const box = path(x, 'sdtPr', 'checkbox')
        if (!box) { const y = kid(x, 'sdtContent'); if (y) await inline(y, c); break }
        if (!c.out.length) c.box = true; else notes.add('controls', '#checkBox')
        push(c.out, on(kid(box, 'checked')) ? '☑' : '☐', []); break
      }
      case 'fldSimple': {
        const code = attr(x.a, 'w:instr') ?? ''
        field(code); fields.push({ code, result: true, href: hrefOf(code) })
        await inline(x, c); fields.pop(); break
      }
      // [feature:doccomments]
      case 'commentRangeStart': case 'commentRangeEnd': range(x); break
      // [/feature:doccomments]
      case 'oMath': case 'oMathPara': notes.add('math'); push(c.out, math(x), []); break
    } }
  }
  // [feature:doctoc]
  const field = (code: string) => { if (/^\s*TOC\b/i.test(code)) return; if (!inToc() && !/^\s*(HYPERLINK|TC|XE|TA|RD)\b/i.test(code)) notes.add('fields') }
  // [feature:doctoc:else]
  // const field = (code: string) => { if (/^\s*TOC\b/i.test(code)) notes.add('toc'); else if (!inToc() && !/^\s*(HYPERLINK|TC|XE|TA|RD)\b/i.test(code)) notes.add('fields') }
  // [/feature:doctoc]
  const hrefOf = (code: string): string | null => {
    const m = /^\s*HYPERLINK\s+(?:"([^"]*)"|([^\s\\"]+))?/i.exec(code)
    if (!m) return null
    if (m[1] ?? m[2]) return link((m[1] ?? m[2]).replace(/\\\\/g, '\\'))
    if (!inToc()) notes.add('internalLinks')
    return null
  }
  async function run(e: El, c: Ctx): Promise<void> {
    const pr = kid(e, 'rPr'), own = readR(pr), cs = val(kid(pr, 'rStyle')), cr = /hyperlink$/.test(styles.get(cs ?? '')?.name ?? '') ? {} : styled(cs).r
    let r: R
    // Überschriften behalten das Aussehen von dmOffice: Es zählt nur, was am Text selbst eingestellt ist
    if ((c.kind.t === 'heading' || c.kind.t === 'title') && !styledLook) {
      r = over<R>(cr, own)
    } else {
      const ps = c.kind.t === 'quote' ? quoteR(c.style) : over<R>(r0, styled(c.style).r)
      r = over<R>(ps, cr, own)
      // Fett in Absatz- und Zeichenvorlage hebt sich auf
      for (const k of ['b', 'i', 's'] as const) if (own[k] === undefined && ps[k] && cr[k]) r[k] = false
    }
    let m: Mark[] | null = null
    let fresh = true
    const put = (s: string) => {
      if (!s) return
      if (r.hide) { notes.add('hidden'); return }
      if (fresh) { fresh = false; runLosses(pr, cs, r, own, c) }
      if (r.lang && /\p{L}/u.test(s)) langs.add(r.lang.toLowerCase().split('-')[0])
      if (r.fx) notes.add('effects')
      // Was die Vorlage an Kapitälchen und Verborgenem nennt, steht in der Datei wieder in ihr: Hebt der Text es auf, ginge das verloren
      // Die Zeichenvorlage bleibt am Text, wo der Schreiber sie wieder setzt: nicht im Zitat und nicht am Link, der seine eigene trägt
      // [feature:doccomments]
      // [feature:doctrack]
      push(c.out, s, m ??= [...marks(r, c.kind, fields.reduce<string | null>((h, f) => f.href ?? h, c.href)), ...[...openC].map(id => ({ type: 'comment', attrs: { id } })), ...(c.track ?? [])])
      // [feature:doctrack:else]
      // push(c.out, s, m ??= [...marks(r, c.kind, fields.reduce<string | null>((h, f) => f.href ?? h, c.href)), ...[...openC].map(id => ({ type: 'comment', attrs: { id } }))])
      // [/feature:doctrack]
      // [feature:doccomments:else]
      // push(c.out, s, m ??= marks(r, c.kind, fields.reduce<string | null>((h, f) => f.href ?? h, c.href)))
      // [/feature:doccomments]
    }
    const children = async (list: El[]): Promise<void> => {
      for (const x of list) {
        if (x.n === 'fldChar') {
          const t = attr(x.a, 'w:fldCharType')
          check(notes, RUN, x)
          if (t === 'begin') fields.push({ code: '', result: false, href: null })
          else if (t === 'separate' || t === 'end') {
            const f = fields[fields.length - 1]
            if (f && !f.result) { f.result = true; field(f.code); tell(notes, fieldLoss(f.code)); f.href = t === 'end' ? null : hrefOf(f.code) }
            if (t === 'end') fields.pop()
          }
          continue
        }
        const open = fields.find(f => !f.result)
        if (open) { if (x.n === 'instrText') fields[fields.length - 1].code += x.t; continue }
        check(notes, RUN, x)
        switch (x.n) {
          case 't': put(attr(x.a, 'xml:space') === 'preserve' ? x.t : x.t.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')); break
          case 'delText': put(attr(x.a, 'xml:space') === 'preserve' ? x.t : x.t.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')); break // [feature:doctrack]
          case 'tab': case 'ptab': put('\t'); break
          case 'noBreakHyphen': put('\u2011'); break
          case 'softHyphen': put('\u00ad'); break
          case 'br': if (r.hide) break; c.out.push(attr(x.a, 'w:type') === 'page' ? 'break' : { type: 'br' }); break
          case 'cr': if (!r.hide) c.out.push({ type: 'br' }); break
          case 'sym': { const s = SYMBOL[(attr(x.a, 'w:char') ?? '').toUpperCase().replace(/^0(?=..$)/, 'F0')]; if (!s) notes.add('symbols'); else put(s); break }
          case 'drawing': case 'pict': if (r.hide) { notes.add('hidden'); break } formatLosses(pr, cs, c)
            await drawing(x, c)
            break
          case 'object': notes.add('objects'); break
          // [feature:docfootnote]
          case 'footnoteReference': case 'endnoteReference': {
            const id = attr(x.a, 'w:id'), tx = id ? (x.n === 'footnoteReference' ? footTexts : endTexts).get(id) : undefined; if (tx) c.out.push({ type: 'footnote', attrs: { text: tx } }); else notes.add('footnotes'); if (tx && x.n === 'endnoteReference') notes.add('endnotes'); if (tx && (rich.has(x.n.replace('Reference', '') + id) || /^(1|true|on)$/.test(attr(x.a, 'w:customMarkFollows') ?? ''))) notes.add('noteFormat')
            break }
          // [feature:docfootnote:else]
          // case 'footnoteReference': case 'endnoteReference': notes.add('footnotes'); break
          // [/feature:docfootnote]
          // [feature:doccomments]
          case 'commentReference': if (!wordIds.has(attr(x.a, 'w:id') ?? '')) notes.add('comments'); break
          // [feature:doccomments:else]
          // case 'commentReference': notes.add('comments'); break
          // [/feature:doccomments]
          case 'AlternateContent': if (x.k[0]) await children(x.k[0].k); break
          case 'ruby': for (const y of kids(kid(x, 'rubyBase'), 'r')) await run(y, c); break
        }
      }
    }
    await children(e.k)
  }
  const langs = new Set<string>()
  /** Zeichenformat, das hier niemand liest; es wirkt auch auf Bilder. Liefert, ob der Lauf die Vorlage für Links trägt. */
  function formatLosses(pr: El | undefined, cs: string | undefined, c: Ctx): boolean {
    for (const x of pr?.k ?? []) check(notes, CHARS, x)
    const link = /hyperlink$/.test(styles.get(cs ?? '')?.name ?? '')
    if (!link) useStyle(cs, 'rPr')
    useStyle(c.style, 'rPr')
    return link
  }
  /** Überschriften, Titel und Zitate, die in der Datei anders aussehen */
  function runLosses(pr: El | undefined, cs: string | undefined, r: R, own: R, c: Ctx) {
    const link = formatLosses(pr, cs, c)
    if (c.kind.t === 'paragraph' || styledLook && c.kind.t !== 'quote') return
    const full = over<R>(r0, styled(c.style).r, link ? {} : styled(cs).r, own), look = LOOK[c.kind.t === 'heading' ? 'h' + c.kind.level : c.kind.t]
    const face = (n: string | null | undefined) => { const k = (n ?? 'Arial').toLowerCase(); return KNOWN.get(k) ?? SAME[k] ?? k }, ink = (h: string | null | undefined) => h && h !== '#000000' ? h : null
    const quote = c.kind.t === 'quote', color = r.color ?? (quote ? '#484644' : look.color)
    const alike = face(r.font) === face(full.font) && ink(color) === ink(full.color) && !!r.i === !!full.i && !!r.u === !!full.u && !!r.s === !!full.s && (r.mark ?? null) === (full.mark ?? null) && !full.fx
      && (quote ? !!r.b === !!full.b && r.size === full.size : !!full.b && (r.size ?? look.size) === full.size)
    if (!alike) notes.add(quote ? 'quotes' : 'headings')
  }
  /** Zitate haben ihr eigenes Aussehen: Es zählt nur, was von der Vorlage „Zitat“ abgeleitete Vorlagen hinzufügen */
  const quoteR = (id: string | undefined): R => { const c = chain(id), at = c.findIndex(s => /^((intense |dmoffice )?quote)$/.test(s.name)); return over<R>({ ...r0, color: undefined }, ...c.slice(0, Math.max(0, at)).map(s => s.r), ...c.slice(at + 1).map(s => s.r)) }

  async function drawing(e: El, c: Ctx): Promise<void> {
    const boxes = find(e, 'txbxContent')
    if (boxes.length) { notes.add('textBoxes'); for (const b of boxes) c.after.push(...await items(b.k, c.width)) }
    const holder = kid(e, 'inline') ?? kid(e, 'anchor'), pics = find(e, 'pic', 'txbxContent'), old = find(e, 'imagedata', 'txbxContent')
    if (find(e, 'rect').some(x => /^(t|true|1)$/.test(attr(x.a, 'o:hr') ?? ''))) { c.out.push('rule'); return }
    if (!pics.length && !old.length) { if (!boxes.length) notes.add('objects'); return }
    const doc = kid(holder, 'docPr')?.a ?? '', alt = (attr(doc, 'descr') || '').slice(0, 1000)
    const click = path(kid(holder, 'docPr'), 'hlinkClick'), href = click && rels.get(attr(click.a, 'r:id') ?? '')?.href ? link(rels.get(attr(click.a, 'r:id')!)!.href) : c.href
    if (holder?.n === 'anchor') notes.add('floating')
    // In einer Gruppe oder Zeichenfläche gilt das Maß des Bildes, nicht das des Ganzen
    const grouped = pics.length > 1 || find(e, 'grpSpPr', 'txbxContent').length > 0 || find(e, 'wpc', 'txbxContent').length > 0
    for (const x of pics.length ? pics : old) {
      const blip = pics.length ? find(x, 'blip')[0] : undefined, id = blip ? attr(blip.a, 'r:embed') : attr(x.a, 'r:id'), rel = id ? rels.get(id) : undefined
      if (!rel || rel.external) { notes.add('imageLinks'); continue }
      if (o.images === false) { notes.add('imagesOff'); continue }
      const shape = pics.length ? undefined : holds(e, x), outer = shape && (e.k.find(y => y === shape || holds(y, shape)) ?? shape)
      if (shape) oldPictureLosses(notes, outer!, shape, x)
      const got = await image(rel.target)
      if (!got) { notes.add('imageFormat', rel.target.replace(/^.*\//, '')); continue }
      const frame = path(x, 'spPr', 'xfrm'), size = !grouped && kid(holder, 'extent') || kid(frame, 'ext'), [kx, ky] = grouped ? zoomOf(e, x) ?? [1, 1] : [1, 1], turn = ((num(attr(frame?.a ?? '', 'rot')) ?? 0) / 60000 % 360 + 360) % 360, side = turn % 180 > 45 && turn % 180 < 135
      const cx = (num(attr(size?.a ?? '', 'cx')) ?? 0) / EMU * kx, cy = (num(attr(size?.a ?? '', 'cy')) ?? 0) / EMU * ky
      let w = side ? cy : cx, h = side ? cx : cy
      if (!pics.length) { const css = attr(shape?.a ?? '', 'style') ?? '', len = (n: string) => { const s = new RegExp(`(?:^|;)\\s*${n}:\\s*([\\d.]+)(pt|in|px|cm|mm)`, 'i').exec(css); return s ? +s[1] * { pt: 4 / 3, in: 96, px: 1, cm: 96 / 2.54, mm: 96 / 25.4 }[s[2].toLowerCase()]! : 0 }; w = len('width') || w; h = len('height') || h }
      // Verzerrt: Die Höhe in der Datei passt nicht zu Breite und Seitenverhältnis des Bildes; Rundung zählt nicht
      const crop = kid(kid(x, 'blipFill'), 'srcRect'), fits = (tall: number) => Math.abs(h - tall) <= Math.max(2, tall * .03)
      // Bei gedrehten Fotos kann das Maß für das liegende oder das aufgerichtete Bild stehen
      const bent = w > 0 && h > 0 && !fits(w * got.h / got.w) && !(got.turned && fits(w * got.w / got.h))
      if ((crop && ['l', 't', 'r', 'b'].some(k => Math.abs(num(attr(crop.a, k)) ?? 0) > 500)) || (turn > 1 && turn < 359 && !got.turned) || bent) notes.add('imageEdit')
      if (pics.length) pictureLosses(notes, x, holder, grouped)
      if (attr(doc, 'title')) notes.add('imageLook', '#tableAlt')
      if (w > c.width * 1.01 + 1) notes.add('imageLook', '#tooWide')
      // Ohne Angabe zeigt der Editor das Bild in eigener Größe, höchstens so breit wie der Platz und so hoch wie die Seite
      const natural = Math.min(got.w, c.width, geometry(pageNow()).textH * got.w / got.h), pct = Math.round(w / c.width * 1000) / 10
      const width = !w || Math.abs(Math.min(w, c.width) - natural) < 1.5 ? null : Math.min(100, Math.max(2, pct))
      c.out.push({ type: 'image', attrs: { file: got.id, alt: shape ? (attr(shape.a, 'alt') || attr(outer!.a, 'alt') || '').slice(0, 1000) : alt, width }, ...(href ? { marks: [{ type: 'link', attrs: { href } }] } : {}) })
    }
  }

  // ---------------- Absätze ----------------
  /** Wie ein Abschnitt beginnt, steht erst an seinem Ende: Es gilt die Angabe des folgenden */
  const sections = find(body, 'sectPr'), sectionBreak = new Map<El, boolean>(), firstBlock = body?.k.find(x => /^(p|tbl|sdt)$/.test(x.n))
  sections.forEach((s, i) => { const next = sections[i + 1]; if (next) sectionBreak.set(s, val(kid(next, 'type')) !== 'continuous') })
  // Seitenformat und Ränder des letzten Abschnitts gelten für das ganze Dokument; was davon abweicht, bleibt unberücksichtigt
  // [feature:docpage]
  const lastSect = kid(body, 'sectPr') ?? sections[sections.length - 1]
  const setup = (s: El | undefined): { page: PageSetup | null; odd: boolean } => {
    const size = kid(s, 'pgSz'), w = num(attr(size?.a ?? '', 'w:w')) ?? 11906, h = num(attr(size?.a ?? '', 'w:h')) ?? 16838, cols = num(attr(kid(s, 'cols')?.a ?? '', 'w:num')) ?? 1
    const land = w > h, [a, b] = land ? [h, w] : [w, h], paper = PAPER_NAMES.find(n => Math.abs(PAPER_TWIPS[n][0] - a) <= 60 && Math.abs(PAPER_TWIPS[n][1] - b) <= 60)
    const mar = kid(s, 'pgMar'), side = (n: string) => { const v = num(attr(mar?.a ?? '', 'w:' + n)); return v === undefined ? MARGIN.normal : Math.round(Math.abs(v) / 56.6929 * 10) / 10 }
    const page: PageSetup | null = paper ? tidyPage({ size: paper, land, m: [side('top'), side('right'), side('bottom'), side('left')] }) : null
    return { page: page && okPage(page) ? page : null, odd: !paper || cols > 1 || !!page && !okPage(page) || ['left', 'right'].some(n => (num(attr(mar?.a ?? '', 'w:' + n)) ?? 0) < 0) }
  }
  const main_ = setup(lastSect), pageNow = () => main_.page, bodyRoom = () => geometry(main_.page).textW
  if (
    (main_.odd || sections.some(s => { const x = setup(s); return x.odd || JSON.stringify(x.page) !== JSON.stringify(main_.page) }))) notes.add('page')
  // [feature:docpage:else]
  // const main_ = { page: null, odd: false }, pageNow = () => null, bodyRoom = () => geometry(null).textW
  // for (const s of sections) {
  //   const size = kid(s, 'pgSz'), w = num(attr(size?.a ?? '', 'w:w')), h = num(attr(size?.a ?? '', 'w:h')), cols = num(attr(kid(s, 'cols')?.a ?? '', 'w:num'))
  //   if ((w && h && (Math.abs(w - 11906) > 60 || Math.abs(h - 16838) > 60)) || (cols ?? 1) > 1) { notes.add('page'); break }
  // }
  // [/feature:docpage]
  // [feature:dochead]
  // Kopf- und Fußzeile: eine Zeile mit Text und Seitenzahlen; was darüber hinausgeht, fehlt. Ein Abschnitt ohne eigene Angabe übernimmt die des Abschnitts davor.
  // Im Dokument gilt überall die des letzten Abschnitts: Hat ein anderer keine oder eine andere, wird das gemeldet.
  const bandOf = async (kind: 'header' | 'footer'): Promise<Band | null> => {
    const parts = new Map<string, Band | null>(), used: (Band | null)[] = []
    let now: Band | null = null
    for (const s of sections) {
      for (const ref of s.k.filter(x => x.n === kind + 'Reference')) {
        const target = rels.get(attr(ref.a, 'r:id') ?? '')?.target, type = attr(ref.a, 'w:type') ?? 'default'
        if (target && !parts.has(target)) {
          const raw = await load(target), h = raw && visible(raw), x = h && readBand(h)
          if (x?.lost) notes.add('headers')
          if (h && x?.band && type === 'default') bandLosses(notes, h, bandLook)
          parts.set(target, x?.band ?? null)
        }
        const band = parts.get(target ?? '') ?? null
        if (type === 'default') now = band; else if (band) notes.add('headers')
      }
      used.push(now)
    }
    if (used.some(b => JSON.stringify(b) !== JSON.stringify(now))) notes.add('headers')
    return now
  }
  const bandStyle = (p: El) => val(path(p, 'pPr', 'pStyle')) ?? base.paragraph
  const bandR = (p: El, r: El) => { const rp = kid(r, 'rPr'); return over<R>(r0, styled(bandStyle(p)).r, styled(val(kid(rp, 'rStyle'))).r, readR(rp)) }
  /** Ohne ausgeblendeten und gelöschten Text; beides wird gemeldet */
  const visible = (e: El, p?: El): El => ({ ...e, k: e.k.flatMap(x => {
    if (x.n === 'del' || x.n === 'moveFrom') { notes.add('changes'); return [] }
    if (x.n === 'r' && p && bandR(p, x).hide) { if (x.k.some(y => y.n === 't' ? y.t.trim() : /^(sym|drawing|pict|fldChar)$/.test(y.n))) notes.add('hidden'); return [] }
    const y = visible(x, x.n === 'p' ? x : p)
    // Ein Feld, von dem nichts zu sehen ist, fehlt ganz
    return x.n === 'fldSimple' && kid(x, 'r') && !y.k.length ? [] : [y]
  }) })
  const bandLook: BandLook = {
    run(p, r) { useStyle(val(path(r, 'rPr', 'rStyle')), 'rPr'); const x = bandR(p, r), pp = over<P>(styled(bandStyle(p)).p, readP(kid(p, 'pPr'))); return x.size === 10 && x.color === '#605e5c' && (KNOWN.get((x.font ?? 'arial').toLowerCase()) ?? SAME[(x.font ?? '').toLowerCase()]) === 'Arial' && !x.b && !x.i && !x.u && !x.s && !x.va && !x.mark && !x.fx && !pp.borders?.k.some(drawn) },
    para(e) {
      const pr = kid(e, 'pPr'), id = bandStyle(e), p = over<P>(p0, styled(id).p, readP(pr))
      for (const x of pr?.k ?? []) check(notes, PARAS, x)
      useStyle(id, 'pPr'); useStyle(id, 'rPr')
      return { left: p.left ?? 0, first: p.first ?? 0, right: p.right ?? 0, before: p.before ?? 0, after: p.after ?? 0, line: p.line === undefined ? 240 : p.line }
    },
  }
  const head = await bandOf('header'), foot = await bandOf('footer')
  // [feature:dochead:else]
  // const head = null, foot = null
  // for (const id of new Set(sections.flatMap(s => s.k.filter(x => x.n === 'headerReference' || x.n === 'footerReference').map(x => attr(x.a, 'r:id') ?? '')))) {
  //   const h = await load(rels.get(id)?.target)
  //   if (h && (find(h, 't').some(t => t.t.trim()) || find(h, 'instrText').length || find(h, 'fldSimple').length || find(h, 'drawing').length || find(h, 'pict').length)) { notes.add('headers'); break }
  // }
  // [/feature:dochead]

  let carry: Part[] = []
  /** „Keine Silbentrennung“ an einem Absatz, der im Dokument kein Absatz bleibt (Linie, bloßer Umbruch) */
  /** Absatzformat aus der Vorlage der Tabelle, in der wir stehen */
  let cellP: P = {}
  async function paragraph(e: El, width: number): Promise<Item[]> {
    const pr = kid(e, 'pPr'), id = val(kid(pr, 'pStyle')) ?? base.paragraph, own = readP(pr), st = styled(id).p, p = over<P>(p0, cellP, st, own), kind = kindOf(id, p)
    for (const x of pr?.k ?? []) check(notes, PARAS, x)
    useStyle(id, 'pPr')
    if (kind.t !== 'heading' && kind.t !== 'title') { if (p.keepNext) notes.add('breakRules', '#keepNext'); if (p.keepLines) notes.add('breakRules', '#keepLines') }
    // Eine Feldanweisung ohne Ende darf nicht den Rest des Dokuments schlucken
    while (fields.length && !fields[fields.length - 1].result) fields.pop()
    if (p.tabs && find(e, 'tab').length > kids(kid(pr, 'tabs'), 'tab').length && !inToc()) notes.add('tabs')

    // Nummer: am Absatz oder in der Vorlage
    let numbered: ReturnType<typeof count> = null, lvl = own.lvl ?? 0
    const numId = own.numId ?? st.numId
    if (numId && numId !== '0') {
      if (own.numId === undefined || own.lvl === undefined) { const x = [...nums.get(numId)?.levels ?? []].find(([, l]) => l.pStyle && chain(id).some(s => s.id === l.pStyle)); lvl = own.lvl ?? x?.[0] ?? st.lvl ?? 0 }
      numbered = count(numId, lvl)
    }
    const level = numbered?.level, numLeft = level?.left ?? 0
    let left = own.left ?? (own.numId !== undefined ? level?.left : st.left ?? level?.left) ?? p.left ?? 0, hang = own.hang ?? (own.numId !== undefined ? level?.hang : st.hang ?? level?.hang) ?? p.hang ?? 0

    let at: { first?: number } = own.hang !== undefined ? own : own.numId === undefined && st.hang !== undefined ? st : level?.hang !== undefined ? { first: -level.hang } : level?.first !== undefined ? level : st.hang !== undefined && own.numId === undefined ? st : p
    const src: Space = { left, first: at.first ?? 0, right: p.right ?? 0, before: p.before ?? 0, after: p.after ?? 0, line: p.line === undefined ? 240 : p.line, ...(p.ctx ? { ctx: id ?? '' } : {}) }
    if (level) levelLosses(notes, level.el)

    const c: Ctx = { out: carry, after: [], kind, style: id, href: null, width: Math.max(40, width - Math.max(0, Math.min(MAX_INDENT, Math.round(left / INDENT))) * 36) }
    carry = []
    await inline(e, c)
    // Leerer Absatz: Was für die Absatzmarke gilt, ergibt sich wie bei Text aus Dokumentvorgaben, Absatzvorlage, Zeichenvorlage und den Angaben an der Marke
    if (!c.out.length) {
      const m = kid(pr, 'rPr'), mr = over<R>(r0, styled(id).r, styled(val(kid(m, 'rStyle'))).r, readR(m))
      src.mark = mr.size
    }
    // Absatzmarke gelöscht: Der nächste Absatz schließt an
    // [feature:doctrack]
    const mark = path(pr, 'rPr', 'del') ?? path(pr, 'rPr', 'moveFrom') ?? path(pr, 'rPr', 'ins') ?? path(pr, 'rPr', 'moveTo')
    const trk = mark ? { k: mark.n === 'del' || mark.n === 'moveFrom' ? 'del' : 'ins', ...(trackOf('ins', mark).attrs as object) } : null
    // [feature:doctrack:else]
    // if (path(pr, 'rPr', 'del') || path(pr, 'rPr', 'moveFrom')) { notes.add('changes'); carry = c.out; return c.after }
    // if (path(pr, 'rPr', 'ins')) notes.add('changes')
    // [/feature:doctrack]

    const bullet = level?.fmt === 'bullet', sym = bullet ? SYMBOL[[...level!.text][0]?.codePointAt(0)?.toString(16).toUpperCase() ?? ''] ?? level!.text : ''
    // Kästchen am Anfang: Eintrag einer Checkliste. Mehrere in einem Absatz bleiben Zeichen.
    let list: ListInfo | undefined, flat = false
    const first = c.out[0], all = c.out.map(x => typeof x === 'object' ? x.text ?? '' : '').join(''), boxes = all.match(/[☐☑☒]/g)?.length ?? 0
    const isText = kind.t === 'paragraph' || kind.t === 'quote'
    if (isText && boxes === 1 && typeof first === 'object' && first.type === 'text' && /^[☐☑☒]/.test(first.text!) && (c.box || /^.[\s ]+\S/.test(all))) {
      list = { k: 'check', key: 'check', lvl: 0, n: 0, done: first.text![0] !== '☐' }
      first.text = first.text!.slice(1)
      // Der Abstand nach dem Kästchen gehört nicht zum Text: ein Tabulator oder Leerzeichen
      for (const x of c.out) { if (typeof x !== 'object' || x.type !== 'text') break; if (x.text) { x.text = x.text.replace(/^(\t|[ \u00a0]+)/, ''); break } }
      c.out = c.out.filter(x => typeof x !== 'object' || x.type !== 'text' || x.text)
    } else if (numbered && level && (level.text || bullet) && level.fmt !== 'none') {
      const multi = (level.text.match(/%/g)?.length ?? 0) > 1
      // [feature:doclevels]
      // 1.1.1: nur Zahlen mit Punkt dazwischen, und die Ebenen davor zählen ebenfalls mit Ziffern
      const pure = (s: string) => /^[\s.)-]*(%[1-9][\s.)-]*)+$/.test(s), second = nums.get(numId!)?.levels.get(1)?.text ?? ''
      const stack = !bullet && pure(level.text) && (multi || lvl === 0 && (second.match(/%/g)?.length ?? 0) > 1 && pure(second)) && [...level.text.matchAll(/%([1-9])/g)].every(m => /^decimal/.test(numbered.fmts[+m[1] - 1] ?? 'decimal')) && /^decimal/.test(numbered.fmts[lvl] ?? 'decimal')
      if (stack && isText) { list = { k: 'ordered', key: numId!, lvl, n: orderOf(numbered.n), done: false, multi: true }; if (lvl && level.start !== 1) notes.add('numberStart') }
      else if (stack && kind.t === 'heading') { headNum = true; src.num = numbered.text; src.multi = true }
      else
      // [/feature:doclevels]
      if (isText && bullet) list = { k: BOX.test(sym) ? 'check' : 'bullet', key: numId!, lvl, n: 0, done: false }
      else if (isText && !multi && level.text.includes('%')) {
        if (level.fmt !== 'decimal' || level.text !== `%${lvl + 1}.`) notes.add('numberFormat')
        list = { k: 'ordered', key: numId!, lvl, n: orderOf(numbered.n), done: false }
      } else if (bullet) notes.add('bullets')
      else if (numbered.text.trim()) {
        notes.add('numberText')
        const r: Part[] = []
        push(r, numbered.text.trim() + ' ', []); c.out.unshift(...r)
      }
    }
    if (list?.k === 'bullet') src.bullet = [...level!.text][0]
    if (list?.multi || src.multi) { if (level!.text !== Array.from({ length: lvl + 1 }, (_, i) => `%${i + 1}`).join('.') + '.') notes.add('numberFormat') }
    // dmOffice kennt vier Ebenen
    if (!styledLook && kind.t === 'heading' && c.out.length && (chain(id).some(s => /^heading [5-9]$/.test(s.name)) || (p.outline ?? 0) > 3)) notes.add('headings')

    const indent = Math.min(MAX_INDENT, Math.max(0, Math.round((list ? (list.k !== 'check' && own.left !== undefined ? own.left - numLeft : 0) : left - hang) / INDENT)))
    // [feature:doctrack]
    const attrs = { align: p.align && p.align !== 'left' ? p.align : null, indent, ...(trk ? { trk } : {}) }
    // [feature:doctrack:else]
    // const attrs = { align: p.align && p.align !== 'left' ? p.align : null, indent }
    // [/feature:doctrack]
    const block = (content: J[]): J => ({ type: kind.t === 'quote' ? 'paragraph' : kind.t, attrs: kind.t === 'heading' ? { ...attrs, level: kind.level } : flat ? { ...attrs } : attrs, ...(content.length ? { content } : {}), src: flat ? { ...src } : src })

    // An Seitenumbrüchen und Linien teilen; leere Reste davor und danach entfallen
    const nodes: J[] = []
    let now: J[] = [], split = false
    for (const x of c.out) {
      if (typeof x === 'object') { now.push(x); continue }
      if (now.length || ((list || flat) && !nodes.length)) nodes.push(block(now))
      nodes.push({ type: x === 'break' ? 'page_break' : 'rule' }); now = []; split = true
    }
    let line = !split && !now.length && !list && !flat && p.border && kind.t === 'paragraph', sect = kid(pr, 'sectPr')
    // Ein leerer Absatz mit Rahmen bleibt ein Absatz: Sein Absatzformat hält den Rahmen, und er behält seine Vorlage. Eine Linie ist nur, was dmOffice selbst als Linie schreibt.
    // Rahmen: Nur die eigene Linie und der Strich am Zitat bleiben, wie sie sind
    if (line) { if (!ownRule(p.borders)) notes.add('paraLook', p.borders!.k.some(x => x.n !== 'bottom' && drawn(x)) ? '#paraBorder' : '#rule') }
    else if (kind.t === 'quote') { if (c.out.length && !ownQuote(p.borders)) notes.add('quotes') }
    else if (p.borders?.k.some(drawn)) notes.add('paraLook', '#paraBorder')
    if (line) nodes.push({ type: 'rule' })
    else if (now.length || (!split && !(sect && !now.length && !flat))) nodes.push(block(now))
    const out: Item[] = []
    // Vor dem ersten Absatz des Dokuments führt Word „Seitenumbruch oberhalb“ nicht aus, auch nicht aus der Vorlage (etwa einer Überschrift, die immer eine Seite beginnt)
    if (p.breakBefore && e !== firstBlock
    ) out.push({ nodes: [{ type: 'page_break' }], left: 0 })
    if (nodes.length) out.push({ nodes, left: list ? left : left - hang, list, quote: kind.t === 'quote', cont: /^(dmoffice )?list continue/.test(styles.get(id ?? '')?.name ?? '') })
    // Textfelder stehen hinter ihrem Absatz, in Listen im selben Punkt
    if (list && c.after.length && out.length) out[out.length - 1].nodes.push(...build(c.after)); else out.push(...c.after)
    if (sect && sectionBreak.get(sect)) out.push({ nodes: [{ type: 'page_break' }], left: 0 })
    return out
  }

  // [feature:doctoc]
  /** Verzeichnis aus den Absätzen des Feldergebnisses: Text vor dem letzten Tabulator, danach die Seitenzahl */
  function tocFrom(toc: { code: string; src: [El, Item[]][] }): J | null {
    const m = /\\o\s+"?\d\s*-\s*(\d)/.exec(toc.code), levels = Math.min(tocMax(), Math.max(1, m ? +m[1] : 3))
    const rows = toc.src.map(([e, got]) => {
      const raw = plainText(got.flatMap(g => g.nodes)).replace(/[\r\n]+/g, ' '), cut = raw.lastIndexOf('\t'), tail = cut >= 0 ? raw.slice(cut + 1).trim() : ''
      const page = /^\d{1,5}$/.test(tail) ? +tail : undefined, line = page ? raw.slice(0, cut) : raw, nr = /^\s*([^\t]{1,30}?)\s*\t(?=.*\S)/.exec(line), title = (nr ? line.slice(nr[0].length) : line).replace(/\s+/g, ' ').trim().slice(0, MAX_TOC_TEXT)
      const named = /^toc\s*(\d)/i.exec(styles.get(val(path(e, 'pPr', 'pStyle')) ?? '')?.name ?? '')
      return { title, nr: nr?.[1].trim() || undefined, page, level: named ? +named[1] : 0, left: got[0]?.left ?? 0 }
    }).filter(r => r.title)
    const lefts = [...new Set(rows.map(r => r.left))].sort((a, b) => a - b), seen = new Map<string, number>(), entries: TocEntry[] = []
    for (const r of rows.slice(0, MAX_TOC)) {
      const n = seen.get(r.title) ?? 0
      seen.set(r.title, n + 1)
      entries.push(entry(r.title, Math.min(tocMax(), Math.max(1, r.level || lefts.indexOf(r.left) + 1)), r.page && r.page <= 99999 ? r.page : undefined, n || undefined, r.nr))
    }
    return { type: 'toc', attrs: { levels, entries } }
  }
  // [/feature:doctoc]
  async function items(list: El[], width: number): Promise<Item[]> {
    const out: Item[] = [], outer = carry
    // [feature:doctoc]
    let toc: { code: string; depth: number; from: number; src: [El, Item[]][]; snap: ReturnType<Notes['snapshot']>; told: Set<string> } | null = null
    // [/feature:doctoc]
    carry = []
    const walk = async (es: El[]): Promise<void> => {
      for (const e of es) { check(notes, BLOCKS, e)
       switch (e.n) {
        // [feature:doctoc]
        case 'p': {
          const ev = fieldEvents(e), start = toc ? null : tocStart(ev)
          // Was im selben Absatz vor dem Verzeichnis steht, wird ein eigener Absatz davor, was dahinter steht, einer danach
          const lead = start && cut(e, ev[start.i].e, false)
          if (lead) { await walk(lead); break }
          let deep = toc?.depth ?? 0
          const stop = (toc || start) && ev.slice(start?.i ?? 0).find(x => (deep += x.t === 'begin' ? 1 : x.t === 'end' ? -1 : 0) <= 0), tail = stop && cut(e, stop.e, true)
          if (tail) { await walk(tail); break }
          if (!toc && start) toc = { code: start.code, depth: 0, from: out.length, src: [], snap: notes.snapshot(), told: new Set(told) }
          const got = await paragraph(e, width)
          out.push(...got)
          if (toc) {
            toc.src.push([e, got])
            toc.depth = deep
            if (stop) {
              // Ein Umbruch vor dem ersten Eintrag gehört vor das Verzeichnis, einer im letzten Absatz dahinter
              const breaks = (l: Item[]) => l.flatMap(g => g.nodes).map(n => n.type === 'page_break'), first = toc.src[0][1], made = tocFrom(toc), before = !!breaks(first)[0], after = breaks(got).some((b, i) => b && !(got === first && i === 0))
              out.splice(toc.from)
              if (before) out.push({ nodes: [{ type: 'page_break' }], left: 0 })
              if (made) { notes.restore(toc.snap); told = toc.told; tell(notes, tocLoss(toc.code)); out.push({ nodes: [made], left: 0 }) }
              if (after) out.push({ nodes: [{ type: 'page_break' }], left: 0 })
              toc = null
            }
          }
          break
        }
        // [feature:doctoc:else]
        // case 'p': out.push(...await paragraph(e, width)); break
        // [/feature:doctoc]
        case 'tbl': { const left = num(attr(path(e, 'tblPr', 'tblInd')?.a ?? '', 'w:w')) ?? 0, t = await table(e, Math.max(60, width - Math.max(0, left) / TWIP)); if (t) out.push({ nodes: [{ ...t, at: left }], left, table: true }); break }
        case 'sdt': await walk(kid(e, 'sdtContent')?.k ?? []); break
        case 'ins': case 'moveTo': notes.add('changes'); await walk(e.k); break
        case 'del': case 'moveFrom': notes.add('changes'); break
        case 'customXml': await walk(e.k); break
        case 'AlternateContent': await walk(e.k[0]?.k ?? []); break
        case 'oMathPara': case 'oMath': { notes.add('math'); const r: Part[] = []; push(r, math(e), []); if (r.length) out.push({ nodes: [{ type: 'paragraph', content: r as J[] }], left: 0 }); break }
        case 'altChunk': notes.add('objects'); break
        case 'commentRangeStart': case 'commentRangeEnd': range(e); break // [feature:doccomments]
      } }
    }
    await walk(list)
    // [feature:doctoc]
    // Verzeichnis ohne Ende bleibt Text
    if (toc) notes.add('toc')
    // [/feature:doctoc]
    const rest = carry.filter(x => typeof x === 'object')
    if (rest.length) out.push({ nodes: [{ type: 'paragraph', content: rest }], left: 0 })
    carry = outer
    return out
  }
  const container = async (list: El[], width: number): Promise<J[]> => { const b = build(await items(list, width)); return b.length ? b : [{ type: 'paragraph' }] }

  // ---------------- Tabellen ----------------
  let cellCount = 0
  async function table(e: El, width: number): Promise<J | null> {
    const flat = (x: El, n: string): El[] => x.k.flatMap(y => y.n === n ? [y] : y.n === 'sdt' ? flat(kid(y, 'sdtContent') ?? y, n) : /^(customXml|ins|moveTo)$/.test(y.n) ? flat(y, n) : [])
    const pr = kid(e, 'tblPr'), look = kid(pr, 'tblLook')?.a ?? '', bits = parseInt(attr(look, 'w:val') ?? '0', 16) || 0, style = chain(val(kid(pr, 'tblStyle')) ?? base.table)
    const cond = (type: string, name: string, bit: number) => { const v = attr(look, name); return (v === undefined ? (bits & bit) > 0 : /^(1|true|on)$/.test(v)) && style.some(s => kids(s.el, 'tblStylePr').some(x => attr(x.a, 'w:type') === type && x.k.length)) }
    const firstRow = cond('firstRow', 'w:firstRow', 0x20), firstCol = cond('firstCol', 'w:firstColumn', 0x80)
    const lines = (b: El | undefined) => b && b.k.some(x => !/^(none|nil)$/.test(val(x) ?? 'none'))
    const border = kid(pr, 'tblBorders') ?? style.map(s => path(s.el, 'tblPr', 'tblBorders')).filter(Boolean).pop()

    /** Aussehen aus der Vorlage: Kopfzeile und erste Spalte sind hier fett auf hellem Grau, mehr gibt es nicht */
    const styleLosses = (rows: Spot[][], firstRow: boolean, firstCol: boolean) => {
      const conds = (t: string) => style.flatMap(s => kids(s.el, 'tblStylePr').filter(x => attr(x.a, 'w:type') === t)), fill = (x: El | undefined) => { const v = attr(kid(x, 'shd')?.a ?? '', 'w:fill'); return v && HEX.test(v) && !/^ffffff$/i.test(v) ? v.toUpperCase() : null }
      const own = (t: string) => { const l = conds(t); return l.length > 0 && l.every(x => on(path(x, 'rPr', 'b')) === true && fill(kid(x, 'tcPr')) === 'F3F2F1' && !kid(x, 'rPr')!.k.some(y => !/^(b|bCs)$/.test(y.n)) && kid(x, 'tcPr')!.k.length === 1) }
      const row = firstRow && own('firstRow'), col = firstCol && own('firstCol')
      if (rows.flat().some(s => s.head && s.e && !(row && (s.row === 0 || s.lead) || col && s.col === 0) && !(fill(kid(s.e, 'tcPr')) && find(s.e, 'r').every(r => !find(r, 't').length || on(path(r, 'rPr', 'b')))))) notes.add('tableLook', '#headLook')
      const active = (t: string, name: string, bit: number, not = false) => { const v = attr(look, name), set = v === undefined ? (bits & bit) > 0 : /^(1|true|on)$/.test(v); return set !== not && conds(t).some(x => x.k.length) }
      if (active('lastRow', 'w:lastRow', 0x40) || active('lastCol', 'w:lastColumn', 0x100) || ['band1Horz', 'band2Horz'].some(t => active(t, 'w:noHBand', 0x200, true)) || ['band1Vert', 'band2Vert'].some(t => active(t, 'w:noVBand', 0x400, true))) notes.add('tableLook', '#bandLook')
      if (style.some(s => kid(s.el, 'rPr')?.k.some(x => !/^(lang|kern|ligatures|szCs|bCs|iCs|cs|noProof)$/.test(x.n) && !(x.n === 'sz' && s.r.size === r0.size) && !(x.n === 'rFonts' && (!s.r.font || s.r.font === r0.font)) && !(x.n === 'color' && !s.r.color)))) notes.add('tableLook', '#styleText')
      if (style.some(s => fill(kid(s.el, 'tcPr')))) notes.add('tableLook', '#tableShade')
      if (style.some(s => /^(center|bottom)$/.test(val(path(s.el, 'tcPr', 'vAlign')) ?? ''))) notes.add('tableLook', '#cellAlign')
      const name = style[style.length - 1]
      if (name && name.id !== base.table && !OWN_STYLE.test(name.name)) notes.add('styleNames', val(kid(name.el, 'name')) ?? name.id)
    }
    interface Spot { row: number; col: number; cs: number; rs: number; e?: El; head: boolean; /** Zeile, die sich auf jeder Seite wiederholt */ lead?: boolean }
    const rows: Spot[][] = [], open = new Map<number, Spot>()
    let cols = 0, cellLines = false
    for (const tr of flat(e, 'tr')) {
      const tp = kid(tr, 'trPr')
      // [feature:doctrack]
      if (kid(tp, 'del')) { notes.add('trackLost'); continue }
      if (kid(tp, 'ins')) notes.add('trackLost')
      // [feature:doctrack:else]
      // if (kid(tp, 'del')) { notes.add('changes'); continue }
      // if (kid(tp, 'ins')) notes.add('changes')
      // [/feature:doctrack]
      const head = on(kid(tp, 'tblHeader')) === true || (firstRow && !rows.length), row: Spot[] = [], r = rows.length
      const gap = (n: number, col: number) => { for (let i = 0; i < Math.min(n, MAX_COLS); i++) { row.push({ row: r, col: col + i, cs: 1, rs: 1, head }); open.delete(col + i) } return Math.min(n, MAX_COLS) }
      let col = gap(num(val(kid(tp, 'gridBefore'))) ?? 0, 0)
      for (const tc of flat(tr, 'tc')) {
        const cp = kid(tc, 'tcPr'), cs = Math.max(1, Math.floor(num(val(kid(cp, 'gridSpan'))) ?? 1)), merge = kid(cp, 'vMerge'), above = open.get(col)
        if (col + cs > MAX_COLS) throw new DocxError('tooBig')
        cellLines ||= !!lines(kid(cp, 'tcBorders'))
        if (merge && val(merge) !== 'restart' && above && above.cs === cs) above.rs++
        else {
          const s: Spot = { row: r, col, cs, rs: 1, e: tc, head: head || (firstCol && col === 0), lead: on(kid(tp, 'tblHeader')) }
          row.push(s)
          for (let i = 0; i < cs; i++) open.delete(col + i)
          if (merge) open.set(col, s)
        }
        col += cs
      }
      col += gap(num(val(kid(tp, 'gridAfter'))) ?? 0, col)
      for (const k of [...open.keys()]) if (k >= col) open.delete(k)
      rows.push(row); cols = Math.max(cols, col)
    }
    // [feature:doccomments]
    // Zellen und dazwischen Anfang und Ende von Kommentaren, wie sie in der Datei stehen; was in weggelassenen Zellen anfängt oder endet, zählt mit
    const cells = new Set(rows.flatMap(row => row.map(s => s.e))), flow: El[] = []
    const gather = (x: El) => { for (const y of x.n === 'AlternateContent' ? x.k.slice(0, 1) : x.k) if (cells.has(y) || /^commentRange(Start|End)$/.test(y.n)) flow.push(y); else gather(y) }
    gather(e)
    let passed = 0
    /** Kommentare bis zu dieser Zelle öffnen und schließen; ohne Angabe bis zum Ende der Tabelle */
    const rangesTo = (to?: El) => { for (; passed < flow.length; passed++) { if (flow[passed] === to) { passed++; return } if (!cells.has(flow[passed])) range(flow[passed]) } }
    if (!rows.length || !cols) rangesTo()
    // [/feature:doccomments]
    if (!rows.length || !cols) return null
    if (!lines(border) && !cellLines) notes.add('borders')
    else if (!ownBorders(border)) notes.add('tableLook', '#borderLook')
    if (!ownPadding(kid(pr, 'tblCellMar') ?? style.map(s => path(s.el, 'tblPr', 'tblCellMar')).filter(Boolean).pop())) notes.add('tableLook', '#cellPadding')
    tableLosses(notes, e, [...pr?.k ?? [], ...style.flatMap(s => kid(s.el, 'tblPr')?.k ?? [])])
    styleLosses(rows, firstRow, firstCol)
    if ((cellCount += rows.length * cols) > MAX_CELLS) throw new DocxError('tooBig')

    // Breiten: auf den Platz verkleinert; gleichmäßig über die ganze Breite ist die Vorgabe
    const grid = kids(kid(e, 'tblGrid'), 'gridCol').map(g => (num(attr(g.a, 'w:w')) ?? 0) / TWIP)
    let widths: number[] | null = grid.length === cols && grid.every(w => w > 0) ? grid : null
    const total = widths?.reduce((a, b) => a + b, 0) ?? width
    if (widths && total > width * 1.02 + 1) notes.add('tableLook', '#tableWidth')
    if (widths && total > width) widths = widths.map(w => w * width / total)
    const even = !widths || (Math.min(total, width) > width * .97 && Math.max(...widths) - Math.min(...widths) <= 2), px = (widths ?? Array(cols).fill(width / cols)).map(w => Math.max(25, Math.round(w)))

    const outerP = cellP
    cellP = over<P>(...style.map(s => s.p))
    const out: J[] = []
    const taken: number[] = Array(rows.length).fill(0)
    for (const row of rows) for (const s of row) for (let i = s.row; i < s.row + s.rs; i++) taken[i] += s.cs
    for (let r = 0; r < rows.length; r++) {
      const content: J[] = []
      for (const s of rows[r]) {
        const w = px.slice(s.col, s.col + s.cs), shade = attr(path(s.e, 'tcPr', 'shd')?.a ?? '', 'w:fill')
        if (s.e) rangesTo(s.e) // [feature:doccomments]
        const inner = s.e ? await container(s.e.k.filter(x => x.n !== 'tcPr'), Math.max(40, w.reduce((a, b) => a + b, 0) - CELL_PAD)) : [{ type: 'paragraph' }]
        // Word verlangt hinter einer Tabelle immer noch einen Absatz
        if (inner.length > 1 && inner[inner.length - 2].type === 'table' && inner[inner.length - 1].type === 'paragraph' && !inner[inner.length - 1].content) inner.pop()
        content.push({ type: s.head ? 'table_header' : 'table_cell', attrs: { colspan: s.cs, rowspan: s.rs, colwidth: even ? null : w, bg: shade && HEX.test(shade) ? '#' + shade.toLowerCase() : null }, content: inner })
      }
      // Kürzere Zeilen auffüllen
      for (let i = taken[r]; i < cols; i++) content.push({ type: 'table_cell', attrs: { colspan: 1, rowspan: 1, colwidth: even ? null : [px[i]], bg: null }, content: [{ type: 'paragraph' }] })
      out.push({ type: 'table_row', ...(content.length ? { content } : {}) })
    }
    rangesTo() // [feature:doccomments]
    cellP = outerP
    return { type: 'table', content: out }

  }

  const content = await container(body.k, bodyRoom())
  const settings = await load(part('settings'))
  layoutLosses(notes, content)
  for (const s of sections) sectionLosses(notes, s, { head: !!head, foot: !!foot })
  if (settings) settingLosses(notes, settings, { bands: !!head || !!foot, tabs: find(body, 'r').some(r => kid(r, 'tab')), hyphens: content.some(n => n.content?.length) })
  // Beiwerk zuletzt: Es darf weder das Öffnen verhindern noch dem Text den Platz nehmen. Was sich nicht lesen lässt, wird gemeldet.
  const aside = async (p: string, use: (xml: string) => void) => { try { const d = await zip.read(p); if (d) use(xmlText(d)) } catch { notes.add('properties', '#unreadable') } }
  const core = new Map<string, string>()
  let custom = false
  await aside('docProps/core.xml', xml => { let at = ''; scan(xml, { open(n) { at = n }, close() { at = '' }, text(t) { if (at) core.set(at, (core.get(at) ?? '') + t) } }) })
  await aside('docProps/custom.xml', xml => { custom = /<(\w+:)?property\b/.test(xml) })
  propertyLosses(notes, core, custom)
  for (const n of zip.names) if (/^customxml\/item\d+\.xml$/.test(n)) await aside(n, xml => { if (/<(\w+:)?Source>/.test(xml)) notes.add('other', '#sources') })
  if (whole?.k.some(x => x.n === 'background' && attr(x.a, 'w:color'))) notes.add('sectionLook', '#pageColor')
  if (langs.size > 1 || [...langs].some(l => l !== 'de' && l !== 'en')) notes.add('charLook', '#lang')
  const json: J = { type: 'doc', ...docAttrs(main_.page, head, foot, anchored(content), headNum), content }
  // [feature:doctrack]
  // Formatänderungen bleiben als Endfassung; ist die Nachverfolgung in der Datei eingeschaltet, bleibt sie es auch
  if (FORMAT_CHANGES.some(n => find(body, n).length)) notes.add('trackLost')
  if (on(kid(settings, 'trackRevisions'))) json.attrs = { ...json.attrs, track: true }
  // [/feature:doctrack]
  const root = schema.nodeFromJSON(json)
  root.check()
  const doc: Doc = { doc: root, files }, text = writeDoc(doc), size = byteSize(text)
  if (size > limits.doc) {
    const bare = byteSize(writeDoc({ doc: root, files: {} }))
    throw new DocxError(bare > limits.doc ? 'text' : 'images', size, limits.doc)
  }
  return { doc, text, notes: notes.list() }
}

// [feature:doctoc]
type Ev = { t: 'begin' | 'separate' | 'end' | 'instr'; v: string; e: El }
/** Feldanfänge, -trennungen, -enden und Anweisungen eines Absatzes in der Reihenfolge des Textes */
function fieldEvents(p: El): Ev[] {
  const out: Ev[] = [], walk = (e: El) => { for (const x of e.k) {
    if (x.n === 'pPr' || x.n === 'rPr' || x.n === 'drawing' || x.n === 'pict') continue
    if (x.n === 'fldChar') { const t = attr(x.a, 'w:fldCharType'); if (t === 'begin' || t === 'separate' || t === 'end') out.push({ t, v: '', e: x }) }
    else if (x.n === 'instrText') out.push({ t: 'instr', v: x.t, e: x })
    else walk(x)
  } }
  walk(p)
  return out
}
/** Beginnt hier ein Verzeichnis? i: Stelle des Feldanfangs */
function tocStart(ev: Ev[]): { i: number; code: string } | null {
  for (let i = 0; i < ev.length; i++) if (ev[i].t === 'begin') {
    let code = ''
    for (let k = i + 1; k < ev.length && ev[k].t === 'instr'; k++) code += ev[k].v
    return /^\s*TOC\b/i.test(code) ? { i, code } : null
  }
  return null
}
// [feature:doctrack]
/** Frühere Fassungen von Formaten: Sie gehen beim Lesen verloren und werden gemeldet */
const FORMAT_CHANGES = ['rPrChange', 'pPrChange', 'tblPrChange', 'sectPrChange', 'tcPrChange', 'trPrChange', 'tblGridChange', 'numberingChange']
// [/feature:doctrack]
const SHOWN = /^(drawing|pict|object|sym|footnoteReference|endnoteReference|oMath)$/
/** Steht hier etwas, das im Dokument zu sehen ist? */
const shown = (e: El): boolean => e.k.some(x => x.n === 'pPr' || x.n === 'rPr' ? false : x.n === 't' || x.n === 'delText' ? !!x.t.trim() : x.n === 'br' ? attr(x.a, 'w:type') === 'page' : SHOWN.test(x.n) || !(x.n === 'r' && on(path(x, 'rPr', 'vanish'))) && shown(x))
/** Absatz vor oder nach (after) einem Element teilen; null: Auf der Seite ohne das Verzeichnis ist nichts zu sehen. Umbruch davor und Nummer gelten für den vorderen Teil, Abschnitt und Absatzmarke für den hinteren. */
function cut(p: El, at: El, after: boolean): [El, El] | null {
  const halves = (e: El): [El, El] | null => {
    for (let i = 0; i < e.k.length; i++) {
      const x = e.k[i], two = x === at ? null : halves(x)
      if (x !== at && !two) continue
      return [{ ...e, k: [...e.k.slice(0, i), ...(two ? [two[0]] : after ? [x] : [])] }, { ...e, k: [...e.k.slice(0, i).filter(y => y.n === 'pPr' || y.n === 'rPr'), ...(two ? [two[1]] : after ? [] : [x]), ...e.k.slice(i + 1)] }]
    }
    return null
  }
  const two = halves(p)
  if (!two || !shown(two[after ? 1 : 0])) return null
  const props = (e: El, drop: RegExp, add: El[] = []): El => ({ ...e, k: [{ n: 'pPr', a: '', t: '', k: [...(kid(e, 'pPr')?.k ?? []).filter(x => !drop.test(x.n)), ...add] }, ...e.k.filter(x => x.n !== 'pPr')] })
  const none = (n: string, k: El[] = []): El => ({ n, a: k.length ? '' : ' w:val="0"', t: '', k })
  return [props(two[0], /^(sectPr|rPr)$/), props(two[1], /^(pageBreakBefore|numPr)$/, [none('pageBreakBefore'), none('numPr', [none('numId')])])]
}
const plainText = (nodes: J[]): string => nodes.map(n => n.type === 'text' ? n.text ?? '' : n.type === 'br' ? ' ' : n.content ? plainText(n.content) : '').join('')
// [/feature:doctoc]
// [feature:docpage]
const PAPER_TWIPS: Record<Paper, [number, number]> = {
  a4: [11906, 16838], a5: [8391, 11906], letter: [12240, 15840] }
// [/feature:docpage]
/** Das Element, das x unmittelbar enthält */
const holds = (e: El, x: El): El | undefined => { if (e.k.includes(x)) return e; for (const y of e.k) { const f = holds(y, x); if (f) return f } }
/** Wie stark die Gruppen um ein Bild es strecken, waagerecht und senkrecht */
function zoomOf(e: El, x: El): [number, number] | null {
  if (e === x) return [1, 1]
  for (const y of e.k) {
    const z = zoomOf(y, x), g = path(e, 'grpSpPr', 'xfrm'), k = (n: string) => { const to = num(attr(kid(g, 'ext')?.a ?? '', n)), from = num(attr(kid(g, 'chExt')?.a ?? '', n)); return to && from ? to / from : 1 }
    if (z) return [z[0] * k('cx'), z[1] * k('cy')]
  }
  return null
}
const docAttrs = (page: unknown, head: unknown, foot: unknown, comments: unknown = null, headnum = false) => { const attrs = { ...(page ? { page } : {}), ...(head ? { head } : {}), ...(foot ? { foot } : {}), ...(comments ? { comments } : {}), ...(headnum ? { headnum } : {}) }; return Object.keys(attrs).length ? { attrs } : {} }

// [feature:dochead]
/** Text einer Kopf- oder Fußzeile: die erste nicht leere Zeile, durch Tabulatoren in links, Mitte, rechts geteilt. lost: Es gab mehr (Bilder, weitere Zeilen, Tabellen). */
function readBand(h: El): { band: Band | null; lost: boolean } {
  const paras = find(h, 'p', 'tbl'), has = (p: El) => find(p, 't').some(t => t.t.trim()) || find(p, 'instrText').length > 0 || find(p, 'fldSimple').length > 0
  const full = paras.filter(has)
  let lost = full.length > 1 || find(h, 'tbl').length > 0 && find(h, 'tbl').some(t => find(t, 't').some(x => x.t.trim())) || find(h, 'drawing').length > 0 || find(h, 'pict').length > 0
  const p = full[0]
  if (!p) return { band: null, lost }
  const segs = ['']
  let field: { code: string; result: string; phase: 'code' | 'result' }[] = []
  const put = (s: string) => { if (field.length) { const f = field[field.length - 1]; if (f.phase === 'result') f.result += s } else segs[segs.length - 1] += s }
  const token = (code: string) => /^\s*PAGE\b/i.test(code) ? '{page}' : /^\s*NUMPAGES\b/i.test(code) ? '{pages}' : null
  const walk = (e: El) => {
    for (const x of e.k) {
      if (x.n === 'pPr' || x.n === 'rPr') continue
      if (x.n === 't') put(x.t)
      else if ((x.n === 'tab' || x.n === 'ptab') && !field.length) segs.push('')
      else if (x.n === 'noBreakHyphen') put('\u2011')
      else if (x.n === 'fldChar') {
        const type = attr(x.a, 'w:fldCharType')
        if (type === 'begin') field.push({ code: '', result: '', phase: 'code' })
        else if (type === 'separate' && field.length) field[field.length - 1].phase = 'result'
        else if (type === 'end' && field.length) { const f = field.pop()!; put(token(f.code) ?? f.result) }
      } else if (x.n === 'instrText') { if (field.length && field[field.length - 1].phase === 'code') field[field.length - 1].code += x.t }
      else if (x.n === 'fldSimple') { const t = token(attr(x.a, 'w:instr') ?? ''); if (t) put(t); else walk(x) }
      else if (x.n === 'r' || x.n === 'hyperlink' || x.n === 'ins' || x.n === 'smartTag' || x.n === 'sdt' || x.n === 'sdtContent') walk(x)
    }
  }
  walk(p)
  const jc = val(path(p, 'pPr', 'jc')), clean = segs.map(x => x.replace(/\s+/g, ' ').trim().slice(0, MAX_BAND))
  const band: Band = clean.length === 1 ? { l: jc === 'center' ? '' : jc === 'right' || jc === 'end' ? '' : clean[0], c: jc === 'center' ? clean[0] : '', r: jc === 'right' || jc === 'end' ? clean[0] : '' }
    : clean.length === 2 ? { l: clean[0], c: '', r: clean[1] } : { l: clean[0], c: clean[1], r: clean.slice(2).filter(Boolean).join(' ').slice(0, MAX_BAND) }
  if (clean.length > 3 || segs.some(x => x.trim().length > MAX_BAND)) lost = true
  return { band: emptyBand(band) ? null : band, lost }
}
// [/feature:dochead]

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
function format(n: number, fmt: string): string {
  if (n < 1 || n > 9999) return String(n)
  if (/Letter$/.test(fmt)) { const s = String.fromCharCode(97 + (n - 1) % 26).repeat(Math.min(20, Math.ceil(n / 26))); return fmt[0] === 'u' ? s.toUpperCase() : s }
  if (/Roman$/.test(fmt)) { let s = '', k = n; for (const [v, c] of ROMAN) while (k >= v) { s += c; k -= v } return fmt[0] === 'u' ? s.toUpperCase() : s }
  return fmt === 'decimalZero' && n < 10 ? '0' + n : String(n)
}

/** Formel als Textzeile: Brüche mit /, Hochgestelltes mit ^ */
function math(e: El): string {
  const all = (x: El | undefined): string => x ? x.n === 't' ? x.t : x.k.map(one).join('') : ''
  const group = (x: El | undefined) => { const s = all(x).trim(); return /^[\p{L}\p{N}.,]*$/u.test(s) ? s : `(${s})` }
  const one = (x: El): string => {
    const at = (n: string) => kid(x, n), pr = (box: string, n: string) => { const p = path(x, box, n); return p && attr(p.a, 'm:val') }
    switch (x.n) {
      case 't': return x.t
      case 'f': return `${group(at('num'))}/${group(at('den'))}`
      case 'sSup': return `${all(at('e'))}^${group(at('sup'))}`
      case 'sSub': return `${all(at('e'))}_${group(at('sub'))}`
      case 'sSubSup': return `${all(at('e'))}_${group(at('sub'))}^${group(at('sup'))}`
      case 'rad': return `${all(at('deg')) ? group(at('deg')) : ''}√(${all(at('e'))})`
      case 'nary': return `${pr('naryPr', 'chr') ?? '∫'}${at('sub') && all(at('sub')) ? '_' + group(at('sub')) : ''}${at('sup') && all(at('sup')) ? '^' + group(at('sup')) : ''} ${all(at('e'))}`
      case 'd': return `${pr('dPr', 'begChr') ?? '('}${kids(x, 'e').map(all).join('; ')}${pr('dPr', 'endChr') ?? ')'}`
      case 'm': return `[${kids(x, 'mr').map(r => kids(r, 'e').map(all).join(' ')).join('; ')}]`
      case 'func': return `${all(at('fName'))}(${all(at('e'))})`
      default: return x.k.map(one).join('')
    }
  }
  return all(e).replace(/[\p{Cc}]/gu, ' ')
}

/** Aus einzelnen Absätzen Listen und Zitate bauen. Verschachtelt wird nach Ebene, bei verschiedenen Listen nach Einzug. */
function build(list: Item[]): J[] {
  const out: J[] = []
  let quote: J | null = null
  interface Open { k: ListInfo['k']; key: string; lvl: number; left: number; next: number; node: J }
  let open: Open[] = []
  const NEAR = 120, TYPE = { bullet: 'bullet_list', ordered: 'ordered_list', check: 'check_list' } as const
  list.forEach((x, at) => {
    const l = x.list
    if (!!x.quote !== !!quote) { open = []; quote = null; if (x.quote) out.push(quote = { type: 'quote', content: [] }) }
    const root = quote ? quote.content! : out
    if (!l) {
      // Weiterer Absatz im selben Punkt: so benannt, oder eingerückt zwischen zwei Punkten derselben Liste
      let deep = open.filter(o => o.left <= x.left + NEAR).pop()
      let next: ListInfo | undefined
      if (deep && x.left > 0) for (let i = at + 1; i < list.length && i < at + 50; i++) { if (list[i].list) next = list[i].list; if (next || list[i].left <= 0) break }
      if (deep && (x.cont || (x.table && Math.abs(deep.left - x.left) <= 20) || (x.left > 0 && next && next.key === open[0]?.key && next.k === open[0].k && x.nodes.every(n => n.type === 'paragraph')))) {
        open = open.slice(0, open.indexOf(deep) + 1)
        for (const n of x.nodes) if (n.attrs && 'indent' in n.attrs) n.attrs.indent = Math.max(0, Math.min(MAX_INDENT, Math.round((x.left - deep.left) / INDENT)))
        const items = deep.node.content!; items[items.length - 1].content!.push(...x.nodes)
      } else { open = []; root.push(...x.nodes) }
      return
    }
    const item: J = { type: l.k === 'check' ? 'check_item' : 'list_item', ...(l.k === 'check' ? { attrs: { done: l.done } } : {}), content: x.nodes }
    const same = (o: Open) => o.key === l.key && l.key !== 'check'
    const deeper = (o: Open) => same(o) ? o.lvl > l.lvl : o.left > x.left + NEAR
    const level = (o: Open) => same(o) ? o.lvl === l.lvl : Math.abs(o.left - x.left) <= NEAR
    while (open.length && deeper(open[open.length - 1])) open.pop()
    let top: Open | undefined = open[open.length - 1]
    if (top && level(top)) {
      if (top.k === l.k && (l.k !== 'ordered' || top.next === l.n)) { top.node.content!.push(item); top.next = l.n + 1; top.key = l.key; top.lvl = l.lvl; return }
      open.pop(); top = open[open.length - 1]
    }
    const node: J = { type: TYPE[l.k], ...(l.k === 'ordered' ? { attrs: { order: l.n, ...(l.multi ? { numbering: 'multi' } : {}) } } : {}), content: [item] }
    if (top) { const items = top.node.content!; items[items.length - 1].content!.push(node) } else root.push(node)
    open.push({ k: l.k, key: l.key, lvl: l.lvl, left: x.left, next: l.n + 1, node })
  })
  return out
}
