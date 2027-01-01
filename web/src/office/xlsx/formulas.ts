// Formeln zwischen Excel-Datei und dmOffice übersetzen (docs/dmtable-excel.md).
//
// dmOffice rechnet überall mit ganzen Bereichen und schreibt den Überlauf in die Nachbarzellen. In einer gewöhnlichen Formel der Datei gilt aber die alte
// Regel: Steht ein Bereich dort, wo ein einzelner Wert gebraucht wird, zählt nur die eigene Zeile oder Spalte. Beim Lesen setzt singles() dafür ein „@“,
// beim Schreiben fällt es wieder weg. Was mit Bereichen rechnet, steht in der Datei als Matrixformel.
import { kindAt } from '../evaluate.ts'
import { type Box, colName, fromLocal, type Node, parse, parseTab, quoteSheet, type Ref, refSpans, rewrite, type TabRef, writeRef } from '../formula.ts'
import { FILE_NAME, UNSUPPORTED } from '../functionNames.ts'
import { FN, LAZY } from '../functions.ts'

/** Warum sich eine Formel nicht berechnen lässt. s: Name der Funktion, der Datei oder des Namens */
export interface Why { k: 'fn' | 'macro' | 'name' | 'file' | 'sheets' | 'data' | 'syntax'; s?: string }
class Refused { readonly why: Why; constructor(why: Why) { this.why = why } }
const refuse = (k: Why['k'], s?: string): never => { throw new Refused({ k, ...(s !== undefined ? { s } : {}) }) }

const low = (s: string) => s.toLowerCase()
const knows = (n: string) => n === 'TRUE' || n === 'FALSE' || Object.hasOwn(FN, n) || Object.hasOwn(LAZY, n)
const outside = (s: string, fn: (x: string) => string) => s.split(/("(?:[^"]|"")*")/).map((x, i) => i % 2 ? x : fn(x)).join('')

// ---------------- Wo nur ein Wert gemeint ist ----------------

const FRESH = new Set(['LET', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY'])
/** Geben mehrere Werte zurück. INDIREKT meint fast immer eine Zelle; ein Bereich fällt beim Nachrechnen auf */
const ARRAYS = new Set('TRANSPOSE MMULT MINVERSE MUNIT FREQUENCY TREND MODE.MULT SEQUENCE FILTER SORT SORTBY UNIQUE RANDARRAY TAKE DROP CHOOSECOLS CHOOSEROWS HSTACK VSTACK TOCOL TOROW WRAPROWS WRAPCOLS EXPAND TEXTSPLIT'.split(' '))
const isOne = (n: Node | undefined) => !n || n.t === 'val' && !n.miss && n.v === 1
const REFS = new Set([':', ' ', ','])
/** Stellen in einer gewöhnlichen Formel, an denen Excel aus mehreren Zellen die eine der eigenen Zeile oder Spalte nimmt. many: Kann dieser Name für mehrere Zellen stehen? */
export function singles(node: Node, many: (name: string) => boolean): number[] {
  const out = new Set<number>()
  const start = (n: Node): number | undefined => n.t === 'bin' || n.t === 'un' ? start(n.a) : n.t === 'call' ? start(n.f) : n.t === 'val' ? undefined : n.p
  const multi = (n: Node): boolean => {
    switch (n.t) {
      case 'ref': return !!n.r.b && (n.r.a.row !== n.r.b.row || n.r.a.col !== n.r.b.col || n.r.a.row == null)
      case 'tab': return !(n.x.from != null && n.x.to == null && n.x.parts.length === 1 && n.x.parts[0] !== 'data' && n.x.parts[0] !== 'all')
      case 'name': return many(n.s)
      case 'un': return n.op === '#'
      case 'bin': return REFS.has(n.op)
      case 'fn':
        if (n.name === 'OFFSET') return !!n.args[0] && multi(n.args[0]) && !n.args[3] || !isOne(n.args[3]) || !isOne(n.args[4])
        if (n.name === 'INDEX') return !!n.args[0] && multi(n.args[0]) && n.args.slice(1, 3).some(x => x.t === 'val' && (x.miss || x.v === 0))
        if (n.name === 'ROW' || n.name === 'COLUMN') return !!n.args[0] && multi(n.args[0])
        return ARRAYS.has(n.name)
      default: return false
    }
  }
  /** one: einzelner Wert gebraucht; ref: Bereich erlaubt; all: rechnet ohnehin mit ganzen Bereichen (SUMMENPRODUKT) */
  type Need = 'one' | 'ref' | 'all'
  const visit = (n: Node, need: Need): void => {
    if (need === 'one' && multi(n)) { const p = start(n); if (p !== undefined) out.add(p) }
    if (n.t === 'un') { if (n.op === '@' || n.op === '#') visit(n.a, 'ref'); else visit(n.a, need === 'all' ? 'all' : 'one') }
    else if (n.t === 'bin') { const x = REFS.has(n.op) ? 'ref' : need === 'all' ? 'all' : 'one'; visit(n.a, x); visit(n.b, x) }
    else if (n.t === 'fn') {
      if (FRESH.has(n.name)) return
      const own: Need = need === 'ref' ? 'ref' : 'one'
      if (n.name === 'IF') n.args.forEach((a, i) => visit(a, i ? own : 'one'))
      else if (n.name === 'IFERROR' || n.name === 'IFNA') n.args.forEach(a => visit(a, own))
      else if (n.name === 'CHOOSE') n.args.forEach((a, i) => visit(a, i ? own : 'one'))
      else if (n.name === 'ROW' || n.name === 'COLUMN' || n.name === 'ISREF') n.args.forEach(a => visit(a, 'ref'))
      else { const d = FN[n.name]; n.args.forEach((a, i) => { const k = d ? kindAt(d.args, i) : 's'; visit(a, need === 'all' || k === 'a' ? 'all' : k === 'r' ? 'ref' : 'one') }) }
    }
  }
  visit(node, 'one')
  return [...out].sort((a, b) => b - a)
}
const mark = (f: string, at: number[]) => at.reduce((s, p) => s.slice(0, p) + '@' + s.slice(p), f)

// ---------------- Lesen ----------------

/** Was ein Name in einer Formel bedeutet: key so heißt er hier; text wird eingesetzt; many: mehrere Zellen möglich */
export type Meaning = { key: string; many: boolean } | { text: (row: number, col: number) => string } | { why: Why }
export interface Place { /** Blatt der Formel (Nummer in der Datei) */ sheet: number; row: number; col: number }
export interface Book { /** Blätter in der Reihenfolge der Datei */ sheets: string[]; file(n: number): string; name(s: string, sheet: number): Meaning | null; /** Tabellenbereich: wie er hier heißt */ table(s: string): string | null; /** Genau die Daten eines Tabellenbereichs: als Verweis auf ihn, der mitwächst; undefined: etwas anderes */ body?(sheet: number, r: Ref): string | undefined; /** Gemerkte Formel: Namen, die hier anders heißen, und Dateien beim Namen */ own(src: string, sheet: number): string }
export type Read = { f: string } | { f: null; why: Why }

const POOL = new Set('SUM AVERAGE AVERAGEA COUNT COUNTA MIN MAX MINA MAXA PRODUCT STDEV STDEV.S STDEV.P STDEVP VAR VAR.S VAR.P VARP MEDIAN'.split(' '))
/** In LET und LAMBDA vergebene Namen */
export function boundNames(n: Node, out = new Set<string>()): Set<string> {
  if (n.t === 'fn') {
    if (n.name === 'LET') n.args.forEach((a, i) => { if (!(i % 2) && i < n.args.length - 1 && a.t === 'name') out.add(low(a.s)) })
    if (n.name === 'LAMBDA') n.args.slice(0, -1).forEach(a => { if (a.t === 'name') out.add(low(a.s)) })
    n.args.forEach(a => boundNames(a, out))
  } else if (n.t === 'bin') { boundNames(n.a, out); boundNames(n.b, out) } else if (n.t === 'un') boundNames(n.a, out)
  else if (n.t === 'call') { boundNames(n.f, out); n.args.forEach(a => boundNames(a, out)) }
  return out
}
/** „SINGLE(A1:A5)“ und „ANCHORARRAY(A1)“ aus der Datei: @A1:A5 und A1# */
function operators(s: string): string {
  for (let m; (m = /\b(SINGLE|ANCHORARRAY)\(/.exec(s));) {
    const from = m.index + m[0].length
    let e = from, open = 1
    for (let text = false; e < s.length; e++) { const c = s[e]; if (c === '"') text = !text; else if (!text && c === '(') open++; else if (!text && c === ')' && !--open) break }
    const x = s.slice(from, e), plain = !/[-+*/^&=<>,; ]/.test(x.replace(/'[^']*'|"[^"]*"|\([^()]*\)/g, ''))
    s = s.slice(0, m.index) + (m[1] === 'SINGLE' ? plain ? '@' + x : `@(${x})` : x + '#') + s.slice(e + 1)
  }
  return s
}
const simple = (c: string) => /^[\p{L}\p{N}_.]+$/u.test(c)
const column = (c: string) => `[${c.replace(/['[\]#@]/g, "'$&")}]`
/** Strukturierter Verweis in kurzer Schreibweise: Kunden[@Ort] */
export function tabText(x: TabRef): string {
  const cols = x.from == null ? '' : column(x.from) + (x.to == null ? '' : ':' + column(x.to))
  if (x.parts.length === 1 && x.parts[0] === 'this row') return `${x.tab}[@${x.from != null && x.to == null && simple(x.from) ? x.from : cols}]`
  const parts = x.parts.map(p => `[#${p.replace(/(^| )./g, c => c.toUpperCase())}]`)
  // Leerzeichen am Rand gehören nur in doppelten Klammern zum Namen
  if (!parts.length) return x.from == null ? `${x.tab}[]` : x.to == null && x.from.trim() === x.from ? x.tab + cols : `${x.tab}[${cols}]`
  return parts.length === 1 && !cols ? x.tab + parts[0] : `${x.tab}[${[...parts, ...(cols ? [cols] : [])].join(',')}]`
}

const beforeName = /(?<![\p{L}\p{N}_.\]])(?:'((?:[^'[\]]|'')+)'|([\p{L}_][\p{L}\p{N}_.]*))!([\p{L}_\\][\p{L}\p{N}_.\\]*)(?![\p{L}\p{N}_.\\(!:[$])/gu
/** Formel aus der Datei in unsere gespeicherte Form. array: Matrixformel, rechnet überall mit ganzen Bereichen */
export function readFormula(src: string, book: Book, at: Place, array = false): Read {
  try {
    let s = src.trim().replace(/^=/, '')
    if (/(?:^|[^\p{L}\p{N}_.])_xll\./u.test(s)) refuse('macro', /_xll\.([\p{L}\p{N}_.]+)/u.exec(s)?.[1])
    const many = new Set<string>()
    const meaning = (n: string, sheet: number): string => {
      const m = book.name(n, sheet)
      if (!m) return refuse('name', n)
      if ('why' in m) return refuse(m.why.k, m.why.s)
      if ('text' in m) return m.text(at.row, at.col)
      if (m.many) many.add(low(m.key))
      return m.key
    }
    const sheetOf = (n: string) => book.sheets.findIndex(x => low(x) === low(n))
    // „Blatt!Name“ ist damit aufgelöst. Bis zum Schluss steht ein Platzhalter da, sonst gälte der Name ein zweites Mal, dann auf dem eigenen Blatt
    const fixed: string[] = [], hold = (x: string) => `_dm_fest_${fixed.push(x) - 1}`
    s = outside(s, x => operators(x.replace(/_xl(?:fn|ws|pm|udf)\./gi, '').replace(/\[0\]!/g, '').replace(/(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!#REF!/gu, '#REF!'))
      // „Blatt!Name“
      .replace(beforeName, (all, q: string | undefined, w: string | undefined, n: string) => {
        if (/^[A-Z]{1,3}\d{1,7}$/i.test(n)) return all
        const i = sheetOf((q ?? w!).replace(/''/g, "'")); return hold(meaning(n, i < 0 ? at.sheet : i))
      }))
    // Erst die Verweise über mehrere Blätter und auf andere Dateien, damit sich der Rest zerlegen lässt
    const calls: string[] = []
    let last = ''
    s = rewrite(s, 'en', (k, x) => {
      if (k === 'op' && x === '(') { calls.push(last); last = '' } else if (k === 'op' && x === ')') { calls.pop(); last = '' } else if (k !== 'ws') last = k === 'fn' ? x : ''
      if (k !== 'ext') return undefined
      const file = /\[([^\]]*)\]/.exec(x)
      if (file) return refuse('file', /^\d+$/.test(file[1]) ? book.file(Number(file[1])) : file[1])
      const m = /^'?(.+?):(.+?)'?!(.+)$/.exec(x)!, a = sheetOf(m[1].replace(/''/g, "'")), b = sheetOf(m[2].replace(/''/g, "'"))
      if (a < 0 || b < 0 || !POOL.has(calls[calls.length - 1] ?? '') || Math.abs(b - a) > 60) return refuse('sheets')
      return book.sheets.slice(Math.min(a, b), Math.max(a, b) + 1).map(n => `${quoteSheet(n)}!${m[3]}`).join(',')
    })
    const bound = boundNames(parse(s).node)
    s = rewrite(s, 'en', (k, x) => {
      if (k === 'fn') {
        if (knows(x) || bound.has(low(x))) return x
        const m = book.name(x, at.sheet)
        if (m && 'key' in m) return m.key
        return Object.hasOwn(UNSUPPORTED, x) ? refuse('fn', x) : refuse('macro', x)
      }
      if (k === 'name') { if (bound.has(low(x))) return undefined; const done = /^_dm_fest_(\d+)$/.exec(x); if (done && fixed[+done[1]] !== undefined) return fixed[+done[1]]; const t = book.table(x); return t ? t + '[]' : meaning(x, at.sheet) }
      if (k === 'tab') { const r = parseTab(x), t = r.tab ? book.table(r.tab) : ''; if (t == null) return refuse('name', r.tab); return tabText({ ...r, tab: t }) }
      return undefined
    })
    let f = fromLocal(s, 'en'), p = parse(f)
    for (const r of p.refs) if (r.sheet != null && sheetOf(r.sheet) < 0) refuse('name', r.sheet)
    // $H$8:$H$47 über genau die Zeilen eines Tabellenbereichs verlängert Excel mit ihm
    if (book.body) for (const { from, to, ref } of refSpans(f, 'en').reverse()) {
      const x = f[to] === '#' || f[to] === ':' || f[from - 1] === ':' ? undefined : book.body(ref.sheet == null ? at.sheet : sheetOf(ref.sheet), ref)
      if (x) f = f.slice(0, from) + x + f.slice(to)
    }
    p = parse(f)
    return { f: array ? f : mark(f, singles(p.node, n => many.has(low(n)))) }
  } catch (e) { return { f: null, why: e instanceof Refused ? e.why : { k: 'syntax' } } }
}

/** Definierte Namen und Tabellenbereiche einer Datei */
export interface Defined { name: string; /** Kommentar und „ausgeblendet“ */ note?: string; off?: boolean; /** Nummer des Blatts, wenn der Name nur dort gilt */ local: number | null; text: string }
const ROWS = 1048576, COLS = 16384
/** Liefert zu jedem Namen seine Bedeutung. used sammelt, was in der Tabelle als Name bestehen bleibt: Schlüssel → Formel */
export function nameBook(defined: Defined[], tables: Map<string, string>, sheets: string[], file: (n: number) => string, body?: Book['body']): { book: Book; names(): Record<string, string>; /** Schlüssel je Name; nach names() */ keys: Map<Defined, string> } {
  const taken = new Set([...tables.values()].map(low)), keys = new Map<Defined, string>(), by = new Map<string, Defined>(), done = new Map<Defined, Meaning>(), out: Record<string, string> = {}
  for (const d of [...defined].sort((a, b) => Number(a.local != null) - Number(b.local != null))) {
    const base = taken.has(low(d.name)) ? `${d.name}_${(sheets[d.local ?? 0] ?? '').replace(/[^\p{L}\p{N}_.]/gu, '_')}` : d.name
    let key = base
    for (let i = 2; taken.has(low(key)); i++) key = `${base}_${i}`
    taken.add(low(key)); keys.set(d, key); by.set(`${d.local ?? ''}!${low(d.name)}`, d)
  }
  const book: Book = { sheets, file, body, table: s => tables.get(low(s)) ?? null, name: (s, sheet) => { const d = by.get(`${sheet}!${low(s)}`) ?? by.get('!' + low(s)); return d ? meaning(d) : null },
    own: (src, sheet) => {
      if (!src.includes('[') && ![...keys].some(([d, k]) => d.name !== k)) return src
      try { return rewrite(src, 'en', (k, s) => {
        if (k === 'ext') { const m = /^'?\[(\d+)\](.*)$/.exec(s), n = m && file(Number(m[1])), i = m ? m[2].lastIndexOf('!') : -1; return n && i >= 0 ? `'[${n.replace(/'/g, "''")}]${m![2].slice(0, i).replace(/'$/, '')}'${m![2].slice(i)}` : undefined }
        const d = k === 'name' ? by.get(`${sheet}!${low(s)}`) ?? by.get('!' + low(s)) : undefined; return d && keys.get(d) }) } catch { return src }
    } }
  const meaning = (d: Defined): Meaning => {
    const old = done.get(d), key = keys.get(d)!
    if (old) return old
    // Ein Name darf sich selbst verwenden (LAMBDA), darum zuerst eintragen
    done.set(d, { key, many: true })
    const r = readFormula(d.text, book, { sheet: d.local ?? 0, row: 0, col: 0 }, true)
    let m: Meaning
    if (r.f == null) m = { why: r.why }
    else {
      const p = parse(r.f), n = p.node, one = n.t === 'val' || n.t === 'ref' && (!n.r.b || n.r.a.row === n.r.b.row && n.r.a.col === n.r.b.col)
      const loose = p.refs.some(x => [x.a, x.b ?? x.a].some(e => !e.absCol || e.row != null && !e.absRow))
      if (n.t === 'val' && typeof n.v === 'object' && n.v) { const err = r.f; m = { text: () => err } }
      // Relativ zur Zelle, in der er verwendet wird: an Ort und Stelle einsetzen
      else if (loose) { const f = r.f; m = { text: (row, col) => { const x = wrap(f, row, col); return n.t === 'ref' ? x : `(${x})` } } }
      else { m = { key, many: !one }; out[key] = r.f }
    }
    done.set(d, m); return m
  }
  return { book, keys, names: () => { for (const d of defined) meaning(d); return out } }
}
/** Namen mit relativen Bezügen gelten ab A1; über den Rand geht es in Excel auf der anderen Seite weiter */
function wrap(f: string, row: number, col: number): string {
  const spans = refSpans(f, 'en').reverse()
  let s = f
  for (const { from, to, ref } of spans) {
    const end = (e: typeof ref.a) => ({ ...e, col: e.absCol ? e.col : (e.col + col) % COLS, row: e.row == null || e.absRow ? e.row : (e.row + row) % ROWS })
    s = s.slice(0, from) + writeRef({ ...ref, a: end(ref.a), b: ref.b && end(ref.b) }) + s.slice(to)
  }
  return s
}

// ---------------- Schreiben ----------------

export interface Target {
  /** Gibt es dieses Blatt? */ sheet(name: string): boolean
  /** Wie ein Name in der Datei heißt; null: gibt es nicht */ name(s: string): { key: string; many: boolean } | null
  /** Tabellenbereich als solcher in der Datei; false: durch gewöhnliche Bezüge ersetzen; null: gibt es nicht */ table(s: string): boolean | null
  /** Heutige Überschrift einer Spalte; null: gibt es nicht */ column(tab: string, col: string): string | null
  /** Zellen eines strukturierten Verweises */ cells(x: TabRef): { sheet: string; box: Box } | null
  /** Name des Tabellenbereichs um diese Zelle, für [@Ort] ohne Namen */ own?: string
}
/** Formel für Excel; null: Excel könnte sie nicht lesen und hielte die ganze Datei für beschädigt. array: als Matrixformel speichern */
export function writeFormula(f: string, t: Target, spills = false): { f: string; array: boolean } | null {
  try {
    // Bezüge prüfen und Namen übersetzen, noch in unserer Schreibweise
    const many = new Set<string>(), bound = boundNames(parse(f).node)
    const g = rewrite(f, 'en', (k, s) => {
      if (k === 'err' && s === '#CIRC!') throw new Error('Zirkel')
      if (k === 'name' && !bound.has(low(s))) { const n = t.name(s); if (!n) { if (t.table(s) === false) { const a = t.cells({ tab: s, parts: [], from: null, to: null }); if (a) return plainRef(a) } else if (t.table(s)) return s + '[]'; throw new Error('Name') } if (n.many) many.add(low(n.key)); return n.key }
      if (k === 'fn' && !knows(s) && !bound.has(low(s))) { const n = t.name(s); if (!n) throw new Error('Funktion'); return n.key }
      if (k !== 'tab') return undefined
      const x = parseTab(s), tab = x.tab || t.own, real = tab ? t.table(tab) : null
      if (real == null) throw new Error('Tabellenbereich')
      if (real) {
        const col = (c: string | null) => { if (c == null) return null; const n = t.column(tab!, c); if (n == null) throw new Error('Spalte'); return n }
        return tabText({ ...x, tab: tab!, from: col(x.from), to: col(x.to) })
      }
      const a = t.cells({ ...x, tab: tab! }); if (!a) throw new Error('Tabellenbereich')
      return plainRef(a)
    })
    const { refs, node } = parse(g), isMany = (n: string) => many.has(low(n))
    if (refs.some(r => r.sheet != null && !t.sheet(r.sheet) || [r.a, r.b ?? r.a].some(e => e.col >= COLS || (e.row ?? 0) >= ROWS || (e.row ?? 0) < 0))) return null
    // Gewöhnlich geht, wenn Excel ohne jedes „@“ an denselben Stellen nur den einen Wert nimmt
    const bare = rewrite(g, 'en', (k, s) => k === 'op' && s === '@' ? '' : undefined), same = mark(bare, singles(parse(bare).node, isMany)) === g
    // LET, LAMBDA und Überläufe (A1#) rechnen innen mit ganzen Bereichen, das gilt in der Datei nur für Matrixformeln. Zu viel davon schadet nicht
    const array = spills || /\)#|\d#/.test(g) || [...FRESH].some(n => g.includes(n + '(')) || !same && singles(node, isMany).length > 0
    return { f: fileText(array || !same ? g : bare, bound), array }
  } catch { return null }
}
/** Warum eine Formel auch hier kein Ergebnis hat: unbekannte Funktion oder unbekannter Name. known: gibt es diesen Namen? undefined: unvollständig oder ein anderer Grund */
export function whyNot(f: string, known: (name: string) => boolean): Why | undefined {
  let why: Why | undefined
  try {
    const bound = boundNames(parse(f).node)
    rewrite(f, 'en', (k, s) => {
      if (!why && (k === 'fn' ? !knows(s) : k === 'name') && !bound.has(low(s)) && !known(s)) why = { k: k === 'fn' ? 'fn' : 'name', s }
      return undefined
    })
  } catch { /* unvollständig */ }
  return why
}
const plainRef = ({ sheet, box }: { sheet: string; box: Box }) => { const a = (r: number, c: number) => `$${colName(c)}$${r + 1}`; return `${quoteSheet(sheet)}!${a(box.r1, box.c1)}${box.r1 === box.r2 && box.c1 === box.c2 ? '' : ':' + a(box.r2, box.c2)}` }
/** Schreibweise der Datei: Vorsätze, SINGLE und ANCHORARRAY, strukturierte Verweise in langer Form */
function fileText(f: string, bound: Set<string>): string {
  // @ und # stehen in der Datei als Funktion; das Ende ihres Bezugs kennt nur der Ausdruck, darum Klammern zählen
  const out: string[] = [], kinds: string[] = []
  rewrite(f, 'en', (k, s) => {
    kinds.push(k === 'op' ? s : k)
    out.push(k === 'fn' ? bound.has(low(s)) ? '_xlpm.' + s : s === 'TRUE' || s === 'FALSE' ? s : FILE_NAME(s) : k === 'name' && bound.has(low(s)) ? '_xlpm.' + s : k === 'tab' ? longTab(parseTab(s)) : s)
    return undefined
  })
  const close = (i: number): number => { for (let open = 0; i < kinds.length; i++) { if (kinds[i] === '(') open++; else if (kinds[i] === ')' && !--open) return i } return kinds.length - 1 }
  const open = (i: number): number => { for (let n = 0; i >= 0; i--) { if (kinds[i] === ')') n++; else if (kinds[i] === '(' && !--n) return i } return 0 }
  for (let i = 0; i < kinds.length; i++) if (kinds[i] === '#') {
    let from = i - 1; if (kinds[from] === ')') { from = open(from); if (kinds[from - 1] === 'fn') from-- }
    out[from] = '_xlfn.ANCHORARRAY(' + out[from]; out[i] = ')'
  }
  for (let i = kinds.length - 1; i >= 0; i--) if (kinds[i] === '@') {
    let to = i + 1
    for (;;) { if (kinds[to] === 'fn' && kinds[to + 1] === '(') to = close(to + 1); else if (kinds[to] === '(') to = close(to); if (kinds[to + 1] === '#') to++; if (kinds[to + 1] === ':') to += 2; else break }
    out[i] = '_xlfn.SINGLE('; out[to] += ')'
  }
  return out.join('')
}
const longTab = (x: TabRef) => x.parts[0] === 'this row' ? `${x.tab}[[#This Row]${x.from == null ? '' : ',' + column(x.from) + (x.to == null ? '' : ':' + column(x.to))}]` : tabText(x)
