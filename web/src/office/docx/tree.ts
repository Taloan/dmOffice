// Word-XML als Baum, dazu Maße und Bilddateien. Namen stehen ohne Vorsatz (w:p → p), Text nur dort, wo Word welchen ablegt.
import { attr, scan, xmlText } from '../xlsx/xml.ts'
import { DocxError } from './notes.ts'

export interface El { n: string; a: string; k: El[]; t: string }
// [feature:doctrack]
const TEXT = new Set(['t', 'instrText', 'delText'])
// [feature:doctrack:else]
// const TEXT = new Set(['t', 'instrText'])
// [/feature:doctrack]

/** left: wie viele Elemente noch erlaubt sind, zählt über alle Teile der Datei; deep: Es gab Inhalt jenseits der erlaubten Tiefe, er fehlt im Baum */
export function tree(d: Uint8Array, left: { n: number; deep?: boolean }, depth: number): El {
  const root: El = { n: '', a: '', k: [], t: '' }, open = [root]
  /** Tiefe im ausgelassenen Teil */
  let skip = 0
  scan(xmlText(d), {
    open(n, a) {
      if (--left.n < 0) throw new DocxError('tooBig')
      // Objekte lassen sich fast beliebig tief ineinander stecken: Die Datei ist dann nicht beschädigt. Was zu tief liegt, bleibt aus dem Baum, und der Leser sperrt.
      if (open.length > depth) throw new DocxError('broken')
      const e: El = { n, a, k: [], t: '' }
      open[open.length - 1].k.push(e); open.push(e)
    },
    close() { if (skip) skip--; else open.pop() },
    text(s) { const e = open[open.length - 1]; if (!skip && TEXT.has(e.n)) e.t += s },
  })
  return root.k[0] ?? root
}
export const kid = (e: El | undefined, n: string): El | undefined => e?.k.find(x => x.n === n)
export const kids = (e: El | undefined, n: string): El[] => e?.k.filter(x => x.n === n) ?? []
export const path = (e: El | undefined, ...names: string[]): El | undefined => names.reduce(kid, e)
export const val = (e: El | undefined): string | undefined => e && attr(e.a, 'w:val')
/** Schalter wie <w:b/>: fehlt → undefined, ohne Angabe an */
export const on = (e: El | undefined): boolean | undefined => e && !/^(0|false|off|none)$/.test(val(e) ?? '1')
export const num = (s: string | undefined): number | undefined => { const n = s === undefined ? NaN : parseFloat(s); return Number.isFinite(n) ? n : undefined }
/** Alle Nachfahren mit diesem Namen; in einem Treffer und in skip wird nicht weitergesucht. Von AlternateContent zählt nur die erste Fassung. */
export function find(e: El, n: string, skip = '', out: El[] = []): El[] {
  for (const x of e.n === 'AlternateContent' ? e.k.slice(0, 1) : e.k) if (x.n === n) out.push(x); else if (x.n !== skip) find(x, n, skip, out)
  return out
}

/** Blatt wie im Editor (PAGE in doc/plugins.ts): Pixel bei 96 dpi */
export const PAGE = { w: 794, h: 1123, m: 94 }
export const ROOM = PAGE.w - 2 * PAGE.m
/** Ein Pixel sind 15 Twips (Word) und 9525 EMU (Bilder) */
export const TWIP = 15, EMU = 9525
export const INDENT = 36 * TWIP, LIST = 26 * TWIP, CELL_PAD = 16

export { type Picture, picture } from '../images.ts'
