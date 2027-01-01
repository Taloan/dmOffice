// Schreibmarken und Auswahl der anderen im Dokument, mit Namen. Die Stellen liefert together.ts passend zum angezeigten Stand.
import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { calcsOf } from './calcTools.ts'
import type { Peer } from './together.ts'

/** Auswahl der anderen hat sich geändert: neu zeichnen */
export const peersKey = new PluginKey('andere')
/** Angabe für die Ansicht einer rechnenden Tabelle (calcView.ts) */
export interface CalcPeer { name: string; color: string; turn: number; box: NonNullable<Peer['calc']>['box'] }

const caret = (p: Peer,
) => () => {
  const el = document.createElement('span'), name = document.createElement('span')
  el.className = 'dm-peer'; el.style.borderColor = p.color; el.contentEditable = 'false'; el.dataset.peer = p.name
  name.className = 'dm-peer-name'; name.style.backgroundColor = p.color; name.textContent = p.name
  el.append(name)
  // Am rechten Rand steht das Schild links von der Marke
  requestAnimationFrame(() => { const edge = el.closest('[data-stage]')?.getBoundingClientRect(); if (edge && name.getBoundingClientRect().right > edge.right - 20) name.style.cssText += 'left:auto;right:-2px' })
  return el
}
export const peersPlugin = (peers: () => Peer[]) => new Plugin({
  key: peersKey,
  props: {
    decorations: state => {
      const list: Decoration[] = [], inCalc = new Map<string, CalcPeer[]>()
      // Die Stellen der anderen kommen erst nach dem Dokument auf den neuen Stand. Ist es gerade kürzer geworden, etwa um eine gelöschte Tabelle, lägen sie so lange dahinter.
      const end = state.doc.content.size
      for (const it of peers()) {
        const p = it.at && Math.max(it.at.anchor, it.at.head) > end ? { ...it, at: { anchor: Math.min(it.at.anchor, end), head: Math.min(it.at.head, end) } } : it
        if (p.calc) { inCalc.set(p.calc.id, [...inCalc.get(p.calc.id) ?? [], { name: p.name, color: p.color, turn: p.turn, box: p.calc.box }]); continue }
        if (!p.at) continue
        const from = Math.min(p.at.anchor, p.at.head), to = Math.max(p.at.anchor, p.at.head)
        if (to > from) {
          list.push(Decoration.inline(from, to, { style: `background-color:${p.color}33` }))
          state.doc.nodesBetween(from, to, (n, pos) => { if (n.isAtom && n.isBlock && pos >= from && pos + n.nodeSize <= to) list.push(Decoration.node(pos, pos + n.nodeSize, { style: `outline:2px solid ${p.color}` })) })
        }
        // Zwischen Blöcken gibt es keine Zeile für eine Marke
        if (state.doc.resolve(p.at.head).parent.inlineContent) list.push(Decoration.widget(p.at.head, caret(p), { key: `${p.id}/${p.turn}/${p.color}/${p.name}`, side: 1, ignoreSelection: true }))
      }
      if (inCalc.size) for (const [id, all] of inCalc) { const c = calcsOf(state.doc).get(id); if (c) list.push(Decoration.node(c.pos, c.pos + 1, {}, { peers: all })) }
      return list.length ? DecorationSet.create(state.doc, list) : null
    },
  },
})
