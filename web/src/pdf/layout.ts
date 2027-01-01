// [feature:pdfconvert]
// Aufbau einer PDF-Seite erkennen: Zeilen, Spalten, Absätze, Listen, Tabellen und Bilder. Ohne Browser, Quelle ist pdf.js (Text und Zeichenbefehle).
// Koordinaten: „Blatt“ in Punkt, Ursprung oben links, y nach unten, Seitendrehung und Versatz des Ausschnitts (CropBox) sind schon verrechnet.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { OcrText } from './toDoc.ts'

type Mat = [number, number, number, number, number, number]
const mul = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
const at = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
function inverse(m: Mat): Mat {
  const d = m[0] * m[3] - m[1] * m[2] || 1
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]
}
export interface Box { x0: number; y0: number; x1: number; y1: number }
const bounds = (m: Mat, x0: number, y0: number, x1: number, y1: number): Box => {
  const p = [at(m, x0, y0), at(m, x1, y0), at(m, x1, y1), at(m, x0, y1)], xs = p.map(q => q[0]), ys = p.map(q => q[1])
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}
const meet = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) })
const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)
const inside = (b: Box, x: number, y: number, tol = 0) => x >= b.x0 - tol && x <= b.x1 + tol && y >= b.y0 - tol && y <= b.y1 + tol
/** Umgebendes Rechteck ohne Spread: Eine Seite kann hunderttausende Teile haben */
export function hull(l: Iterable<Box>): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const x of l) { b.x0 = Math.min(b.x0, x.x0); b.y0 = Math.min(b.y0, x.y0); b.x1 = Math.max(b.x1, x.x1); b.y1 = Math.max(b.y1, x.y1) }
  return b
}
const median = (l: number[]) => l.length ? [...l].sort((a, b) => a - b)[l.length >> 1] : 0

// ---------------------------------------------------------------- Seite lesen

/** Textstück; y = Grundlinie, h = Schriftgröße, sp/tr = Leerzeichen davor/danach, mc = markierter Inhalt (Struktur der Datei), n = Reihenfolge in der Datei */
export interface Span { s: string; x0: number; x1: number; y: number; h: number; b?: boolean; i?: boolean; u?: boolean; st?: boolean; va?: 1 | -1; href?: string; rtl?: boolean; sp?: boolean; tr?: boolean; mc?: string; /** Beiwerk laut Struktur der Datei */ art?: boolean; n: number }
interface Rule extends Box { hor: boolean; /** Kante dieses Kastens mit runden Ecken */ round?: Box }
interface Fill extends Box { hex: string | null; /** Kasten mit runden Ecken */ round?: boolean }
export interface Img extends Box { px: number; alt?: string; mc?: number; /** Beschriftung einer Zeichnung, die im Bild steht */ drawn?: boolean; /** Name des Bilds auf dieser Seite */ id?: string; /** Objekt in der Datei, auf allen Seiten gleich */ ref?: string; /** seitengroßes Bild: so viele Zeichen sind davor gezeichnet */ before?: number; /** Lage des ganzen Bilds, auch wenn nur ein Teil zu sehen ist */ pos: string }
export interface TreeNode { role?: string; alt?: string; children?: TreeNode[]; type?: string; id?: string }
export interface PageData {
  page: number; w: number; h: number; spans: Span[]; /** schräger, gedrehter und senkrechter Text, je Richtung im eigenen Koordinatensystem */ turned: Span[][]
  rules: Rule[]; fills: Fill[]; images: Img[]; /** Kurven und schräge Linien, auf ein Raster gelegt */ art: Map<number, number>; artSmall: Box[]
  /** Blatt → Koordinaten der Seite */ inv: Mat; tree: TreeNode | null; notes: Record<string, number>; /** Seite ist ein Scan ohne Text */ scan: boolean
}

/** Befehlsnummern von pdf.js; der Test vergleicht sie mit der eingebauten Version. Fest eingetragen, weil Browser und Node verschiedene Ausgaben von pdf.js laden. */
export const OPS = {
  setLineWidth: 2, save: 10, restore: 11, transform: 12, stroke: 20, closeStroke: 21, fill: 22, eoFill: 23, fillStroke: 24, eoFillStroke: 25, closeFillStroke: 26, closeEOFillStroke: 27, endPath: 28, clip: 29, eoClip: 30,
  setTextRenderingMode: 38, showText: 44, setFillColorN: 55, setFillRGBColor: 59, shadingFill: 62, beginMarkedContent: 69, beginMarkedContentProps: 70, endMarkedContent: 71, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginAnnotation: 80, endAnnotation: 81,
  paintImageMaskXObject: 83, paintImageMaskXObjectGroup: 84, paintImageXObject: 85, paintInlineImageXObject: 86, paintInlineImageXObjectGroup: 87, paintImageXObjectRepeat: 88, paintImageMaskXObjectRepeat: 89, paintSolidColorImageMask: 90, constructPath: 91,
} as const
const STROKES = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
const FILLS = new Set<number>([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
/** So viele Linien und Flächen je Seite werden ausgewertet; Landkarten und Konstruktionszeichnungen haben Millionen */
const MAX_LINES = 20_000
/** Rasterweite für Zeichnungen in Punkt */
const GRID = 4
/** Bis zu so vielen Buchstaben neben einem seitengroßen Bild ist die Seite ein Scan mit Stempel oder Kopfzeile; wie „little“ in textLayer.ts */
const LITTLE = 200

// Soft Hyphen bleibt bis zum Verbinden der Zeilen erhalten
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B\u2060\uFEFF\uFFFE\uFFFF]/g, '').replace(/[\s\u2028\u2029]+/g, ' ')
  // Einzelne Hälften von Ersatzpaaren sind in JSON-Dateien nicht erlaubt
  .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
const BOLD = /bold|black|heavy|semib|demi(?!o)|fett|[-,_]bd\b|^cmbx|^cmssbx|^sfbx|^(lm|ec).*bx/i, ITALIC = /italic|oblique|kursiv|[-,_]it\b|^cm(ti|sl|mi|bxti)|^sfti|slant/i

/** Ungefähre Zeichenbreiten: Unterstreichungen und Links treffen damit die richtigen Wörter, obwohl nur die Breite des ganzen Stücks bekannt ist */
const charW = (c: string) => /[iljtfrI.,;:'’|!()[\]\s-]/.test(c) ? 0.3 : /[mwMW@%—]/.test(c) ? 0.85 : /[A-ZÄÖÜ]/.test(c) ? 0.67 : 0.53
function edges(s: Span): number[] {
  const x = [0]
  for (const c of s.s) for (let k = 0; k < c.length; k++) x.push(x[x.length - 1] + (k ? 0 : charW(c)))
  const f = (s.x1 - s.x0) / (x[x.length - 1] || 1)
  return x.map(v => s.x0 + v * f)
}
/** Zerlegt ein Stück an der Wortgrenze, die x am nächsten liegt; null, wenn keine nahe genug ist */
function splitAt(s: Span, x: number, tol: number): [Span, Span] | null {
  if (s.rtl) return null
  const e = edges(s)
  let best = -1
  for (let k = 1; k < s.s.length - 1; k++) if (s.s[k] === ' ' && (best < 0 || Math.abs((e[k] + e[k + 1]) / 2 - x) < Math.abs((e[best] + e[best + 1]) / 2 - x))) best = k
  if (best < 0 || Math.abs((e[best] + e[best + 1]) / 2 - x) > tol) return null
  return [{ ...s, s: s.s.slice(0, best), x1: e[best], tr: true }, { ...s, s: s.s.slice(best + 1), x0: e[best + 1], sp: true }]
}
/** Setzt eine Eigenschaft auf den Teil der Stücke, der zwischen a und b liegt */
function style(spans: Span[], hit: (s: Span) => boolean, a: number, b: number, set: (s: Span) => void) {
  for (let i = 0; i < spans.length; i++) {
    let s = spans[i]
    if (!hit(s) || Math.min(b, s.x1) - Math.max(a, s.x0) < 0.4 * Math.min(b - a, s.x1 - s.x0)) {
      if (!hit(s) || Math.min(b, s.x1) - Math.max(a, s.x0) < 0.6 * s.h) continue
    }
    const tol = s.h * 1.2
    if (a > s.x0 + s.h * 0.5) { const p = splitAt(s, a, tol); if (p) { spans.splice(i, 1, ...p); i++; s = p[1] } }
    if (b < s.x1 - s.h * 0.5) { const p = splitAt(s, b, tol); if (p) { spans.splice(i, 1, ...p); s = p[0] } }
    set(s)
  }
}

const tick = () => new Promise<void>(r => setTimeout(r, 0))

export async function readPage(doc: PDFDocumentProxy, index: number, o: { signal?: AbortSignal; ocr?: (page0: number) => Promise<OcrText | null> }): Promise<PageData> {
  const page = await doc.getPage(index + 1), notes: Record<string, number> = {}, note = (k: string, n = 1) => { if (n) notes[k] = (notes[k] ?? 0) + n }
  try {
    const vp = page.getViewport({ scale: 1 })
    let view = vp.transform as Mat, w = vp.width, h = vp.height
    let content: Awaited<ReturnType<PDFPageProxy['getTextContent']>>
    try { content = await page.getTextContent({ includeMarkedContent: true }) } catch (e) { o.signal?.throwIfAborted(); void e; content = { items: [], styles: {}, lang: null }; note('unreadable') }
    o.signal?.throwIfAborted()
    let ops: { fnArray: number[]; argsArray: any[] } | null = null
    // Ohne Anmerkungen (0 = AnnotationMode.DISABLE); deren Texte kommen unten dazu
    try { ops = await page.getOperatorList({ annotationMode: 0 }) } catch { note('graphics') }
    o.signal?.throwIfAborted()
    const fonts = new Map<string, { b: boolean; i: boolean; v: boolean }>()
    const font = (id: string) => {
      let f = fonts.get(id)
      if (!f) {
        let x: any
        try { if (page.commonObjs.has(id)) x = page.commonObjs.get(id) } catch { /* Schrift nicht geladen: ohne fett und kursiv */ }
        const name = String(x?.name ?? '').replace(/^[A-Z]{6}\+/, '')
        fonts.set(id, f = { b: !!x?.bold || !!x?.black || BOLD.test(name), i: !!x?.italic || ITALIC.test(name), v: !!content.styles[id]?.vertical })
      }
      return f
    }
    // Steht der meiste Text quer, wird das Blatt gedreht gelesen (Querformat ohne Angabe in der Datei)
    const quarter = [0, 0, 0, 0], items = content.items as any[]
    const angle = (t: number[]) => { const [a, b] = [t[0] * view[0] + t[1] * view[2], t[0] * view[1] + t[1] * view[3]]; return Math.atan2(b, a) }
    for (const it of items) if (it.str?.trim() && !font(it.fontName).v) quarter[((Math.round(angle(it.transform) / (Math.PI / 2)) % 4) + 4) % 4] += it.str.length
    const sum = quarter[0] + quarter[1] + quarter[2] + quarter[3], q = [1, 2, 3].find(k => quarter[k] > sum * 0.6)
    if (q) {
      const turn: Mat = q === 1 ? [0, -1, 1, 0, 0, w] : q === 2 ? [-1, 0, 0, -1, w, h] : [0, 1, -1, 0, h, 0]
      view = mul(view, turn); if (q !== 2) [w, h] = [h, w]
    }
    const inv = inverse(view), spans: Span[] = [], rot = new Map<string, Span[]>(), stack: { id?: string; art?: boolean }[] = []
    let n = 0, space = false, bad = 0
    for (const it of items) {
      if (it.type) {
        if (it.type === 'endMarkedContent') stack.pop()
        else stack.push({ id: it.id ?? stack[stack.length - 1]?.id, art: it.tag === 'Artifact' || stack[stack.length - 1]?.art })
        continue
      }
      const s = clean(it.str)
      if (!s.trim()) { if (s || it.hasEOL) space = true; if (spans.length && s) spans[spans.length - 1].tr = true; continue }
      for (const c of s) if (c === '\uFFFD') bad++
      const m = mul(it.transform as Mat, view), f = font(it.fontName), size = it.height && !f.v ? it.height * Math.hypot(view[2], view[3]) : Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1])
      if (!(size > 0) || !m.every(Number.isFinite)) { note('unreadable'); continue }
      const top = stack[stack.length - 1], len = (f.v ? it.height : it.width) * Math.hypot(view[0], view[1])
      const base: Span = { s: s.trim(), x0: m[4], x1: m[4] + len, y: m[5], h: size, n: n++, ...(f.b ? { b: true } : {}), ...(f.i ? { i: true } : {}), ...(it.dir === 'rtl' ? { rtl: true } : {}), ...(space || s[0] === ' ' ? { sp: true } : {}), ...(/ $/.test(s) ? { tr: true } : {}), ...(top?.art ? { art: true } : top?.id ? { mc: top.id } : {}) }
      space = !!it.hasEOL
      let a = Math.atan2(m[1], m[0])
      if (f.v) a = Math.PI / 2
      if (Math.abs(a) < 0.09) {
        spans.push(base)
      } else {
        const deg = Math.round(a * 180 / Math.PI), key = `${deg}`, c = Math.cos(-a), sn = Math.sin(-a), x = m[4] * c - m[5] * sn, y = m[4] * sn + m[5] * c
        if (!rot.has(key)) rot.set(key, [])
        rot.get(key)!.push({ ...base, x0: x, x1: x + len, y })
      }
    }
    if (bad) note('glyphs', bad)
    const d: PageData = { page: index, w, h, spans: twins(spans, note), turned: [...rot.values()].map(l => twins(l, note)), rules: [], fills: [], images: [], art: new Map(), artSmall: [], inv, tree: null, notes, scan: false }
    const g = ops ? drawings(ops, view, d) : { hidden: 0, shown: 0 }
    ops = null
    if (d.turned.length) note('rotated', d.turned.length)
    await extras(page, d, view, note)
    if (stackable(content.items as any[])) try { d.tree = await page.getStructTree() as TreeNode | null } catch { /* ohne Struktur geht es über die Lage */ }
    o.signal?.throwIfAborted()

    // Scan: ein Bild über (fast) das ganze Blatt
    if (g.hidden) d.images = d.images.filter(i => !glyph(i, d.spans))
    d.images = strips(d.images)
    const chars = d.spans.reduce((a, s) => a + s.s.length, 0), sheet = d.images.filter(i => area(i) > w * h * 0.6)
    // Nur ein Bild, das den Text davor wirklich verdeckt, ist ein Scan über seiner Textebene; ein Bild unter einer Überschrift bleibt
    const over = (i: Img) => (i.before ?? 0) >= (g.hidden + g.shown) / 2 && i.before && d.spans.reduce((a, s) => a + (s.n < 1e6 && inside(i, (s.x0 + s.x1) / 2, s.y - 0.3 * s.h) ? s.s.length : 0), 0) >= 0.8 * d.spans.reduce((a, s) => a + (s.n < 1e6 ? s.s.length : 0), 0)
    const drop = chars < 20 ? [] : g.hidden > g.shown ? sheet : sheet.filter(over), empty = chars < 20 && !d.turned.length && (sheet.length || !d.spans.length && (d.images.length || d.art.size > 200))
    if (drop.length) { 
      d.images = d.images.filter(i => !drop.includes(i)); note('scanImage')
      // Textebene eines schiefen Scans gerade legen
      const lean = g.hidden > g.shown ? tilt(layerLines(d.spans.filter(s => s.n < 1e6))) : 0
      if (lean) for (const s of d.spans) if (s.n < 1e6) { const x = (s.x0 + s.x1) / 2, y = s.y; s.y = y - lean * x; s.x0 += lean * y; s.x1 += lean * y }
    }
    const letters = [d.spans, ...d.turned].flat().reduce((a, s) => a + (s.s.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0)
    if (empty || sheet.length > drop.length && letters <= LITTLE) {
      const got = o.ocr ? await o.ocr(index) : null
      o.signal?.throwIfAborted()
      // Der eigene Text der Seite (Stempel, Kopfzeile) ist genauer als das, was die Erkennung an derselben Stelle liest
      const own = d.spans, read = got ? ocrSpans(got, view, note).filter(t => !own.some(s => s.n < 1e6 && inside(spanBox(s), (t.x0 + t.x1) / 2, t.y - 0.3 * t.h) && t.h < 2 * s.h)) : []
      // Neben eigenem Text muss die Erkennung deutlich mehr finden, sonst ist es ein Foto oder ein Hintergrund und bleibt nur ein Bild
      if (empty ? got?.words.some(x => x.t.trim()) : read.reduce((a, s) => a + s.s.length, 0) >= Math.max(40, letters)) {
        // Lageplan, Plakat, Foto: Das Bild entfällt nur, wenn es eindeutig eine Textseite ist. Im Zweifel stehen Bild und Text im Dokument.
        const off = sheet.filter(i => empty ? sentences(read) : textPage(i, read, own))
        d.spans = [...read, ...own]; note('ocr')
        d.images = d.images.filter(i => !off.includes(i)); if (off.length) note('scanImage')
      } else if (empty) { d.scan = true; note('scan') } else note('scanPart')
    }
    if (!d.scan && d.images.length <= 200) await refs(page, d.images, o.signal)
    return d
  } finally { page.cleanup(); await tick() }
}
/** Zeigt ein seitengroßes Bild eine Textseite? Der eigene Text liegt darauf (Stempel), und Zeilen mit mehreren Wörtern füllen einen guten Teil */
function textPage(i: Img, read: Span[], own: Span[]): boolean {
  const on = (s: Span) => inside(i, (s.x0 + s.x1) / 2, s.y - 0.3 * s.h), mine = own.filter(s => s.n < 1e6), n = (l: Span[]) => l.reduce((a, s) => a + s.s.length, 0)
  if (n(mine.filter(on)) < 0.8 * n(mine)) return false
  const rows = new Map<number, Span[]>()
  for (const s of read) if (on(s)) (rows.get(s.y) ?? rows.set(s.y, []).get(s.y)!).push(s)
  let sum = 0
  for (const l of rows.values()) if (l.length > 3) for (const s of l) sum += (s.x1 - s.x0) * 1.35 * s.h
  return sum > 0.2 * area(i)
}
/** Seite ohne eigenen Text: Ein paar gelesene Wörter kommen auch auf einem Foto vor; erst mehrere Zeilen mit mehreren Wörtern sind ein Schriftstück */
function sentences(read: Span[]): boolean {
  const rows = new Map<number, number>()
  for (const s of read) rows.set(s.y, (rows.get(s.y) ?? 0) + 1)
  const l = [...rows.values()].filter(n => n > 3)
  return l.length > 2 && l.reduce((a, n) => a + n, 0) >= 20
}
/** Das Bild heißt auf jeder Seite anders. Welches Objekt der Datei es ist, steht erst in den entpackten Daten. */
async function refs(page: PDFPageProxy, l: Img[], signal?: AbortSignal) {
  const got = new Map<string, string>(), ids = [...new Set(l.flatMap(i => i.id?.split(' ') ?? []))]
  if (!ids.length) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const all = Promise.all(ids.map(id => new Promise<void>(ok => (id.startsWith('g_') ? page.commonObjs : page.objs).get(id, (x: any) => { if (x?.ref) got.set(id, String(x.ref)); ok() }))))
  await Promise.race([all, new Promise<void>(ok => { timer = setTimeout(ok, 10_000) })])
  clearTimeout(timer); signal?.throwIfAborted()
  for (const i of l) { const r = i.id?.split(' ').map(id => got.get(id)); if (r?.every(Boolean)) i.ref = r.join(' ') }
}
const stackable = (l: any[]) => l.some(x => x.type === 'beginMarkedContentProps' && x.id)

/** Doppelt übereinander gedruckter Text (künstliches Fett, Schatten) zählt einmal */
function twins(l: Span[], note: (k: string, n?: number) => void): Span[] {
  const seen = new Map<string, Span[]>(), out: Span[] = []
  for (const s of l) {
    // Nach Höhe getrennt suchen: Punkte und Striche kommen zehntausendfach vor
    const k = Math.round(s.y / 12), same = seen.get(`${s.s}@${k}`), t = [k, k - 1, k + 1].flatMap(j => seen.get(`${s.s}@${j}`) ?? []).find(t => Math.abs(t.x0 - s.x0) < Math.min(0.3 * s.h, 0.5 * (s.x1 - s.x0)) && Math.abs(t.y - s.y) < 0.3 * s.h && Math.abs(t.h - s.h) < 0.2 * s.h)
    if (t) { if (Math.hypot(t.x0 - s.x0, t.y - s.y) > 0.01 * s.h && Math.hypot(t.x0 - s.x0, t.y - s.y) < 0.08 * s.h) t.b = true; if (s.tr) t.tr = true; continue }
    if (same) same.push(s); else seen.set(`${s.s}@${k}`, [s])
    out.push(s)
  }
  note('doubled', l.length - out.length)
  return out
}

/** Steigung der Zeilen eines schiefen Scans; 0, wenn sie nicht eindeutig ist. Ohne den Ausgleich liegt die Mitte einer kurzen Zeile höher oder tiefer als die einer langen, und der Zeilenabstand stimmt nicht mehr */
export function tilt(lines: { x: number; y: number; h: number }[][]): number {
  const all: number[] = []
  for (const l of lines) {
    const x = l.map(p => p.x), wide = Math.max(...x) - Math.min(...x)
    if (l.length < 2 || l.length > 200 || wide < 12 * median(l.map(p => p.h))) continue
    const s: number[] = []
    for (let i = 0; i < l.length; i++) for (let j = 0; j < i; j++) if (Math.abs(l[i].x - l[j].x) > wide / 3) s.push((l[i].y - l[j].y) / (l[i].x - l[j].x))
    if (s.length) all.push(median(s))
  }
  const m = median(all)
  // Alle Zeilen einer schiefen Seite steigen gleich; streuen sie, ist es kein schiefer Scan
  return all.length > 2 && Math.abs(m) > 0.003 && Math.abs(m) < 0.09 && median(all.map(v => Math.abs(v - m))) < 0.25 * Math.abs(m) ? m : 0
}
/** Aufeinanderfolgende Stücke derselben Zeile der Textebene */
function layerLines(spans: Span[]): { x: number; y: number; h: number }[][] {
  const out: { x: number; y: number; h: number }[][] = []
  let last: Span | null = null
  for (const s of spans) {
    if (!last || s.x0 < last.x0 || s.x0 - last.x1 > 4 * s.h || Math.abs(s.y - last.y) > 0.6 * s.h) out.push([])
    out[out.length - 1].push({ x: (s.x0 + s.x1) / 2, y: s.y, h: s.h }); last = s
  }
  return out
}

function ocrSpans(got: OcrText, view: Mat, note: (k: string, n?: number) => void): Span[] {
  const lines = new Map<string, { b: Box; t: string; n: number }[]>()
  got.words.forEach((x, n) => {
    const t = clean(x.t).trim(), b = bounds(view, x.x, x.y, x.x + x.w, x.y + x.h)
    if (!t) return
    if (!Object.values(b).every(Number.isFinite)) { note('unreadable'); return }
    const k = `${x.block}/${x.par}/${x.line}`, l = lines.get(k)
    if (l) l.push({ b, t, n }); else lines.set(k, [{ b, t, n }])
  })
  const lean = tilt([...lines.values()].map(l => l.map(({ b }) => ({ x: (b.x0 + b.x1) / 2, y: b.y1, h: b.y1 - b.y0 }))))
  if (lean) for (const l of lines.values()) for (const w of l) { const { x0, x1, y0, y1 } = w.b, x = (x0 + x1) / 2, dx = lean * (y0 + y1) / 2, dy = lean * x, cut = Math.min(0.4 * (y1 - y0), Math.abs(lean) * (x1 - x0) / 2); w.b = { x0: x0 + dx, x1: x1 + dx, y0: y0 - dy + cut, y1: y1 - dy - cut } }
  // Die Höhe eines Wortes hängt von seinen Buchstaben ab; Zeile und Absatz bekommen eine gemeinsame Größe
  const pars = new Map<string, number[]>()
  for (const [k, l] of lines) { const p = k.slice(0, k.lastIndexOf('/')), v = pars.get(p) ?? []; v.push(...l.map(x => x.b.y1 - x.b.y0)); pars.set(p, v) }
  const out: Span[] = []
  for (const [k, l] of lines) {
    const size = median(pars.get(k.slice(0, k.lastIndexOf('/')))!) * 1.15 || 10, y = median(l.map(x => x.b.y1)) - size * 0.08
    for (const x of l) out.push({ s: x.t, x0: x.b.x0, x1: x.b.x1, y, h: size, n: x.n, sp: true, tr: true })
  }
  return out
}

/** Links, Formularwerte und Texte von Anmerkungen */
async function extras(page: PDFPageProxy, d: PageData, view: Mat, note: (k: string, n?: number) => void) {
  let list: any[] = []
  try { list = await page.getAnnotations({ intent: 'display' }) } catch { return }
  const put = (box: Box, text: string, size: number) => text.split(/\r\n?|\n/).forEach((t, i) => {
    const s = clean(t).trim()
    if (s) d.spans.push({ s, x0: box.x0 + 2, x1: Math.max(box.x0 + 3, Math.min(box.x1, box.x0 + 2 + s.length * size * 0.5)), y: (text.includes('\n') || text.includes('\r') ? box.y0 + size : (box.y0 + box.y1) / 2 + size * 0.35) + i * size * 1.2, h: size, n: 1e6 + d.spans.length, sp: true, tr: true })
  })
  for (const a of list) {
    if (!Array.isArray(a.rect)) continue
    const r = bounds(view, a.rect[0], a.rect[1], a.rect[2], a.rect[3])
    if (a.subtype === 'Link') {
      if (typeof a.url === 'string' && a.url) style(d.spans, s => s.y - s.h * 0.3 > r.y0 && s.y - s.h * 0.3 < r.y1, r.x0, r.x1, s => { s.href = a.url })
      else if (a.dest || a.action) note('innerLinks')
    } else if (a.subtype === 'Widget') {
      note('forms')
      if (a.hidden || a.password) continue
      const size = Math.min(12, Math.max(6, a.defaultAppearanceData?.fontSize || Math.min(10, (r.y1 - r.y0) * 0.7)))
      if (a.checkBox || a.radioButton) { const on = a.fieldValue && a.fieldValue !== 'Off' && (a.fieldValue === (a.exportValue ?? a.buttonValue) || a.fieldValue === true); put(r, on ? '☒' : '☐', size) }
      else if (a.fieldType === 'Tx' || a.fieldType === 'Ch') {
        // Auswahlfelder speichern oft ein Kürzel; zu sehen ist der Text der Auswahl
        const seen = (x: unknown) => a.fieldType === 'Ch' && Array.isArray(a.options) ? a.options.find((k: any) => k.exportValue === x)?.displayValue || x : x
        const v = Array.isArray(a.fieldValue) ? a.fieldValue.map(seen).join('\n') : seen(a.fieldValue); if (typeof v === 'string' && v.trim()) put(r, v, size)
      }
    } else if (a.subtype !== 'Popup' && !a.hidden) {
      note('annotations')
      const t = a.contentsObj?.str || a.contents
      if (a.subtype === 'FreeText' && typeof t === 'string' && t.trim()) put(r, t, Math.min(24, Math.max(6, a.defaultAppearanceData?.fontSize || 10)))
    }
  }
}

/** Zeichenbefehle auswerten: Linien, Flächen, Bilder und Zeichnungen */
function drawings(ops: { fnArray: number[]; argsArray: any[] }, view: Mat, d: PageData) {
  interface G { m: Mat; clip: Box; lw: number; fill: string | null; tr: number }
  let g: G = { m: view, clip: { x0: 0, y0: 0, x1: d.w, y1: d.h }, lw: 1, fill: '#000000', tr: 0 }, clip = false, skip = 0, lost = 0
  const stack: G[] = [], mcs: (number | null)[] = [], out = { hidden: 0, shown: 0 }
  const room = () => d.rules.length + d.fills.length < MAX_LINES || (lost++, false)
  const rule = (x0: number, y0: number, x1: number, y1: number, hor: boolean, round?: Box) => {
    const b = meet({ x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) }, { x0: g.clip.x0 - 1, y0: g.clip.y0 - 1, x1: g.clip.x1 + 1, y1: g.clip.y1 + 1 })
    if (b.x1 < b.x0 || b.y1 < b.y0 || (hor ? b.x1 - b.x0 : b.y1 - b.y0) < 0.5 || !room()) return
    d.rules.push({ ...b, hor, ...(round ? { round } : {}) })
  }
  const dot = (x: number, y: number) => { if (x < g.clip.x0 || y < g.clip.y0 || x > g.clip.x1 || y > g.clip.y1) return; const k = Math.floor(y / GRID) * 100_000 + Math.floor(x / GRID); d.art.set(k, (d.art.get(k) ?? 0) + 1) }
  const trace = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.min(400, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / GRID)) || 1; for (let i = 0; i <= n; i++) dot(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) }
  const image = (m: Mat, px: number, id?: unknown) => {
    const b = meet(bounds(m, 0, 0, 1, 1), g.clip)
    if (b.x1 - b.x0 < 0.2 || b.y1 - b.y0 < 0.2) return
    const before = area(b) > d.w * d.h * 0.6 ? out.shown + out.hidden : 0
    // Sehr schmale Bilder sind Linien
    if (Math.min(b.x1 - b.x0, b.y1 - b.y0) < 2.5) { if (Math.max(b.x1 - b.x0, b.y1 - b.y0) > 6) line(b); return }
    if (d.images.length < 5000) d.images.push({ ...b, px, pos: m.map(Math.round).join(), ...(typeof id === 'string' ? { id } : {}), ...(before ? { before } : {}), ...(mcs[mcs.length - 1] != null ? { mc: mcs[mcs.length - 1]! } : {}) }); else lost++
  }
  const line = (b: Box) => { const hor = b.x1 - b.x0 >= b.y1 - b.y0; hor ? rule(b.x0, (b.y0 + b.y1) / 2, b.x1, (b.y0 + b.y1) / 2, true) : rule((b.x0 + b.x1) / 2, b.y0, (b.x0 + b.x1) / 2, b.y1, false) }
  const area1 = (b: Box, hex: string | null, round = false) => {
    b = meet(b, g.clip)
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0
    if (bw <= 0 || bh <= 0) return
    if (Math.min(bw, bh) <= 3 && Math.max(bw, bh) > 3) return line(b)
    if (hex === '#ffffff') return
    if (Math.max(bw, bh) <= 9) { if (d.artSmall.length < 5000) d.artSmall.push(b); return }
    if (room()) d.fills.push({ ...b, hex, ...(round ? { round } : {}) })
  }
  const path = (fn: number, p: ArrayLike<number>) => {
    const strokes = STROKES.has(fn), fills = FILLS.has(fn)
    if (!strokes && !fills) return
    type Sub = { b: Box; straight: boolean; seg: [number, number, number, number, boolean][] }
    const subs: Sub[] = []
    let cur: Sub | null = null, x = 0, y = 0, sx = 0, sy = 0
    const grow = (px: number, py: number) => { const b = cur!.b; b.x0 = Math.min(b.x0, px); b.y0 = Math.min(b.y0, py); b.x1 = Math.max(b.x1, px); b.y1 = Math.max(b.y1, py) }
    const to = (nx: number, ny: number, curve = false) => {
      cur ??= (subs.push({ b: { x0: x, y0: y, x1: x, y1: y }, straight: true, seg: [] }), subs[subs.length - 1])
      if (curve || Math.abs(nx - x) > 0.7 && Math.abs(ny - y) > 0.7) cur.straight = false
      cur.seg.push([x, y, nx, ny, curve]); grow(nx, ny); x = nx; y = ny
    }
    for (let i = 0; i < p.length;) switch (p[i++]) {
      case 0: [x, y] = at(g.m, p[i], p[i + 1]); [sx, sy] = [x, y]; i += 2; cur = null; break
      case 1: { const [nx, ny] = at(g.m, p[i], p[i + 1]); i += 2; to(nx, ny); break }
      case 2: { const [nx, ny] = at(g.m, p[i + 4], p[i + 5]); i += 6; to(nx, ny, true); break }
      case 3: if (cur && (x !== sx || y !== sy)) to(sx, sy); break
      default: return
    }
    // Kasten mit runden Ecken: gerade Stücke auf den Kanten, Bögen nur an den Ecken
    const rounded = ({ b, seg }: Sub) => {
      const w = b.x1 - b.x0, h = b.y1 - b.y0, r = Math.min(w, h) / 2 + 0.7, on = (v: number, a: number, c: number, tol = 0.7) => v - a < tol || c - v < tol, corner = (px: number, py: number) => on(px, b.x0, b.x1, r) && on(py, b.y0, b.y1, r)
      if (seg.length > 40 || Math.hypot(seg[0][0] - seg[seg.length - 1][2], seg[0][1] - seg[seg.length - 1][3]) > 1) return false
      let flat = 0
      for (const [x0, y0, x1, y1, curve] of seg) {
        const lx = Math.abs(x1 - x0), ly = Math.abs(y1 - y0)
        if (curve) { if (!corner(x0, y0) || !corner(x1, y1) || lx > r || ly > r) return false } else if (Math.max(lx, ly) > 0.7) { if (!(ly <= 0.7 ? on(y0, b.y0, b.y1) : lx <= 0.7 && on(x0, b.x0, b.x1))) return false; flat += Math.max(lx, ly) }
      }
      return flat >= 1.2 * (w + h)
    }
    const frame = (b: Box) => { rule(b.x0, b.y0, b.x1, b.y0, true, b); rule(b.x0, b.y1, b.x1, b.y1, true, b); rule(b.x0, b.y0, b.x0, b.y1, false, b); rule(b.x1, b.y0, b.x1, b.y1, false, b) }
    const holes = new Set<Sub>()
    for (const s of subs) {
      if (holes.has(s)) continue
      const bw = s.b.x1 - s.b.x0, bh = s.b.y1 - s.b.y0
      if (s.straight) {
        // Gefüllt und umrandet: Fläche und Linien
        if (fills && s.seg.length > 1) area1(s.b, g.fill)
        if (strokes) for (const [a, b, c, e] of s.seg) if (Math.abs(a - c) > Math.abs(b - e)) rule(a, (b + e) / 2, c, (b + e) / 2, true); else rule((a + c) / 2, b, (a + c) / 2, e, false)
      } else if (Math.max(bw, bh) <= 9) { if (fills && g.fill !== '#ffffff' && d.artSmall.length < 5000) d.artSmall.push(s.b) }
      else if (rounded(s)) {
        // Rahmen als Fläche mit Loch, so drucken es Browser
        const hole = !strokes && subs.length < 50 && subs.find(t => t !== s && [t.b.x0 - s.b.x0, t.b.y0 - s.b.y0, s.b.x1 - t.b.x1, s.b.y1 - t.b.y1].every(v => v > -0.1 && v < 6))
        if (hole) { holes.add(hole); if (g.fill !== '#ffffff') frame(s.b) } else if (fills) area1(s.b, g.fill, true)
        if (strokes) frame(s.b)
      } else if (!(fills && !strokes && g.fill === '#ffffff')) { if (s.seg.length > 50_000) lost++; for (const [a, b, c, e] of s.seg.slice(0, 50_000)) trace(a, b, c, e) }
    }
  }
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], a = ops.argsArray[i]
    if (skip) { if (fn === OPS.endAnnotation) skip--; continue }
    switch (fn) {
      case OPS.beginAnnotation: skip++; break
      case OPS.save: stack.push({ ...g }); break
      case OPS.restore: g = stack.pop() ?? g; break
      case OPS.transform: g.m = mul(a as Mat, g.m); break
      case OPS.setLineWidth: g.lw = a[0]; break
      case OPS.setTextRenderingMode: g.tr = a[0]; break
      case OPS.showText: { const n = a[0]?.length ?? 0; if (g.tr === 3 || g.tr === 7) out.hidden += n; else out.shown += n; break }
      case OPS.setFillRGBColor: g.fill = typeof a[0] === 'string' ? a[0].toLowerCase() : a.length >= 3 ? '#' + [a[0], a[1], a[2]].map((v: number) => Math.round(v).toString(16).padStart(2, '0')).join('') : null; break
      case OPS.setFillColorN: g.fill = null; break
      case OPS.beginMarkedContent: mcs.push(mcs[mcs.length - 1] ?? null); break
      case OPS.beginMarkedContentProps: mcs.push(typeof a[1] === 'number' ? a[1] : mcs[mcs.length - 1] ?? null); break
      case OPS.endMarkedContent: mcs.pop(); break
      case OPS.paintFormXObjectBegin: stack.push({ ...g }); if (a[0]) g.m = mul(Array.from(a[0]) as Mat, g.m); if (a[1]) g.clip = meet(g.clip, bounds(g.m, a[1][0], a[1][1], a[1][2], a[1][3])); break
      case OPS.paintFormXObjectEnd: g = stack.pop() ?? g; break
      case OPS.clip: case OPS.eoClip: clip = true; break
      case OPS.constructPath: {
        const p = a[1]?.[0]
        if (p?.length) path(a[0], p)
        if (clip) { clip = false; if (a[2]) g.clip = meet(g.clip, bounds(g.m, a[2][0], a[2][1], a[2][2], a[2][3])) }
        break
      }
      case OPS.shadingFill: d.notes.drawings = (d.notes.drawings ?? 0) + 1; break
      case OPS.paintSolidColorImageMask: area1(bounds(g.m, 0, 0, 1, 1), g.fill); break
      case OPS.paintImageXObject: image(g.m, a[1] ?? 0, a[0]); break
      case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject: image(g.m, a[0]?.width ?? 0); break
      case OPS.paintImageXObjectRepeat: for (let k = 0; k + 1 < a[3].length; k += 2) image(mul([a[1], 0, 0, a[2], a[3][k], a[3][k + 1]], g.m), 0); break
      case OPS.paintImageMaskXObjectRepeat: for (let k = 0; k + 1 < a[5].length; k += 2) image(mul([a[1], a[2], a[3], a[4], a[5][k], a[5][k + 1]], g.m), a[0]?.width ?? 0); break
      case OPS.paintInlineImageXObjectGroup: for (const e of a[1] ?? []) image(mul(Array.from(e.transform) as Mat, g.m), e.w ?? 0); break
      case OPS.paintImageMaskXObjectGroup: for (const e of a[0] ?? []) image(mul(Array.from(e.transform) as Mat, g.m), e.width ?? 0); break
    }
  }
  if (lost) d.notes.graphics = (d.notes.graphics ?? 0) + 1
  return out
}

/** Viele Programme zerlegen ein Bild in Streifen oder Kacheln: Was aneinanderstößt, ist ein Bild */
/** Zeichen, das die Schrift nicht kennt (Emoji, Schriftzeichen aus Asien): in der Datei ein Bild in Zeilenhöhe und darüber unsichtbarer Text. Im Dokument genügt der Text. */
const glyph = (i: Img, spans: Span[]) => spans.some(s => {
  const x = (i.x0 + i.x1) / 2, y = (i.y0 + i.y1) / 2, h = i.y1 - i.y0
  if (x < s.x0 - 1 || x > s.x1 + 1 || h > 2.2 * s.h || h < 0.5 * s.h || y > s.y + 0.3 * s.h || y < s.y - s.h || i.x1 - i.x0 > s.x1 - s.x0 + 1.5 * s.h) return false
  const e = edges(s)
  let k = 0
  while (k + 1 < s.s.length && e[k + 1] <= x) k++
  return !/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{P}\s]/u.test(String.fromCodePoint(s.s.codePointAt(k && /[\uDC00-\uDFFF]/.test(s.s[k]) ? k - 1 : k)!))
})
function strips(l: Img[]): Img[] {
  let out = l
  for (let round = 0; round < 4; round++) {
    const next: Img[] = []
    out = [...out].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
    for (const i of out) {
      const j = next.slice(-300).find(j => {
        const over = area(meet(i, j)) > 0.5 * Math.min(area(i), area(j)), wide = Math.abs(i.x0 - j.x0) < 1.5 && Math.abs(i.x1 - j.x1) < 1.5, tall = Math.abs(i.y0 - j.y0) < 1.5 && Math.abs(i.y1 - j.y1) < 1.5
        return over || wide && Math.abs(i.y0 - j.y1) < 1 || tall && (Math.abs(i.x0 - j.x1) < 1 || Math.abs(j.x0 - i.x1) < 1)
      })
      if (!j) { next.push({ ...i }); continue }
      const dens = Math.max(j.px / (j.x1 - j.x0), i.px / (i.x1 - i.x0))
      Object.assign(j, hull([i, j])); j.px = Math.round(dens * (j.x1 - j.x0)); j.mc ??= i.mc; j.pos += ' ' + i.pos
      j.id = j.id && i.id ? `${j.id} ${i.id}` : undefined; if (i.before) j.before = Math.max(j.before ?? 0, i.before)
    }
    if (next.length === out.length) return next
    out = next
  }
  return out
}

// ---------------------------------------------------------------- Zeilen

export interface Line extends Box { spans: Span[]; y: number; h: number; text: string; /** ganz fett */ b: boolean }
const gapOf = (a: Span, b: Span) => a.rtl && b.rtl ? a.x0 - b.x1 : b.x0 - a.x1
/** Gehört zwischen zwei Stücke ein Leerzeichen? */
export const spaced = (a: Span, b: Span) => !!(a.tr || b.sp || a.va === b.va && gapOf(a, b) > 0.16 * Math.min(a.h, b.h) || gapOf(a, b) > 0.35 * Math.max(a.h, b.h) || gapOf(a, b) < -2 * a.h)
export function lineOf(l: Span[]): Line {
  let spans = [...l].sort((a, b) => a.x0 - b.x0 || a.n - b.n)
  const r = spans.reduce((n, s) => n + (s.rtl ? s.s.length : 0), 0), all = spans.reduce((n, s) => n + s.s.length, 0)
  if (r > all / 2) {
    // Von rechts nach links lesen; Zahlen und lateinische Wörter dazwischen behalten ihre Richtung
    const out: Span[] = []
    let ltr: Span[] = []
    for (const s of spans.reverse()) if (s.rtl) { out.push(...ltr, s); ltr = [] } else ltr.unshift(s)
    spans = [...out, ...ltr]
  }
  const big = spans.reduce((a, s) => s.va ? a : !a || s.s.length > a.s.length ? s : a, null as Span | null) ?? spans[0]
  let text = ''
  spans.forEach((s, i) => { text += (i && spaced(spans[i - 1], s) ? ' ' : '') + s.s })
  const b = hull(spans.map(s => ({ x0: s.x0, x1: s.x1, y0: s.y - 0.8 * s.h, y1: s.y + 0.22 * s.h })))
  return { ...b, spans, y: big.y, h: big.h, text, b: spans.every(s => s.b || !/[\p{L}\p{N}]/u.test(s.s)) && spans.some(s => s.b) }
}
interface Row { y: number; h: number; spans: Span[] }
/** Stücke auf gemeinsamer Grundlinie; hoch- und tiefgestellte kommen zu ihrer Zeile */
export function rowsOf(l: Span[]): Row[] {
  const rows: Row[] = []
  for (const s of [...l].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    let best: Row | undefined
    for (let i = rows.length - 1; i >= 0 && i > rows.length - 8; i--) if (Math.abs(rows[i].y - s.y) <= 0.3 * Math.min(s.h, rows[i].h) && (!best || Math.abs(rows[i].y - s.y) < Math.abs(best.y - s.y))) best = rows[i]
    if (best) { best.spans.push(s); if (s.h > best.h * 1.05) { best.h = s.h; best.y = s.y } } else rows.push({ y: s.y, h: s.h, spans: [s] })
  }
  rows.sort((a, b) => a.y - b.y)
  const near = (s: Span, t: Span) => { const g = Math.max(s.x0 - t.x1, t.x0 - s.x1); return g < 0.45 * t.h && g > -0.5 * t.h }
  // Was eine frühere Suche schon hochgestellt hat, muss hier wieder zu seiner Zeile finden
  const done = new Set<Span>()
  for (let round = 0; round < 2; round++) for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    for (const s of [...r.spans]) {
      if (done.has(s) || s.s.length > 24) continue
      for (const k of [i, i + 1, i - 1, i + 2, i - 2]) {
        const R = rows[k], t = R?.spans.find(t => t !== s && !t.va && t.h * 0.85 >= s.h && near(s, t) && t.y - s.y < 0.75 * t.h && t.y - s.y > -0.4 * t.h && (t.y - s.y > 0.12 * t.h || t.y - s.y < -0.05 * t.h))
        if (!t) continue
        s.va = t.y > s.y ? 1 : -1; done.add(s)
        if (R !== r) { R.spans.push(s); r.spans.splice(r.spans.indexOf(s), 1) }
        break
      }
    }
  }
  return rows.filter(r => r.spans.length)
}
/** Zusammenhängende Teile einer Zeile; größere Lücken können Spalten sein */
export function segments(r: Row): Line[] {
  const spans = [...r.spans].sort((a, b) => a.x0 - b.x0), out: Span[][] = []
  let end = -Infinity
  for (const s of spans) {
    if (out.length && s.x0 - end <= 0.9 * r.h) out[out.length - 1].push(s); else out.push([s])
    end = Math.max(end, s.x1)
  }
  return out.map(lineOf)
}
const linesOf = (l: Span[]) => rowsOf(l).map(r => lineOf(r.spans))

// ---------------------------------------------------------------- Bausteine

/** Zeichen vor einem Listenpunkt: b = Punkt, n = Nummer, t = bleibt Text (a), i., 1.1); len = Länge des Zeichens, x/tx = Lage von Zeichen und Text */
export interface Mark { k: 'b' | 'n' | 't'; no: number; len: number; x: number; tx: number }
export interface Para extends Box { k: 'p'; page: number; lines: Line[]; /** br[i]: vor Zeile i steht ein Umbruch */ br: boolean[]; size: number; bold: boolean; align: 'center' | 'right' | 'justify' | null; indent: number; mark?: Mark; head?: number; title?: boolean; /** gedrehter Text */ turned?: boolean; /** letzte Zeile reicht bis zum Rand */ full: boolean; /** Abstand zur Zeile davor */ gap: number; /** Schriftgröße im Verhältnis zum Text des Dokuments */ rel?: number }
export interface Cell { r: number; c: number; rs: number; cs: number; head?: boolean; bg?: string; blocks: Block[] }
export interface Table extends Box { k: 't'; page: number; cols: number; rows: number; cells: Cell[]; /** Spaltengrenzen; leer bei Tabellen aus der Struktur */ xs: number[] }
export interface Pic extends Box { k: 'i'; page: number; px: number; alt: string; mid: boolean; labels?: Span[]; /** Objekt in der Datei und Lage des ganzen Bilds, siehe Img */ ref?: string; pos?: string }
export interface Bar extends Box { k: 'r'; page: number }
export type Block = Para | Table | Pic | Bar
export const textOf = (p: Para) => p.lines.map(l => l.text).join(' ')

const BUL = /^([•◦▪▫‣⁃·●○■□◆◇◊➢➤►▶✓✔❖∙➔→\uF000-\uF0FF])\s*/, WEAK = /^([-–—*o])\s+/, NUM = /^\(?(\d{1,3})[.)]\s+/, ALPHA = /^\(?([a-zA-Z]|[ivxIVX]{1,6})[.)]\s+/, MULTI = /^(\d{1,3}(?:\.\d{1,3})+)[.)]?\s+/, SIGN = /^(§+\s*\d+|Art\.?\s*\d+|Artikel\s+\d+)/
interface Cand { k: Mark['k'] | 'w'; no: number; len: number; x: number; tx: number; alone: boolean }
function candidate(l: Line): Cand | null {
  const t = l.text, x = l.x0
  let m: RegExpExecArray | null, k: Cand['k'] = 'b', no = 0
  if ((m = BUL.exec(t))) k = 'b'
  else if ((m = WEAK.exec(t))) k = 'w'
  else if ((m = NUM.exec(t))) { k = 'n'; no = +m[1] }
  else if ((m = MULTI.exec(t))) { k = 't'; no = -1 }
  else if ((m = ALPHA.exec(t))) { k = 't'; no = m[1].length === 1 ? m[1].toLowerCase().charCodeAt(0) - 96 : 100 }
  else return null
  const mark = m[0].trimEnd()
  // Der Text dahinter beginnt meist als eigenes Stück
  let n = 0, tx = -1, alone = false
  for (const [i, s] of l.spans.entries()) { n += s.s.length; if (n >= mark.length && tx < 0) { if (n === mark.length && l.spans[i + 1]) { tx = l.spans[i + 1].x0; alone = tx - s.x1 > 0.4 * l.h } else tx = edges(s)[Math.min(s.s.length, mark.length + 1)] ?? s.x1; break } }
  if (tx < 0) tx = x + l.h
  return { k, no, len: mark.length, x, tx, alone }
}
/** Nur Zeichen in einer Folge gelten: „1. Januar“ am Zeilenanfang ist kein Listenpunkt. last: letzte Nummer davor, auch von der vorigen Seite */
function marks(lines: Line[], last: { no: number; x: number }): (Mark | null)[] {
  const c = lines.map(candidate), at = c.flatMap((x, i) => x ? [i] : [])
  return c.map((m, i) => {
    if (!m) return null
    const near = (d: number) => { const p = at[at.indexOf(i) + d]; return p === undefined ? null : c[p] }
    const alike = at.some(j => j !== i && Math.abs(j - i) < 60 && c[j]!.k === m.k && Math.abs(c[j]!.x - m.x) < 6 && (m.k !== 'n' && m.k !== 't' || c[j]!.no === m.no + Math.sign(j - i)))
    const res = { k: m.k === 'w' ? 'b' as const : m.k, no: m.no, len: m.len, x: m.x, tx: m.tx }
    if (m.k === 'b') return res
    if (m.k === 'w') return alike && (lines[i].text[0] !== 'o' || m.alone) || m.alone && lines[i].text[0] !== '*' ? res : null
    if (m.no === -1) return near(-1)?.no === -1 || near(1)?.no === -1 || m.alone ? res : null
    if (m.k === 'n' && m.no === last.no + 1 && Math.abs(m.x - last.x) < 6) { last.no = m.no; return res }
    if (!alike) return null
    if (m.k === 'n') { last.no = m.no; last.x = m.x }
    return res
  })
}

const wordsW = (l: Line) => { const s = l.spans[0], w = /^\S+/.exec(s.s)?.[0] ?? ''; return edges({ ...s, rtl: false })[w.length] - s.x0 }
/** Gewollter Umbruch: Das nächste Wort hätte noch in die Zeile gepasst. Eine lange Zeile ohne Satzende spricht dagegen. */
const forced = (a: Line, b: Line, right: number) => right - a.x1 > wordsW(b) + 0.9 * b.h && !(a.spans[0].rtl && b.spans[0].rtl) && !(!/[.!?:;]["»“”)]?$/.test(a.text) && (a.text.length > 60 || a.text.length > 30 && /^\p{Ll}/u.test(b.text)))
export const leader = /[.…·_]{4,}\s*\S{0,8}$|(\. ){4,}\S{0,8}$/
/** Zeilen zu Absätzen verbinden. box: Breite, die dem Text zur Verfügung steht */
export function paragraphs(lines: Line[], box: Box, page: number, last: { no: number; x: number }): Para[] {
  const out: Para[] = [], mk = marks(lines, last)
  // Üblicher Zeilenabstand je Schriftgröße
  const steps = new Map<number, number[]>()
  for (let i = 1; i < lines.length; i++) { const a = lines[i - 1], b = lines[i], d = b.y - a.y; if (Math.abs(a.h - b.h) < 0.1 * b.h && d > 0.7 * b.h && d < 2.4 * b.h) { const k = Math.round(b.h); (steps.get(k) ?? steps.set(k, []).get(k)!).push(d) } }
  // Bei gemischten Abständen zählt der kleinere: Das ist der Abstand innerhalb eines Absatzes
  const step = new Map([...steps].map(([k, v]) => [k, [...v].sort((a, b) => a - b)[Math.floor(v.length * 0.3)]]))
  const mid = (l: Line) => Math.abs((l.x0 + l.x1) / 2 - (box.x0 + box.x1) / 2) < Math.max(2, 0.012 * (box.x1 - box.x0)) && l.x0 - box.x0 > 1.5 * l.h
  // Reicht der Text nicht bis an den Rand der Seite, gilt der gemeinsame rechte Rand der Zeilen
  const right = lines.map(() => box.x1)
  for (let i = 0; i < lines.length;) {
    let j = i + 1
    while (j < lines.length && Math.abs(lines[j].h - lines[i].h) < 0.1 * lines[i].h && lines[j].y - lines[j - 1].y < 1.8 * lines[i].h && lines[j].y > lines[j - 1].y) j++
    const run = lines.slice(i, j), max = Math.max(...run.map(l => l.x1)), w = max - Math.min(...run.map(l => l.x0))
    if (run.length > 3 && run.filter(l => l.x1 > max - 0.12 * w).length >= 0.6 * run.length && run.reduce((n, l) => n + l.text.length, 0) > 40 * run.length) for (let k = i; k < j; k++) right[k] = max
    i = j
  }
  let cur: Para | null = null
  lines.forEach((l, i) => {
    const m = mk[i], prev = lines[i - 1], gap = prev ? l.y - prev.y : 0
    let join = !!cur && !m && !leader.test(prev.text), br = false
    if (join && cur) {
      const pitch = step.get(Math.round(l.h)) ?? 1.25 * l.h, centered = mid(l) && mid(prev), hang = cur.mark ? cur.mark.tx : null
      const hard = forced(prev, l, right[i - 1])
      if (gap > Math.max(pitch * 1.22, pitch + 1.5) || gap < 0.5 * l.h || Math.abs(l.h - prev.h) > 0.12 * Math.max(l.h, prev.h)) join = false
      else if (cur.bold !== l.b && hard && (cur.bold || l.b)) join = false
      else if (centered) br = hard
      else {
        const first = cur.lines[0], rest = cur.lines.length > 1 ? cur.lines[1].x0 : hang ?? first.x0, off = l.x0 - rest
        if (cur.lines.length > 1 && (off > 0.8 * l.h || off < -0.8 * l.h)) join = false
        else if (cur.lines.length === 1 && hang !== null && l.x0 < cur.mark!.x + 0.4 * l.h && hard) join = false
        else if (cur.lines.length === 1 && hang === null && off > 0.8 * l.h && off < 5 * l.h && hard) join = false
        else if (hard) { if (/[.!?:;]["»“”)]?$/.test(prev.text) || SIGN.test(l.text)) join = false; else br = true }
      }
    }
    if (join && cur) { cur.lines.push(l); cur.br.push(br); if (!l.b) cur.bold = false } else {
      cur = { k: 'p', page, lines: [l], br: [false], size: l.h, bold: l.b, align: null, indent: 0, full: false, gap, x0: 0, y0: 0, x1: 0, y1: 0, ...(m ? { mark: m } : {}) }
      out.push(cur)
    }
  })
  for (const p of out) finish(p, box)
  return out
}
function finish(p: Para, box: Box) {
  Object.assign(p, hull(p.lines))
  p.size = p.lines.reduce((a, l) => l.text.length > a.text.length ? l : a).h
  p.bold = p.lines.every(l => l.b)
  const l = p.lines, w = box.x1 - box.x0, e = Math.max(1.5, 0.012 * w), center = (x: Line) => Math.abs((x.x0 + x.x1) / 2 - (box.x0 + box.x1) / 2) < e * 1.3
  p.full = box.x1 - l[l.length - 1].x1 < 0.12 * w
  if (p.mark) return
  if (l.every(x => center(x) && x.x0 - box.x0 > 1.2 * x.h) || l.length > 2 && l.every(center) && new Set(l.map(x => Math.round(x.x0 / 3))).size > 2) p.align = 'center'
  else if (l.every(x => box.x1 - x.x1 < e && x.x0 - box.x0 > 0.3 * w) || l.length > 1 && l.every(x => box.x1 - x.x1 < e) && new Set(l.map(x => Math.round(x.x0 / 4))).size > 1 && l.some(x => x.x0 - box.x0 > 0.1 * w) && l[1].x0 - l[0].x0 !== 0 && l.slice(1).some((x, i) => Math.abs(x.x0 - l[i].x0) > e * 2)) p.align = 'right'
  else {
    const tail = l.slice(0, -1).filter((_, i) => !p.br[i + 1])
    if (tail.length >= 2 && tail.every(x => Math.abs(x.x1 - tail[0].x1) < 1.2) && (tail.length > 2 && l[0].text.length > 30 || box.x1 - tail[0].x1 < 0.1 * w) && l.slice(1).every(x => Math.abs(x.x0 - l[1].x0) < 1.5)) p.align = 'justify'
    const off = Math.min(...l.map(x => x.x0)) - box.x0
    if (off > 18 && off < 0.6 * w) p.indent = Math.min(8, Math.max(1, Math.round(off / 27)))
  }
}

// ---------------------------------------------------------------- Tabellen mit Linien

interface Grid { xs: number[]; ys: number[]; cells: { r: number; c: number; rs: number; cs: number }[]; used: Set<Rule> }
interface Bond { p: number; a: number; b: number; src: Rule[] }
/** Teilstücke auf einer Höhe zusammenfügen (gestrichelt, je Zelle gezeichnet, Kante an Kante) */
function bonds(l: Rule[], hor: boolean): Bond[] {
  const list = l.map(r => hor ? { p: (r.y0 + r.y1) / 2, a: r.x0, b: r.x1, src: [r] } : { p: (r.x0 + r.x1) / 2, a: r.y0, b: r.y1, src: [r] }).sort((a, b) => a.p - b.p || a.a - b.a), out: Bond[] = []
  for (let i = 0; i < list.length;) {
    let j = i
    while (j < list.length && list[j].p - list[i].p <= 1.5) j++
    let cur: Bond | null = null
    for (const x of list.slice(i, j).sort((a, b) => a.a - b.a)) if (cur && x.a - cur.b <= 2.5) { cur.b = Math.max(cur.b, x.b); cur.src.push(...x.src) } else out.push(cur = { ...x })
    i = j
  }
  return out
}
const cluster = (l: number[], tol: number) => { const s = [...l].sort((a, b) => a - b), out: number[][] = []; for (const x of s) if (out.length && x - out[out.length - 1][out[out.length - 1].length - 1] <= tol) out[out.length - 1].push(x); else out.push([x]); return out.map(g => g.reduce((a, b) => a + b) / g.length) }
/** Kästen mit runden Ecken, wenn mindestens zwei getrennte durch Linien außerhalb der Kästen verbunden sind; sonst leer */
function chart(l: Rule[]): Box[] {
  const all = [...new Set(l.flatMap(r => r.round ?? []))], apart: Box[] = []
  if (all.length < 2 || all.length > 1000) return []
  // Fläche und Rahmen desselben Kastens zählen einmal
  for (const b of [...all].sort((a, c) => area(a) - area(c))) if (!apart.some(o => area(meet(o, b)) > 0.5 * area(o))) apart.push(b)
  return apart.length > 1 && l.some(r => !r.round && !all.some(b => inside(b, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, 1.5))) ? all : []
}
/** Tabelle mit abwechselnd gefüllten Zeilen: Weiße Zeilen hinterlassen keine Spur in der Datei. Liefert ihre Ränder, abgeleitet aus den gefüllten Zeilen darüber und darunter. */
function stripes(d: PageData): Rule[] {
  const cells = d.fills.filter(f => !f.round && f.y1 - f.y0 >= 6 && f.x1 - f.x0 >= 8).sort((a, b) => a.x0 - b.x0), out: Rule[] = []
  if (cells.length > 2000) return out
  let bands: (Box & { xs: number[] })[] = []
  for (const c of cells) {
    const b = bands.find(b => Math.abs(b.y0 - c.y0) < 1.5 && Math.abs(b.y1 - c.y1) < 1.5 && Math.abs(b.x1 - c.x0) <= 2)
    if (b) { b.xs.push(c.x1); b.x1 = c.x1 } else bands.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, xs: [c.x0, c.x1] })
  }
  bands = bands.filter(b => b.xs.length > 2).sort((a, b) => a.y0 - b.y0)
  /** Eine weiße Zeile braucht Text in mindestens zwei Spalten; whole: keine Spaltengrenze darf durch Text gehen */
  const row = (xs: number[], y0: number, y1: number, whole: boolean) => {
    const l = xs[0], r = xs[xs.length - 1], text = d.spans.filter(s => s.y - 0.3 * s.h > y0 && s.y - 0.3 * s.h < y1 && s.x1 > l && s.x0 < r)
    const keep = xs.filter((x, i) => !i || i === xs.length - 1 || !text.some(s => s.x0 < x - 1 && s.x1 > x + 1))
    if (whole && (keep.length < xs.length || text.some(s => s.x0 < l - 1 || s.x1 > r + 1))) return false
    if (new Set(text.map(s => keep.findIndex(x => x > (s.x0 + s.x1) / 2))).size < 2) return false
    for (const x of keep) out.push({ x0: x, x1: x, y0, y1, hor: false })
    return true
  }
  const next = new Map<Box, Box>(), gap = new Map<Box, number>()
  for (const [i, a] of bands.entries()) {
    const b = bands.slice(i + 1).find(b => b.y0 > a.y1 - 1.5 && Math.abs(b.x0 - a.x0) < 2 && Math.abs(b.x1 - a.x1) < 2)
    if (!b) continue
    const h = b.y0 - a.y1
    if (h < 6) { if (gap.has(a)) gap.set(b, gap.get(a)!); next.set(a, b) }
    else if (h <= 4 * Math.max(a.y1 - a.y0, b.y1 - b.y0) && row(a.xs.length > b.xs.length ? a.xs : b.xs, a.y1, b.y0, false)) { gap.set(a, gap.get(a) ?? h); gap.set(b, h); next.set(a, b) }
  }
  // Auch vor der ersten und nach der letzten gefüllten Zeile kann eine weiße stehen
  const later = new Set(next.values())
  for (const b of bands) {
    const h = gap.get(b)
    if (!h) continue
    if (!next.has(b) && row(b.xs, b.y1, b.y1 + h, true)) out.push({ x0: b.x0, x1: b.x1, y0: b.y1 + h, y1: b.y1 + h, hor: true })
    if (!later.has(b) && row(b.xs, b.y0 - h, b.y0, true)) out.push({ x0: b.x0, x1: b.x1, y0: b.y0 - h, y1: b.y0 - h, hor: true })
  }
  return out
}
export function grids(d: PageData): Grid[] {
  const from: Rule[] = [...d.rules, ...stripes(d)]
  for (const f of d.fills) if (!(f.x1 - f.x0 > 0.92 * d.w && f.y1 - f.y0 > 0.3 * d.h) && f.y1 - f.y0 >= 6) { const e = f.round ? { round: f } : {}; from.push({ x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y0, hor: true, ...e }, { x0: f.x0, x1: f.x1, y0: f.y1, y1: f.y1, hor: true, ...e }, { x0: f.x0, x1: f.x0, y0: f.y0, y1: f.y1, hor: false, ...e }, { x0: f.x1, x1: f.x1, y0: f.y0, y1: f.y1, hor: false, ...e }) }
  const H = bonds(from.filter(r => r.hor), true).filter(b => b.b - b.a >= 8), V = bonds(from.filter(r => !r.hor), false).filter(b => b.b - b.a >= 5)
  if (!H.length || !V.length) return []
  if (H.length * V.length > 6e6) { d.notes.graphics = (d.notes.graphics ?? 0) + 1; return [] }
  const up = Array.from({ length: H.length + V.length }, (_, i) => i), root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  H.forEach((h, i) => V.forEach((v, j) => { if (v.p >= h.a - 2.5 && v.p <= h.b + 2.5 && h.p >= v.a - 2.5 && h.p <= v.b + 2.5) up[root(i)] = root(H.length + j) }))
  const groups = new Map<number, { h: Bond[]; v: Bond[] }>()
  H.forEach((h, i) => { const k = root(i); (groups.get(k) ?? groups.set(k, { h: [], v: [] }).get(k)!).h.push(h) })
  V.forEach((v, j) => { const k = root(H.length + j); (groups.get(k) ?? groups.set(k, { h: [], v: [] }).get(k)!).v.push(v) })
  // Ablaufplan: Seine Kästen bilden keine Tabelle, ihr Text bleibt Text. Gesucht wird dann nur in den übrigen Linien.
  const plan = new Set<Box>()
  for (const { h, v } of groups.values()) { const l = chart([...h, ...v].flatMap(b => b.src)); if (l.length) d.notes.drawings = (d.notes.drawings ?? 0) + 1; for (const b of l) plan.add(b) }
  if (plan.size) return grids({ ...d, rules: d.rules.filter(r => !r.round || !plan.has(r.round)), fills: d.fills.filter(f => !plan.has(f)) })
  const out: Grid[] = []
  for (const { h, v } of groups.values()) {
    if (!h.length || !v.length) continue
    // Offene Außenseiten: Das Ende der Linien ist der Rand
    const vx = v.map(x => x.p), hy = h.map(x => x.p), xs = cluster([...vx, ...h.flatMap(x => [x.a, x.b]).filter(x => x < Math.min(...vx) - 6 || x > Math.max(...vx) + 6)], 4), ys = cluster([...hy, ...v.flatMap(x => [x.a, x.b]).filter(y => y < Math.min(...hy) - 6 || y > Math.max(...hy) + 6)], 4)
    const nc = xs.length - 1, nr = ys.length - 1
    if (nc < 1 || nr < 1 || nc * nr < 2 || nc > 100 || nc * nr > 10_000) continue
    if (nc * nr * (h.length + v.length) > 3e7) { d.notes.graphics = (d.notes.graphics ?? 0) + 1; continue }
    const cover = (l: Bond[], p: number, a: number, b: number) => { let n = 0; for (const x of l) if (Math.abs(x.p - p) <= 4) n += Math.max(0, Math.min(b, x.b) - Math.max(a, x.a)); return n > 0.6 * (b - a) }
    // Zellen ohne Linie dazwischen sind verbunden; das Ergebnis muss ein Rechteck sein
    const own = Array.from({ length: nr }, (_, r) => Array.from({ length: nc }, (_, c) => ({ r0: r, r1: r, c0: c, c1: c }))), wide = (a: typeof own[0][0], b: typeof own[0][0]) => {
      if (a === b) return
      const u = { r0: Math.min(a.r0, b.r0), r1: Math.max(a.r1, b.r1), c0: Math.min(a.c0, b.c0), c1: Math.max(a.c1, b.c1) }
      for (let again = true; again;) { again = false; for (let r = u.r0; r <= u.r1; r++) for (let c = u.c0; c <= u.c1; c++) { const x = own[r][c]; if (x.r0 < u.r0 || x.r1 > u.r1 || x.c0 < u.c0 || x.c1 > u.c1) { u.r0 = Math.min(u.r0, x.r0); u.r1 = Math.max(u.r1, x.r1); u.c0 = Math.min(u.c0, x.c0); u.c1 = Math.max(u.c1, x.c1); again = true } } }
      for (let r = u.r0; r <= u.r1; r++) for (let c = u.c0; c <= u.c1; c++) own[r][c] = u
    }
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
      if (c + 1 < nc && !cover(v, xs[c + 1], ys[r], ys[r + 1])) wide(own[r][c], own[r][c + 1])
      if (r + 1 < nr && !cover(h, ys[r + 1], xs[c], xs[c + 1])) wide(own[r][c], own[r + 1][c])
    }
    const cells: Grid['cells'] = []
    own.forEach((row, r) => row.forEach((u, c) => { if (u.r0 === r && u.c0 === c) cells.push({ r, c, rs: u.r1 - u.r0 + 1, cs: u.c1 - u.c0 + 1 }) }))
    // Hilfslinien, an denen keine Zelle beginnt, sind keine eigenen Spalten und Zeilen
    const cs = [...new Set(cells.map(c => c.c))].sort((a, b) => a - b), rs = [...new Set(cells.map(c => c.r))].sort((a, b) => a - b), to = (l: number[], v: number) => { const i = l.findIndex(x => x >= v); return i < 0 ? l.length : i }
    for (const c of cells) { const c1 = to(cs, c.c + c.cs), r1 = to(rs, c.r + c.rs); c.c = to(cs, c.c); c.r = to(rs, c.r); c.cs = c1 - c.c; c.rs = r1 - c.r }
    if (cells.length >= 2) out.push({ xs: [...cs.map(i => xs[i]), xs[nc]], ys: [...rs.map(i => ys[i]), ys[nr]], cells, used: new Set([...h, ...v].flatMap(b => b.src)) })
  }
  return out.sort((a, b) => (b.xs[b.xs.length - 1] - b.xs[0]) * (b.ys[b.ys.length - 1] - b.ys[0]) - (a.xs[a.xs.length - 1] - a.xs[0]) * (a.ys[a.ys.length - 1] - a.ys[0]))
}

// ---------------------------------------------------------------- Seite aufbauen

type Item = { box: Box; line?: Line; block?: Block }
export interface Ctx { last: { no: number; x: number }; /** Rechter und linker Rand des Textes im Dokument */ body: Box | null }

/** Alle Bausteine einer Seite in Lesereihenfolge */
export function layoutPage(d: PageData, ctx: Ctx): Block[] {
  let spans = d.spans
  if (d.scan) {
    const pic: Pic = { k: 'i', page: d.page, x0: 0, y0: 0, x1: d.w, y1: d.h, px: Math.max(0, ...d.images.map(i => i.px / (i.x1 - i.x0) * d.w)), alt: '', mid: false }
    return [pic, ...paragraphs(linesOf(spans), hull(spans.map(spanBox)), d.page, ctx.last)]
  }
  const blocks: Block[] = [], tables: Table[] = [], usedRules = new Set<Rule>()
  let rest = new Set(spans)
  for (const g of grids(d)) {
    const box: Box = { x0: g.xs[0], y0: g.ys[0], x1: g.xs[g.xs.length - 1], y1: g.ys[g.ys.length - 1] }
    if (tables.some(t => area(meet(t, box)) > 0)) continue
    const mine: Span[] = []
    for (const s of rest) if (inside(box, (s.x0 + s.x1) / 2, s.y - 0.3 * s.h, 1) || s.x1 - s.x0 > 2 * s.h && inside(box, Math.max(s.x0, box.x0), s.y - 0.3 * s.h) && s.x0 < box.x1 && s.x1 > box.x0 && s.x0 > box.x0 - s.h) mine.push(s)
    const t = ruled(g, box, mine, d, ctx)
    if (!t) continue
    tables.push(t); g.used.forEach(r => usedRules.add(r)); mine.forEach(s => rest.delete(s))
  }
  spans = [...rest]
  const rules = d.rules.filter(r => !usedRules.has(r)), bars = decorate(spans, rules)
  bullets(spans, d)
  const pics = pictures(d, spans, tables)
  for (const p of pics) if (p.labels) { const off = new Set(p.labels); spans = spans.filter(s => !off.has(s)) }
  const all = hull([...spans.map(spanBox), ...tables, ...pics]), body = ctx.body ? { ...ctx.body, x0: Math.min(ctx.body.x0, all.x0), x1: Math.max(ctx.body.x1, Math.min(all.x1, d.w)) } : all
  const fixed: Block[] = [...tables, ...pics, ...bars.filter(b => b.x1 - b.x0 > 0.6 * (body.x1 - body.x0) && b.y0 > all.y0 && b.y0 < all.y1).slice(0, 20).map((b): Bar => ({ k: 'r', page: d.page, ...b }))]
  const tagged = d.tree ? structured(d, spans, body, ctx) : null
  if (tagged) blocks.push(...weave(tagged.blocks, flow(tagged.rest, fixed, body, d.page, ctx)))
  else blocks.push(...flow(spans, fixed, body, d.page, ctx))
  // Gedrehter Text steht am Ende der Seite
  for (const l of d.turned) blocks.push(...paragraphs(linesOf(l), hull(l.map(spanBox)), d.page, ctx.last).map(p => ({ ...p, align: null, indent: 0, head: undefined, turned: true, y0: d.h, y1: d.h } as Para)))
  return blocks
}
const spanBox = (s: Span): Box => ({ x0: s.x0, x1: s.x1, y0: s.y - 0.8 * s.h, y1: s.y + 0.22 * s.h })
/** Zusätzliche Bausteine nach ihrer Höhe zwischen die Absätze setzen */
function weave(main: Block[], more: Block[]): Block[] {
  const out = [...main]
  for (const b of more) { let i = out.findIndex(x => x.y0 > b.y0 + 2 && x.x0 < b.x1 && x.x1 > b.x0); if (i < 0) i = out.findIndex(x => x.y0 > b.y1); if (i < 0) out.push(b); else out.splice(i, 0, b) }
  return out
}

/** Unterstrichen und durchgestrichen; liefert die übrigen waagerechten Linien */
function decorate(spans: Span[], rules: Rule[]): Rule[] {
  const rest: Rule[] = [], by = new Map<number, Span[]>()
  for (const s of spans) { const k = Math.round(s.y / 20); for (const j of [k - 1, k, k + 1]) (by.get(j) ?? by.set(j, []).get(j)!).push(s) }
  for (const r of bonds(rules.filter(r => r.hor), true)) {
    const near = by.get(Math.round(r.p / 20)) ?? [], w = r.b - r.a
    let taken = false
    const pick = (lo: number, hi: number) => near.filter(s => r.p > s.y + lo * s.h && r.p < s.y + hi * s.h && Math.min(r.b, s.x1) - Math.max(r.a, s.x0) > Math.min(0.5 * w, 0.4 * (s.x1 - s.x0)))
    for (const [lo, hi, set] of [[-0.05, 0.3, (s: Span) => { s.u = true }], [-0.42, -0.15, (s: Span) => { s.st = true }]] as const) {
      const l = pick(lo, hi)
      if (!l.length) continue
      const e = hull(l.map(spanBox))
      // Eine Linie, die weit über den Text hinausgeht, ist eine Trennlinie
      if (r.a < e.x0 - 0.8 * l[0].h || r.b > e.x1 + 0.8 * l[0].h) break
      const hit = new Set(l)
      style(spans, s => hit.has(s) || l.some(t => t.n === s.n && t.y === s.y), r.a, r.b, set)
      taken = true
      break
    }
    if (!taken) rest.push({ x0: r.a, x1: r.b, y0: r.p, y1: r.p, hor: true })
  }
  return rest
}

/** Gezeichnete Aufzählungspunkte: kleine Fläche links neben einer Zeile */
function bullets(spans: Span[], d: PageData) {
  if (!d.artSmall.length || d.artSmall.length > 2000) return
  for (const b of d.artSmall) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0
    if (w < 1.2 || h < 1.2 || w > 1.6 * h || h > 1.6 * w) continue
    const cy = (b.y0 + b.y1) / 2, row = spans.filter(s => cy < s.y + 0.05 * s.h && cy > s.y - 0.75 * s.h)
    const next = row.filter(s => s.x0 >= b.x1 - 0.5).sort((a, c) => a.x0 - c.x0)[0]
    if (!next || next.x0 - b.x1 > 3 * next.h || w > 0.7 * next.h || row.some(s => s.x1 <= b.x0 + 0.5 && b.x0 - s.x1 < 2 * next.h || s.x0 < b.x1 && s.x1 > b.x0) || BUL.test(next.s)) continue
    spans.push({ s: '•', x0: b.x0, x1: b.x1, y: next.y, h: next.h, n: next.n - 0.5, tr: true, ...(next.mc ? { mc: next.mc } : {}) })
  }
}

/** Bilder und Zeichnungen, die als Ausschnitt ins Dokument kommen */
function pictures(d: PageData, spans: Span[], tables: Table[]): Pic[] {
  const out: Pic[] = [], alts = new Map<number, string>()
  const walk = (n: TreeNode, alt: string) => { const a = n.role && n.alt ? n.alt : alt; for (const c of n.children ?? []) { const m = /_mc(\d+)$/.exec(c.id ?? ''); if (m && a) alts.set(+m[1], a); walk(c, a) } }
  if (d.tree) walk(d.tree, '')
  const pic = (b: Box, px: number, alt: string): Pic => ({ k: 'i', page: d.page, ...meet(b, { x0: 0, y0: 0, x1: d.w, y1: d.h }), px, alt, mid: false })
  let tiny = 0
  for (const i of d.images) {
    if (i.x1 - i.x0 < 9 || i.y1 - i.y0 < 9) { tiny++; continue }
    out.push({ ...pic(i, i.px, i.mc !== undefined ? alts.get(i.mc) ?? '' : ''), pos: i.pos, ...(i.ref ? { ref: i.ref } : {}) })
  }
  if (tiny) d.notes.smallImages = (d.notes.smallImages ?? 0) + tiny
  // Zeichnungen: zusammenhängende Rasterfelder
  let budget = 400_000
  for (const f of d.fills) {
    if (budget < 0) { d.notes.graphics = (d.notes.graphics ?? 0) + 1; break }
    if (f.x1 - f.x0 >= 0.9 * d.w || tables.some(t => area(meet(t, f)) > 0) || spans.length < 20_000 && spans.some(s => inside(f, (s.x0 + s.x1) / 2, s.y - 0.3 * s.h))) continue
    for (let y = f.y0; y <= f.y1; y += GRID) for (let x = f.x0; x <= f.x1; x += GRID) { const k = Math.floor(y / GRID) * 100_000 + Math.floor(x / GRID); d.art.set(k, d.art.get(k) ?? (x === f.x0 && y === f.y0 ? 2 : 0)); budget-- }
  }
  const todo = new Set(d.art.keys()), found: (Box & { n: number })[] = []
  for (const start of todo) {
    todo.delete(start)
    const b = { x0: Infinity, y0: Infinity, x1: 0, y1: 0, n: 0 }, queue = [start]
    while (queue.length) {
      const k = queue.pop()!, y = Math.floor(k / 100_000), x = k % 100_000
      b.x0 = Math.min(b.x0, x * GRID); b.y0 = Math.min(b.y0, y * GRID); b.x1 = Math.max(b.x1, (x + 1) * GRID); b.y1 = Math.max(b.y1, (y + 1) * GRID); b.n += d.art.get(k)!
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const j = (y + dy) * 100_000 + x + dx; if (todo.delete(j)) queue.push(j) }
    }
    found.push(b)
  }
  let decor = 0
  for (const b of found.sort((a, c) => area(c) - area(a))) {
    const grown = { x0: b.x0 - 2, y0: b.y0 - 2, x1: b.x1 + 2, y1: b.y1 + 2 }
    if (out.some(o => area(meet(o, b)) > 0.7 * area(b)) || tables.some(t => area(meet(t, b)) > 0.3 * area(b))) continue
    const labels = spans.filter(s => inside(grown, (s.x0 + s.x1) / 2, s.y - 0.3 * s.h)), chars = labels.reduce((n, s) => n + s.s.length + 1, 0)
    // Rahmen und Hintergründe um normalen Text sind keine Zeichnung
    if (b.x1 - b.x0 < 16 || b.y1 - b.y0 < 16 || b.n < 24 || chars > 900 || area(b) > 0.7 * d.w * d.h || labels.length && (labels.reduce((n, s) => Math.max(n, s.s.length), 0) > 45 || chars > b.n)) { decor++; continue }
    if (out.length >= 200) { decor++; continue }
    const p = pic(grown, 0, labels.length ? linesOf(labels).map(l => l.text).join(' | ') : '')
    if (labels.length) p.labels = labels
    out.push(p)
  }
  if (decor) d.notes.drawings = (d.notes.drawings ?? 0) + decor
  return out
}

/** Inhalt einer Tabelle mit Linien; null, wenn es keine ist */
function ruled(g: Grid, box: Box, spans: Span[], d: PageData, ctx: Ctx): Table | null {
  const at = new Map<string, number>(), nc = g.xs.length - 1, nr = g.ys.length - 1
  g.cells.forEach((c, i) => { for (let r = c.r; r < c.r + c.rs; r++) for (let k = c.c; k < c.c + c.cs; k++) at.set(`${r}/${k}`, i) })
  const slot = (l: number[], v: number) => { let i = 0; while (i < l.length - 2 && v > l[i + 1]) i++; return i }
  const put: Span[][] = g.cells.map(() => []), parts: [Span, number][] = []
  for (const s0 of spans) {
    let s = s0
    const r = slot(g.ys, s.y - 0.3 * s.h)
    // Ein Stück kann über mehrere Zellen reichen, wenn die Spalten eng stehen
    for (let c = slot(g.xs, s.x0 + 1); c < nc; c++) {
      const i = at.get(`${r}/${c}`)!, cell = g.cells[i], edge = g.xs[cell.c + cell.cs]
      if (s.x1 > edge + 0.4 * s.h && cell.c + cell.cs < nc) { const p = splitAt(s, edge, 2 * s.h); if (p) { parts.push([p[0], i]); s = p[1]; continue } }
      parts.push([s, at.get(`${r}/${slot(g.xs, (s.x0 + s.x1) / 2)}`)!]); break
    }
  }
  for (const [s, i] of parts) put[i].push(s)
  const filled = put.filter(l => l.length).length
  if (filled < 2 || nc < 2 && nr < 2) return null
  // Eine Spalte: Der Text darin hat oft eigene Spalten, das klärt die Ausrichtung
  if (g.cells.every(c => c.cs === nc)) return null
  // Formulare und Zeichnungen aus Kästchen: fast alles leer
  if (g.cells.length > 12 && filled < g.cells.length * 0.06) return null
  const fills = d.fills.filter(f => area(meet(f, box)) > 0 && area(f) < 0.8 * d.w * d.h)
  const bg = (c: Grid['cells'][0]) => {
    if (fills.length * g.cells.length > 5e6) return undefined
    const x = (g.xs[c.c] + g.xs[c.c + c.cs]) / 2, y = (g.ys[c.r] + g.ys[c.r + c.rs]) / 2; let hex: string | null = null; for (const f of fills) if (inside(f, x, y)) hex = f.hex; return light(hex) }
  let cells: Cell[] = [], add = 0
  for (let r = 0; r < nr; r++) {
    const row = g.cells.map((c, i) => ({ c, i })).filter(x => x.c.r === r), split = subRows(row.map(x => x.c.rs === 1 ? put[x.i] : null))
    if (split && split.length > 1 && !g.cells.some(c => c.r < r && c.r + c.rs > r)) {
      split.forEach((cols, k) => cols.forEach((l, j) => cells.push({ r: r + add + k, c: row[j].c.c, rs: 1, cs: row[j].c.cs, bg: bg(row[j].c), blocks: inner(l, colBox(g, row[j].c), d.page) })))
      add += split.length - 1; continue
    }
    for (const { c, i } of row) cells.push({ r: r + add, c: c.c, rs: c.rs, cs: c.cs, bg: bg(c), blocks: inner(put[i], colBox(g, c), d.page) })
  }
  cells = cells.map(c => { if (!c.bg) delete c.bg; return c })
  const t: Table = { k: 't', page: d.page, ...box, cols: nc, rows: nr + add, cells, xs: g.xs }
  headRow(t)
  return t
}
const colBox = (g: Grid, c: Grid['cells'][0]): Box => ({ x0: g.xs[c.c] + 2, x1: g.xs[c.c + c.cs] - 2, y0: g.ys[c.r], y1: g.ys[c.r + c.rs] })
const light = (hex: string | null) => { if (!hex || !/^#[0-9a-f]{6}$/.test(hex)) return undefined; const n = parseInt(hex.slice(1), 16), l = 0.3 * (n >> 16) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255); return l > 150 && l < 254 ? hex : undefined }
function headRow(t: Table) {
  const first = t.cells.filter(c => c.r === 0), rest = t.cells.filter(c => c.r > 0), bold = (l: Cell[]) => { const p = l.flatMap(c => c.blocks).filter(b => b.k === 'p'); return p.length > 0 && p.every(b => (b as Para).bold) }
  if (rest.length && first.every(c => c.rs === 1) && (bold(first) && !bold(rest) || first.every(c => c.bg) && !rest.some(c => c.bg))) for (const c of first) c.head = true
}
/** Text einer Zelle: Absätze und Listen, ohne Spalten */
const inner = (l: Span[], box: Box, page: number): Block[] => l.length ? paragraphs(linesOf(l), { ...box, x0: Math.min(...l.map(s => s.x0)) }, page, { no: -9, x: 0 }).map(p => ({ ...p, indent: 0 })) : []
/** Senkrechte Linien ohne Linien zwischen den Zeilen: Die Grundlinien der ersten Spalte trennen */
function subRows(cols: (Span[] | null)[]): Span[][][] | null {
  if (cols.length < 2 || cols.some(c => !c)) return null
  const rows = cols.map(c => rowsOf(c!.map(s => ({ ...s })))), lead = rows.find(r => r.length)
  if (!lead || lead.length < 3 || lead.some(r => r.spans.reduce((n, s) => n + s.s.length, 0) > 60)) return null
  const hits = (r: Row[]) => r.filter(x => lead.some(y => Math.abs(x.y - y.y) < 0.25 * y.h)).length, others = rows.filter(r => r !== lead && r.length)
  if (!others.length || others.some(r => hits(r) < 0.8 * r.length) || !others.some(r => r.length >= 0.7 * lead.length)) return null
  return lead.map((l, k) => rows.map(r => r.filter(x => (k === 0 || x.y > l.y - 0.4 * l.h) && (k === lead.length - 1 || x.y <= lead[k + 1].y - 0.4 * l.h)).flatMap(x => x.spans)))
}

/** Lesereihenfolge: Spalten suchen, dazwischen durchgehende Teile, sonst von oben nach unten */
function flow(spans: Span[], fixed: Block[], box: Box, page: number, ctx: Ctx): Block[] {
  const items: Item[] = [...rowsOf(spans).flatMap(segments).map(l => ({ box: { x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1 }, line: l })), ...fixed.map(b => ({ box: b, block: b }))]
  return region(items, box, page, ctx, 0)
}
function region(items: Item[], box: Box, page: number, ctx: Ctx, depth: number): Block[] {
  if (!items.length) return []
  const cut = depth < 6 ? columns(items) : null
  if (!cut) return leaf(items, box, page, ctx)
  const out: Block[] = []
  for (const b of cut.bands) {
    if (!b.split) { out.push(...leaf(b.items, box, page, ctx)); continue }
    const l = b.items.filter(i => (i.box.x0 + i.box.x1) / 2 < cut.x), r = b.items.filter(i => !l.includes(i)), lb = hull(l.map(i => i.box)), rb = hull(r.map(i => i.box))
    out.push(...region(l, { ...lb, x0: Math.min(lb.x0, Math.max(box.x0, lb.x0 - 200)) }, page, ctx, depth + 1), ...region(r, { ...rb, x1: Math.max(rb.x1, rb.x1) }, page, ctx, depth + 1))
  }
  return out
}
function columns(items: Item[]): { x: number; bands: { split: boolean; items: Item[] }[] } | null {
  const lines = items.filter(i => i.line)
  if (lines.length < 6 || lines.length > 6000) return null
  const all = hull(lines.map(i => i.box)), h = median(lines.map(i => i.line!.h)), count = new Map<number, number>()
  for (const i of lines) if (i.box.x0 > all.x0 + 6 * h) { const k = Math.round(i.box.x0 / 3); for (const j of [k - 1, k, k + 1]) count.set(j, (count.get(j) ?? 0) + 1) }
  const cand = [...count].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 24)
  const order = [...items].sort((a, b) => a.box.y0 - b.box.y0)
  let best: { x: number; score: number; bands: { split: boolean; items: Item[] }[] } | null = null
  for (const [k] of cand) {
    const x = Math.min(...lines.filter(i => Math.abs(i.box.x0 / 3 - k) <= 1.5).map(i => i.box.x0)) - 1, cross = (i: Item) => i.box.x0 < x - 1 && i.box.x1 > x - 0.45 * h
    const bands: { split: boolean; items: Item[] }[] = [], across = order.filter(cross), side = order.filter(i => !cross(i))
    // Durchgehende Teile, die direkt aufeinander folgen, bleiben zusammen
    let score = 0, p = 0, wide: Item[] = []
    const push = (l: Item[]) => {
      if (!l.length) return
      const L = l.filter(i => i.box.x1 <= x), R = l.filter(i => i.box.x0 >= x - 1), n = twoColumns(L, R, h)
      if (n) { if (wide.length) bands.push({ split: false, items: wide }); wide = []; bands.push({ split: true, items: l }); score += n } else wide.push(...l)
    }
    for (const a of across) {
      const part: Item[] = []
      while (p < side.length && (side[p].box.y0 + side[p].box.y1) / 2 < (a.box.y0 + a.box.y1) / 2) part.push(side[p++])
      push(part); wide.push(a)
    }
    push(side.slice(p)); if (wide.length) bands.push({ split: false, items: wide })
    if (score > (best?.score ?? 0)) best = { x, score, bands }
  }
  return best
}
/** Stehen links und rechts Fließtexte? Dann ihre Zeichenzahl, sonst 0. Beschriftung und Wert nebeneinander sind keine Spalten. */
function twoColumns(L: Item[], R: Item[], h: number): number {
  const l = L.flatMap(i => i.line ?? []), r = R.flatMap(i => i.line ?? [])
  if (l.length < 2 || r.length < 2 || l.length + r.length < 6) return 0
  const a = hull(l), b = hull(r), over = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
  if (over < 0.3 * Math.min(a.y1 - a.y0, b.y1 - b.y0) || b.x0 - a.x1 < 0.45 * h) return 0
  const chars = (s: Line[]) => s.reduce((n, x) => n + x.text.length, 0)
  // Mehrere Spalten auf einer Seite: Jede Zeile misst sich an ihrer eigenen
  const prose = (s: Line[], w: Box) => {
    const n = chars(s), wide = new Map<number, number>(), many = new Map<number, number>(), key = (x: Line) => Math.round(x.x0 / 4)
    for (const x of s) { const k = key(x); wide.set(k, Math.max(wide.get(k) ?? 0, x.x1 - x.x0)); many.set(k, (many.get(k) ?? 0) + 1) }
    return w.x1 - w.x0 > 7 * h && s.reduce((k, x) => k + (x.x1 - x.x0 > 0.55 * (many.get(key(x))! > 3 ? wide.get(key(x))! : w.x1 - w.x0) ? x.text.length : 0), 0) > 0.55 * n && n / s.length > 12
  }
  const same = l.filter(x => r.some(y => Math.abs(x.y - y.y) < 0.15 * h)).length / Math.min(l.length, r.length), short = Math.min(chars(l) / l.length, chars(r) / r.length)
  if (same > 0.7 && short < 40 && !(flowing(l) && flowing(r))) return 0
  // Ungleiche Höhen: zwei Textblöcke nebeneinander, etwa Anschrift und Bezugszeichen
  if (same < 0.35 && short > 4) return chars(l) + chars(r)
  return prose(l, a) && prose(r, b) ? chars(l) + chars(r) : 0
}

/** Geht der Text von Zeile zu Zeile weiter? Tabellenzellen beginnen meist groß oder mit einer Zahl */
export const flowing = (l: Line[]) => l.reduce((n, x) => n + x.text.length, 0) > 14 * l.length && l.filter(x => /^\p{Ll}/u.test(x.text)).length > 0.33 * l.length

/** Bereich ohne Spalten: Tabellen ohne Linien, sonst Absätze */
function leaf(items: Item[], box: Box, page: number, ctx: Ctx): Block[] {
  const segs = items.flatMap(i => i.line ?? []), blocks = items.flatMap(i => i.block ?? []).sort((a, b) => a.y0 - b.y0), rows: { y: number; h: number; segs: Line[] }[] = []
  for (const s of segs.sort((a, b) => a.y - b.y || a.x0 - b.x0)) { const r = rows[rows.length - 1]; if (r && Math.abs(r.y - s.y) < 0.3 * Math.min(r.h, s.h)) r.segs.push(s); else rows.push({ y: s.y, h: s.h, segs: [s] }) }
  for (const r of rows) r.segs.sort((a, b) => a.x0 - b.x0)
  const out: Block[] = []
  let open: Line[] = [], next = 0
  const flush = () => { if (open.length) out.push(...paragraphs(open, box, page, ctx.last)); open = [] }
  for (let i = 0; i < rows.length;) {
    // Zeile, vor der ein Bild oder eine Tabelle liegt
    const top = Math.min(...rows[i].segs.map(s => s.y0))
    while (next < blocks.length && (blocks[next].y0 + Math.min(blocks[next].y1, blocks[next].y0 + 20)) / 2 <= top + 0.3 * rows[i].h) { flush(); out.push(blocks[next++]) }
    const stop = blocks[next]?.y0 ?? Infinity, t = loose(rows, i, stop, page, ctx)
    if (t) { flush(); out.push(t.table); i = t.end; continue }
    open.push(lineOf(rows[i].segs.flatMap(s => s.spans))); i++
  }
  flush(); out.push(...blocks.slice(next))
  for (const p of out) if (p.k === 'i') p.mid = Math.abs((p.x0 + p.x1) / 2 - (box.x0 + box.x1) / 2) < 0.03 * (box.x1 - box.x0) && p.x0 > box.x0 + 0.08 * (box.x1 - box.x0)
  return out
}
/** Tabelle ohne Linien ab Zeile i: gemeinsame Lücken und klare Ausrichtung über mindestens drei Zeilen */
function loose(rows: { y: number; h: number; segs: Line[] }[], i: number, stop: number, page: number, ctx: Ctx): { table: Table; end: number } | null {
  if (rows[i].segs.length < 2) return null
  let cols: [number, number][] = [], end = i
  const gapMin = 0.75 * rows[i].h
  const merge = (c: [number, number][], s: Line[]): [number, number][] => { const l = [...c, ...s.map((x): [number, number] => [x.x0, x.x1])].sort((a, b) => a[0] - b[0]), out: [number, number][] = []; for (const x of l) if (out.length && x[0] - out[out.length - 1][1] < gapMin) out[out.length - 1][1] = Math.max(out[out.length - 1][1], x[1]); else out.push([...x]); return out }
  let most = 0
  for (let j = i; j < rows.length && rows[j].y < stop; j++) {
    if (j > i && (rows[j].y - rows[j - 1].y > 3 * rows[j].h || rows[j].segs.length === 1 && rows[j].segs[0].x1 - rows[j].segs[0].x0 > 0 && rows[j].y - rows[j - 1].y > 1.9 * rows[j].h)) break
    const next = merge(cols, rows[j].segs)
    if (next.length < 2 || next.length < Math.ceil(most * 0.67)) break
    cols = next; most = Math.max(most, next.length); end = j + 1
  }
  while (end > i && rows[end - 1].segs.length < 2) end--
  const run = rows.slice(i, end), slot = (s: Line) => cols.findIndex(c => (s.x0 + s.x1) / 2 >= c[0] - 1 && (s.x0 + s.x1) / 2 <= c[1] + 1)
  cols = []; for (const r of run) cols = merge(cols, r.segs)
  if (cols.length < 2 || cols.length > 60 || run.filter(r => new Set(r.segs.map(slot)).size > 1).length < 3) return null
  const cell = run.map(r => { const l: Line[][] = cols.map(() => []); for (const s of r.segs) l[Math.max(0, slot(s))].push(s); return l })
  let bad = 0
  for (let c = 0; c < cols.length; c++) {
    const l = cell.flatMap(r => r[c].length ? [hull(r[c])] : [])
    if (l.length < 2) continue
    const fits = (v: number[]) => { const m = median(v); return v.filter(x => Math.abs(x - m) < 0.35 * run[0].h).length / v.length }
    if (Math.max(fits(l.map(x => x.x0)), fits(l.map(x => x.x1)), fits(l.map(x => (x.x0 + x.x1) / 2))) < 0.74) bad++
  }
  if (bad > (cols.length > 4 ? 1 : 0)) return null
  const first = cell.flatMap(r => r[0]).map(s => s.text), marker = first.filter(t => /^([•◦▪‣·●○■□➢►✓\uF000-\uF0FF*o–-]|\(?\w{1,3}[.)]|\d+(\.\d+)*\.?)$/.test(t)).length
  // Zeichen und Text einer Liste sind keine zwei Spalten
  if (cols.length === 2 && marker > 0.6 * first.length) return null
  if (cols.every((_, c) => flowing(cell.flatMap(r => r[c])))) return null
  const table: Line[][][] = []
  run.forEach((r, k) => {
    const prev = table[table.length - 1], filled = cell[k].map((l, c) => l.length ? c : -1).filter(c => c >= 0)
    const goes = prev && !cell[k][0].length && r.y - run[k - 1].y < 1.35 * r.h && filled.length < prev.filter(l => l.length).length && filled.every(c => prev[c].length && !/^[\d.,\s€$%+-]+$/.test(cell[k][c][0].text))
    if (goes) filled.forEach(c => prev[c].push(...cell[k][c])); else table.push(cell[k].map(l => [...l]))
  })
  if (table.length < 2) return null
  const b = hull(run.flatMap(r => r.segs)), xs = [b.x0, ...cols.slice(1).map((c, k) => (cols[k][1] + c[0]) / 2), b.x1]
  const t: Table = { k: 't', page, ...b, cols: cols.length, rows: table.length, xs, cells: table.flatMap((r, y) => r.map((l, c): Cell => ({ r: y, c, rs: 1, cs: 1, blocks: inner(l.flatMap(s => s.spans), { x0: cols[c][0], x1: cols[c][1], y0: 0, y1: 0 }, page) }))) }
  headRow(t)
  return { table: t, end }
}

// ---------------------------------------------------------------- Struktur der Datei (Tagged PDF)

const LEAF = new Set(['P', 'H', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'Title', 'LI', 'LBody', 'Lbl', 'TD', 'TH', 'Caption', 'Note', 'FENote', 'TOCI', 'BlockQuote', 'Div', 'Sect', 'Art', 'Part', 'NonStruct', 'Aside', 'Code', 'BibEntry', 'Index', 'Private', 'Document', 'Figure', 'Form', 'Formula'])
/** Baut die Absätze nach der Struktur; null, wenn ihr nicht zu trauen ist. rest: Text, der in ihr nicht vorkommt */
function structured(d: PageData, spans: Span[], body: Box, ctx: Ctx): { blocks: Block[]; rest: Span[] } | null {
  const by = new Map<string, Span[]>()
  let total = 0, known = 0
  for (const s of spans) { if (!s.art) total += s.s.length; if (s.mc) { const l = by.get(s.mc); if (l) l.push(s); else by.set(s.mc, [s]) } }
  type Unit = { role: string; spans: Span[]; lvl: number; first: boolean; item: number }
  const units: (Unit | { table: TreeNode })[] = [], used = new Set<Span>()
  let items = 0, deep = false
  const take = (id?: string) => { const l = (id && by.get(id)) || []; by.delete(id ?? ''); for (const s of l) { known += s.s.length; used.add(s) } return l }
  const walk = (n: TreeNode, unit: Unit | null, lvl: number, item: number, depth: number) => {
    if (depth > 60) { deep = true; return }
    if (n.role === 'Table') { units.push({ table: n }); return }
    const isLeaf = !n.role || LEAF.has(n.role) || n.role === 'Root'
    if (n.role === 'L') lvl++
    if (n.role === 'LI') item = ++items
    let own = unit
    // Im Listenpunkt gehören Zeichen, Text und Absatz zusammen
    if (isLeaf && !(unit && item && unit.item === item && !unit.spans.length && n.role !== 'LI') && !(unit?.item === item && item && /^(LBody|Lbl)$/.test(n.role ?? '')) && !(unit?.role === 'Lbl')) units.push(own = { role: n.role ?? '', spans: [], lvl, first: n.role === 'LI', item })
    if (n.role === 'Lbl' && own) own.first = true
    for (const c of n.children ?? []) if (c.type) { if (c.type === 'content') own!.spans.push(...take(c.id)) } else {
      // Der erste Absatz im Text eines Listenpunkts setzt den Punkt fort
      if (own && item && own.item === item && c.role === 'P' && units[units.length - 1] === own && !own.spans.some(s => s.s.length > 6)) { for (const k of c.children ?? []) if (k.type === 'content') own.spans.push(...take(k.id)); else if (!k.type) walk(k, own, lvl, item, depth + 1); continue }
      walk(c, own, lvl, item, depth + 1)
      // Text nach einem inneren Absatz beginnt neu, sonst käme er vor ihn
      if (own && units[units.length - 1] !== own && LEAF.has(c.role ?? '')) { units.push(own = { ...own, spans: [], first: false }) }
    }
  }
  walk(d.tree!, null, 0, 0, 0)
  const tableText = (n: TreeNode): string[] => (n.children ?? []).flatMap(c => c.type ? c.id ?? [] : tableText(c))
  for (const u of units) if ('table' in u) for (const id of tableText(u.table)) for (const s of by.get(id) ?? []) known += s.s.length
  if (deep || !total || known < 0.97 * total) return null
  const full = units.filter((u): u is Unit => 'role' in u && u.spans.length > 0), counts = full.map(u => streamLines(u.spans).length), lines = counts.reduce((a, b) => a + b, 0)
  // Ein Absatz je Zeile oder alles in einem Absatz: Die Angaben helfen nicht
  if (counts.some(n => n > 45) || lines > 11 && counts.filter(n => n === 1).length > 0.8 * lines && full.filter(u => u.spans[u.spans.length - 1].x1 > body.x1 - 0.12 * (body.x1 - body.x0)).length > 0.4 * lines) return null
  // Reihenfolge springt ständig nach oben
  let jumps = 0
  for (let i = 1; i < full.length; i++) { const a = hull(full[i - 1].spans.map(spanBox)), b = hull(full[i].spans.map(spanBox)); if (b.y1 < a.y0 && b.x0 < a.x1 && b.x1 > a.x0) jumps++ }
  if (full.length > 5 && jumps > 0.15 * full.length) return null

  const out: Block[] = []
  for (const u of units) {
    if ('table' in u) {
      const mine = new Map<string, Span[]>()
      for (const id of tableText(u.table)) { const l = by.get(id); if (l) { mine.set(id, l); by.delete(id); l.forEach(s => used.add(s)) } }
      const l = [...mine.values()].flat()
      if (!l.length) continue
      const t = taggedTable(u.table, mine, d.page, ctx)
      if (t) out.push(t); else out.push(...flow(l, [], body, d.page, ctx))
      continue
    }
    if (!u.spans.length) continue
    const lines = streamLines(u.spans), m = /^H(\d)$/.exec(u.role), box = lines.length > 3 ? { ...body, x1: Math.max(...lines.map(l => l.x1)) } : body
    if (!u.item && !m && lines.length > 1 && lines.some((l, i) => i && candidate(l) && marks(lines, { no: -9, x: 0 })[i])) { out.push(...paragraphs(lines, box, d.page, ctx.last)); continue }
    const p: Para = { k: 'p', page: d.page, lines, br: lines.map((l, i) => i > 0 && l.y > lines[i - 1].y && lines.length < 40 && forced(lines[i - 1], l, box.x1)), size: 0, bold: false, align: null, indent: 0, full: false, gap: 0, x0: 0, y0: 0, x1: 0, y1: 0 }
    if (m || u.role === 'H') p.head = Math.min(4, m ? +m[1] || 1 : 1)
    if (u.role === 'Title') p.title = true
    const c = u.first ? candidate(lines[0]) : null
    if (c) p.mark = { k: c.k === 'w' ? 'b' : c.k, no: c.no, len: c.len, x: u.lvl * 1000, tx: u.lvl * 1000 + 500 }
    finish(p, body)
    if (u.item && !c) { p.indent = 0; p.align = null; if (!u.first) { p.x0 = u.lvl * 1000 + 500 } }
    out.push(p)
  }
  return { blocks: out, rest: spans.filter(s => !used.has(s)) }
}
/** Zeilen in der Reihenfolge der Datei: Ein Absatz kann von einer Spalte in die nächste laufen */
function streamLines(l: Span[]): Line[] {
  const out: Span[][] = []
  for (const s of [...l].sort((a, b) => a.n - b.n)) {
    const cur = out[out.length - 1], p = cur?.[cur.length - 1]
    if (p && Math.abs(p.y - s.y) < 0.6 * Math.max(p.h, s.h) && s.x0 > p.x0 - 1 || p?.rtl && s.rtl && Math.abs(p.y - s.y) < 0.3 * p.h) cur.push(s); else out.push([s])
  }
  // Hochgestelltes erkennt die gemeinsame Zeilensuche; sie verteilt nur innerhalb der eigenen Zeile
  return out.map(x => { rowsOf(x); return lineOf(x) })
}
function taggedTable(n: TreeNode, by: Map<string, Span[]>, page: number, ctx: Ctx): Table | null {
  const rows: { head: boolean; l: Span[] }[][] = [], text = (x: TreeNode): Span[] => (x.children ?? []).flatMap(c => c.type ? by.get(c.id ?? '') ?? [] : text(c))
  let other = false
  const walk = (x: TreeNode) => { for (const c of x.children ?? []) if (c.role === 'TR') rows.push((c.children ?? []).filter(k => !k.type).map(k => { if (k.role !== 'TD' && k.role !== 'TH') other = true; return { head: k.role === 'TH', l: text(k) } })); else if (/^(THead|TBody|TFoot)$/.test(c.role ?? '')) walk(c); else if (text(c).length || c.type) other = true }
  walk(n)
  const cols = Math.max(0, ...rows.map(r => r.length)), all = rows.flat().flatMap(c => c.l)
  // Ungleich lange Zeilen: verbundene Zellen, deren Lage pdf.js nicht nennt. Dann zählt die Geometrie.
  if (other || cols < 2 || cols > 100 || rows.some(r => r.length !== cols) || all.length !== [...by.values()].reduce((a, l) => a + l.length, 0)) return null
  const b = hull(all.map(spanBox))
  return { k: 't', page, ...b, cols, rows: rows.length, xs: [], cells: rows.flatMap((r, y) => r.map((c, x): Cell => ({ r: y, c: x, rs: 1, cs: 1, ...(c.head && !y ? { head: true } : {}), blocks: inner(c.l, c.l.length ? hull(c.l.map(spanBox)) : b, page) }))) }
}
// [/feature:pdfconvert]
