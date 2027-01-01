// [feature:pdfview]
// PDF-Editor Ansicht: Zoom, Seitenlayout, Lesezeichen (ändern, schreiben, zurücklesen), Anmerkungsliste
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, StandardFonts } from 'pdf-lib'
import { type Annot, initialPages, movePages } from '../src/pdf/model.ts'
import { ACTUAL, addNode, annotRows, countAll, dropMissing, findNode, flatten, fromRaw, makeNode, moveNode, type OutlineNode, parsePageNo, parsePdfDate, pctOf, removeNode, renameNode, scaleOf, shownPages, stepPage, subtypeLabel, toggleNode, turnView, fitPage } from '../src/pdf/view.ts'
import { applyEdits, type Edits } from '../src/pdf/write.ts'

async function sample(n = 3) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < n; i++) doc.addPage([595, 842]).drawText('Seite ' + (i + 1), { x: 50, y: 700, size: 20, font })
  return doc.save()
}
const empty = (pages: Edits['pages'], over: Partial<Edits> = {}): Edits => ({ others: [], pages, annots: [], removed: [], forms: {}, ...over })
const node = (title: string, page: string | null, items: OutlineNode[] = [], open = true): OutlineNode => ({ ...makeNode(title, page), items, open })

/** Liest die Gliederung mit pdf-lib: Titel, Seitennummer (ab 0 nach Reihenfolge der Seiten), Untereinträge, Count */
function pdfOutlineOf(doc: PDFDocument) {
  const pages = doc.getPages().map(p => p.ref)
  const walk = (first: PDFRef | undefined): { title: string; page: number | null; url?: string; count?: number; kids: unknown[] }[] => {
    const out = []
    let ref = first
    while (ref) {
      const d = doc.context.lookup(ref, PDFDict)
      const dest = d.lookupMaybe(PDFName.of('Dest'), PDFArray)
      const uri = d.lookupMaybe(PDFName.of('A'), PDFDict)?.get(PDFName.of('URI')) as { decodeText?: () => string; asString?: () => string } | undefined
      out.push({
        title: (d.get(PDFName.of('Title')) as unknown as { decodeText(): string }).decodeText(),
        page: dest ? pages.findIndex(r => r === dest.get(0)) : null,
        url: uri ? (uri.decodeText?.() ?? uri.asString?.()) : undefined,
        count: d.lookupMaybe(PDFName.of('Count'), PDFNumber)?.asNumber(),
        kids: walk(d.get(PDFName.of('First')) as PDFRef | undefined),
      })
      ref = d.get(PDFName.of('Next')) as PDFRef | undefined
    }
    return out
  }
  const root = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict)
  return { items: root ? walk(root.get(PDFName.of('First')) as PDFRef | undefined) : [], count: root?.lookupMaybe(PDFName.of('Count'), PDFNumber)?.asNumber() }
}

describe('PDF-Editor Ansicht: Zoom und Seiten', () => {
  it('100 % ist die tatsächliche Größe', () => {
    assert.equal(pctOf(ACTUAL), 100)
    assert.equal(pctOf(scaleOf(150)), 150)
    assert.equal(Math.round(fitPage(1000, 800, 595, 842) * 1000), Math.round((800 - 24) / 842 * 1000)) // Höhe begrenzt
    assert.equal(Math.round(fitPage(500, 2000, 600, 800) * 100), Math.round((500 - 28) / 600 * 100)) // Breite begrenzt
  })
  it('Layout zeigt alle, eine oder ein Paar', () => {
    assert.deepEqual(shownPages('cont', 2, 4), [0, 1, 2, 3])
    assert.deepEqual(shownPages('single', 2, 4), [2])
    assert.deepEqual(shownPages('double', 2, 5), [2, 3])
    assert.deepEqual(shownPages('double', 3, 5), [2, 3])
    assert.deepEqual(shownPages('double', 4, 5), [4])
    assert.deepEqual(shownPages('single', 0, 0), [])
  })
  it('Seitenschritte bleiben im Bereich', () => {
    assert.equal(stepPage(0, 5, -1), 0)
    assert.equal(stepPage(4, 5, 1), 4)
    assert.equal(stepPage(2, 5, 1), 3)
    assert.equal(stepPage(2, 9, 1, 'double'), 4)
    assert.equal(stepPage(3, 9, -1, 'double'), 0)
  })
  it('Eingabe der Seitennummer', () => {
    assert.equal(parsePageNo('3', 5), 2)
    assert.equal(parsePageNo(' 5 ', 5), 4)
    assert.equal(parsePageNo('0', 5), null)
    assert.equal(parsePageNo('6', 5), null)
    assert.equal(parsePageNo('x', 5), null)
    assert.equal(parsePageNo('', 5), null)
    assert.equal(parsePageNo('1.5', 5), null)
  })
  it('Drehen der Ansicht', () => {
    assert.equal(turnView(270, 90), 0)
    assert.equal(turnView(0, -90), 270)
  })
})

describe('PDF-Editor Ansicht: Lesezeichen bearbeiten', () => {
  const tree = () => [node('A', 'p1', [node('A1', 'p1'), node('A2', 'p2')]), node('B', 'p3'), node('C', null)]
  it('anlegen, umbenennen, löschen', () => {
    let t = tree()
    const a2 = findNode(t, t[0].items[1].id)!
    const added = makeNode('Neu', 'p2')
    t = addNode(t, added, a2.id)
    assert.deepEqual(t[0].items.map(n => n.title), ['A1', 'A2', 'Neu'])
    t = addNode(t, makeNode('Ende', 'p3'))
    assert.equal(t[t.length - 1].title, 'Ende')
    t = renameNode(t, added.id, 'Anders')
    assert.equal(findNode(t, added.id)!.title, 'Anders')
    t = removeNode(t, t[0].id)
    assert.deepEqual(t.map(n => n.title), ['B', 'C', 'Ende'])
    assert.equal(countAll(tree()), 5)
  })
  it('umsortieren: davor, danach, hinein; nie in sich selbst', () => {
    const t = tree(), [A, B, C] = t, A1 = A.items[0]
    assert.deepEqual(moveNode(t, C.id, A.id, 'before').map(n => n.title), ['C', 'A', 'B'])
    assert.deepEqual(moveNode(t, A.id, B.id, 'after').map(n => n.title), ['B', 'A', 'C'])
    const inside = moveNode(t, B.id, A1.id, 'inside')
    assert.deepEqual(inside[0].items[0].items.map(n => n.title), ['B'])
    assert.equal(inside.length, 2)
    assert.equal(moveNode(t, A.id, A1.id, 'inside'), t)
    assert.equal(moveNode(t, A.id, A.id, 'before'), t)
  })
  it('auf- und zuklappen, sichtbare Einträge', () => {
    let t = tree()
    assert.equal(flatten(t, true).length, 5)
    t = toggleNode(t, t[0].id)
    assert.deepEqual(flatten(t, true).map(x => x.node.title), ['A', 'B', 'C'])
    assert.deepEqual(flatten(t).map(x => x.depth), [0, 1, 1, 0, 0])
  })
  it('gelöschte Seiten: Ziele entfallen, Einträge bleiben', () => {
    const t = dropMissing(tree(), new Set(['p1', 'p3']))
    assert.equal(t[0].items[1].page, null)
    assert.equal(t[0].page, 'p1')
    assert.equal(countAll(t), 5)
  })
  it('aus der Gliederung der Datei', () => {
    const t = fromRaw([{ title: 'K1', page: 0, open: false, items: [{ title: 'K1.1', page: 2, items: [] }] }, { title: 'Web', page: null, url: 'https://example.org/', items: [] }, { title: 'Weg', page: 9, items: [] }], n => n < 3 ? 'id' + n : null)
    assert.equal(t[0].page, 'id0'); assert.equal(t[0].open, false); assert.equal(t[0].items[0].page, 'id2')
    assert.equal(t[1].url, 'https://example.org/'); assert.equal(t[2].page, null)
  })
})

describe('PDF-Editor Ansicht: Lesezeichen schreiben', () => {
  it('Gliederung mit Ebenen, Zielen, Adresse und Count', async () => {
    const pages = initialPages(3)
    const nodes = [
      node('Kapitel Ä', pages[0].id, [node('Unter 1', pages[1].id), node('Unter 2', pages[2].id, [node('Tief', pages[2].id)])]),
      node('Zugeklappt', pages[1].id, [node('x', pages[1].id), node('y', pages[1].id)], false),
      { ...node('Webseite', null), url: 'https://example.org/a?b=1' },
    ]
    const out = await applyEdits(await sample(), empty(pages, { outline: nodes }))
    const r = pdfOutlineOf(await PDFDocument.load(out))
    assert.deepEqual(r.items.map(i => [i.title, i.page]), [['Kapitel Ä', 0], ['Zugeklappt', 1], ['Webseite', null]])
    assert.deepEqual((r.items[0].kids as typeof r.items).map(i => [i.title, i.page]), [['Unter 1', 1], ['Unter 2', 2]])
    assert.equal((((r.items[0].kids as typeof r.items)[1].kids as typeof r.items)[0]).title, 'Tief')
    assert.equal(r.items[0].count, 3) // offen: alle sichtbaren Nachfahren
    assert.equal(r.items[1].count, -2) // zu: negativ
    assert.equal(r.items[2].url, 'https://example.org/a?b=1')
    assert.equal(r.count, 3 + 3 + 0) // sichtbar: 3 oberste + Unter 1, Unter 2, Tief
  })
  it('Ziele folgen den Seiten beim Umsortieren und Löschen', async () => {
    const pages = initialPages(3)
    const nodes = [node('S1', pages[0].id), node('S2', pages[1].id), node('S3', pages[2].id)]
    // Seite 3 nach vorn, Seite 1 löschen
    const order = movePages(pages, new Set([pages[2].id]), 0).filter(p => p.id !== pages[0].id)
    const out = await applyEdits(await sample(), empty(order, { outline: dropMissing(nodes, new Set(order.map(p => p.id))) }))
    const doc = await PDFDocument.load(out), r = pdfOutlineOf(doc)
    assert.equal(doc.getPageCount(), 2)
    assert.deepEqual(r.items.map(i => [i.title, i.page]), [['S1', null], ['S2', 1], ['S3', 0]])
  })
  it('leere Liste entfernt die Gliederung, undefined lässt sie stehen', async () => {
    const pages = initialPages(3)
    const withOutline = await applyEdits(await sample(), empty(pages, { outline: [node('X', pages[0].id)] }))
    assert.equal(pdfOutlineOf(await PDFDocument.load(withOutline)).items.length, 1)
    const same = await applyEdits(withOutline, empty(initialPages(3)))
    assert.equal(pdfOutlineOf(await PDFDocument.load(same)).items.length, 1)
    const none = await applyEdits(withOutline, empty(initialPages(3), { outline: [] }))
    assert.equal(pdfOutlineOf(await PDFDocument.load(none)).items.length, 0)
  })
  it('geschriebene Gliederung lässt sich wieder ersetzen (Bearbeiten nach Speichern)', async () => {
    const p1 = initialPages(3)
    const a = await applyEdits(await sample(), empty(p1, { outline: [node('Alt', p1[0].id), node('Alt2', p1[1].id)] }))
    const p2 = initialPages(3)
    const b = await applyEdits(a, empty(p2, { outline: [node('Neu', p2[2].id)] }))
    assert.deepEqual(pdfOutlineOf(await PDFDocument.load(b)).items.map(i => [i.title, i.page]), [['Neu', 2]])
  })
})

describe('PDF-Editor Ansicht: Anmerkungsliste', () => {
  it('Daten aus der Datei', () => {
    const ms = parsePdfDate("D:20261221153000+01'00'")!
    assert.equal(new Date(ms).toISOString(), '2026-12-21T14:30:00.000Z')
    assert.equal(new Date(parsePdfDate('D:20260102')!).toISOString(), '2026-01-02T00:00:00.000Z')
    assert.equal(new Date(parsePdfDate("D:20260102120000-05'00'")!).toISOString(), '2026-01-02T17:00:00.000Z')
    assert.equal(parsePdfDate('quatsch'), null)
    assert.equal(parsePdfDate(undefined), null)
  })
  it('Arten', () => {
    assert.equal(subtypeLabel('Highlight'), 'Hervorheben')
    assert.equal(subtypeLabel('StrikeOut'), 'Durchstreichen')
    assert.equal(subtypeLabel('Unbekannt'), 'Anmerkung')
  })
  it('eigene und vorhandene nach Seite und Lage sortiert', () => {
    const pages = initialPages(3)
    const mine: Annot[] = [
      { id: 'n1', page: pages[1].id, color: '#ffeb3b', kind: 'note', x: 10, y: 300, text: 'Hallo' },
      { id: 'h1', page: pages[0].id, color: '#ffeb3b', kind: 'highlight', rects: [{ x: 10, y: 700, w: 50, h: 12 }], note: 'Dort' },
    ]
    const rows = annotRows(mine, pages, [
      { id: '5R', page: 1, subtype: 'Text', y: 600, contents: 'aus Datei', author: 'Erika Muster', date: "D:20261201101500Z" },
      { id: '6R', page: 0, subtype: 'Ink', y: 100 },
      { id: '7R', page: 7, subtype: 'Ink', y: 100 },
    ], 'Ich')
    assert.deepEqual(rows.map(r => [r.pageIdx, r.label, r.author, r.text]), [[0, 'Hervorheben', 'Ich', 'Dort'], [0, 'Zeichnung', '', ''], [1, 'Notiz', 'Erika Muster', 'aus Datei'], [1, 'Notiz', 'Ich', 'Hallo']])
    assert.equal(rows[2].time, Date.UTC(2026, 11, 1, 10, 15))
    assert.deepEqual(annotRows(mine, pages, [{ id: '6R', page: 0, subtype: 'Ink', y: 100 }], 'Ich', new Set(['6R'])).map(r => r.label), ['Hervorheben', 'Notiz'])
  })
})
// [/feature:pdfview]
