// Was ein kopierter Bereich neben seinen Zellen mitnimmt: Links und Kommentare. In der rechnenden Tabelle eines Dokuments gibt es beides nicht, darum
// stehen die Links in einer eigenen Angabe neben ihr. Beim Lesen ist das fremde Eingabe: Adressen gelten nur nach readUrl. Kommentare stehen nie im HTML
// (clipShare.ts); auch was ein anderer Tab schickt, gilt nur nach readComment.
import { type Comment, MAX_REPLIES, newCommentId, readComment } from './comments.ts'
import { type Box, keyOf, parseKey } from './formula.ts'
import type { Clip } from './grid.ts'
import { type Op, readUrl, type Sheet, type Table } from './table.ts'

const MAX_EXTRA = 20_000_000
type Extra = Pick<Clip, 'comments'> & { links: Record<string, string> }
/** Internetadresse, Mail oder Telefon; sonst meint der Link eine Stelle in seiner Tabelle */
export const isOutside = (u: string) => /^(?:https?:|mailto:|tel:)/i.test(u)

/** Links und Kommentare eines Bereichs, ab seiner Ecke gezählt. rows: die Zeilen, aus denen er besteht */
export function extraOf(s: Sheet, box: Box, rows: number[]): Extra {
  const at = new Map(rows.map((r, i) => [r, i])), links: Record<string, string> = {}, comments: Record<string, Comment> = {}
  const to = (k: string) => { const p = parseKey(k), r = at.get(p.row); return r === undefined || p.col < box.c1 || p.col > box.c2 ? null : keyOf(r, p.col - box.c1) }
  for (const [k, c] of Object.entries(s.cells)) if (c.u) { const x = to(k), u = readUrl(c.u); if (x && u) links[x] = u }
  for (const [k, c] of Object.entries(s.comments ?? {})) { const x = to(k); if (x) comments[x] = c }
  return { links, ...(Object.keys(comments).length ? { comments } : {}) }
}
/** Nur die Links: Das HTML bekommt jedes Programm zu sehen, in das eingefügt wird */
export const writeExtra = ({ links }: Pick<Extra, 'links'>): string | null => Object.keys(links).length ? JSON.stringify({ links }) : null
/** Stelle in einem Bereich mit h Zeilen und w Spalten */
const isIn = (k: string, h: number, w: number) => { if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(k)) return false; const p = parseKey(k); return p.row < h && p.col < w }
/** Gelesene Angaben in den kopierten Bereich setzen */
export function withExtra(clip: Clip, text: string | undefined): Clip {
  if (!text || text.length > MAX_EXTRA) return clip
  let x: { links?: unknown }
  try { x = JSON.parse(text) ?? {} } catch { return clip }
  const cells = clip.cells.map(r => [...r])
  if (typeof x.links === 'object' && x.links) for (const [k, v] of Object.entries(x.links)) if (isIn(k, cells.length, cells[0].length)) { const p = parseKey(k), c = cells[p.row][p.col], u = readUrl(v); if (u && c && !c.l) cells[p.row][p.col] = { ...c, u } }
  return { ...clip, cells }
}
/** Kommentare aus einem anderen Tab in den kopierten Bereich setzen */
export function withComments(clip: Clip, x: unknown): Clip {
  const comments: Record<string, Comment> = {}
  if (typeof x === 'object' && x) for (const [k, v] of Object.entries(x)) { const c = isIn(k, clip.cells.length, clip.cells[0].length) && readComment(v); if (c) comments[k] = c }
  return Object.keys(comments).length ? { ...clip, comments } : clip
}
/** Zeichen, die alle eingefügten Kommentare zusammen haben dürfen */
export const MAX_TALK = 6_000_000

/** Passen die Kommentare des Kopierten nach box? Ein kleiner Bereich wiederholt sich dort, jeder Kommentar mit ihm */
export function commentsFit(clip: Clip, box: Box): boolean {
  const h = clip.cells.length, w = clip.cells[0].length
  let sum = 0
  for (const [k, x] of Object.entries(clip.comments ?? {})) {
    if (Object.keys(x.r ?? {}).length > MAX_REPLIES) return false
    const p = parseKey(k), n = Math.max(0, Math.ceil((box.r2 - box.r1 + 1 - p.row) / h)) * Math.max(0, Math.ceil((box.c2 - box.c1 + 1 - p.col) / w))
    if ((sum += n * JSON.stringify(x).length) > MAX_TALK) return false
  }
  return true
}
/** Ein Link auf ein Blatt, das es in dieser Tabelle nicht gibt, führt nirgends hin: Der Text bleibt, der Link nicht */
export function ownLinks(clip: Clip, t: Table): Clip {
  const names = new Set(t.sheets.map(s => s.name.toLowerCase())), sheetOf = (u: string) => u.slice(0, u.lastIndexOf('!')).replace(/^'([\s\S]*)'$/, '$1').replace(/''/g, "'").toLowerCase()
  const dead = (u: string | undefined) => !!u && !isOutside(u) && !names.has(sheetOf(u))
  return clip.cells.some(r => r.some(c => dead(c?.u))) ? { ...clip, cells: clip.cells.map(r => r.map(c => { if (!c || !dead(c.u)) return c; const { u: _, ...rest } = c; return rest })) } : clip
}
/** Kopierte Zellen bringen ihre Kommentare mit; am Ziel ersetzen sie wie der Inhalt, was dort stand. Jede Kopie ist ein eigener Kommentar. Ist es zu viel (commentsFit), kommt keiner mit */
export function commentOps(clip: Clip, into: Sheet, box: Box): Op[] {
  if (!commentsFit(clip, box)) return []
  const h = clip.cells.length, w = clip.cells[0].length, c: Record<string, Comment> = {}
  for (const [k, x] of Object.entries(clip.comments ?? {})) {
    const p = parseKey(k)
    for (let r = box.r1 + p.row; r <= box.r2; r += h) for (let col = box.c1 + p.col; col <= box.c2; col += w) c[keyOf(r, col)] = { ...x, id: newCommentId() }
  }
  const over = Object.keys(c).filter(k => into.comments?.[k])
  return [...(over.length ? [{ t: 'comment', s: into.id, c: Object.fromEntries(over.map(k => [k, null])) } as Op] : []), ...(Object.keys(c).length ? [{ t: 'comment', s: into.id, c } as Op] : [])]
}
