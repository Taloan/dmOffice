// [feature:tableformat]
// Tabellen mit Vorlagen und Zellvorlagen (office/tabOps.ts, office/cellStyles.ts). „cellstyle|“ steht vor Namen, die anderswo etwas anderes heißen
const accents = [1, 2, 3, 4, 5, 6].flatMap(n => [[`cellstyle|Akzent${n}`, `Accent${n}`], ...[20, 40, 60].map(p => [`cellstyle|${p} % - Akzent${n}`, `${p}% - Accent${n}`])])
export const tableformat: Record<string, string> = {
  // Warum etwas nicht geht (WHY)
  'Der Bereich überschneidet sich mit einer anderen Tabelle.': 'The range overlaps another table.',
  'Im Bereich steht das Ergebnis einer Formel, das mehrere Zellen füllt.': 'The range contains a formula result that fills several cells.',
  'Zum Zusammenfassen braucht die Tabelle eine Überschriftenzeile.': 'The table needs a header row to be summarized.',
  'Der eingefügte Bereich würde die Summenzeile überschreiben.': 'The pasted range would overwrite the total row.',
  'Das Blatt ist zu Ende.': 'The sheet ends here.',
  'Die Überschriften bleiben in derselben Zeile.': 'The headers stay in the same row.',
  'Der neue Bereich überschneidet sich nicht mit der Tabelle.': 'The new range does not overlap the table.',
  'In der Zeile für die Summen steht schon etwas.': 'The row for the totals already contains something.',
  'Eine Tabelle hat mindestens eine Zeile unter den Überschriften.': 'A table has at least one row below the headers.',
  'Ein Name beginnt mit einem Buchstaben oder Unterstrich und enthält keine Leerzeichen. Er darf nicht wie eine Zelle heißen.': 'A name starts with a letter or underscore and contains no spaces. It cannot look like a cell reference.',
  'Diesen Namen gibt es schon.': 'This name already exists.',
  'Die Tabelle gibt es nicht mehr.': 'The table no longer exists.',
  // Oberfläche
  'Als Tabelle formatieren': 'Format as table', 'Als Tabelle formatieren …': 'Format as table …', 'Strg+T': 'Ctrl+T', 'Tabellenentwurf': 'Table design', 'Tabelle „{name}“': 'Table “{name}”',
  'Tabelle erstellen': 'Create table', 'Tabelle hat Überschriften': 'Table has headers', 'range|Bereich': 'Range', 'Ein Bereich hat die Form A1:D20.': 'A range looks like A1:D20.', 'Der Bereich ist zu groß.': 'The range is too large.',
  'Verbundene Zellen im Bereich werden aufgelöst.': 'Merged cells in the range will be split.', 'Tabellengröße ändern': 'Resize table', 'Tabellengröße ändern …': 'Resize table …',
  'Duplikate entfernen': 'Remove duplicates', 'Duplikate entfernen …': 'Remove duplicates …', 'Verglichen werden die Werte in diesen Spalten. Die erste Zeile bleibt jeweils stehen.': 'The values in these columns are compared. The first row of each set stays.',
  'Spalte suchen': 'Search columns', 'Keine Duplikate gefunden.': 'No duplicates found.', '1 Duplikat entfernt, {n} Zeilen bleiben.': '1 duplicate removed, {n} rows remain.', '{d} Duplikate entfernt, {n} Zeilen bleiben.': '{d} duplicates removed, {n} rows remain.',
  'Tabellenname': 'Table name', 'Größe ändern': 'Resize', 'Mit Pivot zusammenfassen': 'Summarize with pivot', 'In Bereich umwandeln': 'Convert to range', 'In einen normalen Bereich umgewandelt.': 'Converted to a normal range.',
  'Überschriftenzeile': 'Header row', 'Summenzeile': 'Total row', 'Gebänderte Zeilen': 'Banded rows', 'Gebänderte Spalten': 'Banded columns', 'Erste Spalte': 'First column', 'Letzte Spalte': 'Last column', 'Filterschaltfläche': 'Filter button',
  'Tabellenvorlagen': 'Table styles', 'Ohne Vorlage': 'No style', 'tablestyle|Mittel': 'Medium', 'Hell': 'Light', 'Dunkel': 'Dark', 'Aus dieser Datei': 'From this file',
  'Summe wählen': 'Choose total', 'Summe wählen (Alt+↓)': 'Choose total (Alt+↓)', 'Dafür wird die Überschriftenzeile gebraucht.': 'This needs the header row.', 'In einer Tabelle lassen sich Zellen nicht verbinden.': 'Cells in a table cannot be merged.',
  'Zellvorlagen': 'Cell styles', 'Gut, Schlecht und Neutral': 'Good, bad and neutral', 'Daten und Modell': 'Data and model', 'Titel und Überschriften': 'Titles and headings', 'Zellenformate mit Designs': 'Themed cell styles',
  // Summenzeile (TOTAL_FNS)
  'total|Ohne': 'None', 'total|Mittelwert': 'Average', 'total|Anzahl': 'Count', 'total|Anzahl Zahlen': 'Count numbers', 'total|Maximum': 'Max', 'total|Minimum': 'Min', 'total|Summe': 'Sum',
  'total|Standardabweichung (Stichprobe)': 'Standard deviation (sample)', 'total|Varianz (Stichprobe)': 'Variance (sample)',
  // Zellvorlagen
  'cellstyle|Normal': 'Normal', 'cellstyle|Neutral': 'Neutral', 'cellstyle|Schlecht': 'Bad', 'cellstyle|Gut': 'Good',
  'cellstyle|Eingabe': 'Input', 'cellstyle|Ausgabe': 'Output', 'cellstyle|Berechnung': 'Calculation', 'cellstyle|Zelle überprüfen': 'Check cell', 'cellstyle|Erklärender Text': 'Explanatory text',
  'cellstyle|Hinweis': 'Note', 'cellstyle|Verknüpfte Zelle': 'Linked cell', 'cellstyle|Warnungstext': 'Warning text',
  'cellstyle|Überschrift 1': 'Heading 1', 'cellstyle|Überschrift 2': 'Heading 2', 'cellstyle|Überschrift 3': 'Heading 3', 'cellstyle|Überschrift 4': 'Heading 4', 'cellstyle|Insgesamt': 'Total', 'cellstyle|Titel': 'Title',
  'cellstyle|Währung': 'Currency', 'cellstyle|Währung [0]': 'Currency [0]', 'cellstyle|Prozent': 'Percent', 'cellstyle|Finanziell': 'Comma', 'cellstyle|Finanziell [0]': 'Comma [0]',
  ...Object.fromEntries(accents),
}
// [/feature:tableformat]
