// Einfügen aus Word, von Webseiten und aus Mails: Aufbau und Hervorhebungen bleiben, fremde Schriften, Größen und Farben nicht.
import { colorOf, type Css, cssOf, fillOf, fromExcel, rulesOf } from '../clipCss.ts'
import { dropComments, dropNoteLists, noteLists, type NoteRest, takeNotes } from '../clipRest.ts'
import { DOMParser as Reader } from 'prosemirror-model' // [feature:docfootnote]
import { okNote } from './footnote.ts' // [feature:docfootnote]
import { IMAGE_TYPES } from './format.ts'
import { schema } from './schema.ts' // [feature:docfootnote]

const DROP = 'style,script,meta,link,title,noscript,template,iframe,object,embed,svg,math,form,button,input,select,textarea,video,audio,canvas'
const KEEP = ['font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'text-align']

/** Word liefert Listen als Absätze mit mso-list; daraus werden richtige Listen, auch verschachtelt. */
function wordLists(root: HTMLElement) {
  // „l0 level1 lfo1“: Liste und Zählung. Wechselt eines davon auf derselben Ebene, beginnt eine neue Liste
  const listOf = (el: Element) => /mso-list:\s*(l\d+)\s+level\d+\s+(lfo\d+)/i.exec(el.getAttribute('style') ?? '')?.slice(1).join(' ') ?? ''
  const level = (el: Element) => Number(/mso-list:[^;"]*level(\d+)/i.exec(el.getAttribute('style') ?? '')?.[1] ?? 0)
  for (const first of [...root.querySelectorAll('p,h1,h2,h3,h4,h5,h6')]) {
    if (!first.isConnected && !root.contains(first) || !level(first)) continue
    const group: Element[] = []
    for (let el: Element | null = first; el && level(el); el = el.nextElementSibling) group.push(el)
    const open: { list: Element; level: number; of: string }[] = []
    const mark = root.ownerDocument.createComment('')
    first.before(mark)
    for (const p of group) {
      const lv = level(p), of = listOf(p)
      const bullet = [...p.querySelectorAll('span')].find(x => /mso-list:\s*Ignore/i.test(x.getAttribute('style') ?? ''))
      const number = /^\s*(\d+|[a-z]{1,4})[.)]/i.exec(bullet?.textContent ?? '')
      bullet?.remove()
      while (open.length && (open[open.length - 1].level > lv || open[open.length - 1].level === lv && open[open.length - 1].of !== of)) open.pop()
      let top = open[open.length - 1]
      if (!top || top.level < lv) {
        const list = root.ownerDocument.createElement(number ? 'ol' : 'ul')
        if (number && /^\d+$/.test(number[1]) && number[1] !== '1') list.setAttribute('start', number[1])
        if (top) (top.list.lastElementChild ?? top.list).append(list); else mark.before(list)
        open.push(top = { list, level: lv, of })
      }
      const li = root.ownerDocument.createElement('li'), para = root.ownerDocument.createElement('p')
      para.append(...p.childNodes); li.append(para); top.list.append(li); p.remove()
    }
    mark.remove()
  }
}

/** Breite, auf die eine breitere Tabelle aus Excel verkleinert wird: Textbreite einer A4-Seite */
const ROOM = 600
/** So viele Plätze dürfen die Zellen aller eingefügten Tabellen zusammen belegen; so viele leere Zellen kommen neben überstehendem Text dazu */
const MAX_SPOTS = 200_000, MAX_EMPTY = 20_000
/** Zellen aus Excel: Was dort im Stilblock steht, kommt als eigene Angabe an Text und Zelle. Liefert die Elemente, deren Angaben danach so bleiben */
function excelCells(root: HTMLElement): Set<Element> {
  const dom = root.ownerDocument, rules = rulesOf(dom), done = new Set<Element>()
  // Aufwand für alle Tabellen zusammen: Wenige Zellen können sich über Millionen Plätze erstrecken
  let room = MAX_SPOTS, empty = MAX_EMPTY
  for (const table of root.querySelectorAll('table')) {
    // Text, der in leere Nachbarzellen ragt, ist kein Verbund
    for (const td of table.querySelectorAll('td')) if (td.colSpan > 1 && /mso-ignore:\s*colspan/i.test(td.getAttribute('style') ?? '')) {
      const n = Math.min(1000, td.colSpan); td.removeAttribute('colspan')
      if ((empty -= n) < 0) continue
      for (let i = 1; i < n; i++) td.after(dom.createElement('td'))
    }
    const cols = [...table.querySelectorAll('col')].slice(0, 1000).flatMap(c => Array.from({ length: Math.min(1000, Number(c.getAttribute('span')) || 1) }, () => Math.max(0, Number(c.getAttribute('width')) || 0)))
    const sum = cols.reduce((a, b) => a + b, 0), widths = cols.map(w => Math.round(w * Math.min(1, ROOM / (sum || 1)))), taken: boolean[][] = []
    const all = [...table.rows]
    all.forEach((tr, r) => {
      let c = 0
      // Als Liste: tr.cells wird nach jeder Änderung an einer Zelle neu gezählt
      for (const td of [...tr.cells]) {
        const h = Math.min(all.length - r, td.rowSpan || all.length - r)
        // Zu viel: Verbund und Spaltenbreiten entfallen, Text und Aussehen bleiben
        if ((room -= h * td.colSpan) < 0) { td.removeAttribute('colspan'); td.removeAttribute('rowspan') }
        if (room >= 0) while (taken[r]?.[c]) c++
        if (room >= 0) for (let y = r; y < r + h; y++) for (let x = c; x < c + td.colSpan; x++) (taken[y] ??= [])[x] = true
        const w = widths.slice(c, c + td.colSpan), css = cssOf(td, rules), fill = fillOf(css), align = [css['text-align'], td.getAttribute('align') ?? ''].find(x => x && x !== 'general') ?? ''
        c += td.colSpan
        if (room >= 0 && w.length === td.colSpan && w.every(x => x > 0)) td.setAttribute('data-colwidth', w.join(','))
        const texts: Text[] = [], walk = dom.createTreeWalker(td, 4)
        while (walk.nextNode()) if (walk.currentNode.textContent!.trim()) texts.push(walk.currentNode as Text)
        for (const x of texts) {
          const font = x.parentElement!.closest('font[class]'), own = font && td.contains(font) ? cssOf(font, rules, css) : css, s: string[] = [], ink = colorOf(own.color)
          if (Number(own['font-weight']) >= 600 || own['font-weight'] === 'bold') s.push('font-weight:bold')
          if (own['font-style'] === 'italic') s.push('font-style:italic')
          const line = (own['text-decoration'] ?? '').match(/underline|line-through/g)
          if (line && !x.parentElement!.closest('a')) s.push('text-decoration:' + line.join(' '))
          // Schriftfarbe nur auf gefülltem Grund: Weiß auf Dunkelblau wäre sonst nicht zu lesen
          if (fill && fill !== '#ffffff' && ink && ink !== '#000000') s.push('color:' + ink)
          if (!s.length) continue
          const span = dom.createElement('span')
          span.setAttribute('style', s.join(';')); x.replaceWith(span); span.append(x); done.add(span)
        }
        if (/^(?:center|right|justify)$/i.test(align) && !td.querySelector('p,div,ul,ol,h1,h2,h3,h4,h5,h6')) { const p = dom.createElement('p'); p.setAttribute('style', 'text-align:' + align.toLowerCase()); p.append(...td.childNodes); td.append(p); done.add(p) }
        td.removeAttribute('style')
        if (fill && fill !== '#ffffff') { td.setAttribute('style', 'background-color:' + fill); done.add(td) }
      }
    })
  }
  return done
}

/** Füllung der Zellen aus Word und von Webseiten, auch wenn sie an Zeile oder Tabelle steht. Dazu die Schriftfarbe: Weiß auf Dunkelblau wäre sonst nicht zu lesen */
function cellFills(root: HTMLElement): { fills: Map<Element, string>; inks: Set<Element> } {
  const dom = root.ownerDocument, rules = rulesOf(dom), fills = new Map<Element, string>(), inks = new Set<Element>()
  const known = new Map<Element, Css>(), css = (x: Element) => { let c = known.get(x); if (!c) known.set(x, c = cssOf(x, rules)); return c }
  /** Erste Angabe von hier bis zur Tabelle */
  const up = (from: Element | null, find: (x: Element) => string | undefined) => { for (let x = from; x; x = x.parentElement) { const v = find(x); if (v) return v; if (x.tagName === 'TABLE') break } return undefined }
  for (const td of root.querySelectorAll('td,th')) {
    const fill = up(td, x => fillOf(css(x)) ?? colorOf(x.getAttribute('bgcolor') ?? ''))
    if (!fill || fill === '#ffffff') continue
    fills.set(td, fill)
    const [r, g, b] = [1, 3, 5].map(i => parseInt(fill.slice(i, i + 2), 16)), dark = r * 0.299 + g * 0.587 + b * 0.114 < 110
    const texts: Text[] = [], walk = dom.createTreeWalker(td, 4)
    while (walk.nextNode()) if (walk.currentNode.textContent!.trim() && walk.currentNode.parentElement!.closest('td,th') === td) texts.push(walk.currentNode as Text)
    for (const x of texts) {
      const ink = up(x.parentElement, y => colorOf(css(y).color) ?? colorOf(y.getAttribute('color') ?? '')) ?? (dark ? '#ffffff' : '#000000')
      if (ink === '#000000') continue
      const span = dom.createElement('span'); span.setAttribute('style', 'color:' + ink); x.replaceWith(span); span.append(x); inks.add(span)
    }
  }
  return { fills, inks }
}

// [feature:docfootnote]
/** Angaben der eigenen Note zum Text einer eingefügten; null: Er passt dort nicht hinein und bleibt als Text stehen */
function noteFor(x: NoteRest): Record<string, unknown> | null {
  const doc = Reader.fromSchema(schema).parse(x.body)
  let more = false
  doc.descendants(n => { const to = n.marks.find(m => m.type === schema.marks.link)?.attrs.href; if (n.isLeaf && !n.isText && n.type !== schema.nodes.br || n.type.spec.tableRole || to && to !== n.text) more = true })
  const text = doc.textBetween(0, doc.content.size, ' ', ' ').replace(/\s+/g, ' ').trim()
  return !more && okNote(text) ? { text } : null
}
/** Zeichen und Text der Noten durch eigene Fuß- und Endnoten ersetzen */
function ownNotes(root: HTMLElement, list: { rest: NoteRest; at: Element }[]) {
  const made = new Map<Element, Record<string, unknown> | null>()
  for (const { rest, at } of list) {
    if (!made.has(rest.body)) made.set(rest.body, root.contains(rest.body) ? noteFor(rest) : null)
    const attrs = made.get(rest.body)
    if (!attrs) { at.replaceWith(rest.sign); continue }
    const [, given] = schema.nodes.footnote.spec.toDOM!(schema.nodes.footnote.create(attrs)) as unknown as [string, Record<string, string>]
    for (const [k, v] of Object.entries(given)) at.setAttribute(k, v)
  }
  for (const [body, attrs] of made) if (attrs) body.remove(); else { (body.querySelector('p') ?? body).prepend(list.find(x => x.rest.body === body)!.rest.sign + ' '); body.replaceWith(...body.childNodes) }
}
// [/feature:docfootnote]

/** Eingefügtes HTML aufräumen. addImage nimmt eingebettete Bilder auf und liefert ihre Nummer, sonst null; has: Bild ist schon im Dokument. */
export function cleanHtml(html: string, addImage: (name: string, mime: string, data: string) => string | null, has: (id: string) => boolean = () => false): string {
  // DOMParser führt nichts aus und lädt nichts nach
  const dom = new DOMParser().parseFromString(html, 'text/html'), root = dom.body
  // [feature:docchart]
  // Diagramm oder SmartArt aus einer Tabelle: Das Dokument zeichnet es selbst, das Bild darin ist für andere Programme
  root.querySelectorAll('[data-chartfig] img').forEach(x => x.remove())
  // [/feature:docchart]
  const images = () => root.querySelectorAll('img').forEach(img => {
    const known = img.getAttribute('data-file')
    if (known && has(known)) { img.removeAttribute('src'); return }
    const m = /^data:([a-z/+]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(img.getAttribute('src') ?? '')
    const id = m && IMAGE_TYPES.includes(m[1].toLowerCase()) ? addImage(img.getAttribute('alt') || '', m[1].toLowerCase(), m[2].replace(/\s/g, '')) : null
    // Bilder von fremden Adressen nicht übernehmen: Sie würden bei jedem Öffnen dort abgerufen
    if (!id) { img.remove(); return }
    const own = dom.createElement('img')
    own.setAttribute('data-file', id); own.setAttribute('alt', img.getAttribute('alt') ?? '')
    if (known && img.getAttribute('data-width')) own.setAttribute('data-width', img.getAttribute('data-width')!)
    img.replaceWith(own)
  })
  // Aus einem Dokument von dmOffice: Formatierung bleibt (das Schema prüft trotzdem)
  if (root.querySelector('[data-pm-slice]')) { images(); return root.innerHTML }
  // Der Stilblock kann im Kopf stehen, darum vor dem Aufräumen. Excel hängt eine unsichtbare Zeile an, sie fällt vorher weg
  if (fromExcel(html)) root.querySelectorAll('tr').forEach(x => { if (/display:\s*none/i.test(x.getAttribute('style') ?? '')) x.remove() })
  dropComments(root)
  const ends = noteLists(root), cells = fromExcel(html) ? null : cellFills(root), done = cells ? cells.inks : excelCells(root)
  // [feature:docfootnote]
  const noted = takeNotes(root).map(rest => { const at = dom.createElement('sup'); rest.ref.replaceWith(at); return { rest, at } })
  // [/feature:docfootnote]
  root.querySelectorAll(DROP).forEach(x => x.remove())
  const notes = dom.createTreeWalker(root, 128 /* Kommentare, darin Words bedingte Abschnitte */), gone: Node[] = []
  while (notes.nextNode()) gone.push(notes.currentNode)
  gone.forEach(x => x.parentNode?.removeChild(x))
  root.querySelectorAll('*').forEach(x => { if (/display:\s*none|mso-hide:\s*all/i.test(x.getAttribute('style') ?? '')) x.remove() })
  wordLists(root)
  root.querySelectorAll<HTMLElement>('p.MsoTitle').forEach(p => { const h = dom.createElement('h1'); h.setAttribute('data-title', ''); h.append(...p.childNodes); p.replaceWith(h) })
  images()
  root.querySelectorAll<HTMLElement>('*').forEach(x => {
    // Word und Office schreiben eigene Elemente (o:p); ihr Text bleibt
    if (x.tagName.includes(':')) { x.replaceWith(...x.childNodes); return }
    const old = x.getAttribute('style')
    if (old !== null && !done.has(x)) {
      const kept = old.split(';').map(d => d.split(':')).filter(([k, v]) => v && (KEEP.includes(k.trim().toLowerCase()) || k.trim().toLowerCase() === 'white-space' && /^\t+$/.test(x.textContent ?? ''))).map(([k, v]) => `${k.trim()}:${v.trim()}`)
      // Verlinkter Text ist von sich aus unterstrichen
      const style = x.tagName === 'A' || x.closest('a') ? kept.filter(d => !d.startsWith('text-decoration')) : kept
      if (style.length) x.setAttribute('style', style.join(';')); else x.removeAttribute('style')
    }
    const fill = cells?.fills.get(x)
    if (fill) x.setAttribute('style', [x.getAttribute('style'), 'background-color:' + fill].filter(Boolean).join(';'))
    for (const a of ['class', 'id', 'bgcolor', 'color', 'face']) x.removeAttribute(a)
    if (x.tagName === 'U' && (x.closest('a') || x.querySelector('a'))) x.replaceWith(...x.childNodes)
    // Google Docs umschließt alles mit <b style="font-weight:normal">
    if (x.tagName === 'B' && /(^|[;\s])font-weight:\s*(normal|400)/.test(old ?? '')) x.replaceWith(...x.childNodes)
  })
  ownNotes(root, noted) // [feature:docfootnote]
  dropNoteLists(ends)
  return root.innerHTML
}
