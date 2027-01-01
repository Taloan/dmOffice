import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canImport, docxErrorText, DocxError, exportDocx, importDocx, noteText } from '../src/office/docx/index.ts'
import { LIMITS } from '../src/office/docx/notes.ts'
import { PAGE, picture } from '../src/office/docx/tree.ts'
import { readDoc, type Files } from '../src/office/doc/format.ts'
import { schema } from '../src/office/doc/schema.ts'
import { finalDoc } from '../src/office/doc/trackChanges.ts' // [feature:doctrack]
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'
import { bare, legacy } from './docRound.ts'

type J = any
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
/** PNG mit echten Maßen, Inhalt unwichtig */
const png = (w: number, h: number, more = 0) => { const d = new Uint8Array(33 + more), v = new DataView(d.buffer); d.set([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); v.setUint32(16, w); v.setUint32(20, h); return d }
const p = (...c: J[]): J => ({ type: 'paragraph', attrs: { align: null, indent: 0 }, ...(c.length ? { content: c } : {}) })
const t = (text: string, ...m: J[]): J => ({ type: 'text', text, ...(m.length ? { marks: m.map(x => typeof x === 'string' ? { type: x } : x) } : {}) })
const li = (...content: J[]): J => ({ type: 'list_item', content })
const ul = (...content: J[]): J => ({ type: 'bullet_list', content })
// [feature:doclevels]
const ol = (order: number, ...content: J[]): J => ({ type: 'ordered_list', attrs: { order, numbering: 'decimal' }, content })
// [feature:doclevels:else]
// const ol = (order: number, ...content: J[]): J => ({ type: 'ordered_list', attrs: { order }, content })
// [/feature:doclevels]
const ck = (done: boolean, ...content: J[]): J => ({ type: 'check_item', attrs: { done }, content })
const cl = (...content: J[]): J => ({ type: 'check_list', content })
const cell = (content: J[], a: J = {}, head = false): J => ({ type: head ? 'table_header' : 'table_cell', attrs: { colspan: 1, rowspan: 1, colwidth: null, bg: null, ...a }, content })
const row = (...content: J[]): J => ({ type: 'table_row', content })
const table = (...content: J[]): J => ({ type: 'table', content })
const make = (content: J[], files: Files = {}) => { const doc = schema.nodeFromJSON({ type: 'doc', content }); doc.check(); return { doc, files } }
/** Bildnummern sind nach dem Lesen neu */
// [feature:doctrack]
const plain = (n: J): J => bare(JSON.parse(JSON.stringify(n, (k, v) => k === 'file' ? 'bild' : k === 'trk' && v === null ? undefined : k === 'track' && v === false ? undefined : v)))
// [feature:doctrack:else]
// const plain = (n: J): J => bare(JSON.parse(JSON.stringify(n, (k, v) => v?.type === 'page_break' && !v.attrs?.col ? { type: 'page_break' } : k === 'file' ? 'bild' : (k === 'trk' || k === 'kept') && v === null ? undefined : k === 'track' && v === false ? undefined : v)))
// [/feature:doctrack]
async function round(content: J[], files: Files = {}) {
  const d = make(content, files), out = await exportDocx(d), back = await importDocx(out.data)
  readDoc(back.text) // die fertige Datei öffnet sich im Editor
  assert.deepEqual(back.notes, []) // in der eigenen Datei fehlt nichts
  return { back, out, json: plain(back.doc.doc.toJSON()).content }
}
const same = async (content: J[], files: Files = {}) => { const r = await round(content, files); assert.deepEqual(r.json, plain(make(content, files).doc.toJSON()).content); return r }

// ---------------- Rundlauf ----------------
test('Rundlauf: Vorlagen, Zeichenformate, Farben, Ausrichtung, Links', async () => {
  const r = await same([
    { type: 'title', attrs: { align: 'center', indent: 0 }, content: [t('Titel')] },
    { type: 'heading', attrs: { align: null, indent: 0, level: 1 }, content: [t('Eins '), t('rot', { type: 'color', attrs: { hex: '#c4314b' } })] },
    { type: 'heading', attrs: { align: null, indent: 1, level: 4 }, content: [t('Vier', { type: 'size', attrs: { pt: 11 } })] },
    p(t('normal '), t('fett', 'bold'), t(' '), t('alles', { type: 'font', attrs: { name: 'Georgia' } }, { type: 'size', attrs: { pt: 12.5 } }, { type: 'color', attrs: { hex: '#1565c0' } }, { type: 'marker', attrs: { hex: '#fff4ce' } }, 'bold', 'italic', 'underline', 'strike', 'sup'), t('H'), t('2', 'sub'), t('O')),
    { type: 'paragraph', attrs: { align: 'justify', indent: 3 }, content: [t('Block\tmit Tab'), { type: 'br' }, t('  neue Zeile <&>"\' 😀\u2011\u00ad ')] },
    { type: 'paragraph', attrs: { align: 'right', indent: 0 }, content: [t('Seite', { type: 'link', attrs: { href: 'https://example.org/a?b=1&c="2"' } }), t(' und '), t('Post', { type: 'link', attrs: { href: 'mailto:a@example.org' } }, 'bold')] },
    { type: 'quote', content: [p(t('Zitat')), p(t('zweiter Absatz', 'italic'))] },
    { type: 'rule' }, p(), p(t('vor')), { type: 'page_break' }, p(t('nach')), { type: 'page_break' }, { type: 'heading', attrs: { align: null, indent: 0, level: 2 }, content: [t('Neu')] },
  ])
  assert.deepEqual(r.out.notes, [])
})

test('Rundlauf: Listen mit Ebenen, gemischt, mit Absätzen und Tabelle im Punkt', async () => {
  await same([
    ul(li(p(t('a')), ul(li(p(t('a1')), ul(li(p(t('a11'))))), li(p(t('a2'))))), li(p(t('b')))),
    p(t('dazwischen')),
    ol(3, li(p(t('drei')), p(t('gehört dazu')), ol(1, li(p(t('eins'))), li(p(t('zwei')))), p(t('auch noch'))), li(p(t('vier')), ol(1, li(p(t('wieder eins')))))),
    ol(1, li(p(t('neue Liste')))),
    cl(ck(true, p(t('fertig')), cl(ck(false, p(t('offen'))))), ck(false, p()), ck(true, p(t('fett', 'bold')), ul(li(p(t('Punkt')))))),
    p(t('Ende')),
    ol(1, li(p(t('mit Tabelle')), table(row(cell([ol(1, li(p(t('innen')))), p(t('x'))]), cell([p(t('y'))]))), p(t('danach'))), li(p(t('weiter')))),
    { type: 'quote', content: [ul(li(p(t('Zitatpunkt')))), p(t('Zitat'))] },
  ])
})

test('Rundlauf: Tabellen mit Kopf, verbundenen Zellen, Farben, Breiten', async () => {
  const w = (a: number[]) => ({ colwidth: a })
  await same([
    table(row(cell([p(t('A'))], {}, true), cell([p(t('B'))], {}, true)), row(cell([p(t('1'))], { bg: '#d7f1f5' }), cell([p(t('2')), p(t('zwei'))]))),
    p(),
    table(row(cell([p()], { rowspan: 2, ...w([100]) }, true), cell([p(t('breit'))], { colspan: 2, ...w([200, 150]) })), row(cell([p(t('x'))], w([200])), cell([p(t('y'))], { rowspan: 2, ...w([150]) })), row(cell([p(t('unten'))], w([100]), true), cell([{ ...p(t('m')), attrs: { align: 'center', indent: 0 } }], w([200])))),
    p(t('Ende')),
  ])
  // Kopfzelle mitten in der Tabelle: wird zur grauen Zelle mit fetter Schrift
  const r = await round([table(row(cell([p(t('a'))]), cell([p(t('b'))], {}, true))), p()])
  assert.deepEqual(r.json[0].content[0].content[1], cell([p(t('b', 'bold'))], { bg: '#f3f2f1' }))
  // Zwei Tabellen hintereinander bleiben zwei
  const two = await round([table(row(cell([p(t('a'))]))), table(row(cell([p(t('b'))])))])
  assert.equal(two.json.filter((x: J) => x.type === 'table').length, 2)
})

test('Rundlauf: Bilder mit Breite, Text, Link; mehrfach verwendet nur einmal gespeichert', async () => {
  const files = { aaaa: { name: 'a.png', mime: 'image/png', data: b64(png(300, 200)) }, bbbb: { name: 'b.png', mime: 'image/png', data: b64(png(3000, 1000)) } }
  const img = (file: string, width: number | null, alt = '', ...m: J[]) => ({ type: 'image', attrs: { file, alt, width }, ...(m.length ? { marks: m } : {}) })
  const r = await same([p(img('aaaa', null, 'Ein "Bild"'), t(' Text '), img('aaaa', 25)), p(img('bbbb', null)), p(img('bbbb', 40, '', { type: 'link', attrs: { href: 'https://example.org/' } })), table(row(cell([p(img('aaaa', 50))]), cell([p(img('aaaa', null))])))
    , p()], files)
  assert.equal(Object.keys(r.back.doc.files).length, 2)
  assert.equal(Object.values(r.back.doc.files).find(f => f.data === files.aaaa.data)?.mime, 'image/png')
})

test('Rundlauf: zufällige Dokumente', async () => {
  let seed = 7
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n, pick = <T,>(a: T[]) => a[rnd(a.length)], many = (n: number, f: () => J) => Array.from({ length: 1 + rnd(n) }, f)
  const M: J[][] = [[], [], ['bold'], ['italic', 'strike'], [{ type: 'size', attrs: { pt: 14 } }], [{ type: 'font', attrs: { name: 'Calibri' } }, 'bold'], [{ type: 'link', attrs: { href: 'https://example.org/x' } }], [{ type: 'color', attrs: { hex: '#107c41' } }, 'underline']]
  const line = (): J => { const m = M.map((_, i) => i).sort(() => rnd(3) - 1).slice(0, 1 + rnd(3)).filter((x, i, a) => !(i && x < 2 && a[i - 1] < 2)); return p(...m.map(i => t(pick(['Wort', 'ein Satz mit Ende.', ' ä ', '1. Zahl', '\tTab']), ...M[i]))) }
  const item = (deep: number, n: number): J[] => [line(), ...(deep && rnd(2) ? [list(deep - 1, n + 1)] : [])]
  const list = (deep: number, n = 0): J => pick([() => ul(...many(3, () => li(...item(deep, n)))), () => ol(1 + rnd(5), ...many(3, () => li(...item(deep, n)))), () => cl(...many(3, () => ck(!!rnd(2), ...item(deep, n))))])()
  const block = (deep: number): J => pick<() => J>([line, line, () => ({ type: 'heading', attrs: { align: pick([null, 'center']), indent: 0, level: 1 + rnd(4) }, content: [t('Überschrift')] }), () => list(3), () => ({ type: 'rule' }), ...(deep ? [() => { const c = 1 + rnd(3); return table(...many(3, () => row(...Array.from({ length: c }, () => cell(many(2, () => block(deep - 1)).flatMap(x => [x, p(t('z'))])))))) }] : [])])()
  for (let i = 0; i < 150; i++) {
    const content: J[] = []
    // Gleichartige Listen hintereinander sind in Word eine: dazwischen Text
    for (let k = 0; k < 6; k++) content.push(block(2), p(t('Absatz')))
    await same(JSON.parse(JSON.stringify(content)))
  }
})

// ---------------- Dateien aus anderen Programmen ----------------
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="m" xmlns:mc="mc" xmlns:wp="wp" xmlns:a="a" xmlns:pic="pic" xmlns:v="v" xmlns:o="o" xmlns:wps="wps" xmlns:w14="w14"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
interface Parts { styles?: string; numbering?: string; rels?: [string, string, string, boolean?][]; more?: [string, string | Uint8Array][] }
const word = (body: string, x: Parts = {}) => makeZip([
  ['[Content_Types].xml', '<Types/>'], ['_rels/.rels', `<Relationships><Relationship Id="a" Type="${REL}/officeDocument" Target="/word/document.xml"/></Relationships>`],
  ['word/document.xml', `<?xml version="1.0"?><w:document ${NS}><w:body>${body}</w:body></w:document>`],
  ['word/_rels/document.xml.rels', `<Relationships>${[...(x.styles ? [['s', 'styles', 'styles.xml']] : []), ...(x.numbering ? [['n', 'numbering', 'numbering.xml']] : []), ...(x.rels ?? [])].map(r => `<Relationship Id="${r[0]}" Type="${REL}/${r[1]}" Target="${r[2]}"${r[3] ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`],
  ...(x.styles ? [['word/styles.xml', `<w:styles ${NS}>${x.styles}</w:styles>`] as [string, string]] : []), ...(x.numbering ? [['word/numbering.xml', `<w:numbering ${NS}>${x.numbering}</w:numbering>`] as [string, string]] : []), ...(x.more ?? []),
])
/** Grundwerte wie in den Dateien von dmOffice, damit nur meldet, worum es im Test geht */
const D11 = '<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="302" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
const read = async (body: string, x: Parts = {}, o = {}) => { const file = await word(body, { styles: D11, ...x }), r = await legacy(() => importDocx(file, o)); return { json: plain(r.doc.doc.toJSON()).content as J[], kinds: r.notes.map(n => n.k), notes: r.notes, text: r.doc.doc.textBetween(0, r.doc.doc.content.size, '|', n => n.type.name === 'br' ? '/' : ''), r } }
const wp = (text: string, pr = '', rpr = '') => `<w:p>${pr && `<w:pPr>${pr}</w:pPr>`}<w:r>${rpr && `<w:rPr>${rpr}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const run = (s: string) => `<w:r>${s}</w:r>`

test('Lesen: Vorlagen mit Vererbung, Schalter, Schriften', async () => {
  const styles = `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:ascii="Falsch"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style>
    <w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="Standard"/><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Eigene"><w:name w:val="Kapitel"/><w:basedOn w:val="berschrift2"/></w:style>
    <w:style w:type="paragraph" w:styleId="Fett"><w:name w:val="Fetter Absatz"/><w:basedOn w:val="Standard"/><w:pPr><w:jc w:val="both"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="K1"><w:name w:val="Kreis"/><w:basedOn w:val="K2"/></w:style><w:style w:type="paragraph" w:styleId="K2"><w:name w:val="Kreis2"/><w:basedOn w:val="K1"/></w:style>
    <w:style w:type="character" w:styleId="Stark"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style>`
  const x = await read(wp('Kapitel', '<w:pStyle w:val="Eigene"/>') + wp('F', '<w:pStyle w:val="Fett"/>') + wp('doppelt', '<w:pStyle w:val="Fett"/>', '<w:rStyle w:val="Stark"/>') + wp('aus', '<w:pStyle w:val="Fett"/>', '<w:b w:val="0"/>') + wp('Gliederung', '<w:outlineLvl w:val="0"/>') + wp('N') + wp('Kreis', '<w:pStyle w:val="K1"/>'),
    { styles, rels: [['t', 'theme', 'theme/theme1.xml']], more: [['word/theme/theme1.xml', '<a:theme xmlns:a="a"><a:themeElements><a:fontScheme><a:majorFont><a:latin typeface="Aptos Display"/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>']] })
  const pt = { type: 'size', attrs: { pt: 12 } }
  const ap: object[] = []
  assert.deepEqual(x.notes.find(n => n.k === 'fonts')?.names, ['Aptos'])
  assert.deepEqual(x.json[0], { type: 'heading', attrs: { align: null, indent: 0, level: 2 }, content: [t('Kapitel', ...ap)] })
  assert.deepEqual(x.json[1], { ...p(t('F', ...ap, 'bold')), attrs: { align: 'justify', indent: 0 } })
  assert.deepEqual(x.json[2].content, [t('doppelt', ...ap)]); assert.deepEqual(x.json[3].content, [t('aus', ...ap)])
  assert.equal(x.json[4].type, 'heading'); assert.deepEqual(x.json[5], p(t('N', ...ap, pt)))
})

test('Lesen: nachverfolgte Änderungen ergeben die Endfassung', async () => {
  const x = await read(`<w:p><w:r><w:t xml:space="preserve">Das </w:t></w:r><w:del><w:r><w:delText>alte</w:delText></w:r></w:del><w:ins><w:r><w:t>neue</w:t></w:r></w:ins><w:r><w:t xml:space="preserve"> Haus</w:t></w:r></w:p>
    <w:p><w:pPr><w:rPr><w:del/></w:rPr></w:pPr>${run('<w:t>eins</w:t>')}</w:p>${wp('zwei')}<w:p><w:pPr><w:rPr><w:del/></w:rPr></w:pPr><w:del>${run('<w:delText>weg</w:delText>')}</w:del></w:p>${wp('Ende')}
    <w:tbl><w:tblPr><w:tblBorders><w:top w:val="single"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:del/></w:trPr><w:tc>${wp('gelöscht')}</w:tc></w:tr><w:tr><w:tc>${wp('bleibt')}</w:tc></w:tr></w:tbl>`)
  // [feature:doctrack]
  // Änderungen bleiben erhalten; die Endfassung (alles angenommen) ist der Text von früher, Tabellenzeilen nur als Endfassung mit Meldung
  assert.equal(finalDoc(x.r.doc.doc).textBetween(0, finalDoc(x.r.doc.doc).content.size, '|'), 'Das neue Haus|einszwei|Ende|bleibt'); assert.deepEqual(x.kinds, ['trackLost', 'spacing', 'tableLook'])
  // [feature:doctrack:else]
  // assert.equal(x.text, 'Das neue Haus|einszwei|Ende|bleibt'); assert.deepEqual(x.kinds, ['changes', 'spacing', 'tableLook'])
  // [/feature:doctrack]
})

test('Lesen: Felder, Links, Inhaltsverzeichnis', async () => {
  const f = (code: string, result: string) => run('<w:fldChar w:fldCharType="begin"/>') + run(`<w:instrText>${code}</w:instrText>`) + run('<w:fldChar w:fldCharType="separate"/>') + result + run('<w:fldChar w:fldCharType="end"/>')
  const x = await read(`<w:p>${f(' DATE ', run('<w:t>1.2.2026</w:t>'))}${f(' HYPERLINK &quot;https://example.org/&quot; ', run('<w:t>Link</w:t>'))}</w:p><w:p><w:hyperlink r:id="j">${run('<w:t>böse</w:t>')}</w:hyperlink><w:hyperlink r:id="d">${run('<w:t>Datei</w:t>')}</w:hyperlink><w:hyperlink w:anchor="x">${run('<w:t>intern</w:t>')}</w:hyperlink><w:hyperlink r:id="h" w:anchor="teil">${run('<w:t>außen</w:t>')}</w:hyperlink></w:p>`,
    { rels: [['j', 'hyperlink', 'javascript:alert(1)', true], ['d', 'hyperlink', 'file:///C:/a.docx', true], ['h', 'hyperlink', 'https://example.org/a//b', true]] })
  assert.equal(x.text, '1.2.2026Link|böseDateiinternaußen')
  assert.deepEqual(x.json[0].content[1].marks, [{ type: 'link', attrs: { href: 'https://example.org/' } }])
  assert.deepEqual(x.json[1].content, [t('böseDateiintern'), t('außen', { type: 'link', attrs: { href: 'https://example.org/a//b#teil' } })])
  assert.deepEqual(x.kinds, ['fields', 'internalLinks', 'links'])
  assert.equal(x.notes.find(n => n.k === 'links')!.n, 2)
  // Verzeichnis über mehrere Absätze, danach normaler Text; eine Anweisung ohne Ende schluckt nichts
  const toc = await read(`<w:sdt><w:sdtContent><w:p>${run('<w:fldChar w:fldCharType="begin"/>')}${run('<w:instrText> TOC \\o </w:instrText>')}${run('<w:fldChar w:fldCharType="separate"/>')}<w:hyperlink w:anchor="a">${run('<w:t>Kapitel 1</w:t>')}${run('<w:tab/>')}${f(' PAGEREF a ', run('<w:t>3</w:t>'))}</w:hyperlink></w:p><w:p>${run('<w:fldChar w:fldCharType="end"/>')}</w:p></w:sdtContent></w:sdt>${wp('Text')}<w:p>${run('<w:fldChar w:fldCharType="begin"/>')}${run('<w:instrText> IF </w:instrText>')}</w:p>${wp('danach')}`)
  // [feature:doctoc]
  assert.match(toc.text, /^Text\|\|danach$/); assert.deepEqual(toc.kinds, [])
  assert.deepEqual(toc.json[0], { type: 'toc', attrs: { levels: 3, entries: [{ t: 'Kapitel 1', l: 1, p: 3 }] } })
  // Seitenumbruch im Absatz mit dem Ende des Verzeichnisses bleibt stehen
  const cut = await read(`<w:p>${run('<w:fldChar w:fldCharType="begin"/>')}${run('<w:instrText> TOC \\o </w:instrText>')}${run('<w:fldChar w:fldCharType="separate"/>')}${run('<w:t>Kapitel 1</w:t>')}${run('<w:tab/>')}${run('<w:t>3</w:t>')}</w:p><w:p>${run('<w:fldChar w:fldCharType="end"/>')}${run('<w:br w:type="page"/>')}</w:p><w:p>${run('<w:t>danach</w:t>')}</w:p>`)
  assert.deepEqual(cut.json.slice(0, 2).map((n: { type: string }) => n.type), ['toc', 'page_break'])
  // auch dann, wenn dort noch der letzte Eintrag steht
  const last = (n: number, end = '') => `<w:p>${n === 1 ? run('<w:fldChar w:fldCharType="begin"/>') + run('<w:instrText> TOC \\o </w:instrText>') + run('<w:fldChar w:fldCharType="separate"/>') : ''}${run(`<w:t>Kapitel ${n}</w:t>`)}${run('<w:tab/>')}${run(`<w:t>${n}</w:t>`)}${end}</w:p>`, end = run('<w:fldChar w:fldCharType="end"/>') + run('<w:br w:type="page"/>')
  for (const [body, count] of [[last(1) + last(2, end), 2], [last(1, end), 1]] as const) {
    const one = await read(body + wp('danach'))
    assert.deepEqual(one.json.map((n: J) => n.type), ['toc', 'page_break', 'paragraph']); assert.equal(one.json[0].attrs.entries.length, count)
  }
  // Text und Umbrüche vor einem Verzeichnis im selben Absatz bleiben davor, dahinter steht nur, was nach seinem Ende kommt
  const brk = run('<w:br w:type="page"/>'), lead = (s: string, n: string) => n.replace('<w:p>', '<w:p>' + s), kinds = (x: J) => x.json.map((n: J) => n.type === 'paragraph' ? n.content?.[0].text ?? '' : n.type)
  const stop = run('<w:fldChar w:fldCharType="end"/>'), head = run('<w:t>Inhalt</w:t>')
  assert.deepEqual(kinds(await read(lead(brk + brk, last(1, stop)) + wp('danach'))), ['page_break', 'page_break', 'toc', 'danach'])
  assert.deepEqual(kinds(await read(lead(head + brk, last(1, stop)) + wp('danach'))), ['Inhalt', 'page_break', 'toc', 'danach'])
  const both = await read(lead(head + brk, last(1)) + last(2, stop + run('<w:t>Rest</w:t>') + brk) + wp('danach'))
  assert.deepEqual(kinds(both), ['Inhalt', 'page_break', 'toc', 'Rest', 'page_break', 'danach']); assert.deepEqual(both.kinds, [])
  assert.deepEqual(both.json[2].attrs.entries.map((e: J) => [e.t, e.p]), [['Kapitel 1', 1], ['Kapitel 2', 2]])
  // Umbruch vor dem Absatz und Abschnittsende danach zählen beim Teilen nur einmal
  const sect = lead('<w:pPr><w:pageBreakBefore/><w:sectPr/></w:pPr>' + head, last(1, stop + run('<w:t>Rest</w:t>')))
  assert.deepEqual(kinds(await read(sect + wp('danach') + '<w:sectPr/>')), ['page_break', 'Inhalt', 'toc', 'Rest', 'page_break', 'danach'])
  // [feature:doctoc:else]
  // assert.match(toc.text, /^Kapitel 1\t3\|\|Text\|\|danach$/); assert.deepEqual(toc.kinds, ['toc'])
  // [/feature:doctoc]
})

const lvl = (l: number, fmt: string, text: string, left: number) => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr></w:lvl>`
const np = (id: number, l = 0) => `<w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr>`
test('Lesen: Nummerierungen', async () => {
  const numbering = `<w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '%1.', 720)}${lvl(1, 'lowerLetter', '%2)', 1440)}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, 'upperRoman', '§ %1', 432)}${lvl(1, 'decimal', '%1.%2', 576)}</w:abstractNum><w:abstractNum w:abstractNumId="2">${lvl(0, 'bullet', '&#xF0B7;', 1440)}</w:abstractNum><w:abstractNum w:abstractNumId="3">${lvl(0, 'bullet', '&#xF0A8;', 720)}</w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num><w:num w:numId="4"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num><w:num w:numId="5"><w:abstractNumId w:val="3"/></w:num>`
  const styles = D11 + `<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/><w:pPr>${np(2)}</w:pPr></w:style>`
  const x = await read(wp('eins', np(1)) + wp('a', np(1, 1)) + wp('Punkt', np(3)) + wp('zwei', np(1)) + wp('Pause') + wp('drei', np(1)) + wp('fünf', np(4)) + wp('Haus', '<w:pStyle w:val="H1"/>') + wp('Garten', '<w:pStyle w:val="H1"/>') + wp('Satz', np(2, 1)) + wp('Kästchen', np(5)) + wp('ohne', np(0)), { numbering, styles })
  assert.deepEqual(x.json, [
    // Aufzählung mit eigenem Einzug unter a): selbe Höhe, andere Art
    ol(1, li(p(t('eins')), ol(1, li(p(t('a')))), ul(li(p(t('Punkt'))))), li(p(t('zwei')))), p(t('Pause')), ol(3, li(p(t('drei')))), ol(5, li(p(t('fünf')))),
    ...['§ I Haus', '§ II Garten'].map(s => ({ type: 'heading', attrs: { align: null, indent: 0, level: 1 }, content: [t(s)] })), p(t('II.1 Satz')), cl(ck(false, p(t('Kästchen')))), p(t('ohne')),
  ])
  assert.deepEqual(x.kinds, ['numberText', 'numberFormat', 'bullets', 'headings', 'spacing', 'indent'])
})

test('Lesen: Kästchen als Checkliste, mehrere in einer Zeile bleiben Zeichen', async () => {
  const box = (v: number) => `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${v}"/></w14:checkbox></w:sdtPr><w:sdtContent>${run('<w:t>☐</w:t>')}</w:sdtContent></w:sdt>`
  const x = await read(`<w:p>${box(1)}${run('<w:t xml:space="preserve"> Milch</w:t>')}</w:p><w:p>${box(0)}${run('<w:t xml:space="preserve"> Brot</w:t>')}</w:p>${wp('☒ getippt')}<w:p>${box(1)}${run('<w:t xml:space="preserve"> Ja </w:t>')}${box(0)}${run('<w:t xml:space="preserve"> Nein</w:t>')}</w:p>${wp('☐')}`)
  assert.deepEqual(x.json, [cl(ck(true, p(t('Milch'))), ck(false, p(t('Brot'))), ck(true, p(t('getippt')))), p(t('☑ Ja ☐ Nein')), p(t('☐'))])
})

test('Lesen: Umbrüche, Abschnitte, Linien, ausgeblendeter Text, Formeln, Fußnoten', async () => {
  const x = await read(`<w:p>${run('<w:t>vor</w:t><w:br w:type="page"/><w:t>nach</w:t>')}</w:p><w:p>${run('<w:br w:type="page"/>')}</w:p><w:p><w:pPr><w:pBdr><w:bottom w:val="single"/></w:pBdr></w:pPr></w:p>
    ${wp('geheim', '', '<w:vanish/>')}<w:p>${run('<w:t>x</w:t><w:cr/><w:footnoteReference w:id="2"/><w:commentReference w:id="0"/><w:sym w:font="Wingdings" w:char="F0FC"/>')}<m:oMath><m:r><m:t>a=</m:t></m:r><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>b+2</m:t></m:r></m:den></m:f></m:oMath></w:p>
    <w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:pPr></w:p>${wp('quer')}<w:p><w:pPr><w:sectPr><w:pgSz w:w="16838" w:h="11906"/></w:sectPr></w:pPr></w:p>${wp('Ende')}<w:sectPr><w:type w:val="continuous"/><w:headerReference r:id="k"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>`,
    { rels: [['k', 'header', 'header1.xml']], more: [['word/header1.xml', `<w:hdr ${NS}>${wp('Firma')}</w:hdr>`]] })
  const brk = { type: 'page_break' }
  assert.deepEqual(x.json, [p(t('vor')), brk, p(t('nach')), brk, { type: 'rule' }, p(), p(t('x'), { type: 'br' }, t('✓a=1/(b+2)')), brk, p(t('quer')), p(t('Ende'))])
  // [feature:dochead]
  // Die Kopfzeile „Firma“ wird übernommen; gemeldet wird nur ihre Schrift
  assert.deepEqual(x.r.doc.doc.attrs.head, { l: 'Firma', c: '', r: '' })
  assert.deepEqual(x.kinds, ['hidden', 'headers', 'footnotes', 'comments', 'math', 'paraLook', 'page', 'bandLook'])
  // [feature:dochead:else]
  // assert.deepEqual(x.kinds, ['hidden', 'headers', 'footnotes', 'comments', 'math', 'paraLook', 'page'])
  // [/feature:dochead]
})

const pic = (id: string, cx: number, more = '') => `<w:drawing><wp:inline><wp:extent cx="${cx * 9525}" cy="9525"/><wp:docPr id="1" descr="Alt"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip ${id}/>${more}</pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
test('Lesen: Bilder, Textfelder, Diagramme', async () => {
  const x = await read(`<w:p>${run(pic('r:embed="i"', 303))}${run(pic('r:embed="i"', 100, '<a:srcRect l="10000"/>'))}${run(pic('r:link="l"', 100))}${run(pic('r:embed="e"', 100))}</w:p>
    <w:p>${run(`<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wps:txbx><w:txbxContent>${wp('im Feld')}</w:txbxContent></wps:txbx></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:textbox><w:txbxContent>${wp('im Feld')}</w:txbxContent></v:textbox></w:pict></mc:Fallback></mc:AlternateContent>`)}${run('<w:t>Text</w:t>')}</w:p>
    <w:p>${run('<w:drawing><wp:inline><a:graphic><a:graphicData uri="chart"/></a:graphic></wp:inline></w:drawing>')}</w:p><w:p>${run('<w:pict><v:rect o:hr="t"/></w:pict>')}</w:p>`,
    { rels: [['i', 'image', 'media/a.png'], ['e', 'image', 'media/b.emf'], ['l', 'image', 'https://example.org/spion.png', true]], more: [['word/media/a.png', png(303, 10)], ['word/media/b.emf', 'emf']] })
  assert.deepEqual(x.json, [p({ type: 'image', attrs: { file: 'bild', alt: 'Alt', width: null } }, { type: 'image', attrs: { file: 'bild', alt: 'Alt', width: 16.5 } }), p(t('Text')), p(t('im Feld')), p(), { type: 'rule' }])
  assert.deepEqual(x.kinds, ['textBoxes', 'objects', 'imageFormat', 'imageLinks', 'imageEdit'])
  assert.equal(Object.keys(x.r.doc.files).length, 1)
})

test('Lesen: verzerrtes Bild wird gemeldet, Rundung und fehlende Höhe nicht', async () => {
  const at = async (cx: number, cy: number) => (await read(`<w:p>${run(pic('r:embed="i"', cx).replace('cy="9525"', cy ? `cy="${Math.round(cy * 9525)}"` : ''))}</w:p>`, { rels: [['i', 'image', 'media/a.png']], more: [['word/media/a.png', png(300, 200)]] })).kinds
  assert.deepEqual(await at(150, 100), []); assert.deepEqual(await at(150, 101.5), []); assert.deepEqual(await at(150, 0), [])
  assert.deepEqual(await at(150, 200), ['imageEdit']); assert.deepEqual(await at(300, 100), ['imageEdit'])
  const old = async (style: string) => (await read(`<w:p>${run(`<w:pict><v:shape style="${style}"><v:imagedata r:id="i"/></v:shape></w:pict>`)}</w:p>`, { rels: [['i', 'image', 'media/a.png']], more: [['word/media/a.png', png(300, 200)]] })).kinds
  assert.deepEqual(await old('width:225pt;height:150pt'), []); assert.deepEqual(await old('width:225pt;height:300pt'), ['imageEdit'])
})

test('Lesen: verzerrtes Foto mit Drehung in der Bilddatei wird gemeldet, liegend und aufgerichtet passt', async () => {
  const jpeg = (turn: number) => new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, 0, 34, ...Buffer.from('Exif'), 0, 0, 0x4D, 0x4D, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0, 0xFF, 0xC0, 0, 11, 8, 0, 200, 1, 44, 1, 1, 0x11, 0, 0xFF, 0xD9])
  assert.deepEqual(picture(jpeg(6)), { mime: 'image/jpeg', w: 200, h: 300, turned: true })
  const at = async (turn: number, cx: number, cy: number) => (await read(`<w:p>${run(pic('r:embed="i"', cx).replace('cy="9525"', `cy="${cy * 9525}"`))}</w:p>`, { rels: [['i', 'image', 'media/a.jpg']], more: [['word/media/a.jpg', jpeg(turn)]] })).kinds
  for (const turn of [1, 3, 6]) { assert.deepEqual(await at(turn, 300, 900), ['imageEdit']); assert.deepEqual(await at(turn, 300, 200), []) }
  assert.deepEqual(await at(6, 200, 300), [])
})

test('Lesen: Bild in einer Gruppe hat sein eigenes Maß, nicht das der Gruppe', async () => {
  const at = async (cx: number, cy: number, zoom = 1) => await read(`<w:p>${run(`<w:drawing><wp:inline><wp:extent cx="${300 * zoom * 9525}" cy="${260 * zoom * 9525}"/><wp:docPr id="1"/><a:graphic><a:graphicData><wpg:wgp><wpg:grpSpPr><a:xfrm><a:ext cx="${300 * zoom}" cy="${260 * zoom}"/><a:chExt cx="300" cy="260"/></a:xfrm></wpg:grpSpPr><pic:pic><pic:blipFill><a:blip r:embed="i"/></pic:blipFill><pic:spPr><a:xfrm><a:ext cx="${cx * 9525}" cy="${cy * 9525}"/></a:xfrm></pic:spPr></pic:pic><wps:wsp><wps:txbx><w:txbxContent>${wp('Beschriftung')}</w:txbxContent></wps:txbx></wps:wsp></wpg:wgp></a:graphicData></a:graphic></wp:inline></w:drawing>`)}</w:p>`,
    { rels: [['i', 'image', 'media/a.png']], more: [['word/media/a.png', png(300, 200)]] })
  assert.deepEqual((await at(300, 200)).kinds, ['textBoxes']); assert.deepEqual((await at(300, 100)).kinds, ['textBoxes', 'imageEdit'])
  // Die Breite folgt der Größe der Gruppe
  assert.equal((await at(150, 100)).json[0].content[0].attrs.width, 24.8); assert.equal((await at(150, 100, .5)).json[0].content[0].attrs.width, 12.4)
  const old = async (style: string) => (await read(`<w:p>${run(`<w:pict><v:group><v:shape style="width:100pt;height:20pt"/><v:shape style="${style}"><v:imagedata r:id="i"/></v:shape></v:group></w:pict>`)}</w:p>`, { rels: [['i', 'image', 'media/a.png']], more: [['word/media/a.png', png(300, 200)]] })).kinds
  assert.deepEqual(await old('width:225pt;height:150pt'), []); assert.deepEqual(await old('width:225pt;height:300pt'), ['imageEdit'])
})

test('Lesen: unregelmäßige Tabellen ergeben immer eine gültige', async () => {
  const tc = (s: string, pr = '') => `<w:tc>${pr && `<w:tcPr>${pr}</w:tcPr>`}${wp(s)}</w:tc>`
  const x = await read(`<w:tbl><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="6000"/></w:tblGrid>
    <w:tr>${tc('a', '<w:vMerge w:val="restart"/>')}${tc('b', '<w:gridSpan w:val="2"/>')}</w:tr><w:tr>${tc('', '<w:vMerge/>')}${tc('c')}</w:tr><w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${tc('d', '<w:vMerge/>')}${tc('e')}</w:tr></w:tbl>`)
  const rows = x.json[0].content
  assert.deepEqual(rows.map((r: J) => r.content.map((c: J) => [c.attrs.colspan, c.attrs.rowspan])), [[[1, 2], [2, 1]], [[1, 1], [1, 1]], [[1, 1], [1, 1], [1, 1]]])
  assert.deepEqual(rows[0].content[1].attrs.colwidth, [152, 303]); assert.deepEqual(x.kinds, ['spacing', 'borders', 'tableLook'])
})

test('Lesen: Kopfzeilen aus der Tabellenvorlage', async () => {
  const styles = D11 + '<w:style w:type="table" w:styleId="T"><w:name w:val="T"/><w:tblPr><w:tblBorders><w:top w:val="single"/></w:tblBorders></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style>'
  const body = (look: string) => `<w:tbl><w:tblPr><w:tblStyle w:val="T"/><w:tblLook ${look}/></w:tblPr><w:tr><w:tc>${wp('K')}</w:tc></w:tr><w:tr><w:tc>${wp('1')}</w:tc></w:tr></w:tbl>`
  const heads = async (look: string) => (await read(body(look), { styles })).json[0].content.map((r: J) => r.content[0].type)
  assert.deepEqual(await heads('w:val="04A0"'), ['table_header', 'table_cell']); assert.deepEqual(await heads('w:val="04A0" w:firstRow="0"'), ['table_cell', 'table_cell'])
})

// ---------------- Anschluss für rechnende Tabellen, Grenzen, Fehler ----------------
test('Schreiben: Anschluss für eigene Blöcke, interne Spalten nie in der Datei', async () => {
  // „rule“ steht hier für einen Knoten, der nicht im Schema ist
  const r = await exportDocx(make([p(t('vor')), { type: 'rule' }, p(t('nach'))]), { blocks: { rule: () => ({ head: 1, cols: [{ width: 2 }, { internal: true }, { width: 1 }], rows: [[{ text: 'Leistung' }, { text: 'EK-geheim' }, { text: 'Betrag', align: 'right' }], [{ text: 'Beratung', bold: true, color: '#c4314b' }, { text: '40,00 €-geheim' }, { text: '1.200,00 €', align: 'right' }], [null, null, null]] }) } })
  const zip = openZip(r.data, { ...LIMITS, cells: 0 })
  for (const n of zip.names) assert.ok(!new TextDecoder().decode((await zip.read(n))!).includes('geheim'), n)
  const back = plain((await importDocx(r.data)).doc.doc.toJSON()).content
  assert.equal(back[1].content.length, 3); assert.deepEqual(back[1].content[0].content.map((c: J) => c.type), ['table_header', 'table_header'])
  assert.deepEqual(back[1].content[1].content.map((c: J) => c.content[0].content[0].text), ['Beratung', '1.200,00 €']); assert.equal(back[1].content[1].content[1].content[0].attrs.align, 'right')
})

test('Schreiben: gleicher Inhalt ergibt dieselbe Datei; WebP ohne Umwandlung wird gemeldet', async () => {
  const webp = new Uint8Array(40); webp.set(Buffer.from('RIFF....WEBPVP8X')); webp[24] = 9; webp[27] = 4
  assert.deepEqual(picture(webp), { mime: 'image/webp', w: 10, h: 5, turned: false })
  const d = make([p({ type: 'image', attrs: { file: 'cccc', alt: 'Foto', width: null } })], { cccc: { name: 'foto.webp', mime: 'image/webp', data: b64(webp) } })
  const a = await exportDocx(d), b = await exportDocx(d)
  assert.deepEqual(a.data, b.data); assert.deepEqual(a.notes, [{ k: 'imageMissing', n: 1, names: ['foto.webp'] }])
  const c = await exportDocx(d, { convert: async f => ({ ...f, mime: 'image/png', data: b64(png(10, 5)) }) })
  assert.deepEqual(c.notes, []); assert.equal(Object.keys((await importDocx(c.data)).doc.files).length, 1)
})

test('Bilddateien: Maße und Drehung', () => {
  const jpg = (turn: number) => new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, 0, 34, ...Buffer.from('Exif\0\0MM\0*'), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0, 0xFF, 0xC0, 0, 17, 8, 0, 20, 0, 30, 3, 0, 0, 0, 0])
  assert.deepEqual(picture(jpg(1)), { mime: 'image/jpeg', w: 30, h: 20, turned: false }); assert.deepEqual(picture(jpg(6)), { mime: 'image/jpeg', w: 20, h: 30, turned: true })
  assert.equal(picture(new Uint8Array(3)), null); assert.equal(picture(new Uint8Array([0xFF, 0xD8, 0xFF])), null)
})

test('Grenzen: zu viele Bilder werden verständlich gemeldet und lassen sich weglassen', async () => {
  const x: Parts = { styles: D11, rels: [['i', 'image', 'media/a.png'], ['j', 'image', 'media/b.png']], more: [['word/media/a.png', png(10, 10, 9e6)], ['word/media/b.png', png(10, 10, 9e6)]] }, body = `<w:p>${run('<w:t>Text</w:t>')}${run(pic('r:embed="i"', 10))}${run(pic('r:embed="j"', 10))}</w:p>`
  const data = await word(body, x), before = data.slice()
  await assert.rejects(importDocx(data), (e: DocxError) => { assert.equal(e.code, 'images'); assert.equal(docxErrorText(e, 'de'), 'Das Dokument ist mit seinen Bildern zu groß: 23 MB, möglich sind 20 MB. Mit weniger oder kleineren Bildern lässt es sich öffnen.'); return true })
  assert.deepEqual(data, before)
  const bare = await importDocx(data, { images: false })
  assert.deepEqual(bare.notes, [{ k: 'imagesOff', n: 2, names: [] }]); assert.equal(bare.doc.doc.textContent, 'Text')
  // Der Aufrufer verkleinert: dann passt es
  const small = await importDocx(data, { readImage: async f => ({ name: f.name, mime: 'image/png', data: b64(png(5, 5)) }) })
  assert.equal(Object.keys(small.doc.files).length, 2)
})

test('Grenzen: Beschädigtes, Fremdes und Bösartiges', async () => {
  const code = async (d: Uint8Array | Promise<Uint8Array>, o = {}) => { const bytes = await d; try { await importDocx(bytes, o); return 'ok' } catch (e) { assert.ok(e instanceof DocxError); return e.code } }
  const enc = (s: string) => new TextEncoder().encode(s), ole = (s: string) => new Uint8Array([0xD0, 0xCF, ...[...s].flatMap(c => [c.charCodeAt(0), 0])])
  assert.equal(await code(enc('')), 'broken'); assert.equal(await code(enc('{\\rtf1')), 'oldFormat')
  assert.equal(await code(ole('EncryptedPackage')), 'password'); assert.equal(await code(ole('WordDocument')), 'oldFormat')
  assert.equal(await code(makeZip([['mimetype', 'application/vnd.oasis.opendocument.text']])), 'oldFormat')
  assert.equal(await code(makeZip([['a', 'b']])), 'broken')
  const good = await word(wp('x')); assert.equal(await code(good), 'ok'); assert.equal(await code(good.slice(0, -30)), 'broken')
  assert.equal(await code(makeZip([['word/document.xml', '<!DOCTYPE a [<!ENTITY b "c">]><w:document><w:body/></w:document>']])), 'broken')
  assert.equal(await code(word('<w:sdt><w:sdtContent>'.repeat(5000) + '</w:sdtContent></w:sdt>'.repeat(5000))), 'broken')
  assert.equal(await code(word('<w:p/>'.repeat(50)), { limits: { ...LIMITS, elements: 40 } }), 'tooBig'); assert.equal(await code(good, { limits: { ...LIMITS, file: 10 } }), 'tooBig')
  assert.equal(await code(word('<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="1000000000"/></w:tcPr></w:tc></w:tr></w:tbl>')), 'tooBig')
  assert.equal(await code(word('<w:tbl><w:tr><w:trPr><w:gridAfter w:val="1000000000"/></w:trPr><w:tc/></w:tr></w:tbl>')), 'ok')
  assert.equal(await code(word('')), 'ok')
  assert.deepEqual(['a.docx', 'A.DOCM', 'a.doc', 'a.pages'].map(canImport), [true, true, false, false])
})

test('Maße stimmen mit dem Editor überein, Texte gibt es in beiden Sprachen', () => {
  const m = /PAGE = \{ w: (\d+), h: (\d+), m: (\d+)/.exec(readFileSync(new URL('../src/office/doc/plugins.ts', import.meta.url), 'utf8'))!
  assert.deepEqual([PAGE.w, PAGE.h, PAGE.m], [+m[1], +m[2], +m[3]])
  for (const l of ['de', 'en'] as const) assert.ok(noteText({ k: 'footnotes', n: 1, names: [] }, l).length > 10)
})

test('Großes Dokument in vertretbarer Zeit', async () => {
  const content: J[] = []
  for (let i = 0; i < 20000; i++) content.push({ ...p(t(`Absatz ${i} `), t('fett', 'bold'), t(' und weiter mit etwas mehr Text dahinter.')), attrs: { align: null, indent: i % 3 } })
  const from = Date.now(), r = await round(content)
  assert.equal(r.json.length, 20000); assert.ok(Date.now() - from < 30000, `${Date.now() - from} ms`)
})

test('Seitenumbruch ganz vorn und zwei hintereinander: als eigener Absatz geschrieben, am ersten Absatz zählt „Seitenumbruch oberhalb“ nicht', async () => {
  const brk = { type: 'page_break' }, kinds = (l: J[]) => l.map(n => n.type === 'paragraph' ? n.content?.[0]?.text ?? '' : n.type)
  const own = /<w:p><w:pPr><w:spacing w:before="0" w:after="0"\/><\/w:pPr><w:r><w:br w:type="page"\/><\/w:r><\/w:p>/g
  // Word führt den Umbruch vor dem ersten Absatz nicht aus und auch nicht vor einem Absatz, der schon oben auf der Seite steht
  for (const [content, n] of [[[brk, p(t('Seite zwei'))], 1], [[brk, { type: 'heading', attrs: { align: null, indent: 0, level: 1 }, content: [t('Titel')] }], 1], [[p(t('eins')), brk, brk, p(t('drei'))], 2], [[brk, brk, p(t('drei'))], 2], [[p(t('eins')), brk, brk, brk, p(t('vier'))], 3], [[p(t('eins')), brk, p(t('zwei'))], 0]] as [J[], number][]) {
    const r = await round(content), xml = new TextDecoder().decode((await (await openZip(r.out.data, LIMITS)).read('word/document.xml'))!)
    assert.deepEqual(kinds(r.json), kinds(content)); assert.equal(xml.match(own)?.length ?? 0, n, JSON.stringify(kinds(content)))
    assert.equal(/<w:pageBreakBefore\/>/.test(xml), n === 0, JSON.stringify(kinds(content)))
  }
  // Aus Word: „Seitenumbruch oberhalb“ am ersten Absatz, auch aus seiner Vorlage, ergibt keine leere erste Seite; am zweiten gilt er
  const styled = D11 + '<w:style w:type="paragraph" w:styleId="Neu"><w:name w:val="Neue Seite"/><w:pPr><w:pageBreakBefore/></w:pPr></w:style>'
  assert.deepEqual(kinds((await read(wp('Erster', '<w:pageBreakBefore/>') + wp('Zweiter'))).json), ['Erster', 'Zweiter'])
  assert.deepEqual(kinds((await read(wp('', '<w:pageBreakBefore/>') + wp('Zweiter', '<w:pageBreakBefore/>'))).json), ['', 'page_break', 'Zweiter'])
  assert.deepEqual(kinds((await read(wp('Erster', '<w:pStyle w:val="Neu"/>') + wp('Zweiter', '<w:pStyle w:val="Neu"/>'), { styles: styled })).json), ['Erster', 'page_break', 'Zweiter'])
  // Der harte Umbruch im ersten Absatz bleibt einer
  assert.deepEqual(kinds((await read(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>` + wp('Seite zwei'))).json), ['page_break', 'Seite zwei'])
})
