// Suche des Texteditors ohne Fenster: was gesucht wird und ein ganzer Durchlauf über einen Text. Reguläre Ausdrücke laufen nur im eigenen
// Thread (findWorker.ts) und nur hierüber.
import { SearchQuery } from '@codemirror/search'
import { EditorState } from '@codemirror/state'

export interface Find { text: string; replace: string; matchCase: boolean; regexp: boolean; word: boolean }

/** Die Suche, wie der Editor sie ausführt. literal: \n im Suchfeld ist kein Zeilenende, sondern steht für sich */
export const queryOf = (f: Find) => new SearchQuery({ search: f.text, replace: f.replace, caseSensitive: f.matchCase, regexp: f.regexp, wholeWord: f.word, literal: true })

/** Zustand mit denselben Zeilen wie im Editor: Nur \n trennt */
export const scanState = (text: string) => EditorState.create({ doc: text, extensions: EditorState.lineSeparator.of('\n') })

/** count: nur zählen. list: dazu die Stellen. all: dazu alle Ersatztexte. Eine Stelle: nur deren Ersatztext */
export type Want = 'count' | 'list' | 'all' | { from: number; to: number }
/** at: Anfang und Ende jedes Treffers hintereinander. inserts: Ersatztexte (bei einer einzelnen Stelle höchstens einer) */
export interface Found { n: number; at?: Uint32Array; inserts?: string[] }

/** Ersatztext eines Treffers: $& ist der Treffer, $1 bis $99 sind die Gruppen, $$ ein Dollarzeichen; \n ist ein
 * Zeilenumbruch, \t ein Tab, \\ ein umgekehrter Schrägstrich; Unbekanntes bleibt stehen */
export function expand(template: string, groups: ArrayLike<string | undefined>): string {
  let out = ''
  for (let i = 0; i < template.length; i++) {
    const c = template[i], next = template[i + 1]
    if (c === '\\' && next !== undefined && 'nt\\'.includes(next)) { out += next === 'n' ? '\n' : next === 't' ? '\t' : '\\'; i++; continue }
    if (c !== '$' || next === undefined) { out += c; continue }
    if (next === '$') { out += '$'; i++; continue }
    if (next === '&') { out += groups[0] ?? ''; i++; continue }
    // $12 ist Gruppe 12, wenn es sie gibt, sonst Gruppe 1 und eine 2
    const two = /^\d\d/.test(template.slice(i + 1, i + 3)) ? Number(template.slice(i + 1, i + 3)) : 0, one = /\d/.test(next) ? Number(next) : 0
    if (two > 0 && two < groups.length) { out += groups[two] ?? ''; i += 2 }
    else if (one > 0 && one < groups.length) { out += groups[one] ?? ''; i++ }
    else out += c
  }
  return out
}

/** Ganzer Durchlauf, genau so, wie der Editor sucht; nichts bei leerer oder ungültiger Suche */
export function collect(state: EditorState, f: Find, want: Want): Found {
  const q = queryOf(f), inserts: string[] = []
  let n = 0, at = new Uint32Array(want === 'count' ? 0 : 2048)
  if (q.valid) {
    const cur = q.getCursor(state)
    for (let x = cur.next(); !x.done; x = cur.next()) {
      const { from, to } = x.value
      // Gemischte Zeilenenden: Zwischen \r und \n ist kein Platz im Text. $ träfe sonst jede solche Zeile zweimal
      if (from === to && from > 0 && state.sliceDoc(from - 1, from + 1) === '\r\n') continue
      if (want !== 'count') {
        if (2 * n + 2 > at.length) { const more = new Uint32Array(at.length * 2); more.set(at); at = more }
        at[2 * n] = from; at[2 * n + 1] = to
        if (want === 'all' || typeof want === 'object' && want.from === from && want.to === to)
          inserts.push(f.regexp ? expand(f.replace, (x.value as { match?: RegExpExecArray }).match ?? [state.sliceDoc(from, to)]) : f.replace)
      }
      n++
    }
  }
  return want === 'count' ? { n } : { n, at: at.slice(0, 2 * n), ...(want === 'list' ? {} : { inserts }) }
}
/** Alle Treffer im ganzen Text zählen */
export const scan = (state: EditorState, f: Find): number => collect(state, f, 'count').n
