// Zahlenformate und Farben zwischen Excel und der Tabelle
import { tableFormat } from '../tabMode.ts' // [feature:tableformat]
import { tint } from './tint.ts' // [feature:tableformat]
import type { Lang } from '../formula.ts'
import type { NumberFormat } from '../table.ts'
import { codeInfo, foreignNames, isCode, literal, plainFormat } from '../numberCode.ts' // [feature:cellformat]
import { cellFormats } from '../table.ts' // [feature:cellformat]

/** Eingebaute Formate (nur die Nummer steht in der Datei) */
const BUILTIN: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy',
  18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 41: '#,##0', 43: '#,##0.00', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
}
/** Nummern ohne Code in der Datei, für die Excel ein anderes eingebautes Format nimmt: 27 bis 36 und 50 bis 58 aus ostasiatischen, 59 bis 81 aus thailändischen Versionen */
const SAME: Record<number, number> = { ...Object.fromEntries([27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58, 71, 72].map(id => [id, 14])), 32: 21, 33: 21, 34: 21, 35: 21, 59: 1, 60: 2, 61: 3, 62: 4, 63: 5, 64: 6, 65: 7, 66: 8, 67: 9, 68: 10, 69: 12, 70: 13, 73: 15, 74: 16, 75: 17, 76: 20, 77: 21, 78: 22, 79: 45, 80: 46, 81: 47 }
const CURRENCY: [RegExp, string][] = [[/€|EUR/, 'EUR'], [/£|GBP/, 'GBP'], [/[¥￥]|JPY/, 'JPY'], [/CHF|SFr/, 'CHF'], [/US\$|USD|\$/, 'USD']]

// [feature:cellformat]
/** Nummern, die Excel mit negativen Zahlen in Rot zeigt, und die der einfachen Zahlen ohne Trennzeichen */
const RED: Record<number, string> = { 6: '#,##0 CUR', 8: '#,##0.00 CUR', 38: '#,##0', 40: '#,##0.00' }
/** Buchhaltung: Vorzeichen links, Null als Strich. a, b: Währung vor und nach der Zahl */
const account = (n: string, zero: string, cur: boolean) => (a: string, b: string) => { const [x, y] = cur ? [a, b] : ['', '']; return `_-${x}* ${n}${y}_-;-${x}* ${n}${y}_-;_-${x}* "-"${zero}${y}_-;_-@_-` }
const ACCOUNT: Record<number, (a: string, b: string) => string> = { 41: account('#,##0', '', false), 42: account('#,##0', '', true), 43: account('#,##0.00', '??', false), 44: account('#,##0.00', '??', true) }
/** Eingebaute Formate, die nur als Code genau sind: Beim Schreiben wird wieder die Nummer daraus. Nicht bei 20 und 21: Excel zeigt sie auf Deutsch mit führender Null (09:05), sonst ohne */
const NUMBERS = [1, 2, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47, 48], BY_CODE = new Map([...NUMBERS.filter(id => id !== 20 && id !== 21).map(id => [BUILTIN[id], id] as const), ...Object.entries(ACCOUNT).flatMap(([id, f]) => [[f('', ' "€"'), Number(id)] as const, [f('$', ''), Number(id)] as const])])
/** Genau gelesen: einfache Art, wo sie dasselbe zeigt, sonst der Code selbst; null: Code, den es hier nicht gibt */
function readExact(id: number, own: string | undefined, lang: Lang): FormatInfo | null {
  if (own === undefined && ACCOUNT[id]) return { nf: { k: 'code', code: ACCOUNT[id](lang === 'de' ? '' : '$', lang === 'de' ? ' "€"' : '') } }
  if (own === undefined && RED[id]) { const c = RED[id].replace(/ CUR$/, lang === 'de' ? ' [$€-407]' : ''), x = lang === 'en' && id < 9 ? '[$$-409]' + c : c; return { nf: { k: 'code', code: `${x};[Red]-${x}` } } }
  if (id === 14 && own === BUILTIN[14]) return { nf: { k: 'date' }, date: true }
  const code = own !== undefined ? own === BUILTIN[id] ? own : literal(own) : (NUMBERS.includes(id) ? (lang === 'de' && (id === 20 || id === 21) ? 'h' : '') + BUILTIN[id] : undefined)
  if (code === undefined) return null
  return plainFormat(code) ?? (isCode(code) ? { nf: { k: 'code', code }, ...(codeInfo(code)?.day ? { date: true } : {}), ...(foreignNames(code) ? { lossy: true } : {}) } : null)
}
// [/feature:cellformat]
export interface FormatInfo { nf?: NumberFormat; /** vereinfacht */ lossy?: boolean; /** enthält eine Uhrzeit */ time?: boolean; date?: boolean; /** ganze Zahl ohne Tausenderpunkt */ whole?: boolean }
// [feature:xlsxkeep]
/** Kennt dmOffice alle Linienarten, Farben und Ausrichtungen? */
// [feature:cellformat]
export const exactLook = () => cellFormats.on
// [feature:cellformat:else]
// export const exactLook = () => false
// [/feature:cellformat]
/** Zeigt der Code genau das, was readCode daraus macht? Nur dann geht beim Vereinfachen nichts verloren */
function simple(code: string, id: number): boolean {
  const c = code.replace(/\\(.)/g, '$1').replace(/"([^"]*)"/g, '$1').replace(/\u00a0/g, ' ').replace(/;@$/, ''), [a, b, ...more] = c.split(';')
  if (more.length || b !== undefined && b !== '-' + a) return false
  return /^(?:general|standard|@|0|0(?:\.0+)?%|#,##0(?:\.0+)?(?: (?:€|\[\$€(?:-(?:407|2))?\]|\[\$(?!EUR|USD|GBP|JPY)[A-Z]{3}\]))?|(?:\$|£|\[\$[$£](?:-(?:409|809))?\]|\[\$¥-411\])#,##0(?:\.0+)?)$/i.test(a)
    // „mm-dd-yy“ ist der eigene Code von Nummer 14 und folgt nur dort der Sprache; mit dem Monat vorn zeigt Excel jeden anderen Code auch so
    || id === 14 && a === BUILTIN[14] || /^(?:\[\$-[0-9a-f]+\])?dd?([./-])mm?\1yyyy$/i.test(a)
}
/** Eingebaute Nummern, die mehr zeigen als die einfache Art: Buchhaltung, negative Zahlen rot */
const RICH = new Set([6, 8, 38, 40, 41, 42, 43, 44])
/** Vereinfacht gelesen: gemeldet, sobald der Code mehr zeigt als das, was davon bleibt */
const honest = (x: FormatInfo, id: number, own: string | undefined, code: string | undefined): FormatInfo => x.lossy || x.time || code === undefined || (own !== undefined || !RICH.has(id)) && simple(code, id) ? x : { ...x, lossy: true }
export function readFormat(id: number, codes: Map<number, string>, lang: Lang): FormatInfo {
// [feature:xlsxkeep:else]
// export function readFormat(id: number, codes: Map<number, string>, lang: Lang): FormatInfo {
// [/feature:xlsxkeep]
  // In der ostasiatischen Version zeigen 27 bis 58 mehr als hier
  if (!codes.has(id) && Object.hasOwn(SAME, id)) return { ...readFormat(SAME[id], codes.has(SAME[id]) ? new Map() : codes, lang), ...(id < 59 ? { lossy: true } : {}) }
  // [feature:cellformat]
  const exact = cellFormats.on ? readExact(id, codes.get(id), lang) : null
  if (exact) return exact
  // [/feature:cellformat]
  // [feature:xlsxkeep]
  if (!codes.has(id) && [6, 8, 42, 44].includes(id)) return { nf: { k: 'cur', cur: lang === 'de' ? 'EUR' : 'USD', ...(id === 6 || id === 42 ? { d: 0 } : {}) }, lossy: true }
  // [/feature:xlsxkeep]
  // 5–8, 42 und 44 sind die Währung des Rechners, auf dem die Datei geöffnet wird; die Datei nennt sie nicht
  if (!codes.has(id) && ((id >= 5 && id <= 8) || id === 42 || id === 44)) return {  nf: { k: 'cur', cur: lang === 'de' ? 'EUR' : 'USD', ...(id < 7 || id === 42 ? { d: 0 } : {}) } }
  const code = codes.get(id) ?? BUILTIN[id]
  // [feature:xlsxkeep]
  if (code !== undefined) return honest(readCode(code), id, codes.get(id), code)
  // [/feature:xlsxkeep]
  return code === undefined ? {} : readCode(code)
}
export function readCode(code: string): FormatInfo {
  // Nur der Teil für positive Zahlen; fester Text getrennt, weil darin Buchstaben wie d und m stehen können
  const first = /^(?:"[^"]*"|\\.|\[[^\]]*\]|[^;])*/s.exec(code)![0]
  let fixed = ''
  const brackets: string[] = []
  const bare = first.replace(/"([^"]*)"|\\(.)|_.|\*.|\[([^\]]*)\]/gs, (_, q?: string, e?: string, b?: string) => { if (b !== undefined) { brackets.push(b); if (b[0] === '$') fixed += b.slice(1).replace(/-[0-9A-Fa-f]+$/, '') } else fixed += q ?? e ?? ''; return b !== undefined && /^[hms]+$/i.test(b) ? b : '' })
  if (/^\s*(general|standard)?\s*$/i.test(bare)) return fixed.trim() ? { lossy: true } : {}
  if (bare.trim() === '@') return { nf: { k: 'text' } }
  const time = /[hs]/i.test(bare.replace(/general/i, ''))
  if (/[0#?]/.test(bare)) {
    if (/^[hms:.0\s]+$/i.test(bare) && time) return { time: true }
    const d = Math.min(10, (/\.([0#?]+)/.exec(bare)?.[1] ?? '').length), all = fixed + bare.replace(/[0#?.,%\s()+-]/g, '')
    if (/E[+-]/i.test(bare) || /\//.test(bare)) return { lossy: true }
    const scaled = /[0#?],+(?![0#?])/.test(bare)
    if (bare.includes('%')) return { nf: { k: 'pct', d }, ...(all.trim() ? { lossy: true } : {}) }
    const cur = brackets.some(b => /^\$[¥￥]-[0-9a-f]*804$/i.test(b)) ? [/¥/, 'CNY'] as const : CURRENCY.find(([r]) => r.test(all))
    const rest = cur ? all.replace(/€|EUR|£|GBP|¥|￥|JPY|CHF|SFr\.?|US\$|USD|\$/g, '') : all
    const lossy = !!rest.replace(/[\s  ()+-]/g, '') || scaled || /00/.test(bare.split('.')[0].replace(/[^0#?]/g, ''))
    if (cur) return { nf: { k: 'cur', cur: cur[1], ...(d !== 2 ? { d } : {}) }, ...(lossy ? { lossy } : {}) }
    // „0“ ohne Tausenderpunkt (Jahre, Nummern): unser Format für ganze Zahlen setzte einen Punkt, darum nur der Wert
    if (!d && !bare.includes(',')) return lossy ? { lossy } : { whole: true }
    return { nf: { k: 'num', d }, ...(lossy ? { lossy } : {}) }
  }
  if (/[dy]/i.test(bare) || (/m/i.test(bare) && !time)) return { nf: { k: 'date' }, date: true, ...(time ? { time } : {}) }
  return time || brackets.some(b => /^[hms]+$/i.test(b)) ? { time: true } : { lossy: true }
}
/** Code oder Nummer eines eingebauten Formats */
export function writeFormat(nf: NumberFormat | undefined): number | string {
  const tail = (d: number) => d > 0 ? '.' + '0'.repeat(Math.min(d, 20)) : ''
  if (nf?.k === 'code') return BY_CODE.get(nf.code!) ?? nf.code! // [feature:cellformat]
  switch (nf?.k) {
    case 'num': return '#,##0' + tail(nf.d ?? 2)
    case 'pct': return '0' + tail(nf.d ?? 0) + '%'
    case 'date': return 14 // folgt der Sprache des Rechners
    case 'text': return 49
    case 'cur': {
      const n = '#,##0' + tail(nf.d ?? 2), c = /^[A-Z]{3}$/.test(nf.cur ?? 'EUR') ? nf.cur ?? 'EUR' : 'EUR'
      return c === 'EUR' ? `${n} [$€-407]` : c === 'USD' ? `[$$-409]${n}` : c === 'GBP' ? `[$£-809]${n}` : c === 'JPY' ? `[$¥-411]${n}` : `${n} [$${c}]`
    }
    default: return 0
  }
}

// ---------------- Farben ----------------

export const INDEXED = ('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 ' +
  '9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 ' +
  '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ')
/** Farben des Office-Designs in der Reihenfolge der Nummern, falls die Datei keins enthält */
export const THEME = 'FFFFFF 000000 E7E6E6 44546A 4472C4 ED7D31 A5A5A5 FFC000 5B9BD5 70AD47 0563C1 954F72'.split(' ')
export interface ColorRef { rgb?: string; theme?: number; indexed?: number; tint?: number; auto?: boolean }
export function readColor(c: ColorRef, theme: string[]): string | undefined {
  if (c.auto) return undefined
  const hex = c.rgb !== undefined ? (/^(?:[0-9A-Fa-f]{2})?([0-9A-Fa-f]{6})$/.exec(c.rgb)?.[1]) : c.theme !== undefined ? theme[c.theme] : c.indexed !== undefined ? INDEXED[c.indexed] : undefined
  if (!hex) return undefined
  const t = Math.max(-1, Math.min(1, c.tint || 0))
  if (tableFormat()) return tint(hex, t) // [feature:tableformat]
  return '#' + [0, 2, 4].map(i => { const x = parseInt(hex.slice(i, i + 2), 16); return Math.round(t < 0 ? x * (1 + t) : x + (255 - x) * t).toString(16).padStart(2, '0') }).join('').toUpperCase()
}
