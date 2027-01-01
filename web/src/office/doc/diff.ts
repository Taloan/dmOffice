// Unterschied zweier Fassungen als kleinster Ersetzungsschritt.
import { type Node, Slice } from 'prosemirror-model'
import { ReplaceStep } from 'prosemirror-transform'

/** Nur der Inhalt zählt, nicht die Angaben am Dokument; null: Er ist gleich */
export function contentStep(from: Node, to: Node): ReplaceStep | null {
  const a = from.content.findDiffStart(to.content)
  if (a === null) return null
  let { a: x, b: y } = from.content.findDiffEnd(to.content)!
  const over = a - Math.min(x, y)
  if (over > 0) { x += over; y += over }
  const s = new ReplaceStep(a, x, to.slice(a, y))
  return s.apply(from).doc?.content.eq(to.content) ? s : new ReplaceStep(0, from.content.size, new Slice(to.content, 0, 0))
}
