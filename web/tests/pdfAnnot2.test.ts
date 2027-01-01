// [feature:pdfannot2]
// PDF-Editor: Formen, Stempel, Bild/Unterschrift, Radiergummi, Einbetten
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, StandardFonts } from 'pdf-lib'
import { type Annot, initialPages } from '../src/pdf/model.ts'
import { decodeImage, eraseInk, erasePaths, growRect, placeRect, type ShapeAnnot, shapeBigEnough, shapeBounds } from '../src/pdf/shapes.ts'
import { applyEdits, type Edits } from '../src/pdf/write.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
async function sample(n = 2) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < n; i++) doc.addPage([595, 842]).drawText('Seite ' + (i + 1), { x: 50, y: 700, size: 20, font })
  return doc.save()
}
const empty = (pages: Edits['pages'], over: Partial<Edits> = {}): Edits => ({ others: [], pages, annots: [], removed: [], forms: {}, ...over })
const annotsOf = (doc: PDFDocument, i: number) => {
  const list = doc.getPage(i).node.Annots()
  return list ? Array.from({ length: list.size() }, (_, k) => list.lookup(k, PDFDict)) : []
}
const sub = (d: PDFDict) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText()
const nums = (d: PDFDict, k: string) => (d.lookup(PDFName.of(k), PDFArray)).asArray().map(x => (x as PDFNumber).asNumber())
const hasAp = (d: PDFDict) => !!d.lookupMaybe(PDFName.of('AP'), PDFDict)?.get(PDFName.of('N'))
const shape = (page: string, shape: ShapeAnnot['shape'], pts: number[], over: Partial<ShapeAnnot> = {}): Annot => ({ id: 's' + Math.random(), page, color: '#d32f2f', kind: 'shape', shape, pts, width: 2, ...over } as Annot)
const apText = (d: PDFDict) => {
  const s = d.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N')) as PDFRawStream
  return Buffer.from((s as unknown as { contents: Uint8Array }).contents).toString('latin1')
}
const imagesOnPage = (doc: PDFDocument, i: number) => {
  const xo = doc.getPage(i).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
  return xo ? xo.keys().filter(k => (xo.lookup(k) as PDFRawStream).dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) : []
}

describe('PDF-Editor: Formen', () => {
  it('Linie, Pfeil, Rechteck, Ellipse und Vieleck werden echte Anmerkungen mit Darstellung', async () => {
    const p = initialPages(2)
    const annots = [
      shape(p[0].id, 'line', [50, 50, 200, 120]),
      shape(p[0].id, 'arrow', [50, 300, 250, 300], { width: 3 }),
      shape(p[0].id, 'rect', [100, 400, 220, 460], { fill: '#ffeb3b' }),
      shape(p[0].id, 'ellipse', [300, 400, 420, 460]),
      shape(p[1].id, 'polygon', [100, 100, 200, 100, 150, 180], { fill: '#1e60b4' }),
    ]
    const doc = await PDFDocument.load(await applyEdits(await sample(), empty(p, { annots, author: 'Erika Muster' })))
    const a0 = annotsOf(doc, 0), a1 = annotsOf(doc, 1)
    assert.deepEqual(a0.map(sub), ['Line', 'Line', 'Square', 'Circle'])
    assert.deepEqual(a1.map(sub), ['Polygon'])
    for (const d of [...a0, ...a1]) { assert.ok(hasAp(d), sub(d) + ' ohne Darstellung'); assert.ok(d.get(PDFName.of('Rect'))) }
    assert.deepEqual(nums(a0[0], 'L'), [50, 50, 200, 120])
    assert.equal(String(a0[0].lookup(PDFName.of('LE'), PDFArray).get(1)), '/None')
    assert.equal(String(a0[1].lookup(PDFName.of('LE'), PDFArray).get(1)), '/ClosedArrow')
    assert.equal(nums(a0[1], 'L').length, 4)
    assert.ok(!a0[0].has(PDFName.of('IC')))
    assert.deepEqual(nums(a0[2], 'IC').map(x => Math.round(x * 255)), [255, 235, 59])
    assert.equal(nums(a0[2], 'IC').length, 3)
    assert.deepEqual(nums(a1[0], 'Vertices'), [100, 100, 200, 100, 150, 180])
    assert.equal(a0[2].lookup(PDFName.of('BS'), PDFDict).lookup(PDFName.of('W'), PDFNumber).asNumber(), 2)
    assert.equal((a0[0].get(PDFName.of('T')) as unknown as { decodeText(): string }).decodeText(), 'Erika Muster')
  })
  it('zu kleine Formen werden nicht gezeichnet', () => {
    assert.equal(shapeBigEnough('line', [0, 0, 1, 1]), false)
    assert.equal(shapeBigEnough('rect', [0, 0, 20, 30]), true)
    assert.equal(shapeBigEnough('polygon', [0, 0, 10, 10]), false)
    assert.equal(shapeBigEnough('polygon', [0, 0, 10, 10, 0, 10]), true)
  })
  it('Rahmen enthält Linienbreite und Pfeilspitze', () => {
    const r = shapeBounds(shape('p', 'rect', [10, 20, 110, 70], { width: 4 }) as ShapeAnnot)
    assert.deepEqual([r.x, r.y, r.w, r.h], [8, 18, 104, 54])
    assert.ok(shapeBounds(shape('p', 'arrow', [0, 0, 100, 0], { width: 4 }) as ShapeAnnot).w > 104)
  })
})

describe('PDF-Editor: Stempel, Bild, Unterschrift', () => {
  it('Text-Stempel und Bild-Stempel sind Stamp-Anmerkungen', async () => {
    const p = initialPages(1)
    const annots: Annot[] = [
      { id: 'a', page: p[0].id, color: '#1b7f3a', kind: 'stamp', rect: { x: 50, y: 600, w: 160, h: 44 }, label: 'GENEHMIGT' },
      { id: 'b', page: p[0].id, color: '#000000', kind: 'stamp', rect: { x: 50, y: 500, w: 80, h: 80 }, label: 'Logo', image: PNG },
    ]
    const doc = await PDFDocument.load(await applyEdits(await sample(1), empty(p, { annots })))
    const l = annotsOf(doc, 0)
    assert.deepEqual(l.map(sub), ['Stamp', 'Stamp'])
    assert.ok(l.every(hasAp))
    assert.ok(apText(l[0]).toUpperCase().includes(Buffer.from('GENEHMIGT').toString('hex').toUpperCase()))
    assert.equal((l[0].get(PDFName.of('Contents')) as unknown as { decodeText(): string }).decodeText(), 'GENEHMIGT')
    const n = l[1].lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N')) as PDFRawStream
    assert.ok(n.dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('XObject'), PDFDict).keys().length === 1)
  })
  it('Unterschrift und Bild landen als Bild im Seiteninhalt, nicht als Anmerkung', async () => {
    const p = initialPages(2)
    const annots: Annot[] = [
      { id: 'a', page: p[0].id, color: '#000000', kind: 'image', role: 'sign', rect: { x: 100, y: 100, w: 120, h: 40 }, data: PNG },
      { id: 'b', page: p[0].id, color: '#000000', kind: 'image', role: 'image', rect: { x: 100, y: 300, w: 60, h: 60 }, data: PNG },
    ]
    const out = await applyEdits(await sample(), empty(p, { annots }))
    const doc = await PDFDocument.load(out)
    assert.equal(annotsOf(doc, 0).length, 0)
    assert.ok(imagesOnPage(doc, 0).length >= 1)
    assert.equal(imagesOnPage(doc, 1).length, 0)
  })
  it('ungültige Bilddaten werden übergangen, die Datei bleibt gültig', async () => {
    const p = initialPages(1)
    const annots: Annot[] = [{ id: 'a', page: p[0].id, color: '#000', kind: 'image', role: 'image', rect: { x: 1, y: 1, w: 10, h: 10 }, data: 'data:text/html;base64,AAAA' }]
    const doc = await PDFDocument.load(await applyEdits(await sample(1), empty(p, { annots })))
    assert.equal(doc.getPageCount(), 1)
    assert.equal(imagesOnPage(doc, 0).length, 0)
  })
  it('Bilddaten lesen und Platzierung', () => {
    const d = decodeImage(PNG)!
    assert.equal(d.mime, 'image/png'); assert.equal(d.bytes[1], 0x50)
    assert.equal(decodeImage('data:image/gif;base64,AAAA'), null)
    assert.equal(decodeImage('https://example.org/x.png'), null)
    assert.deepEqual(placeRect(100, 100, 2, 80), { x: 60, y: 80, w: 80, h: 40 })
  })
})

describe('PDF-Editor: Radiergummi und Textfelder', () => {
  const ink = (paths: number[][]): Annot => ({ id: 'i', page: 'p', color: '#000', kind: 'ink', paths, width: 2 } as Annot)
  it('teilt einen Strich an der getroffenen Stelle', () => {
    const r = erasePaths([[0, 0, 10, 0, 20, 0, 30, 0, 40, 0]], 20, 0, 3)
    assert.equal(r.length, 2)
    assert.deepEqual(r[0], [0, 0, 10, 0])
    assert.deepEqual(r[1], [30, 0, 40, 0])
  })
  it('nichts getroffen: dieselbe Liste; alles getroffen: Anmerkung entfällt; andere Seiten bleiben', () => {
    const list = [ink([[0, 0, 40, 0, 80, 0, 120, 0]]), { ...ink([[0, 0, 40, 0, 80, 0, 120, 0]]), id: 'j', page: 'q' } as Annot]
    assert.equal(eraseInk(list, 'p', [[50, 50]], 5), list)
    const gone = eraseInk(list, 'p', [[0, 0], [40, 0], [80, 0], [120, 0]], 5)
    assert.deepEqual(gone.map(a => a.id), ['j'])
    const part = eraseInk(list, 'p', [[60, 0]], 5)
    assert.equal(part.length, 2)
    assert.equal((part[0] as { paths: number[][] }).paths.length, 2)
  })
  it('radiert bei schneller Bewegung auch zwischen den gemeldeten Punkten', () => {
    // Senkrechter Strich bei x = 50, die Spur springt von 0 auf 100 darüber hinweg
    const list = [ink([[50, 0, 50, 40, 50, 80, 50, 120]])]
    const r = eraseInk(list, 'p', [[0, 60], [100, 60]], 5) as { paths: number[][] }[]
    assert.deepEqual(r[0].paths, [[50, 0, 50, 40], [50, 80, 50, 120]])
    // Ein Punkt neben der Spur und einer darauf
    assert.deepEqual((eraseInk([ink([[50, 62], [50, 90]])], 'p', [[0, 60], [100, 60]], 5)[0] as { paths: number[][] }).paths, [[50, 90]])
    const near = [ink([[50, 0, 50, 40]])]
    assert.equal(eraseInk(near, 'p', [[0, 60], [100, 60]], 5), near)
  })
  it('Textfeld wächst mit dem Text, nie kleiner', () => {
    const r = { x: 10, y: 100, w: 100, h: 20 }
    assert.deepEqual(growRect(r, 'kurz', 12), r)
    const g = growRect(r, 'ein langer Text '.repeat(12), 12)
    assert.ok(g.h > 60); assert.equal(g.y + g.h, 120); assert.equal(g.w, 100)
  })
})

describe('PDF-Editor: Anmerkungen einbetten', () => {
  it('Formen, Stempel und Zeichnungen gehen in den Seiteninhalt, Felder und Links bleiben', async () => {
    const p = initialPages(2)
    const annots = [shape(p[0].id, 'rect', [100, 400, 220, 460]), shape(p[1].id, 'ellipse', [100, 100, 200, 160]),
      { id: 's', page: p[0].id, color: '#1b7f3a', kind: 'stamp', rect: { x: 50, y: 600, w: 160, h: 44 }, label: 'ERLEDIGT' } as Annot]
    const once = await applyEdits(await sample(), empty(p, { annots }))
    assert.equal(annotsOf(await PDFDocument.load(once), 0).length, 2)
    const p2 = initialPages(2)
    const flat = await PDFDocument.load(await applyEdits(once, empty(p2, { flatten: true })))
    assert.equal(annotsOf(flat, 0).length, 0)
    assert.equal(annotsOf(flat, 1).length, 0)
    // der Inhalt enthält jetzt Zeichenaufrufe der Darstellungen
    const c = flat.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict)
    assert.ok(c.keys().length >= 2)
  })
  it('ohne flatten bleiben sie Anmerkungen', async () => {
    const p = initialPages(1)
    const once = await applyEdits(await sample(1), empty(p, { annots: [shape(p[0].id, 'rect', [10, 10, 80, 60])] }))
    const again = await PDFDocument.load(await applyEdits(once, empty(initialPages(1))))
    assert.equal(annotsOf(again, 0).length, 1)
  })
})
// [/feature:pdfannot2]
