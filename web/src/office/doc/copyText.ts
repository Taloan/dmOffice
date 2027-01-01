// Zwischenablage des Dokuments. Reiner Text beim Kopieren: Tabellen stehen Zeile für Zeile da, die Spalten mit Tabulator getrennt, damit sie in einer Tabelle, in Excel oder im Texteditor als Tabelle ankommen.
// Absätze stehen untereinander ohne Leerzeile dazwischen, Listen mit Punkt oder Nummer. HTML und Verhalten beim Ausschneiden bleiben, wie sie sind.
import { Fragment, type Node, Slice } from 'prosemirror-model'
import { type EditorState, NodeSelection, Plugin, type PluginView, Selection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { toTsv } from '../grid.ts'
import { headLabels } from './levels.ts' // [feature:doclevels]

type Plain = (slice: Slice) => string
/** Nummern, die nicht am Absatz selbst stehen, sondern sich aus dem Dokument ergeben */
const known = new WeakMap<Node, Map<Node, string>>()
function numbersIn(doc: Node): Map<Node, string> {
  const old = known.get(doc)
  if (old) return old
  const out = new Map<Node, string>()
  known.set(doc, out)
  if (doc.attrs.headnum) for (const h of headLabels(doc)) if (h.label) out.set(doc.nodeAt(h.pos)!, h.label) // [feature:doclevels]
  return out
}
const LISTS = ['bullet_list', 'ordered_list', 'check_list']
/** Reiner Text zum Kopierten: je Absatz eine Zeile, Listen mit Punkt oder Nummer, tiefere Ebenen eingerückt. leaf: Text eines Felds */
export function plainText(slice: Slice, state: EditorState, leaf: (n: Node) => string = n => n.type.name === 'br' ? '\n' : n.type.spec.leafText?.(n) ?? ''): string {
  let blocks = 0
  slice.content.descendants(n => { if (n.isTextblock) blocks++; return !n.isTextblock })
  // Ein Stück aus einem einzigen Absatz ist nur dieser Text
  const alone = blocks < 2 && slice.openStart > 0, numbers = alone ? new Map<Node, string>() : numbersIn(state.doc), { $from } = state.selection, lines: string[] = []
  // Eine Liste, die mitten im Kopierten beginnt, zählt dort weiter, wo sie im Dokument steht
  const start = (list: Node, depth: number, left: boolean) => left && depth < slice.openStart && depth < $from.depth && $from.node(depth + 1).type === list.type ? $from.index(depth + 1) : 0
  const walk = (f: Fragment, depth: number, left: boolean, pad: string, path: number[], mark: string) => f.forEach((n, _o, i) => {
    const edge = left && !i, own = i ? '' : mark
    if (n.isTextblock) {
      const nr = numbers.get(n)
      lines.push(own + (own || !nr ? '' : nr + ' ') + n.textBetween(0, n.content.size, undefined, leaf))
    } else if (n.isLeaf || n.isAtom) { const s = leaf(n); if (s) lines.push(own + s) }
    else if (n.isInline) lines.push(n.textContent)
    else if (LISTS.includes(n.type.name)) {
      const from = start(n, depth, edge), deeper = path.length || pad || mark ? pad + '  ' : pad
      n.forEach((item, _p, k) => {
        const no = Number(n.attrs.order ?? 1) + from + k, here = n.type.name === 'ordered_list' ? [...(n.attrs.numbering === 'multi' ? path : []), no] : []
        const sign = alone ? '' : n.type.name === 'ordered_list' ? here.join('.') + (here.length > 1 ? ' ' : '. ') : n.type.name === 'check_list' ? item.attrs.done ? '☑ ' : '☐ ' : '• '
        walk(item.content, depth + 2, edge && !k, deeper, here, deeper + sign)
      })
    } else walk(n.content, depth + 1, edge, pad, path, own)
  })
  // Ein Stück innerhalb eines Absatzes kann ohne den Absatz ankommen
  if (slice.content.firstChild?.isInline) return slice.content.textBetween(0, slice.content.size, undefined, leaf)
  walk(slice.content, 0, true, '', [], '')
  return lines.join('\n')
}
const role = (n: Node) => n.type.spec.tableRole as string | undefined
const many = (t: Node) => t.childCount > 1 || (t.firstChild?.childCount ?? 0) > 1

/** Zeilen einer Tabelle; der Inhalt verbundener Zellen steht oben links */
function rowsOf(table: Node, plain: Plain): string[][] {
  const rows: string[][] = Array.from({ length: table.childCount }, () => [])
  table.forEach((row, _o, r) => {
    let c = 0
    row.forEach(cell => {
      while (rows[r][c] !== undefined) c++
      const w = Number(cell.attrs.colspan) || 1, h = Math.min(Number(cell.attrs.rowspan) || 1, table.childCount - r), lines: string[] = []
      cell.forEach(x => { lines.push(plain(new Slice(Fragment.from(x), 0, 0)).replace(/\n{2,}/g, '\n')) })
      for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) rows[y][x] = ''
      rows[r][c] = lines.join('\n'); c += w
    })
  })
  const width = Math.max(1, ...rows.map(r => r.length))
  return rows.map(r => Array.from({ length: width }, (_, c) => r[c] ?? ''))
}
/** Text zum Kopierten; null: keine Tabelle mit mehreren Zellen darin, es gilt der übliche Text */
export function textWithTables(slice: Slice, plain: Plain): string | null {
  let found = false
  const swap = (f: Fragment): Fragment => {
    const first = f.firstChild
    // Einige markierte Zellen: Zeilen ohne ihre Tabelle
    if (first && role(first) === 'row') return swap(Fragment.from(first.type.schema.nodes.table.create(null, f)))
    const out: Node[] = []
    f.forEach(n => {
      if (role(n) !== 'table' || !many(n)) { out.push(n.isTextblock || n.isLeaf || !n.isBlock ? n : n.copy(swap(n.content))); return }
      found = true
      const text = toTsv(rowsOf(n, plain)), s = n.type.schema
      out.push(s.nodes.paragraph.create(null, text ? s.text(text) : null))
    })
    return Fragment.from(out)
  }
  const content = swap(slice.content)
  return found ? plain(new Slice(content, slice.openStart, 0)) : null
}

/** Legt den Text nach dem Editor selbst ab. more: weitere Ansicht desselben Plugins */
export const tableCopy = (more?: (view: EditorView) => PluginView): Plugin => {
  let text: string | null = null
  // Vor dem Editor: Beim Ausschneiden ist die Auswahl danach weg
  const before = (view: EditorView) => {
    text = null
    if (!view.state.selection.empty) try { text = textWithTables(view.state.selection.content(), s => view.someProp('clipboardTextSerializer', f => f(s, view)) || plainText(s, view.state)) } catch { /* es bleibt beim üblichen Text */ }
    return false
  }
  return new Plugin({
    props: { clipboardTextSerializer: (s, view) => plainText(s, view.state), handleDOMEvents: { copy: before, cut: before,
      // Bild oder Diagramm aus einer Tabelle: Neben dem HTML liegt ein PNG für andere Programme. Hier gilt das HTML mit der Bilddatei im Original oder den Daten des Diagramms
      paste: (view, e) => {
        const html = e.clipboardData?.files.length && view.editable ? e.clipboardData.getData('text/html') : ''
        if (!/<img\s(?:[^>]*\s)?data-dmtable="[a-z0-9]+"/i.test(html)) return false
        e.preventDefault(); view.pasteHTML(html)
        // Hinter das Eingefügte: Ausgewählt würde es das nächste Einfügen ersetzen
        const { selection: s, doc, tr } = view.state
        if (s instanceof NodeSelection && s.node.isBlock) {
          if (!doc.resolve(s.to).nodeAfter) tr.insert(s.to, doc.type.schema.nodes.paragraph.create())
          view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(s.to), 1)).scrollIntoView())
        }
        return true
      },
    } },
    view: view => {
      const own = more?.(view), after = (e: Event) => { const d = (e as ClipboardEvent).clipboardData; if (text !== null && d && e.defaultPrevented) d.setData('text/plain', text); text = null }
      view.dom.addEventListener('copy', after); view.dom.addEventListener('cut', after)
      return { ...own, destroy: () => { view.dom.removeEventListener('copy', after); view.dom.removeEventListener('cut', after); own?.destroy?.() } }
    },
  })
}
