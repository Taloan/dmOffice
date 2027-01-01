// Zip auf der Ebene der Einträge: Rohdaten lesen und mit eigenen Rohdaten zusammensetzen (für verschlüsselte OpenDocument-Einträge).
import { crc32 } from '../xlsx/zip.ts'
import { PwError } from './errors.ts'

export interface RawEntry { name: string; method: number; /** Bytes wie in der Datei (komprimiert oder verschlüsselt) */ raw: Uint8Array; size: number }
export const ZIP_LIMITS = { entries: 5000, file: 50e6, unpacked: 300e6 }

export function listZip(d: Uint8Array, limits = ZIP_LIMITS): RawEntry[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), bad = () => new PwError('broken')
  if (d.length > limits.file) throw new PwError('tooBig')
  let end = -1
  for (let i = d.length - 22; i >= 0 && i >= d.length - 22 - 65535; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break }
  if (end < 0) throw bad()
  const count = v.getUint16(end + 10, true)
  let p = v.getUint32(end + 16, true)
  if (count > limits.entries || p === 0xFFFFFFFF) throw new PwError('tooBig')
  const out: RawEntry[] = [], seen = new Set<string>(), text = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (p + 46 > d.length || v.getUint32(p, true) !== 0x02014b50) throw bad()
    const n = v.getUint16(p + 28, true), name = text.decode(d.subarray(p + 46, p + 46 + n)).replace(/\\/g, '/').replace(/^\//, '')
    if (seen.has(name.toLowerCase())) throw bad()
    seen.add(name.toLowerCase())
    const method = v.getUint16(p + 10, true), packed = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true), at = v.getUint32(p + 42, true)
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
    if (name.endsWith('/')) continue
    if (at + 30 > d.length || v.getUint32(at, true) !== 0x04034b50 || (method !== 0 && method !== 8)) throw bad()
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true)
    if (from + packed > d.length) throw bad()
    out.push({ name, method, raw: d.subarray(from, from + packed), size })
  }
  return out
}

async function through(d: Uint8Array, s: CompressionStream | DecompressionStream, max: number): Promise<Uint8Array> {
  const reader = new Blob([d as BlobPart]).stream().pipeThrough(s as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader(), parts: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > max) { reader.cancel().catch(() => {}); throw new PwError('tooBig') }
    parts.push(value)
  }
  const out = new Uint8Array(n); let at = 0
  for (const x of parts) { out.set(x, at); at += x.length }
  return out
}
export const inflate = (d: Uint8Array, max = ZIP_LIMITS.unpacked) => through(d, new DecompressionStream('deflate-raw'), max)
export const deflate = (d: Uint8Array) => through(d, new CompressionStream('deflate-raw'), Infinity)

/** Zip aus Einträgen: stored = true schreibt die Bytes unverändert (für schon komprimierte oder verschlüsselte Daten) */
export function buildZip(files: { name: string; data: Uint8Array; method: 0 | 8; size: number; crc?: number }[]): Uint8Array {
  const utf = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = []
  let at = 0
  for (const f of files) {
    const n = utf.encode(f.name), crc = f.crc ?? crc32(f.data)
    const head = (sig: number, size: number, shift: number) => {
      const h = new Uint8Array(size + n.length), v = new DataView(h.buffer)
      v.setUint32(0, sig, true); v.setUint16(4 + shift, 20, true); v.setUint16(6 + shift, 0x0800, true); v.setUint16(8 + shift, f.method, true)
      v.setUint16(12 + shift, 0x21, true)
      v.setUint32(14 + shift, crc, true); v.setUint32(18 + shift, f.data.length, true); v.setUint32(22 + shift, f.size, true); v.setUint16(26 + shift, n.length, true)
      h.set(n, size)
      return { h, v }
    }
    const local = head(0x04034b50, 30, 0), central = head(0x02014b50, 46, 2)
    central.v.setUint16(4, 20, true); central.v.setUint32(42, at, true)
    parts.push(local.h, f.data); dir.push(central.h); at += local.h.length + f.data.length
  }
  const size = dir.reduce((s, x) => s + x.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer)
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, dir.length, true); v.setUint16(10, dir.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true)
  const out = new Uint8Array(at + size + 22); let p = 0
  for (const x of [...parts, ...dir, end]) { out.set(x, p); p += x.length }
  return out
}
