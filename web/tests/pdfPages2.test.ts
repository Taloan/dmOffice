// [feature:pdfpages2]
// PDF-Editor Dokumentaufbau: Seiten einfügen/duplizieren/ersetzen, Aufteilen, Zusammenführen, Zuschneiden, Seitengröße, Wasserzeichen, Hintergrund, Kopf-/Fußzeilen
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, type PDFPage, StandardFonts, degrees } from 'pdf-lib'
import { initialPages, parseRange } from '../src/pdf/model.ts'
import {
  addBackground, addHeaderFooter, addWatermark, blankPdf, croppedBox, cropPages, displayMatrix, duplicateRefs, EMPTY_TRIO, fillTemplate, insertRefs, mergePdfs, mm, pagesLabel, PAPER,
  replaceRefs, resizePages, safeName, splitByMarks, splitEvery, splitPdf, splitRanges, transform, uncropPages, unsupportedChars,
} from '../src/pdf/pages2.ts'
import { applyEdits, type Edits } from '../src/pdf/write.ts'

async function sample(n = 3, w = 595, h = 842) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < n; i++) doc.addPage([w, h]).drawText('Seite ' + (i + 1), { x: 50, y: 700, size: 20, font })
  return doc.save()
}
const empty = (pages: Edits['pages'], over: Partial<Edits> = {}): Edits => ({ others: [], pages, annots: [], removed: [], forms: {}, ...over })
/** Inhalt einer Seite als Text (alle Inhaltsströme) */
const content = (p: PDFPage) => {
  const c = p.node.Contents()
  const list = c instanceof PDFArray ? c.asArray().map((_, i) => c.lookup(i)) : c ? [c] : []
  return list.map(s => Buffer.from(decodePDFRawStream(s as PDFRawStream).decode()).toString('latin1')).join('\n')
}
/** Zeichenketten der Anzeigebefehle (<hex> Tj, (text) Tj) */
const shown = (p: PDFPage) => [...content(p).matchAll(/<([0-9a-f]+)>\s*Tj/gi)].map(m => Buffer.from(m[1], 'hex').toString('latin1'))
const load = (b: Uint8Array) => PDFDocument.load(b)
const box = (p: PDFPage) => { const b = p.getCropBox(); return [b.x, b.y, b.width, b.height].map(x => Math.round(x * 100) / 100) }
const near = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`)

describe('Seitenliste: einfügen, duplizieren, ersetzen', () => {
  it('insertRefs setzt Seiten eines weiteren Dokuments an die gewünschte Stelle', () => {
    const l = initialPages(3), r = insertRefs(l, 1, [2, 0], 1)
    assert.deepEqual(r.map(p => [p.doc, p.page]), [[0, 0], [1, 2], [1, 0], [0, 1], [0, 2]])
    assert.equal(insertRefs(l, 1, [0], 99).at(-1)!.doc, 1)
    assert.equal(insertRefs(l, 1, [0], -4)[0].doc, 1)
  })
  it('duplicateRefs fügt hinter jeder gewählten Seite eine Kopie mit neuer Kennung ein', () => {
    const l = initialPages(3), r = duplicateRefs(l, new Set([l[1].id, l[2].id]))
    assert.deepEqual(r.list.map(p => p.page), [0, 1, 1, 2, 2])
    assert.equal(new Set(r.list.map(p => p.id)).size, 5)
    assert.equal(r.list[2].id, r.copies.get(l[1].id))
  })
  it('replaceRefs ersetzt die gewählten Seiten durch die neuen an der Stelle der ersten', () => {
    const l = initialPages(5), r = replaceRefs(l, [1, 3], 2, [0, 1, 2])
    assert.deepEqual(r.map(p => [p.doc, p.page]), [[0, 0], [2, 0], [2, 1], [2, 2], [0, 2], [0, 4]])
    assert.equal(replaceRefs(l, [], 2, [0]), l)
  })
})

describe('Schreiben: Duplikate, eingefügte und leere Seiten', () => {
  it('eine duplizierte Seite wird eine eigene Seite im Ergebnis, Anmerkungen gehören je zu ihrer Seite', async () => {
    const l = initialPages(3), d = duplicateRefs(l, new Set([l[1].id]))
    const annots = [{ id: 'a1', page: d.copies.get(l[1].id)!, kind: 'note', x: 100, y: 500, text: 'nur Kopie', color: '#ffeb3b' }] as unknown as Edits['annots']
    const out = await load(await applyEdits(await sample(3), empty(d.list, { annots })))
    assert.equal(out.getPageCount(), 4)
    assert.deepEqual(out.getPages().map(p => shown(p)[0]), ['Seite 1', 'Seite 2', 'Seite 2', 'Seite 3'])
    assert.equal(new Set(out.getPages().map(p => p.ref.toString())).size, 4)
    assert.equal(out.getPage(1).node.Annots()?.size() ?? 0, 0)
    assert.equal(out.getPage(2).node.Annots()?.size(), 1)
  })
  it('Seiten aus einer anderen Datei und eine leere Seite mit der Größe der Nachbarseite', async () => {
    const other = await sample(2, 300, 400), blank = await blankPdf(595, 842)
    const base = initialPages(2)
    let pages = insertRefs(base, 1, [1], 1)
    pages = insertRefs(pages, 2, [0], 3)
    const out = await load(await applyEdits(await sample(2), empty(pages, { others: [other, blank] })))
    assert.equal(out.getPageCount(), 4)
    assert.deepEqual(out.getPages().map(p => p.getSize().width), [595, 300, 595, 595])
    assert.equal(shown(out.getPage(1))[0], 'Seite 2')
    assert.equal(shown(out.getPage(3)).length, 0)
  })
  it('Ersetzen nimmt die alten Seiten heraus', async () => {
    const other = await sample(1, 300, 400), base = initialPages(3)
    const out = await load(await applyEdits(await sample(3), empty(replaceRefs(base, [1], 1, [0]), { others: [other] })))
    assert.deepEqual(out.getPages().map(p => p.getSize().width), [595, 300, 595])
    assert.deepEqual(out.getPages().map(p => shown(p)[0]), ['Seite 1', 'Seite 1', 'Seite 3'])
  })
})

describe('Aufteilen und Zusammenführen', () => {
  it('alle n Seiten', () => {
    assert.deepEqual(splitEvery(7, 3).map(p => p.pages.length), [3, 3, 1])
    assert.deepEqual(splitEvery(2, 5).map(p => p.pages), [[0, 1]])
    assert.deepEqual(splitEvery(3, 0).map(p => p.pages.length), [1, 1, 1])
  })
  it('nach Seitenbereichen; ungültig ergibt null', () => {
    assert.deepEqual(splitRanges('1-2; 4, 6', 6, parseRange)!.map(p => p.pages), [[0, 1], [3, 5]])
    assert.equal(splitRanges('1-2; 9', 6, parseRange), null)
    assert.equal(splitRanges('  ', 6, parseRange), null)
  })
  it('je Lesezeichen der obersten Ebene, Seiten davor bilden einen ersten Teil', () => {
    const p = splitByMarks([{ title: 'B', page: 4 }, { title: 'A', page: 2 }, { title: 'A2', page: 2 }], 7)
    assert.deepEqual(p.map(x => [x.title, x.pages.length]), [[undefined, 2], ['A', 2], ['B', 3]])
    assert.equal(splitByMarks([], 3)[0].pages.length, 3)
    assert.equal(splitByMarks([{ title: 'X', page: 0 }], 3).length, 1)
  })
  it('Dateinamen und Seitenangaben', () => {
    assert.equal(safeName('Kapitel 1: "Anfang"/Ende?'), 'Kapitel 1 Anfang Ende')
    assert.equal(pagesLabel([0, 1, 2, 4, 6, 7]), '1-3, 5, 7-8')
  })
  it('splitPdf schreibt je Teil eine PDF mit den richtigen Seiten; mergePdfs fügt in Reihenfolge zusammen', async () => {
    const src = await sample(5), parts = await splitPdf(src, splitEvery(5, 2))
    assert.equal(parts.length, 3)
    const docs = await Promise.all(parts.map(load))
    assert.deepEqual(docs.map(d => d.getPageCount()), [2, 2, 1])
    assert.equal(shown(docs[2].getPage(0))[0], 'Seite 5')
    const merged = await load(await mergePdfs([parts[2], parts[0], await sample(1, 200, 300)]))
    assert.deepEqual(merged.getPages().map(p => shown(p)[0]), ['Seite 5', 'Seite 1', 'Seite 2', 'Seite 1'])
    assert.equal(merged.getPage(3).getSize().width, 200)
  })
})

describe('Zuschneiden', () => {
  it('croppedBox beachtet die Drehung der Seite', () => {
    const b = { x: 0, y: 0, w: 600, h: 800 }, m = { top: 10, right: 20, bottom: 30, left: 40 }
    assert.deepEqual(croppedBox(b, 0, m), { x: 40, y: 30, w: 540, h: 760 })
    // 90° im Uhrzeigersinn: oben der Seite liegt links im Rahmen
    assert.deepEqual(croppedBox(b, 90, m), { x: 10, y: 40, w: 560, h: 740 })
    assert.deepEqual(croppedBox(b, 180, m), { x: 20, y: 10, w: 540, h: 760 })
    assert.deepEqual(croppedBox(b, 270, m), { x: 30, y: 20, w: 560, h: 740 })
    assert.equal(croppedBox(b, 0, { top: 400, right: 0, bottom: 400, left: 0 }), null)
  })
  it('cropPages setzt die CropBox nur der gewählten Seiten; uncropPages hebt sie auf; zu großer Rand wirft', async () => {
    const out = await load(await transform(await sample(3), d => cropPages(d, [0, 2], { top: mm(10), right: 0, bottom: mm(20), left: mm(5) })))
    near(out.getPage(0).getCropBox().height, 842 - mm(30)); near(out.getPage(0).getCropBox().x, mm(5)); near(out.getPage(0).getCropBox().y, mm(20))
    assert.deepEqual(box(out.getPage(1)), [0, 0, 595, 842])
    assert.equal(out.getPage(2).node.has(PDFName.of('CropBox')), true)
    assert.deepEqual(box(out.getPage(0)).length, 4)
    assert.equal(out.getPage(0).getMediaBox().height, 842)
    const back = await load(await transform(await out.save(), d => uncropPages(d, [0, 2])))
    assert.deepEqual(box(back.getPage(0)), [0, 0, 595, 842])
    await assert.rejects(transform(await sample(1), d => cropPages(d, [0], { top: 500, right: 0, bottom: 500, left: 0 })), /margin/)
  })
  it('Zuschneiden einer gedrehten Seite wirkt auf die angezeigte Seite', async () => {
    const out = await load(await transform(await sample(1), d => { d.getPage(0).setRotation(degrees(90)); cropPages(d, [0], { top: 100, right: 0, bottom: 0, left: 0 }) }))
    // angezeigt oben = links der Seite ohne Drehung
    const b = out.getPage(0).getCropBox()
    near(b.x, 100); near(b.width, 495); near(b.height, 842)
  })
})

describe('Seitengröße', () => {
  const A5 = PAPER.find(p => p.id === 'A5')!
  it('Inhalt einpassen: Seite wird A5, Inhalt und Anmerkungen werden maßstäblich verschoben', async () => {
    const src = await PDFDocument.load(await sample(1))
    const pg = src.getPage(0), ann = src.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [100, 600, 200, 650] })
    pg.node.set(PDFName.of('Annots'), src.context.obj([src.context.register(ann)]))
    const out = await load(await transform(await src.save(), d => resizePages(d, [0], { w: A5.w, h: A5.h, fit: 'scale', keepOrientation: true })))
    const p = out.getPage(0), s = A5.w / 595
    near(p.getSize().width, A5.w); near(p.getSize().height, A5.h)
    assert.match(content(p), new RegExp(`${(Math.round(s * 1000) / 1000).toString().replace('.', '\\.')}`))
    const r = (p.node.Annots()!.lookup(0, PDFDict).lookup(PDFName.of('Rect'), PDFArray)).asArray().map(x => (x as PDFNumber).asNumber())
    near(r[0], 100 * s, 0.1); near(r[2], 200 * s, 0.1)
    assert.match(content(p), /re W n/)
    assert.deepEqual(shown(p), ['Seite 1'])
  })
  it('Inhalt zentrieren: Maßstab 1, Inhalt in der Mitte der neuen Seite', async () => {
    const out = await load(await transform(await sample(1), d => resizePages(d, [0], { w: 700, h: 900, fit: 'center', keepOrientation: true })))
    assert.deepEqual([out.getPage(0).getSize().width, out.getPage(0).getSize().height], [700, 900])
    assert.match(content(out.getPage(0)), /1 0 0 1 52\.5 29 cm/)
  })
  it('Ausrichtung beibehalten: Querformat bleibt Querformat', async () => {
    const out = await load(await transform(await sample(1, 842, 595), d => resizePages(d, [0], { w: A5.w, h: A5.h, fit: 'scale', keepOrientation: true })))
    near(out.getPage(0).getSize().width, A5.h); near(out.getPage(0).getSize().height, A5.w)
    const free = await load(await transform(await sample(1, 842, 595), d => resizePages(d, [0], { w: A5.w, h: A5.h, fit: 'scale', keepOrientation: false })))
    near(free.getPage(0).getSize().width, A5.w)
  })
})

describe('Wasserzeichen und Hintergrund', () => {
  const wm = { text: 'ENTWURF', size: 60, angle: 45, opacity: 25, color: '#808080', layer: 'front' as const, font: 'Helvetica' as const }
  it('Wasserzeichen vor dem Inhalt: Text, Deckkraft und Drehung stehen im Seiteninhalt', async () => {
    const out = await load(await transform(await sample(2), d => addWatermark(d, [1], wm)))
    assert.deepEqual(shown(out.getPage(1)), ['Seite 2', 'ENTWURF'])
    assert.deepEqual(shown(out.getPage(0)), ['Seite 1'])
    assert.match(content(out.getPage(1)), /0\.707 0\.707 -0\.707 0\.707 297\.5 421 cm/)
    const gs = out.getPage(1).node.Resources()!.lookup(PDFName.of('ExtGState'), PDFDict)
    const first = gs.lookup(gs.keys()[0], PDFDict)
    near((first.get(PDFName.of('ca')) as PDFNumber).asNumber(), 0.25)
  })
  it('Wasserzeichen hinter dem Inhalt steht vor dem Seitentext im Strom', async () => {
    const out = await load(await transform(await sample(1), d => addWatermark(d, [0], { ...wm, layer: 'back' })))
    assert.deepEqual(shown(out.getPage(0)), ['ENTWURF', 'Seite 1'])
  })
  it('Wasserzeichen auf einer gedrehten Seite liegt in der angezeigten Mitte', async () => {
    const out = await load(await transform(await sample(1), d => { d.getPage(0).setRotation(degrees(90)); return addWatermark(d, [0], wm) }))
    assert.match(content(out.getPage(0)), /0 1 -1 0 595 0 cm/)
    assert.match(content(out.getPage(0)), /0\.707 0\.707 -0\.707 0\.707 421 297\.5 cm/)
  })
  it('nicht darstellbare Zeichen werden erkannt und ersetzt', async () => {
    assert.deepEqual(unsupportedChars('Äö € 漢'), ['漢'])
    const out = await load(await transform(await sample(1), d => addWatermark(d, [0], { ...wm, text: 'A漢B' })))
    assert.equal(shown(out.getPage(0))[1], 'A?B')
  })
  it('Hintergrund füllt die Seite hinter dem Inhalt', async () => {
    const out = await load(await transform(await sample(2), d => addBackground(d, [0], '#ff0000')))
    assert.match(content(out.getPage(0)), /^q\n1 0 0 rg 0 0 595 842 re f\nQ/)
    assert.doesNotMatch(content(out.getPage(1)), / re f/)
  })
})

describe('Kopf-/Fußzeilen und Seitenzahlen', () => {
  const base = { header: { ...EMPTY_TRIO }, footer: { left: '', center: 'Seite {page} von {pages}', right: '' }, size: 10, color: '#000000', font: 'Helvetica' as const, margin: mm(12), start: 1, date: '21.12.2026' }
  it('Platzhalter', () => {
    assert.equal(fillTemplate('{Seite}/{GESAMT} am {datum} ({page})', { page: 3, pages: 9, date: 'heute' }), '3/9 am heute (3)')
  })
  it('Seitenzahl mit Gesamt, nur auf dem gewählten Bereich, ab der Startnummer', async () => {
    const out = await load(await transform(await sample(4), d => addHeaderFooter(d, [1, 2, 3], { ...base, start: 7 })))
    assert.deepEqual(out.getPages().map(p => shown(p).slice(1)), [[], ['Seite 7 von 4'], ['Seite 8 von 4'], ['Seite 9 von 4']])
  })
  it('Kopf- und Fußzeile links, mittig, rechts mit Datum', async () => {
    const o = { ...base, header: { left: 'Firma', center: '', right: '{date}' }, footer: { left: '{page}', center: '', right: 'Ende' } }
    const out = await load(await transform(await sample(1), d => addHeaderFooter(d, [0], o)))
    assert.deepEqual(shown(out.getPage(0)), ['Seite 1', 'Firma', '21.12.2026', '1', 'Ende'])
    const c = content(out.getPage(0))
    // Fußzeile links beginnt am Seitenrand, rechts endet am rechten Rand
    assert.match(c, /34\.016 34\.016 Td/)
    const right = [...c.matchAll(/([\d.]+) ([\d.]+) Td <456e6465> Tj/gi)][0]
    assert.ok(Number(right[1]) > 595 - mm(12) - 40 && Number(right[1]) < 595 - mm(12))
  })
  it('ohne Text ändert sich nichts', async () => {
    const out = await load(await transform(await sample(1), d => addHeaderFooter(d, [0], { ...base, footer: { ...EMPTY_TRIO } })))
    assert.deepEqual(shown(out.getPage(0)), ['Seite 1'])
  })
  it('displayMatrix für alle Drehungen', async () => {
    const d = await PDFDocument.load(await sample(1)), p = d.getPage(0)
    const m = (r: number) => { p.setRotation(degrees(r)); return displayMatrix(p) }
    assert.deepEqual(m(0), [1, 0, 0, 1, 0, 0]); assert.deepEqual(m(90), [0, 1, -1, 0, 595, 0])
    assert.deepEqual(m(180), [-1, 0, 0, -1, 595, 842]); assert.deepEqual(m(270), [0, -1, 1, 0, 0, 842])
  })
})
// [/feature:pdfpages2]
