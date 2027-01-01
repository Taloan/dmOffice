// Kopieren aus dem Stand des Editors. Ohne Schreibrecht folgt die Auswahl des Browsers einem gewählten Bild oder Feld nicht, und er kopierte etwas anderes.
import type { EditorView } from 'prosemirror-view'

/** Kopiert, was gewählt ist, so wie Strg+C beim Schreiben. false: nichts gewählt, oder der Browser gibt die Zwischenablage nicht frei */
export function copyNow(view: EditorView): boolean {
  const sel = view.state.selection
  if (sel.empty) return false
  const { dom, text } = view.serializeForClipboard(sel.content())
  let done = false
  const on = (e: ClipboardEvent) => {
    // Kein anderer nimmt das Ereignis an, auch der Browser selbst nicht
    e.preventDefault(); e.stopImmediatePropagation()
    if (!e.clipboardData) return
    e.clipboardData.clearData(); e.clipboardData.setData('text/html', dom.innerHTML); e.clipboardData.setData('text/plain', text); done = true
  }
  window.addEventListener('copy', on, true)
  try { document.execCommand('copy') } finally { window.removeEventListener('copy', on, true) }
  return done
}
