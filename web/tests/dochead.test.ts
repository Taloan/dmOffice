// Kopf- und Fußzeile (dochead): Schema, Rundlauf nach Word und zurück
import { test } from 'node:test'
import { assert, make, p, part, round, schema, t, readDoc, writeDoc } from './docRound.ts'
import { bandText, okBand } from '../src/office/doc/setup.ts'

test('Schema: Zeilen werden geprüft', () => {
  assert.equal(okBand(null), true)
  assert.equal(okBand({ l: 'a', c: '', r: '{page}' }), true)
  assert.equal(okBand({ l: 'a', c: '' }), false)
  assert.equal(okBand({ l: 'x'.repeat(201), c: '', r: '' }), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', attrs: { foot: { l: 1, c: '', r: '' } }, content: [p()] }).check())
  assert.equal(bandText('Seite {page} von {pages}', 2, 5), 'Seite 2 von 5')
})

test('Rundlauf: Kopf und Fuß mit Seitenzahl', async () => {
  const head = { l: 'Firma', c: '', r: 'Angebot' }, foot = { l: '', c: 'Seite {page} von {pages}', r: '' }
  const r = await round([p(t('Inhalt'))], { head, foot })
  assert.deepEqual(r.attrs.head, head)
  assert.deepEqual(r.attrs.foot, foot)
  assert.deepEqual(r.kinds, [])
  const f = (await part(r.out.data, 'word/footer1.xml'))!
  assert.match(f, /w:instr=" PAGE "/); assert.match(f, /w:instr=" NUMPAGES "/)
  assert.match((await part(r.out.data, '[Content_Types].xml'))!, /footer\+xml/)
  assert.match((await part(r.out.data, 'word/document.xml'))!, /<w:footerReference w:type="default"/)
})

test('Rundlauf: nur links, nur rechts, Sonderzeichen', async () => {
  const a = await round([p(t('x'))], { head: { l: 'A & B <1>', c: '', r: '' } })
  assert.deepEqual(a.attrs.head, { l: 'A & B <1>', c: '', r: '' })
  const b = await round([p(t('x'))], { foot: { l: '', c: '', r: '{page}' } })
  assert.deepEqual(b.attrs.foot, { l: '', c: '', r: '{page}' })
  const c = await round([p(t('x'))], {})
  assert.equal(c.attrs.head, null); assert.equal(c.attrs.foot, null)
  assert.equal(await part(c.out.data, 'word/header1.xml'), null)
})

test('dmdoc speichert und liest die Zeilen', () => {
  const foot = { l: 'a', c: 'b', r: 'c' }
  assert.deepEqual(readDoc(writeDoc(make([p(t('x'))], { foot }))).doc.attrs.foot, foot)
})
