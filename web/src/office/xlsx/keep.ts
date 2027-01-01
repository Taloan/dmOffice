// [feature:xlsxkeep]
// Erhalten, was dmOffice nicht bearbeitet, aber beim Speichern im Originalformat wieder mitgibt:
// Textläufe mit eigener Formatierung (Zellen, Notizen) und Verweise auf andere Dateien (externalLinks der Mappe).
import { FUNCTIONS, rewrite } from '../formula.ts'
import { UNSUPPORTED } from '../functionNames.ts'
import { type ExtPart, type Keep, MAX_EXT_BYTES, type Run } from '../runs.ts'
import { type ColorRef, readColor } from './format.ts'
import type { Rel } from './rels.ts'
import { attr, esc, escAttr, flag, scan, unescapeX, xmlText } from './xml.ts'
import type { Zip } from './zip.ts'

// ---------------- Textläufe ----------------

/** Läufe eines Textes: refs die Farben der Läufe, solange das Farbschema der Datei noch nicht gelesen ist; lossy: etwas ging nicht mit (Schriftschnitt hoch/tief, doppelt unterstrichen …) */
export interface Rich { runs: Run[]; refs: (ColorRef | undefined)[]; lossy: boolean }
/** Angaben in rPr, die für Läufe ohne Folgen sind */
const IGNORED = new Set(['charset', 'family', 'scheme'])
const colorOf = (a: string): ColorRef => { const n = (k: string) => { const v = attr(a, k); return v === undefined ? undefined : Number(v) }; return { rgb: attr(a, 'rgb'), theme: n('theme'), indexed: n('indexed'), tint: n('tint'), auto: flag(a, 'auto') } }

/** Liest den Text eines Elements (si, is, text): Läufe samt Formatierung, ohne Lautschrift (rPh). done bekommt den Text und, wenn Läufe eigene Formatierung haben, diese. */
export function runReader(done: (s: string, rich: Rich | null) => void, box: string) {
  let s = '', inT = false, skip = 0, inPr = false, lossy = false, fancy = false, runs: Run[] = [], refs: (ColorRef | undefined)[] = [], cur: Run | null = null
  const prop = (n: string, a: string) => {
    const r = cur!
    if (n === 'b') { if (flag(a, 'val', true)) r.b = true } else if (n === 'i') { if (flag(a, 'val', true)) r.i = true } else if (n === 'strike') { if (flag(a, 'val', true)) r.st = true }
    else if (n === 'u') { const v = attr(a, 'val') ?? 'single'; if (v === 'single') r.u = true
      else if (v !== 'none') lossy = true }
    else if (n === 'sz') { const v = Number(attr(a, 'val')); if (v > 0 && v <= 409) r.fs = v; else lossy = true }
    else if (n === 'color') refs[refs.length - 1] = colorOf(a)
    else if (n === 'rFont') { const v = attr(a, 'val'); if (v && v.length <= 31) r.ff = v; else lossy = true }
    else if (n === 'vertAlign') { if ((attr(a, 'val') ?? 'baseline') !== 'baseline') lossy = true }
    else if (n === 'outline' || n === 'shadow' || n === 'condense' || n === 'extend') { if (flag(a, 'val', true)) lossy = true }
    else if (!IGNORED.has(n)) lossy = true
    fancy = true
  }
  return {
    open(n: string, a: string) {
      if (n === box) { s = ''; runs = []; refs = []; cur = null; inPr = false; lossy = false; fancy = false }
      else if (n === 'rPh') skip++
      else if (skip) return
      else if (n === 'r') { cur = { t: '' }; runs.push(cur); refs.push(undefined) }
      else if (n === 'rPr') { inPr = true; fancy = true }
      else if (inPr && cur) prop(n, a)
      else if (n === 't') inT = true
    },
    text(x: string) { if (inT && !skip) { s += x; if (cur) cur.t += x } },
    close(n: string) {
      if (n === 't') inT = false
      else if (n === 'rPh') skip--
      else if (n === 'rPr') inPr = false
      else if (n === 'r') cur = null
      else if (n === box) {
        const text = unescapeX(s)
        for (const r of runs) r.t = unescapeX(r.t)
        if (runs.length && runs.map(r => r.t).join('') !== text) lossy = true
        done(text, fancy && runs.length ? { runs, refs, lossy } : null)
      }
    },
  }
}
/** Farben der Läufe eintragen, sobald das Farbschema bekannt ist */
export function settleRuns(x: Rich, theme: string[]) {
  x.runs.forEach((r, i) => { const c = x.refs[i] && readColor(x.refs[i]!, theme); if (c) r.c = c })
  x.refs = []
}
/** Läufe, die jeder mitgeben kann: höchstens so viele Zeichen in allen Läufen zusammen (Obergrenze von Excel) */
export const usable = (x: Rich | null | undefined): x is Rich => !!x && !x.lossy && x.runs.length > 0 && x.runs.length <= 2000 && x.runs.every(r => r.t.length <= 32767)

/** <r>-Elemente für <si>, <is> und <text> */
export const runsXml = (runs: Run[]): string => runs.map(r => {
  const pr = `${r.b ? '<b/>' : ''}${r.i ? '<i/>' : ''}${r.st ? '<strike/>' : ''}${r.u ? '<u/>' : ''}${r.fs ? `<sz val="${r.fs}"/>` : ''}${r.c ? `<color rgb="FF${r.c.slice(1).toUpperCase()}"/>` : ''}${r.ff ? `<rFont val="${escAttr(r.ff)}"/>` : ''}`
  return `<r>${pr ? `<rPr>${pr}</rPr>` : ''}<t xml:space="preserve">${esc(r.t)}</t></r>`
}).join('')

// ---------------- Verweise auf andere Dateien ----------------

/** Name der Datei, wie ihn Formeln zeigen (Schreibweise wie in names.ts) */
const fileName = (href: string): string => { let name = href.replace(/[?#].*$/, '').replace(/^.*[\\/]/, ''); try { name = decodeURIComponent(name) } catch { /* bleibt */ } return name }

/** Die externalLinks der Mappe in der Reihenfolge von <externalReferences>; undefined, wenn sich nicht alle unverändert mitgeben lassen (dann zählen die Nummern in den Formeln nicht mehr) */
export async function readExtParts(ids: string[], bookRels: Map<string, Rel>, zip: Zip): Promise<Keep | undefined> {
  const ext: ExtPart[] = []
  let bytes = 0
  for (const id of ids) {
    const rel = bookRels.get(id)
    if (!rel || rel.external || rel.type !== 'externalLink' || !/^[\w./-]+\.xml$/i.test(rel.target)) return undefined
    const d = await zip.read(rel.target)
    if (!d) return undefined
    const xml = xmlText(d), cut = rel.target.lastIndexOf('/'), rp = `${rel.target.slice(0, cut + 1)}_rels/${rel.target.slice(cut + 1)}.rels`, rd = await zip.read(rp), rels = rd ? xmlText(rd) : undefined
    let name = '', plain = true
    if (rels) scan(rels, { open(n, a) { if (n !== 'Relationship') return; if (attr(a, 'TargetMode') !== 'External') plain = false; else if (!name) name = fileName(attr(a, 'Target') ?? '') } })
    // Ein Verweis auf ein Teil der Datei selbst (eingebettetes Objekt) lässt sich so nicht mitgeben
    if (!plain || (!rels && /\br:id\s*=/.test(xml))) return undefined
    bytes += xml.length + (rels?.length ?? 0)
    if (bytes > MAX_EXT_BYTES) return undefined
    ext.push({ name, xml, ...(rels ? { rels } : {}) })
  }
  return ext.length ? { ext } : undefined
}

const known = new Set([...FUNCTIONS('en'), ...Object.keys(UNSUPPORTED), 'TRUE', 'FALSE', 'SINGLE', 'ANCHORARRAY'])
const simple = /^[\p{L}_][\p{L}\p{N}_.]*$/u
/**
 * Formel in der Schreibweise der Tabelle („'[Preise.xlsx]Blatt1'!A1“) zurück in die Schreibweise der Datei („[1]Blatt1!A1“).
 * null: eine Datei kommt zweimal vor oder gar nicht, oder die Formel nutzt Funktionen, die Excel nicht kennt.
 */
export function toFile(src: string, names: string[]): string | null {
  let ok = true
  const array = src[0] === '{' && src.endsWith('}'), body = array ? src.slice(1, -1) : src
  try {
    const out = rewrite(body, 'en', (k, s) => {
      if (k === 'fn') { if (!/^_XLPM\./i.test(s) && !known.has(s.replace(/^_XLFN\.(?:_XLWS\.)?/i, ''))) ok = false; return undefined }
      if (k !== 'ext') return undefined
      const m = /^'\[(.*?)\](.*)'!(.*)$/s.exec(s)
      if (m) {
        const name = m[1].replace(/''/g, "'"), i = names.indexOf(name)
        if (!name || i < 0 || names.indexOf(name, i + 1) >= 0) { ok = false; return undefined }
        return m[2] === '' ? `[${i + 1}]!${m[3]}` : simple.test(m[2]) ? `[${i + 1}]${m[2]}!${m[3]}` : `'[${i + 1}]${m[2]}'!${m[3]}`
      }
      const r = /^'?\[(\d+)\]/.exec(s)
      if (!r || Number(r[1]) < 1 || Number(r[1]) > names.length) ok = false
      return undefined
    })
    return ok ? (array ? `{${out}}` : out) : null
  } catch { return null }
}
// [/feature:xlsxkeep]
