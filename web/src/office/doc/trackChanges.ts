// [feature:doctrack]
// Nachverfolgte Änderungen im Dokument (Schalter doctrack, 2.4). Technik ohne Oberfläche; die Bedienung ruft nur die Befehle unten auf.
//
// Modell:
//   - Text: Die Markierungen „ins“ (eingefügt) und „del“ (gelöscht) liegen auf dem Text, mit Kennung, Verfasser und Zeitpunkt (Track).
//     Text kann beides tragen: von A eingefügt, von B gelöscht. Dieselbe Kennung gehört zu einer Änderung, auch über mehrere Textstücke.
//   - Absatzmarke: Das Feld „trk“ am Absatz (Absatz, Überschrift, Titel) bedeutet: Die Marke am Ende dieses Absatzes ist neu („ins“)
//     oder gelöscht („del“). Annehmen einer Löschung und Ablehnen einer Einfügung fügt den Absatz mit dem nächsten zusammen.
//     Steht dahinter ein Abschnittswechsel, entfällt er dabei, wie in Word (dort trägt die Absatzmarke ihn).
//   - Zustand „Änderungen nachverfolgen“: das Feld „track“ am Dokument. Es steht in der Datei (.dmdoc, in Word als trackRevisions)
//     und geht beim gemeinsamen Bearbeiten an alle. Umschalten: setTracking(true|false).
//   - Schreiben im Modus: trackPlugin (trackPlugin.ts) macht aus Tippen, Einfügen und Löschen Änderungen.
//   - Formatänderungen werden nicht nachverfolgt.
// Kennung, Verfasser und Zeitpunkt der Änderungen stehen in der .dmdoc und in Word; die öffentliche Kopie und der Druck zeigen die Endfassung (finalDoc).
//
// API für die Bedienung (alles ProseMirror-Befehle, die ohne dispatch nur prüfen):
//   isTracking(state), setTracking(on)                 Modus lesen und umschalten
//   changesOf(doc): TrackChange[]                      Liste der Änderungen in Textreihenfolge (für eine Seitenleiste)
//   acceptSelected / rejectSelected                    Änderungen an Cursor oder Auswahl
//   acceptAll / rejectAll                              alle
//   acceptChange(id, kind) / rejectChange(id, kind)    eine bestimmte, kind: 'ins' | 'del'
//   nextChange / prevChange                            springt zur nächsten oder vorigen Änderung und wählt sie aus
//   finalDoc(doc), originalDoc(doc)                    Endfassung und Ausgangsfassung als Dokument (ohne die Markierungen)
//   hasChanges(doc)
import { type Mark, type Node } from 'prosemirror-model'
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state'

export const MAX_CHANGES = 20_000
const ID = /^[a-z0-9]{4,40}$/

/** Angaben an der Markierung ins oder del */
export interface Track { id: string; /** Verfasser, leer: unbekannt */ by: string; /** ISO-Zeitpunkt, leer: unbekannt */ at: string }
/** Angabe am Absatz: k sagt, ob die Absatzmarke neu oder gelöscht ist */
export interface BlockTrack extends Track { k: ChangeKind }
export type ChangeKind = 'ins' | 'del'

/** Eine Änderung, wie sie in einer Liste erscheint */
export interface TrackChange extends Track {
  kind: ChangeKind
  /** Betroffener Text (gekürzt); „¶“ steht für eine Absatzmarke */
  text: string
  /** Erste Stelle bis Ende der letzten */
  from: number; to: number
  /** Textstücke: Anfang und Ende, in Textreihenfolge */
  ranges: [number, number][]
  /** Absatzmarken: Stelle unmittelbar vor dem schließenden Ende des Absatzes */
  paras: number[]
}

export const okId = (v: unknown) => typeof v === 'string' && ID.test(v)
export const okBy = (v: unknown) => typeof v === 'string' && v.length <= 200
export const okAt = (v: unknown) => v === '' || typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))
export const okTrack = (v: any): boolean => !!v && typeof v === 'object' && okId(v.id) && okBy(v.by) && okAt(v.at)
export const okBlockTrack = (v: any): boolean => v === null || okTrack(v) && (v.k === 'ins' || v.k === 'del')

export const newTrackId = () => 't' + [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('')
/** Zeitpunkt in einer Form, die auch Word liest */
export const nowIso = () => new Date().toISOString()

export const isTracking = (state: EditorState): boolean => !!state.doc.attrs.track
/** Nachverfolgung ein- oder ausschalten; im Verlauf (Rückgängig) steht das nicht */
export const setTracking = (on: boolean): Command => (state, dispatch) => {
  if (!('track' in state.doc.type.spec.attrs!)) return false
  if (dispatch) dispatch(state.tr.setDocAttribute('track', on).setMeta('addToHistory', false))
  return true
}

const trackOf = (m: Mark): Track => ({ id: m.attrs.id, by: m.attrs.by, at: m.attrs.at })

/** Alle Änderungen in der Reihenfolge des Textes; gleiche Art und Kennung ergeben eine Änderung */
export function changesOf(doc: Node): TrackChange[] {
  const schema = doc.type.schema, ins = schema.marks.ins, del = schema.marks.del
  const map = new Map<string, TrackChange>()
  const get = (kind: ChangeKind, t: Track): TrackChange => {
    const key = kind + ':' + t.id
    let c = map.get(key)
    if (!c) map.set(key, c = { kind, id: t.id, by: t.by, at: t.at, text: '', from: Infinity, to: -1, ranges: [], paras: [] })
    return c
  }
  const grow = (c: TrackChange, a: number, b: number) => { c.from = Math.min(c.from, a); c.to = Math.max(c.to, b) }
  doc.descendants((n, pos) => {
    if (n.isInline) {
      for (const m of n.marks) {
        const kind = m.type === ins ? 'ins' : m.type === del ? 'del' : null
        if (!kind) continue
        const c = get(kind, trackOf(m)), end = pos + n.nodeSize, last = c.ranges[c.ranges.length - 1]
        if (last && last[1] === pos) last[1] = end; else c.ranges.push([pos, end])
        if (c.text.length < 500) c.text += n.isText ? n.text : ' '
        grow(c, pos, end)
      }
      return false
    }
    const trk = n.isTextblock && n.attrs.trk as BlockTrack | null
    if (trk) {
      const e = pos + n.nodeSize - 1, c = get(trk.k, trk)
      c.paras.push(e); grow(c, Math.min(e, c.from), e + 1)
      if (c.text.length < 500 && !c.text.endsWith('¶')) c.text += '¶'
    }
    return true
  })
  return [...map.values()].slice(0, MAX_CHANGES).sort((a, b) => a.from - b.from || (a.kind === 'del' ? -1 : 1))
}
export const hasChanges = (doc: Node): boolean => {
  const ins = doc.type.schema.marks.ins, del = doc.type.schema.marks.del
  let found = false
  doc.descendants(n => {
    if (found) return false
    if (n.isInline) { if (n.marks.some(m => m.type === ins || m.type === del)) found = true; return false }
    if (n.isTextblock && n.attrs.trk) found = true
    return !found
  })
  return found
}

/** Können zwei Absätze verschmelzen: der Absatz mit der Marke an dieser Stelle und der nächste im selben Behälter */
function joinable(doc: Node, e: number): { next: Node } | null {
  const $e = doc.resolve(e), parent = $e.parent
  if (!parent.isTextblock || $e.parentOffset !== parent.content.size) return null
  const next = $e.node(-1).maybeChild($e.indexAfter(-1))
  return next && next.isTextblock && parent.canAppend(next) ? { next } : null
}
/** Absatzmarke entfernen: Absatz mit dem nächsten zusammenfügen; ohne nächsten Absatz entfällt nur die Angabe. Gibt false, wenn nichts zu tun war. */
export function joinAt(tr: Transaction, e: number): boolean {
  const j = joinable(tr.doc, e)
  if (!j) return false
  const trk = j.next.attrs.trk ?? null
  tr.delete(e, e + 2)
  const $e = tr.doc.resolve(Math.min(e, tr.doc.content.size))
  if ($e.parent.isTextblock && ($e.parent.attrs.trk ?? null) !== trk) tr.setNodeAttribute($e.before(), 'trk', trk)
  return true
}

type Mode = 'accept' | 'reject'
/** Änderungen annehmen oder ablehnen; Stellen kommen aus tr.doc, der Vorgang verschiebt nichts davon, was noch kommt */
function resolve(tr: Transaction, list: TrackChange[], mode: Mode): Transaction {
  const schema = tr.doc.type.schema, types = { ins: schema.marks.ins, del: schema.marks.del }
  const clears: number[] = [], cuts: { from: number; to: number; join?: boolean }[] = []
  for (const c of list) {
    // Eingefügtes ablehnen und Gelöschtes annehmen: Text und Absatzmarke verschwinden
    const drop = (c.kind === 'ins') === (mode === 'reject')
    for (const [a, b] of c.ranges) {
      if (drop) cuts.push({ from: a, to: b })
      else tr.doc.nodesBetween(a, b, (n, pos) => {
        if (!n.isInline) return true
        for (const m of n.marks) if (m.type === types[c.kind] && m.attrs.id === c.id) tr.removeMark(pos, pos + n.nodeSize, m)
        return false
      })
    }
    for (const e of c.paras) {
      if (drop && joinable(tr.doc, e)) cuts.push({ from: e, to: e + 2, join: true })
      else clears.push(e)
    }
  }
  for (const e of clears) { const $e = tr.doc.resolve(e); if ($e.parent.isTextblock) tr.setNodeAttribute($e.before(), 'trk', null) }
  cuts.sort((x, y) => y.from - x.from || y.to - x.to)
  let low = Infinity
  for (const cut of cuts) {
    if (cut.to > low) { if (cut.from >= low) continue; cut.to = low }
    low = cut.from
    if (cut.join) joinAt(tr, cut.from); else tr.delete(cut.from, cut.to)
  }
  return tr
}

const touches = (c: TrackChange, from: number, to: number, strict: boolean) =>
  c.ranges.some(([a, b]) => strict ? a < to && b > from || from === to && a < from && b > from : a <= to && b >= from) || c.paras.some(e => strict ? from === to ? false : e >= from && e < to : e <= to && e + 1 >= from)

function pick(state: EditorState): TrackChange[] {
  const { from, to } = state.selection, all = changesOf(state.doc)
  const inside = all.filter(c => touches(c, from, to, true))
  return inside.length ? inside : all.filter(c => touches(c, from, to, false))
}
/** Transaktionen mit dieser Marke verfolgt das Plugin nicht nach (Annehmen, Ablehnen und eigene Ergänzungen) */
export const TRACKED = 'dmTracked'
const run = (mode: Mode, which: (state: EditorState) => TrackChange[]): Command => (state, dispatch) => {
  const list = which(state)
  if (!list.length) return false
  if (dispatch) dispatch(resolve(state.tr, list, mode).setMeta(TRACKED, true).scrollIntoView())
  return true
}
/** Änderungen an Cursor oder Auswahl */
export const acceptSelected: Command = run('accept', pick)
export const rejectSelected: Command = run('reject', pick)
export const acceptAll: Command = run('accept', s => changesOf(s.doc))
export const rejectAll: Command = run('reject', s => changesOf(s.doc))
const byId = (id: string, kind?: ChangeKind) => (s: EditorState) => changesOf(s.doc).filter(c => c.id === id && (!kind || c.kind === kind))
export const acceptChange = (id: string, kind?: ChangeKind): Command => run('accept', byId(id, kind))
export const rejectChange = (id: string, kind?: ChangeKind): Command => run('reject', byId(id, kind))

/** Zur nächsten (oder vorigen) Änderung; hinter der letzten geht es von vorn weiter. Gewählt wird ihr erstes Stück. */
const go = (dir: 1 | -1): Command => (state, dispatch) => {
  const all = changesOf(state.doc)
  if (!all.length) return false
  const { from } = state.selection
  const target = dir === 1 ? all.find(c => c.from > from) ?? all[0] : [...all].reverse().find(c => c.from < from) ?? all[all.length - 1]
  if (dispatch) {
    const r = target.ranges[0], a = r ? r[0] : target.paras[0], b = r ? r[1] : target.paras[0]
    const tr = state.tr.setSelection(r ? TextSelection.create(state.doc, a, b) : TextSelection.near(state.doc.resolve(a)))
    dispatch(tr.scrollIntoView())
  }
  return true
}
export const nextChange: Command = go(1)
export const prevChange: Command = go(-1)

const fresh = (doc: Node) => EditorState.create({ doc })
const tidied = (doc: Node, _old: Node): Node => doc
/** Endfassung: alle Änderungen angenommen, ohne Verfasser und Zeitpunkte. Ohne Änderungen dasselbe Dokument. */
export function finalDoc(doc: Node): Node {
  if (!hasChanges(doc)) return doc
  const s = fresh(doc), tr = resolve(s.tr, changesOf(doc), 'accept')
  return tidied(tr.doc.attrs.track ? tr.setDocAttribute('track', false).doc : tr.doc, doc)
}
/** Ausgangsfassung: alle Änderungen abgelehnt */
export function originalDoc(doc: Node): Node {
  if (!hasChanges(doc)) return doc
  const s = fresh(doc), tr = resolve(s.tr, changesOf(doc), 'reject')
  return tidied(tr.doc, doc)
}
// [/feature:doctrack]
