// Eigener Thread für die Suche (findGuard.ts). Der Text wird nur durchsucht, nie ausgeführt.
import type { EditorState } from '@codemirror/state'
import { collect, type Find, scanState, type Want } from './findRun.ts'

let state: EditorState | null = null
const post = (m: unknown, move: Transferable[] = []) => (self as unknown as { postMessage(m: unknown, move: Transferable[]): void }).postMessage(m, move)
self.onmessage = (e: MessageEvent<{ id: number; text?: string; find: Find; want: Want }>) => {
  const { id, text, find, want } = e.data
  // Der Text kommt nur mit, wenn er sich seit dem letzten Lauf geändert hat
  if (text !== undefined) state = scanState(text)
  const r = state ? collect(state, find, want) : { n: 0 }
  post({ id, ...r }, r.at ? [r.at.buffer] : [])
}
post({ ready: true })
