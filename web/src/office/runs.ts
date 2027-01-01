// [feature:xlsxkeep]
// Was aus einer Excel-Datei erhalten bleibt, obwohl dmOffice es nicht bearbeitet: Textläufe mit eigener Formatierung (in Zellen und Notizen),
// Stil eines Tabellenbereichs, Teile für Verweise auf andere Dateien. Alles gilt nur, solange der Text beziehungsweise die Formel unverändert ist.

import { readStyle, type Style } from './table.ts' // [feature:tableformat]
import { type BookOwn, readBookOwn } from './sheetOwn.ts'

/** Ein Abschnitt eines Textes mit eigener Formatierung (b fett, i kursiv, u unterstrichen, st durchgestrichen, c Farbe, fs Größe, ff Schrift) */
export interface Run { t: string; b?: true; i?: true; u?: true; st?: true; c?: string; fs?: number; ff?: string }
export const MAX_RUNS = 2000

const FLAGS = ['b', 'i', 'u', 'st'] as const
const isRun = (x: unknown): x is Run => {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o || typeof o.t !== 'string' || o.t.length > 32767) return false
  for (const k of FLAGS) if (k in o && o[k] !== true) return false
  if ('c' in o && !(typeof o.c === 'string' && /^#[0-9a-f]{6}$/i.test(o.c))) return false
  if ('fs' in o && !(typeof o.fs === 'number' && o.fs > 0 && o.fs <= 409)) return false
  if ('ff' in o && !(typeof o.ff === 'string' && o.ff.length > 0 && o.ff.length <= 31)) return false
  return true
}
export const isRuns = (x: unknown): x is Run[] => Array.isArray(x) && x.length > 0 && x.length <= MAX_RUNS && x.every(isRun)
/** Gilt der Text der Läufe noch für diesen Wert? Nur dann gehen sie mit hinaus. */
export const runsFit = (runs: Run[] | undefined, text: unknown): runs is Run[] => typeof text === 'string' && !!runs && isRuns(runs) && runs.map(r => r.t).join('') === text

/** Teil einer Datei, die dmOffice unverändert wieder mitgibt: xl/externalLinks/externalLinkN.xml samt Verweisen (_rels) */
export interface ExtPart { /** Name der Datei, wie ihn Formeln zeigen */ name: string; xml: string; rels?: string }
/** Dazu Standardschrift (bf), Art der Berechnung (cp), Eigenschaften (doc) und nicht lesbare Namen (nm) der Datei: sheetOwn.ts */
export interface Keep extends BookOwn { ext?: ExtPart[] }
// [feature:tableformat]
/** cs eigene Zellvorlagen der Datei: Name → Format; th Farben des Designs (12, RRGGBB), wenn es nicht das übliche ist */
export interface Keep { cs?: Record<string, Style>; th?: string[] }
const readLooks = (x: unknown): Keep => {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o) return {}
  const cs = typeof o.cs === 'object' && o.cs && !Array.isArray(o.cs) ? Object.entries(o.cs).slice(0, 1000).flatMap(([k, v]) => /^[^\r\n]{1,255}$/.test(k) && !k.startsWith('__') ? [[k, readStyle(v) ?? {}] as const] : []) : []
  return { ...(cs.length ? { cs: Object.fromEntries(cs) } : {}), ...(Array.isArray(o.th) && o.th.length === 12 && o.th.every(c => typeof c === 'string' && /^[0-9A-F]{6}$/i.test(c)) ? { th: o.th as string[] } : {}) }
}
export const readKeep = (x: unknown): Keep | undefined => { const k: Keep = { ...readExt(x), ...readLooks(x), ...readBookOwn(x) }; return Object.keys(k).length ? k : undefined }
// [/feature:tableformat]
export const MAX_EXT_BYTES = 4_000_000
// [feature:tableformat]
const readExt = (x: unknown): Keep | undefined => {
// [feature:tableformat:else]
// export const readKeep = (x: unknown): Keep | undefined => { const k: Keep = { ...readExt(x), ...readBookOwn(x) }; return Object.keys(k).length ? k : undefined }
// const readExt = (x: unknown): Keep | undefined => {
// [/feature:tableformat]
  const o = x as { ext?: unknown } | null
  if (typeof o !== 'object' || !o || !Array.isArray(o.ext)) return undefined
  const ext = o.ext.filter((p): p is ExtPart => typeof p?.name === 'string' && typeof p.xml === 'string' && (p.rels === undefined || typeof p.rels === 'string'))
  return ext.length === o.ext.length && ext.length && ext.reduce((n, p) => n + p.xml.length + (p.rels?.length ?? 0), 0) <= MAX_EXT_BYTES ? { ext } : undefined
}

/** Teil einer eigenen Vorlage: t Art (wholeTable, headerRow, firstRowStripe …), s Breite der Streifen, d Format als dxf aus styles.xml (Farben als RGB) */
export interface TableStyleElement { t: string; s?: number; d: string }
/** Stil eines Tabellenbereichs: n Name der Vorlage, rs/cs gestreifte Zeilen/Spalten, fc/lc erste/letzte Spalte hervorgehoben;
 *  x Teile einer eigenen Vorlage aus der Formatliste der Datei, die beim Speichern unverändert wieder mitgehen */
export interface TableStyle { n?: string; rs?: true; cs?: true; fc?: true; lc?: true; x?: TableStyleElement[] }
/** Eingebaute Vorlagen von Excel */
export const BUILTIN_STYLE = /^TableStyle(Light|Medium|Dark)\d{1,2}$/
const MAX_STYLE_PARTS = 40, MAX_DXF = 4000
/** Ein dxf aus der Datei: nur Elemente und Attribute, keine Verarbeitungsanweisungen, Kommentare oder Entitäten */
const DXF_TAGS = new Set(['dxf', 'font', 'b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme', 'numFmt', 'fill', 'patternFill', 'fgColor', 'bgColor', 'gradientFill', 'stop', 'alignment', 'border', 'left', 'right', 'top', 'bottom', 'diagonal', 'vertical', 'horizontal', 'start', 'end', 'protection'])
export const validDxf = (d: unknown): d is string => typeof d === 'string' && d.length <= MAX_DXF && /^<dxf>[\s\S]*<\/dxf>$/.test(d) && !/<[!?]|&(?!(?:amp|lt|gt|quot|apos|#\d{1,6}|#x[0-9A-Fa-f]{1,6});)/.test(d)
  && [...d.matchAll(/<\/?([^\s/>]*)/g)].every(m => DXF_TAGS.has(m[1]))
const readElements = (x: unknown): TableStyleElement[] | undefined => {
  if (!Array.isArray(x) || !x.length || x.length > MAX_STYLE_PARTS) return undefined
  const l = x.filter((e): e is TableStyleElement => typeof e?.t === 'string' && /^[A-Za-z]{1,40}$/.test(e.t) && validDxf(e.d) && (e.s === undefined || (Number.isInteger(e.s) && e.s >= 1 && e.s <= 9)))
  return l.length === x.length ? l.map(e => ({ t: e.t, ...(e.s === undefined ? {} : { s: e.s }), d: e.d })) : undefined
}
export const readTableStyle = (x: unknown): TableStyle | undefined => {
  const o = x as Record<string, unknown> | null
  if (typeof o !== 'object' || !o) return undefined
  const s: TableStyle = {}, own = readElements(o.x)
  if (typeof o.n === 'string' && (BUILTIN_STYLE.test(o.n) || (own && /^[^\r\n]{1,255}$/.test(o.n)))) { s.n = o.n; if (own && !BUILTIN_STYLE.test(o.n)) s.x = own }
  for (const k of ['rs', 'cs', 'fc', 'lc'] as const) if (o[k] === true) s[k] = true
  return s
}
// [/feature:xlsxkeep]
