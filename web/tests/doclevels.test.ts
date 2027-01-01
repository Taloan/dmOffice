// Mehrstufige Nummerierung (doclevels): Schema, Rundlauf nach Word und zurück
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { assert, h, make, p, part, readDoc, round, schema, t, writeDoc } from './docRound.ts'
import { headLabels, headNumberPlugin, headNumbers, okNumbering } from '../src/office/doc/levels.ts'

const li = (...c: any[]) => ({ type: 'list_item', content: c })
const ol = (items: any[], numbering = 'multi', order = 1) => ({ type: 'ordered_list', attrs: { order, numbering }, content: items })

test('Schema: Art der Nummerierung', () => {
  assert.equal(okNumbering('multi'), true); assert.equal(okNumbering('roman'), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [ol([li(p(t('a')))], 'x')] }).check())
  // alte Dateien ohne Angabe
  const old = schema.nodeFromJSON({ type: 'doc', content: [{ type: 'ordered_list', attrs: { order: 1 }, content: [li(p(t('a')))] }] })
  assert.equal(old.child(0).attrs.numbering, 'decimal'); assert.equal(old.attrs.headnum, false)
})

test('dmdoc speichern und lesen', () => {
  const d = make([ol([li(p(t('a')), ol([li(p(t('b')))]))])], { headnum: true }), back = readDoc(writeDoc({ doc: d.doc, files: {} } as never))
  assert.equal(back.doc.attrs.headnum, true); assert.equal(back.doc.child(0).attrs.numbering, 'multi')
})

test('Rundlauf: Liste 1, 1.1, 1.2, 2', async () => {
  const r = await round([ol([li(p(t('eins')), ol([li(p(t('eins eins'))), li(p(t('eins zwei')))])), li(p(t('zwei')))])])
  const top = r.content[0]
  assert.equal(top.type, 'ordered_list'); assert.equal(top.attrs.numbering, 'multi')
  assert.equal(top.content.length, 2)
  const inner = top.content[0].content[1]
  assert.equal(inner.type, 'ordered_list'); assert.equal(inner.attrs.numbering, 'multi'); assert.equal(inner.content.length, 2)
  assert.deepEqual(r.kinds, [])
  const n = (await part(r.out.data, 'word/numbering.xml'))!
  assert.match(n, /w:val="multilevel"/); assert.match(n, /<w:lvlText w:val="%1\.%2\."\/>/)
  // eine Nummer für beide Ebenen
  assert.equal((n.match(/<w:num /g) ?? []).length, 1)
})

test('Rundlauf: einfache Nummerierung bleibt einfach', async () => {
  const r = await round([ol([li(p(t('a'))), li(p(t('b')))], 'decimal')])
  assert.equal(r.content[0].attrs.numbering, 'decimal')
})

test('Überschriften: Eine fehlende Ebene zählt als 1 und zählt mit, wie in Word gemessen', () => {
  for (const [levels, want] of [
    ['2 2 1 2', '1.1 1.2 2 2.1'], ['3 1 3', '1.1.1 2 2.1.1'], ['1 3 2 3', '1 1.1.1 1.2 1.2.1'], ['2 4 3 1 2', '1.1 1.1.1.1 1.1.2 2 2.1'],
    ['4 2', '1.1.1.1 1.2'], ['1 2 4 4 3 4', '1 1.1 1.1.1.1 1.1.1.2 1.1.2 1.1.2.1'], ['3 2 1', '1.1.1 1.2 2'], ['1 2 2 1 2', '1 1.1 1.2 2 2.1'],
  ]) assert.equal(headNumbers(levels.split(' ').map(Number)).join(' '), want, levels)
})

test('Überschriften: Nummern im Editor, ohne den Titel', () => {
  const body = [{ type: 'title', content: [t('Titel')] }, h(2, t('A')), p(t('x')), h(1, t('B'))], on = make(body, { headnum: true }).doc
  assert.deepEqual(headLabels(on).map(x => x.label), ['1.1', '2.'])
  const plugin = headNumberPlugin(), shown = (doc: any): any => plugin.props.decorations!.call(plugin, { doc } as never)
  assert.deepEqual(shown(on).find().map((d: any) => [d.from, d.type.attrs['data-hn']]), headLabels(on).map(x => [x.pos, x.label]))
  assert.equal(shown(make(body).doc), null)
  // Das Blatt zeigt genau diese Nummer
  const css = readFileSync(new URL('../src/office/doc/look.ts', import.meta.url), 'utf8')
  assert.ok(css.includes(".dm-doc[data-headnum] [data-hn]::before{content:attr(data-hn) ' '}")); assert.ok(!css.includes('counter(dm-h'))
})

test('Rundlauf: Überschriften nummerieren', async () => {
  const r = await round([h(1, t('A')), h(2, t('B')), p(t('x')), h(1, t('C'))], { headnum: true })
  assert.equal(r.attrs.headnum, true)
  assert.deepEqual(r.kinds, [])
  assert.match((await part(r.out.data, 'word/document.xml'))!, /<w:numPr><w:ilvl w:val="1"\/>/)
  const off = await round([h(1, t('A'))])
  assert.equal(off.attrs.headnum, false)
  assert.ok(!/<w:numPr>/.test((await part(off.out.data, 'word/document.xml'))!))
})
