// Nachverfolgte Änderungen im Dokument (doctrack): Schema, Schreiben mit Nachverfolgung, Annehmen und Ablehnen, Rundlauf nach Word
import { test } from 'node:test'
import { EditorState, TextSelection } from 'prosemirror-state'
import { assert, make, p, part, round, schema, t, readDoc, writeDoc } from './docRound.ts'
import { exportDocx, importDocx } from '../src/office/docx/index.ts'
import { makeZip } from '../src/office/xlsx/zip.ts'
import { acceptAll, acceptChange, acceptSelected, changesOf, finalDoc, hasChanges, nextChange, originalDoc, prevChange, rejectAll, rejectChange, rejectSelected, setTracking } from '../src/office/doc/trackChanges.ts'
import { clearFormat, setStyle } from '../src/office/doc/commands.ts'
import { trackPlugin } from '../src/office/doc/trackPlugin.ts'
import { publicDoc, publicJson } from '../src/office/doc/calcTools.ts'

const AT = '2026-12-21T10:00:00.000Z'
const ins = (id: string, by = 'Anna') => ({ type: 'ins', attrs: { id, by, at: AT } })
const del = (id: string, by = 'Anna') => ({ type: 'del', attrs: { id, by, at: AT } })
const text = (doc: any) => doc.textBetween(0, doc.content.size, '|', ' ')
const start = (content: any[], by = 'Anna', track = true, sel?: [number, number]) => {
  const { doc } = make(content, track ? { track: true } : {})
  const st = EditorState.create({ doc, plugins: [trackPlugin({ by: () => by, now: () => AT })] })
  return sel ? st.apply(st.tr.setSelection(TextSelection.create(st.doc, sel[0], sel[1]))) : st
}
const marksOf = (doc: any) => { const out: string[] = []; doc.descendants((n: any) => { if (n.isText) out.push(`${n.text}:${n.marks.filter((m: any) => m.type.name === 'ins' || m.type.name === 'del').map((m: any) => m.type.name + '/' + m.attrs.by).join(',')}`) }); return out }
/** Befehl ausführen und den neuen Zustand liefern */
const run = (st: EditorState, cmd: any) => { let next = st; assert.equal(cmd(st, (tr: any) => { next = st.apply(tr) }), true); return next }

test('Schema: Marken und Absatzmarke werden geprüft', () => {
  const ok = schema.nodeFromJSON({ type: 'doc', content: [{ ...p(t('a', ins('tab1'), del('tab2'))), attrs: { align: null, indent: 0, trk: { k: 'ins', id: 'tab3', by: 'Anna', at: AT } } }] })
  ok.check()
  assert.equal(changesOf(ok).length, 3)
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [p(t('a', { type: 'ins', attrs: { id: '!', by: 'A', at: AT } }))] }).check())
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [p(t('a', { type: 'ins', attrs: { id: 'tab1', by: 'A', at: 'gestern' } }))] }).check())
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', content: [{ ...p(), attrs: { align: null, indent: 0, trk: { k: 'x', id: 'tab1', by: 'A', at: '' } } }] }).check())
  assert.throws(() => schema.nodeFromJSON({ type: 'doc', attrs: { track: 'ja' }, content: [p()] }).check())
})

test('Schreiben: Eingefügtes bekommt eine Einfügemarke, Gelöschtes bleibt als Löschung stehen', () => {
  let st = start([p(t('Hallo Welt'))])
  st = st.apply(st.tr.insertText('X', 6))
  assert.deepEqual(marksOf(st.doc), ['Hallo:', 'X:ins/Anna', ' Welt:'])
  st = st.apply(st.tr.delete(8, 12)) // „Welt“
  assert.equal(text(st.doc), 'HalloX Welt')
  assert.deepEqual(marksOf(st.doc), ['Hallo:', 'X:ins/Anna', ' :', 'Welt:del/Anna'])
  // Eigenes Eingefügtes wird beim Löschen wirklich entfernt
  st = st.apply(st.tr.delete(6, 7))
  assert.equal(text(st.doc), 'Hallo Welt')
  assert.equal(changesOf(st.doc).length, 1)
})

test('Formatvorlage und „Formatierung entfernen“ lassen nachverfolgte Änderungen stehen', () => {
  const trk = { k: 'ins', id: 'tab3', by: 'Bernd', at: AT }, content = [{ ...p(t('neu', ins('tab1', 'Bernd'), 'bold'), t('alt', del('tab2', 'Bernd'), 'bold')), attrs: { align: 'center', indent: 2, trk } }]
  for (const track of [true, false]) {
    const st = start(content, 'Anna', track, [1, 7]), before = changesOf(st.doc)
    for (const style of ['h2', 'title', 'h1', 'paragraph'] as const) {
      const now = run(style === 'paragraph' ? run(st, setStyle('h3')) : st, setStyle(style)).doc
      assert.deepEqual(changesOf(now), before, style)
      const a = now.firstChild!.attrs
      assert.deepEqual({ align: a.align, indent: a.indent, trk: a.trk }, { align: 'center', indent: 2, trk }, style)
    }
    const bare = run(st, clearFormat).doc
    assert.deepEqual(changesOf(bare), before)
    { const b = bare.firstChild!.attrs; assert.deepEqual({ align: b.align, indent: b.indent, trk: b.trk }, { align: null, indent: 0, trk }) }
    bare.descendants(n => { assert.ok(!n.marks.some(m => m.type.name === 'bold')) })
  }
})

test('Schreiben: ohne Nachverfolgung bleibt alles wie gewohnt', () => {
  let st = start([p(t('Hallo Welt'))], 'Anna', false)
  st = st.apply(st.tr.insertText('X', 6))
  st = st.apply(st.tr.delete(1, 3))
  assert.equal(hasChanges(st.doc), false)
  st = run(st, setTracking(true))
  assert.equal(st.doc.attrs.track, true)
})

test('Schreiben: Ersetzen, Eingefügtes eines anderen Verfassers wird nur durchgestrichen', () => {
  let st = start([p(t('Alt', ins('tx001', 'Bernd')))], 'Anna')
  st = st.apply(st.tr.delete(1, 4))
  assert.deepEqual(marksOf(st.doc).map(x => x.split(':')[1].split(',').sort().join()), ['del/Anna,ins/Bernd'])
  assert.equal(text(st.doc), 'Alt')
  assert.equal(changesOf(st.doc).length, 2)
})

test('Schreiben: Markierten Text überschreiben löscht und fügt ein', () => {
  let st = start([p(t('Hallo Welt'))], 'Anna', true, [1, 6])
  st = st.apply(st.tr.insertText('Hi'))
  assert.equal(text(st.doc), 'HalloHi Welt')
  assert.deepEqual(marksOf(st.doc), ['Hallo:del/Anna', 'Hi:ins/Anna', ' Welt:'])
  assert.deepEqual(changesOf(finalDoc(st.doc)), [])
  assert.equal(text(finalDoc(st.doc)), 'Hi Welt')
  assert.equal(text(originalDoc(st.doc)), 'Hallo Welt')
})

test('Schreiben: Absatz teilen und verbinden ist nachverfolgt', () => {
  let st = start([p(t('Eins Zwei'))])
  st = st.apply(st.tr.split(6))
  assert.equal(st.doc.childCount, 2)
  assert.equal(st.doc.child(0).attrs.trk?.k, 'ins')
  // Zurück: eigener Absatzumbruch wird wirklich entfernt
  st = st.apply(st.tr.join(st.doc.child(0).nodeSize))
  assert.equal(st.doc.childCount, 1)
  assert.equal(hasChanges(st.doc), false)
})

test('Annehmen und Ablehnen: Auswahl, Kennung, alle', () => {
  const doc = [p(t('A '), t('neu', ins('tin01')), t(' B '), t('alt', del('tde01')), t(' C'))]
  let st = start(doc, 'Anna', false)
  assert.equal(changesOf(st.doc).map(c => c.kind + ':' + c.text).join('|'), 'ins:neu|del:alt')
  assert.equal(text(run(st, acceptAll).doc), 'A neu B  C')
  assert.equal(text(run(st, rejectAll).doc), 'A  B alt C')
  assert.equal(hasChanges(run(st, acceptAll).doc), false)
  // nach Kennung
  assert.equal(text(run(st, acceptChange('tin01')).doc), 'A neu B alt C')
  assert.equal(run(st, acceptChange('tin01')).doc.nodeSize > 0, true)
  assert.equal(text(run(st, rejectChange('tde01', 'del')).doc), 'A neu B alt C')
  assert.equal(changesOf(run(st, rejectChange('tde01', 'del')).doc).length, 1)
  // Auswahl: nur die Einfügung
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 3, 6)))
  const a = run(st, acceptSelected)
  assert.equal(changesOf(a.doc).map(c => c.kind).join(), 'del')
  const r = run(st, rejectSelected)
  assert.equal(text(r.doc), 'A  B alt C')
  // Cursor in der Änderung genügt
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 4)))
  assert.equal(changesOf(run(st, rejectSelected).doc).length, 1)
})

test('Annehmen und Ablehnen bei eingeschalteter Nachverfolgung wirken sofort', () => {
  const st = start([p(t('A '), t('neu', ins('tin01')), t(' B '), t('alt', del('tde01')), t(' C'))])
  assert.equal(text(run(st, acceptChange('tde01', 'del')).doc), 'A neu B  C')
  assert.equal(text(run(st, rejectChange('tin01', 'ins')).doc), 'A  B alt C')
  assert.equal(hasChanges(run(st, acceptAll).doc), false)
  assert.equal(hasChanges(run(st, rejectAll).doc), false)
  assert.equal(text(run(st, rejectAll).doc), 'A  B alt C')
})

test('Annehmen und Ablehnen: Absatzmarken verbinden Absätze', () => {
  const para = (c: any[], trk: any) => ({ ...p(...c), attrs: { align: null, indent: 0, trk } })
  const doc = [para([t('Eins')], { k: 'ins', id: 'tpa01', by: 'Anna', at: AT }), p(t('Zwei')), para([t('Drei')], { k: 'del', id: 'tpa02', by: 'Anna', at: AT }), p(t('Vier'))]
  const st = start(doc, 'Anna', false)
  assert.equal(changesOf(st.doc).length, 2)
  const rej = run(st, rejectAll).doc
  assert.equal(rej.childCount, 3)
  assert.equal(rej.child(0).textContent, 'EinsZwei')
  const acc = run(st, acceptAll).doc
  assert.equal(acc.childCount, 3)
  assert.equal(acc.child(2).textContent, 'DreiVier')
  assert.equal(hasChanges(acc) || hasChanges(rej), false)
})

test('Nächste und vorherige Änderung', () => {
  const st = start([p(t('a', ins('tn001')), t(' b '), t('c', del('tn002')))], 'Anna', false)
  const at = (s: EditorState) => s.selection.from
  const first = run(st.apply(st.tr.setSelection(TextSelection.create(st.doc, 1))), nextChange) // Einfügung liegt schon am Anfang: weiter zur Löschung
  assert.equal(at(first), 5)
  const wrap = run(first, nextChange)
  assert.equal(at(wrap), 1) // hinter der letzten geht es von vorn weiter
  assert.equal(at(run(wrap, prevChange)), 5)
  assert.equal(at(run(first, prevChange)), 1)
})

test('Endfassung: finalDoc, originalDoc, öffentliche Kopie ohne Änderungen und Verfasser', () => {
  const { doc } = make([p(t('Gut '), t('neu', ins('tf001', 'Anna Geheim')), t(' weg', del('tf002', 'Anna Geheim')))], { track: true })
  assert.equal(text(finalDoc(doc)), 'Gut neu')
  assert.equal(finalDoc(doc).attrs.track, false)
  assert.equal(text(originalDoc(doc)), 'Gut  weg')
  const pub = publicDoc(doc as never, {} as never) as any
  const json = JSON.stringify(pub.toJSON ? pub.toJSON() : pub)
  assert.equal(json.includes('Anna Geheim'), false)
  assert.equal(json.includes('weg'), false)
  assert.equal(publicJson(doc as never).toString().length > 0, true)
})

test('.dmdoc: Marken, Absatzmarken und Zustand bleiben beim Speichern', () => {
  const para = { ...p(t('x', ins('ts001'), del('ts002'))), attrs: { align: null, indent: 0, trk: { k: 'del', id: 'ts003', by: 'Anna', at: AT } } }
  const d = make([para], { track: true })
  const again = readDoc(writeDoc(d))
  assert.deepEqual(again.doc.toJSON(), d.doc.toJSON())
  assert.equal(again.doc.attrs.track, true)
})

test('Gemeinsames Bearbeiten: Schritte mit Marken lassen sich übertragen und prüfen', () => {
  const st = start([p(t('Hallo'))]), before = st.doc
  const res = st.applyTransaction(st.tr.insertText('X', 3))
  res.state.doc.check()
  assert.equal(res.transactions.length > 1, true) // eigener Schritt und der vom Plugin angehängte
  // Schritte als JSON verschicken und auf dem alten Stand abspielen (wie together.ts)
  const tr = EditorState.create({ doc: before }).tr
  for (const x of res.transactions) for (const s of x.steps) tr.step((s.constructor as any).fromJSON(schema, JSON.parse(JSON.stringify(s.toJSON()))))
  tr.doc.check()
  assert.deepEqual(tr.doc.toJSON(), res.state.doc.toJSON())
  // Schritte anderer löst das Plugin nicht erneut aus
  const remote = st.applyTransaction(st.tr.insertText('Y', 2).setMeta('dmRemote', true))
  assert.equal(hasChanges(remote.state.doc), false)
})

// ---------------- Word ----------------
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
async function docxOf(body: string, settings = '') {
  return makeZip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OD}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="${RELS}"><Relationship Id="rId2" Type="${OD}/settings" Target="settings.xml"/></Relationships>`],
    ['word/settings.xml', `<?xml version="1.0"?><w:settings xmlns:w="${W}">${settings}</w:settings>`],
    ['word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`],
  ])
}
const r = (s: string) => `<w:r><w:t xml:space="preserve">${s}</w:t></w:r>`
const rd = (s: string) => `<w:r><w:delText xml:space="preserve">${s}</w:delText></w:r>`

test('Word lesen: Einfügungen, Löschungen und Verschiebungen mit Verfassern', async () => {
  const body = `<w:p>${r('Start ')}<w:ins w:id="1" w:author="Anna" w:date="2026-12-20T09:30:00Z">${r('neu')}</w:ins><w:del w:id="2" w:author="Bernd" w:date="2026-12-21T08:00:00Z">${rd(' alt')}</w:del><w:moveFrom w:id="3" w:author="Cora">${rd(' von')}</w:moveFrom><w:moveTo w:id="4" w:author="Cora">${r(' nach')}</w:moveTo></w:p>`
    + `<w:p><w:pPr><w:rPr><w:ins w:id="5" w:author="Anna" w:date="2026-12-20T09:31:00Z"/></w:rPr></w:pPr>${r('Eingefügter Absatz')}</w:p>`
    + `<w:p><w:pPr><w:rPr><w:del w:id="6" w:author="Bernd"/></w:rPr></w:pPr><w:del w:id="7" w:author="Bernd">${rd('Gelöscht')}</w:del></w:p><w:p>${r('Ende')}</w:p>`
  const back = await importDocx(await docxOf(body, '<w:trackRevisions/>'))
  const doc = readDoc(back.text).doc
  assert.equal(doc.attrs.track, true)
  const list = changesOf(doc)
  assert.deepEqual(list.map(c => `${c.kind}:${c.by}:${c.text.trim()}`), ['ins:Anna:neu', 'del:Bernd:alt', 'del:Cora:von', 'ins:Cora:nach', 'ins:Anna:¶', 'del:Bernd:Gelöscht', 'del:Bernd:¶'])
  assert.equal(list.find(c => c.by === 'Anna' && c.kind === 'ins')?.at, '2026-12-20T09:30:00Z')
  assert.equal(text(finalDoc(doc)).includes('alt'), false)
  assert.equal(text(finalDoc(doc)).includes('nach'), true)
  assert.equal(back.notes.some(n => n.k === 'changes'), false)
})

test('Word lesen: Formatänderungen kommen als Endfassung mit Meldung', async () => {
  const body = `<w:p><w:r><w:rPr><w:b/><w:rPrChange w:id="1" w:author="Anna"><w:rPr/></w:rPrChange></w:rPr><w:t>Fett</w:t></w:r></w:p>`
  const back = await importDocx(await docxOf(body))
  assert.equal(back.notes.some(n => n.k === 'trackLost'), true)
  assert.equal(hasChanges(readDoc(back.text).doc), false)
})

test('Word schreiben und lesen: mehrere Verfasser bleiben erhalten', async () => {
  const para = { ...p(t('Absatz')), attrs: { align: null, indent: 0, trk: { k: 'ins', id: 'tw009', by: 'Cora', at: AT } } }
  const content = [p(t('Vorher '), t('neu', ins('tw001', 'Anna')), t(' alt', del('tw002', 'Bernd')), t(' beides', ins('tw003', 'Anna'), del('tw004', 'Bernd'))), para, p(t('Ende'))]
  const x = await round(content, { track: true })
  assert.equal(x.attrs.track, true)
  assert.deepEqual(changesOf(readDoc(x.back.text).doc).map(c => `${c.kind}:${c.by}:${c.text.trim()}`).sort(), ['del:Bernd:alt', 'del:Bernd:beides', 'ins:Anna:beides', 'ins:Anna:neu', 'ins:Cora:¶'])
  const xml = await part(x.out.data, 'word/document.xml') as string
  assert.match(xml, /<w:ins w:id="\d+" w:author="Anna" w:date="2026-12-21T10:00:00Z"><w:r>/)
  assert.match(xml, /<w:del w:id="\d+" w:author="Bernd" w:date="2026-12-21T10:00:00Z"><w:r><w:t xml:space="preserve">|<w:delText/)
  assert.match(xml, /<w:rPr><w:ins w:id="\d+" w:author="Cora"/)
  const ids = [...xml.matchAll(/<w:(?:ins|del) w:id="(\d+)"/g)].map(m => m[1])
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(xml.includes('<w:t xml:space="preserve"> alt</w:t>'), false)
  assert.match(await part(x.out.data, 'word/settings.xml') as string, /<w:trackRevisions\/>/)
})

test('Word schreiben: ohne Nachverfolgung keine Einstellung', async () => {
  const out = await exportDocx(make([p(t('a'))]))
  assert.equal((await part(out.data, 'word/settings.xml') as string).includes('trackRevisions'), false)
})
