// [feature:doctoc]
// Inhaltsverzeichnis: Block „toc“ mit der Liste der Überschriften (Text, Ebene, Seite). Die Liste entsteht aus den Überschriften des Dokuments
// und ändert sich nur beim Aktualisieren, wie in Word. Ein Eintrag springt zur Überschrift mit demselben Text (n: die wievielte mit diesem Text).
import type { Node } from 'prosemirror-model'
import { Selection, type Command } from 'prosemirror-state'
import { headLabels } from './levels.ts' // [feature:doclevels]

export interface TocEntry { t: string; l: number; /** Seite beim letzten Aktualisieren */ p?: number; /** die wievielte Überschrift mit diesem Text, ab 0 */ n?: number; /** Nummer vor der Überschrift, wie das Blatt sie zeigt */ h?: string }
export const MAX_TOC = 500, MAX_TOC_TEXT = 300, MAX_TOC_NR = 100

export const tocMax = () => 4
export const okLevels = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= tocMax()
export const okEntries = (v: unknown) => Array.isArray(v) && v.length <= MAX_TOC && v.every((e: TocEntry) => !!e && typeof e === 'object' && typeof e.t === 'string' && e.t.length <= MAX_TOC_TEXT
  && Number.isInteger(e.l) && e.l >= 1 && e.l <= tocMax() && (e.p === undefined || Number.isInteger(e.p) && e.p >= 1 && e.p <= 99999) && (e.n === undefined || Number.isInteger(e.n) && e.n >= 0 && e.n <= MAX_TOC)
  && (e.h === undefined || typeof e.h === 'string' && e.h.length > 0 && e.h.length <= MAX_TOC_NR))
/** Eintrag so ablegen, dass gleiche Verzeichnisse gleich aussehen (keine leeren Felder) */
export const entry = (t: string, l: number, p?: number, n?: number, h?: string): TocEntry => ({ t, l, ...(p ? { p } : {}), ...(n ? { n } : {}), ...(h ? { h } : {}) })
/** Eintrag als Text ohne Seite */
export const tocLabel = (e: TocEntry) => e.h ? `${e.h} ${e.t}` : e.t

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_TOC_TEXT)
/** Alle Überschriften des Dokuments in der Reihenfolge, mit Stelle */
export function headings(doc: Node): { pos: number; level: number; text: string }[] {
  const out: { pos: number; level: number; text: string }[] = []
  doc.descendants((n, pos) => { if (n.type.name === 'heading') { out.push({ pos, level: n.attrs.level, text: clean(n.textContent) }); return false } return true })
  return out
}
/** Nummer vor den Überschriften nach ihrer Stelle, wie das Blatt sie zeigt */
function headNrs(doc: Node): Map<number, string> {
  const out = new Map<number, string>(), put = (pos: number, s: string) => { const x = clean(s).slice(0, MAX_TOC_NR); if (x) out.set(pos, x) }
  if (doc.attrs.headnum) for (const h of headLabels(doc)) put(h.pos, h.label) // [feature:doclevels]
  return out
}
/** Einträge aus den Überschriften bis zur Ebene levels; page: Seite einer Stelle, wenn bekannt */
export function tocEntries(doc: Node, levels: number, page?: (pos: number) => number | undefined): TocEntry[] {
  const seen = new Map<string, number>(), out: TocEntry[] = [], nrs = headNrs(doc)
  for (const h of headings(doc)) {
    if (!h.text) continue
    const n = seen.get(h.text) ?? 0
    seen.set(h.text, n + 1)
    if (h.level <= levels && out.length < MAX_TOC) out.push(entry(h.text, h.level, page?.(h.pos), n, nrs.get(h.pos)))
  }
  return out
}
/** Stelle der Überschrift zu einem Eintrag; null, wenn es sie nicht mehr gibt */
export function headingAt(doc: Node, e: TocEntry): number | null {
  const all = headings(doc)
  let hit = all.filter(h => h.text === e.t)
  // Aus einer OpenDocument-Datei kommt die Nummer als Teil des Textes zurück
  if (!hit.length) { const nrs = headNrs(doc); hit = all.filter(h => nrs.has(h.pos) && `${nrs.get(h.pos)} ${h.text}` === e.t) }
  return (hit[e.n ?? 0] ?? hit[0])?.pos ?? null
}
export const tocText = (entries: TocEntry[]) => entries.map(e => e.p ? `${tocLabel(e)}\t${e.p}` : tocLabel(e)).join('\n')

/** Alle Verzeichnisse des Dokuments */
export function tocsOf(doc: Node): { node: Node; pos: number }[] {
  const out: { node: Node; pos: number }[] = []
  doc.descendants((n, pos) => { if (n.type.name === 'toc') out.push({ node: n, pos }); return !n.isAtom })
  return out
}
/** Verzeichnis an der Schreibmarke einfügen, in einem leeren Absatz an dessen Stelle. Dahinter steht immer ein Absatz, in dem es weitergeht: Sonst wäre das Verzeichnis markiert und das nächste Zeichen ersetzte es. */
export const insertToc = (entries: TocEntry[], levels: number): Command => (state, dispatch) => {
  const type = state.schema.nodes.toc, { $from } = state.selection
  if (!type) return false
  if (dispatch) {
    const node = type.create({ levels, entries }), empty = $from.parent.type.name === 'paragraph' && !$from.parent.content.size && $from.depth === 1
    const tr = empty ? state.tr.replaceWith($from.before(), $from.after(), node) : state.tr.insert($from.depth ? $from.after(1) : $from.pos, node)
    const end = (empty ? $from.before() : $from.depth ? $from.after(1) : $from.pos) + node.nodeSize
    if (!tr.doc.resolve(end).nodeAfter) tr.insert(end, state.schema.nodes.paragraph.create())
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(end), 1)).scrollIntoView())
  }
  return true
}
/** Alle Verzeichnisse neu aus den Überschriften aufbauen */
export const updateTocs = (page?: (pos: number) => number | undefined): Command => (state, dispatch) => {
  const list = tocsOf(state.doc)
  if (!list.length) return false
  if (dispatch) {
    let tr = state.tr
    for (const { node, pos } of list) tr = tr.setNodeAttribute(pos, 'entries', tocEntries(state.doc, node.attrs.levels, page))
    dispatch(tr)
  }
  return true
}
// [/feature:doctoc]
