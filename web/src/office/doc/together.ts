// Gemeinsames Bearbeiten eines Dokuments (docs/office-gemeinsam.md). Ausgetauscht werden die Einzelschritte von ProseMirror, für rechnende
// Tabellen CalcStep mit den Schritten der Tabelle. Verbindung, Reihenfolge und Speichern: ../session.ts.
// Kommt ein fremder Schritt an, nimmt das Gerät seine offenen zurück, wendet den fremden an und setzt die eigenen angepasst wieder darauf
// (Verfahren von prosemirror-collab). Der bestätigte Stand wird getrennt geführt: Nur er zählt für die Datei und für alle anderen.
import { Fragment, type Mark, type Node, Slice } from 'prosemirror-model'
import { Plugin, type EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { isHistoryTransaction } from 'prosemirror-history'
import { fixTables, tableEditing } from 'prosemirror-tables'
import { AddMarkStep, AddNodeMarkStep, AttrStep, DocAttrStep, type Mappable, ReplaceAroundStep, ReplaceStep, Step, StepMap, Transform } from 'prosemirror-transform'
import type { Op } from '../table.ts'
import { COLORS, initialsOf } from '../people.ts'
import { type Options, SEND_MAX, Session, type Written } from '../session.ts'
import { CalcStep, changesFor, followAll } from './calc.ts'
import { publicJson, splitTwins, uniqueIds } from './calcTools.ts'
import { contentStep } from './diff.ts'
import { type DocFile, type Files, okFile, readDoc, usedFiles, writeDoc } from './format.ts'
import { KindStep } from './kind.ts'
import { schema } from './schema.ts'
import { alike, commentChanges, type Comments, noStrays, strayMarks } from './commentStore.ts' // [feature:doccomments]

/** Ändert sich die Bedeutung der Schritte oder kommt im Schema ein Knoten, eine Marke oder ein Attribut dazu, steigt die Nummer: Alte und neue Oberflächen arbeiten dann nie zusammen an einer Datei. */
const EARLIER: string = 'dmdoc/1'
const WITH_PARA: string = EARLIER
const WITH_FONTS: string = WITH_PARA
const WITH_STYLES: string = WITH_FONTS
const WITH_TABLES: string = WITH_STYLES
const WITH_BANDS: string = WITH_TABLES
const WITH_NUMBERS: string = WITH_BANDS
const WITH_SHAPES: string = WITH_NUMBERS
const WITH_NOTES: string = WITH_SHAPES
const WITH_SECTIONS: string = WITH_NOTES
const WITH_FLOW: string = WITH_SECTIONS
export const DOC_FORMAT = WITH_FLOW
/** Kennzeichnet Transaktionen mit Schritten anderer. Sie gelten schon und werden nicht noch einmal gesendet. own: so viele eigene offene wurden dabei angepasst */
export const REMOTE = 'dmRemote'
export const remote = (tr: Transaction) => tr.getMeta(REMOTE) as { own: number } | undefined
const N = schema.nodes
// [feature:doccomments]
/** Unter dieser Nummer tauscht die Oberfläche ihre Schritte aus: DOC_FORMAT, angehoben um das, was nicht das Schema, sondern nur die Schritte ändert.
 *  Der Schritt je Kommentar (dmComment statt der ganzen Liste am Dokument) hebt jede Nummer um 9, der Schritt für Art und Angaben eines Absatzes (dmKind, kind.ts) um eine weitere: Ohne die Teile darüber ist es dmdoc/11, und kommt später einer von ihnen dazu, liegt die Nummer wieder höher.
 *  Ein fester Wert für alle Zusammenstellungen ließe eine ältere Oberfläche ohne diese Teile an derselben Datei mitarbeiten. */
export const STEP_FORMAT = 'dmdoc/' + (Number(DOC_FORMAT.slice(6)) + 10)
// [/feature:doccomments]

// ---------------- Schritte lesen ----------------

type Check = string | ((v: unknown) => void) | undefined
const okAttrs = (spec: Record<string, { validate?: unknown }> | undefined, attrs: Record<string, unknown>) => {
  for (const [k, a] of Object.entries(spec ?? {})) {
    const c = a.validate as Check, v = attrs[k]
    if (typeof c === 'function') c(v); else if (c && !c.split('|').includes(v === null ? 'null' : typeof v)) throw new RangeError('Ungültig: ' + k)
  }
}
const okMark = (m: Mark) => okAttrs(m.type.spec.attrs, m.attrs)
/** Schritt auf ein Dokument anwenden; null: passt nicht oder ist ungültig */
function play(step: Step, doc: Node): Node | null {
  try {
    if (step instanceof AddMarkStep || step instanceof AddNodeMarkStep) okMark(step.mark)
    if (step instanceof AddNodeMarkStep && !doc.resolve(step.pos).parent.type.allowsMarkType(step.mark.type)) return null
    const { doc: next } = step.apply(doc)
    if (!next) return null
    if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) okRange(step, next)
    else { const at = step instanceof AttrStep || step instanceof KindStep || step instanceof CalcStep ? next.nodeAt(step.pos) : next; if (at) okAttrs(at.type.spec.attrs, at.attrs) }
    return next
  } catch { return null }
}
/** Geänderte Stelle samt allem darin */
function okRange(step: Step, doc: Node) {
  let from = Infinity, to = -1
  step.getMap().forEach((_a, _b, x, y) => { from = Math.min(from, x); to = Math.max(to, y) })
  if (to < 0) return
  const $from = doc.resolve(from), depth = $from.sharedDepth(to), parent = $from.node(depth), start = $from.start(depth)
  if (!parent.type.validContent(parent.content)) throw new RangeError('Inhalt')
  parent.forEach((n, at) => { if (start + at < to && start + at + n.nodeSize > from) n.check() })
}
interface Parcel { steps: unknown[]; files: Files }
function unpack(data: string): Parcel {
  try {
    const x = JSON.parse(data) as { s?: unknown; f?: unknown } | null, files: Files = {}
    if (x?.f && typeof x.f === 'object') for (const [id, f] of Object.entries(x.f as Record<string, DocFile>)) if (okFile(id, f)) files[id] = { name: f.name, mime: f.mime, data: f.data }
    return { steps: Array.isArray(x?.s) ? x.s : [], files }
  } catch { return { steps: [], files: {} } }
}
/** Eine Sendung anwenden. Ungültiges fällt weg, auf jedem Gerät gleich. */
function applyAll(doc: Node, list: unknown[]): { doc: Node; steps: Step[] } {
  const steps: Step[] = []
  for (const j of list) {
    let step: Step
    try { step = Step.fromJSON(schema, j as object) } catch { continue }
    const next = play(step, doc)
    if (next) { doc = next; steps.push(step) }
  }
  return { doc, steps }
}

// ---------------- Wertfelder in Schritten ----------------

const hasField = (f: Fragment) => { let found = false; f.descendants(n => { if (n.type === N.value) found = true; return !found }); return found }
const moveFields = (f: Fragment, to: (id: string, cell: string) => string): Fragment => {
  const out: Node[] = []
  f.forEach(n => { const cell = n.type === N.value ? to(n.attrs.table, n.attrs.cell) : ''; out.push(n.type === N.value ? cell === n.attrs.cell ? n : N.value.create({ ...n.attrs, cell }, null, n.marks) : n.childCount ? n.copy(moveFields(n.content, to)) : n) })
  return Fragment.from(out)
}
const cellAfter = (mapping: Mappable) => (id: string, cell: string) => cell && (followAll(cell, changesFor(mapping, id)) ?? '')
/** Fügt ein anderer inzwischen Zeilen oder Spalten ein, zeigt ein Wertfeld in einem eigenen Schritt weiter auf seine Zelle. */
class FieldReplace extends ReplaceStep {
  map(mapping: Mappable): ReplaceStep | null {
    const r = super.map(mapping)
    if (!r || !hasField(r.slice.content)) return r && follows(r)
    return follows(new ReplaceStep(r.from, r.to, new Slice(moveFields(r.slice.content, cellAfter(mapping)), r.slice.openStart, r.slice.openEnd), (r as unknown as { structure: boolean }).structure))
  }
  invert(doc: Node): ReplaceStep { return follows(super.invert(doc)) }
  /** Beim Aufräumen eines langen Verlaufs mit vielen fremden Schritten hängt prosemirror-history benachbarte Einträge in falscher Reihenfolge aneinander:
   *  Rückgängig nähme dann fremden Text weg und setzte eigenen an seine Stelle, am Ende des Dokuments läge die Stelle außerhalb. Deshalb bleibt hier jeder Schritt für sich. */
  merge(): null { return null }
}
class FieldAttr extends AttrStep {
  declare table: string
  map(mapping: Mappable): AttrStep | null { const r = super.map(mapping); return r && followsCell(new AttrStep(r.pos, r.attr, cellAfter(mapping)(this.table, this.value)), this.table) }
  invert(doc: Node): AttrStep { return followsCell(super.invert(doc), this.table) }
}
const follows = (s: ReplaceStep): ReplaceStep => Object.setPrototypeOf(s, FieldReplace.prototype)
const followsCell = (s: AttrStep, table: string): AttrStep => Object.assign(Object.setPrototypeOf(s, FieldAttr.prototype), { table })
/** Vor dem Anwenden eigener Transaktionen: Auch Verlauf und Anpassen arbeiten dann mit diesen Schritten. */
function prepare(tr: Transaction) {
  tr.steps.forEach((s, i) => {
    if (s instanceof FieldReplace || s instanceof FieldAttr) return
    if (s instanceof ReplaceStep) follows(s)
    else if (s instanceof AttrStep && s.attr === 'cell') { const n = tr.docs[i].nodeAt(s.pos); if (n?.type === N.value) followsCell(s, n.attrs.table) }
  })
}

// ---------------- Andere Benutzer ----------------

/** Auswahl eines anderen Fensters: im Text (from, to, head) oder in einer rechnenden Tabelle */
export interface Peer { id: string; name: string; initials: string; color: string; at: { anchor: number; head: number } | null; calc: { id: string; box: { r1: number; c1: number; r2: number; c2: number } } | null; /** Zählt, wie oft er sich bewegt oder geschrieben hat */ turn: number; /** eigenes weiteres Fenster */ self?: boolean }
interface Mark_ { anchor: number; head: number }
/** Stellen gelten auf dem bestätigten Stand nach Sendung v */
type Sel = { v: number; a: number; h: number } | { v: number; c: string; b: number[] }
const isPlace = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0
export function readSelection(sel: string | null): Sel | null {
  try {
    const x = JSON.parse(sel ?? 'null') as Record<string, unknown> | null
    if (!x || !isPlace(x.v)) return null
    if (typeof x.c === 'string') return Array.isArray(x.b) && x.b.length === 4 && x.b.every(isPlace) && x.b[0] <= x.b[2] && x.b[1] <= x.b[3] ? { v: x.v, c: x.c, b: x.b as number[] } : null
    return isPlace(x.a) && isPlace(x.h) ? { v: x.v, a: x.a, h: x.h } : null
  } catch { return null }
}
/** So viele Sendungen reichen, um eine etwas ältere Auswahl auf den jetzigen Stand zu bringen */
const LOG = 400

// ---------------- Sitzung ----------------

/** Der Editor (oder ein Test): hält den angezeigten Stand samt Verlauf */
export interface Host { state(): EditorState; dispatch(tr: Transaction): void }
export interface DocOptions extends Options {
  host: Host
  /** Ganzer Stand: beim Öffnen und wenn die Datei neu geladen wurde */
  onLoad: (doc: Node, files: Files) => void
  /** Neue Bilder von anderen */
  onFiles?: (files: Files) => void
  /** Schritte anderer an einer rechnenden Tabelle, passend zum angezeigten Stand: eigene Auswahl darin mitführen */
  onCalc?: (id: string, ops: Op[]) => void
}
interface Own { step: Step; before: Node }

/** Unterschied zweier Stände als Schritte: der Inhalt und jede Angabe am Dokument (Seite, Kommentare, Vorlagen, Kopf- und Fußzeilen und was später dazukommt). Nach ihnen steht genau to da; leer: Beide sind gleich.
 *  Vorlagen und Zeilen vergleicht es im Einzelnen, damit Gleichzeitiges bleibt. whole: jede Angabe im Ganzen, das lässt sich immer genau zurücknehmen. */
export function changes(from: Node, to: Node, whole = false): Step[] {
  if (from.eq(to)) return []
  const out: Step[] = []
  let now = from
  const go = (s: Step | null) => { const next = s?.apply(now).doc; if (next) { out.push(s!); now = next } }
  const rest = () => Object.keys(to.attrs).filter(k => JSON.stringify(now.attrs[k]) !== JSON.stringify(to.attrs[k]))
  go(contentStep(now, to))
  if (!whole) {
    // [feature:doccomments]
    // Kommentare einzeln. Stimmt danach alles bis auf die Reihenfolge der Namen, gilt die Liste als gleich und wird nicht noch im Ganzen gesetzt.
    if (rest().includes('comments')) {
      commentChanges(now.attrs.comments as Comments | null, to.attrs.comments as Comments | null).forEach(go)
      if (alike(now.attrs.comments, to.attrs.comments)) now = now.type.create({ ...now.attrs, comments: to.attrs.comments }, now.content, now.marks)
    }
    // [/feature:doccomments]
  }
  for (const k of rest()) go(new DocAttrStep(k, to.attrs[k]))
  return out
}

/** Einen eigenen Schritt zurücknehmen, den noch niemand hat */
const undone = (x: Own): Step => {
  return x.step.invert(x.before)
}

export class DocCollab extends Session<DocOptions> {
  files: Files = {}
  /** Für Tests: So oft ließ sich ein Schritt nicht genau zurücknehmen */
  repairs = 0
  private confirmed!: Node
  /** Offene Schritte, die ersten sent davon sind unterwegs */
  private own: Own[] = []
  private flight: { key: string; sent: number; data: string } | null = null
  private incoming: Step[] = []
  private log: { seq: number; client: string; maps: StepMap[] }[] = []
  /** Auswahl der anderen auf dem bestätigten Stand */
  private marks = new Map<string, { raw: string; at: Mark_ | null; calc: Peer['calc']; turn: number }>()
  private lastSel: string | null = null

  get unsent() { return !!this.flight || this.own.length > 0 }
  protected get sentKey() { return this.flight?.key }

  // ---------------- Eigene Änderungen ----------------

  /** Für dispatchTransaction: Transaktion anwenden, eigene Schritte merken und senden */
  apply(state: EditorState, tr: Transaction): EditorState {
    if (!remote(tr)) prepare(tr)
    const r = state.applyTransaction(tr)
    let changed = false
    for (const x of r.transactions) if (!remote(x) && x.docChanged) { prepare(x); changed = true; x.steps.forEach((step, i) => this.own.push({ step, before: x.docs[i] })) }
    if (changed) queueMicrotask(() => { this.o.onChange(); void this.send() })
    if (isHistoryTransaction(tr)) queueMicrotask(() => this.tidy())
    return r.state
  }
  /** Nach Rückgängig und Wiederholen: Angehängte Schritte kennt der Verlauf dort nur halb und käme beim Anpassen aus dem Tritt, deshalb als eigene Transaktion. */
  private tidy() {
    // [feature:doccomments]
    // Zurückgeholter Text trägt womöglich die Markierung eines Kommentars, den ein anderer inzwischen gelöscht hat
    for (const make of [fixTables, splitTwins, (state: EditorState) => strayMarks(state)]) { const tr = this.canEdit && make(this.o.host.state()); if (tr && tr.docChanged) this.o.host.dispatch(tr.setMeta('addToHistory', false)) }
    // [feature:doccomments:else]
    // for (const make of [fixTables, splitTwins]) { const tr = this.canEdit && make(this.o.host.state()); if (tr && tr.docChanged) this.o.host.dispatch(tr.setMeta('addToHistory', false)) }
    // [/feature:doccomments]
  }
  addFile(id: string, f: DocFile) { this.files = { ...this.files, [id]: f } }

  protected load(text: string) {
    const d = readDoc(text)
    this.files = { ...d.files }; this.confirmed = d.doc; this.own = []; this.flight = null; this.incoming = []; this.log = []; this.marks.clear()
    this.o.onLoad(d.doc, this.files)
  }
  protected parcel(key: () => string) {
    if (!this.flight) {
      let size = 0, n = 0
      while (n < this.own.length && (n === 0 || size < SEND_MAX)) { size += JSON.stringify(this.own[n].step).length; n++ }
      this.flight = { key: key(), sent: n, data: '' }
    }
    const steps = this.own.slice(0, this.flight.sent).map(x => x.step), want = new Set<string>()
    for (const s of steps) if (s instanceof ReplaceStep || s instanceof ReplaceAroundStep) s.slice.content.descendants(n => { if (n.type === N.image) want.add(n.attrs.file) })
    // Bilder, die der bestätigte Stand nicht enthält, kennen die anderen vielleicht nicht (mehr)
    if (want.size) usedFiles(this.confirmed).forEach(x => want.delete(x))
    const files = Object.fromEntries([...want].flatMap(x => this.files[x] ? [[x, this.files[x]]] : []))
    this.flight.data = JSON.stringify({ s: steps, ...(Object.keys(files).length ? { f: files } : {}) })
    return { key: this.flight.key, data: this.flight.data }
  }

  // ---------------- Austausch ----------------

  /** Schritte auf den bestätigten Stand anwenden, dieselben auf jedem Gerät */
  private confirm(data: string, key: string): Step[] {
    const { steps, files } = unpack(data), fresh = Object.fromEntries(Object.entries(files).filter(([id]) => !this.files[id]))
    if (Object.keys(fresh).length) { this.files = { ...this.files, ...fresh }; this.o.onFiles?.(this.files) }
    const r = applyAll(this.confirmed, steps), client = key.split(':')[0], maps = r.steps.map(s => s.getMap())
    this.confirmed = r.doc
    this.log.push({ seq: this.seq + 1, client, maps }); if (this.log.length > LOG) this.log.shift()
    this.marks.forEach((m, id) => { if (id === client) m.turn++; m.at &&= this.moveMark(m.at, maps, id === client) })
    return r.steps
  }
  protected landed() {
    this.settle()
    this.confirm(this.flight!.data, this.client + ':')
    this.own = this.own.slice(this.flight!.sent); this.flight = null
    if (!this.own.length) this.level()
  }
  /** Nichts Eigenes ist mehr offen: Der angezeigte Stand muss der bestätigte sein. Weicht er ab, gilt der bestätigte, denn ihn haben alle. */
  private level() {
    const { doc, tr } = this.o.host.state(), list = changes(doc, this.confirmed)
    if (!list.length) { this.confirmed = doc; return }
    this.repairs++
    for (const s of list) tr.step(s)
    this.o.host.dispatch(tr.setMeta(REMOTE, { own: 0 }).setMeta('addToHistory', false))
  }
  protected drop() { if (this.flight) { this.own = this.own.slice(this.flight.sent); this.flight = null } }
  protected merge(data: string, key: string) { this.incoming.push(...this.confirm(data, key)) }
  protected merged() { this.settle() }

  /** Schritte anderer anzeigen: offene eigene zurücknehmen, fremde anwenden, eigene angepasst wieder darauf */
  private settle() {
    const theirs = this.incoming
    if (!theirs.length) return
    this.incoming = []
    const state = this.o.host.state(), tr = state.tr, fields: { pos: number; table: string; cell: string }[] = []
    let own = this.own, exact = true, done = tr
    const start = own.length ? own[0].before : state.doc
    for (let i = own.length - 1; i >= 0 && exact; i--) exact = !tr.maybeStep(undone(own[i])).failed
    if (!exact || own.length && !tr.doc.eq(start)) {
      // Nicht genau zurückzunehmen: die offenen Änderungen neu bilden, aus dem Unterschied der beiden Stände
      this.repairs++
      const fresh = state.tr
      own = []
      for (const whole of [false, true]) {
        const list: Own[] = [], back = new Transform(state.doc)
        let at = start
        const steps = changes(start, state.doc, whole)
        for (const step of steps) { list.push({ step, before: at }); at = step.apply(at).doc! }
        for (const x of [...list].reverse()) if (back.maybeStep(undone(x)).failed) break
        if (back.doc.eq(start)) { own = list; for (const s of back.steps) fresh.step(s); break }
      }
      this.rebase(fresh, own, theirs, fields)
      if (this.flight) this.flight.sent = Math.min(this.flight.sent, this.own.length)
      fresh.setMeta(REMOTE, { own: this.own.length }).setMeta('addToHistory', false)
      done = fresh
    } else {
      const n = own.length
      this.rebase(tr, own, theirs, fields)
      // Die Schreibmarke bleibt vor Text stehen, den ein anderer genau an ihr einfügt
      if (state.selection instanceof TextSelection) {
        const { anchor, head } = state.selection, at = (p: number) => tr.doc.resolve(tr.mapping.map(p, -1))
        tr.setSelection(TextSelection.between(at(anchor), at(head), -1))
        ;(tr as unknown as { updated: number }).updated &= ~1
      }
      if (state.storedMarks) tr.setStoredMarks(state.storedMarks)
      tr.setMeta('rebased', n).setMeta(REMOTE, { own: n }).setMeta('addToHistory', false)
    }
    this.o.host.dispatch(done)
    if (!this.own.length) this.level()
    if (this.o.onCalc) for (const id of new Set(theirs.flatMap(s => s instanceof CalcStep ? [s.id] : []))) this.o.onCalc(id, changesFor(done.mapping, id).flatMap(c => c.ops))
    // Wertfelder anderer auf Zellen, die ein eigener offener Schritt verschoben hat
    const now = this.o.host.state(), fix = now.tr
    for (const f of fields) { const n = now.doc.nodeAt(f.pos); if (n?.type === N.value && n.attrs.table === f.table && n.attrs.cell !== f.cell) fix.setNodeAttribute(f.pos, 'cell', f.cell) }
    if (fix.docChanged) this.o.host.dispatch(fix.setMeta('addToHistory', false))
  }
  private rebase(tr: Transaction, own: Own[], theirs: Step[], fields: { pos: number; table: string; cell: string }[]) {
    const first = tr.steps.length, moves = own.some(x => x.step instanceof CalcStep && x.step.ops.some(o => o.t === 'ins' || o.t === 'del' || o.t === 'sort'))
    for (const s of theirs) tr.step(s)
    const after = tr.steps.length, found = new Map<number, Node>()
    if (moves) theirs.forEach((s, i) => {
      const rest = tr.mapping.slice(first + i + 1, after)
      if (s instanceof AttrStep && s.attr === 'cell') { const p = rest.map(s.pos), n = tr.doc.nodeAt(p); if (n?.type === N.value) found.set(p, n) }
      s.getMap().forEach((_a, _b, from, to) => { const a = rest.map(from, -1), b = rest.map(to, 1); if (b > a) tr.doc.nodesBetween(a, b, (n, p) => { if (n.type === N.value) found.set(p, n) }) })
    })
    const kept: Own[] = [], sent = this.flight?.sent ?? 0
    let left = 0
    own.forEach((x, i) => {
      const step = x.step.map(tr.mapping.slice(own.length - i)), before = tr.doc
      if (!step || tr.maybeStep(step).failed) return
      ;(tr.mapping as unknown as { setMirror(a: number, b: number): void }).setMirror(own.length - i - 1, tr.steps.length - 1)
      kept.push({ step, before }); if (i < sent) left++
    })
    this.own = kept
    if (this.flight) this.flight.sent = left
    found.forEach((n, p) => {
      const mine = tr.mapping.slice(after), at = mine.mapResult(p)
      if (!at.deleted && n.attrs.cell) fields.push({ pos: at.pos, table: n.attrs.table, cell: cellAfter(mine)(n.attrs.table, n.attrs.cell) })
    })
  }

  // ---------------- Datei ----------------

  private file(doc: Node): Written { const pub = publicJson(doc); return { text: writeDoc({ doc, files: this.files }), ...(pub ? { public: pub } : {}) } }
  protected confirmedFile() { return this.file(this.confirmed) }
  protected shownFile() { return this.file(this.o.host.state().doc) }
  protected fold(text: string, steps: string[]): Written {
    const d = readDoc(text), files = { ...d.files }
    let doc = d.doc
    for (const s of steps) { const x = unpack(s); Object.assign(files, { ...x.files, ...files }); doc = applyAll(doc, x.steps).doc }
    const pub = publicJson(doc)
    return { text: writeDoc({ doc, files }), ...(pub ? { public: pub } : {}) }
  }

  // ---------------- Auswahl ----------------

  private moveMark(m: Mark_, maps: StepMap[], author: boolean): Mark_ {
    // Eigener Text schiebt die Marke seines Verfassers vor sich her, fremder nicht
    const go = (p: number) => maps.reduce((x, map) => map.map(x, author ? 1 : -1), p)
    return { anchor: go(m.anchor), head: go(m.head) }
  }
  /** Eigene Auswahl melden: im Text oder in einer rechnenden Tabelle. Nicht beim Ansehen: Dem bereinigten Stand fehlen Spalten, die Stelle wäre falsch. */
  place(sel: { anchor: number; head: number } | { calc: string; box: { r1: number; c1: number; r2: number; c2: number } } | null) {
    let x: Sel | null = null
    if (!this.write) sel = null
    if (sel && 'calc' in sel) x = { v: 0, c: sel.calc, b: [sel.box.r1, sel.box.c1, sel.box.r2, sel.box.c2] }
    else if (sel) { const back = (p: number) => Math.min(this.confirmed.content.size, [...this.own].reverse().reduce((q, o) => o.step.getMap().invert().map(q, -1), p)); x = { v: 0, a: back(sel.anchor), h: back(sel.head) } }
    // Auch neu melden, wenn jemand dazukommt oder viele Schritte vergangen sind: Andere rechnen die Stelle nur ein Stück weit um
    const text = x && JSON.stringify(x) + Math.floor(this.seq / (LOG / 4)) + this.people.map(p => p.client).sort().join()
    if (text === this.lastSel) return
    this.lastSel = text
    this.select(x && JSON.stringify({ ...x, v: this.seq }))
  }
  /** Die anderen Fenster mit ihrer Stelle im angezeigten Stand */
  peers(): Peer[] {
    const seen = new Set<string>(), size = this.o.host.state().doc.content.size
    const out = this.people.filter(p => p.client !== this.client).map((p): Peer => {
      seen.add(p.client)
      let m = this.marks.get(p.client)
      if (!m || m.raw !== (p.sel ?? '')) {
        const s = readSelection(p.sel), log = s && s.v < this.seq ? this.log.filter(x => x.seq > s.v) : []
        // Noch nicht alle Schritte da, auf die sich die Stelle bezieht: mit der nächsten Lieferung
        m = { raw: s && s.v > this.seq ? '?' : p.sel ?? '', at: null, calc: null, turn: (m?.turn ?? 0) + 1 }
        if (s && 'c' in s) m.calc = { id: s.c, box: { r1: s.b[0], c1: s.b[1], r2: s.b[2], c2: s.b[3] } }
        else if (s && log.length === this.seq - s.v) m.at = log.reduce<Mark_>((at, x) => this.moveMark(at, x.maps, x.client === p.client), { anchor: s.a, head: s.h })
        this.marks.set(p.client, m)
      }
      const shown = m.at && this.moveMark(m.at, this.own.map(x => x.step.getMap()), false), lim = (n: number) => Math.min(size, n)
      return { id: p.client, name: p.name, initials: initialsOf(p.name), color: COLORS[(isPlace(p.color) ? p.color : 0) % COLORS.length], at: shown && { anchor: lim(shown.anchor), head: lim(shown.head) }, calc: m.calc, turn: m.turn, ...(p.me ? { self: true } : {}) }
    })
    for (const id of this.marks.keys()) if (!seen.has(id)) this.marks.delete(id)
    return out
  }
}

// ---------------- Erweiterungen des Editors ----------------

/** Wie tableEditing und uniqueIds. shared: gemeinsam bearbeitet. Passen zwei gleichzeitige Änderungen an einer Tabelle nicht zusammen, gleicht sie nur das Gerät aus, dessen offene Schritte beteiligt sind; sonst käme jede fehlende Zelle mehrfach dazu.
 *  more: weitere Erweiterungen des Editors. Die Pflege der Abschnitte steht dahinter: Das Nachverfolgen holt einen gelöschten Wechsel zurück, bevor sie etwas daran ändert. */
export function tidyPlugins(shared = true, more: Plugin[] = []): Plugin[] {
  // prosemirror-history darf Schritte nicht zusammenfassen: Es muss jeden offenen einzeln wiederfinden (rebased). Fehlt das, zeigen seine Einträge nach fremden Schritten auf falsche Stellen.
  const keep = shared ? [new Plugin({ historyPreserveItems: true } as object)] : []
  const p = tableEditing(), repair = p.spec.appendTransaction!, later = (trs: readonly Transaction[]) => trs.some(isHistoryTransaction) || trs.every(x => !x.docChanged || remote(x)?.own === 0)
  // [feature:doccomments]
  return [...keep, new Plugin({ ...p.spec, appendTransaction: (trs, old, state) => trs.some(x => x.docChanged) && later(trs) ? null : repair.call(p, trs, old, state) }), uniqueIds(later), noStrays(tr => remote(tr)?.own, trs => trs.some(isHistoryTransaction)), ...more]
  // [feature:doccomments:else]
  // return [...keep, new Plugin({ ...p.spec, appendTransaction: (trs, old, state) => trs.some(x => x.docChanged) && later(trs) ? null : repair.call(p, trs, old, state) }), uniqueIds(later), ...more]
  // [/feature:doccomments]
}
/** Bearbeitet wird nur, solange es möglich ist (Entscheidung offen, Recht entzogen) */
export const guard = (can: () => boolean) => new Plugin({
  filterTransaction: tr => !tr.docChanged || !!remote(tr) || !!tr.getMeta('appendedTransaction') || can(),
})
