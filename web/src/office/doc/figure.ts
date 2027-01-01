// [feature:docchart]
// Diagramm und SmartArt im Dokument: reine Hilfen ohne Oberfläche (Daten, Prüfung, Einfügen).
import type { Node } from 'prosemirror-model'
import type { Command } from 'prosemirror-state'
import { boxRange, type Chart } from '../charts.ts'
import { parseKey, type Value } from '../formula.ts'
import type { Sheet } from '../table.ts'
import { calcsOf } from './calcTools.ts'
import { type CalcAttrs, valuesOf } from './calc.ts'

export { FIG_MAX, FIG_MIN, type FigureAttrs, type FigureKind, MAX_DATA, MAX_FIGURES, okData, okDef, okSize, sheetOf } from './figureData.ts'
import { MAX_DATA, MAX_FIGURES, sheetOf, type FigureAttrs } from './figureData.ts'
/** Tabelle und Werte zur Abbildung: eine rechnende Tabelle des Dokuments oder die eigenen Daten; null: Tabelle gibt es nicht mehr */
export function sourceOf(doc: Node, a: Pick<FigureAttrs, 'table' | 'data'>): { sheet: Sheet; vals: Map<string, Value>; src: string } | null {
  if (!a.table) return sheetOf(a.data)
  const c = calcsOf(doc).get(a.table)
  if (!c) return null
  const vals = valuesOf(c.attrs.table)
  return { sheet: c.attrs.table.sheets[0], vals, src: filledSrc(c.attrs as CalcAttrs, vals) }
}
/** Vorschlag für den Datenbereich einer Tabelle: alles Ausgefüllte. Leere Tabelle: die ganze. Interne Spalten am Rand gehören nicht dazu. */
export function filledSrc(a: Pick<CalcAttrs, 'priv' | 'rows' | 'cols'>, vals: Map<string, Value>): string {
  let r1 = Infinity, r2 = -1, c1 = Infinity, c2 = -1
  for (const [k, v] of vals) {
    const { row, col } = parseKey(k)
    if (v === null || v === '' || row >= a.rows || col >= a.cols || a.priv.includes(col)) continue
    r1 = Math.min(r1, row); r2 = Math.max(r2, row); c1 = Math.min(c1, col); c2 = Math.max(c2, col)
  }
  return boxRange(r2 < 0 ? { r1: 0, c1: 0, r2: a.rows - 1, c2: a.cols - 1 } : { r1, c1, r2, c2 })
}

export const figuresOf = (doc: Node): { pos: number; node: Node }[] => {
  const out: { pos: number; node: Node }[] = []
  doc.descendants((node, pos) => { if (node.type.name === 'chartfig') out.push({ pos, node }); return !node.isTextblock })
  return out
}
export const figureTitle = (n: Node) => n.attrs.kind === 'chart' ? (n.attrs.def as Chart).title ?? '' : ''

const clean = (a: FigureAttrs) => ({ ...a, data: a.table ? '' : a.data.slice(0, MAX_DATA) })
export const insertFigure = (a: FigureAttrs): Command => (state, dispatch) => {
  const type = state.schema.nodes.chartfig, { $from } = state.selection
  if (!type || figuresOf(state.doc).length >= MAX_FIGURES) return false
  // Hinter den Block, in dem der Cursor steht (auf oberster Ebene), sonst ans Ende der Fläche
  const at = $from.depth ? $from.after(1) : state.selection.to
  if (dispatch) dispatch(state.tr.insert(at, type.create(clean(a))).scrollIntoView())
  return true
}
export const setFigure = (pos: number, a: FigureAttrs): Command => (state, dispatch) => {
  if (state.doc.nodeAt(pos)?.type.name !== 'chartfig') return false
  if (dispatch) { const tr = state.tr; for (const [k, v] of Object.entries(clean(a))) tr.setNodeAttribute(pos, k, v); dispatch(tr) }
  return true
}
// [/feature:docchart]
