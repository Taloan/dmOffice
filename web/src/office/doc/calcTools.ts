// Rechnende Tabellen und Wertfelder im ganzen Dokument: finden, ändern, umwandeln, Fassung ohne interne Spalten.
import { hasComments, withoutComments } from './commentStore.ts' // [feature:doccomments]
import { finalDoc, hasChanges } from './trackChanges.ts' // [feature:doctrack]
import { Fragment, type Node, Slice } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'
import { NodeSelection, Plugin, type EditorState, type Transaction } from 'prosemirror-state'
import { TableMap } from 'prosemirror-tables'
import { colIndex, keyOf, type Lang } from '../formula.ts'
import { apply as applyOp, emptyTable, type Op, type Style } from '../table.ts'
import { typeOps } from '../grid.ts'
import { type CalcAttrs, calcId, CalcStep, change, fieldText, fits, follow, publicCalc, publish, TEXT_W } from './calc.ts'
import { docJson } from './format.ts'
import { schema } from './schema.ts'

const N = schema.nodes
export interface Found { node: Node; pos: number; attrs: CalcAttrs }
const seen = new WeakMap<Node, Map<string, Found>>()
/** Alle rechnenden Tabellen nach ihrer Nummer */
export function calcsOf(doc: Node): Map<string, Found> {
  let m = seen.get(doc)
  if (m) return m
  m = new Map()
  doc.descendants((node, pos) => { if (node.type === N.calc && !m!.has(node.attrs.id)) m!.set(node.attrs.id, { node, pos, attrs: node.attrs as CalcAttrs }); return !node.isTextblock })
  seen.set(doc, m)
  return m
}
export const hasPriv = (doc: Node) => [...calcsOf(doc).values()].some(c => c.attrs.priv.length > 0)

/** Werte aus internen Spalten, die über Wertfelder im Text stehen */
export function internalValues(doc: Node): string[] {
  const calcs = calcsOf(doc), priv = (v: Node) => !!v.attrs.cell && calcs.get(v.attrs.table)?.attrs.priv.includes(colIndex(/^[A-Z]+/.exec(v.attrs.cell)![0]))
  return [...new Set(fieldsOf(doc).flatMap(f => priv(f.node) ? [valueText(doc, f.node) ?? ''] : []).filter(Boolean))]
}

/** Text eines Wertfelds; null: Die Zelle oder die Tabelle gibt es nicht mehr */
export function valueText(doc: Node, v: Node): string | null {
  const c = v.attrs.cell ? calcsOf(doc).get(v.attrs.table) : undefined
  return c ? fieldText(c.attrs, v.attrs.cell) : null
}
export function fieldsOf(doc: Node): { pos: number; node: Node }[] {
  const out: { pos: number; node: Node }[] = []
  doc.descendants((node, pos) => { if (node.type === N.value) out.push({ pos, node }) })
  return out
}

/** Änderung an einer rechnenden Tabelle als eigener Schritt im gemeinsamen Verlauf. Wertfelder folgen ihrer Zelle.
 * moved: Zellen, die durch Ausschneiden und Einfügen umgezogen sind. null: Tabelle fehlt oder würde zu groß. */
export function calcTr(state: EditorState, id: string, ops: Op[], set: Partial<Pick<CalcAttrs, 'priv' | 'rows' | 'cols' | 'lines'>> = {}, moved: Map<string, string> = new Map()): Transaction | null {
  const c = calcsOf(state.doc).get(id)
  if (!c || !fits(change(c.attrs, ops, set))) return null
  const tr = state.tr.step(new CalcStep(c.pos, ops, set)), sheet = c.attrs.table.sheets[0].id
  if (moved.size || ops.some(o => o.t === 'ins' || o.t === 'del' || o.t === 'sort')) for (const f of fieldsOf(state.doc)) {
    if (f.node.attrs.table !== id || !f.node.attrs.cell) continue
    const to = moved.get(f.node.attrs.cell) ?? follow(f.node.attrs.cell, sheet, ops) ?? ''
    if (to !== f.node.attrs.cell) tr.setNodeAttribute(f.pos, 'cell', to)
  }
  return closeHistory(tr)
}

/** Neue rechnende Tabelle in Textbreite */
export function newCalc(rows: number, cols: number, name: string, lang: Lang): CalcAttrs {
  const table = emptyTable(name, lang)
  table.sheets[0].cols = Object.fromEntries(Array.from({ length: cols }, (_, c) => [c, Math.floor(TEXT_W / cols)]))
  return { id: calcId(), table, priv: [], rows, cols, lines: 'all' }
}
/** Einfache Tabelle in eine rechnende umwandeln. lost: Bilder oder Tabellen in Zellen, die nicht mitkommen */
export function fromTable(node: Node, name: string, lang: Lang): { attrs: CalcAttrs; lost: boolean } {
  const map = TableMap.get(node), a = newCalc(map.height, map.width, name, lang), sheet = a.table.sheets[0], texts: Record<string, string> = {}, style: Record<string, Style> = {}, cols: Record<string, number> = {}
  let lost = false
  for (const pos of new Set(map.map)) {
    const cell = node.nodeAt(pos)!, at = map.findCell(pos), key = keyOf(at.top, at.left), s: Style = {}
    cell.descendants(n => { if (n.type === N.image || n.type === N.table || n.type === N.calc) lost = true })
    const text = cell.textBetween(0, cell.content.size, '\n', n => n.type === N.br ? '\n' : '').trim()
    if (text) texts[key] = text
    let chars = 0, bold = 0
    cell.descendants(n => { if (n.isText) { chars++; if (schema.marks.bold.isInSet(n.marks)) bold++ } })
    if (cell.type === N.table_header || chars && bold === chars) s.b = true
    if (cell.attrs.bg) s.bg = cell.attrs.bg; else if (cell.type === N.table_header) s.bg = '#f3f2f1'
    const al = cell.firstChild?.attrs.align
    if (al === 'center' || al === 'right') s.al = al
    if (text.includes('\n')) s.wrap = true
    if (Object.keys(s).length) style[key] = s
    ;(cell.attrs.colwidth as number[] | null)?.forEach((w, i) => { if (w) cols[at.left + i] = w })
  }
  let table = a.table
  for (const o of typeOps(sheet, texts, lang)) table = applyOp(table, o)
  table = applyOp(table, { t: 'style', s: sheet.id, c: style })
  if (Object.keys(cols).length === map.width) table = applyOp(table, { t: 'width', s: sheet.id, c: cols })
  return { attrs: { ...a, table }, lost }
}
/** Knoten an einer Stelle durch eine rechnende Tabelle ersetzen und sie auswählen */
export function replaceWithCalc(tr: Transaction, from: number, to: number, attrs: CalcAttrs): Transaction {
  tr.replaceRangeWith(from, to, N.calc.create(attrs))
  const c = calcsOf(tr.doc).get(attrs.id)
  if (!c) return tr
  const end = c.pos + 1, $end = tr.doc.resolve(end)
  // Dahinter muss Platz zum Schreiben bleiben
  if (!$end.nodeAfter) tr.insert(end, N.paragraph.create())
  return closeHistory(tr.setSelection(NodeSelection.create(tr.doc, c.pos)).scrollIntoView())
}

/** Dokument für andere: ohne interne Spalten; Wertfelder, deren Zelle darin fehlt, werden zu Text */
export function publicDoc(doc: Node): Node {
  const made = new Map<string, ReturnType<typeof publish>>()
  for (const [id, c] of calcsOf(doc)) made.set(id, publish(c.attrs))
  const map = (n: Node): Node | null => {
    if (n.type === N.calc) { const a = made.has(n.attrs.id) && calcsOf(doc).get(n.attrs.id)!.node === n ? made.get(n.attrs.id)?.attrs : publicCalc(n.attrs as CalcAttrs); return a ? N.calc.create(a) : null }
    if (n.type === N.value) {
      const p = made.get(n.attrs.table)
      if (!n.attrs.cell || !made.has(n.attrs.table)) return n
      const to = p && follow(n.attrs.cell, p.attrs.table.sheets[0].id, p.ops)
      return !to ? schema.text(valueText(doc, n) || ' ', n.marks) : to === n.attrs.cell ? n : N.value.create({ ...n.attrs, cell: to }, null, n.marks)
    }
    if (!n.childCount) return n
    const list: Node[] = []
    n.forEach(c => { const x = map(c); if (x) list.push(x) })
    return n.type.validContent(Fragment.from(list)) ? n.copy(Fragment.from(list)) : n.copy(Fragment.from(N.paragraph.create()))
  }
  // [feature:doccomments]
  const out = withoutComments(map(doc)!)
  // [feature:doccomments:else]
  // const out = map(doc)!
  // [/feature:doccomments]
  // [feature:doctrack]
  // Für andere gilt die Endfassung, ohne Verfasser und Zeitpunkte
  return finalDoc(out)
  // [feature:doctrack:else]
  // return out
  // [/feature:doctrack]
}

/** Der Dokumentknoten ohne interne Spalten als JSON, für alle, die nur ansehen dürfen (Server: DocPublic). undefined: nichts Internes */
export function publicJson(doc: Node): string | undefined {
  let found = false
  doc.descendants(n => { if (n.type === N.calc && n.attrs.priv.length) found = true; return !found })
  if (hasComments(doc)) found = true // [feature:doccomments]
  if (hasChanges(doc)) found = true // [feature:doctrack]
  return found ? JSON.stringify(docJson(publicDoc(doc)).doc) : undefined
}

// ---------------- Einfügen ----------------

/** Die Füllung einer Zelle liest der Parser auch als Hervorhebung ihres Textes; die Zelle trägt sie schon */
function plainCells(f: Fragment, bg: string | null): Fragment {
  const out: Node[] = []
  f.forEach(x => {
    if (x.isInline) out.push(bg && x.marks.some(m => m.type.name === 'marker' && m.attrs.hex === bg) ? x.mark(x.marks.filter(m => m.type.name !== 'marker' || m.attrs.hex !== bg)) : x)
    else out.push(x.isLeaf ? x : x.copy(plainCells(x.content, x.type.name === 'table_cell' || x.type.name === 'table_header' ? x.attrs.bg : bg)))
  })
  return Fragment.from(out)
}
/** Eingefügte Tabellen, deren Nummer es im Dokument schon gibt, bekommen eine neue; ihre mitkopierten Wertfelder folgen. */
export function freshIds(slice: Slice, doc: Node): Slice {
  slice = new Slice(plainCells(slice.content, null), slice.openStart, slice.openEnd)
  const have = calcsOf(doc), ids = new Map<string, string>()
  slice.content.descendants(n => { if (n.type === N.calc && have.has(n.attrs.id)) ids.set(n.attrs.id, calcId()) })
  if (!ids.size) return slice
  const map = (f: Fragment): Fragment => { const out: Node[] = []; f.forEach(n => out.push(n.type === N.calc && ids.has(n.attrs.id) ? N.calc.create({ ...n.attrs, id: ids.get(n.attrs.id) })
    : n.type === N.value && ids.has(n.attrs.table) ? N.value.create({ ...n.attrs, table: ids.get(n.attrs.table) }, null, n.marks) : n.childCount ? n.copy(map(n.content)) : n)); return Fragment.from(out) }
  return new Slice(map(slice.content), slice.openStart, slice.openEnd)
}
/** Wertfelder ohne ihre Tabelle (aus einem anderen Dokument) werden zu Text */
export function plainFields(root: HTMLElement, doc: Node) {
  const have = new Set(calcsOf(doc).keys())
  root.querySelectorAll<HTMLElement>('table[data-calc]').forEach(x => { try { have.add(JSON.parse(x.dataset.calc!).id) } catch { /* keine Tabelle */ } })
  root.querySelectorAll<HTMLElement>('span[data-value]').forEach(x => { if (!have.has(x.dataset.value!.split('!')[0])) x.replaceWith(...x.childNodes) })
}
/** Nach dem Ziehen einer Kopie oder fremden Schritten: jede Nummer nur einmal */
export function splitTwins(state: EditorState): Transaction | null {
  const ids = new Set<string>(), twice: number[] = []
  state.doc.descendants((n, pos) => { if (n.type === N.calc) { if (ids.has(n.attrs.id)) twice.push(pos); ids.add(n.attrs.id) } return !n.isTextblock })
  if (!twice.length) return null
  const tr = state.tr
  // Aus der vorhandenen abgeleitet: Merken es beim gemeinsamen Bearbeiten mehrere Geräte zugleich, vergeben alle dieselbe
  for (const pos of twice) { const old = (state.doc.nodeAt(pos)!.attrs.id as string).slice(0, 34); let n = 2; while (ids.has(`${old}x${n}`)) n++; ids.add(`${old}x${n}`); tr.setNodeAttribute(pos, 'id', `${old}x${n}`) }
  return tr
}
/** later: wird gesondert erledigt */
export const uniqueIds = (later: (trs: readonly Transaction[]) => boolean = () => false) => new Plugin({ appendTransaction: (trs, _old, state) => trs.some(x => x.docChanged) && !later(trs) ? splitTwins(state) : null })
