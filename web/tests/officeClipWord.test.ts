// Einfügen aus Word, LibreOffice und von Webseiten: Kommentare, Fuß- und Endnoten, Listen und Zellhintergrund
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
const dom = new JSDOM('')
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, Node: dom.window.Node })
const { DOMParser: PmParser } = await import('prosemirror-model')
const { schema } = await import('../src/office/doc/schema.ts')
const { cleanHtml } = await import('../src/office/doc/paste.ts')
const { readHtmlTable } = await import('../src/office/htmlTable.ts')

const parse = (html: string) => { const el = dom.window.document.createElement('div'); el.innerHTML = cleanHtml(html, () => 'bild1'); const d = PmParser.fromSchema(schema).parse(el); d.check(); return d }
const cells = (html: string, plain = '') => readHtmlTable(html, plain, 1000)
// So schreibt Word 16: Angaben stehen über zwei Zeilen, das Zeichen steckt in bedingten Abschnitten
const ref = (kind: string, n: number, sign = `[${n}]`) => `<a style='mso-${kind === 'ftn' ? 'footnote' : 'endnote'}-id:${kind}${n}' href="#_${kind}${n}"\nname="_${kind}ref${n}" title=""><span class=MsoFootnoteReference><span style='mso-special-character:\nfootnote'><![if !supportFootnotes]>${sign}<![endif]></span></span></a>`
const note = (kind: string, n: number, body: string, sign = `[${n}]`) => `<div style='mso-element:${kind === 'ftn' ? 'footnote' : 'endnote'}' id=${kind}${n}>\n<p class=MsoFootnoteText><a style='mso-footnote-id:${kind}${n}' href="#_${kind}ref${n}"\nname="_${kind}${n}" title=""><span>${sign}</span></a> ${body}<o:p></o:p></p>\n</div>`
const list = (kind: string, notes: string) => `<div style='mso-element:\n${kind === 'ftn' ? 'footnote' : 'endnote'}-list'><![if !supportFootnotes]><br clear=all><hr align=left size=1 width="33%"><![endif]>${notes}</div>`
const mark = `<span class=MsoCommentReference><span style='font-size:8.0pt'><![if !supportAnnotations]><a class=msocomanchor href="#_msocom_1" name="_msoanchor_1">[DM1]</a><![endif]><span style='mso-special-character:comment'>&nbsp;</span></span></span>`
const comments = `<div style='mso-element:\ncomment-list'><hr class=msocomoff><div style='mso-element:comment'><div id="_com_1" class=msocomtxt><p class=MsoCommentText><span class=MsoCommentReference><a href="#_msoanchor_1" class=msocomoff>[DM1]</a></span>Ein Kommentar</p></div></div></div>`

test('Word: Zeichen und Liste der Kommentare fallen weg, der kommentierte Text bleibt', () => {
  const d = parse(`<p class=MsoNormal><a style='mso-comment-reference:DM_1'>Normaler Text</a>.${mark}</p>${comments}`)
  assert.equal(d.toString(), 'doc(paragraph("Normaler Text."))')
})
// [feature:docfootnote]
test('Word: Eine Fußnote kommt als eigene Fußnote an, ohne Zeichen und Liste im Text', () => {
  const d = parse(`<p>Mit Fußnote${ref('ftn', 1)}.</p><p>Ende</p>${list('ftn', note('ftn', 1, 'Quelle:\neigene Zahlen'))}`)
  assert.equal(d.toString(), 'doc(paragraph("Mit Fußnote", footnote, "."), paragraph("Ende"))')
  assert.equal(d.firstChild!.child(1).attrs.text, 'Quelle: eigene Zahlen')
})
test('LibreOffice: Fuß- und Endnote werden erkannt', () => {
  const d = parse('<p>A<a class="sdfootnoteanc" name="sdfootnote1anc" href="#sdfootnote1sym"><sup>1</sup></a> B<a class="sdendnoteanc" name="sdendnote1anc" href="#sdendnote1sym"><sup>i</sup></a></p><div id="sdfootnote1"><p class="sdfootnote"><a class="sdfootnotesym" name="sdfootnote1sym" href="#sdfootnote1anc">1</a> Eins</p></div><div id="sdendnote1"><p><a class="sdendnotesym" name="sdendnote1sym" href="#sdendnote1anc">i</a> Zwei</p></div>')
  assert.equal(d.toString(), 'doc(paragraph("A", footnote, " B", footnote))')
  assert.deepEqual([1, 3].map(i => d.firstChild!.child(i).attrs.text), ['Eins', 'Zwei'])
})
test('Eine zu lange Note bleibt als Text stehen statt gekürzt zu werden, ebenso ein Verweis ohne Text', () => {
  const long = 'Wort '.repeat(600).trim(), d = parse(`<p>A${ref('ftn', 1)} B${ref('ftn', 2)}</p>${list('ftn', note('ftn', 1, long) + note('ftn', 2, 'kurz'))}`)
  assert.equal(d.firstChild!.toString(), 'paragraph("A[1] B", footnote)')
  assert.equal(d.toString(), `doc(paragraph("A[1] B", footnote), paragraph("[1] ${long}"))`)
  assert.equal(parse(`<p>A${ref('ftn', 7)}</p>`).textContent, 'A[7]')
})
// [/feature:docfootnote]
test('Word: Wechselt die Listennummer, beginnt eine neue Liste; Unterlisten bleiben, wo sie sind', () => {
  const li = (key: string, sign: string, t: string) => `<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:\n${key}'><![if !supportLists]><span style='mso-list:Ignore'>${sign}<span>&nbsp; </span></span><![endif]>${t}</p>`
  assert.equal(parse(li('l0 level1 lfo1', '·', 'a') + li('l0 level1 lfo1', '·', 'b') + li('l1 level1 lfo2', '1.', 'eins') + li('l1 level1 lfo2', '2.', 'zwei')).toString(),
    'doc(bullet_list(list_item(paragraph("a")), list_item(paragraph("b"))), ordered_list(list_item(paragraph("eins")), list_item(paragraph("zwei"))))')
  const d = parse(li('l1 level1 lfo2', '1.', 'eins') + li('l0 level2 lfo1', 'o', 'darunter') + li('l1 level1 lfo2', '2.', 'zwei') + li('l1 level1 lfo3', '1.', 'neu'))
  assert.equal(d.toString(), 'doc(ordered_list(list_item(paragraph("eins"), bullet_list(list_item(paragraph("darunter")))), list_item(paragraph("zwei"))), ordered_list(list_item(paragraph("neu"))))')
})
test('Zellhintergrund aus Word und von Webseiten bleibt, die Schrift darauf bleibt lesbar', () => {
  const td = (html: string) => { const out: [string | null, string][] = []; parse(html).descendants(n => { if (n.type.spec.tableRole === 'cell' || n.type.spec.tableRole === 'header_cell') out.push([n.attrs.bg, n.toString()]) }); return out }
  const a = td(`<table><tr><td style='width:151.2pt;border:solid windowtext 1.0pt;\n background:#DDE6F5;padding:0cm'><p><span style='color:black'>x</span></p></td><td style="background:white">y</td><td bgcolor="#000080">z</td></tr><tr style="background-color:rgb(255, 0, 0)"><td style="color:#ffff00">r</td><td style="background-color:rgba(0, 0, 0, 0.1)">s</td></tr></table>`)
  assert.deepEqual(a.map(x => x[0]), ['#dde6f5', null, '#000080', '#ff0000', '#e6e6e6'])
  assert.doesNotMatch(a[0][1], /color/); assert.match(a[2][1], /color/); assert.match(a[3][1], /color/)
  assert.equal(td('<table><tr><td style="background:url(https://example.org/a.png)">x</td></tr></table>')[0][0], null)
})
test('Tabelle: Zeichen von Kommentar und Fußnote stören keine Zahl, der Text der Fußnote folgt darunter', () => {
  const t = cells(`<table><tr><td><p>Umsatz${mark}</p></td><td><p>1.200${ref('ftn', 1)}</p></td></tr></table>${list('ftn', note('ftn', 1, 'ohne Steuer'))}${comments}`, 'Umsatz\t1.200[1]')!
  assert.equal(t.text, 'Umsatz\t1.200\nohne Steuer\t')
  assert.equal(cells('<table data-pm-slice="1 1 []"><tr><td>5<sup data-fn="Schätzung" title="Schätzung"></sup></td></tr></table>')!.text, '5\nSchätzung')
})
