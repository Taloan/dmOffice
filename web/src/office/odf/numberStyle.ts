// [feature:cellformat]
// Formatcodes und die Zahlenformate von OpenDocument: Eine Vorlage besteht dort aus Bausteinen (number:day, number:number …), Abschnitte sind eigene Vorlagen mit Bedingung.
import { COLOR_NAMES, isCode, literal, parseCode, plainFormat, type Section, shownCode, type Tok } from '../numberCode.ts'
import type { FormatInfo } from '../xlsx/format.ts'
import { escAttr, esc } from '../xlsx/xml.ts'

const text = (s: string) => s ? `<number:text>${esc(s)}</number:text>` : ''
const long = (on: boolean) => on ? ' number:style="long"' : ''
/** Bausteine eines Abschnitts; null: OpenDocument kennt dafür nichts */
function parts(x: Section, lang: 'de' | 'en'): { kind: string; xml: string; attr?: string } | null {
  const color = x.c ? `<style:text-properties fo:color="${x.c.toLowerCase()}"/>` : '', dig = x.toks.filter(y => y.t === 'dig')
  if (x.sys || dig.some(y => y.s === '?') && x.k !== 'frac') return null
  const lit = (y: Tok) => y.t === 'lit' ? text(y.s) : y.t === 'pct' ? text('%') : ''
  if (x.k === 'date') {
    const day = x.toks.some(y => y.t === 'y' || y.t === 'm' || y.t === 'd'), out: string[] = []
    if (day && x.toks.some(y => y.t === 'el')) return null
    x.toks.forEach((y, i) => {
      if (y.t === 'd') out.push(y.n > 2 ? `<number:day-of-week${long(y.n > 3)}/>` : `<number:day${long(y.n === 2)}/>`)
      else if (y.t === 'm') out.push(`<number:month${y.n > 2 ? ' number:textual="true"' : ''}${long(y.n === 2 || y.n > 3)}/>`)
      else if (y.t === 'y') out.push(`<number:year${long(y.n > 2)}/>`)
      else if (y.t === 'h' || y.t === 'el' && y.s === 'h') out.push(`<number:hours${long(y.n > 1)}/>`)
      else if (y.t === 'min' || y.t === 'el' && y.s === 'm') out.push(`<number:minutes${long(y.n > 1)}/>`)
      else if (y.t === 's' || y.t === 'el') { const f = x.toks[i + 1]?.t === 'frac' ? x.toks[i + 1].n : 0; out.push(`<number:seconds${long(y.n > 1)}${f ? ` number:decimal-places="${f}"` : ''}/>`) }
      else if (y.t === 'ap') out.push('<number:am-pm/>')
      else if (y.t === 'sep') out.push(text(lang === 'de' ? '.' : '/'))
      else out.push(lit(y))
    })
    if (x.toks.some(y => y.t === 'm' && y.n === 5)) return null
    return { kind: day ? 'date-style' : 'time-style', xml: color + out.join(''), ...(x.toks.some(y => y.t === 'el') ? { attr: ' number:truncate-on-overflow="false"' } : {}) }
  }
  if (x.k === 'text') return { kind: 'text-style', xml: color + x.toks.map(y => y.t === 'at' ? '<number:text-content/>' : lit(y)).join('') }
  if (x.k === 'gen') return { kind: 'number-style', xml: color + x.toks.map(y => y.t === 'gen' ? '<number:number number:min-integer-digits="1"/>' : lit(y)).join('') }
  if (x.k === 'lit') return { kind: 'number-style', xml: color + (x.toks.map(lit).join('') || '<number:text/>') }
  // Platzhalter bilden einen Baustein; fester Text dazwischen geht nicht
  const at = x.toks.flatMap((y, i) => ['dig', 'den', 'dot', 'group', 'scale', 'exp', 'slash'].includes(y.t) ? [i] : []), from = at[0], to = at[at.length - 1], mid = x.toks.slice(from, to + 1)
  const dot = mid.findIndex(y => y.t === 'dot'), exp = mid.findIndex(y => y.t === 'exp'), slash = mid.findIndex(y => y.t === 'slash'), count = (l: Tok[], s = /./) => l.filter(y => y.t === 'dig' && s.test(y.s)).length
  let n: string
  if (x.k === 'frac') {
    const top: Tok[] = []; for (let i = slash - 1; mid[i]?.t === 'dig'; i--) top.push(mid[i])
    const head = mid.slice(0, slash - top.length), low = mid.slice(slash + 1), fixed = low.filter(y => y.t === 'den').map(y => y.s).join('')
    if (head.some(y => y.t === 'lit' && y.s !== ' ')) return null
    n = `<number:fraction${count(head) ? ` number:min-integer-digits="${count(head, /0/)}"` : ''} number:min-numerator-digits="${top.length}" ${fixed ? `number:denominator-value="${Number(fixed)}"` : `number:min-denominator-digits="${low.length}"`}/>`
  } else {
    if (mid.some(y => y.t === 'lit' || y.t === 'pct' || y.t === 'note')) return null
    const whole = mid.slice(0, dot >= 0 ? dot : exp >= 0 ? exp : undefined), frac = dot >= 0 ? mid.slice(dot + 1, exp >= 0 ? exp : undefined) : [], d = `number:decimal-places="${count(frac)}" number:min-decimal-places="${count(frac, /0/)}" number:min-integer-digits="${count(whole, /0/)}"${mid.some(y => y.t === 'group') ? ' number:grouping="true"' : ''}`
    const scale = mid.filter(y => y.t === 'scale').length
    n = x.k === 'sci' ? `<number:scientific-number ${d} number:min-exponent-digits="${count(mid.slice(exp))}"${mid[exp].s === '-' ? ' number:forced-exponent-sign="false"' : ''}${count(whole) > 1 ? ` number:exponent-interval="${count(whole)}"` : ''}/>` : `<number:number ${d}${scale ? ` number:display-factor="${1000 ** scale}"` : ''}/>`
  }
  const money = x.toks.some(y => y.t === 'lit' && y.raw.startsWith('[$')) && x.k === 'num'
  const side = (l: Tok[]) => l.map(y => money && y.t === 'lit' && y.raw.startsWith('[$') ? `<number:currency-symbol${/-407\]/.test(y.raw) ? ' number:language="de" number:country="DE"' : ''}>${esc(y.s)}</number:currency-symbol>` : lit(y)).join('')
  return { kind: money ? 'currency-style' : x.toks.some(y => y.t === 'pct') ? 'percentage-style' : 'number-style', xml: color + side(x.toks.slice(0, from)) + n + side(x.toks.slice(to + 1)) }
}
/** Vorlagen für einen Code, die mit dem Namen id gilt; null: nicht darstellbar */
export function codeToOdf(code: string, id: string, loc: string, lang: 'de' | 'en'): string | null {
  const p = parseCode(shownCode(code, lang))
  if (!p) return null
  const all = [...p.nums, ...(p.text ? [p.text] : [])].map(x => parts(x, x.lang ?? lang))
  if (all.some(x => !x)) return null
  const own = (x: Section | undefined) => x?.lang ? `number:language="${x.lang}" number:country="${x.lang === 'de' ? 'DE' : 'US'}"` : loc
  const cond = p.nums.slice(0, -1).map((x, i, l) => x.cond ? x.cond.op === '<>' ? '!=' + x.cond.v : x.cond.op + x.cond.v : i ? '<0' : l.length > 1 ? '>0' : '>=0')
  if (p.nums[p.nums.length - 1]?.cond) return null
  const tag = (x: NonNullable<ReturnType<typeof parts>>, name: string, l: string, tail = '', hidden = false) => `<number:${x.kind} style:name="${name}"${hidden ? ' style:volatile="true"' : ''} ${l}${x.attr ?? ''}>${x.xml}${tail}</number:${x.kind}>`
  // Vier Abschnitte: Der für Text ist die Hauptvorlage, jeder andere hängt an einer Bedingung. Mit weniger geht das nicht eindeutig.
  if (p.text && p.nums.length) { if (p.nums.length < 3) return null; cond.push('=0') }
  const heads = all.slice(0, -1), main = all[all.length - 1]!
  return heads.map((x, i) => tag(x!, `${id}P${i}`, own(p.nums[i]), '', true)).join('') + tag(main, id, own(p.text ?? p.nums[p.nums.length - 1]), heads.map((_, i) => `<style:map style:condition="value()${escAttr(cond[i])}" style:apply-style-name="${id}P${i}"/>`).join(''))
}

/** Gelesene Vorlage: Code ihrer Bausteine und die Bedingungen, unter denen andere gelten */
export interface OdfCode { code: string; bad: boolean; maps: { cond: string; style: string }[]; currency: string; /** Sprache der Vorlage */ lang?: string }
export const newCode = (lang?: string): OdfCode => ({ code: '', bad: false, maps: [], currency: '', ...(lang ? { lang } : {}) })
/** Fester Text in der Schreibweise des Codes. Nur in einer englischen Vorlage ist „/“ das Trennzeichen der Sprache. */
export const quoted = (s: string, kind: string, lang?: string): string => s.replace(/[^ :+\-()%]+|[%:]/g, x => x === ':' ? /^(date|time)/.test(kind) ? ':' : '\\:' : x === '%' ? kind === 'percentage-style' ? '%' : '\\%' : /^[.,/]$/.test(x) && /^(date|time)/.test(kind) ? x === '/' && lang === 'en' ? '/' : '\\' + x : x === '"' ? '\\"' : /"/.test(x) ? [...x].map(c => '\\' + c).join('') : `"${x}"`)
/** Einen Baustein anfügen; cut: Stunden zählen nach 24 von vorn */
export function addPart(o: OdfCode, n: string, x: Record<string, string>, cut: boolean) {
  const big = x['number:style'] === 'long', num = (k: string) => Math.max(0, Math.min(20, Number(x['number:' + k]) || 0)), el = !cut && !/[hms]/.test(o.code.replace(/"[^"]*"/g, '')), time = (c: string) => el ? `[${big ? c + c : c}]` : big ? c + c : c
  const digits = () => { const d = num('decimal-places'), min = Math.min(d, x['number:min-decimal-places'] === undefined ? d : num('min-decimal-places')), i = num('min-integer-digits'), w = '0'.repeat(i) || '#'; const g = x['number:grouping'] === 'true' ? w.length > 3 ? w.replace(/\B(?=(\d{3})+$)/g, ',') : '#,' + w.padStart(3, '#') : w; return g + (d ? '.' + '0'.repeat(min) + '#'.repeat(d - min) : '') }
  switch (n) {
    case 'number':
      if (x['number:decimal-places'] === undefined && x['number:grouping'] !== 'true' && num('min-integer-digits') <= 1) o.code += 'General'
      else { const f = Number(x['number:display-factor']) || 1; o.code += digits() + ','.repeat(Math.round(Math.log10(f) / 3)) }
      break
    case 'scientific-number': { const w = Number(x['number:exponent-interval']) || 1; o.code += (w > 1 ? '#'.repeat(Math.min(5, w) - 1) : '') + digits() + (x['number:forced-exponent-sign'] === 'false' ? 'E-' : 'E+') + '0'.repeat(Math.max(1, num('min-exponent-digits'))); break }
    case 'fraction': o.code += (x['number:min-integer-digits'] !== undefined ? ('0'.repeat(num('min-integer-digits')) || '#') + ' ' : '') + '?'.repeat(Math.max(1, num('min-numerator-digits'))) + '/' + (Number(x['number:denominator-value']) > 0 ? String(Number(x['number:denominator-value'])) : '?'.repeat(Math.max(1, num('min-denominator-digits')))); break
    case 'day': o.code += big ? 'dd' : 'd'; break
    case 'day-of-week': o.code += big ? 'dddd' : 'ddd'; break
    case 'month': o.code += x['number:textual'] === 'true' ? big ? 'mmmm' : 'mmm' : big ? 'mm' : 'm'; break
    case 'year': o.code += big ? 'yyyy' : 'yy'; break
    case 'hours': o.code += time('h'); break
    case 'minutes': o.code += time('m'); break
    case 'seconds': o.code += time('s') + (num('decimal-places') ? '.' + '0'.repeat(num('decimal-places')) : ''); break
    case 'am-pm': o.code += 'AM/PM'; break
    case 'text-content': o.code += '@'; break
    case 'text-properties': { const c = x['fo:color']?.toUpperCase(), name = COLOR_NAMES.find(([, v]) => v === c)?.[0]; if (name) o.code = `[${name}]` + o.code; else if (c && c !== '#000000') o.bad = true; break }
    case 'map': { const m = /^value\(\)\s*(<=|>=|!=|<|>|=)\s*(-?[\d.]+)$/.exec(x['style:condition'] ?? ''); if (m) o.maps.push({ cond: (m[1] === '!=' ? '<>' : m[1]) + Number(m[2]), style: x['style:apply-style-name'] ?? '' }); else o.bad = true; break }
    case 'text': case 'currency-symbol': case 'fill-character': case 'embedded-text': break
    default: o.bad = true
  }
}
/** Zahlenformat einer Vorlage; null: nicht als Code darstellbar */
export function odfFormat(o: OdfCode, of: (style: string) => OdfCode | undefined): FormatInfo | null {
  const l = o.maps.map(m => ({ cond: m.cond, x: of(m.style) }))
  if (o.bad || l.length > 3 || l.some(m => !m.x || m.x.bad || m.x.maps.length)) return null
  const c = l.map(m => m.cond), usual = l.length === 1 ? c[0] === '>=0' : l.length === 2 ? c[0] === '>0' && c[1] === '<0' : l.length === 3 ? c[0] === '>0' && c[1] === '<0' && c[2] === '=0' : true
  if (!usual && l.length > 2) return null
  const code = literal([...l.map(m => (usual ? '' : `[${m.cond}]`) + m.x!.code), o.code].join(';')), plain = plainFormat(code)
  if (plain) return plain
  // Das Datum in der Schreibweise der Sprache ist unser gewöhnliches Datum
  if (code === 'dd\\.mm\\.yyyy' || code === 'dd/mm/yyyy') return { nf: { k: 'date' }, date: true }
  return isCode(code) ? { nf: { k: 'code', code }, ...(parseCode(code)!.nums[0]?.toks.some(y => y.t === 'd' || y.t === 'm' || y.t === 'y') ? { date: true } : {}) } : null
}
// [/feature:cellformat]
