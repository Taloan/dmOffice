// Zip lesen und schreiben (für Excel- und Word-Dateien) mit den Bordmitteln des Browsers (CompressionStream). Geht auch über http:// im Heimnetz.
import { type Limits, SheetError } from './notes.ts'

const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0 } return t })()
export function crc32(d: Uint8Array): number { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }

/** Durch einen Strom schicken; bricht ab, sobald mehr als max Bytes herauskommen. */
async function through(d: Uint8Array, s: CompressionStream | DecompressionStream, max: number): Promise<Uint8Array> {
  const reader = new Blob([d as BlobPart]).stream().pipeThrough(s as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader(), parts: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > max) { reader.cancel().catch(() => {}); throw new SheetError('tooBig') }
    parts.push(value)
  }
  const out = new Uint8Array(n); let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

export interface Zip {
  names: string[]; has(name: string): boolean; /** null: gibt es nicht */ read(name: string): Promise<Uint8Array | null>
}
export function openZip(d: Uint8Array, limits: Limits): Zip {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), bad = () => new SheetError('broken')
  let end = -1
  for (let i = d.length - 22; i >= 0 && i >= d.length - 22 - 65535; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break }
  if (end < 0) throw bad()
  const count = v.getUint16(end + 10, true), list = new Map<string, { method: number; flags: number; crc: number; packed: number; size: number; at: number }>()
  let p = v.getUint32(end + 16, true)
  if (count === 0xFFFF || count > limits.entries || p === 0xFFFFFFFF) throw new SheetError('tooBig')
  const text = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (p + 46 > d.length || v.getUint32(p, true) !== 0x02014b50) throw bad()
    const n = v.getUint16(p + 28, true), name = text.decode(d.subarray(p + 46, p + 46 + n)).replace(/\\/g, '/').replace(/^\//, '')
    // Doppelte Namen: Lesende Programme wählen verschieden, darum gar nicht erst öffnen
    if (list.has(name.toLowerCase())) throw bad()
    list.set(name.toLowerCase(), { flags: v.getUint16(p + 8, true), method: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true), packed: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) })
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  let left = limits.unpacked
  return {
    names: [...list.keys()], has: n => list.has(n.toLowerCase()),
    async read(name) {
      const e = list.get(name.toLowerCase())
      if (!e) return null
      if (e.flags & 1) throw new SheetError('password')
      if (e.size > left) throw new SheetError('tooBig')
      if (e.at + 30 > d.length || v.getUint32(e.at, true) !== 0x04034b50) throw bad()
      const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true), raw = d.subarray(from, from + e.packed)
      if (raw.length !== e.packed || (e.method !== 0 && e.method !== 8)) throw bad()
      let out: Uint8Array
      // Die Angabe der Größe kann falsch sein: gezählt wird, was wirklich herauskommt
      try { out = e.method ? await through(raw, new DecompressionStream('deflate-raw'), e.size) : raw } catch { throw bad() }
      if (out.length !== e.size || crc32(out) !== e.crc) throw bad()
      left -= out.length
      return out
    },
  }
}

export async function makeZip(files: [string, string | Uint8Array][]): Promise<Uint8Array> {
  const utf = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = []
  let at = 0
  for (const [name, body] of files) {
    const n = utf.encode(name), raw = typeof body === 'string' ? utf.encode(body) : body, packed = await through(raw, new CompressionStream('deflate-raw'), Infinity)
    const head = (sig: number, size: number, shift: number) => {
      const h = new Uint8Array(size + n.length), v = new DataView(h.buffer)
      v.setUint32(0, sig, true); v.setUint16(4 + shift, 20, true); v.setUint16(6 + shift, 0x0800, true); v.setUint16(8 + shift, 8, true)
      v.setUint16(12 + shift, 0x21, true) // 01.01.1980: kein Zeitstempel
      v.setUint32(14 + shift, crc32(raw), true); v.setUint32(18 + shift, packed.length, true); v.setUint32(22 + shift, raw.length, true); v.setUint16(26 + shift, n.length, true)
      h.set(n, size)
      return { h, v }
    }
    const local = head(0x04034b50, 30, 0), central = head(0x02014b50, 46, 2)
    central.v.setUint16(4, 20, true); central.v.setUint32(42, at, true)
    parts.push(local.h, packed); dir.push(central.h); at += local.h.length + packed.length
  }
  const size = dir.reduce((s, x) => s + x.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer)
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, dir.length, true); v.setUint16(10, dir.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true)
  const out = new Uint8Array(at + size + 22); let p = 0
  for (const x of [...parts, ...dir, end]) { out.set(x, p); p += x.length }
  return out
}
