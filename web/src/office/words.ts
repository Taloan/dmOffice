// Was in den Office-Editoren gleich heißt: Tasten, Speicherstand und wiederkehrende Texte. Die Texte sind deutsche Schlüssel für t().
// Ohne Browser, damit die Tests alles direkt lesen; die Tasten in der Sprache der Oberfläche schreibt keyTip.ts.

/** Tasten der gemeinsamen Befehle, in der Schreibweise deutscher Tastaturen. Namen wie in ribbon/commands.ts */
export const KEYS = {
  paste: 'Strg+V', cut: 'Strg+X', copy: 'Strg+C', bold: 'Strg+B', italic: 'Strg+I', underline: 'Strg+U', strike: 'Strg+Umschalt+X', find: 'Strg+F', link: 'Strg+K',
  undo: 'Strg+Z', redo: 'Strg+Y', save: 'Strg+S', print: 'Strg+P', paint: 'Strg+Alt+C',
} as const
/** Die davon, die einen Platz im gemeinsamen Menüband haben */
export const RIBBON_KEYS = (({ paste, cut, copy, bold, italic, underline, strike, find, link, paint }) => ({ paste, cut, copy, bold, italic, underline, strike, find, link, paint }))(KEYS)

export const SAVED = 'Gespeichert', SAVING = 'Wird gespeichert …', SAVE_SOON = 'Wird gleich gespeichert', UNSAVED = 'Nicht gespeichert', SAVE_NOW = 'Jetzt speichern'
/** Was neben „Jetzt speichern“ steht, solange etwas offen ist: Ohne automatisches Speichern (manual) kommt nichts von selbst */
export const unsavedText = (state: string, manual: boolean) => state === 'error' || manual ? UNSAVED : SAVE_SOON

/** Der Browser liest die Zwischenablage nicht aus */
export const PASTE_BLOCKED = 'Der Browser gibt die Zwischenablage nicht frei. Mit Strg+V lässt sich der Inhalt einfügen.'
/** Größe einer neuen Tabelle; dazu r und c für t() */
export const gridText = (r: number, c: number) => r === 1 ? c === 1 ? '1 Zeile, 1 Spalte' : '1 Zeile, {c} Spalten' : c === 1 ? '{r} Zeilen, 1 Spalte' : '{r} Zeilen, {c} Spalten'
/** Zeilenabstand als Vielfaches, immer mit Nachkommastelle: 1,0 oder 1,15 */
export const lineText = (v: number, locale: string) => v.toLocaleString(locale, { minimumFractionDigits: 1 })
