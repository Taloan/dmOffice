// [feature:tableformat]
// Vorschaubild einer Tabellenvorlage: eine kleine Tabelle, gezeichnet mit denselben Regeln wie das Blatt (tableView), als SVG in einer Adresse.
import type { TableStyle } from './runs.ts'
import type { Table } from './table.ts'
import { tableView } from './tableLook.ts'
import type { Edge } from './tableStyles.ts'

export interface PreviewFlags { head?: boolean; total?: boolean }
const N = 5, cache = new Map<string, string>()
export function tablePreview(ts: TableStyle, theme: string[] | undefined, w: number, h: number, o: PreviewFlags = {}): string {
  const id = JSON.stringify([ts, theme, w, h, o]), old = cache.get(id)
  if (old) return old
  const t = { format: 'dmtable', version: 1, sheets: [{ id: 'p', name: 'P', cells: {} }], ...(theme ? { keep: { th: theme } } : {}), names: { T: { f: 'P!$A$1:$E$5', cols: ['a', 'b', 'c', 'd', 'e'], ts, ...(o.head === false ? { head: false } : {}), ...(o.total ? { total: true } : {}) } } } as unknown as Table
  const v = tableView(t, t.sheets[0]), x = (i: number) => 1 + Math.round(i * (w - 2) / N), y = (i: number) => 1 + Math.round(i * (h - 2) / N), rect = (l: number, top: number, width: number, height: number, c: string) => `<rect x="${l}" y="${top}" width="${width}" height="${height}" fill="${c}"/>`
  let fills = rect(0, 0, w, h, '#fff'), lines = '', texts = ''
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const look = v?.at(r, c), l = x(c), top = y(r), cw = x(c + 1) - l, ch = y(r + 1) - top
    if (look?.bg) fills += rect(l, top, cw, ch, look.bg)
    // Dicke Linien wirken klein sonst wie Balken
    const line = (e: Edge | undefined, across: boolean, at: number) => {
      if (!e) return
      const one = (d: number) => { lines += across ? rect(l, Math.min(h - 1, Math.max(0, at + d)), cw, 1, e.c) : rect(Math.min(w - 1, Math.max(0, at + d)), top, 1, ch, e.c) }
      if (e.k === 'double') { one(-1); one(1) } else { one(0); if (e.w > 1) one(-1) }
    }
    line(look?.e?.t, true, top); line(look?.e?.b, true, top + ch); line(look?.e?.l, false, l); line(look?.e?.r, false, l + cw)
    const dash = Math.round(cw * 0.5)
    texts += rect(l + Math.round((cw - dash) / 2), top + Math.floor(ch / 2), dash, look?.b && h > 34 ? 2 : 1, look?.c ?? '#000000')
  }
  const out = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" shape-rendering="crispEdges">${fills}${lines}<g opacity=".6">${texts}</g></svg>`)
  if (cache.size > 800) cache.clear()
  cache.set(id, out)
  return out
}
// [/feature:tableformat]
