// [feature:tablecharts]
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { type Chart, chartData, isChart, niceTicks, shiftChart, ticksOf } from '../src/office/charts.ts'
import { compute } from '../src/office/compute.ts'
import { isPic, type Pic } from '../src/office/images.ts'
import { apply, invert, type NumberFormat, type Op, readTable, show, type Table, transform, writeTable } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { readChart, readRef } from '../src/office/xlsx/charts.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

const cells = (rows: (string | number | null)[][]) => Object.fromEntries(rows.flatMap((r, i) => r.flatMap((v, j) => v === null ? [] : [[String.fromCharCode(65 + j) + (i + 1), { v }]])))
const sheet = (rows: (string | number | null)[][], images?: Record<string, Pic>) => ({ id: 's', name: 'Umsatz 2026', cells: cells(rows), ...(images ? { images } : {}) })
const table = (rows: (string | number | null)[][], images?: Record<string, Pic>): Table => ({ format: 'dmtable', version: 1, sheets: [sheet(rows, images)] })
const data = (t: Table, c: Chart) => chartData(c, t.sheets[0], compute(t).s, (v, nf) => show(v ?? null, nf, 'de'))
const GRID = [[null, 'Nord', 'Süd'], ['Jan', 10, -4], ['Feb', null, 7], ['Mär', 'x', 3]]
const chart = (c: Partial<Chart> = {}): Pic => ({ f: '', r: 6, c: 1, x: 0, y: 0, w: 480, h: 288, ch: { k: 'col', src: 'A1:C4', ...c } })

describe('Diagramme', () => {
  it('Kopf, Rubriken, Lücken und Text in Werten', () => {
    const t = table(GRID), d = data(t, { k: 'col', src: 'A1:C4' })
    assert.deepEqual(d.cats, ['Jan', 'Feb', 'Mär'])
    assert.deepEqual(d.series.map(s => [s.name, s.vals]), [['Nord', [10, null, null]], ['Süd', [-4, 7, 3]]])
    assert.deepEqual(d.refs, { names: [{ r1: 0, c1: 1, r2: 0, c2: 1 }, { r1: 0, c1: 2, r2: 0, c2: 2 }], cats: { r1: 1, c1: 0, r2: 3, c2: 0 }, vals: [{ r1: 1, c1: 1, r2: 3, c2: 1 }, { r1: 1, c1: 2, r2: 3, c2: 2 }], xs: null })
    // Reihen in Zeilen: Die Monate sind die Reihen
    const r = data(t, { k: 'col', src: 'A1:C4', rows: true })
    assert.deepEqual(r.cats, ['Nord', 'Süd']); assert.deepEqual(r.series.map(s => s.name), ['Jan', 'Feb', 'Mär'])
    // Ohne Kopf: Zahlen ab der ersten Zeile, Rubriken durchnummeriert
    const n = data(table([[1, 2], [3, 4]]), { k: 'line', src: 'A1:B2' })
    assert.deepEqual(n.cats, ['1', '2']); assert.deepEqual(n.series.map(s => [s.name, s.vals]), [['1', [1, 3]], ['2', [2, 4]]])
    // Punktdiagramm ohne Rubriken: Die erste Spalte liefert x
    const p = data(table([[1, 2], [3, 5]]), { k: 'scatter', src: 'A1:B2' })
    assert.deepEqual(p.xs, [1, 3]); assert.deepEqual(p.series.map(s => s.vals), [[2, 5]])
    // Gelöschter Bereich
    assert.deepEqual(data(t, { k: 'col', src: '' }).series, [])
  })
  it('runde Teilstriche, Null im Bereich', () => {
    assert.deepEqual(niceTicks(0, 87), { min: 0, max: 100, step: 20 })
    assert.deepEqual(niceTicks(-4, 10), { min: -5, max: 10, step: 2.5 })
    assert.deepEqual(niceTicks(950, 1000), { min: 950, max: 1000, step: 10 })
    assert.deepEqual(ticksOf(niceTicks(0, .3)), [0, .05, .1, .15, .2, .25, .3])
    assert.deepEqual(niceTicks(5, 5), { min: 0, max: 5, step: 1 })
  })
  it('Bereich wandert mit, ganz gelöscht bleibt er leer', () => {
    const c: Chart = { k: 'col', src: 'B2:C4' }
    assert.equal(shiftChart(c, 'row', 0, 2).src, 'B4:C6')
    assert.equal(shiftChart(c, 'col', 2, 1).src, 'B2:D4')
    assert.equal(shiftChart(c, 'row', 2, -1).src, 'B2:C3')
    assert.equal(shiftChart(c, 'col', 1, -2).src, '')
    assert.equal(shiftChart(c, 'row', 10, 3), c)
  })
  it('nur gültige Diagramme', () => {
    assert.ok(isPic(chart())); assert.ok(isPic({ ...chart(), ch: { k: 'pie', src: '', title: 'T', legend: 'right', labels: true } }))
    assert.ok(!isPic({ ...chart(), ch: undefined }), 'Datei leer ohne Diagramm')
    assert.ok(!isPic({ ...chart(), f: 'bild' }), 'Bild mit Diagramm')
    for (const ch of [{ k: 'radar', src: 'A1' }, { k: 'col', src: 'A1:' }, { k: 'col', src: 'A1', legend: 'bottom' }, { k: 'col', src: 'A1', neu: 1 }, { k: 'col', src: 'A1', title: 'x'.repeat(201) }]) assert.ok(!isChart(ch), JSON.stringify(ch))
    assert.throws(() => readTable(writeTable(table(GRID, { p001: { ...chart(), ch: undefined } as unknown as Pic })), 'x'), /format/)
    assert.deepEqual(readTable(writeTable(table(GRID, { p001: chart() })), 'x').sheets[0].images, { p001: chart() })
  })
  it('Zeilen einfügen und löschen: rückgängig und gleichzeitig', () => {
    const t = table(GRID, { p001: chart() }), del: Op = { t: 'del', s: 's', axis: 'col', at: 0, n: 3 }
    const after = apply(t, del)
    assert.equal(after.sheets[0].images!.p001.ch!.src, '')
    assert.deepEqual(invert(t, del).reduce(apply, after).sheets[0].images, t.sheets[0].images)
    const ins: Op = { t: 'ins', s: 's', axis: 'row', at: 0, n: 1 }
    assert.equal(apply(t, ins).sheets[0].images!.p001.ch!.src, 'A2:C5')
    // Gleichzeitig: Titel geändert, während jemand eine Zeile einfügt
    const edit: Op = { t: 'image', s: 's', c: { p001: { ch: { k: 'col', src: 'A1:C4', title: 'Neu' } } } }
    const moved = transform(edit, ins, 'x') as Extract<Op, { t: 'image' }>
    assert.equal(moved.c.p001!.ch!.src, 'A2:C5')
  })
  it('Excel: echtes Diagramm, Bezüge auf das Blatt, zurück wie zuvor', async () => {
    const pics: Record<string, Pic> = { p001: chart({ title: 'Umsatz', legend: 'right', labels: true }), p002: { ...chart({ k: 'bar', stack: true, rows: true }), r: 20 }, p003: { ...chart({ k: 'pie', legend: 'none' }), r: 40 }, p004: { ...chart({ k: 'scatter', src: 'B2:C4' }), r: 60 } }
    const t = table(GRID, pics), { data: bytes, notes } = await exportXlsx(t, compute(t))
    assert.deepEqual(notes, [])
    const zip = openZip(bytes, LIMITS), text = async (n: string) => new TextDecoder().decode(await zip.read(n))
    const xml = await text('xl/charts/chart1.xml')
    assert.match(xml, /<c:barChart><c:barDir val="col"\/><c:grouping val="clustered"\/>/)
    assert.match(xml, /<c:f>'Umsatz 2026'!\$B\$2:\$B\$4<\/c:f>/); assert.match(xml, /<c:f>'Umsatz 2026'!\$A\$2:\$A\$4<\/c:f>/); assert.match(xml, /<c:pt idx="0"><c:v>Jan<\/c:v>/)
    assert.match(await text('[Content_Types].xml'), /PartName="\/xl\/charts\/chart4.xml" ContentType="application\/vnd.openxmlformats-officedocument.drawingml.chart\+xml"/)
    assert.match(await text('xl/drawings/_rels/drawing1.xml.rels'), /Type="[^"]+\/chart" Target="..\/charts\/chart1.xml"/)
    const back = await importSheet('a.xlsx', bytes, 'de')
    assert.deepEqual(back.notes, [])
    const got = Object.values(back.table.sheets[0].images ?? {}).sort((a, b) => a.r - b.r)
    assert.deepEqual(got.map(p => p.ch), Object.values(pics).map(p => p.ch))
    assert.deepEqual(got.map(({ r, c, w, h, f }) => ({ r, c, w, h, f })), Object.values(pics).map(({ r, c, w, h, f }) => ({ r, c, w, h, f })))
  })
  it('Excel: Beschriftung und Achse im Zahlenformat der Zellen, auch bei Yen, Franken und eigenen Codes', async () => {
    const list = [[{ k: 'cur', cur: 'JPY', d: 0 }, '[$¥-411]#,##0'], [{ k: 'cur', cur: 'PLN' }, '#,##0.00 [$PLN]'], [{ k: 'cur', cur: 'USD', d: 1 }, '[$$-409]#,##0.0'], [{ k: 'pct', d: 0 }, '0%']] as [NumberFormat, string][]
    list.push([{ k: 'code', code: '0.00" kg"' }, '0.00&quot; kg&quot;']) // [feature:cellformat]
    for (const [nf, want] of list) {
      const t = table(GRID, { p: chart() }); for (const k of ['B2', 'C2', 'C3']) (t.sheets[0].cells as Record<string, { v: unknown; s?: unknown }>)[k].s = { nf }
      const xml = new TextDecoder().decode((await openZip((await exportXlsx(t)).data, LIMITS).read('xl/charts/chart1.xml'))!)
      assert.ok(xml.replace(/<c:formatCode>([^<]*)/g, (_, x: string) => '<c:formatCode>' + x.replace(/"/g, '&quot;')).includes(`<c:formatCode>${want}</c:formatCode>`), want)
    }
  })
  it('Excel: fremde Diagramme nur, wenn sie passen', () => {
    assert.deepEqual(readRef("'A b'!$A$1:$B$3"), { sheet: 'A b', box: { r1: 0, c1: 0, r2: 2, c2: 1 } }); assert.equal(readRef('A1:B2,C3'), null)
    const doc = (plot: string, more = '') => `<c:chartSpace xmlns:c="c" xmlns:a="a"><c:chart>${more}<c:plotArea>${plot}</c:plotArea></c:chart></c:chartSpace>`
    const ser = (i: number, val: string, cat = 'S!$A$2:$A$4', tx?: string) => `<c:ser><c:idx val="${i}"/>${tx ? `<c:tx><c:strRef><c:f>${tx}</c:f></c:strRef></c:tx>` : ''}<c:cat><c:strRef><c:f>${cat}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${val}</c:f></c:numRef></c:val></c:ser>`
    assert.deepEqual(readChart(doc(`<c:lineChart><c:grouping val="standard"/>${ser(0, 'S!$B$2:$B$4', undefined, 'S!$B$1')}${ser(1, 'S!$C$2:$C$4', undefined, 'S!$C$1')}</c:lineChart>`, '<c:title><c:tx><c:rich><a:p><a:r><a:t>Hallo</a:t></a:r></a:p></c:rich></c:tx></c:title>'), 'S'),
      { k: 'line', src: 'A1:C4', title: 'Hallo', legend: 'none' })
    // Anderes Blatt, Lücke zwischen den Reihen, zwei Arten
    assert.equal(readChart(doc(`<c:lineChart>${ser(0, 'T!$B$2:$B$4')}</c:lineChart>`), 'S'), null)
    assert.equal(readChart(doc(`<c:lineChart>${ser(0, 'S!$B$2:$B$4')}${ser(1, 'S!$D$2:$D$4')}</c:lineChart>`), 'S'), null)
    assert.equal(readChart(doc(`<c:lineChart>${ser(0, 'S!$B$2:$B$4')}</c:lineChart><c:barChart>${ser(0, 'S!$C$2:$C$4')}</c:barChart>`), 'S'), null)
    assert.equal(readChart(doc(`<c:radarChart>${ser(0, 'S!$B$2:$B$4')}</c:radarChart>`), 'S'), null)
  })
})
// [/feature:tablecharts]
