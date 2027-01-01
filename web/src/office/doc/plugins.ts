// Erweiterungen des Editors: Seitenansicht A4, Bilder und Checklisten. Die Suche steht in find.ts.
import type { Node } from 'prosemirror-model'
import { NodeSelection, Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import { schema } from './schema.ts'
import { geometry, pageOf } from './setup.ts'

const N = schema.nodes

// ---------------- Seitenansicht ----------------

/** A4 bei 96 dpi; Ränder 2,5 cm */
export const PAGE = { w: 794, h: 1123, m: 94, gap: 24 }
/** head: so viel der Höhe nimmt die wiederholte Kopfzeile ein; cols: Spalten der Tabelle bei einer Lücke zwischen zwei Zeilen; row: Zeile einer rechnenden Tabelle, vor der die Lücke steht */
interface Gap { pos: number; height: number; kind: 'block' | 'line' | 'row' | 'calc'; cols: number; row?: number; head?: number }
interface Pages { gaps: Gap[]; deco: DecorationSet; count: number }
export const pagesKey = new PluginKey<Pages>('seiten')

const gapDom = (g: Gap) => () => {
  const el = document.createElement(g.kind === 'row' ? 'tr' : g.kind === 'line' ? 'span' : 'div')
  el.className = 'dm-gap'; el.contentEditable = 'false'
  if (g.kind === 'row') { const td = document.createElement('td'); td.colSpan = g.cols; td.style.height = g.height + 'px'; el.append(td) }
  else el.style.height = g.height + 'px'
  return el
}

/** Umbrüche ausrechnen: alle Maße ohne die schon eingesetzten Lücken, in Punkten des Blatts */
export function layout(view: EditorView, old: Gap[],
): { gaps: Gap[]; count: number } {
  const box = view.dom.getBoundingClientRect(), scale = box.width / view.dom.offsetWidth || 1
  // Höhe des Textbereichs einer Seite und der Raum dazwischen (Ränder und Abstand der Blätter) hängen von „Seite einrichten“ ab
  const geo = geometry(pageOf(view.state.doc)), ROOM = geo.textH, SKIP = geo.top + geo.bottom + PAGE.gap, onPage = (_n: number) => {}
  const before = (pos: number, row: number) => old.reduce((s, g) => g.pos < pos || g.pos === pos && (g.kind !== 'calc' || g.row! <= row) ? s + g.height : s, 0)
  const y = (v: number, pos: number, row = -1) => (v - box.top) / scale - before(pos, row)
  const gaps: Gap[] = []
  const free = () => ROOM
  const turn = (_used: number, _hold = false) => { count++; onPage(count) }
  /** Der Abstand vor dem ersten Baustein: Er füllt die erste Seite nicht, sonst bliebe sie leer. first: seine Stelle, auch in einer Liste oder Tabelle */
  let lead = 0, first = 0
  /** Kann der Baustein bei top auf die nächste Seite? Nicht, wenn er schon oben steht und auch dort nicht mehr Platz hätte */
  const canMove = (top: number) => top > start + (start ? 0 : lead) + 1
  let start = 0, count = 1, force = false, heading: { pos: number; top: number } | null = null, cols = 1
  const cut = (pos: number, top: number, kind: Gap['kind'], row?: number, head = 0) => {
    gaps.push({ pos, height: Math.round((start + ROOM - top + SKIP + head) * 10) / 10, kind, cols, ...(row === undefined ? {} : { row }), ...(head ? { head } : {}) })
    const was = top - start
    start = top - head; turn(was)
  }
  /** Ein zu hoher Baustein läuft über die ganze Seite hinweg */
  const over = (el: Element, pos: number, row = -1) => {
    let up = ROOM + SKIP
    turn(ROOM, true); start += up
  }
  /** Der Baustein beginnt auf der nächsten Seite. Eine Überschrift davor bleibt bei ihm. */
  const moveUp = (pos: number, top: number, kind: Gap['kind']) => {
    const h = heading; heading = null // Bleibt sie stehen, gehört sie von hier an nicht mehr dazu: Der nächste Wechsel risse sie sonst von ihrer Seite
    if (h && canMove(h.top)) { cut(h.pos, h.top, 'block',
    ) } else cut(pos, top, kind)
  }
  const place = (n: Node, pos: number, kind: Gap['kind']) => {
    const dom = view.nodeDOM(pos) as HTMLElement | null
    if (!dom?.getBoundingClientRect) return
    const r = dom.getBoundingClientRect(), top = y(r.top, pos), bottom = y(r.bottom, pos + n.nodeSize - 1)
    if (pos === first) { lead = top; first = n.isLeaf ? -1 : pos + 1 }
    if (force) { force = false; cut(pos, top, kind) }
    if (n.type === N.page_break) { force = true; heading = null; return }
    if (n.type === N.calc) {
      const first = dom.querySelector('thead'), tall = first ? first.getBoundingClientRect().height / scale : 0, again = tall < ROOM / 3 ? Math.round(tall * 10) / 10 : 0, rows = first?.children.length ?? 0
      if (y(r.bottom, pos, Infinity) > start + free() + 1) {
       // Ein Seitenwechsel steht nach Möglichkeit vor einem Verbund statt darin
       let group = 0, above = 0
       dom.querySelectorAll('tr:not(.dm-gap)').forEach((tr, i) => {
        const b = tr.getBoundingClientRect(), from = y(b.top, pos, i), to = y(b.bottom, pos, i)
        if (!tr.classList.contains('dm-inside')) { group = i; above = from }
        if (to > start + free() + 1 && (i || canMove(top))) {
          // Die Kopfzeile bleibt nie allein am Seitenende stehen
          if (i > rows || i && top <= start + 1) { if (group !== i && group > rows && above > start + again + 1) cut(pos, above, 'calc', group, again); else cut(pos, from, 'calc', i, again) } else moveUp(pos, top, 'block')
        }
        // Der Rest einer Fußnote nimmt auch auf der nächsten Seite noch Platz weg
        while (to > start + ROOM + 1) over(tr, pos, i)
       })
      }
      heading = null
      return
    }
    const full = bottom > start + ROOM + 1
    // Gruppen dürfen zwischen ihren Teilen umbrechen
    if (full && (n.type.isInGroup('list') || n.type === N.quote || n.type === N.list_item || n.type === N.check_item || n.type === N.table)) {
      if (n.type === N.table) { cols = 0; n.firstChild!.forEach(c => { cols += c.attrs.colspan }) }
      n.forEach((c, off) => place(c, pos + 1 + off, n.type === N.table ? 'row' : 'block'))
      heading = null
      return
    }
    while (bottom > start + ROOM + 1) {
      const limit = start + ROOM
      // Text zwischen zwei Zeilen teilen: erste Stelle suchen, deren Zeile nicht mehr passt
      if (n.type === N.paragraph && n.content.size) {
        let lo = pos + 1, hi = pos + n.nodeSize - 1
        const low = (p: number) => y(view.coordsAtPos(p, 1).bottom, p)
        if (low(lo) <= limit) {
          while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (low(mid) <= limit) lo = mid; else hi = mid }
          const at = view.coordsAtPos(hi, 1), lineTop = y(at.top, hi)
          let turns = lineTop > start + 1
          // Der Rest einer Note füllt die Seite: Die Zeile, die hier oben stünde, geht noch eine weiter. Vor den Anfang des Absatzes darf keine zweite Lücke.
          if (low(hi) > limit && turns) { cut(hi, lineTop, 'line'); continue }
        }
      }
      if (canMove(top)) { moveUp(pos, top, kind); continue }
      // Höher als eine Seite und nicht teilbar: läuft über den Seitenrand
      over(dom, pos)
    }
    heading = n.type === N.heading || n.type === N.title ? heading ?? { pos, top } : null
  }
  view.state.doc.forEach((n, pos) => place(n, pos, 'block'))
  return { gaps, count }
}
const NONE: Pages = { gaps: [], deco: DecorationSet.empty, count: 1 }

export const pagesPlugin = (on: () => boolean, onCount: (n: number) => void,
) => new Plugin<Pages>({
  key: pagesKey,
  state: {
    init: () => NONE,
    apply: (tr, p) => {
      const m = tr.getMeta(pagesKey) as { gaps: Gap[]; count: number } | undefined
      if (m) return { ...m, deco: DecorationSet.create(tr.doc, [
        ...m.gaps.filter(g => g.kind !== 'calc').map(g => Decoration.widget(g.pos, gapDom(g), { side: -1, key: `${g.kind}${g.height}/${g.cols}`, ignoreSelection: true })),
        ...[...new Set(m.gaps.filter(g => g.kind === 'calc').map(g => g.pos))].map(pos => Decoration.node(pos, pos + 1, {}, { gaps: m.gaps.filter(g => g.kind === 'calc' && g.pos === pos) }))]) }
      if (!tr.docChanged || !p.gaps.length) return p
      return { ...p, gaps: p.gaps.map(g => ({ ...g, pos: tr.mapping.map(g.pos, 1) })), deco: p.deco.map(tr.mapping, tr.doc) }
    },
  },
  props: { decorations: state => pagesKey.getState(state)!.deco },
  view: view => {
    let timer = 0, rounds = 0
    const run = () => {
      if (view.isDestroyed) return
      // Während einer Eingabe mit Vorschlägen (Handy) nichts umbauen
      if (view.composing) { timer = window.setTimeout(run, 400); return }
      const now = pagesKey.getState(view.state)!, next = on() ? layout(view, now.gaps,
      ) : { gaps: [], count: 1 }
      onCount(next.count)
      let put = true
      if (put && next.gaps.length === now.gaps.length && next.gaps.every((g, i) => g.pos === now.gaps[i].pos && g.kind === now.gaps[i].kind && g.cols === now.gaps[i].cols && g.row === now.gaps[i].row && (g.head ?? 0) === (now.gaps[i].head ?? 0) && Math.abs(g.height - now.gaps[i].height) < 1)) { rounds = 0; return }
      // Pendelt ein Umbruch zwischen zwei Lösungen, bleibt es nach einigen Durchläufen bei der letzten
      if (++rounds > 6) { rounds = 0; return }
      view.dispatch(view.state.tr.setMeta(pagesKey, next).setMeta('addToHistory', false))
    }
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(run, 60) }
    const watch = new ResizeObserver(soon)
    watch.observe(view.dom)
    soon()
    return { update: (_v, old) => { if (old.doc !== view.state.doc || old !== view.state && pagesKey.getState(old) !== pagesKey.getState(view.state)) soon() }, destroy: () => { window.clearTimeout(timer); watch.disconnect()
    } }
  },
})

// ---------------- Bilder und Checklisten ----------------

/** Bild mit Anfassern zum Ändern der Größe (Maus und Finger) */
export const imageView = (src: (file: string) => string | null, labels: { resize: string; missing: string }) => (node: Node, view: EditorView, getPos: () => number | undefined): NodeView => {
  const dom = document.createElement('span'), img = document.createElement('img')
  dom.className = 'dm-image'; img.draggable = false
  const show = (n: Node) => {
    const url = src(n.attrs.file)
    if (url) { if (img.src !== url) img.src = url } else dom.classList.add('dm-missing')
    img.alt = n.attrs.alt || (url ? '' : labels.missing); img.title = n.attrs.alt
    dom.style.width = n.attrs.width ? n.attrs.width + '%' : ''
  }
  dom.append(img)
  // ProseMirror überlässt Berührungen dem Browser, deshalb das Bild beim Antippen selbst auswählen
  img.addEventListener('click', () => {
    const pos = getPos()
    if (view.editable && pos !== undefined && !dom.classList.contains('dm-on')) view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
  })
  for (const side of ['nw', 'ne', 'sw', 'se']) {
    const h = document.createElement('span')
    h.className = `dm-handle dm-${side}`; h.title = labels.resize
    h.addEventListener('pointerdown', e => {
      if (!view.editable || e.button) return
      e.preventDefault(); e.stopPropagation()
      h.setPointerCapture(e.pointerId)
      const box = dom.getBoundingClientRect(), room = parentWidth(dom), from = e.clientX, dir = side.endsWith('e') ? 1 : -1
      let width = node.attrs.width as number | null
      const move = (m: PointerEvent) => { width = Math.round(Math.min(100, Math.max(5, (box.width + (m.clientX - from) * dir) / room * 100)) * 10) / 10; dom.style.width = width + '%' }
      const up = () => {
        h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up)
        const pos = getPos()
        if (pos === undefined || width === node.attrs.width) return
        const tr = view.state.tr.setNodeAttribute(pos, 'width', width)
        view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
      }
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up)
    })
    dom.append(h)
  }
  show(node)
  return {
    dom,
    update: n => { if (n.type !== node.type) return false; node = n; show(n); return true },
    selectNode: () => { dom.classList.add('dm-on'); if (view.editable) dom.draggable = true },
    deselectNode: () => { dom.classList.remove('dm-on'); dom.draggable = false },
    stopEvent: e => (e.target as HTMLElement).classList?.contains('dm-handle'),
    ignoreMutation: () => true,
  }
}
const parentWidth = (el: HTMLElement) => {
  let p = el.parentElement!
  while (getComputedStyle(p).display.startsWith('inline')) p = p.parentElement!
  const c = getComputedStyle(p), scale = p.getBoundingClientRect().width / p.offsetWidth || 1
  return (p.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) * scale
}

export const checkView = (label: string) => (node: Node, view: EditorView, getPos: () => number | undefined): NodeView => {
  const dom = document.createElement('li'), box = document.createElement('span'), contentDOM = document.createElement('div')
  box.className = 'dm-check'; box.contentEditable = 'false'; box.setAttribute('role', 'checkbox'); box.setAttribute('aria-label', label)
  const show = (n: Node) => { dom.dataset.done = n.attrs.done ? '1' : '0'; box.setAttribute('aria-checked', String(n.attrs.done)) }
  box.addEventListener('mousedown', e => e.preventDefault())
  box.addEventListener('click', () => { const pos = getPos(); if (view.editable && pos !== undefined) view.dispatch(view.state.tr.setNodeAttribute(pos, 'done', !node.attrs.done)) })
  dom.append(box, contentDOM); show(node)
  return {
    dom, contentDOM,
    update: n => { if (n.type !== node.type) return false; node = n; show(n); return true },
    stopEvent: e => box.contains(e.target as globalThis.Node),
    ignoreMutation: m => m.type !== 'selection' && !contentDOM.contains(m.target),
  }
}

