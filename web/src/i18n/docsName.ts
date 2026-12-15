// [feature:modgroups]
// Kennung modgroups (2.3): Das DMS heißt „Dokumente“ (englisch „Documents“). Schlüssel ist der bisherige deutsche Text; t() nimmt
// bei aktivierter Kennung den neuen Text. So bleiben die Aufrufe unverändert, und ohne die Kennung gilt der bisherige Text.

/** Bisheriger deutscher Text → neuer deutscher Text */
export const DOCS_DE: Record<string, string> = {
  '1 Dokument im DMS abgelegt': '1 Dokument in Dokumente abgelegt',
  'Ablage im DMS': 'Ablage in Dokumente',
  'Angehängt wird das Dokument, das die Rolle im DMS innehat. Folgebelege übernehmen das ihres Vorgängers.':
    'Angehängt wird das Dokument, das die Rolle in Dokumente innehat. Folgebelege übernehmen das ihres Vorgängers.',
  'Aus dem DMS': 'Aus Dokumente',
  'Aus dem DMS gebucht. Bitte eine Kategorie zuordnen.': 'Aus Dokumente gebucht. Bitte eine Kategorie zuordnen.',
  'Aus dem DMS wählen …': 'Aus Dokumente wählen …',
  'Aus einem überwachten Ordner übernimmt das DMS neue Dateien selbst. Eine Datei wird übernommen, aus der eigenen Ablage sobald sie fertig gespeichert ist, aus externen Ordnern wenn sie zwei Minuten unverändert liegt. Danach wird sie im Ordner entfernt (in der eigenen Ablage: in den Papierkorb). Aus externen Ordnern nur zum Lesen wird sie nicht entfernt; das DMS merkt sich, was übernommen ist.':
    'Aus einem überwachten Ordner übernimmt dmOffice neue Dateien selbst. Eine Datei wird übernommen, aus der eigenen Ablage sobald sie fertig gespeichert ist, aus externen Ordnern wenn sie zwei Minuten unverändert liegt. Danach wird sie im Ordner entfernt (in der eigenen Ablage: in den Papierkorb). Aus externen Ordnern nur zum Lesen wird sie nicht entfernt; dmOffice merkt sich, was übernommen ist.',
  'Ausgestellte Belege und die Belege zu Einnahmen und Ausgaben als PDF, dazu Einträge, Kunden und Protokoll als Tabellen. Die Belege kommen auch mit, wenn „DMS“ abgewählt ist; liegt einer im Tresor, kommt der Tresor verschlüsselt mit, auch wenn „Dateien“ abgewählt ist.':
    'Ausgestellte Belege und die Belege zu Einnahmen und Ausgaben als PDF, dazu Einträge, Kunden und Protokoll als Tabellen. Die Belege kommen auch mit, wenn „Dokumente“ abgewählt ist; liegt einer im Tresor, kommt der Tresor verschlüsselt mit, auch wenn „Dateien“ abgewählt ist.',
  'Beleg aus dem DMS': 'Beleg aus Dokumente',
  'Beleg im DMS: {title}': 'Beleg in Dokumente: {title}',
  'DMS': 'Dokumente',
  'DMS öffnen': 'Dokumente öffnen',
  'DMS übernehmen': 'Erkannte Angaben übernehmen',
  'DMS überwacht Ordner der in dmOffice eingerichteten Mailkonten und legt Anhänge oder ganze Mails ab, die zu den Filtern passen. Verarbeitete Mails merkt sich die Quelle; beim Ändern der Quelle wird das vergessen, schon Abgelegtes erkennt das DMS am Inhalt.':
    'dmOffice überwacht Ordner der eingerichteten Mailkonten und legt Anhänge oder ganze Mails in Dokumente ab, die zu den Filtern passen. Verarbeitete Mails merkt sich die Quelle; beim Ändern der Quelle wird das vergessen, schon Abgelegtes erkennt dmOffice am Inhalt.',
  'DMS-Prüfung: Titel, Dateiname, Datum, Zuordnungen und Text der geprüften Dokumente.': 'Prüfung in Dokumente: Titel, Dateiname, Datum, Zuordnungen und Text der geprüften Dokumente.',
  'DMS: Dateiname, Absender, Betreff und Text des Dokuments sowie die Liste der Korrespondenten, Dokumenttypen und Tags.':
    'Dokumente: Dateiname, Absender, Betreff und Text des Dokuments sowie die Liste der Korrespondenten, Dokumenttypen und Tags.',
  'DMS: Dokumente verarbeiten': 'Dokumente: Dokumente verarbeiten',
  'DMS: Mailordner dieses Kontos als Quelle ruhen.': 'Dokumente: Mailordner dieses Kontos als Quelle ruhen.',
  'Das DMS lernt aus einem zufälligen Teil der Dokumente mit den Angaben aus paperless und ordnet den Rest ein. Es wird nichts abgelegt und nichts gelernt; der Probelauf lässt sich wiederholen, etwa nach geänderten Zuweisungen.':
    'dmOffice lernt aus einem zufälligen Teil der Dokumente mit den Angaben aus paperless und ordnet den Rest ein. Es wird nichts abgelegt und nichts gelernt; der Probelauf lässt sich wiederholen, etwa nach geänderten Zuweisungen.',
  'Das DMS nimmt PDF, Office-Dateien, Texte, Mails und Bilder auf.': 'Dokumente nimmt PDF, Office-Dateien, Texte, Mails und Bilder auf.',
  'Das bisherige Dokument ist mit dieser Buchung nicht mehr verknüpft, aber noch fixiert. Freigeben hebt die Fixierung auf; danach lässt es sich im DMS ändern oder löschen. Ist es noch mit einer anderen Buchung verknüpft, bleibt es fixiert.':
    'Das bisherige Dokument ist mit dieser Buchung nicht mehr verknüpft, aber noch fixiert. Freigeben hebt die Fixierung auf; danach lässt es sich in Dokumente ändern oder löschen. Ist es noch mit einer anderen Buchung verknüpft, bleibt es fixiert.',
  'Der Beleg erhält seine Nummer und lässt sich danach nicht mehr ändern oder löschen. Eine Kopie wird nach dem Standardprofil im DMS abgelegt und fixiert.':
    'Der Beleg erhält seine Nummer und lässt sich danach nicht mehr ändern oder löschen. Eine Kopie wird nach dem Standardprofil in Dokumente abgelegt und fixiert.',
  'Der Eintrag wird gelöscht. Das Protokoll hält das fest. Ein verknüpfter Beleg bleibt im DMS fixiert.':
    'Der Eintrag wird gelöscht. Das Protokoll hält das fest. Ein verknüpfter Beleg bleibt in Dokumente fixiert.',
  'Die Abweichungen stehen im DMS unter „Abweichung von paperless“, mit beiden Angaben nebeneinander.':
    'Die Abweichungen stehen in Dokumente unter „Abweichung von paperless“, mit beiden Angaben nebeneinander.',
  'Die Inbox ist leer. Belege kommen aus Mail, Dateien und DMS („In den Haushalt“), über Mailregeln oder über „Hochladen“ im Menüband, auch mehrere auf einmal.':
    'Die Inbox ist leer. Belege kommen aus Mail, Dateien und Dokumente („In den Haushalt“), über Mailregeln oder über „Hochladen“ im Menüband, auch mehrere auf einmal.',
  'Die ganze Mail wird als PDF abgelegt (Kopf, Text, Liste der Anhänge, PDF-Anhänge angefügt); das .eml bleibt als Original im DMS.':
    'Die ganze Mail wird als PDF abgelegt (Kopf, Text, Liste der Anhänge, PDF-Anhänge angefügt); das .eml bleibt als Original in Dokumente.',
  'Die zum Vergleich gemerkten Angaben aus paperless werden gelöscht. Die Dokumente und ihre Einordnung im DMS bleiben.':
    'Die zum Vergleich gemerkten Angaben aus paperless werden gelöscht. Die Dokumente und ihre Einordnung bleiben.',
  'Diese Mail oder Anhänge daraus liegen im DMS ({n}).': 'Diese Mail oder Anhänge daraus liegen in Dokumente ({n}).',
  'Dokument aus dem DMS': 'Dokument aus Dokumente',
  'Dokument aus dem DMS hinzufügen': 'Dokument aus Dokumente hinzufügen',
  'Dokument im DMS': 'Dokument in Dokumente',
  'Dokument im DMS von {user}': 'Dokument von {user} in Dokumente',
  'Ein Ablageprofil legt fest, in welchem Ordner und unter welchem Namen DMS ein Dokument ablegt: in der Dateiablage, im Tresor oder in einem externen Ordner. Jede Quelle wählt ein Ablageprofil; beim Hochladen ist das als Standard markierte vorbelegt. Zielordner von Ablageprofilen werden aus der Galerie ausgenommen.':
    'Ein Ablageprofil legt fest, in welchem Ordner und unter welchem Namen ein Dokument abgelegt wird: in der Dateiablage, im Tresor oder in einem externen Ordner. Jede Quelle wählt ein Ablageprofil; beim Hochladen ist das als Standard markierte vorbelegt. Zielordner von Ablageprofilen werden aus der Galerie ausgenommen.',
  'Gibt es zum Absender noch keinen Korrespondenten, legt das DMS einen mit der Zuweisung „Absender“ an.':
    'Gibt es zum Absender noch keinen Korrespondenten, wird einer mit der Zuweisung „Absender“ angelegt.',
  'Gleichnamige Einträge im DMS werden weiterverwendet. Abgewählte Einträge kommen nicht mit.':
    'Gleichnamige Einträge in Dokumente werden weiterverwendet. Abgewählte Einträge kommen nicht mit.',
  'Grundlage aus dem DMS': 'Grundlage aus Dokumente',
  'Im DMS abgelegt ({n})': 'In Dokumente abgelegt ({n})',
  'Im DMS gibt es noch keine Rollen.': 'In Dokumente gibt es noch keine Rollen.',
  'Im DMS zeigen': 'In Dokumente zeigen',
  'Ins DMS': 'In Dokumente',
  'Ins DMS ablegen': 'In Dokumente ablegen',
  'Ins DMS aufnehmen': 'In Dokumente aufnehmen',
  'Jeder ausgestellte Beleg wird als PDF ins DMS kopiert und dort fixiert. Hier lässt sich je Belegart festlegen, welchen Dokumenttyp und welche Tags er dort bekommt. Korrespondent ist der Kunde; fehlt er im DMS, wird er angelegt.':
    'Jeder ausgestellte Beleg wird als PDF in Dokumente kopiert und dort fixiert. Je Belegart lässt sich festlegen, welchen Dokumenttyp und welche Tags er dort bekommt. Korrespondent ist der Kunde; fehlt er in Dokumente, wird er angelegt.',
  'Jedes Dokument erhält die Namen der Ordner, in denen es liegt, als Tag, Korrespondent oder Dokumenttyp. Fehlende Einträge legt das DMS an. Beim Korrespondenten und Dokumenttyp gilt der innerste Ordner. Unterordner, die nach dem Übernehmen leer sind, werden gelöscht.':
    'Jedes Dokument erhält die Namen der Ordner, in denen es liegt, als Tag, Korrespondent oder Dokumenttyp. Fehlende Einträge werden angelegt. Beim Korrespondenten und Dokumenttyp gilt der innerste Ordner. Unterordner, die nach dem Übernehmen leer sind, werden gelöscht.',
  'Kursiv: vom DMS gesetzt, noch nicht bestätigt.': 'Kursiv: automatisch gesetzt, noch nicht bestätigt.',
  'Neue Dateien übernimmt das DMS sofort, sobald sie fertig gespeichert sind.': 'Neue Dateien werden sofort übernommen, sobald sie fertig gespeichert sind.',
  'Quellen legen, was sie finden, in die Warteschlange vom DMS; verarbeitet und abgelegt wird nach dem Ablageprofil der Quelle.':
    'Quellen legen, was sie finden, in die Warteschlange des Moduls Dokumente; verarbeitet und abgelegt wird nach dem Ablageprofil der Quelle.',
  'Scans und Bilder werden als durchsuchbare PDF/A abgelegt; das Original bleibt im DMS abrufbar.':
    'Scans und Bilder werden als durchsuchbare PDF/A abgelegt; das Original bleibt in Dokumente abrufbar.',
  'Seine Einbindungen in Dateien ({n}) entfallen; was sie verwendet (Galerie, Audiothek, Importprofile, DMS, Datenexport), wird abgeschaltet.':
    'Seine Einbindungen in Dateien ({n}) entfallen; was sie verwendet (Galerie, Audiothek, Importprofile, Dokumente, Datenexport), wird abgeschaltet.',
  'Zielordner unter Dateien ausblenden: Die Ordner darin legt das DMS selbst an. Über WebDAV und Synchronisierungsprogramme bleibt der Ordner sichtbar.':
    'Zielordner unter Dateien ausblenden: Die Ordner darin legt dmOffice selbst an. Über WebDAV und Synchronisierungsprogramme bleibt der Ordner sichtbar.',
  'Zu jeder Rolle gibt es im gesamten DMS genau ein geltendes Dokument, etwa das aktuelle Testament. Bekommt ein anderes Dokument die Rolle, bleibt das bisherige als frühere Version erhalten.':
    'Zu jeder Rolle gibt es in ganz Dokumente genau ein geltendes Dokument, etwa das aktuelle Testament. Bekommt ein anderes Dokument die Rolle, bleibt das bisherige als frühere Version erhalten.',
  '{n} Dokumente im DMS abgelegt': '{n} Dokumente in Dokumente abgelegt',
  '{text} Die Kopie erscheint beim nächsten Entsperren des Tresors im DMS, dort noch nicht fixiert. Das PDF steht hier bereit.':
    '{text} Die Kopie erscheint beim nächsten Entsperren des Tresors in Dokumente, dort noch nicht fixiert. Das PDF steht hier bereit.',
  '{text} Im DMS wurde keine Kopie angelegt. Das PDF steht hier weiterhin bereit.': '{text} In Dokumente wurde keine Kopie angelegt. Das PDF steht hier weiterhin bereit.',
  'Übernimmt Dokumente aus einem Export von paperless-ngx (document_exporter: Originale, Archivfassungen, manifest.json). Korrespondenten, Dokumenttypen und Tags kommen mit Namen, Farbe und Zuweisung. Wer, was und welches Thema bestimmt das DMS selbst; die Angaben aus paperless bleiben zum Vergleich, damit sich falsche Zuordnungen in paperless und Schwächen der Erkennung zeigen. Gelernt wird erst aus dem, was in der Inbox bestätigt wird.':
    'Übernimmt Dokumente aus einem Export von paperless-ngx (document_exporter: Originale, Archivfassungen, manifest.json). Korrespondenten, Dokumenttypen und Tags kommen mit Namen, Farbe und Zuweisung. Wer, was und welches Thema bestimmt dmOffice selbst; die Angaben aus paperless bleiben zum Vergleich, damit sich falsche Zuordnungen in paperless und Schwächen der Erkennung zeigen. Gelernt wird erst aus dem, was in der Inbox bestätigt wird.',
  '„{name}“ im DMS abgelegt': '„{name}“ in Dokumente abgelegt',
  '„{name}“ ist schon im DMS': '„{name}“ ist schon in Dokumente',
  '„{name}“ ist zu groß für das DMS (höchstens 200 MB je Datei).': '„{name}“ ist zu groß für Dokumente (höchstens 200 MB je Datei).',
  // Meldungen vom Server (tError)
  'Ein Dokument aus dem DMS gibt es nicht mehr.': 'Ein Dokument aus Dokumente gibt es nicht mehr.',
  'Das DMS ist für diesen Benutzer nicht verfügbar.': 'Dokumente ist für diesen Benutzer nicht verfügbar.',
  'In diesem Ordner kann das DMS nichts ablegen.': 'In diesem Ordner lässt sich nichts ablegen.',
  'Der externe Ordner ist nur zum Lesen freigegeben; dort kann das DMS nichts ablegen.': 'Der externe Ordner ist nur zum Lesen freigegeben; dort lässt sich nichts ablegen.',
  'Aus diesem Ordner kann das DMS nichts übernehmen.': 'Aus diesem Ordner lässt sich nichts übernehmen.',
  'Im serverweiten Buch lassen sich keine Dokumente aus dem DMS verknüpfen.': 'Im serverweiten Buch lassen sich keine Dokumente aus Dokumente verknüpfen.',
}

/** Bisheriger deutscher Text → neuer englischer Text */
export const DOCS_EN: Record<string, string> = {
  '1 Dokument im DMS abgelegt': '1 document filed in Documents',
  'Ablage im DMS': 'Filing in Documents',
  'Angehängt wird das Dokument, das die Rolle im DMS innehat. Folgebelege übernehmen das ihres Vorgängers.':
    'The document holding the role in Documents is attached. Follow-up documents take the one of their predecessor.',
  'Aus dem DMS': 'From Documents',
  'Aus dem DMS gebucht. Bitte eine Kategorie zuordnen.': 'Booked from Documents. Please assign a category.',
  'Aus dem DMS wählen …': 'Choose from Documents …',
  'Aus einem überwachten Ordner übernimmt das DMS neue Dateien selbst. Eine Datei wird übernommen, aus der eigenen Ablage sobald sie fertig gespeichert ist, aus externen Ordnern wenn sie zwei Minuten unverändert liegt. Danach wird sie im Ordner entfernt (in der eigenen Ablage: in den Papierkorb). Aus externen Ordnern nur zum Lesen wird sie nicht entfernt; das DMS merkt sich, was übernommen ist.':
    'dmOffice takes over new files from a watched folder by itself. A file is taken over from your own storage as soon as it is completely saved, from external folders once it has been unchanged for two minutes. After that it is removed from the folder (in your own storage: to the trash). From read-only external folders it is not removed; dmOffice remembers what has been taken over.',
  'Ausgestellte Belege und die Belege zu Einnahmen und Ausgaben als PDF, dazu Einträge, Kunden und Protokoll als Tabellen. Die Belege kommen auch mit, wenn „DMS“ abgewählt ist; liegt einer im Tresor, kommt der Tresor verschlüsselt mit, auch wenn „Dateien“ abgewählt ist.':
    'Issued documents and the receipts for income and expenses as PDF, plus entries, customers and log as tables. The receipts are included even if “Documents” is deselected; if one is in the vault, the vault is included encrypted, even if “Files” is deselected.',
  'Beleg aus dem DMS': 'Receipt from Documents',
  'Beleg im DMS: {title}': 'Receipt in Documents: {title}',
  'DMS': 'Documents',
  'DMS öffnen': 'Open Documents',
  'DMS übernehmen': 'Keep detected details',
  'DMS überwacht Ordner der in dmOffice eingerichteten Mailkonten und legt Anhänge oder ganze Mails ab, die zu den Filtern passen. Verarbeitete Mails merkt sich die Quelle; beim Ändern der Quelle wird das vergessen, schon Abgelegtes erkennt das DMS am Inhalt.':
    'dmOffice watches folders of the mail accounts set up and files attachments or whole emails that match the filters in Documents. The source remembers processed emails; this is forgotten when the source is changed, and dmOffice recognizes documents already filed by their content.',
  'DMS-Prüfung: Titel, Dateiname, Datum, Zuordnungen und Text der geprüften Dokumente.': 'Check in Documents: title, file name, date, assignments and text of the checked documents.',
  'DMS: Dateiname, Absender, Betreff und Text des Dokuments sowie die Liste der Korrespondenten, Dokumenttypen und Tags.':
    'Documents: file name, sender, subject and text of the document, plus the list of correspondents, document types and tags.',
  'DMS: Dokumente verarbeiten': 'Documents: process documents',
  'DMS: Mailordner dieses Kontos als Quelle ruhen.': 'Documents: mail folders of this account used as sources are paused.',
  'Das DMS lernt aus einem zufälligen Teil der Dokumente mit den Angaben aus paperless und ordnet den Rest ein. Es wird nichts abgelegt und nichts gelernt; der Probelauf lässt sich wiederholen, etwa nach geänderten Zuweisungen.':
    'dmOffice learns from a random part of the documents with the details from paperless and classifies the rest. Nothing is filed and nothing is learned; the trial run can be repeated, for example after changing assignments.',
  'Das DMS nimmt PDF, Office-Dateien, Texte, Mails und Bilder auf.': 'Documents takes PDF, Office files, texts, emails and images.',
  'Das bisherige Dokument ist mit dieser Buchung nicht mehr verknüpft, aber noch fixiert. Freigeben hebt die Fixierung auf; danach lässt es sich im DMS ändern oder löschen. Ist es noch mit einer anderen Buchung verknüpft, bleibt es fixiert.':
    'The previous document is no longer linked to this entry but is still locked. Releasing removes the lock; it can then be changed or deleted in Documents. If it is still linked to another entry, it stays locked.',
  'Der Beleg erhält seine Nummer und lässt sich danach nicht mehr ändern oder löschen. Eine Kopie wird nach dem Standardprofil im DMS abgelegt und fixiert.':
    'The document receives its number and can no longer be changed or deleted. A copy is filed in Documents according to the default profile and locked.',
  'Der Eintrag wird gelöscht. Das Protokoll hält das fest. Ein verknüpfter Beleg bleibt im DMS fixiert.':
    'The entry is deleted and the log records it. A linked receipt stays locked in Documents.',
  'Die Abweichungen stehen im DMS unter „Abweichung von paperless“, mit beiden Angaben nebeneinander.':
    'The differences are listed in Documents under “Differs from paperless”, with both details side by side.',
  'Die Inbox ist leer. Belege kommen aus Mail, Dateien und DMS („In den Haushalt“), über Mailregeln oder über „Hochladen“ im Menüband, auch mehrere auf einmal.':
    'The inbox is empty. Receipts come from Mail, Files and Documents (“To household”), via mail rules or via “Upload” in the ribbon, several at once as well.',
  'Die ganze Mail wird als PDF abgelegt (Kopf, Text, Liste der Anhänge, PDF-Anhänge angefügt); das .eml bleibt als Original im DMS.':
    'The whole email is filed as PDF (header, text, list of attachments, PDF attachments appended); the .eml remains in Documents as the original.',
  'Die zum Vergleich gemerkten Angaben aus paperless werden gelöscht. Die Dokumente und ihre Einordnung im DMS bleiben.':
    'The details from paperless kept for comparison will be deleted. The documents and their classification remain.',
  'Diese Mail oder Anhänge daraus liegen im DMS ({n}).': 'This mail or attachments from it are in Documents ({n}).',
  'Dokument aus dem DMS': 'Document from Documents',
  'Dokument aus dem DMS hinzufügen': 'Add document from Documents',
  'Dokument im DMS': 'Document in Documents',
  'Dokument im DMS von {user}': 'Document of {user} in Documents',
  'Ein Ablageprofil legt fest, in welchem Ordner und unter welchem Namen DMS ein Dokument ablegt: in der Dateiablage, im Tresor oder in einem externen Ordner. Jede Quelle wählt ein Ablageprofil; beim Hochladen ist das als Standard markierte vorbelegt. Zielordner von Ablageprofilen werden aus der Galerie ausgenommen.':
    'A filing profile defines in which folder and under which name a document is filed: in your files, in the vault or in an external folder. Each source selects a filing profile; for uploads, the one marked as default is preselected. Target folders of filing profiles are excluded from the gallery.',
  'Gibt es zum Absender noch keinen Korrespondenten, legt das DMS einen mit der Zuweisung „Absender“ an.':
    'If there is no correspondent for the sender yet, one is created with the assignment “Sender”.',
  'Gleichnamige Einträge im DMS werden weiterverwendet. Abgewählte Einträge kommen nicht mit.':
    'Entries with the same name in Documents are reused. Deselected entries are not imported.',
  'Grundlage aus dem DMS': 'Basis document from Documents',
  'Im DMS abgelegt ({n})': 'Filed in Documents ({n})',
  'Im DMS gibt es noch keine Rollen.': 'There are no roles in Documents yet.',
  'Im DMS zeigen': 'Show in Documents',
  'Ins DMS': 'To Documents',
  'Ins DMS ablegen': 'File in Documents',
  'Ins DMS aufnehmen': 'Add to Documents',
  'Jeder ausgestellte Beleg wird als PDF ins DMS kopiert und dort fixiert. Hier lässt sich je Belegart festlegen, welchen Dokumenttyp und welche Tags er dort bekommt. Korrespondent ist der Kunde; fehlt er im DMS, wird er angelegt.':
    'Every issued document is copied to Documents as a PDF and locked there. The document type and tags it gets there can be set per document kind. The correspondent is the customer; if missing in Documents, it is created.',
  'Jedes Dokument erhält die Namen der Ordner, in denen es liegt, als Tag, Korrespondent oder Dokumenttyp. Fehlende Einträge legt das DMS an. Beim Korrespondenten und Dokumenttyp gilt der innerste Ordner. Unterordner, die nach dem Übernehmen leer sind, werden gelöscht.':
    'Each document receives the names of the folders it is in as tag, correspondent or document type. Missing entries are created. For correspondent and document type, the innermost folder applies. Subfolders left empty after the import are deleted.',
  'Kursiv: vom DMS gesetzt, noch nicht bestätigt.': 'Italic: set automatically, not confirmed yet.',
  'Neue Dateien übernimmt das DMS sofort, sobald sie fertig gespeichert sind.': 'New files are taken over immediately, as soon as they are completely saved.',
  'Quellen legen, was sie finden, in die Warteschlange vom DMS; verarbeitet und abgelegt wird nach dem Ablageprofil der Quelle.':
    'Sources put what they find into the Documents queue; it is processed and filed according to the filing profile of the source.',
  'Scans und Bilder werden als durchsuchbare PDF/A abgelegt; das Original bleibt im DMS abrufbar.':
    'Scans and images are filed as searchable PDF/A; the original remains available in Documents.',
  'Seine Einbindungen in Dateien ({n}) entfallen; was sie verwendet (Galerie, Audiothek, Importprofile, DMS, Datenexport), wird abgeschaltet.':
    'Its folders in Files ({n}) are removed; whatever uses them (gallery, audio library, import profiles, Documents, data export) is switched off.',
  'Zielordner unter Dateien ausblenden: Die Ordner darin legt das DMS selbst an. Über WebDAV und Synchronisierungsprogramme bleibt der Ordner sichtbar.':
    'Hide target folder in Files: dmOffice creates the folders inside it itself. The folder stays visible via WebDAV and sync programs.',
  'Zu jeder Rolle gibt es im gesamten DMS genau ein geltendes Dokument, etwa das aktuelle Testament. Bekommt ein anderes Dokument die Rolle, bleibt das bisherige als frühere Version erhalten.':
    'Each role has exactly one current document in all of Documents, for example the current will. If another document gets the role, the previous one is kept as an earlier version.',
  '{n} Dokumente im DMS abgelegt': '{n} documents filed in Documents',
  '{text} Die Kopie erscheint beim nächsten Entsperren des Tresors im DMS, dort noch nicht fixiert. Das PDF steht hier bereit.':
    '{text} The copy appears in Documents the next time the vault is unlocked, not locked yet. The PDF is available here.',
  '{text} Im DMS wurde keine Kopie angelegt. Das PDF steht hier weiterhin bereit.': '{text} No copy was created in Documents. The PDF remains available here.',
  'Übernimmt Dokumente aus einem Export von paperless-ngx (document_exporter: Originale, Archivfassungen, manifest.json). Korrespondenten, Dokumenttypen und Tags kommen mit Namen, Farbe und Zuweisung. Wer, was und welches Thema bestimmt das DMS selbst; die Angaben aus paperless bleiben zum Vergleich, damit sich falsche Zuordnungen in paperless und Schwächen der Erkennung zeigen. Gelernt wird erst aus dem, was in der Inbox bestätigt wird.':
    'Imports documents from a paperless-ngx export (document_exporter: originals, archive versions, manifest.json). Correspondents, document types and tags come with name, color and assignment. Who, what and which topic is determined by dmOffice itself; the details from paperless are kept for comparison, so that wrong assignments in paperless and weaknesses of the recognition show up. Learning only starts from what is confirmed in the inbox.',
  '„{name}“ im DMS abgelegt': '“{name}” filed in Documents',
  '„{name}“ ist schon im DMS': '“{name}” is already in Documents',
  '„{name}“ ist zu groß für das DMS (höchstens 200 MB je Datei).': '“{name}” is too large for Documents (at most 200 MB per file).',
  // Meldungen vom Server (tError)
  'Ein Dokument aus dem DMS gibt es nicht mehr.': 'A document from Documents no longer exists.',
  'Das DMS ist für diesen Benutzer nicht verfügbar.': 'Documents is not available for this user.',
  'In diesem Ordner kann das DMS nichts ablegen.': 'Nothing can be filed in this folder.',
  'Der externe Ordner ist nur zum Lesen freigegeben; dort kann das DMS nichts ablegen.': 'The external folder is shared read-only; nothing can be filed there.',
  'Aus diesem Ordner kann das DMS nichts übernehmen.': 'Nothing can be taken over from this folder.',
  'Im serverweiten Buch lassen sich keine Dokumente aus dem DMS verknüpfen.': 'Documents from Documents cannot be linked in the server-wide book.',
}
// [/feature:modgroups]
