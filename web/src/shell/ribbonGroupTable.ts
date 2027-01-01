// Vorgabe der Gruppen im Menüband (Kennung ribbongroups): welcher Befehl in welcher Gruppe steht und ob groß oder klein.
// Einträge sind die deutschen Beschriftungen genau wie in t('…'); wechselnde Beschriftungen eines Befehls stehen mit „~“ zusammen.
// Zuerst gilt die Tabelle des Bereichs (sie bestimmt auch die Folge der Gruppen), dann die allgemeine. Neue Befehle ohne Eintrag
// kommen zur Gruppe ihres Vorgängers; tests/ribbonGroups.test.ts meldet sie.
import type { RibbonGroupDef } from './ribbonLayout'

const general: RibbonGroupDef[] = [
  { name: 'Neu', big: [
    'Neu', 'Neue Unterhaltung', 'Neuer Screenshot', 'Neuer Benutzer', 'Neuer Server-Mount', 'Mailkonto hinzufügen', 'Neuer Kontakt', 'Neuer Termin', 'Neuer Eintrag',
    'Neue Notiz', 'Neues Ticket', 'Neue Signatur', 'Neue Regel', 'Regel hinzufügen', 'Neue Domain', 'Neuer Alias', 'Konto hinzufügen', 'Externes Ziel anlegen',
    'Neues Ablageprofil', 'Neuer Artikel', 'Neuer Textbaustein', 'Neue Checkliste', 'Neue Gruppe', 'Bankzugang hinzufügen', 'Neue Umbuchung', 'Neues Konto', 'Neues Geldkonto',
    'Neues Anlagegut', 'Neue Vorlage', 'Neue Leistung', 'Neuer Kunde', 'Neue Buchung', 'Neue wiederkehrende Buchung', 'Neuer Gegenstand', 'Bankkonto hinzufügen',
    'Neuer Händler', 'Neuer Haushalt', 'Neue Kategorie', 'Filterliste hinzufügen', 'Quelle hinzufügen', 'Notfallpaket anlegen', 'QR-Code erzeugen', 'Neues Profil', 'Neuer Eintrag …', 'Neues Team',
  ], small: [
    'Neuer Ordner', 'Neue Einnahme-Kategorie', 'Neue Inventar-Kategorie', 'Konten nach SKR 03 anlegen', 'Mitgelieferte übernehmen', 'Aus der Hilfe übernehmen',
    'Im SpamAssassin-Format einfügen', 'Rezept aus Link~Lädt …', 'Rezept aus Foto', 'Rezepte suchen',
  ] },
  { name: 'Öffnen', into: 'Bearbeiten', big: ['Öffnen', 'Hochladen', 'Hinzufügen', 'Markierte entpacken~Alles entpacken'], small: [
    'Im Explorer öffnen', 'Im Explorer zeigen', 'Ordner öffnen', 'Herunterladen', 'Original öffnen',
  ] },
  { name: 'Bearbeiten', big: ['Bearbeiten', 'Rückgängig'], small: [
    'Umbenennen', 'Duplizieren', 'Als Standard', 'Ausschneiden', 'Kopieren', 'Einfügen', 'Bild kopieren', 'Nach oben', 'Nach unten', 'Ausblenden', 'Benennen', 'Farbe', 'Auswahl aufheben',
  ] },
  { name: 'Löschen', into: 'Bearbeiten', big: ['Löschen', 'Entfernen', 'Endgültig löschen', 'Löschen …'], small: [
    'Wiederherstellen', 'Papierkorb leeren', 'Alle früheren Versionen löschen', 'Mailkonto entfernen', 'Protokoll löschen …', 'Konto löschen …',
    'Eigene Einstellung löschen', 'Entfernen nach Zeit …',
  ] },
  { name: 'Speichern', big: ['Speichern', 'Übernehmen', 'Anlegen', 'Prüfen und speichern', 'Speichern und testen'], small: ['Verwerfen', 'Trotzdem speichern', 'Zurücksetzen'] },
  { name: 'Vorgabe', into: 'Speichern', big: ['Vorgabe wiederherstellen'] },
  { name: 'Verbindung', big: ['notizi verbinden'] },
  { name: 'Dateiordner', into: 'Neu', big: ['Neuer Dateiordner'] },
  { name: 'Mailordner', into: 'Neu', big: ['Neuer Mailordner'] },
  { name: 'Benutzer', into: 'Bearbeiten', small: ['Passwort setzen', 'Kontingent festlegen', 'Anmeldung über OIDC', '2FA zurücksetzen', 'Überall abmelden', 'Mitglied einladen', 'Mitglieder'] },
  { name: 'Zugriff', into: 'Bearbeiten', big: ['Sperren', 'Entsperren', 'gk|Sperren', 'Erlauben', 'block|Sperren', 'block|Freigeben'], small: [
    'Adresse sperren …', 'Sperre aufheben', 'Netz erlauben …', 'Meine Adresse erlauben', 'Aus der Erlaubt-Liste entfernen', 'Als Reverse-Proxy bestätigen', 'Aus der Proxy-Liste entfernen',
  ] },
  { name: 'Schlüssel', into: 'Bearbeiten', small: [
    'Schlüssel prüfen', 'Schlüssel entfernen', 'Schlüssel löschen', 'Geheimnis löschen', 'master.key herunterladen', 'master.key löschen', 'Produktnummer entfernen', 'Wiederherstellungsschlüssel erstellen',
    'Abschalten',
  ] },
  { name: 'Prüfen', into: 'Ausführen', big: [
    'Testen~Frage …', 'Verbindung testen~Prüft …', 'Verbindung prüfen~Prüfe …', 'Jetzt prüfen~Prüft …', 'Erneut prüfen',
  ] },
  { name: 'Ausführen', big: [
    'Jetzt starten', 'Jetzt sichern~Sichert …', 'Jetzt exportieren', 'Anhalten~Pausieren~Fortsetzen', 'Einlesen', 'Auf Fotos anwenden', 'Gewählte jetzt laden~Alle jetzt laden',
    'Fasten beginnen', 'Fasten beenden', 'Vorschlagen', 'Ort setzen',
  ], small: [
    'Ohne Sicherung fortfahren', 'Sicherung ansehen', 'Sicherung löschen', 'Das war dieser Server vor einem Umzug', 'Aus Ordnern lernen', 'Gelerntes vergessen', 'Startregeln wiederherstellen',
    'Zähler zurücksetzen', 'In den Essensplan übernehmen', 'Text der Vorgabe einsetzen', 'Nummern bestätigen',
  ] },
  { name: 'Austausch', into: 'Bearbeiten', big: ['Importieren', 'ZIP hochladen'], small: [
    'Datenexport', 'Exportieren~Alle exportieren~Eigene exportieren', 'Als Tabelle öffnen', 'Drucken', 'Teilen', 'Dateien einlesen', 'Ereignisse exportieren', 'Institutsliste hochladen', 'Institutsliste löschen',
    'In Adressbuch übernehmen',
  ] },
  { name: 'Personen', into: 'Anzeige', small: ['Person auflösen', 'Personen ausschalten', 'Ausgeblendete zeigen'] },
  { name: 'Filter', into: 'Anzeige', small: ['Nur eigene', 'Nur vom Admin', 'Nur RAW', 'Nur JPEG', 'Filter zurücksetzen'] },
  { name: 'Anzeige', big: ['Liste', 'Kacheln', 'Sortieren', 'Aktualisieren'], small: ['Kachelgröße', 'Ältere laden'] },
  { name: 'Bereiche', into: 'Anzeige', big: ['Ordnerbereich', 'Abschnittsleiste', 'Detailbereich'] },
  { name: 'Einstellungen', big: ['Einstellungen', 'Ansicht­einstellungen', 'Menüband'] },
]

// Bereiche und einzelne Plätze (mailcompose) mit eigenen Gruppen
const areas: Record<string, RibbonGroupDef[]> = {
  mail: [
    { name: 'Neu', big: ['Neue E-Mail'], small: ['Catchall-Alias', 'Neuer Ordner', 'E-Mail-Konto hinzufügen'] },
    // [feature:fraudshare]
    { name: 'Löschen', big: ['Löschen'], small: ['Archivieren', 'Junk~Kein Junk', 'mail|Sperren', 'Melden'],
    // [feature:fraudshare:else]
    // { name: 'Löschen', big: ['Löschen'], small: ['Archivieren', 'Junk~Kein Junk', 'mail|Sperren'],
    // [/feature:fraudshare]
      more: ['In den Papierkorb nach …', 'Vernichten nach …', 'Entfernen nach Zeit zurücknehmen', 'Kein Junk (als gut lernen)'] },
    { name: 'Antworten', big: ['Antworten'], small: ['Allen antworten', 'Weiterleiten', 'Antwort mit KI', 'Als Anlage weiterleiten'], more: ['Mit Anhängen antworten'] },
    { name: 'Verschieben', big: ['mail|Verschieben'], small: ['Wiedervorlage~Wiedervorlage aufheben', 'Regel erstellen …'] },
    { name: 'Kategorien', big: ['Kategorisieren'], small: ['Nachverfolgen', 'Nachfassen', 'Als gelesen markieren~Als ungelesen markieren'], more: ['Markieren (Einfg)', 'Markierung entfernen'] },
    { name: 'Übertragen', small: ['Termin', 'Als Notiz', 'Ins DMS', 'In den Haushalt'] },
    { name: 'Nachricht', small: ['Ähnliche Mails suchen', 'Drucken', 'Quelltext (.eml)'] },
    // Reiter „Ansicht“
    { name: 'Bereiche', big: ['Ordnerbereich', 'Lesebereich'], small: ['Aufgaben­leiste', 'Suchordner', 'Kategorie­ordner'] },
    { name: 'Nachrichtenliste', big: ['Abstände'], small: ['Unterhaltungen', 'Vorschau­text', 'Absender­bilder', 'Spalte „An“'] },
    { name: 'Leseansicht', big: ['Dunkel darstellen'] },
    { name: 'Einstellungen', big: ['Ansicht­einstellungen', 'Menüband'] },
  ],
  mailwindow: [
    { name: 'Antworten', big: ['Antworten'], small: ['Allen antworten', 'Weiterleiten', 'Mit Anhängen antworten'] },
    // [feature:fraudshare]
    { name: 'Löschen', big: ['Löschen'], small: ['Junk~Kein Junk', 'Melden'] },
    // [feature:fraudshare:else]
    // { name: 'Löschen', big: ['Löschen'], small: ['Junk~Kein Junk'] },
    // [/feature:fraudshare]
    { name: 'Nachricht', big: ['Drucken'], small: ['Dunkel darstellen'] },
  ],
  mailcompose: [
    { name: 'Einfügen', big: ['Anhängen'], small: ['Als Link', 'Bild im Text', 'Link', 'Signatur', 'Textbaustein', 'Antwort mit KI'] },
    { name: 'Optionen', small: ['Wichtig', 'Lese­bestätigung', 'Verschlüsseln', 'Signieren'] },
    { name: 'Entwurf', big: ['Entwurf speichern'], small: ['Verwerfen'] },
  ],
  files: [
    { name: 'Album', big: ['Neues Album'], small: ['Als Smart-Album speichern', 'Album umbenennen', 'Album teilen', 'Öffentlich zeigen', 'Regeln bearbeiten', 'Filter übernehmen', 'Im Chat zeigen', 'Album löschen~Album verlassen', 'Schnellsammlung leeren'] },
    { name: 'Neu', big: ['Neu', 'Hochladen', 'Hinzufügen'], small: ['Neuer Ordner'] },
    { name: 'Öffnen', big: ['Öffnen', 'Markierte entpacken~Alles entpacken'], small: ['Herunterladen', 'Teilen', 'Senden', 'Versionen', 'Im Explorer öffnen', 'Tresor herunterladen'] },
    { name: 'Löschen', big: ['Löschen', 'Wiederherstellen', 'Endgültig löschen'], small: ['Abgelehnte löschen', 'Papierkorb leeren', 'Aus dem Archiv entfernen'] },
    { name: 'Bearbeiten', small: ['Umbenennen', 'Verschieben nach', 'Verschieben', 'Rückgängig', 'Ausschneiden', 'Kopieren', 'Einfügen', 'Person auflösen', 'Benennen', 'Ausblenden', 'Auswahl aufheben'] },
    { name: 'Organisieren', small: ['Favorit', 'Kategorien', 'Angaben', 'In Ablage sichern', 'Verbessern', 'Exportieren'] },
    { name: 'Tresor', big: [
      'Sperren', 'Tresor sperren',
    ], small: [
    ] },
    { name: 'Suchen', big: ['Inhalte durchsuchen'] },
    { name: 'Archiv', big: ['Entsperren', 'Archiv schließen'] },
    { name: 'Anzeige', big: ['Details', 'Liste', 'Kacheln'], small: ['Sortieren', 'Gruppieren', 'Spalten', 'Aktualisieren', 'Kachelgröße', 'Kachelmodus', 'Stapeln', 'Bildinfos', 'Eingepasst', 'Versteckte Dateien'] },
    { name: 'Galerie', big: ['Atlas', 'Personen'], small: ['Filterleiste', 'Ausgeblendete zeigen'] },
    { name: 'Ordner', small: ['Externe Galerie-Ordner', 'Ausgeschlossene Ordner', 'Importprofile'] },
    { name: 'Bereiche', big: ['Ordnerbereich', 'Zwei Fenster', 'Detailbereich'] },
    { name: 'Navigation', big: ['Zurück', 'Vor'] },
    { name: 'Zwei Fenster', small: ['Im linken Fenster öffnen~Im rechten Fenster öffnen', 'Vergleichen', 'Tauschen', 'Rechtes Fenster schließen~Zweifenster-Ansicht schließen'] },
    { name: 'Einstellungen', big: ['Einstellungen', 'Ansicht­einstellungen', 'Menüband'] },
  ],
  pdf: [
    { name: 'Speichern', big: ['Speichern', 'Drucken'] },
    { name: 'Bearbeiten', small: ['Rückgängig', 'Wiederholen', 'Kopieren'] },
    { name: 'Suchen', big: ['Suchen'] },
    { name: 'Markieren', big: ['Auswählen', 'Hervorheben'], small: ['Unterstreichen', 'Durchstreichen'] },
    { name: 'Zeichnen', big: ['Notiz', 'Textfeld', 'Formen'], small: ['Zeichnen', 'Schreibmaschine', 'Radiergummi'] },
    { name: 'Farbe und Strich', small: ['Farbe', 'Füllung', 'Strichstärke'] },
    { name: 'Einfügen', big: ['Unterschrift', 'Stempel'], small: ['Namenskürzel', 'Bild einfügen'] },
    { name: 'Bereiche', big: ['Seiten', 'Vorschau', 'Lesezeichen', 'Anmerkungen', 'Dateianhänge'] },
    // [feature:pdfprotect]
    { name: 'Schwärzen', big: ['Text schwärzen', 'Bereich schwärzen', 'Schwärzungen anwenden'] },
    { name: 'Datei', big: ['Dokument bereinigen', 'Passwort', 'Eigenschaften'], small: ['Bearbeiten freigeben'] },
    // [/feature:pdfprotect]
    // [feature:pdfconvert]
    { name: 'Umwandeln', big: ['In dmOffice-Dokument umwandeln'], small: ['Seiten als Bilder', 'PDF aus Bildern', 'Dateigröße verringern'] },
    { name: 'Scan', big: ['Text erkennen', 'Scan ausrichten'] },
    { name: 'Vergleichen', big: ['PDFs vergleichen'] },
    // [/feature:pdfconvert]
    { name: 'Anordnung', big: ['Fortlaufend', 'Einzelne Seite', 'Doppelseite'] },
    { name: 'Zoom', small: ['Verkleinern', 'Vergrößern', 'Seitenbreite', 'Ganze Seite', 'Tatsächliche Größe'] },
    { name: 'Drehen', small: ['Nach links drehen', 'Nach rechts drehen', 'Ansicht nach links drehen', 'Ansicht nach rechts drehen'] },
    { name: 'Anmerkungen', small: ['Anmerkungen einbetten', 'Anmerkungen einblenden~Anmerkungen ausblenden'] },
    { name: 'Seiten', big: ['Seiten einfügen', 'Seiten löschen'], small: ['Leere Seite', 'Duplizieren', 'Seiten ersetzen', 'Alle auswählen'] },
    { name: 'Dokument', small: ['PDF anhängen', 'Als neue PDF speichern', 'Aufteilen', 'Zusammenführen'] },
    { name: 'Format', big: ['Zuschneiden', 'Seitengröße'] },
    { name: 'Gestaltung', small: ['Wasserzeichen', 'Hintergrund', 'Kopf-/Fußzeile', 'Seitenzahlen'] },
    { name: 'Einstellungen', big: ['Menüband'] },
  ],
  dms: [
    { name: 'Neu', big: ['Hochladen'], small: ['Anhalten~Fortsetzen'] },
    { name: 'Ablegen', big: ['Bestätigen'], small: ['Nach Vorgabe ablegen', 'Zurück in die Inbox', 'In den Tresor verschieben~Aus dem Tresor holen', 'Fixiert~Nicht fixiert', 'Angaben übertragen', 'paperless übernehmen'] },
    { name: 'Löschen', big: ['Löschen'] },
    { name: 'Öffnen', small: ['Herunterladen', 'Original herunterladen', 'In Dateien zeigen', 'Erkannter Text', 'Als Tabelle öffnen', 'Schließen'] },
    { name: 'KI', big: ['Mit KI einordnen'], small: ['Neu einordnen', 'Übernehmen und nach Vorgabe ablegen'] },
    { name: 'Ansichten', small: ['Neuer Baum'] },
    { name: 'Bearbeiten', small: ['Leere auswählen ({n})', 'Vorschlag übernehmen', 'Zusammenführen …', 'Auswahl aufheben'] },
    { name: 'Anzeige', big: ['Liste', 'Kacheln'], small: ['Kachelgröße', 'Aktualisieren', 'Nach Ziel gruppieren'] },
    { name: 'Bereiche', big: ['Ordnerbereich', 'Detailbereich', 'Vorschau'] },
    { name: 'Einstellungen', big: ['Einstellungen', 'Quellen und Ablageprofile', 'Ansicht­einstellungen', 'Menüband'] },
  ],
  finance: [
    { name: 'Neu', big: ['Neue Einnahme~Neue Ausgabe', 'Neues Angebot~Neuer Auftrag~Neue Rechnung'], small: ['Umbuchung', 'Aus Angebot oder Auftrag', 'Aus Angebot'] },
    { name: 'Abruf', big: ['Abrufen'], small: ['Kontoauszug importieren'] },
    { name: 'Buchen', big: ['Buchen …'], small: ['Ignorieren', 'Zurücksetzen'] },
    { name: 'Bearbeiten', big: ['Bearbeiten'], small: ['Korrigieren', 'Duplizieren', 'Als Standard'] },
    { name: 'Löschen', big: ['Löschen'] },
    { name: 'Ausstellen', big: ['Ausstellen'], small: ['Ausstellen und senden', 'Per E-Mail senden'] },
    { name: 'Beleg', small: ['Beleg öffnen', 'Vorschau~PDF', 'E-Rechnung (XML)', 'Dokument aus dem DMS hinzufügen'] },
    { name: 'Folgebeleg', small: ['Auftrag daraus', 'Rechnung daraus', 'Abschlagsrechnung', 'Schlussrechnung', 'Zahlung erfassen', 'Stornieren'] },
    { name: 'Wiederholung', small: ['Wiederholung daraus anlegen', 'Wiederholung ändern', 'Grundlage öffnen', 'Wiederholung beenden'] },
    { name: 'Anlagegut', big: ['Als Anlagegut~Anlagegut öffnen'] },
    { name: 'Abschluss', big: ['Jahr abschließen'] },
    { name: 'Austausch', small: ['Jahresübersicht als PDF', 'Einträge als CSV', 'Ausfüllhilfe als PDF', 'Anlage EÜR als Datei', 'Als Tabelle öffnen'] },
  ],
  household: [
    { name: 'Haushalt', big: ['Haushalt wählen'], small: ['Mitglied einladen', 'Mitglied entfernen~Einladung zurückziehen', 'Haushalt verlassen', 'Haushalt auflösen'] },
    { name: 'Einladung', big: ['Einladung annehmen', 'Einladung ablehnen'] },
    { name: 'Neu', big: ['Neuer Gegenstand', 'Neue Buchung', 'Weiteres Exemplar'], small: ['Bon übernehmen', 'Neuer Haushalt', 'Hochladen …', 'Aus Meine Dateien …', 'Foto/Dokument hinzufügen'] },
    { name: 'Speichern', big: ['Speichern'], small: ['Verwerfen'] },
    { name: 'Bearbeiten', big: ['Bearbeiten'], small: ['Umbenennen', 'Ausscheiden', 'Wieder erwerben', 'In der Tabelle bearbeiten', 'Kontoart', 'Text zum Verlauf', 'Aus Foto erkennen …', 'Felder aus Foto vorschlagen'] },
    { name: 'Buchen', big: ['Prüfen und buchen', 'Als Buchung übernehmen'], small: ['Mit Buchung verknüpfen', 'Vorschlag übernehmen', 'Verknüpfung lösen', 'Wiederkehrend buchen …', 'Ausblenden', 'Einblenden'] },
    { name: 'Löschen', big: ['Löschen', 'Gegenstand löschen'], small: ['Exemplar löschen', 'Bankkonto entfernen', 'Aus der Liste nehmen'] },
    { name: 'Öffnen', small: ['Öffnen', 'Beleg öffnen', 'Im DMS zeigen', 'Erneut lesen', 'Verknüpfung entfernen', 'Als Tabelle öffnen'] },
    { name: 'Verwalten', small: ['Orte', 'Kategorien'] },
    { name: 'Navigation', big: ['Vorheriger', 'Nächster'] },
    { name: 'Bereiche', big: ['Abschnittsleiste'] },
    { name: 'Anzeige', big: ['Liste', 'Kacheln'], small: ['Aktualisieren'] },
  ],
  projects: [
    { name: 'Neu', big: ['Neues Projekt', 'Neuer Vorgang'], small: ['Meilenstein', 'Aufgaben übernehmen'] },
    { name: 'Löschen', big: ['Löschen', 'Projekt löschen'] },
    { name: 'Gliederung', small: ['Einrücken', 'Ausrücken'] },
    { name: 'Termine', small: ['Mit nächstem verknüpfen', 'Terminierung', 'Fester Termin lösen'] },
    { name: 'Bearbeiten', small: ['Rückgängig', 'project|Wiederholen'] },
    { name: 'Planung', small: ['Ab Start', 'Bis Ende'] },
    { name: 'Projekt', big: ['Team', 'Einstellungen'],
    },
    { name: 'Basisplan', small: ['Basisplan festhalten~Basisplan neu festhalten', 'Basisplan entfernen', 'Basisplan zeigen'] },
    { name: 'Ansichten', big: ['Übersicht', 'Gantt', 'Liste', 'Board'], small: ['project|Kalender', 'Auslastung'] },
    { name: 'Zeitraum', big: ['Heute'], small: ['Zurück', 'Weiter', 'Tage', 'project|Wochen', 'Monate', 'Quartale', 'Alles zeigen'] },
    { name: 'Anzeige', small: ['Kritischer Pfad', 'Spalten'] },
    { name: 'Bereiche', big: ['Projektliste'] },
  ],
  notes: [
    { name: 'Neu', big: ['Neue Notiz'], small: ['Neuer Ordner', 'Rezept aus Link~Lädt …', 'Rezept aus Foto', 'Rezepte suchen'] },
    { name: 'Löschen', big: ['Löschen~Endgültig löschen'], small: ['Archivieren', 'Wiederherstellen'] },
    { name: 'Bearbeiten', small: ['Wichtig', 'Farbe', 'Verschieben', 'Versionen', 'Auswahl aufheben'] },
    { name: 'Übertragen', small: ['Teilen', 'Als Haftnotiz', 'Im Chat', 'Termin erstellen'] },
    // Aus dem Editor der geöffneten Notiz, steht deshalb immer in einer eigenen Gruppe
    { name: 'Einfügen', big: ['Anhängen'] },
    { name: 'Datenbank', big: ['Datenbank'], small: ['Abgleichen'] },
    { name: 'Anzeige', big: ['Karten'], small: ['Vorschau­text', 'Sortieren'] },
    { name: 'Bereiche', big: ['Ordnerbereich'] },
    { name: 'Einstellungen', big: ['Notiz­einstellungen', 'Menüband'] },
  ],
  journal: [
    { name: 'Neu', big: ['Neuer Eintrag'] },
    { name: 'Einträge', small: ['Auswählen', 'Verschieben …', 'Suche speichern'] },
    { name: 'Tagebuch', big: ['Neues Tagebuch'], small: ['Teilen', 'Umbenennen', 'In den Tresor verschieben~Aus dem Tresor holen', 'Löschen~Nicht mehr anzeigen'] },
    { name: 'Austausch', small: ['Importieren', 'Exportieren', 'Drucken'] },
    { name: 'Ansichten', big: ['Zeitleiste', 'Kalender', 'Medien'], small: ['Heute vor …', 'Stimmung', 'Atlas', 'Buch'] },
    { name: 'Anzeige', big: ['Kacheln'] },
    { name: 'Bereiche', big: ['Ordnerbereich'] },
  ],
  chat: [
    { name: 'Neu', big: ['Neue Unterhaltung'] },
    { name: 'Unterhaltung', big: ['Mitglieder'], small: ['Stummschalten~Benachrichtigungen an', 'Standort anfragen', 'Exportieren', 'Ausblenden~Gruppe verlassen', 'Umbenennen', 'Farbe', 'Gruppenräume'] },
    { name: 'Einstellungen', big: ['Pukki', 'Einstellungen'] },
    { name: 'Anzeige', big: ['Nur ungelesene'] },
    { name: 'Bereiche', big: ['Unterhaltungen', 'Infobereich'] },
  ],
  tasks: [
    { name: 'Neu', big: ['Neue Aufgabe~list|Neuer Eintrag'], small: ['Neue Liste'] },
    { name: 'Aufgabe', big: ['Erledigt~Nicht erledigt'], small: ['Wichtig', 'Löschen'] },
    { name: 'Einkauf', big: ['Abgehakte löschen'], small: ['Zurücksetzen', 'Abteilungen~Kategorien', 'Vorschläge importieren'] },
    { name: 'Austausch', big: ['Als Tabelle öffnen'] },
    { name: 'Anzeige', big: ['Board'], small: ['Sortieren', 'Abgehakte', 'Erledigte zeigen'] },
    { name: 'Bereiche', big: ['Ordnerbereich'] },
  ],
  calendar: [
    { name: 'Neu', big: ['Neuer Termin'] },
    { name: 'Zeitraum', big: ['Heute'] },
    { name: 'Ansichten', big: ['Tag', 'Arbeitswoche~Arbeits­woche', 'Woche', 'Monat', 'Liste'] },
    { name: 'Kalender', big: ['Kalender hinzufügen'], small: ['Kalender abonnieren', 'Als Tabelle öffnen'] },
    { name: 'Essensplan', big: ['Essensplan'], small: ['Zutaten auf die Einkaufsliste'] },
    { name: 'Suchergebnis', big: ['Alle markieren~Markierung aufheben'], small: ['Erinnerung setzen …'] },
    { name: 'Anzeige', big: ['Zeitraster'], small: ['Kalender­wochen', 'Fällige Aufgaben'] },
    { name: 'Bereiche', big: ['Ordnerbereich'] },
  ],
  people: [
    { name: 'Neu', big: ['Neuer Kontakt'], small: ['Neues Adressbuch'] },
    { name: 'Kontakt', big: ['Bearbeiten'], small: ['contact|E-Mail', 'VIP'] },
    { name: 'Löschen', big: ['Löschen'] },
    { name: 'Austausch', small: ['Importieren', 'Exportieren', 'Als Tabelle öffnen'] },
    { name: 'Anzeige', big: ['Sortieren'] },
    { name: 'Bereiche', big: ['Ordnerbereich'] },
  ],
  audio: [
    { name: 'Wiedergabe', big: ['Alle abspielen'], small: ['Zufällig abspielen', 'Zur Warteschlange'] },
    { name: 'Playlist', big: ['Neue Playlist'], small: ['Zur Playlist', 'Playlist umbenennen', 'Playlist löschen'] },
    { name: 'Warteschlange', big: ['Warteschlange'], small: ['Als Playlist speichern', 'Warteschlange leeren'] },
    { name: 'Bereiche', big: ['Ordnerbereich'] },
    { name: 'Anzeige', big: ['Liste', 'Kacheln'] },
    { name: 'Ordner', big: ['Audiothek-Ordner'] },
  ],
  shots: [
    { name: 'Neu', big: ['Neuer Screenshot'] },
    { name: 'Bearbeiten', big: ['Bearbeiten'], small: ['Bild kopieren'] },
    { name: 'Löschen', big: ['Löschen'] },
    { name: 'Öffnen', big: ['Ordner öffnen'], small: ['Im Explorer zeigen'] },
  ],
  helpdesk: [
    { name: 'Neu', big: ['Neues Ticket', 'Neuer Eintrag', 'Neue Checkliste', 'Neuer Artikel', 'Neuer Textbaustein'], small: ['Mitgelieferte übernehmen', 'Aus der Hilfe übernehmen'] },
    { name: 'Ticket', big: ['Erledigt'], small: ['Zuweisen', 'Zustand'] },
    { name: 'Bearbeiten', big: ['Bearbeiten'] },
    { name: 'Anzeige', big: ['Neueste oben', 'Aktualisieren'] },
  ],
  headlines: [
    { name: 'Quelle', big: ['Quelle hinzufügen'], small: ['Umbenennen', 'Entfernen', 'Nach oben', 'Nach unten'] },
    { name: 'Artikel', big: ['Leseansicht'], small: ['Original öffnen', 'Zurück zur Liste'] },
    { name: 'Bewertung', big: ['Passt', 'Passt nicht'], small: ['Stichwörter'] },
    { name: 'Bereiche', big: ['Abschnittsleiste'] },
    { name: 'Anzeige', big: ['Liste', 'Kacheln'], small: ['Große Zeilen', 'Nach Themen', 'Aktualisieren'] },
    { name: 'Filter', big: ['Werbefilter'] },
  ],
  dashboard: [
    { name: 'Anpassen', big: ['Anpassen~Fertig'], small: ['Abbrechen', 'Widget hinzufügen', 'Hintergrund', 'Zurücksetzen'] },
    { name: 'Anzeige', big: ['Aktualisieren'] },
  ],
}

const merged = new Map<string | undefined, RibbonGroupDef[][]>([[undefined, [general]]])
export function ribbonTables(area?: string): RibbonGroupDef[][] {
  const known = area !== undefined && areas[area] ? area : undefined
  if (!merged.has(known)) merged.set(known, [areas[known!], general])
  return merged.get(known)!
}

/** Gruppen eines Plugins (SDK: ribbonGroups); gelten für alle Befehle in seinem Menüband. `text` übersetzt mit der Sprachdatei des Plugins. */
export function ribbonGroups(area: string, defs: RibbonGroupDef[], text?: Text) {
  areas[area] = defs
  if (text) texts.set(area, text)
  merged.delete(area)
}
type Text = (de: string) => string
const texts = new Map<string, Text>()
/** Übersetzung der Beschriftungen eines Bereichs; ohne Eintrag gilt die des Kerns. */
export const ribbonText = (area?: string) => area === undefined ? undefined : texts.get(area)
/** Für die Prüfung im Test */
export const allRibbonTables = (): [string, RibbonGroupDef[]][] => [['', general], ...Object.entries(areas)]
