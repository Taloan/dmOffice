// Ausgeblendetes und Kommentare in Excel-Dateien, hin und zurück
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { colIndex } from '../src/office/formula.ts'
import type { Sheet, Table } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const round = async (t: Table) => {
  const out = await exportXlsx(t), back = await importSheet('a.xlsx', out.data, 'de'), zip = openZip(out.data, LIMITS)
  assert.deepEqual([out.notes, back.notes], [[], []])
  return { t: back.table, part: async (n: string) => { const d = await zip.read(n); return d && new TextDecoder().decode(d) } }
}
const T = (...sheets: Partial<Sheet>[]): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: sheets.map((s, i) => ({ id: 's' + i, name: 'S' + i, cells: {}, ...s })) })
const S = colIndex('S'), AC = colIndex('AC'), BW = colIndex('BW'), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const id = (n: number) => 'k' + String(n).repeat(32)

describe('Excel: Ausgeblendetes', () => {
  it('Spalten S, AC und BW, Zeilen und Blätter hin und zurück, Breiten und Höhen bleiben', async () => {
    const cells = Object.fromEntries(Array.from({ length: BW + 2 }, (_, c) => [String.fromCharCode(...(c < 26 ? [65 + c] : [64 + Math.floor(c / 26), 65 + c % 26])) + '2', { v: c }]))
    const hidden = { row: [[1, 1], [6, 8]] as [number, number][], col: [[S, S], [AC, AC], [BW, BW]] as [number, number][] }
    const t = T({ state: 'hidden' }, { cells, cols: { [S]: 150, 3: 70 }, rows: { 7: 40 }, hidden }, { state: 'veryHidden' }), { t: back, part } = await round(t)
    assert.deepEqual(back.sheets.map(s => [s.state, s.hidden]), [['hidden', undefined], [undefined, hidden], ['veryHidden', undefined]])
    assert.deepEqual([back.sheets[1].cols![S], back.sheets[1].cols![3], back.sheets[1].rows], [150, 70, { 7: 40 }]); assert.equal(back.sheets[1].cells.BW2.v, BW)
    assert.match((await part('xl/workbook.xml'))!, /activeTab="1".*name="S0"[^>]*state="hidden".*name="S2"[^>]*state="veryHidden"/)
    assert.match((await part('xl/worksheets/sheet2.xml'))!, /tabSelected/); assert.doesNotMatch((await part('xl/worksheets/sheet1.xml'))!, /tabSelected/)
  })
  it('alles hinter dem Inhalt ausgeblendet: kurz gespeichert', async () => {
    const hidden = { row: [[1, 1], [4, 99999]] as [number, number][], col: [[3, 701]] as [number, number][] }, { t, part } = await round(T({ cells: { A1: { v: 1 }, A7: { v: 2 } }, hidden })), xml = (await part('xl/worksheets/sheet1.xml'))!
    assert.deepEqual(t.sheets[0].hidden, hidden); assert.match(xml, /zeroHeight="1"/); assert.match(xml, /<col min="4" max="16384"[^>]*hidden="1"/); assert.ok(xml.length < 2000)
  })
  it('neben einem Filter: von Hand Ausgeblendetes bleibt getrennt', async () => {
    const s: Partial<Sheet> = { cells: { A1: { v: 'Art' }, A2: { v: 'x' }, A3: { v: 'y' }, A6: { v: 1 } }, filter: { r: 0, r2: 2, c1: 0, c2: 0, hide: { 0: ['sx'] } }, hidden: { row: [[5, 5]] } }, { t } = await round(T(s))
    assert.deepEqual([t.sheets[0].filter, t.sheets[0].hidden], [s.filter, s.hidden])
  })
})
describe('Excel: Kommentare', () => {
  const comments: Sheet['comments'] = {
    B2: { id: id(1), t: 'Stimmt das <so>?\nBitte "prüfen"', by: 'Anna & Co', at: '2026-12-16T10:00:00.120Z', done: true, r: { [id(2)]: { t: 'Ja', by: 'Ben', at: '2026-12-16T11:00:00.000Z' }, [id(3)]: { t: 'Danke', by: 'Anna & Co', at: '2026-12-16T12:00:00.000Z' } } },
    C9: { id: id(4), t: 'Anna:\nNur eine Notiz', by: 'Anna', note: true },
  }
  it('mit Antworten, erledigt, Notiz: beide Formen hin und zurück', async () => {
    const { t, part } = await round(T({}, { cells: { A1: { v: 1 } }, comments })), c = t.sheets[1].comments!
    assert.deepEqual(c.B2, comments.B2); assert.deepEqual({ ...c.C9, id: id(4) }, comments.C9); assert.equal(t.sheets[0].comments, undefined)
    const threads = (await part('xl/threadedComments/threadedComment2.xml'))!, notes = (await part('xl/comments2.xml'))!, types = (await part('[Content_Types].xml'))!
    assert.equal(threads.match(/<threadedComment /g)!.length, 3); assert.doesNotMatch(threads, /Notiz/); assert.equal(notes.match(/<comment /g)!.length, 2); assert.match(notes, /tc=\{11111111-1111/)
    assert.match((await part('xl/drawings/vmlDrawing2.vml'))!, /<x:Row>8<\/x:Row><x:Column>2</); for (const x of ['vml', 'comments2', 'threadedComment2', 'person.xml']) assert.ok(types.includes(x), x)
  })
  it('nur Notizen: ohne Verfasserliste; formatierte Notiz wird gemeldet, der fette Name nicht', async () => {
    assert.equal(await (await round(T({ comments: { A1: comments.C9 } }))).part('xl/persons/person.xml'), null)
    const rel = (...l: string[][]) => `<Relationships>${l.map(([t, to], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"/>`).join('')}</Relationships>`, run = (t: string, b = '') => `<r><rPr>${b}</rPr><t>${t}</t></r>`
    const x = await importSheet('a.xlsx', await makeZip([['_rels/.rels', rel(['officeDocument', 'xl/workbook.xml'])], ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="S" r:id="r1"/></sheets></workbook>`], ['xl/_rels/workbook.xml.rels', rel(['worksheet', 'worksheets/s.xml'])], ['xl/worksheets/s.xml', '<worksheet><sheetData/></worksheet>'],
      ['xl/worksheets/_rels/s.xml.rels', rel(['comments', '../c.xml'])], ['xl/c.xml', `<comments><authors><author>Anna</author></authors><commentList><comment ref="A1" authorId="0"><text>${run('Anna:', '<b/>')}${run('\neins')}</text></comment><comment ref="B1" authorId="0"><text>${run('fett', '<b/>')}</text></comment><comment ref="ZZZ1" authorId="0"><text><t>weg</t></text></comment></commentList></comments>`]]), 'de')
// [feature:xlsxkeep]
    assert.deepEqual(x.notes.map(n => [n.k, n.cells]), [['outside', ['S!ZZZ1']]]); assert.deepEqual([x.table.sheets[0].comments!.A1.t, x.table.sheets[0].comments!.A1.by], ['Anna:\neins', 'Anna'])
// [feature:xlsxkeep:else]
//     assert.deepEqual(x.notes.map(n => [n.k, n.cells]), [['outside', ['S!ZZZ1']], ['commentStyle', ['S!B1']]]); assert.deepEqual([x.table.sheets[0].comments!.A1.t, x.table.sheets[0].comments!.A1.by], ['Anna:\neins', 'Anna'])
// [/feature:xlsxkeep]
  })
})
