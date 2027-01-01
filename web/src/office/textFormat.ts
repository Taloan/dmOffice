// TEXT() und WERT()/VALUE(): Formatcodes und Text mit Zahl, Datum oder Uhrzeit.
//
// Sprache der Formatcodes: Der Code steht als gewöhnlicher Text in der Formel und wird beim Speichern nicht übersetzt (wie in Excel-Dateien).
// Er bringt seine Sprache selbst mit: „TT.MM.JJJJ“ und „#.##0,00“ gelten als deutsch, „dd.mm.yyyy“ und „#,##0.00“ als englisch; Namen von
// Monaten und Wochentagen sowie die Trennzeichen im Ergebnis folgen dem Code. Dieselbe Datei zeigt dadurch bei jedem Benutzer denselben Text.
// Grenze: Codes ohne eindeutiges Zeichen („MMMM“, „#.###“) und WERT("1.234") hängen an Source.lang, ohne Angabe Deutsch. Damit das Ergebnis
// nicht vom Betrachter abhängt, gehört dort die Sprache der Tabelle hinein, nicht die der Oberfläche.
// Nicht unterstützt (#VALUE!): Brüche („# ?/?“), Exponenten („0,00E+00“), Teilen durch Tausend („#.##0.“); Bedingungen und Farben in [] bleiben ohne Wirkung.
import { dateSerial, dayParts, type Lang, roundTo } from './formula.ts'

export const MONTHS: Record<Lang, string[]> = {
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
}
export const DAYS: Record<Lang, string[]> = {
  de: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
}
export const monthShort = (m: number, lang: Lang) => lang === 'de' && m === 2 ? 'Mrz' : MONTHS[lang][m].slice(0, 3)
export const dayShort = (d: number, lang: Lang) => DAYS[lang][d].slice(0, lang === 'de' ? 2 : 3)

/** Ein Zeichen des Codes; lit: fester Text (in Anführungszeichen oder mit \ davor), elapsed: [h], [m], [s] */
interface Part { s: string; lit?: boolean; elapsed?: boolean }

function sections(code: string): Part[][] {
  const out: Part[][] = [[]]
  for (let i = 0; i < code.length; i++) {
    const c = code[i], list = out[out.length - 1]
    if (c === ';') out.push([])
    else if (c === '"') { let end = code.indexOf('"', i + 1); if (end < 0) end = code.length; list.push({ s: code.slice(i + 1, end), lit: true }); i = end }
    else if (c === '\\') { if (++i < code.length) list.push({ s: code[i], lit: true }) }
    else if (c === '_') { i++; list.push({ s: ' ', lit: true }) }
    else if (c === '*') i++
    else if (c === '[') {
      let end = code.indexOf(']', i); if (end < 0) end = code.length
      const inner = code.slice(i + 1, end); i = end
      if (/^(h+|m+|s+)$/i.test(inner)) list.push({ s: inner.toLowerCase(), elapsed: true })
      else if (inner[0] === '$') list.push({ s: inner.slice(1).replace(/-[0-9A-Fa-f]+$/, ''), lit: true })
    } else list.push({ s: c })
  }
  return out
}

/** Wert nach Formatcode; null: Code oder Wert passt nicht (#VALUE!). */
export function formatCode(v: number | string, code: string, lang: Lang = 'de'): string | null {
  const all = sections(code)
  if (typeof v === 'string') {
    const part = all[3] ?? (all.length === 1 && all[0].some(p => !p.lit && p.s === '@') ? all[0] : null)
    return part ? part.map(p => !p.lit && p.s === '@' ? v : p.s).join('') : v
  }
  const at = all.length > 2 && v === 0 ? 2 : all.length > 1 && v < 0 ? 1 : 0
  const part = all[at], bare = part.map(p => p.lit ? '' : p.s).join('')
  if (/^(general|standard)$/i.test(bare.trim()) || bare.includes('@')) {
    const plain = String(Number(v.toPrecision(15))), shown = /^standard$/i.test(bare.trim()) || (!/^general$/i.test(bare.trim()) && lang === 'de') ? plain.replace('.', ',') : plain
    return bare.includes('@') ? part.map(p => !p.lit && p.s === '@' ? shown : p.s).join('') : shown
  }
  if (/[0#?]/.test(bare)) return number(at === 1 ? -v : v, part, lang)
  if (part.some(p => p.elapsed) || /[dmyhstj]/i.test(bare)) return date(v, part, bare, lang)
  return (v < 0 && at === 0 && part.length ? '-' : '') + part.map(p => p.s).join('')
}

function number(v: number, part: Part[], lang: Lang): string | null {
  const hole = (i: number) => !!part[i] && !part[i].lit && '0#?'.includes(part[i].s)
  if (part.some((p, i) => !p.lit && ((/e/i.test(p.s) && /[+-]/.test(part[i + 1]?.s ?? '')) || (p.s === '/' && part.slice(i).some((_, k) => hole(i + k)))))) return null
  // Trennzeichen: nur zwischen Platzhaltern
  const seps = part.flatMap((p, i) => !p.lit && (p.s === '.' || p.s === ',') && hole(i - 1) && hole(i + 1) ? [i] : [])
  const last = part.reduce((x, _, i) => hole(i) ? i : x, -1)
  if (part[last + 1] && !part[last + 1].lit && /[.,]/.test(part[last + 1].s)) {
    // „0,“ am Ende teilt in Excel durch Tausend
    return null
  }
  let decimal = -1
  if (seps.length) {
    const end = seps[seps.length - 1], c = part[end].s, same = seps.filter(i => part[i].s === c).length
    const next = part.slice(end + 1, end + 4).map(p => p.lit ? '' : p.s).join('')
    const grouped = same > 1 || (same === seps.length && (next === '##0' || (next === '###' && c === (lang === 'de' ? '.' : ','))))
    if (!grouped) decimal = end
  }
  const group = seps.find(i => i !== decimal), mark = group == null ? '' : part[group].s
  const before: number[] = [], after: number[] = []
  part.forEach((_, i) => { if (hole(i)) (decimal >= 0 && i > decimal ? after : before).push(i) })
  const percent = part.filter(p => !p.lit && p.s === '%').length
  const x = roundTo(Math.abs(v) * 100 ** percent, after.length)
  if (!(x < 1e21)) return null
  const [whole, rest = ''] = x.toFixed(after.length).split('.')
  const digits = whole === '0' ? '' : whole
  const put = new Map<number, string>()
  let used = 0
  const grouping = (d: string) => { const s = d + (mark && used % 3 === 0 && used > 0 ? mark : ''); used++; return s }
  for (let k = before.length - 1; k >= 0; k--) {
    const i = before[k]
    let s = ''
    const take = () => { const d = digits[digits.length - 1 - used]; if (d !== undefined) { s = grouping(d) + s; return true } return false }
    if (!take()) { if (part[i].s === '0') s = grouping('0'); else if (part[i].s === '?') s = ' ' }
    if (k === 0) while (used < digits.length) take()
    put.set(i, s)
  }
  let open = true // Nullen am Ende weglassen, solange „#“ steht
  for (let k = after.length - 1; k >= 0; k--) {
    const i = after[k]
    if (open && rest[k] === '0' && part[i].s !== '0') put.set(i, part[i].s === '?' ? ' ' : '')
    else { open = false; put.set(i, rest[k]) }
  }
  return (v < 0 ? '-' : '') + part.map((p, i) => put.get(i) ?? (seps.includes(i) && i !== decimal ? '' : p.s)).join('')
}

function date(v: number, part: Part[], bare: string, lang: Lang): string | null {
  if (v < 0 || v >= 2958466) return null
  const letters = bare.replace(/am\/pm/gi, ''), own: Lang = /[tj]/i.test(letters) ? 'de' : /[dy]/i.test(letters) ? 'en' : lang
  const list: { k: string; n: number; s: string }[] = []
  for (let i = 0; i < part.length; i++) {
    const p = part[i]
    if (p.lit) { list.push({ k: '', n: 0, s: p.s }); continue }
    if (p.elapsed) { list.push({ k: '[' + p.s[0], n: p.s.length, s: '' }); continue }
    if (/^am\/pm$/i.test(part.slice(i, i + 5).map(x => x.lit ? '' : x.s).join(''))) { list.push({ k: 'a', n: 1, s: '' }); i += 4; continue }
    const c = p.s.toLowerCase(), k = c === 't' ? 'd' : c === 'j' ? 'y' : c
    if (!'dmyhs'.includes(k)) { list.push({ k: '', n: 0, s: p.s }); continue }
    let n = 1
    while (part[i + 1] && !part[i + 1].lit && !part[i + 1].elapsed && part[i + 1].s.toLowerCase() === c) { n++; i++ }
    list.push({ k, n, s: '' })
  }
  // „m“ nach Stunden oder vor Sekunden sind Minuten
  const codes = list.filter(x => x.k && x.k !== 'a')
  codes.forEach((x, i) => { if (x.k === 'm' && (/h$/.test(codes[i - 1]?.k ?? '') || /s$/.test(codes[i + 1]?.k ?? ''))) x.k = 'n' })
  const seconds = Math.round(v * 86400), d = dayParts(Math.floor(seconds / 86400)), time = seconds % 86400
  const h = Math.floor(time / 3600), half = list.some(x => x.k === 'a'), pad = (x: number, n: number) => String(x).padStart(Math.min(n, 2), '0')
  return list.map(x => {
    switch (x.k) {
      case 'y': return x.n <= 2 ? String(d.y).slice(-2) : String(d.y)
      case 'm': { const m = d.m; return x.n <= 2 ? pad(m + 1, x.n) : x.n === 3 ? monthShort(m, own) : x.n === 5 ? MONTHS[own][m][0] : MONTHS[own][m] }
      case 'd': return x.n <= 2 ? pad(d.d, x.n) : x.n === 3 ? dayShort(d.w, own) : DAYS[own][d.w]
      case 'h': return pad(half ? (h + 11) % 12 + 1 : h, x.n)
      case 'n': return pad(Math.floor(time / 60) % 60, x.n)
      case 's': return pad(time % 60, x.n)
      case 'a': return h < 12 ? 'AM' : 'PM'
      case '[h': return String(Math.floor(seconds / 3600)).padStart(x.n, '0')
      case '[m': return String(Math.floor(seconds / 60)).padStart(x.n, '0')
      case '[s': return String(seconds).padStart(x.n, '0')
      default: return x.s
    }
  }).join('')
}

/** Text als Zahl, Datum oder Uhrzeit lesen (wie WERT); null: keins davon. */
export function parseText(raw: string, lang: Lang = 'de'): number | null {
  const s = raw.trim()
  const time = (t: string): number | null => {
    const m = /^(\d{1,4}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(t)
    if (!m || +m[2] > 59 || +(m[3] ?? 0) > 59 || (m[4] && !(+m[1] >= 1 && +m[1] <= 12))) return null
    return ((m[4] ? +m[1] % 12 + (/p/i.test(m[4]) ? 12 : 0) : +m[1]) * 3600 + +m[2] * 60 + +(m[3] ?? 0)) / 86400
  }
  const day = (y: number, m: number, d: number): number | null => {
    if (y < 100) y += y < 30 ? 2000 : 1900
    const x = new Date(Date.UTC(y, m - 1, d))
    return y >= 1900 && y < 10000 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? dateSerial(y, m, d) : null
  }
  if (s.includes(':') && time(s) != null) return time(s)
  const m = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})|(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2}))(?:[ T]+(\S.*))?$/.exec(s)
  if (m) {
    const d = m[1] ? day(+m[1], +m[2], +m[3]) : m[4] ? day(+m[6], +m[5], +m[4]) : day(+m[9], +m[8], +m[7]) // wie überall in dmOffice: Tag/Monat/Jahr
    const t = m[10] ? time(m[10]) : 0
    return d == null || t == null ? null : d + t
  }
  // „1. Januar 2026“, „1-Jan-26“, „January 1, 2026“
  const w = /^(?:(\d{1,2})\.?[ -]{0,2}(\p{L}{3,9})\.?[ -](\d{4}|\d{2})|(\p{L}{3,9})\.? (\d{1,2}), ?(\d{4}))(?: +(\d.*))?$/u.exec(s)
  if (w) {
    const x = (w[2] ?? w[4]).toLowerCase(), i = (['de', 'en'] as const).map(l => MONTHS[l].findIndex((n, k) => n.toLowerCase() === x || monthShort(k, l).toLowerCase() === x)).find(k => k >= 0), d = i === undefined ? null : day(+(w[3] ?? w[6]), i + 1, +(w[1] ?? w[5])), t = w[7] ? time(w[7]) : 0
    return d == null || t == null ? null : d + t
  }
  const n = /^([+-]?)\s*(?:[€$£]|EUR|USD|GBP|CHF)?\s*([+-]?)([\d.,]*\d[\d.,]*)(?:[eE]([+-]?\d{1,3}))?\s*(%?)\s*(?:[€$£]|EUR|USD|GBP|CHF)?$/.exec(s)
  if (!n || (n[1] && n[2])) return null
  const body = n[3], end = Math.max(body.lastIndexOf('.'), body.lastIndexOf(',')), c = body[end], home = lang === 'de' ? ',' : '.'
  let whole = body, rest = ''
  if (end >= 0) {
    const other = c === ',' ? '.' : ',', count = body.split(c).length - 1
    const thousands = !body.includes(other) && (count > 1 || (c !== home && /^[1-9]\d{0,2}[.,]\d{3}$/.test(body)))
    if (!thousands) { if (count > 1) return null; whole = body.slice(0, end); rest = body.slice(end + 1) }
    if (/[.,]/.test(whole) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(whole)) return null
  }
  const x = Number(`${whole.replace(/[.,]/g, '') || '0'}.${rest || '0'}${n[4] ? 'e' + n[4] : ''}`) * ((n[1] || n[2]) === '-' ? -1 : 1)
  return n[5] ? Number((x / 100).toPrecision(15)) : x
}
