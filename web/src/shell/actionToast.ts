// [feature:pdfconvert]
// Meldung mit Befehlen, etwa nach dem Anlegen einer Datei: „Öffnen“ und „Speicherort öffnen“. Die Anwendung meldet beim Start an,
// wie sie eine solche Meldung zeigt (App.tsx); Fenster ohne diese Anmeldung zeigen keine, der Aufrufer bleibt dann bei seinem Text.
export interface ToastAction { label: string; run: () => void }
/** Liefert, womit sich die Meldung vorzeitig schließen lässt */
type Show = (title: string, body: string | undefined, actions: ToastAction[]) => () => void

let show: Show | null = null
export const setActionToast = (f: Show | null) => { show = f }
/** null: Hier gibt es keine Meldungen mit Befehlen */
export const actionToast = (...a: Parameters<Show>): (() => void) | null => show ? show(...a) : null
// [/feature:pdfconvert]
