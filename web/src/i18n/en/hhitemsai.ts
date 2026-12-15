// Englische Texte: Inventar, Vorschläge aus Fotos (Kennung hhitemsai; web/src/household/InventoryRecognize.tsx, InventoryDialogs.tsx,
// Verwaltung und Meldungen von DmOffice.Server/Household/HouseholdInventoryAi.cs).
export const hhitemsai: Record<string, string> = {
  'Aus Foto erkennen …': 'Recognize from photo …',
  'Foto hochladen …': 'Upload photo …',
  'Foto aus Meine Dateien wählen': 'Choose photo from My files',
  'Wird beim Speichern als Foto verknüpft: {list}': 'Will be linked as a photo when saving: {list}',
  'Nicht verknüpfen': 'Do not link',
  'Felder aus Foto vorschlagen': 'Suggest fields from photo',
  'Vorschläge gibt es, sobald der Gegenstand ein Foto hat.': 'Suggestions are available once the item has a photo.',
  'Vorschläge aus Fotos': 'Suggestions from photos',
  'Fotos werden vorbereitet': 'Preparing photos',
  'Die KI wertet die Fotos aus': 'The AI is analysing the photos',
  'Vorschläge werden eingetragen': 'Filling in suggestions',
  'Ausgewählte Vorschläge werden in die Felder übernommen. Leere Felder sind vorausgewählt.':
    'Selected suggestions are copied into the fields. Empty fields are preselected.',
  'Eigenschaft „{name}“': 'Property “{name}”',
  '„{name}“ (neue Kategorie)': '“{name}” (new category)',
  'Die KI hat auf den Fotos keine weiteren Angaben erkannt. Fotos vom Typenschild oder vom Kaufbeleg können weitere Angaben enthalten.':
    'The AI did not recognize any further details in the photos. Photos of the rating plate or the receipt can contain more details.',
  'Im Inventar kann die KI aus Fotos eines Gegenstands, seines Typenschilds oder eines Kaufbelegs Angaben wie Name, Kategorie, Hersteller, Modell und Seriennummer vorschlagen.':
    'In the inventory, the AI can suggest details such as name, category, manufacturer, model and serial number from photos of an item, its rating plate or a receipt.',
  'Inventar, Vorschläge aus Fotos: eine verkleinerte Kopie der gewählten Fotos und die Liste der Inventar-Kategorien.':
    'Inventory, suggestions from photos: a reduced copy of the selected photos and the list of inventory categories.',
  // Meldungen des Servers
  'Bitte ein Foto schicken.': 'Please send a photo.',
  'Bitte ein Foto wählen.': 'Please choose a photo.',
  'Bitte höchstens 4 Fotos wählen.': 'Please choose at most 4 photos.',
  'Die Datei wurde nicht gefunden.': 'The file was not found.',
  'Die KI konnte das Foto gerade nicht auswerten. Bei einem eigenen KI-Dienst braucht es ein Modell, das Bilder versteht.':
    'The AI could not analyse the photo right now. A custom AI service needs a model that understands images.',
  'Der Gegenstand hat noch kein Foto.': 'The item does not have a photo yet.',
  'Vorschläge gibt es nur aus Fotos.': 'Suggestions are only available from photos.',
  'Das Foto ließ sich nicht lesen. Bitte ein Bild (JPG, PNG, HEIC) wählen.': 'The photo could not be read. Please choose an image (JPG, PNG, HEIC).',
  'Die Antwort der KI ließ sich nicht lesen. Bitte noch einmal versuchen.': 'The AI’s answer could not be read. Please try again.',
  'KI ist im Haushalt deaktiviert. Sie lässt sich in der Verwaltung unter Apps › Haushalt aktivieren.':
    'AI is disabled in the household. It can be enabled in Administration under Apps › Household.',
}
