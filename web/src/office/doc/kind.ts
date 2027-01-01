// Art und Angaben eines Absatzes ändern (Absatz, Überschrift, Titel; ebenso Zelle und Kopfzelle), ohne ihn zu ersetzen.
// Gemeinsames Bearbeiten: setNodeMarkup nimmt den ganzen Absatz heraus und setzt ihn neu ein. Verbindet oder teilt ihn ein anderer inzwischen, passt das nicht mehr,
// und die Änderung wäre samt Rückgängig verloren; löscht er ihn, bliebe ein leerer Absatz zurück. Der Schritt hier hält sich nur an den Anfang des Absatzes:
// Verbundene Absätze behalten ihn, mit einem gelöschten entfällt er. Er nennt nur, was sich ändert; anderes am Absatz bleibt, wie es gerade ist.
import { Fragment, type Node, type NodeType, type Schema, Slice } from 'prosemirror-model'
import { type Mappable, Step, StepMap, StepResult, type Transform } from 'prosemirror-transform'

type Attrs = Record<string, unknown>
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const has = (o: object, k: string) => Object.hasOwn(o, k)
const isCell = (t: NodeType) => t.spec.tableRole === 'cell' || t.spec.tableRole === 'header_cell'
/** Gewechselt wird nur zwischen Arten von Absätzen und zwischen Arten von Zellen */
const fits = (from: NodeType, to: NodeType) => from.isTextblock && to.isTextblock || isCell(from) && isCell(to)

export class KindStep extends Step {
  readonly pos: number
  /** Neue Art; null: Sie bleibt, wie sie dann gerade ist */
  readonly type: NodeType | null
  readonly set: Attrs
  constructor(pos: number, type: NodeType | null, set: Attrs) { super(); this.pos = pos; this.type = type; this.set = set }
  apply(doc: Node): StepResult {
    const n = doc.nodeAt(this.pos), type = this.type ?? n?.type
    if (!n || !type || !fits(n.type, type)) return StepResult.fail('Kein Absatz')
    const attrs: Attrs = {}
    for (const k of Object.keys(type.spec.attrs ?? {})) if (has(this.set, k)) attrs[k] = this.set[k]; else if (has(n.attrs, k)) attrs[k] = n.attrs[k]
    return StepResult.fromReplace(doc, this.pos, this.pos + 1, new Slice(Fragment.from(type.create(attrs, null, n.marks)), 0, 1))
  }
  getMap(): StepMap { return StepMap.empty }
  invert(doc: Node): KindStep {
    const old = doc.nodeAt(this.pos), now = this.apply(doc).doc?.nodeAt(this.pos)
    if (!old || !now) return new KindStep(this.pos, null, {})
    return new KindStep(this.pos, this.type && old.type, Object.fromEntries(Object.entries(old.attrs).filter(([k, v]) => !has(now.attrs, k) || !same(now.attrs[k], v))))
  }
  map(mapping: Mappable): KindStep | null { const r = mapping.mapResult(this.pos, 1); return r.deletedAfter ? null : new KindStep(r.pos, this.type, this.set) }
  toJSON(): object { return { stepType: 'dmKind', pos: this.pos, ...(this.type ? { type: this.type.name } : {}), set: this.set } }
  static fromJSON(schema: Schema, j: { pos?: unknown; type?: unknown; set?: unknown }): KindStep {
    const type = j.type === undefined ? null : typeof j.type === 'string' && has(schema.nodes, j.type) ? schema.nodes[j.type] : undefined
    if (!Number.isInteger(j.pos) || (j.pos as number) < 0 || type === undefined || !j.set || typeof j.set !== 'object' || Array.isArray(j.set)) throw new RangeError('Ungültig: dmKind')
    return new KindStep(j.pos as number, type, j.set as Attrs)
  }
}
Step.jsonID('dmKind', KindStep)

/** Statt setNodeMarkup: Der Absatz an pos bekommt die Art type und die Angaben attrs. Was attrs nicht nennt, bleibt; was die Art nicht kennt, entfällt. Ohne Unterschied kommt kein Schritt dazu. */
export function setKind(tr: Transform, pos: number, type: NodeType, attrs: Attrs): void {
  const n = tr.doc.nodeAt(pos)!, set = Object.fromEntries(Object.keys(type.spec.attrs ?? {}).filter(k => has(attrs, k) && !(has(n.attrs, k) && same(attrs[k], n.attrs[k]))).map(k => [k, attrs[k]])), keys = Object.keys(set)
  if (type !== n.type) tr.step(new KindStep(pos, type, set))
  else if (keys.length === 1) tr.setNodeAttribute(pos, keys[0], set[keys[0]])
  else if (keys.length) tr.step(new KindStep(pos, null, set))
}
