// [feature:doccomments]
// Kommentare im Dokument: Eine Markierung „comment“ (Kennung) liegt auf dem Text, die Beiträge stehen im Dokument unter attrs.comments
// (Kennung → Comment aus ../comments.ts, mit Antworten und „erledigt“). Für Betrachter und öffentliche Kopien entfallen beide (calcTools.ts: publicDoc).
// Geändert wird nur mit CommentStep: ein Schritt je Vorgang, der allein seinen Kommentar anfasst. So bleibt beim gemeinsamen Bearbeiten stehen, was andere zugleich an anderen Kommentaren tun.
import { Fragment, type Mark, type Node } from 'prosemirror-model'
import { type Command, type EditorState, Plugin, type Transaction } from 'prosemirror-state'
import { type Mappable, Step, StepMap, StepResult } from 'prosemirror-transform'
import { type Comment, MAX_COMMENT, MAX_REPLIES, newCommentId, readComment, type Remark } from '../comments.ts'

export const MAX_DOC_COMMENTS = 500
export type Comments = Record<string, Comment>
const ID = /^[a-z0-9]{4,40}$/
export const okComments = (v: unknown): boolean => {
  if (v === null) return true
  if (typeof v !== 'object' || Array.isArray(v)) return false
  const e = Object.entries(v as object)
  return e.length <= MAX_DOC_COMMENTS && e.every(([k, c]) => ID.test(k) && readComment(c)?.id === k && Object.keys((c as Comment).r ?? {}).length <= MAX_REPLIES)
}
export const commentsOf = (doc: Node): Comments => doc.attrs.comments ?? {}
export interface Anchor { id: string; from: number; to: number; text: string }
/** Alle markierten Stellen in der Reihenfolge des Textes; ein Kommentar über mehrere Textstücke ergibt eine Stelle */
export function anchorsOf(doc: Node): Anchor[] {
  const out = new Map<string, Anchor>(), type = doc.type.schema.marks.comment
  if (!type) return []
  doc.descendants((n, pos) => {
    if (!n.isInline) return true
    for (const m of n.marks) if (m.type === type) { const a = out.get(m.attrs.id); if (a) { a.to = pos + n.nodeSize; a.text += n.textContent } else out.set(m.attrs.id, { id: m.attrs.id, from: pos, to: pos + n.nodeSize, text: n.textContent }) }
    return true
  })
  return [...out.values()].sort((a, b) => a.from - b.from)
}
/** Kommentare, deren Text gelöscht wurde, fallen weg */
export const pruned = (doc: Node, c: Comments): Comments => { const live = new Set(anchorsOf(doc).map(a => a.id)); return Object.fromEntries(Object.entries(c).filter(([k]) => live.has(k))) }

// ---------------- Schritt ----------------

/** Stelle im Text: von, bis; die dritte Zahl nennt, wie viele andere Kommentare an dem Text vor diesem stehen (fehlt: er steht hinter allen).
 *  Die Stellen eines Schritts stehen in der Reihenfolge des Textes und überdecken sich nicht. */
export type Span = [number, number] | [number, number, number]
const MAX_SPANS = 2000, MAX_TEXT = 32767
/** Ein Vorgang an einem Kommentar.
 *  - add legt ihn an und markiert den Text at; ohne Stellen nur den Eintrag. Gibt es die Kennung schon, bleibt alles, wie es ist.
 *    Trägt Text noch die Markierung eines früheren, gelöschten Kommentars dieser Kennung, gilt danach nur at.
 *  - rm entfernt Eintrag und Markierung. e: nur den Eintrag. r: nur, solange keine anderen Antworten als diese dazugekommen sind (so nimmt Rückgängig das Anlegen zurück).
 *    lost: nur, solange die Stelle im Text fehlt (Aufräumen). back: Diese Stellen tragen danach wieder die Markierung ohne Eintrag, die vor dem Anlegen dort stand (nur so lässt sich das Anlegen genau zurücknehmen).
 *  - stray nimmt die Markierung weg, zu der es keinen Eintrag gibt; mit Stellen setzt es sie wieder (die Rücknahme davon).
 *  - reply und unreply fügen eine Antwort an oder nehmen sie weg; set ändert den Text (mit rid den einer Antwort) oder „erledigt“.
 *    was: nur die Angaben, die noch diesen Wert haben (so lässt Rückgängig stehen, was ein anderer inzwischen geändert hat).
 *  Was davon nicht mehr geht, scheitert, auf jedem Gerät gleich: Antwort oder Änderung an einem inzwischen gelöschten Kommentar, zweites Löschen, eine Antwort über der Grenze. */
export type CommentAct =
  | { k: 'add'; id: string; c: Comment; at: Span[] }
  | { k: 'rm'; id: string; e?: true; r?: string[]; lost?: true; back?: Span[] }
  | { k: 'stray'; id: string; at?: Span[] }
  | { k: 'reply'; id: string; rid: string; r: Remark }
  | { k: 'unreply'; id: string; rid: string }
  | { k: 'set'; id: string; rid?: string; t?: string; done?: boolean; was?: { t?: string; done?: boolean } }
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const isNat = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0
/** Stellen eines Schritts: begrenzt in der Zahl, in der Reihenfolge des Textes und ohne Überdeckung. Sonst ließe sich mit einem kleinen Schritt beliebig viel Arbeit verlangen. */
const isSpans = (at: unknown): at is Span[] => Array.isArray(at) && at.length <= MAX_SPANS
  && at.every((s, i) => Array.isArray(s) && (s.length === 2 || s.length === 3) && s.every(isNat) && s[0] < s[1] && (s[2] ?? 0) < MAX_DOC_COMMENTS && (!i || (at[i - 1] as Span)[1] <= s[0]))
const moved = (at: Span[], mapping: Mappable): Span[] => at.flatMap((s): Span[] => { const from = mapping.map(s[0], 1), to = mapping.map(s[1], -1); return to > from ? [s.length === 3 ? [from, to, s[2]] : [from, to]] : [] })
/** Gleicher Wert, die Reihenfolge der Namen zählt nicht */
export const alike = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const x = Object.keys(a), y = Object.keys(b)
  return x.length === y.length && x.every(k => Object.hasOwn(b, k) && alike((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}
/** Ein Beitrag, wie readComment ihn liest, und nichts daneben */
const whole = (v: unknown, id: string): Comment | undefined => { const c = readComment(v); return c && c.id === id && alike(c, v) && okComments({ [id]: c }) ? c : undefined }
const remark = (v: unknown): Remark | undefined => { const c = v && typeof v === 'object' && !Array.isArray(v) && !('id' in v) ? whole({ ...v, id: 'kxxx' }, 'kxxx') : undefined; return c && !c.r && !c.done && !c.note ? (v as Remark) : undefined }
/** Zusammenhängend markierte Stellen eines Kommentars: Dazwischen liegt kein Text ohne ihn */
export function spansOf(doc: Node, id: string): Span[] {
  const type = doc.type.schema.marks.comment, out: Span[] = []
  let open = false
  doc.descendants((n, pos) => {
    if (!n.isInline) return true
    const all = n.marks.filter(m => m.type === type), i = all.findIndex(m => m.attrs.id === id), last = out[out.length - 1]
    if (i < 0) { open = false; return false }
    const k = i === all.length - 1 ? undefined : i
    if (open && last[2] === k) last[1] = pos + n.nodeSize; else out.push(k === undefined ? [pos, pos + n.nodeSize] : [pos, pos + n.nodeSize, k])
    open = true
    return false
  })
  return out
}
/** Marken eines Textstücks mit dem Kommentar, an seinem Platz k zwischen den anderen Kommentaren */
const placed = (mark: Mark, marks: readonly Mark[], k: number | undefined): readonly Mark[] => {
  const later = k === undefined ? [] : marks.filter(m => m.type === mark.type).slice(k)
  let set = marks
  for (const m of later) set = m.removeFromSet(set)
  set = mark.addToSet(set)
  for (const m of later) set = m.addToSet(set)
  return set
}
/** Markiert die Stellen at in einem Durchgang durch das Dokument: Der Aufwand hängt an der Größe des Dokuments, nicht an der Zahl der Stellen oder der Textstücke darin. */
function marked(doc: Node, id: string, at: Span[]): Node {
  const type = doc.type.schema.marks.comment, mark = type.create({ id })
  let i = 0
  const walk = (parent: Node, start: number): Fragment => {
    const ok = parent.type.allowsMarkType(type), out: Node[] = []
    let changed = false
    parent.forEach((n, off) => {
      const pos = start + off, end = pos + n.nodeSize
      while (i < at.length && at[i][1] <= pos) i++
      if (i >= at.length || at[i][0] >= end) { out.push(n); return }
      changed = true
      if (!n.isInline) { out.push(n.copy(walk(n, pos + 1))); return }
      if (!ok) { out.push(n); return }
      if (!n.isText) { out.push(n.mark(placed(mark, n.marks, at[i][2]))); return }
      let done = pos
      for (let j = i; j < at.length && at[j][0] < end; j++) {
        const a = Math.max(done, at[j][0]), b = Math.min(end, at[j][1])
        if (b <= a) continue
        if (a > done) out.push(n.cut(done - pos, a - pos))
        out.push(n.cut(a - pos, b - pos).mark(placed(mark, n.marks, at[j][2])))
        done = b
      }
      if (done < end) out.push(n.cut(done - pos, end - pos))
    })
    return changed ? Fragment.fromArray(out) : parent.content
  }
  return doc.copy(walk(doc, 0))
}
/** Dokument ohne die Markierungen, die drop nennt */
function unmarked(doc: Node, drop: (id: string) => boolean): Node {
  const type = doc.type.schema.marks.comment
  const walk = (parent: Node, start: number): Fragment => {
    const out: Node[] = []
    let changed = false
    parent.forEach((n, off) => {
      const pos = start + off
      if (!n.isInline) { const c = n.childCount ? walk(n, pos + 1) : n.content; changed ||= c !== n.content; out.push(c === n.content ? n : n.copy(c)); return }
      const keep = n.marks.filter(m => m.type !== type || !drop(m.attrs.id))
      changed ||= keep.length !== n.marks.length
      out.push(keep.length === n.marks.length ? n : n.mark(keep))
    })
    return changed ? Fragment.fromArray(out) : parent.content
  }
  const c = walk(doc, 0)
  return c === doc.content ? doc : doc.copy(c)
}
export class CommentStep extends Step {
  readonly a: CommentAct
  constructor(a: CommentAct) { super(); this.a = a }
  /** Was set an diesem Kommentar ändert */
  private todo(old: Comment | undefined): { t?: string; done?: boolean } | null {
    const a = this.a, now = a.k !== 'set' || !old ? undefined : a.rid ? old.r?.[a.rid] : old
    if (a.k !== 'set' || !old || !now) return null
    const out: { t?: string; done?: boolean } = {}
    if (a.t !== undefined && (a.was?.t === undefined || a.was.t === now.t)) out.t = a.t
    if (a.done !== undefined && !a.rid && (a.was?.done === undefined || a.was.done === !!old.done)) out.done = a.done
    return Object.keys(out).length ? out : null
  }
  private next(doc: Node): Node | null {
    const a = this.a, all = commentsOf(doc), old = all[a.id] as Comment | undefined
    const put = (c: Comment | null, d = doc) => {
      const { [a.id]: _, ...rest } = all, next = c ? { ...all, [a.id]: c } : rest
      return d.type.create({ ...d.attrs, comments: Object.keys(next).length ? next : null }, d.content, d.marks)
    }
    if (a.k === 'add') {
      if (old || Object.keys(all).length >= MAX_DOC_COMMENTS) return null
      if (!a.at.length) return put(a.c)
      if (a.at.some(([from, to]) => to > doc.content.size)) return null
      // Ohne Eintrag ist eine Markierung dieser Kennung ein Rest: Er weicht, sonst käme ein gelöschter Kommentar nicht wieder
      const d = marked(unmarked(doc, id => id === a.id), a.id, a.at)
      return spansOf(d, a.id).length ? put(a.c, d) : null
    }
    if (a.k === 'stray') {
      if (old || !a.at === !spansOf(doc, a.id).length || a.at?.some(([, to]) => to > doc.content.size)) return null
      return a.at ? marked(doc, a.id, a.at) : unmarked(doc, id => id === a.id)
    }
    if (!old) return null
    if (a.k === 'rm') {
      if (a.r && Object.keys(old.r ?? {}).some(k => !a.r!.includes(k)) || a.lost && spansOf(doc, a.id).length) return null
      if (a.back?.some(([, to]) => to > doc.content.size)) return null
      const d = a.e ? doc : unmarked(doc, id => id === a.id)
      return put(null, a.back ? marked(d, a.id, a.back) : d)
    }
    if (a.k === 'reply') return old.r?.[a.rid] || Object.keys(old.r ?? {}).length >= MAX_REPLIES ? null : put({ ...old, r: { ...old.r, [a.rid]: a.r } })
    if (a.k === 'unreply') {
      if (!old.r?.[a.rid]) return null
      const { [a.rid]: _, ...rest } = old.r, { r: _r, ...base } = old
      return put(Object.keys(rest).length ? { ...base, r: rest } : base)
    }
    const x = this.todo(old)
    if (!x) return null
    if (a.rid) return put({ ...old, r: { ...old.r, [a.rid]: { ...old.r![a.rid], t: x.t! } } })
    const { done: _d, ...base } = old
    return put({ ...base, ...(x.t !== undefined ? { t: x.t } : {}), ...((x.done ?? !!old.done) ? { done: true as const } : {}) })
  }
  apply(doc: Node): StepResult {
    if (!doc.type.schema.marks.comment || !('comments' in (doc.type.spec.attrs ?? {}))) return StepResult.fail('Keine Kommentare')
    try { const next = this.next(doc); return next ? StepResult.ok(next) : StepResult.fail('Kommentar: gilt nicht mehr') } catch { return StepResult.fail('Kommentar: ungültig') }
  }
  getMap(): StepMap { return StepMap.empty }
  /** Nimmt genau das zurück, was der Schritt auf doc ändert. Ändert er dort nichts, scheitert auch seine Umkehr. */
  invert(doc: Node): CommentStep {
    const a = this.a, old = commentsOf(doc)[a.id] as Comment | undefined, none = new CommentStep({ k: 'set', id: a.id })
    if (a.k === 'add') { const back = old || !a.at.length ? [] : spansOf(doc, a.id); return new CommentStep({ k: 'rm', id: a.id, ...(a.at.length ? {} : { e: true as const }), r: Object.keys(a.c.r ?? {}), ...(back.length ? { back } : {}) }) }
    if (a.k === 'stray') return a.at ? new CommentStep({ k: 'stray', id: a.id }) : new CommentStep({ k: 'stray', id: a.id, at: spansOf(doc, a.id) })
    if (!old) return none
    if (a.k === 'rm') return new CommentStep({ k: 'add', id: a.id, c: old, at: a.e ? [] : spansOf(doc, a.id) })
    if (a.k === 'reply') return new CommentStep({ k: 'unreply', id: a.id, rid: a.rid })
    if (a.k === 'unreply') return old.r?.[a.rid] ? new CommentStep({ k: 'reply', id: a.id, rid: a.rid, r: old.r[a.rid] }) : none
    const x = this.todo(old)
    if (!x) return none
    return new CommentStep({ k: 'set', id: a.id, ...(a.rid ? { rid: a.rid } : {}), ...(x.t !== undefined ? { t: (a.rid ? old.r![a.rid] : old).t } : {}), ...(x.done !== undefined ? { done: !!old.done } : {}), was: x })
  }
  /** Die Stellen wandern mit dem Text. Ist er inzwischen ganz gelöscht, entfällt das Anlegen. */
  map(mapping: Mappable): CommentStep | null {
    const a = this.a
    if (a.k === 'rm' && a.back) { const { back: _, ...rest } = a, back = moved(a.back, mapping); return new CommentStep(back.length ? { ...rest, back } : rest) }
    if (a.k !== 'add' && a.k !== 'stray' || !a.at?.length) return this
    const at = moved(a.at, mapping)
    return at.length ? new CommentStep({ ...a, at }) : null
  }
  toJSON(): object { return { stepType: 'dmComment', ...this.a } }
  static fromJSON(_schema: unknown, j: Record<string, unknown>): CommentStep {
    const bad = () => new RangeError('Ungültig: dmComment'), only = (...keys: string[]) => { if (Object.keys(j).some(k => k !== 'stepType' && k !== 'k' && k !== 'id' && !keys.includes(k))) throw bad() }
    const id = j.id, flag = (v: unknown): v is true | undefined => v === undefined || v === true
    if (!isId(id)) throw bad()
    if (j.k === 'add') {
      const c = whole(j.c, id), at = j.at
      only('c', 'at')
      if (!c || !isSpans(at)) throw bad()
      return new CommentStep({ k: 'add', id, c, at })
    }
    if (j.k === 'rm') {
      const back = j.back
      only('e', 'r', 'lost', 'back')
      if (back !== undefined && (!isSpans(back) || !back.length || j.e) || !flag(j.e) || !flag(j.lost) || j.r !== undefined && !(Array.isArray(j.r) && j.r.length <= MAX_REPLIES && j.r.every(isId))) throw bad()
      return new CommentStep({ k: 'rm', id, ...(j.e ? { e: true as const } : {}), ...(j.r ? { r: j.r as string[] } : {}), ...(j.lost ? { lost: true as const } : {}), ...(back ? { back } : {}) })
    }
    if (j.k === 'stray') { const at = j.at; only('at'); if (at !== undefined && (!isSpans(at) || !at.length)) throw bad(); return new CommentStep({ k: 'stray', id, ...(at ? { at } : {}) }) }
    if (j.k === 'reply') { const r = remark(j.r); only('rid', 'r'); if (!isId(j.rid) || !r) throw bad(); return new CommentStep({ k: 'reply', id, rid: j.rid, r }) }
    if (j.k === 'unreply') { only('rid'); if (!isId(j.rid)) throw bad(); return new CommentStep({ k: 'unreply', id, rid: j.rid }) }
    if (j.k === 'set') {
      const part = (v: unknown): v is { t?: string; done?: boolean } => !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, x]) => k === 't' ? typeof x === 'string' && x.length <= MAX_TEXT : k === 'done' && typeof x === 'boolean')
      const { rid, t, done, was } = j
      only('rid', 't', 'done', 'was')
      if (rid !== undefined && !isId(rid) || !part({ ...(t !== undefined ? { t } : {}), ...(done !== undefined ? { done } : {}) }) || t === undefined && done === undefined || rid !== undefined && done !== undefined || was !== undefined && !part(was)) throw bad()
      return new CommentStep({ k: 'set', id, ...(rid !== undefined ? { rid } : {}), ...(t !== undefined ? { t: t as string } : {}), ...(done !== undefined ? { done: done as boolean } : {}), ...(was !== undefined ? { was: { ...was } } : {}) })
    }
    throw bad()
  }
}
Step.jsonID('dmComment', CommentStep)

// ---------------- Befehle ----------------

const act = (a: CommentAct): Command => (state, dispatch) => {
  const tr = state.tr
  if (tr.maybeStep(new CommentStep(a)).failed) return false
  dispatch?.(tr)
  return true
}
const said = (text: string, by: string | undefined): Remark => ({ t: text.trim().slice(0, MAX_COMMENT), ...(by ? { by: by.slice(0, 200) } : {}), at: new Date().toISOString() })
/** Kommentar zum markierten Text anlegen. Kommentare, deren Text gelöscht wurde, fallen dabei weg. */
export const addComment = (text: string, by: string | undefined, id = newCommentId()): Command => (state, dispatch) => {
  const { from, to, empty } = state.selection, all = commentsOf(state.doc), tr = state.tr
  if (empty || !state.schema.marks.comment || !text.trim()) return false
  const live = pruned(state.doc, all)
  for (const k of Object.keys(all)) if (!(k in live)) tr.maybeStep(new CommentStep({ k: 'rm', id: k, lost: true }))
  if (tr.maybeStep(new CommentStep({ k: 'add', id, c: { id, ...said(text, by) }, at: [[from, to]] })).failed) return false
  dispatch?.(tr)
  return true
}
/** Antwort anfügen */
export const replyComment = (id: string, text: string, by?: string, rid = newCommentId()): Command => text.trim() ? act({ k: 'reply', id, rid, r: said(text, by) }) : () => false
export const removeReply = (id: string, rid: string): Command => act({ k: 'unreply', id, rid })
/** Als erledigt kennzeichnen oder wieder öffnen */
export const resolveComment = (id: string, done: boolean): Command => act({ k: 'set', id, done })
/** Text eines Kommentars ändern, mit rid den einer Antwort; Verfasser und Zeitpunkt bleiben */
export const editComment = (id: string, text: string, rid?: string): Command => text.trim() ? act({ k: 'set', id, ...(rid ? { rid } : {}), t: text.trim().slice(0, MAX_COMMENT) }) : () => false
/** Kommentar samt Antworten und Markierung löschen */
export const removeComment = (id: string): Command => act({ k: 'rm', id })
/** Unterschied zweier Stände der Beiträge als Schritte je Kommentar (ohne die Markierungen im Text). Was sie nicht ausdrücken, setzt der Aufrufer danach im Ganzen. */
export function commentChanges(from: Comments | null, to: Comments | null): CommentStep[] {
  const a = from ?? {}, b = to ?? {}, out: CommentStep[] = []
  for (const id of Object.keys(a)) if (!b[id]) out.push(new CommentStep({ k: 'rm', id, e: true }))
  for (const [id, c] of Object.entries(b)) {
    const old = a[id] as Comment | undefined
    if (!old) { out.push(new CommentStep({ k: 'add', id, c, at: [] })); continue }
    for (const rid of Object.keys(old.r ?? {})) if (!c.r?.[rid]) out.push(new CommentStep({ k: 'unreply', id, rid }))
    for (const [rid, r] of Object.entries(c.r ?? {})) { const o = old.r?.[rid]; if (!o) out.push(new CommentStep({ k: 'reply', id, rid, r })); else if (o.t !== r.t) out.push(new CommentStep({ k: 'set', id, rid, t: r.t })) }
    if (old.t !== c.t || !!old.done !== !!c.done) out.push(new CommentStep({ k: 'set', id, ...(old.t !== c.t ? { t: c.t } : {}), ...(!!old.done !== !!c.done ? { done: !!c.done } : {}) }))
  }
  return out
}
/** Eingefügter Text behält einen Kommentar nur, wenn dessen Stelle sonst fehlt (Ausschneiden, Verschieben) oder er daran anschließt. In Word hat jeder Kommentar eine einzige Stelle: Mit einer Kopie reichte er dort über alles dazwischen.
 *  Gelöschtes aus der Nachverfolgung zählt nicht als Stelle, sonst verlöre verschobener Text seinen Kommentar mit dem Annehmen. */
export const oneAnchor = () => new Plugin({
  appendTransaction(trs, _old, state) {
    const type = state.schema.marks.comment, put: { from: number; to: number }[] = []
    if (!type) return null
    trs.forEach((tr, i) => {
      if (!/^(paste|drop)$/.test(tr.getMeta('uiEvent') ?? '')) return
      tr.mapping.maps.forEach((m, k) => m.forEach((_a, _b, x, y) => {
        const rest = [tr.mapping.slice(k + 1), ...trs.slice(i + 1).map(t => t.mapping)], from = rest.reduce((p, r) => r.map(p, 1), x), to = rest.reduce((p, r) => r.map(p, -1), y)
        if (to > from) put.push({ from, to })
      }))
    })
    if (!put.length) return null
    const kept = new Set<string>(), copies: { id: string; from: number; to: number; joined: boolean }[] = []
    const has = (n: Node | null, id: string) => !!n?.marks.some(m => m.type === type && m.attrs.id === id)
    state.doc.descendants((n, pos) => {
      if (!n.isInline) return true
      const end = pos + n.nodeSize, hits = put.filter(r => r.from < end && r.to > pos), dead = n.marks.some(m => m.type.name === 'del')
      for (const m of n.marks) if (m.type === type) {
        const id = m.attrs.id as string
        if (!dead && !hits.some(r => r.from <= pos && r.to >= end)) kept.add(id)
        for (const r of hits) {
          const from = Math.max(pos, r.from), to = Math.min(end, r.to), last = copies.filter(c => c.id === id).pop()
          const joined = from === r.from && has(state.doc.resolve(from).nodeBefore, id) || to === r.to && has(state.doc.resolve(to).nodeAfter, id)
          if (last?.to === from) { last.to = to; last.joined ||= joined } else copies.push({ id, from, to, joined })
        }
      }
      return false
    })
    const tr = state.tr
    for (const c of copies) if (kept.has(c.id) && !c.joined) tr.removeMark(c.from, c.to, type.create({ id: c.id }))
    return tr.docChanged ? tr : null
  },
})
/** Nimmt Markierungen weg, zu denen es keinen Eintrag gibt: Text, den jemand in einen Kommentar schreibt oder zurückholt, während ein anderer den Kommentar löscht, trüge sie sonst weiter.
 *  within: nur die Kennungen, die an diesen Stellen vorkommen. null: Es gibt keine. Je Kennung ein Schritt, der scheitert, sobald es den Eintrag wieder gibt. */
export function strayMarks(state: EditorState, within?: { from: number; to: number }[]): Transaction | null {
  const type = state.schema.marks.comment, all = commentsOf(state.doc), tr = state.tr, ids = new Set<string>()
  if (!type) return null
  state.doc.descendants((n, pos) => {
    if (!n.isInline) return true
    const end = pos + n.nodeSize
    if (!within || within.some(r => r.from < end && r.to > pos)) for (const m of n.marks) if (m.type === type && !Object.hasOwn(all, m.attrs.id)) ids.add(m.attrs.id)
    return false
  })
  for (const id of ids) tr.maybeStep(new CommentStep({ k: 'stray', id }))
  return tr.docChanged ? tr : null
}
/** Hält Text frei von Markierungen ohne Eintrag, dort, wo eigene Schritte ihn geändert haben. own: wie viele der letzten Schritte einer Transaktion eigene sind (undefined: alle, 0: keiner).
 *  Was andere senden, bleibt, wie es ist: Sonst nähme jedes Gerät dieselbe Markierung weg, und eine Liste, die erst mit der nächsten Sendung kommt, fände ihre Stellen nicht mehr. */
export const noStrays = (own: (tr: Transaction) => number | undefined, skip: (trs: readonly Transaction[]) => boolean = () => false) => new Plugin({
  appendTransaction(trs, _old, state) {
    if (!state.schema.marks.comment || !trs.some(tr => tr.docChanged) || skip(trs)) return null
    const put: { from: number; to: number }[] = []
    trs.forEach((tr, i) => {
      const n = own(tr), first = n === undefined ? 0 : Math.max(0, tr.steps.length - n)
      tr.mapping.maps.forEach((m, k) => {
        if (k >= first) m.forEach((_a, _b, x, y) => {
          const rest = [tr.mapping.slice(k + 1), ...trs.slice(i + 1).map(t => t.mapping)], from = rest.reduce((p, r) => r.map(p, -1), x), to = rest.reduce((p, r) => r.map(p, 1), y)
          if (to > from) put.push({ from, to })
        })
      })
    })
    return put.length ? strayMarks(state, put) : null
  },
})
/** Dokument ohne Kommentare: Markierungen und Beiträge entfallen */
export function withoutComments(doc: Node): Node {
  const type = doc.type.schema.marks.comment
  const map = (n: Node): Node => {
    if (n.isText) return n.marks.some(m => m.type === type) ? n.mark(n.marks.filter(m => m.type !== type)) : n
    if (!n.childCount) return n
    const list: Node[] = []
    n.forEach(c => list.push(map(c)))
    return n.copy(Fragment.from(list))
  }
  const out = map(doc)
  return doc.attrs.comments ? out.type.create({ ...out.attrs, comments: null }, out.content, out.marks) : out
}
export const hasComments = (doc: Node) => !!doc.attrs.comments || (!!doc.type.schema.marks.comment && anchorsOf(doc).length > 0)
// [/feature:doccomments]
