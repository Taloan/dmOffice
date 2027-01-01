// Rechtsklickmenü und Suchleiste des Dokuments zum Bedienen im Test
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FluentProvider, webLightTheme } from '@fluentui/react-components'
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { DocMenu, type DocMenuProps, useDocMenu } from '../src/office/doc/DocMenu'
import { findKey, findPlugin } from '../src/office/doc/find'
import { aimPlugin } from '../src/office/doc/menuAt'
import { copyNow } from '../src/office/doc/copyNow'
import { useDocFind } from '../src/office/doc/useDocFind'
import { useTones } from '../src/office/doc/look'
import { schema } from '../src/office/doc/schema'
import { FindPanel } from '../src/office/FindPanel'
import { history, redo, undo } from 'prosemirror-history'

// Auswahl und Rückgängig aus demselben Bündel wie der Editor
export { act, copyNow, NodeSelection, TextSelection, undo }
export type Log = [string, unknown?][]
export interface Tools { view: EditorView; find: ReturnType<typeof useDocFind>; /** Schreibrecht geben oder nehmen */ allow: (on: boolean) => void }
function Page({ doc, write: first, log, out }: { doc: unknown; write: boolean; log: Log; out: (t: Tools) => void }) {
  const [may] = useState({ on: first }), write = may.on, tone = useTones(), [, more] = useState(0), [box] = useState(() => ({ current: null as HTMLDivElement | null }))
  const [view] = useState(() => new EditorView(null, {
    editable: () => may.on, state: EditorState.create({ schema, doc: schema.nodeFromJSON(doc), plugins: [findPlugin(), aimPlugin(), history()] }),
    dispatchTransaction(tr) { this.updateState(this.state.apply(tr)); more(n => n + 1) },
  }))
  const at = useState(() => ({ current: view }))[0], menu = useDocMenu(() => view, () => log.push(['back'])), find = useDocFind(at, box, x => log.push(['say', x]), () => log.push(['before']), () => view.focus(), (_d, boxes) => boxes.length ? 'nicht nachverfolgt' : ''), hits = findKey.getState(view.state)!
  out({ view, find, allow: on => { may.on = on; view.setProps({}); more(n => n + 1) } })
  const props: DocMenuProps = {
    at: menu.at, still: menu.still, onClose: menu.close, state: view.state, write, tone, run: c => { c(view.state, view.dispatch, view) }, focus: () => log.push(['focus']),
    onClip: k => log.push([k]), onPaste: () => log.push(['paste']), onLink: () => log.push(['link']), onAlt: () => log.push(['alt']),
    onComment: id => log.push(['comment', id]), // [feature:doccomments]
  }
  return <>
    {find.find.open && <FindPanel find={find.find} n={hits.hits.length} at={hits.now} write={write} free={hits.hits.filter(h => !h.gone).length} onChange={find.change} onStep={find.step} onReplace={find.replace} onHistory={x => (x === 'undo' ? undo : redo)(view.state, view.dispatch)} onClose={find.close} />}
    <div ref={box} {...menu.on}><div ref={e => { if (e && !e.firstChild) e.append(view.dom) }} /></div>
    <DocMenu {...props} />
  </>
}
export async function openPage(doc: unknown, write = true) {
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), log: Log = []
  let tools!: Tools
  await act(async () => root.render(<FluentProvider theme={webLightTheme}><Page doc={doc} write={write} log={log} out={t => { tools = t }} /></FluentProvider>))
  return { log, tools: () => tools, end: async () => { await act(async () => root.unmount()); host.remove() } }
}
