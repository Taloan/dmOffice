// Suchen und Ersetzen im Editor. Zwei Regeln gelten überall:
// 1. Ein regulärer Ausdruck läuft nie im Thread der Seite. Der Suche von CodeMirror wird er nie gegeben; die Stellen und Ersatztexte kommen
//    aus dem eigenen Thread (findGuard.ts) und gelten nur für genau den Text, für den sie berechnet wurden.
// 2. Jeder Befehl (weiter, zurück, ersetzen, alle ersetzen) bekommt Such- und Ersatztext vom Aufrufer, wie sie in diesem Augenblick im Feld
//    stehen. Was zuletzt hervorgehoben oder gezählt wurde, spielt dafür keine Rolle.
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext, searchPanelOpen, setSearchQuery } from '@codemirror/search'
import { EditorSelection, type Extension, RangeSetBuilder, StateEffect, StateField, type Text } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { Checked, findGuard } from './findGuard.ts'
import { type Find, queryOf } from './findRun.ts'

// ---------------- Treffer eines regulären Ausdrucks hervorheben ----------------

/** Stellen im Text (Anfang und Ende hintereinander, aufsteigend); null: keine Hervorhebung */
const setSpots = StateEffect.define<Uint32Array | null>()
interface Spots { at: Uint32Array; /** false: Der Text ist inzwischen anders, die Stellen wandern nur noch mit */ fresh: boolean }
const spots = StateField.define<Spots | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setSpots)) return e.value && { at: e.value, fresh: !tr.docChanged }
    return v && tr.docChanged && v.fresh ? { at: v.at, fresh: false } : v
  },
})
/** Nummer des ersten Treffers, der bei pos oder dahinter beginnt */
export function firstFrom(at: Uint32Array, pos: number): number {
  let a = 0, b = at.length / 2
  while (a < b) { const m = (a + b) >> 1; if (at[2 * m] < pos) a = m + 1; else b = m }
  return a
}
const mark = Decoration.mark({ class: 'cm-searchMatch' }), markSel = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' })
const drawSpots = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = this.build(view) }
  update(u: ViewUpdate) {
    const s = u.state.field(spots)
    if (!s) this.decorations = Decoration.none
    // Bis der Thread den neuen Text durchsucht hat, wandern die Markierungen mit dem Text mit
    else if (!s.fresh) { if (u.docChanged) this.decorations = this.decorations.map(u.changes) }
    else if (s !== u.startState.field(spots) || u.selectionSet || u.viewportChanged) this.decorations = this.build(u.view)
  }
  build(view: EditorView): DecorationSet {
    const s = view.state.field(spots), b = new RangeSetBuilder<Decoration>()
    if (!s?.fresh) return Decoration.none
    let i = 0
    for (const r of view.visibleRanges) {
      // Ein Treffer kann vor dem sichtbaren Teil beginnen; Treffer überlappen nicht
      i = Math.max(i, firstFrom(s.at, r.from) - 1)
      for (; 2 * i < s.at.length && s.at[2 * i] < r.to; i++) {
        const from = s.at[2 * i], to = s.at[2 * i + 1]
        if (to > from) b.add(from, to, view.state.selection.ranges.some(x => x.from === from && x.to === to) ? markSel : mark)
      }
    }
    return b.finish()
  }
}, { decorations: v => v.decorations })
/** Gehört in jeden Zustand des Editors */
export const spotMarks: Extension = [spots, drawSpots]

// ---------------- Schlichter Text: die Suche von CodeMirror ----------------

/** Ist der reguläre Ausdruck gültig? (Schlichter Text ist es immer) */
export const validFind = (f: Find) => !f.text || queryOf(f).valid
const NOTHING: Find = { text: '', replace: '', matchCase: false, regexp: false, word: false }
/** Suche in CodeMirror setzen. Ein regulärer Ausdruck kommt hier nie an: Statt seiner gilt dort keine Suche. show: Treffer hervorheben */
function setPlain(view: EditorView, f: Find, show: boolean) {
  const q = queryOf(f.regexp ? NOTHING : f)
  if (show && !searchPanelOpen(view.state)) openSearchPanel(view)
  if (!getSearchQuery(view.state).eq(q)) view.dispatch({ effects: setSearchQuery.of(q) })
}
/** Treffer schlichten Texts zählen, höchstens max (danach ist die Zahl nur „mehr als“) */
function countPlain(view: EditorView, f: Find, max: number): { n: number; more: boolean; at: number } {
  const q = queryOf(f)
  if (!q.valid || f.regexp) return { n: 0, more: false, at: 0 }
  const sel = view.state.selection.main
  let n = 0, at = 0
  const cur = q.getCursor(view.state)
  for (let x = cur.next(); !x.done; x = cur.next()) {
    n++
    if (x.value.from === sel.from && x.value.to === sel.to) at = n
    if (n >= max) return { n, more: true, at }
  }
  return { n, more: false, at }
}

// ---------------- Die Steuerung ----------------

/** Anzeige im Suchfeld. at: der wievielte Treffer markiert ist (0: keiner). bad: ungültiger Ausdruck. slow: zu aufwendig. off: Der eigene Thread
 * startet nicht. wait: wird gerade gesucht */
export interface Hits { n: number; more: boolean; at: number; bad?: boolean; slow?: boolean; off?: boolean; wait?: boolean }
const NONE: Hits = { n: 0, more: false, at: 0 }
/** Ab dieser Länge zählt der eigene Thread auch die Treffer von schlichtem Text */
const BIG_FIND = 2_000_000
/** Mehr Stellen werden beim Ersetzen zu einer einzigen Änderung zusammengefasst */
const MANY = 20_000
/** Wird während eines Befehls immer weiter getippt, gibt er nach so vielen Anläufen auf */
const TRIES = 8

export interface Finder {
  /** Suchfeld offen: hervorheben und zählen. Nach jeder Änderung von Suchfeld, Text oder Auswahl aufrufen. null: Suchfeld zu */
  update(f: Find | null): void
  /** Nächster (1) oder vorheriger (-1) Treffer */
  go(f: Find, dir: 1 | -1): Promise<boolean>
  /** Markierten Treffer ersetzen und zum nächsten gehen; ist keiner markiert, nur hingehen */
  replaceOne(f: Find): Promise<boolean>
  replaceAll(f: Find): Promise<boolean>
  stop(): void
}

export function createFinder(o: { view: () => EditorView | null; guard: Pick<ReturnType<typeof findGuard>, 'check' | 'stop'>; onHits: (h: Hits) => void; delay?: number }): Finder {
  const delay = o.delay ?? 150
  /** Letztes Ergebnis zu einem Ausdruck und genau diesem Text */
  let last: { key: string; doc: Text; r: Checked } | null = null
  /** Suche, deren Treffer gerade angezeigt werden */
  let shown = '', timer: ReturnType<typeof setTimeout> | undefined, turn = 0, soon = false
  const keyOf = (f: Find) => JSON.stringify([f.text, f.matchCase, f.word, f.regexp])
  const known = (key: string, doc: Text) => last?.key === key && last.doc === doc ? last.r : null
  const dropSpots = (v: EditorView) => { if (v.state.field(spots, false)) v.dispatch({ effects: setSpots.of(null) }) }
  const tell = (v: EditorView, r: Checked) => {
    if (r.verdict !== 'ok') { o.onHits({ ...NONE, slow: r.verdict === 'slow', off: r.verdict === 'failed' }); return }
    const sel = v.state.selection.main, i = r.at ? firstFrom(r.at, sel.from) : -1
    o.onHits({ n: r.n, more: false, at: r.at && r.at[2 * i] === sel.from && r.at[2 * i + 1] === sel.to ? i + 1 : 0 })
  }
  const show = (v: EditorView, r: Checked) => {
    const at = r.verdict === 'ok' ? r.at ?? null : null, now = v.state.field(spots, false)
    if (at ? now?.at !== at || !now.fresh : now) v.dispatch({ effects: setSpots.of(at) })
    tell(v, r)
  }
  const update = (f: Find | null) => {
    clearTimeout(timer)
    const v = o.view(), mine = ++turn
    if (!v) return
    if (!f) { shown = ''; dropSpots(v); if (searchPanelOpen(v.state)) closeSearchPanel(v); return }
    const doc = v.state.doc, key = keyOf(f), other = shown !== key, big = doc.length > BIG_FIND
    shown = key
    setPlain(v, f, true)
    if (!f.text || !validFind(f)) { dropSpots(v); o.onHits({ ...NONE, bad: !!f.text }); return }
    if (!f.regexp) {
      dropSpots(v)
      if (!big) { timer = setTimeout(() => { if (o.view() === v) o.onHits(countPlain(v, f, 2000)) }, delay); return }
    }
    const have = known(key, doc)
    if (have) { if (f.regexp) show(v, have); else tell(v, have); return }
    // Andere Suche: Die bisherigen Treffer gehören nicht dazu. Nur anderer Text (es wird getippt): Sie bleiben stehen, bis die neuen da sind
    if (other) { dropSpots(v); o.onHits({ ...NONE, wait: true }) }
    timer = setTimeout(() => {
      void o.guard.check(doc, doc.length, () => doc.toString(), f, () => mine === turn, f.regexp ? 'list' : 'count').then(r => {
        if (mine !== turn || o.view() !== v || v.state.doc !== doc) return
        // Ohne eigenen Thread sucht der Editor schlichten Text selbst; ein regulärer Ausdruck läuft dann gar nicht
        if (r.verdict === 'failed' && !f.regexp) { o.onHits(countPlain(v, f, 500)); return }
        last = { key, doc, r }
        if (f.regexp) show(v, r); else tell(v, r)
      })
    }, soon ? 0 : other ? delay : delay * 2.5)
    soon = false
  }

  /** Einen regulären Ausdruck am jetzigen Text ausführen lassen und das Ergebnis anwenden. Ändert sich Text oder Auswahl unterdessen, von vorn */
  const withMatches = async (f: Find, want: 'list' | 'all' | 'one', use: (v: EditorView, r: Checked & { at: Uint32Array }) => boolean): Promise<boolean> => {
    const v = o.view(), key = keyOf(f)
    for (let i = 0; v && i < TRIES; i++) {
      const doc = v.state.doc, { from, to } = v.state.selection.main, have = want === 'list' ? known(key, doc) : null
      const r = have ?? await o.guard.check(doc, doc.length, () => doc.toString(), f, () => o.view()?.state.doc === doc, want === 'one' ? { from, to } : want)
      if (o.view() !== v) return false
      const sel = v.state.selection.main
      if (v.state.doc !== doc || want === 'one' && (sel.from !== from || sel.to !== to)) continue
      if (want === 'list') last = { key, doc, r }
      if (r.verdict !== 'ok') { tell(v, r); return false }
      return !!r.n && !!r.at && use(v, r as Checked & { at: Uint32Array })
    }
    return false
  }
  const select = (v: EditorView, from: number, to: number) => {
    const range = EditorSelection.range(from, to)
    v.dispatch({ selection: range, effects: EditorView.scrollIntoView(range, { y: 'nearest', yMargin: 40 }), userEvent: 'select.search' })
  }
  const usable = (f: Find) => !!f.text && validFind(f)

  return {
    update,
    async go(f, dir) {
      const v = o.view()
      if (!v || !usable(f)) return false
      if (!f.regexp) { setPlain(v, f, searchPanelOpen(v.state)); return (dir > 0 ? findNext : findPrevious)(v) }
      return withMatches(f, 'list', (v, r) => {
        const sel = v.state.selection.main, n = r.n
        let i = firstFrom(r.at, dir > 0 ? sel.to : sel.from)
        // Vorwärts nicht noch einmal derselbe (leere) Treffer; rückwärts der letzte, der vor der Auswahl beginnt; am Rand geht es auf der anderen Seite weiter
        if (dir > 0) { if (i < n && r.at[2 * i] === sel.from && r.at[2 * i + 1] === sel.to) i++; i %= n } else i = (i - 1 + n) % n
        select(v, r.at[2 * i], r.at[2 * i + 1])
        return true
      })
    },
    async replaceOne(f) {
      const v = o.view()
      if (!v || v.state.readOnly || !usable(f)) return false
      soon = true
      if (!f.regexp) { setPlain(v, f, searchPanelOpen(v.state)); return replaceNext(v) }
      return withMatches(f, 'one', (v, r) => {
        if (v.state.readOnly) return false
        const { from, to } = v.state.selection.main, n = r.n, insert = r.inserts?.[0]
        const i = firstFrom(r.at, from)
        if (insert === undefined) { const j = i % n; select(v, r.at[2 * j], r.at[2 * j + 1]); return true }
        const next = (i + 1) % n, text = v.state.toText(insert), shift = text.length - (to - from)
        const a = r.at[2 * next], b = r.at[2 * next + 1], selection = n === 1 ? EditorSelection.cursor(from + text.length) : a > from || a === from && next > i ? EditorSelection.range(a + shift, b + shift) : EditorSelection.range(a, b)
        v.dispatch({ changes: { from, to, insert: text }, selection, scrollIntoView: true, userEvent: 'input.replace' })
        return true
      })
    },
    async replaceAll(f) {
      const v = o.view()
      if (!v || v.state.readOnly || !usable(f)) return false
      soon = true
      if (!f.regexp) { setPlain(v, f, searchPanelOpen(v.state)); return replaceAll(v) }
      return withMatches(f, 'all', (v, r) => {
        if (v.state.readOnly || !r.inserts) return false
        const { at, n, inserts } = r, doc = v.state.doc
        if (n <= MANY) v.dispatch({ changes: inserts.map((insert, i) => ({ from: at[2 * i], to: at[2 * i + 1], insert })), userEvent: 'input.replace.all' })
        else {
          // Sehr viele Stellen als eine Änderung: Hunderttausende einzelne hielten die Seite an
          const old = doc.toString(), parts: string[] = [], first = at[0], end = at[2 * n - 1]
          for (let i = 0, p = first; i < n; i++) { parts.push(old.slice(p, at[2 * i]), inserts[i]); p = at[2 * i + 1] }
          v.dispatch({ changes: { from: first, to: end, insert: parts.join('') }, userEvent: 'input.replace.all' })
        }
        return true
      })
    },
    stop() { clearTimeout(timer); turn++; o.guard.stop() },
  }
}
