// Rechnende Tabelle und Wertfeld im Blatt zeigen.
import { DOMSerializer, type Node } from 'prosemirror-model'
import { NodeSelection } from 'prosemirror-state'
import type { Decoration, EditorView, NodeView } from 'prosemirror-view'
import { type CalcAttrs, type CalcGap, calcSpec, publicCalc } from './calc.ts'
import { valueText } from './calcTools.ts'
import { tableCopy } from './copyText.ts'
import { keyOf } from '../formula.ts'
import type { CalcPeer } from './peers.ts'

/** Alles, was bei einer Änderung neu zu zeichnen ist */
const live = new WeakMap<EditorView, Set<() => void>>()
const join = (view: EditorView, f: () => void) => { const s = live.get(view) ?? new Set(); live.set(view, s); s.add(f); return () => { s.delete(f) } }
/** Wertfelder nach jeder Änderung am Dokument neu ausrechnen; kopierte Tabellen auch als Text mit Tabulatoren ablegen (copyText.ts) */
export const livePlugin = () => tableCopy(() => ({ update: (view, old) => { if (old.doc !== view.state.doc) redraw(view) } }))
export const redraw = (view: EditorView) => live.get(view)?.forEach(f => f())

/** hide: interne Spalten ausblenden, wie es andere sehen */
export const calcView = (o: { hide: () => boolean; onCell: (id: string, key: string | null) => void }) => (node: Node, view: EditorView, _pos: unknown, decos: readonly Decoration[]): NodeView => {
  const dom = document.createElement('div')
  dom.className = 'dm-calcbox'; dom.contentEditable = 'false'
  let gaps = '', hidden = false, peers = ''
  const gapsOf = (d: readonly Decoration[]) => JSON.stringify(d.flatMap(x => (x.spec as { gaps?: CalcGap[] }).gaps ?? []))
  const peersOf = (d: readonly Decoration[]) => JSON.stringify(d.flatMap(x => (x.spec as { peers?: CalcPeer[] }).peers ?? []))
  /** Wo andere gerade sind */
  const mark = () => {
    dom.querySelectorAll('.dm-calcpeer').forEach(x => x.remove())
    for (const p of JSON.parse(peers) as CalcPeer[]) {
      const cell = (r: number, c: number) => dom.querySelector<HTMLElement>(`td[data-k="${keyOf(r, c)}"]`), first = cell(p.box.r1, p.box.c1), last = cell(p.box.r2, p.box.c2) ?? first
      if (!first || !last) continue
      const o_ = dom.getBoundingClientRect(), a = first.getBoundingClientRect(), b = last.getBoundingClientRect(), k = o_.width / dom.offsetWidth || 1, el = document.createElement('span'), name = document.createElement('span')
      el.className = 'dm-calcpeer'; el.dataset.peer = p.name
      el.style.cssText = `left:${(a.left - o_.left) / k + dom.scrollLeft}px;top:${(a.top - o_.top) / k}px;width:${(b.right - a.left) / k}px;height:${(b.bottom - a.top) / k}px;border-color:${p.color}`
      name.className = 'dm-peer-name'; name.style.backgroundColor = p.color; name.textContent = p.name
      el.append(name); dom.append(el)
    }
  }
  const draw = () => {
    hidden = o.hide()
    const a = node.attrs as CalcAttrs, shown = hidden ? publicCalc(a) : a
    dom.replaceChildren(...(shown ? [DOMSerializer.renderSpec(document, calcSpec(shown, { edit: !hidden, gaps: JSON.parse(gaps) })).dom] : []))
    mark()
  }
  dom.addEventListener('click', e => { if (view.editable) o.onCell(node.attrs.id, (e.target as HTMLElement).closest<HTMLElement>('td[data-k]')?.dataset.k ?? null) })
  gaps = gapsOf(decos); peers = peersOf(decos); draw()
  // Beim ersten Zeichnen steht die Tabelle noch nicht im Blatt
  if (peers !== '[]') requestAnimationFrame(mark)
  const leave = join(view, () => { if (hidden !== o.hide()) draw() })
  return {
    dom,
    update: (n, d) => { if (n.type !== node.type) return false; const g = gapsOf(d), q = peersOf(d), other = q !== peers; peers = q; if (n.attrs === node.attrs && g === gaps) { node = n; if (other) mark(); return true } node = n; gaps = g; draw(); return true },
    // Ein Klick öffnet die Tabelle; ausgewählt wird sie mit den Pfeiltasten
    stopEvent: e => view.editable && /^(mouse|pointer|touch|click|dblclick)/.test(e.type),
    ignoreMutation: () => true,
    destroy: leave,
  }
}

export const valueView = (labels: { lost: string; hint: string }) => (node: Node, view: EditorView, getPos: () => number | undefined): NodeView => {
  const dom = document.createElement('span')
  const draw = () => {
    const text = valueText(view.state.doc, node)
    dom.className = `dm-value${text === null ? ' dm-lost' : ''}${dom.classList.contains('ProseMirror-selectednode') ? ' ProseMirror-selectednode' : ''}`
    const shown = text === null ? labels.lost : text || ' '
    if (dom.textContent !== shown) dom.textContent = shown
    dom.title = text === null ? '' : labels.hint
  }
  dom.addEventListener('click', () => { const pos = getPos(); if (view.editable && pos !== undefined) view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos))) })
  draw()
  return { dom, update: n => { if (n.type !== node.type) return false; node = n; draw(); return true }, ignoreMutation: () => true, destroy: join(view, draw) }
}
