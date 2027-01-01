// Sprachpaket zu einer Sprache aus kinds.ts laden: jedes für sich und erst, wenn eine Datei dieser Sprache geöffnet wird.
import type { Extension } from '@codemirror/state'
import type { LangId } from './kinds.ts'

type Mode = Parameters<typeof import('@codemirror/language').StreamLanguage.define>[0]
/** Zeilenweise Hervorhebung (Paket legacy-modes oder ownModes.ts) */
const mode = async (pick: () => Promise<unknown>): Promise<Extension> => {
  const [{ StreamLanguage }, { tags }, parser] = await Promise.all([import('@codemirror/language'), import('@lezer/highlight'), pick() as Promise<Mode>])
  // Namen, die einzelne Hervorhebungen des Pakets benutzen, die es aber nicht als Farbe kennt
  const table: Record<string, typeof tags.heading> = { property: tags.propertyName, error: tags.invalid, symbol: tags.atom, 'block-keyword': tags.keyword }
  for (let n = 1; n <= 6; n++) table['heading-' + n] = tags.heading
  return StreamLanguage.define({ ...parser, tokenTable: { ...table, ...parser.tokenTable } })
}
const m = (pick: () => Promise<unknown>) => () => mode(pick)
const clike = () => import('@codemirror/legacy-modes/mode/clike'), cssModes = () => import('@codemirror/legacy-modes/mode/css')
const jsMode = () => import('@codemirror/legacy-modes/mode/javascript'), ml = () => import('@codemirror/legacy-modes/mode/mllike')
const own = () => import('./ownModes.ts'), props = m(async () => (await import('@codemirror/legacy-modes/mode/properties')).properties)
// JSON mit Kommentaren, JSON5 und JSON Lines: zeilenweise, damit Kommentare und mehrere Werte nicht als Fehler gefärbt werden
const looseJson = m(async () => (await jsMode()).json)

/** tags: Endmarken in HTML und XML von selbst ergänzen, auch in HTML innerhalb von PHP und Markdown. undefined: wie das Sprachpaket es vorgibt
 * (HTML und XML ohne, PHP und Markdown mit) */
type Tags = boolean | undefined
const htmlIn = async (tags: boolean) => (await import('@codemirror/lang-html')).html({ autoCloseTags: tags, matchClosingTags: false })
const LOAD: Record<string, ((tags: Tags) => Promise<Extension>) | null> = {
  text: null, csv: null,
  markdown: async tags => { const { markdown } = await import('@codemirror/lang-markdown'); return tags === undefined ? markdown() : markdown({ htmlTagLanguage: await htmlIn(tags) }) },
  log: m(async () => (await own()).log),
  tex: m(async () => (await import('@codemirror/legacy-modes/mode/stex')).stex),
  textile: m(async () => (await import('@codemirror/legacy-modes/mode/textile')).textile),
  diff: m(async () => (await import('@codemirror/legacy-modes/mode/diff')).diff),

  json: async () => (await import('@codemirror/lang-json')).json(),
  jsonc: looseJson, json5: looseJson, jsonl: looseJson,
  // Ergänzte Endmarken nur auf Wunsch: Sonst schreibt der Editor nichts, was man nicht getippt hat
  xml: async tags => (await import('@codemirror/lang-xml')).xml({ autoCloseTags: !!tags }),
  dtd: m(async () => (await import('@codemirror/legacy-modes/mode/dtd')).dtd),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  toml: m(async () => (await import('@codemirror/legacy-modes/mode/toml')).toml),
  ini: props, reg: props,
  ignore: m(async () => (await own()).ignore),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
  protobuf: m(async () => (await import('@codemirror/legacy-modes/mode/protobuf')).protobuf),
  turtle: m(async () => (await import('@codemirror/legacy-modes/mode/turtle')).turtle),
  sparql: m(async () => (await import('@codemirror/legacy-modes/mode/sparql')).sparql),

  html: async tags => (await import('@codemirror/lang-html')).html({ autoCloseTags: !!tags }),
  css: async () => (await import('@codemirror/lang-css')).css(),
  scss: m(async () => (await cssModes()).sCSS),
  sass: m(async () => (await import('@codemirror/legacy-modes/mode/sass')).sass),
  less: m(async () => (await cssModes()).less),
  stylus: m(async () => (await import('@codemirror/legacy-modes/mode/stylus')).stylus),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  jsx: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  typescript: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  tsx: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  coffeescript: m(async () => (await import('@codemirror/legacy-modes/mode/coffeescript')).coffeeScript),
  php: async tags => {
    const { php } = await import('@codemirror/lang-php')
    if (tags === undefined) return php()
    const h = await htmlIn(tags)
    return [php({ baseLanguage: h.language }), h.support]
  },
  pug: m(async () => (await own()).pug),
  jinja2: m(async () => (await import('@codemirror/legacy-modes/mode/jinja2')).jinja2),
  http: m(async () => (await import('@codemirror/legacy-modes/mode/http')).http),
  nginx: m(async () => (await import('@codemirror/legacy-modes/mode/nginx')).nginx),
  wast: m(async () => (await import('@codemirror/legacy-modes/mode/wast')).wast),

  shell: m(async () => (await import('@codemirror/legacy-modes/mode/shell')).shell),
  powershell: m(async () => (await import('@codemirror/legacy-modes/mode/powershell')).powerShell),
  batch: m(async () => (await own()).batch),
  vbscript: m(async () => (await import('@codemirror/legacy-modes/mode/vbscript')).vbScript),
  dockerfile: m(async () => (await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile),
  makefile: m(async () => (await own()).makefile),
  cmake: m(async () => (await import('@codemirror/legacy-modes/mode/cmake')).cmake),
  nsis: m(async () => (await import('@codemirror/legacy-modes/mode/nsis')).nsis),
  sieve: m(async () => (await import('@codemirror/legacy-modes/mode/sieve')).sieve),
  tcl: m(async () => (await import('@codemirror/legacy-modes/mode/tcl')).tcl),

  c: async () => (await import('@codemirror/lang-cpp')).cpp(),
  cpp: async () => (await import('@codemirror/lang-cpp')).cpp(),
  csharp: m(async () => (await clike()).csharp),
  java: async () => (await import('@codemirror/lang-java')).java(),
  kotlin: m(async () => (await clike()).kotlin),
  scala: m(async () => (await clike()).scala),
  groovy: m(async () => (await import('@codemirror/legacy-modes/mode/groovy')).groovy),
  python: async () => (await import('@codemirror/lang-python')).python(),
  ruby: m(async () => (await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  perl: m(async () => (await import('@codemirror/legacy-modes/mode/perl')).perl),
  lua: m(async () => (await import('@codemirror/legacy-modes/mode/lua')).lua),
  r: m(async () => (await import('@codemirror/legacy-modes/mode/r')).r),
  julia: m(async () => (await import('@codemirror/legacy-modes/mode/julia')).julia),
  octave: m(async () => (await import('@codemirror/legacy-modes/mode/octave')).octave),
  rust: async () => (await import('@codemirror/lang-rust')).rust(),
  go: async () => (await import('@codemirror/lang-go')).go(),
  swift: m(async () => (await import('@codemirror/legacy-modes/mode/swift')).swift),
  objectivec: m(async () => (await clike()).objectiveCpp),
  dart: m(async () => (await clike()).dart),
  vb: m(async () => (await import('@codemirror/legacy-modes/mode/vb')).vb),
  fsharp: m(async () => (await ml()).fSharp),
  ocaml: m(async () => (await ml()).oCaml),
  haskell: m(async () => (await import('@codemirror/legacy-modes/mode/haskell')).haskell),
  elm: m(async () => (await import('@codemirror/legacy-modes/mode/elm')).elm),
  erlang: m(async () => (await import('@codemirror/legacy-modes/mode/erlang')).erlang),
  clojure: m(async () => (await import('@codemirror/legacy-modes/mode/clojure')).clojure),
  lisp: m(async () => (await import('@codemirror/legacy-modes/mode/commonlisp')).commonLisp),
  scheme: m(async () => (await import('@codemirror/legacy-modes/mode/scheme')).scheme),
  pascal: m(async () => (await import('@codemirror/legacy-modes/mode/pascal')).pascal),
  fortran: m(async () => (await import('@codemirror/legacy-modes/mode/fortran')).fortran),
  cobol: m(async () => (await import('@codemirror/legacy-modes/mode/cobol')).cobol),
  d: m(async () => (await import('@codemirror/legacy-modes/mode/d')).d),
  haxe: m(async () => (await import('@codemirror/legacy-modes/mode/haxe')).haxe),
  crystal: m(async () => (await import('@codemirror/legacy-modes/mode/crystal')).crystal),
  glsl: m(async () => (await clike()).shader),
  verilog: m(async () => (await import('@codemirror/legacy-modes/mode/verilog')).verilog),
  vhdl: m(async () => (await import('@codemirror/legacy-modes/mode/vhdl')).vhdl),
  asm: m(async () => (await import('@codemirror/legacy-modes/mode/gas')).gas),
}

/** Erweiterung für die Sprache; leer für schlichten Text */
export const loadLang = async (id: LangId, tags?: boolean): Promise<Extension> => (await LOAD[id]?.(tags)) ?? []
/** Gibt es für diese Sprache eine Hervorhebung? */
export const hasHighlight = (id: LangId) => !!LOAD[id]
/** Sprachen mit Lader (für die Prüfung, dass Tabelle und Lader zusammenpassen) */
export const LOADERS = Object.keys(LOAD)
/** Sprachen, deren Paket den Aufbau des Textes kennt (und danach faltet); die übrigen lesen nur Zeile für Zeile */
const TREE = new Set(['markdown', 'json', 'xml', 'yaml', 'sql', 'html', 'css', 'javascript', 'jsx', 'typescript', 'tsx', 'php', 'c', 'cpp', 'java', 'python', 'rust', 'go'])
export const syntaxFold = (id: LangId) => TREE.has(id)
