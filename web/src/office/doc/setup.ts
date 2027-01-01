// Seite einrichten sowie Kopf- und Fußzeile. Beides steht als Angabe am Dokument selbst (Attribute von „doc“, schema.ts) und ändert sich
// über Einzelschritte (setDocAttribute), also auch beim gemeinsamen Bearbeiten. Ohne Angabe (null) gilt A4 hoch mit 2,5 cm Rand, wie vor dieser Funktion.
import type { Node } from 'prosemirror-model'

// [feature:docpage]
export type Paper = 'a4' | 'a5' | 'letter'
/** m: Ränder in Millimetern, oben, rechts, unten, links */
export interface PageSetup { size: Paper; land: boolean; m: [number, number, number, number] }
/** Papiergrößen in Millimetern (Breite, Höhe, hochkant) */
export const PAPER: Record<Paper, [number, number]> = {
  a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4] }
export const PAPER_NAMES: Paper[] = ['a4', 'a5', 'letter']
export const MM = 96 / 25.4
export const MARGIN = { min: 0, max: 80, normal: 25 }
/** Wenigstens so viel bleibt vom Papier für den Text (Millimeter) */
const MIN_TEXT = 40
export const defaultMargins = (): PageSetup['m'] => [25, 25, 25, 25]

export function okPage(v: unknown): boolean {
  if (v === null) return true
  const p = v as Partial<PageSetup> | undefined
  if (!p || typeof p !== 'object' || !PAPER_NAMES.includes(p.size as Paper) || typeof p.land !== 'boolean' || !Array.isArray(p.m) || p.m.length !== 4) return false
  if (!p.m.every(x => typeof x === 'number' && x >= MARGIN.min && x <= MARGIN.max)) return false
  const g = sizeMm(p as PageSetup)
  return g.w - p.m[1] - p.m[3] >= MIN_TEXT && g.h - p.m[0] - p.m[2] >= MIN_TEXT
}
/** Papier in Millimetern, wie ausgerichtet */
export const sizeMm = (p: PageSetup) => { const [w, h] = PAPER[p.size]; return p.land ? { w: h, h: w } : { w, h } }
export const samePage = (a: PageSetup | null, b: PageSetup | null) => JSON.stringify(a) === JSON.stringify(b)
/** Die Einstellung, die dem Standard entspricht, wird nie gespeichert */
export const tidyPage = (p: PageSetup | null): PageSetup | null => p && p.size === 'a4' && !p.land && p.m.every(x => x === MARGIN.normal) ? null : p
// [/feature:docpage]

// [feature:dochead]
/** Text links, in der Mitte und rechts. In den Texten steht {page} für die Seitenzahl und {pages} für die Zahl der Seiten. */
export interface Band { l: string; c: string; r: string }
export const MAX_BAND = 200
export const okBand = (v: unknown) => v === null || !!v && typeof v === 'object' && (['l', 'c', 'r'] as const).every(k => typeof (v as Band)[k] === 'string' && (v as Band)[k].length <= MAX_BAND)
export const emptyBand = (b: Band | null) => !b || !(b.l || b.c || b.r)
export const tidyBand = (b: Band | null): Band | null => emptyBand(b) ? null : b
/** Text einer Zeile für Seite n von total */
export const bandText = (s: string, n: number, total: number) => s.replace(/\{pages\}/g, String(total)).replace(/\{page\}/g, String(n))
// [/feature:dochead]

/** Maße des Blatts in Pixeln (96 dpi): w, h Papier, Ränder, text: Größe des Textbereichs */
export interface Geo { w: number; h: number; top: number; right: number; bottom: number; left: number; textW: number; textH: number }
const A4: Geo = { w: 794, h: 1123, top: 94, right: 94, bottom: 94, left: 94, textW: 606, textH: 935 }
// [feature:docpage]
export function geometry(page: PageSetup | null | undefined): Geo {
  if (!page) return A4
  const s = sizeMm(page), px = (mm: number) => Math.round(mm * MM), w = px(s.w), h = px(s.h), [top, right, bottom, left] = page.m.map(px)
  return { w, h, top, right, bottom, left, textW: w - left - right, textH: h - top - bottom }
}
// [feature:docpage:else]
// export const geometry = (_page?: null): Geo => A4
// [/feature:docpage]
/** Welche Funktionen gelten; der Editor setzt es nach den Schaltern des Servers (featureOn). Ausgeschaltet verhält sich das Dokument wie früher: A4 hoch, keine Zeilen. */
export const active = { page: true, head: true }
/** Angaben des Dokuments; ältere Dokumente und ausgeschaltete Funktionen haben keine */
// [feature:docpage]
export const pageOf = (doc: Node): PageSetup | null => active.page ? doc.attrs.page ?? null : null
// [feature:docpage:else]
// export const pageOf = (_doc: Node): null => null
// [/feature:docpage]
// [feature:dochead]
export const headOf = (doc: Node): Band | null => active.head ? doc.attrs.head ?? null : null
export const footOf = (doc: Node): Band | null => active.head ? doc.attrs.foot ?? null : null
// [feature:dochead:else]
// export const headOf = (_doc: Node): null => null
// export const footOf = (_doc: Node): null => null
// [/feature:dochead]

// [feature:docpage]
/** CSS für den Druck: Papier, Ränder und, wenn vorhanden, Kopf- und Fußzeile in den Randfeldern der Seite (Seitenzahlen zählt der Browser) */
export function printPage(doc: Node): string {
  const page = pageOf(doc), s = page ? sizeMm(page) : { w: 210, h: 297 }, m = page?.m ?? defaultMargins()
  const content = (text: string) => {
    const parts = text.split(/(\{pages\}|\{page\})/).filter(Boolean).map(x => x === '{page}' ? 'counter(page)' : x === '{pages}' ? 'counter(pages)' : `"${x.replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ')}"`)
    return parts.length ? parts.join(' ') : '""'
  }
  const box = (name: string, text: string) => text ? `@${name}{content:${content(text)};font:10pt Arial,sans-serif;color:#605e5c}` : ''
  const head = headOf(doc), foot = footOf(doc)
  return `@page{size:${s.w}mm ${s.h}mm;margin:${m.map(x => x + 'mm').join(' ')};${head ? box('top-left', head.l) + box('top-center', head.c) + box('top-right', head.r) : ''}${foot ? box('bottom-left', foot.l) + box('bottom-center', foot.c) + box('bottom-right', foot.r) : ''}}`
}
// [feature:docpage:else]
// export const printPage = (_doc: Node): string => '@page{size:A4;margin:25mm}'
// [/feature:docpage]
