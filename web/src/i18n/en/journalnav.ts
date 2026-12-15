// Tagebuch mit linker Spalte: Tagebücher, gespeicherte Suchen, Schlagwörter, Stimmung, Orte (Kennung journalnav, 2.3; web/src/journal/JournalNav.tsx)
export const journalnav: Record<string, string> = {
  'Sehr schlecht': 'Very bad',
  'Schlecht': 'Bad',
  'Neutral': 'Neutral',
  'Gut': 'Good',
  'Sehr gut': 'Very good',
  'Tagebücher': 'Journals',
  'Gespeicherte Suchen': 'Saved searches',
  'Schlagwörter': 'Tags',
  'Weniger anzeigen': 'Show less',
  'Alle {n} anzeigen': 'Show all {n}',
  'Suche speichern': 'Save search',
  'Suche umbenennen': 'Rename search',
  'Name der Suche': 'Search name',
  'Die gespeicherte Suche „{name}“ löschen? Die Einträge bleiben erhalten.': 'Delete the saved search “{name}”? The entries are kept.',
  'Speichert die aktuelle Suche mit ihren Filtern links unter „Gespeicherte Suchen“. Eine gespeicherte Suche zeigt immer den aktuellen Stand, auch neue Einträge.':
    'Saves the current search and its filters on the left under “Saved searches”. A saved search always shows the current state, including new entries.',
  'Dafür muss eine Suche eingegeben oder ein Filter gewählt sein.': 'This requires a search term or a selected filter.',
  'Dafür muss links ein eigenes Tagebuch gewählt sein.': 'This requires one of your own journals to be selected on the left.',
  'Das Tagebuch dieser Suche ist nicht verfügbar. Liegt es im Tresor, muss der Tresor entsperrt sein.':
    'The journal of this search is not available. If it is in the vault, the vault must be unlocked.',
}
