import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dateSerial } from '../src/office/formula.ts'
import type { Table } from '../src/office/table.ts'
import { exportOds, importSheet, type Imported } from '../src/office/xlsx/index.ts'
import { odfToExcel, excelToOdf } from '../src/office/odf/formula.ts'
import { makeOdfZip, ODS_MIME, odfKind } from '../src/office/odf/zip.ts'
import { openZip } from '../src/office/xlsx/zip.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'

const flat = (t: Table) => JSON.parse(JSON.stringify(t.sheets.map(s => ({ name: s.name, cols: s.cols ?? {}, cells: Object.fromEntries(Object.entries(s.cells).sort()) }))))
const kinds = (x: { notes: { k: string }[] }) => x.notes.map(n => n.k)

describe('ODF: Formeln', () => {
  it('von ODF nach Excel und zurück', () => {
    assert.equal(odfToExcel('of:=SUM([.A1:.B2];[$Sheet2.C3])*2'), 'SUM(A1:B2,Sheet2!C3)*2')
    assert.equal(odfToExcel("of:=[$'Mein Blatt'.A1]&\"a;b\""), "'Mein Blatt'!A1&\"a;b\"")
    assert.equal(odfToExcel('of:=COM.MICROSOFT.IFS([.A1]>1;"x";TRUE();"y")'), 'IFS(A1>1,"x",TRUE,"y")')
    assert.equal(odfToExcel('of:=SUM([.A:.A])'), 'SUM(A:A)')
    assert.equal(odfToExcel("of:=['file:///x.ods'#$Blatt.A1]"), null)
    assert.equal(excelToOdf("SUM(A1:B2,'Mein Blatt'!$C$3)*2"), "SUM([.A1:.B2];[$'Mein Blatt'.$C$3])*2")
    assert.equal(excelToOdf('IF(A1>1,"x,y",TRUE)'), 'IF([.A1]>1;"x,y";TRUE())')
    assert.equal(excelToOdf('LOG10(A1)+SUM(A:A)'), 'LOG10([.A1])+SUM([.A:.A])')
    assert.equal(excelToOdf('_xlfn.IFS(A1,1)'), 'COM.MICROSOFT.IFS([.A1];1)')
  })
  it('Blätter mit Umlaut', () => {
    assert.equal(excelToOdf('März!B2+SUM(Übersicht!$A$1:$A$3)'), '[$März.B2]+SUM([$Übersicht.$A$1:.$A$3])')
    assert.equal(excelToOdf('Straße!A:A&Größe'), '[$Straße.A:.A]&Größe')
  })
  it('eine Formel auf ein Blatt mit Umlaut übersteht das Speichern', async () => {
    const x = await exportOds({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'Jahr', cells: { A1: { f: 'März!A1*2' } } }, { id: 'b', name: 'März', cells: { A1: { v: 4 } } }] } as Table)
    assert.deepEqual(kinds(x), [])
    assert.match(new TextDecoder().decode((await openZip(x.data, LIMITS).read('content.xml'))!), /table:formula="of:=\[\$März\.A1\]\*2"/)
    const back = await importSheet('a.ods', x.data, 'de')
    assert.equal(back.table.sheets[0].cells.A1.f, 'März!A1*2'); assert.deepEqual(kinds(back), [])
  })
})

describe('ODS: Rundlauf', () => {
  const t: Table = { format: 'dmtable', version: 1, lang: 'de', sheets: [
    { id: 'a', name: 'Übersicht & Co', cols: { 0: 180, 2: 60 }, rows: { 1: 40 }, freeze: { r: 1, c: 1 }, merges: { E1: [2, 2] }, cells: {
      A1: { v: 'Posten <1> & "Rest"', s: { b: true, i: true, u: true, st: true, ff: 'Georgia', fs: 14, c: '#B91C1C', bg: '#FEF3C7', al: 'center', va: 'middle', wrap: true, bt: 1, br: 2, bb: 1, bl: 2 } },
      A2: { v: ' Leerzeichen\nund Umbruch ' }, A3: { v: '007' }, A4: { v: true },
      B1: { v: 1234.5, s: { nf: { k: 'cur', cur: 'EUR' } } }, B2: { v: 0.19, s: { nf: { k: 'pct', d: 1 } } }, B3: { v: dateSerial(2026, 12, 15), s: { nf: { k: 'date' } } }, B4: { v: 1e-7 }, B5: { v: 12.3456, s: { nf: { k: 'num', d: 3 } } },
      C1: { f: 'SUM(B1:B2)*$B$2' }, C2: { f: "'Zweites Blatt'!A1&\"IFS(\"" }, C3: { f: 'IFS(B1>1,"groß",TRUE,"klein")' }, C4: { f: '1/0' }, C5: { f: 'B1>3' },
      D9: { s: { bg: '#000000' } }, E1: { v: 'verbunden' },
    }, comments: { A1: { id: 'k0123456789abcdef0123456789abcdef', t: 'Notiz', by: 'Anna' } }, hidden: { row: [[4, 4]], col: [[3, 3]] } },
    { id: 'b', name: 'Zweites Blatt', state: 'hidden', cells: { A1: { v: 'x' } } },
  ] }
  const strip = (x: Imported) => { for (const s of x.table.sheets) for (const c of Object.values(s.comments ?? {})) c.id = 'k0123456789abcdef0123456789abcdef'; return x }
  it('Werte, Formeln, Aussehen, Breiten, Verbundenes, Fixierung und Blätter bleiben', async () => {
    const before = JSON.stringify(t), out = await exportOds(t), back = strip(await importSheet('a.ods', out.data, 'de'))
    assert.equal(odfKind(out.data), 'ods')
    assert.deepEqual(out.notes, []); assert.deepEqual(back.notes, [])
    const a = back.table.sheets[0], b = t.sheets[0]
    assert.deepEqual(flat(back.table), flat(t))
    assert.deepEqual(a.freeze, b.freeze); assert.deepEqual(a.merges, b.merges); assert.deepEqual(a.rows, b.rows)
    assert.deepEqual(a.hidden, b.hidden); assert.deepEqual(a.comments, b.comments); assert.equal(back.table.sheets[1].state, 'hidden')
    assert.equal(JSON.stringify(t), before)
  })
  it('mehrere Zellen mit demselben Zahlenformat verweisen auf dessen Kennung', async () => {
    const nf = { k: 'cur' as const }, out = await exportOds({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'S', cells: { A1: { v: 1, s: { nf } }, A2: { v: 2, s: { nf, b: true } } } }] })
    const x = new TextDecoder().decode((await openZip(out.data, LIMITS).read('content.xml'))!)
    assert.deepEqual([...x.matchAll(/data-style-name="([^"]*)"/g)].map(m => m[1]), ['N1', 'N1'])
  })
  it('Zeilen ohne eigene Höhe nennen eine, sonst sind sie in Excel nicht zu sehen', async () => {
    const out = await exportOds({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'S', cells: { A1: { v: 'x' } } }] })
    const x = new TextDecoder().decode((await openZip(out.data, LIMITS).read('content.xml'))!), row = /<style:table-row-properties[^>]*>/.exec(x)![0]
    assert.match(row, /style:row-height="0\.25in"/); assert.match(row, /style:use-optimal-row-height="true"/)
  })
  it('mimetype steht zuerst und unkomprimiert', async () => {
    const out = await exportOds(t), z = openZip(out.data, LIMITS)
    assert.equal(z.names[0], 'mimetype')
    assert.ok(z.has('content.xml') && z.has('META-INF/manifest.xml'))
    assert.ok(new TextDecoder().decode(out.data.subarray(30, 38 + 60)).includes('opendocument.spreadsheet'))
  })
  it('beschädigte Dateien lassen sich nicht öffnen', async () => {
    const out = await exportOds(t)
    await assert.rejects(importSheet('a.ods', out.data.subarray(0, 200), 'de'))
    await assert.rejects(importSheet('a.ods', new Uint8Array([1, 2, 3]), 'de'))
    assert.deepEqual(kinds({ notes: [] }), [])
  })
})

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"'
const lo = (body: string, styles = '', extra: [string, string][] = []) => makeOdfZip(ODS_MIME, [
  ['content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS} office:version="1.3"><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:spreadsheet>${body}</office:spreadsheet></office:body></office:document-content>`],
  ['META-INF/manifest.xml', '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'], ...extra])

describe('ODS: Tage um den 29.02.1900', () => {
  it('behalten ihren Wert, auch der Tag, den es nur in Excel gibt', async () => {
    const days = [0, 1, 59, 60, 60.5, 61], cells = Object.fromEntries(days.map((v, i) => [`A${i + 1}`, { v, s: { nf: { k: 'date' as const } } }]))
    const o = await exportOds({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'a', name: 'S', cells }] }), x = await importSheet('a.ods', o.data, 'de')
    assert.deepEqual(kinds(o), []); assert.deepEqual(days.map((_, i) => x.table.sheets[0].cells[`A${i + 1}`]), Object.values(cells))
  })
})

describe('ODS: Dateien aus LibreOffice', () => {
  it('liest wiederholte Zellen und Zeilen, Datum, Prozent, Fehler und Matrixformeln', async () => {
    const data = await lo(`<table:table table:name="Daten"><table:table-column table:number-columns-repeated="3"/>
      <table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="float" office:value="5" table:number-columns-repeated="2"><text:p>5</text:p></table:table-cell></table:table-row>
      <table:table-row><table:table-cell office:value-type="date" office:date-value="2026-12-15"><text:p>15.12.2026</text:p></table:table-cell>
      <table:table-cell office:value-type="percentage" office:value="0.5"><text:p>50%</text:p></table:table-cell>
      <table:table-cell table:formula="of:=SUM([.A1:.B2])" office:value-type="float" office:value="20"><text:p>20</text:p></table:table-cell></table:table-row>
      <table:table-row><table:table-cell table:formula="of:=1/0" office:value-type="string" office:string-value="" calcext:value-type="error" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"><text:p>#DIV/0!</text:p></table:table-cell>
      <table:table-cell office:value-type="string"><text:p>Zeile 1</text:p><text:p>Zeile 2</text:p></table:table-cell></table:table-row></table:table>`)
    const x = await importSheet('lo.ods', data, 'de'), s = x.table.sheets[0]
    assert.equal(s.name, 'Daten')
    assert.deepEqual(['A1', 'B1', 'A2', 'B2'].map(k => s.cells[k]?.v), [5, 5, 5, 5])
    assert.equal(s.cells.A3.v, dateSerial(2026, 12, 15)); assert.equal(s.cells.B3.v, 0.5)
    assert.equal(s.cells.C3.f, 'SUM(A1:B2)'); assert.equal(s.cells.B4.v, 'Zeile 1\nZeile 2')
    assert.equal(s.cells.A4.f, '1/0')
  })
  it('weist Passwortschutz und falsche Dateiarten ab', async () => {
    const enc = await lo('<table:table table:name="A"/>', '', [])
    const locked = await makeOdfZip(ODS_MIME, [['content.xml', '<x/>'], ['META-INF/manifest.xml', '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>']])
    await assert.rejects(importSheet('a.ods', locked, 'de'), (e: { code?: string }) => e.code === 'password')
    const odt = await makeOdfZip('application/vnd.oasis.opendocument.text', [['content.xml', '<x/>']])
    await assert.rejects(importSheet('a.ods', odt, 'de'))
    assert.equal(odfKind(enc), 'ods'); assert.equal(odfKind(odt), 'odt')
  })
  it('entpackt keine Zip-Bomben', async () => {
    const big = await lo(`<table:table table:name="A"><table:table-row table:number-rows-repeated="2000000"><table:table-cell table:number-columns-repeated="2000"><text:p>x</text:p></table:table-cell></table:table-row></table:table>`)
    const x = await importSheet('a.ods', big, 'de').then(r => r, (e: { code?: string }) => e)
    assert.ok('code' in x ? ['tooBig', 'broken'].includes(x.code!) : Object.keys(x.table.sheets[0].cells).length < 2_000_000)
  })
})
