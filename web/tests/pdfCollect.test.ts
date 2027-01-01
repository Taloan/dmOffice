// PDF-Editor: Was gelöscht wurde, darf nicht in der Datei bleiben. Geprüft wird an den Rohdaten der fertigen Datei und mit pdf.js als unabhängigem Leser.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, type PDFObject, type PDFPage, type PDFRawStream, PDFRef, PDFStream, PDFString, StandardFonts } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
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
  it('Auszug: Lesezeichen der übrigen Seiten entfallen samt Titel, auch bei benannten Zielen; Kette und Zahl stimmen', async () => {
    const d = await load(await rich()), ctx = d.context, root = d.catalog.lookup(N('Outlines'), PDFDict), first = root.get(N('First')) as PDFRef, last = root.get(N('Last')) as PDFRef
    // Marke2 (Seite 2) bekommt Untereinträge: einen benannten auf Seite 2, einen auf Seite 3; dazu ein benannter Eintrag oben
    const a = ctx.nextRef(), b = ctx.nextRef(), c = ctx.nextRef()
    ctx.assign(a, ctx.obj({ Title: S('MarkeGeheimBenannt'), Parent: first, Next: b, Dest: S('GeheimZiel') } as never))
    ctx.assign(b, ctx.obj({ Title: S('MarkeEnde'), Parent: first, Prev: a, A: { S: 'GoTo', D: S('ende') } } as never))
    ctx.assign(c, ctx.obj({ Title: S('MarkeWeg'), Parent: root, Prev: last, Dest: S('GeheimZiel') } as never))
    const f = ctx.lookup(first, PDFDict); f.set(N('First'), a); f.set(N('Last'), b); f.set(N('Count'), ctx.obj(2))
    ctx.lookup(last, PDFDict).set(N('Next'), c); root.set(N('Last'), c)
    const src = await d.save({ updateFieldAppearances: false }), list = initialPages(3)
    const out = await applyEdits(src, edits([list[2]], { part: true }))
    assert.deepEqual(await has(out, 'MarkeGeheimBenannt', 'MarkeWeg', 'Geheim', 'Inhalt1'), [false, false, false, false])
    await noDangling(out)
    const js = await open(out), marks = await js.getOutline()
    assert.deepEqual(marks.map(m => [m.title, m.items.map(x => x.title)]), [['Marke2', ['MarkeEnde']], ['Marke3', []]])
    assert.equal(marks[0].dest, null)
    assert.equal(await js.getPageIndex((await js.getDestination('ende'))![0]), 0)
    await js.destroy()
    assert.equal((await load(out)).catalog.lookup(N('Outlines'), PDFDict).get(N('Count'))!.toString(), '3')
    const none = await applyEdits(await rich(), edits([initialPages(3)[0]], { part: true }))
    assert.equal((await load(none)).catalog.has(N('Outlines')), false)
  })
})

// ---- Einzelfälle: Reste gelöschter Seiten und Dinge, die bleiben müssen ----
type Case = { doc: PDFDocument; p1: PDFPage; p2: PDFPage; ctx: PDFDocument['context']; font: Awaited<ReturnType<typeof pages>>['font'] }
const make = async (fn: (c: Case) => void) => { const { doc, font, list } = await pages(2); fn({ doc, font, p1: list[0], p2: list[1], ctx: doc.context }); return doc.save({ updateFieldAppearances: false }) }
const stream = (c: Case, text: string | Uint8Array, d: object = {}) => c.ctx.register(c.ctx.stream(text as string, d as never))
const obj = (c: Case, d: unknown) => c.ctx.register(c.ctx.obj(d as never))
const image = (c: Case, t: string) => stream(c, t, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })
const content = (c: Case, a: string | Uint8Array, b: string) => { c.p1.node.set(N('Contents'), stream(c, a)); c.p2.node.set(N('Contents'), stream(c, b)) }
const share = (c: Case, d: object) => { const r = obj(c, d); c.p1.node.set(N('Resources'), r); c.p2.node.set(N('Resources'), r); return r }
/** Alle Wege, auf denen von zwei Seiten nur die erste in der Zieldatei landet */
const ways: [string, (src: Uint8Array) => Promise<Uint8Array>][] = [
  ['Löschen', s => applyEdits(s, edits([initialPages(2)[0]]))],
  ['Auszug', s => applyEdits(s, edits([initialPages(2)[0]], { part: true }))],
  ['Aufteilen', async s => (await splitPdf(s, [{ pages: [0] }]))[0]],
  ['Anhängen', async s => applyEdits(await make(() => undefined), edits([{ id: 'a', doc: 1, page: 0, rot: 0 }] as Edits['pages'], { others: [s] }))],
  ['Duplizieren', s => { const [a] = initialPages(2); return applyEdits(s, edits([a, { ...a, id: 'dup' }])) }],
]
const gone = (title: string, fn: (c: Case) => void, only = ways) => it(title, async () => {
  const src = await make(fn)
  assert.ok((await raw(src)).includes('Geheim'), 'Prüfdatei ohne Geheimtext')
  for (const [name, run] of only) { const out = await run(src); assert.ok(!(await raw(out)).includes('Geheim'), name + ': Geheimtext steht noch in der Datei'); await noDangling(out) }
})
describe('Reste gelöschter Seiten', () => {
  const removing = ways.slice(0, 2)
  gone('gemeinsames Ressourcenverzeichnis auf allen Wegen', c => { share(c, { XObject: { A: image(c, 'BildA'), B: image(c, 'GeheimBild') } }); content(c, '/A Do', '/B Do') })
  gone('Ebenso am Knoten des Seitenbaums', c => {
    c.doc.catalog.Pages().set(N('Resources'), c.ctx.obj({ XObject: { A: image(c, 'BildA'), B: image(c, 'GeheimBild') } } as never)); c.p1.node.delete(N('Resources')); c.p2.node.delete(N('Resources')); content(c, '/A Do', '/B Do')
  })
  gone('Feldwerte anderer Seiten, Widget ohne Seitenverweis', c => {
    const g = c.ctx.nextRef(), kid = (t: string, v: string) => obj(c, { Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [0, 0, 9, 9], T: S(t), V: S(v), Parent: g }), a = kid('name', 'Offen'), b = kid('gehalt', 'GeheimWert')
    c.ctx.assign(g, c.ctx.obj({ T: S('gruppe'), Kids: [a, b] } as never)); set(c.doc, 'AcroForm', { Fields: [g] })
    c.p1.node.set(N('Annots'), c.ctx.obj([a])); c.p2.node.set(N('Annots'), c.ctx.obj([b]))
  })
  gone('Ziel einer Aktion „Ausblenden“ auf einer anderen Seite', c => {
    const n = obj(c, { Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 9, 9], Contents: S('GeheimNotiz') })
    c.p2.node.set(N('Annots'), c.ctx.obj([n])); addAnnot(c.doc, c.p1, { Subtype: 'Link', A: { S: 'Hide', T: n } })
  })
  gone('XFA, Unterschrift über das Dokument, Artikel, benannte Seiten', c => {
    set(c.doc, 'AcroForm', { Fields: [], XFA: stream(c, 'GeheimXfa') }); set(c.doc, 'Perms', { DocMDP: obj(c, { Type: 'Sig', Name: S('GeheimName') }) })
    const t = c.ctx.nextRef(), b = c.ctx.nextRef(); c.ctx.assign(b, c.ctx.obj({ T: t, N: b, V: b, P: c.p2.ref, R: [0, 0, 9, 9] } as never)); c.ctx.assign(t, c.ctx.obj({ F: b, I: { Title: S('GeheimArtikel') } } as never)); set(c.doc, 'Threads', [t])
    set(c.doc, 'Names', { Pages: { Names: [S('GeheimSeite'), c.p2.ref] } })
  }, removing)
  gone('Weichmaske und Farbraum aus gemeinsamen Ressourcen', c => {
    const mask = stream(c, '(GeheimMaske) Tj', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: {}, Group: { S: 'Transparency' } })
    share(c, { ExtGState: { G1: { ca: 1 }, G2: { SMask: { S: 'Alpha', G: mask } } }, ColorSpace: { C2: ['Separation', 'GeheimFarbe', 'DeviceGray', { FunctionType: 2, Domain: [0, 1], N: 1 }] } }); content(c, '/G1 gs', '/G2 gs /C2 cs')
  })
  gone('Formular und Stempel, die selbst entfallen, halten nichts fest', c => {
    const r = share(c, {}), form = (t: string) => { const f = stream(c, t, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }); c.ctx.lookup(f, PDFStream).dict.set(N('Resources'), r); return f }
    c.ctx.assign(r, c.ctx.obj({ XObject: { A: image(c, 'BildA'), B: image(c, 'GeheimBild'), D: image(c, 'GeheimBild2'), F: form('/B Do') } } as never)); content(c, '/A Do', '/F Do')
    addAnnot(c.doc, c.p2, { Subtype: 'Stamp', AP: { N: form('/D Do') } })
  }, removing)
  gone('Type3-Schrift ohne eigene Ressourcen', c => {
    const f = obj(c, { Type: 'Font', Subtype: 'Type3', CharProcs: { a: stream(c, '9 0 d0 /A Do') } }); share(c, { Font: { T: f }, XObject: { A: image(c, 'BildA'), B: image(c, 'GeheimBild') } }); content(c, '/T 9 Tf (a) Tj', '/B Do')
  })
  gone('Titel, Zusammenfassung und Alternativtext der Struktur', c => {
    const root = c.ctx.nextRef(), sect = obj(c, { S: 'Sect', T: S('GeheimTitel'), A: { O: 'Table', Summary: S('GeheimSumme') }, K: [{ Type: 'MCR', Pg: c.p1.ref, MCID: 0 }, { Type: 'MCR', Pg: c.p2.ref, MCID: 0 }] }), fig = obj(c, { S: 'Sect', Pg: c.p2.ref, K: [obj(c, { S: 'Figure', Alt: S('GeheimAlt') })] })
    c.ctx.assign(root, c.ctx.obj({ Type: 'StructTreeRoot', K: [sect, fig] } as never)); c.doc.catalog.set(N('StructTreeRoot'), root)
  }, removing)
  it('entfernte Anmerkung: Popup ohne Verweis und Ziel einer Aktion', async () => {
    const src = await make(c => {
      const pop = obj(c, { Type: 'Annot', Subtype: 'Popup', Rect: [0, 0, 9, 9], Contents: S('GeheimPopup') }), a = addAnnot(c.doc, c.p1, { Subtype: 'Text', Contents: S('GeheimNotiz'), Popup: pop })
      c.p1.node.Annots()!.push(pop); addAnnot(c.doc, c.p1, { Subtype: 'Link', A: { S: 'Hide', T: a } })
    })
    const id = refId((await load(src)).getPage(0).node.Annots()!.get(0) as PDFRef), out = await applyEdits(src, edits(initialPages(2), { removed: [{ page: 0, id }] }))
    assert.ok(!(await raw(out)).includes('Geheim')); assert.ok((await raw(src)).includes('GeheimPopup'))
  })
  it('geleertes Textfeld verliert auch seinen formatierten Wert', async () => {
    const src = await make(c => { const f = c.doc.getForm().createTextField('x'); f.setText('GeheimAlt'); f.addToPage(c.p1, { x: 9, y: 9, width: 90, height: 20, font: c.font }); f.acroField.dict.set(N('RV'), S('<p>GeheimAlt</p>')) })
    assert.ok(!(await raw(await applyEdits(src, edits(initialPages(2), { forms: { x: '' } })))).includes('GeheimAlt'))
  })
})
describe('Was bleibt, bleibt unverändert', () => {
  const stays = (title: string, fn: (c: Case) => void, ...words: string[]) => it(title, async () => {
    const out = await applyEdits(await make(fn), edits([initialPages(2)[0]]))
    assert.deepEqual(await has(out, ...words), words.map(() => true))
  })
  const latin = (t: string) => Uint8Array.from(Buffer.from(t, 'latin1'))
  stays('Name mit Byte A0', c => { share(c, { XObject: { ['Unit\xc3\xa0']: image(c, 'BildEins') } }); content(c, latin('/Unit\xc3\xa0 Do'), '') }, 'BildEins')
  stays('Inhalt mit /Predictor', c => { share(c, { XObject: { A: image(c, 'BildEins') } }); content(c, '', ''); c.p1.node.set(N('Contents'), c.ctx.register(c.ctx.flateStream('xxxxxxx', { DecodeParms: { Predictor: 12, Columns: 10 } } as never))) }, 'BildEins')
  stays('Formular im Formular, Kachelmuster und Weichmaske ohne eigene Ressourcen', c => {
    const inner = stream(c, '/A Do', { Subtype: 'Form', BBox: [0, 0, 9, 9] }), pat = stream(c, '/B Do', { PatternType: 1, Resources: {} }), mask = stream(c, '/D Do', { Subtype: 'Form', BBox: [0, 0, 9, 9] })
    const outer = stream(c, '/X2 Do', { Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: { XObject: { X2: inner } } })
    share(c, { XObject: { X1: outer, A: image(c, 'BildEins'), B: image(c, 'BildZwei'), D: image(c, 'BildDrei') }, Pattern: { P: pat }, ExtGState: { G: { SMask: { G: mask } } } }); content(c, '/X1 Do /P scn /G gs', '')
  }, 'BildEins', 'BildZwei', 'BildDrei')
  stays('DefaultRGB', c => { share(c, { ColorSpace: { DefaultRGB: ['Separation', 'FarbeStandard', 'DeviceGray', { FunctionType: 2, Domain: [0, 1], N: 1 }] } }); content(c, '1 0 0 rg', '') }, 'FarbeStandard')
  it('Struktur bei doppelten, kreisenden und fehlenden Einträgen, mit und ohne gelöschte Seite', async () => {
    const src = await make(c => {
      const root = c.ctx.nextRef(), d = c.ctx.nextRef(), e = obj(c, { S: 'Figure', Pg: c.p1.ref, Alt: S('BildText'), P: d, K: [0, null, PDFRef.of(9999)] }), k = obj(c, { S: 'P', Pg: c.p1.ref, ActualText: S('Wortlaut'), P: d, K: [1, d] })
      c.ctx.assign(d, c.ctx.obj({ S: 'Document', P: root, K: [e, e, k] } as never)); c.ctx.assign(root, c.ctx.obj({ Type: 'StructTreeRoot', K: d } as never)); c.doc.catalog.set(N('StructTreeRoot'), root)
    })
    for (const l of [initialPages(2), [initialPages(2)[0]]]) assert.deepEqual(await has(await applyEdits(src, edits(l)), 'BildText', 'Wortlaut'), [true, true])
  })
  it('Seite ohne /Type: Nummern stimmen, keine Seite geht verloren', async () => {
    const { doc, list } = await pages(3)
    list[1].node.delete(N('Type'))
    const src = await doc.save(), l = initialPages(3)
    for (const [keepPages, want] of [[l, ['Inhalt1', 'Inhalt2', 'Inhalt3']], [[l[0], l[2]], ['Inhalt1', 'Inhalt3']], [[l[1], l[0]], ['Inhalt2', 'Inhalt1']]] as const) assert.deepEqual(await textOf(await applyEdits(src, edits([...keepPages]))), want)
    assert.deepEqual(await textOf((await splitPdf(src, [{ pages: [1] }]))[0]), ['Inhalt2'])
  })
  it('viele Felder auf gelöschten Seiten sind schnell entfernt', async () => {
    const src = await make(c => { const f = Array.from({ length: 20000 }, (_, i) => obj(c, { Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: S('f' + i), Rect: [0, 0, 9, 9] })); set(c.doc, 'AcroForm', { Fields: f }); c.p2.node.set(N('Annots'), c.ctx.obj(f)) })
    const d = await load(src); d.removePage(1)
    const t = cpuMs(); collect(d)
    assert.ok(cpuMs(t) < 9000)
  })
})

describe('Reste über weitere Verzeichnisse', () => {
  const removing = ways.slice(0, 2)
  gone('eigene, gleich lautende Ressourcen je Seite', c => {
    const x = { A: image(c, 'BildA'), B: image(c, 'GeheimBild') }; for (const p of [c.p1, c.p2]) p.node.set(N('Resources'), c.ctx.obj({ XObject: { ...x } } as never)); content(c, '/A Do', '/B Do')
  })
  gone('Ressourcen, die sich Formulare der Seiten teilen', c => {
    const r = obj(c, { XObject: { A: image(c, 'BildA'), B: image(c, 'GeheimBild') } }), form = (t: string) => stream(c, t, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], Resources: r })
    c.p1.node.set(N('Resources'), c.ctx.obj({ XObject: { F: form('/A Do') } } as never)); c.p2.node.set(N('Resources'), c.ctx.obj({ XObject: { F: form('/B Do') } } as never)); content(c, '/F Do', '/F Do')
  })
  gone('Ressourcen, die zugleich Vorgabe des Formulars sind', c => { const r = share(c, { XObject: { A: image(c, 'BildA'), B: image(c, 'GeheimBild') } }); set(c.doc, 'AcroForm', { Fields: [], DR: r }); content(c, '/A Do', '/B Do') }, removing)
  gone('Private Programmdaten an Seite und Dokument, Prüfdaten der Unterschrift, benannte Medien', c => {
    c.p1.node.set(N('PieceInfo'), c.ctx.obj({ App: { Private: stream(c, 'GeheimFlaeche') } } as never)); set(c.doc, 'PieceInfo', { App: { Private: S('GeheimDaten') } })
    set(c.doc, 'DSS', { Certs: [stream(c, 'GeheimName')] }); set(c.doc, 'Names', { Renditions: { Names: [S('r'), stream(c, 'GeheimVideo')] } })
  }, removing)
  gone('Dokumentteile eines Serienbriefs', c => {
    const root = c.ctx.nextRef(), part = (p: PDFPage, t: string) => { const r = obj(c, { Type: 'DPart', Parent: root, Start: p.ref, DPM: { Name: S(t) } }); p.node.set(N('DPart'), r); return r }
    c.ctx.assign(root, c.ctx.obj({ Type: 'DPart', DParts: [[part(c.p1, 'Offen'), part(c.p2, 'GeheimName')]] } as never)); set(c.doc, 'DPartRoot', { DPartRootNode: root })
  })
  gone('mitkopiertes Feld ohne Widget', c => {
    const g = c.ctx.nextRef(), a = obj(c, { Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [0, 0, 9, 9], T: S('a'), Parent: g }), b = obj(c, { FT: 'Tx', T: S('b'), V: S('GeheimWert'), Parent: g })
    c.ctx.assign(g, c.ctx.obj({ T: S('g'), Kids: [a, b] } as never)); set(c.doc, 'AcroForm', { Fields: [g] }); c.p1.node.set(N('Annots'), c.ctx.obj([a]))
  }, ways.slice(2, 4))
  gone('loses Popup und lose Seite ohne Typ als Ziel', c => {
    addAnnot(c.doc, c.p1, { Subtype: 'Link', A: { S: 'Hide', T: obj(c, { Type: 'Annot', Subtype: 'Popup', Rect: [0, 0, 9, 9], Contents: S('GeheimPopup') }) } })
    addAnnot(c.doc, c.p1, { Subtype: 'Link', Dest: [obj(c, { MediaBox: [0, 0, 9, 9], Contents: stream(c, 'GeheimSeite') }), 'Fit'] })
  })
  gone('Struktur: eigene Eigenschaften, Klassen und nur im Verzeichnis stehende Elemente', c => {
    const root = c.ctx.nextRef(), t = obj(c, { S: 'Table', C: 't1', A: { O: 'UserProperties', P: [{ N: S('x'), V: S('GeheimWert') }] }, K: [{ Type: 'MCR', Pg: c.p1.ref, MCID: 0 }, { Type: 'MCR', Pg: c.p2.ref, MCID: 0 }] })
    c.ctx.assign(root, c.ctx.obj({ Type: 'StructTreeRoot', K: [t], ClassMap: { t1: { O: 'Table', Summary: S('GeheimSumme') } }, ParentTree: { Nums: [0, [t], 1, [obj(c, { S: 'P', Pg: c.p2.ref, ActualText: S('GeheimWort') })]] } } as never)); c.doc.catalog.set(N('StructTreeRoot'), root)
  }, removing)
  gone('Lesezeichen mit Skript im Auszug', c => {
    const root = c.ctx.nextRef(), m = obj(c, { Title: S('GeheimKapitel'), Parent: root, A: { S: 'JavaScript', JS: S('this.pageNum=1') } }); c.ctx.assign(root, c.ctx.obj({ First: m, Last: m, Count: 1 } as never)); c.doc.catalog.set(N('Outlines'), root)
  }, [ways[1]])
  it('entfernte Anmerkung auch bei vorhandenen Seitenvorlagen', async () => {
    const src = await make(c => {
      const a = addAnnot(c.doc, c.p1, { Subtype: 'Text', Contents: S('GeheimNotiz') }); addAnnot(c.doc, c.p1, { Subtype: 'Link', A: { S: 'Hide', T: a } })
      set(c.doc, 'Names', { Templates: { Names: [S('t'), obj(c, { Type: 'Template', MediaBox: [0, 0, 9, 9], Contents: stream(c, 'VorlageInhalt'), Annots: [obj(c, { Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 9, 9], Contents: S('VorlageNotiz') })] })] } })
    })
    const id = refId((await load(src)).getPage(0).node.Annots()!.get(0) as PDFRef), out = await raw(await applyEdits(src, edits(initialPages(2), { removed: [{ page: 0, id }] })))
    assert.ok(!out.includes('Geheim')); assert.ok(out.includes('VorlageInhalt') && out.includes('VorlageNotiz'))
  })
})

describe('Bleibende Seiten in ungewöhnlichen Dateien', () => {
  const one = () => edits([initialPages(2)[0]]), all = () => edits(initialPages(2))
  it('Größe, Drehung und Ressourcen eines Zwischenknotens bleiben erhalten', async () => {
    const src = await make(c => {
      const root = c.doc.catalog.get(N('Pages'))!, mid = obj(c, { Type: 'Pages', Parent: root, Count: 1, Kids: [c.p1.ref], MediaBox: [0, 0, 90, 90], Rotate: 90, Resources: { XObject: { I: image(c, 'BildEins') } } })
      c.p1.node.set(N('Parent'), mid); for (const k of ['MediaBox', 'Resources', 'Rotate']) c.p1.node.delete(N(k)); c.doc.catalog.Pages().set(N('Kids'), c.ctx.obj([mid, c.p2.ref]))
    })
    for (const e of [all(), one()]) { const p = (await load(await applyEdits(src, e))).getPage(0); assert.deepEqual([p.getWidth(), p.getRotation().angle, p.node.Resources()!.has(N('XObject'))], [90, 90, true]) }
  })
  it('falsche Seitenzahl neben Seiten ohne Typ verhindert das Speichern nicht', async () => {
    const src = await make(c => { c.p2.node.delete(N('Type')); c.doc.catalog.Pages().set(N('Count'), c.ctx.obj(1)) })
    assert.deepEqual(await textOf(await applyEdits(src, all())), ['Inhalt1', 'Inhalt2']); assert.deepEqual(await textOf(await applyEdits(src, one())), ['Inhalt1'])
  })
  it('Feld, das selbst Widget der gelöschten Seite ist, bleibt für das Widget der anderen', async () => {
    const src = await make(c => {
      const f = c.ctx.nextRef(), kid = (p: PDFPage) => { const r = obj(c, { Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 9, 9], Parent: f, P: p.ref }); p.node.set(N('Annots'), c.ctx.obj([r])); return r }
      c.ctx.assign(f, c.ctx.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 9, 9], P: c.p2.ref, FT: 'Tx', T: S('name'), V: S('WertBleibt'), Kids: [kid(c.p1), kid(c.p2)] } as never)); set(c.doc, 'AcroForm', { Fields: [f] })
    })
    for (const [, run] of [ways[0], ways[2], ways[3], ways[4]]) assert.deepEqual(await has(await run(src), 'WertBleibt'), [true])
  })
  it('XFA und Unterschrift bleiben, wenn nur eine Seite mit Link dupliziert wird', async () => {
    const src = await make(c => { set(c.doc, 'AcroForm', { Fields: [], XFA: S('XfaBleibt') }); set(c.doc, 'Perms', { DocMDP: obj(c, { Type: 'Sig', Name: S('SigBleibt') }) }); addAnnot(c.doc, c.p1, { Subtype: 'Link', Dest: [c.p2.ref, 'Fit'] }) })
    const [a, b] = initialPages(2); assert.deepEqual(await has(await applyEdits(src, edits([a, { ...a, id: 'dup' }, b])), 'XfaBleibt', 'SigBleibt'), [true, true])
  })
  it('Ressourcen vom Elternknoten trotz eigener, Farbraum über einen Namen, Weichmaske ohne Untertyp, Name über zwei Ströme', async () => {
    const src = await make(c => {
      c.doc.catalog.Pages().set(N('Resources'), c.ctx.obj({ XObject: { I: image(c, 'BildEltern') } } as never))
      const mask = stream(c, '/M Do', { BBox: [0, 0, 9, 9], Group: { S: 'Transparency' } })
      share(c, { XObject: { M: image(c, 'BildMaske'), F12: image(c, 'BildGrenze') }, ExtGState: { G: { SMask: { G: mask } } }, ColorSpace: { CS0: ['Separation', 'FarbeName', 'DeviceGray', { FunctionType: 2, Domain: [0, 1], N: 1 }] }, Shading: { S1: { ShadingType: 2, ColorSpace: 'CS0' } } })
      c.p1.node.set(N('Contents'), c.ctx.obj([stream(c, '/I Do /G gs /S1 sh /F'), stream(c, '12 Do')])); c.p2.node.set(N('Contents'), stream(c, ''))
    })
    assert.deepEqual(await has(await applyEdits(src, one()), 'BildEltern', 'BildMaske', 'FarbeName', 'BildGrenze'), [true, true, true, true])
  })
  it('Schrift mit /Rect und Seite mit überzähligem /Kids', async () => {
    const src = await make(c => { share(c, { Font: { F1: obj(c, { Type: 'Font', Subtype: 'Type1', BaseFont: 'SchriftBleibt', Rect: [0, 0, 1, 1] }) } }); c.p2.node.set(N('Kids'), c.ctx.obj([])); content(c, '/F1 9 Tf', '') })
    const out = await applyEdits(src, all()); assert.deepEqual(await has(out, 'SchriftBleibt'), [true]); assert.equal((await load(out)).getPageCount(), 2)
  })
})

describe('Links und Bäume', () => {
  const at = async (b: Uint8Array, n = 0) => { const d = await load(b), refs = d.getPages().map(p => p.ref), a = d.getPage(n).node.Annots(); return a ? a.asArray().map((_, i) => { const v = a.lookup(i, PDFDict).lookup(N('Dest')); return v instanceof PDFArray ? refs.indexOf(v.get(0) as PDFRef) : -1 }) : [] }
  it('Links auf leere Seiten und Seiten mit gemeinsamem Inhalt treffen nach Aufteilen, Zusammenführen, Anhängen und Duplizieren', async () => {
    const { doc, list } = await pages(5), same = doc.context.register(doc.context.stream('0 0 5 5 re f'))
    list.forEach((p, i) => { if (i < 3) p.node.set(N('Contents'), same); else p.node.delete(N('Contents')) })
    for (const i of [1, 2, 3, 4]) addAnnot(doc, list[0], { Subtype: 'Link', Dest: [list[i].ref, 'Fit'] })
    const src = await doc.save(), l = initialPages(5), [all, some] = await splitPdf(src, [{ pages: [0, 1, 2, 3, 4] }, { pages: [0, 4] }])
    assert.deepEqual(await at(all), [1, 2, 3, 4]); assert.deepEqual(await at(some), [-1, -1, -1, 1])
    assert.deepEqual(await at(await mergePdfs([src, src]), 5), [6, 7, 8, 9])
    const dup = await applyEdits(src, edits([l[0], { ...l[0], id: 'd' }, ...l.slice(1)]))
    assert.deepEqual([await at(dup, 0), await at(dup, 1)], [[2, 3, 4, 5], [2, 3, 4, 5]])
    assert.deepEqual(await at(await applyEdits(await make(() => undefined), edits([...initialPages(2), ...l.map(p => ({ ...p, id: 'x' + p.id, doc: 1 }))], { others: [src] })), 2), [3, 4, 5, 6])
    for (const b of [all, some, dup]) assert.ok(!(await raw(b)).includes('dmPage'))
  })
  gone('Link mit Ziel in der Struktur', c => {
    const root = c.ctx.nextRef(), kid = (p: PDFPage, t: string) => obj(c, { S: 'P', P: root, Pg: p.ref, K: 0, ActualText: S(t) }), a = kid(c.p1, 'Offen'), b = kid(c.p2, 'GeheimWort')
    c.ctx.assign(root, c.ctx.obj({ Type: 'StructTreeRoot', K: [a, b] } as never)); c.doc.catalog.set(N('StructTreeRoot'), root)
    addAnnot(c.doc, c.p1, { Subtype: 'Link', A: { S: 'GoTo', D: [c.p1.ref, 'Fit'], SD: [a, 'Fit'] } })
  }, ways.slice(2, 4))
  it('sehr tief verschachtelte Zielnamen brechen das Speichern nicht ab', async () => {
    const src = await make(c => { let k = obj(c, { Names: [S('z'), [c.p1.ref, 'Fit']] }); for (let i = 0; i < 20000; i++) k = obj(c, { Kids: [k] }); set(c.doc, 'Names', { Dests: k }) })
    assert.deepEqual(await textOf(await applyEdits(src, edits([initialPages(2)[0]]))), ['Inhalt1'])
  })
  it('Seitenvorlagen behalten ihre Bilder aus gemeinsamen Ressourcen', async () => {
    const src = await make(c => {
      const r = share(c, { XObject: { A: image(c, 'BildVorlage'), B: image(c, 'GeheimBild') } }); content(c, '', '/B Do')
      set(c.doc, 'Names', { Templates: { Names: [S('t'), obj(c, { Type: 'Template', MediaBox: [0, 0, 9, 9], Resources: r, Contents: stream(c, '/A Do') })] } })
    })
    assert.deepEqual(await has(await applyEdits(src, edits([initialPages(2)[0]])), 'BildVorlage', 'GeheimBild'), [true, false])
  })
  it('Seite unter einem Knoten, den pdf-lib nicht versteht, bleibt in der Datei', async () => {
    const src = await make(c => {
      const mid = c.ctx.nextRef(); c.ctx.assign(mid, PDFInvalidObject.of(new TextEncoder().encode(`<</Foo 1 0 0/Type/Pages/Parent 2 0 R/Kids[${c.p2.ref}]/Count 1>>`)))
      c.p2.node.set(N('Parent'), mid); c.doc.catalog.Pages().set(N('Kids'), c.ctx.obj([c.p1.ref, mid])); c.p2.node.set(N('Contents'), stream(c, 'SeiteZwei'))
    })
    assert.deepEqual(await has(await applyEdits(src, edits([initialPages(1)[0]])), 'SeiteZwei'), [true])
  })
  it('viele Verzeichnisse und viele Darstellungen ohne eigene Ressourcen sind schnell geprüft', async () => {
    const { doc, list } = await pages(600), ctx = doc.context, im = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['I' + i, ctx.register(ctx.stream('x', { Type: 'XObject', Subtype: 'Image' }))]))
    for (const p of list) {
      p.node.set(N('Resources'), ctx.obj({ XObject: { ...im } } as never))
      for (let i = 0; i < 15; i++) addAnnot(doc, p, { Subtype: 'Stamp', AP: { N: ctx.register(ctx.stream('q Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] })) } })
    }
    const d = await load(await doc.save()); d.removePage(1)
    const t = cpuMs(); collect(d)
    assert.ok(cpuMs(t) < 9000, `${cpuMs(t)} ms`)
  })
})
