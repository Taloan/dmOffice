// [feature:pdfprotect]
// Schwärzen: Der Inhalt muss aus der Datei verschwinden, alles Übrige an seinem Platz bleiben. Jeder Test baut seine PDF selbst;
// Gegenprobe für Text und Lage ist pdf.js, für das Entfernen die Suche in allen entpackten Strömen.
// Aufruf: cd web && node --experimental-strip-types --test --test-force-exit tests/pdfRedact.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, type PDFObject, PDFRawStream, PDFRef, PDFStream, PDFString, StandardFonts } from 'pdf-lib'
import { ContentError, decode, glyphsOf, pageBytes, pageGlyphs, parseContent, streamBytes, uniOf } from '../src/pdf/content.ts'
import { type Area, redactPdf, RedactError, type RedactEnv, leftInside, sameLook, stripHidden } from '../src/pdf/redact.ts'
import { collect } from '../src/pdf/collect.ts'
import { cleanPdf } from '../src/pdf/clean.ts'
import { cpuMs } from './cputime.ts'

const N = (s: string) => PDFName.of(s)
type Lit = Record<string, unknown>
const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1')
const HELV = { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }

/** Dokument mit Seiten aus rohem Inhalt; res bekommt das Dokument, um Objekte anzulegen */
async function make(contents: (string | string[])[], res: (doc: PDFDocument) => Lit = () => ({}), after?: (doc: PDFDocument) => void | Promise<void>, page: Lit = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false }), ctx = doc.context, r = res(doc)
  const fonts = { F1: ctx.register(ctx.obj(HELV)), ...(r.Font as Lit) }
  for (const c of contents) {
    const p = doc.addPage([400, 400])
    p.node.set(N('Resources'), ctx.obj({ ...r, Font: fonts } as never))
    p.node.set(N('Contents'), ctx.obj([c].flat().map(s => ctx.register(ctx.flateStream(s))) as never))
    for (const [k, v] of Object.entries(page)) p.node.set(N(k), ctx.obj(v as never))
  }
  await after?.(doc)
  return doc.save({ updateFieldAppearances: false })
}
/** Alles, was in der Datei steht: Rohbytes, alle entpackten Ströme und alle Zeichenketten */
async function everything(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), out = [latin(bytes)]
  const walk = (o: PDFObject | undefined, depth = 0) => {
    if (o instanceof PDFString || o instanceof PDFHexString) { out.push(o.decodeText(), latin(o.asBytes())) }
    else if (o instanceof PDFDict) o.entries().forEach(([k, v]) => { out.push(k.decodeText()); walk(v, depth + 1) })
    else if (o instanceof PDFArray) o.asArray().forEach(v => walk(v, depth + 1))
    else if (o instanceof PDFStream) {
      walk(o.dict)
      let b: Uint8Array
      try { b = decode(o.dict, o.getContents()).bytes } catch { continue_(); return }
      out.push(latin(b))
      try { for (const op of parseContent(b)) { op.args.forEach(a => walk(a)); if (op.op === 'TJ') out.push((op.args[0] as PDFArray).asArray().map(x => x instanceof PDFHexString ? latin(x.asBytes()) : '').join('')) } } catch { /* kein Seiteninhalt */ }
    }
  }
  const continue_ = () => { /* Bildverfahren: nichts zu entpacken */ }
  for (const [, o] of doc.context.enumerateIndirectObjects()) walk(o)
  return out.join('\n')
}
async function gone(bytes: Uint8Array, ...words: string[]) { const all = (await everything(bytes)).toLowerCase(); for (const w of words) assert.ok(!all.includes(w.toLowerCase()), `„${w}“ steht noch in der Datei`) }

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
interface Piece { str: string; x: number; y: number }
async function js(bytes: Uint8Array, page = 0): Promise<Piece[]> {
  const d = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }).promise
  const c = await (await d.getPage(page + 1)).getTextContent()
  const out = c.items.flatMap(i => 'str' in i && i.str.trim() ? [{ str: i.str, x: i.transform[4] as number, y: i.transform[5] as number }] : [])
  await d.destroy()
  return out
}
const load = (b: Uint8Array) => PDFDocument.load(b, { updateMetadata: false })
const glyphs = async (b: Uint8Array, page = 0) => { const d = await load(b); return pageGlyphs(d, d.getPages()[page]) }
const content = async (b: Uint8Array, page = 0) => latin(pageBytes((await load(b)).getPages()[page]))
const text = async (b: Uint8Array, page = 0) => (await glyphs(b, page)).map(g => g.uni).join('')
/** Bereich um das n-te Vorkommen eines Worts */
async function around(b: Uint8Array, word: string, page = 0, nth = 0): Promise<Area> {
  const g = await glyphs(b, page), all = g.map(x => x.uni || '\0').join('')
  let at = -1
  for (let i = 0; i <= nth; i++) at = all.indexOf(word, at + 1)
  assert.ok(at >= 0, `„${word}“ nicht gefunden`)
  const p = g.slice(at, at + word.length), x0 = Math.min(...p.map(q => q.x)), y0 = Math.min(...p.map(q => q.y)), x1 = Math.max(...p.map(q => q.x + q.w)), y1 = Math.max(...p.map(q => q.y + q.h))
  return { page, rects: [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }] }
}
/** Alle nicht geschwärzten Zeichen stehen, wo sie standen (Reihenfolge des Inhalts) */
async function stays(before: Uint8Array, after: Uint8Array, without: string, page = 0) {
  const a = await glyphs(before, page), b = await glyphs(after, page), at = a.map(g => g.uni || '\0').join('').indexOf(without)
  const rest = [...a.slice(0, at), ...a.slice(at + without.length)]
  assert.equal(b.map(g => g.uni).join(''), rest.map(g => g.uni).join(''))
  rest.forEach((g, i) => assert.ok(Math.hypot(g.x - b[i].x, g.y - b[i].y) < 0.1, `Zeichen ${i} „${g.uni}“ um ${Math.hypot(g.x - b[i].x, g.y - b[i].y)} verschoben`))
}
/** Zeichnet nichts, meldet aber, womit es aufgerufen wurde */
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64'))
const fake = (calls: { page: number; dpi: number; bytes: Uint8Array }[] = []): RedactEnv => ({ raster: async (bytes, page, _r, dpi) => { calls.push({ page, dpi, bytes }); return { png: PNG, width: 100, height: 100 } } })
async function falls(b: Uint8Array, a: Area[], why: string) {
  await assert.rejects(redactPdf(b, a), (e: RedactError) => e instanceof RedactError && e.code === 'raster' && (assert.equal(e.why, why), true))
  const r = await redactPdf(b, a, fake())
  assert.deepEqual(r.report.asImage, [{ page: a[0].page, why }])
  return r
}

// ---------------------------------------------------------------- Zerleger
test('Zerleger: Zahlen, Zeichenketten, Wörterbücher, „0 1 0 RG“ ist kein Verweis', () => {
  const ops = parseContent(Buffer.from('0 1 0 RG % Kommentar\n(a\\(b\\)\\101\\\r\nc(d)) Tj <4 1 4> Tj [(x)-.5 +3 4.]TJ /Span<</ActualText(z)/N[1 true null]>>BDC\nT*(q)\' 1 2(r)"'))
  assert.deepEqual(ops.map(o => o.op), ['RG', 'Tj', 'Tj', 'TJ', 'BDC', 'T*', "'", '"'])
  assert.equal(latin((ops[1].args[0] as PDFHexString).asBytes()), 'a(b)Ac(d)')
  assert.equal(latin((ops[2].args[0] as PDFHexString).asBytes()), 'A@')
  assert.equal(String(ops[3].args[0]), '[ <78> -0.5 3 4 ]')
  for (const bad of ['(offen Tj', '<zz> Tj', '1.2.3 w', '[1 2 TJ', ') Tj', '<</A 1 BDC']) assert.throws(() => parseContent(Buffer.from(bad)), ContentError, bad)
})
test('Zerleger: Bild im Strom endet nicht am ersten EI in den Daten', () => {
  const ops = parseContent(Buffer.from('q BI /W 8 /H 1 /BPC 8 /CS /G ID ab EI cd\nEI Q BI /W 4 /H 1 /F /AHx /CS /G ID 00 EI 11> EI Q', 'latin1'))
  assert.deepEqual(ops.map(o => o.op), ['q', 'BI', 'Q', 'BI', 'Q'])
  assert.equal(latin(ops[1].inline!.data), 'ab EI cd')
})
test('Prädiktoren und Zeichennamen', async () => {
  const ctx = (await PDFDocument.create()).context, un = (d: Lit, b: number[]) => [...streamBytes(ctx.flateStream(new Uint8Array(b), { DecodeParms: d } as never))]
  assert.deepEqual(un({ Predictor: 15, Columns: 3 }, [1, 1, 1, 1, 2, 1, 1, 1, 4, 1, 0, 0, 3, 2, 2, 2]), [1, 2, 3, 2, 3, 4, 3, 3, 4, 3, 5, 6])
  assert.deepEqual(un({ Predictor: 2, Columns: 4 }, [1, 1, 1, 1]), [1, 2, 3, 4])
  assert.deepEqual(un({ Predictor: 2, Columns: 4, BitsPerComponent: 4 }, [0x11, 0x1f]), [0x12, 0x32])
  assert.deepEqual(['Adieresis', 'germandbls', 'uni00E4', 'f_i', 'a.sc', 'Scaron', 'Gcommaaccent', 'g17'].map(uniOf), ['Ä', 'ß', 'ä', 'fi', 'a', 'Š', 'Ģ', ''])
})
test('Lage der Zeichen stimmt mit pdf.js überein (Tc, Tw, Tz, Ts, TL, Schriften, Formular)', async () => {
  const b = await make(['BT /F1 12 Tf 1 Tc 5 Tw 90 Tz 14 TL 50 300 Td (Eins zwei) Tj 200 0 Td (Rechts) Tj -200 -30 TD (Drei) Tj T* [(Vi) -2000 (er)] TJ 2 1 (Neu) " ET q .5 0 0 .5 20 40 cm /Fm Do Q'], doc => ({
    XObject: { Fm: doc.context.register(doc.context.flateStream('BT /F2 20 Tf 1 0 .2 1 10 10 Tm (Formular) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 300], Matrix: [1, 0, 0, 1, 5, 5], Resources: { Font: { F2: { ...HELV, BaseFont: 'Times-Bold' } } } } as never)) },
  }))
  const g = await glyphs(b), all = g.map(x => x.uni).join('')
  for (const p of (await js(b)).filter(p => /^\p{L}/u.test(p.str))) {
    const at = all.indexOf(p.str.split(' ')[0])
    assert.ok(at >= 0, p.str); assert.ok(Math.abs(g[at].x - p.x) < 1.5, `${p.str}: ${g[at].x} / ${p.x}`)
  }
  assert.equal(all, 'Eins zweiRechtsDreiVierNeuFormular')
})

// ---------------------------------------------------------------- Text
test('Tj: Wort verschwindet, die übrigen Zeichen bleiben stehen; EINE Lücke', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Vor Geheimwort nach) Tj ( weiter) Tj ET'])
  const { bytes, report } = await redactPdf(b, [await around(b, 'Geheimwort')])
  await gone(bytes, 'Geheimwort', 'eheimwor'); await stays(b, bytes, 'Geheimwort')
  assert.equal(report.glyphs, 10); assert.deepEqual(report.left, []); assert.deepEqual(report.asImage, [])
  const c = await content(bytes), tj = /\[(.*?)\] TJ/.exec(c)![1]
  assert.equal(tj.replace(/<[^>]*>/g, '').trim().split(/\s+/).length, 1, tj)
  const was = await js(b), now = await js(bytes)
  assert.ok(now.map(p => p.str).join('').includes('nach'))
  assert.ok(Math.abs(was[0].x - now[0].x) < 0.1)
  assert.match(c, /q 0 g .* re f Q\s*$/)
})
test('Einzeln gesetzte Zeichen: Positionen des Worts bleiben nicht zurück', async () => {
  const word = 'Geheim', xs = [80, 89, 95.7, 102.4, 109, 111.7]
  const b = await make([`BT /F1 12 Tf 1 0 0 1 50 300 Tm (Vor) Tj ${[...word].map((c, i) => `0.0${i + 1} Tc 1 0 0 1 ${xs[i]} 300 Tm (${c}) Tj`).join(' ')} 0 Tc 1 0 0 1 130 300 Tm (nach) Tj ET BT /F1 12 Tf 50 200 Td ${[...word].map(c => `(${c}) Tj 11 0 Td`).join(' ')} (Rest) Tj ET`])
  const a1 = await around(b, 'Geheim'), a2 = await around(b, 'Geheim', 0, 1)
  const { bytes } = await redactPdf(b, [a1, a2]), c = await content(bytes)
  for (const s of ['95.7', '102.4', '0.03 Tc', '11 0 Td']) assert.ok(!c.includes(s), s)
  assert.equal((c.match(/Tm|Td/g) ?? []).length, 3, c)
  const g = await glyphs(bytes), o = await glyphs(b)
  assert.equal(g.map(x => x.uni).join(''), 'VornachRest')
  assert.ok(Math.abs(g[3].x - 130) < 0.01); assert.ok(Math.abs(g[7].x - o[o.length - 4].x) < 0.01)
})
test("' und \" zerlegt, TL aus TD bleibt, TJ-Zahlen und gedrehter Text", async () => {
  const b = await make(["BT /F1 10 Tf 50 350 Td 0 -12 TD (Zeile eins) Tj (Zeile Kennwort) ' 3 1 (Kennwort zwei) \" [(Kenn) 50 (wort) -30 (drei)] TJ T* (Schluss) Tj ET BT /F1 10 Tf 0 1 -1 0 300 100 Tm (Dreh Kennwort Ende) Tj ET"])
  const areas = [0, 1, 2, 3].map(i => around(b, 'Kennwort', 0, i))
  const { bytes } = await redactPdf(b, await Promise.all(areas))
  await gone(bytes, 'Kennwort', 'ennwor')
  const g = await glyphs(bytes), o = await glyphs(b), str = (l: typeof g) => l.map(x => x.uni).join('')
  assert.equal(str(g), 'Zeile einsZeile  zweidreiSchlussDreh  Ende')
  for (const w of ['zwei', 'drei', 'Schluss', 'Ende']) { const p = g[str(g).indexOf(w)], q = o[str(o).indexOf(w)]; assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 0.1, w) }
})
test('Nachbarzeilen bei Zeilenabstand 1,0 bleiben, mehrere Lücken summieren keinen Fehler', async () => {
  const lines = ['gjpqy oben ABC', 'gjpqy mitte ABC', 'gjpqy unten ABC']
  const b = await make([`BT /F1 11 Tf 11 TL 50 300 Td ${lines.map(l => `(${l}) Tj T*`).join(' ')} ET BT /F1 11 Tf 50 200 Td (${'ab ii '.repeat(20)}Ende) Tj ET`])
  const mid = await around(b, 'gjpqy mitte ABC'), ii = await Promise.all(Array.from({ length: 20 }, (_, i) => around(b, 'ii', 0, i)))
  const { bytes } = await redactPdf(b, [mid, ...ii]), t = await text(bytes)
  assert.ok(t.startsWith(lines[0] + lines[2]), t); assert.ok(!t.includes('ii'))
  const g = await glyphs(bytes), o = await glyphs(b)
  assert.ok(Math.abs(g[g.length - 4].x - o[o.length - 4].x) < 0.1)
})
test('Type0: Identity-H, eingebettete CMap, W/DW; senkrechte und unbekannte Kodierung als Bild', async () => {
  const uni = (doc: PDFDocument, pairs: [string, string][]) => doc.context.register(doc.context.flateStream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange ${pairs.length} beginbfchar ${pairs.map(p => p.join(' ')).join('\n')} endbfchar endcmap end end`))
  const letters: [string, string][] = [...'Geheim und'].map((c, i) => [`<00${(i + 16).toString(16)}>`, `<00${c.charCodeAt(0).toString(16)}>`])
  const font = (doc: PDFDocument, enc: unknown) => ({ Type: 'Font', Subtype: 'Type0', BaseFont: 'AAAAAA+Test', Encoding: enc, ToUnicode: uni(doc, letters), DescendantFonts: [{ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'AAAAAA+Test', CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, DW: 600, W: [16, [700, 500], 18, 20, 400] }] })
  const own = (doc: PDFDocument) => doc.context.register(doc.context.flateStream('/CIDInit /ProcSet findresource begin begincmap /WMode 0 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 begincidrange <0000> <00FF> 0 endcidrange endcmap end', { Type: 'CMap', CMapName: 'Eigene' } as never))
  const hex = letters.map(l => l[0].slice(1, 5)).join(''), page = `BT /F2 10 Tf 50 300 Td <${hex}> Tj ET BT /F1 10 Tf 200 100 Td (Fuss) Tj ET`
  for (const enc of [() => 'Identity-H', own]) {
    const b = await make([page], doc => ({ Font: { F2: font(doc, enc(doc)) } })), a = await around(b, 'Geheim'), g = await glyphs(b)
    assert.deepEqual(g.slice(0, 4).map(x => Math.round(x.x * 10) / 10), [50, 57, 62, 66])
    const { bytes, report } = await redactPdf(b, [a])
    assert.deepEqual(report.asImage, []); await stays(b, bytes, 'Geheim')
    assert.ok(!(await everything(bytes)).includes('001100120013'))
  }
  for (const [enc, why] of [['Identity-V', 'vertical'], ['UniGB-UCS2-H', 'font']]) {
    const b = await make([page], doc => ({ Font: { F2: font(doc, enc) } }))
    await falls(b, [{ page: 0, rects: [{ x: 45, y: 290, w: 30, h: 20 }] }], why)
    // Weit weg von der Zeile stört die unbekannte Schrift nicht
    const r = await redactPdf(b, [await around(b, 'Fuss')])
    assert.deepEqual(r.report.asImage, []); await gone(r.bytes, 'Fuss')
  }
})
test('Type3 und Schriften mit Differences; leere FontBBox als Bild', async () => {
  const t3 = (box: number[]) => (doc: PDFDocument) => ({ Font: { T3: { Type: 'Font', Subtype: 'Type3', FontBBox: box, FontMatrix: [0.01, 0, 0, 0.01, 0, 0], FirstChar: 65, LastChar: 67, Widths: [50, 60, 70], Encoding: { Type: 'Encoding', Differences: [65, 'S', 'germandbls', 'Adieresis'] }, CharProcs: { S: doc.context.register(doc.context.stream('50 0 d0 0 0 40 80 re f')), germandbls: doc.context.register(doc.context.stream('60 0 d0 0 0 40 80 re f')), Adieresis: doc.context.register(doc.context.stream('70 0 d0 0 0 40 80 re f')) } } } })
  const page = 'BT /T3 20 Tf 50 300 Td (ABC) Tj ET', b = await make([page], t3([0, -10, 70, 90]))
  assert.equal(await text(b), 'SßÄ')
  const { bytes } = await redactPdf(b, [await around(b, 'ß')])
  assert.equal(await text(bytes), 'SÄ'); await stays(b, bytes, 'ß')
  await falls(await make([page], t3([0, 0, 0, 0])), [{ page: 0, rects: [{ x: 60, y: 300, w: 10, h: 10 }] }], 'font')
})
test('Unsichtbarer Text (Tr 3) fällt schon bei kleiner Überdeckung weg, Text als Beschneidung führt zum Bild', async () => {
  const b = await make(['BT 3 Tr /F1 12 Tf 50 300 Td (Texterkennung) Tj ET'])
  const { bytes } = await redactPdf(b, [{ page: 0, rects: [{ x: 40, y: 309.5, w: 200, h: 40 }] }])
  assert.equal(await text(bytes), '')
  const c = await make(['q BT 7 Tr /F1 12 Tf 50 300 Td (Ausschnitt) Tj ET 0 0 400 400 re f Q'])
  await falls(c, [await around(c, 'Ausschnitt')], 'clip')
})
test('Seiteninhalt über mehrere Ströme, überzählige Q, offene q, Schrift aus ExtGState', async () => {
  const b = await make([['Q Q q 1 0 0 1 10 0 cm BT /F1 12 Tf 50 ', '300 Td (Vor Geheim) Tj', 'ET q BT /GS gs 50 200 Td (Aus dem Zustand) Tj ET']], doc => ({ ExtGState: { GS: { Font: [doc.context.register(doc.context.obj(HELV)), 20] } } }))
  const { bytes } = await redactPdf(b, [await around(b, 'Geheim'), await around(b, 'Zustand')]), ops = parseContent(Buffer.from(await content(bytes), 'latin1')).map(o => o.op)
  assert.equal(await text(bytes), 'Vor Aus dem '); assert.equal(ops.filter(o => o === 'q').length, ops.filter(o => o === 'Q').length)
  assert.equal(ops[0], 'q'); assert.ok(!(await glyphs(bytes)).some(g => Math.abs(g.x - 60) > 200))
})

// ---------------------------------------------------------------- Zweitablagen des Wortlauts
test('ActualText im Inhalt und in Properties, Struktur, Seiteneinträge', async () => {
  const b = await make(['/Span <</ActualText (Geheimwort) /MCID 0>> BDC BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET EMC /Span /P1 BDC BT /F1 12 Tf 50 200 Td (Rest) Tj ET EMC', 'BT /F1 12 Tf 50 300 Td (Andere) Tj ET'],
    doc => ({ Properties: { P1: doc.context.register(doc.context.obj({ MCID: 1, Alt: PDFString.of('Geheimwort'), ActualText: PDFHexString.fromText('Geheimwort') })) } }), doc => {
      const ctx = doc.context, [p, q] = doc.getPages(), el = (o: Lit) => ctx.register(ctx.obj(o as never))
      const t = (s: string) => PDFHexString.fromText(s)
      const kid = el({ Type: 'StructElem', S: 'P', Pg: p.ref, K: 0, ActualText: t('Geheimwort'), T: t('Geheimwort'), E: t('Geheimwort'), A: { O: 'Table', Summary: t('Geheimwort') } })
      const other = el({ Type: 'StructElem', S: 'Figure', Pg: q.ref, K: 0, Alt: t('Bleibt stehen') })
      doc.catalog.set(N('StructTreeRoot'), el({ Type: 'StructTreeRoot', K: el({ Type: 'StructElem', S: 'Document', Alt: t('Geheimwort im Ganzen'), K: [kid, other] }) }))
      p.node.set(N('PieceInfo'), ctx.obj({ App: { Private: t('Geheimwort') } })); p.node.set(N('Metadata'), ctx.register(ctx.stream('<x>Geheimwort</x>'))); p.node.set(N('Thumb'), ctx.register(ctx.stream('Geheimwort')))
    })
  const { bytes, report } = await redactPdf(b, [await around(b, 'Geheimwort')])
  await gone(bytes, 'Geheimwort'); assert.deepEqual(report.left, [])
  const all = await everything(bytes)
  assert.ok(all.includes('Bleibt stehen')); assert.match(await content(bytes), /MCID 0/)
})
test('Lesezeichen: Stelle ersetzt; Titel, Metadaten, Feld, Anhang und andere Seite gemeldet', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Akte Muster GmbH heute) Tj ET', 'BT /F1 12 Tf 50 300 Td [(MUS) 20 (TER)] TJ 0 -20 Td (GmbH) Tj ET'], undefined, async doc => {
    const ctx = doc.context, root = ctx.nextRef(), item = ctx.register(ctx.obj({ Title: PDFHexString.fromText('Vertrag muster  gmbh – Anlage'), Parent: root }))
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 })); doc.catalog.set(N('Outlines'), root)
    doc.setTitle('Muster GmbH'); doc.catalog.set(N('Metadata'), ctx.register(ctx.stream('<x>Muster GmbH</x>', { Type: 'Metadata', Subtype: 'XML' })))
    await doc.attach(Buffer.from('An die Muster GmbH'), 'brief.txt')
    const f = doc.getForm().createTextField('Firma'); f.setText('Muster GmbH'); f.addToPage(doc.getPages()[1], { x: 50, y: 50, width: 200, height: 20 })
  })
  const { bytes, report } = await redactPdf(b, [await around(b, 'Muster GmbH')])
  assert.equal(report.marks, 1); assert.ok((await everything(bytes)).includes('Vertrag █ – Anlage'))
  const left = report.left.map(l => l.where + (l.page ?? ''))
  for (const w of ['title', 'meta', 'attach', 'field', 'page1']) assert.ok(left.some(l => l.startsWith(w)), `${w} fehlt in ${left}`)
  assert.ok(!left.includes('page0'))
})
test('Vorversion einer schrittweise geänderten Datei und ersetzte Objekte sind nicht mehr enthalten', async () => {
  const obj = (n: number, s: string) => `${n} 0 obj\n${s}\nendobj\n`, stream = (s: string) => `<</Length ${s.length}>>\nstream\n${s}\nendstream`
  const src = '%PDF-1.4\n' + obj(1, '<</Type/Catalog/Pages 2 0 R>>') + obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 400 400]/Resources<</Font<</F1 5 0 R>>>>>>') + obj(3, '<</Type/Page/Parent 2 0 R/Contents 4 0 R>>') + obj(4, stream('BT /F1 12 Tf 50 300 Td (Altfassung Geheimwort) Tj ET')) + obj(5, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>') + 'trailer\n<</Root 1 0 R/Size 6>>\nstartxref\n0\n%%EOF\n' +
    obj(6, stream('BT /F1 12 Tf 50 300 Td (Neu Geheimwort Ende) Tj ET')) + obj(3, '<</Type/Page/Parent 2 0 R/Contents 6 0 R>>') + 'trailer\n<</Root 1 0 R/Size 7/Prev 0>>\nstartxref\n0\n%%EOF\n'
  const b = Buffer.from(src, 'latin1'), { bytes } = await redactPdf(b, [await around(b, 'Geheimwort')])
  await gone(bytes, 'Geheimwort', 'Altfassung'); assert.equal(await text(bytes), 'Neu  Ende')
})
test('Unberührte Seite bleibt bytegleich; geteilte Ressourcen werden nicht verändert', async () => {
  const c = 'BT  /F1 12 Tf % Kommentar\n 50 300 Td (Geheimwort) Tj ET', b = await make([c, c])
  const { bytes, report } = await redactPdf(b, [await around(b, 'Geheimwort')])
  assert.equal(await content(bytes, 1), c + '\n'); assert.equal(await text(bytes, 0), ''); assert.ok(!(await content(bytes)).includes('Kommentar'))
  assert.deepEqual(report.left, [{ where: 'page', page: 1 }])
  const now = await js(bytes, 1); assert.equal(now[0].str, 'Geheimwort')
})

// ---------------------------------------------------------------- Bilder
const image = (doc: PDFDocument, w: number, h: number, data: Uint8Array, d: Lit) => doc.context.register(doc.context.flateStream(data, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8, ...d } as never))
async function images(b: Uint8Array, page = 0) {
  const doc = await load(b), res = doc.getPages()[page].node.Resources()!, x = res.lookupMaybe(N('XObject'), PDFDict), used = new Set(parseContent(pageBytes(doc.getPages()[page])).filter(o => o.op === 'Do').map(o => o.args[0]))
  return (x?.entries() ?? []).filter(([k]) => used.has(k)).map(([, v]) => doc.context.lookup(v) as PDFRawStream)
}
test('Bild ganz überdeckt entfällt samt Objekt, teilweise wird überschrieben; das Original bleibt nur, wenn es anderswo gezeichnet wird', async () => {
  const data = new Uint8Array(100 * 100 * 3).fill(200)
  const setup = (doc: PDFDocument) => ({ XObject: { Im: image(doc, 100, 100, data, { ColorSpace: 'DeviceRGB', Metadata: doc.context.register(doc.context.stream('Bildgeheimnis')), SMask: image(doc, 50, 50, new Uint8Array(2500).fill(10), { ColorSpace: 'DeviceGray' }) }), Im2: image(doc, 1, 1, new Uint8Array([1]), { ColorSpace: 'DeviceGray' }) } })
  const b = await make(['q 100 0 0 100 100 100 cm /Im Do Q', 'BT /F1 9 Tf (x) Tj ET'], setup)
  const full = await redactPdf(b, [{ page: 0, rects: [{ x: 90, y: 90, w: 120, h: 120 }] }])
  assert.equal(full.report.images, 1); await gone(full.bytes, 'Bildgeheimnis')
  assert.ok(!(await load(full.bytes)).context.enumerateIndirectObjects().some(([, o]) => o instanceof PDFStream && o.dict.get(N('Width'))?.toString() === '100'))
  const part = await redactPdf(b, [{ page: 0, rects: [{ x: 120, y: 150, w: 30, h: 20 }] }]), [im] = await images(part.bytes), px = streamBytes(im)
  await gone(part.bytes, 'Bildgeheimnis')
  // Bereich x 20…50, y 50…70 von unten → Zeilen 30…50 von oben, dazu ein Bildpunkt Rand
  for (const [x, y, v] of [[20, 30, 0], [49, 49, 0], [35, 40, 0], [17, 40, 200], [52, 40, 200], [35, 27, 200], [35, 52, 200]]) assert.equal(px[(y * 100 + x) * 3], v, `${x},${y}`)
  const mask = streamBytes(im.dict.lookup(N('SMask')) as PDFRawStream)
  assert.equal(mask[20 * 50 + 17], 255); assert.equal(mask[5 * 50 + 5], 10)
  const twice = await redactPdf(await make(['q 100 0 0 100 100 100 cm /Im Do Q', 'q 100 0 0 100 0 0 cm /Im Do Q'], setup), [{ page: 0, rects: [{ x: 120, y: 150, w: 30, h: 20 }] }])
  assert.ok(streamBytes((await images(twice.bytes, 1))[0]).every(v => v === 200))
})
test('Bildpunkte: 1/2/4/16 Bit, Palette, CMYK, ASCII-Filter, gedreht, im Strom', async () => {
  for (const [bpc, cs, n] of [[1, 'DeviceGray', 1], [2, 'DeviceGray', 1], [4, ['Indexed', 'DeviceRGB', 15, PDFHexString.of('00'.repeat(48))], 1], [16, 'DeviceRGB', 3], [8, 'DeviceCMYK', 4]] as const) {
    const row = Math.ceil(30 * n * bpc / 8), b = await make(['q 0 60 -60 0 200 100 cm /Im Do Q'], doc => ({ XObject: { Im: image(doc, 30, 30, new Uint8Array(row * 30).fill(255), { ColorSpace: cs, BitsPerComponent: bpc }) } }))
    // Um 90° gedreht: Bildpunkt (Spalte, Zeile) liegt bei x = 200 − 60·(1 − Zeile/30), y = 100 + 60·Spalte/30
    const r = await redactPdf(b, [{ page: 0, rects: [{ x: 160, y: 110, w: 10, h: 20 }] }]), px = streamBytes((await images(r.bytes))[0])
    const bit = (x: number, y: number) => (px[y * row + (x * n * bpc >> 3)] >> (7 - (x * n * bpc & 7))) & 1
    for (const [x, y, v] of [[5, 10, 0], [14, 14, 0], [3, 12, 1], [16, 12, 1], [10, 8, 1], [10, 16, 1]]) assert.equal(bit(x, y), v, `${bpc} Bit ${x},${y}`)
  }
  const b = await make([`q 80 0 0 80 100 100 cm BI /W 4 /H 4 /BPC 8 /CS /G /F /AHx ID ${'ff'.repeat(16)}> EI Q BT /F1 12 Tf 50 50 Td (Fuss) Tj ET`])
  const r = await redactPdf(b, [{ page: 0, rects: [{ x: 101, y: 101, w: 5, h: 5 }] }]), px = streamBytes((await images(r.bytes))[0])
  assert.equal(px[12], 0); assert.equal(px[3], 255); assert.equal(await text(r.bytes), 'Fuss')
})
test('JPEG über decodeJpeg ohne Exif; ohne Entpacker, CMYK und JPX als Bild', async () => {
  const jpg = (n: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 8, 69, 120, 105, 102, 0, 0, 0xff, 0xc0, 0, 8 + 3 * n, 8, 0, 20, 0, 20, n, ...Array(3 * n).fill(1), 0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9])
  const pdf = (n: number, d: Lit = {}) => make(['q 100 0 0 100 100 100 cm /Im Do Q'], doc => ({ XObject: { Im: doc.context.register(doc.context.stream(jpg(n), { Type: 'XObject', Subtype: 'Image', Width: 20, Height: 20, BitsPerComponent: 8, ColorSpace: n === 4 ? 'DeviceCMYK' : 'DeviceRGB', Filter: 'DCTDecode', ...d } as never)) } }))
  const area = [{ page: 0, rects: [{ x: 100, y: 100, w: 20, h: 20 }] }]
  let calls = 0
  const r = await redactPdf(await pdf(3), area, { decodeJpeg: async b => { calls++; assert.ok(!latin(b).includes('Exif')); return { data: new Uint8Array(1600).fill(77), width: 20, height: 20 } } })
  const [im] = await images(r.bytes), px = streamBytes(im)
  assert.equal(calls, 1); assert.equal(px.length, 1200); assert.equal(px[0], 77); assert.equal(px[19 * 60], 0); assert.equal(im.dict.get(N('Filter')), N('FlateDecode'))
  // Mit encodeJpeg bleibt das Bild ein JPEG; geschrieben werden die schon überschriebenen Bildpunkte
  let seen: number[] = []
  const small = await redactPdf(await pdf(3), area, { decodeJpeg: async () => ({ data: new Uint8Array(1600).map((_, i) => i * 7 % 251), width: 20, height: 20 }), encodeJpeg: async p => { seen = [p.data[0], p.data[19 * 80], p.data[3]]; return jpg(3) } })
  const [im2] = await images(small.bytes)
  assert.deepEqual(seen, [0, 0, 255]); assert.equal(im2.dict.get(N('Filter')), N('DCTDecode')); assert.equal(String(im2.dict.get(N('ColorSpace'))), '/DeviceRGB')
  await falls(await pdf(3), area, 'jpeg'); await falls(await pdf(4), area, 'image'); await falls(await pdf(3, { Filter: 'JPXDecode' }), area, 'image')
})

// ---------------------------------------------------------------- Formulare, Pfade, Muster
test('Formular: Kopie nur für diese Verwendung, verschachtelt; Kreis und Tiefe als Bild', async () => {
  const form = (doc: PDFDocument, c: string, res: Lit, d: Lit = {}) => doc.context.register(doc.context.flateStream(c, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 50], Resources: res, ...d } as never))
  const b = await make(['q 1 0 0 1 50 300 cm /Fm Do Q q 1 0 0 1 50 100 cm /Fm Do Q', 'q 1 0 0 1 50 300 cm /Fm Do Q'], doc => ({ XObject: { Fm: form(doc, '/In Do', { XObject: { In: form(doc, 'BT /F1 12 Tf 10 10 Td (Innen Geheim) Tj ET', { Font: { F1: HELV } }) } }) } }))
  const { bytes } = await redactPdf(b, [await around(b, 'Geheim')])
  assert.equal(await text(bytes), 'Innen Innen Geheim'); assert.equal(await text(bytes, 1), 'Innen Geheim')
  const all = await redactPdf(b, [{ page: 0, rects: [{ x: 0, y: 0, w: 400, h: 400 }] }, { page: 1, rects: [{ x: 0, y: 0, w: 400, h: 400 }] }])
  await gone(all.bytes, 'Geheim', 'Innen')
  const loop = await make(['/Fm Do'], doc => { const r = doc.context.nextRef(); doc.context.assign(r, doc.context.stream('/Fm Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 400], Resources: { XObject: { Fm: r } } } as never)); return { XObject: { Fm: r } } })
  await falls(loop, [{ page: 0, rects: [{ x: 10, y: 10, w: 10, h: 10 }] }], 'loop')
})
test('Pfade: Kanten im Bereich verschwinden, Hintergrund und Entferntes bleiben, Fläche außerhalb unverändert', async () => {
  const b = await make(['1 0 0 rg 0 0 400 400 re f 2 0 0 2 0 0 cm 60 60 m 90 60 l 90 90 l 75 70 l 60 90 l h 65 62 10 5 re f* 10 10 m 20 20 l S 40 75 m 120 75 l S 70 65 10 10 re W n BT /F1 5 Tf 10 100 Td (Text) Tj ET'])
  const rect = { x: 130, y: 130, w: 30, h: 30 }, { bytes, report } = await redactPdf(b, [{ page: 0, rects: [rect] }]), c = await content(bytes)
  assert.ok(c.includes('0 0 400 400 re\nf\n')); assert.ok(c.includes('10 10 m\n20 20 l\nS')); assert.equal(report.paths, 3); assert.equal(await text(bytes), 'Text')
  // Fläche außerhalb des Bereichs: Punktprobe nach Even-Odd vor und nach dem Schwärzen
  const polys = (s: string) => { const out: number[][][] = []; let cur: number[][] = []; for (const o of parseContent(Buffer.from(s, 'latin1'))) { const a = o.args.map(x => 2 * Number(String(x))); if (o.op === 'm') out.push(cur = [a]); else if (o.op === 'l') cur.push(a); else if (o.op === 're') out.push(cur = [[a[0], a[1]], [a[0] + a[2], a[1]], [a[0] + a[2], a[1] + a[3]], [a[0], a[1] + a[3]]]) } return out }
  const inside = (ps: number[][][], x: number, y: number) => ps.reduce((n, p) => n + p.reduce((k, [ax, ay], i) => { const [bx, by] = p[(i + 1) % p.length]; return k + (ay > y !== by > y && x < ax + (y - ay) / (by - ay) * (bx - ax) ? 1 : 0) }, 0), 0) % 2 === 1
  const cut = (s: string) => /cm\s([\s\S]*?)f\*/.exec(s)![1], was = polys(cut(await content(b))), now = polys(cut(c))
  for (let x = 110.3; x < 190; x += 3.7) for (let y = 110.7; y < 190; y += 3.1) {
    const covered = x > rect.x && x < rect.x + rect.w && y > rect.y && y < rect.y + rect.h
    assert.equal(inside(now, x, y), covered ? false : inside(was, x, y), `${x},${y}`)
  }
  for (const p of now) for (const [x, y] of p) assert.ok(!(x > 130.1 && x < 159.9 && y > 130.1 && y < 159.9), `Ecke ${x},${y} im Bereich`)
  // Der Strich y = 150 ist unterbrochen
  assert.match(c, /40 75 m 64\.\d+ 75 l\s+80\.\d+ 75 m 120 75 l\s+S/)
})
test('Vektorschrift aus Kurven verschwindet; ganz verdeckter Beschneidungspfad bleibt leer wirksam', async () => {
  const b = await make(['q 100 100 m 100 120 120 120 120 100 c 115 90 105 90 v b Q q 100 100 10 10 re W n 0 0 400 400 re f Q'])
  const { bytes } = await redactPdf(b, [{ page: 0, rects: [{ x: 90, y: 80, w: 50, h: 50 }] }]), c = await content(bytes)
  assert.ok(!/ c\b| v\b|100 100/.test(c), c); assert.match(c, /0 0 0 0 re\s+W\s+n\s+0 0 400 400 re/)
})
test('Muster, Netzverläufe und weiche Masken im Bereich als Bild, daneben nicht', async () => {
  const res = (doc: PDFDocument) => { const ctx = doc.context, g = ctx.register(ctx.stream('/x 1', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100] } as never)); return {
    Pattern: { P1: ctx.register(ctx.stream('BT /F1 5 Tf (Muster) Tj ET', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 50, 50], XStep: 50, YStep: 50, Resources: { Font: { F1: HELV } } } as never)), P2: ctx.register(ctx.stream('0 0 5 5 re f', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 9, 9], XStep: 9, YStep: 9, Resources: {} } as never)) },
    Shading: { S4: ctx.register(ctx.stream('x', { ShadingType: 4, ColorSpace: 'DeviceRGB' } as never)), S2: { ShadingType: 2, ColorSpace: 'DeviceGray', Coords: [0, 0, 1, 1], Function: { FunctionType: 2, Domain: [0, 1], N: 1 } } },
    ExtGState: { GM: { SMask: { S: 'Luminosity', G: g } }, G0: { SMask: 'None' } },
  } }
  const area = [{ page: 0, rects: [{ x: 40, y: 40, w: 20, h: 20 }] }], cases: [string, string | null][] = [
    ['/Pattern cs /P1 scn 0 0 100 100 re f', 'pattern'], ['/Pattern cs /P1 scn 200 200 100 100 re f 0 g 0 0 100 100 re f', null], ['/Pattern cs /P2 scn 0 0 100 100 re f', null],
    ['0 0 100 100 re W n /S4 sh', 'shading'], ['200 0 100 100 re W n /S4 sh', null], ['/S2 sh', null], ['/GM gs 0 0 90 90 re f', 'mask'], ['/GM gs /G0 gs 0 0 90 90 re f', null], ['/GM gs 200 200 90 90 re f', null]]
  for (const [c, why] of cases) { const b = await make([c], res); if (why) await falls(b, area, why); else assert.deepEqual((await redactPdf(b, area)).report.asImage, [], c) }
})

// ---------------------------------------------------------------- Anmerkungen, Felder, Rückfall
test('Anmerkungen: Aussehen übernommen und geschwärzt, Popup und Antworten entfallen, Links nur entfernt, Verborgenes nicht gezeichnet', async () => {
  const b = await make(['BT /F1 12 Tf 20 20 Td (Fuss) Tj ET'], undefined, doc => {
    const ctx = doc.context, p = doc.getPages()[0], t = (s: string) => PDFHexString.fromText(s), reg = (o: Lit) => ctx.register(ctx.obj(o as never))
    const ap = (s: string) => ({ N: ctx.register(ctx.stream(`BT /F1 10 Tf 2 5 Td (${s}) Tj ET`, { BBox: [0, 0, 100, 20], Resources: { Font: { F1: HELV } } } as never)) })
    const free = ctx.nextRef(), popup = reg({ Type: 'Annot', Subtype: 'Popup', Rect: [300, 300, 380, 380], Parent: free, Contents: t('Notizgeheimnis') })
    ctx.assign(free, ctx.obj({ Type: 'Annot', Subtype: 'FreeText', Rect: [100, 200, 200, 220], Contents: t('Bleibt Notizgeheimnis'), AP: ap('Bleibt Notizgeheimnis'), Popup: popup } as never))
    p.node.set(N('Annots'), ctx.obj([free, popup, reg({ Type: 'Annot', Subtype: 'Text', Rect: [300, 10, 320, 30], IRT: free, Contents: t('Antwort Notizgeheimnis') }), reg({ Type: 'Annot', Subtype: 'Link', Rect: [140, 200, 180, 210], A: { S: 'URI', URI: PDFString.of('https://example.org/notizgeheimnis') } }),
      reg({ Type: 'Annot', Subtype: 'Stamp', F: 2, Rect: [140, 200, 180, 210], AP: ap('Verborgen') }), reg({ Type: 'Annot', Subtype: 'Square', Rect: [10, 300, 20, 310], Contents: t('Fern') })] as never))
  })
  const { bytes, report } = await redactPdf(b, [{ page: 0, rects: [{ x: 130, y: 195, w: 70, h: 30 }] }])
  await gone(bytes, 'Notizgeheimnis', 'Verborgen'); assert.equal(await text(bytes), 'FussBleibt '); assert.equal(report.annots, 4)
  const annots = (await load(bytes)).getPages()[0].node.Annots()!; assert.equal(annots.size(), 1); assert.ok((await everything(bytes)).includes('Fern'))
  const k = (await js(bytes)).find(p => p.str.startsWith('Bleibt'))!; assert.ok(Math.abs(k.x - 102) < 0.1 && Math.abs(k.y - 205) < 0.1)
})
test('Formularfeld: Widget, Wert und XFA entfallen, das andere Feld bleibt benutzbar', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 400]), f = doc.getForm()
  for (const [n, v, y] of [['konto', 'Feldgeheimnis', 300], ['ort', 'Musterstadt', 200]] as const) { const t = f.createTextField(n); t.setText(v); t.addToPage(p, { x: 50, y, width: 150, height: 20 }) }
  f.acroForm.dict.set(N('XFA'), doc.context.register(doc.context.stream('<v>Feldgeheimnis</v>')))
  const b = await doc.save(), { bytes, report } = await redactPdf(b, [{ page: 0, rects: [{ x: 40, y: 290, w: 200, h: 40 }] }])
  await gone(bytes, 'Feldgeheimnis', 'konto'); assert.equal(report.fields, 1)
  const form = (await load(bytes)).getForm(); assert.deepEqual(form.getFields().map(x => x.getName()), ['ort']); assert.equal(form.getTextField('ort').getText(), 'Musterstadt')
})
test('Rückfall: Seite wird zum Bild auf der CropBox, Drehung und ferne Anmerkungen bleiben, alter Inhalt ist weg', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET 1..2 kaputt', 'BT /F1 12 Tf 50 300 Td (Zwei) Tj ET'], undefined, doc => {
    const ctx = doc.context, p = doc.getPages()[0]
    p.node.set(N('CropBox'), ctx.obj([10, 20, 390, 400])); p.node.set(N('Rotate'), ctx.obj(90))
    p.node.set(N('Annots'), ctx.obj([ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Square', Rect: [300, 50, 320, 70], Contents: PDFString.of('Fern') }))] as never))
  })
  const calls: { page: number; dpi: number; bytes: Uint8Array }[] = [], area = [{ page: 0, rects: [{ x: 45, y: 295, w: 90, h: 20 }] }]
  await assert.rejects(redactPdf(b, area), /raster/)
  const { bytes, report } = await redactPdf(b, area, fake(calls)), p = (await load(bytes)).getPages()[0]
  assert.deepEqual(report.asImage, [{ page: 0, why: 'parse' }]); assert.equal(calls[0].dpi, 200)
  await gone(bytes, 'Geheimwort'); assert.equal(String(p.node.MediaBox()), '[ 10 20 390 400 ]'); assert.equal(p.getRotation().angle, 90); assert.equal(p.node.Annots()!.size(), 1)
  assert.match(await content(bytes), /q 380 0 0 380 10 20 cm \/Im Do Q[\s\S]*45 295 90 20 re/); assert.equal((await js(bytes, 1))[0].str, 'Zwei')
  await assert.rejects(redactPdf(b, area, { raster: async () => ({ png: PNG, width: 100, height: 300 }) }), /result/)
})
test('Gegenprobe same: abweichende Seite wird zum Bild; ungültige Angaben werden abgewiesen', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET', 'BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET']), a = [await around(b, 'Geheimwort'), await around(b, 'Geheimwort', 1)], asked: number[] = []
  const { bytes, report } = await redactPdf(b, a, { ...fake(), same: async (_x, _y, page) => { asked.push(page); return page !== 1 } })
  assert.deepEqual(report.asImage, [{ page: 1, why: 'look' }]); assert.deepEqual(asked, [0, 1]); await gone(bytes, 'Geheimwort')
  for (const bad of [[], [{ page: 5, rects: a[0].rects }], [{ page: 0, rects: [] }], [{ page: 0, rects: [{ x: NaN, y: 0, w: 1, h: 1 }] }]]) await assert.rejects(redactPdf(b, bad), RedactError)
})
test('Standardschrift aus pdf-lib mit Umlauten und Ziffern, Gegenprobe mit pdf.js', async () => {
  const doc = await PDFDocument.create(), p = doc.addPage([400, 400]), f = await doc.embedFont(StandardFonts.TimesRoman)
  p.drawText('Größe: 12 €, Kontonummer 4711 0815, fällig', { x: 30, y: 200, size: 14, font: f })
  // Feste Zeit: Um 8 Minuten 15 stünde „0815“ sonst im Erstellungsdatum
  doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0))
  const b = await doc.save(), { bytes } = await redactPdf(b, [await around(b, '4711 0815')]), was = await js(b), now = await js(bytes)
  await gone(bytes, '4711', '0815'); await stays(b, bytes, '4711 0815')
  const tail = now.find(x => x.str.includes('fällig'))!
  assert.ok(tail && !now.some(x => /4711/.test(x.str))); assert.equal(was.length > 0, true)
  // pdf.js nennt den Anfang des Stücks; er muss zum eigenen Ergebnis passen
  const g = await glyphs(bytes), at = g.findIndex(x => Math.abs(x.x - tail.x) < 0.1)
  assert.ok(at >= 0, `pdf.js: ${tail.x}`)
})

// ---------------------------------------------------------------- stripHidden
test('stripHidden: überzähliges h und leerer gepackter Inhalt überspringen keine Seite', async () => {
  const b = await make(['0 0 m 50 50 l S h Q q BT /F1 12 Tf 900 900 Td (Draussen) Tj ET BT /F1 12 Tf 50 200 Td (Drinnen) Tj ET', ''], undefined, doc => {
    doc.getPages()[1].node.set(N('Contents'), doc.context.register(PDFRawStream.of(doc.context.obj({ Filter: 'FlateDecode' } as never) as never, new Uint8Array(0))))
  })
  const doc = await load(b), r = stripHidden(doc, { outside: true, layers: true, invisible: true })
  assert.deepEqual(r, { removed: 1, skipped: [] }); assert.equal(pageGlyphs(doc, doc.getPages()[0]).map(g => g.uni).join(''), 'Drinnen')
})
test('stripHidden: außerhalb, Ebenen, unsichtbarer Text; Sichtbares bleibt', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Sichtbar) Tj ET BT /F1 12 Tf 900 300 Td (Draussen) Tj ET 1000 0 50 50 re f BT 3 Tr /F1 12 Tf 50 100 Td (Erkannt) Tj 0 Tr ( danach) Tj ET ' +
    '/OC /L1 BDC BT /F1 12 Tf 50 200 Td (Verborgen) Tj ET 5 5 5 5 re f EMC /OC /L2 BDC BT /F1 12 Tf 50 150 Td (Ebene) Tj ET EMC /OC /L1 BDC /Im Do EMC /Fm Do', 'BT /F1 12 Tf 50 300 Td (Seite zwei) Tj ET'], doc => {
    const ctx = doc.context, off = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Geheime Ebene') })), on = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Offen') }))
    doc.catalog.set(N('OCProperties'), ctx.obj({ OCGs: [off, on], D: { OFF: [off] } } as never))
    return { Properties: { L1: off, L2: { Type: 'OCMD', OCGs: [off, on], P: 'AnyOn' } }, XObject: { Im: image(doc, 1, 1, new Uint8Array([7]), { ColorSpace: 'DeviceGray' }), Fm: ctx.register(ctx.stream('BT /F1 12 Tf 50 50 Td (Formularebene) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 400], OC: off, Resources: { Font: { F1: HELV } } } as never)) } }
  })
  const strip = async (o: Parameters<typeof stripHidden>[1]) => { const doc = await load(b), r = stripHidden(doc, o); collect(doc); const bytes = await doc.save(); return { ...r, bytes, text: await text(bytes) } }
  const out = await strip({ outside: true }); assert.equal(out.removed, 2); assert.ok(!out.text.includes('Draussen')); assert.ok(out.text.includes('Verborgen')); assert.deepEqual(out.skipped, [])
  const lay = await strip({ layers: true }); assert.equal(lay.text, 'SichtbarDraussenErkannt danachEbene'); assert.ok(!(await content(lay.bytes)).includes('/OC')); await gone(lay.bytes, 'Formularebene', 'Verborgen')
  const inv = await strip({ invisible: true }); assert.ok(!inv.text.includes('Erkannt')); await stays(b, inv.bytes, 'Erkannt')
  assert.equal(await text(inv.bytes, 1), 'Seite zwei')
  // Tr 7 mit Wirkung bleibt, ohne Wirkung entfällt
  const clip = await load(await make(['q BT /F1 12 Tf 7 Tr 50 300 Td (Wirkt) Tj ET 0 0 400 400 re f Q q BT /F1 12 Tf 7 Tr 50 200 Td (Leer) Tj ET Q']))
  assert.equal(stripHidden(clip, { invisible: true }).removed, 1); assert.equal(pageGlyphs(clip, clip.getPages()[0]).map(g => g.uni).join(''), 'Wirkt')
  const broken = await load(await make(['1..2 w'])); assert.deepEqual(stripHidden(broken, { outside: true }), { removed: 0, skipped: [0] })
})
test('Aufwand: viele Formulare ineinander brechen ab, große Seite geht zügig', async () => {
  const bomb = await make(['/F0 Do'], doc => { let ref: PDFRef | undefined; for (let i = 0; i < 11; i++) ref = doc.context.register(doc.context.stream(ref ? '/X Do '.repeat(10) : '0 0 m 9 9 l S', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 400], Resources: ref ? { XObject: { X: ref } } : {} } as never)); return { XObject: { F0: ref } } })
  let t = cpuMs()
  await falls(bomb, [{ page: 0, rects: [{ x: 1, y: 1, w: 3, h: 3 }] }], 'size'); assert.ok(cpuMs(t) < 80000, `${cpuMs(t)} ms`)
  const b = await make([Array.from({ length: 20000 }, (_, i) => `BT /F1 8 Tf ${i % 40 * 9} ${(i / 40 | 0) % 50 * 8} Td (Wort) Tj ET`).join('\n')])
  t = cpuMs()
  const r = await redactPdf(b, [{ page: 0, rects: [{ x: 100, y: 100, w: 50, h: 50 }] }]); assert.ok(r.report.glyphs > 100); assert.ok(cpuMs(t) < 30000, `${cpuMs(t)} ms`)
  assert.ok(glyphsOf(new Uint8Array(0), undefined).length === 0)
})
// ---------------------------------------------------------------- Angriffe
/** Zahlen im Seiteninhalt, die von der Lage einzelner entfernter Zeichen übrig sind */
const without = (c: string, ...parts: string[]) => { for (const p of parts) assert.ok(!c.includes(p), `„${p}“ steht noch in:\n${c}`) }
test('Angriff: überzählige Angaben vor einem Befehl; Betrachter nehmen die letzten', async () => {
  const b = await make(['BT /F9 99 /F1 12 Tf 700 700 50 300 Td (Geheimwort) Tj ET 7 7 1 0 0 1 100 0 cm BT /F1 12 Tf 9 9 9 1 0 0 1 50 200 Tm (Zweites) Tj ET (Beifang) 0 g']), p = await js(b)
  assert.deepEqual(p.map(x => [x.str, Math.round(x.x), Math.round(x.y)]), [['Geheimwort', 50, 300], ['Zweites', 150, 200]])
  const { bytes } = await redactPdf(b, [{ page: 0, rects: [{ x: 48, y: 295, w: 90, h: 18 }, { x: 148, y: 195, w: 60, h: 18 }] }])
  await gone(bytes, 'Geheimwort', 'Zweites', 'Beifang')
})
test('Angriff: Einzelbreiten in leeren Textbefehlen, q-cm-Gruppen und Bildern je Zeichen', async () => {
  const one = [...'Geheim'], w = one.map((_, i) => 6.13 + i * 1.07)
  const a = await make([`BT /F1 12 Tf 50 300 Td (Vor ) Tj ${one.map((c, i) => `(${c}) Tj [${-20 - 7 * i}] TJ () Tj`).join(' ')} (nach) Tj ET`])
  const ra = await redactPdf(a, [await around(a, 'Geheim')]), ca = await content(ra.bytes)
  assert.ok((ca.match(/\d\] ?TJ|\[-?\d/g) ?? []).length <= 2, ca); await stays(a, ra.bytes, 'Geheim')
  let x = 80
  const b = await make([`BT /F1 12 Tf 50 300 Td (Vor) Tj ET ${one.map((c, i) => `q 1 0 0 1 ${(x += w[i]).toFixed(2)} 300 cm BT /F1 12 Tf (${c}) Tj ET Q`).join('\n')} q 1 0 0 1 50 100 cm BT /F1 12 Tf (Rest) Tj ET Q`])
  const rb = await redactPdf(b, [{ page: 0, rects: [{ x: 80, y: 295, w: 70, h: 18 }] }]), cb = await content(rb.bytes)
  assert.equal(await text(rb.bytes), 'VorRest'); without(cb, '86.13', '93.33', '101.60')
  const c = await make([`1 0 0 1 80 300 cm ${one.map((c, i) => `BT /F1 12 Tf (${c}) Tj ET 1 0 0 1 ${w[i].toFixed(2)} 0 cm`).join('\n')} BT /F1 12 Tf (Rest) Tj ET`])
  const rc = await redactPdf(c, [{ page: 0, rects: [{ x: 75, y: 295, w: 52, h: 18 }] }]), cc = await content(rc.bytes), g0 = await glyphs(c), g1 = await glyphs(rc.bytes)
  without(cc, '6.13', '7.20', '8.27'); assert.equal(g1.map(g => g.uni).join(''), 'Rest'); assert.ok(Math.abs(g0[6].x - g1[0].x) < 0.01)
})
test('Angriff: Zeichenkette über zwei Inhaltsströme, Name und Zahl an der Nahtstelle', async () => {
  const area = [{ page: 0, rects: [{ x: 45, y: 290, w: 120, h: 25 }] }]
  for (const parts of [['BT /F1 12 Tf 50 300 Td (Geh', 'eimwort) Tj ET'], ['BT /F', '1 12 Tf 50 300 Td (Geheimwort) Tj ET'], ['BT /F1 12 Tf 50 30', '0 Td (Geheimwort) Tj ET']]) {
    const r = await falls(await make([parts]), area, 'parse'); await gone(r.bytes, 'Geheimwort', 'eimwort')
  }
  for (const parts of [['BT /F1 12 Tf 50 300 Td (Geheimwort)', 'Tj ET'], ['BT /F1 12 Tf 50 300', 'Td <4765', '6865696d> Tj ET'], ['0 g BT /F1 12 Tf ET', 'BT /F1 12 Tf 50 300 Td [(Geheim)', '-3 (wort)] TJ ET']]) {
    const r = await redactPdf(await make([parts]), area); assert.deepEqual(r.report.asImage, []); assert.equal(await text(r.bytes), ''); await gone(r.bytes, 'Geheim', '47656865')
  }
})
test('Angriff: unbenutzte Bilder und Formulare in den Ressourcen der Seite, Type3-Zeichen und ToUnicode eines Worts', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET'], doc => ({ XObject: { Alt: image(doc, 6, 1, new Uint8Array(Buffer.from('Altbild')).slice(0, 6), { ColorSpace: 'DeviceGray' }), AltF: doc.context.register(doc.context.stream('BT /F1 9 Tf (Altformular) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] } as never)) } }))
  await gone((await redactPdf(b, [await around(b, 'Geheimwort')])).bytes, 'Altbil', 'Altformular')
  const t3 = await make(['BT /T3 20 Tf 50 300 Td (AB) Tj ET'], doc => { const c = doc.context, p = (s: string) => c.register(c.stream(s)); return { Font: { T3: c.register(c.obj({ Type: 'Font', Subtype: 'Type3', FontBBox: [0, -10, 300, 90], FontMatrix: [0.01, 0, 0, 0.01, 0, 0], FirstChar: 65, LastChar: 66, Widths: [300, 60], ToUnicode: p('1 begincodespacerange <00> <FF> endcodespacerange 2 beginbfchar <41> <004B0065006E006E0077006F00720074> <42> <0042> endbfchar'), Encoding: { Type: 'Encoding', Differences: [65, 'wort', 'B'] }, CharProcs: { wort: p('300 0 d0 11 22 33 44 re f'), B: p('60 0 d0 0 0 40 80 re f') } } as never)) } } })
  const r = await redactPdf(t3, [{ page: 0, rects: [{ x: 52, y: 296, w: 50, h: 20 }] }])
  assert.equal(await text(r.bytes), 'B'); await gone(r.bytes, '11 22 33 44 re', '004B0065006E006E'); assert.ok((await everything(r.bytes)).includes('60 0 d0 0 0 40 80 re f'))
})
test('Angriff: Wortlaut unter anderen Schlüsseln (Contents, eigene Angaben, Struktur-Attribute)', async () => {
  const b = await make(['/Span <</MCID 0 /Contents (Geheimwort) /Eigen <</Tief [(Geheimwort)]>> /Lang (de)>> BDC BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET EMC /X /P1 DP'], doc => ({ Properties: { P1: doc.context.register(doc.context.obj({ Eigen: { Tief: PDFString.of('Geheimwort') } })) } }), doc => {
    const ctx = doc.context, p = doc.getPages()[0], t = PDFString.of('Geheimwort'), reg = (o: Lit) => ctx.register(ctx.obj(o as never))
    doc.catalog.set(N('StructTreeRoot'), reg({ Type: 'StructTreeRoot', K: reg({ S: 'P', Pg: p.ref, K: 0, Phoneme: t, A: [{ O: 'PrintField', Desc: t }, 0, { O: 'UserProperties', P: [{ N: PDFString.of('Name'), V: t, F: t }] }] }) }))
  })
  const { bytes } = await redactPdf(b, [await around(b, 'Geheimwort')])
  await gone(bytes, 'Geheimwort'); assert.match(await content(bytes), /MCID 0/)
})
test('Angriff: Type3 mit zu kleiner FontBBox', async () => {
  const font = (proc: string) => (doc: PDFDocument) => ({ Font: { T3: { Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 1, 1], FontMatrix: [0.01, 0, 0, 0.01, 0, 0], FirstChar: 65, LastChar: 65, Widths: [50], Encoding: { Type: 'Encoding', Differences: [65, 'S'] }, CharProcs: { S: doc.context.register(doc.context.stream(proc)) } } } })
  // Der Bereich beginnt knapp über der Grundlinie; das gezeichnete Zeichen reicht von 300 bis 316
  const area = [{ page: 0, rects: [{ x: 48, y: 301, w: 20, h: 16 }] }], page = 'BT /T3 20 Tf 50 300 Td (A) Tj ET'
  const r = await redactPdf(await make([page], font('50 0 0 0 40 80 d1 0 0 40 80 re f')), area)
  assert.equal((await glyphs(r.bytes)).length, 0)
  await falls(await make([page], font('50 0 d0 0 0 40 80 re f')), area, 'font')
})
test('Angriff: große Musterkachel mit gezeichneter Schrift', async () => {
  const b = await make(['/Pattern cs /P scn 0 0 400 400 re f'], doc => ({ Pattern: { P: doc.context.register(doc.context.stream('50 300 m 60 310 l 70 300 l f 80 300 5 9 re f', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 400, 400], XStep: 400, YStep: 400, Resources: {} } as never)) } }))
  await falls(b, [{ page: 0, rects: [{ x: 45, y: 295, w: 50, h: 20 }] }], 'pattern')
})
test('Angriff: jedes Zeichen in einem eigenen Formular oder Beschneidungsrechteck hinterlässt keine Lagen', async () => {
  const xs = [80, 89.31, 95.72, 102.43, 109.04, 111.75], b = await make([xs.map(x => `q 1 0 0 1 ${x} 300 cm /Fm Do Q q ${x} 200 6 12 re W n BT /F1 12 Tf ${x} 200 Td (G) Tj ET Q`).join('\n') + ' BT /F1 12 Tf 50 100 Td (Rest) Tj ET'], doc => ({ XObject: { Fm: doc.context.register(doc.context.stream('BT /F1 12 Tf (G) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [-50, -50, 50, 50], Resources: { Font: { F1: HELV } } } as never)) } }))
  const r = await redactPdf(b, [{ page: 0, rects: [{ x: 75, y: 295, w: 60, h: 20 }, { x: 75, y: 195, w: 60, h: 20 }] }]), c = await content(r.bytes)
  assert.equal(await text(r.bytes), 'Rest'); without(c, ...xs.slice(1).map(String), ' Do')
})
test('Angriff: Struktur nur über den ParentTree erreichbar, XFA mit festem Text ohne betroffenes Feld', async () => {
  const b = await make(['/P <</MCID 0>> BDC BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET EMC'], undefined, doc => {
    const ctx = doc.context, p = doc.getPages()[0], t = PDFString.of('Geheimwort'), reg = (o: Lit) => ctx.register(ctx.obj(o as never)), root = ctx.nextRef()
    const up = reg({ S: 'Sect', Pg: p.ref, Alt: t, P: root }), el = reg({ S: 'P', K: 0, ActualText: t, P: up })
    ctx.assign(root, ctx.obj({ Type: 'StructTreeRoot', ParentTree: { Nums: [0, [el]] } } as never)); doc.catalog.set(N('StructTreeRoot'), root); p.node.set(N('StructParents'), ctx.obj(0))
    doc.catalog.set(N('AcroForm'), ctx.obj({ Fields: [], XFA: ctx.register(ctx.flateStream('<draw>Geheimwort</draw>')) } as never))
  })
  await gone((await redactPdf(b, [await around(b, 'Geheimwort')])).bytes, 'Geheimwort')
})
test('Angriff: gedrehte Seite mit UserUnit, geerbte Ressourcen, gemeinsamer Inhaltsstrom zweier Seiten', async () => {
  const b = await make(['BT /F1 12 Tf 0 1 -1 0 200 100 Tm (Vor Geheimwort nach) Tj ET', 'q Q'], undefined, doc => {
    const [p, q] = doc.getPages(), up = p.node.Parent()!
    up.set(N('Resources'), p.node.get(N('Resources'))!); p.node.delete(N('Resources')); q.node.delete(N('Resources')); q.node.set(N('Contents'), p.node.get(N('Contents'))!)
    for (const x of [p, q]) { x.node.set(N('Rotate'), doc.context.obj(270)); x.node.set(N('UserUnit'), doc.context.obj(2)) }
  })
  const a = await around(b, 'Geheimwort'), one = await redactPdf(b, [a]), two = await redactPdf(b, [a, { ...a, page: 1 }])
  await stays(b, one.bytes, 'Geheimwort'); assert.equal(await text(one.bytes, 1), 'Vor Geheimwort nach'); assert.deepEqual(one.report.left, [{ where: 'page', page: 1 }])
  assert.ok(!(await js(one.bytes)).some(p => /Geheim/.test(p.str)))
  await gone(two.bytes, 'Geheimwort'); await stays(b, two.bytes, 'Geheimwort', 1)
  assert.equal((await load(two.bytes)).getPages()[0].getRotation().angle, 270)
})
test('Schaden: eine Schrift, deren Zeichen in Formularen und Mustern gebraucht werden, bleibt vollständig', async () => {
  const b = await make(['BT /T3 20 Tf 50 300 Td (A) Tj ET /T3 20 Tf q 1 0 0 1 50 200 cm /Fm Do Q', '/Pattern cs /P scn 0 0 9 9 re f'], doc => {
    const c = doc.context, p = (s: string) => c.register(c.stream(s))
    const T3 = c.register(c.obj({ Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 60, 90], FontMatrix: [0.01, 0, 0, 0.01, 0, 0], FirstChar: 65, LastChar: 68, Widths: [60, 60, 60, 60], Encoding: { Type: 'Encoding', Differences: [65, 'A', 'B', 'C', 'D'] }, CharProcs: { A: p('60 0 d0 1 1 1 1 re f'), B: p('60 0 d0 2 2 2 2 re f'), C: p('60 0 d0 3 3 3 3 re f'), D: p('60 0 d0 4 4 4 4 re f') } } as never))
    return { Font: { T3 }, Pattern: { P: c.register(c.stream('BT /T3 5 Tf (C) Tj ET', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 9, 9], XStep: 9, YStep: 9, Resources: { Font: { T3 } } } as never)) },
      // Das Formular schreibt mit der Schrift, die außerhalb gesetzt ist
      XObject: { Fm: c.register(c.stream('BT (B) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], Resources: {} } as never)) } }
  })
  const all = await everything((await redactPdf(b, [{ page: 0, rects: [{ x: 48, y: 295, w: 30, h: 30 }] }])).bytes)
  for (const s of ['2 2 2 2 re', '3 3 3 3 re']) assert.ok(all.includes(s), s)
})
test('Schaden: ExtGState im Textblock wirkt vor dem Zeichnen, winzige Textmatrix bleibt genau', async () => {
  const b = await make(['BT /F1 12 Tf 50 300 Td (Geheim) Tj /GS gs 9 w 10 10 50 50 re f 0 20 Td (Rest) Tj ET q 5000 0 0 5000 0 0 cm BT /F1 1 Tf 0.00234567 0 0 0.00234567 0.01 0.02 Tm (Geheim) Tj 0 1 Td (Genau hier steht ein laengerer Text) Tj ET Q'], () => ({ ExtGState: { GS: { ca: 0.5, LW: 3 } } }))
  const { bytes } = await redactPdf(b, [await around(b, 'Geheim'), await around(b, 'Geheim', 0, 1)]), c = await content(bytes)
  assert.ok(c.indexOf('/GS gs') < c.indexOf('9 w') && c.indexOf('9 w') < c.indexOf('50 50 re'), c)
  const o = (await glyphs(b)).filter((_, i) => i > 5).slice(0), g = await glyphs(bytes), last = (l: typeof g) => l[l.length - 1]
  assert.ok(Math.abs(last(o).x - last(g).x) < 0.1, `${last(o).x} / ${last(g).x}`)
})
test('Schaden: gemeinsam genutzte Maske und Formular ohne eigene Ressourcen bleiben auf anderen Seiten', async () => {
  const b = await make(['q 50 0 0 50 100 100 cm /M Do Q', 'q 50 0 0 50 0 0 cm /Y Do Q'], doc => { const M = image(doc, 2, 1, new Uint8Array([9, 9]), { ColorSpace: 'DeviceGray' }); return { XObject: { M, Y: image(doc, 2, 1, new Uint8Array([5, 5]), { ColorSpace: 'DeviceGray', SMask: M }) } } })
  const r = await redactPdf(b, [{ page: 0, rects: [{ x: 90, y: 90, w: 70, h: 70 }] }]), y = (await images(r.bytes, 1))[0]
  assert.ok(y.dict.lookup(N('SMask')) instanceof PDFStream)
  // Dasselbe Formular ohne Ressourcen meint auf jeder Seite das Bild seiner Seite
  const f = await make(['/Fm Do', '/Fm Do', '/Bi Do'], doc => ({ XObject: { Fm: doc.context.register(doc.context.stream('q 50 0 0 50 100 100 cm /Bi Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 400] } as never)), Bi: image(doc, 1, 1, new Uint8Array([1]), { ColorSpace: 'DeviceGray' }) } }), doc => {
    const p = doc.getPages()[1], x = p.node.Resources()!.lookup(N('XObject'), PDFDict).clone(doc.context); x.set(N('Bi'), image(doc, 3, 1, new Uint8Array([7, 7, 7]), { ColorSpace: 'DeviceGray' }))
    const own = doc.context.obj({ XObject: x }) as PDFDict; p.node.set(N('Resources'), own); doc.getPages()[2].node.set(N('Resources'), own); doc.getPages()[2].node.set(N('Contents'), doc.context.register(doc.context.stream('q Q')))
  })
  const s = await redactPdf(f, [{ page: 0, rects: [{ x: 120, y: 120, w: 10, h: 10 }] }, { page: 2, rects: [{ x: 1, y: 1, w: 5, h: 5 }] }]), d = await load(s.bytes)
  assert.ok(d.context.lookup(d.getPages()[1].node.Resources()!.lookup(N('XObject'), PDFDict).get(N('Bi'))) instanceof PDFStream, 'Bild der zweiten Seite fehlt')
})
const T = (x: number, y: number, s: string) => `BT /F1 12 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`
test('Versetzter unsichtbarer Text der Texterkennung wird gemeldet und lässt sich entfernen', async () => {
  // Der Scan zeigt das Wort bei y 200, seine Textebene liegt eine Zeile tiefer: Der Bereich trifft sie nicht
  const b = await make(['BT /F1 12 Tf 1 0 0 1 50 200 Tm (Sichtbar) Tj ET BT /F1 12 Tf 3 Tr 1 0 0 1 50 170 Tm (Geheimwort) Tj ET', 'BT /F1 12 Tf 3 Tr 1 0 0 1 50 170 Tm (Zweitens) Tj ET'])
  const r = await redactPdf(b, [{ page: 0, rects: [{ x: 45, y: 195, w: 100, h: 15 }] }])
  assert.deepEqual(r.report.unseen, [0])
  const tidy = await cleanPdf(r.bytes, [], r.report.unseen); assert.deepEqual(tidy.skipped, []); await gone(tidy.bytes, 'Geheimwort')
  assert.equal(await text(tidy.bytes, 1), 'Zweitens') // andere Seiten behalten ihre Textebene
})
test('Verdeckter Text unter dem Scan, mit Deckkraft 0 und in Weiß wird gemeldet; Sichtbares bleibt', async () => {
  const res = (d: PDFDocument) => ({ XObject: { X: d.context.register(d.context.stream(new Uint8Array(300).map((_, i) => i * 7), { Type: 'XObject', Subtype: 'Image', Width: 10, Height: 10, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 })) }, ExtGState: { G: { ca: 0 }, H: { ca: 0.5 }, L: { Type: 'OCG' } } })
  const scan = 'q 400 0 0 400 0 0 cm /X Do Q ', area = [{ page: 0, rects: [{ x: 45, y: 195, w: 100, h: 15 }] }], word = T(50, 240, 'Geheimwort')
  for (const [name, c, unseen, pale] of [['unter dem Bild', word + ' ' + scan, 1, 0], ['Deckkraft 0', scan + 'q /G gs ' + word + ' Q', 1, 0], ['weiß', scan + '1 g ' + word, 0, 1], ['sichtbar auf dem Bild', scan + word, 0, 0],
    ['Bild durchscheinend', word + ' q /H gs ' + scan + 'Q', 0, 0], ['Bild beschnitten', word + ' q 0 0 400 230 re W n ' + scan + 'Q', 0, 0], ['Bild auf einer Ebene', word + ' /OC /L BDC ' + scan + 'EMC', 0, 0]] as const) {
    const r = await redactPdf(await make([c], res), area)
    assert.deepEqual([r.report.unseen.length, r.report.pale.length], [unseen, pale], name)
    const tidy = await cleanPdf(r.bytes, [], [0])
    if (unseen) await gone(tidy.bytes, 'Geheimwort'); else assert.equal(await text(tidy.bytes), 'Geheimwort', name)
  }
})
test('Type3-Zeichen, das weit über seinen Vorschub hinaus zeichnet, verschwindet auch vom hinteren Teil aus', async () => {
  for (const [adv, d] of [[0, '0 0 0 0 4900 800 d1'], [500, '500 0 d0'], [500, '500 0 0 0 500 800 d1']] as const) {
    const b = await make(['BT /F1 12 Tf 50 350 Td (Oben) Tj ET BT /T3 20 Tf 50 300 Td (A) Tj ET'], doc => ({ Font: { T3: { Type: 'Font', Subtype: 'Type3', FontBBox: [0, -200, 5200, 800], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], FirstChar: 65, LastChar: 65, Widths: [adv], Encoding: { Type: 'Encoding', Differences: [65, 'w'] }, CharProcs: { w: doc.context.register(doc.context.stream(`${d} 0 0 700 700 re 4200 0 700 700 re f`)) } } } }))
    const r = await redactPdf(b, [{ page: 0, rects: [{ x: 100, y: 295, w: 60, h: 24 }] }])
    assert.equal(await text(r.bytes), 'Oben', d); await gone(r.bytes, '4200 0 700 700 re'); assert.deepEqual(r.report.asImage, [])
  }
})
test('Geteiltes Formular und geteilte Angaben: gemeldet wird die Seite, auf der der Wortlaut wirklich steht', async () => {
  const f = await make(['/Fm Do', '/Fm Do'], doc => ({ XObject: { Fm: doc.context.register(doc.context.stream('BT /F1 12 Tf 50 300 Td (Geheimwort) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 400], Resources: { Font: { F1: HELV } } } as never)) } }))
  const one = await redactPdf(f, [{ page: 0, rects: [{ x: 45, y: 295, w: 80, h: 20 }] }])
  assert.deepEqual(one.report.left, [{ where: 'page', page: 1 }])
  const two = await redactPdf(await make(['/Span /P1 BDC ' + T(50, 300, 'Geheimwort') + ' EMC', '/Span /P1 BDC ' + T(50, 300, 'Andere') + ' EMC', T(50, 300, 'Nichts'), '/Span /P1 BDC EMC'], doc => ({ Properties: { P1: doc.context.register(doc.context.obj({ ActualText: PDFString.of('Geheimwort') })) } })), [{ page: 0, rects: [{ x: 45, y: 295, w: 80, h: 20 }] }])
  assert.deepEqual(two.report.left.map(l => [l.where, l.page]).sort(), [['page', 1], ['page', 3]])
})
test('Leere, untereinander gleiche Streifen eines Scans gelten nicht als wiederholtes Bild', async () => {
  const strip = (d: PDFDocument, ink: boolean) => d.context.register(d.context.stream(new Uint8Array(1000).fill(255).map((v, i) => ink && i % 100 > 20 && i % 100 < 40 ? 0 : v), { Type: 'XObject', Subtype: 'Image', Width: 100, Height: 10, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }))
  const at = (n: string, y: number) => `q 300 0 0 30 50 ${y} cm /${n} Do Q `, res = (d: PDFDocument) => ({ XObject: { A: strip(d, false), B: strip(d, true), C: strip(d, false) } })
  const { report } = await redactPdf(await make([at('A', 260) + at('B', 230) + at('C', 200) + at('A', 100)], res), [{ page: 0, rects: [{ x: 100, y: 210, w: 100, h: 70 }] }])
  assert.deepEqual(report.pics, [])
  assert.deepEqual((await redactPdf(await make([at('A', 260) + at('B', 230), at('B', 100)], res), [{ page: 0, rects: [{ x: 100, y: 210, w: 100, h: 70 }] }])).report.pics, [1])
})
test('Hervorhebung ohne Darstellung: gezählt und vom Sichtvergleich ausgenommen, die Seite bleibt Text', async () => {
  const b = await make([T(50, 300, 'Vor Geheimwort nach')], undefined, doc => doc.getPages()[0].node.set(N('Annots'), doc.context.obj([{ Type: 'Annot', Subtype: 'Highlight', Rect: [70, 295, 150, 315], QuadPoints: [70, 315, 150, 315, 70, 295, 150, 295], C: [1, 1, 0] }] as never)))
  const annots = async (x: Uint8Array) => (await load(x)).getPages()[0].node.Annots()?.size() ?? 0
  // Wie der Browser: Zeigt nur eine der beiden Dateien die Hervorhebung, sehen sie verschieden aus
  const r = await redactPdf(b, [await around(b, 'Geheimwort')], { ...fake(), same: async (x, y) => (await annots(x)) === (await annots(y)) })
  assert.deepEqual(r.report.asImage, []); assert.equal(r.report.plain, 1); assert.equal(await text(r.bytes), 'Vor  nach')
})
test('Trennstrich am Zeilenende: der Wortlaut wird auch getrennt gefunden', async () => {
  const cut = `BT /F1 12 Tf 14 TL 50 200 Td (Der Code Zebra-) Tj T* (fink4711 gilt) Tj ET`, b = await make([T(50, 300, 'Code Zebrafink4711'), cut])
  assert.deepEqual((await redactPdf(b, [await around(b, 'Zebrafink4711')])).report.left, [{ where: 'page', page: 1 }])
  assert.deepEqual((await redactPdf(b, [await around(b, 'Zebra-', 1), await around(b, 'fink4711', 1)].map(a => ({ ...a, page: 1 })))).report.left, [{ where: 'page', page: 0 }])
})
test('Nur geschätzte Lage: Der Wortlaut wird danach gesucht; im Bild oder ohne lesbaren Text gilt das Ergebnis als ungeprüft', async () => {
  const b = await make([T(50, 300, 'Vor Geheimwort nach')]), miss = { page: 0, rects: [{ x: 300, y: 295, w: 50, h: 20 }] }
  const r = (await redactPdf(b, [{ ...miss, guess: ['Geheimwort'] }])).report
  assert.deepEqual([r.left, r.unsure], [[{ where: 'page', page: 0 }], []])
  assert.deepEqual((await redactPdf(b, [{ ...miss, guess: ['Anderswo'] }])).report.unsure, [0])
  assert.deepEqual((await redactPdf(b, [{ ...miss, guess: ['Geheimwort'] }], { ...fake(), same: async () => false })).report.unsure, [0])
})
test('Gegenprobe ohne die schwarzen Flächen: Verbliebenes führt zum Bild', async () => {
  const b = await make([T(50, 300, 'Vor Geheimwort nach')]), a = await around(b, 'Geheimwort')
  let bare = ''
  const r = await redactPdf(b, [a], { ...fake(), same: async (_x, y) => { bare = await content(y); return 'rest' } })
  assert.deepEqual(r.report.asImage, [{ page: 0, why: 'rest' }]); assert.doesNotMatch(bare, /q 0 g/)
  const w = 80, h = 40, img = (dot: (x: number, y: number) => number) => { const p = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = dot(x, y); p.set([v, v, v, 255], (y * w + x) * 4) } return p }
  const word = img((x, y) => y > 12 && y < 28 && x % 6 < 3 ? 0 : 255), box = [[10, 8, 70, 32]]
  assert.ok(leftInside(word, word, w, h, box, []))
  assert.ok(!leftInside(word, img(() => 255), w, h, box, [])); assert.ok(!leftInside(word, img((x, y) => y > 4 && y < 36 ? 0 : 255), w, h, box, []), 'überschriebenes Bild')
  assert.ok(!leftInside(word, word, w, h, box, [[0, 0, 80, 40]]), 'bleibendes Zeichen'); const grey = img(x => x * 3); assert.ok(!leftInside(grey, grey, w, h, box, []), 'Verlauf')
})
test('Kurze Wörter werden als ganzes Wort weitergesucht', async () => {
  const b = await make([T(50, 200, 'Herr Max kommt'), T(50, 200, 'Auch Max war da'), T(50, 200, 'Maximal zwei')], undefined, d => d.setTitle('Akte Max'))
  const { report } = await redactPdf(b, [await around(b, 'Max')])
  assert.deepEqual(report.left.filter(l => l.where === 'page').map(l => l.page), [1]); assert.ok(report.left.some(l => l.where !== 'page'))
})
test('Dasselbe Bild auf einer anderen Seite wird gemeldet', async () => {
  const img = (ctx: PDFDocument['context']) => ctx.register(ctx.stream(new Uint8Array(300).map((_, i) => i * 7), { Type: 'XObject', Subtype: 'Image', Width: 10, Height: 10, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }))
  const draw = 'q 100 0 0 100 50 200 cm /X Do Q', area = [{ page: 0, rects: [{ x: 60, y: 210, w: 30, h: 30 }] }]
  assert.deepEqual((await redactPdf(await make([draw, T(50, 50, 'ohne'), draw], d => ({ XObject: { X: img(d.context) } })), area)).report.pics, [2])
  assert.deepEqual((await redactPdf(await make([draw, T(50, 50, 'ohne')], d => ({ XObject: { X: img(d.context) } })), area)).report.pics, [])
})
test('Sichtvergleich: verschobene Kantenglättung zählt nicht, fehlende und neue Linien schon', () => {
  const w = 200, h = 100, img = (dot: (x: number, y: number) => number) => { const p = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = dot(x, y); p.set([v, v, v, 255], (y * w + x) * 4) } return p }
  const stripes = (shift: number) => img((x, y) => y % 10 < 6 && x > 10 ? 255 * Math.min(1, Math.abs(((x + shift) % 8) - 4) / 2) : 255)
  assert.ok(sameLook(stripes(0), stripes(0.4), w, h, []))
  // Seitwärts laufender Text: Ein Buchstabenstrich liegt waagerecht und rückt um einen Bildpunkt
  const bar = (y0: number) => img((x, y) => x > 40 && x < 54 && y >= y0 && y < y0 + 4 ? 0 : 255)
  assert.ok(sameLook(bar(50), bar(51), w, h, [])); assert.ok(!sameLook(bar(50), bar(53), w, h, []))
  // Durchgestrichener Text: Der Strich berührt überall Buchstaben
  const text = (x: number, y: number) => y > 40 && y < 60 && x > 20 && x < 150 && x % 4 < 2 ? 0 : 255
  assert.ok(!sameLook(img((x, y) => y === 50 && x > 20 && x < 90 ? 0 : text(x, y)), img(text), w, h, []))
  const blank = img(() => 255), line = img((_, y) => y === 50 ? 0 : 255)
  assert.ok(!sameLook(line, blank, w, h, [])); assert.ok(!sameLook(blank, line, w, h, []))
  assert.ok(sameLook(line, blank, w, h, [[0, 45, w, 55]]))
})
// [/feature:pdfprotect]
