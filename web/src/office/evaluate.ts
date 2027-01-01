// Formeln rechnen. Werte sind einzelne Werte, Matrizen (feste oder berechnete) und Bereiche (Area: nur die Lage, gelesen wird bei Bedarf).
// Steht eine Matrix dort, wo eine Funktion einen einzelnen Wert erwartet, wird sie Wert für Wert gerechnet; das Ergebnis ist wieder eine Matrix.
// Die Funktionen selbst stehen in functions.ts (Aufbau: Def). Fehler eines einzelnen Werts werden geworfen, in Matrizen stehen sie an ihrer Stelle.
import { boxOf, type Box, type CellError, isError, type Lang, type Matrix, type Node, type Source, type Value } from './formula.ts'
import { FN, LAZY } from './functions.ts'
import { parseText } from './textFormat.ts'

export const fail = (err: string): CellError => ({ err })
export class Area {
  readonly sheet: string | null; readonly b: Box
  constructor(sheet: string | null, b: Box) { this.sheet = sheet; this.b = b }
  get rows() { return this.b.r2 - this.b.r1 + 1 }
  get cols() { return this.b.c2 - this.b.c1 + 1 }
}
/** Mehrere Bereiche: (A1:A3,C1) */
export class Union { readonly list: Area[]; constructor(list: Area[]) { this.list = list } }
export interface Env { readonly name: string; readonly v: Res; readonly up: Env | null }
/** LAMBDA; native: Rechenweg statt Formel */
export class Fn { readonly params: string[]; readonly body: Node; readonly env: Env | null; constructor(params: string[], body: Node, env: Env | null) { this.params = params; this.body = body; this.env = env } }
export type Res = Value | Matrix | Area | Union | Fn

/** Grenzen gegen Formeln, die endlos rechnen oder den Speicher füllen */
export const MAX_CELLS = 500_000, MAX_TEXT = 32767
const MAX_DEPTH = 1200, MAX_COST = 1e8
/** Ganze Spalten (A:A) reichen wie in Excel bis hier; gelesen wird nur der benutzte Teil (trim) */
const LAST_ROW = 1048575, LONG = 20_000

/** args: je Argument s einzelner Wert (Matrizen Wert für Wert), r Bereich oder Wert, a wie r, aber Ausdrücke darin rechnen auch in Excel ohne Matrixformel mit ganzen Bereichen; das letzte Zeichen gilt für alle weiteren.
 * err: Fehler kommen als Wert an, statt die Funktion zu beenden. */
export interface Def { args: string; min: number; max: number; err?: boolean; fn(a: (Res | undefined)[], c: Ctx): Res }
export type Lazy = (a: Node[], c: Ctx) => Res
export const kindAt = (args: string, i: number) => args[Math.min(i, args.length - 1)]

// ---------------- Werte umwandeln ----------------

export const toNum = (v: Value, lang?: Lang): number => {
  if (typeof v === 'number') return v
  if (v == null) return 0
  if (typeof v === 'boolean') return v ? 1 : 0
  if (isError(v)) throw v
  // Wie in Excel: „12,5“, „10 %“ und „01.02.2026“ gelten als Zahl, ein leerer Text nicht
  const n = parseText(v, lang)
  if (n == null) throw fail('#VALUE!')
  return n
}
export const toText = (v: Value, lang?: Lang): string => {
  if (isError(v)) throw v
  if (typeof v === 'string') return v
  if (v == null) return ''
  if (typeof v === 'boolean') return lang === 'en' ? (v ? 'TRUE' : 'FALSE') : v ? 'WAHR' : 'FALSCH'
  const s = Number(v.toPrecision(15)), t = Math.abs(s) >= 1e20 || (s !== 0 && Math.abs(s) < 1e-9) ? s.toExponential().replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E') : String(s)
  return lang === 'en' ? t : t.replace('.', ',')
}
export const toBool = (v: Value, lang?: Lang): boolean => {
  if (typeof v !== 'string') return toNum(v, lang) !== 0
  if (/^(true|wahr)$/i.test(v)) return true
  if (/^(false|falsch)$/i.test(v)) return false
  throw fail('#VALUE!')
}
const collator = new Intl.Collator('de', { sensitivity: 'accent' })
const near = (a: number, b: number) => a === b || (Math.abs(a - b) <= 1e-14 * Math.max(Math.abs(a), Math.abs(b)) && a.toPrecision(15) === b.toPrecision(15))
/** Reihenfolge wie in Excel: Zahl vor Text vor Wahrheitswert, Groß- und Kleinschreibung gleich, Zahlen auf 15 Stellen */
export function compare(a: Value, b: Value): number {
  if (isError(a)) throw a
  if (isError(b)) throw b
  if (a == null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0
  if (b == null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0
  if (typeof a === 'number' && typeof b === 'number') return near(a, b) ? 0 : a - b
  const rank = (v: Value) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  if (typeof a === 'string') { const x = a.toLowerCase(), y = (b as string).toLowerCase(); return x === y ? 0 : collator.compare(x, y) || (x < y ? -1 : 1) }
  return Number(a) - Number(b)
}
/** Kaufmännisch runden ohne den Fehler der Gleitkommazahlen (1,005 → 1,01). */
export const roundTo = (x: number, d: number, how: (n: number) => number = Math.round): number => {
  d = Math.trunc(d)
  if (d > 15 || !Number.isFinite(x)) return x
  if (d < -15) return 0
  // Bei negativer Stellenzahl teilen statt mit 0,001 malnehmen: das bliebe ungenau
  const up = 10 ** Math.abs(d), y = Number((d < 0 ? Math.abs(x) / up : Math.abs(x) * up).toPrecision(15)), r = how(y)
  return Math.sign(x) * (d < 0 ? r * up : r / up) + 0
}

// ---------------- Suchen ----------------

/** Muster (höchstens 255 Zeichen, wie in Excel) mit ? und * (~ davor: das Zeichen selbst) an Stelle from; ohne Rückschritte in Schleifen, darum auch bei vielen * schnell. whole: bis zum Ende. Ergebnis: Ende der Fundstelle oder -1 */
type Glob = { any: boolean; one: boolean; c: string }[]
export const globOf = (p: string): Glob => { if (p.length > 255) throw fail('#VALUE!'); const out: Glob = []; for (let i = 0; i < p.length; i++) { if (p[i] === '~' && /[?*~]/.test(p[i + 1] ?? '')) out.push({ any: false, one: false, c: p[++i].toLowerCase() }); else out.push({ any: p[i] === '*', one: p[i] === '?', c: p[i].toLowerCase() }) } return out }
export const hasWild = (s: string) => /[*?~]/.test(s)
export function globMatch(g: Glob, s: string): boolean {
  let i = 0, k = 0, star = -1, mark = 0
  while (i < s.length) {
    if (k < g.length && !g[k].any && (g[k].one || g[k].c === s[i])) { i++; k++ }
    else if (k < g.length && g[k].any) { star = k++; mark = i }
    else if (star >= 0) { k = star + 1; i = ++mark }
    else return false
  }
  while (k < g.length && g[k].any) k++
  return k === g.length
}
/** Erste Stelle ab from, an der das Muster beginnt; -1: keine */
export function globFind(g: Glob, s: string, from: number): number {
  const tail: Glob = [...g, { any: true, one: false, c: '' }]
  if (g[0]?.any) return globMatch(tail, s.slice(from)) ? from : -1
  const star = g.findIndex(x => x.any), head = star < 0 ? g : g.slice(0, star), starts = (i: number) => i + head.length <= s.length && head.every((x, k) => x.one || x.c === s[i + k])
  // Passt der Anfang, aber der Rest nicht, dann auch an keiner späteren Stelle
  for (let i = from; i <= s.length; i++) if (starts(i)) return star < 0 || globMatch(tail, s.slice(i)) ? i : -1
  return -1
}

/** Bedingung wie „>5“, „Miete“, „Mi*“. Zahlen und als Text gespeicherte Zahlen („007“) gelten wie in Excel als gleich. */
export function criterion(c: Value, lang?: Lang): (v: Value) => boolean {
  if (c == null) c = 0 // Verweis auf eine leere Zelle
  if (isError(c)) { const e = c.err; return v => isError(v) && v.err === e }
  // Ab 16 Ziffern ist eine Zahl ungenau: lange Nummern nur Zeichen für Zeichen vergleichen
  const same = (v: Value, x: number, raw: string) => typeof v === 'number' ? near(v, x) : typeof v === 'string' && (v === raw || (v.length <= 15 && v !== '' && parseText(v, lang) === x))
  if (typeof c === 'number') { const x = c, raw = String(c); return v => same(v, x, raw) }
  if (typeof c === 'boolean') return v => v === c
  const m = /^(<=|>=|<>|=|<|>)?(.*)$/s.exec(c)!, raw = m[2], op = m[1] ?? '='
  if (raw === '') {
    if (op === '<>') return v => v != null
    return m[1] === '=' ? v => v == null : op === '=' ? v => v == null || v === '' : () => false
  }
  const n = parseText(raw, lang)
  if (n != null) return v => {
    if (op === '=' || op === '<>') return same(v, n, raw) === (op === '=')
    if (typeof v !== 'number') return false
    const d = compare(v, n)
    return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0
  }
  const b = /^(true|wahr)$/i.test(raw) ? true : /^(false|falsch)$/i.test(raw) ? false : null
  if (b != null) return op === '=' ? v => v === b : op === '<>' ? v => v !== b : () => false
  if (op === '=' || op === '<>') {
    const g = hasWild(raw) ? globOf(raw) : null, low = raw.toLowerCase()
    const hit = (v: Value) => typeof v === 'string' ? (g ? globMatch(g, v.toLowerCase()) : v.toLowerCase() === low) : isError(v) && v.err === raw.toUpperCase()
    return op === '=' ? hit : v => !hit(v)
  }
  return v => { if (typeof v !== 'string') return false; const d = compare(v, raw); return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0 }
}

/** Genaue Suche in langen Listen: Wert → erste Stelle. Gilt, solange dieselbe Matrix gelesen wird. */
const indexes = new WeakMap<Matrix, Map<string, Map<string, number>>>()
const keyFor = (v: Value) => typeof v === 'number' ? 'n' + Number(v.toPrecision(15)) : typeof v === 'string' ? 's' + v.toLowerCase() : typeof v === 'boolean' ? 'b' + v : null
/** Stelle in Spalte (col) oder Zeile (row) at einer Matrix; mode 0: genau; 1: größter Wert ≤ Suchwert (aufsteigend sortiert); -1: kleinster ≥ Suchwert (absteigend) */
export function findIn(x: Value, m: Matrix, axis: 'row' | 'col', at: number, mode: number, wild = true): number {
  if (isError(x)) throw x
  if (x == null) x = 0
  const n = axis === 'col' ? m.length : m[0].length, get = (i: number) => axis === 'col' ? m[i][at] : m[at][i]
  if (!mode) {
    // Anders als bei ZÄHLENWENN bleibt Text hier Text: „007“ findet die Artikelnummer „007“, nicht die Zahl 7
    if (wild && typeof x === 'string' && hasWild(x)) { const g = globOf(x); for (let i = 0; i < n; i++) { const v = get(i); if (typeof v === 'string' && globMatch(g, v.toLowerCase())) return i } return -1 }
    if (n < 24) { for (let i = 0; i < n; i++) { const v = get(i); if (typeof v === typeof x && v !== null && !isError(v) && compare(v, x) === 0) return i } return -1 }
    let all = indexes.get(m); if (!all) indexes.set(m, all = new Map())
    const id = axis + at; let index = all.get(id)
    if (!index) { all.set(id, index = new Map()); for (let i = 0; i < n; i++) { const k = keyFor(get(i)); if (k != null && !index.has(k)) index.set(k, i) } }
    return index.get(keyFor(x)!) ?? -1
  }
  const fits = (v: Value) => v != null && !isError(v) && typeof v === typeof x
  if (mode > 0) {
    // Halbieren wie Excel: In unsortierten Listen kommt so dasselbe heraus
    let lo = 0, hi = n - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      let k = mid
      while (k <= hi && !fits(get(k))) k++
      if (k > hi) { hi = mid - 1; continue }
      if (compare(get(k), x) <= 0) lo = k + 1; else hi = mid - 1
    }
    while (hi >= 0 && !fits(get(hi))) hi--
    return hi
  }
  let hit = -1
  for (let i = 0; i < n; i++) { const v = get(i); if (!fits(v)) continue; if (compare(v, x) >= 0) hit = i; else break }
  return hit
}

// ---------------- Rechnen ----------------

const isMatrix = (r: unknown): r is Matrix => Array.isArray(r)

export class Ctx {
  readonly src: Source; readonly lang: Lang | undefined
  env: Env | null = null
  /** Die letzte Addition oder Subtraktion ergab bis auf Rechenungenauigkeit 0: Als Ergebnis der Formel gilt sie wie in Excel als 0 (0,5-0,4-0,1) */
  zero = false
  private depth = 0
  private cost = 0
  constructor(src: Source) { this.src = src; this.lang = src.lang }
  /** Aufwand zählen; zu viel beendet die Formel */
  spend(n: number) { const { budget } = this.src; if ((this.cost += n) > MAX_COST || budget && (budget.left -= n) < 0) throw fail('#CALC!') }
  num(r: Res | undefined, missing = 0): number { if (typeof r === 'number') return r; return r === undefined ? missing : toNum(this.one(r), this.lang) }
  int(r: Res | undefined, missing = 0): number { return Math.trunc(this.num(r, missing)) }
  text(r: Res | undefined, missing = ''): string { return r === undefined ? missing : toText(this.one(r), this.lang) }
  bool(r: Res | undefined, missing = false): boolean { return r === undefined ? missing : toBool(this.one(r), this.lang) }
  /** Einzelner Wert; bei mehreren der erste. Fehler werden geworfen. */
  one(r: Res): Value {
    const v = this.cell(r)
    if (isError(v)) throw v
    return v
  }
  cell(r: Res): Value {
    if (r instanceof Area) return this.read(r.sheet, r.b.r1, r.b.c1, r.b.r1, r.b.c1)[0][0]
    if (isMatrix(r)) return r[0][0]
    if (r instanceof Union) throw fail('#VALUE!')
    if (r instanceof Fn) throw fail('#CALC!')
    return r as Value
  }
  read(sheet: string | null, r1: number, c1: number, r2: number, c2: number): Matrix {
    this.spend((r2 - r1 + 1) * (c2 - c1 + 1))
    const m = this.src.range(sheet, r1, c1, r2, c2)
    if (!m) throw fail('#REF!')
    return m
  }
  /** Bereich ohne das leere Ende großer Angaben wie A2:A1048576. Gekürzt wird auf eine Länge, die nicht vom Anfang abhängt: Gleich lange Bereiche bleiben gleich lang. */
  trim(a: Area): Box {
    const { b } = a
    if (a.rows <= LONG) return b
    const used = this.src.used?.() ?? { row: this.src.lastRow(a.sheet), col: 701 }
    return { ...b, r2: Math.min(b.r2, b.r1 + Math.max(0, used.row)) }
  }
  /** Als Matrix; leere Zellen sind null, Fehler stehen darin */
  rows(r: Res): Matrix {
    if (r instanceof Area) { const b = this.trim(r); return this.read(r.sheet, b.r1, b.c1, b.r2, b.c2) }
    if (isMatrix(r)) return r
    if (r instanceof Union) return [r.list.flatMap(a => this.rows(a).flat())]
    if (r instanceof Fn) throw fail('#CALC!')
    return [[r as Value]]
  }
  /** Zahlen aus Argumenten: in Bereichen und Matrizen zählen nur echte Zahlen, direkt Angegebenes wird umgewandelt */
  numbers(args: (Res | undefined)[]): number[] {
    const out: number[] = []
    for (const a of args) {
      if (a === undefined) continue
      if (a instanceof Area || a instanceof Union || isMatrix(a)) { for (const line of this.rows(a)) for (const v of line) if (typeof v === 'number') out.push(v); else if (isError(v)) throw v } else out.push(toNum(a as Value, this.lang))
    }
    return out
  }
  /** wie numbers, Text in Bereichen zählt 0 und Wahrheitswerte 1 (MITTELWERTA …) */
  numbersA(args: (Res | undefined)[]): number[] {
    const out: number[] = []
    for (const a of args) if (a !== undefined) {
      if (!(a instanceof Area || a instanceof Union || isMatrix(a))) { out.push(toNum(a as Value, this.lang)); continue }
      for (const line of this.rows(a)) for (const v of line) { if (isError(v)) throw v; if (v != null) out.push(typeof v === 'string' ? 0 : Number(v)) }
    }
    return out
  }
  values(args: (Res | undefined)[]): Value[] { return args.flatMap(a => a === undefined ? [] : this.rows(a).flat()) }

  eval(n: Node): Res {
    if (++this.depth > MAX_DEPTH) { this.depth--; throw fail('#NUM!') }
    try { return this.node(n) } finally { this.depth-- }
  }
  private node(n: Node): Res {
    switch (n.t) {
      case 'val': if (isError(n.v)) throw n.v; return n.v
      case 'arr': return n.m
      case 'ref': return new Area(n.r.sheet, boxOf(n.r, LAST_ROW))
      case 'un': return this.unary(n.op, n.a)
      case 'bin': {
        if (n.op === ':' || n.op === ' ' || n.op === ',') return this.join(n.op, n.a, n.b)
        // Lange Ketten (A1+A2+…) ohne tiefe Verschachtelung
        const chain: (Node & { t: 'bin' })[] = []
        let left: Node = n
        while (left.t === 'bin' && left.op !== ':' && left.op !== ' ' && left.op !== ',') { chain.push(left); left = left.a }
        let a = this.flat(this.eval(left))
        for (let i = chain.length - 1; i >= 0; i--) a = this.lift([a, this.flat(this.eval(chain[i].b))], ([x, y]) => this.calc(chain[i].op, x, y))
        return a
      }
      case 'name': {
        const low = n.s.toLowerCase()
        for (let e = this.env; e; e = e.up) if (e.name === low) return e.v
        const def = this.src.name?.(n.s)
        if (!def) throw fail('#NAME?')
        const env = this.env; this.env = null
        try { return this.eval(def) } finally { this.env = env }
      }
      case 'tab': { const a = this.src.tab?.(n.x); if (!a) throw fail('#REF!'); return new Area(a.sheet, a.box) }
      case 'call': { const f = this.eval(n.f); if (!(f instanceof Fn)) throw fail('#VALUE!'); return this.invoke(f, n.args.map(x => this.eval(x))) }
      case 'fn': {
        const lazy = LAZY[n.name]
        if (lazy) return lazy(n.args, this)
        const def = FN[n.name]
        if (def) return this.call(def, n.args)
        // Ein Name kann eine eigene Funktion sein: LET(f,LAMBDA(x,x*2),f(3))
        const f = this.eval({ t: 'name', s: n.name })
        if (!(f instanceof Fn)) throw fail('#NAME?')
        return this.invoke(f, n.args.map(x => this.eval(x)))
      }
    }
  }
  invoke(f: Fn, args: Res[]): Res {
    if (args.length > f.params.length) throw fail('#VALUE!')
    const old = this.env
    let env = f.env
    f.params.forEach((p, i) => { env = { name: p, v: args[i] ?? null, up: env } })
    this.env = env; this.spend(1)
    try { return this.eval(f.body) } finally { this.env = old }
  }
  private unary(op: string, a: Node): Res {
    const r = this.eval(a)
    if (op === '@') return this.single(r)
    if (op === '#') {
      if (!(r instanceof Area)) throw fail('#REF!')
      const b = this.src.spill?.(r.sheet, r.b.r1, r.b.c1)
      if (!b) throw fail('#REF!')
      return new Area(r.sheet, b)
    }
    return this.lift([this.flat(r)], ([v]) => op === '+' ? v : op === '%' ? toNum(v, this.lang) / 100 : -toNum(v, this.lang))
  }
  /** „@“: der Wert in der eigenen Zeile oder Spalte */
  single(r: Res): Res {
    if (isMatrix(r)) return r[0][0]
    if (!(r instanceof Area) || (r.rows === 1 && r.cols === 1)) return r
    const { own } = this.src, { b } = r
    if (own && r.cols === 1 && own.row >= b.r1 && own.row <= b.r2) return new Area(r.sheet, { ...b, r1: own.row, r2: own.row })
    if (own && r.rows === 1 && own.col >= b.c1 && own.col <= b.c2) return new Area(r.sheet, { ...b, c1: own.col, c2: own.col })
    throw fail('#VALUE!')
  }
  private join(op: string, x: Node, y: Node): Res {
    const a = this.eval(x), b = this.eval(y), list = (r: Res) => { if (r instanceof Area) return [r]; if (r instanceof Union) return r.list; throw fail('#VALUE!') }, p = list(a), q = list(b)
    if (op === ',') return new Union([...p, ...q])
    const s = p[0].sheet ?? q[0].sheet, same = (u: string | null, v: string | null) => (u ?? s)?.toLowerCase() === (v ?? s)?.toLowerCase()
    if ([...p, ...q].some(z => !same(z.sheet, p[0].sheet))) throw fail(op === ':' ? '#REF!' : '#VALUE!')
    if (op === ':') { const all = [...p, ...q].map(z => z.b); return new Area(s, { r1: Math.min(...all.map(z => z.r1)), c1: Math.min(...all.map(z => z.c1)), r2: Math.max(...all.map(z => z.r2)), c2: Math.max(...all.map(z => z.c2)) }) }
    const hit = p.flatMap(u => q.flatMap(v => { const z = { r1: Math.max(u.b.r1, v.b.r1), c1: Math.max(u.b.c1, v.b.c1), r2: Math.min(u.b.r2, v.b.r2), c2: Math.min(u.b.c2, v.b.c2) }; return z.r1 <= z.r2 && z.c1 <= z.c2 ? [new Area(s, z)] : [] }))
    if (!hit.length) throw fail('#NULL!')
    return hit.length === 1 ? hit[0] : new Union(hit)
  }
  private calc(op: string, a: Value, b: Value): Value {
    const l = this.lang
    switch (op) {
      case '+': { const x = toNum(a, l), y = toNum(b, l); this.zero = near(x, -y); return x + y }
      case '-': { const x = toNum(a, l), y = toNum(b, l); this.zero = near(x, y); return x - y }
      case '*': return toNum(a, l) * toNum(b, l)
      case '/': { const x = toNum(a, l), y = toNum(b, l); if (y === 0) throw fail('#DIV/0!'); return x / y }
      case '^': { const x = toNum(a, l), y = toNum(b, l); if (!x && !y) throw fail('#NUM!'); if (!x && y < 0) throw fail('#DIV/0!'); return x ** y }
      case '&': return short(toText(a, l) + toText(b, l))
      default: { const d = compare(a, b); return op === '=' ? d === 0 : op === '<>' ? d !== 0 : op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0 }
    }
  }
  /** Bereich zu Wert oder Matrix machen */
  flat(r: Res): Value | Matrix {
    if (r instanceof Area) { if (r.rows === 1 && r.cols === 1) { const v = this.cell(r); if (isError(v)) throw v; return v } return this.rows(r) }
    if (isMatrix(r)) return r.length === 1 && r[0].length === 1 ? this.one(r) : r
    if (r instanceof Union) throw fail('#VALUE!')
    if (r instanceof Fn) throw fail('#CALC!')
    return r as Value
  }
  /** Wert für Wert rechnen; einzeilige und einspaltige Matrizen wiederholen sich, sonst fehlt der Wert (#NV) */
  lift(args: (Value | Matrix)[], fn: (v: Value[]) => Res): Value | Matrix {
    if (!args.some(isMatrix)) return this.plain(fn(args as Value[]))
    const m = args.map(a => isMatrix(a) ? a : [[a]]), R = Math.max(...m.map(x => x.length)), C = Math.max(...m.map(x => x[0].length))
    if (R * C > MAX_CELLS) throw fail('#NUM!')
    this.spend(R * C * 5)
    const out: Matrix = new Array(R), v: Value[] = new Array(m.length)
    for (let r = 0; r < R; r++) {
      const line: Value[] = out[r] = new Array(C), from = m.map(x => x.length === 1 ? x[0] : x[r])
      for (let c = 0; c < C; c++) {
        let gap = false
        for (let i = 0; i < from.length; i++) { const l = from[i], x = l && (l.length === 1 ? l[0] : l[c]); if (x === undefined) gap = true; else v[i] = x }
        if (gap) { line[c] = fail('#N/A'); continue }
        try { line[c] = this.plain(fn(v)) } catch (e) { if (isError(e)) line[c] = e; else throw e }
      }
    }
    return out
  }
  private plain(r: Res): Value { const v = this.one(r); if (typeof v === 'number' && !Number.isFinite(v)) throw fail('#NUM!'); return v }
  /** Argumente auswerten und die Funktion aufrufen */
  call(def: Def, nodes: Node[]): Res {
    if (nodes.length < def.min || nodes.length > def.max) throw fail('#VALUE!')
    let multi = false
    const a = nodes.map((n, i): Res | undefined => {
      const s = kindAt(def.args, i) === 's'
      try {
        const r = this.eval(n)
        if (!s) return r
        const v = r instanceof Fn ? r : this.flat(r)
        if (isMatrix(v)) multi = true
        return v
      } catch (e) { if (def.err && isError(e)) return e; throw e }
    })
    // Erzeugte Matrizen kosten mehr als gelesene
    const run = (x: (Res | undefined)[]): Res => { const r = def.fn(x, this); if (isMatrix(r)) this.spend(r.length * r[0].length * 10); return r }
    if (!multi) return run(a)
    const at = a.flatMap((_, i) => kindAt(def.args, i) === 's' ? [i] : [])
    return this.lift(at.map(i => a[i] as Value | Matrix), v => {
      const x = [...a]
      at.forEach((i, k) => { if (!def.err && isError(v[k])) throw v[k]; x[i] = v[k] })
      return run(x)
    })
  }
}
export const short = (s: string) => { if (s.length > MAX_TEXT) throw fail('#VALUE!'); return s }
/** Ergebnis einer Formel: ein Wert oder eine Matrix (Überlauf) */
export function evaluateAll(node: Node, src: Source): Value | Matrix {
  try {
    const c = new Ctx(src), r = c.eval(node)
    if (r instanceof Area || isMatrix(r)) {
      const m = c.rows(r)
      if (m.length > 1 || m[0].length > 1) return m.map(line => line.map(v => v == null ? 0 : typeof v === 'number' && !Number.isFinite(v) ? fail('#NUM!') : v))
    }
    const v = c.one(r)
    if (typeof v === 'number') return !Number.isFinite(v) ? fail('#NUM!') : c.zero && node.t === 'bin' && (node.op === '-' || node.op === '+') ? 0 : v + 0
    return v ?? 0
  } catch (e) { if (isError(e)) return e; throw e }
}
/** Nur der erste Wert */
export function evaluate(node: Node, src: Source): Value { const v = evaluateAll(node, src); return isMatrix(v) ? v[0][0] : v }
