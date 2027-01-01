// Fußnoten (docfootnote): Schema, Zählung, Rundlauf nach Word und zurück
import { test } from 'node:test'
import { assert, make, p, part, readDoc, round, schema, t, writeDoc } from './docRound.ts'
import { footnotesOf, okNote } from '../src/office/doc/footnote.ts'

const fn = (text: string) => ({ type: 'footnote', attrs: { text } })

test('Schema: Fußnote wird geprüft und gezählt', () => {
  assert.equal(okNote('a'), true); assert.equal(okNote('x'.repeat(2001)), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [p(fn(5 as never))] }).check())
  const { doc } = make([p(t('a'), fn('eins')), p(t('b'), fn('zwei'))])
  assert.deepEqual(footnotesOf(doc).map(x => [x.n, x.text]), [[1, 'eins'], [2, 'zwei']])
})

test('dmdoc speichern und lesen', () => {
  const d = make([p(t('Text'), fn('Quelle')), p()]), back = readDoc(writeDoc({ doc: d.doc, files: {} } as never))
  assert.equal(footnotesOf(back.doc)[0].text, 'Quelle')
})

test('Rundlauf: echte Fußnoten in Word', async () => {
  const r = await round([p(t('Satz'), fn('Erste & <Quelle>')), p(t('Noch einer'), fn('Zweite'))])
  assert.deepEqual(r.content.map((x: any) => x.content.filter((y: any) => y.type === 'footnote').map((y: any) => y.attrs.text)), [['Erste & <Quelle>'], ['Zweite']])
  assert.deepEqual(r.kinds, [])
  assert.match((await part(r.out.data, 'word/footnotes.xml'))!, /<w:footnote w:id="3">/)
  assert.match((await part(r.out.data, '[Content_Types].xml'))!, /footnotes\+xml/)
  assert.match((await part(r.out.data, 'word/document.xml'))!, /<w:footnoteReference w:id="2"\/>/)
})

test('Rundlauf: ohne Fußnoten keine Datei', async () => {
  const r = await round([p(t('a'))])
  assert.equal(await part(r.out.data, 'word/footnotes.xml'), null)
})
