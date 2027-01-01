// [feature:pdfconvert]
// PDF-Editor: Schräglage messen (gezeichnete Zeilen mit bekannter Neigung) und die Seite gerade drehen
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject, type PDFPage, PDFRawStream, PDFString } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { collect } from '../src/pdf/collect.ts'
import { asMat, boxOf, dictOf, get, getDict, glyphsOf, numbers, pageBytes, pageRes, quad, streamBytes } from '../src/pdf/content.ts'
import { type Gray, skewOf, straighten, straightenPages } from '../src/pdf/deskew.ts'
import { redactPdf } from '../src/pdf/redact.ts'
import { shrinkPdf } from '../src/pdf/shrink.ts'
import { addTextLayer, applyOcr } from '../src/pdf/textLayer.ts'
import { cpuMs } from './cputime.ts'

const N = (s: string) => PDFName.of(s)
const near = (a: number, b: number, by: number, msg = '') => assert.ok(Math.abs(a - b) <= by, `${msg} ${a} statt ${b}`)
let seed = 7
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
/** Weißes Blatt; ink bekommt die Koordinaten des geraden Blatts, das um deg im Uhrzeigersinn verdreht auf dem Bild liegt */
function sheet(w: number, h: number, deg: number, ink: (x: number, y: number) => boolean, paper = () => 255): Gray {
  const px = new Uint8Array(w * h), c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const dx = x - w / 2, dy = y - h / 2; px[y * w + x] = ink(dx * c + dy * s + w / 2, -dx * s + dy * c + h / 2) ? 30 : paper() }
  return { px, w, h }
}
/** Zeilen aus buchstabenähnlichen Kästen unterschiedlicher Höhe */
function lines(w: number, count: number, top = 120, step = 34) {
  const cells = Array.from({ length: count }, () => Array.from({ length: Math.ceil(w / 11) }, () => { const r = rnd(); return r < 0.16 ? null : [r < 0.5 ? 0 : 6, r > 0.92 ? 21 : 16] }))
  return (x: number, y: number) => {
    const l = Math.floor((y - top) / step), at = y - top - l * step
    if (l < 0 || l >= count || x < 90 || x > w - 90) return false
    const c = cells[l][Math.floor(x / 11)], in11 = x % 11
    return !!c && at >= c[0] && at < c[1] && in11 < 8 && (in11 < 3 || at < c[0] + 3 || at > 13)
  }
}
const ANGLES = [0, 0.3, -0.8, 2.5, -5, 9.5]
test('Neigung von Textseiten: hoch, quer, wenige Zeilen, Tabelle, Randschatten; Genauigkeit 0,1 Grad', () => {
  let slow = 0
  const check = (name: string, g: Gray, want: number) => { const t = cpuMs(), v = skewOf(g); slow = Math.max(slow, cpuMs(t)); near(v, want, 0.1, name) }
  for (const a of ANGLES) {
    check(`hoch ${a}`, sheet(1100, 1550, a, lines(1100, 38)), a)
    check(`quer ${a}`, sheet(1550, 1100, a, lines(1550, 25)), a)
    check(`drei Zeilen ${a}`, sheet(1100, 1550, a, lines(1100, 3, 600)), a)
    const text = lines(1100, 38)
    check(`Tabelle ${a}`, sheet(1100, 1550, a, (x, y) => text(x, y) || (x > 80 && x < 1020 && y > 110 && y < 1412 && ((y - 112) % 34 < 2 || (x - 80) % 235 < 2))), a)
    // Der Rahmen des Scanners liegt gerade, das Blatt darin schief
    const g = sheet(1100, 1550, a, lines(1100, 38), () => 215 + Math.floor(rnd() * 30))
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (x < 30 || y < 40 || y > g.h - 25) g.px[y * g.w + x] = 0
    check(`Rand ${a}`, g, a)
  }
  assert.ok(slow < 6000, `${slow} ms`)
})
test('Seitlich stehende Zeilen und große Bilder', () => {
  const g = sheet(1100, 1550, 2, lines(1100, 38)), px = new Uint8Array(g.px.length)
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) px[(g.w - 1 - x) * g.h + y] = g.px[y * g.w + x]
  near(skewOf({ px, w: g.h, h: g.w }), 2, 0.1)
  const text = lines(1100, 38)
  near(skewOf(sheet(2750, 3875, -1.5, (x, y) => text(x / 2.5, y / 2.5))), -1.5, 0.1)
})
test('Unsicher ergibt 0: leer, winzig, Rauschen, Verlauf, wenige Flecken, beschädigte Angaben', () => {
  const none = () => false
  assert.equal(skewOf(sheet(1100, 1550, 0, none)), 0); assert.equal(skewOf(sheet(20, 20, 0, none)), 0)
  assert.equal(skewOf(sheet(1100, 1550, 0, none, () => Math.floor(rnd() * 256))), 0)
  const px = new Uint8Array(900 * 900)
  for (let y = 0; y < 900; y++) for (let x = 0; x < 900; x++) px[y * 900 + x] = 128 + 60 * Math.sin(x / 41 + Math.sin(y / 67) * 2) + 50 * Math.cos(y / 53 + x / 97)
  assert.equal(skewOf({ px, w: 900, h: 900 }), 0)
  const dots = Array.from({ length: 60 }, () => [rnd() * 1100, rnd() * 1550, 4 + rnd() * 14])
  assert.equal(skewOf(sheet(1100, 1550, 0, (x, y) => dots.some(d => Math.hypot(x - d[0], y - d[1]) < d[2]))), 0)
  assert.equal(skewOf({ px: new Uint8Array(10), w: 500, h: 500 }), 0)
})

async function read(doc: PDFDocument) {
  await doc.flush(); collect(doc)
  const task = getDocument({ data: await doc.save({ updateFieldAppearances: false }), verbosity: 0 }), d = await task.promise, items = (await (await d.getPage(1)).getTextContent()).items as { str: string; transform: number[] }[]
  await task.destroy()
  return items.filter(i => i.str.trim()).map(i => ({ t: i.str, x: i.transform[4], y: i.transform[5], a: Math.atan2(i.transform[1], i.transform[0]) * 180 / Math.PI }))
}
/** Punkt um deg gegen den Uhrzeigersinn um die Mitte der CropBox gedreht */
const turned = (p: PDFPage, deg: number, x: number, y: number) => { const b = p.getCropBox(), cx = b.x + b.width / 2, cy = b.y + b.height / 2, c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c] }

for (const rot of [0, 90]) test(`Schiefer Text steht nach dem Drehen gerade, samt Textebene (Seite ${rot}° gedreht, CropBox verschoben)`, async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([700, 900])
  p.setCropBox(100, 50, 400, 600); p.setRotation(degrees(rot))
  p.drawText('Schief', { x: 200, y: 300, size: 20, rotate: degrees(-3) })
  addTextLayer(doc, p, [{ t: 'Ebene', x: 200, y: 400, w: 60, h: 10, angle: -30, line: 0 }])
  const rep = straighten(doc, p, 3), [layer, text] = await read(doc), [x, y] = turned(p, 3, 200, 300)
  assert.deepEqual(rep, { annots: 0, upright: 0, failed: 0, unchecked: false })
  near(text.a, 0, 1e-4); near(text.x, x, 0.001); near(text.y, y, 0.001); near(layer.a, -27, 1e-4)
  // Eine nach dem Drehen erkannte Ebene bleibt gerade und ersetzt die alte
  addTextLayer(doc, p, [{ t: 'Neu', x: 200, y: 400, w: 60, h: 10, angle: 0, line: 0 }])
  const after = await read(doc)
  assert.deepEqual(after.map(i => i.t), ['Neu', 'Schief']); assert.equal(after[0].a, 0); near(after[0].x, 200, 0.001)
})
test('Überzählige und fehlende Q, offenes BT, unlesbarer Inhalt', async () => {
  for (const [content, unchecked] of [['Q Q BT /F1 9 Tf 100 100 Td (A) Tj ET q q', false], ['q BT /F1 9 Tf 100 100 Td (A) Tj', false], ['Q BT /F1 9 Tf 100 100 Td (A) Tj ET 1.2.3 w', true]] as const) {
    const doc = await PDFDocument.create(), p = doc.addPage([400, 400])
    p.node.set(N('Resources'), doc.context.obj({ Font: { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } } }))
    p.node.set(N('Contents'), doc.context.register(doc.context.stream(content)))
    assert.equal(straighten(doc, p, 5).unchecked, unchecked)
    const [x, y] = turned(p, 5, 100, 100), [a] = await read(doc)
    near(a.a, 5, 1e-4); near(a.x, x, 0.001); near(a.y, y, 0.001)
  }
})
test('Anmerkungen wandern mit, Felder bleiben aufrecht, Muster drehen sich, andere Seiten bleiben unberührt', async () => {
  const doc = await PDFDocument.create(), ctx = doc.context, p = doc.addPage([400, 400]), other = doc.addPage([400, 400])
  const ap = ctx.register(ctx.stream('0 0 10 10 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10] }))
  const add = (d: Record<string, unknown>) => ctx.register(ctx.obj({ Type: 'Annot', Rect: [100, 100, 200, 120], ...d } as never))
  const mark = add({ Subtype: 'Highlight', QuadPoints: [100, 120, 200, 120, 100, 100, 200, 100] }), stamp = add({ Subtype: 'Stamp', AP: { N: ap } }), field = add({ Subtype: 'Widget', T: PDFString.of('f') }), ink = add({ Subtype: 'Ink', InkList: [[100, 100, 200, 120]] })
  p.node.set(N('Annots'), ctx.obj([mark, stamp, field, ink, add({ Subtype: 'Link' }), ctx.obj({ Subtype: 'Square' })]))
  const res = ctx.register(ctx.obj({ Pattern: { P1: { Type: 'Pattern', PatternType: 2, Matrix: [1, 0, 0, 1, 5, 6], Shading: { ShadingType: 2 } } } }))
  for (const q of [p, other]) { q.node.set(N('Resources'), res); q.node.set(N('Contents'), ctx.register(ctx.stream('/Pattern cs /P1 scn 0 0 9 9 re f'))) }
  const before = other.node.toString()
  assert.deepEqual(straighten(doc, p, 10), { annots: 3, upright: 2, failed: 1, unchecked: false })
  const d = (r: typeof mark) => ctx.lookup(r, PDFDict), nums = (r: typeof mark, k: string) => numbers(get(d(r), k))!
  const all = (l: number[], want: number[]) => { assert.equal(l.length, want.length); l.forEach((v, i) => near(v, want[i], 1e-6)) }
  const corners = [[100, 120], [200, 120], [100, 100], [200, 100]].flatMap(([x, y]) => turned(p, 10, x, y)), box = boxOf(corners)
  all(nums(mark, 'QuadPoints'), corners); all(nums(mark, 'Rect'), [box.x0, box.y0, box.x1, box.y1])
  all(numbers((get(d(ink), 'InkList') as PDFArray).lookup(0))!, [...turned(p, 10, 100, 100), ...turned(p, 10, 200, 120)])
  // Der Stempel deckt genau das gedrehte Rechteck: BBox × Matrix ergibt das neue Rect, der Maßstab bleibt
  const form = get(getDict(d(stamp), 'AP'), 'N') as PDFRawStream, q = quad(asMat(get(form.dict, 'Matrix')), 0, 0, 10, 10), b = boxOf(q)
  all(nums(stamp, 'Rect'), [b.x0, b.y0, b.x1, b.y1]); all(q.slice(0, 2), turned(p, 10, 100, 100)); all(q.slice(4, 6), turned(p, 10, 200, 120))
  assert.ok(!(ctx.lookup(ap) as PDFRawStream).dict.has(N('Matrix')))
  const f = nums(field, 'Rect'), c = turned(p, 10, 150, 110)
  all([f[2] - f[0], f[3] - f[1], (f[0] + f[2]) / 2, (f[1] + f[3]) / 2], [100, 20, ...c])
  all(asMat(get(getDict(getDict(pageRes(p), 'Pattern'), 'P1'), 'Matrix')).slice(4), turned(p, 10, 5, 6))
  assert.equal(other.node.toString(), before); all([...asMat(get(getDict(getDict(pageRes(other), 'Pattern'), 'P1'), 'Matrix'))], [1, 0, 0, 1, 5, 6])
})
test('Null Grad ändert nichts, unbrauchbare Winkel werfen; hin und zurück ergibt dieselbe Lage', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 400])
  p.drawText('Wort', { x: 100, y: 100 })
  const at = () => glyphsOf(pageBytes(p), pageRes(p)).map(g => g.quad), was = pageBytes(p), a = at()
  straighten(doc, p, 0); assert.deepEqual(pageBytes(p), was)
  for (const x of [NaN, 90]) assert.throws(() => straighten(doc, p, x), RangeError)
  straighten(doc, p, 7.31); straighten(doc, p, -7.31)
  at().forEach((q, i) => q.forEach((v, k) => near(v, a[i][k], 1e-4)))
})

/** Feld BBox × Matrix einer Darstellung: Weicht es vom Rect ab, streckt der Betrachter die Darstellung */
const formQuad = (o: PDFObject | undefined) => { const d = dictOf(o)!, b = numbers(get(d, 'BBox'))!; return quad(asMat(get(d, 'Matrix')), b[0], b[1], b[2], b[3]) }
const fits = (a: PDFDict, o: PDFObject | undefined, msg: string) => { const b = boxOf(formQuad(o)), r = numbers(get(a, 'Rect'))!; [b.x0, b.y0, b.x1, b.y1].forEach((v, i) => near(r[i], v, 1e-3, msg)) }
const load = (b: Uint8Array) => PDFDocument.load(b, { updateMetadata: false })
test('Darstellungen werden nicht gestreckt: zweimal gedreht, schon gedrehter Stempel, mehrere Zustände', async () => {
  const doc = await PDFDocument.create(), ctx = doc.context, p = doc.addPage([600, 800]), rad = 30 * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad)
  const form = (bbox: number[], matrix?: number[]) => ctx.register(ctx.stream('0 0 400 12 re f', { Type: 'XObject', Subtype: 'Form', BBox: bbox, ...(matrix ? { Matrix: matrix } : {}) }))
  const annot = (d: Record<string, unknown>) => { const a = ctx.obj({ Type: 'Annot', ...d } as never) as unknown as PDFDict; return { a, ref: ctx.register(a) } }
  const mark = annot({ Subtype: 'Highlight', Rect: [100, 400, 500, 412], QuadPoints: [100, 412, 500, 412, 100, 400, 500, 400], AP: { N: form([0, 0, 400, 12]) } })
  const tilt = boxOf(quad([c, s, -s, c, 0, 0], 0, 0, 100, 40)), stamp = annot({ Subtype: 'Stamp', Rect: [200 + tilt.x0, 200 + tilt.y0, 200 + tilt.x1, 200 + tilt.y1], AP: { N: form([0, 0, 100, 40], [c, s, -s, c, 0, 0]) } })
  const both = annot({ Subtype: 'Stamp', Rect: [100, 100, 200, 140], AS: 'An', AP: { N: { An: form([0, 0, 100, 40]), Aus: form([0, 0, 50, 50], [c, s, -s, c, 0, 0]), Leer: form([0, 0, 0, 0]) }, D: form([0, 0, 100, 40]) } })
  const bare = annot({ Subtype: 'Highlight', Rect: [98, 598, 502, 614], QuadPoints: [100, 612, 500, 612, 100, 600, 500, 600] }), note = annot({ Subtype: 'FreeText', Rect: [100, 500, 300, 540], CL: [50, 450, 100, 520] })
  p.node.set(N('Annots'), ctx.obj([mark, stamp, both, bare, note].map(x => x.ref)))
  const state = (k: string) => get(getDict(getDict(both.a, 'AP'), 'N'), k), n = (x: typeof mark) => get(getDict(x.a, 'AP'), 'N')
  straighten(doc, p, 3)
  for (const [x, w] of [[mark, 'Markierung'], [stamp, 'Stempel']] as const) fits(x.a, n(x), w)
  // Form und Größe des Stempels bleiben: Seitenlängen 100 × 40
  const q = formQuad(n(stamp)); near(Math.hypot(q[2] - q[0], q[3] - q[1]), 100, 1e-6); near(Math.hypot(q[4] - q[2], q[5] - q[3]), 40, 1e-6)
  straighten(doc, p, -3)
  for (const [x, w] of [[mark, 'Markierung zurück'], [stamp, 'Stempel zurück']] as const) fits(x.a, n(x), w)
  const r = numbers(get(mark.a, 'Rect'))!; [100, 400, 500, 412].forEach((v, i) => near(r[i], v, 1e-4))
  const s2 = numbers(get(stamp.a, 'Rect'))!; near(s2[2] - s2[0], tilt.x1 - tilt.x0, 1e-4); near(s2[3] - s2[1], tilt.y1 - tilt.y0, 1e-4)
  // Verschieden geformte Zustände teilen sich ein Rechteck
  for (const o of [state('An'), state('Aus'), get(getDict(both.a, 'AP'), 'D')]) fits(both.a, o, 'Zustand')
  // Ohne Darstellung wächst das Rechteck nicht mit
  const b2 = numbers(get(bare.a, 'Rect'))!; [98, 598, 502, 614].forEach((v, i) => near(b2[i], v, 2.001))
  assert.ok(numbers(get(note.a, 'Rect'))![2] >= 300)
})

/** Vier Seiten mit Text; ohne Q am Ende, mit Kommentar, eine mit unlesbaren Ressourcen */
async function several() {
  const doc = await PDFDocument.create(), ctx = doc.context, font = { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } }, texts = ['q BT /F1 20 Tf 100 200 Td (Eins) Tj ET', 'BT /F1 20 Tf 100 200 Td (Zwei) Tj ET', 'BT /F1 20 Tf 100 200 Td (Drei) Tj ET', 'BT /F1 20 Tf 100 200 Td (Vier) Tj ET']
  for (const [i, t] of texts.entries()) {
    const p = doc.addPage([400, 400])
    p.node.set(N('Resources'), ctx.register(ctx.obj({ Font: font, ...(i === 2 ? { ExtGState: { ZZKAPUTT: 1 } } : {}) }))); p.node.set(N('Contents'), ctx.register(ctx.stream(t)))
  }
  doc.getPage(3).node.set(N('Annots'), ctx.obj([{ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of('Notiz') }]))
  // Gültige Länge, aber kein Objekt mehr: pdf-lib behält so etwas als unlesbares Objekt
  const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1'), at = raw.lastIndexOf('obj', raw.indexOf('ZZKAPUTT')) + 3, end = raw.indexOf('endobj', at)
  return { bytes: new Uint8Array(Buffer.from(raw.slice(0, at) + '\n' + '<< /Font ('.padEnd(end - at - 2) + '\n' + raw.slice(end), 'latin1')), texts }
}
test('straightenPages: mehrere Seiten, unlesbare Seite gemeldet, übriger Inhalt gleich, Datei öffnet wieder', async () => {
  const { bytes, texts } = await several(), given = bytes.slice()
  const r = await straightenPages(bytes, new Map([[0, 3], [2, 4], [3, -5]]))
  assert.deepEqual(bytes, given); assert.deepEqual(r.failed, [2]); assert.equal(r.upright, 1)
  const doc = await load(r.bytes), page = (i: number) => Buffer.from(pageBytes(doc.getPage(i))).toString('latin1')
  assert.equal(doc.getPageCount(), 4)
  for (const i of [1, 2]) assert.equal(page(i).trimEnd(), texts[i])
  for (const [i, deg] of [[0, 3], [3, -5]]) {
    assert.ok(page(i).includes(texts[i])); assert.deepEqual(doc.getPage(i).getSize(), { width: 400, height: 400 })
    const g = glyphsOf(pageBytes(doc.getPage(i)), pageRes(doc.getPage(i))), [x, y] = turned(doc.getPage(i), deg, 100, 200)
    assert.equal(g.length, 4); near(Math.atan2(g[0].quad[3] - g[0].quad[1], g[0].quad[2] - g[0].quad[0]) * 180 / Math.PI, deg, 1e-3); assert.ok(Math.hypot(g[0].x - x, g[0].y - y) < 8)
  }
  const task = getDocument({ data: r.bytes.slice(), verbosity: 0 }), d = await task.promise, read = async (i: number) => ((await (await d.getPage(i)).getTextContent()).items as { str: string }[]).map(x => x.str).join('')
  assert.equal(d.numPages, 4); assert.deepEqual([await read(1), await read(2), await read(4)], ['Eins', 'Zwei', 'Vier'])
  await task.destroy()
})
test('straightenPages: Abbruch vorher und zwischen zwei Seiten', async () => {
  const { bytes } = await several(), stop = new AbortController()
  await assert.rejects(straightenPages(bytes, new Map([[0, 1]]), AbortSignal.abort()), { name: 'AbortError' })
  const angles = new Map([[0, 1], [1, 1]]), seen: number[] = []
  angles[Symbol.iterator] = function* () { for (const e of Map.prototype.entries.call(this) as Iterable<[number, number]>) { seen.push(e[0]); stop.abort(); yield e } } as never
  await assert.rejects(straightenPages(bytes, angles, stop.signal), { name: 'AbortError' }); assert.deepEqual(seen, [0])
})
/** Kopf eines JPEG, dahinter die Bildpunkte unverdichtet: So laufen die Wege für Fotos ohne Browser und ohne Verlust */
const codec = {
  encode: async (p: { data: ArrayLike<number>; width: number; height: number }) => { const n = p.width * p.height, b = new Uint8Array(25 + 3 * n); b.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, p.height >> 8, p.height & 255, p.width >> 8, p.width & 255, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0, 0xff, 0xda, 0, 2]); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) b[25 + 3 * i + c] = p.data[4 * i + c]; return b },
  decode: async (b: Uint8Array) => { const h = b[7] << 8 | b[8], w = b[9] << 8 | b[10], data = new Uint8Array(w * h * 4).fill(255); for (let i = 0; i < w * h; i++) data.set(b.subarray(25 + 3 * i, 28 + 3 * i), 4 * i); return { data, width: w, height: h } },
}
test('Ausrichten, Textebene, Verkleinern, Schwärzen nacheinander: Lagen passen, nur der Bereich verschwindet', async () => {
  const doc = await PDFDocument.create(), ctx = doc.context, p = doc.addPage([700, 900]), W = 1000, H = 1500, px = new Uint8Array(W * H * 3)
  for (let i = 0, x = 1; i < px.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; px[i] = 120 + (x >>> 8) % 120 }
  p.setCropBox(100, 50, 400, 600)
  const im = ctx.register(ctx.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }))
  p.node.set(N('Resources'), ctx.obj({ XObject: { Im: im } })); p.node.set(N('Contents'), ctx.register(ctx.stream('q 400 0 0 600 100 50 cm /Im Do Q')))
  const word = (t: string, x: number, y: number) => ({ t, x, y, w: 160, h: 28, c: 90, b: 1, p: 1, l: y })
  let b = (await straightenPages(await doc.save(), new Map([[0, 2]]))).bytes
  b = (await applyOcr(b, [{ page: 0, ocr: { width: 800, height: 1200, words: [word('Oben', 100, 100), word('Geheim', 300, 100), word('Unten', 100, 900)] } }])).bytes
  const marks = async (x: Uint8Array) => { const d = (await load(x)).getPage(0); return glyphsOf(pageBytes(d), pageRes(d)).filter(g => !g.space) }, first = await marks(b)
  // Bild 800 × 1200 auf 400 × 600 Punkt: Das Wort steht bei x 100/2, von oben 100/2
  near(first[0].x, 150, 0.1); assert.ok(first[0].y < 600 && first[0].y + first[0].h > 586, String(first[0].y))
  const s = await shrinkPdf(b, { dpi: 72, quality: 0.7 }, { decode: codec.decode, encodeJpeg: codec.encode })
  assert.equal(s.images.changed, 1); assert.deepEqual((await marks(s.bytes)).map(g => g.quad), first.map(g => g.quad))
  const hide = first.slice(4, 10), x0 = Math.min(...hide.map(g => g.x)), y0 = Math.min(...hide.map(g => g.y)), rect = { x: x0, y: y0, w: Math.max(...hide.map(g => g.x + g.w)) - x0, h: Math.max(...hide.map(g => g.y + g.h)) - y0 }
  const r = await redactPdf(s.bytes, [{ page: 0, rects: [rect] }], { decodeJpeg: codec.decode, encodeJpeg: codec.encode }), left = await marks(r.bytes)
  assert.deepEqual(r.report.asImage, []); assert.equal(r.report.images, 1); assert.deepEqual(r.report.left, [])
  assert.equal(left.map(g => g.uni).join(''), 'ObenUnten')
  const keep = [...first.slice(0, 4), ...first.slice(10)]; left.forEach((g, i) => g.quad.forEach((v, k) => near(v, keep[i].quad[k], 0.02)))
  // Das Bild liegt unverändert um 2 Grad gedreht; geschwärzt sind nur die Punkte unter dem Bereich
  const end = await load(r.bytes), node = end.getPage(0), pics = [s.bytes, r.bytes].map(async x => { const d = await load(x); return d.context.enumerateIndirectObjects().map(e => e[1]).filter((o): o is PDFRawStream => o instanceof PDFRawStream && get(o.dict, 'Subtype') === N('Image')) }), [[a], [z]] = await Promise.all(pics)
  const size = (o: PDFRawStream) => [get(o.dict, 'Width'), get(o.dict, 'Height')].map(String)
  assert.deepEqual(size(a), size(z)); assert.equal(get(a.dict, 'Filter'), N('DCTDecode')); assert.ok(+size(a)[0] <= 401)
  const pixels = (o: PDFRawStream) => get(o.dict, 'Filter') === N('DCTDecode') ? o.contents.subarray(25) : streamBytes(o), A = pixels(a), Z = pixels(z), w = +size(a)[0], h = +size(a)[1]
  let off = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = 3 * (y * w + x); if (A[k] === Z[k] && A[k + 1] === Z[k + 1] && A[k + 2] === Z[k + 2]) continue; off++; const [u, v] = turned(node, 2, 100 + (x + 0.5) / w * 400, 650 - (y + 0.5) / h * 600); assert.ok(u > rect.x - 5 && u < rect.x + rect.w + 5 && v > rect.y - 5 && v < rect.y + rect.h + 5, `${u} ${v}`) }
  near(off / (rect.w * rect.h * w * h / 240000), 1, 0.25, 'Fläche')
})
// [/feature:pdfconvert]
