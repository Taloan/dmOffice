// [feature:tableformat]
// Zellvorlagen: die eingebauten von Excel und eigene aus einer Datei. Eine Vorlage setzt gewöhnliche Angaben in der Zelle und merkt sich dazu nur ihre
// Nummer oder ihren Namen (Style.cs). Wer danach von Hand etwas ändert, behält die Vorlage, wie in Excel.
import { type Box, keysOf } from './grid.ts'
import type { Line, NumberFormat, Op, Sheet, Style, Table } from './table.ts'
import { cellFormats } from './table.ts' // [feature:cellformat]
import type { Edge } from './tableStyles.ts'
import { tint } from './xlsx/tint.ts'
import { THEME } from './xlsx/format.ts'

export type LineKind = 'thin' | 'medium' | 'thick' | 'double'
const SIDES = { t: 'bt', r: 'br', b: 'bb', l: 'bl' } as const
/** Einzige Stelle, an der aus einer Linie mit Art und Farbe die Angaben der Zelle werden. Ohne den Schalter cellformat kennt die Zelle nur dünn und dick, ohne Farbe */
export function line(side: keyof typeof SIDES, kind: LineKind, _color?: string): Style {
  // [feature:cellformat]
  if (cellFormats.on) return { [SIDES[side]]: { thin: 1, medium: 3, thick: 2, double: 6 }[kind] as Line, ...(_color ? { [`${SIDES[side]}c`]: _color } : {}) }
  // [/feature:cellformat]
  return { [SIDES[side]]: (kind === 'thin' ? 1 : 2) as Line }
}
/** Linien eines Tabellenbereichs als Angaben der Zelle */
export const setStyles = (e: Partial<Record<keyof typeof SIDES, Edge>>): Style => Object.assign({}, ...Object.entries(e).map(([s, x]) => line(s as keyof typeof SIDES, x.k === 'double' ? 'double' : x.w === 3 ? 'thick' : x.w === 2 ? 'medium' : 'thin', x.c)))

/** Angaben je Gruppe: S Schrift, F Füllung, R Rahmen, Z Zahlenformat, A Ausrichtung */
const GROUPS: Record<string, string[]> = { S: ['b', 'i', 'u', 'st', 'ff', 'fs', 'c', 'vp', 'ud'], F: ['bg'], R: ['bt', 'br', 'bb', 'bl', 'btc', 'brc', 'bbc', 'blc'], Z: ['nf'], A: ['al', 'va', 'wrap', 'rot', 'ind', 'fit'] }
export type CellStyleGroup = 'state' | 'data' | 'title' | 'theme' | 'number' | 'own'
/** id: Nummer aus Excel (0 Normal) oder Name einer eigenen; name: deutscher Text für die Oberfläche; g: Gruppen, die die Vorlage bestimmt */
export interface CellStyle { id: number | string; name: string; group: CellStyleGroup; g: string; s: Style }

/** Alle Vorlagen in der Reihenfolge der Auswahl. theme: Farben des Designs, own: eigene der Mappe (Table.keep) */
export function cellStyles(theme: string[] = THEME, own: Record<string, Style> = {}): CellStyle[] {
  const th = (i: number, t = 0) => tint(theme[i], t), ring = (kind: LineKind, c: string): Style => ({ ...line('t', kind, c), ...line('r', kind, c), ...line('b', kind, c), ...line('l', kind, c) }), b = true, white = th(0), black = th(1)
  const x = (id: number, name: string, group: CellStyleGroup, g: string, s: Style): CellStyle => ({ id, name, group, g, s }), nf = (f: NumberFormat): Style => ({ nf: f })
  const accents = [0.7999816888943144, 0.5999938962981048, 0.3999755851924192].flatMap((t, j) => [1, 2, 3, 4, 5, 6].map(n => x(30 + 4 * (n - 1) + j, `${20 * (j + 1)} % - Akzent${n}`, 'theme', 'SF', { c: black, bg: th(3 + n, t) })))
  return [
    x(0, 'Normal', 'state', 'SFRZA', {}),
    x(28, 'Neutral', 'state', 'SF', { c: '#9C5700', bg: '#FFEB9C' }), x(27, 'Schlecht', 'state', 'SF', { c: '#9C0006', bg: '#FFC7CE' }), x(26, 'Gut', 'state', 'SF', { c: '#006100', bg: '#C6EFCE' }),
    x(20, 'Eingabe', 'data', 'SFR', { c: '#3F3F76', bg: '#FFCC99', ...ring('thin', '#7F7F7F') }), x(21, 'Ausgabe', 'data', 'SFR', { b, c: '#3F3F3F', bg: '#F2F2F2', ...ring('thin', '#3F3F3F') }),
    x(22, 'Berechnung', 'data', 'SFR', { b, c: '#FA7D00', bg: '#F2F2F2', ...ring('thin', '#7F7F7F') }), x(23, 'Zelle überprüfen', 'data', 'SFR', { b, c: white, bg: '#A5A5A5', ...ring('double', '#3F3F3F') }),
    x(53, 'Erklärender Text', 'data', 'S', { i: true, c: '#7F7F7F' }), x(10, 'Hinweis', 'data', 'FR', { bg: '#FFFFCC', ...ring('thin', '#B2B2B2') }),
    x(24, 'Verknüpfte Zelle', 'data', 'SR', { c: '#FA7D00', ...line('b', 'double', '#FF8001') }), x(11, 'Warnungstext', 'data', 'S', { c: '#FF0000' }),
    x(16, 'Überschrift 1', 'title', 'SR', { b, fs: 15, c: th(3), ...line('b', 'thick', th(4)) }), x(17, 'Überschrift 2', 'title', 'SR', { b, fs: 13, c: th(3), ...line('b', 'thick', th(4, 0.499984740745262)) }),
    x(18, 'Überschrift 3', 'title', 'SR', { b, fs: 11, c: th(3), ...line('b', 'medium', th(4, 0.3999755851924192)) }), x(19, 'Überschrift 4', 'title', 'S', { b, fs: 11, c: th(3) }),
    x(25, 'Insgesamt', 'title', 'SR', { b, c: black, ...line('t', 'thin', th(4)), ...line('b', 'double', th(4)) }), x(15, 'Titel', 'title', 'S', { fs: 18, c: th(3) }),
    ...accents, ...[1, 2, 3, 4, 5, 6].map(n => x(29 + 4 * (n - 1), `Akzent${n}`, 'theme', 'SF', { c: white, bg: th(3 + n) })),
    // Bis es freie Zahlenformate gibt, stehen „Finanziell“ und „Währung“ für die nächste vorhandene Art
    x(4, 'Währung', 'number', 'Z', nf({ k: 'cur', cur: 'EUR' })), x(7, 'Währung [0]', 'number', 'Z', nf({ k: 'cur', cur: 'EUR', d: 0 })), x(5, 'Prozent', 'number', 'Z', nf({ k: 'pct', d: 0 })), x(3, 'Finanziell', 'number', 'Z', nf({ k: 'num', d: 2 })), x(6, 'Finanziell [0]', 'number', 'Z', nf({ k: 'num', d: 0 })),
    ...Object.entries(own).map(([id, s]): CellStyle => ({ id, name: id, group: 'own', g: 'SFRZA', s })),
  ]
}
/** Vorlagen dieser Tabelle, mit den Farben ihres Designs und ihren eigenen */
export const stylesOf = (t: Table): CellStyle[] => cellStyles(t.keep?.th ?? THEME, t.keep?.cs)
/** Vorlage einer Zelle, 0 ohne Angabe */
export const cellStyleOf = (t: Table, s: Style | undefined): CellStyle | undefined => { const id = s?.cs ?? 0; return stylesOf(t).find(x => x.id === id) }
/** Angaben, die eine Vorlage setzt; was sie zu ihren Gruppen nicht nennt, wird entfernt. null: alles entfernen (Normal) */
export function stylePatch(x: CellStyle): Style | null {
  if (x.id === 0) return null
  return { ...Object.fromEntries([...x.g].flatMap(g => GROUPS[g]).map(k => [k, null])), ...x.s, cs: x.id } as Style
}
/** Vorlage auf Bereiche anwenden: ein Schritt. Bei „Normal“ genügen die Zellen, die es gibt */
export function cellStyleOps(s: Sheet, boxes: Box[], x: CellStyle): Op[] {
  const p = stylePatch(x), keys = new Set(boxes.flatMap(b => p ? keysOf(b) : keysOf(b).filter(k => s.cells[k]?.s)))
  return keys.size ? [{ t: 'style', s: s.id, c: Object.fromEntries([...keys].map(k => [k, p])) }] : []
}
// [/feature:tableformat]
