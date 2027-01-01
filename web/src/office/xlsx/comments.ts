// Kommentare und Notizen aus Excel und zurück. Excel kennt zwei Formen: Notizen (comments*.xml mit ihrem Kästchen in einer VML-Zeichnung) und
// Kommentare mit Antworten (threadedComments, Namen in persons). Zu jedem Kommentar gehört zusätzlich eine Notiz für ältere Programme.
import { type Comment, newCommentId, type Remark, repliesOf } from '../comments.ts'
import { keyOf, parseKey } from '../formula.ts'
import { MAX_COLS, MAX_ROWS, type Sheet } from '../table.ts'
import type { Notes } from './notes.ts'
import { attr, esc, escAttr, flag, scan, unescapeX } from './xml.ts'
import { type Rich, runReader, runsXml, settleRuns, usable } from './keep.ts' // [feature:xlsxkeep]
import { runsFit } from '../runs.ts' // [feature:xlsxkeep]

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', THREADS = 'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments'
const cellOf = (ref: string | undefined) => { try { const p = parseKey((ref ?? '').replace(/:.*$/, '').toUpperCase()); return p.row < MAX_ROWS && p.col < MAX_COLS ? keyOf(p.row, p.col) : null } catch { return null } }

// ---------------- Lesen ----------------

export function readPersons(xml: string): Map<string, string> {
  const out = new Map<string, string>()
  scan(xml, { open(n, a) { if (n === 'person') out.set((attr(a, 'id') ?? '').toUpperCase(), attr(a, 'displayName') ?? '') } })
  return out
}
/** Notizen. Der Text eines Kommentars steht hier nur als Ersatz; er kommt aus threadedComments (readThreads). */
// [feature:xlsxkeep]
export function readNotes(xml: string, sheet: string, notes: Notes, theme?: string[]): Record<string, Comment> {
// [feature:xlsxkeep:else]
// export function readNotes(xml: string, sheet: string, notes: Notes): Record<string, Comment> {
// [/feature:xlsxkeep]
  const out: Record<string, Comment> = {}, authors: string[] = []
  // [feature:xlsxkeep]
  let rich: Rich | null = null
  const rr = runReader((_, r) => { if (r && theme) settleRuns(r, theme); rich = r }, 'text')
  // [/feature:xlsxkeep]
  let ref: string | undefined, by = '', text = '', inT = false, skip = 0, inAuthor = false, bold = false, fancy = false, run = ''
  scan(xml, {
    open(n, a) {
      rr.open(n, a) // [feature:xlsxkeep]
      if (n === 'comment') rich = null // [feature:xlsxkeep]
      if (n === 'author') { inAuthor = true; authors.push('') }
      else if (n === 'comment') { ref = attr(a, 'ref'); by = authors[Number(attr(a, 'authorId') ?? -1)] ?? ''; text = ''; fancy = false }
      else if (n === 'r') { bold = false; run = '' } else if (n === 'rPh') skip++
      else if (n === 'b' || n === 'i' || n === 'u' || n === 'strike') bold = true
      else if (n === 't') inT = !skip
    },
// [feature:xlsxkeep]
    text(s) { rr.text(s); if (inAuthor) authors[authors.length - 1] += s; else if (inT) { text += s; run += s } },
// [feature:xlsxkeep:else]
//     text(s) { if (inAuthor) authors[authors.length - 1] += s; else if (inT) { text += s; run += s } },
// [/feature:xlsxkeep]
    close(n) {
      rr.close(n) // [feature:xlsxkeep]
      if (n === 'author') inAuthor = false; else if (n === 't') inT = false; else if (n === 'rPh') skip--
      // Excel setzt den Namen des Verfassers fett an den Anfang
      else if (n === 'r') { if (bold && run.trim() && run.trim() !== `${unescapeX(by)}:`) fancy = true }
      else if (n === 'comment') {
        const key = cellOf(ref), name = unescapeX(by).slice(0, 200)
        if (!key) { notes.add('outside', `${sheet}!${ref ?? ''}`); return }
// [feature:xlsxkeep]
        if ((rich as Rich | null)?.lossy || (fancy && !rich)) notes.add('commentStyle', `${sheet}!${key}`)
// [feature:xlsxkeep:else]
//         if (fancy) notes.add('commentStyle', `${sheet}!${key}`)
// [/feature:xlsxkeep]
// [feature:xlsxkeep]
        const keep = rich as Rich | null, rt = keep && usable(keep) && !/^tc=\{/i.test(name) && runsFit(keep.runs, unescapeX(text).slice(0, 32767)) ? keep.runs : undefined
        out[key] = { id: newCommentId(), t: unescapeX(text).slice(0, 32767), ...(name && !/^tc=\{/i.test(name) ? { by: name } : {}), note: true, ...(rt ? { rt } : {}) }
// [feature:xlsxkeep:else]
//         out[key] = { id: newCommentId(), t: unescapeX(text).slice(0, 32767), ...(name && !/^tc=\{/i.test(name) ? { by: name } : {}), note: true }
// [/feature:xlsxkeep]
      }
    },
  })
  return out
}
const idOf = (guid: string) => /^\{[0-9a-f-]{36}\}$/i.test(guid) ? 'k' + guid.replace(/[{}-]/g, '').toLowerCase() : newCommentId()
const time = (s: string | undefined): string | undefined => { const d = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(s ?? '') ? s! : `${s}Z`); return s && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined }
export function readThreads(xml: string, persons: Map<string, string>, sheet: string, notes: Notes): Record<string, Comment> {
  const out: Record<string, Comment> = {}, byId = new Map<string, Comment>(), replies: [string, string, Remark][] = []
  let a = '', text = '', inT = false
  scan(xml, {
    open(n, x) { if (n === 'threadedComment') { a = x; text = '' } else if (n === 'text') inT = true },
    text(s) { if (inT) text += s },
    close(n) {
      if (n === 'text') inT = false
      if (n !== 'threadedComment') return
      const id = attr(a, 'id') ?? '', parent = attr(a, 'parentId'), by = persons.get((attr(a, 'personId') ?? '').toUpperCase())?.slice(0, 200), at = time(attr(a, 'dT')), x: Remark = { t: text.slice(0, 32767), ...(by ? { by } : {}), ...(at ? { at } : {}) }
      if (parent) { replies.push([parent.toUpperCase(), idOf(id), x]); return }
      const key = cellOf(attr(a, 'ref'))
      if (!key) { notes.add('outside', `${sheet}!${attr(a, 'ref') ?? ''}`); return }
      const c: Comment = { id: idOf(id), ...x, ...(flag(a, 'done') ? { done: true as const } : {}) }
      byId.set(id.toUpperCase(), c); out[key] = c
    },
  })
  for (const [to, id, x] of replies) { const c = byId.get(to); if (c) (c.r ??= {})[id] = x }
  return out
}

// ---------------- Schreiben ----------------

const guid = (id: string) => { const h = /^k[0-9a-f]{32}$/.test(id) ? id.slice(1) : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); return `{${[h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-').toUpperCase()}}` }
/** Namen aller Verfasser der Mappe */
export class Persons {
  private readonly ids = new Map<string, string>()
  of(name: string | undefined): string { const n = name ?? '?'; let id = this.ids.get(n); if (!id) this.ids.set(n, id = guid('')); return id }
  xml(): string | null { return this.ids.size ? `${HEAD}<personList xmlns="${THREADS}" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${[...this.ids].map(([n, id]) => `<person displayName="${escAttr(n)}" id="${id}" userId="${escAttr(n)}" providerId="None"/>`).join('')}</personList>` : null }
}
const CLASSIC = '[Threaded comment]\n\nYour version of Excel allows you to read this threaded comment; however, any edits to it will get removed if the file is opened in a newer version of Excel. Learn more: https://go.microsoft.com/fwlink/?linkid=870924\n\nComment:\n    '
export interface CommentXml { notes: string; threads: string | null; vml: string }
export function writeComments(s: Sheet, persons: Persons, sheetNo: number): CommentXml | null {
  const list = Object.entries(s.comments ?? {}).map(([key, c]) => ({ key, ...parseKey(key), c })).sort((a, b) => a.row - b.row || a.col - b.col)
  if (!list.length) return null
  const authors = new Map<string, number>(), author = (n: string) => { let i = authors.get(n); if (i === undefined) authors.set(n, i = authors.size); return i }, out: string[] = [], threads: string[] = [], boxes: string[] = []
  for (const { key, row, col, c } of list) {
    const plain = !!c.note && !c.r && !c.done, id = guid(c.id), replies = repliesOf(c)
    let text = c.t
    if (!plain) {
      text = CLASSIC + c.t + replies.map(([, r]) => `\nReply:\n    ${r.t}`).join('')
      const one = (i: string, r: Remark, more: string) => `<threadedComment ref="${key}"${r.at ? ` dT="${new Date(r.at).toISOString().slice(0, 22)}"` : ''} personId="${persons.of(r.by)}" id="${i}"${more}><text xml:space="preserve">${esc(r.t)}</text></threadedComment>`
      threads.push(one(id, c, c.done ? ' done="1"' : ''), ...replies.map(([i, r]) => one(guid(i), r, ` parentId="${id}"`)))
    }
// [feature:xlsxkeep]
    out.push(`<comment ref="${key}" authorId="${author(plain ? c.by ?? '' : `tc=${id}`)}" shapeId="0" xr:uid="${id}"><text>${plain && runsFit(c.rt, c.t) ? runsXml(c.rt) : `<t xml:space="preserve">${esc(text.slice(0, 32767))}</t>`}</text></comment>`)
// [feature:xlsxkeep:else]
//     out.push(`<comment ref="${key}" authorId="${author(plain ? c.by ?? '' : `tc=${id}`)}" shapeId="0" xr:uid="${id}"><text><t xml:space="preserve">${esc(text.slice(0, 32767))}</t></text></comment>`)
// [/feature:xlsxkeep]
    // Kästchen rechts neben der Zelle: Spalte, Abstand, Zeile, Abstand für links oben und rechts unten
    boxes.push(`<v:shape id="_x0000_s${sheetNo * 1024 + boxes.length + 1}" type="#_x0000_t202" style="position:absolute;margin-left:60pt;margin-top:2pt;width:150pt;height:75pt;z-index:${boxes.length + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>`
      + `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${[col + 1, 15, Math.max(0, row - 1), 10, col + 3, 60, Math.max(0, row - 1) + 5, 4].join(', ')}</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${row}</x:Row><x:Column>${col}</x:Column></x:ClientData></v:shape>`)
  }
  return {
    notes: `${HEAD}<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="xr" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision"><authors>${[...authors.keys()].map(n => `<author>${esc(n)}</author>`).join('')}</authors><commentList>${out.join('')}</commentList></comments>`,
    threads: threads.length ? `${HEAD}<ThreadedComments xmlns="${THREADS}" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${threads.join('')}</ThreadedComments>` : null,
    vml: `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${sheetNo}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${boxes.join('')}</xml>`,
  }
}
