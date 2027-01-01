// Seite einrichten (docpage): Schema, Rundlauf nach Word und zurück, Maße
import { test } from 'node:test'
import { assert, make, p, part, round, schema, t, readDoc, writeDoc } from './docRound.ts'
import { geometry, okPage, tidyPage, type PageSetup } from '../src/office/doc/setup.ts'

const land: PageSetup = { size: 'a5', land: true, m: [20, 15, 20, 30] }

test('Schema: Seitenangaben werden geprüft, alte Dokumente haben keine', () => {
  assert.equal(okPage(null), true)
  assert.equal(okPage(land), true)
  assert.equal(okPage({ size: 'b0', land: false, m: [25, 25, 25, 25] }), false)
  assert.equal(okPage({ size: 'a4', land: false, m: [25, 25, 25] }), false)
  assert.equal(okPage({ size: 'a4', land: false, m: [200, 25, 25, 25] }), false)
  // Rand so groß, dass kein Text bleibt
  assert.equal(okPage({ size: 'a5', land: false, m: [80, 80, 80, 80] }), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', attrs: { page: { size: 'a4', land: 'ja', m: [1, 1, 1, 1] } }, content: [p()] }).check())
  const old = readDoc(JSON.stringify({ format: 'dmdoc', version: 1, doc: { type: 'doc', content: [p(t('alt'))] }, files: {} }))
  assert.equal(old.doc.attrs.page, null)
  assert.equal(old.doc.attrs.head, null)
})

test('Maße: A4 mit 2,5 cm ist wie bisher, sonst aus Papier und Rändern', () => {
  assert.deepEqual(geometry(null), { w: 794, h: 1123, top: 94, right: 94, bottom: 94, left: 94, textW: 606, textH: 935 })
  assert.equal(tidyPage({ size: 'a4', land: false, m: [25, 25, 25, 25] }), null)
  const g = geometry(land)
  assert.equal(g.w, Math.round(210 * 96 / 25.4)); assert.equal(g.h, Math.round(148 * 96 / 25.4))
  assert.equal(g.textW, g.w - g.left - g.right)
})

test('dmdoc speichert und liest die Seite', () => {
  const doc = make([p(t('x'))], { page: land })
  const back = readDoc(writeDoc(doc))
  assert.deepEqual(back.doc.attrs.page, land)
})

test('Rundlauf: Querformat, A5, Ränder', async () => {
  const r = await round([p(t('Text'))], { page: land })
  assert.deepEqual(r.attrs.page, land)
  assert.ok(!r.kinds.includes('page'))
  const xml = (await part(r.out.data, 'word/document.xml'))!
  assert.match(xml, /<w:pgSz w:w="11906" w:h="8391" w:orient="landscape"\/>/)
  assert.match(xml, /w:top="1134" w:right="850" w:bottom="1134" w:left="1701"/)
})

test('Rundlauf: Letter hoch und Standard ohne Angabe', async () => {
  const a = await round([p(t('x'))], { page: { size: 'letter', land: false, m: [25.4, 25.4, 25.4, 25.4] } })
  assert.equal(a.attrs.page.size, 'letter'); assert.deepEqual(a.attrs.page.m, [25.4, 25.4, 25.4, 25.4])
  const b = await round([p(t('x'))])
  assert.equal(b.attrs.page, null)
  assert.deepEqual(b.kinds, [])
})
