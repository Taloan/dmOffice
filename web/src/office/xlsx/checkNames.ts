// Namen und Tabellenbereiche aus Excel-Formeln durch die Bereiche ersetzen, die sie meinen. Nur für Eingaberegeln und bedingte Formatierungen.
import { boxOf, isError, keyOf, parse, refSpans, type Value, writeRef } from '../formula.ts'


/** Tabellenbereich: Überschriften in Zeile r1, total: mit Ergebniszeile */
export interface TableArea { name: string; sheet: string; r1: number; r2: number; c1: number; c2: number; head: boolean; total: boolean; cols: string[] }
export interface Book {
  /** Name in Kleinbuchstaben → Formel; „blatt!name“ für Namen, die nur auf einem Blatt gelten */
  names: Map<string, string>
  tables: TableArea[]
  value: (sheet: string, key: string) => Value | undefined
}
const abs = (sheet: string, r1: number, c1: number, r2: number, c2: number) => { const e = (row: number, col: number) => ({ row, col, absRow: true, absCol: true }); return writeRef({ sheet, a: e(r1, c1), b: r1 === r2 && c1 === c2 ? null : e(r2, c2) }) }

/** „Tabelle1[Spalte]“, „Tabelle1[]“ oder „Tabelle1“ als Bereich; null: keine solche Angabe */
function tableRef(s: string, b: Book): string | null {
  const m = /^([\p{L}_\\][\p{L}\p{N}_.\\]*)(?:\[(.*)\])?$/su.exec(s.trim()), t = m && b.tables.find(x => x.name.toLowerCase() === m[1].toLowerCase())
  if (!t) return null
  const r1 = t.r1 + (t.head ? 1 : 0), r2 = t.r2 - (t.total ? 1 : 0)
  let col = (m![2] ?? '').trim()
  const part = /^\[#(?:Data|Daten)\]\s*[,;]\s*(.*)$/i.exec(col)
  if (part) col = part[1]
  col = col.replace(/^\[(.*)\]$/s, '$1').replace(/'(.)/g, '$1')
  if (!col || /^#(Data|Daten)$/i.test(col)) return abs(t.sheet, r1, t.c1, r2, t.c2)
  const i = t.cols.findIndex(x => x.toLowerCase() === col.toLowerCase())
  return i < 0 ? null : abs(t.sheet, r1, t.c1 + i, r2, t.c1 + i)
}
/** Formel mit ersetzten Namen. fixed: Ein Bereich, der sich in Excel selbst anpasst (BEREICH.VERSCHIEBEN), ist jetzt fest. */
export function resolveNames(src: string, sheet: string, b: Book, depth = 0): { f: string; fixed: boolean } {
  const s = src.trim().replace(/^=/, '').trim()
  if (depth > 8) return { f: s, fixed: false }
  const again = (x: string) => resolveNames(x, sheet, b, depth + 1), bare = s.replace(/^(?:'(?:[^']|'')*'|[\p{L}\p{N}_.]+)!(?=[\p{L}_\\][\p{L}\p{N}_.\\]*$)/u, x => /^\$?[A-Z]{1,3}\$?\d+$/i.test(s.slice(x.length)) ? x : '')
  const named = b.names.get(`${sheet.toLowerCase()}!${bare.toLowerCase()}`) ?? b.names.get(bare.toLowerCase())
  if (named !== undefined) return again(named)
  const table = tableRef(s, b)
  if (table) return { f: table, fixed: false }
  const text = /^INDIRECT\(\s*"((?:[^"]|"")*)"\s*(?:,[^,]*)?\)$/i.exec(s)
  if (text) return again(text[1].replace(/""/g, '"'))
  // Üblicher Weg zu wachsenden Listen: BEREICH.VERSCHIEBEN(Anfang; 0; 0; ANZAHL2(Spalte)…; 1)
  const off = /^OFFSET\(\s*([^,()]+?)\s*,\s*(-?\d*)\s*,\s*(-?\d*)\s*,(.+?)(?:,\s*1?\s*)?\)$/is.exec(s)
  if (off) try {
    const r = parse(again(off[1]).f).refs[0], o = boxOf(r, 0), on = r.sheet ?? sheet, r1 = o.r1 + Number(off[2] || 0), c = o.c1 + Number(off[3] || 0)
    let r2 = r1
    for (let i = r1, gap = 0; gap < 20; i++) { const v = b.value(on, keyOf(i, c)); if (v == null || v === '' || isError(v)) gap++; else { r2 = i; gap = 0 } }
    return { f: abs(on, r1, c, r2, c), fixed: true }
  } catch { /* unverändert weiter */ }
  // Namen mitten in einer Formel
  let out = '', at = 0, fixed = false
  const put = (x: string) => x.split(/("(?:[^"]|"")*")/).map((y, i) => i % 2 ? y : y.replace(/(?<![\p{L}\p{N}_.!'$\]])[\p{L}_\\][\p{L}\p{N}_.\\]*(?:\[[^[\]]*\])?(?![\p{L}\p{N}_.!'(])/gu, w => {
    const n = b.names.get(`${sheet.toLowerCase()}!${w.toLowerCase()}`) ?? b.names.get(w.toLowerCase()), t = n === undefined ? tableRef(w, b) : null
    if (n === undefined) return t ?? w
    const z = again(n); fixed ||= z.fixed
    return /^[^+\-*/^&<>=]+$/.test(z.f) ? z.f : `(${z.f})`
  })).join('')
  let spans: ReturnType<typeof refSpans> = []
  try { spans = refSpans(s, 'en') } catch { /* dann ohne */ }
  for (const x of spans) { out += put(s.slice(at, x.from)) + s.slice(x.from, x.to); at = x.to }
  return { f: out + put(s.slice(at)), fixed }
}
