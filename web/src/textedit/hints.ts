// Autovervollständigung des Texteditors, die Teile ohne CodeMirror (damit sie sich prüfen lassen): welche Funktionen eine Datei selbst
// festlegt und mit welchen Parametern, in welchem Aufruf die Schreibmarke steht, und welche Zeichenpaare sich von selbst schließen.
// Die Funktionen stammen nur aus dem Text der offenen Datei; Listen eingebauter Funktionen der Sprachen gibt es nicht.
import type { TextSettings } from './settings.ts'

const NAME = '[\\p{L}_$][\\p{L}\\p{N}_$]*'
/** Parameter in Klammern, mit höchstens einer weiteren Klammerebene darin (Vorgabewerte wie „x = f(1)“) */
const ARGS = '\\(((?:[^()]|\\([^()]*\\))*)\\)'
/** Wörter, nach denen eine Klammer keinen Aufruf einer eigenen Funktion beginnt */
const NOT_A_NAME = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'new', 'throw', 'await', 'typeof', 'sizeof', 'function', 'elif', 'with', 'do', 'try', 'foreach', 'until', 'unless', 'when', 'match', 'case', 'in', 'of', 'and', 'or', 'not', 'using', 'lock', 'fixed', 'delete', 'yield', 'assert', 'print', 'super', 'this'])
const DEFINITIONS = [
  // function name(a, b)   def name(a, b)   func name(a, b)   fn name(a, b)   sub name(a, b)
  new RegExp(`\\b(?:function\\*?|def|func|fn|fun|sub|proc|procedure)[ \\t]+(${NAME})[ \\t]*(?:<[^>\\n]*>)?[ \\t]*${ARGS}`, 'gu'),
  // const name = (a, b) =>   let name = function (a, b)
  new RegExp(`\\b(?:const|let|var)[ \\t]+(${NAME})[ \\t]*=[ \\t]*(?:async[ \\t]+)?(?:function[ \\t]*\\*?[ \\t]*)?${ARGS}[ \\t]*(?:=>|\\{|:)`, 'gu'),
  // Methoden und Funktionen mit Typ davor: „int name(int a) {“, „public static void name()“, „name(a, b) {“
  new RegExp(`^[ \\t]*((?:[\\p{L}\\p{N}_$<>\\[\\],.*&:?]+[ \\t]+)*)(${NAME})[ \\t]*${ARGS}[ \\t]*(?:const|override|noexcept)?[ \\t]*(?::[^{=;\\n]+)?\\{[ \\t]*$`, 'gmu'),
]
const MAX_TEXT = 1_000_000, MAX_FUNCTIONS = 4000, MAX_SAME = 3

/** An Kommas der obersten Ebene teilen */
export function splitArgs(args: string): string[] {
  const out: string[] = []
  let depth = 0, from = 0
  for (let i = 0; i < args.length; i++) {
    const ch = args[i]
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') depth++
    else if (ch === ')' || ch === ']' || ch === '}' || ch === '>') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) { out.push(args.slice(from, i)); from = i + 1 }
  }
  out.push(args.slice(from))
  const clean = out.map(a => a.replace(/\s+/g, ' ').trim())
  return clean.length === 1 && !clean[0] ? [] : clean
}

/** Funktionen, die der Text selbst festlegt: Name → Parameterlisten (mehrere bei gleichnamigen Funktionen) */
export function signatures(text: string): Map<string, string[][]> {
  const found = new Map<string, string[][]>()
  if (text.length > MAX_TEXT) return found
  let count = 0
  const add = (name: string, args: string) => {
    if (NOT_A_NAME.has(name) || count >= MAX_FUNCTIONS) return
    const list = found.get(name) ?? [], params = splitArgs(args), key = params.join(',')
    if (list.length >= MAX_SAME || list.some(p => p.join(',') === key)) return
    list.push(params); found.set(name, list); count++
  }
  DEFINITIONS.forEach((re, i) => {
    re.lastIndex = 0
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (i < 2) add(m[1], m[2])
      // Mit Wörtern davor nur, wenn keines davon eine Anweisung ist („return f(x) {“ gibt es nicht, „else if (x) {“ schon)
      else if (!m[1].trim().split(/[ \t]+/).some(w => NOT_A_NAME.has(w))) add(m[2], m[3])
    }
  })
  return found
}

export interface Call {
  name: string
  /** Stelle des Parameters, an dem die Schreibmarke steht (ab 0) */
  index: number
  /** Stelle der öffnenden Klammer in text */
  open: number
}

const QUOTES = '"\'`'
/** Der Aufruf, in dessen Klammern die Stelle pos steht; null: keiner. text reicht bis mindestens pos (davor höchstens einige tausend Zeichen) */
export function callAt(text: string, pos: number): Call | null {
  let depth = 0, index = 0
  for (let i = Math.min(pos, text.length) - 1, steps = 0; i >= 0 && steps < 4000; i--, steps++) {
    const ch = text[i]
    if (QUOTES.includes(ch)) {
      // Zeichenkette überspringen, wenn sie in derselben Zeile beginnt; sonst ist es ein einzelnes Zeichen (Apostroph)
      const line = text.lastIndexOf('\n', i - 1), start = text.lastIndexOf(ch, i - 1)
      if (start > line) { steps += i - start; i = start }
      // Ohne Gegenstück in der Zeile beginnt hier eine Zeichenkette, die noch offen ist: Was rechts davon stand, gehört zu ihr und zählt nicht.
      // Ein Apostroph mitten in einem Wort ist dagegen nur ein Zeichen
      else if (!(ch === '\'' && /\p{L}/u.test(text[i - 1] ?? '') && /\p{L}/u.test(text[i + 1] ?? ''))) { index = 0; depth = 0 }
    }
    else if (ch === ')' || ch === ']' || ch === '}') depth++
    else if (ch === '(' || ch === '[' || ch === '{') {
      if (depth > 0) { depth--; continue }
      // In einer Liste oder einem Objekt innerhalb der Klammern: Dessen Kommas zählen nicht
      // Rumpf einer Funktion, die als Wert übergeben wird: Darin wird kein Parameter des äußeren Aufrufs mehr geschrieben
      if (ch === '{' && /(?:=>|\))[ \t]*$/.test(text.slice(Math.max(0, i - 20), i))) return null
      if (ch !== '(') { index = 0; continue }
      const before = text.slice(Math.max(0, i - 200), i), m = new RegExp(`(${NAME})[ \\t]*$`, 'u').exec(before)
      if (!m || NOT_A_NAME.has(m[1])) return null
      // Die Festlegung der Funktion selbst ist kein Aufruf
      if (/\b(?:function\*?|def|func|fn|fun|sub|proc|procedure)[ \t]+$/u.test(before.slice(0, m.index))) return null
      return { name: m[1], index, open: i }
    }
    else if (ch === ',' && depth === 0) index++
  }
  return null
}

/** Welcher Parameter hervorgehoben wird: der an der Stelle, bei beliebig vielen Werten am Ende („...rest“, „*args“) der letzte; -1: keiner */
export function activeParam(params: string[], index: number): number {
  if (index < params.length) return index
  const last = params[params.length - 1] ?? ''
  return /^(?:\.\.\.|\*)|\.\.\.$|\bparams\b/.test(last) ? params.length - 1 : -1
}

/** Das Wort, das links von der Schreibmarke gerade getippt wird */
export const typedWord = (before: string) => /[\p{L}\p{N}_$]*$/u.exec(before)![0]

/** Soll beim Tippen vorgeschlagen werden? ownWords: Vorschläge aus den Wörtern der Datei brauchen ein angefangenes Wort */
export function suggestNow(word: string, s: Pick<TextSettings, 'completeFrom' | 'noNumbers'>, ownWords: boolean): boolean {
  if (!word) return !ownWords
  if (s.noNumbers && /^\p{N}/u.test(word)) return false
  return [...word].length >= s.completeFrom
}

/** Zeichen, die als Teil eines eigenen Zeichenpaars gehen: sichtbare einzelne Zeichen, keine Buchstaben und Ziffern */
export const pairChar = (code: number) => Number.isInteger(code) && code > 32 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) && code !== 127
  && !/[\p{L}\p{N}\p{Z}\p{C}\p{M}]/u.test(String.fromCodePoint(code))

export interface Pairs {
  /** Öffnende Zeichen, deren Gegenstück CodeMirror kennt: Klammern und Anführungszeichen */
  brackets: string[]
  /** Eigene Paare: links, rechts */
  own: [string, string][]
}
export function pairsOf(s: TextSettings): Pairs {
  const brackets = [s.closeRound && '(', s.closeSquare && '[', s.closeCurly && '{', s.closeDouble && '"', s.closeSingle && '\''].filter((x): x is string => !!x)
  const own: [string, string][] = []
  for (const [l, r] of [[s.pair1l, s.pair1r], [s.pair2l, s.pair2r], [s.pair3l, s.pair3r]]) {
    if (!pairChar(l) || !pairChar(r)) continue
    const left = String.fromCodePoint(l)
    if (!brackets.includes(left) && !own.some(p => p[0] === left)) own.push([left, String.fromCodePoint(r)])
  }
  return { brackets, own }
}
