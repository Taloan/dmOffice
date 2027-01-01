import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node })
const { DOMParser: PmParser, Schema } = await import('prosemirror-model')
const { EditorState, TextSelection } = await import('prosemirror-state')
const { Step, Mapping } = await import('prosemirror-transform')
const { byteSize, countText, emptyDoc, readDoc, usedFiles, writeDoc } = await import('../src/office/doc/format.ts')
const { hexColor, safeHref, schema } = await import('../src/office/doc/schema.ts')
const { cleanHtml } = await import('../src/office/doc/paste.ts')
const { layout } = await import('../src/office/doc/plugins.ts')
const { findAll } = await import('../src/office/doc/find.ts')
const C = await import('../src/office/doc/commands.ts')
const { freshIds } = await import('../src/office/doc/calcTools.ts')

const PNG = 'iVBORw0KGgo='
const p = (...c: unknown[]) => ({ type: 'paragraph', content: c })
const txt = (text: string, ...marks: unknown[]) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) })
const file = (content: unknown[], files: object = {}) => JSON.stringify({ format: 'dmdoc', version: 1, doc: { type: 'doc', content }, files })
const bad = (text: string, why = 'format') => assert.throws(() => readDoc(text), (e: Error) => e.message === why)
const parse = (html: string, add = (_n: string, _m: string, _d: string): string | null => 'bild1') => {
  const el = dom.window.document.createElement('div'); el.innerHTML = cleanHtml(html, add)
  return PmParser.fromSchema(schema).parse(el)
}
const state = (doc: any, from = 1, to = from) => EditorState.create({ doc, selection: TextSelection.create(doc, from, to) })
const run = (s: any, c: any) => { let out = s; assert.ok(c(s, (tr: any) => { out = s.apply(tr) }), 'Befehl anwendbar'); out.doc.check(); return out }

test('Datei: leer, schreiben und wieder lesen', () => {
  assert.equal(readDoc('').doc.childCount, 1)
  const text = file([p(txt('Hallo '), txt('Welt', { type: 'bold' }, { type: 'link', attrs: { href: 'https://example.org/a' } })), p({ type: 'image', attrs: { file: 'bild1', alt: '', width: 50 } })], { bild1: { name: 'a.png', mime: 'image/png', data: PNG }, alt9: { name: 'weg.png', mime: 'image/png', data: PNG } })
  const d = readDoc(text), again = readDoc(writeDoc(d))
  assert.ok(again.doc.eq(d.doc))
  assert.deepEqual([...usedFiles(d.doc)], ['bild1'])
  // Nicht mehr verwendete Bilder werden nicht mitgeschrieben
  assert.deepEqual(Object.keys(again.files), ['bild1'])
  assert.equal(byteSize('ä€'), 5)
})

test('Datei: Unlesbares und Fremdes wird abgelehnt', () => {
  bad('kein json'); bad('{}'); bad('[]'); bad('null')
  bad(JSON.stringify({ format: 'dmdoc', version: 2, doc: {} }), 'version')
  bad(JSON.stringify({ format: 'dmtable', version: 1 }))
  bad(file([])); bad(file([{ type: 'iframe' }])); bad(file([{ type: 'text', text: 'lose' }]))
  bad(file([p(txt('x', { type: 'link', attrs: { href: 'javascript:alert(1)' } }))]))
  bad(file([p(txt('x', { type: 'color', attrs: { hex: 'red;background:url(//x)' } }))]))
  bad(file([p(txt('x', { type: 'font', attrs: { name: 'x";}' } }))]))
  bad(file([{ type: 'paragraph', attrs: { align: 'left;position:fixed', indent: 0 } }]))
  bad(file([{ type: 'heading', attrs: { level: 10 } }]))
  bad(file([p({ type: 'image', attrs: { file: '../x' } })]))
  bad(file([p()], { bild1: { name: 'a', mime: 'image/svg+xml', data: PNG } }))
  bad(file([p()], { bild1: { name: 'a', mime: 'image/png', data: '"><script>' } }))
})

test('Datei: Unbekannte Angaben werden als neuere Version abgelehnt statt still verworfen', () => {
  const doc = (x: object, y: object = {}) => JSON.stringify({ format: 'dmdoc', version: 1, doc: { type: 'doc', content: [p(txt('a'))], ...x }, files: {}, ...y })
  bad(doc({ attrs: { neu: 1 } }), 'version')
  bad(file([{ ...p(txt('a')), attrs: { neu: null } }]), 'version')
  bad(file([{ type: 'bullet_list', content: [{ type: 'list_item', attrs: { neu: 1 }, content: [p(txt('tief'))] }] }]), 'version')
  bad(file([p(txt('a', { type: 'link', attrs: { href: 'https://example.org/', neu: 'x' } }))]), 'version')
  bad(file([p(txt('a', { type: 'bold', attrs: { neu: 1 } }))]), 'version')
  bad(file([{ ...p(txt('a')), neu: 1 }]), 'version')
  bad(doc({}, { neu: 1 }), 'version')
  bad(file([p()], { bild1: { name: 'a', mime: 'image/png', data: PNG, neu: 1 } }), 'version')
  // Bekannte Felder an einer Stelle, an der sie nicht gelesen werden
  bad(file([{ ...p(txt('a')), text: 'verloren' }]), 'version')
  bad(file([p({ ...txt('a'), content: [txt('verloren')] })]), 'version')
  bad(file([p(txt('a', { type: 'bold', text: 'verloren' }))]), 'version')
  // Namen, die jedes Objekt kennt, sind keine bekannten Attribute
  bad(file([{ ...p(txt('a')), attrs: { constructor: 1 } }]), 'version')
  // Kaputtes bleibt unlesbar, auch neben Unbekanntem
  bad(file([{ type: 'heading', attrs: { level: 10, neu: 1 } }])); bad(file([p({ type: 'text', text: 'a', content: [{ type: 'weg' }] })]))
  assert.equal(readDoc(doc({})).doc.textContent, 'a')
})

test('Datei: Vorhandene Dokumente bleiben Byte für Byte gleich', () => {
  const block = (align: string) => ['"align":' + align, '"indent":0',
    '"trk":null', // [feature:doctrack]
  ].join(','), a = block('null'), para = (inner: string) => `{"type":"paragraph","attrs":{${a}},"content":[${inner}]}`, cell = (type: string, x: string) => `{"type":"${type}","attrs":{"colspan":1,"rowspan":1,"colwidth":null,"bg":null},"content":[${x}]}`
  const setup = [
    '"page":null', // [feature:docpage]
    '"head":null,"foot":null', // [feature:dochead]
    '"comments":null', // [feature:doccomments]
    '"headnum":false', // [feature:doclevels]
    '"track":false', // [feature:doctrack]
  ]
  const inline = [
    '{"type":"text","marks":[{"type":"link","attrs":{"href":"https://example.org/"}},{"type":"bold"}],"text":"fett"},{"type":"br"},{"type":"image","attrs":{"file":"bild1","alt":"","width":null}}',
    '{"type":"footnote","attrs":{"text":"Quelle"}}', // [feature:docfootnote]
    '{"type":"text","marks":[{"type":"ins","attrs":{"id":"tabcd1","by":"Anna","at":"2026-12-01T10:00:00Z"}}],"text":"neu"}', // [feature:doctrack]
    '{"type":"text","marks":[{"type":"font","attrs":{"name":"Georgia"}},{"type":"size","attrs":{"pt":12}},{"type":"color","attrs":{"hex":"#c4314b"}}],"text":"bunt"}',
  ]
  const order = ['"order":1',
    '"numbering":"decimal"', // [feature:doclevels]
  ]
  const extra = [
    '{"type":"toc","attrs":{"levels":3,"entries":[]}},', // [feature:doctoc]
  ]
  const text = '{"format":"dmdoc","version":1,"doc":{"type":"doc","attrs":{' + setup.join() + '},"content":['
    + `{"type":"title","attrs":{${a}},"content":[{"type":"text","text":"Titel"}]},{"type":"heading","attrs":{${block('"center"')},"level":2},"content":[{"type":"text","text":"Eins"}]},`
    + para(inline.join()) + ','
    + `{"type":"quote","content":[${para('{"type":"text","text":"Zitat"}')}]},{"type":"rule"},{"type":"page_break"},` + extra.join('')
    + `{"type":"ordered_list","attrs":{${order.join()}},"content":[{"type":"list_item","content":[${para('{"type":"text","text":"a"}')}]}]},{"type":"check_list","content":[{"type":"check_item","attrs":{"done":false},"content":[${para('{"type":"text","text":"b"}')}]}]},`
    + `{"type":"table","content":[{"type":"table_row","content":[${cell('table_header', para('{"type":"text","text":"K"}'))},${cell('table_cell', para('{"type":"text","text":"Z"}'))}]}]}`
    + `]},"files":{"bild1":{"name":"a.png","mime":"image/png","data":"${PNG}"}}}`
  assert.equal(writeDoc(readDoc(text)), text)
})

test('Datei: Neue Attribute stehen nur bei Bedarf darin und ergeben erst dann Version 2', () => {
  const spec = schema.spec, para = spec.nodes.get('paragraph')!, item = spec.nodes.get('list_item')!, bold = spec.marks.get('bold')!
  const later = new Schema({
    nodes: spec.nodes.update('paragraph', { ...para, attrs: { ...para.attrs, abstand: { default: null } } }).update('list_item', { ...item, attrs: { art: { default: { a: 1 } } } }),
    marks: spec.marks.update('bold', { ...bold, attrs: { stark: { default: 0 } } }),
  })
  const make = (abstand: unknown, art: unknown, stark: unknown) => ({ files: {}, doc: later.nodeFromJSON({ type: 'doc', content: [{ type: 'bullet_list', content: [{ type: 'list_item', attrs: { art }, content: [{ type: 'paragraph', attrs: { abstand }, content: [txt('x', { type: 'bold', attrs: { stark } })] }] }] }] }) })
  const today = writeDoc(readDoc(file([{ type: 'bullet_list', content: [{ type: 'list_item', content: [p(txt('x', { type: 'bold' }))] }] }])))
  assert.equal(writeDoc(make(null, { a: 1 }, 0)), today)
  for (const x of [make(12, { a: 1 }, 0), make(null, { a: 2 }, 0), make(null, { a: 1 }, 1)]) {
    const text = writeDoc(x)
    assert.equal(JSON.parse(text).version, 2)
    bad(text, 'version')
    // Auch ohne die Nummer geht das neue Attribut nicht verloren
    bad(text.replace('"version":2', '"version":1'), 'version')
  }
  assert.match(writeDoc(make(12, { a: 1 }, 0)), /"indent":0,.*"abstand":12\}/)
})

test('Links: nur Web, Mail und Telefon', () => {
  for (const x of ['javascript:alert(1)', ' java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'vbscript:x', '//evil.example', 'https://', '']) assert.equal(safeHref(x), null, x)
  assert.equal(safeHref('example.org/a?b=1'), 'https://example.org/a?b=1')
  assert.equal(safeHref('anna@example.org'), 'mailto:anna@example.org')
  assert.equal(safeHref('tel:+4930123'), 'tel:+4930123')
  assert.equal(safeHref('https://example.org/a b'), 'https://example.org/a%20b')
  for (const x of ['https://example.org/a b', 'mailto:a@b.de']) assert.equal(safeHref(safeHref(x)), safeHref(x))
  assert.equal(hexColor('rgb(1, 2, 255)'), '#0102ff'); assert.equal(hexColor('rgba(0, 0, 0, 0)'), null); assert.equal(hexColor('#abc'), '#aabbcc')
})

test('Wörter zählen', () => {
  const d = readDoc(file([p(txt('Am 12.06.2026 um 10:30 Uhr'), { type: 'br' }, txt('E-Mail – ja!')), p(txt('Straße'))]))
  assert.equal(countText(d.doc).words, 8)
  assert.deepEqual(countText(emptyDoc().doc), { words: 0, chars: 0 })
})

test('Einfügen aus Word: Listen, Überschriften, keine fremden Schriften', () => {
  const li = (lv: number, mark: string, t: string) => `<p class=MsoListParagraph style='margin-left:36pt;mso-list:l0 level${lv} lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]><span style='font-family:"Aptos";color:#333'>${t}</span></p>`
  const d = parse(`<html><head><style>p{color:red}</style></head><body><!--StartFragment--><h1 style='color:#0F4761'>Titel<o:p></o:p></h1>${li(1, '·', 'Eins')}${li(2, 'o', 'Eins a')}${li(1, '·', 'Zwei')}<p class=MsoNormal>Text <b style='mso-bidi-font-weight:normal'>fett</b><o:p></o:p></p>${li(1, '3.', 'Drei')}<!--EndFragment--></body></html>`)
  d.check()
  assert.equal(d.toString(), 'doc(heading("Titel"), bullet_list(list_item(paragraph("Eins"), bullet_list(list_item(paragraph("Eins a")))), list_item(paragraph("Zwei"))), paragraph("Text ", bold("fett")), ordered_list(list_item(paragraph("Drei"))))')
  assert.equal(d.child(3).attrs.order, 3)
})

test('Einfügen aus dem Web: nichts Aktives, keine Bilder von fremden Adressen', () => {
  const got: string[] = []
  const d = parse(`<div onclick="x()">A<script>alert(1)</script><iframe src="//x"></iframe><img src="https://example.org/zaehler.gif"><img alt="Logo" src="data:image/png;base64,${PNG}"><img src="data:image/svg+xml;base64,${PNG}"><a href="javascript:alert(1)">böse</a> <a href="https://example.org"><u>gut</u></a><span style="display:none">versteckt</span></div>`, (n, m) => { got.push(n + m); return 'bild1' })
  assert.deepEqual(got, ['Logoimage/png'])
  assert.equal(d.textContent, 'Aböse gut')
  assert.match(d.toString(), /image/); assert.match(d.toString(), /link\("gut"\)/)
  assert.doesNotMatch(d.toString(), /link\("böse"\)|underline/)
  // Google Docs umschließt alles mit einem nicht fetten <b>
  assert.equal(parse('<b style="font-weight:normal"><p><span style="font-weight:700">x</span>y</p></b>').toString(), 'doc(paragraph(bold("x"), "y"))')
  assert.equal(parse('<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>').firstChild!.type.name, 'table')
})

test('Suche: über Formatgrenzen, ohne Groß- und Kleinschreibung', () => {
  const d = readDoc(file([p(txt('Rech'), txt('nung', { type: 'bold' }), txt(' und rechnung')), p(txt('İ Rechnung'))])).doc
  const hits = findAll(d, { text: 'RECHNUNG' })
  assert.equal(hits.length, 3)
  for (const h of hits) assert.equal(d.textBetween(h.from, h.to).toLowerCase(), 'rechnung')
})

test('Befehle: Listen, Formatvorlagen, Tabelle, Link', () => {
  const d = readDoc(file([p(txt('Eins')), p(txt('Zwei'))])).doc
  let s = run(state(d, 1, 10), C.toggleList('bullet_list'))
  assert.equal(s.doc.firstChild.type.name, 'bullet_list'); assert.equal(s.doc.firstChild.childCount, 2)
  s = run(s, C.toggleList('check_list'))
  assert.equal(s.doc.firstChild.firstChild.type.name, 'check_item'); assert.equal(s.doc.textContent, 'EinsZwei')
  s = run(s, C.toggleList('check_list'))
  assert.equal(s.doc.firstChild.type.name, 'paragraph')
  s = run(state(d), C.setStyle('h2')); assert.equal(s.doc.firstChild.attrs.level, 2)
  s = run(s, C.setStyle('title')); assert.equal(s.doc.firstChild.type.name, 'title')
  s = run(s, C.setStyle('paragraph')); s = run(s, C.setStyle('quote')); assert.equal(s.doc.firstChild.type.name, 'quote')
  s = run(s, C.setStyle('paragraph')); assert.equal(s.doc.firstChild.type.name, 'paragraph')
  s = run(state(d, 5), C.insertTable(2, 3))
  const table = [...Array(s.doc.childCount).keys()].map(i => s.doc.child(i)).find((n: any) => n.type.name === 'table')
  assert.equal(table.childCount, 2); assert.equal(table.firstChild.childCount, 3)
  assert.equal(s.selection.$from.node(-1).type.name, 'table_cell')
  s = run(state(d, 1, 5), C.setLink('https://example.org'))
  assert.deepEqual(C.linkAt(s), { href: 'https://example.org', from: 1, to: 5 })
  s = run(s.apply(s.tr.setSelection(TextSelection.create(s.doc, 3))), C.setLink(null)); assert.ok(s.doc.eq(d))
  s = run(state(d, 11), C.insertPageBreak); assert.equal(s.doc.child(2).type.name, 'page_break'); assert.equal(s.doc.lastChild.type.name, 'paragraph')
})

test('Einzelschritte: als JSON übertragbar, gleichzeitige Änderungen ergänzen sich', () => {
  const d = readDoc(file([p(txt('Hallo Welt'))])).doc
  const anna = state(d).tr.insertText('Oh: ', 1), bert = state(d, 7, 11).tr.addMark(7, 11, schema.marks.bold.create())
  const wire = JSON.stringify(bert.steps.map(x => x.toJSON()))
  // Der Server hat Annas Schritt zuerst angenommen; Berts Schritt wird daran angepasst
  let doc = anna.doc
  for (const j of JSON.parse(wire)) doc = Step.fromJSON(schema, j).map(new Mapping(anna.steps.map(x => x.getMap())))!.apply(doc).doc!
  assert.equal(doc.toString(), 'doc(paragraph("Oh: Hallo ", bold("Welt")))')
})

test('Schriftgrad: jeder Abschnitt von seiner Größe aus, Größe der Vorlage ohne Angabe', () => {
  const size = (pt: number) => ({ type: 'size', attrs: { pt } }), sizes = (d: any) => { const out: unknown[] = []; d.descendants((n: any) => { if (n.isText) out.push([n.text, n.marks.find((m: any) => m.type.name === 'size')?.attrs.pt]) }); return out }
  const doc = readDoc(file([p(txt('klein'), txt('gross', size(20))), { type: 'heading', attrs: { level: 1 }, content: [txt('Kopf')] }])).doc
  let s = run(state(doc, 1, doc.content.size - 1), C.scaleFont(1))
  assert.deepEqual(sizes(s.doc), [['klein', 12], ['gross', 24], ['Kopf', 20]])
  s = run(s, C.scaleFont(-1))
  assert.deepEqual(sizes(s.doc), [['klein', undefined], ['gross', 20], ['Kopf', 18]])
  // Ohne Auswahl gilt es für das, was als Nächstes getippt wird
  s = run(run(state(doc, 3), C.scaleFont(1)), C.scaleFont(1))
  assert.equal(s.storedMarks.find((m: any) => m.type.name === 'size').attrs.pt, 14)
  assert.deepEqual(sizes(s.doc)[0], ['klein', undefined])
})

test('Seitenumbruch: Ein zu hoher erster Baustein mit Abstand davor lässt die erste Seite nicht leer', () => {
  // Überschrift über mehr als eine Seite, 24 Pixel unter dem Anfang des Textes
  const doc = schema.node('doc', null, [schema.node('heading', { level: 1 }, [schema.text('hoch')]), schema.node('paragraph', null, [schema.text('Zeile')])]), second = doc.child(0).nodeSize
  const rect = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom, height: bottom - top, width: 600 }) })
  const view = { state: { doc }, dom: { ...rect(0, 1400), offsetWidth: 600 }, nodeDOM: (pos: number) => pos === second ? rect(1224, 1244) : rect(24, 1224), coordsAtPos: () => ({ top: 0, bottom: 0 }) }
  const out = layout(view as never, [])
  assert.deepEqual(out.gaps, []); assert.equal(out.count, 2)
})

test('Einfügen aus Excel: fett, Füllung, Ausrichtung, Breiten und Verbund stehen im Stilblock und kommen an', () => {
  const raw = parse(`<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style><!-- td {color:black; font-weight:400; text-align:general;} .xl65 {font-weight:700; color:white; background:#1F4E79; text-align:center;} .font5 {font-weight:400;} --></style></head><body><table><col width=600><col width=300 span=2><tr><td class=xl65 colspan=2>Kopf<font class="font5"> dünn</font></td><td>x</td></tr><tr><td align=right>12,5</td><td colspan=2 style='mso-ignore:colspan'>ragt über</td></tr><tr height=0 style='display:none'><td></td><td></td><td></td></tr></table></body></html>`), d = raw.copy(freshIds(raw.slice(0), raw).content)
  d.check()
  const table = d.firstChild!, a = table.child(0).child(0), b = table.child(1).child(0)
  assert.equal(table.type.name, 'table'); assert.equal(table.childCount, 2)
  assert.equal(a.attrs.bg, '#1f4e79'); assert.equal(a.attrs.colspan, 2); assert.deepEqual(a.attrs.colwidth, [300, 150])
  assert.equal(a.firstChild!.attrs.align, 'center'); assert.equal(b.firstChild!.attrs.align, 'right'); assert.equal(b.attrs.bg, null)
  assert.deepEqual(a.firstChild!.content.content.map(x => [x.text, x.marks.map(m => m.type.name).sort()]), [['Kopf', ['bold', 'color']], [' dünn', ['color']]])
  assert.equal(table.child(1).childCount, 3); assert.equal(table.child(1).child(1).attrs.colspan, 1)
})

test('Umbruch, Linie und Tabelle: auch in Text mit Zeichenformat, und dahinter lässt sich weiterschreiben', () => {
  const fett = readDoc(file([p(txt('Hallo Welt', { type: 'bold' }))])).doc
  for (const [name, c] of [['page_break', C.insertPageBreak], ['rule', C.insertRule], ['table', C.insertTable(2, 2)]] as const) for (const at of [6, 11]) {
    const s = run(state(fett, at), c), kinds = Array.from({ length: s.doc.childCount }, (_, i) => s.doc.child(i))
    const got = kinds.find((n: any) => n.type.name === name)
    assert.ok(got, `${name} bei ${at}`); assert.deepEqual(got.marks, []); assert.equal(s.doc.textContent, 'Hallo Welt'); assert.ok(s.selection instanceof TextSelection)
  }
  // Direkt vor einem Umbruch: Das nächste Zeichen darf ihn nicht ersetzen
  const d = readDoc(file([p(txt('Vorn')), { type: 'page_break' }, p(txt('Hinten'))])).doc
  for (const c of [C.insertPageBreak, C.insertRule]) {
    const s = run(state(d, 5), c), n = s.apply(s.tr.replaceSelectionWith(schema.text('x')))
    assert.ok(s.selection instanceof TextSelection); assert.equal(n.doc.childCount, 5); assert.equal(n.doc.child(2).textContent, 'x'); assert.equal(n.doc.child(3).type.name, 'page_break'); assert.equal(n.doc.child(4).textContent, 'Hinten')
  }
})
test('Prüfliste bleibt beim Kopieren und Einfügen gleich, auch mit mehreren Absätzen je Punkt', async () => {
  const { DOMSerializer } = await import('prosemirror-model'), n = schema.nodes, p = (t: string) => n.paragraph.create(null, schema.text(t))
  const d = n.doc.create(null, n.check_list.create(null, [n.check_item.create({ done: true }, p('eins')), n.check_item.create({ done: false }, [p('zwei'), p('drei')])]))
  const box = dom.window.document.createElement('div'); box.append(DOMSerializer.fromSchema(schema).serializeFragment(d.content, { document: dom.window.document }))
  assert.deepEqual(PmParser.fromSchema(schema).parse(box).toJSON(), d.toJSON())
  // Ohne eigenes div, wie aus fremdem HTML
  box.innerHTML = '<ul data-check=""><li data-done="1"><p>eins</p></li></ul>'
  assert.equal(PmParser.fromSchema(schema).parse(box).firstChild!.firstChild!.childCount, 1)
})
