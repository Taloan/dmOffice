// Suchen und Ersetzen im Text des Dokuments: Fundstellen, der gezeigte Treffer und das Ersetzen. Die Leiste dazu ist ../FindPanel.tsx, verbunden in useDocFind.ts.
import type { Node } from 'prosemirror-model'
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state'
import type { Mapping } from 'prosemirror-transform'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { GAP, pattern, type Query } from '../findText.ts'

/** gone: Der Treffer steht in Text, der beim Nachverfolgen gelöscht wurde. Er ist noch zu sehen, ersetzt wird er nicht. */
export interface Hit { from: number; to: number; gone?: true }

const has = (n: Node, mark: string) => n.marks.some(m => m.type.name === mark)
/** Fundstellen eines Absatzes, von seinem Anfang gezählt, auch über Formatgrenzen hinweg */
function inBlock(n: Node, rx: RegExp): Hit[] {
  const kids: { text: string; at: number; del: boolean; ins: boolean }[] = []
  n.forEach((c, at) => kids.push({ text: c.isText ? c.text! : GAP.repeat(c.nodeSize), at, del: has(c, 'del'), ins: has(c, 'ins') }))
  const find = (list: typeof kids): Hit[] => {
    const text = list.map(k => k.text).join(''), ends: number[] = []
    let sum = 0
    for (const k of list) ends.push(sum += k.text.length)
    /** Stelle im Absatz des Zeichens i */
    const part = (i: number) => { let a = 0, b = ends.length - 1; while (a < b) { const m = a + b >> 1; if (ends[m] > i) b = m; else a = m + 1 } return a }
    const spot = (i: number) => { const k = part(i); return list[k].at + i - ends[k] + list[k].text.length }
    return Array.from(text.matchAll(rx), m => { const a = m.index, b = a + m[0].length - 1; return { from: spot(a), to: spot(b) + 1, ...(list.slice(part(a), part(b) + 1).some(k => k.del) ? { gone: true as const } : {}) } })
  }
  if (!kids.some(k => k.del)) return find(kids)
  // Mit gelöschtem Text: einmal der Stand danach, einmal der davor. So stimmen in beiden die Wortgrenzen.
  return [...find(kids.filter(k => !k.del)), ...find(kids.filter(k => k.del || !k.ins)).filter(h => h.gone)].sort((a, b) => a.from - b.from)
}
/** Fundstellen je Absatz: Beim Schreiben ändern sich nur wenige, die übrigen werden nicht noch einmal durchsucht */
let seen: { key: string; rx: RegExp; blocks: WeakMap<Node, Hit[]> } | null = null
/** Alle Fundstellen in der Reihenfolge des Dokuments */
export function findAll(doc: Node, q: Query): Hit[] {
  const hits: Hit[] = []
  if (!q.text) return hits
  const key = JSON.stringify([q.text, !!q.exact, !!q.word])
  if (seen?.key !== key) seen = { key, rx: pattern(q), blocks: new WeakMap() }
  const { rx, blocks } = seen
  doc.descendants((n, pos) => {
    if (!n.isTextblock) return true
    let own = blocks.get(n)
    if (!own) blocks.set(n, own = inBlock(n, rx))
    for (const h of own) hits.push({ ...h, from: pos + 1 + h.from, to: pos + 1 + h.to })
    return false
  })
  return hits
}

/** Textfeld oder Note, in deren Text der Treffer steht; undefined: im Text des Dokuments */
export const boxOf = (h: Hit) => (h as { box?: number }).box
/** Stelle des Treffers im Dokument; für einen im Textfeld ist es die seines Objekts */
const placeOf = (h: Hit) => boxOf(h) ?? h.from

/** now: gezeigter Treffer, -1: keiner; dann geht es ab der Stelle at weiter */
interface Find extends Query { hits: Hit[]; now: number; at: number; base: DecorationSet }
export const findKey = new PluginKey<Find>('suche')
/** ask: neue Suche, ein leerer Suchtext beendet sie; now: diesen Treffer zeigen */
type Ask = { ask: Query } | { now: number }

/** Derselbe Treffer nach einer Änderung am Dokument; -1: Es gibt ihn nicht mehr */
function follow(was: Hit, before: Hit[], after: Hit[], map: Mapping): number {
  const box = boxOf(was)
  if (box === undefined) { const from = map.map(was.from, 1); return after.findIndex(h => boxOf(h) === undefined && h.from === from && !h.gone === !was.gone) }
  const pos = map.map(box, 1), i = after.findIndex(h => boxOf(h) === pos && h.from === was.from)
  if (i >= 0) return i
  // Im Textfeld wurde davor geschrieben: der Treffer mit derselben Nummer darin
  const old = before.filter(h => boxOf(h) === box), now = after.filter(h => boxOf(h) === pos)
  return old.length === now.length ? after.indexOf(now[old.indexOf(was)]) : -1
}
const isAt = (h: Hit, sel: EditorState['selection']) => { const box = boxOf(h); return box === undefined ? sel.from === h.from && sel.to === h.to : sel instanceof NodeSelection && sel.from === box }

const marksOf = (hits: Hit[]) => hits.flatMap(h => boxOf(h) === undefined ? [Decoration.inline(h.from, h.to, { class: 'dm-hit' })] : [])
/** Die Färbung nach einer Änderung: Sie rückt mit, und nur, wo sie danach nicht zu den Treffern passt, wird neu gefärbt. Alles neu zu färben hielte das Schreiben bei vielen Treffern auf. */
function repaint(base: DecorationSet, tr: Transaction, doc: Node, hits: Hit[]): DecorationSet {
  // Viele Schritte auf einmal („Alle“): neu färben ist schneller, als jeden Schritt mitzugehen
  if (tr.steps.length > 50) return DecorationSet.create(doc, marksOf(hits))
  const key = (x: { from: number; to: number }) => x.from * 1e7 + x.to, want = new Map<number, Hit>()
  for (const h of hits) if (boxOf(h) === undefined) want.set(key(h), h)
  const set = base.map(tr.mapping, doc), all = set.find(), old = all.filter(d => !want.delete(key(d))), rest = set.remove(old)
  // Eine Färbung, die über eine Absatzgrenze gerückt ist, lässt sich nicht einzeln entfernen
  if (old.length + want.size > 500 || old.length && rest.find().length !== all.length - old.length) return DecorationSet.create(doc, marksOf(hits))
  return rest.add(doc, marksOf([...want.values()]))
}
export const findPlugin = () => new Plugin<Find>({
  key: findKey,
  state: {
    init: () => ({ text: '', hits: [], now: -1, at: 0, base: DecorationSet.empty }),
    apply: (tr, f, _old, state) => {
      const m = tr.getMeta(findKey) as Ask | undefined
      if (m && 'ask' in m) {
        const hits = findAll(state.doc, m.ask), at = state.selection.from, i = hits.findIndex(h => placeOf(h) >= at)
        // Neue Suche: beim ersten Treffer ab der Schreibmarke beginnen
        return { text: m.ask.text, exact: m.ask.exact, word: m.ask.word, hits, now: hits.length ? Math.max(0, i) : -1, at, base: DecorationSet.create(state.doc, marksOf(hits)) }
      }
      if (!f.text) return f
      if (tr.docChanged) {
        const hits = findAll(state.doc, f), was = f.hits[f.now], now = was ? follow(was, f.hits, hits, tr.mapping) : -1
        return { ...f, hits, now, at: tr.mapping.map(was ? placeOf(was) : f.at), base: repaint(f.base, tr, state.doc, hits) }
      }
      if (m) return { ...f, now: m.now }
      // Wer woanders hinklickt, sucht von dort weiter
      if (tr.selectionSet && !(f.hits[f.now] && isAt(f.hits[f.now], state.selection))) return { ...f, now: -1, at: state.selection.from }
      return f
    },
  },
  props: { decorations: state => {
    const f = findKey.getState(state)!, h = f.hits[f.now], more: Decoration[] = []
    if (!f.hits.length) return null
    if (h && boxOf(h) === undefined) more.push(Decoration.inline(h.from, h.to, { class: 'dm-hit-now' }))
    return more.length ? f.base.add(state.doc, more) : f.base
  } },
})
/** Nächster (1) oder voriger (-1) Treffer; am Ende geht es vorn weiter. -1: Es gibt keinen. */
export function stepHit(f: Pick<Find, 'hits' | 'now' | 'at'>, by: 1 | -1): number {
  const n = f.hits.length
  if (!n) return -1
  if (f.now >= 0) return (f.now + by + n) % n
  const i = f.hits.findIndex(h => placeOf(h) >= f.at)
  return by > 0 ? Math.max(0, i) : ((i < 0 ? n : i) - 1 + n) % n
}
/** Ein Treffer im Text eines Textfelds wählt das Textfeld */
export const selectHit = (state: EditorState, h: Hit) => { const box = boxOf(h); return state.tr.setSelection(box !== undefined ? NodeSelection.create(state.doc, box) : TextSelection.create(state.doc, h.from, h.to)).scrollIntoView() }

/** Die Teile eines Treffers ohne den gelöschten Text dazwischen */
function parts(doc: Node, h: Hit): [number, number][] {
  const out: [number, number][] = []
  doc.nodesBetween(h.from, h.to, (n, pos) => {
    if (!n.isInline || has(n, 'del')) return true
    const a = Math.max(pos, h.from), b = Math.min(pos + n.nodeSize, h.to), last = out.at(-1)
    if (last && last[1] === a) last[1] = b; else out.push([a, b])
    return false
  })
  return out
}
/** Ersetzt die Treffer durch by, in der Schrift ihres ersten Zeichens. n: So viele waren es. */
export function replaceHits(tr: Transaction, hits: Hit[], by: string): number {
  let n = 0
  // Von hinten nach vorn: So stimmen die Stellen davor weiter
  for (const h of [...hits].reverse()) {
    if (h.gone) continue
    const list = parts(tr.doc, h), first = list.shift()
    if (!first) continue
    n++
    // Steht es schon so da, entsteht auch beim Nachverfolgen keine Änderung
    if (!list.length && tr.doc.textBetween(...first) === by) continue
    for (const [a, b] of list.reverse()) tr.delete(a, b)
    if (by) tr.replaceWith(...first, tr.doc.type.schema.text(by, tr.doc.resolve(first[0]).nodeAfter!.marks)); else tr.delete(...first)
  }
  return n
}
/**
 * Der nächste Treffer hinter dem gerade ersetzten. Beim Nachverfolgen bleibt der alte Text stehen, und im neuen kann der Suchtext wieder vorkommen;
 * unverändert ist nur der Abstand zum Ende. -1: Es gibt keinen.
 */
export function hitAfter(hits: Hit[], was: Hit, before: Node, after: Node): number {
  const box = boxOf(was), live = (h: Hit | undefined) => !!h && !h.gone
  let i = -1
  if (box === undefined) { const end = after.content.size - (before.content.size - was.to); i = hits.findIndex(h => live(h) && placeOf(h) >= end) }
  return i >= 0 ? i : hits.findIndex(live)
}
