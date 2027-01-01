// Dokument aus einer OpenDocument-Datei (.odt) lesen. Die Datei selbst bleibt unverändert; Verweise nach außen werden nie abgerufen.
// Das Ergebnis hat dieselbe Form wie das aus einer Word-Datei (docx/read.ts): Dokument nach doc/schema.ts, Bilder unter files, Meldungen für alles, was anders ist.
import { byteSize, type Doc, type DocFile, type Files, newFileId, writeDoc } from '../doc/format.ts'
import { toBase64 } from '../doc/images.ts'
import { FONTS, MAX_INDENT, safeHref, schema } from '../doc/schema.ts'
import { MAX_NOTE } from '../doc/footnote.ts' // [feature:docfootnote]
import { type Band, emptyBand, MAX_BAND } from '../doc/setup.ts' // [feature:dochead]
import { MARGIN, okPage, type PageSetup, PAPER, PAPER_NAMES, tidyPage } from '../doc/setup.ts' // [feature:docpage]
import { picture } from '../images.ts'
import { type ImportedDoc, type ImportOptions } from '../docx/read.ts'
import { DocxError, LIMITS, Notes } from '../docx/notes.ts'
import { scan, xmlText } from '../xlsx/xml.ts'
import { openZip } from '../xlsx/zip.ts'
import { geometry } from '../doc/setup.ts'
import { cellLosses, charLosses, documentLosses, FIELDS, frameLosses, layoutLosses, levelLosses, LOOK, OWN_STYLE, paraLosses, partLosses, pictureLosses, SILENT, tableKidLosses, tablePartLosses, textLoss } from './known.ts'
import { OdfStyles } from './styles.ts'
import { ODT_MIME } from './zip.ts'
import { attrs, px } from './xml.ts'

interface E { n: string; a: Record<string, string>; k: (E | string)[] }
interface Mark { type: string; attrs?: Record<string, unknown> }
interface J { type: string; attrs?: Record<string, unknown>; content?: J[]; marks?: Mark[]; text?: string }
/** Eine Einzugsstufe in Pixeln */
const INDENT = 48
const HEX = /^#[0-9a-f]{6}$/i
const KNOWN = new Map(FONTS.map(f => [f[0].toLowerCase(), f[0]]))
const SAME: Record<string, string> = { helvetica: 'Arial', 'helvetica neue': 'Arial', 'liberation sans': 'Arial', arimo: 'Arial', carlito: 'Calibri', caladea: 'Cambria', 'liberation serif': 'Times New Roman', tinos: 'Times New Roman', times: 'Times New Roman', courier: 'Courier New', 'liberation mono': 'Courier New', cousine: 'Courier New', gelasio: 'Georgia' }
/** Alle Elemente mit Verschachtelung und Text; left zählt die noch erlaubten Elemente */
function tree(xml: string, left: { n: number }, depth: number): E {
  const root: E = { n: '', a: {}, k: [] }, open = [root]
  scan(xml, {
    open(n, a) {
      if (--left.n < 0) throw new DocxError('tooBig')
      if (open.length > depth) throw new DocxError('broken')
      const e: E = { n, a: a.includes('=') ? attrs(a) : {}, k: [] }
      open[open.length - 1].k.push(e); open.push(e)
    },
    close() { open.pop() },
    text(s) { const e = open[open.length - 1]; if (e !== root) e.k.push(s) },
  })
  return root.k.find((x): x is E => typeof x !== 'string') ?? root
}
const kids = (e: E | undefined, n?: string): E[] => (e?.k.filter((x): x is E => typeof x !== 'string' && (!n || x.n === n))) ?? []
const kid = (e: E | undefined, n: string): E | undefined => kids(e, n)[0]
/** Alle Elemente mit diesem Namen, in der Reihenfolge des Textes */
const find = (e: E, n: string, out: E[] = []): E[] => { for (const x of kids(e)) { if (x.n === n) out.push(x); find(x, n, out) } return out }
const textOf = (e: E): string => e.k.map(x => typeof x === 'string' ? x : x.n === 's' ? ' '.repeat(Math.min(100, Number(x.a['text:c']) || 1)) : x.n === 'tab' ? '\t' : x.n === 'line-break' ? '\n' : x.n === 'annotation' ? '' : textOf(x)).join('')
/** Steht im Text für etwas Sichtbares */
const SEEN = /^(s|tab|line-break|frame|note)$/
const shows = (e: E): boolean => e.k.some(x => typeof x === 'string' ? !!x.trim() : SEEN.test(x.n) || FIELDS.has(x.n) || shows(x))
const A = (e: E, name: string) => e.a[name]
const int = (v: string | undefined, d = 1, max = 1000) => Math.max(1, Math.min(max, Math.floor(Number(v)) || d))

/** Schrift aus der Datei als Schrift von dmOffice; null: keine passende */
const fontOf = (name: string | undefined): string | null => { const n = (name ?? '').replace(/^['"]|['"]$/g, '').split(',')[0].trim().toLowerCase(); return n ? KNOWN.get(n) ?? KNOWN.get((SAME[n] ?? '').toLowerCase()) ?? null : null }


export async function readOdt(data: Uint8Array, o: ImportOptions = {}): Promise<ImportedDoc> {
  const limits = o.limits ?? LIMITS, zip = openZip(data, { ...limits, cells: 0 }), notes = new Notes(), left = { n: limits.elements }
  const load = async (p: string) => { const d = await zip.read(p); return d ? xmlText(d) : null }
  const mime = await zip.read('mimetype')
  if (!mime) throw new DocxError('broken')
  if (!new TextDecoder().decode(mime).startsWith(ODT_MIME)) throw new DocxError('oldFormat')
  if ((await load('META-INF/manifest.xml'))?.includes('encryption-data')) throw new DocxError('password')
  const contentXml = await load('content.xml'), stylesXml = await load('styles.xml')
  if (!contentXml) throw new DocxError('broken')
  const st = new OdfStyles()
  if (stylesXml) st.read(stylesXml)
  st.read(contentXml)
  if (zip.names.some(n => /^(Basic|Scripts)\//i.test(n))) notes.add('macros')
  const root = tree(contentXml, left, limits.depth), styles = stylesXml ? tree(stylesXml, left, limits.depth) : undefined
  const whole = kid(kid(root, 'body'), 'text')
  if (!whole) throw new DocxError('broken')
  /** Ohne ausgeblendeten Text, der sonst sichtbar würde. hide: Der Text darum herum ist ausgeblendet; eine Zeichenvorlage kann ihn wieder einblenden. */
  const visible = (e: E, hide = false): E => ({ ...e, k: e.k.flatMap((x): (E | string)[] => {
    const gone = (): [] => { notes.add('hidden'); return [] }
    if (typeof x === 'string') return !hide ? [x] : x.trim() ? gone() : []
    if (x.n === 'tracked-changes') return [x]
    if (x.n === 'section' && (A(x, 'text:display') === 'none' || A(x, 'text:display') === 'condition' && A(x, 'text:is-hidden') === 'true')) return gone()
    const para = x.n === 'p' || x.n === 'h', show = para || x.n === 'span' ? st.resolve(para ? 'paragraph' : 'text', A(x, 'text:style-name')).p['text.display'] : undefined
    const now = show === 'none' || show !== 'true' && hide || para && find(x, 'hidden-paragraph').some(y => A(y, 'text:is-hidden') === 'true')
    if (now && (SEEN.test(x.n) || FIELDS.has(x.n))) return gone()
    const y = visible(x, now)
    // Ganz ausgeblendete Absätze und die Listenpunkte darum nehmen keinen Platz ein
    if (now && para && !shows(y)) return gone()
    return /^list(-item|-header)?$/.test(x.n) && kids(x).length && !kids(y).length ? [] : [y]
  }) })
  const hiding = [contentXml, stylesXml].some(x => x && /:(display|is-hidden)\s*=/.test(x)), text = hiding ? visible(whole) : whole

  // Vorlagen als Elemente: Namen, Tabstopps, Listenebenen und anderes, was die Eigenschaften nicht zeigen
  const raw = new Map<string, E>(), automatic = new Set<string>(), levels = new Map<string, E[]>()
  for (const [x, auto] of [[kid(styles, 'styles'), false], [kid(root, 'automatic-styles'), true]] as const) for (const e of kids(x)) {
    if (e.n === 'style') { const k = `${A(e, 'style:family')}:${A(e, 'style:name')}`; raw.set(k, e); if (auto) automatic.add(k)
    }
    else if (e.n === 'list-style') { const l: E[] = []; for (const y of kids(e)) l[(Number(A(y, 'text:level')) || 1) - 1] = y; levels.set(A(e, 'style:name') ?? '', l) }
  }
  documentLosses(notes, styles, find(text, 'note').some(n => A(n, 'text:note-class') !== 'endnote'))
  if (kids(kid(root, 'scripts')).some(x => kids(x).length)) notes.add('macros')

  // ---------------- Formate ----------------
  let base = { ...st.resolve('paragraph', st.styles.has('paragraph:Standard') ? 'Standard' : undefined).p }
  const names = (family: string, name: string | undefined): string[] => { const out: string[] = []; for (let n = name, i = 0; n && i < 20; i++) { out.push(n); n = st.styles.get(`${family}:${n}`)?.parent } return out }
  const bold = (p: Record<string, string>) => /^(bold|[6-9]00)$/.test(p['text.font-weight'] ?? '')
  const italic = (p: Record<string, string>) => /^(italic|oblique)$/.test(p['text.font-style'] ?? '')
  const lined = (p: Record<string, string>, k: string) => !!p[k] && p[k] !== 'none'
  const color = (p: Record<string, string>) => { const c = (p['text.color'] ?? '').toLowerCase(); return HEX.test(c) ? c : '' }
  const fsize = (p: Record<string, string>, of: number) => { const v = p['text.font-size']; if (!v) return undefined; const m = /^([\d.]+)%$/.exec(v); return m ? Math.round(of * Number(m[1])) / 100 : px(v) !== undefined ? Math.round(px(v)! * .75 * 10) / 10 : undefined }
  const baseSize = fsize(base, 12) ?? 12, baseFont = fontOf(base['text.font-name'] ?? base['text.font-family'])
  const sty = null as { def: string } | null, deepest = 4
  if (!sty && ((base['text.font-size'] && Math.abs(baseSize - 11) > .05) || ((base['text.font-name'] ?? base['text.font-family']) && baseFont !== 'Arial') || bold(base) || italic(base) || (color(base) && color(base) !== '#000000'))) notes.add('baseFont', `${(base['text.font-name'] ?? base['text.font-family'] ?? 'Arial').replace(/['"]/g, '')} ${baseSize} pt`)
  /** Wirksame Schriftgröße: Prozentangaben beziehen sich auf die Vorlage darüber */
  const sizeOf = (family: string, name: string | undefined) => names(family, name).reverse().reduce((of, n) => fsize(st.styles.get(`${family}:${n}`)?.p ?? {}, of) ?? of, fsize(st.defaults.get(family) ?? {}, 12) ?? 12)
  /** Benannte Vorlage, die es in dmOffice nicht gibt */
  const useStyle = (family: string, name: string | undefined) => {
    const n = names(family, name).find(x => !automatic.has(`${family}:${x}`)), e = n ? raw.get(`${family}:${n}`) : undefined, shown = e && (A(e, 'style:display-name') ?? n!.replace(/_20_/g, ' '))
    if (shown && !OWN_STYLE.test(shown)) notes.add('styleNames', shown)
  }
  const bandStyle = useStyle
  const props = (family: string, name: string | undefined, part: string) => names(family, name).map(n => kid(raw.get(`${family}:${n}`), part)).filter(x => x !== undefined)
  /** Eigene Tabstopps, soweit im Absatz ein Tabulator steht, und Initialen */
  const extras = (e: E, sn: string | undefined) => {
    const list = props('paragraph', sn, 'paragraph-properties'), stops = list.map(x => kid(x, 'tab-stops')).find(Boolean)
    if (kids(stops, 'tab-stop').length && find(e, 'tab').length) notes.add('tabs')
    if (list.some(x => Number(kid(x, 'drop-cap')?.a['style:lines']) > 1)) notes.add('paraLook', '#dropCap')
    if (list.some(x => Object.keys(kid(x, 'background-image')?.a ?? {}).length)) notes.add('paraLook', '#paraShade')
  }
  /** Seitenvorlage, die mit diesem Absatz oder dieser Tabelle beginnt */
  const masterOf = (e: E): string | undefined => names(e.n === 'table' ? 'table' : 'paragraph', A(e, e.n === 'table' ? 'table:style-name' : 'text:style-name')).map(n => raw.get(`${e.n === 'table' ? 'table' : 'paragraph'}:${n}`)?.a['style:master-page-name']).find(Boolean)
  /** Beginnt mit diesem Absatz oder dieser Tabelle eine neue Seite? */
  const breaksBefore = (x: E | undefined): boolean => !!x && (!!masterOf(x) || (x.n === 'table' ? st.resolve('table', A(x, 'table:style-name')).p['table.break-before'] : st.resolve('paragraph', A(x, 'text:style-name')).p['paragraph.break-before']) === 'page')
  const starts: E[] = [], gatherStarts = (e: E) => { for (const x of kids(e)) if (x.n !== 'tracked-changes' && x.n !== 'forms') { if (/^(p|h|table)$/.test(x.n)) starts.push(x); if (x.n !== 'p' && x.n !== 'h') gatherStarts(x) } }
  gatherStarts(text)
  const langs = new Set<string>()
  /** Zeichenformate einer Vorlage, soweit sie von der Grundschrift des Dokuments abweichen */
  const marksOf = (p: Record<string, string>, of: number): Mark[] => {
    const out: Mark[] = [], b = (k: string) => !!base[k]
    if (bold(p) && !bold(base)) out.push({ type: 'bold' })
    if (italic(p) && !italic(base)) out.push({ type: 'italic' })
    if (lined(p, 'text.text-underline-style') && !b('text.text-underline-style')) out.push({ type: 'underline' })
    if (lined(p, 'text.text-line-through-style') && !b('text.text-line-through-style')) out.push({ type: 'strike' })
    const pos = (p['text.text-position'] ?? '').trim().split(/\s+/)[0]
    if (pos) { const n = parseFloat(pos); if (/^super/.test(pos) || n > 0) out.push({ type: 'sup' }); else if (/^sub/.test(pos) || n < 0) out.push({ type: 'sub' }) }
    const c = color(p)
    if (c && c !== color(base) && c !== '#000000') out.push({ type: 'color', attrs: { hex: c } })
    const bg = (p['text.background-color'] ?? '').toLowerCase()
    if (HEX.test(bg) && bg !== '#ffffff') out.push({ type: 'marker', attrs: { hex: bg } })
    const sz = fsize(p, of)
    if (sz !== undefined && sz >= 4 && sz <= 200 && Math.abs(sz - baseSize) > .05) out.push({ type: 'size', attrs: { pt: sz } })
    const fn = p['text.font-name'] ?? p['text.font-family']
    if (fn && fn.replace(/^['"]|['"]$/g, '') !== (base['text.font-name'] ?? base['text.font-family'] ?? '').replace(/^['"]|['"]$/g, '')) {
      const f = fontOf(fn)
      if (f && f !== baseFont) out.push({ type: 'font', attrs: { name: f } }); else if (!f) notes.add('fonts', fn.replace(/^['"]|['"]$/g, '').split(',')[0].trim())
    }
    if (/^(uppercase|lowercase|capitalize)$/.test(p['text.text-transform'] ?? '') || p['text.font-variant'] === 'small-caps' || p['text.text-outline'] === 'true') notes.add('effects')
    return out
  }

  // ---------------- Seite ----------------
  // Es gilt die Seitenvorlage, mit der das Dokument beginnt
  const masters = kids(kid(styles, 'master-styles'), 'master-page'), firstMaster = starts[0] && masterOf(starts[0]), master = masters.find(m => A(m, 'style:name') === firstMaster) ?? masters.find(m => A(m, 'style:name') === 'Standard') ?? masters[0], masterName = master && A(master, 'style:name')
  if (starts.some(x => { const m = masterOf(x); return m && masterName && m !== masterName }) || master && (A(master, 'style:next-style-name') ?? masterName) !== masterName) notes.add('page')
  const layout = styles && find(styles, 'page-layout').find(l => A(l, 'style:name') === (master ? A(master, 'style:page-layout-name') : undefined))
  // [feature:docpage]
  let page: PageSetup | null = null
  const lp = kid(layout, 'page-layout-properties')
  if (lp) {
    const mm = (v: string | undefined) => { const p = px(v); return p === undefined ? undefined : p / (96 / 25.4) }
    const w = mm(A(lp, 'fo:page-width')), h = mm(A(lp, 'fo:page-height')), land = w !== undefined && h !== undefined && w > h
    const size = PAPER_NAMES.find(n => { const [a, b] = PAPER[n]; return w !== undefined && h !== undefined && Math.abs(Math.min(w, h) - a) < 2 && Math.abs(Math.max(w, h) - b) < 2 })
    const m = ['top', 'right', 'bottom', 'left'].map(s => { const v = mm(A(lp, `fo:margin-${s}`) ?? A(lp, 'fo:margin')); return v === undefined ? MARGIN.normal : Math.max(MARGIN.min, Math.min(MARGIN.max, Math.round(v * 10) / 10)) }) as PageSetup['m']
    if (['top', 'right', 'bottom', 'left'].some(s => { const v = mm(A(lp, `fo:margin-${s}`) ?? A(lp, 'fo:margin')); return v !== undefined && (v > MARGIN.max || v < MARGIN.min) })) notes.add('page')
    if (size) page = tidyPage({ size, land, m }); else notes.add('page')
    if (!okPage(page)) { page = null; notes.add('page') }
  }
  // [feature:docpage:else]
  // const page = null
  // [/feature:docpage]
  const geo = geometry(page)
  /** Platz in Pixeln, wie ihn odtWrite.ts beim Speichern rechnet; Bildbreiten beziehen sich darauf */
  let room = geo.textW
  let place: 'list' | 'cell' | '' = ''
  /** Im Verzeichnis zählt das Aussehen nicht: Dass es fester Text wird, steht schon in den Meldungen */
  let inIndex = false

  // ---------------- Bilder ----------------
  const files: Files = {}, media = new Map<string, Promise<{ id: string; w: number; h: number; turned: boolean } | null>>()
  function image(path: string) {
    let m = media.get(path)
    if (!m) media.set(path, m = (async () => {
      const d = await zip.read(path), name = path.replace(/^.*\//, '')
      if (!d) return null
      let p = picture(d), f: DocFile | null = null
      if (o.readImage) {
        f = await o.readImage(new File([d as BlobPart], name, { type: p?.mime ?? '' })).catch(() => null)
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
  interface IC { lang?: string; out: J[]; marks: Mark[]; sp: boolean; after: J[]; plain: boolean; /** Der Absatz trennt Silben */ hyph?: boolean }
  const withMark = (c: IC, add: Mark[]): Mark[] => { const old = c.marks; c.marks = [...old.filter(m => !add.some(a => a.type === m.type || (a.type === 'sup' && m.type === 'sub') || (a.type === 'sub' && m.type === 'sup'))), ...add]; return old }
  const put = (c: IC, s: string) => {
    if (c.lang && /\p{L}/u.test(s)) langs.add(c.lang.toLowerCase()); if (s) c.out.push({ type: 'text', text: s, ...(c.marks.length ? { marks: c.marks.map(m => ({ ...m })) } : {}) }) }
  // [feature:docfootnote]
  /** Mehr als ein Absatz schlichter Text in 10 pt */
  const richNote = (e: E): boolean => { const ps = kids(kid(e, 'note-body')), sn = ps[0] && A(ps[0], 'text:style-name'), p = st.resolve('paragraph', sn).p; return ps.length > 1 || ps.some(x => x.n !== 'p' || kids(x).some(y => y.n !== 's' && y.n !== 'tab')) || !!kid(e, 'note-citation')?.a['text:label'] || find(kid(e, 'note-body')!, 'p').some(x => textOf(x).length > MAX_NOTE) || !!raw.size && (Math.abs(sizeOf('paragraph', sn) - 10) > .05 || bold(p) || italic(p) || !!color(p) && color(p) !== '#000000' || !!px(p['paragraph.margin-left']) || !!px(p['paragraph.text-indent'])) }
  const note = (e: E): string => kids(kid(e, 'note-body')).map(p => textOf(p).replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ').slice(0, MAX_NOTE)
  // [/feature:docfootnote]

  async function inline(list: (E | string)[], c: IC): Promise<void> {
    for (const x of list) {
      if (typeof x === 'string') {
        let s = x.replace(/[ \t\r\n]+/g, ' ')
        if (c.sp && s.startsWith(' ')) s = s.slice(1)
        if (s) { put(c, s); c.sp = s.endsWith(' ') }
        continue
      }
      textLoss(notes, x)
      switch (x.n) {
        case 's': put(c, ' '.repeat(int(A(x, 'text:c'), 1, 200))); c.sp = false; break
        case 'tab': put(c, '\t'); c.sp = false; break
        case 'line-break': c.out.push({ type: 'br' }); c.sp = true; break
        case 'span': case 'a': {
          const p = x.n === 'span' ? st.resolve('text', A(x, 'text:style-name')).p : {}
          const add = x.n === 'span' ? marksOf(p, baseSize) : [], lang = c.lang
          if (x.n === 'span') { charLosses(notes, p); useStyle('text', A(x, 'text:style-name')); c.lang = p['text.language'] ?? c.lang }
          // Ein Textstück ohne Silbentrennung in einem Absatz, der trennt: Das Dokument führt die Trennung nur je Absatz mit
          if (x.n === 'a') {
            const href = A(x, 'xlink:href') ?? '', safe = safeHref(href)
            if (href.startsWith('#')) notes.add('internalLinks'); else if (safe) add.push({ type: 'link', attrs: { href: safe } }); else if (href) notes.add('links')
          }
          const old = withMark(c, add)
          await inline(x.k, c)
          c.marks = old; c.lang = lang; break
        }
        case 'frame': await frame(x, c); break
        case 'note': {
          // [feature:docfootnote]
          const t = note(x)
          if (t) c.out.push({ type: 'footnote', attrs: { text: t } }); else notes.add('footnotes')
          if (t && A(x, 'text:note-class') === 'endnote') notes.add('endnotes')
          if (t && richNote(x)) notes.add('noteFormat')
          // [feature:docfootnote:else]
          // notes.add('footnotes')
          // [/feature:docfootnote]
          break
        }
        case 'annotation': notes.add('comments'); break
        case 'ruby': await inline(kid(x, 'ruby-base')?.k ?? [], c); break
        case 'hidden-text': case 'hidden-paragraph': notes.add('hidden'); break
        default:
          if (SILENT.has(x.n)) break
          if (FIELDS.has(x.n)) notes.add('fields')
          await inline(x.k, c)
      }
    }
  }

  async function frame(x: E, c: IC) {
    const img = kid(x, 'image'), box = kid(x, 'text-box')
    frameLosses(notes, x)
    if (box) { notes.add('textBoxes'); c.after.push(...await blocks(box.k)) }
    // Das Ersatzbild eines Diagramms oder einer Tabelle bleibt, das Objekt selbst fehlt
    if (kid(x, 'object') || kid(x, 'object-ole')) notes.add(!img && find(x, 'math').length ? 'math' : 'objects')
    if (img) {
      const href = A(img, 'xlink:href') ?? ''
      if (!href || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href) || href.startsWith('..')) { notes.add('imageLinks'); return }
      if (o.images === false) { notes.add('imagesOff'); return }
      if (A(x, 'text:anchor-type') && A(x, 'text:anchor-type') !== 'as-char') notes.add('floating')
      pictureLosses(notes, x, st.resolve('graphic', A(x, 'draw:style-name')).p)
      const got = await image(href.replace(/^\.\//, ''))
      if (!got) { notes.add('imageFormat', href.replace(/^.*\//, '')); return }
      const w = px(A(x, 'svg:width')) ?? 0, h = px(A(x, 'svg:height')) ?? 0, natural = Math.min(got.w, room, geo.textH * got.w / got.h), pct = Math.round(w / room * 1000) / 10
      // Verzerrt: Die Höhe passt nicht zu Breite und Seitenverhältnis des Bildes; Rundung zählt nicht
      if (w && h && Math.abs(h - w * got.h / got.w) > Math.max(2, h * .03) && !got.turned) notes.add('imageEdit')
      if (w > room * 1.01 + 1) notes.add('imageLook', '#tooWide')
      const width = !w || Math.abs(Math.min(w, room) - natural) < 1.5 ? null : Math.min(100, Math.max(2, pct))
      const words = (n: string) => { const y = kid(x, n); return y ? textOf(y).trim() : '' }, title = words('title'), alt = (words('desc') || title).slice(0, 1000)
      if (title && title !== alt) notes.add('imageLook', '#tableAlt')
      c.out.push({ type: 'image', attrs: { file: got.id, alt, width }, ...(c.marks.length ? { marks: c.marks.map(m => ({ ...m })) } : {}) })
      c.sp = false
    }
  }

  /** Überschriften, Titel und Zitate haben das Aussehen von dmOffice (odtWrite.ts) */
  function lookLosses(look: string, sn: string, p: Record<string, string>) {
    const quote = look === 'quote', fn = p['text.font-name'] ?? p['text.font-family'], c = color(p), bg = p['text.background-color'] ?? 'transparent'
    const same = Math.abs(sizeOf('paragraph', sn) - (quote ? baseSize : LOOK[look].size)) <= .05 && bold(p) === !quote && italic(p) === quote && (!c || c === '#000000') && (!fn || fontOf(fn) === (quote ? baseFont : 'Arial')) && !lined(p, 'text.text-underline-style') && !lined(p, 'text.text-line-through-style') && bg === 'transparent' && !/^(uppercase|lowercase|capitalize)$/.test(p['text.text-transform'] ?? '') && (p['text.font-variant'] ?? 'normal') === 'normal'
    if (!same) notes.add(quote ? 'quotes' : 'headings')
  }

  async function paragraphs(e: E, kind: 'p' | 'h'): Promise<J[]> {
    const sn = A(e, 'text:style-name') ?? (sty?.def ?? (st.styles.has('paragraph:Standard') ? 'Standard' : undefined)), look0 = { ...st.resolve('paragraph', sn) }, chain = names('paragraph', sn)
    const level = kind === 'h' ? Number(A(e, 'text:outline-level')) || 1 : 0
    const title = chain.includes('Title'), quote = chain.some(n => /^Quotations?$/.test(n))
    const c: IC = { out: [], marks: [], sp: true, after: [], plain: false, lang: look0.p['text.language'], hyph: look0.p['text.hyphenate'] === 'true' }
    if (!(kind === 'h' || title || quote)) c.marks = marksOf(look0.p, baseSize)
    await inline(e.k, c)
    while (c.out.length && c.out[c.out.length - 1].type === 'text' && /^\s+$/.test(c.out[c.out.length - 1].text!)) c.out.pop()
    const ta = look0.p['paragraph.text-align'], align = ta === 'center' || ta === 'right' || ta === 'end' || ta === 'justify' ? (ta === 'end' ? 'right' : ta) : null
    const ml = quote ? 0 : px(look0.p['paragraph.margin-left']) ?? 0, indent = Math.max(0, Math.min(MAX_INDENT, Math.round(ml / INDENT)))
    const attrs: { align: string | null; indent: number; nr?: object } = { align, indent }, look = kind === 'h' ? 'h' + Math.min(deepest, level) : title ? 'title' : quote ? 'quote' : 'text'
    const rule = kind === 'p' && !c.out.length && !c.after.length && chain.includes('Horizontal_20_Line')
    if (!inIndex) {
      paraLosses(notes, look0.p, rule ? 'rule' : look, place, indent * INDENT)
      extras(e, sn); useStyle('paragraph', sn)
      if (c.out.length) { charLosses(notes, look0.p); if (!sty && look !== 'text' && sn && raw.has(`paragraph:${sn}`)) lookLosses(look, sn, look0.p) }
      if (level > deepest) notes.add('headings')
    }
    const node: J = kind === 'h' ? { type: 'heading', attrs: { ...attrs, level: Math.min(deepest, level) } } : title ? { type: 'title', attrs } : { type: 'paragraph', attrs }
    if (c.out.length) node.content = c.out
    // Vor dem ersten Absatz des Dokuments bewirkt ein Seitenumbruch nichts: Word schreibt ihn dort zu jeder Seitenvorlage, die erste Seite bleibt trotzdem die erste
    const out: J[] = []
    let turn = e !== starts[0] && (look0.p['paragraph.break-before'] === 'page' || !!masterOf(e))
    if (turn) out.push({ type: 'page_break' })
    // So schreibt dmOffice den Seitenumbruch ganz vorn: ein leerer erster Absatz mit eigenem Umbruch (ohne Seitenvorlage, anders als bei Word), dem gleich der nächste Umbruch folgt
    const breakBefore = turn || e === starts[0] && look0.p['paragraph.break-before'] === 'page' && !masterOf(e) && breaksBefore(starts[1])
    // Ein leerer Absatz nur für den Seitenumbruch wird der Seitenumbruch
    const spare = breakBefore && !c.out.length && node.type === 'paragraph' && !c.after.length && !attrs.nr
    // Die Schriftgröße eines leeren Absatzes bestimmt seine Höhe
    const blank = !inIndex && !spare && !rule && !c.out.length
    if (blank && Math.abs(sizeOf('paragraph', sn) - (node.type === 'paragraph' ? baseSize : LOOK[look].size)) > .05) notes.add('spacing', '#emptySize')
    if (!spare) out.push(rule ? { type: 'rule' } : quote && node.type === 'paragraph' ? { type: 'quote', content: [node] } : node)
    if (look0.p['paragraph.break-after'] === 'page') out.push({ type: 'page_break' })
    out.push(...c.after)
    return out
  }


  /** Eine Liste: Ebene und Art stehen in der Listenvorlage */
  async function list(e: E, outer: string | undefined, depth: number): Promise<J> {
    const sn = A(e, 'text:style-name') ?? outer, kind = sn ? st.lists.get(sn)?.[depth] : undefined, ordered = kind === 'number'
    // Checkliste aus dmOffice: Punkte ohne Nummer, die mit einem Kästchen beginnen
    const blank = ordered && st.listFormats.get(sn!)?.[depth] === '', items_ = kids(e).filter(x => x.n === 'list-item' || x.n === 'list-header')
    const check = blank && items_.length > 0 && items_.every(x => { const p = kids(x)[0]; return p?.n === 'p' && /^\s*[☐☑]/.test(textOf(p)) })
    if (blank && !check) notes.add('numberStart')
    if (ordered && !blank && (A(e, 'text:continue-numbering') === 'true' || A(e, 'text:continue-list') || items_.some((x, i) => x.n === 'list-header' || i > 0 && A(x, 'text:start-value')))) notes.add('numberStart')
    if (items_.some(x => A(x, 'text:style-override'))) notes.add('numberFormat')
    const items: J[] = [], outer_ = { place, room }
    room = Math.max(40, room - 36 * (depth + 1))
    // Ein Beginn über dem, was das Dokument aufnimmt, steht mit dem größten da und sperrt: Die Liste zählte sonst anders als in der Datei
    const within = (n: number) => { if (n > 1e6) { notes.add('numberStart'); return 1e6 } return n }
    let order = within(Math.max(0, Math.floor(Number(levels.get(sn ?? '')?.[depth]?.a['text:start-value'] ?? 1)) || 0))
    for (const it of kids(e)) {
      if (it.n !== 'list-item' && it.n !== 'list-header') continue
      if (!items.length && A(it, 'text:start-value')) order = within(Math.max(0, Math.floor(Number(A(it, 'text:start-value'))) || 1))
      const inner: J[] = []
      for (const b of kids(it)) {
        place = 'list'
        if (b.n === 'list') inner.push(await list(b, sn, depth + 1))
        else inner.push(...await blocks([b]))
      }
      // Zitate in Listen sind gewöhnliche Absätze
      if (inner.some(x => x.type === 'quote')) { notes.add('quotes'); inner.splice(0, inner.length, ...inner.flatMap(x => x.type === 'quote' ? x.content! : [x])) }
      // Ein Listenpunkt beginnt mit einem Absatz
      const first = inner[0]
      if (!first || first.type !== 'paragraph') {
        if (first && (first.type === 'heading' || first.type === 'title')) notes.add('headings')
        if (first && (first.type === 'heading' || first.type === 'title')) inner[0] = { type: 'paragraph', attrs: first.attrs && { align: first.attrs.align, indent: first.attrs.indent }, ...(first.content ? { content: first.content } : {}) }
        else inner.unshift({ type: 'paragraph' })
      }
      const box = check ? inner[0].content?.[0] : undefined
      if (box) { const done = box.text![0] === '☑'; box.text = box.text!.replace(/^[☐☑] ?/, ''); if (!box.text) inner[0].content!.shift(); if (!inner[0].content!.length) delete inner[0].content; items.push({ type: 'check_item', attrs: { done }, content: inner }) }
      else items.push({ type: 'list_item', content: inner })
    }
    ({ place, room } = outer_)
    if (!items.length) items.push({ type: 'list_item', content: [{ type: 'paragraph' }] })
    const level = levels.get(sn ?? '')?.[depth]
    if (check) { if (level) levelLosses(notes, level, depth, false); return { type: 'check_list', content: items } }
    // [feature:doclevels]
    // 1.1.1: Jede Ebene zeigt die Nummern der Ebenen darüber; ganz außen entscheidet die Ebene darunter
    const shown = st.shown.get(sn ?? ''), form = st.listFormats.get(sn ?? '')
    const multi = ordered && !!shown && shown[depth || 1] === (depth || 1) + 1 && !!form && Array.from({ length: (depth || 1) + 1 }, (_, i) => form[i]).every(f => f === '1')
    if (level) levelLosses(notes, level, depth, multi)
    return { type: ordered ? 'ordered_list' : 'bullet_list', ...(ordered ? { attrs: { order, ...(multi ? { numbering: 'multi' } : {}) } } : {}), content: items }
    // [feature:doclevels:else]
    // if (level) levelLosses(notes, level, depth, false)
    // return { type: ordered ? 'ordered_list' : 'bullet_list', ...(ordered ? { attrs: { order } } : {}), content: items }
    // [/feature:doclevels]
  }

  let cells = 0
  async function table(e: E): Promise<J> {
    const widths: number[] = [], sn = A(e, 'table:style-name'), outer = { place, room }
    let lined = false
    tableKidLosses(notes, e); useStyle('table', sn); tablePartLosses(notes, 'table', st.resolve('table', sn).p)
    const cols = (x: E) => { for (const k of kids(x)) {
      if (k.n === 'table-column') { tablePartLosses(notes, 'table-column', st.resolve('table-column', A(k, 'table:style-name')).p); const w = px(st.resolve('table-column', A(k, 'table:style-name')).p['table-column.column-width']); for (let i = 0; i < int(A(k, 'table:number-columns-repeated'), 1, 100) && widths.length < 100; i++) widths.push(w === undefined ? 0 : Math.max(20, Math.round(w)))
      }
      else if (/^table-(columns|header-columns)$/.test(k.n)) cols(k)
    } }
    cols(e)
    const total = widths.reduce((a, b) => a + b, 0), scale = Math.min(1, room / (total || 1))
    if (total > room * 1.02 + 1) notes.add('tableLook', '#tableWidth')
    const rows: { x: E; head: boolean }[] = []
    const gather = (x: E, head: boolean) => { for (const k of kids(x)) { if (k.n === 'table-row') rows.push({ x: k, head }); else if (k.n === 'table-header-rows') gather(k, true); else if (k.n === 'table-row-group') gather(k, head) } }
    gather(e, false)
    const taken: number[] = []
    const out: J[] = []
    let ncols = widths.length
    for (const r of rows) {
      const content: J[] = []
      let at = 0
      const rep = int(A(r.x, 'table:number-rows-repeated'), 1, 50)
      tableKidLosses(notes, r.x); tablePartLosses(notes, 'table-row', st.resolve('table-row', A(r.x, 'table:style-name')).p)
      for (let ri = 0; ri < (rows.length > 200 ? 1 : rep); ri++) {
        content.length = 0; at = 0
        for (const cell of kids(r.x)) {
          if (cell.n !== 'table-cell' && cell.n !== 'covered-table-cell') continue
          const times = int(A(cell, 'table:number-columns-repeated'), 1, 50)
          for (let t = 0; t < times; t++) {
            while ((taken[at] ?? 0) > 0) { taken[at]--; at++ }
            if (cell.n === 'covered-table-cell') { at++; continue }
            if (++cells > 20000) throw new DocxError('tooBig')
            const cs = int(A(cell, 'table:number-columns-spanned'), 1, 100), rs = int(A(cell, 'table:number-rows-spanned'), 1, 1000)
            if (rs > 1) for (let i = 0; i < cs; i++) taken[at + i] = rs - 1
            const look = st.resolve('table-cell', A(cell, 'table:style-name')).p, bg = (look['table-cell.background-color'] ?? '').toLowerCase(), w = widths.slice(at, at + cs)
            if (cellLosses(notes, look)) lined = true
            place = 'cell'; room = Math.max(20, (total ? w.reduce((a, b) => a + b, 0) * scale : outer.room / Math.max(1, ncols) * cs) - 16)
            const inner = await blocks(cell.k);
            ({ place, room } = outer)
            content.push({ type: r.head ? 'table_header' : 'table_cell', attrs: { colspan: cs, rowspan: rs, colwidth: w.length === cs && w.every(Boolean) ? w : null, bg: HEX.test(bg) ? bg : null }, content: inner.length ? inner : [{ type: 'paragraph' }] })
            at += cs
          }
        }
        while (at < ncols && (taken[at] ?? 0) > 0) { taken[at]--; at++ }
        ncols = Math.max(ncols, at)
        out.push({ type: 'table_row', content: content.length ? content.map(x => x) : [{ type: 'table_cell', attrs: { colspan: 1, rowspan: 1, colwidth: null, bg: null }, content: [{ type: 'paragraph' }] }] })
      }
    }
    // gleich breite Spalten brauchen keine Breite
    for (const row of out) for (const cell of row.content!) { const w = cell.attrs?.colwidth as number[] | null; if (w && widths.length && widths.every(x => x === widths[0])) cell.attrs!.colwidth = null }
    if (out.length && !lined) notes.add('borders')
    if (!out.length) out.push({ type: 'table_row', content: [{ type: 'table_cell', attrs: { colspan: 1, rowspan: 1, colwidth: null, bg: null }, content: [{ type: 'paragraph' }] }] })
    return { type: 'table', content: out }
  }

  async function blocks(list_: (E | string)[]): Promise<J[]> {
    const out: J[] = []
    for (const x of list_) {
      if (typeof x === 'string') continue
      textLoss(notes, x)
      switch (x.n) {
        case 'p': {
          // Aufeinanderfolgende Zitatabsätze sind ein Zitat
          const got = await paragraphs(x, 'p'), last = out[out.length - 1]
          if (got[0]?.type === 'quote' && last?.type === 'quote') last.content!.push(...got.shift()!.content!)
          out.push(...got); break
        }
        case 'h': out.push(...await paragraphs(x, 'h')); break
        case 'list': out.push(await list(x, undefined, 0)); break
        case 'numbered-paragraph': out.push(...await blocks(x.k)); break
        case 'table': {
          const p = st.resolve('table', A(x, 'table:style-name')).p, edge = (n: string) => { const v = p['table.break-' + n]; if (v === 'column') notes.add('columnBreak'); else if (v === 'page') out.push({ type: 'page_break' }) }
          if (x !== starts[0] && masterOf(x) && p['table.break-before'] !== 'page') out.push({ type: 'page_break' }); else if (x !== starts[0] || p['table.break-before'] !== 'page') edge('before')
          out.push(await table(x)); edge('after'); break
        }
        case 'section': if (Number(props('section', A(x, 'text:style-name'), 'section-properties').map(y => kid(y, 'columns')?.a['fo:column-count']).find(Boolean)) > 1) notes.add('page')
        // Der Inhalt eines Bereichs steht wie der übrige Text im Dokument
        // falls through
        case 'index-body': case 'index-title': out.push(...await blocks(x.k)); break
        case 'table-of-content': case 'illustration-index': case 'table-index': case 'object-index': case 'user-index': case 'alphabetical-index': case 'bibliography': { notes.add('toc'); const was = inIndex; inIndex = true; out.push(...await blocks(x.k)); inIndex = was; break }
        case 'frame': { const c: IC = { out: [], marks: [], sp: true, after: [], plain: false }; await frame(x, c); if (c.out.length) out.push({ type: 'paragraph', content: c.out }); out.push(...c.after); break }
        case 'tracked-changes': notes.add('changes'); break
        case 'annotation': notes.add('comments'); break
        default: if (!SILENT.has(x.n)) { if (find(x, 'p').length || find(x, 'h').length) out.push(...await blocks(x.k)) }
      }
    }
    return out
  }

  if (find(text, 'tracked-changes').length) notes.add('changes')
  const heads = find(text, 'h')
  // [feature:doclevels]
  // Nur wenn jede Überschrift dieselbe Nummer bekäme: vier Ebenen wie im Dokument, keine tieferen, kein eigener Anfang, nicht aus einer Listenvorlage und nicht in einer Liste
  const headnum = [1, 2, 3, 4].every(l => st.outline.has(l)) && !find(text, 'list').some(l => find(l, 'h').length) && heads.every(h => {
    const level = Number(A(h, 'text:outline-level')) || 1, from = st.resolve('paragraph', A(h, 'text:style-name')).list
    return level <= deepest && st.outline.has(level) && !A(h, 'text:start-value') && A(h, 'text:restart-numbering') !== 'true' && A(h, 'text:is-list-header') !== 'true' && (!from || from === 'Outline')
  })
  if (st.outlineNumbers && heads.length && !headnum) notes.add('numberText')
  // [feature:doclevels:else]
  // if (st.outlineNumbers && heads.length) notes.add('numberText')
  // [/feature:doclevels]
  const content = await blocks(text.k)
  if (!content.length) content.push({ type: 'paragraph' })

  // ---------------- Kopf- und Fußzeile ----------------
  const bandsOn = false
  // [feature:dochead]
  const band = (h: E | undefined): Band | null => {
    if (!h) return null
    const full = kids(h).filter(p => (p.n === 'p' || p.n === 'h') && (textOf(p).trim() || find(p, 'page-number').length || find(p, 'page-count').length))
    if (full.length > 1 || kids(h, 'table').length || find(h, 'frame').length) notes.add('headers')
    const p = full[0]
    if (!p) return null
    const segs = ['']
    const walk = (e: E) => { for (const x of e.k) {
      if (typeof x === 'string') segs[segs.length - 1] += x.replace(/[ \t\r\n]+/g, ' ')
      else if (x.n === 'tab') segs.push('')
      else if (x.n === 's') segs[segs.length - 1] += ' '.repeat(int(A(x, 'text:c'), 1, 50))
      else if (x.n === 'page-number' && (!/^1?$/.test(A(x, 'style:num-format') ?? '') || Number(A(x, 'text:page-adjust')) || !/^(current)?$/.test(A(x, 'text:select-page') ?? ''))) { notes.add('sectionLook', '#pageNumbers'); segs[segs.length - 1] += '{page}' }
      else if (x.n === 'page-number') segs[segs.length - 1] += '{page}'
      else if (x.n === 'page-count') segs[segs.length - 1] += '{pages}'
      else if (x.n === 'annotation') { notes.add('comments'); continue }
      else { if (FIELDS.has(x.n)) notes.add('fields'); if (x.n === 'a') notes.add('bandLook', '#link'); if (x.n === 'line-break') notes.add('headers'); if (x.n === 'span') { const p = st.resolve('text', A(x, 'text:style-name')).p; if (marksOf(p, 10).length) notes.add('bandLook'); charLosses(notes, p); bandStyle('text', A(x, 'text:style-name')) } textLoss(notes, x); walk(x) }
    } }
    walk(p)
    const sn = A(p, 'text:style-name'), look = st.resolve('paragraph', sn).p
    if (Math.abs(sizeOf('paragraph', sn) - 10) > .05 || color(look) !== '#605e5c' || fontOf(look['text.font-name'] ?? look['text.font-family']) !== 'Arial' || bold(look) || italic(look) || ['border', 'border-top', 'border-bottom', 'background-color'].some(n => !/^(none|transparent)$/.test(look['paragraph.' + n] ?? 'none'))) notes.add('bandLook')
    // Einzüge und Abstände gehören zum Aussehen der Zeile, alles andere behält seine eigene Meldung
    const own = new Notes()
    paraLosses(own, look, 'text', '', 0)
    charLosses(own, look); bandStyle('paragraph', sn)
    for (const n of own.list()) for (const name of n.names.length ? n.names : [undefined]) notes.add(n.k === 'spacing' || n.k === 'indent' ? 'bandLook' : n.k, name)
    const s = segs.map(x => x.trim())
    if (s.length > 3) { notes.add('headers'); s.length = 3 }
    // Eine Angabe steht, wo der Absatz ausgerichtet ist, zwei links und rechts
    const ta = look['paragraph.text-align'], [l, c, r] = s.length === 1 ? ta === 'center' ? ['', s[0], ''] : ta === 'end' || ta === 'right' ? ['', '', s[0]] : [s[0], '', ''] : s.length === 2 ? [s[0], '', s[1]] : [s[0], s[1], s[2]]
    const b: Band = { l: l.slice(0, MAX_BAND), c: c.slice(0, MAX_BAND), r: r.slice(0, MAX_BAND) }
    if (s.some(x => x.length > MAX_BAND)) notes.add('headers')
    return emptyBand(b) ? null : b
  }
  const shown = (n: string) => { const h = kid(master, n); return h && hiding ? visible(h) : h }, head = bandsOn ? null : band(shown('header')), foot = bandsOn ? null : band(shown('footer'))
  if (!bandsOn && ['header-left', 'header-first', 'footer-left', 'footer-first'].some(n => kid(master, n) && kids(kid(master, n)).some(p => textOf(p).trim()))) notes.add('headers')
  // [feature:dochead:else]
  // const head = null, foot = null
  // if (master && ['header', 'footer', 'header-left', 'header-first', 'footer-left', 'footer-first'].some(n => kid(master, n))) notes.add('headers')
  // [/feature:dochead]
  // Beiwerk zuletzt: Es darf weder das Öffnen verhindern noch dem Text den Platz nehmen. Was sich nicht lesen lässt, wird gemeldet.
  const aside = async (p: string) => { try { const xml = await load(p); return xml ? tree(xml, { n: limits.elements }, limits.depth) : undefined } catch { notes.add('properties', '#unreadable') } }
  partLosses(notes, zip.names, await aside('meta.xml'), await aside('settings.xml'))
  if (layout) layoutLosses(notes, layout, { head: !!head, foot: !!foot })
  if (langs.size > 1 || [...langs].some(l => l !== 'de' && l !== 'en')) notes.add('charLook', '#lang')
  const docAttrs = { ...(page ? { page } : {}), ...(head ? { head } : {}), ...(foot ? { foot } : {}),
    ...(headnum ? { headnum } : {}), // [feature:doclevels]
  }
  const json: J = { type: 'doc', ...(Object.keys(docAttrs).length ? { attrs: docAttrs } : {}), content }
  const rootNode = schema.nodeFromJSON(json)
  rootNode.check()
  const doc: Doc = { doc: rootNode, files }, out = writeDoc(doc), total = byteSize(out)
  if (total > limits.doc) {
    const bare = byteSize(writeDoc({ doc: rootNode, files: {} }))
    throw new DocxError(bare > limits.doc ? 'text' : 'images', total, limits.doc)
  }
  return { doc, text: out, notes: notes.list() }
}
