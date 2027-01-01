// Vergleich mit dem gespeicherten Stand: Der Editor merkt sich den Text vom letzten Speichern und alle Änderungen seither und nennt die
// Zeilen, die jetzt anders sind. Wer eine Änderung zurücknimmt (auch von Hand), hat wieder eine unveränderte Zeile.
// Nur der Zustand von CodeMirror, kein Fenster: So lässt es sich prüfen.
import { ChangeSet, type EditorState, type Extension, StateEffect, StateField, type Text } from '@codemirror/state'

/** Der Stand im Editor ist jetzt der gespeicherte */
export const markSaved = StateEffect.define<null>()
/** Mehr Zeilen je geänderter Stelle werden nicht einzeln markiert (ganzer Text ersetzt) */
const MAX_LINES = 20000

interface Since { saved: Text; changes: ChangeSet }
export const sinceSave = StateField.define<Since>({
  create: s => ({ saved: s.doc, changes: ChangeSet.empty(s.doc.length) }),
  update(v, tr) {
    if (tr.effects.some(e => e.is(markSaved))) return { saved: tr.newDoc, changes: ChangeSet.empty(tr.newDoc.length) }
    return tr.docChanged ? { saved: v.saved, changes: v.changes.compose(tr.changes) } : v
  },
})

/** Geänderte Stellen im jetzigen Text: from/to, bei reinem Löschen gleich. Stellen, an denen wieder dasselbe steht, zählen nicht */
export function changedRanges(state: EditorState): { from: number; to: number }[] {
  const { saved, changes } = state.field(sinceSave), out: { from: number; to: number }[] = []
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (toA - fromA === toB - fromB && saved.sliceString(fromA, toA) === state.doc.sliceString(fromB, toB)) return
    // Vorn und hinten Gleiches abziehen: Zusammengefasste Änderungen reichen oft weiter als das, was wirklich anders ist
    const a = saved.sliceString(fromA, toA), b = state.doc.sliceString(fromB, toB)
    let head = 0, tail = 0
    const max = Math.min(a.length, b.length)
    while (head < max && a.charCodeAt(head) === b.charCodeAt(head)) head++
    while (tail < max - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++
    out.push({ from: fromB + head, to: toB - tail })
  })
  return out
}

/** Nummern der Zeilen (ab 1), die seit dem Speichern anders sind, aufsteigend */
export function changedLines(state: EditorState): number[] {
  const out: number[] = [], doc = state.doc
  let last = 0
  for (const r of changedRanges(state)) {
    const a = doc.lineAt(r.from).number, b = Math.min(doc.lineAt(r.to).number, a + MAX_LINES)
    for (let n = Math.max(a, last + 1); n <= b; n++) out.push(n)
    last = Math.max(last, b)
  }
  return out
}

export const changeTracking: Extension = sinceSave
