// [feature:cellformat]
// Zahlenformate als Formatcode, geschrieben wie in Excel-Dateien (Englisch, Punkt als Dezimalzeichen): zerlegen, prüfen, anzeigen.
// Reine Rechnung (tests/officeNumberCode.test.ts). Übersetzung in die Sprache des Benutzers und Kategorien: cellFormat.ts.
// „/“ zwischen Datumsteilen ist das Trennzeichen der Oberfläche, auch wenn der Code eine andere Sprache nennt: dd/mm/yyyy zeigt auf Deutsch 15.12.2026 (so legt auch Excel TT.MM.JJJJ ab).
import { dayParts, isError, type Lang, roundTo, type Value } from './formula.ts'
import { DAYS, dayShort, MONTHS, monthShort } from './textFormat.ts'
import type { NumberFormat } from './table.ts'
import { INDEXED } from './xlsx/format.ts'

/** Obergrenze von Excel */
export const MAX_CODE = 255

/**
 * Ein Zeichen des Codes; raw: so steht es da.
 * lit fester Text, dig Platzhalter 0 # ?, num feste Ziffer, dot, comma, pct, exp (s: + oder -), slash (Bruch), sep (Trennzeichen im Datum), gen General, at @,
 * y m d h min s (n: wie oft), frac Bruchteil der Sekunde, el verstrichene Zeit (s: h m s), ap AM/PM oder A/P, note ohne Ausgabe (Farbe, Bedingung, Füllzeichen)
 */
export interface Tok { t: string; s: string; n: number; raw: string }
export type SectionKind = 'num' | 'frac' | 'sci' | 'date' | 'text' | 'gen' | 'lit'
export interface Section { k: SectionKind; toks: Tok[]; /** Farbe #RRGGBB */ c?: string; cond?: { op: string; v: number }; /** Sprache der Monate und Tage */ lang?: Lang; /** langes Datum oder Uhrzeit des Systems */ sys?: 'date' | 'time' }
export interface Code { nums: Section[]; text?: Section }

/** Farben mit Namen; [Red] rechnet Excel als reines Rot */
const COLORS: Record<string, string> = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#00FF00', blue: '#0000FF', yellow: '#FFFF00', magenta: '#FF00FF', cyan: '#00FFFF' }
export const COLOR_NAMES = Object.entries(COLORS).map(([k, v]) => [k[0].toUpperCase() + k.slice(1), v] as const)

/** Klammer am Anfang oder in einem Abschnitt; false: unbekannt */
function bracket(x: Section, inner: string, raw: string): boolean {
  const low = inner.toLowerCase()
  let m: RegExpExecArray | null
  if (/^(h+|m+|s+)$/.test(low)) x.toks.push({ t: 'el', s: low[0], n: low.length, raw })
  else if (inner[0] === '$') {
    const cut = inner.indexOf('-', 1), sign = inner.slice(1, cut < 0 ? undefined : cut), id = cut < 0 ? '' : inner.slice(cut + 1).toLowerCase(), nr = parseInt(id, 16)
    // Eine Sprachangabe je Abschnitt, mehr nimmt Excel nicht an
    if (x.toks.some(y => y.raw.startsWith('[$'))) return false
    const name = /^(de|en)(-|$)/.exec(id)?.[1] as Lang | undefined
    if (name) x.lang = name
    else if (id === 'f800' || id === 'x-sysdate') x.sys = 'date'; else if (id === 'f400' || id === 'x-systime') x.sys = 'time'
    else if ((nr & 0x3ff) === 7) x.lang = 'de'; else if ((nr & 0x3ff) === 9) x.lang = 'en'
    x.toks.push({ t: sign ? 'lit' : 'note', s: sign, n: 0, raw })
  } else if (x.c && /^\p{L}{3,}( ?\d+)?$/u.test(low)) return false
  else if (Object.hasOwn(COLORS, low)) { x.c = COLORS[low]; x.toks.push({ t: 'note', s: low, n: 0, raw }) }
  else if ((m = /^color ?(\d{1,2})$/.exec(low)) && +m[1] >= 1 && +m[1] <= 56) { x.c = '#' + INDEXED[+m[1] + 7]; x.toks.push({ t: 'note', s: 'color', n: +m[1], raw }) }
  else if ((m = /^(<=|>=|<>|<|>|=)\s*(-?\d{1,15}(?:\.\d{1,15})?)$/.exec(low)) && !x.cond) { x.cond = { op: m[1], v: Number(m[2]) }; x.toks.push({ t: 'note', s: m[1], n: x.cond.v, raw }) }
  else return false
  return true
}
/** Zerlegen in Abschnitte; null: kein gültiger Code */
function split(code: string): Section[] | null {
  const out: Section[] = [{ k: 'lit', toks: [] }]
  for (let i = 0; i < code.length;) {
    const x = out[out.length - 1], c = code[i], add = (t: string, s: string, len: number, n = 0) => { x.toks.push({ t, s, n, raw: code.slice(i, i + len) }); i += len }
    if (c === ';') { if (out.length === 4) return null; out.push({ k: 'lit', toks: [] }); i++; continue }
    if (c === '"') { const end = code.indexOf('"', i + 1); if (end < 0) return null; add('lit', code.slice(i + 1, end), end + 1 - i); continue }
    if (c === '\\' || c === '_' || c === '*') { if (i + 1 >= code.length) return null; add(c === '*' ? 'note' : 'lit', c === '\\' ? code[i + 1] : c === '_' ? ' ' : '*', 2); continue }
    if (c === '[') { const end = code.indexOf(']', i); if (end < 0 || !bracket(x, code.slice(i + 1, end), code.slice(i, end + 1))) return null; i = end + 1; continue }
    if (c === '0' || c === '#' || c === '?') { add('dig', c, 1); continue }
    if (/[1-9]/.test(c)) { add('num', c, 1); continue }
    const single = ({ '.': 'dot', ',': 'comma', '%': 'pct', '/': 'slash', '@': 'at' } as Record<string, string>)[c]
    if (single) { add(single, c, 1); continue }
    if (!/[a-z]/i.test(c)) { add('lit', c, 1); continue }
    if (/^general/i.test(code.slice(i, i + 7))) { add('gen', '', 7); continue }
    const half = /^(am\/pm|a\/p)/i.exec(code.slice(i, i + 5))
    if (half) { add('ap', half[0].toUpperCase(), half[0].length); continue }
    const low = c.toLowerCase()
    if (c === 'E' && /[+-]/.test(code[i + 1] ?? '')) { add('exp', code[i + 1], 2); continue }
    // Diese Buchstaben haben in Excel eine Bedeutung, die übrigen sind auch ohne Anführungszeichen fester Text („0 °C“, „KW 0“)
    if (c === 'E' || 'bgn'.includes(low) || low === 'e' && /[+-]/.test(code[i + 1] ?? '')) return null
    if (!'ymdhse'.includes(low)) { add('lit', c, 1); continue }
    let n = 1
    while (code[i + n]?.toLowerCase() === low) n++
    add(low === 'e' ? 'y' : low, '', n, low === 'e' ? 4 : n)
  }
  return out
}
const DAY = new Set(['y', 'm', 'd']), DATE = new Set(['y', 'm', 'd', 'h', 'min', 's', 'el', 'ap'])
/** Art eines Abschnitts bestimmen und mehrdeutige Zeichen auflösen; false: ungültig */
function settle(x: Section): boolean {
  const has = (t: string) => x.toks.some(y => y.t === t), lit = (y: Tok) => { y.t = 'lit' }
  if (x.toks.filter(y => y.t === 'el').length > 1) return false
  const date = x.toks.findIndex(y => DATE.has(y.t))
  if (date >= 0) {
    x.k = 'date'
    if (['at', 'gen', 'exp', 'pct'].some(has) || x.toks.some(y => y.t === 'el' && (has('ap') || has(y.s))) || x.toks.some((y, i) => i < date && ['slash', 'dot', 'comma'].includes(y.t) || y.t === 'num' || /^[a-z]$/i.test(y.raw) && y.t === 'lit')) return false
    let last = ''
    for (let i = 0; i < x.toks.length; i++) {
      const y = x.toks[i]
      if (y.t === 'dot' && last === 's' && x.toks[i + 1]?.t === 'dig' && x.toks[i + 1].s === '0') {
        let n = 0
        while (x.toks[i + 1 + n]?.t === 'dig' && x.toks[i + 1 + n].s === '0') n++
        if (n > 3) return false
        x.toks.splice(i, n + 1, { t: 'frac', s: '', n, raw: '.' + '0'.repeat(n) })
      } else if (y.t === 'dig') return false
      else if (y.t === 'slash') y.t = 'sep'
      else if (y.t === 'dot' || y.t === 'comma') lit(y)
      if (DATE.has(y.t) && y.t !== 'ap') last = y.t === 'el' ? y.s : y.t
    }
    // „m“ nach Stunden oder vor Sekunden sind Minuten
    const parts = x.toks.filter(y => DATE.has(y.t) && y.t !== 'ap'), of = (y: Tok | undefined) => y?.t === 'el' ? y.s : y?.t
    parts.forEach((y, i) => { if (y.t === 'm' && y.n < 3 && (of(parts[i - 1]) === 'h' || of(parts[i + 1]) === 's')) y.t = 'min' })
    return true
  }
  // Excel öffnet keine Datei, in der ein nackter Doppelpunkt vor einer Ziffer steht oder ein Schrägstrich, der kein Bruchstrich ist
  const colon = x.toks.findIndex(y => y.raw === ':')
  if (colon >= 0 && x.toks.some((y, i) => i > colon && (y.t === 'dig' || y.t === 'num'))) return false
  const slash = x.toks.findIndex((y, i) => y.t === 'slash' && x.toks[i - 1]?.t === 'dig' && (x.toks[i + 1]?.t === 'dig' || x.toks[i + 1]?.t === 'num'))
  if (x.toks.some((y, i) => y.t === 'slash' && i !== slash)) return false
  // Nur Farbe oder Bedingung: der Wert wie bei „Standard“
  if ((x.c || x.cond) && x.toks.every(y => y.t === 'note')) x.toks.push({ t: 'gen', s: '', n: 0, raw: '' })
  if (has('at')) { x.k = 'text'; return !['dig', 'gen', 'exp', 'dot', 'comma', 'pct', 'num'].some(has) }
  if (has('gen')) { x.k = 'gen'; return !['dig', 'exp', 'dot', 'comma', 'pct', 'num'].some(has) && x.toks.filter(y => y.t === 'gen').length === 1 }
  if (!has('dig')) { if (has('exp')) return false; for (const y of x.toks) if (y.t !== 'note') lit(y); return true }
  if (slash >= 0) {
    x.k = 'frac'
    let i = slash + 1
    if (x.toks[i].t === 'num') while (x.toks[i]?.t === 'num' || x.toks[i]?.t === 'dig' && x.toks[i].s === '0') x.toks[i++].t = 'den'
    if (x.toks[slash + 1].t === 'den' && i - slash - 1 > 5) return false
    for (const y of x.toks) if (y.t === 'num' || y.t === 'comma') lit(y)
    return !has('exp') && !has('dot')
  }
  for (const y of x.toks) if (y.t === 'num') lit(y)
  const dot = x.toks.findIndex(y => y.t === 'dot')
  x.toks.forEach((y, i) => { if (y.t === 'dot' && i !== dot) lit(y) })
  const exp = x.toks.findIndex(y => y.t === 'exp')
  x.k = exp < 0 ? 'num' : 'sci'
  if (exp >= 0 && (x.toks.filter(y => y.t === 'exp').length > 1 || dot > exp || !x.toks.slice(0, exp).some(y => y.t === 'dig') || x.toks[exp + 1]?.t !== 'dig' || x.toks.some((y, i) => i > exp && y.t === 'comma' && x.toks.slice(i).some(z => z.t === 'dig')))) return false
  // Komma: zwischen Platzhaltern Tausendertrennung, hinter dem letzten der ganzen Zahl Teilen durch Tausend
  const end = exp >= 0 ? exp : x.toks.length, holes = x.toks.flatMap((y, i) => y.t === 'dig' && i < end ? [i] : []), whole = holes.filter(i => dot < 0 || i < dot), first = whole[0] ?? Infinity, lastWhole = whole[whole.length - 1] ?? -1, lastAll = holes[holes.length - 1]
  x.toks.forEach((y, i) => { if (y.t === 'comma') { if (i > first && i < lastWhole) y.t = 'group'; else if (x.k === 'num' && (i > lastWhole && (dot < 0 || i < dot) && lastWhole >= 0 || i > lastAll)) y.t = 'scale'; else lit(y) } })
  return true
}
const known = new Map<string, Code | null>()
/** Zerlegter Code, gemerkt; null: ungültig */
export function parseCode(code: string): Code | null {
  if (typeof code !== 'string' || !code || code.length > MAX_CODE || /[\u0000-\u001f\u007f]/.test(code)) return null
  let x = known.get(code)
  if (x !== undefined) return x
  if (known.size > 500) known.clear()
  known.set(code, x = build(code))
  return x
}
/** Mehr verschiedene Stücke oder festen Text nimmt Excel nicht an (die ganze Datei wäre dort nicht zu öffnen) */
function fits(l: Section[]): boolean {
  const texts = l.flatMap(x => x.toks.filter(y => y.t === 'lit'))
  return texts.length <= 60 && texts.reduce((n, y) => n + y.s.length, 0) <= (texts.length > 1 ? 80 : 125) && l.every(x => {
    const t = x.toks.filter(y => y.t !== 'note'), dot = t.findIndex(y => y.t === 'dot')
    return t.filter((y, i) => y.t === 'pct' || y.t !== t[i - 1]?.t).length <= 32 && (dot < 0 || t.filter((y, i) => i > dot && y.t === 'dig').length <= 127)
  })
}
/** So steht das kurze Datum mit Uhrzeit in Dateien, unabhängig von der Sprache */
const SHORT = 'm/d/yy h:mm'
function build(code: string): Code | null {
  if (code === SHORT) code = 'dd/mm/yyyy hh:mm'
  const l = split(code)
  if (!l) return null
  // Farbe allein im Abschnitt für Text: der Text in dieser Farbe
  if (l.length === 4 && l[3].c && l[3].toks.every(y => y.t === 'note')) l[3].toks.push({ t: 'at', s: '', n: 0, raw: '' })
  if (!l.every(settle) || !fits(l)) return null
  const last = l[l.length - 1], text = l.length === 4 || last.k === 'text' ? last : undefined, nums = text ? l.slice(0, -1) : l
  if (nums.some(x => x.k === 'text') || text && text.k !== 'text' && text.k !== 'lit' || nums[2]?.cond || text?.cond) return null
  return { nums, ...(text ? { text } : {}) }
}
/** Was die einfachen Arten genau ausdrücken: {} ohne Format, null: dafür braucht es den Code */
export function plainFormat(code: string): { nf?: NumberFormat } | null {
  const c = code.replace(/\\ | /g, ' ').replace(/"( ?[€$£])"/g, '$1'), len = (s: string | undefined) => s ? s.length - 1 : 0
  if (/^general$/i.test(c)) return {}
  if (c === '@') return { nf: { k: 'text' } }
  let m: RegExpExecArray | null
  if ((m = /^#,##0(\.0{1,10})?$/.exec(c))) return { nf: { k: 'num', d: len(m[1]) } }
  if ((m = /^0(\.0{1,10})?%$/.exec(c))) return { nf: { k: 'pct', d: len(m[1]) } }
  const cur = (cur: string, d: string | undefined) => ({ nf: { k: 'cur' as const, cur, ...(len(d) !== 2 ? { d: len(d) } : {}) } })
  if ((m = /^#,##0(\.0{1,10})? (?:€|\[\$€(?:-(?:407|2))?\])$/.exec(c))) return cur('EUR', m[1])
  if ((m = /^#,##0(\.0{1,10})? \[\$([A-Z]{3})\]$/.exec(c)) && !['EUR', 'USD', 'GBP', 'JPY'].includes(m[2])) return cur(m[2], m[1])
  if ((m = /^(?:\$|\\\$|\[\$\$(?:-409)?\])#,##0(\.0{1,10})?$/.exec(c))) return cur('USD', m[1])
  if ((m = /^(?:£|\\£|\[\$£(?:-809)?\])#,##0(\.0{1,10})?$/.exec(c))) return cur('GBP', m[1])
  if ((m = /^\[\$¥-411\]#,##0(\.0{1,10})?$/.exec(c))) return cur('JPY', m[1])
  return null
}
/** Eingebaute Codes, die der Sprache folgen: So geschrieben zeigen sie dort etwas anderes, als sie sagen */
const FOLLOWS = new Set(['mm-dd-yy', 'd-mmm-yy', 'd-mmm', 'mmm-yy', SHORT])
/** Ein Code, der genau so gemeint ist: Excel schreibt dafür mm\-dd\-yy. Auch in Dateien gilt das für jede Nummer außer der eingebauten (gemessen: 12-15-26, 15-Dez-26) */
export const literal = (code: string): string => FOLLOWS.has(code) ? code.replace(/[- ]/g, '\\$&') : code
export const isCode = (x: unknown): x is string => typeof x === 'string' && parseCode(x) !== null

// ---------------- Anzeigen ----------------

const POINT: Record<Lang, [string, string]> = { de: [',', '.'], en: ['.', ','] }
/** Zahl ohne Format, wie in einer Zelle mit „Standard“ */
const general = (v: number, lang: Lang): string => {
  const a = Math.abs(v), s = a >= 1e15 || a !== 0 && a < 1e-9 ? String(v).toUpperCase() : v.toFixed(a < 1 ? 10 : Math.max(0, Math.min(10, 14 - Math.floor(Math.log10(a))))).replace(/\.?0+$/, '')
  return (s === '-0' ? '0' : s).replace('.', POINT[lang][0])
}
/** Ziffern vor und hinter dem Dezimalzeichen; mehr als 15 gültige gibt es nicht, danach stehen Nullen */
function digitsOf(x: number, d: number): [string, string] {
  const r = d < 16 ? roundTo(x, d) : x
  if (!r) return ['', '0'.repeat(d)]
  const [m, e] = r.toExponential(14).split('e'), ds = m.replace('.', ''), n = Number(e)
  const whole = n >= 0 ? ds.slice(0, n + 1).padEnd(n + 1, '0') : '', frac = n >= 0 ? ds.slice(n + 1) : '0'.repeat(-n - 1) + ds
  return [whole, frac.slice(0, d).padEnd(d, '0')]
}
/** Ziffern auf Platzhalter verteilen; zero: es steht keine andere Ziffer als 0 da */
function fill(toks: Tok[], x: number, lang: Lang): { s: string; zero: boolean } {
  const dot = toks.findIndex(y => y.t === 'dot'), before: number[] = [], after: number[] = [], group = toks.some(y => y.t === 'group')
  toks.forEach((y, i) => { if (y.t === 'dig') (dot >= 0 && i > dot ? after : before).push(i) })
  const [whole, rest] = digitsOf(x, after.length), [point, comma] = POINT[lang], put = new Map<number, string>()
  const one = (pos: number, c: string) => c + (group && pos && pos % 3 === 0 ? comma : '')
  for (let k = before.length - 1; k >= 0; k--) {
    const pos = before.length - 1 - k, i = before[k], c = whole[whole.length - 1 - pos]
    let s = c !== undefined ? one(pos, c) : toks[i].s === '0' ? one(pos, '0') : toks[i].s === '?' ? ' ' : ''
    if (k === 0) for (let p = pos + 1; p < whole.length; p++) s = one(p, whole[whole.length - 1 - p]) + s
    put.set(i, s)
  }
  let open = true // Nullen am Ende weglassen, solange „#“ steht
  for (let k = after.length - 1; k >= 0; k--) {
    const h = toks[after[k]].s
    if (open && rest[k] === '0' && h !== '0') put.set(after[k], h === '?' ? ' ' : ''); else { open = false; put.set(after[k], rest[k]) }
  }
  const s = toks.map((y, i) => y.t === 'dig' ? put.get(i)! : y.t === 'dot' ? (before.length ? '' : whole) + point : y.t === 'lit' || y.t === 'pct' ? y.s : '').join('')
  return { s, zero: !/[1-9]/.test(whole + rest) }
}
/** Bruch mit höchstens diesem Nenner, wie in Excel der letzte Näherungsbruch der Kettenbruchentwicklung: 0,47 ist 8/17, nicht 39/83 */
function fraction(x: number, max: number): [number, number] {
  let p0 = 0, q0 = 1, p1 = 1, q1 = 0, r = x
  for (let i = 0; i < 40; i++) {
    const a = Math.floor(r), q2 = q0 + a * q1
    if (q2 > max) break
    ;[p0, q0, p1, q1] = [p1, q1, p0 + a * p1, q2]
    if (r - a < 1e-10 || Math.abs(p1 / q1 - x) < 1e-13) break
    r = 1 / (r - a)
  }
  return [p1, q1]
}
function fracText(x: Section, v: number): { s: string; zero: boolean } {
  const at = x.toks.findIndex(y => y.t === 'slash'); let from = at
  while (x.toks[from - 1]?.t === 'dig') from--
  let to = at + 1
  while (x.toks[to]?.t === 'dig' || x.toks[to]?.t === 'den') to++
  const top = x.toks.slice(from, at), low = x.toks.slice(at + 1, to), before = x.toks.slice(0, from), whole = before.some(y => y.t === 'dig'), fixed = low[0].t === 'den' ? Number(low.map(y => y.s).join('')) : 0
  let n = whole ? Math.floor(v) : 0
  // Auf 15 gültige Stellen: 2,675 − 2 ist sonst 0,67499…
  let [p, q] = fixed ? [Math.round(Number(((v - n) * fixed).toPrecision(Math.max(1, 15 - (n ? String(n).length : 0))))), fixed] : fraction(v - n, 10 ** Math.min(low.length, 7) - 1)
  if (whole && p === q) { n++; p = 0 }
  const pad = (s: string, l: Tok[], left: boolean) => { const c = l.some(y => y.s === '0') ? '0' : l.some(y => y.s === '?') ? ' ' : ''; return c ? left ? s.padStart(l.length, c) : s.padEnd(l.length, ' ') : s }
  const a = pad(String(p), top, true), b = fixed ? String(q) : pad(String(q), low, false), blank = whole && !p
  const head = !whole ? { s: fill(before, 0, 'en').s } : n || blank ? fill(blank && !n ? before.map(y => y.t === 'dig' && y === before.filter(z => z.t === 'dig').at(-1) ? { ...y, s: '0' } : y) : before, n, 'en') : fill(before, 0, 'en')
  return { s: head.s + (blank ? ' '.repeat(a.length + 1 + b.length) : `${a}/${b}`) + x.toks.slice(to).map(y => y.t === 'lit' || y.t === 'pct' ? y.s : '').join(''), zero: !n && !p }
}
function sciText(x: Section, v: number, lang: Lang): { s: string; zero: boolean } {
  const at = x.toks.findIndex(y => y.t === 'exp'), man = x.toks.slice(0, at), dot = man.findIndex(y => y.t === 'dot'), ints = Math.max(1, man.filter((y, i) => y.t === 'dig' && (dot < 0 || i < dot)).length), d = man.filter((y, i) => y.t === 'dig' && dot >= 0 && i > dot).length
  let to = at + 1
  while (x.toks[to]?.t === 'dig') to++
  let e = v ? Math.floor(Number(v.toExponential(14).split('e')[1]) / ints) * ints : 0
  // In zwei Schritten, sonst läuft die Zehnerpotenz bei sehr kleinen Zahlen über
  const scaled = (k: number) => Number((k < -300 ? v * 1e300 * 10 ** (-k - 300) : v / 10 ** k).toPrecision(15))
  let m = roundTo(scaled(e), d)
  if (m >= 10 ** ints) { e += ints; m = roundTo(scaled(e), d) }
  // Null füllt alle Stellen vor dem Komma: ##0.0E+0 zeigt 000,0E+0
  const f = fill(v ? man : man.map((y, i) => y.t === 'dig' && (dot < 0 || i < dot) ? { ...y, s: '0' } : y), m, lang)
  return { s: `${f.s}E${e < 0 ? '-' : x.toks[at].s === '+' ? '+' : ''}${String(Math.abs(e)).padStart(to - at - 1, '0')}${x.toks.slice(to).map(y => y.t === 'lit' || y.t === 'pct' ? y.s : '').join('')}`, zero: f.zero }
}
const FAR = '####'
const SYSTEM: Record<Lang, Record<'date' | 'time', string>> = { de: { date: 'dddd, d\\. mmmm yyyy', time: 'hh:mm:ss' }, en: { date: 'dddd, d mmmm yyyy', time: 'hh:mm:ss' } }
function dateText(x: Section, v: number, ui: Lang): string {
  if (x.sys) return dateText(parseCode(SYSTEM[ui][x.sys])!.nums[0], v, ui)
  if (v < 0 || v >= 2958466) return FAR
  const lang = x.lang ?? ui, f = 10 ** Math.max(0, ...x.toks.map(y => y.t === 'frac' ? y.n : 0)), units = Math.round(v * 86400 * f), seconds = Math.floor(units / f), d = dayParts(Math.floor(seconds / 86400)), time = seconds % 86400
  const h = Math.floor(time / 3600), half = x.toks.some(y => y.t === 'ap'), pad = (a: number, n: number) => String(a).padStart(Math.min(n, 2), '0')
  return x.toks.map(y => {
    switch (y.t) {
      case 'y': return y.n <= 2 ? String(d.y).slice(-2) : String(d.y)
      case 'm': { const m = d.m; return y.n <= 2 ? pad(m + 1, y.n) : y.n === 3 ? monthShort(m, lang) : y.n === 5 ? MONTHS[lang][m][0] : MONTHS[lang][m] }
      case 'd': return y.n <= 2 ? pad(d.d, y.n) : y.n === 3 ? dayShort(d.w, lang) : DAYS[lang][d.w]
      case 'h': return pad(half ? (h + 11) % 12 + 1 : h, y.n)
      case 'min': return pad(Math.floor(time / 60) % 60, y.n)
      case 's': return pad(time % 60, y.n)
      case 'frac': return POINT[ui][0] + String(units % f).padStart(String(f).length - 1, '0').slice(0, y.n)
      case 'ap': return y.s.split('/')[h < 12 ? 0 : 1]
      case 'el': return String(Math.floor(seconds / (y.s === 'h' ? 3600 : y.s === 'm' ? 60 : 1))).padStart(y.n, '0')
      case 'sep': return ui === 'de' ? '.' : '/'
      case 'lit': return y.s
      default: return ''
    }
  }).join('')
}
const meets = (v: number, c: { op: string; v: number }) => c.op === '<' ? v < c.v : c.op === '<=' ? v <= c.v : c.op === '>' ? v > c.v : c.op === '>=' ? v >= c.v : c.op === '=' ? v === c.v : v !== c.v
/** Abschnitt für eine Zahl; bare: das Minuszeichen gehört dem Abschnitt. null: keiner passt */
function choose(n: Section[], v: number): { x: Section | null; bare: boolean } {
  const [a, b, c] = n
  if (!a.cond && !b?.cond) return v < 0 && b ? { x: b, bare: true } : v === 0 && c ? { x: c, bare: false } : { x: a, bare: false }
  const below = (x: Section) => !!x.cond && (x.cond.op === '<' && x.cond.v <= 0 || x.cond.op === '<=' && x.cond.v < 0 || x.cond.op === '=' && x.cond.v < 0)
  const first = a.cond ?? { op: '>', v: 0 }
  if (meets(v, first)) return { x: a, bare: below(a) }
  if (!b) return { x: null, bare: false }
  if (b.cond ? meets(v, b.cond) : !c || v < 0) return { x: b, bare: b.cond ? below(b) : v < 0 && first.v <= 0 && (first.op === '>=' || first.op === '>') }
  return { x: c ?? null, bare: false }
}
/** Eingebaute Datumsformen (Nummern 15 bis 17) folgen der Sprache */
const GERMAN: Record<string, string> = { 'd-mmm-yy': 'dd\\. mmm yy', 'd-mmm': 'dd\\. mmm', 'mmm-yy': 'mmm yy' }
/** Der Code, nach dem in dieser Sprache angezeigt wird */
export const shownCode = (code: string, lang: Lang): string => lang === 'de' && Object.hasOwn(GERMAN, code) ? GERMAN[code] : code
export interface Shown { t: string; /** Farbe aus dem Format */ c?: string }
/** Wert nach Formatcode. Wahrheitswerte und Fehler gehen das Format nichts an, sie zeigt der Aufrufer. Ungültiger Code: wie ohne Format. */
export function runCode(v: number | string, code: string, lang: Lang): Shown {
  const p = parseCode(shownCode(code, lang)), color = (x: Section | undefined) => x?.c ? { c: x.c } : {}
  if (typeof v === 'string') return !p?.text ? { t: v } : { t: p.text.toks.map(y => y.t === 'at' ? v : y.t === 'lit' ? y.s : '').join(''), ...color(p.text) }
  if (!p || !p.nums.length || !Number.isFinite(v)) return { t: general(v, lang) }
  const { x, bare } = choose(p.nums, v)
  if (!x) return { t: p.nums.length > 1 ? FAR : general(v, lang) }
  if (x.k === 'date') return { t: dateText(x, v, lang), ...color(x) }
  let a = Math.abs(v), r: { s: string; zero: boolean }
  if (x.k === 'lit') r = { s: x.toks.map(y => y.t === 'lit' ? y.s : '').join(''), zero: !x.toks.length }
  else if (x.k === 'gen') { const s = general(a, lang); r = { s: x.toks.map(y => y.t === 'gen' ? s : y.t === 'lit' ? y.s : '').join(''), zero: s === '0' } }
  else {
    for (const y of x.toks) if (y.t === 'pct') a = Number((a * 100).toPrecision(15)); else if (y.t === 'scale') a /= 1000
    if (!Number.isFinite(a)) return { t: FAR }
    r = x.k === 'frac' ? fracText(x, a) : x.k === 'sci' ? sciText(x, a, lang) : fill(x.toks, a, lang)
  }
  return { t: (v < 0 && !bare && !r.zero ? '-' : '') + r.s, ...color(x) }
}
/** Nur die Farbe, ohne den Text zu bilden */
export function codeColor(v: Value | undefined, code: string): string | undefined {
  if (v == null || typeof v === 'boolean' || isError(v)) return undefined
  const p = parseCode(code)
  return !p ? undefined : typeof v === 'string' ? p.text?.c : p.nums.length ? choose(p.nums, v).x?.c : undefined
}

// ---------------- Art ----------------

/** Monate oder Tage ausgeschrieben in einer Sprache, die es hier nicht gibt */
export const foreignNames = (code: string): boolean => /\[\$[^\]]*-(?!f[48]00\]|x-sys)[0-9a-z-]+\]/i.test(code) && !!parseCode(code)?.nums.some(x => !x.lang && x.toks.some(y => (y.t === 'm' || y.t === 'd') && y.n > 2))

/** k: Art des ersten Abschnitts; day: mit Datum, clock: mit Uhrzeit, long: Stunden über 24; d Nachkommastellen, group Tausendertrennung */
export interface CodeInfo { k: SectionKind; day: boolean; clock: boolean; long: boolean; pct: boolean; group: boolean; d: number }
export function codeInfo(code: string): CodeInfo | null {
  const p = parseCode(code), x = p && (p.nums[0] ?? p.text)
  if (!x) return null
  const has = (f: (y: Tok) => boolean) => x.toks.some(f), dot = x.toks.findIndex(y => y.t === 'dot'), exp = x.toks.findIndex(y => y.t === 'exp')
  const day = x.sys ? x.sys === 'date' : has(y => DAY.has(y.t)), clock = x.sys ? x.sys === 'time' : has(y => y.t === 'h' || y.t === 'min' || y.t === 's' || y.t === 'el')
  return { k: x.k, day, clock, long: has(y => y.t === 'el'), pct: has(y => y.t === 'pct'), group: has(y => y.t === 'group'), d: dot < 0 ? 0 : x.toks.filter((y, i) => y.t === 'dig' && i > dot && (exp < 0 || i < exp)).length }
}
/** Nachkommastellen in allen Abschnitten mit Zahlen um eine ändern; sonst unverändert */
export function stepCode(code: string, by: number): string {
  const p = parseCode(code)
  if (!p) return code
  const out = [...p.nums, ...(p.text ? [p.text] : [])].map(x => {
    const raw = x.toks.map(y => y.raw)
    if (x.k === 'num' || x.k === 'sci') {
      const dot = x.toks.findIndex(y => y.t === 'dot'), exp = x.toks.findIndex(y => y.t === 'exp'), holes = x.toks.flatMap((y, i) => y.t === 'dig' && (exp < 0 || i < exp) ? [i] : []), last = holes[holes.length - 1], n = dot < 0 ? 0 : holes.filter(i => i > dot).length
      if (by > 0 && n < 30) raw[Math.max(last, dot)] += dot < 0 ? '.0' : '0'
      else if (by < 0 && n) { raw[last] = ''; if (n === 1) raw[dot] = '' }
    }
    return raw.join('')
  }).join(';')
  return isCode(out) ? out : code
}
// [/feature:cellformat]
