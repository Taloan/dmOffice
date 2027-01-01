// Bild oder Diagramm aus einer Tabelle in das Dokument einfügen, während daneben ein PNG für andere Programme liegt
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { EditorState } from 'prosemirror-state'

const { window } = new JSDOM('<!doctype html><body></body>')
for (const k of ['document', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'DOMParser', 'getComputedStyle'] as const) Object.defineProperty(globalThis, k, { value: k === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[k as 'Node'], configurable: true })
Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
Object.defineProperty(globalThis, 'ClipboardEvent', { value: class extends window.Event { clipboardData = null }, configurable: true })
window.document.elementFromPoint ??= () => null
const { EditorView } = await import('prosemirror-view')
const { schema } = await import('../src/office/doc/schema.ts')
const { tableCopy } = await import('../src/office/doc/copyText.ts')

function pasted(html: string, editable = true) {
  const got: string[] = [], v = new EditorView({ mount: document.createElement('div') }, { state: EditorState.create({ doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [tableCopy()] }), editable: () => editable,
    // Wie im Editor: Mit einer Bilddatei im Ereignis gilt sonst nur sie
    handlePaste: (_v, e) => { got.push(e.clipboardData?.files.length ? 'Datei' : 'HTML'); return true } })
  const e = new window.Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'clipboardData', { value: { files: [{ type: 'image/png' }], types: ['text/html', 'Files'], getData: (k: string) => k === 'text/html' ? html : '' } })
  v.dom.dispatchEvent(e as unknown as Event); v.destroy()
  return got.join()
}
test('Kopiertes aus der Tabelle: Es gilt das HTML mit Original oder Daten, nicht das PNG', () => {
  assert.equal(pasted('<div data-w="1"><img data-dmtable="ab1" src="data:image/png;base64,AAAA"></div>'), 'HTML')
  assert.equal(pasted('<img src="data:image/png;base64,AAAA">'), 'Datei')
  assert.equal(pasted('<img data-dmtable="ab1">', false), '')
})
