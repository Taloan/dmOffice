// [feature:officeribbon]
// Die Office-Editoren als Ganzes außerhalb des Browsers: Einstieg für das Bündel, das tests/officeModules.test.ts baut
import { FluentProvider, webLightTheme } from '@fluentui/react-components'
import { EditorState, Selection } from 'prosemirror-state'
import { act, type ReactElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppProvider } from '../src/App'
import DmDocEditor from '../src/office/doc/DmDocEditor'
import { docRibbon } from '../src/office/doc/docRibbon'
import { useTones } from '../src/office/doc/look'
import { useParts } from '../src/office/doc/parts'
import { schema } from '../src/office/doc/schema.ts'
import type { Mod, TabId } from '../src/office/ribbon/layout.ts'
import TableEditor from '../src/office/TableEditor'


export { act }
const app = { me: { id: 1, userName: 'test', displayName: 'Test', isAdmin: false, modules: [], features: [], prefs: {} }, notify: () => { }, fail: () => { }, refreshMe: () => { }, undoable: () => { } } as unknown as Parameters<typeof AppProvider>[0]['value']
export async function openModule(host: HTMLElement, mod: Mod, io: unknown, write = true) {
  const root = createRoot(host), none = () => { }
  const el: Partial<Record<Mod, () => ReactElement>> = {
    doc: () => <DmDocEditor path="Test.dmdoc" write={write} onClose={none} />, sheet: () => <TableEditor path="Test.dmtable" write onClose={none} />,
  }
  await act(async () => { root.render(<FluentProvider theme={webLightTheme}><AppProvider value={app}>{el[mod]!()}</AppProvider></FluentProvider>) })
  return { end: () => act(async () => { root.unmount() }) }
}
/** Nur das Menüband des Dokuments, die Schreibmarke steht in einer Tabelle; band: Dort ist gerade eine Kopf- oder Fußzeile offen */
export async function openDocBar(host: HTMLElement, band: boolean) {
  const root = createRoot(host), none = () => { }
  const { table, table_row, table_cell } = schema.nodes, doc = schema.nodes.doc.create(null, [table.create(null, [table_row.create(null, [table_cell.createAndFill()!])])]), state = EditorState.create({ doc, selection: Selection.atStart(doc) })
  const Bar = () => {
    const tone = useTones(), p = useParts(tone), [tab, setTab] = useState<TabId>('start')
    const x = docRibbon({
      groups: band ? { band: <button>Schließen</button> } : {}, p, tone, state, tab, onTab: setTab, run: none, focus: none, kinds: [['paragraph', 'Standard', {}]], kind: 'paragraph', onKind: none,
      view: { paged: true, setPaged: none, zoom: 1, setZoom: none, fit: 1, phone: false }, onConvert: none, calc: false, onCalcEnd: none,
    })
    return <>{x.tabs}{x.bar}</>
  }
  await act(async () => { root.render(<FluentProvider theme={webLightTheme}><Bar /></FluentProvider>) })
  return { end: () => act(async () => { root.unmount() }) }
}
// [/feature:officeribbon]
