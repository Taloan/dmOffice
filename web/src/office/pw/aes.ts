// AES über WebCrypto. Dort gibt es nur CBC mit Auffüllung; ECB und CBC ohne Auffüllung (wie Office sie braucht) werden darüber gebildet.
import { PwError } from './errors.ts'

const subtle = (): SubtleCrypto => { const s = globalThis.crypto?.subtle; if (!s) throw new PwError('unsupported'); return s }
const buf = (d: Uint8Array) => d as BufferSource
const key = (k: Uint8Array) => { if (![16, 24, 32].includes(k.length)) throw new PwError('broken'); return subtle().importKey('raw', buf(k), 'AES-CBC', false, ['encrypt', 'decrypt']) }
const xor = (a: Uint8Array, b: Uint8Array) => { for (let i = 0; i < 16; i++) a[i] ^= b[i] }

/** AES-ECB entschlüsseln (Länge ein Vielfaches von 16). CBC mit IV 0 liefert D(C[i]) ^ C[i-1]; ein angehängter, passend verschlüsselter Block erzeugt die gültige Auffüllung. */
export async function ecbDecrypt(k: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length % 16) throw new PwError('broken')
  if (!data.length) return new Uint8Array(0)
  const ck = await key(k), last = data.subarray(data.length - 16)
  const pad = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: buf(last) }, ck, new Uint8Array(0)))
  const all = new Uint8Array(data.length + 16); all.set(data); all.set(pad.subarray(0, 16), data.length)
  let out: Uint8Array
  try { out = new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, ck, all)) } catch { throw new PwError('broken') }
  for (let i = data.length - 16; i >= 16; i -= 16) for (let j = 0; j < 16; j++) out[i + j] ^= data[i - 16 + j]
  return out.subarray(0, data.length)
}
/** AES-ECB verschlüsseln: Block für Block mit IV 0 (selten und klein) */
export async function ecbEncrypt(k: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length % 16) throw new PwError('broken')
  const ck = await key(k), out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i += 16) out.set(new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, ck, buf(data.subarray(i, i + 16)))).subarray(0, 16), i)
  return out
}
/** AES-CBC ohne Auffüllung entschlüsseln */
export async function cbcDecrypt(k: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const out = await ecbDecrypt(k, data).then(x => x.slice())
  for (let i = 0; i < out.length; i += 16) xor(out.subarray(i, i + 16), i === 0 ? iv : data.subarray(i - 16, i))
  return out
}
/** Strom aus Abschnitten, jeder mit eigenem IV, in einem Zug entschlüsseln (Office: 4096 Byte je Abschnitt) */
export async function segmentsDecrypt(k: Uint8Array, ivOf: (i: number) => Uint8Array, data: Uint8Array, size: number): Promise<Uint8Array> {
  const out = (await ecbDecrypt(k, data)).slice()
  for (let i = 0; i < out.length; i += 16) xor(out.subarray(i, i + 16), i % size === 0 ? ivOf(i / size).subarray(0, 16) : data.subarray(i - 16, i))
  return out
}
/** AES-CBC ohne Auffüllung verschlüsseln (Länge ein Vielfaches von 16) */
export async function cbcEncrypt(k: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length % 16 || iv.length < 16) throw new PwError('broken')
  const r = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: buf(iv.subarray(0, 16)) }, await key(k), buf(data)))
  return r.subarray(0, data.length)
}
/** Auffüllen mit Nullen auf ein Vielfaches von n */
export function zeroPad(d: Uint8Array, n: number): Uint8Array {
  if (d.length % n === 0) return d
  const o = new Uint8Array(Math.ceil(d.length / n) * n); o.set(d); return o
}
export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))
export const concat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((s, x) => s + x.length, 0)); let a = 0; for (const x of p) { o.set(x, a); a += x.length } return o }
export const same = (a: Uint8Array, b: Uint8Array) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0 }
export { subtle }
