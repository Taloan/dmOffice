// [feature:officeribbon]
// Menüband der Office-Editoren außerhalb des Browsers zeichnen: Einstieg für das Bündel, das tests/officeRibbonUi.test.ts baut
import { FluentProvider, MenuItem, webLightTheme } from '@fluentui/react-components'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { TabId } from '../src/office/ribbon/layout.ts'
import { type Cmds, OfficeRibbon } from '../src/office/ribbon/OfficeRibbon'
import { OfficeTabs } from '../src/office/ribbon/OfficeTabs'

export { act }
/** Eingabefeld eines Reiters, das seinen Wert wie der Name der Tabelle erst übernimmt, wenn der Fokus geht */
function Name() {
  const [text, setText] = useState('Alt')
  return <input aria-label="Name" value={text} onChange={e => setText(e.target.value)} onBlur={() => { saved.name = text }} />
}
export const saved = { name: '' }
const run = () => { }, cmds: Cmds = { bold: { run }, sup: { run, off: true }, spacing: { items: <MenuItem>1,5</MenuItem> }, bullets: { run }, numbers: { run, off: true }, pageSetup: <Name />, find: { run, hint: ' (Strg+F)' }, picture: { run } }
/** Menüband des Dokuments über einem Textfeld; focus setzt die Schreibmarke zurück in den Text */
export async function openRibbon(host: HTMLElement) {
  const root = createRoot(host), text = () => host.querySelector<HTMLElement>('[contenteditable]')!
  const All = () => {
    const [tab, setTab] = useState<TabId>('start')
    return <FluentProvider theme={webLightTheme}><OfficeTabs tabs={[['start', 'Reiter Start'], ['layout', 'Reiter Layout']]} value={tab} onChange={x => setTab(x as TabId)} /><OfficeRibbon mod="doc" tab={tab} onTab={setTab} cmds={cmds} focus={() => text().focus()} /><div contentEditable suppressContentEditableWarning tabIndex={0}>Text</div><input /></FluentProvider>
  }
  await act(async () => { root.render(<All />) })
  return { text, end: () => act(async () => { root.unmount() }) }
}
// [/feature:officeribbon]
