// Verbindet die Suchleiste (../FindPanel.tsx) mit dem Text des Dokuments (find.ts)
import { closeHistory } from 'prosemirror-history'
import type { Node } from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'
import { type RefObject, useEffect, useState } from 'react'
import { t } from '../../i18n'
import { type Find, noFind } from '../FindPanel'
import type { Query } from '../findText.ts'
import { boxOf, findKey, hitAfter, replaceHits, selectHit, stepHit } from './find.ts'

const same = (a: Query, b: Query) => a.text === b.text && !a.exact === !b.exact && !a.word === !b.word
/** say: Meldung unten im Fenster; before: vor dem Öffnen schließen, was gerade bearbeitet wird; back: die Tastatur zurück an den Text; aside: Hinweis zum Ersetzen in den Textfeldern und Noten an diesen Stellen, leer: keiner */
export function useDocFind(view: RefObject<EditorView | null>, stage: RefObject<HTMLElement | null>, say: (text: string) => void, before: () => void, back: () => void, aside: (doc: Node, boxes: number[]) => string = () => '') {
  const [find, setFind] = useState(noFind)
  const ask = (q: Query) => { const v = view.current; if (v) v.dispatch(v.state.tr.setMeta(findKey, { ask: { text: q.text, exact: q.exact, word: q.word } })) }
  const reveal = () => window.requestAnimationFrame(() => stage.current?.querySelector('.dm-hit-now')?.scrollIntoView({ block: 'center' }))
  const show = (i: number) => {
    const v = view.current, h = v && findKey.getState(v.state)?.hits[i]
    if (!v || !h) return
    v.dispatch(selectHit(v.state, h).setMeta(findKey, { now: i })); reveal()
  }
  const step = (by: 1 | -1) => { const v = view.current; if (v) show(stepHit(findKey.getState(v.state)!, by)) }
  const change = (x: Partial<Find>) => {
    const next = { ...find, ...x }
    setFind(next)
    if (!same(next, find)) { ask(next); reveal() }
  }
  const open = () => {
    const v = view.current; if (!v) return
    // Strg+F in der Leiste selbst: Was dort steht, bleibt
    const inside = find.open && !!document.activeElement?.closest('[role=search]')
    before()
    const sel = v.state.selection, picked = inside || sel.empty ? '' : v.state.doc.textBetween(sel.from, sel.to, '\n')
    const next = { ...find, open: true, focus: find.focus + 1, ...(picked && picked.length <= 100 && !picked.includes('\n') ? { text: picked } : {}) }
    setFind(next)
    if (!find.open || !same(next, find)) ask(next)
  }
  const close = () => { setFind(x => ({ ...x, open: false })); ask({ text: '' }); back() }
  /** true: Das Dokument ist geändert */
  const replace = (all: boolean): boolean => {
    const v = view.current; if (!v?.state) return false
    const f = findKey.getState(v.state)!, now = f.hits[f.now], old = v.state.doc
    // Steht gerade keiner da, zeigt der Knopf erst den nächsten
    if (!all && (!now || now.gone)) { let i = f.now, n = f.hits.length; do i = stepHit({ ...f, now: i }, 1); while (f.hits[i]?.gone && --n > 0); show(i); return false }
    // Jedes Ersetzen ist für Rückgängig ein eigener Schritt, „Alle“ zusammen einer
    const tr = closeHistory(v.state.tr), list = all ? f.hits : [now], n = replaceHits(tr, list, find.by)
    if (tr.docChanged) v.dispatch(tr)
    const done = v.state.doc !== old, hint = done ? aside(old, list.flatMap(h => h.gone ? [] : boxOf(h) ?? [])) : ''
    if (all) say([n === 1 ? t('1 Stelle ersetzt') : t('{n} Stellen ersetzt', { n }), hint].filter(Boolean).join(' · '))
    else { if (hint) say(hint); show(hitAfter(findKey.getState(v.state)!.hits, now, old, v.state.doc)) }
    return done
  }
  // Der Text wurde neu geladen (anderer Stand der Datei): Die offene Suche gilt auch für ihn
  useEffect(() => { const v = view.current, f = v && findKey.getState(v.state); if (find.open && f && !same(f, find)) ask(find) })
  return { find, open, close, step, change, replace }
}
