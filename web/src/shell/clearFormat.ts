/** Zeichenformate, die "removeFormat" des Browsers an eingefügtem Text stehen lässt. */
const textStyles = ['font', 'font-size', 'font-family', 'font-weight', 'font-style', 'line-height', 'letter-spacing']
const sizeStyles = ['font-size', 'line-height']
const headingTags = 'h1,h2,h3,h4,h5,h6'
const blockTags = `div,p,ul,ol,table,blockquote,pre,${headingTags}`

function touched(area: HTMLElement, query: string): HTMLElement[] {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return []
  const range = sel.getRangeAt(0)
  if (!area.contains(range.commonAncestorContainer)) return []
  return Array.from(area.querySelectorAll<HTMLElement>(query)).filter(el => range.intersectsNode(el))
}

function offsetOf(area: HTMLElement, node: Node, offset: number) {
  const r = document.createRange()
  r.selectNodeContents(area)
  r.setEnd(node, offset)
  return r.toString().length
}

function pointAt(area: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT)
  let last: Node | null = null
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const length = n.textContent?.length ?? 0
    if (offset <= length) return [n, offset]
    offset -= length
    last = n
  }
  return last ? [last, last.textContent?.length ?? 0] : [area, 0]
}

/**
 * Überschriften in der Markierung werden normale Absätze, eingefügte Schriftgrößen und Schriftarten entfallen.
 * Umgebende Bereiche mit mehreren Absätzen bleiben unverändert, solange nur ein Teil davon markiert ist.
 * sizeOnly: Nur die Größe wird zurückgesetzt, Schriftart und Hervorhebung bleiben.
 */
export function resetTextSize(area: HTMLElement, sizeOnly = false) {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return
  const headings = touched(area, headingTags)
  if (headings.length) {
    // Beim Umwandeln verschiebt der Browser die Markierung: Anfang und Ende als Zeichenposition merken
    const range = sel.getRangeAt(0)
    const from = offsetOf(area, range.startContainer, range.startOffset)
    const to = offsetOf(area, range.endContainer, range.endOffset)
    // Je Überschrift einzeln: Über die ganze Markierung fasst der Browser auch Listen und Zitate zusammen
    for (const h of headings) {
      if (!h.isConnected) continue
      const r = document.createRange()
      r.selectNodeContents(h)
      sel.removeAllRanges()
      sel.addRange(r)
      document.execCommand('formatBlock', false, 'div')
    }
    const restored = document.createRange()
    restored.setStart(...pointAt(area, from))
    restored.setEnd(...pointAt(area, to))
    sel.removeAllRanges()
    sel.addRange(restored)
  }
  const marked = sel.getRangeAt(0).toString()
  for (const el of touched(area, '[style],font')) {
    if (el.querySelector(blockTags) && !marked.includes((el.textContent ?? '').trim())) continue
    for (const p of sizeOnly ? sizeStyles : textStyles) el.style.removeProperty(p)
    el.removeAttribute('size')
    if (!sizeOnly) el.removeAttribute('face')
    if (el.getAttribute('style') === '') el.removeAttribute('style')
  }
}
