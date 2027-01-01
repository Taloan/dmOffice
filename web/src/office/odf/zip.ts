// OpenDocument-Dateien (.ods, .odt) sind Zip-Dateien, deren erster Eintrag „mimetype“ unkomprimiert sein muss; makeZip aus xlsx/zip.ts komprimiert alles.
import { crc32 } from '../xlsx/zip.ts'

async function deflate(raw: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader(), parts: Uint8Array[] = []
  let n = 0
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; parts.push(value) }
  const out = new Uint8Array(n); let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** mime steht als erster Eintrag und unkomprimiert in der Datei, die übrigen Teile sind komprimiert; Bilder (schon komprimiert) bleiben unkomprimiert */
export async function makeOdfZip(mime: string, files: [string, string | Uint8Array][]): Promise<Uint8Array> {
  const utf = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = []
  let at = 0
  const all: [string, string | Uint8Array][] = [['mimetype', mime], ...files]
  for (const [i, [name, body]] of all.entries()) {
    const n = utf.encode(name), raw = typeof body === 'string' ? utf.encode(body) : body
    const stored = i === 0 || /\.(png|jpe?g|gif|webp)$/i.test(name), packed = stored ? raw : await deflate(raw), method = stored ? 0 : 8
    const head = (sig: number, size: number, shift: number) => {
      const h = new Uint8Array(size + n.length), v = new DataView(h.buffer)
      v.setUint32(0, sig, true); v.setUint16(4 + shift, 20, true); v.setUint16(6 + shift, 0x0800, true); v.setUint16(8 + shift, method, true)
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

export const ODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet'
export const ODT_MIME = 'application/vnd.oasis.opendocument.text'

/** Art einer OpenDocument-Datei an den ersten Bytes: Der erste Eintrag heißt „mimetype“ und ist unkomprimiert. null: keine solche Datei */
export function odfKind(d: Uint8Array): 'ods' | 'odt' | null {
  if (d.length < 60 || d[0] !== 0x50 || d[1] !== 0x4B || d[2] !== 3 || d[3] !== 4) return null
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), n = v.getUint16(26, true), x = v.getUint16(28, true)
  if (v.getUint16(8, true) !== 0 || n !== 8 || String.fromCharCode(...d.subarray(30, 38)) !== 'mimetype') return null
  const m = new TextDecoder().decode(d.subarray(38 + x, 38 + x + 80))
  return m.startsWith(ODS_MIME) ? 'ods' : m.startsWith(ODT_MIME) ? 'odt' : null
}
