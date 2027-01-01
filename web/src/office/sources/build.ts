// Tabelle aus Daten eines anderen Bereichs: Spalten, Zeilen und Verweise werden zu einem Blatt. Reine Funktionen, ohne Oberfläche.
import { colName, dateSerial, keyOf, type Lang, parseKey } from '../formula.ts'
import { apply, type Cell, type Link, newId, type NumberFormat, readInput, type Sheet, type Style, type Table } from '../table.ts'

/** cents: Betrag in Cent; money: Betrag in der Währung; date: yyyy-MM-dd; pct: 19 steht für 19 %; share: 0,19 steht für 19,0 % */
export type ColumnKind = 'text' | 'date' | 'cents' | 'money' | 'num' | 'pct' | 'share'
export interface SourceColumn<R> {
  title: string
  kind?: ColumnKind
  /** Höchste Breite; schmaler, wenn der Inhalt weniger braucht */
  width?: number
  value: (r: R) => string | number | null | undefined
  /** Formel statt Wert (gespeicherte Schreibweise); at nennt die Zelle derselben Zeile in einer anderen Spalte. Null: value gilt. */
  formula?: (r: R, at: (col: number) => string) => string | null
  /** Zelle führt zum Original der Zeile */
  link?: boolean
  /** Summe unter der Spalte */
  sum?: boolean
  /** quiet: Nebenangabe in Grau; strong: Ergebnis in Fett */
  look?: 'quiet' | 'strong'
  currency?: string
}

/** Aussehen aller erzeugten Tabellen, nur hier festgelegt. Das Blatt ist in beiden Designs weiß, deshalb feste Farben (aus PALETTE in tones.ts). */
export const LOOK: Record<'head' | 'band' | 'total' | 'quiet' | 'strong' | 'alert', Style> = {
  head: { b: true, c: '#FFFFFF', bg: '#0F7B8F' },
  /** jede zweite Zeile */
  band: { bg: '#F3F2F1' },
  total: { b: true, bt: 2, bg: '#D7F1F5' },
  quiet: { c: '#605E5C' },
  strong: { b: true },
  /** Auffälliger Wert, etwa eine Abweichung */
  alert: { b: true, c: '#751D2B', bg: '#FDE7E9' },
}
const DEFAULT_WIDTH: Record<ColumnKind, number> = { text: 260, date: 100, cents: 120, money: 120, num: 90, pct: 90, share: 90 }
const MIN_WIDTH: Record<ColumnKind, number> = { text: 80, date: 95, cents: 100, money: 100, num: 70, pct: 70, share: 80 }
const right = (k?: ColumnKind) => k && k !== 'text' && k !== 'date' ? { al: 'right' as const } : {}

/** Breite nach dem längsten Inhalt, damit nichts abgeschnitten ist und kurze Spalten schmal bleiben. */
function fit<R>(c: SourceColumn<R>, texts: Cell[], link: boolean): number {
  const kind = c.kind ?? 'text', most = Math.max(c.width ?? 0, DEFAULT_WIDTH[kind])
  // Überschriften sind fett; Zahlen brauchen Platz für Tausenderpunkt, Nachkommastellen und Währung, Summen noch etwas mehr
  const len = kind === 'text' ? Math.max(0, ...texts.map(x => String(x.v ?? '').length)) : 0
  return Math.round(Math.min(Math.max(MIN_WIDTH[kind], c.title.length * 7.6 + 16, len * 6.7 + (link ? 34 : 16), kind === 'cents' || kind === 'money' ? DEFAULT_WIDTH[kind] : 0), Math.max(most, c.title.length * 7.6 + 16)))
}

const format = (c: SourceColumn<never>): NumberFormat | undefined => {
  switch (c.kind) {
    case 'cents': case 'money': return { k: 'cur', cur: currencyOf(c.currency) }
    case 'date': return { k: 'date' }
    case 'pct': return { k: 'pct', d: 0 }
    case 'share': return { k: 'pct', d: 1 }
  }
}
/** Nur gültige Kennungen: Eine unbekannte Währung aus einer fremden Rechnung würde die Anzeige der Zahl verhindern. */
export const currencyOf = (c: string | null | undefined) => c && /^[A-Z]{3}$/.test(c) ? c : 'EUR'

/** Text bleibt Text: Was nach Formel, Zahl oder Datum aussieht, bekommt das Format Text und wird auch beim Bearbeiten nicht umgedeutet. */
export function textCell(s: string): Cell {
  const v = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, 32000)
  const plain = !/^[=+\-@']/.test(v.trimStart()) && (['de', 'en'] as Lang[]).every(l => { const r = readInput(v, l); return r.v === v && !r.nf })
  return plain ? { v } : { v, s: { nf: { k: 'text' } } }
}

/** Wert einer Spalte als Zelle; null: leer. */
export function valueCell(kind: ColumnKind | undefined, x: string | number | null | undefined, currency?: string): Cell | null {
  if (x == null || x === '') return null
  const nf = format({ title: '', kind, value: () => null, currency })
  if (kind === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x))
    return m ? { v: dateSerial(+m[1], +m[2], +m[3]), s: { nf: nf!, al: 'left' } } : textCell(String(x))
  }
  if (typeof x === 'string') return textCell(x)
  if (!Number.isFinite(x)) return null
  // Nachkommastellen der Steuer nur, wenn es welche gibt (7,7 %)
  if (kind === 'pct') return { v: Number((x / 100).toPrecision(12)), s: { nf: { k: 'pct', d: Number.isInteger(x) ? 0 : 1 } } }
  return { v: kind === 'cents' ? Math.round(x) / 100 : x, ...(nf ? { s: { nf } } : {}) }
}

export interface SheetSpec<R> { name: string; cols: SourceColumn<R>[]; rows: R[]; link?: (r: R) => Link | null; /** Beschriftung der Summenzeile */ total?: string }

/** Blatt mit Überschriften in Zeile 1, einer Zeile je Eintrag und auf Wunsch einer Summenzeile darunter. */
export function buildSheet<R>(spec: SheetSpec<R>): Sheet {
  const { cols, rows } = spec
  const cells: Record<string, Cell> = {}
  cols.forEach((c, i) => { cells[keyOf(0, i)] = { v: c.title, s: { ...LOOK.head, ...right(c.kind) } } })
  rows.forEach((r, n) => {
    const row = n + 1, link = spec.link?.(r) ?? null, band = n % 2 ? LOOK.band : undefined
    cols.forEach((c, i) => {
      const f = c.formula?.(r, col => keyOf(row, col)) ?? null
      const nf = format(c as SourceColumn<never>)
      const cell: Cell | null = f != null ? { f, ...(nf ? { s: { nf } } : {}) } : valueCell(c.kind, c.value(r), c.currency)
      if (!cell && !band) return
      const s = { ...cell?.s, ...band, ...(c.look ? LOOK[c.look] : {}) }
      cells[keyOf(row, i)] = { ...cell, ...(Object.keys(s).length ? { s } : {}), ...(link && c.link ? { l: link } : {}) }
    })
  })
  if (rows.length && cols.some(c => c.sum)) {
    const row = rows.length + 1
    const label = cols.findIndex(c => !c.sum)
    cols.forEach((c, i) => {
      const nf = format(c as SourceColumn<never>)
      cells[keyOf(row, i)] = c.sum ? { f: `SUM(${colName(i)}2:${colName(i)}${row})`, s: { ...LOOK.total, ...(nf ? { nf } : {}) } }
        : i === label ? { v: spec.total ?? '', s: LOOK.total } : { s: LOOK.total }
    })
  }
  return { id: newId(), name: sheetName(spec.name), cells, cols: Object.fromEntries(cols.map((c, i) => [i, fit(c, rows.map((_, n) => cells[keyOf(n + 1, i)] ?? {}), !!c.link && !!spec.link)])) }
}

/** Name eines Blatts ohne Zeichen, die in Formeln stören, höchstens 31 Zeichen. */
export const sheetName = (s: string) => s.replace(/[\\/?*:[\]']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || '1'

export const tableOf = (...sheets: Sheet[]): Table => {
  const seen = new Set<string>()
  return { format: 'dmtable', version: 1, sheets: sheets.map(s => {
    let name = s.name
    for (let i = 2; seen.has(name.toLowerCase()); i++) name = `${s.name.slice(0, 26)} (${i})`
    seen.add(name.toLowerCase())
    return { ...s, name }
  }) }
}

/** Dateiname aus einem Titel: ohne Zeichen, die in Dateinamen nicht gehen. */
export const fileName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120)

/** Überschriften der Sammeltabelle für Werte aus Dokumenten */
export interface CollectRow { date: Cell | null; partner: Cell | null; title: Cell | null; value: Cell }
export type CollectTitles = Record<keyof CollectRow, string[]>

/**
 * Zeile an die erste Tabelle anhängen. Spalten werden an ihren Überschriften erkannt (je Feld mehrere Schreibweisen, deutsch und englisch);
 * fehlen sie, stehen die Werte in den ersten vier Spalten. Eine Summenzeile am Ende rutscht nach unten und schließt die neue Zeile ein.
 */
export function appendRow(table: Table, row: CollectRow, titles: CollectTitles): { table: Table; key: string } {
  const sheet = table.sheets[0], keys = Object.keys(row) as (keyof CollectRow)[]
  const filled = Object.entries(sheet.cells).filter(([, c]) => c.v !== undefined || c.f).map(([k]) => parseKey(k))
  if (!filled.length) {
    const cells: Record<string, Cell> = { ...sheet.cells }
    keys.forEach((k, i) => { cells[keyOf(0, i)] = { v: titles[k][0], s: { ...LOOK.head, ...(k === 'value' ? { al: 'right' as const } : {}) } }; const c = row[k]; if (c) cells[keyOf(1, i)] = c })
    return { table: { ...table, sheets: [{ ...sheet, cells, cols: sheet.cols ?? { 0: 100, 1: 180, 2: 260, 3: 120 } }, ...table.sheets.slice(1)] }, key: keyOf(1, 3) }
  }
  // Überschriften stehen in einer der ersten zehn Zeilen: die Zeile mit den meisten Treffern
  let head = -1, best: Partial<Record<keyof CollectRow, number>> = {}
  for (let r = 0; r < 10; r++) {
    const found: Partial<Record<keyof CollectRow, number>> = {}
    for (const p of filled) if (p.row === r) {
      const v = String(sheet.cells[keyOf(r, p.col)].v ?? '').trim().toLowerCase()
      for (const k of keys) if (found[k] === undefined && titles[k].some(x => x.toLowerCase() === v)) found[k] = p.col
    }
    if (found.value !== undefined && Object.keys(found).length > Object.keys(best).length) { head = r; best = found }
  }
  const col = (k: keyof CollectRow) => head < 0 ? keys.indexOf(k) : best[k]
  const last = Math.max(...filled.map(p => p.row))
  const valueCol = col('value')!, sumKey = keyOf(last, valueCol), sum = sheet.cells[sumKey]
  const m = /^SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/.exec(sum?.f ?? '')
  const above = !!m && m[1] === colName(valueCol) && m[3] === m[1] && Number(m[4]) === last
  let next = table, at = last + 1
  if (above) {
    at = last
    next = apply(next, { t: 'ins', s: sheet.id, axis: 'row', at, n: 1 })
  }
  const s = next.sheets[0], cells = { ...s.cells }
  // Streifen fortsetzen, wenn die Überschrift das Aussehen einer erzeugten Tabelle hat
  if (head >= 0 && (at - head) % 2 === 0) for (const p of filled) if (p.row === head && s.cells[keyOf(head, p.col)]?.s?.bg === LOOK.head.bg) cells[keyOf(at, p.col)] = { s: LOOK.band }
  for (const k of keys) { const c = row[k], x = col(k); if (c && x !== undefined) { const old = cells[keyOf(at, x)]?.s; cells[keyOf(at, x)] = old ? { ...c, s: { ...c.s, ...old } } : c } }
  if (above) cells[keyOf(at + 1, valueCol)] = { ...cells[keyOf(at + 1, valueCol)], f: `SUM(${m![1]}${m![2]}:${m![1]}${at + 1})` }
  return { table: { ...next, sheets: [{ ...s, cells }, ...next.sheets.slice(1)] }, key: keyOf(at, valueCol) }
}
