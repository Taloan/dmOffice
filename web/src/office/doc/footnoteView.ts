// [feature:docfootnote]
// Anzeige der Fußnoten am Ende des Dokuments (Ansicht und Druck)
import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { footnotesOf } from './footnote.ts'

/** Liste der Anmerkungen als Baustein für Ansicht und Druck */
export function notesList(list: { n: number; text: string }[], head: string, doc: Document = document): HTMLElement {
  const box = doc.createElement('div'); box.className = 'dm-notes'; box.contentEditable = 'false'
  const h = doc.createElement('div'); h.className = 'dm-notes-h'; h.textContent = head; box.append(h)
  for (const x of list) { const row = doc.createElement('div'); row.dataset.n = String(x.n); const a = doc.createElement('sup'); a.textContent = String(x.n); const s = doc.createElement('span'); s.textContent = ' ' + x.text; row.append(a, s); box.append(row) }
  return box
}
export const notesKey = new PluginKey('fussnoten')
/** Anmerkungen am Ende des Dokuments anzeigen; Klick auf eine Zeile ruft pick mit der Stelle der Fußnote auf */
export const footnotePlugin = (head: () => string, pick: (pos: number) => void) => new Plugin({
  key: notesKey,
  props: {
    decorations: state => {
      const list = footnotesOf(state.doc)
      return list.length ? DecorationSet.create(state.doc, [Decoration.widget(state.doc.content.size, () => {
        const box = notesList(list, head()); box.addEventListener('mousedown', e => { const row = (e.target as HTMLElement).closest<HTMLElement>('[data-n]'); if (row) { e.preventDefault(); pick(list[+row.dataset.n! - 1].pos) } })
        return box
      }, { side: 1, key: 'fn' + JSON.stringify(list.map(x => x.text)), ignoreSelection: true })]) : DecorationSet.empty
    },
  },
})
// [/feature:docfootnote]
