// Der Editor selbst: CodeMirror mit den Erweiterungen des Texteditors. Jede umschaltbare Einstellung hat ein eigenes Fach (Compartment),
// damit sich Zeilennummern, Umbruch, Sprache und Einrückung ändern lassen, ohne Verlauf und Auswahl zu verlieren.
// Der Inhalt einer Datei ist hier immer nur Text: CodeMirror setzt ihn als Textknoten ein, nie als HTML.
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, closeCompletion, completeAnyWord, completeFromList, type Completion, type CompletionContext, type CompletionResult, type CompletionSource, moveCompletionSelection, startCompletion } from '@codemirror/autocomplete'
import { copyLineDown, defaultKeymap, deleteLine, history, historyKeymap, indentWithTab, redo, redoDepth, selectAll, toggleComment, undo, undoDepth } from '@codemirror/commands'
import { bracketMatching, codeFolding, foldAll, foldCode, foldGutter, foldKeymap, foldService, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting, unfoldAll, unfoldCode } from '@codemirror/language'
import { type Diagnostic, linter, lintGutter } from '@codemirror/lint'
import { highlightSelectionMatches, search, selectNextOccurrence } from '@codemirror/search'
import { Compartment, EditorSelection, EditorState, type Extension, MapMode, Prec, RangeSetBuilder, StateEffect, StateField, type Text } from '@codemirror/state'
import { crosshairCursor, Decoration, type DecorationSet, drawSelection, dropCursor, EditorView, gutter, GutterMarker, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, highlightWhitespace, keymap, lineNumbers, rectangularSelection, showTooltip, type Tooltip, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { tags as tg } from '@lezer/highlight'
import { tokens } from '@fluentui/react-components'
import { accent, inkOf, look, soft } from '../shell/lookBase'
import { type Eol, type Indent, toLf } from './bytes.ts'
import { changedLines, changedRanges, changeTracking, markSaved, sinceSave } from './changes.ts'
import type { Problem } from './json.ts'
import { crCount, eolChange, eolCounts, eolField, eolRules, hasLongLine, lineRules, reformat, replaceChange, swapChars } from './eol.ts'
import { spotMarks } from './finder.ts'
import { activeParam, callAt, pairsOf, signatures, suggestNow, typedWord } from './hints.ts'
import { FONTS, LONG_LIST, SHORT_LIST, type TextSettings } from './settings.ts'

/** Farben der Hervorhebung: die Hervorhebungen der Gestaltung (docs/gestaltung.md), über inkOf hell wie dunkel lesbar */
const colors = HighlightStyle.define([
  { tag: [tg.comment, tg.meta], color: look.mute, fontStyle: 'italic' },
  { tag: [tg.keyword, tg.modifier, tg.operatorKeyword, tg.controlKeyword, tg.definitionKeyword, tg.moduleKeyword], color: inkOf(accent.violet) },
  { tag: [tg.string, tg.special(tg.string), tg.character, tg.attributeValue], color: inkOf(accent.green) },
  { tag: [tg.regexp, tg.escape, tg.url], color: inkOf(accent.cyan) },
  { tag: [tg.number, tg.bool, tg.null, tg.atom, tg.unit, tg.color], color: inkOf(accent.amber) },
  { tag: [tg.typeName, tg.className, tg.namespace, tg.tagName, tg.standard(tg.name)], color: inkOf(accent.blue) },
  { tag: [tg.function(tg.variableName), tg.function(tg.propertyName), tg.macroName, tg.labelName], color: inkOf(accent.cyan) },
  { tag: [tg.propertyName, tg.attributeName, tg.definition(tg.propertyName)], color: inkOf(accent.berry) },
  { tag: [tg.heading, tg.strong], fontWeight: '600' },
  { tag: tg.heading, color: inkOf(accent.blue) },
  { tag: tg.emphasis, fontStyle: 'italic' },
  { tag: tg.strikethrough, textDecoration: 'line-through' },
  { tag: tg.link, color: inkOf(accent.blue), textDecoration: 'underline' },
  { tag: [tg.inserted], color: inkOf(accent.green) },
  { tag: [tg.deleted, tg.invalid], color: inkOf(accent.rose) },
  { tag: [tg.processingInstruction, tg.documentMeta, tg.quote], color: look.mute },
])

const frame = EditorView.theme({
  '&': { height: '100%', color: look.ink, backgroundColor: tokens.colorNeutralBackground1 },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { lineHeight: '1.45', overflow: 'auto' },
  '.cm-content': { caretColor: look.ink, padding: '8px 0' },
  '.cm-line': { padding: '0 12px 0 6px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: look.ink, borderLeftWidth: '1.5px' },
  '.cm-gutters': { backgroundColor: look.pane, color: look.faint, border: 'none', borderRight: `1px solid ${look.line}` },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px', minWidth: '3ch' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: look.ink },
  '.cm-activeLine': { backgroundColor: look.raise },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: soft(tokens.colorBrandBackground, 28) },
  '.cm-selectionMatch': { backgroundColor: soft(accent.amber, 22) },
  '.cm-searchMatch': { backgroundColor: soft(accent.amber, 38), borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: soft(accent.amber, 75) },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: soft(accent.green, 35), outline: 'none' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: soft(accent.rose, 35) },
  '.cm-specialChar': { color: inkOf(accent.rose) },
  // Unsichtbar, aber an seinem Platz: An seiner Oberkante misst CodeMirror, wie weit der Text zu sehen ist. Mit display: none läge sie bei 0,
  // und jeder Sprung zu einem Treffer ginge an ihm vorbei
  '.cm-panels.cm-panels-bottom': { visibility: 'hidden', height: 0, overflow: 'hidden', border: 'none' },
  // Falten, geänderte Zeilen, Meldungen der Prüfung, Vorschläge
  '.cm-foldGutter .cm-gutterElement': { padding: '0 2px', cursor: 'pointer', color: look.faint, minWidth: '14px', textAlign: 'center' },
  '.cm-foldGutter .cm-gutterElement:hover': { color: look.ink },
  '.cm-foldPlaceholder': { backgroundColor: look.raise, border: `1px solid ${look.line}`, color: look.mute, borderRadius: '4px', padding: '0 6px', margin: '0 2px' },
  '.cm-changeGutter': { width: '4px' },
  '.cm-changedLine': { backgroundColor: accent.amber },
  '.cm-gutter-lint': { width: '16px' },
  '.cm-gutter-lint .cm-gutterElement': { padding: '0 0 0 3px' },
  '.cm-tooltip': { backgroundColor: tokens.colorNeutralBackground1, color: look.ink, border: `1px solid ${look.line}`, borderRadius: '8px', boxShadow: tokens.shadow16, overflow: 'hidden', fontSize: '13px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', maxHeight: '16em' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '3px 10px', lineHeight: '1.5' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand },
  '.cm-completionIcon': { display: 'none' },
  '.cm-completionDetail': { color: look.mute, fontStyle: 'normal', marginLeft: '12px' },
  '.cm-tooltip-lint': { maxWidth: '480px' },
  '.cm-tooltip.cm-params': { padding: '3px 10px', lineHeight: '1.5', maxWidth: '640px', whiteSpace: 'pre-wrap' },
  '.cm-params b': { color: tokens.colorBrandForeground1 },
  '.cm-params div + div': { color: look.mute },
  '.cm-diagnostic': { padding: '6px 10px', whiteSpace: 'pre-wrap', fontFamily: tokens.fontFamilyBase },
  '.cm-diagnostic-error': { borderLeft: `4px solid ${accent.rose}` },
  '.cm-diagnostic-warning': { borderLeft: `4px solid ${accent.amber}` },
})

// ---------------- Einrückungslinien ----------------

const blankLine = (s: string) => !/[^ \t\r]/.test(s)
/** Spalte, an der der Text einer Zeile beginnt */
const indentCols = (s: string, tab: number) => { let col = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 32) col++; else if (c === 9) col += tab - col % tab; else break } return col }

/** Senkrechte Linien an den Stufen der Einrückung: nur für die sichtbaren Zeilen, als Hintergrund der Zeile */
function indentGuides(unit: number): Extension {
  const build = (view: EditorView): DecorationSet => {
    const b = new RangeSetBuilder<Decoration>(), doc = view.state.doc, tab = view.state.tabSize
    const cols = (n: number) => { const text = doc.line(n).text; return blankLine(text) ? -1 : indentCols(text, tab) }
    for (const r of view.visibleRanges) {
      let prev = 0
      for (let n = doc.lineAt(r.from).number, end = doc.lineAt(r.to).number; n <= end; n++) {
        let c = cols(n)
        // Leere Zeile: so tief wie die flachere ihrer Nachbarn, damit die Linien durchlaufen
        if (c < 0) { let next = 0; for (let m = n + 1; m <= Math.min(doc.lines, n + 40); m++) { const x = cols(m); if (x >= 0) { next = x; break } } c = Math.min(prev, next) }
        else prev = c
        const levels = Math.min(40, Math.floor(c / unit))
        if (levels > 0) { const from = doc.line(n).from; b.add(from, from, Decoration.line({ class: 'cm-guides', attributes: { style: `--cm-guides:${levels}` } })) }
      }
    }
    return b.finish()
  }
  return [
    ViewPlugin.fromClass(class { decorations: DecorationSet; constructor(view: EditorView) { this.decorations = build(view) } update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = build(u.view) } }, { decorations: v => v.decorations }),
    EditorView.theme({ '.cm-guides': { backgroundImage: `repeating-linear-gradient(to right, ${look.line} 0, ${look.line} 1px, transparent 1px, transparent ${unit}ch)`, backgroundSize: `calc(var(--cm-guides) * ${unit}ch) 100%`, backgroundRepeat: 'no-repeat', backgroundPosition: '6px 0' } }),
  ]
}

// ---------------- Falten nach Einrückung ----------------

/** Für Sprachen, deren Paket keinen Aufbau kennt: Ein Block ist, was tiefer eingerückt folgt */
const foldByIndent = foldService.of((state, from) => {
  const doc = state.doc, line = doc.lineAt(from), tab = state.tabSize
  if (blankLine(line.text)) return null
  const own = indentCols(line.text, tab)
  let end = -1
  for (let n = line.number + 1; n <= doc.lines && n < line.number + 20000; n++) {
    const l = doc.line(n)
    if (blankLine(l.text)) continue
    if (indentCols(l.text, tab) <= own) break
    end = l.to
  }
  return end < 0 ? null : { from: line.to, to: end }
})

// ---------------- Geänderte Zeilen ----------------

const changedMark = new class extends GutterMarker { elementClass = 'cm-changedLine' }()
const changedCache = new WeakMap<object, Set<number>>()
const changedSet = (state: EditorState) => { const key = state.field(sinceSave); let set = changedCache.get(key); if (!set) changedCache.set(key, set = new Set(changedLines(state))); return set }
const changeGutter: Extension = gutter({
  class: 'cm-changeGutter',
  lineMarker: (view, line) => changedSet(view.state).has(view.state.doc.lineAt(line.from).number) ? changedMark : null,
  lineMarkerChange: u => u.startState.field(sinceSave) !== u.state.field(sinceSave),
})

export interface EngineOptions {
  parent: HTMLElement
  text: string
  /** Zeilenende der Datei (bytes.ts) */
  eol: Eol
  settings: TextSettings
  indent: Indent
  readOnly: boolean
  /** Aus bei großen Dateien und sehr langen Zeilen */
  rich: boolean
  /** Autovervollständigung mit allen Einstellungen (Auswahl der Vorschläge, Parameter, einzelne Zeichenpaare) */
  plus?: boolean
  /** Namen der Sonderzeichen und Ansagen in der Sprache der Oberfläche */
  phrases: Record<string, string>
  onUpdate: (u: ViewUpdate) => void
  /** Tastenkürzel, die der Rahmen bedient */
  onKey: { save: () => void; find: () => void; replace: () => void; goto: () => void; /** F3 und Umschalt+F3 */ next: (dir: 1 | -1) => void; print: () => void; zoom: (dir: 1 | -1 | 0) => void }
  /** Ergebnis der Formatprüfung, nach jedem Lauf; leer, wenn nichts zu beanstanden ist. null: nicht geprüft; ran: Der Lauf ist vorbei, er hat nur
   * kein Ergebnis (sonst steht er noch aus) */
  onProblems: (list: Problem[] | null, ran?: boolean) => void
  /** Meldung in der Sprache der Oberfläche */
  problemText: (p: Problem) => string
}

/** Was zur Sprache einer Datei gehört */
export interface LangSetup {
  lang: Extension
  /** Prüfung des Formats, rechnet im eigenen Thread; null: keine. Ihr Ergebnis null: nicht geprüft */
  check: ((doc: Text, wanted: () => boolean) => Promise<Problem[] | null>) | null
  /** Das Sprachpaket kennt den Aufbau und faltet danach; sonst wird nach Einrückung gefaltet */
  syntaxFold: boolean
  /** Beim Tippen Vorschläge zeigen (nicht in schlichtem Text) */
  typing: boolean
}

export interface Engine {
  view: EditorView
  setSettings(s: TextSettings, indent: Indent): void
  setLang(setup: LangSetup): void
  /** Der Stand im Editor ist gespeichert: Die Markierung geänderter Zeilen beginnt neu */
  saved(): void
  setReadOnly(on: boolean): void
  /** Ganzen Text ersetzen (anderer Stand geladen, andere Kodierung gelesen); der Verlauf beginnt neu */
  reset(text: string, rich: boolean, eol: Eol): void
  destroy(): void
}

/** Strg+Umschalt+Minus und Plus (deutsche Tastatur): Die eckigen Klammern des Pakets liegen dort auf AltGr und erreichen den Editor nicht.
 * Immer erledigt, auch wenn es nichts zu falten gibt: Sonst gälte die Taste als Strg+Plus und vergrößerte die Schrift */
const foldKeys = [{ key: 'Mod-_', run: (v: EditorView) => { foldCode(v); return true } }, { key: 'Mod-*', run: (v: EditorView) => { unfoldCode(v); return true } }]

const indentOf = (i: Indent): Extension => [indentUnit.of(i.tabs ? '\t' : ' '.repeat(i.width)), EditorState.tabSize.of(i.width)]

// ---------------- Autovervollständigung ----------------

/** Vorschläge der Sprache an dieser Stelle (Schlüsselwörter, Namen aus dem Aufbau des Textes) */
const langSources = (ctx: CompletionContext): CompletionSource[] =>
  ctx.state.languageDataAt<CompletionSource | readonly (string | Completion)[]>('autocomplete', ctx.pos).map(x => typeof x === 'function' ? x : completeFromList(x))
/** So viele Quellen einer Sprache werden gefragt (eingebettete Sprachen bringen je eine mit) */
const LANG_SOURCES = 4

/** Vorschläge nach den Einstellungen: woher sie kommen, ab wie vielen Zeichen, mit welcher Taste sie übernommen werden */
function suggestions(s: TextSettings, typing: boolean): Extension {
  const word = (ctx: CompletionContext) => typedWord(ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos))
  const fromLang = (i: number): CompletionSource => ctx => {
    if (!ctx.explicit && !suggestNow(word(ctx), s, false)) return null
    return langSources(ctx)[i]?.(ctx) ?? null
  }
  const fromFile: CompletionSource = async ctx => {
    if (!ctx.explicit && !suggestNow(word(ctx), s, true)) return null
    const found: CompletionResult | null = await completeAnyWord(ctx)
    if (!found) return null
    // Was die Sprache an dieser Stelle schon vorschlägt, steht sonst doppelt in der Liste
    const taken = new Set<string>()
    if (s.completeMode === 0) for (const r of await Promise.all(langSources(ctx).slice(0, LANG_SOURCES).map(src => src(ctx)))) for (const x of r?.options ?? []) taken.add(x.label)
    return { ...found, options: found.options.filter(x => !taken.has(x.label) && !(s.noNumbers && /^\p{N}/u.test(x.label))) }
  }
  const override = [...(s.completeMode !== 2 ? Array.from({ length: LANG_SOURCES }, (_, i) => fromLang(i)) : []), ...(s.completeMode !== 1 ? [fromFile] : [])]
  return [
    autocompletion({ activateOnTyping: typing, maxRenderedOptions: s.completeShort ? SHORT_LIST : LONG_LIST, override, defaultKeymap: false }),
    // Vor den übrigen Tasten: Tab rückt sonst ein, Enter beginnt sonst eine Zeile. Ohne offene Liste gelten die Tasten wie immer
    Prec.highest(keymap.of([
      { key: 'Ctrl-Space', run: startCompletion }, { mac: 'Alt-`', run: startCompletion }, { mac: 'Alt-i', run: startCompletion },
      { key: 'Escape', run: closeCompletion },
      { key: 'ArrowDown', run: moveCompletionSelection(true) }, { key: 'ArrowUp', run: moveCompletionSelection(false) },
      { key: 'PageDown', run: moveCompletionSelection(true, 'page') }, { key: 'PageUp', run: moveCompletionSelection(false, 'page') },
      ...(s.completeEnter ? [{ key: 'Enter', run: acceptCompletion }] : []), ...(s.completeTab ? [{ key: 'Tab', run: acceptCompletion }] : []),
    ])),
  ]
}

/** Funktionen der Datei. Während getippt wird, gilt der letzte Fund noch kurz weiter: Sonst liefe die Suche bei jedem Zeichen über den ganzen Text */
const known = new WeakMap<Text, Map<string, string[][]>>()
let lastFound: { at: number; map: Map<string, string[][]> } | null = null
const FOUND_FOR_MS = 1200
function signaturesOf(doc: Text) {
  let m = known.get(doc)
  if (m) return m
  if (lastFound && Date.now() - lastFound.at < FOUND_FOR_MS && doc.length > 50_000) return lastFound.map
  m = signatures(doc.toString()); known.set(doc, m); lastFound = { at: Date.now(), map: m }
  return m
}

/** Hinweis mit den Parametern, solange die Schreibmarke in den Klammern eines Aufrufs steht */
function paramTip(state: EditorState): Tooltip | null {
  const sel = state.selection.main
  if (!sel.empty || state.selection.ranges.length > 1) return null
  const from = Math.max(0, sel.head - 4000), call = callAt(state.sliceDoc(from, sel.head), sel.head - from)
  const lists = call && signaturesOf(state.doc).get(call.name)
  if (!call || !lists) return null
  return {
    pos: from + call.open, above: true, arrow: false,
    create() {
      const dom = document.createElement('div')
      dom.className = 'cm-params'
      for (const params of lists) {
        const row = dom.appendChild(document.createElement('div')), at = activeParam(params, call.index)
        row.append(call.name + '(')
        params.forEach((p, i) => { if (i) row.append(', '); if (i === at) row.appendChild(document.createElement('b')).textContent = p; else row.append(p) })
        row.append(')')
      }
      return { dom }
    },
  }
}
const paramHints = StateField.define<{ tip: Tooltip | null; key: string }>({
  create: state => { const tip = paramTip(state); return { tip, key: '' } },
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value
    const state = tr.state, sel = state.selection.main, from = Math.max(0, sel.head - 4000)
    const call = sel.empty ? callAt(state.sliceDoc(from, sel.head), sel.head - from) : null
    // Derselbe Aufruf, derselbe Parameter, derselbe Text: Der Hinweis bleibt stehen und wird nicht neu gezeichnet
    const key = call ? `${from + call.open}|${call.name}|${call.index}` : ''
    if (key === value.key && !tr.docChanged) return value
    const tip = call ? paramTip(state) : null
    return { tip, key }
  },
  provide: f => showTooltip.compute([f], state => state.field(f).tip),
})

/** Stellen der schließenden Zeichen, die der Editor zu einem eigenen Zeichenpaar ergänzt hat: Nur über sie springt die Schreibmarke hinweg */
const ownClosed = StateEffect.define<number[]>()
const ownClosers = StateField.define<number[]>({
  create: () => [],
  update(value, tr) {
    let next = value
    if (tr.docChanged) next = next.map(p => tr.changes.mapPos(p, 1, MapMode.TrackDel)).filter((p): p is number => p !== null)
    for (const e of tr.effects) if (e.is(ownClosed)) next = [...next, ...e.value]
    if (!next.length) return next
    // Wie bei den eingebauten Klammern: Verlässt die Schreibmarke die Zeile oder steht sie hinter dem Zeichen, gilt es als gewöhnlicher Text
    const head = tr.state.selection.main.head, line = tr.state.doc.lineAt(head)
    return next.filter(p => p >= head && p <= line.to)
  },
})
const SIMPLE = ['(', '[', '{', '\'', '"']

/** Von selbst schließen: die gewählten Klammern und Anführungszeichen, dazu eigene Zeichenpaare */
function closers(s: TextSettings): Extension {
  const { brackets, own } = pairsOf(s)
  let asking = false
  return [
    // Was die Sprache dazu angibt, bleibt (dreifache Anführungszeichen in Python, ` in JavaScript, Buchstaben vor einer Zeichenkette);
    // abgewählte Zeichen fallen heraus. CodeMirror nimmt nur die erste Angabe, deshalb steht diese vor der der Sprache
    brackets.length ? [closeBrackets(), Prec.highest(EditorState.languageData.of((state, pos, side) => {
      if (asking) return []
      asking = true
      try {
        const lang = state.languageDataAt<{ brackets?: string[] }>('closeBrackets', pos, side)[0]
        return [{ closeBrackets: { ...lang, brackets: (lang?.brackets ?? SIMPLE).filter(b => !SIMPLE.includes(b[0]) || brackets.includes(b[0])) } }]
      } finally { asking = false }
    }))] : [],
    own.length ? [ownClosers, EditorView.inputHandler.of((view, from, to, text) => {
      const state = view.state, main = state.selection.main
      if (view.composing || state.readOnly || state.selection.ranges.length > 1 || from !== main.from || to !== main.to) return false
      const opens = own.find(p => p[0] === text), closes = own.find(p => p[1] === text)
      // Das schließende Zeichen hat der Editor eben ergänzt: darüber hinweg, statt es doppelt zu schreiben
      if (closes && main.empty && state.field(ownClosers).includes(main.head) && state.sliceDoc(main.head, main.head + text.length) === text) {
        view.dispatch({ selection: EditorSelection.cursor(main.head + text.length), scrollIntoView: true, userEvent: 'input.type' })
        return true
      }
      if (!opens) return false
      const [l, r] = opens
      if (!main.empty) {
        // Markierter Text wird umschlossen und bleibt markiert
        view.dispatch({ changes: [{ from: main.from, insert: l }, { from: main.to, insert: r }], selection: EditorSelection.range(main.anchor + l.length, main.head + l.length), scrollIntoView: true, userEvent: 'input.type' })
        return true
      }
      // Wie die eingebauten Klammern: nicht direkt vor einem Wort
      const after = state.sliceDoc(main.head, main.head + 1)
      if (after && !/[\s)\]}:;>,]/.test(after)) return false
      view.dispatch({ changes: { from: main.head, insert: l + r }, selection: EditorSelection.cursor(main.head + l.length), effects: ownClosed.of([main.head + l.length]), scrollIntoView: true, userEvent: 'input.type' })
      return true
    })] : [],
  ]
}

export function createEngine(o: EngineOptions): Engine {
  const c = { fold: new Compartment(), guides: new Compartment(), complete: new Compartment(), params: new Compartment(), check: new Compartment(), changes: new Compartment(), lang: new Compartment(), numbers: new Compartment(), wrap: new Compartment(), space: new Compartment(), active: new Compartment(), brackets: new Compartment(), indent: new Compartment(), read: new Compartment(), zoom: new Compartment() }
  let rich = o.rich
  const NONE: LangSetup = { lang: [], check: null, syntaxFold: false, typing: false }
  const checker = (check: NonNullable<LangSetup['check']>): Extension => [
    linter(async view => {
      const doc = view.state.doc, len = doc.length, fresh = () => view.state.doc === doc && now.setup.check === check, list = await check(doc, fresh)
      // Inzwischen weitergetippt oder die Sprache umgestellt: Der nächste Lauf ist schon bestellt, so lange bleiben die bisherigen Meldungen
      if (!fresh()) return []
      o.onProblems(list, true)
      return (list ?? []).map((p): Diagnostic => ({ from: Math.min(p.from, len), to: Math.min(Math.max(p.to, p.from), len), severity: p.severity, message: o.problemText(p) }))
    }, { delay: 400 }),
    lintGutter(),
  ]
  /** Was von Sprache und Einstellungen zugleich abhängt. Bei großen Dateien (rich aus) entfällt alles, was den ganzen Text ansieht */
  const extras = (s: TextSettings, l: LangSetup) => ({
    fold: s.fold && rich ? [codeFolding(), foldGutter(), keymap.of([...foldKeys, ...foldKeymap]), l.syntaxFold ? [] : foldByIndent] : [],
    complete: !s.complete || !rich ? [] : o.plus ? suggestions(s, l.typing)
      : [autocompletion({ activateOnTyping: l.typing, maxRenderedOptions: LONG_LIST }), EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }])],
    params: o.plus && s.params && rich ? paramHints : [],
    check: s.check && rich && l.check ? checker(l.check) : [],
    changes: s.changes && rich ? changeGutter : [],
  })
  const parts = (s: TextSettings, indent: Indent) => ({
    guides: s.guides && rich ? indentGuides(indent.width) : [],
    numbers: s.lineNumbers ? [lineNumbers(), s.activeLine ? highlightActiveLineGutter() : []] : [],
    wrap: s.wrap && rich ? EditorView.lineWrapping : [],
    space: s.whitespace ? highlightWhitespace() : [],
    active: s.activeLine ? highlightActiveLine() : [],
    brackets: o.plus ? [s.brackets ? bracketMatching() : [], closers(s)] : s.brackets ? [bracketMatching(), closeBrackets()] : [],
    indent: indentOf(indent),
    zoom: EditorView.theme({ '.cm-scroller': { fontFamily: FONTS[s.font]?.css ?? FONTS[0].css, fontSize: `${(s.size * s.zoom / 100).toFixed(2)}px` } }),
  })
  // Nur lesen: Der Text bleibt mit der Tastatur erreichbar (Pfeiltasten, Suchen, Kopieren), aber ohne Bildschirmtastatur
  const read = (on: boolean): Extension => [EditorState.readOnly.of(on), EditorView.editable.of(!on), on ? EditorView.contentAttributes.of({ tabindex: '0' }) : []]
  const run = (f: () => void) => () => { f(); return true }
  const build = (text: string, eol: Eol, p: ReturnType<typeof parts>, x: ReturnType<typeof extras>, lang: Extension, readOnly: boolean) => EditorState.create({
    doc: text,
    extensions: [
      // Nur \n trennt Zeilen: Ein \r aus einer Datei mit gemischten Zeilenenden bleibt als Zeichen stehen
      lineRules, eolRules(eol), changeTracking,
      // Eingefügtes und Hineingezogenes bringt keine eigenen Zeilenenden mit
      EditorView.clipboardInputFilter.of(toLf),
      EditorState.phrases.of(o.phrases),
      history(), drawSelection(), dropCursor(), indentOnInput(),
      EditorState.allowMultipleSelections.of(true), rectangularSelection(), crosshairCursor(),
      highlightSpecialChars(), highlightSelectionMatches({ minSelectionLength: 2 }),
      // Das Suchfeld zeichnet der Rahmen; CodeMirror braucht nur ein (leeres) eigenes, damit die Treffer hervorgehoben werden
      search({ literal: true, createPanel: () => ({ dom: document.createElement('div') }) }),
      spotMarks,
      syntaxHighlighting(colors), frame,
      keymap.of([
        { key: 'Mod-s', run: run(o.onKey.save), preventDefault: true },
        { key: 'Mod-f', run: run(o.onKey.find), preventDefault: true },
        { key: 'Mod-h', run: run(o.onKey.replace), preventDefault: true },
        { key: 'Mod-g', run: run(o.onKey.goto), preventDefault: true },
        { key: 'Mod-p', run: run(o.onKey.print), preventDefault: true },
        { key: 'F3', run: run(() => o.onKey.next(1)), shift: run(() => o.onKey.next(-1)), preventDefault: true },
        { key: 'Mod-d', run: copyLineDown, preventDefault: true },
        { key: 'Mod-Shift-d', run: selectNextOccurrence, preventDefault: true },
        { key: 'Mod-Shift-k', run: deleteLine, preventDefault: true },
        { key: 'Mod-#', run: toggleComment, preventDefault: true },
        { key: 'Mod-+', run: run(() => o.onKey.zoom(1)), preventDefault: true },
        { key: 'Mod-=', run: run(() => o.onKey.zoom(1)), preventDefault: true },
        { key: 'Mod--', run: run(() => o.onKey.zoom(-1)), preventDefault: true },
        { key: 'Mod-0', run: run(() => o.onKey.zoom(0)), preventDefault: true },
        { mac: 'Ctrl-t', run: swapChars, preventDefault: true },
        ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab,
      ]),
      EditorView.domEventHandlers({ wheel(e) { if (!e.ctrlKey) return false; e.preventDefault(); o.onKey.zoom(e.deltaY < 0 ? 1 : -1); return true } }),
      c.check.of(x.check), c.changes.of(x.changes), c.numbers.of(p.numbers), c.fold.of(x.fold), c.complete.of(x.complete), c.params.of(x.params), c.guides.of(p.guides), c.lang.of(lang), c.wrap.of(p.wrap), c.space.of(p.space), c.active.of(p.active), c.brackets.of(p.brackets), c.indent.of(p.indent), c.zoom.of(p.zoom),
      c.read.of(read(readOnly)),
      EditorView.updateListener.of(o.onUpdate),
    ],
  })
  let now = { s: o.settings, indent: o.indent, setup: NONE, readOnly: o.readOnly }
  const view = new EditorView({ parent: o.parent, state: build(o.text, o.eol, parts(o.settings, o.indent), extras(o.settings, NONE), [], o.readOnly) })
  const reExtras = () => { const x = extras(now.s, now.setup); if (!now.s.check || !rich || !now.setup.check) o.onProblems(null); return [c.fold.reconfigure(x.fold), c.complete.reconfigure(x.complete), c.params.reconfigure(x.params), c.check.reconfigure(x.check), c.changes.reconfigure(x.changes)] }
  return {
    view,
    setSettings(s, indent) {
      now = { ...now, s, indent }
      const p = parts(s, indent)
      view.dispatch({ effects: [...reExtras(), c.guides.reconfigure(p.guides), c.numbers.reconfigure(p.numbers), c.wrap.reconfigure(p.wrap), c.space.reconfigure(p.space), c.active.reconfigure(p.active), c.brackets.reconfigure(p.brackets), c.indent.reconfigure(p.indent), c.zoom.reconfigure(p.zoom)] })
    },
    setLang(setup) { now.setup = setup; o.onProblems(null); view.dispatch({ effects: [c.lang.reconfigure(rich ? setup.lang : []), ...reExtras()] }) },
    saved() { view.dispatch({ effects: markSaved.of(null) }) },
    setReadOnly(on) { now.readOnly = on; view.dispatch({ effects: c.read.reconfigure(read(on)) }) },
    reset(text, withRich, eol) {
      rich = withRich
      o.onProblems(null)
      view.setState(build(text, eol, parts(now.s, now.indent), extras(now.s, now.setup), rich ? now.setup.lang : [], now.readOnly))
    },
    destroy() { view.destroy() },
  }
}

// ---------------- Befehle für Menüband und Suchfeld ----------------

export { copyLineDown, deleteLine, redo, redoDepth, selectAll, toggleComment, undo, undoDepth }
export { indentLess, indentMore, moveLineDown, moveLineUp } from '@codemirror/commands'

/** Zu Zeile (und Spalte) springen; Angaben außerhalb enden am Rand */
export function goTo(view: EditorView, line: number, col = 1) {
  const doc = view.state.doc, l = doc.line(Math.min(doc.lines, Math.max(1, Math.floor(line) || 1)))
  const pos = Math.min(l.to, l.from + Math.max(0, (Math.floor(col) || 1) - 1))
  view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
  view.focus()
}

/** Zeilenende umstellen: Gemischte Zeilenenden werden dabei vereinheitlicht, alles in einem Schritt, der sich rückgängig machen lässt */
export function changeEol(view: EditorView, eol: Eol) {
  if (view.state.field(eolField) !== eol || view.state.field(crCount) > 0) view.dispatch(eolChange(view.state, eol))
}

export { crCount, eolCounts, eolField, hasLongLine, reformat, foldAll, unfoldAll, changedRanges }

// ---------------- Umformen ----------------

/** Bereich durch neuen Text ersetzen, in einem Schritt, der sich rückgängig machen lässt. false: Es hat sich nichts geändert */
export function replaceRange(view: EditorView, from: number, to: number, text: string): boolean {
  const changes = replaceChange(view.state, from, to, text)
  if (changes) view.dispatch({ changes, userEvent: 'input.format' })
  return !!changes
}

/** Die Zeilen, auf die ein Zeilenbefehl wirkt: die markierten (ganze Zeilen), ohne Auswahl der ganze Text */
export function lineScope(view: EditorView): { from: number; to: number; all: boolean } {
  const sel = view.state.selection.main, doc = view.state.doc
  if (sel.empty) return { from: 0, to: doc.length, all: true }
  const last = doc.lineAt(sel.to)
  // Endet die Auswahl am Anfang einer Zeile, gehört diese Zeile nicht mehr dazu
  return { from: doc.lineAt(sel.from).from, to: last.from === sel.to && last.from > sel.from ? last.from - 1 : last.to, all: false }
}
/** Zeilenbefehl anwenden (Sortieren, Leerzeichen am Ende …) */
export function transformLines(view: EditorView, f: (text: string) => string): boolean {
  const { from, to } = lineScope(view)
  return replaceRange(view, from, to, f(view.state.sliceDoc(from, to)))
}
/** Jede Auswahl für sich umformen (Groß- und Kleinschreibung); die Auswahl bleibt auf dem neuen Text */
export function transformSelection(view: EditorView, f: (text: string) => string): boolean {
  const state = view.state
  if (state.selection.ranges.every(r => r.empty)) return false
  view.dispatch(state.changeByRange(r => { const text = f(state.sliceDoc(r.from, r.to)); return { changes: { from: r.from, to: r.to, insert: text }, range: EditorSelection.range(r.from, r.from + text.length) } }), { userEvent: 'input.format' })
  return true
}
