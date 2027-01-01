# Alltagstabellen für die Messung „gewöhnliche Excel-Dateien ohne Verlust“

45 Dateien der Art Haushaltsbuch, Rechnung, Stundenzettel, Vereinsliste, Inventar und Kassenbuch. An ihnen wird gezählt,
wie viele ohne Sperre öffnen, also im Original bearbeitet werden dürfen, und was nach dem Speichern noch in der Datei steht.

## Herkunft

- Alle Dateien hat **echtes Excel** gespeichert (Excel 16.0, deutsche Oberfläche): 35 als .xlsx, 10 über „Speichern unter“
  als .ods. Keine stammt aus LibreOffice oder aus dem Schreiber von dmOffice.
- Erzeugt mit `tools/tabellen-alltag/erzeugen.ps1`: ein eigener, unsichtbarer Excel-Prozess, je Datei eine neue leere Mappe.
- Keine mitgelieferten Vorlagen, keine fremden Texte. Alle Namen, Anschriften und Beträge sind erfunden.
- Nach dem Speichern ersetzt das Skript den Namen des angemeldeten Benutzers durch „Erika Beispiel“ und entfernt den
  Speicherort und die Druckerdaten. Sonst ist an den Dateien nichts verändert.
- Ein neuer Lauf ergibt inhaltlich gleiche, aber nicht bytegleiche Dateien. Maßgeblich sind die Dateien hier im Ordner.

## Ausgangsstand

`tests/tabellenAlltag.test.ts` hält ihn in `stand.json` als Untergrenze fest: Sperren, weniger gewordene Teile, geänderte
Angaben und beschädigte .ods.

- Ohne Sperre öffnen 26 von 35 .xlsx und keine der 10 .ods.
- Gesperrt sind: 12 (Verbunddiagramm), 14 und 34 (Blatt- und Mappenschutz), 18 (hoch- und tiefgestellter Teil einer Zelle),
  21 (Formen), 22 (Pivot), 26 (ZELLE), 27 (Zahlenfilter), 28 (Sparklines) und 36 bis 45 (Druckeinstellungen).
- Offen, aber mit Verlust: 10 (Seiteneinrichtung neben Datenbalken), 29 (Kontrollkästchen); Bilder und Diagramme in 02, 11,
  13 und 35 werden ein Fünftel schmaler (eigener Test).


## Messung in echtem Excel

Der Test prüft nur den eigenen Leser und zählt Teile. Was Excel selbst sieht (Werte, angezeigter Text, Formeln, Aussehen,
Regeln, Diagramme, Druck), vergleicht `vergleichen.ps1`:

    cd web
    node --experimental-strip-types tests/tabellenAlltagRundlauf.ts <Ordner>
    powershell -File ../tools/tabellen-alltag/vergleichen.ps1 -Ordner <Ordner> [-Nur 07-] [-Fassung gleich|neu]

„gleich“ ist unverändert gespeichert, bei „neu“ ist eine Zelle geändert. Der ganze Lauf dauert einige Minuten je Fassung.

Stand neu festhalten: `TAB_STAND=schreiben node --experimental-strip-types --test tests/tabellenAlltag.test.ts`
