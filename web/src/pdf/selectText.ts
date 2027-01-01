// [feature:pdfedit]
// Text mit der Maus markieren: Neben dem Text (Zeilenende, Rand, Lücke zwischen zwei Absätzen) nimmt der Browser das nächste Element der Seite,
// das oft ein ganz anderer Block ist. Hier gilt dort die nächstgelegene Stelle im Text.

export interface Edge { left: number; top: number; right: number; bottom: number }

/** Nächstgelegenes Textstück und der Punkt darin, der (x,y) am nächsten liegt. Zuerst zählt die Zeile, dann die Stelle in ihr; upright = Zeilen laufen auf dem Bildschirm senkrecht. */
export function nearestText(boxes: Edge[], x: number, y: number, upright = false): { i: number; x: number; y: number } | null {
  const off = (v: number, a: number, b: number) => Math.max(a - v, v - b, 0)
  let i = -1, line = Infinity, along = Infinity
  boxes.forEach((b, n) => {
    if (b.right - b.left < 0.5 || b.bottom - b.top < 0.5) return
    const h = off(x, b.left, b.right), v = off(y, b.top, b.bottom), across = upright ? h : v, on = upright ? v : h
    // Stücke derselben Zeile haben nicht immer genau dieselbe Höhe
    if (across < line - 1 || across < line + 1 && on < along) { i = n; line = across; along = on }
  })
  if (i < 0) return null
  const b = boxes[i], put = (v: number, a: number, z: number) => { const m = Math.min(0.5, (z - a) / 4); return Math.min(Math.max(v, a + m), z - m) }
  return { i, x: put(x, b.left, b.right), y: put(y, b.top, b.bottom) }
}

type Caret = { node: Node; offset: number }
const inBox = (b: Edge, x: number, y: number) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom

/** Stelle im Text zu einem Punkt auf dem Bildschirm; free = neben dem Text */
function caretAt(root: HTMLElement, x: number, y: number): (Caret & { free: boolean }) | null {
  const layers = [...root.querySelectorAll<HTMLElement>('.pdfText')].filter(l => l.firstChild)
  if (!layers.length) return null
  const far = (l: HTMLElement) => { const b = l.getBoundingClientRect(); return Math.max(b.top - y, y - b.bottom, 0) + Math.max(b.left - x, x - b.right, 0) }
  const layer = layers.map(l => ({ l, d: far(l) })).reduce((a, b) => b.d < a.d ? b : a).l
  const texts = [...layer.querySelectorAll('span')].map(s => s.firstChild).filter((n): n is Text => n instanceof Text), boxes = texts.map(n => n.parentElement!.getBoundingClientRect())
  const at = nearestText(boxes, x, y, Number(layer.dataset.mainRotation ?? 0) % 180 !== 0)
  if (!at) return null
  const node = texts[at.i], free = !boxes.some(b => inBox(b, x, y))
  const doc = document as unknown as { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null }
  const p = doc.caretPositionFromPoint?.(at.x, at.y), r = p === undefined ? doc.caretRangeFromPoint?.(at.x, at.y) : null
  if (p?.offsetNode === node) return { node, offset: p.offset, free }
  if (r?.startContainer === node) return { node, offset: r.startOffset, free }
  // Etwas liegt über dem Text, etwa ein Formularfeld
  const b = boxes[at.i]
  return { node, offset: Math.round((at.x - b.left) / (b.right - b.left) * node.data.length), free }
}

/** Hält die Markierung beim Ziehen am Text; liefert die Funktion zum Abmelden */
export function steadySelection(root: HTMLElement): () => void {
  let start: Caret | null = null, on = false, at: { x: number; y: number } | null = null, frame = 0
  const apply = () => {
    const sel = window.getSelection()
    if (!on || !at || !sel?.rangeCount) return
    const c = caretAt(root, at.x, at.y)
    if (!c) return
    // Im Text selbst markiert der Browser richtig
    if (!c.free && !start) return
    const a: Caret = start ?? { node: sel.anchorNode!, offset: sel.anchorOffset }
    if (sel.anchorNode === a.node && sel.anchorOffset === a.offset && sel.focusNode === c.node && sel.focusOffset === c.offset) return
    sel.setBaseAndExtent(a.node, a.offset, c.node, c.offset)
  }
  const down = (e: MouseEvent) => {
    on = false; at = null; start = null
    // Doppelklick markiert ein Wort, Umschalt+Klick erweitert: beides bleibt beim Browser
    if (e.button !== 0 || e.detail > 1 || e.shiftKey || !(e.target as Element).closest?.('.pdfText')) return
    const c = caretAt(root, e.clientX, e.clientY)
    if (!c) return
    on = true
    if (c.free) start = c
  }
  const move = (e: MouseEvent) => {
    if (!on) return
    if (!(e.buttons & 1)) { on = false; return }
    at = { x: e.clientX, y: e.clientY }
    cancelAnimationFrame(frame); frame = requestAnimationFrame(apply)
  }
  // Vor der Seite, die die Markierung beim Loslassen auswertet
  const up = () => { apply(); on = false }
  root.addEventListener('mousedown', down, true)
  window.addEventListener('mousemove', move, true)
  window.addEventListener('pointerup', up, true)
  document.addEventListener('selectionchange', apply)
  return () => {
    cancelAnimationFrame(frame)
    root.removeEventListener('mousedown', down, true); window.removeEventListener('mousemove', move, true)
    window.removeEventListener('pointerup', up, true); document.removeEventListener('selectionchange', apply)
  }
}
// [/feature:pdfedit]
