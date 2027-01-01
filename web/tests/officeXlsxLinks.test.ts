import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readTable, readUrl, type Table, writeTable } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'
import { readOps } from '../src/office/collab.ts'

const utf = new TextEncoder(), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
/** Kleine Excel-Datei von Hand: ein Blatt mit hyperlinks und deren Verweisen */
const file = (hyper: string, links: [string, string][], cells = '<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row>') => makeZip([
  ['_rels/.rels', `<Relationships xmlns="x"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
  ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets><sheet name="Mein Blatt" sheetId="1" r:id="r1"/></sheets></workbook>`],
  ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="x"><Relationship Id="r1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
  ['xl/worksheets/sheet1.xml', `<worksheet xmlns:r="${R}"><sheetData>${cells}</sheetData><hyperlinks>${hyper}</hyperlinks></worksheet>`],
  ['xl/worksheets/_rels/sheet1.xml.rels', `<Relationships xmlns="x">${links.map(([id, to]) => `<Relationship Id="${id}" Type="${R}/hyperlink" Target="${to}" TargetMode="External"/>`).join('')}</Relationships>`],
].map(([n, t]) => [n, utf.encode(t)] as [string, Uint8Array]) as never)

describe('Links in Zellen', () => {
  it('erlaubt nur Internetadressen, mailto, tel und Ziele in der Tabelle', () => {
    for (const u of ['https://dmoffice.de/a?b=1#c', 'http://x.de', 'mailto:a@b.de', 'tel:+49 30 123', 'Blatt1!A1', "'Mein Blatt'!$B$2", "'Anna''s'!A1:B2"]) assert.equal(readUrl(u), u, u)
    for (const u of ['file:///C:/x', 'javascript:alert(1)', 'data:text/html,x', 'ftp://x', 'https://', '', ' ', 'Name', 'A1', 'x!y', 'http://a\nb', 5, null]) assert.equal(readUrl(u), undefined, String(u))
  })

  it('liest Links aus Verweis und location; Nicht Erlaubtes bleibt Text mit Hinweis', async () => {
    const x = await importSheet('a.xlsx', await file(
      '<hyperlink ref="A1" r:id="r1"/><hyperlink ref="A2" r:id="r2"/><hyperlink ref="A3" location="B5"/><hyperlink ref="A4" r:id="r3"/><hyperlink ref="A5" location="Meine_Definition"/><hyperlink ref="A6" r:id="r4"/><hyperlink ref="B1:B2" r:id="r1"/>',
      [['r1', 'https://dmoffice.de/'], ['r2', 'mailto:a@example.org'], ['r3', 'file:///C:/x.txt'], ['r4', '#Andere!C3']]), 'de')
    const c = x.table.sheets[0].cells
    assert.deepEqual([c.A1?.u, c.A2?.u, c.A3?.u, c.A4?.u, c.A5?.u, c.A6?.u], ['https://dmoffice.de/', 'mailto:a@example.org', "'Mein Blatt'!B5", undefined, undefined, 'Andere!C3'])
    assert.equal(c.B1?.u, 'https://dmoffice.de/'); assert.equal(c.B2?.u, 'https://dmoffice.de/')
    assert.equal(c.A1.v, 'x')
    const links = x.notes.find(n => n.k === 'links')
    assert.equal(links?.n, 2) // file: und der Name; die erlaubten erzeugen keinen Hinweis
  })

  it('eine Tabelle nur mit normalen Links hat keine Hinweise', async () => {
    const x = await importSheet('a.xlsx', await file('<hyperlink ref="A1" r:id="r1"/>', [['r1', 'https://dmoffice.de/']]), 'de')
    assert.deepEqual(x.notes, [])
  })

  it('Rundlauf: lesen, schreiben, lesen gibt dieselben Links', async () => {
    const t: Table = { format: 'dmtable', version: 1, sheets: [
      { id: 'a', name: 'Eins & Co', cells: { A1: { v: 'Seite', u: 'https://dmoffice.de/?a=1&b=<2>' }, A2: { v: 'Mail', u: 'mailto:a@example.org' }, A3: { v: 'Tel', u: 'tel:+49 30 123' }, A4: { v: 'Innen', u: "'Zwei x'!B2" }, A5: { v: 'ohne' }, B7: { u: 'https://leer.example/' } } },
      { id: 'b', name: 'Zwei x', cells: { B2: { v: 1, u: 'http://x.de/ä' } } }] }
    const out = await exportXlsx(t), back = await importSheet('b.xlsx', out.data ?? out as never, 'de')
    const want = (s: Table['sheets'][number]) => Object.fromEntries(Object.entries(s.cells).filter(([, c]) => c.u).map(([k, c]) => [k, c.u]))
    assert.deepEqual(back.table.sheets.map(want), t.sheets.map(want))
    assert.deepEqual(back.notes, [])
    // Die Datei selbst: Verweise nach außen, Ziel in der Tabelle als location
    const z = await openZip(out.data ?? out as never, { files: 100, size: 1e8 } as never)
    const sheet = new TextDecoder().decode(await z.read('xl/worksheets/sheet1.xml')), rel = new TextDecoder().decode(await z.read('xl/worksheets/_rels/sheet1.xml.rels'))
    assert.match(sheet, /<hyperlink ref="A4" location="&apos;Zwei x&apos;!B2"|<hyperlink ref="A4" location="'Zwei x'!B2"/)
    assert.match(rel, /TargetMode="External"/)
    assert.ok(sheet.indexOf('</sheetData>') < sheet.indexOf('<hyperlinks>'))
    // Formatvorlage „Link“: Excel zeigt die Zellen blau und unterstrichen, Zellen ohne Link bleiben „Standard“
    const styles = new TextDecoder().decode(await z.read('xl/styles.xml')), xfs = [...styles.split('<cellXfs')[1].matchAll(/<xf [^>]*xfId="(\d)"/g)].map(m => m[1])
    assert.match(styles, /<cellStyle name="Hyperlink" xfId="1" builtinId="8"\/>/)
    assert.match(styles, /<u\/><sz val="10"\/><color rgb="FF0563C1"\/>/)
    const xfOf = (k: string) => xfs[Number(new RegExp(`<c r="${k}" s="(\\d+)"`).exec(sheet)?.[1] ?? 0)]
    assert.equal(xfOf('A1'), '1'); assert.equal(xfOf('A5'), '0')
    assert.equal(back.table.sheets[0].cells.A5?.s?.u, undefined)
  })

  it('die Datei der Tabelle verwirft Unerlaubtes und Schritte nehmen nur erlaubte Ziele', () => {
    const t = readTable(JSON.stringify({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'A', cells: { A1: { v: 1, u: 'javascript:alert(1)' }, A2: { v: 2, u: 'https://ok.de/' }, A3: { v: 3, u: 'https://a.de/', l: { k: 'x', id: 'y', mode: 'fixed' } } } }] }), 'A')
    assert.equal(t.sheets[0].cells.A1.u, undefined); assert.equal(t.sheets[0].cells.A2.u, 'https://ok.de/'); assert.equal(t.sheets[0].cells.A3.u, undefined)
    assert.equal(JSON.parse(writeTable(t)).sheets[0].cells.A2.u, 'https://ok.de/')
    const ops = readOps([{ t: 'link', s: 's', c: { A1: { u: 'https://ok.de/' }, A2: { u: 'javascript:x' }, A3: null } }])
    assert.deepEqual(ops, [{ t: 'link', s: 's', c: { A1: { u: 'https://ok.de/' }, A3: null } }])
  })
})
