// [feature:pdfedit]
// PDF-Editor: reine Logik ohne Browser (Seitenliste, Seitenbereiche, Anmerkungen, Textsuche). Darstellung: PdfEditor.tsx, Schreiben: write.ts.
import { type ExtraAnnot, extraBounds, isExtra } from './shapes.ts' // [feature:pdfannot2]

/** Eine Seite im Arbeitsstand: aus welchem Dokument (0 = die geöffnete Datei) und welche Seite davon, dazu die zusätzliche Drehung */
export interface PageRef { id: string; doc: number; page: number; rot: number }

let counter = 0
export const newId = () => 'p' + (++counter).toString(36) + Math.random().toString(36).slice(2, 6)

export const initialPages = (count: number, doc = 0): PageRef[] => Array.from({ length: count }, (_, page) => ({ id: newId(), doc, page, rot: 0 }))
export const turn = (rot: number, by: number) => (((rot + by) % 360) + 360) % 360

export const rotatePages = (list: PageRef[], ids: Set<string>, by: number): PageRef[] => list.map(p => ids.has(p.id) ? { ...p, rot: turn(p.rot, by) } : p)
/** Löscht Seiten; die letzte verbleibende Seite bleibt immer stehen */
export const removePages = (list: PageRef[], ids: Set<string>): PageRef[] => {
  const rest = list.filter(p => !ids.has(p.id))
  return rest.length ? rest : list
}
/** Setzt die gewählten Seiten (in ihrer bisherigen Reihenfolge) vor die Seite mit der Nummer `to` der Liste ohne die gewählten Seiten (to = Länge: ans Ende) */
export function movePages(list: PageRef[], ids: Set<string>, to: number): PageRef[] {
  const moved = list.filter(p => ids.has(p.id)), rest = list.filter(p => !ids.has(p.id))
  const at = Math.max(0, Math.min(rest.length, to))
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)]
}
/** Hängt alle Seiten eines weiteren Dokuments an (oder fügt sie vor der Seite `at` ein) */
export function appendPages(list: PageRef[], doc: number, count: number, at = list.length): PageRef[] {
  const add = initialPages(count, doc), i = Math.max(0, Math.min(list.length, at))
  return [...list.slice(0, i), ...add, ...list.slice(i)]
}
/** Ist die Liste unverändert gegenüber dem Öffnen? */
export const isUntouched = (list: PageRef[], count: number) => list.length === count && list.every((p, i) => p.doc === 0 && p.page === i && p.rot === 0)

/** „1-3,5“ → Seitennummern ab 0, aufsteigend ohne Doppelte; null bei ungültiger Eingabe. Leer = alle Seiten. */
export function parseRange(text: string, max: number): number[] | null {
  const s = text.trim()
  if (!s) return Array.from({ length: max }, (_, i) => i)
  const out = new Set<number>()
  for (const part of s.split(/[,;]/)) {
    const m = /^\s*(\d+)?\s*(?:(-|–|bis)\s*(\d+)?)?\s*$/.exec(part)
    if (!m || (m[1] === undefined && m[3] === undefined)) return null
    const a = m[1] !== undefined ? Number(m[1]) : 1
    const b = m[2] ? (m[3] !== undefined ? Number(m[3]) : max) : a
    if (a < 1 || b < 1 || a > max || b > max) return null
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i - 1)
  }
  return [...out].sort((x, y) => x - y)
}

/** Trägt die Datei eine digitale Signatur? Für die Warnung vorab, ohne die Datei zu zerlegen: Der signierte Bereich (ByteRange) steht immer unverdichtet in der Datei. */
export function isSigned(b: Uint8Array): boolean {
  const key = [...'/ByteRange'].map(c => c.charCodeAt(0))
  for (let i = b.indexOf(47); i >= 0; i = b.indexOf(47, i + 1)) {
    if (!key.every((c, k) => b[i + k] === c)) continue
    let k = i + key.length
    while (b[k] <= 32) k++
    if (b[k] === 91) return true
  }
  return false
}

// ---------------------------------------------------------------- Anmerkungen
/** Rechteck im Koordinatensystem der PDF-Seite (Ursprung unten links, Einheit Punkt) */
interface Box { left: number; top: number; width: number; height: number }
/** Formularfeld auf einer gedrehten Seite: Box, die um angle Grad gedreht genau auf c liegt, damit der Inhalt mit der Seite läuft */
export const fieldBox = (c: Box, angle: number): Box & { transform?: string } => {
  const a = (angle % 360 + 360) % 360
  if (!a) return c
  const w = a % 180 ? c.height : c.width, h = a % 180 ? c.width : c.height
  return { left: c.left + (c.width - w) / 2, top: c.top + (c.height - h) / 2, width: w, height: h, transform: `rotate(${a}deg)` }
}

/** Speichern, Suchen und Drucken gelten auch, während ein Eingabefeld auf der Seite den Fokus hat; alle übrigen Tasten gehören dem Feld */
export const editorKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) => (e.ctrlKey || e.metaKey) && !e.altKey && ['s', 'f', 'p'].includes(e.key.toLowerCase())

export interface Rect { x: number; y: number; w: number; h: number }
export type MarkKind = 'highlight' | 'underline' | 'strike'
interface AnnotBase { id: string; page: string; color: string }
export type Annot =
  | (AnnotBase & { kind: 'highlight' | 'underline' | 'strike'; rects: Rect[]; note?: string })
  | (AnnotBase & { kind: 'note'; x: number; y: number; text: string })
  | (AnnotBase & { kind: 'ink'; paths: number[][]; width: number })
  | (AnnotBase & { kind: 'text'; rect: Rect; text: string; size: number })
  | ExtraAnnot // [feature:pdfannot2]
  // [feature:pdfprotect]
  /** Zum Schwärzen vorgemerkt; steht nie in der Datei, sondern wird angewendet (redact.ts) */
  | (AnnotBase & { kind: 'redact'; rects: (Rect & { /** Viereck, für das das Rechteck steht: bei schräg laufendem oder geneigtem Text */ quad?: number[] })[]; /** Wortlaut, dessen Lage nur geschätzt ist */ guess?: string[] })
  // [/feature:pdfprotect]

export const PALETTE = ['#ffeb3b', '#7bd88f', '#64b5f6', '#ff8a80', '#ffb74d', '#ce93d8', '#000000', '#e53935', '#1e88e5']
export function rgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  const n = m ? parseInt(m[1], 16) : 0
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
export const fromRgb = (c: ArrayLike<number>) => '#' + [0, 1, 2].map(i => Math.round(Math.max(0, Math.min(1, Number(c[i]) || 0)) * 255).toString(16).padStart(2, '0')).join('')

/** Zeilenrechtecke einer Markierung zusammenfassen: Rechtecke derselben Zeile, die sich berühren, werden eins; winzige fallen weg */
export function mergeRects(rects: Rect[]): Rect[] {
  const list = rects.filter(r => r.w > 0.5 && r.h > 0.5).map(r => ({ ...r })).sort((a, b) => b.y - a.y)
  // Zeilen: Rechtecke mit annähernd gleicher Unterkante
  const lines: Rect[][] = []
  for (const r of list) {
    const line = lines.find(l => Math.abs(l[0].y - r.y) < Math.min(l[0].h, r.h) * 0.5)
    if (line) line.push(r); else lines.push([r])
  }
  const out: Rect[] = []
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x)
    let cur = line[0]
    for (const r of line.slice(1)) {
      if (r.x <= cur.x + cur.w + 2) {
        const x2 = Math.max(cur.x + cur.w, r.x + r.w), y1 = Math.min(cur.y, r.y), y2 = Math.max(cur.y + cur.h, r.y + r.h)
        cur = { x: cur.x, y: y1, w: x2 - cur.x, h: y2 - y1 }
      } else { out.push(cur); cur = r }
    }
    out.push(cur)
  }
  return out
}
export const unionRect = (rects: Rect[]): Rect => {
  const x1 = Math.min(...rects.map(r => r.x)), y1 = Math.min(...rects.map(r => r.y))
  const x2 = Math.max(...rects.map(r => r.x + r.w)), y2 = Math.max(...rects.map(r => r.y + r.h))
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}
/** Umgebendes Rechteck einer Anmerkung (zum Anklicken und für /Rect) */
export function boundsOf(a: Annot): Rect {
  if (isExtra(a)) return extraBounds(a) // [feature:pdfannot2]
  switch (a.kind) {
    case 'highlight': case 'underline': case 'strike': return unionRect(a.rects)
    case 'redact': return unionRect(a.rects) // [feature:pdfprotect]
    case 'note': return { x: a.x, y: a.y - 20, w: 20, h: 20 }
    case 'text': return a.rect
    case 'ink': {
      const xs = a.paths.flatMap(p => p.filter((_, i) => i % 2 === 0)), ys = a.paths.flatMap(p => p.filter((_, i) => i % 2 === 1)), w = a.width
      return { x: Math.min(...xs) - w, y: Math.min(...ys) - w, w: Math.max(...xs) - Math.min(...xs) + 2 * w, h: Math.max(...ys) - Math.min(...ys) + 2 * w }
    }
  }
}

// ---------------------------------------------------------------- Text und Suche
/** Textstück einer Seite in PDF-Koordinaten (aus pdf.js getTextContent) */
export interface TextItem {
  str: string; /** Anfang der Grundlinie */ x: number; y: number; /** Länge entlang der Grundlinie */ w: number; h: number; eol?: boolean
  /** Schreibrichtung in Grad gegen den Uhrzeigersinn; fehlt: waagerecht. Auf Seiten mit /Rotate ist das auch der gerade zu sehende Text */ ang?: number
  /** Gespiegelt: Die Buchstaben ragen auf die andere Seite der Grundlinie */ flip?: boolean
}
export interface Hit { page: number; start: number; end: number; rects: Rect[]; before: string; text: string; after: string }

/** Textstück aus pdf.js getTextContent(); null für Einträge ohne Text. vertical: Schrift mit senkrechtem Satz */
export function textItem(raw: unknown, vertical = false): TextItem | null {
  const it = raw as { str?: string; transform: number[]; width: number; height: number; hasEOL?: boolean }
  if (typeof it.str !== 'string' || !it.str) return null
  const [a, b, c, d, x, y] = it.transform, deg = (n: number) => { const r = Math.round(n * 10) / 10; return r <= -180 ? r + 360 : r }, ang = deg(Math.atan2(b, a) * 180 / Math.PI)
  // Senkrechter Satz läuft vom Bezugspunkt oben in der Mitte nach unten; h = Zeichenbreite, die Mitte des Kastens liegt auf der Achse
  if (vertical) { const h = it.width || Math.hypot(a, b), r = ang * Math.PI / 180; return { str: it.str, x: x - 0.375 * h * Math.cos(r), y: y - 0.375 * h * Math.sin(r), w: it.height, h, eol: it.hasEOL, ang: deg(ang - 90) } }
  return { str: it.str, x, y, w: it.width, h: it.height || Math.hypot(c, d) || Math.hypot(a, b), eol: it.hasEOL, ...(ang ? { ang } : {}), ...(a * d - b * c < 0 ? { flip: true } : {}) }
}
/** Alle Textstücke einer Seite */
export function textItems(items: readonly unknown[], styles?: Record<string, { vertical?: boolean }>): TextItem[] {
  const out: TextItem[] = []
  for (const raw of items) {
    const it = raw as { str?: string; fontName?: string; hasEOL?: boolean }, one = textItem(raw, !!styles?.[it.fontName ?? '']?.vertical)
    if (one) out.push(one); else if (typeof it.str === 'string' && it.hasEOL && out.length) out[out.length - 1].eol = true
  }
  return out
}
/** Punkt der Seite, gemessen am Textstück: [entlang der Grundlinie, quer dazu nach oben] */
export function along(it: TextItem, x: number, y: number): [number, number] {
  const dx = x - it.x, dy = y - it.y
  if (!it.ang) return [dx, it.flip ? -dy : dy]
  const r = it.ang * Math.PI / 180, v = dy * Math.cos(r) - dx * Math.sin(r)
  return [dx * Math.cos(r) + dy * Math.sin(r), it.flip ? -v : v]
}
/** Um wie viel sich ein Text dieser Länge von der nächsten Seitenkante entfernt; 0, wenn er parallel dazu läuft */
export const drift = (it: TextItem, len: number) => { const a = it.ang ?? 0; return len * Math.abs(Math.sin((a - Math.round(a / 90) * 90) * Math.PI / 180)) }
/** Flächen des Textstücks von a bis b entlang der Grundlinie und lo bis hi quer dazu; bei schräg laufendem Text mehrere kleine, damit nicht die halbe Seite bedeckt ist */
export function itemRects(it: TextItem, a: number, b: number, lo: number, hi: number): Rect[] {
  if (it.flip) [lo, hi] = [-hi, -lo]
  if (!it.ang) return [{ x: it.x + a, y: it.y + lo, w: b - a, h: hi - lo }]
  const n = Math.max(1, Math.min(200, Math.ceil(drift(it, b - a) / Math.max(0.5, 0.4 * (hi - lo))))), r = it.ang * Math.PI / 180, c = Math.cos(r), s = Math.sin(r)
  return Array.from({ length: n }, (_, i) => {
    const u1 = a + (b - a) * i / n, u2 = a + (b - a) * (i + 1) / n, p = [[u1, lo], [u2, lo], [u1, hi], [u2, hi]].map(([u, v]) => [it.x + u * c - v * s, it.y + u * s + v * c]), xs = p.map(q => q[0]), ys = p.map(q => q[1]), x = Math.min(...xs), y = Math.min(...ys)
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
  })
}

/** Text der Seite und für jedes Zeichen das Stück, aus dem es stammt. level: Gedrehte Stücke liegen schon in einem waagerechten Bezugssystem */
export function pageText(items: TextItem[], level = false) {
  const breaks = (it: TextItem, n: TextItem) => {
    if (level) return Math.abs(n.y - it.y) > it.h * 0.6
    const by = Math.abs((n.ang ?? 0) - (it.ang ?? 0))
    return Math.min(by, 360 - by) > 3 || Math.abs(along(it, n.x, n.y)[1]) > it.h * 0.6
  }
  let text = ''
  const owner: number[] = [], offset: number[] = []
  items.forEach((it, k) => {
    for (let c = 0; c < it.str.length; c++) { text += it.str[c]; owner.push(k); offset.push(c) }
    if (it.eol || (items[k + 1] && breaks(it, items[k + 1]))) { text += ' '; owner.push(-1); offset.push(0) }
  })
  return { text, owner, offset }
}
/** Text zum Vergleichen: klein, ohne Zerlegungs- und Breitenvarianten, Leerraum als ein Leerzeichen. Die Länge ändert sich dabei; from und to nennen je Stelle Anfang und Ende im Original. */
function fold(s: string) {
  const from: number[] = [], to: number[] = []
  let text = '', i = 0
  for (const c of s) {
    const end = i + c.length
    // Türkisches İ ergäbe i mit Punkt darüber, griechisches ς steht nur am Wortende für σ
    for (const x of c === 'İ' ? 'i' : c.normalize('NFKD').toLowerCase().replace(/ς/g, 'σ').replace(/\s+/g, ' ').replace(/[\xad\u200b-\u200f\u2060\ufeff]/g, '')) {
      if (x === ' ' && text.endsWith(' ')) { to[to.length - 1] = end; continue }
      text += x
      for (let k = 0; k < x.length; k++) { from.push(i); to.push(end) }
    }
    i = end
  }
  return { text, from, to }
}
/** Ohne Leerzeichen; drop: auch ohne den Trennstrich am Zeilenende. at: Stelle im Ausgangstext, gap: davor stand ein Leerzeichen, das nicht zur Trennung gehört */
function tight(text: string, lineEnd: (i: number) => boolean, drop: boolean) {
  const at: number[] = [], gap: boolean[] = []
  let out = '', open = false
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ' ') { open = true; continue }
    if (/[-\u2010\u2011]/.test(text[i]) && text[i + 1] === ' ' && lineEnd(i + 1)) { if (!drop) { out += text[i]; at.push(i); gap.push(open) } i++; open = false; continue }
    out += text[i]; at.push(i); gap.push(open); open = false
  }
  return { text: out, at, gap }
}

/** Alle Treffer auf einer Seite; Groß-/Kleinschreibung egal, auch gesperrt geschrieben oder am Zeilenende getrennt. Rechtecke je Textstück anteilig nach Zeichen. */
export function findInItems(items: TextItem[], query: string, page = 0, max = 500): Hit[] {
  const q = fold(query.trim()).text.trim()
  if (!q) return []
  const { text, owner, offset } = pageText(items), hay = fold(text), hits: Hit[] = [], spans: [number, number][] = []
  /** Endet die Stelle mitten in einem Zeichen (u in ü)? */
  const cut = (end: number) => /[\u0300-\u036f]/.test(hay.text[end] ?? '') || (/[\u1100-\u11ff]/.test(hay.text[end] ?? '') && hay.from[end] === hay.from[end - 1])
  for (let at = hay.text.indexOf(q); at >= 0 && spans.length < max; at = hay.text.indexOf(q, at + 1)) if (!cut(at + q.length)) { spans.push([hay.from[at], hay.to[at + q.length - 1]]); at += q.length - 1 }
  const bare = tight(q, () => false, false)
  if (bare.text.length > 2) for (const drop of [true, false]) {
    const flat = tight(hay.text, i => owner[hay.from[i]] === -1, drop), n = bare.text.length
    for (let k = flat.text.indexOf(bare.text); k >= 0 && spans.length < max; k = flat.text.indexOf(bare.text, k + 1)) {
      const s = hay.from[flat.at[k]], e = hay.to[flat.at[k + n - 1]]
      let extra = 0
      for (let i = 1; i < n; i++) if (flat.gap[k + i] && !bare.gap[i]) extra++
      // Einzelne Lücken trennen Wörter („an der“ ist nicht „ander“); gesperrt ist ein Wort erst, wenn sie fast überall stehen
      if ((extra && extra < 0.5 * (n - 1)) || cut(flat.at[k + n - 1] + 1) || spans.some(x => s < x[1] && e > x[0])) continue
      spans.push([s, e]); k += n - 1
    }
  }
  for (const [at, end] of spans.sort((a, b) => a[0] - b[0])) {
    const per = new Map<number, [number, number]>()
    for (let i = at; i < end; i++) {
      const k = owner[i]
      if (k < 0) continue
      const o = offset[i], cur = per.get(k)
      per.set(k, cur ? [Math.min(cur[0], o), Math.max(cur[1], o + 1)] : [o, o + 1])
    }
    const rects = [...per].flatMap(([k, [a, b]]) => { const it = items[k], len = Math.max(1, it.str.length); return itemRects(it, it.w * a / len, it.w * b / len, -0.2 * it.h, it.h) })
    hits.push({ page, start: at, end, rects, before: text.slice(Math.max(0, at - 24), at), text: text.slice(at, end), after: text.slice(end, end + 36) })
  }
  return hits
}
// [/feature:pdfedit]
