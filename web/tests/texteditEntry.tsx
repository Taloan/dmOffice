// Texteditor außerhalb des Browsers zeichnen: Einstieg für das Bündel, das tests/texteditUi.test.ts baut
import '../src/i18n' // zuerst, wie in main.tsx
import { FluentProvider, webLightTheme } from '@fluentui/react-components'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { currentPrefs, PrefsContext } from '../src/prefs'
import TextEditor from '../src/textedit/TextEditor'

export { act }
export { EditorView } from '@codemirror/view'
export async function openEditor(host: HTMLElement, path: string, write = true, /** Einstellungen des Texteditors */ textEdit?: object) {
  const root = createRoot(host), seen = { closed: false }, prefs = { prefs: { ...currentPrefs, ...(textEdit ? { textEdit } : {}) } as typeof currentPrefs, update: () => {} }
  const show = (w: boolean) => act(async () => { root.render(<FluentProvider theme={webLightTheme}><PrefsContext.Provider value={prefs}><TextEditor path={path} name={path} write={w} onClose={() => { seen.closed = true }} /></PrefsContext.Provider></FluentProvider>) })
  await show(write)
  return { seen, /** Schreibrecht während des Bearbeitens geben oder nehmen */ show, end: () => act(async () => { root.unmount() }) }
}
