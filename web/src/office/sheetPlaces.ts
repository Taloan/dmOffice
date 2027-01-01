// [feature:officeribbon]
// Welcher Befehl der Tabelle an welchem Platz von ribbon/layout.ts steht. Die Befehle selbst stehen nur in TableRibbon.tsx und TableTools.tsx.
// Ohne Browser, damit web/tests/sheetRibbon.test.ts prüfen kann, dass jeder einen Platz hat.

import { RIBBON_KEYS } from './words.ts'

/** Beschriftung (deutscher Schlüssel für t()) → Platz. Ein neuer Befehl braucht hier eine Zeile und, wenn es den Platz noch nicht gibt, einen Eintrag in LAYOUT.sheet. */
export const PLACES: Record<string, string> = {
  'Einfügen': 'paste', 'Inhalte einfügen …': 'pasteSpecial', 'Ausschneiden': 'cut', 'Kopieren': 'copy', 'Format übertragen': 'paint', 'Formatierung entfernen': 'clear',
  'Schriftart': 'font', 'Schriftgröße': 'size', 'Schrift vergrößern': 'grow', 'Schrift verkleinern': 'shrink', 'Fett': 'bold', 'Kursiv': 'italic', 'Unterstrichen': 'underline', 'Durchgestrichen': 'strike',
  'Schriftfarbe': 'color', 'Füllfarbe': 'fill', 'Rahmen': 'borders',
  'Linksbündig': 'left', 'Zentriert': 'center', 'Rechtsbündig': 'right', 'table|Oben': 'top', 'table|Mitte': 'middle', 'table|Unten': 'bottom', 'Zellen verbinden': 'merge', 'Zeilenumbruch': 'wrap',
  'Zahlenformat': 'numberFormat', 'Währung': 'currency', 'table|Prozent': 'percent', 'Weniger Nachkommastellen': 'lessDigits', 'Mehr Nachkommastellen': 'moreDigits', 'table|Summe': 'sum', 'Suchen und ersetzen': 'find',
  'Bild': 'picture', 'Tabelle': 'table', 'PivotTable': 'pivot', 'Diagramm': 'chart', 'SmartArt': 'smartart', 'Kommentar': 'comment', 'table|Funktionen': 'functions',
  'Zeile darüber': 'rowAbove', 'Zeile darunter': 'rowBelow', 'Spalte links': 'colLeft', 'Spalte rechts': 'colRight', 'Zeile löschen': 'delRow', 'Spalte löschen': 'delCol', 'Neues Blatt': 'newSheet',
  'Zeilenhöhe': 'rowHeight', 'Spaltenbreite': 'colWidth', 'Textrichtung und Einzug': 'turn',
  'Aufsteigend sortieren': 'sortUp', 'Absteigend sortieren': 'sortDown', 'Sortieren nach mehreren Spalten': 'sortMore', 'Filter': 'filter', 'Alle Zeilen zeigen': 'showAll', 'Gruppieren': 'group', 'Gruppierung aufheben': 'ungroup',
  'Auswahlliste': 'pickList', 'Eingaberegeln': 'inputRules', 'Ergebnis ablegen': 'total', 'Betrag aufteilen': 'split', 'Reihe ausfüllen': 'fillSeries',
  'Alle Kommentare': 'comments',
  'Erste Zeile fixieren': 'freezeRow', 'Erste Spalte fixieren': 'freezeCol', 'Bis zur Auswahl fixieren': 'freezeBoth', 'table|Fixierung aufheben': 'freezeOff', 'table|Ausblenden': 'hide',
  'Seite einrichten': 'pageSetup', 'Umbrüche': 'breaks', 'Kopf- und Fußzeile': 'headFoot', 'Druckbereich': 'printArea', 'Drucktitel': 'printTitles', // [feature:officeprint]
}
/** Bausteine, die ihren Befehl selbst zeichnen → Platz */
export const COMPONENTS: Record<string, string> = { CondsMenu: 'conds', TableStylesButton: 'tableStyles', CellStylePicker: 'cellStyles', NamesButton: 'names', PrintRibbonButton: 'print' }
/** Steht bisher in zwei Reitern, im gemeinsamen Menüband nur noch in einem */
export const TWICE = ['functions']
/** Abschnitte des Reiters „Tabellenentwurf“ (TableTab in TableTools.tsx), der Reihe nach */
export const TABLE_PARTS = ['tableName', 'tableTools', 'tableOptions', 'tableLooks']
/** Umschalter; nur sie melden, ob sie an sind */
export const TOGGLES = ['paint', 'bold', 'italic', 'underline', 'strike', 'left', 'center', 'right', 'top', 'middle', 'merge', 'wrap', 'find', 'comments']
/** Die gemeinsamen Tasten (words.ts) und eigene aus TableGrid.tsx, in der Schreibweise deutscher Tastaturen */
export const KEYS: Record<string, string> = { ...RIBBON_KEYS, grow: 'Strg+>', shrink: 'Strg+<' }
// [/feature:officeribbon]
