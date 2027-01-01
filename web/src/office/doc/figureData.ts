// [feature:docchart]
// Prüfung und eigene Daten der Abbildungen, ohne Verbindung zum Schema (damit das Schema sie nutzen kann).
import type { Chart } from '../charts.ts'
import { isChart } from '../charts.ts'
import { keyOf, type Value } from '../formula.ts'
import { isSmartArt, type SmartArt } from '../smartart.ts'
import type { NumberFormat, Sheet } from '../table.ts'

export const MAX_DATA = 4000, MAX_FIGURES = 50, FIG_MIN = 120, FIG_MAX = 1200
export type FigureKind = 'chart' | 'smart'
export interface FigureAttrs { kind: FigureKind; def: Chart | SmartArt; table: string; data: string; w: number; h: number }

export const okDef = (v: unknown) => isChart(v) || isSmartArt(v)
export const okData = (v: unknown) => typeof v === 'string' && v.length <= MAX_DATA
export const okSize = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= FIG_MIN && v <= FIG_MAX

/** Währungen, die in den eigenen Daten hinter einer Zahl stehen können, als Zeichen oder Kürzel */
const SIGNS: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY' }
const VALUE = /^(-?\d+(?:[.,]\d+)?)\s?(%|[€$£¥]|[A-Z]{3})$/
/** Zahl mit Einheit, wie sie in den eigenen Daten steht; null: Dieses Format trägt sie nicht */
export function withUnit(v: number, nf: NumberFormat | undefined): string | null {
  if (nf?.k === 'pct') return `${Number((v * 100).toPrecision(12))} %`
  return nf?.k === 'cur' ? `${Number(v.toPrecision(12))} ${nf.cur ?? 'EUR'}` : null
}
/** Eigene Daten: je Zeile eine Tabellenzeile, Zellen mit Semikolon oder Tabulator getrennt; Zahlen mit Komma oder Punkt, unter und neben den Namen auch mit Währung oder Prozent */
export function sheetOf(data: string): { sheet: Sheet; vals: Map<string, Value>; src: string } {
  const cells: Sheet['cells'] = {}, vals = new Map<string, Value>()
  let rows = 0, cols = 0
  data.split(/\r?\n/).slice(0, 200).forEach((line, r) => {
    if (!line.trim()) return
    const parts = line.split(/[;\t]/).slice(0, 50)
    rows = r + 1; cols = Math.max(cols, parts.length)
    parts.forEach((raw, c) => {
      const s = raw.trim(); if (!s) return
      const u = r && c ? VALUE.exec(s) : null
      if (u) {
        const n = Number(u[1].replace(',', '.')), pct = u[2] === '%', v = pct ? Number((n / 100).toPrecision(12)) : n
        cells[keyOf(r, c)] = { v, s: { nf: pct ? { k: 'pct' } : { k: 'cur', cur: SIGNS[u[2]] ?? u[2] } } }; vals.set(keyOf(r, c), v)
        return
      }
      const n = /^-?\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null, v = n ?? s
      cells[keyOf(r, c)] = { v }; vals.set(keyOf(r, c), v)
    })
  })
  return { sheet: { id: 'figure', name: '', cells }, vals, src: rows && cols ? `A1:${keyOf(rows - 1, cols - 1)}` : '' }
}
// [/feature:docchart]
