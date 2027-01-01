import { test } from 'node:test'
import { legacy } from './docRound.ts'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { canImport, DocxError, exportDocx, exportOdt, importDocx } from '../src/office/docx/index.ts'
import { readDoc, type Files } from '../src/office/doc/format.ts'
import { schema } from '../src/office/doc/schema.ts'
import { makeOdfZip, ODT_MIME, odfKind } from '../src/office/odf/zip.ts'
import { openZip } from '../src/office/xlsx/zip.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'

type J = any
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
/** PNG mit echten Maßen, Inhalt unwichtig */
const png = (w: number, h: number) => { const d = new Uint8Array(33), v = new DataView(d.buffer); d.set([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); v.setUint32(16, w); v.setUint32(20, h); return d }
const p = (...c: J[]): J => ({ type: 'paragraph', attrs: { align: null, indent: 0 }, ...(c.length ? { content: c } : {}) })
const t = (text: string, ...m: J[]): J => ({ type: 'text', text, ...(m.length ? { marks: m.map(x => typeof x === 'string' ? { type: x } : x) } : {}) })
const li = (...content: J[]): J => ({ type: 'list_item', content })
const ul = (...content: J[]): J => ({ type: 'bullet_list', content })
const ol = (order: number, ...content: J[]): J => ({ type: 'ordered_list', attrs: { order, numbering: 'decimal' }, content })
const cell = (content: J[], a: J = {}, head = false): J => ({ type: head ? 'table_header' : 'table_cell', attrs: { colspan: 1, rowspan: 1, colwidth: null, bg: null, ...a }, content })
const row = (...content: J[]): J => ({ type: 'table_row', content })
const table = (...content: J[]): J => ({ type: 'table', content })
const make = (content: J[], files: Files = {}, attrs: J = {}) => { const doc = schema.nodeFromJSON({ type: 'doc', ...(Object.keys(attrs).length ? { attrs } : {}), content }); doc.check(); return { doc, files } }
const plain = (n: J): J => JSON.parse(JSON.stringify(n, (k, v) => k === 'file' ? 'bild' : v))
async function round(content: J[], files: Files = {}, attrs: J = {}) {
  const d = make(content, files, attrs), out = await exportOdt(d), back = await importDocx(out.data)
  readDoc(back.text)
  return { back, out, json: plain(back.doc.doc.toJSON()).content, attrs: back.doc.doc.attrs }
}
const same = async (content: J[], files: Files = {}) => { const r = await round(content, files); assert.deepEqual(r.json, plain(make(content, files).doc.toJSON()).content); return r }

test('ODT: Rundlauf von Überschriften, Zeichenformaten, Ausrichtung und Links', async () => {
  const r = await same([
    { type: 'title', attrs: { align: 'center', indent: 0 }, content: [t('Titel')] },
    { type: 'heading', attrs: { align: null, indent: 0, level: 1 }, content: [t('Eins '), t('rot', { type: 'color', attrs: { hex: '#c4314b' } })] },
    { type: 'heading', attrs: { align: null, indent: 1, level: 4 }, content: [t('Vier')] },
    p(t('normal '), t('fett', 'bold'), t(' '), t('alles', { type: 'font', attrs: { name: 'Georgia' } }, { type: 'size', attrs: { pt: 12.5 } }, { type: 'color', attrs: { hex: '#1565c0' } }, { type: 'marker', attrs: { hex: '#fff4ce' } }, 'bold', 'italic', 'underline', 'strike')),
    p(t('x'), t('2', 'sup'), t(' H'), t('2', 'sub'), t('O')),
    { type: 'paragraph', attrs: { align: 'justify', indent: 3 }, content: [t('Block\tmit Tab'), { type: 'br' }, t('neue Zeile <&>"\' 😀')] },
    { type: 'paragraph', attrs: { align: 'right', indent: 0 }, content: [t('Seite', { type: 'link', attrs: { href: 'https://example.org/a?b=1&c="2"' } }), t(' und '), t('Post', { type: 'link', attrs: { href: 'mailto:a@example.org' } }, 'bold')] },
    { type: 'quote', content: [p(t('Zitat'))] },
    p(t('vor')), { type: 'page_break' }, p(t('nach')), { type: 'page_break' }, { type: 'heading', attrs: { align: null, indent: 0, level: 2 }, content: [t('Neu')] },
  ])
  assert.deepEqual(r.out.notes, [])
  assert.deepEqual(r.back.notes, [])
  assert.equal(odfKind(r.out.data), 'odt')
})

test('ODT: Rundlauf von Listen, Tabellen und Bildern', async () => {
  const f = { abcd1234: { name: 'a.png', mime: 'image/png', data: b64(png(40, 20)) } }
  const r = await same([
    ul(li(p(t('a')), ul(li(p(t('a1')), ul(li(p(t('a11'))))), li(p(t('a2'))))), li(p(t('b')))),
    p(t('dazwischen')),
    ol(3, li(p(t('drei')), ol(1, li(p(t('eins'))), li(p(t('zwei'))))), li(p(t('vier')))),
    table(row(cell([p(t('K1'))], { bg: '#ffeeaa' }, true), cell([p(t('K2'))], {}, true)), row(cell([p(t('a'), t('b', 'bold'))], { colspan: 2 }))),
    table(row(cell([p(t('1'))], { rowspan: 2 }), cell([p(t('2'))])), row(cell([p(t('3'))]))),
    p({ type: 'image', attrs: { file: 'abcd1234', alt: 'Bild "eins"', width: null } }, t(' Text')),
    p({ type: 'image', attrs: { file: 'abcd1234', alt: '', width: 50 } }),
  ], f)
  assert.deepEqual(r.out.notes, [])
  assert.equal(Object.keys(r.back.doc.files).length, 1)
})

test('ODT: Im Bild gedrehte Fotos kommen richtig herum hinein, ohne Umwandlung unverändert', async () => {
  // JPEG mit 30 × 20 Pixeln, laut Angabe in der Datei um 90 Grad gedreht
  const photo = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, 0, 34, ...Buffer.from('Exif\0\0MM\0*'), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0xFF, 0xC0, 0, 17, 8, 0, 20, 0, 30, 3, 0, 0, 0, 0])
  const f = { foto1234: { name: 'handy.jpg', mime: 'image/jpeg', data: b64(photo) }, weg12345: { name: 'geloescht.png', mime: 'image/png', data: b64(png(9, 9)) } }
  const d = make([p({ type: 'image', attrs: { file: 'foto1234', alt: '', width: null } })], f)
  const pics = async (data: Uint8Array) => { const z = openZip(data, LIMITS); return Promise.all(z.names.filter(n => n.startsWith('pictures/')).map(async n => b64((await z.read(n))!))) }
  const turned = await exportOdt(d, { convert: async () => ({ name: 'handy.jpg', mime: 'image/png', data: b64(png(20, 30)) }) })
  assert.deepEqual(turned.notes, []); assert.deepEqual(await pics(turned.data), [b64(png(20, 30))])
  for (const convert of [undefined, async () => null, async () => { throw new Error('kaputt') }]) {
    const as = await exportOdt(d, { convert })
    assert.deepEqual(as.notes, []); assert.deepEqual(await pics(as.data), [b64(photo)])
  }
})

test('ODT: Checkliste, Linie, mehrere Zitatabsätze, Umbruch vor einer Tabelle, Ränder und Bilder in Zellen kommen wieder', async () => {
  const f = { abcd1234: { name: 'a.png', mime: 'image/png', data: b64(png(400, 200)) } }, ck = (done: boolean, ...content: J[]): J => ({ type: 'check_item', attrs: { done }, content })
  const text = [
    { type: 'check_list', content: [ck(true, p(t('fertig')), ul(li(p(t('Punkt'))))), ck(false, p(t('fett', 'bold'))), ck(false, p())] }, { type: 'rule' },
    { type: 'quote', content: [p(t('Zitat')), p(t('zweiter Absatz'))] }, p(t('vor')), { type: 'page_break' },
    table(row(cell([p({ type: 'image', attrs: { file: 'abcd1234', alt: '', width: 50 } })]), cell([p(t('y'))]))), p(t('Ende')),
  ]
  const r = await round(text, f, { page: { size: 'a5', land: false, m: [12.7, 20.5, 25, 20] } })
  assert.deepEqual(r.json, plain(make(text, f).doc.toJSON()).content)
  assert.deepEqual(r.attrs.page, { size: 'a5', land: false, m: [12.7, 20.5, 25, 20] })
  assert.deepEqual([r.out.notes, r.back.notes], [[], []])
})

test('ODT: Datei ist ein gültiges OpenDocument-Paket', async () => {
  const out = await exportOdt(make([p(t('Hallo')), p()]))
  const z = openZip(out.data, LIMITS)
  assert.equal(z.names[0], 'mimetype')
  assert.equal(new TextDecoder().decode((await z.read('mimetype'))!), ODT_MIME)
  for (const n of ['content.xml', 'styles.xml', 'meta.xml', 'META-INF/manifest.xml']) assert.ok(z.has(n), n)
  assert.ok(canImport('a.odt') && canImport('a.OTT') && canImport('a.docx') && !canImport('a.ods'))
})

test('ODT: Fußnoten, Seitenformat, Kopf- und Fußzeile', async () => {
  const d = make([p(t('Text'), { type: 'footnote', attrs: { text: 'Die Anmerkung' } })], {}, { page: { size: 'letter', land: true, m: [20, 30, 20, 30] }, head: { l: 'links', c: 'Mitte', r: 'Seite {page} von {pages}' }, foot: { l: '', c: '{page}', r: '' } })
  const out = await exportOdt(d), back = await importDocx(out.data)
  assert.deepEqual(back.notes, [])
  assert.deepEqual(back.doc.doc.attrs.page, { size: 'letter', land: true, m: [20, 30, 20, 30] })
  assert.deepEqual(back.doc.doc.attrs.head, { l: 'links', c: 'Mitte', r: 'Seite {page} von {pages}' })
  assert.deepEqual(back.doc.doc.attrs.foot, { l: '', c: '{page}', r: '' })
  assert.equal(JSON.stringify(back.doc.doc.toJSON()).includes('Die Anmerkung'), true)
})

// [feature:doclevels]
test('ODT: Nummern von Überschriften und mehrstufige Listen bleiben beim Speichern und Öffnen', async () => {
  const h = (level: number, s: string): J => ({ type: 'heading', attrs: { align: null, indent: 0, level }, content: [t(s)] }), multi = (...content: J[]): J => ({ ...ol(1, ...content), attrs: { order: 1, numbering: 'multi' } })
  const text = [h(1, 'Eins'), h(2, 'Eins eins'), p(t('x')), h(1, 'Zwei'), multi(li(p(t('a')), multi(li(p(t('b')))))), ol(1, li(p(t('c'))))]
  const r = await round(text, {}, { headnum: true })
  assert.equal(r.attrs.headnum, true)
  assert.deepEqual([r.out.notes, r.back.notes], [[], []])
  assert.deepEqual(r.json, plain(make(text).doc.toJSON()).content)
  const styles = new TextDecoder().decode((await openZip(r.out.data, LIMITS).read('styles.xml'))!)
  assert.match(styles, /<text:outline-level-style text:level="1" style:num-format="1" style:num-suffix="\.">/)
  assert.match(styles, /<text:outline-level-style text:level="3" style:num-format="1" text:display-levels="3">/)
  assert.equal((await round([p(t('ohne Überschrift'))], {}, { headnum: true })).attrs.headnum, true)
  const off = await round(text)
  assert.equal(off.attrs.headnum, false); assert.deepEqual(off.back.notes, [])
})

test('ODT: Anders aussehende Nummern von Überschriften werden gemeldet, nicht still ersetzt', async () => {
  const level = (l: number, a: string) => `<text:outline-level-style text:level="${l}" ${a}/>`, own = [1, 2, 3, 4].map(l => `style:num-format="1"${l === 1 ? ' style:num-suffix="."' : ` text:display-levels="${l}"`}`)
  const open = async (levels: string[], body = '<text:h text:outline-level="1">A</text:h>') => { const r = await importDocx(await lo(body, '', [], `<office:styles><text:outline-style style:name="Outline">${levels.map((a, i) => level(i + 1, a)).join('')}</text:outline-style></office:styles>`)); return [r.doc.doc.attrs.headnum, ...r.notes.map(n => n.k).filter(k => k === 'numberText')] }
  assert.deepEqual(await open(own), [true])
  assert.deepEqual(await open(['style:num-format="A"', ...own.slice(1)]), [false, 'numberText'])
  assert.deepEqual(await open([own[0], 'style:num-format="1"', ...own.slice(2)]), [false, 'numberText'])
  for (const body of ['<text:h text:outline-level="5">A</text:h>', '<text:h text:outline-level="1" text:start-value="3" text:restart-numbering="true">A</text:h>', '<text:list><text:list-item><text:h text:outline-level="1">A</text:h></text:list-item></text:list>']) assert.deepEqual(await open(own, body), [false, 'numberText'], body)
})
// [/feature:doclevels]

// ---------------- Dateien aus LibreOffice ----------------
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"'
const lo = (body: string, auto = '', extra: [string, string | Uint8Array][] = [], styles = '') => makeOdfZip(ODT_MIME, [
  ['content.xml', `<?xml version="1.0"?><office:document-content ${NS}><office:automatic-styles>${auto}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`],
  ...(styles ? [['styles.xml', `<?xml version="1.0"?><office:document-styles ${NS}>${styles}</office:document-styles>`] as [string, string]] : []),
  ['META-INF/manifest.xml', '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'], ...extra])

test('ODT aus LibreOffice: Überschriften, Leerraum, Listen, Felder, Seitenumbruch', async () => {
  const data = await lo(`<text:h text:outline-level="2" text:style-name="Heading_20_2">Kapitel  <text:span text:style-name="T1">fett</text:span></text:h>
    <text:p text:style-name="P1">Zwei   Leerzeichen<text:s text:c="2"/>und<text:tab/>Tab<text:line-break/>Neu <text:a xlink:href="https://example.org/">Link</text:a> <text:a xlink:href="#Ziel">intern</text:a> Seite <text:page-number>3</text:page-number></text:p>
    <text:list text:style-name="L1"><text:list-item><text:p>eins</text:p><text:list><text:list-item><text:p>unter</text:p></text:list-item></text:list></text:list-item></text:list>
    <text:p text:style-name="Pb">Nach Umbruch</text:p>`,
  `<style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style><style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="Pb" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style><text:list-style style:name="L1"><text:list-level-style-number text:level="1" style:num-format="1"/><text:list-level-style-number text:level="2" style:num-format="1"/></text:list-style>`)
  // Gelesen wie ohne Absatzformat: Was es an Abständen hält, hat eigene Tests
  const r = await legacy(() => importDocx(data)), j = plain(r.doc.doc.toJSON()).content
  assert.equal(j[0].type, 'heading'); assert.equal(j[0].attrs.level, 2)
  assert.deepEqual(j[0].content.map((x: J) => x.text), ['Kapitel ', 'fett']); assert.deepEqual(j[0].content[1].marks, [{ type: 'bold' }])
  assert.equal(j[1].attrs.align, 'center')
  assert.equal(j[1].content.map((x: J) => x.text ?? '\n').join(''), 'Zwei Leerzeichen  und\tTab\nNeu Link intern Seite 3')
  assert.equal(j[2].type, 'ordered_list'); assert.equal(j[2].content[0].content[1].type, 'ordered_list')
  assert.equal(j[3].type, 'page_break'); assert.equal(j[4].type, 'paragraph')
  assert.deepEqual(r.notes.map(n => n.k), ['fields', 'numberFormat', 'internalLinks', 'spacing', 'indent'])
})

test('ODT: Abweichungen werden gemeldet', async () => {
  const data = await lo(`<text:p>Text<office:annotation><text:p>Kommentar</text:p></office:annotation><text:span text:style-name="Hid">weg</text:span><draw:frame><draw:text-box><text:p>im Feld</text:p></draw:text-box></draw:frame><draw:frame><draw:object xlink:href="Object 1"/></draw:frame><draw:frame><draw:image xlink:href="https://example.org/x.png"/></draw:frame></text:p>
    <text:p><text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Fußnote</text:p></text:note-body></text:note></text:p>`,
  `<style:style style:name="Hid" style:family="text"><style:text-properties text:display="none"/></style:style>`)
  const r = await importDocx(data), kinds = r.notes.map(n => n.k)
  for (const k of ['comments', 'hidden', 'textBoxes', 'objects', 'imageLinks']) assert.ok(kinds.includes(k as never), k)
  assert.ok(JSON.stringify(r.doc.doc.toJSON()).includes('im Feld') && JSON.stringify(r.doc.doc.toJSON()).includes('Fußnote'))
  assert.ok(!JSON.stringify(r.doc.doc.toJSON()).includes('Kommentar') && !JSON.stringify(r.doc.doc.toJSON()).includes('weg'))
})

test('ODT: Tabellen aus LibreOffice mit verbundenen Zellen', async () => {
  const data = await lo(`<table:table><table:table-column table:number-columns-repeated="2"/><table:table-header-rows><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>Kopf</text:p></table:table-cell><table:covered-table-cell/></table:table-row></table:table-header-rows>
    <table:table-row><table:table-cell table:number-rows-spanned="2"><text:p>a</text:p></table:table-cell><table:table-cell><text:p>b</text:p></table:table-cell></table:table-row>
    <table:table-row><table:covered-table-cell/><table:table-cell><text:p>c</text:p></table:table-cell></table:table-row></table:table>`)
  const r = await importDocx(data), tb = plain(r.doc.doc.toJSON()).content[0]
  assert.equal(tb.type, 'table'); assert.equal(tb.content.length, 3)
  assert.equal(tb.content[0].content[0].type, 'table_header')
  assert.equal(tb.content[0].content[0].attrs.colspan, 2)
  assert.equal(tb.content[1].content[0].attrs.rowspan, 2); assert.equal(tb.content[2].content.length, 1)
})

test('ODT: beschädigte, geschützte und falsche Dateien', async () => {
  const code = async (d: Uint8Array) => { try { await importDocx(d); return 'ok' } catch (e) { return e instanceof DocxError ? e.code : 'andere' } }
  assert.equal(await code(new Uint8Array([1, 2, 3, 4])), 'broken')
  const good = await exportOdt(make([p(t('x'))]))
  assert.equal(await code(good.data.subarray(0, 120)), 'broken')
  assert.equal(await code(await makeOdfZip(ODT_MIME, [['content.xml', '<x'], ['META-INF/manifest.xml', '<m/>']])), 'broken')
  assert.equal(await code(await makeOdfZip(ODT_MIME, [['content.xml', '<a/>'], ['META-INF/manifest.xml', '<manifest:file-entry><manifest:encryption-data/></manifest:file-entry>']])), 'password')
  assert.equal(await code(await makeOdfZip('application/vnd.oasis.opendocument.spreadsheet', [['content.xml', '<a/>']])), 'oldFormat')
  assert.equal(await code(await makeOdfZip(ODT_MIME, [['content.xml', '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><a/>']])), 'broken')
  assert.equal(await code(await makeOdfZip(ODT_MIME, [['META-INF/manifest.xml', '<m/>']])), 'broken')
})

test('ODT aus Word: Der Seitenumbruch vor dem ersten Absatz oder der ersten Tabelle ergibt keine leere erste Seite', async () => {
  // Word schreibt dem ersten Absatz die Seitenvorlage und dazu einen Umbruch davor
  const auto = '<style:style style:name="P1" style:family="paragraph" style:master-page-name="MP0"><style:paragraph-properties fo:break-before="page"/></style:style><style:style style:name="Pb" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>'
    + '<style:style style:name="Tb" style:family="table" style:master-page-name="MP0"><style:table-properties fo:break-before="page"/></style:style><style:style style:name="Tc" style:family="table"><style:table-properties fo:break-before="page"/></style:style>'
  const tbl = (style: string) => `<table:table table:style-name="${style}"><table:table-column/><table:table-row><table:table-cell><text:p>Zelle</text:p></table:table-cell></table:table-row></table:table>`
  const kinds = async (body: string) => (await importDocx(await lo(body, auto))).doc.doc.toJSON().content.map((x: J) => x.type)
  assert.deepEqual(await kinds('<text:p text:style-name="P1">Erste Seite</text:p><text:p text:style-name="Pb">Zweite Seite</text:p><text:p text:style-name="P1">Dritte Seite</text:p>'), ['paragraph', 'page_break', 'paragraph', 'page_break', 'paragraph'])
  // Ein leerer erster Absatz bleibt ein Absatz und wird nicht zum Umbruch
  assert.deepEqual(await kinds('<text:p text:style-name="P1"/><text:p>Text</text:p>'), ['paragraph', 'paragraph'])
  assert.deepEqual(await kinds('<text:h text:outline-level="1" text:style-name="P1">Titel</text:h><text:p>Text</text:p>'), ['heading', 'paragraph'])
  for (const first of ['Tb', 'Tc']) assert.deepEqual(await kinds(tbl(first) + '<text:p>Text</text:p>' + tbl('Tc') + tbl('Tb')), ['table', 'paragraph', 'page_break', 'table', 'page_break', 'table'])
  // Die Alltagsdateien aus Word beginnen mit ihrem Text; geschrieben und wieder gelesen bleibt es dabei, in .odt und in .docx
  const dir = new URL('./fixtures/dokumente-alltag/', import.meta.url)
  if (!existsSync(dir)) return // Die Alltagsdateien liegen nicht jedem Stand bei
  for (const n of ['05-brief-anfrage', '12-rechnung-kleinbetrieb', '29-protokoll-elternabend', '35-einladung', '39-angebot-kurz']) {
    const src = new Uint8Array(readFileSync(new URL(n + '.odt', dir)))
    const xml = new TextDecoder().decode((await openZip(src, LIMITS).read('content.xml'))!), first = /<office:text[^>]*>\s*<text:(?:p|h) text:style-name="([^"]+)"/.exec(xml)![1]
    assert.match(xml, new RegExp('<style:style style:name="' + first + '"[^>]*>\\s*<style:paragraph-properties[^>]*fo:break-before="page"'), n)
    const r = await importDocx(src), breaks = (d: J) => d.doc.doc.toJSON().content.filter((x: J) => x.type === 'page_break').length
    assert.notEqual(r.doc.doc.firstChild!.type.name, 'page_break', n); assert.equal(breaks(r), 0, n)
    for (const out of [await exportOdt(r.doc), await exportDocx(r.doc)]) { const back = await importDocx(out.data); assert.notEqual(back.doc.doc.firstChild!.type.name, 'page_break', n); assert.equal(breaks(back), 0, n) }
  }
})

test('ODT: Der Seitenumbruch ganz vorn und zwei hintereinander bleiben, geschrieben als leerer Absatz mit Umbruch', async () => {
  const brk = { type: 'page_break' }, kinds = (l: J[]) => l.map(n => n.type === 'paragraph' ? n.content?.[0]?.text ?? '' : n.type)
  // Je Fall: so viele leere Absätze nur für den Umbruch stehen in der Datei
  for (const [content, n] of [[[brk, p(t('Seite zwei'))], 1], [[brk, { type: 'heading', attrs: { align: null, indent: 0, level: 1 }, content: [t('Titel')] }], 1], [[brk, table(row(cell([p(t('Zelle'))]))), p(t('danach'))], 1],
    [[p(t('eins')), brk, brk, p(t('drei'))], 1], [[brk, brk, p(t('drei'))], 2], [[p(t('eins')), brk, brk, brk, p(t('vier'))], 2], [[p(t('eins')), brk, p(t('zwei'))], 0], [[p(), brk, p(t('zwei'))], 0]] as [J[], number][]) {
    const r = await round(content), xml = new TextDecoder().decode((await (await openZip(r.out.data, LIMITS)).read('content.xml'))!)
    assert.deepEqual(kinds(r.json), kinds(content)); assert.deepEqual(r.out.notes, []); assert.deepEqual(r.back.notes, [])
    const spare = [...xml.matchAll(/<text:p text:style-name="([^"]+)"\/>/g)].filter(m => new RegExp(`<style:style style:name="${m[1]}"[^>]*><style:paragraph-properties[^>]*fo:break-before="page"`).test(xml))
    assert.equal(spare.length, n, JSON.stringify(kinds(content)))
  }
  // Fremde Dateien: Ein leerer erster Absatz mit Umbruch bleibt ein Absatz, wenn ihm kein Umbruch folgt oder Word ihm die Seitenvorlage gegeben hat
  const auto = '<style:style style:name="P1" style:family="paragraph" style:master-page-name="MP0"><style:paragraph-properties fo:break-before="page"/></style:style><style:style style:name="Pb" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>'
  const read = async (body: string) => kinds((await importDocx(await lo(body, auto))).doc.doc.toJSON().content)
  assert.deepEqual(await read('<text:p text:style-name="Pb"/><text:p>Text</text:p>'), ['', 'Text'])
  assert.deepEqual(await read('<text:p text:style-name="P1"/><text:p text:style-name="Pb">Seite zwei</text:p>'), ['', 'page_break', 'Seite zwei'])
  assert.deepEqual(await read('<text:p text:style-name="Pb">Erster</text:p><text:p text:style-name="Pb">Seite zwei</text:p>'), ['Erster', 'page_break', 'Seite zwei'])
  assert.deepEqual(await read('<text:p text:style-name="Pb"/><text:p text:style-name="Pb">Seite zwei</text:p>'), ['page_break', 'Seite zwei'])
})
