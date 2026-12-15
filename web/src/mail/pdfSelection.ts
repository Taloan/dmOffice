// Markierter Text aus der Textschicht der Anhang-Vorschau: Stücke einer Zeile mit Leerzeichen, Zeilen untereinander.
export function selectedPdfText(root: HTMLElement, range: Range): string {
  let out = ''
  let last = ''
  root.querySelectorAll<HTMLElement>('[data-page]').forEach(page => {
    page.querySelectorAll<HTMLElement>('[data-line]').forEach(span => {
      const node = span.firstChild as Text | null
      if (!node || !range.intersectsNode(node)) return
      const from = range.startContainer === node ? range.startOffset : 0
      const to = range.endContainer === node ? range.endOffset : node.data.length
      const piece = node.data.slice(from, to)
      if (!piece) return
      const line = `${page.dataset.page}/${span.dataset.line}`
      out += (out ? line === last ? ' ' : '\n' : '') + piece
      last = line
    })
  })
  return out
}
