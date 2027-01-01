// Kleine eigene Hervorhebungen für Formate, zu denen die eingebundenen Pakete nichts mitbringen: Stapeldateien, Protokolle,
// Ignore-Listen und Makefiles. Pug steht hier, weil die Hervorhebung des Pakets Werte aus der Datei an den Übersetzer für JavaScript
// gibt (Function); Dateiinhalt ist nie Code, und die Regeln der Seite (CSP) sperren das ohnehin. Jede liest
// Zeile für Zeile und färbt nur, was sich an der Zeile selbst sicher erkennen lässt.
import type { StreamParser, StringStream } from '@codemirror/language'

/** Steht die Lesemarke am Anfang eines Wortes? */
const wordStart = (s: StringStream) => s.pos === 0 || !/\w/.test(s.string.charAt(s.pos - 1))

const BATCH_WORDS = new Set('echo set if else for in do goto call exit setlocal endlocal pause shift not exist defined errorlevel equ neq lss leq gtr geq start cd chdir pushd popd md mkdir rd rmdir del erase copy xcopy move ren rename type title choice timeout cls ver'.split(' '))
export const batch: StreamParser<{ first: boolean }> = {
  name: 'batch',
  startState: () => ({ first: true }),
  token(s, st) {
    if (s.sol()) st.first = true
    if (s.eatSpace()) return null
    const first = st.first
    st.first = false
    if (first) {
      s.eat('@')
      if (s.match('::') || s.match(/^rem(?=\s|$)/i)) { s.skipToEnd(); return 'comment' }
      if (s.peek() === ':') { s.skipToEnd(); return 'labelName' }
      if (s.pos > 0 && s.current() === '@') { st.first = true; return 'operator' }
    }
    if (s.match(/^%(~[a-z$:~]*)?\d/i) || s.match(/^%%~?[a-z]/i) || s.match(/^%[^%\s]+%/) || s.match(/^![^!\s]+!/)) return 'macroName'
    if (s.match(/^"[^"]*"?/)) return 'string'
    if (wordStart(s) && s.match(/^[A-Za-z]+\b/)) return BATCH_WORDS.has(s.current().toLowerCase()) ? 'keyword' : null
    // Nach & und | beginnt ein neuer Befehl
    if (s.match(/^(&&?|\|\|?)/)) { st.first = true; return 'operator' }
    s.next()
    return null
  },
  languageData: { commentTokens: { line: 'rem ' } },
}

export const log: StreamParser<unknown> = {
  name: 'log',
  token(s) {
    if (s.eatSpace()) return null
    if (wordStart(s)) {
      if (s.match(/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?/) || s.match(/^\d\d:\d\d:\d\d(?:[.,]\d+)?/) || s.match(/^\d\d\.\d\d\.\d{4}\b/)) return 'number'
      if (s.match(/^(?:ERROR|ERR|FATAL|CRITICAL|CRIT|FAIL(?:ED|URE)?|FEHLER|EXCEPTION|PANIC|Error|Exception|Fehler)\b/)) return 'invalid'
      if (s.match(/^(?:WARN(?:ING)?|WARNUNG|Warning|Warnung)\b/)) return 'atom'
      if (s.match(/^(?:INFO|NOTICE|HINWEIS|DEBUG|DBG|TRACE|VERBOSE)\b/)) return 'keyword'
      if (s.match(/^\w+/)) return null
    }
    if (s.match(/^"[^"]*"/)) return 'string'
    s.next()
    return null
  },
}

export const ignore: StreamParser<unknown> = {
  name: 'ignore',
  token(s) {
    if (s.sol() && s.peek() === '#') { s.skipToEnd(); return 'comment' }
    if (s.sol() && s.eat('!')) return 'operator'
    s.skipToEnd()
    return null
  },
  languageData: { commentTokens: { line: '#' } },
}

export const makefile: StreamParser<{ recipe: boolean }> = {
  name: 'makefile',
  startState: () => ({ recipe: false }),
  token(s, st) {
    if (s.sol()) {
      st.recipe = s.peek() === '\t'
      if (!st.recipe) {
        if (s.match(/^-?(?:ifeq|ifneq|ifdef|ifndef|else|endif|include|sinclude|define|endef|export|unexport|override|vpath)\b/)) return 'keyword'
        if (s.match(/^[A-Za-z_.][\w.-]*(?=\s*(?:[:+?!]|::)?=)/)) return 'propertyName'
        if (s.match(/^[^\s:=#$]+(?=\s*:(?!=))/)) return 'labelName'
      }
    }
    if (s.eatSpace()) return null
    if (!st.recipe && s.peek() === '#') { s.skipToEnd(); return 'comment' }
    if (s.match(/^\$(?:\([^)\s]*\)?|\{[^}\s]*\}?|.)/)) return 'macroName'
    s.next()
    return null
  },
  languageData: { commentTokens: { line: '#' } },
}

const PUG_WORDS = /^(?:doctype|extends|include|block|append|prepend|mixin|if|else if|else|unless|case|when|default|each|for|while|yield)\b(?!\s*[(.#=])/
interface PugState {
  /** Tiefe der Klammern in den Attributen; 0: außerhalb */
  depth: number
  /** In den Attributen: Hier beginnt ein Name, sonst ein Wert */
  name: boolean
  /** Offenes Anführungszeichen eines Werts */
  quote: string
  /** Einrückung eines Kommentars, tiefere Zeilen gehören dazu; -1: keiner */
  note: number
  /** Am Anfang der Zeile, vor dem ersten Zeichen, das kein Leerraum ist */
  start: boolean
  /** Was in dieser Zeile folgt: das Element, Text oder ein Ausdruck */
  rest: 'tag' | 'text' | 'code'
}
/** Zeichenfolge bis zum Ende lesen; nur zwischen `…` darf sie über Zeilen gehen */
const pugString = (s: StringStream, st: PugState) => {
  for (let c = s.next(); c; c = s.next()) { if (c === '\\') s.next(); else if (c === st.quote) { st.quote = ''; return 'string' } }
  if (st.quote !== '`') st.quote = ''
  return 'string'
}
const pugValue = (s: StringStream, st: PugState) => {
  const c = s.peek()
  if (c === '"' || c === "'" || c === '`') { st.quote = c; s.next(); return pugString(s, st) }
  if (s.match(/^\d+(?:\.\d+)?\b/)) return 'number'
  if (s.match(/^(?:true|false|null|undefined)\b/)) return 'atom'
  if (s.match(/^(?:var|let|const|function|return|if|else|for|while|of|in|new|typeof)\b/)) return 'keyword'
  if (!s.match(/^[\w$]+/)) s.next()
  return null
}
export const pug: StreamParser<PugState> = {
  name: 'pug',
  startState: () => ({ depth: 0, name: true, quote: '', note: -1, start: true, rest: 'tag' }),
  token(s, st) {
    if (st.quote) return pugString(s, st)
    if (st.depth) {
      if (s.eatSpace()) return null
      if (st.depth === 1) {
        if (s.eat(',')) { st.name = true; return null }
        if (s.eat(')')) { st.depth = 0; return 'bracket' }
        if (st.name && s.match(/^[^\s,()=!"'`]+/)) return 'attributeName'
        if (s.match(/^!?=(?!=)/)) { st.name = false; return 'operator' }
      }
      if (s.match(/^[([{]/)) { st.depth++; return 'bracket' }
      if (s.match(/^[)\]}]/)) { st.depth--; return 'bracket' }
      const kind = pugValue(s, st)
      // Attribute dürfen auch nur durch Leerraum getrennt sein: Nach einem Wert folgt dann der nächste Name
      if (st.depth === 1 && !st.quote && s.match(/^\s+[^\s,()=!"'`+*/%<>&|?-][^\s,()=!"'`]*\s*!?=(?!=)/, false)) st.name = true
      return kind
    }
    if (s.sol()) { st.start = true; st.rest = 'tag' }
    if (st.start) {
      const at = s.indentation()
      if (st.note >= 0 && at > st.note) { s.skipToEnd(); return 'comment' }
      if (s.eatSpace()) return null
      st.start = false; st.note = -1
      if (s.match('//')) { st.note = at; s.skipToEnd(); return 'comment' }
      if (s.peek() === '<') { st.rest = 'text'; s.next(); return null }
      if (s.eat('|')) { st.rest = 'text'; return 'operator' }
      if (s.eat('-')) { st.rest = 'code'; return 'operator' }
      const word = s.match(PUG_WORDS) as RegExpMatchArray | null
      if (word) { st.rest = /^(?:doctype|extends|include|block|append|prepend)$/.test(word[0]) ? 'text' : 'code'; return 'keyword' }
      if (s.match(/^\+[\w-]+/)) return 'macroName'
    }
    if (st.rest === 'code') return s.eatSpace() ? null : pugValue(s, st)
    if (st.rest === 'text') {
      if (s.match(/^[#!]\{[^}]*\}?/)) return 'macroName'
      s.next(); s.eatWhile(/[^#!]/)
      return null
    }
    if (s.eat('(')) { st.depth = 1; st.name = true; return 'bracket' }
    if (s.match(/^\.[\w-]+/)) return 'className'
    if (s.match(/^#[\w-]+/)) return 'labelName'
    if (s.match(/^!?=/)) { st.rest = 'code'; return 'operator' }
    if (s.match(/^:\s*/)) return 'operator'
    if (s.match(/^[\w-]+/)) return 'tagName'
    if (s.eatSpace()) { st.rest = 'text'; return null }
    s.next()
    return null
  },
  languageData: { commentTokens: { line: '//' } },
}
