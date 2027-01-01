// [feature:pdfprotect]
// PDF-Editor Schwärzen: markierter Text und Suchtreffer werden zu Rechtecken um genau die gemeinten Buchstaben
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { pageGlyphs } from '../src/pdf/content.ts'
import { findInItems, pageText, type TextItem, textItem, textItems } from '../src/pdf/model.ts'
import { redactPdf } from '../src/pdf/redact.ts'
import { hitRuns, runRects } from '../src/pdf/redactMarks.ts'

/** „iiiWWW“: schmale und breite Buchstaben, dazwischen Leerzeichen */
const glyphs = [...'iii WWW'].reduce<{ x: number; y: number; w: number; h: number; uni: string; space: boolean }[]>((l, uni) => { const p = l.at(-1); return [...l, { x: p ? p.x + p.w : 10, y: 98, w: uni === 'i' ? 2 : uni === ' ' ? 3 : 10, h: 12, uni, space: uni === ' ' }] }, [])
const box = { x: 10, y: 98, w: 39, h: 12 }, it1: TextItem = { str: 'iii WWW', x: 10, y: 100, w: 39, h: 12 }
describe('Schwärzen: Rechtecke der gemeinten Zeichen', () => {
  it('trifft die Buchstaben an ihrer wirklichen Stelle, nicht anteilig', () => {
    const { rects: [r], sure } = runRects(glyphs, { it: it1, a: 4, b: 7 })
    assert.ok(sure)
    assert.deepEqual([r.x, r.w], [19, 30])
    assert.equal(runRects(glyphs, { it: it1, a: 0, b: 3 }).rects[0].w, 6)
  })
  it('mehrere Wörter ergeben einen durchgehenden Balken', () => assert.deepEqual(runRects(glyphs, { it: it1, a: 0, b: 7 }), { rects: [box], sure: true }))
  it('nur Leerzeichen gemeint: nichts', () => assert.deepEqual(runRects(glyphs, { it: it1, a: 3, b: 4 }).rects, []))
  it('passt der Wortlaut nicht zu den Glyphen, gilt das ganze Stück mit Zugabe an beiden Enden', () => {
    const { rects: [r], sure } = runRects(glyphs, { it: { ...it1, str: 'abc def' }, a: 4, b: 7 })
    assert.ok(!sure) // das meldet der Editor, statt still danebenzuliegen
    assert.deepEqual([r.x, r.w], [1, 57])
    assert.deepEqual(runRects([], { it: { ...it1, str: 'abc' }, a: 0, b: 3 }).rects, [{ x: 10, y: 97, w: 39, h: 15 }])
  })
  it('Suchtreffer über zwei Textstücke ergibt einen Ausschnitt je Stück', () => {
    const items = [{ str: 'Max Mus', x: 0, y: 100, w: 70, h: 10 }, { str: 'termann.', x: 70, y: 100, w: 80, h: 10 }]
    const [hit] = findInItems(items, 'Mustermann')
    assert.deepEqual(hitRuns(items, hit).map(r => r.it.str.slice(r.a, r.b)), ['Mus', 'termann'])
  })
  it('von rechts nach links: das ganze Stück, weil die Reihenfolge der Zeichen nichts über ihre Lage sagt', () => {
    const { rects } = runRects([], { it: { str: 'שלום עולם', x: 10, y: 100, w: 90, h: 10 }, a: 0, b: 4 })
    assert.deepEqual([rects[0].x, rects[0].w], [10, 90])
  })
})

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
/** Eine Seite aus rohem Inhalt, dazu Textstücke wie im Editor und Zeichen wie beim Schwärzen */
async function open(content: string, rotate = 0) {
  const doc = await PDFDocument.create({ updateMetadata: false }), c = doc.context, p = doc.addPage([400, 400])
  p.node.set(PDFName.of('Resources'), c.obj({ Font: { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' } } })); p.node.set(PDFName.of('Contents'), c.register(c.flateStream(content))); p.node.set(PDFName.of('Rotate'), c.obj(rotate))
  const bytes = await doc.save(), d = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise, t = await (await d.getPage(1)).getTextContent()
  await d.destroy()
  return { bytes, items: textItems(t.items, t.styles), text: t.items.map(i => 'str' in i ? i.str : '').join('') }
}
const glyphText = async (b: Uint8Array) => { const d = await PDFDocument.load(b); return pageGlyphs(d, d.getPages()[0]).map(g => g.uni).join('') }
describe('Schwärzen auf gedrehten Seiten', () => {
  // Text läuft so in der Datei, wie ihn Scanner und Office-Programme für Seiten mit /Rotate schreiben
  for (const [deg, rotate] of [[0, 0], [90, 90], [180, 180], [-90, 270], [90, 0]] as const) it(`Text um ${deg} Grad, /Rotate ${rotate}: die Suche trifft genau das Wort`, async () => {
    const r = deg * Math.PI / 180, m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)], line = (s: string, k: number) => `BT /F1 12 Tf ${[...m, 200 - m[0] * 80 - m[2] * k * 14, 200 - m[1] * 80 - m[3] * k * 14].map(x => x.toFixed(5)).join(' ')} Tm (${s}) Tj ET\n`
    const f = await open(line('Zeile darueber hier', 0) + line('Konto Geheimwort bleibt', 1) + line('Zeile darunter dort', 2), rotate)
    const [hit] = findInItems(f.items, 'geheimwort'), d = await PDFDocument.load(f.bytes), g = pageGlyphs(d, d.getPages()[0])
    const got = hitRuns(f.items, hit).map(x => runRects(g, x))
    assert.ok(got.every(x => x.sure))
    const out = await redactPdf(f.bytes, [{ page: 0, rects: got.flatMap(x => x.rects) }])
    assert.equal(await glyphText(out.bytes), 'Zeile darueber hierKonto  bleibtZeile darunter dort')
    assert.deepEqual(out.report.asImage, []); assert.equal(out.report.glyphs, 10)
  })
  it('schräger Text: Flächen folgen der Zeile, statt die halbe Seite zu bedecken', async () => {
    const line = (s: string, y: number) => `BT /F1 12 Tf 0.86603 0.5 -0.5 0.86603 100 ${y} Tm (${s}) Tj ET\n`, f = await open(line('Oben', 260) + line('Entwurf Geheimwort', 200) + line('Unten', 140))
    const g = await PDFDocument.load(f.bytes).then(d => pageGlyphs(d, d.getPages()[0])), rects = hitRuns(f.items, findInItems(f.items, 'Geheimwort')[0]).flatMap(x => runRects(g, x).rects)
    const left = await glyphText((await redactPdf(f.bytes, [{ page: 0, rects }])).bytes)
    assert.equal(left, 'ObenEntwurf Unten')
  })
})
describe('Suche für das Schwärzen', () => {
  const line = (str: string, y = 100, eol = false): TextItem => ({ str, x: 10, y, w: str.length * 6, h: 10, eol }), hits = (items: TextItem[], q: string) => findInItems(items, q).map(h => h.text)
  it('Zeichen, deren Kleinschreibung länger ist, verschieben die Fundstelle nicht', () => {
    assert.deepEqual(hits([line('İİİİ İstanbul Meier Doğum')], 'meier'), ['Meier'])
    assert.deepEqual(hits([line('İİİİ İstanbul Meier')], 'istanbul'), ['İstanbul'])
    assert.deepEqual(hitRuns([line('İİ Meier 1980')], findInItems([line('İİ Meier 1980')], 'Meier')[0]).map(r => [r.a, r.b]), [[3, 8]])
    assert.deepEqual(hits([line('ΟΔΥΣΣΕΥΣ')], 'οδυσσευς'), ['ΟΔΥΣΣΕΥΣ'])
  })
  it('findet zusammengesetzte Zeichen in beiden Schreibweisen, aber nicht den halben Umlaut', () => {
    assert.deepEqual(hits([line('Frau Mu\u0308llermann')], 'Müllermann'), ['Mu\u0308llermann']); assert.deepEqual(hits([line('Müllermann')], 'mu\u0308ller'), ['Müller'])
    assert.deepEqual(hits([line('Müll')], 'Mu'), [])
  })
  it('findet gesperrt geschriebene und am Zeilenende getrennte Wörter', () => {
    assert.deepEqual(hits([line('Code Z e b r a f i n k 4 7 1 1 gilt')], 'Zebrafink4711'), ['Z e b r a f i n k 4 7 1 1'])
    const two = [line('Der Code Zebra-', 100, true), line('fink4711 gilt', 86)]
    assert.deepEqual(hits(two, 'Zebrafink4711'), ['Zebra- fink4711']); assert.deepEqual(hitRuns(two, findInItems(two, 'Zebrafink4711')[0]).map(x => x.it.str.slice(x.a, x.b)), ['Zebra-', 'fink4711'])
    assert.deepEqual(hits([line('Nord-', 100, true), line('See', 86)], 'Nord-See'), ['Nord- See'])
    assert.deepEqual(hits([line('an der Tür, Zebra- und')], 'ander'), []); assert.deepEqual(hits([line('Max Meier, Max Meier')], 'max meier').length, 2)
  })
})
describe('Lage weicht zwischen pdf.js und der Seite ab', () => {
  const uni = (n: string) => `1 begincodespacerange <0000> <ffff> endcodespacerange 1 beginbfrange <0020> <007e> <0020> endbfrange` + n
  async function type0(enc: string, content: string) {
    const doc = await PDFDocument.create({ updateMetadata: false }), c = doc.context, p = doc.addPage([600, 700])
    const F1 = { Type: 'Font', Subtype: 'Type0', BaseFont: 'X', Encoding: enc, ToUnicode: c.register(c.flateStream(uni(''))), DescendantFonts: [{ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'X', CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, DW: 500, FontDescriptor: { Type: 'FontDescriptor', FontName: 'X', Flags: 4, Ascent: 800, Descent: -200 } }] }
    p.node.set(PDFName.of('Resources'), c.obj({ Font: { F1 } } as never)); p.node.set(PDFName.of('Contents'), c.register(c.flateStream(content)))
    const bytes = await doc.save(), d = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise, t = await (await d.getPage(1)).getTextContent()
    await d.destroy()
    return { items: textItems(t.items, t.styles), glyphs: pageGlyphs(doc, p) }
  }
  const hex = (s: string) => '<' + [...s].map(c => '00' + c.charCodeAt(0).toString(16)).join('') + '>'
  it('Zwei-Byte-Schrift mit Wortabstand: genau das Wort', async () => {
    const f = await type0('Identity-H', `BT /F1 10 Tf 9 Tw 20 300 Td ${hex('In diesem Schreiben geht es um Geheimwort und mehr')} Tj ET`), [h] = findInItems(f.items, 'Geheimwort')
    const got = hitRuns(f.items, h).map(r => runRects(f.glyphs, r))
    assert.ok(got.every(g => g.sure))
    // 31 Zeichen zu je 5 pt davor: Der Wortabstand gilt nur für Ein-Byte-Zeichen
    const r = got.flatMap(g => g.rects); assert.ok(Math.abs(Math.min(...r.map(q => q.x)) - 175) < 0.1 && Math.abs(Math.max(...r.map(q => q.x + q.w)) - 225) < 0.1, JSON.stringify(r))
  })
  it('senkrechter Satz: ein ganzes Geviert je Zeichen, nicht dessen Breite', async () => {
    const f = await type0('Identity-V', `BT /F1 10 Tf 100 600 Td ${hex('Code Geheimwort gilt')} Tj ET`), [h] = findInItems(f.items, 'Geheimwort')
    const got = hitRuns(f.items, h).map(r => runRects(f.glyphs, r)), r = got.flatMap(g => g.rects)
    assert.ok(got.every(g => g.sure)); assert.ok(Math.abs(Math.max(...r.map(q => q.y + q.h)) - 549.2) < 0.2 && Math.min(...r.map(q => q.y)) < 450.1, JSON.stringify(r))
  })
  it('steht das Wort mehrmals in der Zeile und ist die Stelle nicht eindeutig, werden alle markiert und gemeldet', () => {
    const g = [...'ab Max cd Max'].map((uni, i) => ({ x: i * 5, y: 98, w: 5, h: 10, uni, space: uni === ' ' })), m = runRects(g, { it: { str: 'Max', x: 90, y: 100, w: 15, h: 10 }, a: 0, b: 3 })
    assert.deepEqual([m.sure, m.rects.map(r => r.x)], [false, [15, 50]])
  })
})
describe('Schräger und geneigter Text: Nachbarn bleiben', () => {
  for (const [name, m, gap] of [['30 Grad', [0.86603, 0.5, -0.5, 0.86603], 14], ['200 Grad', [-0.93969, -0.34202, 0.34202, -0.93969], 14], ['20 Grad, dichte Zeilen', [0.93969, 0.34202, -0.34202, 0.93969], 12.5], ['geneigt', [1, 0, 0.333, 1], 14]] as const) it(name, async () => {
    const rows = ['Zeile direkt darueber bleibt', 'Frau Geheimwort, gilt ab heute', 'Zeile direkt darunter bleibt']
    const f = await open(`BT /F1 12 Tf ${m.join(' ')} 200 200 Tm ${rows.map((t, i) => `${i ? `0 ${-gap} Td ` : ''}(${t}) Tj`).join(' ')} ET`)
    const g = await PDFDocument.load(f.bytes).then(d => pageGlyphs(d, d.getPages()[0])), rects = hitRuns(f.items, findInItems(f.items, 'Geheimwort')[0]).flatMap(x => runRects(g, x).rects)
    const out = await redactPdf(f.bytes, [{ page: 0, rects }])
    assert.equal(await glyphText(out.bytes), rows.join('').replace('Geheimwort', '')); assert.deepEqual(out.report.asImage, [])
  })
})
describe('Textstücke mit Schreibrichtung', () => {
  it('Wörter gedrehter Zeilen bleiben zusammen, Zeilen getrennt', () => {
    const up = { x: 100, w: 30, h: 10, ang: 90 }
    assert.equal(pageText([{ ...up, str: 'Muster', y: 50 }, { ...up, str: 'mann', y: 80 }, { ...up, str: 'Ort', x: 114, y: 50 }]).text, 'Mustermann Ort')
    const [h] = findInItems([{ ...up, str: 'Muster', y: 50 }, { ...up, str: 'mann', y: 80 }], 'mann')
    // Der Kasten läuft nach oben: schmal in x, die Oberseite der Buchstaben zeigt nach links
    assert.deepEqual(h.rects.map(r => [r.x, r.y, r.w, r.h].map(Math.round)), [[90, 80, 12, 30]])
  })
  it('gespiegelter und senkrechter Satz', () => {
    const flip = textItem({ str: 'ab', transform: [10, 0, 0, -10, 50, 60], width: 12, height: 10 })!
    assert.equal(flip.flip, true); assert.deepEqual(findInItems([flip], 'ab')[0].rects, [{ x: 50, y: 50, w: 12, h: 12 }])
    // Senkrecht gesetzt läuft der Text vom Bezugspunkt nach unten
    const [r] = findInItems([textItem({ str: '日本', transform: [10, 0, 0, 10, 100, 300], width: 10, height: 20 }, true)!], '日本')[0].rects
    assert.ok(r.y < 281 && r.y + r.h > 299 && r.x <= 95.1 && r.x + r.w >= 104.9, JSON.stringify(r))
  })
})
// [/feature:pdfprotect]
