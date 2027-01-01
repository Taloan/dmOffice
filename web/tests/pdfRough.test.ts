// PDF-Editor: ungewöhnlich gebaute Dateien (geteilte Ressourcen im Seitenbaum, für pdf-lib unlesbare Objekte, gemischte Verweistabellen) beim Schwärzen und Bereinigen
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodePDFRawStream, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { cleanPdf, inspect, readProps, sameShown, writeProps } from '../src/pdf/clean.ts'
import { glyphsOf } from '../src/pdf/content.ts'
import { initialPages } from '../src/pdf/model.ts'
import { redactPdf, type RedactEnv } from '../src/pdf/redact.ts'
import { applyEdits } from '../src/pdf/write.ts'

/** Datei aus rohen Objekten (Nummer → Text oder [Wörterbuch, Strom]) */
function raw(objs: Record<number, string | [string, string]>, tail = ''): Uint8Array {
  let s = '%PDF-1.7\n'
  const at: Record<number, number> = {}, max = Math.max(...Object.keys(objs).map(Number))
  for (const [n, o] of Object.entries(objs)) { at[+n] = s.length; s += `${n} 0 obj\n${typeof o === 'string' ? o : `<<${o[0]}/Length ${o[1].length}>>\nstream\n${o[1]}\nendstream`}\nendobj\n` }
  const x = s.length
  s += `xref\n0 ${max + 1}\n0000000000 65535 f \n` + Array.from({ length: max }, (_, i) => at[i + 1] === undefined ? '0000000000 65535 f \n' : `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')
  return Uint8Array.from(Buffer.from(`${s}trailer\n<</Size ${max + 1}/Root 1 0 R${tail}>>\nstartxref\n${x}\n%%EOF\n`, 'latin1'))
}
const FONT = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>', FORM = '/Type/XObject/Subtype/Form/BBox[0 0 400 800]/Resources<</Font<</F1 9 0 R>>>>'
const word = (t: string, y = 700) => `BT /F1 12 Tf 50 ${y} Td (${t}) Tj ET`
const file = (o: { pages?: string; res?: string; page?: string; content?: string; cat?: string; more?: Record<number, string | [string, string]> }) => raw({
  1: `<</Type/Catalog/Pages 2 0 R${o.cat ?? ''}>>`, 2: `<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 400 800]${o.pages ?? ''}>>`,
  3: `<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 9 0 R>>${o.res ?? ''}>>${o.page ?? ''}>>`, 4: ['', o.content ?? ''], 9: FONT, ...o.more,
})
const AREA = [{ page: 0, rects: [{ x: 45, y: 690, w: 200, h: 30 }] }]
async function shows(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 }), d = await task.promise, out: string[] = []
  for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map(x => (x as { str: string }).str).filter(s => s.trim()).join('|'))
  await task.destroy()
  return out
}
/** Alle Rohbytes samt entpackten Strömen */
async function all(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  return [Buffer.from(bytes).toString('latin1'), ...doc.context.enumerateIndirectObjects().map(([, o]) => { if (!(o instanceof PDFRawStream)) return o.toString(); try { return Buffer.from(decodePDFRawStream(o).decode()).toString('latin1') } catch { return '' } })].join('\n')
}
/** Kleinstes PNG als Seitenbild; Größe im Verhältnis der Seite */
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAAD0lEQVR4nGP4//8/AwgAABP5Bfvwsq2nAAAAAElFTkSuQmCC', 'base64'))
const env: RedactEnv = { raster: async () => ({ png, width: 400, height: 800 }) }

for (const [name, junk] of [['falsche Zahl', '/Foo 1.2.3'], ['fehlender Wert', '/Foo ']]) test(`Unlesbares Formular (${name}): Seite wird zum Bild, ohne Bildausgabe bricht das Schwärzen ab`, async () => {
  const b = file({ res: '/XObject<</X 6 0 R>>', content: `${word('Offen', 600)} /X Do`, more: { 6: [FORM + junk, word('Geheim')] } })
  assert.match((await shows(b))[0], /Geheim/)
  await assert.rejects(redactPdf(b, AREA))
  const r = await redactPdf(b, AREA, env)
  assert.deepEqual(r.report.asImage, [{ page: 0, why: 'object' }]); assert.ok(!(await all(r.bytes)).includes('Geheim'))
})
test('Formular nur in den Ressourcen des Seitenbaums: Text darin wird geschwärzt, die andere Seite behält es', async () => {
  const b = raw({
    1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2/MediaBox[0 0 400 800]/Resources<</XObject<</X 6 0 R>>>>>>',
    3: '<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 9 0 R>>>>>>', 5: '<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 9 0 R>>>>>>',
    4: ['', `${word('Offen', 600)} /X Do`], 6: [FORM, word('Geheim')], 9: FONT,
  })
  const one = await redactPdf(b, AREA)
  assert.deepEqual(await shows(one.bytes), ['Offen', 'Offen|Geheim']); assert.equal(one.report.glyphs, 6); assert.deepEqual(one.report.left, [{ where: 'page', page: 1 }])
  const both = await redactPdf(b, [...AREA, { ...AREA[0], page: 1 }])
  assert.deepEqual(await shows(both.bytes), ['Offen', 'Offen']); assert.ok(!(await all(both.bytes)).includes('Geheim'))
})
test('Unlesbare Anmerkung im Bereich entfällt, außerhalb bleibt sie; ein Feld nimmt seinen Wert mit', async () => {
  const note = (y: number, t: string, ap = 6) => `<</Type/Annot/Subtype/FreeText/Rect[50 ${y} 200 ${y + 20}]/Contents(${t})/DA(/Helv 12 Tf)/AP<</N ${ap} 0 R>>/Foo 1.2.3 >>`
  const b = file({ page: '/Annots[8 0 R 10 0 R 12 0 R]', cat: '/AcroForm<</Fields[11 0 R]>>', content: word('Offen', 600), more: {
    6: [FORM, word('Geheim')], 7: [FORM, word('Bleibt')], 8: note(690, 'Geheim'), 10: note(300, 'Bleibt', 7), 11: '<</FT/Tx/T(f)/V(Geheimwert)/Kids[12 0 R]>>', 12: '<</Type/Annot/Subtype/Widget/Parent 11 0 R/Rect[50 690 200 710]/Foo 1.2.3 >>' } })
  const r = await redactPdf(b, AREA), t = await all(r.bytes)
  assert.ok(!t.includes('Geheim')); assert.ok(t.includes('Bleibt')); assert.deepEqual([r.report.annots, r.report.fields], [1, 1])
})
for (const props of ['<</M<</ActualText(Geheim)>>>>', '8 0 R']) test(`Wortlaut unmittelbar in den Ressourcen (${props[0] === '<' ? 'direkt' : 'eigenes Objekt'})`, async () => {
  const b = file({ res: `/Properties ${props}`, content: `/Span/M BDC ${word('XY1')} EMC`, more: { 8: '<</M<</ActualText(Geheim)>>>>' } })
  const r = await redactPdf(b, AREA)
  assert.ok(!(await all(r.bytes)).includes('Geheim'))
})
test('Hinweis auf weitere Stellen: Koordinaten und Befehle zählen nicht als Text, ein geteiltes Wort schon', async () => {
  const two = (second: string) => raw({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2/MediaBox[0 0 400 800]/Resources<</Font<</F1 9 0 R>>>>>>',
    3: '<</Type/Page/Parent 2 0 R/Contents 4 0 R>>', 5: '<</Type/Page/Parent 2 0 R/Contents 6 0 R>>', 4: ['', word('1021')], 6: ['', second], 9: FONT })
  assert.deepEqual((await redactPdf(two(`102 10 210 20 re f ${word('Nichts')}`), AREA)).report.left, [])
  assert.deepEqual((await redactPdf(two('BT /F1 12 Tf 50 700 Td [(10) -20 (21)] TJ ET'), AREA)).report.left, [{ where: 'page', page: 1 }])
})
test('Vorlagenseite behält ihre Schrift', async () => {
  const b = file({ content: word('Geheim'), cat: '/Names<</Templates<</Names[(v) 5 0 R]>>>>', more: { 5: '<</Type/Template/MediaBox[0 0 400 800]/Resources<</Font<</F1 9 0 R>>>>/Contents 7 0 R>>', 7: ['', word('Muster')] } })
  const t = await all((await redactPdf(b, AREA)).bytes)
  assert.ok(t.includes('Muster') && t.includes('Helvetica') && !t.includes('Geheim'))
})
const LAYER = '/OCProperties<</OCGs[7 0 R]/D<</OFF[7 0 R]/Order[]>>>>', OCG = '<</Type/OCG/Name(Ebene)>>'
test('Ausgeblendete Ebene aus den Ressourcen des Seitenbaums wird entfernt', async () => {
  const b = file({ pages: '/Resources<</Properties<</L 7 0 R>>>>', cat: LAYER, content: `/OC/L BDC ${word('Geheim')} EMC ${word('Offen', 600)}`, more: { 7: OCG } })
  assert.ok((await inspect(b)).hidden > 0)
  const r = await cleanPdf(b, ['hidden'])
  assert.deepEqual(r.skipped, []); assert.deepEqual(await shows(r.bytes), ['Offen']); assert.ok(!(await all(r.bytes)).includes('Geheim'))
})
test('Lässt sich eine Ebene nicht zuordnen, bleiben Seite und Ebenensteuerung und die Seite wird gemeldet', async () => {
  const form = file({ cat: LAYER, res: '/XObject<</X 6 0 R>>', content: '/X Do', more: { 6: [FORM + '/OC 7 0 R/Foo 1.2.3', word('Geheim')], 7: OCG } })
  const name = file({ cat: LAYER, content: `/OC/Fehlt BDC ${word('Geheim')} EMC`, more: { 7: OCG } })
  const note = file({ cat: LAYER, page: '/Annots[8 0 R]', more: { 7: OCG, 8: '<</Type/Annot/Subtype/FreeText/Rect[50 690 200 710]/Contents(Geheim)/OC 7 0 R/Foo 1.2.3 >>' } })
  for (const b of [form, name, note]) { const r = await cleanPdf(b, ['hidden']); assert.deepEqual(r.skipped, [0]); assert.match(await all(r.bytes), /OCProperties/) }
})
test('Unlesbare Skript-Aktionen werden entfernt und gezählt, eine Ressource namens AA nicht', async () => {
  const js = '<</S/JavaScript/JS(app.alert)/Foo 1.2.3 >>', b = file({ page: '/Annots[8 0 R]', cat: '/OpenAction 11 0 R', res: '/XObject<</X 12 0 R>>', content: '/X Do', more: {
    8: '<</Type/Annot/Subtype/Link/Rect[0 0 9 9]/AA<</Bl 10 0 R/Fo 10 0 R>>>>', 10: js, 11: js, 12: [FORM.replace('/Resources<<', '/Resources<</XObject<</AA 13 0 R>>') + '/AA<</X 13 0 R>>', '/AA Do'], 13: [FORM + '/Foo 1.2.3', word('Bild')] } })
  assert.equal((await inspect(b)).scripts, 3)
  const t = await all((await cleanPdf(b, ['scripts'])).bytes)
  assert.ok(!t.includes('app.alert') && t.includes('Bild'))
})
/** Tabelle mit /Info und /ID, dahinter ein Querverweisstrom ohne beide, wie ihn Acrobat schreibt */
function hybrid() {
  const objs = { 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 400 800]>>', 3: '<</Type/Page/Parent 2 0 R>>', 4: '<</Title(Vertrag)/Author(Muster)/CreationDate(D:20200101000000Z)/Eigen(Angabe)>>' }
  const s = Buffer.from(raw(objs, '/Info 4 0 R/ID[<00><01>]/XRefStm 99999')).toString('latin1'), i = s.indexOf('startxref'), at = s.indexOf('xref\n')
  const st = `6 0 obj\n<</Type/XRef/Size 7/Root 1 0 R/W[1 2 1]/Index[5 1]/Length 4>>\nstream\n\0\0\0\0\nendstream\nendobj\n`
  return Uint8Array.from(Buffer.from(s.slice(0, i).replace('99999', String(i + (String(i).length - 5))) + st + `startxref\n${at}\n%%EOF\n`, 'latin1'))
}
test('Dokumentinfo aus der Verweistabelle bleibt, wenn ein Querverweisstrom ohne sie folgt', async () => {
  const b = hybrid(), p = (await readProps(b)).props
  assert.deepEqual([p.title, p.author], ['Vertrag', 'Muster'])
  const info = async (x: Uint8Array) => { const t = getDocument({ data: x.slice(), verbosity: 0 }), i = (await (await t.promise).getMetadata()).info as Record<string, unknown>; await t.destroy(); return [i.Title, i.Author, !!i.CreationDate, (i.Custom as Record<string, string>)?.Eigen] }
  const want = ['Vertrag', 'Muster', true, 'Angabe']
  assert.deepEqual(await info(await writeProps(b, { ...p, subject: 'Neu' })), want); assert.deepEqual(await info((await cleanPdf(b, ['marks'])).bytes), want)
  assert.deepEqual(await info(await applyEdits(b, { others: [], pages: initialPages(1), annots: [], removed: [], forms: {}, author: '' })), want)
})
// ---------------------------------------------------------------- Formularfelder
const field = (o: { form?: string; field: string; ap?: string; apText?: string }) => file({ page: '/Annots[8 0 R]', cat: `/AcroForm<</Fields[8 0 R]/DR<</Font<</Helv 9 0 R>>>>/DA(/Helv 12 Tf 0 g)${o.form ?? ''}>>`, more: {
  6: ['/Type/XObject/Subtype/Form/BBox[0 0 200 20]/Resources<</Font<</F1 9 0 R>>>>', `BT /F1 12 Tf 2 5 Td (${o.apText ?? ''}) Tj ET`], 8: `<</Type/Annot/Subtype/Widget/Rect[50 700 250 720]/T(f)/DA(/Helv 12 Tf 0 g)${o.field}${o.apText ? '/AP<</N 6 0 R>>' : ''}>>` } })
const STALE = '/NeedAppearances true', LIST = '/FT/Ch/Ff 131072/Opt[[(DE)(Deutschland)][(AT)(Oesterreich)]]/V(DE)', PW = '/FT/Tx/Ff 8192/V(geheim)'
const flat = async (b: Uint8Array) => { const r = await cleanPdf(b, ['fields', 'scripts']); return [(await shows(r.bytes))[0], r.skipped.length] }
test('Felder in Text wandeln: Anzeigetext statt Exportwert, formatierte Zahl und Passwortsterne bleiben', async () => {
  for (const b of [field({ form: STALE, field: LIST, apText: 'Deutschland' }), field({ form: STALE, field: LIST }), field({ field: LIST }), field({ field: LIST, apText: 'Deutschland' })]) assert.deepEqual(await flat(b), ['Deutschland', 0])
  const num = '/FT/Tx/V(1234.5)/AA<</F<</S/JavaScript/JS(x)>>>>'
  assert.deepEqual(await flat(field({ form: STALE, field: num, apText: '1.234,50 EUR' })), ['1.234,50 EUR', 0])
  assert.deepEqual(await flat(field({ form: STALE, field: '/FT/Tx/V(neu)', apText: 'alt' })), ['neu', 0])
  assert.deepEqual(await flat(field({ form: STALE, field: PW, apText: '***' })), ['******', 0])
  assert.deepEqual(await flat(field({ field: PW, apText: 'geheim' })), ['******', 0]) // Darstellung mit Klartext aus anderen Programmen
  // Veraltete Darstellung eines formatierten Felds: der Wert zählt
  for (const [v, t] of [['1234.5', '1.234,50 €'], ['1234.5', '$1,234.50'], ['1000', '1.000'], ['33.333333333333336', '33,33'], ['0.19', '19 %'], ['-500', '-500,00'], ['-500', '(500,00)'], ['01067', '01067'], ['5.1.2026', '05.01.2026'], ['2026-01-05', '5. Januar 2026'], ['2026-01-05', '01/05/26'], ['12345678', '1234 5678'], ['0', '0,00'], ['ja', 'Ja']]) assert.ok(sameShown(v, t), `${v} = ${t}`)
  for (const [v, t] of [['10', '1,00'], ['1000', '100,00'], ['1000', '10,00'], ['50', '5,00'], ['-500', '500,00'], ['500', '-500,00'], ['01067', '1067'], ['2026-01-05', '06.01.2026'], ['12', ''], ['neu', 'alt'], ['0', '100,00']]) assert.ok(!sameShown(v, t), `${v} ≠ ${t}`)
  for (const old of ['99,00 EUR', ' ']) assert.deepEqual(await flat(field({ form: STALE, field: num, apText: old })), ['1234.5', 0])
  const bare = field({ field: PW }), r = await cleanPdf(bare, ['fields'])
  assert.deepEqual(await shows(r.bytes), ['******']); assert.ok(!(await all(r.bytes)).includes('geheim'))
})
test('Häkchen ohne /AS bleibt gesetzt', async () => {
  const box = (state: string) => file({ page: '/Annots[8 0 R]', cat: '/AcroForm<</Fields[8 0 R]>>', more: { 6: [FORM, word('AN', 5)], 7: [FORM, word('AUS', 5)], 8: `<</Type/Annot/Subtype/Widget/FT/Btn/T(k)/Rect[50 700 70 720]${state}/AP<</N<</Yes 6 0 R/Off 7 0 R>>>>>>` } })
  for (const [s, t] of [['/V/Yes', 'AN'], ['/V/Yes/AS/Yes', 'AN'], ['/V/Yes/AS/Off', 'AUS'], ['', 'AUS']]) assert.equal((await flat(box(s)))[0], t, s)
})
test('Ausfüllen: Auswahlliste zeigt den Anzeigetext, Passwortfeld nie den Klartext; der Wert bleibt', async () => {
  const fill = (b: Uint8Array, v: string) => applyEdits(b, { others: [], pages: initialPages(1), annots: [], removed: [], forms: { f: v }, author: '' })
  const a = await PDFDocument.load(await fill(field({ field: LIST, apText: 'Deutschland' }), 'AT')), look = async (d: PDFDocument) => (await shows((await cleanPdf(await d.save({ updateFieldAppearances: false }), ['fields'])).bytes))[0]
  assert.deepEqual(a.getForm().getDropdown('f').getSelected(), ['AT']); assert.equal(await look(a), 'Oesterreich')
  const p = await PDFDocument.load(await fill(field({ field: PW, apText: '***' }), 'Neues!'))
  assert.equal(p.getForm().getTextField('f').getText(), 'Neues!'); assert.equal(await look(p), '******')
})
test('Ein Wert mit fremden Zeichen lässt die übrigen Felder nicht stehen und zeigt nicht den alten Wert', async () => {
  const w = (n: number, t: string, x: number) => `<</Type/Annot/Subtype/Widget/FT/Tx/Rect[50 ${x} 250 ${x + 20}]/T(${t})/DA(/Helv 12 Tf 0 g)/V(alt)/AP<</N ${n} 0 R>>>>`, ap: [string, string] = ['/Type/XObject/Subtype/Form/BBox[0 0 200 20]/Resources<</Font<</F1 9 0 R>>>>', 'BT /F1 12 Tf 2 5 Td (alt) Tj ET']
  const b = file({ page: '/Annots[8 0 R 10 0 R]', cat: '/AcroForm<</Fields[8 0 R 10 0 R]/DA(/Helv 12 Tf 0 g)>>', more: { 6: ap, 7: ap, 8: w(6, 'a', 700), 10: w(7, 'b', 600) } })
  const out = await PDFDocument.load(await applyEdits(b, { others: [], pages: initialPages(1), annots: [], removed: [], forms: { a: '漢字', b: 'neu' }, author: '' })), f = out.getForm()
  assert.equal(f.getTextField('a').getText(), '漢字'); assert.equal(f.getTextField('a').acroField.getWidgets()[0].getAppearances(), undefined)
  assert.ok(!(await all(await out.save({ updateFieldAppearances: false }))).includes('(alt)'))
})
test('Felder in Text wandeln und Verborgenes entfernen zusammen: keine Seite bleibt übrig', async () => {
  const d = await PDFDocument.create(), pg = d.addPage([400, 800]), f = d.getForm().createTextField('f')
  f.setText('Wert'); f.addToPage(pg, { x: 50, y: 700, width: 200, height: 20, borderWidth: 1 })
  const r = await cleanPdf(await d.save(), ['fields', 'hidden'])
  assert.deepEqual(r.skipped, []); assert.deepEqual(await shows(r.bytes), ['Wert'])
})
test('Offener Pfad: gleicher Maßstab nach q und Q bleibt Text, bei gewechseltem wird die Seite zum Bild und beim Bereinigen gemeldet', async () => {
  const same = await redactPdf(file({ content: `q 10 10 50 50 re Q q 20 20 5 5 re f Q ${word('Geheim')}` }), AREA)
  assert.deepEqual(same.report.asImage, []); assert.match(await all(same.bytes), /10 10 50 50 re\s+20 20 5 5 re\s+f/)
  for (const c of ['q 2 0 0 2 7 0 cm 10 10 50 50 re Q 1 1 m 9 9 l f', '50 1000 m 60 1010 l 1 0 0 1 0 -300 cm S', 'q 50 60 50 50 re 2 0 0 2 0 0 cm f Q']) {
    assert.deepEqual((await redactPdf(file({ content: `${c} ${word('Geheim')}` }), AREA, env)).report.asImage, [{ page: 0, why: 'path' }])
    const b = file({ content: `${c} ${word('weit weg', 5000)}` }), r = await cleanPdf(b, ['hidden'])
    assert.deepEqual(r.skipped, [0]); assert.ok((await all(r.bytes)).includes(c))
  }
})
test('Unlesbare Liste der Anmerkungen oder unlesbares Formular: Schwärzen bricht ab, Bereinigen meldet die Seite', async () => {
  const list = file({ page: '/Annots 8 0 R', content: word('Offen'), more: { 8: '[<</Type/Annot/Subtype/FreeText/Rect[50 690 200 710]/Contents(Geheim)/Foo 1.2.3 >>]' } })
  await assert.rejects(redactPdf(list, AREA, env), { name: 'RedactError' }); assert.deepEqual((await cleanPdf(list, ['comments'])).skipped, [0])
  await assert.rejects(redactPdf(file({ cat: '/AcroForm 11 0 R', content: word('Offen'), more: { 11: '<</Fields[]/XFA 14 0 R/Foo 1.2.3 >>', 14: ['', 'Geheim'] } }), AREA, env), { name: 'RedactError' })
})
test('Unlesbares übergeordnetes Feld nimmt seinen Wert mit', async () => {
  const b = file({ page: '/Annots[12 0 R]', cat: '/AcroForm<</Fields[11 0 R]>>', content: word('Offen', 600), more: { 11: '<</FT/Tx/T(f)/V(Geheimwert)/Kids[12 0 R]/Foo 1.2.3 >>', 12: '<</Type/Annot/Subtype/Widget/Parent 11 0 R/Rect[50 690 200 710]>>' } })
  const r = await redactPdf(b, AREA); assert.equal(r.report.fields, 1); assert.ok(!(await all(r.bytes)).includes('Geheim'))
})
const PAT = '/Type/Pattern/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 400 800]/XStep 400/YStep 800/Resources<</Font<</F1 9 0 R>>>>', GROUP = `${FORM}/Group<</S/Transparency/CS/DeviceGray>>`, FILL = '/Pattern cs /P scn 0 0 400 800 re f', MASK = '/G gs 0 0 400 800 re f'
test('Seite als Bild: Muster und weiche Masken aus gemeinsamen Ressourcen verschwinden, außer eine andere Seite braucht sie', async () => {
  const two = (res: string, one: string, other: string, body: [string, string]) => raw({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2/MediaBox[0 0 400 800]>>',
    3: '<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources 10 0 R>>', 5: '<</Type/Page/Parent 2 0 R/Contents 7 0 R/Resources 10 0 R>>', 4: ['', one], 7: ['', other], 6: body, 9: FONT, 10: `<</Font<</F1 9 0 R>>${res}>>` })
  for (const [res, use, body] of [['/Pattern<</P 6 0 R>>', FILL, [PAT, word('Geheim')]], ['/ExtGState<</G<</SMask<</S/Luminosity/G 6 0 R>>>>>>', MASK, [GROUP, word('Geheim')]]] as [string, string, [string, string]][]) {
    const alone = await redactPdf(two(res, use, word('Offen'), body), AREA, env)
    assert.equal(alone.report.asImage.length, 1); assert.ok(!(await all(alone.bytes)).includes('Geheim'), res); assert.equal((await shows(alone.bytes))[1], 'Offen')
    assert.ok((await all((await redactPdf(two(res, use, use, body), AREA, env)).bytes)).includes('Geheim'), 'andere Seite behält es')
    const tree = await redactPdf(file({ pages: `/Resources<<${res}>>`, content: use, more: { 6: body } }), AREA, env)
    assert.ok(!(await all(tree.bytes)).includes('Geheim'), 'Seitenbaum ' + res)
  }
})
test('Unlesbare Ressourcen im Seitenbaum: Schwärzen bricht ab statt den Inhalt stehen zu lassen', async () => {
  const more = (o: string) => ({ 6: [FORM, word('Geheim')] as [string, string], 8: o })
  await assert.rejects(redactPdf(file({ pages: '/Resources 8 0 R', content: '/X Do', more: more('<</XObject<</X 6 0 R>>/Foo 1.2.3 >>') }), AREA, env), { name: 'RedactError' })
  await assert.rejects(redactPdf(file({ pages: '/Resources<</XObject 8 0 R>>', content: '/X Do', more: more('<</X 6 0 R/Foo 1.2.3 >>') }), AREA, env), { name: 'RedactError' })
  const own = await redactPdf(file({ res: '/XObject 8 0 R', content: '/X Do', more: more('<</X 6 0 R/Foo 1.2.3 >>') }), AREA, env)
  assert.equal(own.report.asImage.length, 1); assert.ok(!(await all(own.bytes)).includes('Geheim'))
})
test('Ersatztext in unlesbaren Strukturelementen und verschachtelten Angaben entfällt', async () => {
  const s = file({ cat: '/StructTreeRoot 10 0 R/MarkInfo<</Marked true>>', page: '/StructParents 0', content: `/P<</MCID 0>>BDC ${word('XY1')} EMC`, more: { 10: '<</Type/StructTreeRoot/K 11 0 R/ParentTree<</Nums[0[11 0 R]]>>>>', 11: '<</S/P/P 10 0 R/Pg 3 0 R/K 0/ActualText(Geheim)/Foo 1.2.3 >>' } })
  const m = file({ res: '/Properties<</M<</MCID 0/X 8 0 R>>>>', content: `/P/M BDC ${word('XY1')} EMC`, more: { 8: '<</ActualText(Geheim)/Foo 1.2.3 >>' } })
  for (const b of [s, m]) assert.ok(!(await all((await redactPdf(b, AREA)).bytes)).includes('Geheim'))
})
test('Skripte in unlesbaren Trägern: entfernt oder die Seite wird gemeldet', async () => {
  const js = '<</S/JavaScript/JS(app.alert)>>', odd = '/Foo 1.2.3 >>'
  for (const b of [file({ cat: '/Names<</JavaScript 8 0 R>>', more: { 8: `<</Names[(a) ${js}]${odd}` } }), file({ cat: '/Names 8 0 R', more: { 8: `<</JavaScript<</Names[(a) ${js}]>>${odd}` } }), file({ page: '/AA 8 0 R', more: { 8: `<</O ${js}${odd}` } }), file({ cat: '/OpenAction 8 0 R', more: { 8: `<</S/Java#53cript/JS(app.alert)${odd}` } })]) {
    assert.equal((await inspect(b)).scripts, 1); const r = await cleanPdf(b, ['scripts']); assert.deepEqual(r.skipped, []); assert.ok(!(await all(r.bytes)).includes('app.alert'))
  }
  const note = (x: string) => file({ page: '/Annots[8 0 R]', more: { 8: `<</Type/Annot/Subtype/Link/Rect[0 0 9 9]${x}${odd}` } })
  assert.deepEqual((await cleanPdf(note(`/A${js}`), ['scripts'])).skipped, [0]); assert.deepEqual((await cleanPdf(note(''), ['scripts'])).skipped, [])
})
test('Entfernte Dokumentinfo kommt durch eine spätere Fassung der Datei nicht zurück', async () => {
  const old = Buffer.from(raw({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 400 800]>>', 3: '<</Type/Page/Parent 2 0 R>>', 4: '<</Title(Alt)/Author(Muster)>>' }, '/Info 4 0 R/ID[<00><01>]')).toString('latin1'), prev = /startxref\n(\d+)/.exec(old)![1]
  const b = Uint8Array.from(Buffer.from(`${old}6 0 obj\n<</Type/XRef/Size 7/Root 1 0 R/Prev ${prev}/W[1 2 1]/Index[4 1]/Length 4>>\nstream\n\0\0\0\x01\nendstream\nendobj\nstartxref\n${old.length}\n%%EOF\n`, 'latin1'))
  assert.deepEqual([(await readProps(b)).props.title, (await readProps(b)).props.author], ['', ''])
})
test('Auch bei klassischem Trailer bleibt die entfernte Dokumentinfo weg', async () => {
  const old = Buffer.from(raw({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[0 0 400 800]>>', 3: '<</Type/Page/Parent 2 0 R>>', 4: '<</Title(Alt)/Author(Muster)>>' }, '/Info 4 0 R')).toString('latin1'), prev = /startxref\n(\d+)/.exec(old)![1]
  const later = (x: string) => Uint8Array.from(Buffer.from(`${old}xref\n0 1\n0000000000 65535 f \ntrailer\n<</Size 5/Root 1 0 R/Prev ${prev}${x}>>\nstartxref\n${old.length}\n%%EOF\n`, 'latin1'))
  assert.equal((await readProps(later(''))).props.title, ''); assert.equal((await readProps(later('/Info 4 0 R'))).props.title, 'Alt')
})
test('Auswahlknöpfe mit Exportwerten: Klick auf den zweiten Knopf wird übernommen', async () => {
  const kid = (n: number, on: string, as: string) => `<</Type/Annot/Subtype/Widget/Parent 8 0 R/Rect[${n * 30} 600 ${n * 30 + 20} 620]/AS/${as}/AP<</N<</${on} 6 0 R/Off 6 0 R>>>>>>`
  const b = file({ page: '/Annots[11 0 R 12 0 R]', cat: '/AcroForm<</Fields[8 0 R]>>', more: { 8: '<</FT/Btn/Ff 49152/T(f)/V/0/Opt[(Ja)(Nein)]/Kids[11 0 R 12 0 R]>>', 11: kid(1, '0', '0'), 12: kid(2, '1', 'Off'), 6: [FORM, ''] } })
  const d = await PDFDocument.load(await applyEdits(b, { others: [], pages: initialPages(1), annots: [], removed: [], forms: { f: '1' }, author: '' })), g = d.getForm().getRadioGroup('f')
  assert.equal(g.getSelected(), 'Nein'); assert.deepEqual(g.acroField.getWidgets().map(w => w.getAppearanceState()?.decodeText()), ['Off', '1'])
})
test('Lange Liste: die ausgewählte Zeile liegt im sichtbaren Bereich', async () => {
  const opt = Array.from({ length: 20 }, (_, i) => `[(e${i})(Eintrag${i})]`).join('')
  const d = await PDFDocument.load(await applyEdits(field({ field: `/FT/Ch/Opt[${opt}]/V(e0)`, apText: 'alt' }), { others: [], pages: initialPages(1), annots: [], removed: [], forms: { f: 'e15' }, author: '' }))
  const l = d.getForm().getOptionList('f'), s = l.acroField.getWidgets()[0].getAppearances()!.normal as PDFRawStream, t = glyphsOf(decodePDFRawStream(s).decode(), s.dict.lookup(PDFName.of('Resources'), PDFDict))
  const box = l.acroField.getWidgets()[0].getRectangle(), hit = t.map(g => g.uni).join('').indexOf('Eintrag15')
  assert.ok(hit >= 0 && t[hit].y >= 0 && t[hit].y < box.height); assert.equal(l.getOptions().length, 20); assert.deepEqual(l.getSelected(), ['e15'])
})
test('Unlesbares Gruppenfeld: die anderen Felder darunter bleiben angemeldet, ein Wert der Gruppe entfällt', async () => {
  const kid = (n: string, y: number) => `<</Type/Annot/Subtype/Widget/FT/Tx/T(${n})/V(${n}Wert)/Parent 11 0 R/Rect[50 ${y} 200 ${y + 20}]>>`
  for (const v of ['', '/V(Geheim)']) {
    const r = await redactPdf(file({ page: '/Annots[12 0 R 13 0 R]', cat: '/AcroForm<</Fields[11 0 R]>>', content: word('Offen', 600), more: { 11: `<</T(form)${v}/Kids[12 0 R 13 0 R]/Foo 1.2.3 >>`, 12: kid('a', 690), 13: kid('b', 400) } }), AREA)
    const left = Object.keys(await (await getDocument({ data: r.bytes.slice(), verbosity: 0 }).promise).getFieldObjects() ?? {}), text = await all(r.bytes)
    assert.ok(left.includes('form.b') && !left.includes('form.a'), left.join()); assert.ok(!text.includes('Geheim') && !text.includes('aWert') && text.includes('bWert'))
  }
})
test('Mit pdf-lib gefülltes Feld teilweise geschwärzt: Seite bleibt Text', async () => {
  const d = await PDFDocument.load(field({ field: '/FT/Tx/MK<<>>/BS<</W 1/S/S>>/V(alt)', apText: 'alt' })); d.getForm().getTextField('f').setText('Erika Beispiel')
  const b = await d.save(), box = d.getForm().getTextField('f').acroField.getWidgets()[0].getRectangle()
  const r = await redactPdf(b, [{ page: 0, rects: [{ x: box.x + box.width / 4, y: box.y, w: box.width, h: box.height }] }], env)
  assert.deepEqual(r.report.asImage, []); assert.ok(!(await shows(r.bytes)).join().includes('Beispiel'))
})
test('Unlesbare Rubrik in den Ressourcen der Seite selbst: Schwärzen geht ohne Bild', async () => {
  for (const k of ['ColorSpace', 'ProcSet', 'Shading', 'Pattern', 'Foo']) {
    const r = await redactPdf(file({ res: `/${k} 8 0 R`, content: `${word('Weg')} ${word('Offen', 600)}`, more: { 8: '<</X (Geheim)/Foo 1.2.3 >>' } }), AREA, env)
    assert.deepEqual(r.report.asImage, []); assert.deepEqual(await shows(r.bytes), ['Offen']); if (k === 'Pattern' || k === 'Foo') assert.ok(!(await all(r.bytes)).includes('Geheim'), k)
  }
})
test('Liste mit Exportwerten und zu langer Text: Ausfüllen erneuert die Darstellung', async () => {
  const fill = async (o: Parameters<typeof field>[0], v: string) => PDFDocument.load(await applyEdits(field(o), { others: [], pages: initialPages(1), annots: [], removed: [], forms: { f: v }, author: '' }))
  const ap = async (d: PDFDocument) => { const s = d.getForm().getFields()[0].acroField.getWidgets()[0].getAppearances()!.normal as PDFRawStream; return Buffer.from(decodePDFRawStream(s).decode()).toString('latin1') }
  const opts = '/FT/Ch/Opt[[(DE)(Deutschland)][(AT)(Oesterreich)]]/V(DE)', l = await fill({ field: opts, apText: 'alt' }, 'AT'), a = await ap(l), one = await ap(await fill({ field: opts, apText: 'alt' }, 'DE'))
  assert.deepEqual(l.getForm().getOptionList('f').getSelected(), ['AT']); assert.ok(!a.includes('(alt)')); assert.notEqual(a, one, 'Markierung folgt der Auswahl')
  const t = await fill({ field: '/FT/Tx/MaxLen 3/V(alt)', apText: 'alt' }, 'neuer'); assert.ok(!(await ap(t)).includes('(alt)'))
})
