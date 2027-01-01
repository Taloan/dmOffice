// Welche Dateien der Texteditor öffnet und welche Sprache zu welcher Endung gehört. Eine Tabelle für alles: Erkennen in der Ablage,
// Hervorhebung (langLoad.ts lädt das Paket zur Sprache) und Anzeigename in der Statuszeile. Ohne CodeMirror: Diese Datei gehört zum Startpaket.

/** Gruppe in der Sprachauswahl */
export type Group = 'text' | 'data' | 'web' | 'script' | 'code'
export const GROUPS: [Group, string][] = [['text', 'Text und Dokumente'], ['data', 'Daten und Einstellungen'], ['web', 'Web'], ['script', 'Skripte'], ['code', 'Programmiersprachen']]

export interface Lang {
  id: string
  /** Anzeigename; Eigennamen bleiben in jeder Sprache gleich, nur „Text“ wird übersetzt */
  name: string
  group: Group
  /** Endungen mit Punkt, klein geschrieben */
  exts: string[]
  /** Ganze Dateinamen (klein geschrieben): Dateien ohne Endung wie Makefile und solche, deren Name mehr sagt als die Endung */
  names: string[]
}

const row = (group: Group, id: string, name: string, exts: string, names = ''): Lang =>
  ({ id, name, group, exts: exts ? exts.split(' ').map(e => '.' + e) : [], names: names ? names.split(' ') : [] })

export const LANGS: Lang[] = [
  row('text', 'text', 'Text', 'txt text nfo lst srt vtt ics vcf rst adoc bib', 'readme license licence copying changelog authors notice todo install news hosts'),
  row('text', 'markdown', 'Markdown', 'md markdown mdown mkd'),
  row('text', 'log', 'Log', 'log'),
  row('text', 'tex', 'LaTeX', 'tex ltx sty cls'),
  row('text', 'textile', 'Textile', 'textile'),
  row('text', 'diff', 'Diff', 'diff patch'),

  row('data', 'json', 'JSON', 'json geojson webmanifest map'),
  row('data', 'jsonc', 'JSON mit Kommentaren', 'jsonc', 'tsconfig.json jsconfig.json .eslintrc .babelrc'),
  row('data', 'json5', 'JSON5', 'json5'),
  row('data', 'jsonl', 'JSON Lines', 'jsonl ndjson'),
  row('data', 'xml', 'XML', 'xml xsd xsl xslt svg plist csproj vbproj fsproj props targets config resx xaml kml gpx rss atom wsdl slnx nuspec'),
  row('data', 'dtd', 'DTD', 'dtd'),
  row('data', 'yaml', 'YAML', 'yaml yml', '.clang-format'),
  row('data', 'toml', 'TOML', 'toml', 'cargo.lock pipfile'),
  row('data', 'ini', 'INI', 'ini properties inf desktop url cfg conf', '.editorconfig .npmrc .env .gitconfig .gitmodules'),
  row('data', 'reg', 'REG', 'reg'),
  row('data', 'csv', 'CSV', 'csv tsv'),
  row('data', 'ignore', 'Ignore', '', '.gitignore .gitattributes .dockerignore .npmignore'),
  row('data', 'sql', 'SQL', 'sql'),
  row('data', 'protobuf', 'Protocol Buffers', 'proto'),
  row('data', 'turtle', 'Turtle', 'ttl'),
  row('data', 'sparql', 'SPARQL', 'rq sparql'),

  row('web', 'html', 'HTML', 'html htm xhtml vue'),
  row('web', 'css', 'CSS', 'css'),
  row('web', 'scss', 'SCSS', 'scss'),
  row('web', 'sass', 'Sass', 'sass'),
  row('web', 'less', 'Less', 'less'),
  row('web', 'stylus', 'Stylus', 'styl'),
  row('web', 'javascript', 'JavaScript', 'js mjs cjs'),
  row('web', 'jsx', 'JavaScript (JSX)', 'jsx'),
  row('web', 'typescript', 'TypeScript', 'ts mts cts'),
  row('web', 'tsx', 'TypeScript (TSX)', 'tsx'),
  row('web', 'coffeescript', 'CoffeeScript', 'coffee'),
  row('web', 'php', 'PHP', 'php phtml'),
  row('web', 'pug', 'Pug', 'pug jade'),
  row('web', 'jinja2', 'Jinja2', 'j2 jinja jinja2'),
  row('web', 'http', 'HTTP', 'http rest'),
  row('web', 'nginx', 'Nginx', 'nginx', 'nginx.conf'),
  row('web', 'wast', 'WebAssembly', 'wat wast'),

  row('script', 'shell', 'Shell', 'sh bash zsh ksh', '.bashrc .bash_profile .bash_aliases .profile .zshrc'),
  row('script', 'powershell', 'PowerShell', 'ps1 psm1 psd1'),
  row('script', 'batch', 'Batch', 'bat cmd'),
  row('script', 'vbscript', 'VBScript', 'vbs'),
  row('script', 'dockerfile', 'Dockerfile', 'dockerfile', 'dockerfile'),
  row('script', 'makefile', 'Makefile', 'mk mak', 'makefile gnumakefile'),
  row('script', 'cmake', 'CMake', 'cmake', 'cmakelists.txt'),
  row('script', 'nsis', 'NSIS', 'nsi nsh'),
  row('script', 'sieve', 'Sieve', 'sieve'),
  row('script', 'tcl', 'Tcl', 'tcl'),

  row('code', 'c', 'C', 'c h'),
  row('code', 'cpp', 'C++', 'cpp cc cxx hpp hh hxx ino'),
  row('code', 'csharp', 'C#', 'cs csx'),
  row('code', 'java', 'Java', 'java'),
  row('code', 'kotlin', 'Kotlin', 'kt kts'),
  row('code', 'scala', 'Scala', 'scala sc'),
  row('code', 'groovy', 'Groovy', 'groovy gradle', 'jenkinsfile'),
  row('code', 'python', 'Python', 'py pyw pyi'),
  row('code', 'ruby', 'Ruby', 'rb rake gemspec', 'gemfile rakefile'),
  row('code', 'perl', 'Perl', 'pl pm'),
  row('code', 'lua', 'Lua', 'lua'),
  row('code', 'r', 'R', 'r'),
  row('code', 'julia', 'Julia', 'jl'),
  row('code', 'octave', 'MATLAB/Octave', 'm'),
  row('code', 'rust', 'Rust', 'rs'),
  row('code', 'go', 'Go', 'go'),
  row('code', 'swift', 'Swift', 'swift'),
  row('code', 'objectivec', 'Objective-C', 'mm'),
  row('code', 'dart', 'Dart', 'dart'),
  row('code', 'vb', 'Visual Basic', 'vb bas'),
  row('code', 'fsharp', 'F#', 'fs fsx fsi'),
  row('code', 'ocaml', 'OCaml', 'ml mli'),
  row('code', 'haskell', 'Haskell', 'hs'),
  row('code', 'elm', 'Elm', 'elm'),
  row('code', 'erlang', 'Erlang', 'erl hrl'),
  row('code', 'clojure', 'Clojure', 'clj cljs cljc edn'),
  row('code', 'lisp', 'Lisp', 'lisp lsp el'),
  row('code', 'scheme', 'Scheme', 'scm ss'),
  row('code', 'pascal', 'Pascal', 'pas dpr lpr'),
  row('code', 'fortran', 'Fortran', 'f for f90 f95'),
  row('code', 'cobol', 'COBOL', 'cob cbl'),
  row('code', 'd', 'D', 'd'),
  row('code', 'haxe', 'Haxe', 'hx'),
  row('code', 'crystal', 'Crystal', 'cr'),
  row('code', 'glsl', 'GLSL', 'glsl vert frag'),
  row('code', 'verilog', 'Verilog', 'v sv'),
  row('code', 'vhdl', 'VHDL', 'vhd vhdl'),
  row('code', 'asm', 'Assembler', 's asm'),
]

export type LangId = string

const BY_EXT = new Map<string, Lang>(), BY_NAME = new Map<string, Lang>(), BY_ID = new Map<string, Lang>()
for (const l of LANGS) { BY_ID.set(l.id, l); for (const e of l.exts) BY_EXT.set(e, l); for (const n of l.names) BY_NAME.set(n, l) }

const base = (name: string) => name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1).toLowerCase()
const ext = (file: string) => { const dot = file.lastIndexOf('.'); return dot > 0 ? file.slice(dot) : '' }

/** Sprache einer Datei aus Name oder Endung; null: keine bekannte Textdatei */
export function langOf(name: string): Lang | null {
  const file = base(name)
  return BY_NAME.get(file) ?? BY_EXT.get(ext(file)) ?? null
}
export const langById = (id: string): Lang => BY_ID.get(id) ?? BY_ID.get('text')!
/** Öffnet der Texteditor diese Datei von sich aus? */
export const isTextFile = (name: string) => langOf(name) !== null
/** Schlichter Text und Texte zum Lesen: eigenes Symbol in der Liste, keine Vervollständigung beim Tippen */
const PROSE = new Set(['text', 'markdown', 'log', 'textile', 'csv'])
export const isProse = (id: string) => PROSE.has(id)
/** Quelltext oder Auszeichnung (eigenes Symbol in der Liste), im Unterschied zu schlichtem Text */
export const isCode = (name: string) => { const l = langOf(name); return !!l && !isProse(l.id) }
/** Alle Endungen, sortiert */
export const TEXT_EXTS: string[] = [...BY_EXT.keys()].sort()
/** Alle ganzen Dateinamen, sortiert */
export const TEXT_NAMES: string[] = [...BY_NAME.keys()].sort()

/** Zeilenende einer leeren oder neuen Datei, wenn die Art eines verlangt: Shell-Skripte laufen nur mit LF, Stapeldateien von Windows
 * brauchen CRLF. Sonst null, dann gilt das Zeilenende des Geräts. */
export function fixedEol(path: string): 'lf' | 'crlf' | null {
  const id = langOf(path)?.id
  return id === 'shell' || id === 'dockerfile' || id === 'makefile' ? 'lf' : id === 'batch' || id === 'reg' ? 'crlf' : null
}
