// Kommentare in Tabellen: je Zelle höchstens einer, mit Antworten und „erledigt“. Excel-Notizen sind Kommentare mit note, damit sie beim Export Notizen bleiben.
// Gespeichert je Blatt unter der Adresse der Zelle: Wer Zellen weglässt oder verschiebt, erfasst ihre Kommentare auf demselben Weg.
import { keyOf, parseKey } from './formula.ts'
import type { Box } from './grid.ts'
import type { Op, Sheet, Table } from './table.ts'
import { isRuns, type Run } from './runs.ts' // [feature:xlsxkeep]

/** by: Anzeigename, at: ISO-Zeitpunkt; fehlt beides, gibt es die Excel-Datei nicht her */
export interface Remark { t: string; by?: string; at?: string }
// [feature:xlsxkeep]
export interface Comment extends Remark { id: string; /** Antworten, Reihenfolge nach Zeitpunkt */ r?: Record<string, Remark>; done?: true; note?: true; /** Textläufe mit eigener Formatierung aus Excel; gelten nur, solange sie zusammen den Text ergeben */ rt?: Run[] }
// [feature:xlsxkeep:else]
// export interface Comment extends Remark { id: string; /** Antworten, Reihenfolge nach Zeitpunkt */ r?: Record<string, Remark>; done?: true; note?: true }
// [/feature:xlsxkeep]
/** Nur das Geänderte; null entfernt eine Angabe oder Antwort */
export type CommentPart = { [K in Exclude<keyof Comment, 'r'>]?: Comment[K] | null } & { r?: Record<string, Remark | null> }
export const MAX_COMMENT = 8000, MAX_REPLIES = 500

const ID = /^[a-z0-9]{4,40}$/
/** k und 32 Ziffern: Daraus wird in Excel dieselbe Kennung (xlsx/comments.ts) */
export const newCommentId = () => 'k' + [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')
const isTime = (v: unknown) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))
const CHECK: Record<string, (v: unknown) => boolean> = { id: v => typeof v === 'string' && ID.test(v), t: v => typeof v === 'string' && v.length <= 32767, by: v => typeof v === 'string' && v.length <= 200, at: isTime, done: v => v === true, note: v => v === true }
// [feature:xlsxkeep]
CHECK.rt = isRuns
// [/feature:xlsxkeep]
const readRemark = (x: unknown): Remark | undefined => {
  const o = x as Record<string, unknown> | null
  return typeof o === 'object' && o && CHECK.t(o.t) ? { t: o.t as string, ...(CHECK.by(o.by) ? { by: o.by as string } : {}), ...(CHECK.at(o.at) ? { at: o.at as string } : {}) } : undefined
}
/** Nur bekannte, gültige Angaben; undefined: nichts davon gilt */
export function readCommentPart(x: unknown): CommentPart | null | undefined {
  if (x === null) return null
  if (typeof x !== 'object') return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(x as object)) if (Object.hasOwn(CHECK, k) && (CHECK[k](v) || v === null && k !== 'id' && k !== 't')) out[k] = v
  const r = (x as { r?: unknown }).r
  if (typeof r === 'object' && r) {
    const l = Object.entries(r).flatMap(([id, v]) => { const y = !ID.test(id) ? undefined : v === null ? null : readRemark(v); return y === undefined ? [] : [[id, y]] })
    if (l.length) out.r = Object.fromEntries(l)
  }
  return Object.keys(out).length ? out as CommentPart : undefined
}
export function readComment(x: unknown): Comment | undefined {
  const p = readCommentPart(x)
  return p && p.id && typeof p.t === 'string' ? applied(undefined, p) : undefined
}

/** Änderung übernehmen. Teilangaben ohne Kommentar dazu (inzwischen gelöscht) bewirken nichts. Legen zwei gleichzeitig einen an, wird der spätere zur Antwort auf den ersten. */
export function applied(old: Comment | undefined, x: CommentPart | null): Comment | undefined {
  if (!x) return undefined
  if (!old && (!x.id || x.t == null)) return undefined
  if (old && x.id && x.id !== old.id) return x.t == null ? old : joined(old, { [x.id]: { t: x.t, ...(x.by ? { by: x.by } : {}), ...(x.at ? { at: x.at } : {}) }, ...x.r })
  const { r, ...rest } = x, out = Object.fromEntries(Object.entries({ ...old, ...rest }).filter(([, v]) => v != null)) as unknown as Comment
  return r ? joined(out, r) : out
}
function joined(c: Comment, r: Record<string, Remark | null>): Comment {
  const all = Object.fromEntries(Object.entries({ ...c.r, ...r }).filter(([, v]) => v)) as Record<string, Remark>, { r: _, note, ...rest } = c
  // Eine Excel-Notiz kennt keine Antworten: Mit der ersten wird sie zum Kommentar
  return Object.keys(all).length ? { ...rest, r: all } : { ...rest, ...(note ? { note } : {}) }
}
export function applyComments(old: Record<string, Comment> | undefined, c: Record<string, CommentPart | null>): Record<string, Comment> {
  const out = { ...old }
  for (const [k, x] of Object.entries(c)) { const n = applied(out[k], x); if (n) out[k] = n; else delete out[k] }
  return out
}
/** Was aus now wieder old macht; undefined: kein Unterschied */
export function commentBack(old: Comment | undefined, now: Comment | undefined): CommentPart | null | undefined {
  if (!old) return now ? null : undefined
  if (!now) return old
  const out: Record<string, unknown> = {}, r: Record<string, Remark | null> = {}
  for (const k of ['t', 'by', 'at', 'done', 'note'] as const) if (old[k] !== now[k]) out[k] = old[k] ?? null
  for (const id of new Set([...Object.keys(old.r ?? {}), ...Object.keys(now.r ?? {})])) if (JSON.stringify(old.r?.[id]) !== JSON.stringify(now.r?.[id])) r[id] = old.r?.[id] ?? null
  if (Object.keys(r).length) out.r = r
  return Object.keys(out).length ? out as CommentPart : undefined
}
/** Schritte, die die Kommentare now wieder zu old machen. Steht an einer Stelle ein anderer, muss er zuerst weg. */
export function commentDiff(s: string, old: Sheet['comments'], now: Sheet['comments']): Op[] {
  const gone: Record<string, null> = {}, c: Record<string, CommentPart | null> = {}
  for (const k of new Set([...Object.keys(old ?? {}), ...Object.keys(now ?? {})])) {
    const a = old?.[k], b = now?.[k]
    if (a && b && a.id !== b.id) { gone[k] = null; c[k] = a; continue }
    const x = a === b ? undefined : commentBack(a, b)
    if (x !== undefined) c[k] = x
  }
  return [gone, c].flatMap(x => Object.keys(x).length ? [{ t: 'comment', s, c: x } as Op] : [])
}
/** Rückgängig lässt stehen, was ein anderer inzwischen an demselben Kommentar geändert hat. */
export function yieldComment(x: CommentPart | null, theirs: CommentPart | null): CommentPart | null | undefined {
  if (!x || !theirs || x.id) return undefined
  const { r, ...rest } = x, left = Object.entries(rest).filter(([k]) => !(k in theirs)), replies = Object.entries(r ?? {}).filter(([id]) => !(id in (theirs.r ?? {})))
  return left.length || replies.length ? { ...Object.fromEntries(left), ...(replies.length ? { r: Object.fromEntries(replies) } : {}) } : undefined
}

/** Ausgeschnittene Zellen nehmen ihre Kommentare mit; am Ziel ersetzen sie die vorhandenen. */
export function moveComments(from: Sheet, box: Box, into: Sheet, to: Box): Op[] {
  const inside = (b: Box, k: string) => { const p = parseKey(k); return p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 }
  const go = Object.keys(from.comments ?? {}).filter(k => inside(box, k)), over = Object.keys(into.comments ?? {}).filter(k => inside(to, k) && !(from.id === into.id && inside(box, k)))
  const off = (l: string[]) => Object.fromEntries(l.map(k => [k, null])), out: Op[] = []
  if (from.id === into.id) { if (go.length + over.length) out.push({ t: 'comment', s: from.id, c: off([...go, ...over]) }) }
  else { if (go.length) out.push({ t: 'comment', s: from.id, c: off(go) }); if (over.length) out.push({ t: 'comment', s: into.id, c: off(over) }) }
  if (go.length) out.push({ t: 'comment', s: into.id, c: Object.fromEntries(go.map(k => { const p = parseKey(k); return [keyOf(p.row - box.r1 + to.r1, p.col - box.c1 + to.c1), from.comments![k]] })) })
  return out
}
export const repliesOf = (c: Comment): [string, Remark][] => Object.entries(c.r ?? {}).sort(([i, a], [j, b]) => (a.at ?? '') < (b.at ?? '') ? -1 : (a.at ?? '') > (b.at ?? '') ? 1 : i < j ? -1 : 1)

/** Text ohne die Zeile „Name:“, die Excel einer Notiz voranstellt. Gespeichert bleibt sie, damit die Datei beim Export gleich bleibt. */
export const headOf = (r: Remark) => { const h = r.by ? r.by + ':' : ''; return h && r.t.startsWith(h) ? /^[ \t]*\r?\n?/.exec(r.t.slice(h.length))![0].length + h.length : 0 }
export const bodyOf = (r: Remark, note?: boolean) => note ? r.t.slice(headOf(r)) : r.t

export interface Place { s: string; sheet: string; key: string; row: number; col: number; c: Comment }
/** Alle Kommentare in der Reihenfolge der Blätter und Zeilen */
export const allComments = (t: Table): Place[] => t.sheets.flatMap(s => Object.entries(s.comments ?? {}).map(([key, c]) => ({ s: s.id, sheet: s.name, key, ...parseKey(key), c })).sort((a, b) => a.row - b.row || a.col - b.col))
