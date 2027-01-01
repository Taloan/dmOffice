// Dokument als Word-Datei: rechnende Tabellen mit fertigen Werten, Wertfelder als Text. Interne Spalten stehen nie darin.
import type { Node } from 'prosemirror-model'
import { Transform } from 'prosemirror-transform'
import { keyOf, type Lang } from '../formula.ts'
import { COL_W } from '../grid.ts'
import type { Note } from '../docx/notes.ts'
import type { WordCell, WordEdge, WordEdges, WordTable } from '../docx/write.ts'
import { INK, lineOf, lineWidth } from '../cellLook.ts' // [feature:cellformat]
import { mergesOf } from '../merge.ts'
import { formatColor, type Sheet, sideOf, type Style } from '../table.ts'
import { type CalcAttrs, cellText, headRows, publish, sizeOf, valuesOf } from './calc.ts'
import { fieldsOf, valueText } from './calcTools.ts'
import type { Doc } from './format.ts'
import { schema } from './schema.ts'

// [feature:cellformat]
const edgeOf = (s: Style | undefined, k: 'bt' | 'bl' | 'bb' | 'br'): WordEdge | undefined => s?.[k] ? { css: lineOf(s[k]!).css, w: lineWidth(s[k]!), color: s[`${k}c`] ?? INK } : undefined
// [feature:cellformat:else]
// const edgeOf = (s: Style | undefined, k: 'bt' | 'bl' | 'bb' | 'br'): WordEdge | undefined => s?.[k] ? { css: 'solid', w: s[k]!, color: '#1b1b1b' } : undefined
// [/feature:cellformat]
/** Selbst gesetzte Rahmen einer Zelle oder eines Verbunds; ein Verbund hat rechts und unten die seiner letzten Zelle */
function edgesOf(sheet: Sheet, r1: number, c1: number, r2: number, c2: number): { edges?: WordEdges } {
  const a = sheet.cells[keyOf(r1, c1)]?.s, z = sheet.cells[keyOf(r2, c2)]?.s, top = edgeOf(a, 'bt'), left = edgeOf(a, 'bl'), bottom = edgeOf(z, 'bb'), right = edgeOf(z, 'br')
  return top || left || bottom || right ? { edges: { ...(top ? { top } : {}), ...(left ? { left } : {}), ...(bottom ? { bottom } : {}), ...(right ? { right } : {}) } } : {}
}

export function wordTable(all: CalcAttrs): WordTable | null {
  const a = publish(all, true)?.attrs
  if (!a) return null
  const { rows, cols } = sizeOf(a), sheet = a.table.sheets[0], vals = valuesOf(a.table), merges = mergesOf(sheet)
  const at = (r: number, c: number): WordCell | null => {
    const m = merges.at(r, c)
    if (m && (m.r1 !== r || m.c1 !== c)) return null
    const span = m ? { span: [m.r2 - m.r1 + 1, m.c2 - m.c1 + 1] as [number, number] } : {}, key = keyOf(r, c), s = sheet.cells[key]?.s, text = cellText(a, key), v = vals.get(key), ink = formatColor(v, s?.nf) ?? s?.c
    if (!text && !s && !m) return null
    return { text, ...span, ...edgesOf(sheet, r, c, m?.r2 ?? r, m?.c2 ?? c), align: s?.al || v != null ? sideOf(s, v) : 'left', ...(s?.b ? { bold: true } : {}), ...(s?.i ? { italic: true } : {}), ...(ink ? { color: ink } : {}), ...(s?.bg ? { bg: s.bg } : {}) }
  }
  const list = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_x, c) => at(r, c)))
  return { head: headRows(a), lines: a.lines, cols: Array.from({ length: cols }, (_, c) => ({ width: sheet.cols?.[c] ?? COL_W })), rows: list }
}
/** Wertfelder durch ihren Text ersetzen */
export function textFields(doc: Node): Node {
  const tr = new Transform(doc)
  for (const f of fieldsOf(doc).reverse()) { const x = valueText(doc, f.node); if (x) tr.replaceWith(f.pos, f.pos + 1, schema.text(x, f.node.marks)); else tr.delete(f.pos, f.pos + 1) }
  return tr.doc
}
export async function toWord(d: Doc, lang: Lang): Promise<{ blob: Blob; notes: Note[] }> {
  const { DOCX_MIME, exportDocx } = await import('../docx/index.ts')
  const doc = textFields(d.doc)
  const { data, notes } = await exportDocx({ doc, files: d.files }, { lang, blocks: { calc: n => wordTable(n.attrs as CalcAttrs) },
    // [feature:docchart]
    figure: async (n: Node) => (await import('./figureView')).rasterOf(n, doc, lang === 'de' ? 'Tabelle fehlt' : 'Table missing'),
    // [/feature:docchart]
  })
  return { blob: new Blob([data as BlobPart], { type: DOCX_MIME }), notes }
}
