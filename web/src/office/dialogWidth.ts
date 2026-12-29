/** Breite eines Dialogs: höchstens px, auf schmalen Bildschirmen mit Rand an beiden Seiten. Ohne die Angabe zur Breite füllt Fluent dort das ganze Blatt aus. */
export const dialogWidth = (px: number) => ({ maxWidth: px, width: 'calc(100vw - 24px)' })
