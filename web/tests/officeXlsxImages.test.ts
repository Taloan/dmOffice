import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { toBytes } from '../src/office/images.ts'
import { readTable, type Table, writeTable } from '../src/office/table.ts'
import { exportXlsx, importSheet, noteText } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', E = 9525
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const bytes = (data: string) => toBytes({ name: '', mime: '', data })
const rels = (...l: [string, string, string?][]) => `<Relationships>${l.map(([t, to, mode], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
const pic = (id: string, more: { src?: string; xfrm?: string; descr?: string } = {}) => `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="B"${more.descr ? ` descr="${more.descr}"` : ''}/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip ${id}/>${more.src ?? ''}</xdr:blipFill><xdr:spPr>${more.xfrm ?? ''}</xdr:spPr></xdr:pic>`
const corner = (n: string, c: number, x: number, r: number, y: number) => `<xdr:${n}><xdr:col>${c}</xdr:col><xdr:colOff>${x * E}</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>${y * E}</xdr:rowOff></xdr:${n}>`
/** Excel-Datei mit einer Zeichnung; Spalte A 140 Pixel, Zeile 2 ist 40 Pixel hoch, sonst 64 und 20 */
const open = async (anchors: string, links: [string, string, string?][], extra: [string, string | Uint8Array][] = []) => importSheet('a.xlsx', await makeZip([
  ['_rels/.rels', rels(['officeDocument', 'xl/workbook.xml'])], ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`], ['xl/_rels/workbook.xml.rels', rels(['worksheet', 'worksheets/sheet1.xml'])],
  ['xl/worksheets/sheet1.xml', '<worksheet><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="20"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2" ht="30" customHeight="1"/></sheetData></worksheet>'], ['xl/worksheets/_rels/sheet1.xml.rels', rels(['drawing', '../drawings/d.xml'])],
  ['xl/drawings/d.xml', `<xdr:wsDr>${anchors}</xdr:wsDr>`], ['xl/drawings/_rels/d.xml.rels', rels(...links)], ['xl/media/a.png', bytes(png)], ...extra]), 'de')
const pics = (x: { table: Table }) => Object.values(x.table.sheets[0].images ?? {}).map(({ f: _, ...p }) => p)

describe('Excel: Bilder', () => {
  it('drei Arten der Verankerung, Ausschnitt, Beschreibung; Daten nur einmal', async () => {
    const x = await open(
      `<xdr:oneCellAnchor>${corner('from', 1, 5, 2, 7)}<xdr:ext cx="${100 * E}" cy="${50 * E}"/>${pic('r:embed="r1"', { descr: 'Haus &amp; Hof' })}<xdr:clientData/></xdr:oneCellAnchor>`
      + `<xdr:twoCellAnchor editAs="oneCell">${corner('from', 0, 10, 0, 5)}${corner('to', 2, 4, 3, 10)}${pic('r:embed="r1"', { src: '<a:srcRect l="25000" b="50000"/>' })}<xdr:clientData/></xdr:twoCellAnchor>`
      + `<xdr:absoluteAnchor><xdr:pos x="${150 * E}" y="${65 * E}"/><xdr:ext cx="${30 * E}" cy="${20 * E}"/>${pic('r:embed="r1"')}<xdr:clientData/></xdr:absoluteAnchor>`, [['image', '../media/a.png']])
    assert.deepEqual(x.notes, [])
    assert.deepEqual(pics(x), [{ r: 2, c: 1, x: 5, y: 7, w: 100, h: 50, alt: 'Haus & Hof' }, { r: 0, c: 0, x: 10, y: 5, w: 140 - 10 + 64 + 4, h: 20 - 5 + 40 + 20 + 10, crop: [.25, 0, 0, .5] }, { r: 2, c: 1, x: 10, y: 5, w: 30, h: 20 }])
    assert.deepEqual(Object.values(x.table.files!), [{ name: 'a.png', mime: 'image/png', data: png }])
    assert.deepEqual(readTable(writeTable(x.table), 'x'), x.table)
  })
  it('Bilder in einer Gruppe stehen an ihrer Stelle', async () => {
    const xfrm = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`
    const x = await open(`<xdr:oneCellAnchor>${corner('from', 0, 0, 0, 0)}<xdr:ext cx="${200 * E}" cy="${100 * E}"/><xdr:grpSp><xdr:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/><a:chOff x="1000" y="1000"/><a:chExt cx="400" cy="200"/></a:xfrm></xdr:grpSpPr>${pic('r:embed="r1"', { xfrm: xfrm(1000, 1000, 200, 200) })}${pic('r:embed="r1"', { xfrm: xfrm(1300, 1100, 100, 100) })}<xdr:sp/></xdr:grpSp></xdr:oneCellAnchor>`, [['image', '../media/a.png']])
    assert.deepEqual(pics(x), [{ r: 0, c: 0, x: 0, y: 0, w: 100, h: 100 }, { r: 1, c: 1, x: 10, y: 30, w: 50, h: 50 }])
    assert.deepEqual(x.notes.map(n => n.k), ['objects'])
  })
  it('was sich nicht übernehmen lässt, steht in der Liste; nach außen geht nichts', async () => {
    const one = (p: string, r = 0) => `<xdr:oneCellAnchor>${corner('from', 0, 0, r, 0)}<xdr:ext cx="${E}" cy="${E}"/>${p}</xdr:oneCellAnchor>`
    const x = await open(one(pic('r:embed="r1"')) + one(pic('r:embed="r2"'), 4) + one(pic('r:link="r3"')) + one(pic('r:embed="r4"', { xfrm: '<a:xfrm rot="5400000"/>' })) + one(pic('r:embed="r9"')) + one('<xdr:graphicFrame/>'),
      [['image', '../media/b.emf'], ['image', '../media/c.svg'], ['image', 'http://127.0.0.1:9/x.png', 'External'], ['image', '../media/a.png']], [['xl/media/b.emf', bytes('AQAAAA==')], ['xl/media/c.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>']])
    assert.deepEqual(x.notes.map(n => [n.k, n.n]), [['images', 3], ['imagesLinked', 1], ['imagesTurned', 1], ['charts', 1]])
    assert.deepEqual(x.notes[0].cells, ['S', 'S!A1', 'S!A5']); assert.equal(pics(x).length, 1)
    for (const n of x.notes) assert.ok(noteText(n, 'de') && noteText(n, 'en'))
  })
  it('speichern und wieder öffnen', async () => {
    const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [
      { id: 'a', name: 'Eins', cells: { A1: { v: 1 } }, merges: { B1: [1, 2] }, images: { p001: { f: 'datei1', r: 3, c: 1, x: 12, y: 6, w: 200, h: 100, alt: 'A "B" <C>' }, p002: { f: 'datei1', r: 0, c: 0, x: 0, y: 0, w: 20, h: 10, crop: [.1, .2, .3, 0] } } },
      { id: 'b', name: 'Zwei', cells: {} }, { id: 'c', name: 'Drei', cells: {}, images: { p003: { f: 'datei2', r: 1, c: 2, x: 0, y: 0, w: 30, h: 30 } } }],
      files: { datei1: { name: 'x.png', mime: 'image/png', data: png }, datei2: { name: 'y.gif', mime: 'image/gif', data: gif } } }
    const out = await exportXlsx(t), zip = openZip(out.data, LIMITS), text = async (n: string) => new TextDecoder().decode((await zip.read(n))!)
    assert.deepEqual(out.notes, []); assert.deepEqual(zip.names.filter(n => n.includes('media')), ['xl/media/image1.png', 'xl/media/image2.gif'])
    assert.match(await text('xl/worksheets/sheet1.xml'), /<\/mergeCells><drawing r:id="rId1"\/><\/worksheet>$/); assert.doesNotMatch(await text('xl/worksheets/sheet2.xml'), /drawing/)
    const back = await importSheet('a.xlsx', out.data, 'de'), list = (x: Table) => x.sheets.map(s => Object.values(s.images ?? {}).map(({ f, ...p }) => ({ ...p, data: x.files![f].data })))
    assert.deepEqual(back.notes, []); assert.deepEqual(list(back.table), list(t))
  })
  it('zu groß: die größten Bilder fehlen, die Tabelle passt in eine Datei', async () => {
    const big = new Uint8Array(9e6); big.set(bytes(png)); const one = (id: string, r: number) => `<xdr:oneCellAnchor>${corner('from', 0, 0, r, 0)}<xdr:ext cx="${E}" cy="${E}"/>${pic(`r:embed="${id}"`)}</xdr:oneCellAnchor>`
    const x = await open(one('r1', 0) + one('r2', 1) + one('r3', 2), [['image', '../media/a.png'], ['image', '../media/b.png'], ['image', '../media/c.png']], [['xl/media/b.png', big], ['xl/media/c.png', big]])
    assert.deepEqual(x.notes.map(n => [n.k, n.n]), [['imagesBig', 1]]); assert.equal(pics(x).length, 2); assert.ok(writeTable(x.table).length < 20 * 1024 * 1024)
  })
})
