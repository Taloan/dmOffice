// [feature:pdfview]
// PDF-Editor: Ansicht und Navigation. Zoomstufen, Seitenlayout, Lesezeichen (Gliederung) lesen/ändern/schreiben, Anmerkungsliste. Reine Logik ohne Browser.
import { PDFDocument, PDFHexString, PDFName, type PDFRef } from 'pdf-lib'
import { type Annot, boundsOf } from './model.ts'

// ---------------------------------------------------------------- Zoom und Layout
/** 100 % = tatsächliche Größe: 96 Pixel je Zoll bei 72 Punkt je Zoll */
export const ACTUAL = 96 / 72
export const PERCENTS = [25, 50, 75, 100, 125, 150, 200, 300, 400, 800]
export type Layout = 'cont' | 'single' | 'double'
export const pctOf = (scale: number) => Math.round(scale / ACTUAL * 100)
export const scaleOf = (pct: number) => pct / 100 * ACTUAL
export const clampScale = (s: number) => Math.max(0.1, Math.min(10, s))
/** Maßstab, der eine Seite ganz in den Anzeigebereich bringt */
export const fitPage = (areaW: number, areaH: number, pageW: number, pageH: number) => clampScale(Math.min((areaW - 28) / pageW, (areaH - 24) / pageH))

/** Nummern (ab 0) der Seiten, die im Layout gezeigt werden: fortlaufend alle, Einzelseite eine, Doppelseite ein Paar (0+1, 2+3 …) */
export function shownPages(layout: Layout, cur: number, count: number): number[] {
  if (layout === 'cont') return Array.from({ length: count }, (_, i) => i)
  if (layout === 'single') return count ? [Math.max(0, Math.min(count - 1, cur))] : []
  const a = Math.max(0, Math.min(count - 1, cur)) - (Math.max(0, Math.min(count - 1, cur)) % 2)
  return [a, a + 1].filter(i => i < count)
}
/** Nächste Seitennummer bei Schritt dir (−1/+1; in der Doppelseite um ein Paar), begrenzt auf die vorhandenen Seiten */
export function stepPage(cur: number, count: number, dir: number, layout: Layout = 'cont'): number {
  const to = layout === 'double' ? (cur - (cur % 2)) + dir * 2 : cur + dir
  return Math.max(0, Math.min(count - 1, to))
}
/** Eingabe im Feld „Seite“: Zahl ab 1 → Nummer ab 0, sonst null */
export function parsePageNo(text: string, count: number): number | null {
  const n = Number(text.trim())
  return Number.isInteger(n) && n >= 1 && n <= count ? n - 1 : null
}
/** Drehung der Ansicht (nur Anzeige), 0/90/180/270 */
export const turnView = (rot: number, by: number) => (((rot + by) % 360) + 360) % 360

// ---------------------------------------------------------------- Lesezeichen
/** Eintrag der Gliederung. page = Kennung der Seite im Editor (PageRef.id), null bei Einträgen ohne Ziel oder mit Adresse */
export interface OutlineNode { id: string; title: string; page: string | null; open: boolean; items: OutlineNode[]; url?: string; y?: number | null }
/** Gliederung wie pdf.js sie liefert: Seite als Nummer ab 0 */
export interface OutlineRaw { title: string; page: number | null; url?: string; y?: number | null; open?: boolean; items: OutlineRaw[] }

let seq = 0
export const newNodeId = () => 'b' + (++seq).toString(36) + Math.random().toString(36).slice(2, 6)
export const makeNode = (title: string, page: string | null): OutlineNode => ({ id: newNodeId(), title, page, open: true, items: [] })

/** Gliederung der Datei in Einträge des Editors; pageId macht aus einer Seitennummer der Datei die Kennung (null: Seite ist nicht mehr da) */
export function fromRaw(raw: OutlineRaw[], pageId: (n: number) => string | null): OutlineNode[] {
  return raw.map(r => ({ id: newNodeId(), title: r.title, page: r.page === null ? null : pageId(r.page), open: r.open ?? true, items: fromRaw(r.items, pageId), url: r.url, y: r.y }))
}
export const flatten = (list: OutlineNode[], onlyOpen = false, depth = 0): { node: OutlineNode; depth: number }[] =>
  list.flatMap(n => [{ node: n, depth }, ...(!onlyOpen || n.open ? flatten(n.items, onlyOpen, depth + 1) : [])])
export const countAll = (list: OutlineNode[]): number => list.reduce((s, n) => s + 1 + countAll(n.items), 0)
const map = (list: OutlineNode[], f: (n: OutlineNode) => OutlineNode | null): OutlineNode[] =>
  list.flatMap(n => { const m = f(n); return m ? [{ ...m, items: map(m.items, f) }] : [] })

export const renameNode = (list: OutlineNode[], id: string, title: string) => map(list, n => n.id === id ? { ...n, title } : n)
export const toggleNode = (list: OutlineNode[], id: string) => map(list, n => n.id === id ? { ...n, open: !n.open } : n)
/** Löscht den Eintrag samt Untereinträgen */
export const removeNode = (list: OutlineNode[], id: string) => map(list, n => n.id === id ? null : n)
/** Neuer Eintrag nach dem Eintrag after (auf derselben Ebene), sonst am Ende der obersten Ebene */
export function addNode(list: OutlineNode[], node: OutlineNode, after?: string | null): OutlineNode[] {
  if (!after) return [...list, node]
  let done = false
  const go = (l: OutlineNode[]): OutlineNode[] => l.flatMap(n => {
    if (n.id === after) { done = true; return [n, node] }
    return [{ ...n, items: go(n.items) }]
  })
  const out = go(list)
  return done ? out : [...list, node]
}
const find = (list: OutlineNode[], id: string): OutlineNode | null => { for (const n of list) { const h = n.id === id ? n : find(n.items, id); if (h) return h } return null }
export const findNode = find
/** Liegt id unterhalb von root (oder ist es selbst)? */
export const within = (root: OutlineNode, id: string): boolean => root.id === id || root.items.some(c => within(c, id))

/** Verschiebt den Eintrag vor/nach/in einen anderen; nicht in sich selbst oder einen eigenen Untereintrag */
export function moveNode(list: OutlineNode[], id: string, target: string, where: 'before' | 'after' | 'inside'): OutlineNode[] {
  const node = find(list, id)
  if (!node || id === target || within(node, target)) return list
  const rest = removeNode(list, id)
  const put = (l: OutlineNode[]): OutlineNode[] => l.flatMap(n => {
    if (n.id === target) return where === 'before' ? [node, n] : where === 'after' ? [n, node] : [{ ...n, open: true, items: [...n.items, node] }]
    return [{ ...n, items: put(n.items) }]
  })
  return put(rest)
}
/** Ziele auf gelöschte Seiten entfallen; die Einträge bleiben stehen */
export const dropMissing = (list: OutlineNode[], valid: Set<string>) => map(list, n => n.page && !valid.has(n.page) ? { ...n, page: null } : n)

const visibleBelow = (n: OutlineNode): number => n.items.reduce((s, c) => s + 1 + (c.open ? visibleBelow(c) : 0), 0)
/** Schreibt die Gliederung in die Datei (ersetzt eine vorhandene). refs: Kennung der Seite → Objekt der Seite in der Datei */
export function writeOutline(doc: PDFDocument, nodes: OutlineNode[], refs: Map<string, PDFRef>) {
  const ctx = doc.context, cat = doc.catalog
  if (!nodes.length) { cat.delete(PDFName.of('Outlines')); return }
  const root = ctx.nextRef()
  const make = (list: OutlineNode[], parent: PDFRef): { first: PDFRef; last: PDFRef } | null => {
    if (!list.length) return null
    const list2 = list.map(n => ({ n, ref: ctx.nextRef() }))
    list2.forEach(({ n, ref }, i) => {
      const d: Record<string, unknown> = { Title: PDFHexString.fromText(n.title || ' '), Parent: parent }
      if (i > 0) d.Prev = list2[i - 1].ref
      if (i < list2.length - 1) d.Next = list2[i + 1].ref
      const kids = make(n.items, ref)
      if (kids) { d.First = kids.first; d.Last = kids.last; d.Count = n.open ? visibleBelow(n) : -countAll(n.items) }
      const page = n.page ? refs.get(n.page) : undefined
      if (page) d.Dest = [page, 'XYZ', null, n.y ?? null, null]
      else if (n.url) d.A = { S: 'URI', URI: n.url }
      ctx.assign(ref, ctx.obj(d as never))
    })
    return { first: list2[0].ref, last: list2[list2.length - 1].ref }
  }
  const kids = make(nodes, root)!
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: kids.first, Last: kids.last, Count: visibleBelow({ id: '', title: '', page: null, open: true, items: nodes }) } as never))
  cat.set(PDFName.of('Outlines'), root)
}

// ---------------------------------------------------------------- Anmerkungsliste
/** Eine Anmerkung der Datei, wie engine.ts sie liest */
export interface FileAnnot { id: string; page: number; subtype: string; y: number; contents?: string; author?: string; date?: string; file?: { name: string } }
export interface AnnotRow { key: string; src: 'mine' | 'file'; id: string; pageIdx: number; pageId: string; label: string; author: string; time: number | null; text: string; y: number }

const SUBTYPES: Record<string, string> = {
  Highlight: 'Hervorheben', Underline: 'Unterstreichen', Squiggly: 'Unterstreichen', StrikeOut: 'Durchstreichen', Text: 'Notiz', Ink: 'Zeichnung', FreeText: 'Textfeld',
  Line: 'Linie', PolyLine: 'Linie', Square: 'Rechteck', Circle: 'Ellipse', Polygon: 'Polygon', Stamp: 'Stempel', FileAttachment: 'Dateianhang',
}
/** Deutsche Art einer Anmerkung der Datei (Schlüssel für t()) */
export const subtypeLabel = (s: string) => SUBTYPES[s] ?? 'Anmerkung'
const MINE: Record<string, string> = {
  highlight: 'Hervorheben', underline: 'Unterstreichen', strike: 'Durchstreichen', note: 'Notiz', ink: 'Zeichnung', text: 'Textfeld',
  shape: 'Rechteck', stamp: 'Stempel', image: 'Bild',
}
const SHAPE_LABEL: Record<string, string> = { line: 'Linie', arrow: 'Pfeil', rect: 'Rechteck', ellipse: 'Ellipse', polygon: 'Polygon' }
export function mineLabel(a: Annot): string {
  const x = a as { kind: string; shape?: string; role?: string }
  if (x.kind === 'shape') return SHAPE_LABEL[x.shape ?? ''] ?? 'Rechteck'
  if (x.kind === 'image' && x.role === 'sign') return 'Unterschrift'
  return MINE[x.kind] ?? 'Anmerkung'
}
const textOfMine = (a: Annot) => { const x = a as { text?: string; note?: string; label?: string }; return x.text ?? x.note ?? x.label ?? '' }

/** „D:20261221153000+01'00'“ → Millisekunden, sonst null */
export function parsePdfDate(s?: string): number | null {
  const m = s ? /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-])(\d\d)'?(\d\d)?'?)?/.exec(s) : null
  if (!m) return null
  const t = Date.UTC(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  const off = m[8] ? (m[8] === '-' ? -1 : 1) * (+m[9] * 60 + +(m[10] ?? 0)) : 0
  return t - off * 60000
}

/** Alle Anmerkungen (eigene und aus der Datei) nach Seite und Lage von oben nach unten */
export function annotRows(mine: Annot[], pages: { id: string; doc: number; page: number }[], file: FileAnnot[], author: string, hideFileIds: Set<string> = new Set()): AnnotRow[] {
  const idx = new Map(pages.map((p, i) => [p.id, i]))
  const rows: AnnotRow[] = []
  for (const a of mine) {
    const i = idx.get(a.page)
    if (i === undefined) continue
    rows.push({ key: 'm' + a.id, src: 'mine', id: a.id, pageIdx: i, pageId: a.page, label: mineLabel(a), author, time: (a as { at?: number }).at ?? null, text: textOfMine(a), y: boundsOf(a).y + boundsOf(a).h })
  }
  for (const f of file) {
    if (hideFileIds.has(f.id)) continue
    const i = pages.findIndex(p => p.doc === 0 && p.page === f.page)
    if (i < 0) continue
    rows.push({ key: 'f' + f.page + ':' + f.id, src: 'file', id: f.id, pageIdx: i, pageId: pages[i].id, label: subtypeLabel(f.subtype), author: f.author ?? '', time: parsePdfDate(f.date), text: f.contents ?? '', y: f.y })
  }
  return rows.sort((a, b) => a.pageIdx - b.pageIdx || b.y - a.y)
}
// [/feature:pdfview]
