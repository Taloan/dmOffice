// [feature:pdfconvert]
// PDF-Editor: unsichtbare Textebene der Texterkennung, gelesen mit pdf.js und mit den eigenen Werkzeugen (Bereinigen, Schwärzen)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { cleanPdf, inspect } from '../src/pdf/clean.ts'
import { collect } from '../src/pdf/collect.ts'
import { glyphsOf, pageBytes, pageRes } from '../src/pdf/content.ts'
import type { OcrPage, OcrWord } from '../src/pdf/ocrTypes.ts'
import { displayMatrix, displaySize } from '../src/pdf/pages2.ts'
import { redactPdf } from '../src/pdf/redact.ts'
import { addTextLayer, applyOcr, blankFont, hasText, type LayerWord, pagesWithoutText, removeTextLayer, textState, wordsOnPage } from '../src/pdf/textLayer.ts'

const N = (s: string) => PDFName.of(s)
/** Was pdf.js liest: Zeilen mit Lage */
async function read(bytes: Uint8Array, page = 1) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 }), d = await task.promise, p = await d.getPage(page)
  const items = (await p.getTextContent()).items as { str: string; hasEOL: boolean; transform: number[]; width: number }[], ops = (await p.getOperatorList()).fnArray.length
  await task.destroy()
  return { items: items.filter(i => i.str.trim()), text: items.map(i => i.str + (i.hasEOL ? '\n' : '')).join(''), ops }
}
/** Rechtecke der Wörter nach glyphsOf, nur unsichtbarer Text */
function boxes(doc: PDFDocument, i = 0) {
  const out: { t: string; x: number; y: number; w: number; h: number }[] = [], p = doc.getPage(i)
  let cur: (typeof out)[0] | null = null
  for (const g of glyphsOf(pageBytes(p), pageRes(p))) {
    if (!g.hidden) continue
    if (g.space) { cur = null; continue }
    if (cur && (g.x < cur.x - 1 || g.y > cur.y + cur.h || g.y + g.h < cur.y)) cur = null // nächste Zeile
    if (!cur) out.push(cur = { t: '', x: g.x, y: g.y, w: 0, h: 0 })
    const x1 = Math.max(cur.x + cur.w, g.x + g.w), y1 = Math.max(cur.y + cur.h, g.y + g.h)
    cur.t += g.uni; cur.x = Math.min(cur.x, g.x); cur.y = Math.min(cur.y, g.y); cur.w = x1 - cur.x; cur.h = y1 - cur.y
  }
  return out
}
const near = (a: number, b: number, by: number, msg = '') => assert.ok(Math.abs(a - b) <= by, `${msg} ${a} statt ${b}`)
/** Zeile aus Wörtern: Kästen wie von der Texterkennung (Schriftgröße 10, Grundlinie y) */
const row = (line: number, y: number, ...ws: [t: string, x: number, w: number][]): LayerWord[] => ws.map(([t, x, w]) => {
  const up = /[A-ZÄÖÜ0-9bdfhkltßäöü€]/.test(t) ? 7.2 : 5, down = /[gjpqy,]/.test(t) ? 2 : 0
  return { t, x, y: y - down, w, h: up + down, line }
})
const save = async (doc: PDFDocument) => { await doc.flush(); collect(doc); return doc.save({ updateFieldAppearances: false }) }
const load = (b: Uint8Array) => PDFDocument.load(b, { updateMetadata: false })
const LINES = [...row(0, 700, ['Größe', 50, 40], ['über', 95, 22], ['10', 120, 11], ['€', 136, 6]), ...row(1, 680, ['„Straße“', 50, 44], ['–', 99, 6], ['ja,', 110, 14])]
const TEXT = /Größe über 10 €\s*\n„Straße“ – ja,/

test('Text wird Zeile für Zeile mit Leerzeichen gelesen, die Kästen passen', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 800])
  assert.deepEqual(addTextLayer(doc, p, LINES), { words: 7, lines: 2, skipped: 0, replaced: 0 })
  const bytes = await save(doc), r = await read(bytes)
  assert.match(r.text, TEXT); assert.equal(r.items.length, 2)
  near(r.items[0].transform[4], 50, 0.01); near(r.items[0].transform[5], 700, 0.1); near(r.items[0].transform[3], 10, 0.2); near(r.items[0].width, 92, 0.2)
  const got = boxes(await load(bytes))
  assert.equal(got.length, 7)
  LINES.forEach((w, i) => { assert.equal(got[i].t, w.t); near(got[i].x, w.x, 0.05, w.t); near(got[i].w, w.w, 0.05, w.t); assert.ok(got[i].y <= w.y + 0.3 && got[i].y + got[i].h >= w.y + w.h - 0.3, w.t) })
})
test('Alle Zeichen: Emoji, seltene Schriftzeichen, Ligaturen; die Größe der Datei bleibt klein', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage(), t = ['Ω漢字Ж', '😀😀𝒳', 'ﬁnden', 'e\u0301', '(a\\)', '\ud83d', '\u0001 \t']
  const rep = addTextLayer(doc, p, t.map((s, i) => ({ t: s, x: 50 + 60 * i, y: 500, w: 50, h: 10, line: 0 })))
  assert.deepEqual([rep.words, rep.skipped, rep.replaced], [6, 1, 1])
  const b = await save(doc)
  assert.ok(b.length < 6000, String(b.length))
  assert.match((await read(b)).text.replace(/\s+/g, ' '), /^Ω漢字Ж 😀😀𝒳 finden é \(a\\\) �$/)
  // Weitere Zeichen in einem zweiten Durchgang: dieselbe Schrift, die alten Zuordnungen bleiben
  const again = await load(b)
  addTextLayer(again, again.addPage(), [{ t: '🎉', x: 5, y: 5, w: 9, h: 9, line: 0 }])
  const c = await save(again)
  assert.match((await read(c)).text, /😀😀𝒳/); assert.equal((await read(c, 2)).text.trim(), '🎉')
  assert.equal((await load(c)).context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(N('Subtype')) === N('Type0')).length, 1)
})
for (const rot of [0, 90, 180, 270]) test(`Gedrehte Seite (${rot}°) mit verschobener CropBox: Bildkoordinaten landen richtig`, async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([700, 900])
  p.setCropBox(100, 50, 400, 600); p.setRotation(degrees(rot))
  const d = displaySize(p), k = 2, wd = (t: string, x: number, y: number, w: number, l: number): OcrWord => ({ t, x, y, w, h: 14.4, c: 90, b: 1, p: 1, l })
  const ocr: OcrPage = { width: d.w * k, height: d.h * k, words: [wd('Hallo', 100, 80, 60, 1), wd('Welt', 170, 80, 50, 1), wd('Ende', 100, 120, 48, 2)] }
  const { words } = wordsOnPage(p, ocr)
  addTextLayer(doc, p, words)
  const bytes = await save(doc), r = await read(bytes)
  assert.match(r.text, /^Hallo Welt\s*\nEnde/)
  // Lage auf der angezeigten Seite nachrechnen
  const m = displayMatrix(p), on = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]], [x, y] = on(50, d.h - 40 - 7.2)
  near(r.items[0].transform[4], x, 0.1); near(r.items[0].transform[5], y, 0.1)
  near(Math.atan2(r.items[0].transform[1], r.items[0].transform[0]) * 180 / Math.PI, rot > 180 ? rot - 360 : rot, 0.01 + (rot === 180 ? 360 : 0))
})
test('Schräge Zeile: die Grundlinie folgt den Wörtern, feste Winkel werden übernommen', async () => {
  const at = (k: number) => ['Eine', 'Zeile', 'die', 'schief', 'im', 'Blatt', 'steht'].map((t, i) => ({ t, x: 50 + 60 * i, y: 500 + 60 * i * k, w: 50, h: 14.4 + 50 * k, line: 0 }))
  for (const deg of [2, 20]) {
    const k = Math.tan(deg * Math.PI / 180)
    const words = at(k)
    for (const list of [...(deg < 5 ? [words] : []), words.map(w => ({ ...w, angle: deg }))]) {
      const doc = await PDFDocument.create(), p = doc.addPage()
      addTextLayer(doc, p, list)
      const r = await read(await save(doc)), t = r.items[0].transform
      assert.equal(r.text.trim().replace(/\s+/g, ' '), 'Eine Zeile die schief im Blatt steht')
      if (deg < 5) assert.ok(!r.text.trim().includes('\n')); else near(Math.atan2(t[1], t[0]) * 180 / Math.PI, deg, 0.15)
      near(t[5], 500, 2)
      const got = boxes(doc)
      assert.equal(got.length, 7)
      got.forEach((b, i) => { near(b.x + b.w / 2, list[i].x + 25, 2); near(b.y + b.h / 2, list[i].y + list[i].h / 2, 2) })
    }
  }
  // Streuung der Kästen einer geraden Zeile kippt sie nicht
  const doc = await PDFDocument.create(), p = doc.addPage()
  addTextLayer(doc, p, at(0).map((w, i) => ({ ...w, y: 500 + (i % 2) * 0.4, h: 14.4 })))
  assert.equal((await read(await save(doc))).items[0].transform[1], 0)
})
test('Ungeschlossene und überzählige q/Q, geerbte und geteilte Ressourcen: Lage bleibt, andere Seite unberührt', async () => {
  for (const content of ['q 2 0 0 2 30 30 cm', 'Q Q 0.5 0 0 0.5 9 9 cm BT /F1 9 Tf (Alt) Tj ET', 'BT 3 Tr 50 Tz 7 Ts']) {
    const doc = await PDFDocument.create(), f = await doc.embedFont(StandardFonts.Helvetica), a = doc.addPage([400, 800]), b = doc.addPage([400, 800]), ctx = doc.context
    const stream = ctx.register(ctx.stream(content)), list = ctx.register(ctx.obj([stream]))
    for (const p of [a, b]) { p.node.delete(N('Resources')); p.node.set(N('Contents'), list) }
    const res = ctx.obj({ Font: { F1: f.ref } }) as PDFDict
    doc.catalog.Pages().set(N('Resources'), res)
    addTextLayer(doc, a, LINES)
    const bytes = await save(doc), r = await read(bytes)
    assert.match(r.text, TEXT); near(r.items[0].transform[4], 50, 0.01); near(r.items[0].transform[5], 700, 0.1)
    assert.equal((await read(bytes, 2)).text.trim(), content.includes('Alt') ? 'Alt' : '')
    if (content.includes('Alt')) assert.match(r.text, /Alt/)
    assert.equal((res.lookup(N('Font')) as PDFDict).keys().length, 1); assert.equal((ctx.lookup(list) as PDFArray).size(), 1)
  }
})
test('Zweiter Durchgang ersetzt die Ebene, auch nach dem Zusammenfassen der Ströme; Entfernen stellt den Inhalt wieder her', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 800])
  p.drawText('Sichtbar', { x: 50, y: 100 })
  const plain = Buffer.from(pageBytes(p)).toString('latin1')
  addTextLayer(doc, p, LINES); addTextLayer(doc, p, LINES)
  assert.equal(boxes(doc).length, 7)
  const one = await load(await save(doc)), q = one.getPage(0)
  addTextLayer(one, q, LINES.slice(0, 4))
  assert.equal(boxes(one).length, 4)
  // wie nach dem Speichern durch ein anderes Programm: ein Strom ohne unsere Kennung
  q.node.set(N('Contents'), one.context.register(one.context.flateStream(pageBytes(q))))
  addTextLayer(one, q, LINES)
  assert.equal(boxes(one).length, 7); assert.match((await read(await save(one))).text, /Sichtbar/)
  assert.equal(removeTextLayer(one, q), true); assert.equal(removeTextLayer(one, q), false)
  assert.equal(Buffer.from(pageBytes(q)).toString('latin1').trim(), plain.trim())
  assert.ok(!Buffer.from(await save(one)).includes('dmOfficeOCR'))
})
test('Bereinigen erkennt und entfernt die Ebene', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 800])
  p.drawText('Sichtbar', { x: 50, y: 100 }); addTextLayer(doc, p, LINES)
  const b = await save(doc)
  assert.ok((await inspect(b)).invisible > 0)
  const c = await cleanPdf(b, ['invisible'])
  assert.deepEqual(c.skipped, []); assert.equal((await read(c.bytes)).text.trim(), 'Sichtbar'); assert.equal((await inspect(c.bytes)).invisible, 0)
  assert.ok(!Buffer.from(c.bytes).includes('dmOfficeOCR'))
})
test('Schwärzen nimmt die Wörter der Ebene aus der Datei; danach lässt sich die Ebene erneuern', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 800])
  addTextLayer(doc, p, [...LINES, { t: '😀', x: 200, y: 700, w: 10, h: 8, line: 7 }])
  const r = await redactPdf(await save(doc), [{ page: 0, rects: [{ x: 94, y: 697, w: 24, h: 12 }] }]), t = (await read(r.bytes)).text
  assert.deepEqual(r.report.asImage, []); assert.equal(r.report.glyphs, 6) // „über“ und die Leerzeichen daneben
  assert.ok(!t.includes('über')); for (const w of ['Größe', '10', '„Straße“', '😀']) assert.ok(t.includes(w), w)
  const next = await load(r.bytes)
  assert.equal(textState(next, next.getPage(0)), 'text')
  addTextLayer(next, next.getPage(0), row(0, 700, ['Xylophon', 50, 60], ['😀🎉', 120, 20]))
  assert.equal((await read(await save(next))).text.trim(), 'Xylophon 😀🎉')
})
test('Seiten ohne Text finden: leer, nur Vektoren, Scan mit Stempel, Text ohne Breiten, unlesbar', async () => {
  const doc = await PDFDocument.create(), png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAAD0lEQVR4nGP4//8/AwgAABP5Bfvwsq2nAAAAAElFTkSuQmCC'
  const img = await doc.embedPng(png), ps = Array.from({ length: 7 }, () => doc.addPage([400, 800]))
  ps[1].drawRectangle({ x: 1, y: 1, width: 50, height: 50 }); ps[2].drawImage(img, { x: 0, y: 0, width: 400, height: 800 })
  for (const i of [3, 4]) ps[i].drawText('Eingang 3', { x: 20, y: 780 })
  for (const y of [0, 400]) ps[3].drawImage(img, { x: 0, y, width: 400, height: 400 }) // Scan in zwei Streifen
  ps[5].node.set(N('Contents'), doc.context.register(doc.context.stream('BT /X 9 Tf (Wort) Tj ET')))
  ps[5].node.set(N('Resources'), doc.context.obj({ Font: { X: { Type: 'Font', Subtype: 'TrueType', BaseFont: 'Fremd' } } }))
  ps[6].node.set(N('Contents'), doc.context.register(doc.context.stream('BT ((')))
  const b = await save(doc), seen: number[] = []
  assert.deepEqual(await pagesWithoutText(b, { onPage: n => seen.push(n) }), { pages: [0, 1, 2], little: [3], unreadable: [6], total: 7 })
  assert.equal(seen.length, 7); assert.equal(hasText(doc, ps[4]), true); assert.equal(hasText(doc, ps[2]), false)
  const stop = new AbortController(); stop.abort()
  await assert.rejects(pagesWithoutText(b, { signal: stop.signal }), { name: 'AbortError' })
  const w: OcrWord = { x: 10, y: 10, w: 50, h: 10, c: 95, b: 1, p: 1, l: 1, t: 'Neu' }
  const res = await applyOcr(b, [0, 6].map(page => ({ page, minConf: 50, ocr: { width: 400, height: 800, words: [w, { ...w, c: 20, t: 'Rauschen' }] } })))
  assert.deepEqual(res.report, { pages: 2, words: 2, lines: 2, skipped: 0, replaced: 0, low: 2, failed: [] })
  assert.equal((await load(res.bytes)).getPageCount(), 7); assert.equal((await read(res.bytes)).text, 'Neu')
  assert.deepEqual((await pagesWithoutText(res.bytes)).pages, [1, 2])
  await assert.rejects(applyOcr(b, [{ page: 0, ocr: { width: 1, height: 1, words: [] } }], { signal: stop.signal }), { name: 'AbortError' })
})
test('Schriftdatei: Tabellen sortiert, Prüfsummen richtig', () => {
  const f = blankFont(), v = new DataView(f.buffer), n = v.getUint16(4), sum = (a: number, len: number) => { let s = 0; for (let i = a; i < a + len; i += 4) s = (s + v.getUint32(i)) >>> 0; return s }
  assert.equal(f.length % 4, 0); assert.equal(sum(0, f.length), 0xb1b0afba)
  let last = ''
  for (let i = 0; i < n; i++) {
    const at = 12 + 16 * i, tag = String.fromCharCode(...f.subarray(at, at + 4)), len = v.getUint32(at + 12)
    assert.ok(tag > last && v.getUint32(at + 8) + len <= f.length); last = tag
    if (tag !== 'head') assert.equal(sum(v.getUint32(at + 8), len + 3 & ~3), v.getUint32(at + 4), tag)
    assert.equal(len, ({ 'OS/2': 96, head: 54, hhea: 36, maxp: 32, post: 32, hmtx: 8, loca: 6, cmap: 44, glyf: 48 } as Record<string, number>)[tag] ?? len, tag)
  }
  // pdfium (Chrome, Android) nimmt die Lage der Zeichen aus dem Umriss: Ohne Ausdehnung fände es auf gedrehten Seiten keinen Text
  const at = (tag: string) => { for (let i = 0; i < n; i++) if (String.fromCharCode(...f.subarray(12 + 16 * i, 16 + 16 * i)) === tag) return v.getUint32(12 + 16 * i + 8); return -1 }
  const glyph = at('glyf') + 2 * v.getUint16(at('loca') + 2), size = [2, 4, 6, 8].map(o => v.getInt16(glyph + o))
  assert.ok(size[2] > size[0] && size[3] > size[1], size.join()); assert.deepEqual([36, 38, 40, 42].map(o => v.getInt16(at('head') + o)), size)
})
// [/feature:pdfconvert]
