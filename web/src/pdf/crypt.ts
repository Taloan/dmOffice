// [feature:pdfprotect]
// Passwortschutz von PDF-Dateien (Standard-Handler, ISO 32000-1/-2 Abschnitt 7.6): entschlüsseln, mit AES-256 schützen, mit demselben Schutz wieder schreiben.
// pdf-lib kann verschlüsselte Dateien nicht laden, liefert hier aber Zerleger und Schreiber. Reine Logik ohne Browser; Schlüssel und Passwort bleiben im Speicher.
import {
  PDFArray, PDFBool, PDFCatalog, PDFContext, PDFDict, pdfDocEncodingDecode, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFObject, PDFObjectParser, PDFObjectStreamParser, PDFParser,
  PDFRawStream, PDFRef, PDFStream, PDFString, PDFWriter,
} from 'pdf-lib'
import { cbcDecrypt, cbcEncrypt, concat, ecbEncrypt, randomBytes, same, subtle } from '../office/pw/aes.ts'
import { PwError } from '../office/pw/errors.ts'

export interface Protection {
  dict: unknown; key: Uint8Array; id: Uint8Array
  owner: boolean
  /** Ändern erlaubt */
  modify: boolean
  /** Öffnen ohne Passwort möglich */
  open: boolean
  method: string
}

const N = (s: string) => PDFName.of(s)
const buf = (d: Uint8Array) => d as BufferSource
const latin = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s }
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))
const hexString = (b: Uint8Array) => { let s = ''; for (const x of b) s += HEX[x]; return PDFHexString.of(s) }
const isString = (o: unknown): o is PDFString | PDFHexString => o instanceof PDFString || o instanceof PDFHexString
/** Bytes einer Zeichenkette. pdf-lib stolpert über Leerraum in <…> und über „\“ vor CR LF, beides ist erlaubt. */
const stringBytes = (o: PDFString | PDFHexString) => o instanceof PDFHexString
  ? PDFHexString.of(o.asString().replace(/[^0-9a-f]/gi, '')).asBytes()
  : PDFString.of(o.asString().replace(/\\(\r\n|[^])/g, (m, c) => c === '\r\n' ? '' : m)).asBytes()

// ---------------------------------------------------------------- MD5 und RC4 (gibt es in WebCrypto nicht)
const ROT = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const SIN = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0)
export function md5(d: Uint8Array): Uint8Array {
  const all = new Uint8Array(((d.length + 72) >> 6) << 6), v = new DataView(all.buffer), h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]
  all.set(d); all[d.length] = 0x80
  v.setUint32(all.length - 8, d.length << 3, true); v.setUint32(all.length - 4, d.length >>> 29, true)
  for (let p = 0; p < all.length; p += 64) {
    let [a, b, c, e] = h
    for (let i = 0; i < 64; i++) {
      const q = i >> 4
      const f = q === 0 ? (b & c) | (~b & e) : q === 1 ? (e & b) | (~e & c) : q === 2 ? b ^ c ^ e : c ^ (b | ~e)
      const g = q === 0 ? i : q === 1 ? (5 * i + 1) & 15 : q === 2 ? (3 * i + 5) & 15 : (7 * i) & 15
      const x = (a + f + SIN[i] + v.getInt32(p + g * 4, true)) | 0, r = ROT[q * 4 + (i & 3)]
      a = e; e = c; c = b; b = (b + ((x << r) | (x >>> (32 - r)))) | 0
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + e) | 0
  }
  const out = new DataView(new ArrayBuffer(16)); h.forEach((x, i) => out.setInt32(i * 4, x, true))
  return new Uint8Array(out.buffer)
}
export function rc4(key: Uint8Array, d: Uint8Array): Uint8Array {
  const s = new Uint8Array(256), out = new Uint8Array(d.length)
  for (let i = 0; i < 256; i++) s[i] = i
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t }
  for (let n = 0, i = 0, j = 0; n < d.length; n++) { i = (i + 1) & 255; const t = s[i]; j = (j + t) & 255; s[i] = s[j]; s[j] = t; out[n] = d[n] ^ s[(s[i] + t) & 255] }
  return out
}
/** AES-128-CBC für kurze Werte: Dort hat jedes Objekt seinen eigenen Schlüssel, und ihn an WebCrypto zu übergeben dauert viel länger als das Rechnen. Daten mit voller Blocklänge, ohne Auffüllung. */
const twice = (a: number) => ((a << 1) ^ ((a >> 7) * 0x11b)) & 255
const times = (a: number, b: number) => { let r = 0; for (; b; b >>= 1, a = twice(a)) if (b & 1) r ^= a; return r }
const SBOX = new Uint8Array(256), UNSBOX = new Uint8Array(256)
for (let i = 0, p = 1, q = 1; i < 255; i++) { // p läuft über alle Werte, q ist jeweils der Kehrwert
  p ^= twice(p); q = times(q, 0xf6)
  SBOX[p] = q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4) ^ 0x63
}
SBOX[0] = 0x63; SBOX.forEach((x, i) => { UNSBOX[x] = i })
const [M9, M11, M13, M14] = [9, 11, 13, 14].map(f => Uint8Array.from({ length: 256 }, (_, i) => times(i, f)))
export function aes128(key: Uint8Array, iv: Uint8Array, d: Uint8Array, encrypt: boolean): Uint8Array {
  const w = new Uint8Array(176), out = new Uint8Array(d.length), s = new Uint8Array(16), t = new Uint8Array(16)
  w.set(key)
  for (let i = 16, rc = 1; i < 176; i += 4) {
    const g = i % 16 === 0
    for (let j = 0; j < 4; j++) w[i + j] = w[i + j - 16] ^ (g ? SBOX[w[i - 4 + (j + 1) % 4]] ^ (j ? 0 : rc) : w[i + j - 4])
    if (g) rc = twice(rc)
  }
  const add = (r: number) => { for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i] }
  let prev = iv
  for (let at = 0; at < d.length; at += 16) {
    s.set(d.subarray(at, at + 16))
    if (encrypt) {
      for (let i = 0; i < 16; i++) s[i] ^= prev[i]
      add(0)
      for (let r = 1; r <= 10; r++) {
        for (let i = 0; i < 16; i++) t[i] = SBOX[s[(i * 5) & 15]]
        if (r === 10) s.set(t)
        else for (let i = 0; i < 16; i++) { const c = i & 12, a = t[i], b = t[c | (i + 1) & 3]; s[i] = twice(a ^ b) ^ b ^ t[c | (i + 2) & 3] ^ t[c | (i + 3) & 3] }
        add(r)
      }
    } else {
      for (let r = 10; r > 0; r--) {
        add(r); t.set(s)
        if (r < 10) for (let i = 0; i < 16; i++) { const c = i & 12; t[i] = M14[s[i]] ^ M11[s[c | (i + 1) & 3]] ^ M13[s[c | (i + 2) & 3]] ^ M9[s[c | (i + 3) & 3]] }
        for (let i = 0; i < 16; i++) s[(i * 5) & 15] = UNSBOX[t[i]]
      }
      add(0)
      for (let i = 0; i < 16; i++) s[i] ^= prev[i]
    }
    out.set(s, at); prev = (encrypt ? out : d).subarray(at, at + 16)
  }
  return out
}

// ---------------------------------------------------------------- Datei zerlegen
/** Objekt- oder XRef-Strom, den der Zerleger von pdf-lib nicht sofort auspacken soll */
class Held extends PDFObject {
  readonly stream: PDFRawStream
  constructor(stream: PDFRawStream) { super(); this.stream = stream }
}
type Trailer = PDFContext['trailerInfo']
const ends = (b: Uint8Array, at: number) => /^[\0\t\n\f\r ]*endstream/.test(latin(b.subarray(at, at + 24)))
function numbers(b: Uint8Array): Map<string, number[]> {
  const out = new Map<string, number[]>()
  for (let i = find(b, ' obj', 0); i >= 0; i = find(b, ' obj', i + 4)) {
    const ref = /(\d+)\s+(\d+)$/.exec(latin(b.subarray(Math.max(0, i - 20), i))), n = /^\s*(\d+)\s*endobj/.exec(latin(b.subarray(i + 4, i + 44)))
    if (ref && n) { const k = +ref[1] + ' ' + +ref[2]; out.set(k, [...out.get(k) ?? [], +n[1]]) }
  }
  return out
}
class Reader extends PDFParser {
  /** Alle Definitionen in der Reihenfolge der Datei: Bei Änderungen am Dateiende gewinnt die spätere */
  readonly log: [PDFRef, PDFObject][] = []
  /** Anfang der Ströme, deren Länge woanders steht */
  readonly starts = new Map<PDFObject, number>()
  trailer: Trailer = {}
  at = -1
  /** Zahlen, die als eigenes Objekt dastehen (Längen von Strömen), je Verweis alle Stände */
  private sizes?: Map<string, number[]>
  readonly ctx: PDFContext
  private readonly whole: Uint8Array
  constructor(bytes: Uint8Array) {
    super(bytes, 5000)
    this.whole = bytes
    const c = this.ctx = this.context, assign = c.assign.bind(c)
    c.assign = (ref, o) => { this.log.push([ref, o]); assign(ref, o) }
    // Nur ganze Zuweisungen gelten: pdf-lib „repariert“ sonst Root, solange der Katalog noch in einem Objektstrom steckt
    Object.defineProperty(c, 'trailerInfo', { configurable: true, get: () => ({ ...this.trailer }), set: (t: Trailer) => { this.trailer = t } })
  }
  protected findEndOfStreamFallback(pos: Parameters<PDFObjectParser['findEndOfStreamFallback']>[0]): number {
    const at = this.at = this.bytes.offset(), b = this.whole
    // Erst der Länge folgen: Ein unverpackt eingebettetes PDF enthält selbst „endstream“ und „1 0 obj“ und überschriebe sonst Objekte dieser Datei
    this.bytes.moveTo(pos.offset)
    const len = this.parseDict().get(N('Length'))
    if (len instanceof PDFRef) {
      this.sizes ??= numbers(b)
      for (const n of this.sizes.get(len.objectNumber + ' ' + len.generationNumber) ?? []) if (ends(b, at + n)) {
        this.bytes.moveTo(at + n); this.skipWhitespaceAndComments(); this.matchKeyword([...'endstream'].map(c => c.charCodeAt(0)))
        return at + n
      }
    }
    this.bytes.moveTo(at)
    return super.findEndOfStreamFallback(pos)
  }
  protected parseDictOrStream(): PDFDict | PDFStream {
    const o = super.parseDictOrStream()
    if (!(o instanceof PDFRawStream)) return o
    if (this.at >= 0) this.starts.set(o, this.at)
    this.at = -1
    const type = o.dict.get(N('Type'))
    if (type === N('XRef')) { const t = this.trailer, g = (k: string) => o.dict.get(N(k)); this.trailer = { Root: g('Root') ?? t.Root, Encrypt: g('Encrypt') ?? t.Encrypt, Info: g('Info') ?? t.Info, ID: g('ID') ?? t.ID } }
    return type === N('XRef') || type === N('ObjStm') ? new Held(o) as unknown as PDFStream : o
  }
}
interface Entry { ref: PDFRef; obj: PDFObject; /** stand in einem Objektstrom, ist also nicht einzeln verschlüsselt */ inner: boolean }
type Look = (o: PDFObject | undefined) => PDFObject | undefined
interface File { ctx: PDFContext; trailer: Trailer; objs: Map<number, Entry>; look: Look; /** Objektströme (nach Entschlüsselung) und wahre Stromlängen einarbeiten */ expand: (open?: (s: PDFRawStream, ref: PDFRef) => Promise<PDFRawStream>) => Promise<void> }

async function readFile(bytes: Uint8Array): Promise<File> {
  const r = new Reader(bytes)
  await r.parseDocument()
  const { ctx, trailer } = r, objs = new Map<number, Entry>()
  const look: Look = o => {
    if (!(o instanceof PDFRef)) return o
    const e = objs.get(o.objectNumber)
    return e ? e.ref === o ? e.obj : undefined : ctx.lookup(o)
  }
  /** Steht die Länge als Verweis da, sucht pdf-lib „endstream“ und verschluckt dabei Datenbytes, die wie ein Zeilenende aussehen. Verschlüsselte Daten vertragen das nicht. */
  const exact = (s: PDFRawStream) => {
    const at = r.starts.get(s), len = look(s.dict.get(N('Length')))
    if (at === undefined || !(len instanceof PDFNumber)) return s
    const end = at + len.asNumber()
    return end >= at && ends(bytes, end) ? PDFRawStream.of(s.dict, bytes.subarray(at, end)) : s
  }
  // Je Objektnummer gilt nur die letzte Definition (auch über Generationen hinweg, sonst schriebe pdf-lib eine falsche XRef-Tabelle)
  const put = (ref: PDFRef, obj: PDFObject, inner: boolean) => { if (ref.objectNumber > 0) objs.set(ref.objectNumber, { ref, obj, inner }) }
  const expand: File['expand'] = async open => {
    ctx.assign = (ref, o) => put(ref, o, true)
    for (const [ref, o] of r.log) {
      if (!(o instanceof Held)) put(ref, o, false)
      else if (o.stream.dict.get(N('Type')) === N('ObjStm')) { const s = exact(o.stream); await PDFObjectStreamParser.forStream(open ? await open(s, ref) : s).parseIntoContext() }
    }
    for (const e of objs.values()) {
      if (e.obj instanceof PDFRawStream) e.obj = exact(e.obj)
      if (e.obj instanceof PDFInvalidObject) { const d = new Uint8Array(e.obj.sizeInBytes()); e.obj.copyBytesInto(d, 0); if (!/[^\0\t\n\f\r ]/.test(latin(d))) e.obj = ctx.obj(null) } // „5 0 obj endobj“ bedeutet null; die Nummer bleibt belegt, falls etwas darauf zeigt
    }
    if (!(look(trailer.Root) instanceof PDFDict)) {
      const root = [...objs.values()].reverse().find(e => e.obj instanceof PDFCatalog)
      if (!root) throw new PwError('broken')
      trailer.Root = root.ref
    }
  }
  return { ctx, trailer, objs, look, expand }
}
/** Schreibt die Objekte ohne Objektströme */
function writeFile(f: File, trailer: Trailer): Promise<Uint8Array> {
  const c = PDFContext.create()
  for (const e of f.objs.values()) c.assign(e.ref, e.obj)
  c.trailerInfo = trailer
  return PDFWriter.forContext(c, 5000).serializeToBuffer()
}

// ---------------------------------------------------------------- Ist die Datei verschlüsselt?
function find(b: Uint8Array, word: string, from: number, step: 1 | -1 = 1): number {
  const c = [...word].map(x => x.charCodeAt(0))
  for (let i = from; i >= 0 && i < b.length; i += step) if (b[i] === c[0] && c.every((x, k) => b[i + k] === x)) return i
  return -1
}
function dictAt(b: Uint8Array, at: number): PDFDict | null {
  try { const o = PDFObjectParser.forBytes(b.subarray(at), PDFContext.create()).parseObject(); return o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : null } catch { return null }
}
/** Trailer an einer Stelle: XRef-Tabelle mit „trailer“ dahinter oder XRef-Strom */
function trailerAt(b: Uint8Array, at: number): PDFDict | null {
  const head = latin(b.subarray(at, at + 64)), m = /^\s*\d+\s+\d+\s+obj/.exec(head)
  if (m) { const d = dictAt(b, at + m[0].length); return d?.get(N('Type')) === N('XRef') ? d : null }
  if (!/^\s*xref/.test(head)) return null
  const t = find(b, 'trailer', at)
  return t < 0 ? null : dictAt(b, t + 7)
}
const marked = (d: PDFDict) => { const e = d.get(N('Encrypt')); return e instanceof PDFRef || e instanceof PDFDict }
/** Günstig: folgt nur den Trailern. „Encrypt“ in Texten oder in angehängten Dateien zählt nicht. */
export function isEncrypted(bytes: Uint8Array): boolean {
  const s = find(bytes, 'startxref', bytes.length - 9, -1), base = Math.max(0, find(bytes.subarray(0, 4096), '%PDF-', 0))
  const todo = s < 0 ? [] : [parseInt(latin(bytes.subarray(s + 9, s + 40)))], seen = new Set<number>()
  let known = false
  while (todo.length && seen.size < 500) {
    const at = todo.shift()!
    if (!(at >= 0) || seen.has(at)) continue
    seen.add(at)
    const d = trailerAt(bytes, at) ?? (base ? trailerAt(bytes, at + base) : null) // Müll vor %PDF- verschiebt die Angaben
    if (!d) continue
    if (marked(d)) return true
    if (d.has(N('Root'))) known = true
    for (const k of ['XRefStm', 'Prev']) { const p = d.get(N(k)); if (p instanceof PDFNumber) todo.push(p.asNumber()) }
  }
  if (known) return false
  // Kaputte Verweise: alle Trailer der Datei ansehen
  for (let i = find(bytes, 'trailer', 0); i >= 0; i = find(bytes, 'trailer', i + 7)) { const d = dictAt(bytes, i + 7); if (d && marked(d)) return true }
  for (let i = find(bytes, '/XRef', 0); i >= 0; i = find(bytes, '/XRef', i + 5)) {
    const from = Math.max(0, i - 2048), o = find(bytes.subarray(from, i), 'obj', i - from - 1, -1), d = o < 0 ? null : dictAt(bytes, from + o + 3)
    if (d?.get(N('Type')) === N('XRef') && marked(d)) return true
  }
  return false
}

// ---------------------------------------------------------------- Encrypt-Wörterbuch
type Method = 'none' | 'rc4' | 'aes128' | 'aes256'
interface Scheme {
  v: number; r: number; p: number; o: Uint8Array; u: Uint8Array; oe: Uint8Array; ue: Uint8Array
  /** Metadaten des Dokuments verschlüsselt */
  meta: boolean
  /** mögliche Schlüssellängen in Byte, wahrscheinlichste zuerst (Angaben in freier Wildbahn sind oft falsch, die Passwortprüfung entscheidet) */
  lengths: number[]
  stm: Method; str: Method; eff: Method; named: (n: string) => Method
}
function scheme(d: PDFDict): Scheme {
  const num = (x: PDFDict, k: string) => { const n = x.get(N(k)); return n instanceof PDFNumber ? n.asNumber() : undefined }
  const bin = (k: string, len: number) => { const s = d.get(N(k)); return isString(s) ? stringBytes(s).subarray(0, len) : new Uint8Array(0) }
  const name = (k: string) => { const n = d.get(N(k)); return n instanceof PDFName ? n.decodeText() : undefined }
  const v = num(d, 'V') ?? 0, r = num(d, 'R') ?? 0, p = num(d, 'P'), five = v === 5
  if (name('Filter') !== 'Standard' || ![1, 2, 4, 5].includes(v) || !(five ? [5, 6] : [2, 3, 4]).includes(r)) throw new PwError('unsupported')
  const o = bin('O', five ? 48 : 32), u = bin('U', five ? 48 : 32), oe = bin('OE', 32), ue = bin('UE', 32)
  if (p === undefined || o.length < (five ? 48 : 32) || u.length < (five ? 48 : r === 2 ? 32 : 16) || (five && (oe.length < 32 || ue.length < 32))) throw new PwError('broken')
  const cf = d.get(N('CF')), filter = (n: string) => { const f = cf instanceof PDFDict ? cf.get(N(n)) : undefined; return f instanceof PDFDict ? f : undefined }
  const named = (n: string): Method => {
    if (n === 'Identity') return 'none'
    const f = filter(n), cfm = f?.get(N('CFM'))
    if (!f) throw new PwError('broken')
    if (five ? cfm === N('AESV3') : cfm === N('AESV2')) return five ? 'aes256' : 'aes128'
    if (!five && cfm === N('V2')) return 'rc4'
    throw new PwError('unsupported')
  }
  const sm = name('StmF') ?? 'Identity', tm = name('StrF') ?? 'Identity', old = v < 4
  const bytes = (n?: number) => n === undefined ? [] : [n < 40 ? n : n >> 3] // manche Programme schreiben Byte statt Bit
  const lengths = [...(v === 4 ? [16] : v === 1 ? [5] : []), ...bytes(num(d, 'Length')), ...(v === 4 ? bytes(num(filter(sm) ?? filter(tm) ?? d, 'Length')) : []), 5]
  return {
    v, r, p, o, u, oe, ue, named, meta: old || d.get(N('EncryptMetadata')) !== PDFBool.False,
    lengths: [...new Set(lengths)].filter(n => n >= 5 && n <= 16),
    stm: old ? 'rc4' : named(sm), str: old ? 'rc4' : named(tm), eff: old ? 'rc4' : named(name('EFF') ?? sm),
  }
}
const METHOD: Record<Method, (key: Uint8Array) => string> = { none: () => '', rc4: k => 'RC4-' + k.length * 8, aes128: () => 'AES-128', aes256: () => 'AES-256' }
/** Eigenständige Kopie ohne Verweise in die Datei */
function copy(o: PDFObject | undefined, look: Look, ctx: PDFContext, depth = 0): PDFObject {
  const x = look(o)
  if (depth > 8) throw new PwError('broken')
  if (x instanceof PDFDict) { const d = ctx.obj({}); for (const [k, v] of x.entries()) d.set(k, copy(v, look, ctx, depth + 1)); return d }
  if (x instanceof PDFArray) return ctx.obj(x.asArray().map(v => copy(v, look, ctx, depth + 1)))
  return x ?? ctx.obj(null)
}

// ---------------------------------------------------------------- Passwörter
const PAD = Uint8Array.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a'.match(/../g)!, x => parseInt(x, 16))
const NONE = new Uint8Array(0)
const unique = (l: Uint8Array[]) => l.filter((x, i) => l.findIndex(y => same(x, y)) === i)
const utf8 = (s: string) => new TextEncoder().encode(s).subarray(0, 127)
/** SASLprep (RFC 4013), soweit es Zeichen abbildet: Sonderleerzeichen, unsichtbare Zeichen, NFKC */
const prep = (s: string) => s.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ').replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/g, '').normalize('NFKC')
let docEnc: Map<string, number> | undefined
/** Schreibweisen des Passworts: erst die der Norm, dann die, die Programme daran vorbei benutzen */
function spellings(pw: string, five: boolean): Uint8Array[] {
  if (five) return unique([utf8(prep(pw)), utf8(pw), utf8(pw.normalize('NFC'))])
  docEnc ??= new Map(Array.from({ length: 256 }, (_, i): [string, number] => [pdfDocEncodingDecode(Uint8Array.of(i)), i]).filter(([c]) => c !== '\ufffd'))
  const doc = [...pw.normalize('NFC')].map(c => docEnc!.get(c))
  return unique([...(doc.some(x => x === undefined) ? [] : [Uint8Array.from(doc as number[])]), new TextEncoder().encode(pw)])
}
/** Verfahren 2 (Schlüssel aus dem Benutzerpasswort) samt Prüfung nach 4/5/6 */
function legacyUser(pw: Uint8Array, s: Scheme, id: Uint8Array, n: number): Uint8Array | null {
  const p = new DataView(new ArrayBuffer(4)); p.setInt32(0, s.p | 0, true)
  let k = md5(concat(pw.subarray(0, 32), PAD.subarray(0, Math.max(0, 32 - pw.length)), s.o, new Uint8Array(p.buffer), id, s.r >= 4 && !s.meta ? new Uint8Array(4).fill(255) : NONE))
  if (s.r === 2) { k = k.subarray(0, n); return same(rc4(k, PAD), s.u) ? k : null }
  for (let i = 0; i < 50; i++) k = md5(k.subarray(0, n))
  k = k.subarray(0, n)
  let x = md5(concat(PAD, id))
  for (let i = 0; i < 20; i++) x = rc4(k.map(b => b ^ i), x)
  return same(x, s.u.subarray(0, 16)) ? k : null
}
/** Verfahren 7: Aus dem Besitzerpasswort wird das (aufgefüllte) Benutzerpasswort */
function legacyOwner(pw: Uint8Array, s: Scheme, id: Uint8Array, n: number): Uint8Array | null {
  let k = md5(concat(pw.subarray(0, 32), PAD.subarray(0, Math.max(0, 32 - pw.length)))), x = s.o
  if (s.r === 2) return legacyUser(rc4(k.subarray(0, n), x), s, id, n)
  for (let i = 0; i < 50; i++) k = md5(k)
  k = k.subarray(0, n)
  for (let i = 19; i >= 0; i--) x = rc4(k.map(b => b ^ i), x)
  return legacyUser(x, s, id, n)
}
const sha = async (bits: number, d: Uint8Array) => new Uint8Array(await subtle().digest('SHA-' + bits, buf(d)))
/** Hash für R5 (SHA-256) und R6 (Verfahren 2.B) */
async function hash5(r: number, pw: Uint8Array, salt: Uint8Array, u: Uint8Array): Promise<Uint8Array> {
  let k = await sha(256, concat(pw, salt, u))
  if (r === 5) return k
  for (let i = 0, last = 0; i < 64 || last > i - 32; i++) {
    const one = concat(pw, k, u), many = new Uint8Array(one.length * 64)
    for (let j = 0; j < 64; j++) many.set(one, j * one.length)
    const e = await cbcEncrypt(k.subarray(0, 16), k.subarray(16, 32), many)
    k = await sha([256, 384, 512][e.subarray(0, 16).reduce((a, b) => a + b, 0) % 3], e) // 256 ≡ 1 (mod 3): Quersumme genügt
    last = e[e.length - 1]
  }
  return k.subarray(0, 32)
}
async function newKey(pw: Uint8Array, s: Scheme, owner: boolean): Promise<Uint8Array | null> {
  const own = owner ? s.o : s.u, u = owner ? s.u : NONE
  if (!same(await hash5(s.r, pw, own.subarray(32, 40), u), own.subarray(0, 32))) return null
  return cbcDecrypt(await hash5(s.r, pw, own.subarray(40, 48), u), new Uint8Array(16), owner ? s.oe : s.ue)
}
async function fileKey(password: string, s: Scheme, id: Uint8Array, owner: boolean): Promise<Uint8Array | null> {
  for (const pw of spellings(password, s.v === 5)) {
    if (s.v === 5) { const k = await newKey(pw, s, owner); if (k) return k; continue }
    for (const n of s.lengths) {
      const k = (owner ? legacyOwner : legacyUser)(pw, s, id, n)
      if (k) return s.v === 4 && n < 16 ? concat(k, new Uint8Array(16 - n)) : k // V4 rechnet immer mit 128 Bit
    }
  }
  return null
}

// ---------------------------------------------------------------- Objekte ver- und entschlüsseln
/** Filter oder ihre Angaben als Liste (einzeln oder als Feld erlaubt) */
const listOf = (d: PDFDict, k: string, look: Look): (PDFObject | undefined)[] => { const x = look(d.get(N(k))); return x instanceof PDFArray ? x.asArray().map(look) : x ? [x] : [] }
/** Nimmt den Filter „Crypt“ aus einem Strom und nennt den Namen des Verfahrens (pdf-lib kennt ihn nicht, in einer offenen Datei hat er nichts zu suchen) */
function takeCrypt(d: PDFDict, look: Look): string | undefined {
  const filters = listOf(d, 'Filter', look), parms = listOf(d, 'DecodeParms', look), i = filters.indexOf(N('Crypt'))
  if (i < 0) return undefined
  const own = parms[i], name = own instanceof PDFDict ? look(own.get(N('Name'))) : undefined
  filters.splice(i, 1); parms.splice(i, 1)
  for (const [k, l] of [['Filter', filters], ['DecodeParms', parms]] as const) if (l.length) d.set(N(k), d.context.obj(l.map(o => o ?? null))); else d.delete(N(k))
  return name instanceof PDFName ? name.decodeText() : 'Identity'
}
/** Läuft über alle Wörterbücher und Felder unterhalb eines Objekts, ohne Verweisen zu folgen */
function walk(o: PDFObject, visit: (c: PDFDict | PDFArray) => void) {
  const todo = [o]
  while (todo.length) {
    const x = todo.pop()!, c = x instanceof PDFStream ? x.dict : x
    if (!(c instanceof PDFDict || c instanceof PDFArray)) continue
    visit(c)
    for (const v of c instanceof PDFDict ? c.values() : c.asArray()) if (v instanceof PDFDict || v instanceof PDFArray) todo.push(v)
  }
}
/** Nummern der eingebetteten Dateien (nur nötig, wenn für Anhänge ein eigenes Verfahren gilt) */
function embedded(f: File): Set<number> {
  const out = new Set<number>()
  for (const e of f.objs.values()) {
    if (e.obj instanceof PDFStream && e.obj.dict.get(N('Type')) === N('EmbeddedFile')) out.add(e.ref.objectNumber)
    walk(e.obj, d => { const ef = d instanceof PDFDict ? f.look(d.get(N('EF'))) : undefined; if (ef instanceof PDFDict) for (const v of ef.values()) if (v instanceof PDFRef) out.add(v.objectNumber) })
  }
  return out
}
interface Text { d: Uint8Array; put: (d: Uint8Array) => void }
/** Auffüllung abnehmen. Falsche kommt vor, die Daten stimmen trotzdem. */
const unpad = (x: Uint8Array) => { const n = x[x.length - 1]; return n >= 1 && n <= 16 && x.subarray(-n).every(b => b === n) ? x.subarray(0, -n) : x }
function short(key: Uint8Array, d: Uint8Array, encrypt: boolean): Uint8Array {
  if (!encrypt) return d.length < 32 ? NONE : unpad(aes128(key, d, d.subarray(16, d.length & ~15), false))
  const iv = randomBytes(16), x = new Uint8Array((d.length & ~15) + 16).fill(16 - (d.length & 15)); x.set(d)
  return concat(iv, aes128(key, iv, x, true))
}
/** Viele kurze Werte mit demselben Schlüssel in einem Aufruf, einzeln kostet jeder einen WebCrypto-Aufruf. CBC erlaubt das: Vor jedem Wert steht ein Block Zufall, dessen Verschlüsselung ist der (nicht vorhersagbare) IV dieses Werts. */
async function bulk(raw: Uint8Array, list: Text[], encrypt: boolean) {
  const size = (d: Uint8Array) => encrypt ? 32 + (d.length & ~15) : d.length < 32 ? 0 : d.length & ~15 // leere Werte stehen ohne oder nur mit IV da
  const all = new Uint8Array(list.reduce((n, t) => n + size(t.d), 0))
  let at = 0
  for (const { d } of list) {
    const n = size(d)
    if (encrypt) { all.set(randomBytes(16), at); all.fill(16 - (d.length & 15), at + 16, at + n); all.set(d, at + 16) } else all.set(d.subarray(0, n), at)
    at += n
  }
  const out = await (encrypt ? cbcEncrypt(raw, randomBytes(16), all) : cbcDecrypt(raw, new Uint8Array(16), all))
  at = 0
  for (const { d, put } of list) {
    const n = size(d), x = out.subarray(encrypt ? at : Math.min(at + 16, at + n), at + n)
    put(encrypt ? x : unpad(x))
    at += n
  }
}
/** Schlüssel eines Objekts bei RC4 und AES-128 (Verfahren 1) */
const objectKey = (key: Uint8Array, { objectNumber: n, generationNumber: g }: PDFRef, aes: boolean) => md5(concat(key, Uint8Array.of(n, n >> 8, n >> 16, g, g >> 8), aes ? Uint8Array.of(0x73, 0x41, 0x6c, 0x54) : NONE)).subarray(0, Math.min(16, key.length + 5))
type Run = (m: Method, d: Uint8Array) => Promise<Uint8Array>
/** Rechnet Daten eines Objekts um; der Schlüssel hängt bei RC4 und AES-128 von der Objektnummer ab */
function runner(key: Uint8Array, ref: PDFRef, encrypt: boolean, shared: { ck?: Promise<CryptoKey> }): Run {
  return async (m, d) => {
    if (m === 'none') return d
    if (m === 'rc4') return rc4(objectKey(key, ref, false), d)
    const raw = m === 'aes256' ? key : objectKey(key, ref, true), load = () => subtle().importKey('raw', buf(raw), 'AES-CBC', false, ['encrypt', 'decrypt']), k = await (m === 'aes256' ? shared.ck ??= load() : load())
    if (encrypt) { const iv = randomBytes(16); return concat(iv, new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv }, k, buf(d)))) }
    const iv = d.subarray(0, 16), body = d.subarray(16, 16 + (Math.max(0, d.length - 16) & ~15))
    if (!body.length) return NONE // leere Werte stehen ohne oder nur mit IV da
    try { return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: buf(iv) }, k, buf(body))) } catch { return cbcDecrypt(raw, iv, body) } // falsche Auffüllung kommt vor, die Daten stimmen trotzdem
  }
}
/** PDFium (Chrome) schreibt Metadaten offen, auch wenn EncryptMetadata das Gegenteil sagt. Entschlüsselt wären sie Datenmüll. */
const openMeta = (s: PDFRawStream) => s.dict.get(N('Type')) === N('Metadata') && /<\?xpacket|<x:xmpmeta|<rdf:RDF/.test(latin(s.contents.subarray(0, 1024)))
/** used sammelt die Verfahren, die einzelne Ströme selbst nennen */
async function convert(f: File, s: Scheme, key: Uint8Array, encrypt: boolean, used?: Set<string>) {
  const root = f.look(f.trailer.Root), metaRef = root instanceof PDFDict ? root.get(N('Metadata')) : undefined
  const files = s.eff === s.stm ? undefined : embedded(f), shared = {}
  let jobs: Promise<unknown>[] = [], texts: Text[] = []
  /** Bündel begrenzen: nach Anzahl und Größe, sonst steht alles zugleich mehrfach im Speicher */
  const send = () => { for (let i = 0, from = 0, n = 0; i < texts.length; i++) { n += texts[i].d.length; if (i - from >= 5000 || n > 4e6 || i === texts.length - 1) { jobs.push(bulk(key, texts.slice(from, i + 1), encrypt)); from = i + 1; n = 0 } } texts = [] }
  const flush = async (max: number) => { if (jobs.length > max) { const j = jobs; jobs = []; await Promise.all(j) } }
  for (const e of f.objs.values()) {
    if (e.obj instanceof PDFStream) {
      const st = e.obj as PDFRawStream, crypt = takeCrypt(st.dict, f.look), plainMeta = !s.meta && e.ref === metaRef
      const m = crypt !== undefined && !encrypt ? s.named(crypt) : plainMeta || (!encrypt && openMeta(st)) ? 'none' : files?.has(e.ref.objectNumber) ? s.eff : s.stm
      if (crypt !== undefined && m !== 'none') used?.add(crypt)
      if (encrypt && plainMeta) { // Die Norm verlangt für offene Metadaten zusätzlich den Filter Crypt/Identity
        const c = st.dict.context, fi = listOf(st.dict, 'Filter', f.look), pa = listOf(st.dict, 'DecodeParms', f.look)
        st.dict.set(N('Filter'), c.obj(['Crypt', ...fi])); st.dict.set(N('DecodeParms'), c.obj([{ Type: 'CryptFilterDecodeParms', Name: 'Identity' }, ...fi.map((_, i) => pa[i] ?? null)]))
      }
      if (m !== 'none') jobs.push(runner(key, e.ref, encrypt, shared)(m, st.contents).then(d => { e.obj = PDFRawStream.of(st.dict, d) }))
    }
    if (!e.inner && s.str !== 'none') {
      const own = s.str === 'aes256' ? undefined : objectKey(key, e.ref, s.str === 'aes128')
      const turn = (o: PDFObject, put: (n: PDFObject) => void) => { if (isString(o)) { const d = stringBytes(o); if (own && (s.str === 'rc4' || d.length <= 4096)) put(hexString(s.str === 'rc4' ? rc4(own, d) : short(own, d, encrypt))); else if (own) jobs.push(runner(key, e.ref, encrypt, shared)(s.str, d).then(x => put(hexString(x)))); else texts.push({ d, put: x => put(hexString(x)) }) } }
      turn(e.obj, o => { e.obj = o })
      walk(e.obj, c => {
        if (c instanceof PDFArray) c.asArray().forEach((o, i) => turn(o, x => c.set(i, x)))
        // Contents einer Unterschrift ist nie verschlüsselt (ISO 32000-2, 7.6.2); eine Anmerkung (Subtype) mit ByteRange ist keine
        else for (const [k, o] of c.entries()) if (k !== N('Contents') || !c.has(N('ByteRange')) || c.has(N('Subtype'))) turn(o, x => c.set(k, x))
      })
      if (texts.length >= 5000) send()
    }
    await flush(500)
  }
  send()
  await flush(0)
}

// ---------------------------------------------------------------- Öffentliche Funktionen
/** Alles, was nicht schon ein verständlicher Fehler ist, heißt: Datei beschädigt */
const guard = async <T>(run: () => Promise<T>): Promise<T> => { try { return await run() } catch (e) { throw e instanceof PwError ? e : new PwError('broken') } }

/** Entschlüsselt; wirft PwError 'wrong' | 'unsupported' | 'broken' */
export const decryptPdf = (bytes: Uint8Array, password: string): Promise<{ data: Uint8Array; prot: Protection }> => guard(async () => {
  const f = await readFile(bytes), { Encrypt, ID } = f.trailer, enc = f.look(Encrypt)
  if (!(enc instanceof PDFDict)) throw new PwError('broken')
  const dict = copy(enc, f.look, PDFContext.create()) as PDFDict, s = scheme(dict), ids = f.look(ID), id0 = ids instanceof PDFArray ? f.look(ids.asArray()[0]) : undefined
  const id = isString(id0) ? stringBytes(id0) : NONE
  const full = await fileKey(password, s, id, true), key = full ?? await fileKey(password, s, id, false)
  if (!key) throw new PwError('wrong')
  const open = password === '' || !!await fileKey('', s, id, false)
  const used = new Set<string>(), packed = new Set<string>(), stmF = dict.get(N('StmF'))
  await f.expand(async (st, ref) => {
    const crypt = takeCrypt(st.dict, f.look), m = crypt === undefined ? s.stm : s.named(crypt)
    if (m !== 'none') packed.add(crypt ?? (stmF instanceof PDFName ? stmF.decodeText() : ''))
    return PDFRawStream.of(st.dict, await runner(key, ref, false, {})(m, st.contents))
  })
  if (Encrypt instanceof PDFRef) f.objs.delete(Encrypt.objectNumber)
  await convert(f, s, key, false, used)
  // Geschrieben wird später ohne Objektströme und ohne Verfahren je Strom. Was nur dadurch geschützt war, stünde dann offen da: Das Verfahren gilt deshalb künftig für alles. StmF und StrF gehen nicht in den Schlüssel ein.
  const one = [...used][0], text = [...packed][0] ?? one
  if (s.stm === 'none' && one) dict.set(N('StmF'), N(one))
  if (s.str === 'none' && text) dict.set(N('StrF'), N(text))
  const now = scheme(dict), main = [now.stm, now.eff, now.str].find(m => m !== 'none') ?? 'none'
  return {
    data: await writeFile(f, { ...f.trailer, Encrypt: undefined }),
    prot: { dict, key, id, owner: !!full, modify: !!full || (s.p & 8) !== 0, open, method: METHOD[main](key) },
  }
})

async function readPlain(bytes: Uint8Array): Promise<File> {
  const f = await readFile(bytes)
  if (f.trailer.Encrypt) throw new PwError('unsupported') // doppelt verschlüsseln geht nicht
  await f.expand()
  return f
}
async function writeProtected(f: File, dict: PDFDict, key: Uint8Array, id: Uint8Array): Promise<Uint8Array> {
  const s = scheme(dict), { ctx, trailer, objs } = f
  let max = 0
  const add = (obj: PDFObject) => { const ref = PDFRef.of(++max); objs.set(max, { ref, obj, inner: false }); return ref }
  for (const [n, e] of objs) {
    max = Math.max(max, n); e.inner = false
    if (e.obj instanceof PDFInvalidObject) throw new PwError('broken') // unlesbares Objekt stünde offen in der geschützten Datei
  }
  // Zeichenketten im Trailer selbst würden offen geschrieben
  if (trailer.Root instanceof PDFDict) trailer.Root = add(trailer.Root)
  if (trailer.Info && !(trailer.Info instanceof PDFRef)) trailer.Info = trailer.Info instanceof PDFDict ? add(trailer.Info) : undefined
  const root = f.look(trailer.Root)
  if (s.v === 5 && root instanceof PDFDict) { // Der Schreiber von pdf-lib gibt 1.7 an; AES-256 (R6) ist dort Adobes Erweiterung 8
    const ext = f.look(root.get(N('Extensions'))), d = ext instanceof PDFDict ? ext : ctx.obj({}), adbe = f.look(d.get(N('ADBE')))
    const level = adbe instanceof PDFDict ? f.look(adbe.get(N('ExtensionLevel'))) : undefined
    if (!(adbe instanceof PDFArray) && !(level instanceof PDFNumber && level.asNumber() >= 8)) d.set(N('ADBE'), ctx.obj({ BaseVersion: '1.7', ExtensionLevel: 8 }))
    if (d !== ext) root.set(N('Extensions'), d)
  }
  await convert(f, s, key, true)
  const Encrypt = add(copy(dict, o => o, ctx))
  return writeFile(f, { ...trailer, Encrypt, ID: ctx.obj([hexString(id), hexString(randomBytes(16))]) })
}

/** AES-256 (V5/R6) mit Öffnen-Passwort. Alle Rechte sind erlaubt: Wer öffnen kann, darf alles, Verbote wären nur eine Bitte an das Leseprogramm. */
export const encryptPdf = (bytes: Uint8Array, password: string): Promise<Uint8Array> => guard(async () => {
  const pw = utf8(prep(password)), P = -4
  if (!pw.length) throw new PwError('wrong') // ohne Passwort wäre es kein Schutz
  const f = await readPlain(bytes), key = randomBytes(32), us = randomBytes(16), os = randomBytes(16), zero = new Uint8Array(16)
  const u = concat(await hash5(6, pw, us.subarray(0, 8), NONE), us), o = concat(await hash5(6, pw, os.subarray(0, 8), u), os)
  const perms = concat(Uint8Array.of(P & 255, 255, 255, 255, 255, 255, 255, 255, 0x54, 0x61, 0x64, 0x62), randomBytes(4)) // Rechte, „T“ (Metadaten verschlüsselt), „adb“
  const dict = f.ctx.obj({
    Filter: 'Standard', V: 5, R: 6, Length: 256, P, EncryptMetadata: true, StmF: 'StdCF', StrF: 'StdCF', CF: { StdCF: { CFM: 'AESV3', AuthEvent: 'DocOpen', Length: 32 } },
    U: hexString(u), O: hexString(o), Perms: hexString(await ecbEncrypt(key, perms)),
    UE: hexString(await cbcEncrypt(await hash5(6, pw, us.subarray(8), NONE), zero, key)), OE: hexString(await cbcEncrypt(await hash5(6, pw, os.subarray(8), u), zero, key)),
  })
  const ids = f.look(f.trailer.ID), id0 = ids instanceof PDFArray ? f.look(ids.asArray()[0]) : undefined, id = isString(id0) ? stringBytes(id0) : NONE
  return writeProtected(f, dict, key, id.length ? id : randomBytes(16))
})

/** Mit demselben Schutz wieder schreiben: gleiches Encrypt-Wörterbuch, gleicher Schlüssel, gleiche ID; Passwörter und Rechte bleiben */
export const reencryptPdf = (bytes: Uint8Array, prot: Protection): Promise<Uint8Array> => guard(async () => {
  if (!(prot.dict instanceof PDFDict)) throw new PwError('broken')
  return writeProtected(await readPlain(bytes), prot.dict, prot.key, prot.id)
})
// [/feature:pdfprotect]
