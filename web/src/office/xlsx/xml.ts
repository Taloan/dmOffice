// XML der Excel- und Word-Dateien: kleiner Leser ohne DTD und damit ohne Entitäten von außen; nur die fünf festen und Zeichennummern.
import { SheetError } from './notes.ts'

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
export const decode = (s: string): string => !s.includes('&') ? s : s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|\w+);/g, (all, e: string) => {
  if (e[0] !== '#') return NAMED[e] ?? all
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : ''
})
/** Nennt der Text (Verweise wie „&#65;“ oder „&#x41;“) ein Zeichen, das es in XML 1.0 nicht gibt, oder ist ein Verweis falsch geschrieben? Für XML, das unverändert in eine Datei geht. */
export const badRefs = (s: string): boolean => [...s.matchAll(/&#([^;]*);?/g)].some(m => {
  const n = !m[0].endsWith(';') ? NaN : /^\d+$/.test(m[1]) ? Number(m[1]) : /^x[0-9a-fA-F]+$/.test(m[1]) ? parseInt(m[1].slice(1), 16) : NaN
  return !(n === 9 || n === 10 || n === 13 || n >= 0x20 && n <= 0xD7FF || n >= 0xE000 && n <= 0xFFFD || n >= 0x10000 && n <= 0x10FFFF)
})
export function xmlText(d: Uint8Array): string {
  const kind = d[0] === 0xFF && d[1] === 0xFE ? 'utf-16le' : d[0] === 0xFE && d[1] === 0xFF ? 'utf-16be' : 'utf-8'
  const s = new TextDecoder(kind).decode(d)
  // Zeilenenden gelten in XML immer als \n. Excel schreibt Umbrüche in einer Zelle als \r\n in die Datei; ein echtes \r steht als _x000D_ oder &#13; da
  return s.includes('\r') ? s.replace(/\r\n?/g, '\n') : s
}

const attrs = new Map<string, RegExp>()
/** Eigenschaft aus dem Inneren eines Tags; mit Vorsatz („r:id“) zählt nur der Name dahinter, aber ein Vorsatz muss da sein. */
export function attr(a: string, name: string): string | undefined {
  let r = attrs.get(name)
  if (!r) attrs.set(name, r = new RegExp(`(?:^|\\s)${name.replace(/^.*:/, '[\\w.-]+:')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))
  const m = r.exec(a)
  return m ? decode(m[1] ?? m[2]) : undefined
}
export const flag = (a: string, name: string, missing = false): boolean => { const v = attr(a, name); return v === undefined ? missing : v === '1' || v === 'true' || v === 'on' }

export interface Handler { open?(name: string, a: string): void; close?(name: string): void; text?(s: string): void }
/** „>“ darf in einer Eigenschaft stehen: erst hinter geschlossenen Anführungszeichen endet das Tag */
function tagEnd(xml: string, from: number): number {
  for (let i = from; i < xml.length; i++) {
    const c = xml.charCodeAt(i)
    if (c === 62) return i
    if (c === 34 || c === 39) { i = xml.indexOf(c === 34 ? '"' : "'", i + 1); if (i < 0) return -1 }
  }
  return -1
}
export function scan(xml: string, on: Handler): void {
  const bad = () => new SheetError('broken')
  let p = 0
  const stack: string[] = []
  for (;;) {
    const lt = xml.indexOf('<', p)
    if (lt < 0) break
    if (lt > p && stack.length) on.text?.(decode(xml.slice(p, lt)))
    const c = xml[lt + 1]
    const skip = (to: string, from: number) => { const e = xml.indexOf(to, from); if (e < 0) throw bad(); p = e + to.length; return e }
    if (c === '?') { skip('?>', lt); continue }
    if (c === '!') {
      if (xml.startsWith('<!--', lt)) skip('-->', lt + 4)
      else if (xml.startsWith('<![CDATA[', lt)) { const e = skip(']]>', lt); on.text?.(xml.slice(lt + 9, e)) }
      else throw bad() // DOCTYPE kommt in Excel- und Word-Dateien nicht vor
      continue
    }
    const gt = tagEnd(xml, lt + 1)
    if (gt < 0) throw bad()
    p = gt + 1
    if (c === '/') {
      const n = xml.slice(lt + 2, gt).trim()
      if (stack.pop() !== n) throw bad()
      on.close?.(n.slice(n.indexOf(':') + 1)); continue
    }
    const self = xml[gt - 1] === '/', body = xml.slice(lt + 1, self ? gt - 1 : gt), m = /^[^\s]+/.exec(body)
    if (!m) throw bad()
    const name = m[0].slice(m[0].indexOf(':') + 1)
    on.open?.(name, body.slice(m[0].length))
    if (self) on.close?.(name); else stack.push(m[0])
  }
  if (stack.length) throw bad()
}

/** Zeichen, die XML nicht erlaubt, schreibt Excel als _x000B_; gleich aussehender Text wird dafür geschützt. */
export const unescapeX = (s: string) => !s.includes('_x') ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
// eslint-disable-next-line no-control-regex
const escapeX = (s: string) => s.replace(/_x[0-9A-Fa-f]{4}_/g, '_x005F$&').replace(/[\x00-\x08\x0B-\x1F￾￿]/g, c => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)
const plain = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const esc = (s: string) => plain(escapeX(s))
// eslint-disable-next-line no-control-regex
export const escAttr = (s: string) => plain(s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '')).replace(/"/g, '&quot;').replace(/[\r\n\t]/g, c => `&#${c.charCodeAt(0)};`)
// [feature:xlsxkeep]
/** Streng geprüft, für Teile, die unverändert in eine Datei gehen: genau ein Element, keine doppelten Eigenschaften, keine fremden Entitäten und Vorsätze */
export function wellFormed(x: string): boolean {
  if (/<[!?]|&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});)|[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(x) || badRefs(x) || !/^<[^]*>$/.test(x)) return false
  let depth = 0, roots = 0, ok = true
  const known = new Set(['xml', 'xmlns']), used = new Set<string>()
  try {
    scan(x, { open(_, a) {
      if (!depth++) roots++
      const names = new Set<string>(), rest = a.replace(/\s+([\w.-]+(?::[\w.-]+)?)\s*=\s*(?:"[^"<]*"|'[^'<]*')/g, (_all, n: string) => { if (names.has(n)) ok = false; names.add(n); const [p, q] = n.split(':'); if (p === 'xmlns' && q) known.add(q); else if (q) used.add(p); return '' })
      if (rest.trim()) ok = false
    }, close() { depth-- } })
  } catch { return false }
  for (const m of x.matchAll(/<([\w.-]+):[\w.-]+/g)) used.add(m[1])
  return ok && roots === 1 && [...used].every(p => known.has(p))
}
// [/feature:xlsxkeep]
