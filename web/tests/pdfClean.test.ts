// [feature:pdfprotect]
// PDF-Editor: Aufräumen gelöschter Seiten, Bereinigen und Dokumenteigenschaften. Geprüft wird an den Rohdaten der fertigen Datei und mit pdf.js als unabhängigem Leser.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, type PDFObject, type PDFPage, PDFRawStream, PDFRef, PDFStream, PDFString, StandardFonts } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { type CleanKey, cleanPdf, dropWidget, type Found, inspect, readProps, stripJpeg, writeProps } from '../src/pdf/clean.ts'
import { collect } from '../src/pdf/collect.ts'
import { initialPages, removePages } from '../src/pdf/model.ts'
import { mergePdfs, splitPdf } from '../src/pdf/pages2.ts'
import { applyEdits, type Edits, refId } from '../src/pdf/write.ts'
import { cpuMs } from './cputime.ts'

const N = PDFName.of
const load = (b: Uint8Array) => PDFDocument.load(b, { updateMetadata: false })
const edits = (pages: Edits['pages'], over: Partial<Edits> = {}): Edits => ({ others: [], pages, annots: [], removed: [], forms: {}, ...over })
/** Alles Lesbare der Datei: Zeichenketten, Namen und entpackte Ströme sämtlicher Objekte, auch der nicht erreichbaren */
async function raw(b: Uint8Array): Promise<string> {
  const doc = await load(b), out: string[] = [Buffer.from(b).toString('latin1')]
  const walk = (o: PDFObject) => {
    if (o instanceof PDFString || o instanceof PDFHexString) out.push(o.decodeText())
    else if (o instanceof PDFName) out.push(o.decodeText())
    else if (o instanceof PDFArray) o.asArray().forEach(walk)
    else if (o instanceof PDFDict) o.entries().forEach(([k, v]) => { walk(k); walk(v) })
    else if (o instanceof PDFStream) {
      walk(o.dict)
      let s: string
      try { s = Buffer.from(decodePDFRawStream(o as PDFRawStream).decode()).toString('latin1') } catch { s = Buffer.from((o as PDFRawStream).contents).toString('latin1') }
      out.push(s, s.replace(/<([0-9a-f]+)>/gi, (_, h) => Buffer.from(h, 'hex').toString('latin1')))
    }
  }
  for (const v of Object.values(doc.context.trailerInfo)) if (v) walk(v)
  for (const [, o] of doc.context.enumerateIndirectObjects()) walk(o)
  return out.join('\n')
}
const has = async (b: Uint8Array, ...words: string[]) => { const t = await raw(b); return words.map(w => t.includes(w)) }
/** Kein Verweis der Datei zeigt ins Leere */
async function noDangling(b: Uint8Array) {
  const doc = await load(b), bad: string[] = []
  const walk = (o: PDFObject, way: string) => {
    if (o instanceof PDFRef) { if (!doc.context.lookup(o)) bad.push(way + ' ' + o) }
    else if (o instanceof PDFArray) o.asArray().forEach((x, i) => walk(x, `${way}[${i}]`))
    else if (o instanceof PDFDict) o.entries().forEach(([k, v]) => walk(v, way + k))
    else if (o instanceof PDFStream) walk(o.dict, way)
  }
  for (const [r, o] of doc.context.enumerateIndirectObjects()) walk(o, r.toString())
  assert.deepEqual(bad, [])
}
const open = (b: Uint8Array) => pdfjs.getDocument({ data: b.slice(), verbosity: 0, useSystemFonts: false }).promise
async function textOf(b: Uint8Array): Promise<string[]> {
  const d = await open(b), out: string[] = []
  for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map(x => (x as { str: string }).str).join(' ').trim())
  await d.destroy()
  return out
}
const annots = (p: PDFPage) => { const l = p.node.Annots(); return l ? l.asArray().map((_, i) => l.lookup(i, PDFDict)) : [] }
const addAnnot = (doc: PDFDocument, p: PDFPage, d: object) => {
  const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Rect: [10, 10, 60, 30], P: p.ref, ...d } as never))
  let l = p.node.Annots()
  if (!l) { l = doc.context.obj([]) as PDFArray; p.node.set(N('Annots'), l) }
  l.push(ref)
  return ref
}
const S = PDFString.of
const set = (doc: PDFDocument, key: string, v: object) => doc.catalog.set(N(key), doc.context.obj(v as never))
async function pages(n = 3) {
  const doc = await PDFDocument.create({ updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica)
  const list = Array.from({ length: n }, (_, i) => { const p = doc.addPage([400, 500]); p.drawText('Inhalt' + (i + 1), { x: 50, y: 400, size: 20, font }); return p })
  return { doc, font, list }
}
/** Drei Seiten; Struktur, Ziele, Links, Lesezeichen und Felder zeigen auf alle Seiten. Seite 2 trägt den Wortlaut „Geheim“ */
async function rich() {
  const { doc, font, list } = await pages(3), ctx = doc.context, [p1, p2, p3] = list
  p2.drawText('GeheimSeite', { x: 50, y: 300, size: 20, font })
  const form = doc.getForm()
  form.createTextField('gruppe.offen').addToPage(p1, { x: 50, y: 200, width: 100, height: 20, font })
  const g = form.createTextField('gruppe.zu'); g.setText('GeheimWert'); g.addToPage(p2, { x: 50, y: 200, width: 100, height: 20, font })
  const both = form.createTextField('beide'); both.setText('Gemeinsam'); both.addToPage(p1, { x: 50, y: 150, width: 100, height: 20, font }); both.addToPage(p2, { x: 50, y: 150, width: 100, height: 20, font })
  form.updateFieldAppearances(font)
  const note = addAnnot(doc, p2, { Subtype: 'Text', Contents: S('GeheimNotiz') })
  addAnnot(doc, p1, { Subtype: 'Link', Dest: [p3.ref, 'Fit'] })
  addAnnot(doc, p1, { Subtype: 'Link', Dest: [p2.ref, 'Fit'] })
  addAnnot(doc, p1, { Subtype: 'Link', Dest: S('ende') })
  const root = ctx.nextRef(), docEl = ctx.nextRef()
  const el = (d: object) => ctx.register(ctx.obj({ Type: 'StructElem', S: 'P', P: docEl, ...d } as never))
  const e1 = el({ Pg: p1.ref, K: 0, ActualText: S('Bleibt') }), e2 = el({ Pg: p2.ref, K: [0], ActualText: S('GeheimWortlaut'), ID: S('id2') })
  const e12 = el({ Pg: p1.ref, K: [1, { Type: 'MCR', Pg: p2.ref, MCID: 1 }], ActualText: S('Teil und GeheimTeil') })
  const eObj = el({ S: 'Form', K: { Type: 'OBJR', Pg: p2.ref, Obj: note }, Alt: S('GeheimAlt') })
  ctx.assign(docEl, ctx.obj({ Type: 'StructElem', S: 'Document', P: root, K: [e1, e2, e12, eObj] } as never))
  ctx.assign(root, ctx.obj({ Type: 'StructTreeRoot', K: docEl, ParentTree: { Nums: [0, [e1, e12], 1, [e2], 2, eObj] }, IDTree: { Names: [S('id2'), e2] } } as never))
  doc.catalog.set(N('StructTreeRoot'), root)
  p1.node.set(N('StructParents'), ctx.obj(0)); p2.node.set(N('StructParents'), ctx.obj(1))
  set(doc, 'Names', { Dests: { Kids: [ctx.register(ctx.obj({ Limits: [S('GeheimZiel'), S('GeheimZiel')], Names: [S('GeheimZiel'), [p2.ref, 'Fit']] } as never)), ctx.register(ctx.obj({ Limits: [S('anfang'), S('ende')], Names: [S('anfang'), { D: [p1.ref, 'Fit'] }, S('ende'), [p3.ref, 'Fit']] } as never))] } })
  const o = ctx.nextRef(), o1 = ctx.nextRef(), o2 = ctx.nextRef()
  ctx.assign(o, ctx.obj({ Type: 'Outlines', First: o1, Last: o2, Count: 2 } as never))
  ctx.assign(o1, ctx.obj({ Title: S('Marke2'), Parent: o, Next: o2, Dest: [p2.ref, 'Fit'] } as never))
  ctx.assign(o2, ctx.obj({ Title: S('Marke3'), Parent: o, Prev: o1, Dest: [p3.ref, 'Fit'] } as never))
  doc.catalog.set(N('Outlines'), o)
  return doc.save({ updateFieldAppearances: false })
}

describe('Aufräumen: gelöschte Seiten verschwinden aus der Datei', () => {
  it('auch wenn Struktur, Ziele, Links, Lesezeichen und Felder auf sie zeigen; der Rest funktioniert weiter', async () => {
    const src = await rich(), list = initialPages(3)
    assert.deepEqual(await has(src, 'GeheimSeite', 'GeheimWert', 'GeheimNotiz', 'GeheimWortlaut', 'GeheimZiel'), [true, true, true, true, true])
    const out = await applyEdits(src, edits(removePages(list, new Set([list[1].id]))))
    assert.ok(!(await raw(out)).includes('Geheim'), 'Wortlaut der gelöschten Seite steht noch in der Datei')
    assert.ok(!(await raw(out)).includes('Inhalt2'))
    await noDangling(out)
    const doc = await load(out), form = doc.getForm()
    assert.deepEqual(form.getFields().map(f => f.getName()).sort(), ['beide', 'gruppe.offen'])
    assert.equal(form.getTextField('beide').getText(), 'Gemeinsam')
    assert.equal(form.getTextField('beide').acroField.getWidgets().length, 1)
    assert.ok((await raw(out)).includes('Bleibt'))
    const js = await open(out)
    assert.equal(js.numPages, 2)
    assert.deepEqual(await textOf(out).then(t => t.map(x => x.split(' ')[0])), ['Inhalt1', 'Inhalt3'])
    const dest = await js.getDestination('ende')
    assert.equal(await js.getPageIndex(dest![0]), 1)
    assert.equal(await js.getDestination('GeheimZiel'), null)
    const marks = await js.getOutline()
    assert.deepEqual(marks.map(m => m.title), ['Marke2', 'Marke3'])
    assert.equal(await js.getPageIndex((marks[1].dest as never[])[0]), 1)
    const links = (await (await js.getPage(1)).getAnnotations()).filter(a => a.subtype === 'Link')
    assert.equal(await js.getPageIndex(links[0].dest[0]), 1)
    const tree = JSON.stringify(await (await js.getPage(1)).getStructTree())
    assert.equal((tree.match(/"role":"P"/g) ?? []).length, 2)
    await js.destroy()
  })
  it('Bilder und Schriften aus gemeinsam benutzten Ressourcen gehen mit, benutzte bleiben', async () => {
    const { doc, list } = await pages(2), ctx = doc.context
    const im = (t: string) => ctx.register(ctx.stream(t, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }))
    const inner = ctx.register(ctx.stream('/ImForm Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }))
    const res = ctx.register(ctx.obj({ XObject: { ImA: im('BildEins'), ImB: im('BildZwei'), ImForm: im('BildForm'), Fo: inner } } as never))
    list.forEach((p, i) => { p.node.set(N('Resources'), res); p.node.set(N('Contents'), ctx.register(ctx.flateStream(i ? '/ImB Do' : '/#49mA Do /Fo Do'))) })
    const src = await doc.save(), l = initialPages(2)
    const out = await applyEdits(src, edits([l[0]]))
    assert.deepEqual(await has(out, 'BildEins', 'BildZwei', 'BildForm'), [true, false, true])
    // ohne gelöschte Seite bleibt alles
    assert.deepEqual(await has(await applyEdits(src, edits(l)), 'BildEins', 'BildZwei', 'BildForm'), [true, true, true])
  })
  it('entfernte Anmerkung nimmt Popup-Text und Verweis aus Antworten mit', async () => {
    const { doc, list } = await pages(1), p = list[0]
    const a = addAnnot(doc, p, { Subtype: 'Text', Contents: S('WegText') })
    addAnnot(doc, p, { Subtype: 'Popup', Parent: a })
    addAnnot(doc, p, { Subtype: 'Text', Contents: S('AntwortText'), IRT: a })
    const src = await doc.save(), id = refId((await load(src)).getPage(0).node.Annots()!.get(0) as PDFRef)
    const out = await applyEdits(src, edits(initialPages(1), { removed: [{ page: 0, id }] }))
    assert.deepEqual(await has(out, 'WegText', 'AntwortText'), [false, true])
    assert.equal(annots((await load(out)).getPage(0)).length, 1)
  })
  it('frühere Speicherstände und lose Objekte entfallen, ein zweiter Durchgang findet nichts mehr', async () => {
    const { doc } = await pages(1)
    doc.context.register(doc.context.obj({ Rest: S('LoseWaise') } as never))
    const d = await load(await doc.save())
    assert.equal(collect(d), 1)
    assert.equal(collect(d), 0)
    d.getPage(0).drawText('danach') // q/Q-Ströme von pdf-lib müssen weiter benutzbar sein
    collect(d)
    const out = await d.save()
    assert.deepEqual(await has(out, 'LoseWaise'), [false])
    await noDangling(out)
    assert.ok((await textOf(out))[0].includes('danach'))
  })
  it('Verweise in Objekten, die pdf-lib nicht versteht, bleiben gültig', async () => {
    const head = '%PDF-1.4\n', objs = ['<</Type/Catalog/Pages 2 0 R/X 4 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>', '<</K !! 5 0 R>>', '(GebrauchterText)', '(Waise)']
    const src = Buffer.from(head + objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('') + 'trailer\n<</Root 1 0 R/Size 7>>\nstartxref\n0\n%%EOF', 'latin1')
    const warn = console.warn; console.warn = () => {}
    try {
      const d = await load(src)
      collect(d)
      const left = d.context.enumerateIndirectObjects().map(([r]) => r.objectNumber)
      assert.deepEqual(left, [1, 2, 3, 4, 5])
    } finally { console.warn = warn }
  })
  it('zu tief verschachtelte Struktur entfällt ganz, statt Wortlaut stehen zu lassen', async () => {
    const { doc, list } = await pages(2), ctx = doc.context
    let k = ctx.register(ctx.obj({ S: 'P', Pg: list[1].ref, K: 0, ActualText: S('TiefGeheim') } as never))
    for (let i = 0; i < 4000; i++) k = ctx.register(ctx.obj({ S: 'Div', K: k } as never))
    set(doc, 'StructTreeRoot', { K: k })
    const out = await applyEdits(await doc.save(), edits([initialPages(2)[0]]))
    assert.deepEqual(await has(out, 'TiefGeheim'), [false])
  })
  it('Aufteilen und Zusammenführen ziehen keine fremden Seiten mit, Links zwischen übernommenen Seiten treffen', async () => {
    const src = await rich(), [one, rest] = await splitPdf(src, [{ pages: [0] }, { pages: [0, 2] }])
    for (const b of [one, rest]) { assert.ok(!(await raw(b)).includes('Geheim')); await noDangling(b) }
    assert.ok(!(await raw(one)).includes('Inhalt3'))
    for (const b of [rest, await mergePdfs([src, src])]) {
      const js = await open(b), l = (await (await js.getPage(1)).getAnnotations()).filter(a => a.subtype === 'Link' && a.dest)
      assert.equal(await js.getPageIndex(l[0].dest[0]), js.numPages === 2 ? 1 : 2)
      await js.destroy()
    }
  })
  it('dropWidget: Widget aus Seite und Feldbaum, leeres Feld entfällt mit Wert, andere bleiben', async () => {
    const d = await load(await rich()), form = d.catalog.AcroForm()!
    form.set(N('XFA'), S('xfaGeheimWert'))
    const list = d.getPage(1).node.Annots()!, ref = list.asArray().find((_, i) => list.lookup(i, PDFDict).get(N('T'))?.toString().includes('zu') || (list.lookup(i, PDFDict).lookup(N('Parent')) as PDFDict | undefined)?.get(N('T'))?.toString() === PDFHexString.fromText('zu').toString()) as PDFRef
    dropWidget(d, ref)
    collect(d)
    const out = await d.save({ updateFieldAppearances: false })
    assert.deepEqual(await has(out, 'GeheimWert', 'Gemeinsam'), [false, true])
    assert.deepEqual((await load(out)).getForm().getFields().map(f => f.getName()).sort(), ['beide', 'gruppe.offen'])
  })
})

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xe1, 0, 10, ...Buffer.from('ExifGPS!'), 0xff, 0xe2, 0, 5, 73, 67, 67, 0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9])
/** Eine Datei mit allem, was das Bereinigen kennt */
async function dirty() {
  const { doc, font, list } = await pages(2), ctx = doc.context, [p1, p2] = list, cat = doc.catalog
  doc.setTitle('InfoTitel'); doc.setAuthor('InfoAutor')
  const xml = (t: string) => ctx.register(ctx.stream(`<x>${t}</x>`, { Type: 'Metadata', Subtype: 'XML' }))
  cat.set(N('Metadata'), xml('XmpKatalog')); p1.node.set(N('Metadata'), xml('XmpSeite'))
  p1.node.set(N('PieceInfo'), ctx.obj({ App: { Private: S('PieceGeheim') } } as never)); p1.node.set(N('LastModified'), S('D:20200101'))
  p1.node.set(N('Thumb'), ctx.register(ctx.stream('ThumbBild', { Width: 1, Height: 1 })))
  const jpg = ctx.register(ctx.stream(JPEG, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'DCTDecode' }))
  // Bild mit einem Namen, der wie ein Metadaten-Eintrag heißt: muss bleiben
  p1.node.setXObject(N('Thumb'), jpg); p1.node.setXObject(N('Metadata'), jpg)
  await doc.attach(Buffer.from('AnhangInhalt'), 'anhang.txt', {})
  addAnnot(doc, p1, { Subtype: 'FileAttachment', FS: { Type: 'Filespec', F: S('zwei.txt'), EF: { F: ctx.register(ctx.stream('ZweiterAnhang')) } } })
  set(doc, 'Collection', { View: 'D' })
  const js = (t: string, next?: object) => ({ S: 'JavaScript', JS: S(t), ...(next ? { Next: next } : {}) })
  doc.addJavaScript('start', 'SkriptBaum')
  set(doc, 'OpenAction', js('SkriptOeffnen', { S: 'GoTo', D: [p2.ref, 'Fit'] })); set(doc, 'AA', { WC: js('SkriptAA') })
  p1.node.set(N('AA'), ctx.obj({ O: js('SkriptSeite') } as never))
  addAnnot(doc, p1, { Subtype: 'Link', A: { S: 'URI', URI: S('https://example.org/'), Next: js('SkriptNext') } })
  addAnnot(doc, p1, { Subtype: 'Link', A: { S: 'Launch', F: S('StartProgramm') } })
  const t = addAnnot(doc, p1, { Subtype: 'Text', Contents: S('KommentarText') })
  addAnnot(doc, p1, { Subtype: 'Popup', Parent: t })
  addAnnot(doc, p1, { Subtype: 'Square', F: 2, Contents: S('VerborgeneAnm') })
  const form = doc.getForm(), f = form.createTextField('feld'); f.setText('FeldWert'); f.addToPage(p2, { x: 50, y: 200, width: 100, height: 20, font })
  const c = form.createCheckBox('haken'); c.addToPage(p2, { x: 50, y: 100, width: 15, height: 15 }); c.check()
  const o = ctx.nextRef(), o1 = ctx.nextRef()
  ctx.assign(o1, ctx.obj({ Title: S('MarkeEins'), Parent: o, Dest: [p2.ref, 'Fit'] } as never)); ctx.assign(o, ctx.obj({ First: o1, Last: o1, Count: 1 } as never))
  cat.set(N('Outlines'), o); cat.set(N('PageMode'), N('UseOutlines'))
  return doc.save()
}
const ready = await import('../src/pdf/redact.ts').then(() => true, () => false)
const noA = ready ? false : 'redact.ts (Baustein A) fehlt noch'
const clean = async (b: Uint8Array, ...what: CleanKey[]) => { const r = await cleanPdf(b, what); await noDangling(r.bytes); return r.bytes }

describe('Bereinigen', () => {
  it('meta: Info, XMP, PieceInfo, Miniaturen und Exif entfallen; gleichnamige Bilder bleiben, neue Kennung', async () => {
    const src = await dirty(), out = await clean(src, 'meta')
    assert.deepEqual(await has(src, 'InfoTitel', 'XmpSeite', 'PieceGeheim', 'ThumbBild', 'ExifGPS'), [true, true, true, true, true])
    assert.deepEqual(await has(out, 'InfoTitel', 'InfoAutor', 'XmpKatalog', 'XmpSeite', 'PieceGeheim', 'ThumbBild', 'ExifGPS', 'D:2020', 'pdf-lib'), Array(9).fill(false))
    const d = await load(out), x = d.getPage(0).node.Resources()!.lookup(N('XObject'), PDFDict)
    assert.ok(x.lookup(N('Thumb')) instanceof PDFRawStream && x.lookup(N('Metadata')) instanceof PDFRawStream)
    assert.match(d.context.trailerInfo.ID!.toString(), /^\[ <([0-9a-f]{32})> <\1> \]$/)
    assert.deepEqual(await has(out, 'FeldWert', 'KommentarText', 'MarkeEins', 'AnhangInhalt', 'SkriptBaum'), Array(5).fill(true))
  })
  it('stripJpeg behält Bilddaten und Farbprofil und fasst Unverstandenes nicht an', () => {
    const b = Buffer.from(stripJpeg(JPEG)!).toString('latin1')
    assert.ok(!b.includes('Exif') && b.includes('ICC') && b.endsWith('\xff\xda\0\x02\x07\x07\xff\xd9'))
    assert.equal(stripJpeg(stripJpeg(JPEG)!), null)
    assert.equal(stripJpeg(JPEG.slice(0, 14)), null)
  })
  it('attach: eingebettete Dateien, Anhang-Anmerkungen und Collection', async () => {
    const out = await clean(await dirty(), 'attach')
    assert.deepEqual(await has(out, 'AnhangInhalt', 'ZweiterAnhang', 'anhang.txt', 'Collection', 'KommentarText'), [false, false, false, false, true])
    const js = await open(out)
    assert.ok(!Object.keys(await js.getAttachments() ?? {}).length)
    await js.destroy()
  })
  it('scripts: alle Skripte und Startaktionen; Links, Sprungziel und Rest der Kette bleiben', async () => {
    const out = await clean(await dirty(), 'scripts'), t = await raw(out)
    for (const w of ['SkriptBaum', 'SkriptOeffnen', 'SkriptAA', 'SkriptSeite', 'SkriptNext', 'StartProgramm', 'JavaScript', 'Launch']) assert.ok(!t.includes(w), w)
    assert.ok(t.includes('https://example.org/'))
    const js = await open(out)
    assert.equal(await js.getJSActions(), null)
    assert.equal(await js.getPageIndex((await js.getOpenAction() as { dest: never[] }).dest[0]), 1)
    await js.destroy()
  })
  it('scripts: verzweigte und kreisende Ketten, javascript:-Adressen, Skripte in XFA', async () => {
    const { doc, list } = await pages(1), ctx = doc.context, loop = ctx.nextRef()
    ctx.assign(loop, ctx.obj({ S: 'JavaScript', JS: S('Kreis'), Next: [{ S: 'URI', URI: S('https://a.example/') }, loop, { S: 'URI', URI: S('https://b.example/') }] } as never))
    addAnnot(doc, list[0], { Subtype: 'Link', A: loop }); addAnnot(doc, list[0], { Subtype: 'Link', A: loop })
    addAnnot(doc, list[0], { Subtype: 'Link', A: { S: 'URI', URI: S(' JavaScript:alert(1)') } })
    doc.getForm().createTextField('x').addToPage(list[0])
    doc.catalog.AcroForm()!.set(N('XFA'), ctx.register(ctx.flateStream('<xfa><script contentType="x">XfaSkript</script></xfa>')))
    const src = await doc.save({ updateFieldAppearances: false }), out = await clean(src, 'scripts')
    assert.deepEqual(await has(out, 'Kreis', 'alert', 'XfaSkript', 'https://a.example/'), [false, false, false, true])
    assert.equal((await raw(out)).split('https://b.example/').length, 3) // je Link einmal
    const a = annots((await load(out)).getPage(0))[1].lookup(N('A'), PDFDict)
    assert.equal(a.lookup(N('Next'), PDFDict).get(N('URI'))!.toString(), '(https://b.example/)')
  })
  it('comments: Kommentare samt Popups; Felder, Links und Anhänge bleiben', async () => {
    const out = await clean(await dirty(), 'comments')
    assert.deepEqual(await has(out, 'KommentarText', 'VerborgeneAnm', 'FeldWert', 'ZweiterAnhang'), [false, false, true, true])
    assert.deepEqual(annots((await load(out)).getPage(0)).map(a => a.get(N('Subtype'))!.toString()), ['/FileAttachment', '/Link', '/Link'])
  })
  it('marks: Lesezeichen', async () => {
    const out = await clean(await dirty(), 'marks')
    assert.deepEqual(await has(out, 'MarkeEins', 'UseOutlines'), [false, false])
  })
  it('fields: Aussehen steht im Seiteninhalt an gleicher Stelle, Formular entfällt', async () => {
    const src = await dirty(), out = await clean(src, 'fields'), d = await load(out)
    assert.equal(d.catalog.has(N('AcroForm')), false)
    assert.equal(annots(d.getPage(1)).length, 0)
    const js = await open(out), it = (await (await js.getPage(2)).getTextContent()).items as { str: string; transform: number[] }[]
    const v = it.find(x => x.str.includes('FeldWert'))!
    assert.ok(v.transform[4] >= 50 && v.transform[4] < 60 && v.transform[5] > 200 && v.transform[5] < 220, String(v.transform))
    await js.destroy()
  })
  it('fields: veraltete Darstellung wird erneuert, verborgene Felder nicht gezeichnet', async () => {
    const { doc, font, list } = await pages(1), form = doc.getForm()
    const f = form.createTextField('a'); f.setText('Alt'); f.addToPage(list[0], { x: 50, y: 200, width: 100, height: 20, font })
    const h = form.createTextField('h'); h.setText('Verborgen'); h.addToPage(list[0], { x: 50, y: 100, width: 100, height: 20, font })
    form.updateFieldAppearances(font)
    h.acroField.getWidgets()[0].dict.set(N('F'), doc.context.obj(2))
    f.acroField.dict.set(N('V'), S('Neu')); form.acroForm.dict.set(N('NeedAppearances'), doc.context.obj(true))
    const out = await clean(await doc.save({ updateFieldAppearances: false }), 'fields')
    assert.deepEqual((await textOf(out))[0].split(/\s+/), ['Inhalt1', 'Neu'])
    assert.deepEqual(await has(out, 'Verborgen'), [false])
  })
  it('fields: lässt sich ein Wert nicht darstellen, bleibt das Feld stehen und die Seite wird gemeldet', async () => {
    const { doc, font, list } = await pages(2), form = doc.getForm()
    form.createTextField('ok').addToPage(list[0], { x: 50, y: 200, width: 100, height: 20, font })
    const f = form.createTextField('fremd'); f.addToPage(list[1], { x: 50, y: 200, width: 100, height: 20, font })
    form.updateFieldAppearances(font)
    f.acroField.dict.set(N('V'), PDFHexString.fromText('Пример')); form.acroForm.dict.set(N('NeedAppearances'), doc.context.obj(true))
    const r = await cleanPdf(await doc.save({ updateFieldAppearances: false }), ['fields'])
    assert.deepEqual(r.skipped, [1])
    assert.deepEqual((await load(r.bytes)).getForm().getFields().map(x => x.getName()), ['fremd'])
    assert.deepEqual(await has(r.bytes, 'Пример'), [true])
  })
  it('inspect zählt je Art und findet nach dem Bereinigen nichts mehr', { skip: noA }, async () => {
    const src = await dirty(), a = await inspect(src)
    assert.deepEqual({ ...a, meta: 0, hidden: 0 }, { meta: 0, attach: 2, scripts: 6, hidden: 0, invisible: 0, comments: 2, marks: 1, fields: 2 } satisfies Found)
    assert.ok(a.meta >= 8 && a.hidden === 1, JSON.stringify(a))
    const keys = Object.keys(a) as CleanKey[], r = await cleanPdf(src, keys)
    assert.deepEqual(r.skipped, [])
    assert.deepEqual(await inspect(r.bytes), Object.fromEntries(keys.map(k => [k, 0])))
    assert.deepEqual((await textOf(r.bytes)).map(t => t.split(' ')[0]), ['Inhalt1', 'Inhalt2'])
    await noDangling(r.bytes)
  })
  it('hidden: ausgeblendete Ebenen, Inhalt außerhalb und verborgene Anmerkungen; Sichtbares bleibt', { skip: noA }, async () => {
    const { doc, font, list } = await pages(1), ctx = doc.context, p = list[0]
    const on = ctx.register(ctx.obj({ Type: 'OCG', Name: S('EbeneAn') } as never)), off = ctx.register(ctx.obj({ Type: 'OCG', Name: S('EbeneAus') } as never))
    set(doc, 'OCProperties', { OCGs: [on, off], D: { OFF: [off] } })
    const res = p.node.Resources()!
    res.set(N('Properties'), ctx.obj({ An: on, Aus: off, Nicht: { Type: 'OCMD', OCGs: [on, off], P: 'AllOn' } } as never))
    const form = (t: string, oc: PDFRef) => ctx.register(ctx.stream(`BT /F 12 Tf 60 60 Td (${t}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 500], OC: oc, Resources: { Font: { F: font.ref } } }))
    p.node.setXObject(N('FoAn'), form('FormSichtbar', on)); p.node.setXObject(N('FoAus'), form('FormVerborgen', off)); p.node.setFontDictionary(N('F'), font.ref)
    const t = (s: string, y: number) => `BT /F 12 Tf 60 ${y} Td (${s}) Tj ET`
    p.node.addContentStream(ctx.register(ctx.stream(`/OC /An BDC ${t('LageSichtbar', 300)} EMC /OC /Aus BDC ${t('LageVerborgen', 280)} EMC /OC /Nicht BDC ${t('LageNicht', 260)} EMC /FoAn Do /FoAus Do ${t('WeitDraussen', 900)}`)))
    addAnnot(doc, p, { Subtype: 'Square', F: 32, Contents: S('AnmVerborgen') }); addAnnot(doc, p, { Subtype: 'Square', OC: off, Contents: S('AnmEbene') })
    addAnnot(doc, p, { Subtype: 'Square', Rect: [-90, 0, -10, 20], Contents: S('AnmDraussen') }); addAnnot(doc, p, { Subtype: 'Square', Contents: S('AnmBleibt') })
    const r = await cleanPdf(await doc.save(), ['hidden'])
    assert.deepEqual(r.skipped, [])
    assert.deepEqual(await has(r.bytes, 'FormSichtbar', 'LageSichtbar', 'AnmBleibt'), [true, true, true])
    const words = ['FormVerborgen', 'LageVerborgen', 'LageNicht', 'WeitDraussen', 'AnmVerborgen', 'AnmEbene', 'AnmDraussen', 'EbeneAus', 'OCProperties'], left = await has(r.bytes, ...words)
    assert.deepEqual(words.filter((_, i) => left[i]), [])
    assert.deepEqual((await textOf(r.bytes))[0].split(/\s+/), ['Inhalt1', 'LageSichtbar', 'FormSichtbar'])
  })
  it('hidden: verborgene Ebene im Erscheinungsbild einer Anmerkung bleibt ausgeblendet und wird gemeldet', { skip: noA }, async () => {
    const { doc, list } = await pages(2), ctx = doc.context, off = ctx.register(ctx.obj({ Type: 'OCG', Name: S('Aus') } as never))
    set(doc, 'OCProperties', { OCGs: [off], D: { BaseState: 'OFF' } })
    const ap = ctx.register(ctx.stream('/OC /X BDC 0 0 9 9 re f EMC', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: { Properties: { X: off } } }))
    addAnnot(doc, list[1], { Subtype: 'Stamp', AP: { N: ap } })
    const r = await cleanPdf(await doc.save(), ['hidden'])
    assert.deepEqual(r.skipped, [1])
    assert.ok((await load(r.bytes)).catalog.has(N('OCProperties')))
  })
  it('invisible: unsichtbarer Text entfällt, sichtbarer bleibt', { skip: noA }, async () => {
    const { doc, font, list } = await pages(1), p = list[0]
    p.node.setFontDictionary(N('F'), font.ref)
    p.node.addContentStream(doc.context.register(doc.context.stream('BT /F 12 Tf 3 Tr 60 300 Td (OcrText) Tj 0 Tr 0 -20 Td (Danach) Tj ET')))
    const src = await doc.save()
    assert.equal((await inspect(src)).invisible > 0, true)
    const out = await clean(src, 'invisible')
    assert.deepEqual(await has(out, 'OcrText'), [false])
    assert.deepEqual((await textOf(out))[0].split(/\s+/), ['Inhalt1', 'Danach'])
  })
})

const RDF = 'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'
const packet = (inner: string) => `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF ${RDF}>${inner}</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`
const withXmp = async (xml: string | Uint8Array, info = true) => {
  const { doc, list } = await pages(2)
  if (info) { doc.setTitle('AltTitel'); doc.setAuthor('AltAutor'); doc.setProducer('Erzeuger'); doc.setCreationDate(new Date('2024-05-06T07:08:09Z')) }
  list[0].setRotation(degrees(90))
  doc.catalog.set(N('Metadata'), doc.context.register(doc.context.flateStream(typeof xml === 'string' ? new TextEncoder().encode(xml) : xml, { Type: 'Metadata', Subtype: 'XML' })))
  return doc.save()
}
const xmpOf = async (b: Uint8Array) => { const m = (await load(b)).catalog.lookup(N('Metadata')); return m ? Buffer.from(decodePDFRawStream(m as PDFRawStream).decode()).toString('utf8') : null }
const FULL = packet(`<rdf:Description rdf:about="uuid:1" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:p="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" p:Keywords='AltWort' xmp:CreatorTool="Werkzeug">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">AltTitel</rdf:li><rdf:li xml:lang="en">OldTitle</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>AltAutor</rdf:li></rdf:Seq></dc:creator><dc:format>application/pdf</dc:format></rdf:Description>`)

describe('Eigenschaften', () => {
  it('schreibt Info und XMP, liest sie zurück; Sonderzeichen bleiben erhalten, fremde Angaben auch', async () => {
    const src = await withXmp(FULL), p = { title: 'Größe <1> & "2" 😀', author: 'Autor Eins; Autor Zwei', subject: 'Thema\u0007', keywords: 'eins, zwei' }
    const out = await writeProps(src, p), x = (await xmpOf(out))!
    assert.deepEqual((await readProps(out)).props, p)
    assert.ok(!/Alt(Titel|Autor|Wort)|OldTitle|\u0007/.test(x), x)
    assert.ok(x.includes('Werkzeug') && x.includes('application/pdf') && x.includes('&lt;1&gt; &amp; &quot;2&quot;'))
    assert.ok(!/Alt(Titel|Autor|Wort)|OldTitle/.test(await raw(out)))
    const js = await open(out), { info, metadata } = await js.getMetadata()
    assert.equal((info as { Title: string }).Title, p.title)
    assert.equal(metadata.get('dc:title'), p.title)
    assert.deepEqual(metadata.get('dc:creator'), ['Autor Eins', 'Autor Zwei'])
    assert.equal(metadata.get('pdf:keywords'), p.keywords)
    await js.destroy()
  })
  it('unveränderte Angaben behalten ihre Sprachvarianten; leerer Wert löscht; mehrmaliges Speichern wächst nicht', async () => {
    const src = await withXmp(FULL), p = (await readProps(src)).props
    let out = await writeProps(src, { ...p, author: '' })
    assert.ok((await xmpOf(out))!.includes('OldTitle'))
    assert.ok(!(await raw(out)).includes('AltAutor'))
    assert.equal((await load(out)).getAuthor(), undefined)
    for (const t of ['A', 'B']) out = await writeProps(out, { ...p, title: t })
    const len = (await xmpOf(out))!.length
    for (const t of ['D', 'C']) out = await writeProps(out, { ...p, title: t })
    assert.equal((await xmpOf(out))!.length, len)
    assert.equal((await readProps(out)).props.title, 'C')
  })
  it('UTF-16-XMP wird verstanden, unlesbares entfernt, fehlendes nicht angelegt', async () => {
    const p = { title: 'Neu', author: '', subject: '', keywords: '' }
    const wide = await withXmp(new Uint8Array(Buffer.from('\ufeff' + FULL, 'utf16le')))
    assert.ok((await xmpOf(await writeProps(wide, p)))!.includes('>Neu<'))
    for (const bad of [FULL.replace('</rdf:Seq>', ''), 'kein XML', packet('').replace('></rdf:RDF>', '/>')]) assert.equal(await xmpOf(await writeProps(await withXmp(bad), p)), null)
    assert.equal(await xmpOf(await writeProps(await (await pages(1)).doc.save(), p)), null)
  })
  it('Angaben zur Datei; fehlt Info, gilt XMP', async () => {
    const src = await withXmp(FULL), { facts } = await readProps(src)
    assert.deepEqual([facts.pages, facts.width, facts.height, facts.size, facts.producer, facts.version], [2, 500, 400, src.length, 'Erzeuger', '1.7'])
    assert.equal(facts.created!.toISOString(), '2024-05-06T07:08:09.000Z')
    assert.equal(facts.modified, undefined)
    const r = await readProps(await withXmp(FULL, false))
    assert.deepEqual(r.props, { title: 'AltTitel', author: 'AltAutor', subject: '', keywords: 'AltWort' })
    assert.equal(r.facts.creator, 'Werkzeug')
    const out = await readProps(await writeProps(src, r.props))
    assert.ok(Math.abs(out.facts.modified!.getTime() - Date.now()) < 60000)
  })
})
/** Lesbare JPEG-Teile: Kopf mit Segmenten, Bilddaten, Ende */
const seg = (m: number, body: string) => Buffer.concat([Buffer.from([0xff, m, 0, body.length + 2]), Buffer.from(body, 'latin1')])
const scan = Buffer.from([0xff, 0xda, 0, 2, 7, 0xff, 0, 0xff, 0xd0, 7])

describe('Angriffe auf das Aufräumen und Bereinigen', () => {
  const del = async (doc: PDFDocument, gone: number) => { const b = await doc.save({ updateFieldAppearances: false }), l = initialPages(doc.getPageCount()); return applyEdits(b, edits(removePages(l, new Set([l[gone].id])))) }
  const keep = (l: PDFArray, ok: (d: PDFDict) => boolean) => { for (let i = l.size() - 1; i >= 0; i--) if (!ok(l.lookup(i, PDFDict))) l.remove(i) }
  it('Aufteilen: Nachbarfelder derselben Gruppe kommen nicht mit, auch ohne Seitenverweis (P ist freiwillig)', async () => {
    const d = await load(await rich())
    for (const [, o] of d.context.enumerateIndirectObjects()) if (o instanceof PDFDict && o.get(N('Subtype')) === N('Widget')) o.delete(N('P'))
    keep(d.getPage(0).node.Annots()!, a => a.get(N('Subtype')) === N('Widget')) // ohne Links, die Seite 2 mitbrächten
    const [one] = await splitPdf(await d.save({ updateFieldAppearances: false }), [{ pages: [0] }])
    assert.deepEqual(await has(one, 'GeheimWert', 'GeheimNotiz'), [false, false])
    assert.equal(annots((await load(one)).getPage(0)).filter(a => a.get(N('Subtype')) === N('Widget')).length, 2)
  })
  it('Aufteilen: ein Link mit Strukturziel (SD) zieht nicht die Struktur des ganzen Dokuments mit', async () => {
    const d = await load(await rich()), root = d.catalog.lookup(N('StructTreeRoot'), PDFDict).lookup(N('K'), PDFDict).lookup(N('K'), PDFArray)
    addAnnot(d, d.getPage(0), { Subtype: 'Link', A: { S: 'GoTo', D: [d.getPage(0).ref, 'Fit'], SD: [root.get(0), 'Fit'] } })
    const [one] = await splitPdf(await d.save({ updateFieldAppearances: false }), [{ pages: [0] }])
    assert.deepEqual(await has(one, 'GeheimWortlaut', 'GeheimAlt', 'StructElem'), [false, false, false])
    await noDangling(one)
  })
  it('Aufteilen: Links auf leere Seiten und auf Seiten mit gemeinsamem Inhalt treffen, auf nicht übernommene Seiten führen sie nirgendwohin', async () => {
    const doc = await PDFDocument.create(), same = doc.context.register(doc.context.stream('0 0 5 5 re f')), list = Array.from({ length: 5 }, () => doc.addPage([400, 500]))
    for (const i of [0, 1, 2]) list[i].node.set(N('Contents'), same)
    for (const i of [1, 2, 3, 4]) addAnnot(doc, list[0], { Subtype: 'Link', Dest: [list[i].ref, 'Fit'] })
    const src = await doc.save(), [all, some] = await splitPdf(src, [{ pages: [0, 1, 2, 3, 4] }, { pages: [0, 4] }])
    const go = async (b: Uint8Array) => {
      const js = await open(b), out: number[] = []
      for (const a of await (await js.getPage(1)).getAnnotations()) out.push(a.dest?.[0] ? await js.getPageIndex(a.dest[0]) : -1)
      await js.destroy()
      return out
    }
    assert.deepEqual(await go(all), [1, 2, 3, 4])
    assert.deepEqual(await go(some), [-1, -1, -1, 1])
    assert.deepEqual(await go(await mergePdfs([src, src])), [1, 2, 3, 4])
    assert.ok(!(await raw(all)).includes('dmPage'))
  })
  it('Duplizieren: Links der Kopie treffen weiterhin', async () => {
    const { doc, list } = await pages(3)
    addAnnot(doc, list[0], { Subtype: 'Link', Dest: [list[2].ref, 'Fit'] })
    const l = initialPages(3), out = await applyEdits(await doc.save(), edits([l[0], { ...l[0], id: 'kopie' }, l[1], l[2]])), js = await open(out)
    for (const n of [1, 2]) assert.equal(await js.getPageIndex((await (await js.getPage(n)).getAnnotations())[0].dest[0]), 3)
    await js.destroy()
    assert.equal((await raw(out)).split('Inhalt3').length, 2)
    assert.ok(!(await raw(out)).includes('dmPage'))
  })
  it('Wortlaut in Strukturelementen, die nur über den ParentTree erreichbar sind', async () => {
    const { doc, list } = await pages(2), ctx = doc.context
    const lost = ctx.register(ctx.obj({ S: 'P', Pg: list[1].ref, K: 0, ActualText: S('WaiseGeheim') } as never)), ok = ctx.register(ctx.obj({ S: 'P', Pg: list[0].ref, K: 0, ActualText: S('Bleibt') } as never))
    set(doc, 'StructTreeRoot', { K: ok, ParentTree: { Nums: [0, [ok], 1, [lost]] } })
    assert.deepEqual(await has(await del(doc, 1), 'WaiseGeheim', 'Bleibt'), [false, true])
  })
  it('doppelt eingehängte und kreisende Strukturelemente verbleibender Seiten bleiben', async () => {
    const { doc, list } = await pages(2), ctx = doc.context, top = ctx.nextRef()
    const e = ctx.register(ctx.obj({ S: 'P', Pg: list[0].ref, K: 0, ActualText: S('Doppelt'), P: top } as never))
    ctx.assign(top, ctx.obj({ S: 'Document', K: [e, e, top] } as never))
    set(doc, 'StructTreeRoot', { K: top })
    assert.deepEqual(await has(await del(doc, 1), 'Doppelt'), [true])
  })
  it('gemeinsame Ressourcen: Text in Masken gelöschter Seiten geht, von Formularen und Mustern Benutztes bleibt', async () => {
    const { doc, list } = await pages(2), ctx = doc.context
    const fo = (t: string, d = {}) => ctx.register(ctx.stream(t, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], ...d }))
    const res = ctx.nextRef(), own = fo('/Innen Do', { Resources: res })
    ctx.assign(res, ctx.obj({
      ExtGState: { GsA: { SMask: { S: 'Alpha', G: fo('%MaskeEins') } }, GsB: { SMask: { S: 'Alpha', G: fo('%MaskeGeheim') } } },
      XObject: { Innen: fo('/Tief Do'), Tief: fo('%TiefBleibt'), ImP: fo('%MusterBleibt') }, Pattern: { P1: ctx.register(ctx.stream('/ImP Do', { PatternType: 1 })) },
    } as never))
    list[0].node.set(N('Resources'), ctx.obj({ XObject: { Own: own } } as never)); list[0].node.set(N('Contents'), ctx.register(ctx.stream('/Own Do')))
    list[1].node.set(N('Resources'), res); list[1].node.set(N('Contents'), ctx.register(ctx.stream('/GsB gs')))
    const p3 = doc.addPage([400, 500]); p3.node.set(N('Resources'), res); p3.node.set(N('Contents'), ctx.register(ctx.stream('/GsA gs /Pattern cs /P1 scn')))
    assert.deepEqual(await has(await del(doc, 1), 'MaskeGeheim', 'MaskeEins', 'TiefBleibt', 'MusterBleibt'), [false, true, true, true])
  })
  it('XFA wiederholt auch den festen Text gelöschter Seiten', async () => {
    const { doc, list, font } = await pages(2)
    doc.getForm().createTextField('x').addToPage(list[0], { font })
    doc.catalog.AcroForm()!.set(N('XFA'), doc.context.register(doc.context.flateStream('<xfa>XfaSeiteZwei</xfa>')))
    assert.deepEqual(await has(await del(doc, 1), 'XfaSeiteZwei'), [false])
    const b = await doc.save({ updateFieldAppearances: false })
    assert.deepEqual(await has(await applyEdits(b, edits(initialPages(2))), 'XfaSeiteZwei'), [true])
  })
  it('sehr tiefe und kreisende Bäume enden ohne Absturz', async () => {
    const { doc, list } = await pages(2), ctx = doc.context
    let k = ctx.register(ctx.obj({ Names: [S('z'), [list[0].ref, 'Fit']] } as never))
    for (let i = 0; i < 30000; i++) k = ctx.register(ctx.obj({ Kids: [k] } as never))
    set(doc, 'Names', { Dests: k })
    await del(doc, 1)
  })
  it('viele Felder: Löschen und Übernehmen in vertretbarer Zeit', async () => {
    const { doc, list } = await pages(2), ctx = doc.context, refs: PDFRef[] = [], n = 12000
    const ap = ctx.register(ctx.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }))
    for (let i = 0; i < n; i++) refs.push(addAnnot(doc, list[i % 2], { Subtype: 'Widget', FT: 'Tx', T: S('f' + i), V: S('Wert' + i), AP: { N: ap } }))
    set(doc, 'AcroForm', { Fields: refs })
    let t = cpuMs()
    const out = await del(doc, 1)
    assert.ok(cpuMs(t) < 18000, `Löschen: ${cpuMs(t)} ms`)
    assert.deepEqual(await has(out, 'Wert11999', 'Wert11998'), [false, true])
    t = cpuMs()
    await cleanPdf(out, ['fields'])
    assert.ok(cpuMs(t) < 18000, `Übernehmen: ${cpuMs(t)} ms`)
  })
  it('scripts: unvollständiges AA, Ressource namens AA, verzweigte Ketten ohne Aufblähung', async () => {
    const { doc, list } = await pages(1), ctx = doc.context
    set(doc, 'AA', { WC: { S: 'JavaScript', JS: S('SkriptEins') }, WS: ctx.obj(null as never) })
    list[0].node.Resources()!.set(N('ExtGState'), ctx.obj({ AA: { SMask: { S: 'Alpha', G: ctx.register(ctx.stream('%MaskeBleibt')) } } } as never))
    let k = ctx.register(ctx.obj({ S: 'URI', URI: S('https://a.example/') } as never))
    for (let i = 0; i < 40; i++) k = ctx.register(ctx.obj({ S: 'JavaScript', JS: S('Kette'), Next: [k, k] } as never))
    addAnnot(doc, list[0], { Subtype: 'Link', A: k })
    const out = await clean(await doc.save(), 'scripts')
    assert.deepEqual(await has(out, 'SkriptEins', 'Kette', 'MaskeBleibt', 'https://a.example/'), [false, false, true, true])
  })
  it('meta: JPEG mit angehängtem zweitem Bild, Segmenten zwischen den Durchgängen, Vorschaubild und zweitem Filter', async () => {
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\x01\x01Vor'), seg(0xe0, 'JFXX\0Klein'), seg(0xe2, 'MPF\0Zeiger'), seg(0xe2, 'ICC_PROFILE\0Farbe'), seg(0xeb, 'JP C2paAngabe'), seg(0xee, 'Adobe123'), scan, seg(0xfe, 'Mitte'), scan, Buffer.from([0xff, 0xd9]), JPEG])
    const out = Buffer.from(stripJpeg(jpg)!).toString('latin1')
    for (const w of ['Vor', 'JFXX', 'MPF', 'C2pa', 'Mitte', 'Exif']) assert.ok(!out.includes(w), w)
    for (const w of ['JFIF', 'ICC_PROFILE\0Farbe', 'Adobe123']) assert.ok(out.includes(w), w)
    assert.ok(out.endsWith(scan.toString('latin1').repeat(2) + '\xff\xd9'))
    const { doc, list } = await pages(1), im = doc.context.flateStream(JPEG, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })
    im.dict.set(N('Filter'), doc.context.obj(['FlateDecode', 'DCTDecode'])); im.dict.set(N('DecodeParms'), doc.context.obj([null, { ColorTransform: 0 }] as never))
    list[0].node.setXObject(N('Im'), doc.context.register(im))
    const d = await load(await clean(await doc.save(), 'meta')), got = d.getPage(0).node.Resources()!.lookup(N('XObject'), PDFDict).lookup(N('Im')) as PDFRawStream
    assert.equal(got.dict.get(N('Filter'))!.toString(), '/DCTDecode')
    assert.match(got.dict.lookup(N('DecodeParms'))!.toString(), /ColorTransform 0/)
    assert.deepEqual(Buffer.from(got.contents), Buffer.from(stripJpeg(JPEG)!))
  })
  it('fields: Wert ohne Darstellung in einem Feld außerhalb des Feldbaums geht nicht still verloren', async () => {
    const { doc, list } = await pages(2)
    addAnnot(doc, list[1], { Subtype: 'Widget', FT: 'Tx', T: S('lose'), V: S('LoserWert') })
    const r = await cleanPdf(await doc.save(), ['fields'])
    assert.ok((await raw(r.bytes)).includes('LoserWert'))
    assert.deepEqual(r.skipped, [1])
  })
  it('fields: Feldliste mit Verweisen auf fehlende Felder bricht nicht ab', async () => {
    const { doc, font, list } = await pages(1), f = doc.getForm().createTextField('da')
    f.setText('FeldDa'); f.addToPage(list[0], { x: 50, y: 200, width: 100, height: 20, font })
    ;(doc.catalog.AcroForm()!.lookup(N('Fields')) as PDFArray).push(PDFRef.of(9999))
    const { bytes, skipped } = await cleanPdf(await doc.save({ updateFieldAppearances: false }), ['fields'])
    assert.deepEqual(skipped, [])
    assert.ok((await textOf(bytes))[0].includes('FeldDa'))
  })
  it('hidden: verschachtelte Sichtbarkeitsausdrücke werden zügig und richtig ausgewertet', async () => {
    const { doc, list } = await pages(1), ctx = doc.context, on = ctx.register(ctx.obj({ Type: 'OCG', Name: S('An') } as never)), off = ctx.register(ctx.obj({ Type: 'OCG', Name: S('Aus') } as never))
    set(doc, 'OCProperties', { OCGs: [on, off], D: { OFF: [off] } })
    const nest = (e: PDFRef) => { for (let i = 0; i < 40; i++) e = ctx.register(ctx.obj(['And', e, e] as never)); return e }
    addAnnot(doc, list[0], { Subtype: 'Square', Contents: S('AusdruckAn'), OC: { Type: 'OCMD', VE: nest(on) } })
    addAnnot(doc, list[0], { Subtype: 'Square', Contents: S('AusdruckAus'), OC: { Type: 'OCMD', VE: ['Or', nest(off), ['Not', on]] } })
    const t = cpuMs(), { bytes } = await cleanPdf(await doc.save(), ['hidden'])
    assert.ok(cpuMs(t) < 9000)
    assert.deepEqual(await has(bytes, 'AusdruckAn', 'AusdruckAus'), [true, false])
  })
  it('Eigenschaften: Seite ohne MediaBox, verdeckte Stichwörter, bösartiges XMP', async () => {
    const { doc, list } = await pages(1)
    list[0].node.delete(N('MediaBox'))
    assert.equal((await readProps(await doc.save())).facts.pages, 1)
    const x = packet('<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" pdf:Keywords=""><dc:subject><rdf:Bag><rdf:li>AltThema</rdf:li></rdf:Bag></dc:subject></rdf:Description>')
    const src = await withXmp(x, false), p = (await readProps(src)).props
    assert.equal(p.keywords, 'AltThema')
    assert.ok(!(await xmpOf(await writeProps(src, { ...p, keywords: '' })))!.includes('AltThema'))
    for (const bad of ['<!--'.repeat(100000), '<a ' + 'b="1" '.repeat(50000), '<![CDATA['.repeat(50000)]) {
      const t = cpuMs()
      await readProps(await withXmp(bad, false))
      assert.ok(cpuMs(t) < 6000, `${bad.slice(0, 5)} ${cpuMs(t)} ms`)
    }
  })
})
// [/feature:pdfprotect]
