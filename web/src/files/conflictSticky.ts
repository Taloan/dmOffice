/** Antwort auf einen belegten Namen am Ziel. */
export type Choice = 'replace' | 'rename' | 'skip'

/** Gemerkte Antwort „für alle weiteren“; folderLoss: gegeben auf die Frage, ob ein Ordner samt Inhalt endgültig gelöscht wird. */
export interface Sticky { choice: Choice; folderLoss: boolean }

/** Was der Dialog zum Ersetzen sagen muss: forGood - der bisherige Inhalt ist danach endgültig weg, wholeFolder - der ganze Ordner geht,
 *  nichts wird zusammengeführt. Trifft eins davon zu, ist „Beide behalten“ der hervorgehobene Knopf. */
export const replaceNote = (folder: boolean, noBin: boolean) => ({ forGood: noBin, wholeFolder: folder, keepBoth: folder || noBin })

/**
 * Hat das Ziel keinen Papierkorb? Cryptomator-Tresore nie; der Tresor nur, wenn er in Sanctum liegt (area), dann den von Sanctum;
 * die übrige Ablage, außer sie läuft ohne (ownBin false).
 */
export const lacksBin = (target: string, area: boolean, ownBin: boolean) =>
  target.startsWith('cmv:') || (target.startsWith('tresor:') ? !area : !ownBin)

/** Ersetzen löscht hier einen Ordner samt Inhalt endgültig. noBin: das Ziel hat keinen Papierkorb. */
export const losesFolder = (folder: boolean, noBin: boolean) => folder && noBin

/**
 * Gilt die gemerkte Antwort auch für diesen Eintrag? „Ersetzen“, bei einer Datei gewählt, löscht keinen Ordner samt Inhalt -
 * danach wird eigens gefragt. Null: fragen.
 */
export const stickyFor = (sticky: Sticky | null, folder: boolean, noBin: boolean): Choice | null =>
  !sticky || (sticky.choice === 'replace' && losesFolder(folder, noBin) && !sticky.folderLoss) ? null : sticky.choice
