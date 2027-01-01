// Inhaltsverzeichnis (doctoc): Schema, Einträge aus Überschriften, Rundlauf nach Word und zurück
import { test } from 'node:test'
import { assert, h, make, p, part, round, schema, t } from './docRound.ts'
import { EditorState, TextSelection } from 'prosemirror-state'
import { entry, headingAt, insertToc, okEntries, tocEntries, tocText } from '../src/office/doc/toc.ts'

const toc = (entries: any[], levels = 3) => ({ type: 'toc', attrs: { levels, entries } })

test('Schema: Verzeichnis wird geprüft', () => {
  assert.equal(okEntries([entry('A', 1, 2)]), true)
  assert.equal(okEntries([{ t: 'A', l: 10 }]), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [toc([{ t: 1, l: 1 }])] }).check())
  assert.equal(make([toc([entry('A', 1)]), p()]).doc.child(0).type.name, 'toc')
})

test('Einträge aus Überschriften, Ebene begrenzt, gleiche Texte gezählt', () => {
  const { doc } = make([h(1, t('A')), p(t('x')), h(2, t('B')), h(4, t('tief')), h(1, t('A'))])
  assert.deepEqual(tocEntries(doc, 2), [entry('A', 1), entry('B', 2), entry('A', 1, undefined, 1)])
  assert.equal(tocText([entry('A', 1, 3)]), 'A\t3')
  const e = tocEntries(doc, 2)[2]
  assert.equal(doc.nodeAt(headingAt(doc, e)!)!.textContent, 'A')
  assert.ok(headingAt(doc, e)! > headingAt(doc, tocEntries(doc, 2)[0])!)
})

test('Einfügen: Dahinter geht es in einem Absatz weiter, das nächste Zeichen ersetzt das Verzeichnis nicht', () => {
  for (const content of [[p()], [h(1, t('A'))], [p(), p(t('x'))]]) {
    const { doc } = make(content)
    let s = EditorState.create({ doc, selection: TextSelection.atStart(doc) })
    insertToc(tocEntries(doc, 3), 3)(s, tr => { s = s.apply(tr) })
    s = s.apply(s.tr.insertText('neu'))
    const kinds: string[] = []; s.doc.forEach(n => { kinds.push(n.type.name) })
    const i = kinds.indexOf('toc')
    assert.deepEqual([i >= 0, kinds[i + 1], s.doc.child(i + 1).textContent.startsWith('neu')], [true, 'paragraph', true])
  }
})

test('Rundlauf: Verzeichnis als Feld in Word', async () => {
  const entries = [entry('Einleitung', 1, 1), entry('Teil', 2, 2), entry('Ende', 1, 3)]
  const r = await round([h(1, t('Einleitung')), toc(entries, 2), h(2, t('Teil')), h(1, t('Ende'))])
  const x = r.content.find((n: any) => n.type === 'toc')
  assert.deepEqual(x.attrs, { levels: 2, entries })
  assert.deepEqual(r.kinds, [])
  const d = (await part(r.out.data, 'word/document.xml'))!
  assert.match(d, /TOC \\o "1-2"/); assert.match(d, /w:name="_Toc200000"/)
  assert.equal(r.content.filter((n: any) => n.type === 'heading').length, 3)
})

test('Rundlauf: leeres Verzeichnis', async () => {
  const r = await round([p(t('a')), toc([]), p(t('b'))])
  assert.deepEqual(r.content.find((n: any) => n.type === 'toc').attrs, { levels: 3, entries: [] })
})

test('Nummerierte Überschriften: Das Verzeichnis nennt die Nummer, findet die Überschrift und bringt sie aus Word zurück', async () => {
  const body = [h(1, t('Alpha')), h(2, t('Beta')), h(1, t('Gamma'))], { doc } = make(body, { headnum: true }), e = tocEntries(doc, 3, () => 1)
  assert.deepEqual(e.map(x => [x.h, x.t]), [['1.', 'Alpha'], ['1.1', 'Beta'], ['2.', 'Gamma']]); assert.equal(okEntries(e), true); assert.equal(okEntries([{ t: 'A', l: 1, h: '' }]), false)
  assert.equal(tocText(e.slice(1, 2)), '1.1 Beta\t1'); assert.equal(doc.nodeAt(headingAt(doc, e[1])!)!.textContent, 'Beta')
  // Aus OpenDocument kommt die Nummer im Text zurück
  assert.equal(doc.nodeAt(headingAt(doc, entry('1.1 Beta', 2))!)!.textContent, 'Beta')
  const r = await round([toc(e), ...body], { headnum: true } as never)
  assert.deepEqual(r.content.find((n: any) => n.type === 'toc').attrs.entries, e)
  assert.equal(r.content.filter((n: any) => n.type === 'heading').length, 3)
})
