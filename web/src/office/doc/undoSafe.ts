// Rückgängig und Wiederholen, die nicht hängen bleiben: Lässt sich ein Eintrag des Verlaufs nicht anwenden, entfällt er, und der nächste ist an der Reihe.
// Ohne das bliebe der unbrauchbare Eintrag oben liegen, und jeder weitere Versuch scheiterte an ihm.
import { history, redo as redoStep, undo as undoStep } from 'prosemirror-history'
import { type Command, type EditorState, Plugin, type Transaction } from 'prosemirror-state'

/** So legt prosemirror-history seinen Stand ab: je Schritt ein Eintrag mit seiner Verschiebung, selection beginnt einen Vorgang */
interface Item { map: unknown; step?: unknown; selection?: unknown; mirrorOffset?: number }
interface Items { length: number; get(i: number): Item; slice(from: number, to?: number): Items; append(x: Item[]): Items }
interface Branch { items: Items; eventCount: number; emptyItemCount(): number; compress(): Branch }
type Hist = Record<'done' | 'undone', Branch>
const KEY = 'history$'

/** Der oberste Vorgang entfällt. Seine Verschiebungen bleiben stehen: Die Einträge darunter und das Anpassen an Schritte anderer brauchen sie. */
export function dropEvent(state: EditorState, side: 'done' | 'undone'): Transaction | null {
  const hist = state.plugins.find(p => (p as unknown as { key: string }).key === KEY)?.getState(state) as Hist | undefined, b = hist?.[side]
  if (!hist || !b?.eventCount) return null
  let at = b.items.length - 1
  while (at >= 0 && !b.items.get(at).selection) at--
  if (at < 0) return null
  const bare: Item[] = [], Of = b.items.get(at).constructor as new (...x: unknown[]) => Item
  for (let i = at; i < b.items.length; i++) { const x = b.items.get(i); bare.push(new Of(x.map, undefined, undefined, x.mirrorOffset)) }
  const left = new (b.constructor as new (items: Items, n: number) => Branch)(b.items.slice(0, at).append(bare), b.eventCount - 1)
  return state.tr.setMeta(KEY, { redo: side === 'undone', historyState: Object.assign(Object.create(Object.getPrototypeOf(hist)), hist, { [side]: left }) })
}
const safe = (step: Command, side: 'done' | 'undone'): Command => (state, dispatch, view) => {
  for (;;) {
    let made: Transaction | null = null
    try { const any = step(state, dispatch && (tr => { made = tr })); if (made) dispatch!(made); return any } catch (e) {
      // Der Fehler beim Anwenden im Editor selbst ist keiner des Verlaufs. Trifft eine Angabe statt eines Absatzes auf Text, wirft ProseMirror einen gewöhnlichen Error.
      if (made) throw e
      const tr = dropEvent(state, side)
      if (!tr) return false
      console.warn('Ein Eintrag des Verlaufs passt nicht mehr und entfällt', e)
      state = state.apply(tr); dispatch!(tr)
    }
  }
}
export const undo = safe(undoStep, 'done'), redo = safe(redoStep, 'undone')

/** Nach dem Anpassen an Schritte anderer: Welcher Eintrag welchen zurücknimmt (mirrorOffset), vergisst prosemirror-history dabei. Dann hielte es gelöschten und wieder
 *  hergeholten Text für neuen, und das Tippen dieses Textes ließe sich nicht mehr zurücknehmen. count: so viele offene eigene Schritte wurden angepasst. */
function pair(was: Branch, now: Branch, tr: Transaction, count: number) {
  if (!was.eventCount || was === now) return
  const n = Math.min(was.items.length, count), start = was.items.length - n, left: number[] = []
  let until = tr.steps.length
  for (let k = 0; k < n; k++) { const pos = tr.mapping.getMirror(n - 1 - k); if (pos !== undefined) { left.push(start + k); until = Math.min(until, pos) } }
  const first = start + until - n
  // Hat der Verlauf dabei auch aufgeräumt, stehen die Einträge anders
  if (now.items.length !== first + left.length) return
  left.forEach((k, i) => {
    const off = was.items.get(k).mirrorOffset, old = off === undefined ? -1 : k - off, at = old < start ? old : left.includes(old) ? first + left.indexOf(old) : -1
    if (at >= 0) now.items.get(first + i).mirrorOffset = first + i - at
  })
}
/** Ab so vielen leeren Einträgen wird aufgeräumt, solange nichts Eigenes offen ist und alle Paare stimmen. prosemirror-history täte es erst ab 500, mitten im Anpassen. */
const EMPTY = 250
function paired(p: Plugin): Plugin {
  const spec = p.spec, state = spec.state!
  return new Plugin({ ...spec, state: { ...state, apply(tr, old, before, after) {
    const was = old as Hist, now = state.apply.call(p, tr, old, before, after) as Hist, count = tr.getMeta('rebased') as number | undefined
    if (count) { pair(was.done, now.done, tr, count); pair(was.undone, now.undone, tr, count) }
    else if (count === 0) for (const side of ['done', 'undone'] as const) if (now[side].eventCount && now[side].emptyItemCount() > EMPTY) now[side] = now[side].compress()
    return now
  } } })
}

/** Verlauf für den Editor. Rückgängig aus dem Menü des Browsers geht denselben Weg wie Strg+Z. */
export const undoHistory = (undoing: Command = undo, redoing: Command = redo, config?: Parameters<typeof history>[0]): Plugin[] => [new Plugin({ props: { handleDOMEvents: { beforeinput: (view, e) => {
  const c = e.inputType === 'historyUndo' ? undoing : e.inputType === 'historyRedo' ? redoing : null
  if (!c || !view.editable) return false
  e.preventDefault()
  c(view.state, view.dispatch, view)
  return true
} } } }), paired(history(config))]
