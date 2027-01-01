// [feature:docchart]
// Diagramm oder SmartArt einer Tabelle für die Zwischenablage: Beschreibung und Daten so, wie das Dokument sie als eigene Abbildung führt (figureData.ts).
import { type Chart, chartData, type ChartData } from '../charts.ts'
import { keyOf, type Value } from '../formula.ts'
import type { Pic } from '../images.ts'
import { type NumberFormat, type Sheet, show } from '../table.ts'
import { FIG_MAX, FIG_MIN, okData, okDef, sheetOf, withUnit } from './figureData.ts'

const line = (s: string) => s.replace(/\s*[;\t\r\n]+\s*/g, ' ').trim()
const near = (a: number | null, b: number | null) => a === b || a !== null && b !== null && Math.abs(a - b) <= Math.abs(a) * 1e-9
/** Diagramm mit eigenen Daten; null: Die eigenen Daten eines Dokuments fassen es nicht (zu viele Werte, Rubriken, die sich dort anders lesen) */
export function chartWithData(c: Chart, sheet: Sheet, vals: Map<string, Value> | undefined, lang: 'de' | 'en'): { def: Chart; data: string } | null {
  const label = (v: Value | undefined, nf: NumberFormat | undefined) => show(v ?? null, nf, lang), d = chartData(c, sheet, vals, label)
  if (d.cut || !d.series.length || !d.cats.length) return null
  const num = (v: number | null) => v === null ? '' : String(Number(v.toPrecision(12)))
  // Die leere Ecke sagt, dass Zeile und Spalte Namen sind. Punktdiagramm mit Zahlen auf der Achse: Dort steht ein Wort, und die erste Spalte zählt als Werte; ohne eigene Namen fehlt die Zeile
  const rows = [...(d.xs && d.series.every((s, i) => s.name === `${i + 1}`) ? [] : [[d.xs ? 'x' : '', ...d.series.map(s => line(s.name))]]), ...d.cats.map((k, i) => [d.xs ? num(d.xs[i]) : line(k), ...d.series.map(s => { const v = s.vals[i]; return v !== null && withUnit(v, s.nf) || num(v) })])]
  const data = rows.map(r => r.join(';')).join('\n')
  if (!okData(data)) return null
  const { rows: _r, ...rest } = c, own = sheetOf(data), def: Chart = { ...rest, src: `A1:${keyOf(rows.length - 1, rows[0].length - 1)}` }
  // Beim Einfügen neu gezählt: Übergangene Spalten der Vorlage gibt es hier nicht mehr
  for (const k of ['sk', 'sg'] as const) delete (def as unknown as Record<string, unknown>)[k]
  if (!okDef(def)) return null
  // Nur wenn das Dokument daraus dasselbe Diagramm liest
  const x: ChartData = chartData(def, own.sheet, own.vals, label), same = x.series.length === d.series.length && x.cats.length === d.cats.length && !!x.xs === !!d.xs
    && (!!d.xs || x.cats.every((k, i) => k === line(d.cats[i]))) && (d.xs ?? []).every((v, i) => near(v, x.xs![i]))
    && x.series.every((s, i) => s.name === line(d.series[i].name) && s.vals.every((v, k) => near(d.series[i].vals[k], v)))
  return same ? { def, data } : null
}
/** Angaben für data-chartfig, schon für ein Attribut geschrieben; null: Das Dokument bekommt nur das Bild */
export function figureOf(p: Pic, sheet: Sheet, vals: Map<string, Value> | undefined, lang: 'de' | 'en'): { json: string; w: number; h: number } | null {
  const x = p.ch ? chartWithData(p.ch, sheet, vals, lang) : p.sa && okDef(p.sa) ? { def: p.sa, data: '' } : null
  if (!x) return null
  const k = Math.min(1, FIG_MAX / Math.max(p.w, p.h)), size = (n: number) => Math.max(FIG_MIN, Math.round(n * k))
  const json = JSON.stringify({ kind: p.ch ? 'chart' : 'smart', def: x.def, table: '', data: x.data }).replace(/[<>]/g, c => c === '<' ? '\\u003c' : '\\u003e').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return { json, w: size(p.w), h: size(p.h) }
}
// [/feature:docchart]
