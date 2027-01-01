// Was beim Öffnen einer Word- oder OpenDocument-Datei nicht übernommen wird, muss gemeldet sein: Nur Dateien ohne Meldung überschreibt dmOffice im Original.
// Grundlage ist eine Datei von dmOffice selbst; jeder Fall ändert daran genau eine Sache.
import { test } from 'node:test'
import { legacy } from './docRound.ts'
import assert from 'node:assert/strict'
import { readDocx } from '../src/office/docx/read.ts'
import { writeDocx } from '../src/office/docx/write.ts'
import { readOdt } from '../src/office/odf/odtRead.ts' // [feature:odf]
import { writeOdt } from '../src/office/odf/odtWrite.ts' // [feature:odf]
import { LIMITS, noteNames, noteText } from '../src/office/docx/notes.ts'
import { schema } from '../src/office/doc/schema.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

type J = any
type Files = Record<string, string | Uint8Array>
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const txt = (s: string) => ({ type: 'text', text: s }), par = (s: string) => ({ type: 'paragraph', content: [txt(s)] })
const cell = (s: string, type = 'table_cell') => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: null, bg: null }, content: [par(s)] })
const png = (w: number, h: number) => { const d = new Uint8Array(33), v = new DataView(d.buffer); d.set([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); v.setUint32(16, w); v.setUint32(20, h); return d }
const BASE: J[] = [{ type: 'title', content: [txt('Titel')] }, { type: 'heading', attrs: { level: 1 }, content: [txt('Kapitel')] }, par('Text'), { type: 'quote', content: [par('Zitat')] }, { type: 'rule' },
  { type: 'bullet_list', content: [{ type: 'list_item', content: [par('Punkt')] }] }, { type: 'ordered_list', attrs: { order: 1 }, content: [{ type: 'list_item', content: [par('Nummer')] }] },
  { type: 'table', content: [{ type: 'table_row', content: [cell('Kopf', 'table_header')] }, { type: 'table_row', content: [cell('Zelle')] }] }, { type: 'paragraph', content: [{ type: 'image', attrs: { file: 'bildbild', alt: 'Alt', width: null } }] }, par('Ende')]
async function own(attrs: J = {}): Promise<Files> {
  const doc = schema.nodeFromJSON({ type: 'doc', attrs, content: BASE }); doc.check()
  const out = await writeDocx({ doc, files: { bildbild: { name: 'a.png', mime: 'image/png', data: Buffer.from(png(100, 50)).toString('base64') } } }), z = openZip(out.data, { file: 1e8, unpacked: 1e8, entries: 999, cells: 0 }), files: Files = {}
  for (const n of z.names) { const d = (await z.read(n))!; files[n] = n.endsWith('.png') ? d : new TextDecoder().decode(d) }
  return files
}
// Gelesen wird wie ohne Absatzformat: Was es an Abständen, Einzügen, Tabstopps und Rahmen hält, hat eigene Tests
const notesOf = async (f: Files) => { const file = await makeZip(Object.entries(f)); return (await legacy(() => readDocx(file))).notes }
const said = async (f: Files) => (await notesOf(f)).map(n => n.k + (n.names.length ? ':' + n.names.join() : ''))
const at = (f: Files, part: string, a: string | RegExp, b: string) => { const s = f[part] as string, x = s.replace(a, () => b); assert.notEqual(x, s, `nichts ersetzt: ${a}`); f[part] = x }
const DOC = 'word/document.xml', STYLES = 'word/styles.xml', SET = 'word/settings.xml', NUM = 'word/numbering.xml'
const P = '<w:p><w:r><w:t xml:space="preserve">Text</w:t></w:r></w:p>'
const text = (ppr: string, rpr = '', more = '') => (f: Files) => at(f, DOC, P, `<w:p>${ppr && `<w:pPr>${ppr}</w:pPr>`}<w:r>${rpr && `<w:rPr>${rpr}</w:rPr>`}<w:t xml:space="preserve">Text</w:t></w:r>${more}</w:p>`)
const run = (more: string) => text('', '', more), body = (more: string) => (f: Files) => at(f, DOC, P, P + more)
const set = (more: string) => (f: Files) => at(f, SET, '<w:defaultTabStop', more + '<w:defaultTabStop'), sect = (more: string) => (f: Files) => at(f, DOC, '</w:sectPr>', more + '</w:sectPr>')
const tbl = (more: string) => (f: Files) => at(f, DOC, '<w:tblLayout', more + '<w:tblLayout'), tc = (more: string) => (f: Files) => at(f, DOC, '</w:tcPr>', more + '</w:tcPr>')
const style = (type: string, name: string, more: string) => (f: Files) => at(f, STYLES, '</w:styles>', `<w:style w:type="${type}" w:styleId="X"><w:name w:val="${name}"/>${more}</w:style></w:styles>`)
const both = (...l: ((f: Files) => void)[]) => (f: Files) => l.forEach(x => x(f))

test('Eigene Dateien melden nichts, auch mit Kopfzeile, Papier und Nummern', async () => {
  assert.deepEqual(await said(await own()), [])
  // [feature:dochead]
  assert.deepEqual(await said(await own({ head: { l: 'Firma', c: '', r: '{page} von {pages}' }, foot: { l: '', c: 'Fuß', r: '' } })), [])
  // [/feature:dochead]
  // [feature:docpage]
  assert.deepEqual(await said(await own({ page: { size: 'a5', land: true, m: [10, 21, 33, 14] } })), [])
  // [/feature:docpage]
  // [feature:doclevels]
  assert.deepEqual(await said(await own({ headnum: true })), [])
  // [/feature:doclevels]
})

const cases: [string, (f: Files) => void, string[]][] = [
  // Absätze
  ['Absatz mit Hintergrund', text('<w:shd w:val="clear" w:color="auto" w:fill="FFF2CC"/>'), ['paraLook:#paraShade']],
  ['Absatz mit Rahmen', text('<w:pBdr><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/></w:pBdr>'), ['paraLook:#paraBorder']],
  ['Linie in anderer Farbe', f => at(f, DOC, 'C8C6C4', 'FF0000'), ['paraLook:#rule']],
  ['Abstand davor', text('<w:spacing w:before="240"/>'), ['spacing:#before']],
  ['Abstand danach', text('<w:spacing w:after="0"/>'), ['spacing:#after']],
  ['Zeilenabstand', text('<w:spacing w:line="480" w:lineRule="auto"/>'), ['spacing:#line']],
  ['fester Zeilenabstand', text('<w:spacing w:line="302" w:lineRule="exact"/>'), ['spacing:#line']],
  ['Abstand aus der Vorlage „Normal“', f => at(f, STYLES, 'w:after="160" w:line="302"', 'w:after="120" w:line="302"'), ['spacing:#after']],
  ['leerer Absatz in großer Schrift', body('<w:p><w:pPr><w:rPr><w:sz w:val="80"/></w:rPr></w:pPr></w:p>'), ['spacing:#emptySize']],
  ['leerer Absatz mit großer Schrift aus der Vorlage', both(style('paragraph', 'Body Text', '<w:rPr><w:sz w:val="80"/></w:rPr>'), body('<w:p><w:pPr><w:pStyle w:val="X"/></w:pPr></w:p>')), ['spacing:#emptySize']],
  ['Einzug links neben den Stufen', text('<w:ind w:left="300"/>'), ['indent:#left']],
  ['Einzug rechts', text('<w:ind w:right="600"/>'), ['indent:#right']],
  ['Einzug der ersten Zeile', text('<w:ind w:firstLine="400"/>'), ['indent:#firstLine']],
  ['nicht vom nächsten Absatz trennen', text('<w:keepNext/>'), ['breakRules:#keepNext']],
  ['Absatz zusammenhalten', text('<w:keepLines/>'), ['breakRules:#keepLines']],
  ['Absatzkontrolle aus', text('<w:widowControl w:val="0"/>'), ['breakRules:#widows']],
  ['Initiale', text('<w:framePr w:dropCap="drop" w:lines="3"/>'), ['paraLook:#dropCap']],
  ['eigene Absatzvorlage', both(style('paragraph', 'Vertragstext', '<w:basedOn w:val="Normal"/>'), text('<w:pStyle w:val="X"/>')), ['styleNames:Vertragstext']],
  ['Spaltenumbruch', run('<w:r><w:br w:type="column"/><w:t>x</w:t></w:r>'), ['columnBreak']],
  // Zeichen
  ['doppelte Unterstreichung', text('', '<w:u w:val="double"/>'), ['charLook:#underline']],
  ['Zeichenabstand', text('', '<w:spacing w:val="40"/>'), ['charLook:#charSpacing']],
  ['Rahmen um Zeichen', text('', '<w:bdr w:val="single" w:sz="4"/>'), ['charLook:#charBorder']],
  ['Text in anderer Sprache', text('', '<w:lang w:val="fr-FR"/>'), ['charLook:#lang']],
  ['eigene Zeichenvorlage', both(style('character', 'Fachwort', '<w:rPr><w:i/></w:rPr>'), text('', '<w:rStyle w:val="X"/>')), ['styleNames:Fachwort']],
  // Marken, Felder, Bereiche
  ['Textmarke', text('', '', '<w:bookmarkStart w:id="1" w:name="Betrag"/><w:bookmarkEnd w:id="1"/>'), ['bookmarks']],
  ['Auswahlliste', run('<w:sdt><w:sdtPr><w:dropDownList/></w:sdtPr><w:sdtContent><w:r><w:t>eins</w:t></w:r></w:sdtContent></w:sdt>'), ['controls:#dropDown']],
  ['Kästchen mitten im Satz', run('<w:sdt><w:sdtPr><w14:checkbox/></w:sdtPr><w:sdtContent><w:r><w:t>☐</w:t></w:r></w:sdtContent></w:sdt>'), ['controls:#checkBox']],
  ['altes Formularfeld', run('<w:r><w:fldChar w:fldCharType="begin"><w:ffData/></w:fldChar></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'), ['fields', 'controls:#formField']],
  ['Seriendruckfeld', run('<w:fldSimple w:instr=" MERGEFIELD Name "><w:r><w:t>«Name»</w:t></w:r></w:fldSimple>'), ['fields']],
  ['Seriendruckfeld aus mehreren Läufen', run('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> MERGE</w:instrText></w:r><w:r><w:instrText>FIELD Ort </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Wien</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'), ['fields']],
  ['Stichwort für ein Verzeichnis', run('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> XE "Wort" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'), ['other:#indexMark']],
  ['Bereich mit Bearbeitungsrecht', text('', '', '<w:permStart w:id="1" w:edGrp="everyone"/><w:permEnd w:id="1"/>'), ['protection:#parts']],
  ['unbekanntes Element im Absatz', run('<w:neuesElement/>'), ['other:?neuesElement']],
  ['unbekanntes Element zwischen Absätzen', body('<w:neuerBlock/>'), ['other:?neuerBlock']],
  ['unbekannte Angabe am Absatz', text('<w:neueAngabe w:val="1"/>'), ['other:?neueAngabe']],
  // Überschriften, Zitate, Listen
  ['Überschrift in anderer Farbe', f => at(f, STYLES, '0B3A75', '2E74B5'), ['headings']],
  ['Zitat ohne den Strich von dmOffice', f => at(f, STYLES, /<w:pBdr><w:left [^>]*\/><\/w:pBdr>/, ''), ['quotes']],
  ['eigenes Aufzählungszeichen', f => at(f, NUM, '•', '–'), ['bullets']],
  ['Nummer mit Klammer', f => at(f, NUM, 'w:val="%1."', 'w:val="%1)"'), ['numberFormat']],
  // Die Datei bleibt lesbar: Die Liste steht mit dem größten Beginn da, den das Dokument aufnimmt, und der Hinweis sperrt
  ['Beginn einer Liste über der Grenze', f => at(f, NUM, /<w:start w:val="1"\/>(?=<w:numFmt w:val="decimal")/, '<w:start w:val="1000000000000"/>'), ['numberStart']],
  ['farbige Nummern', f => at(f, NUM, /(?<=%1\."\/><w:lvlJc w:val="left"\/>)/, '<w:rPr><w:color w:val="FF0000"/></w:rPr>'), ['other:#numberLook']],
  ['Liste mit eigenem Einzug', f => at(f, DOC, 'w:left="390" w:hanging="390"', 'w:left="720" w:hanging="360"'), ['indent:#listIndent']],
  // Tabellen
  ['Rahmenfarbe der Tabelle', f => at(f, STYLES, /BDBBB8/g, '000000'), ['tableLook:#borderLook']],
  ['Rahmen einer Zelle', tc('<w:tcBorders><w:top w:val="double" w:sz="4"/></w:tcBorders>'), ['tableLook:#borderLook']],
  ['Abstand zum Zellrand', f => at(f, STYLES, '<w:left w:w="120"', '<w:left w:w="300"'), ['tableLook:#cellPadding']],
  ['Kopfzeile ohne Grau', f => at(f, STYLES, 'F3F2F1', '1F4E79'), ['tableLook:#headLook']],
  ['Zeilenhöhe', f => at(f, DOC, '<w:cantSplit/>', '<w:cantSplit/><w:trHeight w:val="900"/>'), ['tableLook:#rowHeight']],
  ['senkrechte Ausrichtung', tc('<w:vAlign w:val="center"/>'), ['tableLook:#cellAlign']],
  ['Tabelle in der Mitte', tbl('<w:jc w:val="center"/>'), ['tableLook:#tableAlign']],
  ['Tabelle eingerückt', tbl('<w:tblInd w:w="800" w:type="dxa"/>'), ['tableLook:#tableWidth,#tableIndent']],
  ['Beschreibung der Tabelle', tbl('<w:tblCaption w:val="Umsatz"/>'), ['tableLook:#tableAlt']],
  // Bilder
  ['Bild mit Rahmen', f => at(f, DOC, '</a:prstGeom>', '</a:prstGeom><a:ln><a:solidFill/></a:ln>'), ['imageLook:#frame']],
  ['Bild mit Schatten', f => at(f, DOC, '</a:prstGeom>', '</a:prstGeom><a:effectLst><a:outerShdw/></a:effectLst>'), ['imageLook:#effect']],
  ['Bild mit Farbkorrektur', f => at(f, DOC, /(<a:blip [^>]*)\/>/, `${/<a:blip [^>]*(?=\/>)/.exec(IMG)![0]}><a:grayscl/></a:blip>`), ['imageLook:#colors']],
  ['gespiegeltes Bild', f => at(f, DOC, '<a:xfrm>', '<a:xfrm flipH="1">'), ['imageEdit:#flipped']],
  ['Bild auf dem Kopf', f => at(f, DOC, '<a:xfrm>', '<a:xfrm rot="10800000">'), ['imageEdit']],
  ['gekacheltes Bild', f => at(f, DOC, '<a:stretch><a:fillRect/></a:stretch>', '<a:tile tx="0" ty="0"/>'), ['imageLook:#tiled']],
  ['verschobenes Bild im Rahmen', f => at(f, DOC, '<a:fillRect/>', '<a:fillRect l="20000"/>'), ['imageEdit']],
  ['Bild mit Hintergrund', f => at(f, DOC, '</a:prstGeom>', '</a:prstGeom><a:solidFill><a:srgbClr val="FFFF00"/></a:solidFill>'), ['imageLook:#backing']],
  ['Hinweistext am Link eines Bildes', f => at(f, DOC, /(?<=<wp:docPr [^>]*)\/>/, '><a:hlinkClick r:id="" tooltip="Hier"/></wp:docPr>'), ['other:#tooltip']],
  ['ausgeblendetes Bild', f => at(f, DOC, '<wp:docPr ', '<wp:docPr hidden="1" '), ['other:#hiddenImage']],
  ['als dekorativ gekennzeichnetes Bild', f => at(f, DOC, /(?<=<wp:docPr [^>]*)\/>/, '><a:extLst><a:ext><adec:decorative val="1"/></a:ext></a:extLst></wp:docPr>'), ['imageLook:#decorative']],
  ['tiefer gestelltes Bild', f => at(f, DOC, '<w:r><w:drawing>', '<w:r><w:rPr><w:position w:val="-20"/></w:rPr><w:drawing>'), ['charLook:#charPosition']],
  ['Bild in ausgeblendetem Text', f => at(f, DOC, '<w:r><w:drawing>', '<w:r><w:rPr><w:vanish/></w:rPr><w:drawing>'), ['hidden']],
  ['unbekannte Angabe am Bild', f => at(f, DOC, '</a:prstGeom>', '</a:prstGeom><a:neu/>'), ['other:?neu']],
  ['unbekannte Angabe an der Bildfüllung', f => at(f, DOC, '<a:stretch>', '<a:neu/><a:stretch>'), ['other:?neu']],
  ['Bild mit Titel neben der Beschreibung', f => at(f, DOC, /<wp:docPr /, '<wp:docPr title="Werk" '), ['imageLook:#tableAlt']],
  // Seite und Einstellungen
  ['Seitenrahmen', sect('<w:pgBorders><w:top w:val="single"/></w:pgBorders>'), ['sectionLook:#pageBorders']],
  ['Zeilennummern', sect('<w:lnNumType w:countBy="1"/>'), ['sectionLook:#lineNumbers']],
  ['Seitenzahl beginnt bei 5', sect('<w:pgNumType w:start="5"/>'), ['sectionLook:#pageNumbers']],
  ['Bundsteg', f => at(f, DOC, 'w:gutter="0"', 'w:gutter="400"'), ['sectionLook:#gutter']],
  ['Seitenhintergrund', f => at(f, DOC, '<w:body>', '<w:background w:color="FFFFCC"/><w:body>'), ['sectionLook:#pageColor']],
  ['Dokumentschutz', set('<w:documentProtection w:edit="readOnly" w:enforcement="1"/>'), ['protection']],
  ['Schreibschutz empfohlen', set('<w:writeProtection w:recommended="1"/>'), ['protection:#readOnly']],
  ['Datenquelle des Serienbriefs', set('<w:mailMerge><w:mainDocumentType w:val="formLetters"/></w:mailMerge>'), ['mergeSource']],
  ['gegenüberliegende Seiten', set('<w:mirrorMargins/>'), ['sectionLook:#mirrorMargins']],
  ['Silbentrennung', set('<w:autoHyphenation/>'), ['charLook:#hyphenation']],
  ['Dokumentvariablen', set('<w:docVars><w:docVar w:name="a" w:val="b"/></w:docVars>'), ['other:#docVars']],
  ['unbekannte Einstellung', set('<w:neueEinstellung/>'), ['other:?neueEinstellung']],
  // Teile der Datei
  ['Titel in den Eigenschaften', f => { f['docProps/core.xml'] = '<cp:coreProperties><dc:title>Bericht</dc:title><dc:creator>Eva</dc:creator></cp:coreProperties>' }, ['properties:#title']],
  ['eigene Eigenschaft', f => { f['docProps/custom.xml'] = '<Properties><property name="Akte"><vt:lpwstr>7</vt:lpwstr></property></Properties>' }, ['properties:#custom']],
  ['Signatur', f => { f['_xmlsignatures/sig1.xml'] = '<Signature/>' }, ['signature']],
  ['eingebettete Schrift', f => { f['word/fonts/font1.odttf'] = 'x' }, ['other:#embeddedFonts']],
  ['unbekannter Teil', f => { f['word/neu.xml'] = '<x/>' }, ['other:?word/neu.xml']],
]
let IMG = ''
test('Jeder Verlust in einer Word-Datei ergibt genau seine Meldung', async t => {
  IMG = (await own())[DOC] as string
  for (const [name, change, expected] of cases) await t.test(name, async () => {
    const f = await own(); change(f)
    const notes = await notesOf(f)
    assert.deepEqual(notes.map(n => n.k + (n.names.length ? ':' + n.names.join() : '')), expected)
  })
})

/** Bild in der älteren Form anstelle des Bildes aus dmOffice, 100 mal 50 Pixel */
const vml = (shape = '', css = '', image = '', kids = '', wrap = (s: string) => s) => (f: Files) => { const id = /r:embed="([^"]*)"/.exec(f[DOC] as string)![1]; at(f, DOC, /<w:drawing>.*<\/w:drawing>/, `<w:pict><v:shapetype id="_x0000_t75" filled="f" stroked="f"><v:stroke joinstyle="miter"/></v:shapetype>${wrap(`<v:shape id="a" type="#_x0000_t75" style="width:75pt;height:37.5pt;${css}" ${shape}><v:imagedata r:id="${id}" o:title="a" ${image}/>${kids}</v:shape>`)}</w:pict>`) }
test('Bilder in der älteren Form: Beschreibung bleibt, Zuschnitt, Drehung, Farben und Anordnung werden gemeldet', async () => {
  const plain = await own(); vml('alt="Werkstor" o:gfxdata="x"', 'visibility:visible;mso-wrap-style:square')(plain)
  const { doc, notes } = await readDocx(await makeZip(Object.entries(plain))), alts: string[] = []
  doc.doc.descendants(n => { if (n.type.name === 'image') alts.push(n.attrs.alt) })
  assert.deepEqual([alts, notes], [['Werkstor'], []])
  const group = (css: string) => (s: string) => `<v:group style="width:75pt;height:37.5pt;${css}" alt="Gruppe">${s}</v:group>`
  for (const [change, expected] of [
    [vml('', '', 'cropleft="6554f"'), ['imageEdit']], [vml('', '', 'croptop=".1"'), ['imageEdit']], [vml('', '', 'cropleft="0" cropright="0f" gain="1" blacklevel="0"'), []], [vml('', 'rotation:90'), ['imageEdit']], [vml('', 'rotation:180'), ['imageEdit']], [vml('', 'rotation:5898240fd'), ['imageEdit']], [vml('', 'flip:x'), ['imageEdit:#flipped']],
    [vml('', '', 'grayscale="t"'), ['imageLook:#colors']], [vml('', '', 'gain="19661f" blacklevel="22938f"'), ['imageLook:#colors']], [vml('stroked="t" strokecolor="red"'), ['imageLook:#frame']], [vml('filled="t" fillcolor="yellow"'), ['imageLook:#backing']], [vml('', '', '', '<w10:bordertop type="single"/>'), ['imageLook:#frame']],
    [vml('', '', '', '<v:shadow on="t"/>'), ['imageLook:#effect']], [vml('', 'position:absolute;margin-left:20pt;z-index:1'), ['floating']], [vml('', '', '', '<w10:wrap type="square"/>'), ['floating']], [vml('', 'visibility:hidden'), ['other:#hiddenImage']], [vml('o:neu="1"'), ['other:?neu']], [vml('', 'neu:1'), ['other:?neu']],
    // In einer Gruppe entscheidet die Gruppe, ob das Bild frei steht
    [vml('', 'position:absolute;left:0;top:0', '', '', group('')), []], [vml('', 'position:absolute', '', '', group('position:absolute')), ['floating']],
  ] as [(f: Files) => void, string[]][]) { const f = await own(); change(f); assert.deepEqual(await said(f), expected, f[DOC] as string) }
})

test('Beiwerk ohne Wirkung meldet nichts', async () => {
  const quiet: ((f: Files) => void)[] = [
    text('<w:suppressAutoHyphens/><w:spacing w:before="0" w:after="160" w:line="302" w:lineRule="auto"/><w:ind w:left="0" w:right="0" w:firstLine="0"/><w:jc w:val="left"/><w:textAlignment w:val="auto"/>', '<w:noProof/><w:kern w:val="2"/><w:spacing w:val="0"/><w:lang w:val="de-AT"/>', '<w:proofErr w:type="spellStart"/><w:bookmarkStart w:id="1" w:name="_GoBack"/><w:bookmarkEnd w:id="1"/><w:r><w:lastRenderedPageBreak/></w:r>'),
    set('<w:zoom w:percent="100"/><w:proofState w:spelling="clean"/><w:documentProtection w:edit="readOnly" w:enforcement="0"/><w:rsids><w:rsid w:val="1"/></w:rsids>'), sect('<w:cols w:space="708"/><w:docGrid w:linePitch="360"/><w:pgNumType w:fmt="decimal"/>'),
    both(style('paragraph', 'Unbenutzt', '<w:rPr><w:u w:val="double"/></w:rPr>')), run('<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Cover Pages"/></w:docPartObj></w:sdtPr><w:sdtContent><w:r><w:t>x</w:t></w:r></w:sdtContent></w:sdt>'),
    f => { f['docProps/core.xml'] = '<cp:coreProperties><dc:title></dc:title><dc:creator>Eva</dc:creator></cp:coreProperties>'; f['docProps/app.xml'] = '<Properties/>'; f['word/theme/theme1.xml'] = '<a:theme/>'; f['word/webSettings.xml'] = '<w:webSettings/>'; f['customXml/item1.xml'] = '<b:Sources/>' },
  ]
  quiet.push(body('<w:p/><w:p><w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:pPr></w:p>'))
  // Was Word zu jedem Bild dazuschreibt
  quiet.push(f => { at(f, DOC, /<a:blip ([^>]*)\/>/, `${/<a:blip [^>]*(?=\/>)/.exec(f[DOC] as string)![0]} cstate="print"><a:extLst><a:ext uri="x"><a14:useLocalDpi val="0"/></a:ext></a:extLst></a:blip><a:srcRect/>`); at(f, DOC, '</a:prstGeom>', '</a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln>'); at(f, DOC, '<pic:spPr>', '<pic:spPr bwMode="auto">'); at(f, DOC, '<wp:docPr ', '<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr ') })
  for (const change of quiet) { const f = await own(); change(f); assert.deepEqual(await said(f), []) }
})

test('Beschädigte Angaben zum Dokument verhindern das Öffnen nicht und werden gemeldet', async () => {
  for (const xml of ['<cp:coreProperties><dc:title>Ber', '<!DOCTYPE x><x/>']) { const f = await own(); f['docProps/core.xml'] = xml; assert.deepEqual(await said(f), ['properties:#unreadable']) }
  // Auch ein zu großer Teil nimmt dem Text nichts weg
  const f = await own(); f['customXml/item1.xml'] = `<x>${'a'.repeat(50000)}</x>`
  const { doc, notes } = await readDocx(await makeZip(Object.entries(f)), { limits: { ...LIMITS, unpacked: 45000 } })
  assert.match(doc.doc.textContent, /^TitelKapitelText/); assert.deepEqual(notes.map(n => [n.k, n.names]), [['properties', ['#unreadable']]])
})

// [feature:dochead]
test('Kopf- und Fußzeile: Felder, Schrift, erste Seite und Abstand werden gemeldet', async () => {
  const f0 = () => own({ head: { l: 'Firma', c: '', r: '{page}' } }), HEAD = 'word/header1.xml'
  for (const [change, expected] of [
    [(f: Files) => at(f, HEAD, ' PAGE ', ' MERGEFIELD Name '), ['fields']], [(f: Files) => at(f, HEAD, ' PAGE ', ' FILENAME '), ['fields']], [(f: Files) => at(f, HEAD, ' PAGE ', ' PAGE \\* ROMAN '), ['sectionLook:#pageNumbers']],
    [(f: Files) => at(f, HEAD, /605E5C/g, 'FF0000'), ['bandLook']], [(f: Files) => at(f, HEAD, '<w:p>', '<w:p><w:bookmarkStart w:id="1" w:name="Marke"/>'), ['bookmarks']],
    [(f: Files) => at(f, HEAD, '</w:pPr>', '</w:pPr><w:del w:id="1"><w:r><w:delText>Alt</w:delText><w:delInstrText> PAGE </w:delInstrText></w:r></w:del>'), ['changes']],
    [(f: Files) => at(f, DOC, 'w:header="708"', 'w:header="300"'), ['sectionLook:#bandDistance']], [sect('<w:titlePg/>'), ['headers']], [set('<w:evenAndOddHeaders/>'), ['headers']],
  ] as [(f: Files) => void, string[]][]) { const f = await f0(); change(f); assert.deepEqual(await said(f), expected) }
  // Absatz und Zeichen der Zeile werden geprüft wie im Text; Ausgeblendetes darf nicht sichtbar werden
  const FIRMA = /<w:r><w:rPr>(?=(?:(?!<w:r>).)*Firma)/
  for (const [change, expected] of [
    [(f: Files) => at(f, HEAD, '</w:pPr>', '<w:shd w:val="clear" w:fill="0000FF"/><w:ind w:left="2000"/></w:pPr>'), ['paraLook:#paraShade', 'bandLook:#left']], [(f: Files) => at(f, HEAD, 'w:after="0"', 'w:after="400"'), ['bandLook:#after']],
    [(f: Files) => at(f, HEAD, FIRMA, '<w:r><w:rPr><w:spacing w:val="80"/>'), ['charLook:#charSpacing']], [(f: Files) => at(f, HEAD, '</w:pPr>', '<w:neu/></w:pPr>'), ['other:?neu']],
    [both(style('paragraph', 'Briefkopf', '<w:rPr><w:position w:val="6"/></w:rPr>'), f => at(f, HEAD, '<w:pPr>', '<w:pPr><w:pStyle w:val="X"/>')), ['styleNames:Briefkopf', 'charLook:#charPosition']],
  ] as [(f: Files) => void, string[]][]) { const f = await f0(); change(f); assert.deepEqual(await said(f), expected) }
  for (const change of [(f: Files) => at(f, HEAD, FIRMA, '<w:r><w:rPr><w:vanish/>'), both(style('character', 'Hyperlink', '<w:rPr><w:vanish/></w:rPr>'), (f: Files) => at(f, HEAD, FIRMA, '<w:r><w:rPr><w:rStyle w:val="X"/>'))]) {
    const f = await f0(); change(f)
    const { doc, notes } = await readDocx(await makeZip(Object.entries(f)))
    assert.deepEqual([doc.doc.attrs.head, notes.map(n => n.k)], [{ l: '', c: '', r: '{page}' }, ['hidden']])
  }
  const nr = await f0(); at(nr, HEAD, /(<w:fldSimple [^>]*><w:r><w:rPr>)/, /<w:fldSimple [^>]*><w:r><w:rPr>/.exec(nr[HEAD] as string)![0] + '<w:vanish/>')
  const hid = await readDocx(await makeZip(Object.entries(nr))); assert.deepEqual([hid.doc.doc.attrs.head, hid.notes.map(n => n.k)], [{ l: 'Firma', c: '', r: '' }, ['hidden']])
  // Mehrere Abschnitte: Im Dokument gilt überall die Zeile des letzten
  const page = /<w:pgSz.*(?=<\/w:sectPr>)/, REF = /<w:headerReference [^>]*>/, RELS = 'word/_rels/document.xml.rels'
  /** cover: Kopfzeile des ersten Abschnitts; last: hat der letzte eine eigene Angabe? */
  const two = async (cover: string | null, last = true) => {
    const f = await f0(), size = page.exec(f[DOC] as string)![0], ref = REF.exec(f[DOC] as string)![0]
    at(f, DOC, P, `<w:p><w:pPr><w:sectPr>${cover === null ? '' : ref.replace(/r:id="[^"]*"/, 'r:id="cover"')}${size}</w:sectPr></w:pPr><w:r><w:t>Deckblatt</w:t></w:r></w:p>${P}`)
    if (cover !== null) { f['word/header9.xml'] = cover.replace('*', f[HEAD] as string); at(f, RELS, '</Relationships>', `<Relationship Id="cover" Type="${R}/header" Target="header9.xml"/></Relationships>`) }
    if (!last) { const s = f[DOC] as string, i = s.lastIndexOf('<w:headerReference'); f[DOC] = s.slice(0, i) + s.slice(s.indexOf('>', i) + 1) }
    const r = await readDocx(await makeZip(Object.entries(f)))
    return [r.notes.map(n => n.k), r.doc.doc.attrs.head]
  }
  const firm = { l: 'Firma', c: '', r: '{page}' }
  assert.deepEqual(await two(null), [['headers'], firm]); assert.deepEqual(await two('<w:hdr><w:p/></w:hdr>'), [['headers'], firm]); assert.deepEqual(await two('<w:hdr><w:p><w:r><w:t>Entwurf</w:t></w:r></w:p></w:hdr>'), [['headers', 'bandLook'], firm])
  assert.deepEqual(await two('*'), [[], firm])
  // Ohne eigene Angabe gilt die des Abschnitts davor
  assert.deepEqual(await two('*', false), [[], firm])
  // Ohne Kopf- und Fußzeile ist ihr Abstand vom Rand ohne Bedeutung
  const none = await own(); at(none, DOC, 'w:header="708"', 'w:header="300"'); assert.deepEqual(await said(none), [])
})
// [/feature:dochead]
// [feature:docfootnote]
test('Fußnoten mit Format und Endnoten werden gemeldet', async () => {
  const f0 = async (kind: string, inner: string) => { const f = await own(); run(`<w:r><w:${kind}Reference w:id="2"/></w:r>`)(f); f[`word/${kind}s.xml`] = `<w:${kind}s><w:${kind} w:id="2"><w:p>${inner}</w:p></w:${kind}></w:${kind}s>`; at(f, 'word/_rels/document.xml.rels', '</Relationships>', `<Relationship Id="fn" Type="${R}/${kind}s" Target="${kind}s.xml"/></Relationships>`); return said(f) }
  assert.deepEqual(await f0('footnote', '<w:r><w:footnoteRef/></w:r><w:r><w:t>Quelle</w:t></w:r>'), [])
  assert.deepEqual(await f0('footnote', '<w:r><w:rPr><w:b/></w:rPr><w:t>Quelle</w:t></w:r>'), ['noteFormat'])
  assert.deepEqual(await f0('footnote', '<w:r><w:t>Quelle</w:t></w:r></w:p><w:p><w:r><w:t>noch eine</w:t></w:r>'), ['noteFormat'])
  assert.deepEqual(await f0('endnote', '<w:r><w:t>Quelle</w:t></w:r>'), ['endnotes'])
})
// [/feature:docfootnote]

test('Meldungen nennen in beiden Sprachen, was fehlt; Unbekanntes erscheint mit seinem Namen', async () => {
  const f = await own(); text('<w:spacing w:before="240"/><w:neueAngabe/>')(f)
  const [a, b] = await notesOf(f)
  assert.equal(noteText(a, 'de'), 'Absatz- und Zeilenabstände sind die von dmOffice.'); assert.deepEqual(noteNames(a, 'de'), ['Abstand davor']); assert.deepEqual(noteNames(a, 'en'), ['space before'])
  assert.deepEqual(noteNames(b, 'de'), ['unbekannte Angabe „neueAngabe“']); assert.deepEqual(noteNames(b, 'en'), ['unknown detail “neueAngabe”'])
  // Zu jedem Schlüssel gibt es einen Text
  for (const [, , e] of cases) for (const k of e.flatMap(x => x.split(':')[1]?.split(',') ?? []).filter(x => x[0] === '#')) assert.doesNotMatch(noteNames({ k: 'other', n: 1, names: [k] }, 'de')[0], /unbekannt/, k)
})

// [feature:odf]
// ---------------- OpenDocument ----------------
async function odt(attrs: J = {}): Promise<Files> {
  const doc = schema.nodeFromJSON({ type: 'doc', attrs, content: BASE }); doc.check()
  const out = await writeOdt({ doc, files: { bildbild: { name: 'a.png', mime: 'image/png', data: Buffer.from(png(100, 50)).toString('base64') } } }), z = openZip(out.data, { file: 1e8, unpacked: 1e8, entries: 999, cells: 0 }), files: Files = {}
  for (const n of z.names) { const d = (await z.read(n))!; files[n] = n.endsWith('.png') ? d : new TextDecoder().decode(d) }
  return files
}
const odtNotes = async (f: Files) => { const file = await makeZip(Object.entries(f)); return (await legacy(() => readOdt(file))).notes }
const odtSaid = async (f: Files) => (await odtNotes(f)).map(n => n.k + (n.names.length ? ':' + n.names.join() : ''))
const CON = 'content.xml', STY = 'styles.xml', TP = '<text:p text:style-name="Standard">Text</text:p>'
const auto = (xml: string) => (f: Files) => at(f, CON, '<office:automatic-styles>', '<office:automatic-styles>' + xml), named = (xml: string) => (f: Files) => at(f, STY, '</office:styles>', xml + '</office:styles>')
/** Absatz oder Zeichen mit eigenen Angaben */
const para = (props: string) => both(auto(`<style:style style:name="X" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties ${props}/></style:style>`), f => at(f, CON, TP, '<text:p text:style-name="X">Text</text:p>'))
const chars = (props: string) => both(auto(`<style:style style:name="X" style:family="text"><style:text-properties ${props}/></style:style>`), f => at(f, CON, TP, '<text:p text:style-name="Standard"><text:span text:style-name="X">Text</text:span></text:p>'))
const inP = (xml: string) => (f: Files) => at(f, CON, TP, TP.replace('Text', 'Text' + xml)), after = (xml: string) => (f: Files) => at(f, CON, TP, TP + xml)
const cellP = (props: string) => (f: Files) => at(f, CON, 'fo:padding="0.1cm"', 'fo:padding="0.1cm" ' + props), layout = (props: string) => (f: Files) => at(f, STY, '<style:page-layout-properties', '<style:page-layout-properties ' + props), pic = (props: string) => (f: Files) => at(f, CON, 'style:wrap="none"', 'style:wrap="none" ' + props)
const setting = (name: string, v: string) => (f: Files) => { f['settings.xml'] = `<office:document-settings><office:settings><config:config-item-set><config:config-item config:name="${name}">${v}</config:config-item></config:config-item-set></office:settings></office:document-settings>` }
const META = (xml: string) => (f: Files) => at(f, 'meta.xml', '</office:meta>', xml + '</office:meta>')

const odtCases: [string, (f: Files) => void, string[]][] = [
  ['Absatz mit Hintergrund', para('fo:background-color="#fff2cc"'), ['paraLook:#paraShade']],
  ['Absatz mit Rahmen', para('fo:border="0.5pt solid #000000"'), ['paraLook:#paraBorder']],
  ['Linie in anderer Farbe', f => at(f, STY, '#999999', '#ff0000'), ['paraLook:#rule']],
  ['Abstand davor', para('fo:margin-top="0.5cm"'), ['spacing:#before']],
  ['Abstand danach', para('fo:margin-bottom="1cm"'), ['spacing:#after']],
  ['Zeilenabstand', para('fo:line-height="200%"'), ['spacing:#line']],
  ['leerer Absatz in großer Schrift', both(auto('<style:style style:name="X" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-size="40pt"/></style:style>'), after('<text:p text:style-name="X"/>')), ['spacing:#emptySize']],
  ['Einzug neben den Stufen', para('fo:margin-left="0.5cm"'), ['indent:#left']],
  ['Einzug rechts', para('fo:margin-right="2cm"'), ['indent:#right']],
  ['Einzug der ersten Zeile', para('fo:text-indent="0.5cm"'), ['indent:#firstLine']],
  ['nicht vom nächsten Absatz trennen', para('fo:keep-with-next="always"'), ['breakRules:#keepNext']],
  ['Absatz zusammenhalten', para('fo:keep-together="always"'), ['breakRules:#keepLines']],
  ['Spaltenumbruch', para('fo:break-before="column"'), ['columnBreak']],
  ['unbekannte Angabe am Absatz', para('style:neue-angabe="1"'), ['other:?neue-angabe']],
  ['eigene Absatzvorlage', both(named('<style:style style:name="Vertrags_20_text" style:family="paragraph" style:parent-style-name="Standard"/>'), f => at(f, CON, TP, '<text:p text:style-name="Vertrags_20_text">Text</text:p>')), ['styleNames:Vertrags text']],
  ['Tabstopps', both(auto('<style:style style:name="X" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties><style:tab-stops><style:tab-stop style:position="5cm"/></style:tab-stops></style:paragraph-properties></style:style>'), f => at(f, CON, TP, '<text:p text:style-name="X">Text<text:tab/>x</text:p>')), ['tabs']],
  ['andere Grundschrift', f => at(f, STY, 'style:font-name="Arial" fo:font-size="11pt"', 'style:font-name="Times New Roman" fo:font-size="12pt"'), ['headings', 'baseFont:Times New Roman 12 pt']],
  ['Überschrift in anderer Größe', f => at(f, STY, 'fo:font-size="20pt"', 'fo:font-size="18pt"'), ['headings']],
  ['Zitat ohne Strich', f => at(f, STY, /fo:border-left="[^"]*"/, ''), ['quotes']],
  ['doppelte Unterstreichung', chars('style:text-underline-style="solid" style:text-underline-type="double"'), ['charLook:#underline']],
  ['Zeichenabstand', chars('fo:letter-spacing="0.1cm"'), ['charLook:#charSpacing']],
  ['Text in anderer Sprache', chars('fo:language="fr"'), ['charLook:#lang']],
  ['Textmarke', inP('<text:bookmark text:name="Betrag"/>'), ['bookmarks']],
  ['Seriendruckfeld', inP('<text:database-display text:column-name="Name">&lt;Name&gt;</text:database-display>'), ['fields']],
  ['nächster Datensatz', inP('<text:database-next/>'), ['fields']],
  ['Platzhalter', inP('<text:placeholder>&lt;Name&gt;</text:placeholder>'), ['fields']],
  ['Benutzerfeld', inP('<text:user-field-get text:name="a">1</text:user-field-get>'), ['fields']],
  ['Auswahlliste', inP('<text:drop-down>eins</text:drop-down>'), ['controls:#dropDown']],
  ['Stichwort für ein Verzeichnis', inP('<text:alphabetical-index-mark text:string-value="a"/>'), ['other:#indexMark']],
  ['unbekanntes Element', inP('<text:neues-element/>'), ['other:?neues-element']],
  ['Form', after('<draw:custom-shape/>'), ['objects']],
  ['Rahmen mit Tabelle', inP('<draw:frame><table:table><table:table-row><table:table-cell><text:p>Verloren</text:p></table:table-cell></table:table-row></table:table></draw:frame>'), ['objects:#frameTable']],
  ['Rahmen mit unbekanntem Inhalt', inP('<draw:frame><draw:neuer-inhalt/></draw:frame>'), ['other:?neuer-inhalt']],
  ['Bild mit unbekanntem Inhalt im Rahmen', f => at(f, CON, '<svg:desc>', '<draw:neu/><svg:desc>'), ['other:?neu']],
  ['Diagramm mit Ersatzbild', both(f => at(f, CON, '<draw:image ', '<draw:object xlink:href="./Object 1"/><draw:image '), f => { f['Object 1/content.xml'] = '<x/>' }), ['objects']],
  ['Bild mit anklickbaren Bereichen', f => at(f, CON, '<svg:desc>', '<draw:image-map/><svg:desc>'), ['imageLook:#link']],
  ['geschützter Bereich', after('<text:section text:protected="true" text:name="a"/>'), ['protection:#parts']],
  // [feature:docfootnote]
  ['Endnote', inP('<text:note text:note-class="endnote"><text:note-citation>i</text:note-citation><text:note-body><text:p text:style-name="Footnote">Quelle</text:p></text:note-body></text:note>'), ['endnotes']],
  ['Fußnote mit Format', inP('<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p text:style-name="Footnote">Quelle <text:span>fett</text:span></text:p></text:note-body></text:note>'), ['noteFormat']],
  // [/feature:docfootnote]
  ['eigenes Aufzählungszeichen', f => at(f, STY, 'text:bullet-char="•"', 'text:bullet-char="–"'), ['bullets']],
  ['Nummer mit Klammer', f => at(f, STY, 'style:num-suffix="."', 'style:num-suffix=")"'), ['numberFormat']],
  ['Beginn einer Liste über der Grenze', f => at(f, CON, /<text:list-item>(?=<text:p[^>]*>Nummer)/, '<text:list-item text:start-value="1000000000000">'), ['numberStart']],
  ['Beginn einer Liste über der Grenze in der Listenvorlage', f => at(f, STY, /<text:list-level-style-number text:level="1"/, '<text:list-level-style-number text:level="1" text:start-value="1000000000000"'), ['numberStart']],
  ['Liste mit eigenem Einzug', f => at(f, STY, 'fo:margin-left="0.9cm"', 'fo:margin-left="1.27cm"'), ['indent:#listIndent']],
  ['fortgesetzte Nummerierung', f => at(f, CON, '<text:list text:style-name="LN">', '<text:list text:style-name="LN" text:continue-numbering="true">'), ['numberStart']],
  ['Rahmenfarbe der Zellen', f => at(f, CON, '#bdbbb8', '#000000'), ['tableLook:#borderLook']],
  ['Tabelle ohne Rahmen', f => at(f, CON, 'fo:border="0.5pt solid #bdbbb8"', 'fo:border="none"'), ['borders']],
  ['Abstand zum Zellrand', f => at(f, CON, 'fo:padding="0.1cm"', 'fo:padding="0.4cm"'), ['tableLook:#cellPadding']],
  ['senkrechte Ausrichtung', cellP('style:vertical-align="middle"'), ['tableLook:#cellAlign']],
  ['Tabelle in der Mitte', f => at(f, CON, 'table:align="margins"', 'table:align="center"'), ['tableLook:#tableAlign']],
  ['Formel in der Tabelle', f => at(f, CON, '<table:table-cell ', '<table:table-cell table:formula="ooow:1+1" '), ['other:#formula']],
  ['verzerrtes Bild', f => at(f, CON, /svg:height="[^"]*"/, 'svg:height="9cm"'), ['imageEdit']],
  ['Bild mit Rahmen', pic('fo:border="1pt solid #000000"'), ['imageLook:#frame']],
  ['gespiegeltes Bild', pic('style:mirror="horizontal"'), ['imageEdit:#flipped']],
  ['zugeschnittenes Bild', pic('fo:clip="rect(1cm, 0cm, 0cm, 0cm)"'), ['imageEdit']],
  ['gedrehtes Bild', pic('style:rotation-angle="90"'), ['imageEdit']],
  ['Bild mit Hintergrund', pic('draw:fill="solid" draw:fill-color="#ffff00"'), ['imageLook:#backing']],
  ['Abstand um das Bild', pic('fo:margin-left="1cm"'), ['imageLook:#distance']],
  ['Bild unter der Grundlinie', f => at(f, CON, 'style:vertical-pos="top"', 'style:vertical-pos="bottom"'), ['imageLook:#inlinePlace']],
  ['unbekannte Angabe am Bild', pic('style:neue-angabe="1"'), ['other:?neue-angabe']],
  ['Bild mit Titel neben der Beschreibung', f => at(f, CON, '<svg:desc>', '<svg:title>Werk</svg:title><svg:desc>'), ['imageLook:#tableAlt']],
  ['Seitenrahmen', layout('fo:border="1pt solid #000000"'), ['sectionLook:#pageBorders']],
  ['Seitenhintergrund', layout('fo:background-color="#ffffcc"'), ['sectionLook:#pageColor']],
  ['zu großer Seitenrand', f => at(f, STY, 'fo:margin-top="2.5cm"', 'fo:margin-top="9cm"'), ['page']], // [feature:docpage]
  ['Zeilennummern', named('<text:linenumbering-configuration text:number-lines="true"/>'), ['sectionLook:#lineNumbers']],
  ['Dokumentschutz', setting('ProtectForm', 'true'), ['protection:#parts']],
  ['Datenquelle des Serienbriefs', setting('CurrentDatabaseDataSource', 'Adressen'), ['mergeSource']],
  ['Titel in den Eigenschaften', META('<dc:title>Bericht</dc:title>'), ['properties:#title']],
  ['Signatur', f => { f['META-INF/documentsignatures.xml'] = '<x/>' }, ['signature']],
  ['unbekannter Teil', f => { f['neu.xml'] = '<x/>' }, ['other:?neu.xml']],
]
test('Eigene OpenDocument-Dateien melden nichts', async () => {
  assert.deepEqual(await odtSaid(await odt()), [])
  // [feature:dochead]
  assert.deepEqual(await odtSaid(await odt({ head: { l: 'Firma', c: '', r: '{page} von {pages}' }, foot: { l: '', c: 'Fuß', r: '' } })), [])
  // [/feature:dochead]
})
test('Jeder Verlust in einer OpenDocument-Datei ergibt genau seine Meldung', async t => {
  for (const [name, change, expected] of odtCases) await t.test(name, async () => {
    const f = await odt(); change(f)
    const notes = await odtNotes(f)
    assert.deepEqual(notes.map(n => n.k + (n.names.length ? ':' + n.names.join() : '')), expected)
    for (const n of notes) for (const x of noteNames(n, 'en')) assert.doesNotMatch(x, n.names.some(k => k[0] === '?') ? /^$/ : /unknown/)
  })
})
test('OpenDocument: Ausgeblendeter Text wird nicht sichtbar, sondern fehlt mit Meldung', async () => {
  const NONE = '<style:text-properties text:display="none"/>', hid = auto(`<style:style style:name="X" style:family="paragraph" style:parent-style-name="Standard">${NONE}</style:style><style:style style:name="Y" style:family="text">${NONE}</style:style><style:style style:name="Z" style:family="text"><style:text-properties text:display="true"/></style:style>`)
  const back = async (...change: ((f: Files) => void)[]) => { const f = await odt({ head: { l: 'Firma', c: '', r: '{page}' } }); both(...change)(f); const r = await readOdt(await makeZip(Object.entries(f))); return { r, text: r.doc.doc.textContent, kinds: r.notes.map(n => n.k) } }
  const plain = await back()
  for (const xml of ['<text:p text:style-name="X">Geheim</text:p>', '<text:h text:style-name="X" text:outline-level="1">Geheim</text:h>', '<text:list text:style-name="LB"><text:list-item><text:p text:style-name="X">Geheim</text:p></text:list-item></text:list>', '<text:section text:name="a" text:display="none"><text:p text:style-name="Standard">Geheim</text:p></text:section>',
    '<text:section text:name="a" text:display="condition" text:condition="ooow:1" text:is-hidden="true"><text:p text:style-name="Standard">Geheim</text:p></text:section>', '<text:p text:style-name="Standard">Geheim<text:hidden-paragraph text:is-hidden="true"/></text:p>']) {
    const x = await back(hid, after(xml)); assert.deepEqual([x.text, x.kinds, x.r.doc.doc.childCount], [plain.text, ['hidden'], plain.r.doc.doc.childCount], xml)
  }
  // Auch Bild, Feld und Fußnote darin; eine Zeichenvorlage blendet einen Teil wieder ein
  const part = await back(hid, after('<text:p text:style-name="X">Ge<text:date>1.1.</text:date><draw:frame/><text:span text:style-name="Z">offen</text:span></text:p>')); assert.deepEqual([part.text.replace('offen', ''), part.text.includes('offen'), part.kinds], [plain.text, true, ['hidden']])
  assert.deepEqual((await back(hid, inP('<text:span text:style-name="Y">Geheim</text:span>'))).kinds, ['hidden'])
  // [feature:dochead]
  const cover = await back(f => at(f, STY, /(?<=style:name="Header"[^>]*>.*?<style:text-properties)/, ' text:display="none"')); assert.deepEqual([cover.r.doc.doc.attrs.head, cover.kinds], [null, ['hidden']])
  // [/feature:dochead]
})
test('OpenDocument: Beiwerk ohne Wirkung meldet nichts', async () => {
  for (const change of [
    para('style:writing-mode="page" fo:orphans="2" fo:background-color="transparent" text:number-lines="false"'), chars('style:letter-kerning="true" fo:language="de" fo:country="AT" style:font-size-asian="10pt" fo:hyphenate="false"'),
    inP('<text:bookmark-start text:name="__RefHeading___1"/><text:bookmark-end text:name="__RefHeading___1"/><text:soft-page-break/>'), after('<office:forms/><text:sequence-decls><text:sequence-decl text:name="Table"/></text:sequence-decls>'),
    pic('fo:clip="rect(0cm, 0cm, 0cm, 0cm)" draw:luminance="0%" draw:contrast="0%" draw:red="0%" draw:gamma="100%" draw:color-inversion="false" draw:image-opacity="100%" draw:color-mode="standard" style:run-through="foreground" fo:background-color="transparent" draw:fill="none" draw:fill-color="#729fcf" svg:stroke-color="#3465a4" style:mirror="none"'),
    both(f => at(f, CON, 'style:vertical-pos="top"', 'style:vertical-pos="from-top"'), f => { const h = /svg:height="([^"]*)"/.exec(f[CON] as string)![1]; at(f, CON, 'svg:height=', `svg:y="-${h}" svg:height=`) }), META('<meta:initial-creator>Eva</meta:initial-creator><dc:date>2026-01-01</dc:date>'), setting('ProtectForm', 'false'), named('<text:linenumbering-configuration text:number-lines="false"/><style:style style:name="Unbenutzt" style:family="paragraph"/>'), (f: Files) => { f['Configurations2/a.xml'] = '<x/>'; f['Thumbnails/thumbnail.png'] = 'x' },
  ]) { const f = await odt(); change(f); assert.deepEqual(await odtSaid(f), []) }
})
test('OpenDocument: Beschädigte Angaben zum Dokument verhindern das Öffnen nicht und werden gemeldet', async () => {
  for (const [part, xml] of [['meta.xml', '<office:document-meta><office:meta>'], ['meta.xml', '<!DOCTYPE x><x/>'], ['settings.xml', '<!DOCTYPE x><x/>']]) { const f = await odt(); f[part] = xml; assert.deepEqual(await odtSaid(f), ['properties:#unreadable'], part) }
})
// [feature:dochead]
test('OpenDocument: Kopfzeile mit Feld, eigener Schrift und Abstand; ein einzelner Text bleibt, wo er steht', async () => {
  const f0 = () => odt({ head: { l: 'Firma', c: '', r: '{page}' } })
  for (const [change, expected] of [
    [(f: Files) => at(f, STY, 'Firma', '<text:database-display>Firma</text:database-display>'), ['fields']], [(f: Files) => at(f, STY, 'fo:color="#605e5c"', 'fo:color="#ff0000"'), ['bandLook']], [(f: Files) => at(f, STY, 'Firma', 'Fir<text:line-break/>ma'), ['headers']],
    [(f: Files) => at(f, STY, 'fo:color="#605e5c"', 'fo:letter-spacing="0.1cm" fo:color="#605e5c"'), ['charLook:#charSpacing']], [(f: Files) => at(f, STY, /(?<=style:name="Header"[^>]*><style:paragraph-properties)/, ' fo:margin-left="2cm" style:neue-angabe="1"'), ['bandLook:#left', 'other:?neue-angabe']],
    [(f: Files) => at(f, STY, '</style:page-layout>', '<style:header-style><style:header-footer-properties fo:margin-bottom="0.5cm"/></style:header-style></style:page-layout>'), ['sectionLook:#bandDistance']],
  ] as [(f: Files) => void, string[]][]) { const f = await f0(); change(f); assert.deepEqual(await odtSaid(f), expected) }
  const f = await f0(); at(f, STY, /Firma.*?<\/text:p>/, 'Firma</text:p>')
  assert.deepEqual((await readOdt(await makeZip(Object.entries(f)))).doc.doc.attrs.head, { l: 'Firma', c: '', r: '' })
})
// [/feature:dochead]
// [/feature:odf]
