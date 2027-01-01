// [feature:docchart]
// Diagramm und SmartArt im Text: Anzeige im Editor und Umwandlung in ein Bild für Word.
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Node } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import { type Chart } from '../charts.ts'
import { ChartFace } from '../ChartView'
import { type SmartArt } from '../smartart.ts'
import { SmartArtView } from '../SmartArtView'
import { figuresOf, sourceOf } from './figure.ts'

function face(n: Node, doc: Node, missing: string): JSX.Element {
  const a = n.attrs as { kind: string; def: Chart | SmartArt; table: string; data: string; w: number; h: number }
  if (a.kind === 'smart') return <SmartArtView sa={a.def as SmartArt} w={a.w} h={a.h} />
  const x = sourceOf(doc, a)
  if (!x) return <div style={{ width: a.w, height: a.h, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px dashed #8a8886', color: '#605e5c' }}>{missing}</div>
  const chart = a.table ? (a.def as Chart) : { ...(a.def as Chart), src: (a.def as Chart).src || x.src }
  return <ChartFace chart={chart} sheet={x.sheet} vals={x.vals} w={a.w} h={a.h} />
}

/** Anzeige im Text; Änderungen an der Tabelle zeichnen das Diagramm neu (über die Markierung der Kennzeichnung) */
export const figureView = (missing: string) => (node: Node, view: EditorView): NodeView => {
  const dom = document.createElement('div'); dom.className = 'dm-fig'; dom.contentEditable = 'false'
  const root = createRoot(dom)
  const draw = (n: Node) => root.render(face(n, view.state.doc, missing))
  draw(node)
  return {
    dom,
    update: n => { if (n.type !== node.type) return false; node = n; draw(n); return true },
    ignoreMutation: () => true,
    stopEvent: () => false,
    destroy: () => { queueMicrotask(() => root.unmount()) },
  }
}

const marks = new WeakMap<object, number>()
let counter = 0
/** Markiert jede Abbildung mit dem Stand ihrer Tabelle, damit der Editor sie bei Änderungen der Tabelle neu zeichnet */
export const figurePlugin = () => new Plugin({
  props: {
    decorations: state => {
      const list = figuresOf(state.doc).filter(f => f.node.attrs.table)
      if (!list.length) return DecorationSet.empty
      return DecorationSet.create(state.doc, list.flatMap(f => {
        let t: object | undefined
        state.doc.descendants(n => { if (n.type.name === 'calc' && n.attrs.id === f.node.attrs.table) t = n.attrs.table; return !t && !n.isTextblock })
        if (!t) return []
        if (!marks.has(t)) marks.set(t, ++counter)
        return [Decoration.node(f.pos, f.pos + f.node.nodeSize, { 'data-v': String(marks.get(t)) })]
      }))
    },
  },
})

const NS = 'http://www.w3.org/2000/svg'
/** SVG der Abbildung als Text, mit Namensraum (für ein eigenständiges Bild) */
export function svgOf(n: Node, doc: Node, missing: string): string | null {
  const box = document.createElement('div'), root = createRoot(box)
  flushSync(() => root.render(face(n, doc, missing)))
  // Als XML, nicht als HTML: Ein geschütztes Leerzeichen (vor €) stünde sonst als &nbsp; da, das ein eigenständiges SVG nicht kennt
  const el = box.querySelector('svg'), svg = el && new XMLSerializer().serializeToString(el)
  root.unmount()
  return svg && (svg.includes('xmlns=') ? svg : svg.replace('<svg ', `<svg xmlns="${NS}" `))
}
/** PNG der Abbildung in doppelter Auflösung; null, wenn der Browser sie nicht zeichnen kann */
export async function rasterOf(n: Node, doc: Node, missing: string): Promise<{ data: Uint8Array; w: number; h: number } | null> {
  const svg = svgOf(n, doc, missing), w = n.attrs.w as number, h = n.attrs.h as number
  if (!svg || typeof document === 'undefined') return null
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image(); img.src = url; await img.decode()
    const canvas = document.createElement('canvas'); canvas.width = w * 2; canvas.height = h * 2
    const g = canvas.getContext('2d')!; g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok, 'image/png'))
    return blob && { data: new Uint8Array(await blob.arrayBuffer()), w, h }
  } catch { return null } finally { URL.revokeObjectURL(url) }
}
// [/feature:docchart]
