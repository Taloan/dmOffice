// Zeilenenden im Editor (siehe bytes.ts): Nur \n trennt Zeilen, ein \r aus einer Datei mit gemischten Zeilenenden bleibt als Zeichen
// im Text. Hier steht, was dazu den Zustand von CodeMirror braucht, aber kein Fenster: So lässt es sich prüfen.
import { invertedEffects, transposeChars } from '@codemirror/commands'
import { type ChangeSpec, EditorState, type Extension, type StateCommand, StateEffect, StateField, type Text, type TransactionSpec } from '@codemirror/state'
import { type Eol, MAX_LINE, toLf } from './bytes.ts'

const crs = (t: Text, from = 0, to = t.length) => { let n = 0; for (const part of t.iterRange(from, to)) for (let i = part.indexOf('\r'); i >= 0; i = part.indexOf('\r', i + 1)) n++; return n }
/** Zahl der \r im Text: über null hat die Datei gemischte Zeilenenden. Zählt nur, was sich ändert */
export const crCount = StateField.define<number>({
  create: s => crs(s.doc),
  update(n, tr) {
    if (!tr.docChanged) return n
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, ins) => { if (toA > fromA) n -= crs(tr.startState.doc, fromA, toA); if (ins.length) n += crs(ins) })
    return n
  },
})
/** Bei gemischten Zeilenenden gehört das \r vor einem \n zum Zeilenende und bleibt daran: Wer am Ende der Zeile weiterschreibt, schreibt vor
 * das \r; fällt das \n weg (Zeilen verbinden, letzte Zeile löschen oder verschieben), fällt das \r mit weg; wird die Zeile bis zum Ende
 * überschrieben, bleibt es stehen. Sonst zerfiele das Zeilenende, und ein einzelnes \r bliebe in der Datei zurück. Einzelne \r der Datei
 * bleiben, wie sie sind, und das \r für sich allein lässt sich löschen */
const keepPairs = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || !tr.startState.field(crCount) || tr.isUserEvent('input.format') || tr.isUserEvent('eol')) return tr
  const old = tr.startState.doc, now = tr.newDoc, fix: { from: number; to?: number; insert?: string }[] = []
  tr.changes.iterChanges((fromA, toA, fromB, toB, ins) => {
    const next = now.sliceString(toB, toB + 1), first = now.sliceString(fromB, fromB + 1)
    if (old.sliceString(fromA - 1, fromA + 1) === '\r\n' && now.sliceString(fromB - 1, fromB) === '\r' && first !== '\n') {
      fix.push({ from: fromB - 1, to: fromB })
      if (toA === fromA) fix.push({ from: toB, insert: '\r' })
    } else if (toA > fromA && (toA > fromA + 1 || ins.length) && old.sliceString(toA - 1, toA + 1) === '\r\n' && next === '\n' && now.sliceString(toB - 1, toB) !== '\r') fix.push({ from: toB, insert: '\r' })
    else if (ins.length && now.sliceString(toB - 1, toB) === '\r' && next !== '\n') fix.push({ from: toB - 1, to: toB })
  }, true)
  return fix.length ? [tr, { changes: fix, sequential: true }] : tr
})
/** Gehört in jeden Zustand des Editors */
export const lineRules: Extension = [EditorState.lineSeparator.of('\n'), crCount, keepPairs]

/** Zeilenende, mit dem die \n des Textes gespeichert werden, solange kein \r im Text steht. Es gehört zum Zustand des Editors und
 * zum Verlauf: Rückgängig nimmt auch ein Umstellen zurück, und Text und Zeilenende passen immer zusammen. */
export const setEol = StateEffect.define<Eol>()
export const eolField = StateField.define<Eol>({
  create: () => 'lf',
  update(v, tr) { for (const e of tr.effects) if (e.is(setEol)) v = e.value; return v },
})
const eolPast = invertedEffects.of(tr => { const old = tr.startState.field(eolField); return tr.state.field(eolField) !== old ? [setEol.of(old)] : [] })
/** Zeilenende der geöffneten Datei. Bei gemischten Zeilenenden ist es 'lf' (bytes.ts): Jedes \n im Text ist dort ein einzelnes LF */
export const eolRules = (eol: Eol): Extension => [eolField.init(() => eol), eolPast]
/** Zeilenende umstellen; gemischte Zeilenenden werden dabei vereinheitlicht. Ein Schritt, der sich rückgängig machen lässt */
export const eolChange = (state: EditorState, eol: Eol): TransactionSpec => ({ changes: unifyChanges(state.doc), effects: setEol.of(eol), userEvent: 'eol' })

/** Bereich durch neuen Text ersetzen. Gleiches vorn und hinten bleibt unberührt, damit Schreibmarke und Ansicht möglichst stehen bleiben;
 * null: Es ändert sich nichts */
export function replaceChange(state: EditorState, from: number, to: number, text: string): { from: number; to: number; insert: string } | null {
  const old = state.sliceDoc(from, to)
  if (old === text) return null
  let head = 0, tail = 0
  const max = Math.min(old.length, text.length)
  while (head < max && old.charCodeAt(head) === text.charCodeAt(head)) head++
  while (tail < max - head && old.charCodeAt(old.length - 1 - tail) === text.charCodeAt(text.length - 1 - tail)) tail++
  return { from: from + head, to: to - tail, insert: text.slice(head, text.length - tail) }
}
/** Ganzen Text durch einen neu gesetzten ersetzen (JSON oder XML einrücken). Der hat überall \n: Bei gemischten Zeilenenden gilt danach das
 * häufigste der Datei für alle, statt dass aus jedem still ein LF wird. eol: dieses Zeilenende, sonst null.
 * keep: Der neue Text hat die Zeilenenden schon behalten (JSON Lines) */
export function reformat(state: EditorState, text: string, keep = false): { spec: TransactionSpec; eol: Eol | null } | null {
  const mixed = !keep && state.field(crCount) > 0, changes = replaceChange(state, 0, state.doc.length, mixed ? toLf(text) : text)
  if (!changes) return null
  if (!mixed) return { spec: { changes, userEvent: 'input.format' }, eol: null }
  const n = eolCounts(state.doc), eol: Eol = n.crlf >= n.lf && n.crlf >= n.cr ? 'crlf' : n.lf >= n.cr ? 'lf' : 'cr'
  return { spec: { changes, effects: setEol.of(eol), userEvent: 'input.format' }, eol }
}

/** Längste Zeile über der Grenze? Dann gibt es weder Hervorhebung noch Umbruch, sonst rechnet der Browser an einer einzigen Zeile */
export const hasLongLine = (doc: Text) => { for (const line of doc.iterLines()) if (line.length > MAX_LINE) return true; return false }

/** Gemischte Zeilenenden vereinheitlichen: die Änderungen, mit denen alle \r verschwinden (in einem Schritt, der sich rückgängig machen lässt) */
export function unifyChanges(doc: Text): ChangeSpec[] {
  const changes: ChangeSpec[] = []
  let pos = 0
  for (const part of doc.iterRange(0)) {
    for (let i = part.indexOf('\r'); i >= 0; i = part.indexOf('\r', i + 1)) {
      const at = pos + i
      // \r vor einem Zeilenende fällt weg, ein einzelnes \r wird selbst zum Zeilenende
      changes.push(doc.sliceString(at + 1, at + 2) === '\n' ? { from: at, to: at + 1 } : { from: at, to: at + 1, insert: '\n' })
    }
    pos += part.length
  }
  return changes
}

/** Zeilenenden im Text zählen, wie sie gespeichert würden (für die Anzeige bei gemischten Zeilenenden) */
export function eolCounts(doc: Text): { crlf: number; lf: number; cr: number } {
  let crlf = 0, cr = 0, prevCr = false
  for (const part of doc.iterRange(0)) {
    if (part === '\n') { if (prevCr) { crlf++; cr-- } prevCr = false; continue }
    for (let i = part.indexOf('\r'); i >= 0; i = part.indexOf('\r', i + 1)) cr++
    prevCr = part.endsWith('\r')
  }
  return { crlf, lf: doc.lines - 1 - crlf, cr }
}

/** Zeichen vor und hinter der Schreibmarke tauschen (Strg+T auf dem Mac). In einer Datei mit gemischten Zeilenenden steht \r im Text: Neben ihm
 * wird nicht getauscht, sonst fielen \r und \n auseinander */
export const swapChars: StateCommand = x => x.state.selection.ranges.some(r => x.state.sliceDoc(Math.max(0, r.from - 2), r.from + 2).includes('\r')) || transposeChars(x)
