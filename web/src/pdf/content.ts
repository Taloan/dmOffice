// [feature:pdfprotect]
// PDF-Editor: Inhaltsströme lesen. Zerleger für die Zeichenbefehle, Schriften (Breite, Höhe und Unicode je Zeichencode) und der Zeichenzustand,
// aus dem sich die Lage jedes Zeichens auf der Seite ergibt. Ohne Browser. Schwärzen: redact.ts.
// Eigener Zerleger statt PDFObjectParser: der liest „0 1 0 RG“ als Verweis „1 0 R“ und kennt keine Bilder im Strom (BI).
import { decodePDFRawStream, PDFArray, PDFBool, PDFContext, PDFDict, type PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNull, PDFNumber, type PDFObject, type PDFPage, PDFRawStream, PDFStream, PDFString, StandardFontEmbedder } from 'pdf-lib'
import type { Rect } from './model.ts'

export type Obj = PDFObject
export class ContentError extends Error { constructor(msg: string) { super(msg); this.name = 'ContentError' } }
export interface Op {
  op: string; args: Obj[]; start: number; end: number
  /** Bild im Strom (BI … ID … EI) */
  inline?: { dict: PDFDict; data: Uint8Array }
  /** Kommentar zwischen den Angaben oder überzählige Angaben davor: der Befehl darf dann nicht wörtlich übernommen werden, wenn nichts zurückbleiben soll */
  comment?: boolean
}

// ---------------------------------------------------------------- Objekte
export const N = (s: string) => PDFName.of(s)
/** Eintrag eines Wörterbuchs, Verweise aufgelöst; null zählt als fehlend. Wirft anders als lookupMaybe nie. */
export function get(d: PDFDict | undefined, key: string): PDFObject | undefined {
  const v = d?.context.lookup(d.get(N(key)))
  return v === PDFNull ? undefined : v
}
export const dictOf = (o: PDFObject | undefined): PDFDict | undefined => o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined
export const getDict = (d: PDFDict | undefined, key: string) => dictOf(get(d, key))
export function getNum(d: PDFDict | undefined, key: string): number | undefined { const v = get(d, key); return v instanceof PDFNumber ? v.asNumber() : undefined }
export function getName(d: PDFDict | undefined, key: string): string | undefined { const v = get(d, key); return v instanceof PDFName ? v.decodeText() : undefined }
export function items(o: PDFObject | undefined): PDFObject[] {
  if (!(o instanceof PDFArray)) return []
  return Array.from({ length: o.size() }, (_, i) => o.lookup(i) ?? PDFNull)
}
export function numbers(o: PDFObject | undefined): number[] | undefined {
  if (!(o instanceof PDFArray)) return undefined
  const l = items(o)
  return l.every(x => x instanceof PDFNumber) ? l.map(x => (x as PDFNumber).asNumber()) : undefined
}
export const isText = (o: unknown): o is PDFHexString | PDFString => o instanceof PDFHexString || o instanceof PDFString

// ---------------------------------------------------------------- Ströme entpacken
const LONG: Record<string, string> = { Fl: 'FlateDecode', LZW: 'LZWDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', RL: 'RunLengthDecode', DCT: 'DCTDecode', CCF: 'CCITTFaxDecode' }
const PLAIN = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode'])
const MAX_BYTES = 512 * 1024 * 1024
export interface Decoded { bytes: Uint8Array; /** Bildverfahren, das übrig bleibt (DCTDecode, JPXDecode …), samt seinen Angaben */ rest?: string; parms?: PDFDict }

/** Entpackt bis zum ersten Bildverfahren. pdf-lib wendet /Predictor nicht an, das geschieht hier. */
export function decode(dict: PDFDict, raw: Uint8Array): Decoded {
  const list = (o: PDFObject | undefined) => o === undefined ? [] : o instanceof PDFArray ? items(o) : [o]
  const filters = list(get(dict, 'Filter') ?? get(dict, 'F')), parms = list(get(dict, 'DecodeParms') ?? get(dict, 'DP'))
  let bytes = raw
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i]
    if (!(f instanceof PDFName)) throw new ContentError('filter')
    const name = LONG[f.decodeText()] ?? f.decodeText(), p = dictOf(parms[i])
    if (name === 'Crypt' || !bytes.length) continue
    if (!PLAIN.has(name)) {
      if (i < filters.length - 1) throw new ContentError('filter')
      return { bytes, rest: name, parms: p }
    }
    const d = PDFDict.withContext(dict.context)
    d.set(N('Filter'), N(name))
    if (p) d.set(N('DecodeParms'), p)
    // Stückweise lesen, damit eine Datei, die sich endlos aufbläht, abbricht statt den Speicher zu füllen
    const s = decodePDFRawStream(PDFRawStream.of(d, bytes)) as unknown as { getBytes(n: number): Uint8Array; decode(): Uint8Array }
    for (let total = 0, n = 1; n > 0; total += n) { n = s.getBytes(1 << 20).length; if (total + n > MAX_BYTES) throw new ContentError('size') }
    bytes = unpredict(s.decode(), p)
  }
  return { bytes }
}
function unpredict(data: Uint8Array, p: PDFDict | undefined): Uint8Array {
  const kind = getNum(p, 'Predictor') ?? 1
  if (kind <= 1) return data
  const colors = getNum(p, 'Colors') ?? 1, bpc = getNum(p, 'BitsPerComponent') ?? 8, cols = getNum(p, 'Columns') ?? 1
  const bpp = Math.max(1, (colors * bpc + 7) >> 3), row = (colors * bpc * cols + 7) >> 3
  if (!(row > 0) || row > MAX_BYTES) throw new ContentError('predictor')
  if (kind === 2) {
    const out = data.slice()
    for (let r = 0; r < out.length; r += row) {
      const end = Math.min(out.length, r + row)
      if (bpc === 8) for (let i = r + colors; i < end; i++) out[i] += out[i - colors]
      else if (bpc === 16) for (let i = r + 2 * colors; i + 1 < end; i += 2) {
        const v = (out[i] << 8 | out[i + 1]) + (out[i - 2 * colors] << 8 | out[i - 2 * colors + 1])
        out[i] = v >> 8; out[i + 1] = v
      } else {
        const last = new Array<number>(colors).fill(0), mask = (1 << bpc) - 1
        for (let s = 0; s < cols * colors; s++) {
          const bit = s * bpc, at = r + (bit >> 3), sh = 8 - bpc - (bit & 7)
          if (at >= end) break
          const v = last[s % colors] = (last[s % colors] + (out[at] >> sh)) & mask
          out[at] = out[at] & ~(mask << sh) | v << sh
        }
      }
    }
    return out
  }
  const rows = Math.ceil(data.length / (row + 1)), out = new Uint8Array(Math.max(0, data.length - rows))
  for (let r = 0; r < rows; r++) {
    const src = r * (row + 1), dst = r * row, type = data[src], n = Math.min(row, data.length - src - 1)
    if (type > 4) throw new ContentError('predictor')
    for (let i = 0; i < n; i++) {
      const a = i >= bpp ? out[dst + i - bpp] : 0, b = r ? out[dst + i - row] : 0, c = r && i >= bpp ? out[dst + i - row - bpp] : 0
      let v = 0
      if (type === 1) v = a
      else if (type === 2) v = b
      else if (type === 3) v = (a + b) >> 1
      else if (type === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v = pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      out[dst + i] = data[src + 1 + i] + v
    }
  }
  return out
}
/** Entpackter Inhalt eines Stroms; auch die Ströme, die pdf-lib selbst angelegt hat */
export function streamBytes(s: PDFStream): Uint8Array {
  if (s instanceof PDFRawStream) {
    const d = decode(s.dict, s.contents)
    if (d.rest) throw new ContentError('filter')
    return d.bytes
  }
  const own = s as unknown as { getUnencodedContents?: () => Uint8Array }
  return own.getUnencodedContents ? own.getUnencodedContents() : s.getContents()
}
/** Ressourcen der Seite auf allen Ebenen des Seitenbaums, die nächste zuerst. Wirft, wenn pdf-lib eine davon nicht lesen konnte. */
export function resLevels(page: { node: PDFDict }): PDFDict[] {
  const out: PDFDict[] = [], seen = new Set<PDFDict>()
  for (let d: PDFDict | undefined = page.node; d && !seen.has(d); d = getDict(d, 'Parent')) {
    seen.add(d)
    const r = get(d, 'Resources')
    if (r instanceof PDFInvalidObject) throw new ContentError('resources')
    const x = dictOf(r)
    if (x) out.push(x)
  }
  return out
}
/** Ressourcen, wie Betrachter sie auflösen: Fehlt ein Name in denen der Seite, gilt der aus dem Seitenbaum darüber */
export function pageRes(page: { node: PDFDict }): PDFDict | undefined {
  const [first, ...up] = resLevels(page)
  if (!up.length) return first
  let out = first, own = false
  const mine = new Set<PDFName>()
  for (const l of up) for (const [k, raw] of l.entries()) {
    const have = get(out, k.decodeText()), more = l.context.lookup(raw)
    if (have !== undefined && !(have instanceof PDFDict && more instanceof PDFDict)) continue
    const add = have === undefined ? null : (more as PDFDict).entries().filter(([n]) => !(have as PDFDict).has(n))
    if (add && !add.length) continue
    if (!own) { const c = PDFDict.withContext(l.context); for (const [n, v] of out.entries()) c.set(n, v); out = c; own = true }
    if (!add) { out.set(k, raw); continue }
    let cat = have as PDFDict
    if (!mine.has(k)) { const c = PDFDict.withContext(l.context); for (const [n, v] of cat.entries()) c.set(n, v); out.set(k, c); mine.add(k); cat = c }
    for (const [n, v] of add) cat.set(n, v)
  }
  return out
}
/** Stellen, an denen pageBytes Ströme mit einem Zeilenumbruch verbunden hat */
const seams = new WeakMap<Uint8Array, Set<number>>()
/** Seiteninhalt: alle Ströme, mit Zeilenumbruch verbunden */
export function pageBytes(page: { node: PDFDict }): Uint8Array {
  const c = get(page.node, 'Contents')
  if (c === undefined) return new Uint8Array(0)
  const parts = (c instanceof PDFArray ? items(c).filter(x => x !== PDFNull) : [c]).map(s => {
    if (!(s instanceof PDFStream)) throw new ContentError('contents')
    return streamBytes(s)
  })
  const out = joinBytes(parts), at = new Set<number>()
  let n = 0
  for (const p of parts.slice(0, -1)) { at.add(n += p.length); n++ }
  if (at.size) seams.set(out, at)
  return out
}
export function joinBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length; out[at++] = 10 }
  return out
}

// ---------------------------------------------------------------- Zerleger
const WS = new Uint8Array(256), DELIM = new Uint8Array(256)
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1
const NUM = /^[+-]?(?:\d+\.?\d*|\.\d+)$/
export const OPERATORS = new Set(('b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EMC ET EX f F f* G g gs h i j J K k l m M MP n q Q re RG rg ri s S SC sc SCN scn sh ' +
  "T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' \"").split(' '))
/** Zahl der Angaben je Befehl. Stehen mehr davor, gelten die letzten: So lesen es die Betrachter, und nur so stimmt die Lage. */
const ARITY: Record<string, number> = { cm: 6, w: 1, J: 1, j: 1, M: 1, d: 2, ri: 1, i: 1, gs: 1, m: 2, l: 2, c: 6, v: 4, y: 4, re: 4, Tc: 1, Tw: 1, Tz: 1, TL: 1, Tf: 2, Tr: 1, Ts: 1, Td: 2, TD: 2, Tm: 6, Tj: 1, TJ: 1, "'": 1, '"': 3, d0: 2, d1: 6, CS: 1, cs: 1, G: 1, g: 1, RG: 3, rg: 3, K: 4, k: 4, sh: 1, Do: 1, MP: 1, DP: 2, BMC: 1, BDC: 2 }
for (const o of ['q', 'Q', 'h', 'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n', 'W', 'W*', 'BT', 'ET', 'T*', 'BI', 'EMC', 'BX', 'EX']) ARITY[o] = 0
const hex2 = (b: number) => (b < 16 ? '0' : '') + b.toString(16)
export const toHex = (b: ArrayLike<number>) => { let s = ''; for (let i = 0; i < b.length; i++) s += hex2(b[i]); return s }

/** Zerlegt einen Inhaltsstrom in Befehle mit ihren Angaben. Zeichenketten kommen als PDFHexString mit den fertigen Bytes. Wirft ContentError bei Unverständlichem. */
export function parseContent(bytes: Uint8Array): Op[] {
  const ops: Op[] = [], ctx = PDFContext.create(), len = bytes.length, seam = seams.get(bytes)
  let i = 0, comment = false
  const fail = (m: string): never => { throw new ContentError(`${m} (${i})`) }
  const skip = () => {
    for (; i < len; i++) {
      if (bytes[i] === 0x25) { comment = true; while (i < len && bytes[i] !== 10 && bytes[i] !== 13) i++ }
      else if (!WS[bytes[i]]) return
    }
  }
  // Getrennt werden darf nur zwischen vollständigen Angaben. Ist an einer Nahtstelle mitten darin getrennt, hängen manche Programme die Teile
  // zusammen und andere nicht; was dort steht und wo, ist dann nicht sicher.
  const whole = (from: number, to: number) => { if (seam) for (const s of seam) if (s >= from && s < to) fail('seam') }
  const word = (name = false) => {
    const s = i, read = () => { let t = ''; while (i < len && !WS[bytes[i]] && !DELIM[bytes[i]]) t += String.fromCharCode(bytes[i++]); return t }, t = read()
    if (seam?.has(i) && (i > s || name)) {
      const end = i++, next = read()
      i = end
      if (next && (name || (/^[+\-.\d]/.test(t) && /^[+\-.\d]/.test(next)) || OPERATORS.has(t + next))) fail('seam')
    }
    return t
  }
  const literal = (): PDFObject => {
    const out: number[] = [], from = i
    let depth = 1
    for (i++; ; i++) {
      if (i >= len) fail('string')
      let c = bytes[i]
      if (c === 0x5c) {
        c = bytes[++i]
        if (c >= 0x30 && c <= 0x37) {
          let v = 0
          for (let k = 0; k < 3 && bytes[i] >= 0x30 && bytes[i] <= 0x37; k++) v = v * 8 + bytes[i++] - 0x30
          i--; out.push(v & 255)
        } else if (c === 13) { if (bytes[i + 1] === 10) i++ } else if (c !== 10) out.push(c === 0x6e ? 10 : c === 0x72 ? 13 : c === 0x74 ? 9 : c === 0x62 ? 8 : c === 0x66 ? 12 : c)
        continue
      }
      if (c === 0x28) depth++
      else if (c === 0x29 && --depth === 0) { i++; whole(from, i); return PDFHexString.of(toHex(out)) }
      // Ein Zeilenende in der Zeichenkette zählt immer als ein Zeilenvorschub (ISO 32000-1, 7.3.4.2)
      if (c === 13) { if (bytes[i + 1] === 10) i++; c = 10 }
      out.push(c)
    }
  }
  const dict = (end: () => boolean): PDFDict => {
    const d = PDFDict.withContext(ctx)
    for (;;) {
      skip()
      if (end()) return d
      if (bytes[i] !== 0x2f) fail('dict')
      const k = value(1) as PDFName
      skip()
      d.set(k, value(1))
    }
  }
  /** Ein Objekt; undefined, wenn dort ein Befehl steht */
  const value = (depth: number): PDFObject => maybe(depth) ?? fail('object')
  const maybe = (depth: number): PDFObject | undefined => {
    if (i >= len || depth > 40) fail('end')
    const c = bytes[i]
    if (c === 0x28) return literal()
    if (c === 0x2f) { i++; return N(word(true)) }
    if (c === 0x5b) {
      i++
      const a = PDFArray.withContext(ctx)
      for (;;) { skip(); if (i >= len) fail('array'); if (bytes[i] === 0x5d) { i++; return a } a.push(value(depth + 1)) }
    }
    if (c === 0x3c) {
      if (bytes[i + 1] === 0x3c) { i += 2; return dict(() => { if (bytes[i] !== 0x3e) return false; if (bytes[i + 1] !== 0x3e) fail('dict'); i += 2; return true }) }
      let h = ''
      for (i++; bytes[i] !== 0x3e; i++) { if (i >= len) fail('hex'); if (!WS[bytes[i]]) h += String.fromCharCode(bytes[i]) }
      i++
      if (!/^[0-9a-f]*$/i.test(h)) fail('hex')
      return PDFHexString.of(h.length % 2 ? h + '0' : h)
    }
    if (DELIM[c]) fail('delimiter')
    const at = i, w = word()
    if (NUM.test(w)) return PDFNumber.of(Number(w))
    if (w === 'true') return PDFBool.True
    if (w === 'false') return PDFBool.False
    if (w === 'null') return PDFNull
    if (/^[+\-.\d]/.test(w)) fail('number') // „1.2-3“, „--5“: Programme lesen das verschieden
    i = at
    return undefined
  }
  let args: Obj[] = [], start = -1
  for (;;) {
    if (!args.length) { skip(); comment = false; start = i } else skip()
    if (i >= len) break
    const v = maybe(0)
    if (v) { args.push(v); if (args.length > 100000) fail('args'); continue }
    const op = word()
    let inline: Op['inline']
    if (op === 'BI') {
      const d = dict(() => { if (bytes[i] !== 0x49 || bytes[i + 1] !== 0x44) return false; i += 2; return true })
      if (WS[bytes[i]]) i++ // genau ein Leerzeichen gehört zu ID
      const [end, next] = inlineEnd(bytes, i, d)
      if (end < 0) fail('inline')
      whole(i, end)
      inline = { dict: d, data: bytes.slice(i, end) }
      i = next
    }
    const max = ARITY[op]
    if (args.length > max) { args = args.slice(args.length - max); comment = true }
    ops.push({ op, args, start, end: i, ...(inline && { inline }), ...((comment as boolean) && { comment }) })
    args = []
  }
  return ops
}
/** Ende der Bilddaten [Ende der Daten, nach EI]. Ohne Filter steht die Länge fest, sonst zählt ein EI, auf das wieder gültige Befehle folgen. */
function inlineEnd(b: Uint8Array, from: number, d: PDFDict): [number, number] {
  const isEI = (k: number) => b[k] === 0x45 && b[k + 1] === 0x49 && (k + 2 >= b.length || !!WS[b[k + 2]])
  const num = (a: string, l: string) => getNum(d, a) ?? getNum(d, l)
  if (!get(d, 'F') && !get(d, 'Filter')) {
    const mask = get(d, 'IM') ?? get(d, 'ImageMask'), cs = get(d, 'CS') ?? get(d, 'ColorSpace')
    const n = mask === PDFBool.True ? 1 : cs instanceof PDFName ? ({ G: 1, DeviceGray: 1, RGB: 3, DeviceRGB: 3, CMYK: 4, DeviceCMYK: 4 } as Record<string, number>)[cs.decodeText()] : cs instanceof PDFArray ? 1 : undefined
    const bpc = mask === PDFBool.True ? 1 : num('BPC', 'BitsPerComponent') ?? 8, w = num('W', 'Width'), h = num('H', 'Height')
    if (n && w && h) {
      const end = from + Math.ceil(w * n * bpc / 8) * h
      let k = end
      while (k < b.length && k < end + 8 && WS[b[k]]) k++
      if (isEI(k)) return [end, k + 2]
    }
  }
  for (let k = from; k + 1 < b.length; k++) {
    if (!isEI(k) || !(k === from || WS[b[k - 1]] || b[k - 1] === 0x3e)) continue
    if (plausible(b, k + 2)) return [k > from && WS[b[k - 1]] ? k - 1 : k, k + 2]
  }
  return [-1, -1]
}
function plausible(b: Uint8Array, at: number): boolean {
  let word = ''
  for (let k = at, seen = 0; k <= b.length && seen < 400; k++, seen++) {
    const c = k < b.length ? b[k] : 32
    if (WS[c] || DELIM[c]) {
      if (word && !NUM.test(word)) return OPERATORS.has(word)
      word = ''
      if (DELIM[c]) return c === 0x2f || c === 0x5b || c === 0x28 || c === 0x3c || c === 0x25
    } else { if (c < 32 || c > 126) return false; word += String.fromCharCode(c) }
  }
  return !word
}

// ---------------------------------------------------------------- Matrizen und Lage
export type Mat = [number, number, number, number, number, number]
export const ID: Mat = [1, 0, 0, 1, 0, 0]
/** Erst a, dann b (Zeilenvektoren wie in der PDF-Spezifikation) */
export const mul = (a: Mat, b: Mat): Mat => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
export function invert(m: Mat): Mat | null {
  const d = m[0] * m[3] - m[1] * m[2]
  if (!Number.isFinite(d) || Math.abs(d) < 1e-14) return null
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]
}
export const asMat = (o: PDFObject | undefined): Mat => { const n = numbers(o); return n?.length === 6 ? n as Mat : ID }
/** Viereck: x0,y0 … x3,y3 im Umlauf */
export type Quad = number[]
export const quad = (m: Mat, x0: number, y0: number, x1: number, y1: number): Quad => [...apply(m, x0, y0), ...apply(m, x1, y0), ...apply(m, x1, y1), ...apply(m, x0, y1)]
export interface Box { x0: number; y0: number; x1: number; y1: number }
export function boxOf(p: ArrayLike<number>): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (let i = 0; i + 1 < p.length; i += 2) { b.x0 = Math.min(b.x0, p[i]); b.x1 = Math.max(b.x1, p[i]); b.y0 = Math.min(b.y0, p[i + 1]); b.y1 = Math.max(b.y1, p[i + 1]) }
  return b
}
export const meet = (a: Box | null, b: Box): Box => a ? { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) } : b
/** Sichtbarer Bereich der Seite: CropBox, auf die MediaBox begrenzt */
export function visibleBox(page: PDFPage): Box {
  const of = (key: string) => {
    const n = numbers(page.doc.context.lookup(page.node.getInheritableAttribute(N(key))))
    return n?.length === 4 ? boxOf(n) : undefined
  }
  const media = of('MediaBox') ?? { x0: 0, y0: 0, x1: 612, y1: 792 }, crop = of('CropBox')
  const m = crop ? meet(media, crop) : media
  return m.x1 > m.x0 && m.y1 > m.y0 ? m : media
}

// ---------------------------------------------------------------- Schriften
export interface Code { bytes: Uint8Array; /** Breite, 1 = Schriftgröße */ w: number; uni: string; /** Wortabstand (Tw) gilt */ word: boolean; /** Senkrechter Satz: Vorschub nach oben und Versatz des Zeichens gegen seinen Bezugspunkt */ v?: [number, number, number] }
export interface Font {
  type3: boolean; vertical: boolean
  /** Lage der Zeichen ist nicht bestimmbar (unbekannte Kodierung, fehlende Breiten) */
  unsure: boolean
  asc: number; desc: number
  /** Type3: umgebendes Rechteck dessen, was das Zeichen wirklich zeichnet, 1 = Schriftgröße; null, wenn es offen bleibt */
  ink?: (c: Code) => Box | null
  /** Zeichennamen je Code (einfache Schriften) */
  names?: (string | undefined)[]
  /** null, wenn die Bytes nicht zur Kodierung passen */
  codes(b: Uint8Array): Code[] | null
}
// Die Kodierungen als Text ab Zeichen 128; · steht für „nicht belegt“ (das echte · ist \xb7)
const WIN_HI = '€•‚ƒ„…†‡ˆ‰Š‹Œ•Ž••‘’“”•–—˜™š›œ•žŸ' + Array.from({ length: 96 }, (_, i) => String.fromCharCode(160 + i)).join('')
const MAC_HI = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨\0ÆØ\0±\0\0¥µ\0\0\0\0\0ªº\0æø¿¡¬\0ƒ\0\0«»…\xa0ÀÃÕŒœ–—“”‘’÷\0ÿŸ⁄¤‹›ﬁﬂ‡\xb7‚„‰ÂÊÁËÈÍÎÏÌÓÔ\0ÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ'
const STD_HI = '\0'.repeat(33) + '¡¢£⁄¥ƒ§¤\'“«‹›ﬁﬂ\0–†‡\xb7\0¶•‚„”»…‰\0¿\0`´ˆ˜¯˘˙¨\0˚¸\0˝˛ˇ—' + '\0'.repeat(16) + 'Æ\0ª\0\0\0\0ŁØŒº\0\0\0\0\0æ\0\0\0ı\0\0łøœß\0\0\0\0'
const MARKS: Record<string, string> = { grave: '̀', acute: '́', circumflex: '̂', tilde: '̃', macron: '̄', breve: '̆', dotaccent: '̇', dieresis: '̈', ring: '̊', hungarumlaut: '̋', caron: '̌', cedilla: '̧', ogonek: '̨', commaaccent: '̧' }
const EXTRA = 'fraction⁄ fiﬁ flﬂ ffﬀ ffiﬃ fflﬄ breve˘ dotaccent˙ ring˚ hungarumlaut˝ ogonek˛ caronˇ Lslash\u0141 lslashł dotlessiı dcroatđ lozenge◊ partialdiff∂ summation∑ greaterequal≥ lessequal≤ radical√ minus− notequal≠ Delta∆ nbspace\xa0 sfthyphen\xad Euro€ germandblsß'
let tables: { uni: Map<string, string>; name: Map<string, string>; std: Map<string, StandardFontEmbedder>; symbol: string[]; dingbats: string[] } | null = null
/** Zeichennamen ↔ Unicode aus den Angaben der Standardschriften, die pdf-lib ohnehin mitbringt */
function glyphTables() {
  if (tables) return tables
  const uni = new Map<string, string>(), name = new Map<string, string>(), code = { symbol: [] as string[], dingbats: [] as string[] }, std = new Map<string, StandardFontEmbedder>()
  for (const f of ['Helvetica', 'Symbol', 'ZapfDingbats']) {
    const e = StandardFontEmbedder.for(f as never); std.set(f, e)
    for (const cp of e.encoding.supportedCodePoints) {
      const g = e.encoding.encodeUnicodeCodePoint(cp), ch = String.fromCodePoint(cp)
      if (!uni.has(g.name)) uni.set(g.name, ch)
      if (f === 'Helvetica') { if (!name.has(ch)) name.set(ch, g.name) } else code[f === 'Symbol' ? 'symbol' : 'dingbats'][g.code] = g.name
    }
  }
  for (const e of EXTRA.split(' ')) { const n = e.slice(0, -1), ch = e.slice(-1); uni.set(n, ch); if (!name.has(ch)) name.set(ch, n) }
  uni.set('Dcroat', 'Đ'); uni.set('space', ' '); name.set('\xa0', 'space')
  return tables = { uni, name, std, ...code }
}
/** Zeichenname → Unicode nach den Regeln der Adobe Glyph List; '' wenn unbekannt */
export function uniOf(name: string): string {
  const t = glyphTables().uni
  return name.split('.')[0].split('_').map(n => {
    const hit = t.get(n)
    if (hit) return hit
    let m = /^uni((?:[0-9A-F]{4})+)$/.exec(n)
    if (m) return m[1].match(/.{4}/g)!.map(h => String.fromCharCode(parseInt(h, 16))).join('')
    m = /^u([0-9A-F]{4,6})$/.exec(n)
    if (m) { const cp = parseInt(m[1], 16); return cp <= 0x10ffff ? String.fromCodePoint(cp) : '' }
    m = /^([A-Za-z])([a-z]+)$/.exec(n)
    return m && MARKS[m[2]] ? (m[1] + (m[2] === 'commaaccent' && /[st]/i.test(m[1]) ? '̦' : MARKS[m[2]])).normalize('NFC') : ''
  }).join('')
}
/** Standard-14 samt den Namen, unter denen sie in Dateien ohne eingebettete Schrift üblicherweise stehen */
function standardFont(base: string): StandardFontEmbedder | undefined {
  const s = base.replace(/^[A-Z]{6}\+/, '').replace(/[ ,]/g, '-'), t = glyphTables()
  let fam = ''
  if (/^(Helvetica|Arial)(MT)?(-|$)/.test(s)) fam = 'Helvetica'
  else if (/^Courier(New)?(PS)?(MT)?(-|$)/.test(s)) fam = 'Courier'
  else if (/^Times(-Roman|-Bold|-Italic|-BoldItalic|NewRoman(PS)?(MT)?)?(-|$)/.test(s)) fam = 'Times'
  else if (/^Symbol(MT)?(-|$)/.test(s)) fam = 'Symbol'
  else if (/^ZapfDingbats$/.test(s)) fam = 'ZapfDingbats'
  else return undefined
  const b = /Bold/.test(s), i = /Italic|Oblique/.test(s)
  const name = fam === 'Symbol' || fam === 'ZapfDingbats' ? fam
    : fam === 'Times' ? 'Times-' + (b && i ? 'BoldItalic' : b ? 'Bold' : i ? 'Italic' : 'Roman')
      : fam + (b || i ? '-' : '') + (b ? 'Bold' : '') + (i ? 'Oblique' : '')
  let e = t.std.get(name)
  if (!e) t.std.set(name, e = StandardFontEmbedder.for(name as never))
  return e
}
export const codeOf = (b: ArrayLike<number>) => { let v = 0; for (let i = 0; i < b.length; i++) v = v * 256 + b[i]; return v }
const utf16 = (b: Uint8Array) => { let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] << 8 | b[i + 1]); return s }
const hexBytes = (o: PDFObject | undefined) => o instanceof PDFHexString ? o.asBytes() : undefined

/** ToUnicode-Tabelle: Zeichencode → Text */
export function toUnicode(o: PDFObject | undefined): Map<number, string> | undefined {
  if (!(o instanceof PDFStream)) return undefined
  const map = new Map<number, string>()
  try {
    for (const { op, args } of parseContent(streamBytes(o))) {
      if (op === 'endbfchar') for (let i = 0; i + 1 < args.length; i += 2) {
        const a = hexBytes(args[i]), b = hexBytes(args[i + 1])
        if (a && b) map.set(codeOf(a), utf16(b))
      } else if (op === 'endbfrange') for (let i = 0; i + 2 < args.length; i += 3) {
        const a = hexBytes(args[i]), b = hexBytes(args[i + 1]), to = args[i + 2]
        if (!a || !b) continue
        const lo = codeOf(a), hi = Math.min(codeOf(b), lo + 65535)
        if (to instanceof PDFArray) for (let c = lo; c <= hi && c - lo < to.size(); c++) { const t = hexBytes(to.get(c - lo)); if (t) map.set(c, utf16(t)) }
        else {
          const t = hexBytes(to)
          if (!t || t.length < 2) continue
          const s = utf16(t), head = s.slice(0, -1), last = s.charCodeAt(s.length - 1)
          for (let c = lo; c <= hi; c++) map.set(c, head + String.fromCharCode(last + c - lo))
        }
      }
    }
  } catch { /* unlesbar: was bis dahin gelesen ist, zählt */ }
  return map.size ? map : undefined
}
interface CMap { vertical: boolean; spaces: { lo: Uint8Array; hi: Uint8Array }[]; cid(code: number, len: number): number }
const identity = (vertical: boolean): CMap => ({ vertical, spaces: [{ lo: new Uint8Array([0, 0]), hi: new Uint8Array([255, 255]) }], cid: c => c })
function cmap(o: PDFObject | undefined, depth = 0): CMap | null {
  if (o instanceof PDFName) return o.decodeText() === 'Identity-H' ? identity(false) : o.decodeText() === 'Identity-V' ? identity(true) : null
  if (!(o instanceof PDFStream) || depth > 4) return null
  try {
    let vertical = getNum(o.dict, 'WMode') === 1, base: CMap | null = null
    const use = get(o.dict, 'UseCMap')
    if (use && !(base = cmap(use, depth + 1))) return null
    const spaces: CMap['spaces'] = [], ranges: { len: number; lo: number; hi: number; cid: number }[] = [], single = new Map<string, number>()
    for (const { op, args } of parseContent(streamBytes(o))) {
      if (op === 'def' && args[0] === N('WMode') && args[1] instanceof PDFNumber) vertical = args[1].asNumber() === 1
      else if (op === 'usecmap' && !base) { if (!(base = cmap(args[args.length - 1], depth + 1))) return null }
      else if (op === 'endcodespacerange') for (let i = 0; i + 1 < args.length; i += 2) {
        const lo = hexBytes(args[i]), hi = hexBytes(args[i + 1])
        if (!lo || !hi || !lo.length || lo.length !== hi.length) return null
        spaces.push({ lo, hi })
      } else if (op === 'endcidrange') for (let i = 0; i + 2 < args.length; i += 3) {
        const lo = hexBytes(args[i]), hi = hexBytes(args[i + 1]), c = args[i + 2]
        if (!lo || !hi || !(c instanceof PDFNumber)) return null
        ranges.push({ len: lo.length, lo: codeOf(lo), hi: codeOf(hi), cid: c.asNumber() })
      } else if (op === 'endcidchar') for (let i = 0; i + 1 < args.length; i += 2) {
        const b = hexBytes(args[i]), c = args[i + 1]
        if (!b || !(c instanceof PDFNumber)) return null
        single.set(b.length + ':' + codeOf(b), c.asNumber())
      }
    }
    if (base) spaces.push(...base.spaces)
    if (!spaces.length) return null
    return {
      vertical, spaces, cid: (code, len) => {
        const s = single.get(len + ':' + code)
        if (s !== undefined) return s
        for (let i = ranges.length - 1; i >= 0; i--) { const r = ranges[i]; if (r.len === len && code >= r.lo && code <= r.hi) return r.cid + code - r.lo }
        return base ? base.cid(code, len) : 0
      },
    }
  } catch { return null }
}
/** Ober- und Unterlänge: viele Dateien tragen hier 0 oder Phantasiewerte ein; zu große Werte ließen Nachbarzeilen mitverschwinden */
function heights(desc: PDFDict | undefined): { asc: number; desc: number } {
  const a = Math.abs(getNum(desc, 'Ascent') ?? 0) / 1000, d = Math.abs(getNum(desc, 'Descent') ?? 0) / 1000
  return { asc: a >= 0.4 && a <= 2 ? Math.min(1, a) : 0.8, desc: d >= 0.05 && d <= 1 ? -Math.min(0.3, d) : -0.2 }
}
/** Unterste und oberste Kante aller Zeichen einer Type3-Schrift; undefined, wenn auch nur eines sie nicht angibt */
function type3Heights(procs: PDFDict | undefined): [number, number] | undefined {
  let lo = Infinity, hi = -Infinity
  for (const v of procs?.values() ?? []) {
    const s = procs!.context.lookup(v)
    if (!(s instanceof PDFStream)) continue
    try {
      const head = Array.from(streamBytes(s).subarray(0, 300), c => String.fromCharCode(c)).join(''), m = /^\s*(?:[-+.\d]+\s+){3}([-+.\d]+)\s+[-+.\d]+\s+([-+.\d]+)\s+d1\b/.exec(head)
      if (!m) return undefined
      const y = [Number(m[1]), Number(m[2])]
      if (y.every(Number.isFinite) && y[0] !== y[1]) { lo = Math.min(lo, ...y); hi = Math.max(hi, ...y) }
    } catch { return undefined }
  }
  return hi > lo ? [lo, hi] : undefined
}
let inkDepth = 0
/** Umgebendes Rechteck dessen, was ein Type3-Zeichen zeichnet, im Maßstab des Texts. Vorschub und d1 müssen dazu nicht passen. */
function drawnBox(proc: PDFStream, res: PDFDict | undefined, fm: Mat): Box | null {
  if (inkDepth > 3) return null
  inkDepth++
  try {
    const bytes = streamBytes(proc)
    if (bytes.length > 500_000) return null
    const m = new Machine(newGS(fm), getDict(proc.dict, 'Resources') ?? res), pts: number[] = []
    let path: number[] = []
    const seen = (p: number[], by = 0) => { if (!p.length) return; const b = boxOf(p); pts.push(b.x0 - by, b.y0 - by, b.x1 + by, b.y1 + by) }
    for (const o of parseContent(bytes)) {
      m.step(o)
      const c = m.gs.ctm, a = o.args.map(x => x instanceof PDFNumber ? x.asNumber() : 0)
      if (['m', 'l', 'c', 'v', 'y'].includes(o.op)) for (let i = 0; i + 1 < a.length; i += 2) path.push(...apply(c, a[i], a[i + 1]))
      else if (o.op === 're') path.push(...quad(c, a[0], a[1], a[0] + a[2], a[1] + a[3]))
      else if (/^([sSfFbB]\*?|n)$/.test(o.op)) { if (o.op !== 'n') seen(path, /^[sSbB]/.test(o.op) ? m.gs.lw / 2 * Math.hypot(c[0], c[1], c[2], c[3]) : 0); path = [] }
      else if (o.op === 'BI') seen(quad(c, 0, 0, 1, 1))
      else if (o.op === 'sh') return null
      else if (SHOW.has(o.op)) { const l = m.show(o); if (!l) return null; for (const s of l) if (s.box) seen(s.box) }
      else if (o.op === 'Do') {
        const x = m.lookup('XObject', a.length ? o.args[0] : undefined), b = x instanceof PDFStream && getName(x.dict, 'Subtype') === 'Form' ? numbers(get(x.dict, 'BBox')) : undefined
        if (!(x instanceof PDFStream)) continue
        if (b?.length === 4) seen(quad(mul(asMat(get(x.dict, 'Matrix')), c), b[0], b[1], b[2], b[3])); else if (getName(x.dict, 'Subtype') === 'Image') seen(quad(c, 0, 0, 1, 1)); else return null
      }
    }
    return pts.length ? boxOf(pts) : { x0: 0, y0: 0, x1: 0, y1: 0 }
  } catch { return null } finally { inkDepth-- }
}
const cache = new WeakMap<PDFDict, Font>()
export function fontOf(d: PDFDict): Font {
  let f = cache.get(d)
  if (!f) cache.set(d, f = readFont(d))
  return f
}
function readFont(d: PDFDict): Font {
  const sub = getName(d, 'Subtype'), uni = toUnicode(get(d, 'ToUnicode'))
  const bad: Font = { type3: false, vertical: false, unsure: true, asc: 1, desc: -0.3, codes: () => null }
  if (sub === 'Type0') {
    const cid = dictOf(items(get(d, 'DescendantFonts'))[0]), map = cmap(get(d, 'Encoding'))
    if (!cid || !map) return { ...bad, vertical: /-V$/.test(getName(d, 'Encoding') ?? '') }
    const dw = getNum(cid, 'DW') ?? 1000, w = new Map<number, number>(), ranges: [number, number, number][] = [], arr = items(get(cid, 'W'))
    for (let i = 0; i < arr.length;) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2]
      if (a instanceof PDFNumber && b instanceof PDFArray) { items(b).forEach((x, k) => { if (x instanceof PDFNumber) w.set(a.asNumber() + k, x.asNumber()) }); i += 2 }
      else if (a instanceof PDFNumber && b instanceof PDFNumber && c instanceof PDFNumber) { ranges.push([a.asNumber(), b.asNumber(), c.asNumber()]); i += 3 }
      else return bad
    }
    const width = (c: number) => (w.get(c) ?? ranges.find(r => c >= r[0] && c <= r[1])?.[2] ?? dw) / 1000
    // Senkrechter Satz: DW2 und W2 nennen Vorschub und Bezugspunkt oben in der Mitte
    const dw2 = numbers(get(cid, 'DW2')), down = dw2?.length === 2 ? dw2 : [880, -1000], own = new Map<number, [number, number, number]>(), w2 = map.vertical ? items(get(cid, 'W2')) : [], num = (o: PDFObject | undefined) => o instanceof PDFNumber ? o.asNumber() : 0
    for (let i = 0; i < w2.length;) {
      const b = w2[i + 1]
      if (b instanceof PDFArray) { const l = items(b); for (let k = 0; k + 2 < l.length; k += 3) own.set(num(w2[i]) + k / 3, [num(l[k]), num(l[k + 1]), num(l[k + 2])]); i += 2 }
      else { for (let c = num(w2[i]); c <= Math.min(num(b), 65535); c++) own.set(c, [num(w2[i + 2]), num(w2[i + 3]), num(w2[i + 4])]); i += 5 }
    }
    const upright = (c: number): [number, number, number] => { const v = own.get(c); return v ? [v[0] / 1000, v[1] / 1000, v[2] / 1000] : [down[1] / 1000, width(c) / 2, down[0] / 1000] }
    return {
      type3: false, vertical: map.vertical, unsure: map.vertical, ...heights(getDict(cid, 'FontDescriptor')),
      codes(b) {
        const out: Code[] = []
        for (let i = 0; i < b.length;) {
          const n = [1, 2, 3, 4].find(n => i + n <= b.length && map.spaces.some(s => s.lo.length === n && s.lo.every((lo, k) => b[i + k] >= lo && b[i + k] <= s.hi[k])))
          if (!n) return null
          const bytes = b.slice(i, i + n), code = codeOf(bytes), id = map.cid(code, n)
          out.push({ bytes, w: width(id), uni: uni?.get(code) ?? '', word: n === 1 && code === 32, ...(map.vertical && { v: upright(id) }) })
          i += n
        }
        return out
      },
    }
  }
  // Einfache Schriften: ein Byte je Zeichen
  const fd = getDict(d, 'FontDescriptor'), std = sub === 'Type3' ? undefined : standardFont(getName(d, 'BaseFont') ?? ''), t = glyphTables()
  const enc = get(d, 'Encoding'), base = enc instanceof PDFName ? enc.decodeText() : getName(dictOf(enc), 'BaseEncoding')
  const symbolic = std === t.std.get('Symbol') && std ? t.symbol : std === t.std.get('ZapfDingbats') && std ? t.dingbats : undefined
  // Eingebettete symbolische Schrift ohne Kodierung: die Zuordnung steckt in der Schriftdatei, daher kein Unicode raten
  const known = !!base || !!std || !((getNum(fd, 'Flags') ?? 0) & 4) && sub !== 'Type3'
  const names: (string | undefined)[] = []
  for (let c = 0; c < 256; c++) {
    if (symbolic && !base) { names[c] = c === 32 ? 'space' : symbolic[c]; continue }
    if (!known || c < 32) continue
    let ch = c < 127 ? String.fromCharCode(c) : c < 128 ? '\0' : (base === 'WinAnsiEncoding' ? WIN_HI : base === 'MacRomanEncoding' ? MAC_HI : STD_HI)[c - 128]
    if (base !== 'WinAnsiEncoding' && base !== 'MacRomanEncoding') ch = c === 39 ? '’' : c === 96 ? '‘' : ch
    names[c] = t.name.get(ch)
  }
  let at = 0
  for (const x of items(get(dictOf(enc), 'Differences'))) {
    if (x instanceof PDFNumber) at = x.asNumber()
    else if (x instanceof PDFName) names[at++] = x.decodeText()
  }
  const first = getNum(d, 'FirstChar') ?? 0, ws = get(d, 'Widths'), widths = ws instanceof PDFArray ? items(ws).map(x => x instanceof PDFNumber ? x.asNumber() : undefined) : undefined
  const missing = getNum(fd, 'MissingWidth') ?? 0
  const fm = asMat(get(d, 'FontMatrix'))
  let unsure = false, tall = heights(fd), unit = 0.001
  if (sub === 'Type3') {
    const bb = numbers(get(d, 'FontBBox')), b = bb?.length === 4 ? boxOf(bb) : undefined
    unit = fm[0]
    if (!widths || !b || !(b.x1 > b.x0 && b.y1 > b.y0) || !get(d, 'FontMatrix')) unsure = true
    // Das Rechteck umfasst ALLE Zeichen der Schrift; in der Breite zählt daher der Vorschub, sonst träfe ein Bereich auch die Nachbarn schmaler Zeichen
    else {
      // Viele Erzeuger tragen hier nur einen Platzhalter ein (0 0 1 1); die Zeichen nennen ihr Rechteck mit d1 selbst
      const y = [b.y0 * fm[3], b.y1 * fm[3]], own = type3Heights(getDict(d, 'CharProcs'))
      if (Math.abs(y[1] - y[0]) < 0.25 && !own) unsure = true
      if (own) y.push(own[0] * fm[3], own[1] * fm[3])
      tall = { asc: Math.max(...y), desc: Math.min(...y) }
    }
  } else if (!widths && !std) unsure = true
  const list = Array.from({ length: 256 }, (_, c): Code => {
    const name = names[c], w = widths ? widths[c - first] ?? missing : (name ? std?.font.getWidthOfGlyph(name) : undefined) ?? missing
    return { bytes: new Uint8Array([c]), w: w * unit, uni: uni?.get(c) ?? (name ? uniOf(name) : ''), word: c === 32 }
  })
  const inks = new Map<Code, Box | null>(), procs = getDict(d, 'CharProcs')
  const ink = (c: Code) => {
    let hit = inks.get(c)
    if (hit === undefined) {
      inks.set(c, null) // zeichnet sich das Zeichen selbst, bleibt es dabei
      const name = names[c.bytes[0]], p = name === undefined ? undefined : get(procs, name)
      inks.set(c, hit = p instanceof PDFStream ? drawnBox(p, getDict(d, 'Resources'), fm) : null)
    }
    return hit
  }
  return { type3: sub === 'Type3', vertical: false, unsure, ...tall, names, codes: b => Array.from(b, c => list[c]), ...(sub === 'Type3' && { ink }) }
}

// ---------------------------------------------------------------- Zeichenzustand
export interface GS {
  ctm: Mat; font: Font | null; fontObj: PDFObject | undefined; fontName: string; size: number; tc: number; tw: number; th: number; tl: number; ts: number; tr: number
  lw: number
  /** Umgebendes Rechteck des Beschneidungspfads; null = ohne */
  clip: Box | null
  /** Weiche Maske: umgebendes Rechteck ihrer Gruppe auf der Seite */
  mask: Quad | null
  fill: PDFDict | null; stroke: PDFDict | null
  /** Deckkraft für Flächen und Linien */
  fa: number; sa: number
  /** Eine andere Mischart als die übliche: Der Untergrund scheint durch */
  blend: boolean
  /** Flächen in Weiß; cs: Farbraum, in dem sc und scn zählen */
  pale: boolean; cs: PDFObject | undefined
}
export const newGS = (ctm: Mat = ID): GS => ({ ctm, font: null, fontObj: undefined, fontName: '', size: 0, tc: 0, tw: 0, th: 1, tl: 0, ts: 0, tr: 0, lw: 1, clip: null, mask: null, fill: null, stroke: null, fa: 1, sa: 1, blend: false, pale: false, cs: undefined })
/** Text ohne sichtbare Farbe: Tr 3 und 7 oder Deckkraft 0 */
export const unseen = (g: GS) => ((g.tr === 3 || g.tr === 7) && !g.font?.type3) || (g.font?.type3 || g.tr % 4 === 0 ? g.fa === 0 : g.tr % 4 === 1 ? g.sa === 0 : g.fa === 0 && g.sa === 0)
/** Ein Zeichen (box) oder eine Verschiebung aus TJ; tx = Vorschub in Textkoordinaten */
export interface Shown { tx: number; num?: number; code?: Code; box?: Quad }
const HUGE = 1e5

/** Führt die Zeichenbefehle nach, soweit sie Lage und Aussehen bestimmen */
export class Machine {
  gs: GS
  stack: GS[] = []
  tm: Mat = ID; tlm: Mat = ID
  inText = false
  /** Ein Text unbekannter Breite ging voraus: Bis zur nächsten Positionsangabe steht nur die Zeile fest */
  loose: '' | 'h' | 'v' = ''
  res: PDFDict | undefined
  constructor(gs: GS, res: PDFDict | undefined) { this.gs = gs; this.res = res }

  private line(tx: number, ty: number) { this.tlm = this.tm = mul([1, 0, 0, 1, tx, ty], this.tlm); this.loose = '' }
  /** Verarbeitet einen Befehl; Text wird erst mit show() vorgerückt */
  step(o: Op): void {
    const g = this.gs, a = o.args, n = (i: number) => { const v = a[i]; if (!(v instanceof PDFNumber)) throw new ContentError(`${o.op} (${o.start})`); return v.asNumber() }
    switch (o.op) {
      case 'q': this.stack.push({ ...g }); if (this.stack.length > 5000) throw new ContentError('q'); break
      case 'Q': { const p = this.stack.pop(); if (p) this.gs = p; break }
      case 'cm': g.ctm = mul([n(0), n(1), n(2), n(3), n(4), n(5)], g.ctm); break
      case 'BT': this.inText = true; this.tm = this.tlm = ID; this.loose = ''; break
      case 'ET': this.inText = false; break
      case 'Tc': g.tc = n(0); break
      case 'Tw': g.tw = n(0); break
      case 'Tz': g.th = n(0) / 100; break
      case 'TL': g.tl = n(0); break
      case 'Ts': g.ts = n(0); break
      case 'Tr': g.tr = n(0); break
      case 'Tf': {
        const name = a[0]
        if (!(name instanceof PDFName)) throw new ContentError('Tf')
        this.setFont(getDict(this.res, 'Font')?.get(name), n(1)); g.fontName = name.asString()
        break
      }
      case 'Td': this.line(n(0), n(1)); break
      case 'TD': g.tl = -n(1); this.line(n(0), n(1)); break
      case 'Tm': this.tm = this.tlm = [n(0), n(1), n(2), n(3), n(4), n(5)]; this.loose = ''; break
      case 'T*': case "'": this.line(0, -g.tl); break
      case '"': g.tw = n(0); g.tc = n(1); this.line(0, -g.tl); break
      case 'w': g.lw = Math.abs(n(0)); break
      case 'gs': this.extGState(dictOf(this.lookup('ExtGState', a[0]))); break
      case 'scn': case 'SCN': {
        const last = a[a.length - 1]
        if (o.op === 'scn') this.white(a, g.cs)
        g[o.op === 'scn' ? 'fill' : 'stroke'] = last instanceof PDFName ? dictOf(this.lookup('Pattern', last)) ?? PDFDict.withContext(PDFContext.create()) : null
        break
      }
      case 'cs': g.fill = null; g.pale = false; g.cs = this.lookup('ColorSpace', a[0]) ?? a[0]; break
      case 'sc': g.fill = null; this.white(a, g.cs); break
      case 'g': case 'rg': case 'k': g.fill = null; this.white(a, N(o.op === 'g' ? 'DeviceGray' : o.op === 'rg' ? 'DeviceRGB' : 'DeviceCMYK')); break
      case 'CS': case 'SC': case 'G': case 'RG': case 'K': g.stroke = null; break
    }
  }
  private white(a: PDFObject[], cs: PDFObject | undefined) {
    const v = a.map(x => x instanceof PDFNumber ? x.asNumber() : NaN), kind = (cs instanceof PDFArray ? cs.lookup(0) : cs)?.toString() ?? ''
    this.gs.pale = v.length === 4 ? v.every(x => x <= 0.02) : /^\/(Device(Gray|RGB)|Cal(Gray|RGB)|ICCBased)$/.test(kind) && v.length > 0 && v.every(x => x >= 0.98)
  }
  /** Eintrag der Resources zu einem Namen */
  raw(kind: string, name: Obj | undefined): PDFObject | undefined { return name instanceof PDFName ? getDict(this.res, kind)?.get(name) : undefined }
  lookup(kind: string, name: Obj | undefined): PDFObject | undefined { const r = this.raw(kind, name); return r && this.res!.context.lookup(r) }
  private setFont(raw: PDFObject | undefined, size: number) {
    const d = raw && this.res?.context.lookup(raw)
    this.gs.fontObj = raw; this.gs.font = d instanceof PDFDict ? fontOf(d) : null; this.gs.size = size
  }
  private extGState(d: PDFDict | undefined) {
    const f = get(d, 'Font'), g = this.gs
    if (f instanceof PDFArray) { const s = f.lookup(1); this.setFont(f.get(0), s instanceof PDFNumber ? s.asNumber() : 0); g.fontName = '' }
    g.lw = getNum(d, 'LW') ?? g.lw; g.fa = getNum(d, 'ca') ?? g.fa; g.sa = getNum(d, 'CA') ?? g.sa
    const bm = get(d, 'BM'), mode = bm instanceof PDFArray ? items(bm)[0] : bm
    if (mode) g.blend = !(mode === N('Normal') || mode === N('Compatible'))
    const m = get(d, 'SMask')
    if (m instanceof PDFName) g.mask = null
    else if (m) {
      const form = getDict(dictOf(m), 'G'), b = numbers(get(form, 'BBox')), at = mul(asMat(get(form, 'Matrix')), g.ctm)
      g.mask = b?.length === 4 ? quad(at, b[0], b[1], b[2], b[3]) : quad(ID, -HUGE, -HUGE, HUGE, HUGE)
    }
  }
  /** Lage der Textzeile, wenn die Breiten nicht feststehen: ein Streifen über die ganze Länge */
  strip(): Quad[] {
    const g = this.gs, m = mul([g.size * g.th, 0, 0, g.size, 0, g.ts], mul(this.tm, g.ctm)), out: Quad[] = [], far = HUGE / Math.max(1e-3, Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]))
    if (this.loose === 'h' || !g.font?.vertical) out.push(quad(m, -far, -0.6, far, 1.3))
    if (this.loose === 'v' || g.font?.vertical) out.push(quad(m, -1.1, -far, 1.1, far))
    return out
  }
  /** Zeichen des Befehls Tj/TJ/'/" mit ihrer Lage (step muss vorher gelaufen sein); null, wenn sie nicht feststeht. upright: auch die von senkrechtem Satz, tx ist dann der Vorschub nach oben */
  show(o: Op, upright = false): Shown[] | null {
    const g = this.gs, last = o.args[o.args.length - 1], list = o.op === 'TJ' ? (last instanceof PDFArray ? last.asArray() : null) : [last]
    if (!list) throw new ContentError(o.op)
    const out: Shown[] = [], f = g.font
    const down = upright && !!f?.vertical
    let sure = !!f && (!f.unsure || down) && !this.loose
    for (const x of list) {
      if (x instanceof PDFNumber) { const num = x.asNumber(), tx = -num / 1000 * g.size * (down ? 1 : g.th); out.push({ tx, num }); this.move(tx, down); continue }
      if (!isText(x)) throw new ContentError(o.op)
      const codes = sure ? f!.codes(x.asBytes()) : null
      if (!codes) { sure = false; continue }
      for (const code of codes) {
        const [vy, dx, dy] = code.v ?? [0, 0, 0], ink = f!.ink?.(code)
        let x0 = -dx, x1 = code.w - dx, y0 = f!.desc - dy, y1 = f!.asc - dy
        // Zeichnet ein Type3-Zeichen weit über seinen Vorschub hinaus (etwa ein ganzes Wort), zählt die Zeichnung. Ein üblicher Überhang bleibt außer Betracht, sonst träfe ein Bereich die Nachbarn
        if (ink && (code.w < 0.02 || -ink.x0 > 0.35 || ink.x1 - code.w > 0.35)) { x0 = Math.min(x0, ink.x0); x1 = Math.max(x1, ink.x1); y0 = Math.min(y0, ink.y0); y1 = Math.max(y1, ink.y1) }
        const box = quad(mul([g.size * g.th, 0, 0, g.size, 0, g.ts], mul(this.tm, g.ctm)), x0, y0, x1, y1)
        const gap = g.tc + (code.word ? g.tw : 0), tx = down ? vy * g.size + gap : (code.w * g.size + gap) * g.th
        out.push({ tx, code, box }); this.move(tx, down)
      }
    }
    if (sure) return out
    this.loose = this.loose || (f?.vertical ? 'v' : 'h')
    return null
  }
  private move(t: number, down = false) { this.tm = mul([1, 0, 0, 1, down ? 0 : t, down ? t : 0], this.tm) }
}

// ---------------------------------------------------------------- Zeichen einer Seite
/** Glyphe mit Lage auf der Seite (Seitenkoordinaten, achsenparalleles umgebendes Rechteck) */
export interface Glyph extends Rect { uni: string; space: boolean; /** Umriss des Zeichenkastens: Anfang und Ende der Grundlinienseite, dann die Oberseite */ quad?: Quad }
export interface PlacedGlyph extends Glyph {
  quad: Quad; /** ohne sichtbare Farbe gezeichnet (Tr 3 und 7, Deckkraft 0) */ hidden: boolean
  /** in Weiß */ pale: boolean
  /** Stelle in der Zeichenreihenfolge: Nummer des Befehls, in Formularen je Ebene eine weitere */ at: number[]
}
export const MAX_DEPTH = 12
/** Höchstzahl gezeichneter Formulare je Durchgang: Ineinander geschachtelte Formulare vervielfachen sich sonst ins Unermessliche */
export const MAX_FORMS = 20_000
const MAX_GLYPHS = 2_000_000
export const SHOW = new Set(['Tj', 'TJ', "'", '"'])

/** Zeichen eines Inhaltsstroms in der Reihenfolge des Inhalts, auch aus Formular-XObjects; wo die Lage nicht feststeht, fehlen sie (lost erfährt davon) */
export function glyphsOf(bytes: Uint8Array, res: PDFDict | undefined, ctm: Mat = ID, lost?: (g: GS) => void): PlacedGlyph[] {
  const out: PlacedGlyph[] = [], active = new Set<PDFDict>()
  let ops = 0, forms = 0
  const run = (b: Uint8Array, r: PDFDict | undefined, gs: GS, depth: number, path: number[]) => {
    const m = new Machine(gs, r)
    for (const [i, o] of parseContent(b).entries()) {
      if (++ops > 5_000_000 || out.length > MAX_GLYPHS) throw new ContentError('size')
      m.step(o)
      const shown = SHOW.has(o.op) ? m.show(o, true) : [], at = [...path, i]
      if (!shown) lost?.(m.gs)
      for (const s of shown ?? []) {
        if (!s.code || !s.box) continue
        const x = boxOf(s.box)
        out.push({ x: x.x0, y: x.y0, w: x.x1 - x.x0, h: x.y1 - x.y0, uni: s.code.uni, space: s.code.word || /^[\s\xa0]+$/.test(s.code.uni), quad: s.box, hidden: unseen(m.gs), pale: m.gs.pale && m.gs.tr % 4 === 0, at })
      }
      if (o.op !== 'Do') continue
      const f = m.lookup('XObject', o.args[0])
      if (!(f instanceof PDFStream) || getName(f.dict, 'Subtype') !== 'Form' || depth >= MAX_DEPTH || active.has(f.dict)) continue
      if (++forms > MAX_FORMS) throw new ContentError('size')
      active.add(f.dict)
      run(streamBytes(f), getDict(f.dict, 'Resources') ?? r, { ...m.gs, ctm: mul(asMat(get(f.dict, 'Matrix')), m.gs.ctm) }, depth + 1, at)
      active.delete(f.dict)
    }
  }
  run(bytes, res, newGS(ctm), 0, [])
  return out
}
/** Ein Bild auf der Seite. solid: Es deckt alles darunter zu, begrenzt durch clip */
export interface Picture { quad: Quad; clip: Box | null; solid: boolean; at: number[] }
/** Alle Bilder in Zeichenreihenfolge, auch aus Formularen */
export function picturesOf(bytes: Uint8Array, res: PDFDict | undefined): Picture[] {
  const out: Picture[] = [], active = new Set<PDFDict>()
  let forms = 0
  const run = (b: Uint8Array, r: PDFDict | undefined, gs: GS, depth: number, path: number[], loose: boolean) => {
    const m = new Machine(gs, r), marks: boolean[] = []
    // Beschneidung: Nur ein einzelnes Rechteck entlang der Seitenkanten gilt als bekannt, sonst deckt das Bild nichts sicher zu
    let boxes: Box[] = [], other = false, clip = false
    for (const [i, o] of parseContent(b).entries()) {
      m.step(o)
      const n = o.args.map(x => x instanceof PDFNumber ? x.asNumber() : 0), g = m.gs, at = [...path, i]
      if (o.op === 're') { const q = quad(g.ctm, n[0], n[1], n[0] + n[2], n[1] + n[3]); boxes.push(boxOf(q)); if (!level(q)) other = true }
      else if (['m', 'l', 'c', 'v', 'y'].includes(o.op)) other = true
      else if (o.op === 'W' || o.op === 'W*') clip = true
      else if (/^([sSfFbB]\*?|n)$/.test(o.op)) { if (clip) g.clip = other || boxes.length !== 1 ? { x0: 0, y0: 0, x1: 0, y1: 0 } : meet(g.clip, boxes[0]); boxes = []; other = clip = false }
      else if (o.op === 'BDC') marks.push(o.args[0] === N('OC')); else if (o.op === 'BMC') marks.push(false); else if (o.op === 'EMC') marks.pop()
      else if (o.op === 'ET' && g.tr >= 4) g.clip = { x0: 0, y0: 0, x1: 0, y1: 0 }
      const x = o.op === 'Do' ? m.lookup('XObject', o.args[0]) : undefined, d = o.inline?.dict ?? (x instanceof PDFStream ? x.dict : undefined)
      if (!d) continue
      // Ebenen lassen sich ausschalten, dann läge offen, was darunter steht
      const free = loose || marks.includes(true) || d.has(N('OC')) || g.fa < 1 || g.blend || !!g.mask
      if (o.inline || getName(d, 'Subtype') === 'Image') out.push({ quad: quad(g.ctm, 0, 0, 1, 1), clip: g.clip, solid: !free && !['ImageMask', 'IM', 'SMask', 'Mask', 'SMaskInData'].some(k => { const v = get(d, k); return v !== undefined && v !== PDFBool.False && !(v instanceof PDFNumber && !v.asNumber()) }), at })
      else if (x instanceof PDFStream && getName(d, 'Subtype') === 'Form' && depth < MAX_DEPTH && !active.has(d) && ++forms < 2000) {
        const f = mul(asMat(get(d, 'Matrix')), g.ctm), bb = numbers(get(d, 'BBox')), q = bb?.length === 4 ? quad(f, bb[0], bb[1], bb[2], bb[3]) : null
        active.add(d)
        run(streamBytes(x), getDict(d, 'Resources') ?? r, { ...g, ctm: f, clip: !q ? g.clip : level(q) ? meet(g.clip, boxOf(q)) : { x0: 0, y0: 0, x1: 0, y1: 0 } }, depth + 1, at, free)
        active.delete(d)
      }
    }
  }
  run(bytes, res, newGS(), 0, [], false)
  return out
}
/** Läuft das Viereck entlang der Seitenkanten? */
export const level = (q: Quad) => { const s = (a: number, b: number) => Math.min(Math.abs(a), Math.abs(b)) <= 0.002 * Math.hypot(a, b); return s(q[2] - q[0], q[3] - q[1]) && s(q[6] - q[0], q[7] - q[1]) }
const holds = (p: Picture, x: number, y: number) => {
  if (p.clip && !(x >= p.clip.x0 && x <= p.clip.x1 && y >= p.clip.y0 && y <= p.clip.y1)) return false
  const q = p.quad, i = invert([q[2] - q[0], q[3] - q[1], q[6] - q[0], q[7] - q[1], q[0], q[1]])
  if (!i) return false
  const [u, v] = apply(i, x, y)
  return u >= 0 && u <= 1 && v >= 0 && v <= 1
}
/** Liegt das Zeichen ganz auf diesen Bildern? Scans bestehen oft aus Streifen, daher zählt jeder Punkt für sich */
export function onPictures(q: Quad, list: Picture[]): boolean {
  if (!list.length) return false
  const mx = (q[0] + q[4]) / 2, my = (q[1] + q[5]) / 2
  return [[mx, my], ...[0, 2, 4, 6].map(k => [mx + 0.8 * (q[k] - mx), my + 0.8 * (q[k + 1] - my)])].every(([x, y]) => list.some(p => holds(p, x, y)))
}
/** Wird a nach b gezeichnet? */
export const after = (a: number[], b: number[]) => { for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false }
/** Alle Zeichen der Seite in der Reihenfolge des Inhalts (ohne Anmerkungen); wirft ContentError, wenn der Inhalt nicht lesbar ist */
export function pageGlyphs(_doc: PDFDocument, page: PDFPage): Glyph[] {
  return glyphsOf(pageBytes(page), pageRes(page)).map(({ x, y, w, h, uni, space, quad }) => ({ x, y, w, h, uni, space, quad }))
}
// [/feature:pdfprotect]
