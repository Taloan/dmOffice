// Meldungen von Word-Import und -Export: was anders ist als in der Ausgangsdatei, und warum sich eine Datei nicht öffnen lässt.
import type { Lang } from '../formula.ts'
import { type Limits, LIMITS as ZIP_LIMITS } from '../xlsx/notes.ts'

const NOTES = {
  // Inhalt
  changes: { de: 'Nachverfolgte Änderungen: Übernommen ist die Endfassung mit allen Änderungen.', en: 'Tracked changes: the final version with all changes was imported.' },
  trackOut: { de: 'Nachverfolgte Änderungen: Gespeichert ist die Endfassung mit allen Änderungen.', en: 'Tracked changes: the final version with all changes was saved.' }, // [feature:doctrack]
  trackLost: { de: 'Nachverfolgte Änderungen am Format und an Tabellen sind als Endfassung übernommen.', en: 'Tracked changes to formatting and tables were imported as the final version.' }, // [feature:doctrack]
  hidden: { de: 'Ausgeblendeter Text fehlt.', en: 'Hidden text is missing.' },
  headers: { de: 'Kopf- und Fußzeilen sind auf eine Zeile mit Text und Seitenzahlen beschränkt und in allen Abschnitten gleich; Bilder, weitere Zeilen und abweichende Zeilen der ersten oder geraden Seiten fehlen.', en: 'Headers and footers are limited to one line of text and page numbers and are the same in all sections; images, further lines and different headers on the first or even pages are missing.' },
  footnotes: { de: 'Fußnoten und Endnoten fehlen.', en: 'Footnotes and endnotes are missing.' },
  comments: { de: 'Kommentare fehlen.', en: 'Comments are missing.' },
  textBoxes: { de: 'Der Text aus Textfeldern steht jetzt als Absatz im Dokument.', en: 'The text from text boxes is now a paragraph in the document.' },
  fields: { de: 'Felder wie Datum, Seitenzahl oder Querverweis sind fester Text mit dem zuletzt gespeicherten Inhalt.', en: 'Fields such as dates, page numbers or cross-references are fixed text with the last saved content.' },
  mergeSource: { de: 'Die Verbindung zur Datenquelle des Serienbriefs fehlt.', en: 'The connection to the mail merge data source is missing.' },
  controls: { de: 'Formularfelder, Auswahllisten und andere Inhaltssteuerelemente sind einfacher Text.', en: 'Form fields, drop-down lists and other content controls are plain text.' },
  bookmarks: { de: 'Textmarken fehlen.', en: 'Bookmarks are missing.' },
  endnotes: { de: 'Endnoten sind als Fußnoten übernommen.', en: 'Endnotes were imported as footnotes.' },
  noteFormat: { de: 'Fußnoten sind einfacher Text ohne eigene Schrift, Absätze, Links und Nummerierung.', en: 'Footnotes are plain text without their own font, paragraphs, links and numbering.' },
  protection: { de: 'Der Schutz des Dokuments oder einzelner Bereiche fehlt.', en: 'The protection of the document or parts of it is missing.' },
  signature: { de: 'Die digitale Signatur fehlt.', en: 'The digital signature is missing.' },
  properties: { de: 'Angaben zum Dokument fehlen.', en: 'Document properties are missing.' },
  toc: { de: 'Das Inhaltsverzeichnis ist fester Text.', en: 'The table of contents is fixed text.' },
  math: { de: 'Formeln sind als einfacher Text übernommen.', en: 'Equations were imported as plain text.' },
  symbols: { de: 'Sonderzeichen aus Symbolschriften fehlen oder sind ersetzt.', en: 'Special characters from symbol fonts are missing or were replaced.' },
  // [feature:docchart]
  figures: { de: 'Diagramme und SmartArt stehen in der Datei als Bild, ohne Verbindung zur Tabelle.', en: 'Charts and SmartArt appear in the file as an image, not linked to the table.' },
  figureMissing: { de: 'Diagramme und SmartArt fehlen, weil sie sich hier nicht in ein Bild umwandeln lassen.', en: 'Charts and SmartArt are missing because they cannot be converted to an image here.' },
  // [/feature:docchart]
  objects: { de: 'Diagramme, Formen und eingebettete Objekte fehlen.', en: 'Charts, shapes and embedded objects are missing.' },
  // Bilder
  imageFormat: { de: 'Bilder in Formaten, die sich hier nicht anzeigen lassen, fehlen.', en: 'Images in formats that cannot be displayed here are missing.' },
  imageLinks: { de: 'Bilder, die nur als Verweis in der Datei stehen, fehlen.', en: 'Images that the file only links to are missing.' },
  imagesOff: { de: 'Das Dokument ist ohne Bilder geöffnet.', en: 'The document was opened without images.' },
  floating: { de: 'Frei angeordnete Bilder stehen jetzt in der Textzeile.', en: 'Floating images are now in line with the text.' },
  imageEdit: { de: 'Zugeschnittene, gedrehte oder verzerrte Bilder erscheinen im Original.', en: 'Cropped, rotated or distorted images appear in their original form.' },
  imageLook: { de: 'Rahmen, Schatten, Farbkorrekturen und Übergröße von Bildern fehlen.', en: 'Borders, shadows, color corrections and oversize of images are missing.' },
  imageSmaller: { de: 'Große oder hier nicht anzeigbare Bilder sind verkleinert oder umgewandelt.', en: 'Images that are large or cannot be displayed here were scaled down or converted.' },
  // Nummern und Links
  numberText: { de: 'Nummern von Überschriften und mehrstufige Nummern wie 2.1 sind fester Text.', en: 'Heading numbers and multi-level numbers such as 2.1 are fixed text.' },
  numberFormat: { de: 'Nummerierungen mit Buchstaben, römischen Zahlen, Klammern oder eigenem Text erscheinen als 1., 2., 3.', en: 'Numbering with letters, Roman numerals, brackets or custom text appears as 1., 2., 3.' },
  numberStart: { de: 'Fortgesetzte Nummerierungen, eigene Startwerte und Punkte ohne Nummer zählen anders als in der Datei.', en: 'Continued numbering, custom start values and items without a number count differently from the file.' },
  numberAll: { de: 'Alle Überschriften sind nummeriert, auch die ohne Nummer in der Datei.', en: 'All headings are numbered, including those without a number in the file.' },
  bullets: { de: 'Eigene Aufzählungszeichen erscheinen als •, ◦ oder ▪.', en: 'Custom bullet characters appear as •, ◦ or ▪.' },
  internalLinks: { de: 'Links auf Stellen im Dokument sind als Text übernommen.', en: 'Links to places within the document were imported as text.' },
  links: { de: 'Links auf Dateien und Links mit nicht zugelassenen Adressen sind als Text übernommen.', en: 'Links to files and links with addresses that are not allowed were imported as text.' },
  // Aussehen
  headings: { de: 'Überschriften und Titel haben das Aussehen von dmOffice.', en: 'Headings and titles have the dmOffice look.' },
  quotes: { de: 'Zitate haben das Aussehen von dmOffice.', en: 'Quotes have the dmOffice look.' },
  baseFont: { de: 'Text ohne eigene Schrift steht in Arial 11 pt statt in der Grundschrift der Datei.', en: 'Text without its own font is in Arial 11 pt instead of the default font of the file.' },
  styleNames: { de: 'Eigene Formatvorlagen fehlen. Schrift, Größe und Farbe stehen direkt am Text.', en: 'Custom styles are missing. Font, size and color are applied directly to the text.' },
  spacing: { de: 'Absatz- und Zeilenabstände sind die von dmOffice.', en: 'Paragraph and line spacing are those of dmOffice.' },
  indent: { de: 'Einzüge sind auf die Stufen von dmOffice gerundet oder fehlen.', en: 'Indents were rounded to the steps used by dmOffice or are missing.' },
  breakRules: { de: 'Regeln für den Seitenumbruch fehlen.', en: 'Page break rules are missing.' },
  columnBreak: { de: 'Spaltenumbrüche sind Zeilenwechsel.', en: 'Column breaks are line breaks.' },
  paraLook: { de: 'Rahmen, Linien und Hintergrund von Absätzen fehlen oder haben das Aussehen von dmOffice.', en: 'Paragraph borders, lines and shading are missing or have the dmOffice look.' },
  charLook: { de: 'Besondere Zeichenformate fehlen.', en: 'Special character formatting is missing.' },
  fonts: { de: 'Schriftarten, die dmOffice nicht enthält, sind durch Arial ersetzt.', en: 'Fonts that dmOffice does not include were replaced with Arial.' },
  effects: { de: 'Kapitälchen, Großbuchstaben als Formatierung und Schriftumrisse sind einfacher Text.', en: 'Small caps, all caps formatting and text outlines are plain text.' },
  borders: { de: 'Tabellen ohne Rahmen haben jetzt einen Rahmen.', en: 'Tables without borders now have borders.' },
  tableLook: { de: 'Tabellen haben das Aussehen von dmOffice.', en: 'Tables have the dmOffice look.' },
  tabs: { de: 'Eigene Tabstopps fehlen.', en: 'Custom tab stops are missing.' },
  page: { de: 'Es gilt das Seitenformat des letzten Abschnitts. Abschnitte mit anderem Format, andere Papiergrößen als A4, A5 und Letter sowie mehrere Spalten sind nicht übernommen.', en: 'The page setup of the last section applies. Sections with a different setup, paper sizes other than A4, A5 and Letter, and multiple columns were not imported.' },
  bandLook: { de: 'Kopf- und Fußzeilen haben die Schrift und Abstände von dmOffice (10 pt, grau); Links, Einzüge und Linien darin fehlen.', en: 'Headers and footers have the dmOffice font and spacing (10 pt, gray); links, indents and lines in them are missing.' },
  sectionLook: { de: 'Weitere Angaben zu Seite und Abschnitt fehlen.', en: 'Other page and section settings are missing.' },
  other: { de: 'Diese Angaben der Datei fehlen im Dokument.', en: 'These details of the file are missing from the document.' },
  macros: { de: 'Makros fehlen.', en: 'Macros are missing.' },
  // Export
  imageMissing: { de: 'Bilder fehlen, die sich nicht umwandeln lassen.', en: 'Images that cannot be converted are missing.' },
  blocks: { de: 'Inhalte, die sich nicht umwandeln lassen, sind als Text gespeichert.', en: 'Content that cannot be converted was saved as text.' },
} satisfies Record<string, Record<Lang, string>>
export type NoteKind = keyof typeof NOTES
/** Was genau fehlt, zu Meldungen über mehrere Angaben. In Note.names steht der Schlüssel mit # davor; Namen mit ? davor sind Angaben, die dmOffice nicht kennt. */
const LABELS: Record<string, Record<Lang, string>> = {
  // Text
  link: { de: 'Links', en: 'links' }, tooltip: { de: 'Hinweistexte an Links', en: 'link tooltips' }, indexMark: { de: 'Markierungen für ein Stichwortverzeichnis', en: 'index entries' }, ruby: { de: 'Lesehilfen über dem Text', en: 'phonetic guides' },
  subDoc: { de: 'verknüpfte Dokumente', en: 'linked documents' }, section: { de: 'benannte Bereiche', en: 'named sections' }, condition: { de: 'Bedingungen zum Ausblenden', en: 'conditions for hiding' }, refMark: { de: 'Referenzmarken', en: 'reference marks' }, formula: { de: 'Formeln in Tabellen', en: 'formulas in tables' }, events: { de: 'verknüpfte Aktionen', en: 'linked actions' },
  sources: { de: 'Literaturquellen', en: 'bibliography sources' }, tocSwitch: { de: 'besondere Einstellungen von Verzeichnissen', en: 'special settings of tables of contents' }, commentFormat: { de: 'Formatierung in Kommentaren', en: 'formatting in comments' }, lang: { de: 'Sprache einzelner Textstellen', en: 'language of parts of the text' }, docVars: { de: 'Dokumentvariablen', en: 'document variables' },
  checkBox: { de: 'Kontrollkästchen im Text', en: 'check boxes in the text' }, dropDown: { de: 'Auswahllisten', en: 'drop-down lists' }, datePicker: { de: 'Datumsauswahl', en: 'date pickers' }, formField: { de: 'Formularfelder', en: 'form fields' }, textControl: { de: 'Textfelder zum Ausfüllen', en: 'text controls' }, xmlTag: { de: 'eigene XML-Auszeichnung', en: 'custom XML tags' },
  parts: { de: 'geschützte Bereiche', en: 'protected parts' }, readOnly: { de: 'Schreibschutz', en: 'write protection' }, label: { de: 'Vertraulichkeitsbezeichnung', en: 'sensitivity label' }, embeddedFonts: { de: 'eingebettete Schriften', en: 'embedded fonts' },
  title: { de: 'Titel', en: 'title' }, subject: { de: 'Thema', en: 'subject' }, keywords: { de: 'Stichwörter', en: 'keywords' }, description: { de: 'Beschreibung', en: 'description' }, category: { de: 'Kategorie', en: 'category' }, contentStatus: { de: 'Status', en: 'status' }, unreadable: { de: 'nicht lesbare Angaben', en: 'unreadable details' }, custom: { de: 'eigene Felder', en: 'custom fields' },
  // Zeichen
  underline: { de: 'Art und Farbe der Unterstreichung', en: 'underline style and color' }, overline: { de: 'Überstreichung', en: 'overline' }, doubleStrike: { de: 'Art und Farbe der Durchstreichung', en: 'strikethrough style and color' }, charSpacing: { de: 'Zeichenabstand', en: 'character spacing' }, charScale: { de: 'Zeichenbreite', en: 'character scale' }, charPosition: { de: 'höher oder tiefer gestellte Zeichen', en: 'raised or lowered characters' },
  charBorder: { de: 'Rahmen um Zeichen', en: 'character borders' }, charShade: { de: 'Muster hinter Zeichen', en: 'patterns behind characters' }, emphasis: { de: 'Betonungszeichen', en: 'emphasis marks' }, animation: { de: 'Texteffekte mit Bewegung', en: 'animated text effects' }, openType: { de: 'Ziffern- und Buchstabenformen der Schrift', en: 'number and letter forms of the font' }, charSize: { de: 'Schriftgrößen unter 4 oder über 200 pt', en: 'font sizes below 4 or above 200 pt' }, rotated: { de: 'gedrehter Text', en: 'rotated text' }, asian: { de: 'ostasiatische Anordnung', en: 'East Asian layout' }, rtl: { de: 'Schreibrichtung von rechts nach links', en: 'right-to-left text' }, hyphenation: { de: 'Silbentrennung', en: 'hyphenation' }, dropCap: { de: 'Initialen und Positionsrahmen', en: 'drop caps and text frames' },
  // Absätze
  before: { de: 'Abstand davor', en: 'space before' }, after: { de: 'Abstand danach', en: 'space after' }, line: { de: 'Zeilenabstand', en: 'line spacing' }, emptySize: { de: 'Höhe leerer Absätze', en: 'height of empty paragraphs' }, sameStyle: { de: 'kein Abstand zwischen gleichen Absätzen', en: 'no space between similar paragraphs' },
  left: { de: 'Einzug links', en: 'left indent' }, right: { de: 'Einzug rechts', en: 'right indent' }, firstLine: { de: 'erste Zeile', en: 'first line' }, listIndent: { de: 'Listen', en: 'lists' }, mirrored: { de: 'gespiegelte Einzüge', en: 'mirrored indents' },
  keepNext: { de: 'nicht vom nächsten Absatz trennen', en: 'keep with next' }, keepLines: { de: 'Absatz zusammenhalten', en: 'keep lines together' }, widows: { de: 'Absatzkontrolle', en: 'widow and orphan control' },
  paraBorder: { de: 'Rahmen', en: 'borders' }, paraShade: { de: 'Hintergrund', en: 'shading' }, rule: { de: 'Farbe und Art waagerechter Linien', en: 'color and style of horizontal lines' }, justify: { de: 'besondere Arten des Blocksatzes', en: 'special kinds of justification' }, vertical: { de: 'senkrechte Ausrichtung', en: 'vertical alignment' }, styleUi: { de: 'Rang, Gruppe, Sichtbarkeit und Verknüpfung von Formatvorlagen', en: 'priority, group, visibility and links of styles' }, numberLook: { de: 'Schriftformat, Abstand und Ausrichtung von Listennummern', en: 'format, spacing and alignment of list numbers' }, defaultTab: { de: 'Abstand der Standardtabstopps', en: 'default tab stop distance' }, textDirection: { de: 'Textrichtung', en: 'text direction' },
  // Tabellen
  borderLook: { de: 'Art und Farbe der Rahmen', en: 'border style and color' }, headLook: { de: 'Aussehen der Kopfzeile und ersten Spalte', en: 'look of the header row and first column' }, bandLook: { de: 'Streifen und Ergebniszeile', en: 'banding and total row' }, styleText: { de: 'Schrift aus der Tabellenvorlage', en: 'font from the table style' }, cellPadding: { de: 'Abstand zum Zellrand', en: 'cell margins' }, cellSpacing: { de: 'Abstand zwischen Zellen', en: 'cell spacing' }, cellAlign: { de: 'senkrechte Ausrichtung in Zellen', en: 'vertical alignment in cells' }, cellShade: { de: 'Muster in Zellen', en: 'patterns in cells' }, cellWrap: { de: 'Zeilenumbruch in Zellen', en: 'text wrapping in cells' }, cellMerge: { de: 'Zellverbund älterer Dateien', en: 'merged cells of older files' },
  rowHeight: { de: 'Zeilenhöhe', en: 'row height' }, rowHidden: { de: 'ausgeblendete Zeilen', en: 'hidden rows' }, rowOwn: { de: 'abweichendes Aussehen einzelner Zeilen', en: 'different look of single rows' }, tableAlign: { de: 'Ausrichtung der Tabelle', en: 'table alignment' }, tableIndent: { de: 'Einzug der Tabelle', en: 'table indent' }, tableWidth: { de: 'Breite über den Textbereich hinaus', en: 'width beyond the text area' }, tableFloat: { de: 'vom Text umflossene Tabellen', en: 'tables with text wrapping' }, tableShade: { de: 'Hintergrund der Tabelle', en: 'table shading' }, tableSpace: { de: 'Abstand vor und nach der Tabelle', en: 'space before and after the table' }, tableAlt: { de: 'Titel und Beschreibung', en: 'title and description' },
  // Seite
  oddPage: { de: 'Abschnitte ab gerader oder ungerader Seite', en: 'sections starting on an even or odd page' }, bandDistance: { de: 'Abstand von Kopf- und Fußzeile', en: 'header and footer distance' }, gutter: { de: 'Bundsteg', en: 'gutter' }, mirrorMargins: { de: 'gegenüberliegende Seiten', en: 'facing pages' }, bookFold: { de: 'Broschürendruck', en: 'booklet printing' }, pageBorders: { de: 'Seitenrahmen', en: 'page borders' }, pageColor: { de: 'Seitenhintergrund', en: 'page background' }, pageNumbers: { de: 'Beginn und Format der Seitenzahlen', en: 'start and format of page numbers' }, pageAlign: { de: 'senkrechte Ausrichtung der Seite', en: 'vertical page alignment' }, lineNumbers: { de: 'Zeilennummern', en: 'line numbers' }, docGrid: { de: 'Zeilenraster', en: 'line grid' }, fixedMargin: { de: 'feste Ränder oben und unten', en: 'fixed top and bottom margins' },
  // Bilder
  frameTable: { de: 'Tabellen in Rahmen', en: 'tables in frames' }, frame: { de: 'Rahmen und Form', en: 'borders and shape' }, tiled: { de: 'gekachelte Bilder', en: 'tiled images' }, decorative: { de: 'Kennzeichnung als dekorativ', en: 'marked as decorative' }, distance: { de: 'Abstand um Bilder', en: 'space around images' }, inlinePlace: { de: 'Höhe des Bildes in der Zeile', en: 'vertical position in the line' }, backing: { de: 'Hintergrund hinter Bildern', en: 'background behind images' }, hiddenImage: { de: 'ausgeblendete Bilder (hier sichtbar)', en: 'hidden images (visible here)' }, effect: { de: 'Schatten und Effekte', en: 'shadows and effects' }, colors: { de: 'Farbkorrekturen', en: 'color corrections' }, tooWide: { de: 'zu breite Bilder', en: 'images that are too wide' }, vector: { de: 'Vektorgrafik (hier als Bild)', en: 'vector graphics (an image here)' }, flipped: { de: 'gespiegelte Bilder', en: 'flipped images' },
}
/** n: wie oft; names: wovon die ersten zwölf verschiedenen (Schriftarten, Dateinamen, Schlüssel aus LABELS), sonst leer */
// [feature:pdfconvert]
/** text: fertiger Text statt der Tabelle oben */
export interface Note { k: NoteKind; n: number; names: string[]; text?: string }
const plainText = (n: Note, lang: Lang): string => n.text ?? NOTES[n.k][lang]
// [feature:pdfconvert:else]
// export interface Note { k: NoteKind; n: number; names: string[] }
// const plainText = (n: Note, lang: Lang): string => NOTES[n.k][lang]
// [/feature:pdfconvert]
export const noteText = plainText

/** Namen zur Meldung in der Sprache der Oberfläche */
export const noteNames = (n: Note, lang: Lang): string[] => n.names.map(x => !/^[#?]/.test(x) ? x : x[0] === '#' && LABELS[x.slice(1)]?.[lang] || (lang === 'de' ? `unbekannte Angabe „${x.slice(1)}“` : `unknown detail “${x.slice(1)}”`))


export class Notes {
  private readonly map = new Map<NoteKind, Note>()
  add(k: NoteKind, name?: string) {
    let x = this.map.get(k)
    if (!x) this.map.set(k, x = { k, n: 0, names: [] })
    x.n++
    if (name && x.names.length < 12 && !x.names.includes(name)) x.names.push(name)
  }
  // [feature:doctoc]
  /** Stand merken und später wiederherstellen (Absätze eines Verzeichnisses melden nichts) */
  snapshot() { return new Map([...this.map].map(([k, v]) => [k, { ...v, names: [...v.names] }])) }
  restore(s: Map<NoteKind, Note>) { this.map.clear(); for (const [k, v] of s) this.map.set(k, v) }
  // [/feature:doctoc]
  /** in der Reihenfolge oben: Inhalt zuerst */
  list(): Note[] { return (Object.keys(NOTES) as NoteKind[]).flatMap(k => this.map.get(k) ?? []) }
}

const ERRORS = {
  // [feature:officepw]
  password: { de: 'Die Datei ist mit einem Verfahren geschützt, das dmOffice nicht öffnen kann.', en: 'The file is protected with a method that dmOffice cannot open.' },
  // [feature:officepw:else]
  // password: { de: 'Die Datei ist mit einem Passwort geschützt. Sie lässt sich hier öffnen, wenn sie in Word ohne Passwort gespeichert ist.', en: 'The file is password-protected. It can be opened here after it has been saved in Word without a password.' },
  // [/feature:officepw]
  oldFormat: { de: 'Das Dateiformat wird nicht unterstützt. Öffnen lassen sich .docx und .docm. Word und LibreOffice können ältere Dateien als .docx speichern.', en: 'The file format is not supported. Supported files are .docx and .docm. Word and LibreOffice can save older files as .docx.' },
  tooBig: { de: 'Die Datei ist zu groß für den Dokumenteditor. Möglich sind Word-Dateien bis 50 MB.', en: 'The file is too large for the document editor. The maximum is a Word file of 50 MB.' },
  images: { de: 'Das Dokument ist mit seinen Bildern zu groß: {size} MB, möglich sind {max} MB. Mit weniger oder kleineren Bildern lässt es sich öffnen.', en: 'The document is too large with its images: {size} MB, the maximum is {max} MB. It can be opened with fewer or smaller images.' },
  text: { de: 'Das Dokument ist zu groß: {size} MB, möglich sind {max} MB.', en: 'The document is too large: {size} MB, the maximum is {max} MB.' },
  broken: { de: 'Die Datei ist beschädigt oder unvollständig und lässt sich nicht lesen.', en: 'The file is damaged or incomplete and cannot be read.' },
} satisfies Record<string, Record<Lang, string>>
export type DocxErrorCode = keyof typeof ERRORS
/** size, max: Bytes, nur bei „images“ und „text“ */
export class DocxError extends Error {
  readonly code: DocxErrorCode; readonly size: number; readonly max: number
  constructor(code: DocxErrorCode, size = 0, max = 0) { super(code); this.code = code; this.size = size; this.max = max }
}
export function docxErrorText(e: unknown, lang: Lang): string {
  const x = e instanceof DocxError ? e : new DocxError('broken')
  // Aufgerundet: 20,1 MB dürfen nicht als „20 MB, möglich sind 20 MB“ erscheinen
  return ERRORS[x.code][lang].replace('{size}', String(Math.ceil(x.size / 1048576))).replace('{max}', String(Math.floor(x.max / 1048576)))
}

export interface DocxLimits extends Omit<Limits, 'cells'> { /** XML-Elemente im Text */ elements: number; /** Verschachtelung */ depth: number; /** fertige .dmdoc in Byte */ doc: number }
export const LIMITS: DocxLimits = { file: ZIP_LIMITS.file, unpacked: ZIP_LIMITS.unpacked, entries: ZIP_LIMITS.entries, elements: 3_000_000, depth: 200, doc: 20 * 1024 * 1024 }
