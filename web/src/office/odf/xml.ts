// Kleine Hilfen für das XML der OpenDocument-Dateien: Eigenschaften mit ihrem Vorsatz („table:style-name“) und Einheiten.
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string): string => !s.includes('&') ? s : s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|\w+);/g, (all, e: string) => {
  if (e[0] !== '#') return NAMED[e] ?? all
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : ''
})
/** Alle Eigenschaften eines Tags, mit Vorsatz als Schlüssel */
export function attrs(a: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of a.matchAll(/([\w.-]+:[\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decode(m[2] ?? m[3])
  return out
}
/** Länge mit Einheit in Pixeln (96 je Zoll); undefined: keine Länge */
export function px(v: string | undefined): number | undefined {
  const m = /^(-?\d*\.?\d+)\s*(cm|mm|in|pt|pc|px)?$/.exec((v ?? '').trim())
  if (!m) return undefined
  const n = Number(m[1]), f = { cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72, pc: 16, px: 1 }[m[2] ?? 'px']!
  return n * f
}
/** Länge in Punkt */
export const pt = (v: string | undefined): number | undefined => { const x = px(v); return x === undefined ? undefined : x * .75 }
/** Zahlen in Dateien ohne Exponent-Schreibweise von JavaScript, die ODF-Leser kennen */
export const num = (n: number) => String(Number(n.toFixed(4)))
