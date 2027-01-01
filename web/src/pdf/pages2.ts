// [feature:pdfpages2]
// PDF-Editor Dokumentaufbau: leere Seiten, Seiten einfügen/duplizieren/ersetzen, Aufteilen, Zusammenführen, Zuschneiden, Seitengröße,
// Wasserzeichen, Hintergrund, Kopf-/Fußzeilen und Seitenzahlen. Reine Logik ohne Browser (pdf-lib), daher testbar.
// Die Wirkung auf Seiteninhalte ist echt: Zeichenbefehle in eigenen Inhaltsströmen der Seite, Rahmen in /CropBox und /MediaBox.
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFPage, PDFNumber, StandardFonts } from 'pdf-lib'
import { collect, fixPages, markPages } from './collect.ts'
import { newId, type PageRef, rgb } from './model.ts'

// ---------------------------------------------------------------- Seitenliste (Arbeitsstand)
/** Fügt Seiten (Nummern ab 0) eines weiteren Dokuments vor der Seite `at` ein (at = Länge: ans Ende) */
export function insertRefs(list: PageRef[], doc: number, pageIdx: number[], at: number): PageRef[] {
  const i = Math.max(0, Math.min(list.length, at))
  const add = pageIdx.map(page => ({ id: newId(), doc, page, rot: 0 }))
  return [...list.slice(0, i), ...add, ...list.slice(i)]
}
/** Jede gewählte Seite wird unmittelbar hinter sich selbst noch einmal eingefügt (gleiche Drehung) */
export function duplicateRefs(list: PageRef[], ids: Set<string>): { list: PageRef[]; copies: Map<string, string> } {
  const copies = new Map<string, string>(), out: PageRef[] = []
  for (const p of list) {
    out.push(p)
    if (ids.has(p.id)) { const c = { ...p, id: newId() }; copies.set(p.id, c.id); out.push(c) }
  }
  return { list: out, copies }
}
/** Ersetzt die Seiten an den Stellen `at` (Nummern ab 0) durch Seiten eines weiteren Dokuments; die neuen stehen an der Stelle der ersten ersetzten */
export function replaceRefs(list: PageRef[], at: number[], doc: number, pageIdx: number[]): PageRef[] {
  if (!at.length || !pageIdx.length) return list
  const first = Math.min(...at), drop = new Set(at)
  const before = list.slice(0, first).filter((_, i) => !drop.has(i)), after = list.slice(first).filter((_, i) => !drop.has(first + i))
  return [...before, ...pageIdx.map(page => ({ id: newId(), doc, page, rot: 0 })), ...after]
}

// ---------------------------------------------------------------- Maße
export const mm = (v: number) => v * 72 / 25.4
export const toMm = (pt: number) => Math.round(pt / 72 * 25.4 * 10) / 10
/** Blattgrößen in Punkt (Breite, Höhe im Hochformat) */
export const PAPER: { id: string; w: number; h: number }[] = [
  { id: 'A3', w: mm(297), h: mm(420) }, { id: 'A4', w: mm(210), h: mm(297) }, { id: 'A5', w: mm(148), h: mm(210) }, { id: 'A6', w: mm(105), h: mm(148) },
  { id: 'B5', w: mm(176), h: mm(250) }, { id: 'Letter', w: 612, h: 792 }, { id: 'Legal', w: 612, h: 1008 },
]
export const A4 = PAPER[1]

const WIN = /^[ -~ -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]$/
/** Zeichen, die die eingebaute Schrift nicht darstellen kann */
export const unsupportedChars = (text: string): string[] => [...new Set([...text].filter(c => c !== '\n' && !WIN.test(c)))]
const safe = (text: string) => [...text].map(c => WIN.test(c) ? c : '?').join('')

export type Doc = PDFDocument
const f = (n: number) => String(Math.round(n * 1000) / 1000)
const nums = (a: PDFArray | undefined) => a ? a.asArray().map(x => (x instanceof PDFNumber ? x.asNumber() : 0)) : []
const rotOf = (p: PDFPage) => ((Math.round(p.getRotation().angle / 90) * 90 % 360) + 360) % 360

/** Sichtbarer Bereich der Seite (CropBox, sonst MediaBox) im Koordinatensystem der Seite ohne Drehung */
function visible(p: PDFPage) { const c = p.getCropBox(); return { x: c.x, y: c.y, w: c.width, h: c.height } }
/** Größe wie am Bildschirm (mit Drehung der Seite) */
export function displaySize(p: PDFPage): { w: number; h: number } {
  const v = visible(p)
  return rotOf(p) % 180 ? { w: v.h, h: v.w } : { w: v.w, h: v.h }
}
/** Matrix, die Koordinaten der angezeigten Seite (links unten = 0/0) in die der Seite ohne Drehung überführt */
export function displayMatrix(p: PDFPage): number[] {
  const v = visible(p), r = rotOf(p)
  if (r === 90) return [0, 1, -1, 0, v.x + v.w, v.y]
  if (r === 180) return [-1, 0, 0, -1, v.x + v.w, v.y + v.h]
  if (r === 270) return [0, -1, 1, 0, v.x, v.y + v.h]
  return [1, 0, 0, 1, v.x, v.y]
}

// ---------------------------------------------------------------- Inhaltsströme
/** Fügt Zeichenbefehle vor (back) oder hinter (front) dem bisherigen Seiteninhalt ein; der bisherige Inhalt bleibt in sich geschlossen */
function addContent(doc: Doc, page: PDFPage, ops: string, where: 'back' | 'front') {
  page.node.normalize()
  const ref = doc.context.register(doc.context.stream(`q\n${ops}\nQ\n`))
  const list = page.node.Contents()
  if (list instanceof PDFArray) { if (where === 'back') list.insert(0, ref); else list.push(ref) } else page.node.addContentStream(ref)
}
/** Setzt den ganzen Seiteninhalt unter eine Matrix (und schneidet auf den bisherigen sichtbaren Bereich zu) */
function transformContent(doc: Doc, page: PDFPage, m: number[], clip: { x: number; y: number; w: number; h: number }) {
  page.node.normalize()
  const pre = doc.context.register(doc.context.stream(`q\n${m.map(f).join(' ')} cm\n${f(clip.x)} ${f(clip.y)} ${f(clip.w)} ${f(clip.h)} re W n\n`))
  const post = doc.context.register(doc.context.stream('\nQ\n'))
  if (!page.node.wrapContentStreams(pre, post)) { page.node.addContentStream(pre); page.node.addContentStream(post) }
}
const colorOp = (hex: string) => rgb(hex).map(f).join(' ')

/** Dokument laden, bearbeiten und wieder in Bytes schreiben */
export async function transform(bytes: Uint8Array, fn: (doc: Doc) => void | Promise<void>): Promise<Uint8Array> {
  const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false }))
  await fn(doc)
  return doc.save({ updateFieldAppearances: false })
}

// ---------------------------------------------------------------- Leere Seite
/** Eine PDF mit einer leeren Seite der Größe w × h (Punkt) */
export async function blankPdf(w: number, h: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([Math.max(1, w), Math.max(1, h)])
  return doc.save()
}

// ---------------------------------------------------------------- Aufteilen und Zusammenführen
export interface SplitPart { pages: number[]; title?: string }
/** Alle n Seiten ein Teil */
export function splitEvery(count: number, n: number): SplitPart[] {
  const step = Math.max(1, Math.floor(n)), out: SplitPart[] = []
  for (let a = 0; a < count; a += step) out.push({ pages: Array.from({ length: Math.min(step, count - a) }, (_, i) => a + i) })
  return out
}
/** Seitenbereiche, durch Strichpunkt oder Zeilenumbruch getrennt („1-3; 4-6, 9“); je Eintrag ein Teil. null bei ungültiger Eingabe. */
export function splitRanges(text: string, count: number, parse: (t: string, max: number) => number[] | null): SplitPart[] | null {
  const out: SplitPart[] = []
  for (const part of text.split(/[;\n]/)) {
    if (!part.trim()) continue
    const pages = parse(part, count)
    if (!pages || !pages.length) return null
    out.push({ pages })
  }
  return out.length ? out : null
}
/** Je Lesezeichen der obersten Ebene ein Teil: vom Ziel des Lesezeichens bis vor das nächste. Seiten davor bilden einen ersten Teil ohne Titel. */
export function splitByMarks(marks: { title: string; page: number }[], count: number): SplitPart[] {
  const sorted = marks.filter(m => m.page >= 0 && m.page < count).sort((a, b) => a.page - b.page)
  const starts: { title?: string; page: number }[] = []
  for (const m of sorted) if (!starts.length || starts[starts.length - 1].page !== m.page) starts.push(m)
  if (!starts.length) return [{ pages: Array.from({ length: count }, (_, i) => i) }]
  if (starts[0].page > 0) starts.unshift({ page: 0 })
  return starts.map((s, i) => {
    const to = i + 1 < starts.length ? starts[i + 1].page : count
    return { title: s.title, pages: Array.from({ length: to - s.page }, (_, k) => s.page + k) }
  })
}
/** Zeichen, die in Dateinamen nicht vorkommen dürfen, entfernen */
export const safeName = (s: string, max = 60) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, max).trim()
/** Kurzschreibweise der Seiten eines Teils: „1-3“ oder „1, 3, 5“ */
export function pagesLabel(pages: number[]): string {
  const out: string[] = []
  for (let i = 0; i < pages.length;) {
    let j = i
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++
    out.push(j - i >= 1 ? `${pages[i] + 1}-${pages[j] + 1}` : String(pages[i] + 1))
    i = j + 1
  }
  return out.join(', ')
}

/** Schreibt je Teil eine eigene PDF */
export async function splitPdf(bytes: Uint8Array, parts: SplitPart[]): Promise<Uint8Array[]> {
  const src = markPages(fixPages(await PDFDocument.load(bytes, { updateMetadata: false }))), out: Uint8Array[] = []
  for (const part of parts) {
    const doc = await PDFDocument.create()
    for (const p of await doc.copyPages(src, part.pages)) doc.addPage(p)
    // Links und Felder ziehen beim Kopieren sonst ganze andere Seiten unsichtbar mit
    collect(doc, { copied: doc.getPages() })
    out.push(await doc.save())
  }
  return out
}
/** Führt die Dateien in der Reihenfolge der Liste zusammen */
export async function mergePdfs(list: Uint8Array[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const b of list) {
    const src = markPages(fixPages(await PDFDocument.load(b, { updateMetadata: false })))
    for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p)
  }
  collect(doc)
  return doc.save()
}

// ---------------------------------------------------------------- Zuschneiden
/** Ränder in Punkt, wie am Bildschirm (oben/unten/links/rechts) */
export interface Margins { top: number; right: number; bottom: number; left: number }
const MIN_SIDE = 10

/** Neuer sichtbarer Bereich (Seite ohne Drehung): die Ränder gelten für die angezeigte Seite, daher je nach Drehung andere Seiten des Rahmens */
export function croppedBox(box: { x: number; y: number; w: number; h: number }, rot: number, m: Margins): { x: number; y: number; w: number; h: number } | null {
  let l = 0, b = 0, r = 0, t = 0 // Ränder an der Seite ohne Drehung
  if (rot === 90) { l = m.top; t = m.right; r = m.bottom; b = m.left }
  else if (rot === 180) { b = m.top; l = m.right; t = m.bottom; r = m.left }
  else if (rot === 270) { r = m.top; b = m.right; l = m.bottom; t = m.left }
  else { t = m.top; r = m.right; b = m.bottom; l = m.left }
  const w = box.w - l - r, h = box.h - t - b
  return w < MIN_SIDE || h < MIN_SIDE ? null : { x: box.x + l, y: box.y + b, w, h }
}
/** Setzt die CropBox der Seiten (Nummern ab 0); wirft 'margin', wenn der Rand zu groß für eine Seite ist */
export function cropPages(doc: Doc, idx: number[], m: Margins) {
  const pages = doc.getPages()
  const boxes = idx.map(i => { const p = pages[i], c = croppedBox(visible(p), rotOf(p), m); if (!c) throw new Error('margin'); return [p, c] as const })
  for (const [p, c] of boxes) p.setCropBox(c.x, c.y, c.w, c.h)
}
/** Hebt den Zuschnitt auf: Die Seite zeigt wieder die ganze MediaBox */
export function uncropPages(doc: Doc, idx: number[]) {
  const pages = doc.getPages()
  for (const i of idx) { const p = pages[i], mb = p.getMediaBox(); p.setCropBox(mb.x, mb.y, mb.width, mb.height) }
}

// ---------------------------------------------------------------- Seitengröße
export interface SizeOptions { w: number; h: number; fit: 'scale' | 'center'; keepOrientation: boolean }
function mapAnnots(doc: Doc, page: PDFPage, a: number, d: number, e: number, g: number) {
  const list = page.node.Annots()
  if (!list) return
  const mp = (x: number, y: number): [number, number] => [a * x + e, d * y + g]
  for (let i = 0; i < list.size(); i++) {
    const an = list.lookupMaybe(i, PDFDict)
    if (!an) continue
    const rect = an.lookupMaybe(PDFName.of('Rect'), PDFArray)
    if (rect) {
      const [x1, y1, x2, y2] = nums(rect), p1 = mp(x1, y1), p2 = mp(x2, y2)
      an.set(PDFName.of('Rect'), doc.context.obj([Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])]))
    }
    const quad = an.lookupMaybe(PDFName.of('QuadPoints'), PDFArray)
    if (quad) {
      const q = nums(quad), r: number[] = []
      for (let k = 0; k + 1 < q.length; k += 2) r.push(...mp(q[k], q[k + 1]))
      an.set(PDFName.of('QuadPoints'), doc.context.obj(r))
    }
  }
}
/** Ändert die Seitengröße: Inhalt maßstäblich einpassen oder unverändert in der Mitte lassen; Anmerkungen wandern mit */
export function resizePages(doc: Doc, idx: number[], o: SizeOptions) {
  const pages = doc.getPages()
  for (const i of idx) {
    const p = pages[i], v = visible(p), rot = rotOf(p)
    let tw = o.w, th = o.h
    if (o.keepOrientation) { const land = (rot % 180 ? v.h > v.w : v.w > v.h); if (land !== (tw > th)) [tw, th] = [th, tw] }
    const uw = rot % 180 ? th : tw, uh = rot % 180 ? tw : th // Ziel ohne Drehung
    const s = o.fit === 'scale' ? Math.min(uw / v.w, uh / v.h) : 1
    const ox = (uw - v.w * s) / 2, oy = (uh - v.h * s) / 2
    const e = ox - s * v.x, g = oy - s * v.y
    transformContent(doc, p, [s, 0, 0, s, e, g], v)
    mapAnnots(doc, p, s, s, e, g)
    p.setMediaBox(0, 0, uw, uh)
    p.setCropBox(0, 0, uw, uh)
    for (const k of ['TrimBox', 'BleedBox', 'ArtBox']) p.node.delete(PDFName.of(k))
  }
}

// ---------------------------------------------------------------- Wasserzeichen und Hintergrund
export interface Watermark { text: string; size: number; angle: number; opacity: number; color: string; layer: 'front' | 'back'; font: FontKey }
export type FontKey = 'Helvetica' | 'HelveticaBold' | 'TimesRoman' | 'Courier'
const FONTS: Record<FontKey, StandardFonts> = { Helvetica: StandardFonts.Helvetica, HelveticaBold: StandardFonts.HelveticaBold, TimesRoman: StandardFonts.TimesRoman, Courier: StandardFonts.Courier }

function gstate(doc: Doc, page: PDFPage, opacity: number): string {
  const key = page.node.newExtGState('GS', doc.context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity }))
  return `/${key.decodeText()} gs`
}
/** Text quer über die Seitenmitte (Drehung gegen den Uhrzeigersinn in Grad), mit Deckkraft 0–100 */
export async function addWatermark(doc: Doc, idx: number[], w: Watermark) {
  const text = safe(w.text.replace(/\s*\n\s*/g, ' ').trim())
  if (!text) return
  const font = await doc.embedFont(FONTS[w.font]), pages = doc.getPages()
  const rad = w.angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad)
  const tw = font.widthOfTextAtSize(text, w.size)
  for (const i of idx) {
    const p = pages[i], d = displaySize(p)
    p.node.normalize()
    const fk = p.node.newFontDictionary(font.name, font.ref).decodeText()
    const ops = [
      `${displayMatrix(p).map(f).join(' ')} cm`, gstate(doc, p, Math.max(0, Math.min(1, w.opacity / 100))), `${colorOp(w.color)} rg`,
      `${f(cos)} ${f(sin)} ${f(-sin)} ${f(cos)} ${f(d.w / 2)} ${f(d.h / 2)} cm`,
      `BT /${fk} ${f(w.size)} Tf ${f(-tw / 2)} ${f(-w.size * 0.33)} Td ${font.encodeText(text).toString()} Tj ET`,
    ].join('\n')
    addContent(doc, p, ops, w.layer)
  }
}
/** Füllt die sichtbare Fläche der Seiten hinter dem Inhalt mit einer Farbe */
export function addBackground(doc: Doc, idx: number[], color: string) {
  const pages = doc.getPages()
  for (const i of idx) {
    const p = pages[i], v = visible(p)
    addContent(doc, p, `${colorOp(color)} rg ${f(v.x)} ${f(v.y)} ${f(v.w)} ${f(v.h)} re f`, 'back')
  }
}

// ---------------------------------------------------------------- Kopf-/Fußzeilen, Seitenzahlen
export interface Trio { left: string; center: string; right: string }
export interface HeaderFooter {
  header: Trio; footer: Trio; size: number; color: string; font: FontKey
  /** Abstand vom Seitenrand in Punkt */
  margin: number
  /** Nummer der ersten Seite des Bereichs */
  start: number
  /** Datum, wie es erscheinen soll */
  date: string
}
export const EMPTY_TRIO: Trio = { left: '', center: '', right: '' }
/** Platzhalter {page}/{seite}, {pages}/{gesamt}, {date}/{datum} (Groß-/Kleinschreibung egal) */
export function fillTemplate(text: string, v: { page: number; pages: number; date: string }): string {
  return text.replace(/\{(page|seite)\}/gi, String(v.page)).replace(/\{(pages|gesamt|total)\}/gi, String(v.pages)).replace(/\{(date|datum)\}/gi, v.date)
}
/** Schreibt Kopf- und Fußzeilen auf die Seiten (Nummern ab 0, in der Reihenfolge des Bereichs durchnummeriert ab `start`) */
export async function addHeaderFooter(doc: Doc, idx: number[], o: HeaderFooter) {
  const font = await doc.embedFont(FONTS[o.font]), pages = doc.getPages(), total = pages.length
  const any = [...Object.values(o.header), ...Object.values(o.footer)].some(s => s.trim())
  if (!any) return
  idx.forEach((i, k) => {
    const p = pages[i], d = displaySize(p), v = { page: o.start + k, pages: total, date: o.date }
    p.node.normalize()
    const fk = p.node.newFontDictionary(font.name, font.ref).decodeText()
    const parts: string[] = [`${displayMatrix(p).map(f).join(' ')} cm`, `${colorOp(o.color)} rg`]
    const row = (t: Trio, y: number) => {
      for (const [pos, raw] of [['left', t.left], ['center', t.center], ['right', t.right]] as const) {
        const text = safe(fillTemplate(raw, v).replace(/\s*\n\s*/g, ' ')).trim()
        if (!text) continue
        const w = font.widthOfTextAtSize(text, o.size)
        const x = pos === 'left' ? o.margin : pos === 'right' ? d.w - o.margin - w : (d.w - w) / 2
        parts.push(`BT /${fk} ${f(o.size)} Tf ${f(x)} ${f(y)} Td ${font.encodeText(text).toString()} Tj ET`)
      }
    }
    row(o.header, d.h - o.margin - o.size * 0.8)
    row(o.footer, o.margin)
    addContent(doc, p, parts.join('\n'), 'front')
  })
}

/** Nummern aller Seiten (ab 0) */
export const allIdx = (count: number) => Array.from({ length: count }, (_, i) => i)

/** Kopien der gewählten Seiten desselben Dokuments für das Schreiben: Seiten, die mehrfach in der Liste stehen, brauchen je eine eigene Seite im Ergebnis */
export async function dupPages(doc: Doc, others: Doc[], list: PageRef[]): Promise<Map<string, PDFPage>> {
  const seen = new Set<string>(), out = new Map<string, PDFPage>()
  for (const p of list) {
    const key = `${p.doc}:${p.page}`
    if (!seen.has(key)) { seen.add(key); continue }
    const [c] = await doc.copyPages(p.doc === 0 ? doc : others[p.doc - 1], [p.page])
    out.set(p.id, c)
  }
  return out
}
// [/feature:pdfpages2]
