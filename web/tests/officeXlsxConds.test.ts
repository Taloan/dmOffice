import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Area } from '../src/office/areas.ts'
import { type Cond, ordered } from '../src/office/conds.ts'
import type { Table } from '../src/office/table.ts'
import { exportXlsx, importSheet, type Imported } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rel = (l: [string, string][]) => `<Relationships xmlns="x">${l.map(([t, to], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"/>`).join('')}</Relationships>`
const DXFS = '<dxfs count="3"><dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf><dxf><font><i val="0"/><color theme="4"/></font><fill><patternFill patternType="solid"><fgColor rgb="FF000000"/><bgColor rgb="FFC6EFCE"/></patternFill></fill></dxf><dxf><border><bottom style="medium"/></border><numFmt numFmtId="170" formatCode="0.0%"/></dxf></dxfs>'
const STYLES = `<styleSheet><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="1"><xf/></cellXfs>${DXFS}</styleSheet>`
const open = async (after: string, cells = ''): Promise<Imported> => importSheet('a.xlsx', await makeZip([
  ['_rels/.rels', rel([['officeDocument', 'xl/workbook.xml']])],
  ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="Liste" sheetId="1" r:id="r1"/><sheet name="Zwei" sheetId="2" r:id="r2"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels', rel([['worksheet', 'worksheets/sheet1.xml'], ['worksheet', 'worksheets/sheet2.xml'], ['styles', 'styles.xml']])],
  ['xl/styles.xml', STYLES],
  ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${cells}</sheetData>${after}</worksheet>`],
  ['xl/worksheets/sheet2.xml', '<worksheet><sheetData/></worksheet>'],
]), 'de')
const cf = (sqref: string, rule: string) => `<conditionalFormatting sqref="${sqref}">${rule}</conditionalFormatting>`
const is = (p: number, dxf: number, op: string, v: string, extra = '') => `<cfRule type="cellIs" dxfId="${dxf}" priority="${p}" operator="${op}"${extra}><formula>${v}</formula></cfRule>`
const expr = (p: number, dxf: number, f: string) => `<cfRule type="expression" dxfId="${dxf}" priority="${p}"><formula>${f}</formula></cfRule>`
const list = (t: Table): Cond[] => ordered(t.sheets[0]).map(([, x]) => JSON.parse(JSON.stringify(x)))
const kinds = (x: Imported) => x.notes.map(n => n.k)
const again = async (t: Table) => { const o = await exportXlsx(t); return { out: o, back: await importSheet('a.xlsx', o.data, 'de'), xml: new TextDecoder().decode((await openZip(o.data, LIMITS).read('xl/worksheets/sheet1.xml'))!), styles: new TextDecoder().decode((await openZip(o.data, LIMITS).read('xl/styles.xml'))!) } }
const sorted = (a: Area[]) => [...a].sort((p, q) => p[0] - q[0] || p[1] - q[1])

describe('Excel: bedingte Formatierung lesen', () => {
  it('liest Arten, Formate und Reihenfolge', async () => {
    const x = await open(cf('A1:A9', is(2, 0, 'greaterThan', '5')) + cf('B1:B9', '<cfRule type="containsText" dxfId="1" priority="1" operator="containsText" text="ab&quot;c"><formula>NOT(ISERROR(SEARCH("ab""c",B1)))</formula></cfRule>')
      + cf('C1:C9', '<cfRule type="top10" dxfId="0" priority="3" rank="3" bottom="1" stopIfTrue="1"/>') + cf('D1:D9', '<cfRule type="timePeriod" dxfId="2" priority="4" timePeriod="lastMonth"/>'))
    assert.deepEqual(kinds(x), [])
    const l = list(x.table)
    assert.deepEqual(l.map(c => c.k), ['text', 'cell', 'top', 'date'])
    assert.deepEqual(l[0].s, { i: false, c: '#4472C4', bg: '#C6EFCE' })
    assert.equal(l[0].a, '"ab""c"')
    assert.deepEqual(l[1], { k: 'cell', n: 2, op: '>', a: '5', on: [[0, 0, 8, 0]], s: { b: true, c: '#9C0006', bg: '#FFC7CE' } })
    assert.deepEqual([l[2].top, l[2].not, l[2].stop], [3, true, true])
    assert.deepEqual(l[3].s, { bb: 2, nf: { k: 'pct', d: 1 } })
    assert.equal(l[3].when, 'lastMonth')
  })
  it('liest Farbskala, Datenbalken mit Erweiterung und Symbole', async () => {
    const scale = '<cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/><color rgb="FFF8696B"/><color rgb="FFFFEB84"/><color rgb="FF63BE7B"/></colorScale></cfRule>'
    const bar = '<cfRule type="dataBar" priority="2"><dataBar showValue="0"><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="u"><x14:id>{AA-1}</x14:id></ext></extLst></cfRule>'
    const icons = '<cfRule type="iconSet" priority="3"><iconSet iconSet="3Arrows" reverse="1"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="num" val="7" gte="0"/></iconSet></cfRule>'
    const ext = '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="u" xmlns:xm="m"><x14:conditionalFormattings>'
      + '<x14:conditionalFormatting><x14:cfRule type="dataBar" id="{AA-1}"><x14:dataBar minLength="0" maxLength="100" gradient="0"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:negativeFillColor rgb="FFFF0000"/></x14:dataBar></x14:cfRule><xm:sqref>B1:B9</xm:sqref></x14:conditionalFormatting>'
      + '<x14:conditionalFormatting><x14:cfRule type="iconSet" priority="4" id="{BB-2}"><x14:iconSet iconSet="3Stars"><x14:cfvo type="percent"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>40</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>80</xm:f></x14:cfvo></x14:iconSet></x14:cfRule><xm:sqref>D1:D9</xm:sqref></x14:conditionalFormatting>'
      + '</x14:conditionalFormattings></ext></extLst>'
    const x = await open(cf('A1:A9', scale) + cf('B1:B9', bar) + cf('C1:C9', icons) + ext)
    assert.deepEqual(kinds(x), [])
    const l = list(x.table)
    assert.deepEqual(l.map(c => c.k), ['scale', 'bar', 'icons', 'icons'])
    assert.deepEqual(l[0].pts, [{ t: 'min', c: '#F8696B' }, { t: 'pctl', v: '50', c: '#FFEB84' }, { t: 'max', c: '#63BE7B' }])
    assert.deepEqual([l[1].pts, l[1].c, l[1].neg, l[1].solid, l[1].bare], [[{ t: 'auto' }, { t: 'auto' }], '#638EC6', '#FF0000', true, true])
    assert.deepEqual([l[2].set, l[2].rev, l[2].pts![2]], ['3Arrows', true, { t: 'num', v: '7', over: true }])
    assert.deepEqual([l[3].set, l[3].on], ['3Stars', [[0, 3, 8, 3]]])
  })
  it('fasst eine Regel, die in Teilbereiche und Blöcke zerstückelt ist, zu einer zusammen', async () => {
    const parts: string[] = []
    // Spalten N bis AE, Zeilen 5 bis 107: Jede Zeile ein Teil, dazwischen auch Regeln anderer Art
    for (let r = 5; r <= 107; r++) parts.push(cf(`N${r}:AE${r}`, is(1 + (r % 2 ? 0 : 0) + r * 2, 0, 'equal', '"x"')))
    parts.push(cf('A1:A3', is(500, 1, 'equal', '"y"')))
    const x = await open(parts.join(''))
    assert.deepEqual(kinds(x), [])
    const l = list(x.table)
    assert.equal(l.length, 2)
    assert.deepEqual(l[0].on, [[4, 13, 106, 30]])
    assert.deepEqual(l[1].on, [[0, 0, 2, 0]])
  })
  it('fasst Regeln mit Formeln nur zusammen, wenn sie auf dieselbe Bezugszelle umgerechnet gleich sind', async () => {
    const same = await open(cf('A5:B6', expr(1, 0, '$A5>5')) + cf('A9:B10', expr(2, 0, '$A9>5')) + cf('D1:D2', expr(3, 0, '$A1>5')) + cf('D9:D10', expr(4, 0, '$A9>6')))
    const l = list(same.table)
    assert.equal(l.length, 2)
    assert.deepEqual(sorted(l[0].on), [[0, 3, 1, 3], [4, 0, 5, 1], [8, 0, 9, 1]])
    assert.equal(l[0].a, '$A5>5')
    assert.equal(l[1].a, '$A9>6')
    const other = await open(cf('A5:A6', expr(1, 0, '$A5>5')) + cf('A9:A10', expr(2, 0, '$B9>5')))
    assert.equal(list(other.table).length, 2)
    // Absoluter Bezug: gleich, wo auch immer die Regel steht
    assert.equal(list((await open(cf('A5:A6', expr(1, 0, '$H$1>5')) + cf('A9:A10', expr(2, 0, '$H$1>5')))).table).length, 1)
  })
  it('hält Regeln auseinander, wenn eine andere dazwischen dieselben Zellen trifft', async () => {
    const x = await open(cf('A1:A3', is(1, 0, 'equal', '1')) + cf('A5:A7', is(3, 0, 'equal', '1')) + cf('A5:A7', is(2, 1, 'greaterThan', '0')))
    assert.equal(list(x.table).length, 3)
    const y = await open(cf('A1:A3', is(1, 0, 'equal', '1')) + cf('A5:A7', is(3, 0, 'equal', '1')) + cf('C5:C7', is(2, 1, 'greaterThan', '0')))
    assert.equal(list(y.table).length, 2)
  })
  it('fasst Auswertungen über alle Zellen nicht zusammen', async () => {
    const top = (sq: string, p: number) => cf(sq, `<cfRule type="top10" dxfId="0" priority="${p}" rank="1"/>`)
    assert.equal(list((await open(top('A1:A3', 1) + top('A5:A7', 2))).table).length, 2)
  })
  it('meldet nur, was nicht übernommen wird', async () => {
    const x = await open(cf('A1', '<cfRule priority="1"/>') + cf('B1', is(2, 0, 'equal', '1')))
    assert.deepEqual(x.notes, [{ k: 'condition', n: 1, cells: ['Liste!A1'] }])
    assert.equal(list(x.table).length, 1)
  })
})

describe('Excel: bedingte Formatierung schreiben', () => {
  it('Hin und Zurück für alle Arten', async () => {
    const on = (a: Area): Area[] => [a]
    const conds: Cond[] = [
      { k: 'cell', n: 1, op: 'between', a: '1', b: '9', on: on([0, 0, 9, 0]), s: { b: true, c: '#9C0006', bg: '#FFC7CE', nf: { k: 'pct', d: 1 } }, stop: true },
      { k: 'text', n: 2, a: '"ab"', how: 'start', on: on([0, 1, 9, 1]), s: { i: false, bt: 2 } },
      { k: 'text', n: 3, a: '"ab"', not: true, on: on([0, 1, 9, 1]), s: { u: true } },
      { k: 'date', n: 4, when: 'thisMonth', on: on([0, 2, 9, 2]), s: { bg: '#00FF00' } },
      { k: 'blank', n: 5, not: true, on: on([0, 3, 9, 3]), s: { st: true } },
      { k: 'error', n: 6, on: on([0, 3, 9, 3]), s: { c: '#FF0000' } },
      { k: 'dup', n: 7, not: true, on: on([0, 4, 9, 4]), s: { bg: '#123456' } },
      { k: 'top', n: 8, top: 10, pct: true, not: true, on: on([0, 5, 9, 5]), s: { b: true } },
      { k: 'avg', n: 9, eq: true, dev: 2, not: true, on: on([0, 6, 9, 6]), s: { b: true } },
      { k: 'formula', n: 10, a: '$A2>$H$1', at: 'A2', on: on([1, 7, 9, 8]), s: { bg: '#ABCDEF' } },
      { k: 'scale', n: 11, pts: [{ t: 'min', c: '#FF0000' }, { t: 'num', v: '5', c: '#FFFF00' }, { t: 'pct', v: '90', c: '#00FF00' }], on: on([0, 9, 9, 9]) },
      { k: 'bar', n: 12, pts: [{ t: 'auto' }, { t: 'auto' }], c: '#638EC6', neg: '#FF0000', solid: true, bare: true, on: on([0, 10, 9, 10]) },
      { k: 'icons', n: 13, set: '3Arrows', rev: true, pts: [{ t: 'pct', v: '0' }, { t: 'pct', v: '33' }, { t: 'num', v: '7', over: true }], on: on([0, 11, 9, 11]) },
      { k: 'icons', n: 14, set: '5Boxes', bare: true, pts: [0, 20, 40, 60, 80].map(v => ({ t: 'pct' as const, v: String(v) })), on: on([0, 12, 9, 12]) },
    ]
    const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'Liste', cells: {}, conds: Object.fromEntries(conds.map((c, i) => ['c' + String(i).padStart(4, '0'), c])) }] }
    const r = await again(t)
    assert.deepEqual(r.back.notes, [])
    assert.match(r.styles, /<dxfs count="/)
    assert.match(r.xml, /<x14:conditionalFormatting/)
    const back = list(r.back.table)
    assert.deepEqual(back.map(c => { const { at: _a, ...x } = c; return x }), conds.map(c => { const { at: _a, ...x } = c; return x }))
  })
  it('schreibt die Formel für die Ecke des Bereichs', async () => {
    const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'Liste', cells: {}, conds: { cabcd: { k: 'formula', n: 1, a: '$A2>5', at: 'A2', on: [[4, 1, 8, 3]], s: { b: true } } } }] }
    const r = await again(t)
    assert.match(r.xml, /sqref="B5:D9"/)
    assert.match(r.xml, /<formula>\$A5&gt;5<\/formula>/)
    assert.equal(list(r.back.table)[0].a, '$A5>5')
  })
  it('nennt, was Excel nicht lesen kann', async () => {
    const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'Liste', cells: {}, conds: { cabcd: { k: 'formula', n: 1, a: 'A1+B1', at: 'B1', on: [[0, 0, 3, 0]], s: { b: true } } } }] }
    const r = await again(t)
    assert.deepEqual(r.out.notes.map(n => n.k), ['exportCond'])
  })
})
