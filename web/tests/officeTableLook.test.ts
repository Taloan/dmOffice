// [feature:tableformat]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, it } from 'node:test'
import { bakeTables, tableView, withTable } from '../src/office/tableLook.ts'
import { useTableFormat } from '../src/office/tabMode.ts'
import { TABLE_STYLES, readPart, rulesFor } from '../src/office/tableStyles.ts'
import type { Cell, Table } from '../src/office/table.ts'
import type { TableStyle } from '../src/office/runs.ts'

useTableFormat(() => true)
/** Design der Mappe, mit der in Excel gemessen wurde */
const THEME = 'FFFFFF 000000 E8E8E8 0E2841 156082 E97132 196B24 0F9ED5 A02B93 4EA72E 467886 96607D'.split(' ')
const table = (ts: TableStyle, rows = 4, more: object = {}, name: object = {}): Table => {
  const cells: Record<string, Cell> = {}
  for (let r = 0; r <= rows + 1; r++) for (const c of 'BCDE') cells[c + (r + 2)] = { v: r ? r : c }
  return { format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'T', cells, ...more }], keep: { th: THEME }, names: { X: { f: `T!$B$2:$E$${rows + 3}`, cols: ['B', 'C', 'D', 'E'], total: true, fb: true, ts, ...name } } }
}
const view = (t: Table, off?: Set<number>) => tableView(t, t.sheets[0], off)!

describe('Tabellenbereiche: Aussehen', () => {
  it('alle 60 Vorlagen zeigen dieselben Farben und Linien wie Excel', () => {
    assert.equal(TABLE_STYLES.length, 60)
    let n = 0
    for (const l of fs.readFileSync(new URL('./fixtures/tables/vorlagen.txt', import.meta.url), 'utf8').trim().split(/\r?\n/)) {
      const [tag, all] = l.split(': '), [style, mode] = tag.split(' '), gone = mode === 'hand' || mode === 'filter'
      const v = view(table({ n: 'TableStyle' + style, ...(mode === 'alle' ? { rs: true, cs: true, fc: true, lc: true } : mode === 'spalten' ? { cs: true } : { rs: true }) }, 4, mode === 'hand' ? { hidden: { row: [[3, 3]] } } : {}), mode === 'filter' ? new Set([3]) : undefined)
      const rows = [0, 1, 2, 3, 4, 5].filter(r => !gone || r !== 2), look = (i: number, c: number) => rows[i] === undefined || c < 0 || c > 3 ? null : v.at(rows[i] + 1, c + 1)
      all.split('|').forEach((want, j) => {
        const r = Math.floor(j / 4), c = j % 4, i = rows.indexOf(r)
        if (i < 0) return
        // Excel nennt eine Kante bei beiden Zellen, hier steht sie an einer
        const x = look(i, c), e = { t: x?.e?.t ?? look(i - 1, c)?.e?.b, l: x?.e?.l ?? look(i, c - 1)?.e?.r, b: x?.e?.b ?? look(i + 1, c)?.e?.t, r: x?.e?.r ?? look(i, c + 1)?.e?.l }
        const got = [x?.bg?.slice(1) ?? '-', x?.c?.slice(1) ?? '000000', x?.b ? '1' : '0', ...(['t', 'l', 'b', 'r'] as const).flatMap(s => e[s] ? [s + e[s]!.w + e[s]!.k[0] + e[s]!.c.slice(1)] : [])].join(' ')
        assert.equal(got, want, `${tag} Zeile ${r}, Spalte ${c}`); n++
      })
    }
    assert.ok(n > 1700)
  })
  it('eine Kante steht nur an einer der beiden Zellen', () => {
    const v = view(table({ n: 'TableStyleMedium9', rs: true }))
    assert.ok(v.at(1, 1)!.e!.b); assert.equal(v.at(2, 1)!.e?.t, undefined)
    assert.ok(v.at(3, 1)!.e!.t); assert.equal(v.at(2, 1)!.e?.b, undefined)
  })
  it('Streifen zählen sichtbare Zeilen, eigenes Format geht vor', () => {
    const t = table({ n: 'TableStyleMedium2', rs: true }), v = view(t, new Set([3])), bg = (r: number) => v.at(r, 1)?.bg
    assert.ok(bg(2)); assert.equal(bg(4), undefined); assert.equal(bg(5), bg(2)); assert.equal(v.at(3, 1), null)
    assert.deepEqual(withTable(v.at(2, 1), { bg: '#123456', i: true }), { c: '#000000', bg: '#123456', i: true })
    assert.equal(v.at(0, 0), null); assert.equal(v.tableAt(2, 1)!.name, 'X'); assert.equal(v.tableAt(8, 1), null)
  })
  it('ohne Vorlage nichts zu zeichnen, die Lage bleibt bekannt; Schalter aus: gar nichts', () => {
    const t = table({ rs: true }), v = view(t); assert.equal(v.at(1, 1), null); assert.equal(v.tables.length, 1)
    useTableFormat(() => false); assert.equal(tableView(t, t.sheets[0]), null); assert.equal(bakeTables(table({ n: 'TableStyleMedium2' })).sheets[0].cells.B2.s, undefined); useTableFormat(() => true)
  })
  it('eigene Vorlage aus Excel: breite Streifen, Linien innen, erste Zelle der Überschrift', () => {
    const d = (x: string) => `<dxf>${x}</dxf>`, fill = (c: string) => d(`<fill><patternFill><bgColor rgb="FF${c}"/></patternFill></fill>`)
    const ts: TableStyle = { n: 'Meine', rs: true, fc: true, x: [{ t: 'wholeTable', d: d('<border><left style="thin"><color rgb="FF112233"/></left><vertical style="double"><color rgb="FF445566"/></vertical></border>') }, { t: 'firstRowStripe', s: 2, d: fill('AAAAAA') }, { t: 'secondRowStripe', s: 1, d: fill('BBBBBB') }, { t: 'firstHeaderCell', d: d('<font><b/><i val="0"/><color rgb="FF00FF00"/></font>') }] }
    const v = view(table(ts, 6)), bg = (r: number) => v.at(r, 2)?.bg
    assert.deepEqual([2, 3, 4, 5, 6, 7].map(bg), ['#AAAAAA', '#AAAAAA', '#BBBBBB', '#AAAAAA', '#AAAAAA', '#BBBBBB'])
    assert.deepEqual(v.at(1, 1)!.c, '#00FF00'); assert.equal(v.at(1, 1)!.b, true); assert.equal(v.at(1, 2)!.b, undefined)
    assert.deepEqual(v.at(2, 1)!.e!.l, { w: 1, k: 'solid', c: '#112233' }); assert.deepEqual(v.at(2, 2)!.e!.l, { w: 3, k: 'double', c: '#445566' })
    assert.deepEqual(readPart(d('<fill><patternFill patternType="solid"><fgColor rgb="FF010203"/></patternFill></fill>')), { bg: '#010203' })
  })
  it('Aussehen fest in die Zellen schreiben, nur wo nichts Eigenes steht', () => {
    const t = table({ n: 'TableStyleMedium2', rs: true }); t.sheets[0].cells.B3.s = { bg: '#010101' }
    const c = bakeTables(t).sheets[0].cells; assert.equal(c.B3.s!.bg, '#010101'); assert.equal(c.C3.s!.bg, '#C0E6F5'); assert.equal(c.B2.s!.b, true); assert.equal(t.sheets[0].cells.C3.s, undefined)
  })
  it('100000 Zeilen: Zeichnen einer Seite bleibt schnell', () => {
    const cells: Record<string, Cell> = { A1: { v: 'A' } }, t: Table = { format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'T', cells }], names: { X: { f: 'T!$A$1:$Z$99999', cols: Array.from({ length: 26 }, (_, i) => 'S' + i), ts: { n: 'TableStyleMedium2', rs: true } } } }
    const from = performance.now(), v = view(t, new Set(Array.from({ length: 30000 }, (_, i) => i * 3 + 2)))
    for (let r = 90000; r < 90200; r++) for (let c = 0; c < 26; c++) v.at(r, c)
    assert.ok(performance.now() - from < 1500, `${performance.now() - from} ms`); assert.ok(rulesFor({ n: 'TableStyleDark11' })); assert.equal(rulesFor({ n: 'TableStyleDark12' }), null)
  })
})
// [/feature:tableformat]
