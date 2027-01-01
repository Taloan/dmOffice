import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node, document: dom.window.document })
const { DOMParser: PmParser, DOMSerializer, Slice } = await import('prosemirror-model')
const { EditorState } = await import('prosemirror-state')
const { history, undo, redo } = await import('prosemirror-history')
const { Step } = await import('prosemirror-transform')
const { readDoc, writeDoc } = await import('../src/office/doc/format.ts')
const { schema } = await import('../src/office/doc/schema.ts')
const { boxHtml, calcSpec, cellText, headRows, CalcStep, fromSheet, keep, publicCalc, publicText, publish, readBox, rowBelow, sizeOf } = await import('../src/office/doc/calc.ts')
const { offerText } = await import('../src/office/doc/offer.ts')
const T = await import('../src/office/doc/calcTools.ts')
const { compute } = await import('../src/office/table.ts')

const N = schema.nodes
const sheet = (cells: object, cols?: object) => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's1', name: 'Tabelle', cells, ...(cols ? { cols } : {}) }] })
const eur = { nf: { k: 'cur', cur: 'EUR' } }
// Position, Einkauf (intern), Aufschlag (intern), Menge, Einzelpreis, Summe
const offer = {
  A1: { v: 'Position' }, B1: { v: 'Einkauf' }, C1: { v: 'Aufschlag' }, D1: { v: 'Menge' }, E1: { v: 'Einzelpreis' }, F1: { v: 'Summe' },
  A2: { v: 'Regal' }, B2: { v: 80, s: eur }, C2: { v: 0.25 }, D2: { v: 2 }, E2: { f: 'B2*(1+C2)', s: eur }, F2: { f: 'D2*E2', s: eur },
  A3: { v: 'Montage' }, B3: { v: 40, s: eur }, C3: { v: 0.5 }, D3: { v: 3 }, E3: { f: 'B3*(1+C3)', s: eur }, F3: { f: 'D3*E3', s: eur },
  A4: { v: 'Summe' }, F4: { f: 'SUM(F2:F3)', s: eur, l: { k: 'file', id: 'geheim', mode: 'live' } },
}
const calc = (x: object = {}) => ({ id: 'tab1', table: sheet(offer), priv: [1, 2], rows: 4, cols: 6, lines: 'all', ...x }) as any
const value = (cell: string) => N.value.create({ table: 'tab1', cell })
const make = (a = calc(), ...fields: any[]) => schema.node('doc', null, [N.calc.create(a), N.paragraph.create(null, [schema.text('Gesamt '), ...(fields.length ? fields : [value('F4')])])])
const state = (doc = make()) => EditorState.create({ doc, plugins: [history(), T.uniqueIds()] })
const tab = (s: any) => T.calcsOf(s.doc).get('tab1')!.attrs
const field = (s: any) => { const f = T.fieldsOf(s.doc)[0]; return [f.node.attrs.cell, T.valueText(s.doc, f.node)] }
const file = (attrs: object) => JSON.stringify({ format: 'dmdoc', version: 1, files: {}, doc: { type: 'doc', content: [{ type: 'calc', attrs }] } })

test('Rechnende Tabelle: Datei, Werte und Feld im Text', () => {
  const d = { doc: make(), files: {} }, again = readDoc(writeDoc(d))
  assert.ok(again.doc.eq(d.doc))
  assert.equal(cellText(calc(), 'F4').replace(/\s/g, ' '), '380,00 €')
  assert.equal(T.valueText(d.doc, value('F4'))!.replace(/\s/g, ' '), '380,00 €')
  assert.equal(T.valueText(d.doc, value('')), null)
  assert.equal(T.valueText(d.doc, N.value.create({ table: 'weg1', cell: 'A1' })), null)
})

test('Rechnende Tabelle: Gefährliches und Ungültiges wird abgelehnt', () => {
  const bad = (x: object) => assert.throws(() => readDoc(file(calc(x))), /format/, JSON.stringify(x).slice(0, 80))
  readDoc(file(calc()))
  bad({ table: sheet({ A1: { v: 'x', s: { bg: 'url(//x)' } } }) }); bad({ table: sheet({ A1: { v: 'x', s: { ff: 'x";}' } } }) }); bad({ table: sheet({ A1: { v: 'x', s: { neu: { x: 1 } } } }) })
  bad({ table: sheet({ a1: { v: 1 } }) }); bad({ table: sheet({ A1: { v: { x: 1 } } }) }); bad({ table: sheet({}, { 0: '5px' }) }); bad({ table: { ...sheet({}), sheets: [] } })
  bad({ priv: [2, 1] }); bad({ priv: 'x' }); bad({ rows: 0 }); bad({ cols: 99 }); bad({ lines: 'x' }); bad({ id: '"><script>' })
  // Unbekannte einfache Angaben einer neueren Version bleiben erhalten
  assert.match(writeDoc(readDoc(file(calc({ table: sheet({ A1: { v: 1, s: { neu: 3 } } }) })))), /"neu":3/)
})

test('Änderung: Schritte, Verlauf gemeinsam mit dem Text, Wertfeld folgt', () => {
  let s = state()
  const go = (tr: any) => { s = s.apply(tr) }, back = (c: any) => { assert.ok(c(s, go)) }
  go(s.tr.insertText('Im ', 2))
  go(T.calcTr(s, 'tab1', [{ t: 'val', s: 's1', c: { D2: { v: 4 } } }])!)
  assert.match(field(s)[1], /^580,00/)
  // Zeile und Spalte davor: Feld, interne Spalten und Größe wandern mit
  go(T.calcTr(s, 'tab1', [{ t: 'ins', s: 's1', axis: 'row', at: 1, n: 2 }])!)
  go(T.calcTr(s, 'tab1', [{ t: 'ins', s: 's1', axis: 'col', at: 0, n: 1 }])!)
  assert.equal(field(s)[0], 'G6'); assert.match(field(s)[1], /^580,00/); assert.deepEqual([tab(s).priv, tab(s).rows, tab(s).cols], [[2, 3], 6, 7])
  go(T.calcTr(s, 'tab1', [{ t: 'del', s: 's1', axis: 'col', at: 2, n: 5 }])!)
  assert.deepEqual([...field(s), tab(s).priv, tab(s).cols], ['', null, [], 2])
  back(undo); assert.equal(field(s)[0], 'G6'); assert.deepEqual([tab(s).priv, tab(s).cols], [[2, 3], 7])
  back(undo); back(undo); assert.equal(field(s)[0], 'F4'); assert.match(field(s)[1], /^580,00/)
  back(undo); assert.match(field(s)[1], /^380,00/); assert.equal(s.doc.lastChild!.textContent, 'Im Gesamt ')
  back(undo); assert.deepEqual(JSON.parse(JSON.stringify(s.doc)), JSON.parse(JSON.stringify(make())))
  for (let i = 0; i < 5; i++) back(redo)
  assert.deepEqual([tab(s).priv, tab(s).cols, field(s)[0]], [[], 2, '']); s.doc.check()
})

test('Schritt: JSON, Ungültiges fällt weg, Anpassen an Text davor', () => {
  const doc = make(), st = new CalcStep(0, [{ t: 'style', s: 's1', c: { A1: { b: true } } }, { t: 'val', s: 's1', c: { A1: { v: 'Neu' } } }], { priv: [1], lines: 'rows' })
  const again = Step.fromJSON(schema, JSON.parse(JSON.stringify(st.toJSON()))), a = st.apply(doc).doc!, b = again.apply(doc).doc!
  assert.ok(a.eq(b)); a.check(); assert.equal(a.firstChild!.attrs.lines, 'rows')
  assert.ok(st.invert(doc).apply(a).doc!.eq(doc))
  const evil = Step.fromJSON(schema, { stepType: 'calc', pos: 0, ops: [{ t: 'style', s: 's1', c: { A1: { bg: 'url(//x)', b: true }, x: { b: true } } }, { t: 'val', s: 's1', c: { A1: { v: {} } } }, { t: 'addSheet', at: 0, sheet: { id: 'z', name: 'Z', cells: {} } }], set: { priv: ['x'], rows: 1e9 } }).apply(doc).doc!
  evil.check(); assert.deepEqual(evil.firstChild!.attrs.table.sheets[0].cells.A1.s, { b: true }); assert.equal(evil.firstChild!.attrs.rows, 4); assert.equal(evil.firstChild!.attrs.table.sheets.length, 1)
  const tr = state().tr.insert(0, schema.node('paragraph', null, [schema.text('davor')]))
  assert.ok((st.map(tr.mapping) as any).apply(tr.doc).doc!.nodeAt(7)!.attrs.lines === 'rows')
  assert.equal(new CalcStep(1, []).apply(doc).failed, 'Keine rechnende Tabelle')
})

test('Interne Spalten: fehlen überall, Werte bleiben gleich', () => {
  const a = calc(), p = publicCalc(a)!, cells = p.table.sheets[0].cells, text = JSON.stringify(p)
  for (const x of ['Einkauf', 'Aufschlag', '80', '0.25', 'geheim']) assert.ok(!text.includes(`"${x}"`) && !text.includes(`:${x}`), x)
  assert.deepEqual([p.priv, sizeOf(p)], [[], { rows: 4, cols: 4 }])
  // Formeln auf interne Spalten sind feste Werte, alle anderen rechnen weiter
  assert.deepEqual([cells.C2, cells.D2.f, cells.D4.f], [{ v: 100, s: eur }, 'B2*C2', 'SUM(D2:D3)'])
  assert.equal(cellText(p, 'D4'), cellText(a, 'F4'))
  const out = dom.window.document.createElement('div')
  out.append(DOMSerializer.fromSchema(schema).serializeFragment(make().content, { document: dom.window.document as any }))
  assert.ok(!/Einkauf|Aufschlag|\b80,00|geheim/.test(out.innerHTML)); assert.match(out.textContent!, /380,00/)
  assert.ok(!/Einkauf|\b80,00/.test(publicText(a))); assert.match(publicText(a), /^Position\tMenge\tEinzelpreis\tSumme\n/)
  // Regeln nennen womöglich interne Werte: weder im bereinigten Stand noch als Schritt eines anderen
  for (const priv of [[], [1]]) {
    const t = sheet({ A1: { v: 1 }, B1: { v: 2 } }), c = calc({ table: { ...t, sheets: [{ ...t.sheets[0], checks: { r1: { k: 'list', list: [{ v: 'Geheimpreis' }], on: [[0, 0, 5, 0]] } } }] }, priv, rows: 2, cols: 2 })
    assert.ok(!JSON.stringify(publicCalc(c)).includes('Geheimpreis'))
  }
  assert.deepEqual(CalcStep.fromJSON(null, { pos: 0, ops: [{ t: 'check', s: 's1', c: { r1: { k: 'list', list: [{ v: 'x' }], on: [[0, 0, 5, 0]] } } }] }).ops, [])
  assert.equal(publicCalc(calc({ priv: [0, 1, 2, 3, 4, 5] })), null)
  // Bereiche über eine interne Spalte und Funktionen nach Lage: Ergebnis wie vorher
  const odd = calc({ table: sheet({ A1: { v: 1 }, B1: { v: 2 }, C1: { v: 3 }, D1: { f: 'SUM(A1:C1)' }, E1: { f: 'COLUMN()' }, F1: { f: 'E1+D1' }, A2: { f: 'B1/0' } }), priv: [1], rows: 2, cols: 6 }), q = publicCalc(odd)!
  const v = compute(q.table).s1
  assert.deepEqual([v.get('C1'), v.get('D1'), v.get('E1'), v.get('A2')], [6, 5, 11, '#DIV/0!'])
})

test('Kommentare, Notizen und Ausgeblendetes gehen nie in den Stand für Ansehende', () => {
  const t = sheet(offer) as any
  Object.assign(t.sheets[0], { comments: { B2: { id: 'c1', t: 'Einkauf beim Lieferanten', by: 'Anna', note: true }, E2: { id: 'c2', t: 'Marge prüfen', by: 'Anna', r: { r1: { t: 'Lieferant fragen', by: 'Ben' } } } }, hidden: { col: [[1, 2]] }, state: 'hidden' })
  for (const x of [{ table: t }, { table: t, priv: [] }]) for (const seen of [false, true]) {
    const text = JSON.stringify(publish(calc(x), seen)!.attrs)
    assert.ok(!/Lieferant|Marge|comments|hidden|"state"/.test(text), text)
  }
  // Aus einer Tabellendatei übernommen: ausgeblendete Spalten werden intern, Kommentare bleiben dort
  const { attrs } = fromSheet(t, t.sheets[0], 'neu1')
  assert.deepEqual(attrs.priv, [1, 2]); assert.ok(!/Lieferant|Marge/.test(JSON.stringify(attrs)))
})

test('Kopie ohne interne Spalten: Felder zeigen weiter auf ihre Zelle', () => {
  const doc = make(calc(), value('F4'), value('B2')), pub = T.publicDoc(doc); pub.check()
  const f = T.fieldsOf(pub)
  assert.equal(f.length, 1); assert.equal(f[0].node.attrs.cell, 'D4'); assert.equal(T.valueText(pub, f[0].node), T.valueText(doc, value('F4')))
  assert.match(pub.lastChild!.textContent, /80,00/); assert.ok(!T.hasPriv(pub)); assert.ok(T.hasPriv(doc))
  T.publicDoc(schema.node('doc', null, [N.calc.create(calc({ priv: [0, 1, 2, 3, 4, 5] }))])).check()
})

test('Stand für Ansehende: nichts Internes im JSON, sonst gar keiner', () => {
  const doc = make(calc(), value('F4')), text = T.publicJson(doc)!
  for (const x of ['Einkauf', 'Aufschlag', 'geheim', 'B2*(1', '1+C2', ':80', ':40', '0.25']) assert.ok(!text.includes(x), x)
  const back = schema.nodeFromJSON(JSON.parse(text)); back.check()
  assert.ok(!T.hasPriv(back)); assert.ok(text.includes('Regal'))
  assert.equal(T.publicJson(make(calc({ priv: [] }))), undefined)
  // Auch die zweite Tabelle mit derselben Nummer zählt
  assert.ok(T.publicJson(schema.node('doc', null, [N.calc.create(calc({ priv: [] })), N.calc.create(calc())])))
})
test('Interne Werte im Text: nur Felder auf interne Spalten', () => {
  assert.deepEqual(T.internalValues(make(calc(), value('F4'), value('B2'), value('B2'))).map(x => x.replace(/\s/g, ' ')), ['80,00 €'])
  assert.deepEqual(T.internalValues(make()), [])
})

test('Kopfzeile: fette erste Zeile wiederholt sich nach jeder Lücke', () => {
  assert.equal(headRows(calc()), 0)
  const cells = Object.fromEntries(Object.entries(offer).map(([k, c]) => [k, /^[A-F]1$/.test(k) ? { ...c, s: { b: true } } : c])), a = calc({ table: sheet(cells) })
  assert.equal(headRows(a), 1)
  const t = DOMSerializer.renderSpec(dom.window.document, calcSpec(a, { edit: true, gaps: [{ row: 2, height: 200, head: 30 }] })).dom as HTMLElement
  assert.equal(t.querySelectorAll('thead tr').length, 1)
  const again = t.querySelector('tr.dm-again')!
  assert.match(again.textContent!, /Position/); assert.equal(again.querySelectorAll('[data-k]').length, 0)
  assert.equal((again.previousElementSibling!.firstElementChild as HTMLElement).style.height, '170px')
  assert.match(again.nextElementSibling!.textContent!, /Montage/)
  // Nur eine Zeile: nichts zu wiederholen
  assert.equal(headRows(calc({ table: sheet({ A1: { v: 'x', s: { b: true } } }), priv: [], rows: 1, cols: 1 })), 0)
})

// Überschrift über zwei Spalten, Filter auf Menge (D) und Einkauf (B, intern), eine hohe Zeile
const rich = (hide: Record<string, string[]> = {}, more = {}) => { const t: any = sheet(offer); Object.assign(t.sheets[0], { rows: { 1: 60 }, merges: { E1: [1, 2] }, freeze: { r: 1, c: 0 }, filter: { r: 0, r2: 2, c1: 0, c2: 5, hide } }, more); return calc({ table: t }) }
const render = (a: any, o = {}) => DOMSerializer.renderSpec(dom.window.document, calcSpec(a, o)).dom as HTMLElement

test('Höhen, verbundene Zellen und Filter: bleiben in der Datei, Ungültiges wird abgelehnt', () => {
  const a = rich({ 3: ['n2'] }), again = readDoc(writeDoc(readDoc(file(a)))).doc.firstChild!.attrs.table.sheets[0]
  assert.deepEqual([again.rows, again.merges, again.filter, again.freeze], [a.table.sheets[0].rows, a.table.sheets[0].merges, a.table.sheets[0].filter, a.table.sheets[0].freeze])
  assert.deepEqual((({ rows, merges, filter }) => ({ rows, merges, filter }))(fromSheet(a.table, a.table.sheets[0], 'neu1').attrs.table.sheets[0]), { rows: again.rows, merges: again.merges, filter: again.filter })
  for (const x of [{ rows: { 1: 'x' } }, { merges: { E1: [1, 1] } }, { merges: { e1: [1, 2] } }, { merges: { E1: ['1;', 2] } }, { filter: { r: 3, r2: 1, c1: 0, c2: 1 } }, { filter: { r: 0, r2: 1, c1: 0, c2: 1, hide: { 0: [{}] } } }, { freeze: { r: -1, c: 0 } }, { merges: { A1: [9999, 2] } }]) assert.throws(() => readDoc(file(rich({}, x))), /format/, JSON.stringify(x))
})

test('Verbundene Zellen und Höhen im Blatt, auch über einen Seitenwechsel', () => {
  const t = render(rich({}, { merges: { E1: [1, 2], A2: [2, 1] }, filter: undefined }), { edit: true }), rows = [...t.querySelectorAll('tr')]
  assert.equal(rows[0].children.length, 5); assert.equal((rows[0].lastElementChild as HTMLTableCellElement).colSpan, 2)
  assert.equal((rows[1].firstElementChild as HTMLTableCellElement).rowSpan, 2); assert.equal(rows[2].children.length, 5); assert.ok(rows[2].classList.contains('dm-inside'))
  assert.match((rows[1].children[1] as HTMLElement).style.cssText, /height: 60px/)
  const cut = render(rich({}, { merges: { A2: [2, 1] }, filter: undefined }), { gaps: [{ row: 2, height: 50 }] }), low = cut.querySelector('tr.dm-gap')!.nextElementSibling!
  assert.equal(low.children.length, 6); assert.equal(low.firstElementChild!.textContent, '')
  // Überschrift aus zwei Zeilen
  const cells = Object.fromEntries(Object.entries(offer).map(([k, c]) => [k, /1$/.test(k) ? { ...c, s: { b: true } } : c]))
  assert.equal(headRows(calc({ table: { ...sheet(cells), sheets: [{ ...sheet(cells).sheets[0], merges: { A1: [2, 1] } }] } })), 2)
})

test('Ausgefilterte Zeilen: auf dem Blatt und nach außen nicht zu sehen, im Editor erhalten', () => {
  const a = rich({ 3: ['n2'] }), t = render(a)
  assert.equal(t.querySelectorAll('tr').length, 3); assert.ok(!t.textContent!.includes('Regal'))
  assert.equal(cellText(a, 'F4').replace(/\s/g, ' '), '380,00 €')
  const out = publish(a, true)!.attrs, text = JSON.stringify(out)
  assert.ok(!text.includes('Regal') && !text.includes('n2') && !publicText(a).includes('Regal'))
  assert.equal(out.table.sheets[0].filter, undefined); assert.match(publicText(a), /380,00/)
  // Eine Kopie des Dokuments behält den Filter auf einer Spalte, die jeder sieht
  assert.deepEqual(publicCalc(a)!.table.sheets[0].filter!.hide, { 1: ['n2'] }); assert.ok(JSON.stringify(publicCalc(a)).includes('Regal'))
  const html = boxHtml(a.table, 's1', [1, 2], { r1: 0, c1: 0, r2: 3, c2: 5 }); assert.ok(!html.includes('Regal')); assert.equal(readBox(html)!.cells.length, 3)
})

test('Filter auf einer internen Spalte: Werte der Regel und ausgeblendete Zeilen fehlen in der Kopie', () => {
  const a = rich({ 1: ['n80'] }), p = publicCalc(a)!, text = JSON.stringify(p)
  assert.ok(!text.includes('n80') && !text.includes('Regal')); assert.equal(p.rows, 3); assert.equal(cellText(p, 'D3'), cellText(a, 'F4'))
  const pub = T.publicDoc(make(a, value('F4'), value('A2'), value('A3'))), f = T.fieldsOf(pub)
  assert.deepEqual(f.map(x => [x.node.attrs.cell, T.valueText(pub, x.node)!.replace(/\s/g, ' ')]), [['D3', '380,00 €'], ['A2', 'Montage']]); assert.match(pub.lastChild!.textContent, /Regal/); pub.check()
})

test('Sortieren: Wertfeld folgt seiner Zeile, Rückgängig stellt alles her', () => {
  let s = state(make(rich(), value('F2'))); const was = field(s)[1], doc = s.doc
  s = s.apply(T.calcTr(s, 'tab1', [{ t: 'sort', s: 's1', r: 1, c1: 0, c2: 5, from: [1, 0] }])!)
  assert.deepEqual(field(s), ['F3', was]); assert.ok(undo(s, tr => { s = s.apply(tr) })); assert.ok(s.doc.eq(doc))
})

test('Schritte für Höhe, Verbund und Filter: JSON und Umkehrung', () => {
  const doc = make(), ops: any[] = [{ t: 'height', s: 's1', c: { 1: 50 } }, { t: 'merge', s: 's1', c: { A1: [1, 2] } }, { t: 'filter', s: 's1', f: { r: 0, r2: 2, c1: 0, c2: 5 } }, { t: 'rule', s: 's1', c: { 3: ['n2'] } }]
  const st = Step.fromJSON(schema, JSON.parse(JSON.stringify(new CalcStep(0, ops).toJSON()))), now = st.apply(doc).doc!, x = now.firstChild!.attrs.table.sheets[0]
  now.check(); assert.deepEqual([x.rows, x.merges, x.filter.hide], [{ 1: 50 }, { A1: [1, 2] }, { 3: ['n2'] }]); assert.ok(st.invert(doc).apply(now).doc!.eq(doc))
})

test('Kopierter Bereich: Verbund und Höhe kommen mit', () => {
  const clip = readBox(boxHtml(rich().table, 's1', [], { r1: 0, c1: 4, r2: 1, c2: 5 }))!
  assert.deepEqual(clip.merges, [{ r1: 0, c1: 0, r2: 0, c2: 1 }]); assert.equal(clip.cells[1][1]!.f, undefined)
})

test('Kopieren über http:// im Heimnetz: Der Browser hat dort kein crypto.randomUUID', () => {
  const own = crypto.randomUUID
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true, writable: true })
  try { const a = keep(calc()), b = keep(calc()); assert.match(a, /^[a-z0-9]{10}$/); assert.notEqual(a, b) }
  finally { Object.defineProperty(crypto, 'randomUUID', { value: own, configurable: true, writable: true }) }
})

test('Zwischenablage: neue Nummern, Tabelle samt interner Spalten nur in diesem Fenster', () => {
  const parse = (html: string) => { const el = dom.window.document.createElement('div'); el.innerHTML = html; return PmParser.fromSchema(schema).parse(el) }
  const json = (x: object) => JSON.stringify(x).replace(/"/g, '&quot;')
  const got = parse(`<table data-calc="${json(publicCalc(calc())!)}"><tr><td>x</td></tr></table>`)
  assert.equal(got.firstChild!.type.name, 'calc'); assert.equal(cellText(got.firstChild!.attrs as any, 'D4'), cellText(calc(), 'F4'))
  assert.deepEqual(parse(`<table data-keep="${keep(calc())}" data-calc="{}"><tr><td>x</td></tr></table>`).firstChild!.attrs.priv, [1, 2])
  for (const x of ['{}', 'x', json({ ...calc(), table: { sheets: [{}] } })]) assert.equal(parse(`<table data-calc="${x}"><tr><td>x</td></tr></table>`).firstChild!.type.name, 'table')
  // Fremde Angaben werden gesäubert
  const dirty = parse(`<table data-calc="${json(calc({ table: sheet({ A1: { v: 'x', s: { bg: 'url(//x)', b: true } } }) }))}"></table>`); dirty.check(); assert.deepEqual(dirty.firstChild!.attrs.table.sheets[0].cells.A1.s, { b: true })
  const doc = make(), fresh = T.freshIds(new Slice(doc.content, 0, 0), doc), id = fresh.content.firstChild!.attrs.id
  assert.notEqual(id, 'tab1'); assert.equal(fresh.content.lastChild!.lastChild!.attrs.table, id)
  let s = state(); s = s.apply(s.tr.insert(s.doc.content.size, doc.firstChild!)); assert.notEqual(s.doc.lastChild!.attrs.id, 'tab1')
  const box = dom.window.document.createElement('div'); box.innerHTML = '<span data-value="fremd1!A1">12 €</span><span data-value="tab1!A1">13 €</span>'
  T.plainFields(box, doc); assert.equal(box.innerHTML, '12 €<span data-value="tab1!A1">13 €</span>')
})

test('Umwandeln: einfache Tabelle und Blatt einer Tabellendatei', () => {
  const cell = (text: string, type = N.table_cell, attrs = {}) => type.create(attrs, N.paragraph.create(null, text ? schema.text(text) : null))
  const t = N.table.create(null, [N.table_row.create(null, [cell('Posten', N.table_header), cell('Betrag', N.table_header)]), N.table_row.create(null, [cell('Miete'), cell('1.250,50 €')]), N.table_row.create(null, [cell('Strom', N.table_cell, { bg: '#dce9f9' }), cell('12 %')])])
  const { attrs, lost } = T.fromTable(t, 'Tabelle', 'de'), c = attrs.table.sheets[0].cells
  assert.deepEqual([lost, attrs.rows, attrs.cols, c.A1.s!.b, c.B2.v, c.B2.s!.nf!.k, c.B3.v, c.A3.s!.bg], [false, 3, 2, true, 1250.5, 'cur', 0.12, '#dce9f9'])
  N.calc.create(attrs).check()
  const two: any = { ...sheet({ A1: { v: 5 }, A2: { f: 'A1*2' }, A3: { f: "Kurs!A1*A1" }, Z90: { s: { b: true } } }), sheets: [...sheet({ A1: { v: 5 }, A2: { f: 'A1*2' }, A3: { f: 'Kurs!A1*A1' }, Z90: { s: { b: true } } }).sheets, { id: 's2', name: 'Kurs', cells: { A1: { v: 3 } } }] }
  const got = fromSheet(two, two.sheets[0], 'neu1')
  assert.deepEqual([got.fixed, got.attrs.rows, got.attrs.cols, got.attrs.table.sheets[0].cells.A3, got.attrs.table.sheets[0].cells.A2], [1, 3, 1, { v: 15 }, { f: 'A1*2' }])
})

test('Zeile darunter: Aussehen, Formeln und Summen kommen mit', () => {
  const s = state(), a = tab(s)
  const ops = rowBelow(a.table.sheets[0], 2), c = T.calcsOf(s.apply(T.calcTr(s, 'tab1', ops)!).doc).get('tab1')!.attrs.table.sheets[0].cells
  assert.deepEqual([c.F4, c.E4.f, c.F5.f, c.A4], [{ f: 'D4*E4', s: eur }, 'B4*(1+C4)', 'SUM(F2:F4)', undefined])
})

test('Kopierter Bereich: nur gesetzte Rahmen, beim Einfügen in ein Dokument bleiben die Linien', () => {
  const t = (s?: object) => ({ format: 'dmtable', version: 1, sheets: [{ id: 's1', name: 'a', cells: { A1: { v: 1, ...(s ? { s } : {}) }, B1: { v: 3 } } }] }) as any, box = { r1: 0, c1: 0, r2: 0, c2: 1 }
  const plain = boxHtml(t(), 's1', [], box)
  assert.ok(!/\dpx solid|solid/.test(plain)); assert.ok(/lines[^,}]*all/.test(plain))
  assert.equal(boxHtml(t({ bb: 2 }), 's1', [], box).match(/solid/g)!.length, 1)
})

test('Kopierter Bereich: Formeln im Bereich bleiben, andere werden zu Werten, interne Spalten fehlen', () => {
  const html = boxHtml(sheet(offer) as any, 's1', [1, 2], { r1: 1, c1: 1, r2: 3, c2: 5 }), clip = readBox(html)!
  assert.ok(!/\b80,00|Aufschlag/.test(html))
  assert.deepEqual(clip.cells[0].map(c => c?.f ?? c?.v), [2, 100, 'A1*B1']); assert.equal(clip.cells[2][2]!.f, 'SUM(C1:C2)')
  assert.equal(readBox(boxHtml(sheet(offer) as any, 's1', [], { r1: 1, c1: 5, r2: 1, c2: 5 }))!.cells[0][0]!.v, 200)
  assert.equal(readBox('<table><tr><td>1</td></tr></table>'), null)
})

test('Vorlage Angebot: rechnet, Endbetrag steht im Satz, Kopie ohne Kalkulation', () => {
  const t = (s: string, p: Record<string, string | number> = {}) => s.replace(/^doc\|/, '').replace(/\{(\w+)\}/g, (_, k) => String(p[k]))
  const d = readDoc(offerText(t, 'de', () => '16.12.2026')), a = [...T.calcsOf(d.doc).values()][0].attrs, n = (k: string) => cellText(a, k).replace(/\s/g, ' ')
  assert.deepEqual([n('G2'), n('H6'), n('H7'), n('H8'), n('H9'), n('H10')], ['864,00 €', '1.468,20 €', '-44,05 €', '1.424,15 €', '270,59 €', '1.694,74 €'])
  assert.deepEqual(T.fieldsOf(d.doc).map(f => T.valueText(d.doc, f.node)!.replace(/\s/g, ' ')), ['1.694,74 €', '270,59 €'])
  const pub = writeDoc({ doc: T.publicDoc(d.doc), files: {} })
  for (const x of ['Einkauf', 'Aufschlag', 'Marge', '640', '0.35']) assert.ok(!pub.includes(x), x)
  assert.deepEqual(T.fieldsOf(readDoc(pub).doc).map(f => f.node.attrs.cell), ['F10', 'F9'])
})
test('Das Datum im Angebot steht in der Sprache der Oberfläche', () => {
  const text = (lang: 'de' | 'en') => { const d = readDoc(offerText((s, p = {}) => s.replace(/^\w+\|/, '').replace(/\{(\w+)\}/g, (m, k) => String(p[k] ?? m)), lang, () => '16.12.2026')).doc; return d.textBetween(0, d.content.size, '|') }
  assert.equal(text('de').split('16.12.2026').length, 3)
  assert.doesNotMatch(text('en'), /16\.12\.2026/)
  assert.match(text('en'), /-001 · \d{1,2} [A-Z][a-z]+ 20\d\d\|/); assert.match(text('en'), /gilt bis zum \d{1,2} [A-Z][a-z]+ 20\d\d\./)
})
