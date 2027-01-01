// Dokument mit rechnender Tabelle als Word-Datei (office/doc/word.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { readDoc } = await import('../src/office/doc/format.ts')
const { offerText } = await import('../src/office/doc/offer.ts')
const { toWord } = await import('../src/office/doc/word.ts')
const { importDocx } = await import('../src/office/docx/index.ts')
const { openZip } = await import('../src/office/xlsx/zip.ts')
const { LIMITS } = await import('../src/office/docx/notes.ts')

const t = (s: string, p: Record<string, unknown> = {}) => s.replace(/^\w+\|/, '').replace(/\{(\w+)\}/g, (_, k) => String(p[k]))
const offer = () => readDoc(offerText(t, 'de', d => d.toISOString().slice(0, 10)))

test('Angebot als Word-Datei: Werte stehen fertig darin, interne Spalten fehlen in allen Teilen', async () => {
  const { blob, notes } = await toWord(offer(), 'de'), data = new Uint8Array(await blob.arrayBuffer())
  assert.deepEqual(notes, [])
  const zip = await openZip(data, LIMITS)
  assert.ok(new TextDecoder().decode(await zip.read('word/document.xml') ?? undefined).includes('Einzelpreis'))
  for (const name of zip.names) { const text = new TextDecoder().decode(await zip.read(name) ?? undefined); for (const w of ['Einkauf', 'Aufschlag', 'Marge', '640,00', '25,4']) assert.ok(!text.includes(w), `${w} in ${name}`) }
  const back = (await importDocx(data)).doc.doc, text = back.textBetween(0, back.content.size, '|')
  assert.match(text, /Einzelpreis\|Summe/); assert.match(text, /1\.694,74\s€\. Darin sind 270,59\s€/)
})
test('Verbundene Zellen und ausgefilterte Zeilen in der Word-Datei', async () => {
  const d = offer(), { Transform } = await import('prosemirror-transform'), tr = new Transform(d.doc)
  d.doc.descendants((n, pos) => { if (n.type.name !== 'calc') return; const x = n.attrs.table; tr.setNodeAttribute(pos, 'table', { ...x, sheets: [{ ...x.sheets[0], merges: { A2: [2, 1], E6: [1, 2] }, filter: { r: 0, r2: 4, c1: 0, c2: 7, hide: { 1: ['s' + x.sheets[0].cells.B5.v] } } }] }) })
  const gone = d.doc.firstChild && (() => { let v = ''; d.doc.descendants(n => { if (n.type.name === 'calc') v = n.attrs.table.sheets[0].cells.B5.v }); return v })()
  const data = new Uint8Array(await (await toWord({ ...d, doc: tr.doc }, 'de')).blob.arrayBuffer()), zip = await openZip(data, LIMITS), xml = new TextDecoder().decode(await zip.read('word/document.xml') ?? undefined)
  assert.ok(gone && !xml.includes(gone)); assert.match(xml, /w:vMerge w:val="restart"/); assert.match(xml, /w:vMerge\/>/); assert.match(xml, /w:gridSpan w:val="2"/)
  ;(await importDocx(data)).doc.doc.check()
})
test('Wert aus einer gelöschten Zelle bleibt leer, Tabelle nur aus internen Spalten entfällt', async () => {
  const d = offer(), { Transform } = await import('prosemirror-transform'), tr = new Transform(d.doc)
  d.doc.descendants((n, pos) => { if (n.type.name === 'value') tr.setNodeAttribute(pos, 'cell', ''); if (n.type.name === 'calc') tr.setNodeAttribute(pos, 'priv', [0, 1, 2, 3, 4, 5, 6, 7]) })
  const back = (await importDocx(new Uint8Array(await (await toWord({ ...d, doc: tr.doc }, 'de')).blob.arrayBuffer()))).doc.doc
  let tables = 0; back.descendants(n => { if (n.type.name === 'table') tables++ })
  assert.equal(tables, 0); assert.match(back.textContent, /beträgt \. Darin sind  Mehrwertsteuer/)
})
test('Linien der rechnenden Tabelle: Was der Editor nicht zeichnet, steht als „keine“ in der Word-Datei', async () => {
  const { Transform } = await import('prosemirror-transform')
  const out = async (lines: string, cells: Record<string, object> = {}, merges = {}) => {
    const d = offer(), tr = new Transform(d.doc)
    d.doc.descendants((n, pos) => { if (n.type.name !== 'calc') return; const x = n.attrs.table, s = x.sheets[0]; tr.setNodeAttribute(pos, 'lines', lines); tr.setNodeAttribute(pos, 'table', { ...x, sheets: [{ ...s, cells: { ...s.cells, ...cells }, merges }] }) })
    const data = new Uint8Array(await (await toWord({ ...d, doc: tr.doc }, 'de')).blob.arrayBuffer()), zip = await openZip(data, LIMITS)
    ;(await importDocx(data)).doc.doc.check()
    const xml = new TextDecoder().decode(await zip.read('word/document.xml') ?? undefined), tbl = xml.slice(xml.indexOf('<w:tbl>'), xml.indexOf('</w:tbl>'))
    return { tbl, none: [...(/<w:tblBorders>(.*?)<\/w:tblBorders>/.exec(tbl)?.[1] ?? '').matchAll(/<w:(\w+) w:val="none"/g)].map(m => m[1]) }
  }
  assert.deepEqual((await out('rows')).none, ['left', 'right', 'insideV'])
  assert.deepEqual((await out('none')).none, ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'])
  assert.deepEqual((await out('all')).none, [])
  // Selbst gesetzte Rahmen bleiben; im Verbund stehen sie nur außen
  const own = await out('rows', { B3: { v: 'x', s: { bl: 1, br: 2, bt: 1 } }, B4: { s: { bb: 1, br: 2 } } }, { B3: [2, 1] })
  const [a, b] = [...own.tbl.matchAll(/<w:vMerge.*?<\/w:tcPr>/g)].map(m => [...m[0].matchAll(/<w:(top|left|bottom|right) w:val="single"/g)].map(x => x[1]))
  assert.deepEqual([a, b], [['top', 'left', 'right'], ['left', 'bottom', 'right']])
})
// [feature:odf]
test('Linien der rechnenden Tabelle in der OpenDocument-Datei wie im Editor', async () => {
  const { Transform } = await import('prosemirror-transform'), { toOdt } = await import('../src/office/odf/odtDoc.ts')
  const out = async (lines: string, cells: Record<string, object> = {}, merges = {}) => {
    const d = offer(), tr = new Transform(d.doc)
    d.doc.descendants((n, pos) => { if (n.type.name !== 'calc') return; const x = n.attrs.table, s = x.sheets[0]; tr.setNodeAttribute(pos, 'lines', lines); tr.setNodeAttribute(pos, 'table', { ...x, sheets: [{ ...s, cells: { ...s.cells, ...cells }, merges }] }) })
    const data = new Uint8Array(await (await toOdt({ ...d, doc: tr.doc }, 'de')).blob.arrayBuffer()), zip = await openZip(data, LIMITS)
    ;(await importDocx(data)).doc.doc.check()
    const xml = new TextDecoder().decode(await zip.read('content.xml') ?? undefined), at = xml.indexOf('<table:table-row>'), part = xml.slice(at, xml.indexOf('</table:table>', at))
    const look = (name: string) => { const p = new RegExp(`<style:style style:name="${name}" [^>]*><style:table-cell-properties ([^>]*)/>`).exec(xml)![1], all = /fo:border="([^"]*)"/.exec(p)?.[1]; return ['top', 'left', 'bottom', 'right'].map(k => all ?? new RegExp(`fo:border-${k}="([^"]*)"`).exec(p)![1]) }
    return part.split('<table:table-row>').slice(1).map(r => [...r.matchAll(/<table:(?:table-cell table:style-name="([^"]+)"|covered-table-cell)/g)].map(m => m[1] ? look(m[1]) : null))
  }
  const thin = '0.5pt solid #bdbbb8', flat = (x: (string[] | null)[][]) => [...new Set(x.slice(0, 4).flat().map(e => JSON.stringify(e)))]
  assert.deepEqual(flat(await out('all')), [JSON.stringify([thin, thin, thin, thin])])
  assert.deepEqual(flat(await out('rows')), [JSON.stringify([thin, 'none', thin, 'none'])])
  assert.deepEqual(flat(await out('none')), [JSON.stringify(['none', 'none', 'none', 'none'])])
  // Selbst gesetzte Rahmen stehen im Verbund außen und in der Nachbarzelle an derselben Kante
  const own = await out('rows', { B3: { v: 'x', s: { bl: 1, br: 2, bt: 1 } }, B4: { s: { bb: 1, br: 2 } } }, { B3: [2, 1] }), [top, left, bottom, right] = own[2][1]!
  assert.ok([top, left, bottom, right].every(x => / solid #/.test(x) && x !== thin)); assert.notEqual(left, right); assert.equal(own[3][1], null)
  assert.equal(own[2][0]![3], left); assert.equal(own[2][2]![1], right); assert.equal(own[3][2]![1], right); assert.equal(own[1][1]![2], top); assert.equal(own[4][1]![0], bottom)
})
// [/feature:odf]
