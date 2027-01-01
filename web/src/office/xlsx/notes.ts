// Meldungen von Import und Export: was anders ist als in der Ausgangsdatei, und warum sich eine Datei nicht öffnen lässt.
import { functionName, type Lang } from '../formula.ts'
import type { Why } from './formulas.ts'

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
// [feature:odf]
export const canImport = (name: string) => /\.(xlsx|xlsm|xltx|xltm|csv|tsv|ods|ots)$/i.test(name)
// [feature:odf:else]
// export const canImport = (name: string) => /\.(xlsx|xlsm|xltx|xltm|csv|tsv)$/i.test(name)
// [/feature:odf]

const NOTES = {
  // Werte und Formeln
  formula: { de: 'Formeln, die dmOffice noch nicht berechnen kann: Übernommen ist das zuletzt gespeicherte Ergebnis als fester Wert. Die Formel bleibt an der Zelle sichtbar.', en: 'Formulas that dmOffice cannot calculate yet: the last saved result was imported as a fixed value. The formula remains visible at the cell.' },
  differs: { de: 'Formeln, die in dmOffice ein anderes Ergebnis liefern: Übernommen ist das zuletzt gespeicherte Ergebnis als fester Wert. Die Formel bleibt an der Zelle sichtbar.', en: 'Formulas that give a different result in dmOffice: the last saved result was imported as a fixed value. The formula remains visible at the cell.' },
  formulaText: { de: 'Formeln ohne gespeichertes Ergebnis, die dmOffice noch nicht berechnen kann: Übernommen ist die Formel als Text.', en: 'Formulas without a saved result that dmOffice cannot calculate yet: the formula was imported as text.' },
  external: { de: 'Verweise auf andere Dateien: Übernommen ist der zuletzt gespeicherte Wert. Die Formel bleibt an der Zelle sichtbar.', en: 'References to other files: the last saved value was imported. The formula remains visible at the cell.' },
  outside: { de: 'Zellen außerhalb der größten Tabelle (100.000 Zeilen, 702 Spalten) fehlen.', en: 'Cells outside the largest table (100,000 rows, 702 columns) are missing.' },
  // Zellen
  merged: { de: 'Einige verbundene Zellen sind wieder einzelne Zellen. Der Inhalt steht in der ersten.', en: 'Some merged cells are separate cells again. The content is in the first one.' },
  numberFormat: { de: 'Besondere Zahlenformate sind vereinfacht. Die Werte sind unverändert.', en: 'Special number formats were simplified. The values are unchanged.' },
  // [feature:xlsxkeep]
  cellLook: { de: 'Besondere Rahmen, Füllungen und Ausrichtungen sind vereinfacht.', en: 'Special borders, fills and alignments were simplified.' },
  // [/feature:xlsxkeep]
  // [feature:cellformat]
  diagonals: { de: 'Beide Diagonalen einer Zelle haben jetzt dieselbe Linienart, weil Excel nur eine vorsieht.', en: 'Both diagonals of a cell now have the same line style because Excel supports only one.' },
  // [/feature:cellformat]
  time: { de: 'Uhrzeiten erscheinen als Zahl, bei Datum mit Uhrzeit nur das Datum. Die Werte sind unverändert.', en: 'Times appear as numbers, and dates with a time show only the date. The values are unchanged.' },
  rich: { de: 'Unterschiedliche Formatierungen innerhalb einer Zelle sind vereinheitlicht.', en: 'Different formatting within a cell was unified.' },
  condition: { de: 'Bedingte Formatierungen, die dmOffice nicht lesen kann, fehlen.', en: 'Conditional formatting that dmOffice cannot read is missing.' },
  validation: { de: 'Eingaberegeln fehlen, weil dmOffice ihre Formel noch nicht berechnen kann. Die Werte sind übernommen.', en: 'Input rules are missing because dmOffice cannot calculate their formula yet. The values were imported.' },
  validationGone: { de: 'Auswahllisten fehlen, deren Quelle es in der Datei nicht mehr gibt. Die Werte sind übernommen.', en: 'Drop-down lists are missing because their source no longer exists in the file. The values were imported.' },
  validationFixed: { de: 'Auswahllisten, deren Länge eine Formel bestimmt, haben jetzt einen festen Bereich.', en: 'Drop-down lists whose length was set by a formula now have a fixed range.' },
  links: { de: 'Links sind als Text übernommen.', en: 'Links were imported as text.' },
  emptyFormat: { de: 'Die Formatierung leerer Zellen ist nur teilweise übernommen.', en: 'The formatting of empty cells was only partly imported.' },
  // Blatt
  commentStyle: { de: 'Formatierungen innerhalb von Notizen sind vereinheitlicht.', en: 'Formatting within notes was unified.' },
  images: { de: 'Bilder in Formaten, die dmOffice nicht lesen kann, fehlen. Übernommen werden unter anderem PNG, JPEG, GIF und WebP.', en: 'Images in formats that dmOffice cannot read are missing. Formats such as PNG, JPEG, GIF and WebP are imported.' },
  imagesLinked: { de: 'Verknüpfte Bilder fehlen. Übernommen werden Bilder, die in der Datei selbst gespeichert sind.', en: 'Linked images are missing. Images saved in the file itself are imported.' },
  imagesSmaller: { de: 'Bilder sind verkleinert, damit die Tabelle höchstens 20 MB groß wird.', en: 'Images were scaled down so that the table stays within 20 MB.' },
  imagesBig: { de: 'Bilder fehlen, weil die Tabelle mit ihnen größer als 20 MB wäre.', en: 'Images are missing because the table would exceed 20 MB with them.' },
  imagesTurned: { de: 'Gedrehte oder gespiegelte Bilder erscheinen in ihrer ursprünglichen Ausrichtung.', en: 'Rotated or mirrored images appear in their original orientation.' },
  charts: { de: 'Diagramme fehlen.', en: 'Charts are missing.' },
  // [feature:xlsxkeep]
  chartLook: { de: 'Diagramme sind vereinfacht. Eigene Farben, Achsen und Linien fehlen.', en: 'Charts were simplified. Custom colors, axes and lines are missing.' },
  // [/feature:xlsxkeep]
  objects: { de: 'Formen, Steuerelemente und eingebettete Objekte fehlen.', en: 'Shapes, controls and embedded objects are missing.' },
  pivot: { de: 'Pivot-Tabellen sind als feste Werte übernommen.', en: 'Pivot tables were imported as fixed values.' },
  filter: { de: 'Ein Filter ist ohne seine Auswahl übernommen. Alle Zeilen sind sichtbar.', en: 'A filter was imported without its selection. All rows are visible.' },
  filterRule: { de: 'Filterregeln sind als Auswahl einzelner Werte übernommen.', en: 'Filter rules were imported as a selection of individual values.' },
  filters: { de: 'Je Blatt ist ein Filter übernommen, weitere fehlen.', en: 'One filter per sheet was imported. Other filters are missing.' },
  ranges: { de: 'Tabellenbereiche sind ohne ihr Farbschema übernommen.', en: 'Table ranges were imported without their color scheme.' },
  frozen: { de: 'Die Fixierung fehlt, weil sie mehr als 100 Zeilen oder Spalten umfasst.', en: 'Frozen panes are missing because they cover more than 100 rows or columns.' },
  protection: { de: 'Der Blattschutz ist nicht übernommen. Alle Zellen lassen sich bearbeiten.', en: 'Sheet protection was not imported. All cells can be edited.' },
  bookProtection: { de: 'Der Mappenschutz ist nicht übernommen. Blätter lassen sich hinzufügen, umbenennen und löschen.', en: 'Workbook protection was not imported. Sheets can be added, renamed and deleted.' },
  macros: { de: 'Makros fehlen.', en: 'Macros are missing.' },
  print: { de: 'Druckeinstellungen fehlen. Dazu gehören Seiteneinrichtung, Kopf- und Fußzeilen, Seitenumbrüche und Druckbereiche.', en: 'Print settings are missing: page setup, headers and footers, page breaks and print areas.' },
  outline: { de: 'Gliederungen fehlen. Die Zeilen und Spalten sind übernommen.', en: 'Outlines are missing. The rows and columns were imported.' },
  // [feature:xlsxkeep]
  names: { de: 'Einige definierte Namen fehlen, weil dmOffice sie nicht lesen kann.', en: 'Some defined names are missing because dmOffice cannot read them.' },
  imagesLook: { de: 'Rahmen, Schatten und andere Effekte von Bildern fehlen.', en: 'Borders, shadows and other picture effects are missing.' },
  imageLinks: { de: 'Links und Makros an Bildern fehlen.', en: 'Links and macros on images are missing.' },
  cellData: { de: 'Bilder in Zellen und verknüpfte Datentypen (Aktien, Orte) erscheinen als Text.', en: 'Images in cells and linked data types (stocks, places) appear as text.' },
  phonetic: { de: 'Die Lautschrift über Texten fehlt.', en: 'Phonetic guides above text are missing.' },
  extras: { de: 'Hintergrundbilder, Bilder in Kopf- und Fußzeilen, Szenarien, eigene Ansichten und Bereiche mit eigenem Schutz fehlen.', en: 'Background images, images in headers and footers, scenarios, custom views and ranges with their own protection are missing.' },
  // [/feature:xlsxkeep]
  sparklines: { de: 'Sparklines fehlen.', en: 'Sparklines are missing.' },
  connections: { de: 'Datenverbindungen und Abfragen fehlen. Übernommen sind die zuletzt geladenen Werte.', en: 'Data connections and queries are missing. The last loaded values were imported.' },
  // Export
  sheetName: { de: 'Namen von Tabellenblättern sind angepasst, weil Excel sie nicht zulässt.', en: 'Sheet names were adjusted because Excel does not allow them.' },
  // [feature:tableformat]
  exportTable: { de: 'Tabellen mit verbundenen Zellen oder einem übergelaufenen Ergebnis sind als gewöhnliche Bereiche gespeichert. Das Aussehen steht in den Zellen.', en: 'Tables with merged cells or a spilled result were saved as ordinary ranges. Their look is stored in the cells.' },
  // [/feature:tableformat]
  exportFormula: { de: 'Unvollständige oder fehlerhafte Formeln sind als Text gespeichert.', en: 'Incomplete or invalid formulas were saved as text.' },
  exportImage: { de: 'Einige Bilder fehlen, weil sie sich nicht in ein Format umwandeln lassen, das Excel lesen kann.', en: 'Some images are missing because they cannot be converted to a format that Excel can read.' },
  exportCheck: { de: 'Eingaberegeln fehlen, weil Excel ihre Formel nicht lesen kann oder ihre Liste leer ist.', en: 'Input rules are missing because Excel cannot read their formula or their list is empty.' },
  exportCond: { de: 'Bedingte Formatierungen fehlen, weil Excel ihre Formel nicht lesen kann.', en: 'Conditional formatting is missing because Excel cannot read its formula.' },
  // [feature:odf]
  odfNames: { de: 'Benannte Bereiche sind nicht enthalten. Formeln, die sie verwenden, stehen mit ihrem zuletzt gespeicherten Ergebnis als fester Wert da.', en: 'Named ranges are not included. Formulas that use them appear as fixed values with their last saved result.' },
  odfRules: { de: 'Eingaberegeln, Auswahllisten und bedingte Formatierungen sind in .ods-Dateien noch nicht enthalten.', en: 'Input rules, drop-down lists and conditional formatting are not yet included in .ods files.' },
  odfDrawn: { de: 'Diagramme und Zeichnungen sind in .ods-Dateien noch nicht enthalten.', en: 'Charts and drawings are not yet included in .ods files.' },
  odfSource: { de: 'Formeln, die dmOffice nicht berechnen kann, sind als fester Wert gespeichert.', en: 'Formulas that dmOffice cannot calculate were saved as fixed values.' },
  // [/feature:odf]
  longText: { de: 'Texte sind auf 32.767 Zeichen gekürzt, die Obergrenze von Excel.', en: 'Texts were shortened to 32,767 characters, the maximum in Excel.' },
} satisfies Record<string, Record<Lang, string>>
export type NoteKind = keyof typeof NOTES
/** n: wie oft; cells: die ersten Fundstellen („Blatt!A1“), f: ihre Formeln in der Schreibweise der Datei; why: Grund, je Grund eine eigene Meldung */
export interface Note { k: NoteKind; n: number; cells: string[]; why?: Why; f?: (string | undefined)[] }
export const noteText = (n: Note, lang: Lang): string => NOTES[n.k][lang]
export function whyText(w: Why, lang: Lang): string {
  const de = lang === 'de', s = w.s ?? ''
  switch (w.k) {
    case 'fn': return de ? `Funktion ${functionName(s, 'de')}` : `Function ${s}`
    case 'macro': return s ? de ? `Eigene Funktion ${s}` : `Custom function ${s}` : de ? 'Eigene Funktion' : 'Custom function'
    case 'name': return de ? `Unbekannter Name ${s}` : `Unknown name ${s}`
    case 'file': return s ? de ? `Verweis auf ${s}` : `Reference to ${s}` : de ? 'Verweis auf eine andere Datei' : 'Reference to another file'
    case 'sheets': return de ? 'Bezug über mehrere Tabellenblätter' : 'Reference across several sheets'
    case 'data': return de ? 'Datentabelle (Was-wäre-wenn-Analyse)' : 'Data table (what-if analysis)'
    case 'syntax': return de ? 'Schreibweise der Formel' : 'Formula syntax'
  }
}

/** So viele Gründe je Meldung, weitere stehen zusammen ohne Grund */
const MAX_REASONS = 25
export class Notes {
  private readonly map = new Map<NoteKind, Map<string, Note>>()
  add(k: NoteKind, cell?: string, n = 1, why?: Why, f?: string) {
    if (n < 1) return
    let m = this.map.get(k), id = why ? why.k + ' ' + (why.s ?? '').toLowerCase() : ''
    if (!m) this.map.set(k, m = new Map())
    if (!m.has(id) && m.size >= MAX_REASONS) { id = ''; why = undefined }
    let x = m.get(id)
    if (!x) m.set(id, x = { k, n: 0, cells: [], ...(why ? { why } : {}) })
    x.n += n
    if (cell && x.cells.length < 5 && !x.cells.includes(cell)) { if (f) (x.f ??= [])[x.cells.length] = f; x.cells.push(cell) }
  }
  /** in der Reihenfolge oben: Werte zuerst, darin der häufigste Grund */
  list(): Note[] { return (Object.keys(NOTES) as NoteKind[]).flatMap(k => [...this.map.get(k)?.values() ?? []].sort((a, b) => b.n - a.n)) }
}

const ERRORS = {
  // [feature:officepw]
  password: { de: 'Die Datei ist mit einem Verfahren geschützt, das dmOffice nicht öffnen kann.', en: 'The file is protected with a method that dmOffice cannot open.' },
  // [feature:officepw:else]
  // password: { de: 'Die Datei ist mit einem Passwort geschützt. Sie lässt sich hier öffnen, wenn sie in Excel ohne Passwort gespeichert ist.', en: 'The file is password-protected. It can be opened here after it has been saved in Excel without a password.' },
  // [/feature:officepw]
  oldFormat: { de: 'Das Dateiformat wird nicht unterstützt. Öffnen lassen sich .xlsx, .xlsm und .csv. Excel und LibreOffice können ältere Dateien als .xlsx speichern.', en: 'The file format is not supported. Supported files are .xlsx, .xlsm and .csv. Excel and LibreOffice can save older files as .xlsx.' },
  tooBig: { de: 'Die Datei ist zu groß für den Tabelleneditor. Möglich sind 50 MB und 300.000 Zellen.', en: 'The file is too large for the table editor. The maximum is 50 MB and 300,000 cells.' },
  broken: { de: 'Die Datei ist beschädigt oder unvollständig und lässt sich nicht lesen.', en: 'The file is damaged or incomplete and cannot be read.' },
} satisfies Record<string, Record<Lang, string>>
export type SheetErrorCode = keyof typeof ERRORS
export class SheetError extends Error {
  readonly code: SheetErrorCode
  constructor(code: SheetErrorCode) { super(code); this.code = code }
}
export const sheetErrorText = (e: unknown, lang: Lang): string => ERRORS[e instanceof SheetError ? e.code : 'broken'][lang]

export interface Limits { /** Dateigröße in Byte */ file: number; /** entpackt, zusammen */ unpacked: number; entries: number; cells: number }
export const LIMITS: Limits = { file: 50e6, unpacked: 300e6, entries: 5000, cells: 300_000 }
