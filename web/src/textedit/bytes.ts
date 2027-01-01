// Bytes einer Textdatei lesen und unverändert zurückschreiben: Kodierung und Zeilenenden erkennen, Binärdateien abweisen, Einrückung erraten.
// Ohne Browser und ohne CodeMirror, damit sich alles prüfen lässt (web/tests/textedit.test.ts).
//
// Zeilenenden: Im Editor trennt immer \n. Hat die Datei genau eine Art Zeilenende, steht im Text nur \n, und die Art wird beim Speichern
// wieder eingesetzt. Bei gemischten Zeilenenden bleiben die \r als Zeichen im Text stehen (sichtbar als Sonderzeichen): So schreibt das
// Speichern jede Zeile mit ihrem eigenen Ende zurück, auch nach Rückgängig, und nichts wird still vereinheitlicht.

export type Charset = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' | 'iso-8859-1'
/** bom: Die Datei beginnt mit der Kennung der Kodierung (bei den 8-Bit-Kodierungen nie) */
export interface Encoding { charset: Charset; bom: boolean }
export type Eol = 'crlf' | 'lf' | 'cr'
export const EOL: Record<Eol, string> = { crlf: '\r\n', lf: '\n', cr: '\r' }

/** Was der Editor zum Bearbeiten annimmt; darüber nur lesen */
export const MAX_EDIT = 20 * 1024 * 1024
/** Größte Datei, die überhaupt geladen wird */
export const MAX_VIEW = 64 * 1024 * 1024
/** Ab hier ohne Hervorhebung der Sprache */
export const MAX_HIGHLIGHT = 2 * 1024 * 1024
/** Längste Zeile mit Hervorhebung und Zeilenumbruch */
export const MAX_LINE = 20_000

/** Die fünf in Windows-1252 nicht belegten Bytes stehen für das Steuerzeichen gleicher Nummer, so geht jedes Byte hin und zurück */
const CP1252 = [0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F,
  0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178]
const CP1252_BACK = new Map(CP1252.map((c, i) => [c, 0x80 + i]))

const chunked = (codes: Uint8Array | Uint16Array): string => {
  let s = ''
  for (let i = 0; i < codes.length; i += 0x8000) s += String.fromCharCode.apply(null, codes.subarray(i, i + 0x8000) as unknown as number[])
  return s
}

/** Gültiges UTF-8? Ohne überlange Formen und ohne Ersatzzeichenhälften, also genau das, was wieder dieselben Bytes ergibt */
export function isUtf8(d: Uint8Array): boolean {
  try { new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(d); return true } catch { return false }
}

/** UTF-16 ohne Kennung: Bei lateinischem Text ist fast jedes zweite Byte null, und zwar immer an derselben Stelle */
function looksUtf16(d: Uint8Array): Charset | null {
  const n = Math.min(d.length & ~1, 1 << 16)
  if (n < 4 || d.length % 2) return null
  let even = 0, odd = 0
  for (let i = 0; i < n; i += 2) { if (d[i] === 0) even++; if (d[i + 1] === 0) odd++ }
  const half = n / 2
  if (odd > half * 0.4 && even < half * 0.02) return 'utf-16le'
  if (even > half * 0.4 && odd < half * 0.02) return 'utf-16be'
  return null
}

/** Was in einer Datei mit einzelnen ungültigen Stellen für UTF-8 spricht */
export interface Utf8Look {
  /** Zeichen aus mehreren Bytes, die in Windows-1252 kaum so nebeneinander stehen */
  good: number
  /** Davon solche, die dort praktisch nie vorkommen (so sehen dort die Umlaute, Striche und Anführungszeichen einer UTF-8-Datei aus) */
  sure: number
  /** Stellen, an denen die Bytes kein UTF-8 sind */
  bad: number
  /** Die erste davon */
  at: number
}
/** Bytes auf UTF-8 durchsehen, auch wenn nicht alles gültig ist */
export function lookUtf8(d: Uint8Array): Utf8Look {
  const r: Utf8Look = { good: 0, sure: 0, bad: 0, at: -1 }, cont = (i: number) => i < d.length && (d[i] & 0xC0) === 0x80
  /** Ende des letzten gültigen Zeichens aus mehreren Bytes; loose: Es stand allein und zählt nur, wenn gleich das nächste folgt */
  let end = -1, loose = false
  for (let i = 0; i < d.length;) {
    const b = d[i]
    if (b < 0x80) { i++; continue }
    // Länge nach dem ersten Byte; das zweite schließt überlange Formen, Ersatzzeichenhälften und zu große Nummern aus
    const n = b >= 0xC2 && b <= 0xDF ? 2 : b >= 0xE0 && b <= 0xEF ? 3 : b >= 0xF0 && b <= 0xF4 ? 4 : 0, c = d[i + 1]
    let k = n && cont(i + 1) && !(b === 0xE0 && c < 0xA0 || b === 0xED && c > 0x9F || b === 0xF0 && c < 0x90 || b === 0xF4 && c > 0x8F) ? 2 : 1
    while (k > 1 && k < n && cont(i + k)) k++
    if (n === 0 || k < n) { if (!r.bad++) r.at = i; i += k; continue }
    // Zwei Bytes mit anderem Anfang als C2 und C3 (Ø½, Å², ß“) gibt es auch in Windows-1252; zu UTF-8 gehören sie, wo mehrere aufeinander folgen (Kyrillisch, Griechisch …)
    const weak = n === 2 && b > 0xC3
    if (!weak || end === i) { r.good++; if (loose && end === i) r.good++; loose = false } else loose = true
    // Â und Ã vor einem Zeichen wie ¼ oder ¶; vor «, », dem festen Leerzeichen und typografischen Zeichen (unter A0) stehen sie am Ende eines
    // Worts in Großbuchstaben auch in Windows-1252. Dazu â€ und â‚ (Striche, Anführungszeichen, Eurozeichen) und ðŸ (Emoji)
    if ((b === 0xC2 || b === 0xC3) && c > 0xA0 && c !== 0xAB && c !== 0xBB || b === 0xE2 && (c === 0x80 || c === 0x82) || b === 0xF0 && c === 0x9F) r.sure++
    end = i += n
  }
  return r
}
/** UTF-8 mit einzelnen beschädigten Stellen? Dann ist es kein Windows-1252: So gelesen stünde statt jedes Umlauts zwei falsche Zeichen da,
 * und „Speichern als UTF-8“ schriebe sie fest. In echtem Windows-1252 sind die meisten Sonderzeichen für sich allein schon ungültiges UTF-8,
 * zufällig gültige Folgen bleiben die Ausnahme */
export const isDamagedUtf8 = (x: Utf8Look) => x.bad > 0 && (x.good > x.bad || 3 * x.sure >= x.bad)

/** Ist das UTF-8 mit Umlauten und Ähnlichem, aber hier als 8-Bit-Kodierung gelesen? Dann stehen zwei falsche Zeichen statt eines da, und in
 * UTF-8 gespeichert würden sie so festgeschrieben */
export const twiceEncoded = (d: Uint8Array, found: Sniff, as: Encoding) => (as.charset === 'windows-1252' || as.charset === 'iso-8859-1') && !found.binary && found.encoding.charset === 'utf-8' && d.some(b => b > 127)

/** damaged: UTF-8 mit beschädigten Stellen; wird nur zum Lesen geöffnet */
export type Sniff = { binary: true } | { binary: false; encoding: Encoding; damaged?: Utf8Look }

/** Kodierung aus den Bytes: erst die Kennung am Anfang, dann UTF-16 ohne Kennung, dann UTF-8 (auch mit beschädigten Stellen), sonst Windows-1252. Nullbytes außerhalb von UTF-16: keine Textdatei */
export function sniff(d: Uint8Array): Sniff {
  if (d.length >= 4 && (d[0] === 0xFF && d[1] === 0xFE && d[2] === 0 && d[3] === 0 || d[0] === 0 && d[1] === 0 && d[2] === 0xFE && d[3] === 0xFF)) return { binary: true } // UTF-32
  if (d.length >= 2 && d[0] === 0xFF && d[1] === 0xFE) return { binary: false, encoding: { charset: 'utf-16le', bom: true } }
  if (d.length >= 2 && d[0] === 0xFE && d[1] === 0xFF) return { binary: false, encoding: { charset: 'utf-16be', bom: true } }
  const bom8 = d.length >= 3 && d[0] === 0xEF && d[1] === 0xBB && d[2] === 0xBF
  if (d.includes(0)) {
    const wide = bom8 ? null : looksUtf16(d)
    return wide ? { binary: false, encoding: { charset: wide, bom: false } } : { binary: true }
  }
  // Kaum lesbare Zeichen: eher ein Programm oder ein Bild als ein Text
  const n = Math.min(d.length, 1 << 16)
  let odd = 0
  for (let i = 0; i < n; i++) { const b = d[i]; if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27) odd++ }
  if (odd > n * 0.1) return { binary: true }
  if (isUtf8(d)) return { binary: false, encoding: { charset: 'utf-8', bom: bom8 } }
  const look = lookUtf8(d)
  if (bom8 || isDamagedUtf8(look)) return { binary: false, encoding: { charset: 'utf-8', bom: bom8 }, damaged: look }
  return { binary: false, encoding: { charset: 'windows-1252', bom: false } }
}

const BOM: Record<Charset, number[]> = { 'utf-8': [0xEF, 0xBB, 0xBF], 'utf-16le': [0xFF, 0xFE], 'utf-16be': [0xFE, 0xFF], 'windows-1252': [], 'iso-8859-1': [] }
const hasBom = (d: Uint8Array, c: Charset) => BOM[c].length > 0 && d.length >= BOM[c].length && BOM[c].every((b, i) => d[i] === b)

/** Text aus den Bytes in dieser Kodierung. Unpassende Bytes ergeben bei UTF-8 das Ersatzzeichen; ob alles zurückgeht, sagt roundTrips */
export function decode(d: Uint8Array, e: Encoding): string {
  const body = e.bom && hasBom(d, e.charset) ? d.subarray(BOM[e.charset].length) : d
  switch (e.charset) {
    case 'utf-8': return new TextDecoder('utf-8', { ignoreBOM: true }).decode(body)
    case 'utf-16le': case 'utf-16be': {
      const n = body.length >> 1, codes = new Uint16Array(n), big = e.charset === 'utf-16be'
      for (let i = 0; i < n; i++) codes[i] = big ? body[2 * i] << 8 | body[2 * i + 1] : body[2 * i] | body[2 * i + 1] << 8
      return chunked(codes)
    }
    case 'iso-8859-1': return chunked(body)
    case 'windows-1252': {
      const codes = new Uint16Array(body.length)
      for (let i = 0; i < body.length; i++) { const b = body[i]; codes[i] = b >= 0x80 && b < 0xA0 ? CP1252[b - 0x80] : b }
      return chunked(codes)
    }
  }
}

/** Zeichen, das die Kodierung nicht aufnimmt: Stelle im Text und das Zeichen selbst */
export interface Unfit { at: number; char: string }
export type Encoded = { ok: true; data: Uint8Array } | { ok: false; bad: Unfit }

const loneSurrogate = (s: string): number => {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xD800 && c <= 0xDBFF) { const n = s.charCodeAt(i + 1); if (n >= 0xDC00 && n <= 0xDFFF) { i++; continue } return i }
    if (c >= 0xDC00 && c <= 0xDFFF) return i
  }
  return -1
}
const wellFormed = (s: string) => typeof (s as { isWellFormed?: () => boolean }).isWellFormed === 'function' ? (s as unknown as { isWellFormed(): boolean }).isWellFormed() : loneSurrogate(s) < 0
const charAt = (s: string, i: number) => String.fromCodePoint(s.codePointAt(i)!)

/** Bytes des Textes in dieser Kodierung. Nichts wird ersetzt: Passt ein Zeichen nicht, gibt es keine Bytes, sondern die Stelle */
export function encode(text: string, e: Encoding): Encoded {
  const bom = e.bom ? BOM[e.charset] : []
  switch (e.charset) {
    case 'utf-8': {
      if (!wellFormed(text)) { const at = loneSurrogate(text); return { ok: false, bad: { at, char: text[at] } } }
      const body = new TextEncoder().encode(text)
      if (!bom.length) return { ok: true, data: body }
      const out = new Uint8Array(bom.length + body.length); out.set(bom); out.set(body, bom.length)
      return { ok: true, data: out }
    }
    case 'utf-16le': case 'utf-16be': {
      const out = new Uint8Array(bom.length + text.length * 2), big = e.charset === 'utf-16be'
      out.set(bom)
      for (let i = 0, p = bom.length; i < text.length; i++, p += 2) { const c = text.charCodeAt(i); if (big) { out[p] = c >> 8; out[p + 1] = c & 255 } else { out[p] = c & 255; out[p + 1] = c >> 8 } }
      return { ok: true, data: out }
    }
    case 'iso-8859-1': {
      const out = new Uint8Array(text.length)
      for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c > 255) return { ok: false, bad: { at: i, char: charAt(text, i) } }; out[i] = c }
      return { ok: true, data: out }
    }
    case 'windows-1252': {
      const out = new Uint8Array(text.length)
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i)
        if (c < 0x80 || c >= 0xA0 && c <= 0xFF) { out[i] = c; continue }
        const b = CP1252_BACK.get(c)
        if (b === undefined) return { ok: false, bad: { at: i, char: charAt(text, i) } }
        out[i] = b
      }
      return { ok: true, data: out }
    }
  }
}

export interface EolCount { crlf: number; lf: number; cr: number }
/** Zeilenenden zählen: \r\n ist eins, ein einzelnes \r oder \n je eins */
export function countEol(text: string): EolCount {
  let crlf = 0, lf = 0, cr = 0
  for (let i = text.indexOf('\r'); i >= 0; i = text.indexOf('\r', i + 1)) { if (text.charCodeAt(i + 1) === 10) crlf++; else cr++ }
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lf++
  return { crlf, lf: lf - crlf, cr }
}
/** Die eine Art Zeilenende der Datei; 'mixed' bei mehreren, null ohne Zeilenende */
export const eolOf = (c: EolCount): Eol | 'mixed' | null => {
  const kinds = (['crlf', 'lf', 'cr'] as const).filter(k => c[k] > 0)
  return kinds.length === 0 ? null : kinds.length === 1 ? kinds[0] : 'mixed'
}
/** Zeilenende für eine Datei ohne Zeilenende: wie auf dem Gerät üblich */
export const platformEol = (): Eol => typeof navigator !== 'undefined' && /win/i.test(navigator.platform || navigator.userAgent || '') ? 'crlf' : 'lf'

/** Jede Art Zeilenende wird zu \n (für Eingefügtes und beim Vereinheitlichen) */
export const toLf = (text: string) => text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text

export interface Opened {
  encoding: Encoding
  /** Text für den Editor: Zeilen durch \n getrennt; bei gemischten Zeilenenden stehen die \r noch darin */
  text: string
  /** Zeilenende beim Speichern, solange im Text kein \r steht. Bei gemischten Zeilenenden 'lf': Dort ist jedes \n des Textes ein
   * einzelnes LF der Datei, und das bleibt es auch, wenn das letzte \r aus dem Text verschwindet */
  eol: Eol
  mixed: boolean
  counts: EolCount
  /** false: Aus dem Text entstehen nicht wieder dieselben Bytes, die Datei wird nur zum Lesen geöffnet */
  lossless: boolean
  /** Warum nicht: Kennung für die Meldung */
  why?: 'odd' | 'invalid'
}

/** Text, wie er in der Datei steht: mit den Zeilenenden der Datei. Stehen \r im Text (gemischt), bleibt er, wie er ist */
export const fileText = (text: string, eol: Eol) => eol === 'lf' || text.includes('\r') ? text : text.replace(/\n/g, EOL[eol])

/** Stelle im Text des Editors zu einer Stelle in fileText: Bei CRLF ist jedes Zeilenende in der Datei ein Zeichen länger */
export function textPos(text: string, eol: Eol, at: number): number {
  if (eol !== 'crlf' || text.includes('\r')) return at
  let n = 0
  for (let i = text.indexOf('\n'); i >= 0 && i + n < at; i = text.indexOf('\n', i + 1)) n++
  return at - n
}

/** Bytes zum Speichern */
export const toBytes = (text: string, e: Encoding, eol: Eol): Encoded => encode(fileText(text, eol), e)

const same = (a: Uint8Array, b: Uint8Array) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true }
export { same as sameBytes }

/** Bytes in dieser Kodierung als Text öffnen und prüfen, ob daraus wieder dieselben Bytes werden */
export function openAs(d: Uint8Array, as: Encoding, fallbackEol: Eol = 'lf'): Opened {
  // Ob die Kennung am Anfang steht, sagt die Datei, nicht der Wunsch: „Neu lesen als UTF-16 LE“ öffnet auch eine Datei ohne Kennung
  const encoding: Encoding = { charset: as.charset, bom: hasBom(d, as.charset) }
  const raw = decode(d, encoding), counts = countEol(raw), kind = eolOf(counts), mixed = kind === 'mixed'
  const eol = kind === null ? fallbackEol : kind === 'mixed' ? 'lf' : kind
  const text = mixed ? raw : toLf(raw)
  const back = toBytes(text, encoding, eol)
  const lossless = back.ok && same(back.data, d)
  const wide = encoding.charset === 'utf-16le' || encoding.charset === 'utf-16be'
  return { encoding, text, eol, mixed, counts, lossless, why: lossless ? undefined : wide && d.length % 2 ? 'odd' : 'invalid' }
}

/** Datei öffnen: null, wenn sie kein Text ist */
export function open(d: Uint8Array, fallbackEol: Eol = 'lf'): Opened | null {
  const s = sniff(d)
  return s.binary ? null : openAs(d, s.encoding, fallbackEol)
}

export interface Indent { tabs: boolean; width: number }
/** Einrückung aus dem Anfang der Datei: Tabs oder Leerzeichen und die Schrittweite; null, wenn nichts eingerückt ist */
export function guessIndent(text: string, maxLines = 2000): Indent | null {
  let tabs = 0, spaces = 0, prev = 0, at = 0
  const steps = new Map<number, number>()
  for (let n = 0; n < maxLines && at < text.length; n++) {
    let end = text.indexOf('\n', at); if (end < 0) end = text.length
    let i = at
    while (i < end && text.charCodeAt(i) === 32) i++
    const lead = i - at, c = text.charCodeAt(i)
    if (i < end && c !== 13) { // leere Zeilen zählen nicht
      if (text.charCodeAt(at) === 9) { tabs++; prev = 0 }
      else {
        if (lead > 0 && c !== 42) spaces++ // „ * “ in Blockkommentaren ist keine Einrückung
        const step = Math.abs(lead - prev)
        if (step > 1 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1)
        prev = lead
      }
    }
    at = end + 1
  }
  if (tabs === 0 && spaces === 0) return null
  if (tabs > spaces) return { tabs: true, width: 4 }
  let width = 4, best = 0
  for (const [step, count] of steps) if (count > best || count === best && step < width) { best = count; width = step }
  return { tabs: false, width }
}

/** Name der Kodierung, wie ihn die Statuszeile zeigt */
export const encodingName = (e: Encoding): string => ({
  'utf-8': e.bom ? 'UTF-8 mit BOM' : 'UTF-8', 'utf-16le': e.bom ? 'UTF-16 LE' : 'UTF-16 LE ohne BOM', 'utf-16be': e.bom ? 'UTF-16 BE' : 'UTF-16 BE ohne BOM',
  'windows-1252': 'Windows-1252', 'iso-8859-1': 'ISO-8859-1 (Latin-1)',
})[e.charset]
/** Kodierungen zur Auswahl */
export const ENCODINGS: Encoding[] = [
  { charset: 'utf-8', bom: false }, { charset: 'utf-8', bom: true }, { charset: 'utf-16le', bom: true }, { charset: 'utf-16be', bom: true },
  { charset: 'windows-1252', bom: false }, { charset: 'iso-8859-1', bom: false },
]
export const sameEncoding = (a: Encoding, b: Encoding) => a.charset === b.charset && a.bom === b.bom
export const eolName = (e: Eol): string => ({ crlf: 'Windows (CRLF)', lf: 'Unix (LF)', cr: 'Mac alt (CR)' })[e]

/** Ungespeicherter Stand, der mit dem Tab in ein anderes Fenster umzieht; etag: der Stand der Datei, auf dem er beruht */
export interface Draft { text: string; encoding: Encoding; eol: Eol; etag: string }
