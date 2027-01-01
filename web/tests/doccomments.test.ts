// Kommentare im Dokument (doccomments): Schema, Anlegen, Rundlauf nach Word, nichts davon in der öffentlichen Kopie
import { test } from 'node:test'
import { EditorState, TextSelection } from 'prosemirror-state'
import { Fragment, Slice } from 'prosemirror-model'
import { assert, make, p, part, round, schema, t } from './docRound.ts'
import { importDocx } from '../src/office/docx/index.ts'
import { makeZip } from '../src/office/xlsx/zip.ts'
import { trackPlugin } from '../src/office/doc/trackPlugin.ts' // [feature:doctrack]
import { addComment, anchorsOf, oneAnchor, commentsOf, editComment, hasComments, okComments, removeComment, removeReply, replyComment, resolveComment, withoutComments } from '../src/office/doc/commentStore.ts'
import { clearFormat } from '../src/office/doc/commands.ts'
import { publicDoc, publicJson } from '../src/office/doc/calcTools.ts'

const cm = (id: string) => ({ type: 'comment', attrs: { id } })
const base = (id: string, text: string, extra: object = {}) => ({ id, t: text, by: 'Ben', at: '2026-12-21T10:00:00.000Z', ...extra })

test('„Formatierung entfernen“ lässt den Kommentar am Text', () => {
  const { doc } = make([p(t('Hallo ', 'bold'), t('Welt', cm('kabcd'), 'italic'))], { comments: { kabcd: base('kabcd', 'x') } })
  let st = EditorState.create({ doc, selection: TextSelection.create(doc, 1, 11) })
  clearFormat(st, tr => { st = st.apply(tr) })
  assert.deepEqual(anchorsOf(st.doc), anchorsOf(doc))
  assert.equal(st.doc.firstChild!.firstChild!.marks.length, 0)
})

test('Schema: Kommentare werden geprüft', () => {
  assert.equal(okComments(null), true)
  assert.equal(okComments({ kabcd: base('kabcd', 'x') }), true)
  assert.equal(okComments({ kabcd: base('kzzzz', 'x') }), false)
  assert.equal(okComments([]), false)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', attrs: { comments: { 'X Y': 1 } }, content: [p()] }).check())
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [p(t('a', { type: 'comment', attrs: { id: '!' } }))] }).check())
})

test('Anlegen, Antworten, Löschen', () => {
  const { doc } = make([p(t('Hallo Welt'))])
  let st = EditorState.create({ doc, selection: TextSelection.create(doc, 1, 6) })
  st = st.apply(st.tr) // Auswahl
  let next = st
  assert.equal(addComment('Prüfen', 'Ben', 'kneu1')(st, tr => { next = st.apply(tr) }), true)
  assert.deepEqual(anchorsOf(next.doc).map(a => [a.id, a.text]), [['kneu1', 'Hallo']])
  assert.equal(commentsOf(next.doc).kneu1.t, 'Prüfen')
  let two = next
  const go = (cmd: ReturnType<typeof replyComment>) => cmd(two, tr => { two = two.apply(tr) })
  assert.equal(go(replyComment('kneu1', ' Erledigt ', 'Anna', 'kantw')), true)
  assert.deepEqual(Object.entries(commentsOf(two.doc).kneu1.r!).map(([k, r]) => [k, r.t, r.by]), [['kantw', 'Erledigt', 'Anna']])
  assert.equal(go(resolveComment('kneu1', true)), true); assert.equal(commentsOf(two.doc).kneu1.done, true)
  assert.equal(go(editComment('kneu1', 'Genau prüfen')), true); assert.equal(go(editComment('kneu1', 'Wirklich', 'kantw')), true)
  assert.deepEqual([commentsOf(two.doc).kneu1.t, commentsOf(two.doc).kneu1.by, commentsOf(two.doc).kneu1.done, commentsOf(two.doc).kneu1.r!.kantw.t, commentsOf(two.doc).kneu1.r!.kantw.by], ['Genau prüfen', 'Ben', true, 'Wirklich', 'Anna'])
  assert.equal(go(resolveComment('kneu1', false)), true); assert.ok(!('done' in commentsOf(two.doc).kneu1))
  assert.equal(go(removeReply('kneu1', 'kantw')), true); assert.ok(!('r' in commentsOf(two.doc).kneu1))
  // Was es nicht gibt, lässt sich nicht ändern
  for (const cmd of [replyComment('kfehlt', 'x'), replyComment('kneu1', '  '), removeReply('kneu1', 'kantw'), resolveComment('kfehlt', true), editComment('kneu1', ' '), editComment('kneu1', 'x', 'kantw'), removeComment('kfehlt')]) assert.equal(cmd(two, () => assert.fail()), false)
  let three = two
  assert.equal(removeComment('kneu1')(two, tr => { three = two.apply(tr) }), true)
  assert.equal(anchorsOf(three.doc).length, 0); assert.equal(three.doc.attrs.comments, null)
  assert.ok(three.doc.eq(doc), 'nach dem Löschen steht wieder das Dokument von vorher da')
  assert.equal(addComment('x', undefined)(EditorState.create({ doc }), undefined), false)
})

test('Öffentliche Kopie ohne Kommentare', () => {
  const { doc } = make([p(t('Hallo', cm('kabcd')), t(' Welt'))], { comments: { kabcd: base('kabcd', 'geheim') } })
  assert.equal(hasComments(doc), true)
  const pub = publicDoc(doc)
  assert.equal(pub.attrs.comments, null); assert.equal(anchorsOf(pub).length, 0); assert.equal(pub.textContent, 'Hallo Welt')
  assert.ok(!JSON.stringify(pub.toJSON()).includes('geheim'))
  assert.ok(publicJson(doc) && !publicJson(doc)!.includes('geheim'))
  assert.equal(publicJson(make([p(t('nur Text'))]).doc), undefined)
  assert.equal(withoutComments(doc).textContent, 'Hallo Welt')
})

test('Rundlauf: Kommentare und Antworten in Word', async () => {
  const comments = { kabcd: base('kabcd', 'Bitte prüfen', { done: true, r: { kantw1: { t: 'Gemacht', by: 'Anna', at: '2026-12-21T11:00:00.000Z' } } }) }
  const r = await round([p(t('Davor '), t('markiert', cm('kabcd')), t(' danach'))], { comments })
  const got = Object.values(r.attrs.comments as Record<string, any>)
  assert.equal(got.length, 1)
  assert.equal(got[0].t, 'Bitte prüfen'); assert.equal(got[0].by, 'Ben'); assert.equal(got[0].done, true)
  assert.deepEqual(Object.values(got[0].r).map((x: any) => [x.t, x.by]), [['Gemacht', 'Anna']])
  const a = anchorsOf(r.again.doc)
  assert.equal(a.length, 1); assert.equal(a[0].text, 'markiert'); assert.equal(a[0].id, got[0].id)
  assert.deepEqual(r.kinds, [])
  assert.match((await part(r.out.data, 'word/comments.xml'))!, /w:author="Ben"/)
  assert.match((await part(r.out.data, 'word/commentsExtended.xml'))!, /paraIdParent/)
})

test('Rundlauf: ohne Kommentare keine Dateien', async () => {
  const r = await round([p(t('a'))])
  assert.equal(await part(r.out.data, 'word/comments.xml'), null); assert.equal(r.attrs.comments, null)
})

test('Kommentar bis zum Textende: Ende und Verweis stehen im kommentierten Absatz', async () => {
  const comments = { kabcd: base('kabcd', 'Mitte'), kletz: base('kletz', 'Schluss') }
  const r = await round([p(t('Erster '), t('Absatz', cm('kabcd'))), p(t('Letzter '), t('Absatz', cm('kletz')))], { comments })
  const d = (await part(r.out.data, 'word/document.xml'))!
  // Word öffnet die Datei nicht, wenn ein Lauf direkt im Dokument steht
  const paras = d.match(/<w:p>.*?<\/w:p>/gs)!
  assert.ok(paras[0].includes('commentRangeEnd') && paras[0].includes('commentReference')); assert.equal(paras[0].match(/commentRangeEnd/g)!.length, 1)
  assert.ok(paras[1].includes('commentRangeEnd') && paras[1].includes('commentReference'))
  assert.doesNotMatch(d.replace(/<w:p>.*?<\/w:p>/gs, ''), /<w:r>|comment/)
  assert.deepEqual(anchorsOf(r.again.doc).map(a => a.text), ['Absatz', 'Absatz'])
})

test('Kommentar über mehrere Absätze endet erst im letzten', async () => {
  const r = await round([p(t('Eins', cm('kabcd'))), p(t('Zwei', cm('kabcd'))), p(t('Drei'))], { comments: { kabcd: base('kabcd', 'x') } })
  const paras = (await part(r.out.data, 'word/document.xml'))!.match(/<w:p>.*?<\/w:p>/gs)!
  assert.ok(!paras[0].includes('commentRangeEnd')); assert.ok(paras[1].includes('commentRangeEnd')); assert.ok(!paras[2].includes('comment'))
})

test('Kommentar mit getrennten Stellen reicht in Word von der ersten bis zur letzten', async () => {
  const comments = { kabcd: base('kabcd', 'x', { r: { kantw1: { t: 'ja' } } }), kzwei: base('kzwei', 'y') }
  const r = await round([p(t('Eins', cm('kabcd')), t(' und '), t('Zwei', cm('kabcd')), t(' frei')), p(t('Drei', cm('kzwei')), t(' Mitte')), p(t('davor ')), p(t('Vier', cm('kzwei')), t(' Rest'))], { comments })
  const d = (await part(r.out.data, 'word/document.xml'))!
  for (const tag of ['commentRangeStart', 'commentRangeEnd', 'commentReference']) assert.equal(d.match(new RegExp('<w:' + tag, 'g'))!.length, 3)
  assert.deepEqual(anchorsOf(r.again.doc).map(a => a.text), ['Eins und Zwei', 'Drei Mittedavor Vier'])
  assert.equal(r.again.doc.textContent, 'Eins und Zwei freiDrei Mittedavor Vier Rest'); assert.ok(!r.kinds.includes('comments'))
})

/** Word-Datei mit zwei Kommentaren, 0 und 1 */
const word = async (body: string) => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', note = (i: number) => `<w:comment w:id="${i}" w:author="A"><w:p><w:r><w:t>K${i}</w:t></w:r></w:p></w:comment>`
  const r = await importDocx(await makeZip([['[Content_Types].xml', '<Types/>'], ['_rels/.rels', `<Relationships><Relationship Id="a" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `<Relationships><Relationship Id="c" Type="${REL}/comments" Target="comments.xml"/></Relationships>`], ['word/comments.xml', `<w:comments ${W}>${note(0)}${note(1)}</w:comments>`],
    ['word/document.xml', `<w:document ${W}><w:body>${body}</w:body></w:document>`]]))
  const c = commentsOf(r.doc.doc)
  return Object.fromEntries(anchorsOf(r.doc.doc).map(a => [c[a.id].t, a.text]))
}
const from = (i: number) => `<w:commentRangeStart w:id="${i}"/>`, till = (i: number) => `<w:commentRangeEnd w:id="${i}"/>`, wp = (s: string) => `<w:p><w:r><w:t>${s}</w:t></w:r></w:p>`

test('Lesen: Anfang und Ende eines Kommentars zwischen Absätzen', async () => {
  assert.deepEqual(await word(`<w:p>${from(0)}<w:r><w:t>eins</w:t></w:r></w:p>${till(0)}${wp('zwei')}${from(1)}${wp('drei')}${till(1)}${wp('vier')}`), { K0: 'eins', K1: 'drei' })
})

test('Lesen: Anfang und Ende eines Kommentars zwischen Zeilen und Zellen einer Tabelle', async () => {
  const tc = (s: string, pr = '') => `<w:tc>${pr && `<w:tcPr>${pr}</w:tcPr>`}${s}</w:tc>`, tr = (s: string) => `<w:tr>${s}</w:tr>`, tbl = (s: string) => `<w:tbl>${s}</w:tbl>`
  assert.deepEqual(await word(tbl(from(0) + tr(tc(wp('a')) + tc(wp('b'))) + till(0) + tr(tc(wp('c')) + from(1) + tc(wp('d')) + till(1) + tc(wp('e')))) + wp('danach')), { K0: 'ab', K1: 'd' })
  // auch in einer Zelle, die mit der darüber verbunden ist und deshalb wegfällt, und hinter der letzten Zeile
  assert.deepEqual(await word(tbl(tr(tc(from(0) + wp('a'), '<w:vMerge w:val="restart"/>') + tc(wp('b'))) + tr(tc(wp('') + till(0), '<w:vMerge/>') + tc(wp('c'))) + tr(from(1) + tc(wp('d')) + tc(wp('e'))) + till(1)) + wp('danach')), { K0: 'ab', K1: 'de' })
})

test('Einfügen: Eine Kopie nimmt den Kommentar nicht mit, ausgeschnittener Text behält ihn', async () => {
  const comments = { kabcd: base('kabcd', 'x') }, { doc } = make([p(t('Eins', cm('kabcd'))), p(t('Absatz A')), p(t('Absatz B'))], { comments }), all = doc.slice(1, 5), texts = (s: EditorState) => anchorsOf(s.doc).map(a => a.text)
  const start = EditorState.create({ doc, plugins: [oneAnchor()] }), paste = (s: EditorState, at: number, x: Slice, event = 'paste', to = at) => s.apply(s.tr.replace(at, to, x).setMeta('uiEvent', event))
  const copy = paste(start, 24, all)
  assert.equal(copy.doc.lastChild!.textContent, 'Absatz BEins'.replace('BEins', 'EinsB')); assert.deepEqual(texts(copy), ['Eins']); copy.doc.check()
  const r = await round(copy.doc.toJSON().content, { comments })
  assert.deepEqual(anchorsOf(r.again.doc).map(a => a.text), ['Eins'])
  // Kopie über mehrere Absätze, die auch Fett enthält
  const wide = paste(start, doc.content.size, new Slice(Fragment.from([schema.nodeFromJSON(p(t('Ei', cm('kabcd')), t('ns', cm('kabcd'), 'bold'))), schema.nodeFromJSON(p(t('neu')))]), 0, 0), 'drop')
  assert.equal(wide.doc.childCount, 5); assert.deepEqual(texts(wide), ['Eins'])
  // Verschieben, Ausschneiden, Einfügen über sich selbst und mitten hinein
  const moved = start.tr.delete(1, 5)
  assert.deepEqual(texts(start.apply(moved.replace(moved.mapping.map(24), undefined, all).setMeta('uiEvent', 'drop'))), ['Eins'])
  const cutOut = start.apply(start.tr.delete(1, 5)), back = paste(cutOut, 20, all)
  assert.deepEqual(texts(back), ['Eins']); assert.deepEqual(texts(paste(back, 5, all)), ['Eins'])
  assert.deepEqual(texts(paste(start, 1, all, 'paste', 5)), ['Eins']); assert.deepEqual(texts(paste(start, 3, all)), ['EiEinsns'])
  // Ohne Einfügen bleibt alles, wie es ist
  assert.equal(start.apply(start.tr.replace(24, 24, all)).doc.lastChild!.childCount, 3)
})

// [feature:doctrack]
test('Einfügen mit Nachverfolgung: Verschobener Text behält den Kommentar, auch wenn die alte Stelle als gelöscht stehen bleibt', () => {
  const { doc } = make([p(t('Eins', cm('kabcd'))), p(t('Absatz'))], { track: true, comments: { kabcd: base('kabcd', 'x') } }), all = doc.slice(1, 5)
  for (const plugins of [[oneAnchor(), trackPlugin({ by: () => 'A' })], [trackPlugin({ by: () => 'A' }), oneAnchor()]]) {
    let s = EditorState.create({ doc, plugins })
    s = s.apply(s.tr.delete(1, 5)); assert.equal(s.doc.firstChild!.textContent, 'Eins')
    s = s.apply(s.tr.replace(s.doc.content.size - 1, undefined, all).setMeta('uiEvent', 'paste'))
    assert.ok(s.doc.lastChild!.lastChild!.marks.some(m => m.type.name === 'comment'))
  }
})
// [/feature:doctrack]
