// [feature:pdfedit]
// PDF-Editor: Schreiben echter Anmerkungen, Formularwerte und Seitenoperationen (pdf-lib)
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString, PDFHexString, StandardFonts } from 'pdf-lib'
import { type Annot, appendPages, initialPages, movePages, removePages, rotatePages } from '../src/pdf/model.ts'
import { applyEdits, type Edits, pageCountOf, refId } from '../src/pdf/write.ts'

async function sample(n = 3, fields = false) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = Array.from({ length: n }, (_, i) => { const p = doc.addPage(i === 1 ? [842, 595] : [595, 842]); p.drawText('Seite ' + (i + 1), { x: 50, y: 700, size: 20, font }); return p })
  if (fields) {
    const form = doc.getForm()
    form.createTextField('name').addToPage(pages[0], { x: 50, y: 600, width: 200, height: 20 })
    form.createCheckBox('ok').addToPage(pages[0], { x: 50, y: 560, width: 15, height: 15 })
    const r = form.createRadioGroup('wahl'); r.addOptionToPage('a', pages[0], { x: 50, y: 520, width: 15, height: 15 }); r.addOptionToPage('b', pages[0], { x: 80, y: 520, width: 15, height: 15 })
    const d = form.createDropdown('land'); d.addOptions(['DE', 'AT']); d.addToPage(pages[0], { x: 50, y: 480, width: 100, height: 20 })
  }
  return doc.save()
}
const empty = (pages: Edits['pages'], over: Partial<Edits> = {}): Edits => ({ others: [], pages, annots: [], removed: [], forms: {}, ...over })
const annotsOf = (doc: PDFDocument, i: number) => {
  const list = doc.getPage(i).node.Annots()
  return list ? Array.from({ length: list.size() }, (_, k) => list.lookup(k, PDFDict)) : []
}
const sub = (d: PDFDict) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText()
const sizes = async (b: Uint8Array) => (await PDFDocument.load(b)).getPages().map(p => `${Math.round(p.getWidth())}x${Math.round(p.getHeight())}`)

describe('PDF-Editor: Anmerkungen in der Datei', () => {
  it('alle Arten werden echte Anmerkungen mit Darstellung', async () => {
    const pages = initialPages(3), p = pages[0].id
    const annots: Annot[] = [
      { id: 'a1', page: p, color: '#ffeb3b', kind: 'highlight', rects: [{ x: 50, y: 695, w: 60, h: 24 }] },
      { id: 'a2', page: p, color: '#e53935', kind: 'underline', rects: [{ x: 50, y: 695, w: 60, h: 24 }] },
      { id: 'a3', page: p, color: '#e53935', kind: 'strike', rects: [{ x: 50, y: 695, w: 60, h: 24 }], note: 'Kommentar ä' },
      { id: 'a4', page: p, color: '#ffeb3b', kind: 'note', x: 300, y: 500, text: 'Notiz mit Umlaut äöü' },
      { id: 'a5', page: p, color: '#1e88e5', kind: 'ink', paths: [[10, 10, 50, 50, 90, 20], [200, 200]], width: 2 },
      { id: 'a6', page: p, color: '#000000', kind: 'text', rect: { x: 100, y: 300, w: 150, h: 60 }, text: 'Ein längerer Text für das Textfeld mit € und 日本', size: 12 },
    ]
    const out = await applyEdits(await sample(), empty(pages, { annots }))
    const doc = await PDFDocument.load(out), list = annotsOf(doc, 0)
    assert.deepEqual(list.map(sub), ['Highlight', 'Underline', 'StrikeOut', 'Text', 'Ink', 'FreeText'])
    for (const d of list) {
      assert.ok(d.get(PDFName.of('Rect')), 'Rect')
      assert.ok(d.lookup(PDFName.of('AP'), PDFDict).get(PDFName.of('N')), 'AP')
    }
    const hl = list[0], quads = hl.lookup(PDFName.of('QuadPoints'), PDFArray)
    assert.equal(quads.size(), 8)
    assert.equal((list[3].get(PDFName.of('Contents')) as PDFHexString).decodeText(), 'Notiz mit Umlaut äöü')
    assert.equal((list[2].get(PDFName.of('Contents')) as PDFHexString).decodeText(), 'Kommentar ä')
    assert.equal(list[4].lookup(PDFName.of('InkList'), PDFArray).size(), 2)
    assert.equal((list[0].get(PDFName.of('NM')) as PDFString).decodeText(), 'a1')
    assert.equal(annotsOf(doc, 1).length, 0)
  })
  it('vorhandene Anmerkung entfernen', async () => {
    const pages = initialPages(3)
    const once = await applyEdits(await sample(), empty(pages, { annots: [{ id: 'x', page: pages[1].id, color: '#ffeb3b', kind: 'note', x: 20, y: 100, text: 'a' }, { id: 'y', page: pages[1].id, color: '#ffeb3b', kind: 'note', x: 60, y: 100, text: 'b' }] }))
    const doc = await PDFDocument.load(once), l = doc.getPage(1).node.Annots()!
    const first = refId(l.get(0) as never)
    const out = await applyEdits(once, empty(initialPages(3), { removed: [{ page: 1, id: first }] }))
    const after = annotsOf(await PDFDocument.load(out), 1)
    assert.equal(after.length, 1)
    assert.equal((after[0].get(PDFName.of('Contents')) as PDFHexString).decodeText(), 'b')
  })
})

describe('PDF-Editor: Formulare', () => {
  it('Werte landen in den Feldern', async () => {
    const pages = initialPages(3)
    const out = await applyEdits(await sample(3, true), empty(pages, { forms: { name: 'Erika Müller', ok: true, wahl: 'b', land: 'AT', unbekannt: 'x' } }))
    const form = (await PDFDocument.load(out)).getForm()
    assert.equal(form.getTextField('name').getText(), 'Erika Müller')
    assert.equal(form.getCheckBox('ok').isChecked(), true)
    assert.equal(form.getRadioGroup('wahl').getSelected(), 'b')
    assert.deepEqual(form.getDropdown('land').getSelected(), ['AT'])
    const off = await applyEdits(out, empty(pages, { forms: { ok: false, name: '' } }))
    const f2 = (await PDFDocument.load(off)).getForm()
    assert.equal(f2.getCheckBox('ok').isChecked(), false)
    assert.ok(!f2.getTextField('name').getText())
  })
})

describe('PDF-Editor: Seiten', () => {
  it('Drehen, Löschen, Umsortieren mit gemischten Formaten', async () => {
    const src = await sample(3)
    let pages = initialPages(3)
    pages = rotatePages(pages, new Set([pages[0].id]), 90)
    pages = movePages(pages, new Set([pages[2].id]), 0)
    const out = await applyEdits(src, empty(pages))
    assert.deepEqual(await sizes(out), ['595x842', '595x842', '842x595'])
    const d = await PDFDocument.load(out)
    assert.deepEqual(d.getPages().map(p => p.getRotation().angle), [0, 90, 0])
    const del = await applyEdits(src, empty(removePages(initialPages(3), new Set([initialPages(3)[0].id]))))
    assert.equal(await pageCountOf(del), 3)
  })
  it('Löschen einer Seite', async () => {
    const pages = initialPages(3)
    const out = await applyEdits(await sample(3), empty(pages.filter((_, i) => i !== 1)))
    assert.equal(await pageCountOf(out), 2)
    assert.deepEqual(await sizes(out), ['595x842', '595x842'])
  })
  it('PDF anhängen, Anmerkung auf angehängter Seite, Auszug', async () => {
    const a = await sample(2), b = await sample(3)
    const pages = appendPages(initialPages(2), 1, 3)
    const out = await applyEdits(a, empty(pages, { others: [b], annots: [{ id: 'n', page: pages[3].id, color: '#ffeb3b', kind: 'note', x: 40, y: 400, text: 'angehängt' }] }))
    assert.equal(await pageCountOf(out), 5)
    assert.deepEqual(await sizes(out), ['595x842', '842x595', '595x842', '842x595', '595x842'])
    assert.equal(annotsOf(await PDFDocument.load(out), 3).length, 1)
    const part = await applyEdits(out, empty([initialPages(5)[3], initialPages(5)[4]]))
    assert.equal(await pageCountOf(part), 2)
  })
})
// [/feature:pdfedit]
