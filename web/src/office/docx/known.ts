// Was der Word-Import liest und was ohne Wirkung ist, je Bereich der Datei. Alles andere fehlt im Dokument und wird gemeldet:
// Eine Datei mit Meldung überschreibt das Fenster von dmOffice Drive nicht. Neu gelesene Angaben hier auf „ohne Meldung“ (null) setzen.
import { attr } from '../xlsx/xml.ts'
import type { NoteKind, Notes } from './notes.ts'
import { type El, find, INDENT, kid, kids, LIST, num, on, path, val } from './tree.ts'

/** Art der Meldung und, was genau fehlt (Schlüssel aus LABELS in notes.ts) */
export type Loss = [NoteKind, string?]
export type Rules<X> = Map<string, null | Loss | ((x: X) => Loss | null)>
/** Namen ohne Meldung, durch Leerzeichen getrennt; dann, was zu melden ist */
export const rules = <X>(quiet: string, told: Record<string, null | Loss | ((x: X) => Loss | null)> = {}): Rules<X> => new Map<string, null | Loss | ((x: X) => Loss | null)>([...quiet.split(/\s+/).filter(Boolean).map(n => [n, null] as [string, null]), ...Object.entries(told)])
export const tell = (notes: Notes, loss: Loss | null | undefined) => { if (loss) notes.add(loss[0], loss[1] && '#' + loss[1]) }
/** Ein Element prüfen; steht es nicht in der Liste, ist es unbekannt */
export function check(notes: Notes, list: Rules<El>, x: El) {
  const r = list.get(x.n)
  if (r === undefined) notes.add('other', '?' + x.n); else tell(notes, typeof r === 'function' ? r(x) : r)
}

const flag = (...loss: Loss) => (x: El): Loss | null => on(x) ? loss : null
/** Meldet jeden Wert außer den genannten */
const unless = (ok: RegExp, ...loss: Loss) => (x: El): Loss | null => ok.test(val(x) ?? '') ? null : loss
const amount = (...loss: Loss) => (x: El): Loss | null => num(val(x)) ? loss : null
export const line = (x: El | undefined) => !!x && !/^(none|nil)$/.test(val(x) ?? 'none')

// ---------------- Text ----------------
/** Inhaltssteuerelement: Bausteine wie das Verzeichnis (docPartObj) sind nur eine Klammer um gewöhnlichen Text */
const control = (x: El): Loss | null => {
  const pr = kid(x, 'sdtPr'), has = (...n: string[]) => n.some(y => kid(pr, y))
  return !pr?.k.length || has('docPartObj') ? null : ['controls', has('checkbox') ? 'checkBox' : has('dropDownList', 'comboBox') ? 'dropDown' : has('date') ? 'datePicker' : 'textControl']
}
/** Von Word selbst gesetzte Textmarken beginnen mit einem Unterstrich */
const bookmark = (x: El): Loss | null => /^_|^$/.test(attr(x.a, 'w:name') ?? '') ? null : ['bookmarks']
// Verschobener Text bleibt als Einfügung und Löschung; die Klammern darum und um XML-Auszeichnungen sind dann ohne Bedeutung
const RANGES = 'bookmarkEnd proofErr commentRangeStart commentRangeEnd moveFromRangeStart moveFromRangeEnd moveToRangeStart moveToRangeEnd customXmlInsRangeStart customXmlInsRangeEnd customXmlDelRangeStart customXmlDelRangeEnd customXmlMoveFromRangeStart customXmlMoveFromRangeEnd customXmlMoveToRangeStart customXmlMoveToRangeEnd'
const AROUND = { bookmarkStart: bookmark, permStart: ['protection', 'parts'] as Loss, sdt: control, customXml: ['controls', 'xmlTag'] as Loss, contentPart: ['objects'] as Loss }
/** Blöcke im Text, in Zellen und Textfeldern */
export const BLOCKS = rules<El>(`p tbl sectPr ins del moveTo moveFrom AlternateContent oMath oMathPara altChunk permEnd tcPr ${RANGES}`, AROUND)
/** Im Absatz. smartTag wertet Word selbst nicht mehr aus */
export const INLINE = rules<El>(`pPr r ins del moveTo moveFrom smartTag smartTagPr customXmlPr fldData AlternateContent oMath oMathPara permEnd ${RANGES}`, {
  ...AROUND, sdt: x => path(x, 'sdtPr', 'checkbox') ? null : control(x), hyperlink: x => attr(x.a, 'w:tooltip') ? ['other', 'tooltip'] : null,
  fldSimple: x => fieldLoss(attr(x.a, 'w:instr') ?? ''), bdo: ['charLook', 'rtl'], dir: ['charLook', 'rtl'], subDoc: ['other', 'subDoc'],
})
/** Im Textlauf */
export const RUN = rules<El>('rPr t delText tab noBreakHyphen softHyphen cr sym drawing pict footnoteReference endnoteReference commentReference AlternateContent instrText delInstrText lastRenderedPageBreak annotationRef footnoteRef endnoteRef separator continuationSeparator', {
  br: x => attr(x.a, 'w:type') === 'column' ? ['columnBreak'] : null, ptab: ['tabs'], object: x => kid(x, 'control') ? ['controls', 'formField'] : null, ruby: ['other', 'ruby'], contentPart: ['objects'], pgNum: ['fields'],
  fldChar: x => kid(x, 'ffData') ? ['controls', 'formField'] : null, ...Object.fromEntries(['day', 'month', 'year'].flatMap(n => [n + 'Short', n + 'Long']).map(n => [n, ['fields'] as Loss])),
})
/** Felder, deren Anweisung mehr sagt als ihr Text */
export const fieldLoss = (code: string): Loss | null => /^\s*(TC|XE|TA|RD)\b/i.test(code) ? ['other', 'indexMark'] : !/^\s*HYPERLINK\b/i.test(code) ? null : /\\o\s/i.test(code) ? ['other', 'tooltip'] : /^\s*HYPERLINK\s+[^\s\\].*\\l\s/i.test(code) ? ['internalLinks'] : null
/** Verzeichnis aus den Überschriften ab Ebene 1; andere Quellen, Ebenen und Trennzeichen kennt das Dokument nicht */
export const tocLoss = (code: string): Loss | null => {
  const range = /\\o\s+"?\s*(\d)\s*-\s*(\d)/i.exec(code)
  let deep = 4
  return [...code.replace(/"[^"]*"/g, '').matchAll(/\\([a-z])/gi)].some(m => !/[ohzuwx]/i.test(m[1])) || range && (range[1] !== '1' || +range[2] > deep) ? ['other', 'tocSwitch'] : null
}

// ---------------- Zeichen ----------------
/** lang prüft der Leser über das ganze Dokument */
export const CHARS = rules<El>('rStyle rFonts b bCs i iCs strike color szCs highlight vertAlign vanish caps smallCaps outline shadow emboss imprint cs lang noProof webHidden specVanish kern snapToGrid oMath rPrChange ins del moveFrom moveTo cntxtAlts', {
  sz: x => { const n = num(val(x)); return n && (n < 8 || n > 400) ? ['charLook', 'charSize'] : null },
  u: x => /^(single|none)?$/.test(val(x) ?? '') && (val(x) === 'none' || /^(auto)?$/.test(attr(x.a, 'w:color') ?? '')) ? null : ['charLook', 'underline'],
  dstrike: flag('charLook', 'doubleStrike'), rtl: flag('charLook', 'rtl'), em: unless(/^(none)?$/, 'charLook', 'emphasis'), spacing: amount('charLook', 'charSpacing'), position: amount('charLook', 'charPosition'),
  w: unless(/^(100%?)?$/, 'charLook', 'charScale'), effect: unless(/^(none)?$/, 'charLook', 'animation'), bdr: x => line(x) ? ['charLook', 'charBorder'] : null, shd: unless(/^(clear|nil)?$/, 'charLook', 'charShade'),
  fitText: ['charLook', 'charScale'], eastAsianLayout: ['charLook', 'asian'], ligatures: unless(/^(none|standard|standardContextual)?$/, 'charLook', 'openType'), numForm: unless(/^(default)?$/, 'charLook', 'openType'), numSpacing: unless(/^(default)?$/, 'charLook', 'openType'),
  stylisticSets: x => x.k.length ? ['charLook', 'openType'] : null, glow: ['effects'], reflection: ['effects'], textOutline: x => kid(x, 'noFill') ? null : ['effects'], textFill: x => kid(x, 'solidFill') ? null : ['effects'], scene3d: ['effects'], props3d: ['effects'],
})

// ---------------- Absätze ----------------
/** Einzüge, Abstände, Tabstopps, Rahmen und Trennregeln vergleicht der Leser selbst. Was nur ostasiatischen Text oder Zeilennummern betrifft, ist sonst ohne Wirkung. */
export const PARAS = rules<El>('pStyle keepNext keepLines pageBreakBefore numPr pBdr tabs spacing ind contextualSpacing outlineLvl rPr sectPr pPrChange suppressLineNumbers suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN adjustRightInd snapToGrid textboxTightWrap suppressOverlap divId cnfStyle', {
  framePr: ['paraLook', 'dropCap'], widowControl: x => on(x) ? null : ['breakRules', 'widows'],
  shd: x => /^(nil)?$/.test(val(x) ?? '') || /^clear$/.test(val(x)!) && /^(auto|ffffff)?$/i.test(attr(x.a, 'w:fill') ?? '') ? null : ['paraLook', 'paraShade'],
  bidi: flag('charLook', 'rtl'), jc: unless(/^(left|start|center|right|end|both)?$/, 'paraLook', 'justify'), textDirection: unless(/^(lrTb|tb)?$/, 'other', 'textDirection'), textAlignment: unless(/^(auto|baseline)?$/, 'paraLook', 'vertical'), mirrorIndents: flag('indent', 'mirrored'),
})
/** Gleich breite Schriften und übliche Namen derselben Schrift */
export const SAME: Record<string, string> = { helvetica: 'Arial', 'helvetica neue': 'Arial', 'liberation sans': 'Arial', arimo: 'Arial', carlito: 'Calibri', caladea: 'Cambria', 'liberation serif': 'Times New Roman', tinos: 'Times New Roman', times: 'Times New Roman', courier: 'Courier New', 'liberation mono': 'Courier New', cousine: 'Courier New', gelasio: 'Georgia' }
/** Formatvorlagen, die es auch in dmOffice gibt oder die nur das ohnehin gemeldete Aussehen einer Tabelle oder Zeile tragen */
export const OWN_STYLE = /^(normal|title|heading [1-9]|quote|list paragraph|list continue|toc [1-9]|hyperlink|followedhyperlink|header|footer|(footnote|endnote|annotation) (text|reference)|page number|body text|default paragraph font|normal table|table grid|dmoffice table)$/

/** Aussehen der Vorlagen von dmOffice (styles() in write.ts): Größe, Farbe, Abstand davor und danach, Zeilenabstand */
export const LOOK: Record<string, { size: number; color: string | null; before: number; after: number; line: number }> = {
  title: { size: 26, color: null, before: 0, after: 240, line: 264 }, h1: { size: 19, color: '#0b3a75', before: 200, after: 160, line: 264 }, h2: { size: 15, color: '#0b3a75', before: 160, after: 160, line: 264 },
  h3: { size: 12.5, color: null, before: 120, after: 160, line: 264 }, h4: { size: 11, color: '#484644', before: 80, after: 160, line: 264 }, text: { size: 11, color: null, before: 0, after: 160, line: 302 },
}
/** Einzelne Linie in diesen Maßen */
const drawn = (x: El | undefined, size: number, color: string) => val(x) === 'single' && num(attr(x!.a, 'w:sz')) === size && (attr(x!.a, 'w:color') ?? '').toUpperCase() === color
export const ownRule = (b: El | undefined) => drawn(kid(b, 'bottom'), 6, 'C8C6C4') && !b!.k.some(x => x.n !== 'bottom' && line(x))
export const ownQuote = (b: El | undefined) => drawn(kid(b, 'left'), 18, '9DC3EE') && !b!.k.some(x => x.n !== 'left' && line(x))

// ---------------- Nummern ----------------
const LEVEL = rules<El>('start numFmt pStyle lvlText pPr legacy', {
  lvlRestart: x => num(val(x)) === 0 ? ['numberStart'] : null, isLgl: flag('numberFormat'), lvlPicBulletId: ['bullets'], suff: unless(/^(tab)?$/, 'other', 'numberLook'), lvlJc: unless(/^(left|start)?$/, 'other', 'numberLook'),
  // Die Schrift gehört zum Aufzählungszeichen; fette, farbige oder größere Nummern gehen verloren
  rPr: x => x.k.some(y => !/^(rFonts|lang|noProof|bCs|iCs|szCs|cs|webHidden|vanish|kern)$/.test(y.n) && !(y.n === 'color' ? /^(auto|000000)?$/.test(val(y) ?? '') : y.n === 'u' ? !line(y) : /^(position|spacing)$/.test(y.n) ? !num(val(y)) : y.n === 'effect' || y.n === 'vertAlign' ? /^(none|baseline)?$/.test(val(y) ?? '') : on(y) === false)) ? ['other', 'numberLook'] : null,
})
export const levelLosses = (notes: Notes, lvl: El) => { for (const x of lvl.k) check(notes, LEVEL, x) }
/** Aufzählungszeichen, wie dmOffice sie je Ebene setzt; in Symbolschriften haben sie eigene Nummern */
export const sameBullet = (text: string, level: number) => [/^[•·\uf0b7]$/, /^[o◦○]$/, /^[▪■\uf0a7]$/][level % 3].test(text)

// ---------------- Tabellen ----------------
const SIDES = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
const ownLine = (x: El | undefined) => drawn(x, 6, 'BDBBB8')
export const ownBorders = (b: El | undefined) => SIDES.every(n => ownLine(kid(b, n) ?? kid(b, n === 'left' ? 'start' : n === 'right' ? 'end' : n)))
/** Abstände zum Zellrand wie in der Vorlage „dmOffice Table“ */
export const ownPadding = (m: El | undefined) => ([['top', 75], ['left', 120], ['bottom', 75], ['right', 120]] as const).every(([n, w]) => Math.abs((num(attr((kid(m, n) ?? kid(m, n === 'left' ? 'start' : n === 'right' ? 'end' : n))?.a ?? '', 'w:w')) ?? (n === 'left' || n === 'right' ? 108 : 0)) - w) <= 20)
const shade = (name: string) => (x: El): Loss | null => /^(nil)?$/.test(val(x) ?? '') || val(x) === 'clear' && /^(auto|ffffff)?$/i.test(attr(x.a, 'w:fill') ?? '') ? null : ['tableLook', name]
const TABLE = rules<El>('tblStyle tblOverlap tblStyleRowBandSize tblStyleColBandSize tblW tblInd tblBorders tblLayout tblCellMar tblLook tblPrChange', {
  tblpPr: ['tableLook', 'tableFloat'], bidiVisual: flag('charLook', 'rtl'), jc: unless(/^(left|start)?$/, 'tableLook', 'tableAlign'), tblCellSpacing: x => num(attr(x.a, 'w:w')) ? ['tableLook', 'cellSpacing'] : null, shd: shade('tableShade'),
  tblCaption: x => val(x) ? ['tableLook', 'tableAlt'] : null, tblDescription: x => val(x) ? ['tableLook', 'tableAlt'] : null,
})
const ROW = rules<El>('cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit tblHeader ins del trPrChange', {
  trHeight: amount('tableLook', 'rowHeight'), tblCellSpacing: x => num(attr(x.a, 'w:w')) ? ['tableLook', 'cellSpacing'] : null, jc: unless(/^(left|start)?$/, 'tableLook', 'tableAlign'), hidden: flag('tableLook', 'rowHidden'),
})
const CELL = rules<El>('cnfStyle tcW gridSpan vMerge headers hideMark tcPrChange', {
  hMerge: ['tableLook', 'cellMerge'], tcBorders: x => x.k.some(y => !ownLine(y)) ? ['tableLook', 'borderLook'] : null, shd: unless(/^(clear|nil)?$/, 'tableLook', 'cellShade'), noWrap: flag('tableLook', 'cellWrap'), tcMar: ['tableLook', 'cellPadding'],
  textDirection: unless(/^(lrTb|tb)?$/, 'other', 'textDirection'), tcFitText: flag('tableLook', 'cellWrap'), vAlign: unless(/^(top)?$/, 'tableLook', 'cellAlign'),
  // [feature:doctrack]
  cellIns: ['trackLost'], cellDel: ['trackLost'], cellMerge: ['trackLost'],
  // [feature:doctrack:else]
  // cellIns: ['changes'], cellDel: ['changes'], cellMerge: ['changes'],
  // [/feature:doctrack]
})
const TABLE_KIDS = rules<El>(`tblPr tblGrid tr ins del moveTo moveFrom permEnd AlternateContent ${RANGES}`, AROUND), ROW_KIDS = rules<El>(`trPr tc ins del moveTo moveFrom permEnd AlternateContent ${RANGES}`, { ...AROUND, tblPrEx: x => x.k.some(y => y.n !== 'tblPrExChange' && y.n !== 'tblLook') ? ['tableLook', 'rowOwn'] : null })
/** Gruppen für Zeilen und Zellen stehen auch in Inhaltssteuerelementen */
const inner = (e: El): El[] => e.k.flatMap(x => x.n === 'sdt' ? [{ ...x, k: x.k.filter(y => y.n !== 'sdtContent') }, ...inner(kid(x, 'sdtContent') ?? { ...x, k: [] })] : x.n === 'customXml' ? [x, ...inner(x).filter(y => y.n !== 'customXmlPr')] : [x])
/** props: Angaben der Tabelle samt Vorlage */
export function tableLosses(notes: Notes, e: El, props: El[]) {
  for (const x of props) check(notes, TABLE, x)
  for (const x of inner(e)) {
    check(notes, TABLE_KIDS, x)
    if (x.n !== 'tr') continue
    for (const y of kid(x, 'trPr')?.k ?? []) check(notes, ROW, y)
    for (const y of inner(x)) { check(notes, ROW_KIDS, y); if (y.n === 'tc') for (const z of kid(y, 'tcPr')?.k ?? []) check(notes, CELL, z) }
  }
}

// ---------------- Seite und Abschnitt ----------------
/** Papier, Ränder und Spalten meldet der Leser unter „page“. bands: Es gibt eine Kopf- oder Fußzeile */
export function sectionLosses(notes: Notes, s: El, bands: { head: boolean; foot: boolean }) {
  const far = (x: El, n: string) => Math.abs((num(attr(x.a, 'w:' + n)) ?? 708) - 708) > 20
  const list = rules<El>('headerReference footerReference footnotePr endnotePr pgSz paperSrc cols noEndnote rtlGutter printerSettings sectPrChange', {
    type: unless(/^(nextPage|continuous)?$/, 'sectionLook', 'oddPage'), pgBorders: x => x.k.some(line) ? ['sectionLook', 'pageBorders'] : null, lnNumType: x => num(attr(x.a, 'w:countBy')) ? ['sectionLook', 'lineNumbers'] : null, formProt: flag('protection', 'parts'), vAlign: unless(/^(top)?$/, 'sectionLook', 'pageAlign'),
    pgNumType: x => attr(x.a, 'w:start') !== undefined || !/^(decimal)?$/.test(attr(x.a, 'w:fmt') ?? '') || attr(x.a, 'w:chapStyle') !== undefined ? ['sectionLook', 'pageNumbers'] : null, titlePg: x => on(x) && (bands.head || bands.foot) ? ['headers'] : null,
    textDirection: unless(/^(lrTb|tb)?$/, 'other', 'textDirection'), bidi: flag('charLook', 'rtl'), docGrid: x => /^(default)?$/.test(attr(x.a, 'w:type') ?? '') ? null : ['sectionLook', 'docGrid'],
    pgMar: x => num(attr(x.a, 'w:gutter')) ? ['sectionLook', 'gutter'] : bands.head && far(x, 'header') || bands.foot && far(x, 'footer') ? ['sectionLook', 'bandDistance'] : (num(attr(x.a, 'w:top')) ?? 0) < 0 || (num(attr(x.a, 'w:bottom')) ?? 0) < 0 ? ['sectionLook', 'fixedMargin'] : null,
  })
  for (const x of s.k) check(notes, list, x)
  noteNumbers(notes, s)
}
/** Fußnoten zählen fortlaufend 1, 2, 3 und stehen unten auf der Seite */
function noteNumbers(notes: Notes, e: El) {
  for (const x of kids(kid(e, 'footnotePr'), 'numFmt').concat(kids(kid(e, 'footnotePr'), 'numStart'), kids(kid(e, 'footnotePr'), 'numRestart'), kids(kid(e, 'footnotePr'), 'pos'))) if (!/^(decimal|1|continuous|pageBottom)$/.test(val(x) ?? '')) { notes.add('noteFormat'); return }
}

// ---------------- Einstellungen des Dokuments ----------------
/** Ansicht, Prüfung, Verträglichkeit mit alten Versionen und Angaben für den Arbeitsplatz ändern das Dokument nicht */
const SETTINGS = rules<El>(`view zoom removePersonalInformation removeDateAndTime doNotDisplayPageBoundaries displayBackgroundShape printPostScriptOverText printFractionalCharacterWidth printFormsData embedTrueTypeFonts embedSystemFonts saveSubsetFonts saveFormsData alignBordersAndEdges
  bordersDoNotSurroundHeader bordersDoNotSurroundFooter gutterAtTop hideSpellingErrors hideGrammaticalErrors activeWritingStyle proofState formsDesign attachedTemplate linkStyles stylePaneFormatFilter stylePaneSortMethod documentType revisionView trackRevisions doNotTrackMoves doNotTrackFormatting autoFormatOverride
  styleLockTheme styleLockQFSet defaultTabStop autoHyphenation consecutiveHyphenLimit hyphenationZone doNotHyphenateCaps showEnvelope summaryLength clickAndTypeStyle defaultTableStyle bookFoldPrintingSheets drawingGridHorizontalSpacing drawingGridVerticalSpacing displayHorizontalDrawingGridEvery
  displayVerticalDrawingGridEvery doNotUseMarginsForDrawingGridOrigin drawingGridHorizontalOrigin drawingGridVerticalOrigin doNotShadeFormData noPunctuationKerning characterSpacingControl strictFirstAndLastChars noLineBreaksAfter noLineBreaksBefore savePreviewPicture doNotValidateAgainstSchema saveInvalidXml
  ignoreMixedContent alwaysShowPlaceholderText doNotDemarcateInvalidXml saveXmlDataOnly useXSLTWhenSaving saveThroughXslt showXMLTags alwaysMergeEmptyNamespace updateFields hdrShapeDefaults footnotePr endnotePr compat rsids mathPr attachedSchema themeFontLang clrSchemeMapping doNotIncludeSubdocsInStats
  doNotAutoCompressPictures forceUpgrade captions readModeInkLockDown smartTagType schemaLibrary shapeDefaults doNotEmbedSmartTags decimalSymbol listSeparator docId conflictMode discardImageEditingData defaultImageDpi chartTrackingRefBased`, {
  writeProtection: ['protection', 'readOnly'], documentProtection: x => /^(1|true|on)$/.test(attr(x.a, 'w:enforcement') ?? '') ? ['protection'] : null, mailMerge: ['mergeSource'], docVars: x => x.k.length ? ['other', 'docVars'] : null,
  mirrorMargins: flag('sectionLook', 'mirrorMargins'), bookFoldPrinting: flag('sectionLook', 'bookFold'), bookFoldRevPrinting: flag('sectionLook', 'bookFold'), printTwoOnOne: flag('sectionLook', 'bookFold'),
})
/** tabs: Tabulatoren im Text; hyphens: Text, der getrennt werden darf */
export function settingLosses(notes: Notes, e: El, has: { bands: boolean; tabs: boolean; hyphens: boolean }) {
  for (const x of e.k) if (x.n !== 'evenAndOddHeaders') check(notes, SETTINGS, x)
  noteNumbers(notes, e)
  if (has.bands && on(kid(e, 'evenAndOddHeaders'))) notes.add('headers')
  if (has.hyphens && on(kid(e, 'autoHyphenation'))) notes.add('charLook', '#hyphenation')
  if (has.tabs && Math.abs((num(val(kid(e, 'defaultTabStop'))) ?? 720) - 708) > 30) notes.add('tabs', '#defaultTab')
}

// ---------------- Teile der Datei ----------------
/** Teile, deren Inhalt oben geprüft wird, und Beiwerk. Diagramme, eingebettete Objekte und Steuerelemente meldet die Stelle im Text, an der sie stehen. */
const PARTS = /^(\[content_types\]\.xml|(.*\/)?_rels\/[^/]*\.rels|docprops\/.*|customxml\/.*|word\/(document\d*|styles|styleswitheffects|settings|websettings|fonttable|numbering|footnotes|endnotes|comments|commentsextended|commentsids|commentsextensible|people|documenttasks\/.*|header\d*|footer\d*|vbadata|attachedtoolbars|customizations|keymapcustomizations)\.(xml|bin)|word\/vbaproject(signature.*)?\.bin|word\/(theme|media|glossary|embeddings|charts|diagrams|drawings|activex|ink|printersettings|webextensions|afchunk[^/]*)(\/.*)?|word\/afchunk.*|.*\/)$/
const TOLD: [RegExp, Loss][] = [[/^_xmlsignatures\/.*\.xml$/, ['signature']], [/^_xmlsignatures\//, ['signature']], [/^word\/fonts\//, ['other', 'embeddedFonts']], [/^docmetadata\/labelinfo\.xml$/, ['properties', 'label']], [/^docmetadata\//, ['properties', 'label']]]
export function partLosses(notes: Notes, names: string[], main: string) {
  const seen = new Set<string>()
  for (const n of names) {
    const t = TOLD.find(([r]) => r.test(n))
    if (t) { if (!seen.has(t[1].join())) { seen.add(t[1].join()); tell(notes, t[1]) } }
    else if (n !== main.toLowerCase() && !PARTS.test(n)) notes.add('other', '?' + n)
  }
}
/** Titel, Thema und Ähnliches; Verfasser und Zeiten stehen nie im Dokument */
export function propertyLosses(notes: Notes, core: Map<string, string>, custom: boolean) {
  for (const n of ['title', 'subject', 'keywords', 'description', 'category', 'contentStatus']) if (core.get(n)?.trim()) notes.add('properties', '#' + n)
  if (custom) notes.add('properties', '#custom')
}

// ---------------- Bilder ----------------
/** Eigenschaften eines Tags ohne Vorsatz */
const pairs = (a: string): [string, string][] => [...a.matchAll(/(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].filter(m => !m[0].startsWith('xmlns')).map(m => [m[1], m[2] ?? m[3]])
function values(notes: Notes, list: Rules<string>, all: [string, string][]) {
  for (const [n, v] of all) { const r = list.get(n); if (r === undefined) notes.add('other', '?' + n); else tell(notes, typeof r === 'function' ? r(v) : r) }
}
const yes = (...loss: Loss) => (v: string): Loss | null => /^(t|true|1)$/i.test(v) ? loss : null
const EDGE: Loss = ['imageLook', 'frame'], EFFECT: Loss = ['imageLook', 'effect'], BACKING: Loss = ['imageLook', 'backing']
/** Größe, Drehung, Zuschnitt und Verzerrung prüft der Leser */
const HOLDER = rules<El>('extent effectExtent docPr cNvGraphicFramePr graphic simplePos positionH positionV wrapNone wrapSquare wrapTight wrapThrough wrapTopAndBottom sizeRelH sizeRelV')
const PIC = rules<El>('nvPicPr blipFill spPr extLst', { style: x => x.k.some(y => /^(ln|effect)Ref$/.test(y.n) && num(attr(y.a, 'idx'))) ? EDGE : null })
const NAMES = rules<string>('id name descr title', { hidden: yes('other', 'hiddenImage') })
const LINK = rules<string>('id action history highlightClick endSnd invalidUrl tgtFrame', { tooltip: v => v ? ['other', 'tooltip'] : null })
const moved = (x: El): Loss | null => ['l', 't', 'r', 'b'].some(n => Math.abs(num(attr(x.a, n)) ?? 0) > 500) ? ['imageEdit'] : null
const FILL = rules<El>('blip srcRect extLst', { tile: ['imageLook', 'tiled'], stretch: x => { const r = kid(x, 'fillRect'); return r ? moved(r) : null } })
/** In den Erweiterungen stehen Auflösung und Kennung, aber auch Vektorfassung und Bildbearbeitung; sie werden unten einzeln geprüft */
const BLIP = rules<El>('extLst', Object.fromEntries('alphaBiLevel alphaCeiling alphaFloor alphaInv alphaMod alphaModFix alphaRepl biLevel blur clrChange clrRepl duotone fillOverlay grayscl hsl lum tint'.split(' ').map(n => [n, ['imageLook', 'colors'] as Loss])))
const SHAPE = rules<El>('noFill extLst', {
  xfrm: x => ['flipH', 'flipV'].some(n => /^(1|true)$/.test(attr(x.a, n) ?? '')) ? ['imageEdit', 'flipped'] : null, prstGeom: x => /^(rect)?$/.test(attr(x.a, 'prst') ?? '') ? null : EDGE, custGeom: EDGE, ln: x => !kid(x, 'noFill') && x.k.length ? EDGE : null,
  solidFill: BACKING, gradFill: BACKING, pattFill: BACKING, blipFill: BACKING, grpFill: BACKING, effectLst: x => x.k.length ? EFFECT : null, effectDag: EFFECT, scene3d: EFFECT, sp3d: EFFECT,
})
/** holder: Rahmen des Bildes im Text; grouped: Er gehört zu einer Gruppe, das Bild hat eigene Angaben */
export function pictureLosses(notes: Notes, x: El, holder: El | undefined, grouped: boolean) {
  const doc = kid(holder, 'docPr'), own = path(x, 'nvPicPr', 'cNvPr'), fill = kid(x, 'blipFill'), blip = kid(fill, 'blip')
  for (const [list, e] of [[HOLDER, holder], [PIC, x], [FILL, fill], [BLIP, blip], [SHAPE, kid(x, 'spPr')]] as const) for (const y of e?.k ?? []) check(notes, list, y)
  // Außerhalb einer Gruppe wiederholt das Bild nur die Angaben seines Rahmens
  for (const e of grouped ? [doc, own] : [doc]) {
    if (!e) continue
    values(notes, NAMES, pairs(e.a))
    for (const y of e.k) if (y.n === 'hlinkClick') values(notes, LINK, pairs(y.a)); else if (y.n === 'hlinkHover') notes.add('other', '#tooltip'); else if (y.n !== 'extLst') notes.add('other', '?' + y.n)
    if (find(e, 'decorative').some(y => /^(1|true)$/.test(attr(y.a, 'val') ?? ''))) notes.add('imageLook', '#decorative')
  }
  if (kid(own, 'hlinkClick') && !kid(doc, 'hlinkClick')) notes.add('imageLook', '#link')
  if (blip && find(blip, 'svgBlip').length) notes.add('imageLook', '#vector')
  if (blip && find(blip, 'imgEffect').length) notes.add('imageLook', '#effect')
}

/** Anteile und Winkel der älteren Bildform: „6554f“ sind 65536stel */
const share = (v: string) => (parseFloat(v) || 0) / (/\df$/.test(v) ? 65536 : 1)
const beside = (rest: number, ...loss: Loss) => (v: string): Loss | null => Math.abs(share(v) - rest) > .005 ? loss : null
const VML_IMAGE = rules<string>('id href althref pict relid title oleid detectmouseclick src', {
  cropleft: beside(0, 'imageEdit'), croptop: beside(0, 'imageEdit'), cropright: beside(0, 'imageEdit'), cropbottom: beside(0, 'imageEdit'),
  gain: beside(1, 'imageLook', 'colors'), blacklevel: beside(0, 'imageLook', 'colors'), gamma: beside(1, 'imageLook', 'colors'), grayscale: yes('imageLook', 'colors'), bilevel: yes('imageLook', 'colors'), chromakey: ['imageLook', 'colors'], embosscolor: ['imageLook', 'colors'], recolortarget: ['imageLook', 'colors'],
})
/** Rahmen und Füllung zählen nur eingeschaltet, ihre Farbe und Stärke stehen auch sonst da */
const VML_SHAPE = rules<string>('id spid spt type style alt class coordsize coordorigin path adj gfxdata allowincell allowoverlap preferrelative ole oleicon bullet button insetpen connectortype master wrapcoords fillcolor strokecolor strokeweight bordertopcolor borderleftcolor borderbottomcolor borderrightcolor target', {
  stroked: yes('imageLook', 'frame'), filled: yes('imageLook', 'backing'), href: ['imageLook', 'link'], title: v => v ? ['other', 'tooltip'] : null, hr: ['paraLook', 'rule'],
})
const VML_STYLE = rules<string>('position width height margin margin-left margin-top margin-right margin-bottom left top right bottom z-index text-align text-indent direction v-text-anchor', {
  rotation: v => { const w = Math.abs(share(v.replace(/fd$/, 'f')) % 360); return w > 1 && w < 359 ? ['imageEdit'] : null }, flip: v => /[xy]/i.test(v) ? ['imageEdit', 'flipped'] : null, visibility: v => /^hidden$/i.test(v) ? ['other', 'hiddenImage'] : null,
})
const VML_KIDS = rules<El>('imagedata path formulas handles lock anchorlock stroke fill textbox wrap', { bordertop: EDGE, borderleft: EDGE, borderbottom: EDGE, borderright: EDGE, shadow: x => /^(t|true|1)$/i.test(attr(x.a, 'on') ?? '') ? ['imageLook', 'effect'] : null, extrusion: x => /^(t|true|1)$/i.test(attr(x.a, 'on') ?? '') ? ['imageLook', 'effect'] : null, signatureline: ['signature'] })
const styleOf = (x: El): [string, string][] => (attr(x.a, 'style') ?? '').split(';').map(s => s.split(':')).filter(s => s.length > 1).map(s => [s[0].trim().toLowerCase(), s.slice(1).join(':').trim()])
/** Bild in der älteren Form. outer: Form oder Gruppe, die im Text steht; nur sie bestimmt, ob das Bild frei angeordnet ist */
export function oldPictureLosses(notes: Notes, outer: El, shape: El, image: El) {
  const own = pairs(shape.a)
  values(notes, VML_IMAGE, pairs(image.a)); values(notes, VML_SHAPE, own); values(notes, VML_STYLE, styleOf(shape).filter(([n]) => !n.startsWith('mso-')))
  for (const x of shape.k) check(notes, VML_KIDS, x)
  if (styleOf(outer).some(([n, v]) => n === 'position' && /^absolute$/i.test(v)) || /^(square|tight|through|topAndBottom)$/.test(attr(kid(outer, 'wrap')?.a ?? '', 'type') ?? '')) notes.add('floating')
}

// ---------------- Kopf- und Fußzeile ----------------
// Gelöschter Text steht in der Klammer del, die schon gemeldet wird
const BAND = rules<El>(`hdr ftr pPr rPr p r t delText delInstrText tab ptab fldChar instrText fldSimple smartTag sdtContent sdtPr sdtEndPr noBreakHyphen softHyphen lastRenderedPageBreak tbl drawing pict AlternateContent permEnd ${RANGES}`, {
  ...AROUND, hyperlink: ['bandLook', 'link'], ins: ['changes'], del: ['changes'], moveTo: ['changes'], moveFrom: ['changes'], br: ['headers'], cr: ['headers'], sym: ['symbols'], object: ['objects'], oMath: ['math'], oMathPara: ['math'], pgNum: ['fields'], ruby: ['other', 'ruby'],
})
/** Prüft der Leser, weil dafür die Vorlagen nötig sind. run: Sieht der Text dieses Laufs so aus wie in einer Zeile von dmOffice? para: Einzüge und Abstände eines Absatzes mit Text */
export interface BandLook { run(p: El, r: El): boolean; para(p: El): Space }
export function bandLosses(notes: Notes, h: El, of: BandLook) {
  let code = '', open = false, look = false
  const field = (c: string) => {
    if (!/^\s*(PAGE|NUMPAGES|HYPERLINK)\b/i.test(c)) notes.add('fields')
    else if ([...c.matchAll(/\\\*\s*(\w+)/g)].some(m => !/^(mergeformat|charformat|arabic)$/i.test(m[1])) || /\\#/.test(c)) notes.add('sectionLook', '#pageNumbers')
  }
  const walk = (e: El, p: El | undefined) => {
    for (const x of e.k) {
      check(notes, BAND, x)
      if (x.n === 'fldChar') { const t = attr(x.a, 'w:fldCharType'); if (t === 'begin') { code = ''; open = true } else if (open) { open = false; field(code) } }
      else if (x.n === 'instrText') code += x.t
      else if (x.n === 'fldSimple') field(attr(x.a, 'w:instr') ?? '')
      if (x.n === 'p' && find(x, 't').some(t => t.t.trim())) {
        const s = of.para(x), off = (a: number, b: number, by: number) => Math.abs(a - b) > by
        for (const [n, bad] of [['left', off(s.left, 0, 30)], ['right', off(s.right, 0, 30)], ['firstLine', off(s.first, 0, 30)], ['before', off(s.before, 0, 10)], ['after', off(s.after, 0, 10)], ['line', s.line === null || off(s.line, 302, 5)]] as const) if (bad) notes.add('bandLook', '#' + n)
      }
      if (x.n === 'r' && p && x.k.some(y => y.n === 't' && y.t.trim())) {
        for (const y of kid(x, 'rPr')?.k ?? []) check(notes, CHARS, y)
        if (!of.run(p, x) && !look) { look = true; notes.add('bandLook') }
      }
      if (!/^(pPr|rPr|sdtPr|drawing|pict|tbl|AlternateContent)$/.test(x.n)) walk(x, x.n === 'p' ? x : p)
    }
  }
  walk(h, undefined)
}

// ---------------- Einzüge und Abstände ----------------
/** Was die Datei für einen Absatz angibt, in Twips; first: erste Zeile gegen den Einzug links, line: null ist kein Vielfaches der Zeilenhöhe. ctx: Formatvorlage, wenn zwischen gleichen Absätzen kein Abstand stehen soll. */
export interface Space { left: number; first: number; right: number; before: number; after: number; line: number | null; ctx?: string; /** Schriftgröße der Absatzmarke, wenn der Absatz leer ist: Sie bestimmt seine Höhe; mf: ihre Schrift, wenn es nicht Arial ist */ mark?: number; mf?: string; ma?: string; /** fett, kursiv, Textfarbe der Absatzmarke */ mb?: boolean; mi?: boolean; mc?: string; bullet?: string; num?: string; multi?: boolean }
export interface Block { type: string; attrs?: Record<string, unknown>; content?: Block[]; src?: Space; /** Einzug einer Tabelle */ at?: number }
/** Vergleicht die Datei mit dem, was dmOffice beim Speichern schreibt (blocks und listBlock in write.ts) */
export function layoutLosses(notes: Notes, list: Block[]) {
  interface Seen { s: Space; before: number[]; after: number[]; line: number }
  interface Where { left: number; depth: number; quote: boolean; cell: boolean }
  let flow: Seen[] = []
  const off = (a: number, b: number, by: number) => Math.abs(a - b) > by
  const flush = () => {
    flow.forEach((x, i) => {
      const { s } = x, near = (y: Seen | undefined) => !!s.ctx && y?.s.ctx === s.ctx
      const same = (v: number, ok: number[]) => ok.some(o => !off(v, o, 10))
      // Entfällt ein Abstand zwischen gleichen Absätzen, zählt er in der Datei als 0
      if (!same(near(flow[i - 1]) ? 0 : s.before, x.before)) notes.add('spacing', near(flow[i - 1]) ? '#sameStyle' : '#before')
      if (!same(near(flow[i + 1]) ? 0 : s.after, x.after)) notes.add('spacing', near(flow[i + 1]) ? '#sameStyle' : '#after')
      if (s.line === null || off(s.line, x.line, 5)) notes.add('spacing', '#line')
    })
    flow = []
  }
  const heads: number[] = []
  const walk = (blocks: Block[], c: Where, item = false) => blocks.forEach((n, i) => {
    const text = n.type === 'paragraph' || n.type === 'title' || n.type === 'heading'
    if (text) {
      const s = n.src, look = LOOK[n.type === 'title' ? 'title' : n.type === 'heading' ? 'h' + Math.min(4, Number(n.attrs?.level)) : 'text'], listed = c.depth > 0
      if (!s) return
      const first = item && i === 0, left = c.left + ((n.attrs?.indent as number) ?? 0) * INDENT, numbered = n.type === 'heading' && s.num !== undefined
      // Ein leerer Absatz direkt hinter einer Tabelle hat in Word keine andere Aufgabe, als dort zu stehen
      const blank = !n.content?.length && (blocks[i - 1]?.type === 'table' || c.cell && blocks.length === 1)
      if (first ? off(s.left, left, 30) || off(s.first, -LIST, 30) : numbered ? off(s.left + s.first, left, 30) : off(s.left, left, 30)) notes.add('indent', listed ? '#listIndent' : '#left')
      if (!first && !numbered && off(s.first, 0, 30)) notes.add('indent', '#firstLine')
      if (off(s.right, 0, 30)) notes.add('indent', '#right')
      if (first && s.bullet !== undefined && !sameBullet(s.bullet, c.depth - 1)) notes.add('bullets')
      if (s.mark !== undefined && off(s.mark, look.size, .05)) notes.add('spacing', '#emptySize')
      const plain = c.cell ? 0 : look.after, after = n.type !== 'paragraph' ? [look.after] : c.quote ? [plain] : listed ? n.content?.every(x => x.type === 'image') ? [60, plain] : [60] : [plain]
      if (!blank) flow.push({ s, before: [look.before], after, line: look.line })
    } else if (n.type === 'quote') walk(n.content ?? [], { ...c, quote: true })
    else if (n.type.endsWith('_list')) for (const x of n.content ?? []) walk(x.content ?? [], { ...c, left: c.left + LIST, depth: c.depth + 1 }, true)
    else if (n.type === 'table') {
      if (n.at !== undefined && off(n.at, c.left, 120)) notes.add('tableLook', '#tableIndent')
      flush()
      for (const row of n.content ?? []) for (const x of row.content ?? []) { walk(x.content ?? [], { left: 0, depth: 0, quote: false, cell: true }); flush() }
    }
  })
  walk(list, { left: 0, depth: 0, quote: false, cell: false }); flush()
  // Überschriften: Entweder tragen alle eine Nummer oder keine, und es wird durchgezählt
  const all: Block[] = [], gather = (n: Block) => { if (n.type === 'heading') all.push(n); else n.content?.forEach(gather) }
  list.forEach(gather)
  if (!all.some(n => n.src?.multi)) return
  for (const n of all) {
    const l = n.attrs?.level as number
    heads.length = Math.min(heads.length, l)
    for (let i = 0; i < l - 1; i++) heads[i] ??= 1
    heads[l - 1] = (heads[l - 1] ?? 0) + 1
    if (!n.src?.multi) notes.add('numberAll')
    else if (n.src.num!.match(/\d+/g)?.join('.') !== heads.join('.')) notes.add('numberStart')
  }
}
