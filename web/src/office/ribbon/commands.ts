// [feature:officeribbon]
// Gemeinsame Befehle der Office-Editoren: Name (deutscher Schlüssel für t()), Symbol und Farbe stehen nur hier.
// Die Namen sind die der Tabelle, die Farben die des gemeinsamen Entwurfs.
// kind: „pick“ ist ein Auswahlfeld mit Wert, „color“ ein Farbknopf (../ColorSplit), alles andere ein Knopf.
import {
  AlignBottom20Regular, AlignCenterVertical20Regular, AlignTop20Regular, BorderAll20Regular, ClipboardMore20Regular, ClipboardPaste24Regular, CommentAdd24Regular, CommentMultiple24Regular, Copy20Regular, Crop24Regular, Cut20Regular, DataBarVertical24Regular, FontDecrease20Regular,
  FontIncrease20Regular, Highlight20Regular, Image24Regular, Link24Regular, Organization24Regular, PaintBrush20Regular, Search24Regular, Shapes24Regular, Table24Regular, TableCellsMerge20Regular, TaskListLtr20Regular, TextAlignCenter20Regular,
  TextAlignJustify20Regular, TextAlignLeft20Regular, TextAlignRight20Regular, TextBold20Regular, Textbox24Regular, TextBulletList20Regular, TextClearFormatting20Regular, TextColor20Regular, TextFont20Regular, TextFontSize20Regular, TextIndentDecrease20Regular,
  TextIndentIncrease20Regular, TextItalic20Regular, TextLineSpacing20Regular, TextNumberListLtr20Regular, TextStrikethrough20Regular, TextSubscript20Regular, TextSuperscript20Regular, TextUnderline20Regular, TextWrap20Regular, ColorFill20Regular, NumberSymbol24Regular, TableStackBelow24Regular, TableCellEdit24Regular,
  ArrowSort24Regular, Calculator24Regular, DocumentPageBreak24Regular, DocumentHeaderFooter24Regular, DocumentMargins24Regular, CheckboxChecked24Regular, Delete24Regular, DocumentAdd24Regular, EyeOff24Regular, Filter24Regular, GroupList24Regular, ImageAltText24Regular, Options24Regular, ZoomFit24Regular, ZoomIn24Regular, ZoomOut24Regular, PaintBrush24Regular, PositionToFront24Regular, TableDeleteColumn20Regular, TableDeleteRow20Regular, TableDismiss24Regular, TableStackAbove20Regular, TableStackBelow20Regular, TableStackLeft20Regular, TableStackRight20Regular, type FluentIcon,
} from '@fluentui/react-icons'
import type { ColorUse } from '../lastColor.ts'
import type { Tone } from '../tones.ts'

export interface CommandLook { label: string; /** Großer Knopf: kürzer beschriftet, der ganze Name steht im Hinweis */ short?: string; icon: FluentIcon; /** Ohne Angabe in der Schriftfarbe */ tone?: Tone; kind?: 'pick' | 'color'; /** Farbknopf: merkt sich seine letzte Farbe */ use?: ColorUse; /** Farbknopf: Text für „keine Farbe“ */ none?: string }

export const COMMANDS = {
  paste: { label: 'office|Einfügen', icon: ClipboardPaste24Regular, tone: 'clip' },
  cut: { label: 'Ausschneiden', icon: Cut20Regular, tone: 'clip' },
  pasteSpecial: { label: 'Inhalte einfügen …', icon: ClipboardMore20Regular, tone: 'clip' },
  copy: { label: 'Kopieren', icon: Copy20Regular, tone: 'clip' },
  paint: { label: 'Format übertragen', icon: PaintBrush20Regular, tone: 'color' },
  clear: { label: 'Formatierung entfernen', icon: TextClearFormatting20Regular, tone: 'color' },

  font: { label: 'Schriftart', icon: TextFont20Regular, kind: 'pick' },
  size: { label: 'Schriftgröße', icon: TextFontSize20Regular, kind: 'pick' },
  grow: { label: 'Schrift vergrößern', icon: FontIncrease20Regular, tone: 'color' },
  shrink: { label: 'Schrift verkleinern', icon: FontDecrease20Regular, tone: 'color' },
  bold: { label: 'Fett', icon: TextBold20Regular },
  italic: { label: 'Kursiv', icon: TextItalic20Regular },
  underline: { label: 'Unterstrichen', icon: TextUnderline20Regular },
  strike: { label: 'Durchgestrichen', icon: TextStrikethrough20Regular },
  sup: { label: 'Hochgestellt', icon: TextSuperscript20Regular },
  sub: { label: 'Tiefgestellt', icon: TextSubscript20Regular },
  color: { label: 'Schriftfarbe', icon: TextColor20Regular, tone: 'color', kind: 'color', use: 'text', none: 'table|Automatisch' },
  marker: { label: 'Hervorheben', icon: Highlight20Regular, tone: 'color', kind: 'color', use: 'marker', none: 'Keine Hervorhebung' },
  fill: { label: 'Füllfarbe', icon: ColorFill20Regular, tone: 'color', kind: 'color', use: 'fill', none: 'Keine Füllung' },
  borders: { label: 'Rahmen', icon: BorderAll20Regular, tone: 'color' },

  left: { label: 'Linksbündig', icon: TextAlignLeft20Regular, tone: 'number' },
  center: { label: 'Zentriert', icon: TextAlignCenter20Regular, tone: 'number' },
  right: { label: 'Rechtsbündig', icon: TextAlignRight20Regular, tone: 'number' },
  justify: { label: 'Blocksatz', icon: TextAlignJustify20Regular, tone: 'number' },
  top: { label: 'table|Oben', icon: AlignTop20Regular, tone: 'number' },
  middle: { label: 'table|Mitte', icon: AlignCenterVertical20Regular, tone: 'number' },
  bottom: { label: 'table|Unten', icon: AlignBottom20Regular, tone: 'number' },
  merge: { label: 'Zellen verbinden', icon: TableCellsMerge20Regular, tone: 'number' },
  wrap: { label: 'Zeilenumbruch', icon: TextWrap20Regular, tone: 'number' },

  bullets: { label: 'Aufzählung', icon: TextBulletList20Regular, tone: 'number' },
  numbers: { label: 'Nummerierung', icon: TextNumberListLtr20Regular, tone: 'number' },
  checks: { label: 'Checkliste', icon: TaskListLtr20Regular, tone: 'number' },
  outdent: { label: 'Einzug verkleinern', icon: TextIndentDecrease20Regular, tone: 'number' },
  indent: { label: 'Einzug vergrößern', icon: TextIndentIncrease20Regular, tone: 'number' },
  spacing: { label: 'Zeilenabstand', icon: TextLineSpacing20Regular, tone: 'number' },

  find: { label: 'Suchen und ersetzen', short: 'Suchen', icon: Search24Regular, tone: 'insert' },

  picture: { label: 'Bild', icon: Image24Regular, tone: 'insert' },
  shapes: { label: 'Formen', icon: Shapes24Regular, tone: 'insert' },
  textbox: { label: 'Textfeld', icon: Textbox24Regular, tone: 'insert' },
  table: { label: 'office|Tabelle', icon: Table24Regular, tone: 'insert' },
  chart: { label: 'Diagramm', icon: DataBarVertical24Regular, tone: 'insert' },
  smartart: { label: 'SmartArt', icon: Organization24Regular, tone: 'insert' },
  link: { label: 'Link', icon: Link24Regular, tone: 'insert' },
  comment: { label: 'Kommentar', icon: CommentAdd24Regular, tone: 'number' },
  comments: { label: 'Kommentare', icon: CommentMultiple24Regular, tone: 'number' },

  pageSetup: { label: 'Seite einrichten', icon: DocumentMargins24Regular, tone: 'insert' },
  breaks: { label: 'Umbrüche', icon: DocumentPageBreak24Regular, tone: 'insert' },
  headFoot: { label: 'Kopf- und Fußzeile', icon: DocumentHeaderFooter24Regular, tone: 'insert' },

  rowOver: { label: 'Zeile darüber einfügen', icon: TableStackAbove20Regular, tone: 'insert' },
  rowUnder: { label: 'Zeile darunter einfügen', icon: TableStackBelow20Regular, tone: 'insert' },
  colBefore: { label: 'Spalte links einfügen', icon: TableStackLeft20Regular, tone: 'insert' },
  colAfter: { label: 'Spalte rechts einfügen', icon: TableStackRight20Regular, tone: 'insert' },
  rowOff: { label: 'Zeile löschen', icon: TableDeleteRow20Regular, tone: 'remove' },
  colOff: { label: 'Spalte löschen', icon: TableDeleteColumn20Regular, tone: 'remove' },
  tableOff: { label: 'Tabelle löschen', icon: TableDismiss24Regular, tone: 'remove' },
  pictureText: { label: 'Bildbeschreibung', icon: ImageAltText24Regular, tone: 'number' },
  pictureOff: { label: 'Bild löschen', icon: Delete24Regular, tone: 'remove' },
  crop: { label: 'Zuschneiden', icon: Crop24Regular, tone: 'insert' },
  order: { label: 'Reihenfolge', icon: PositionToFront24Regular, tone: 'insert' },
  altText: { label: 'Alternativtext', icon: ImageAltText24Regular, tone: 'number' },
  objectOff: { label: 'Löschen', icon: Delete24Regular, tone: 'remove' },
  chartEdit: { label: 'Diagramm bearbeiten', icon: DataBarVertical24Regular, tone: 'insert' },
  chartOff: { label: 'Diagramm löschen', icon: Delete24Regular, tone: 'remove' },
  smartEdit: { label: 'SmartArt bearbeiten', icon: Organization24Regular, tone: 'insert' },
  smartOff: { label: 'SmartArt löschen', icon: Delete24Regular, tone: 'remove' },

  zoomOut: { label: 'Verkleinern', icon: ZoomOut24Regular },
  zoomIn: { label: 'Vergrößern', icon: ZoomIn24Regular },
  zoomFit: { label: 'Einpassen', icon: ZoomFit24Regular },
} satisfies Record<string, CommandLook>
export type CommandId = keyof typeof COMMANDS
export const commandLook = (id: string): CommandLook | undefined => (COMMANDS as Record<string, CommandLook>)[id]
/** Gruppen, die nur eigene Befehle des Moduls haben: Symbol, wenn sie zusammengeklappt sind */
const GROUPS: Record<string, Pick<CommandLook, 'icon' | 'tone'>> = {
  'table|Zahl': { icon: NumberSymbol24Regular, tone: 'calc' }, 'office|Zeilen und Spalten': { icon: TableStackBelow24Regular, tone: 'insert' }, 'office|Zellen': { icon: TableCellEdit24Regular, tone: 'color' },
  'office|Blatt': { icon: DocumentAdd24Regular, tone: 'insert' }, 'office|Sortieren': { icon: ArrowSort24Regular, tone: 'number' }, 'office|Filter': { icon: Filter24Regular, tone: 'number' }, 'office|Gliederung': { icon: GroupList24Regular, tone: 'number' },
  'office|Regeln': { icon: CheckboxChecked24Regular, tone: 'number' }, 'office|Rechnen': { icon: Calculator24Regular, tone: 'calc' }, 'Anzeige': { icon: EyeOff24Regular, tone: 'insert' }, 'Optionen': { icon: Options24Regular, tone: 'insert' }, 'office|Vorlagen': { icon: TableCellEdit24Regular, tone: 'color' }, 'office|Aussehen': { icon: PaintBrush24Regular, tone: 'color' }, 'office|Anordnen': { icon: PositionToFront24Regular, tone: 'insert' },
}
/** Symbol einer zusammengeklappten Gruppe: ihr eigenes oder das ihres ersten gemeinsamen Befehls */
export const groupLook = (name: string, ids: string[]): Pick<CommandLook, 'icon' | 'tone'> | undefined => GROUPS[name] ?? ids.map(commandLook).find(Boolean)
// [/feature:officeribbon]
