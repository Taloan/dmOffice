// Verschlüsselung von OpenDocument-Dateien (.odt, .ods) nach der Beschreibung in META-INF/manifest.xml.
// Gelesen werden: AES-CBC mit PBKDF2 (ODF 1.2 und neuer), AES-GCM mit PBKDF2 oder Argon2id (ODF 1.4, ganzes Paket in „encrypted-package“)
// und Blowfish im CFB-Modus (ODF 1.0 und 1.1). Geschrieben wird AES-256-CBC mit PBKDF2, das auch ältere Programme lesen.
import { argon2idAsync } from '@noble/hashes/argon2.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { crc32 } from '../xlsx/zip.ts'
import { makeOdfZip } from '../odf/zip.ts'
import { attrs } from '../odf/xml.ts'
import { cbcDecrypt, concat, randomBytes, same, subtle } from './aes.ts'
import { Blowfish } from './blowfish.ts'
import { PwError } from './errors.ts'
import { buildZip, deflate, inflate, listZip, type RawEntry, ZIP_LIMITS } from './zipraw.ts'

const utf8 = (s: string) => new TextEncoder().encode(s)
const fromB64 = (s: string | undefined) => { if (!s) throw new PwError('broken'); try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)) } catch { throw new PwError('broken') } }
const toB64 = (d: Uint8Array) => { let s = ''; for (const b of d) s += String.fromCharCode(b); return btoa(s) }
const local = (a: Record<string, string>, name: string) => { for (const k in a) if (k.endsWith(':' + name)) return a[k]; return undefined }
const MAX_PBKDF2 = 5_000_000, MAX_ARGON_MEM = 1024 * 1024, MAX_ARGON_PASSES = 32, MAX_ARGON_LANES = 32

interface Enc { alg: string; iv: Uint8Array; kdf: string; salt: Uint8Array; iter: number; keySize?: number; start: string; startSize?: number; sumType?: string; sum?: Uint8Array; argon?: { t: number; m: number; p: number }; size: number }
const text = new TextDecoder()

/** Einträge der Beschreibung, die verschlüsselt sind, mit ihren Angaben */
function manifestOf(xml: string): Map<string, Enc> {
  const out = new Map<string, Enc>()
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?file-entry\b([^>]*?)(?<!\/)>([\s\S]*?)<\/(?:[\w.-]+:)?file-entry>/g)) {
    const a = attrs(m[1]), path = local(a, 'full-path'), body = m[2]
    const ed = /<(?:[\w.-]+:)?encryption-data\b([^>]*)>/.exec(body)
    if (!path || !ed) continue
    const tag = (n: string) => { const x = new RegExp(`<(?:[\\w.-]+:)?${n}\\b([^>]*?)/?>`).exec(body); return x ? attrs(x[1]) : null }
    const alg = tag('algorithm'), kd = tag('key-derivation'), sk = tag('start-key-generation'), e = attrs(ed[1])
    if (!alg || !kd) throw new PwError('unsupported')
    const num = (x: string | undefined) => x === undefined ? undefined : Number(x)
    const kdf = (local(kd, 'key-derivation-name') ?? '').toLowerCase()
    out.set(path, {
      alg: (local(alg, 'algorithm-name') ?? '').toLowerCase(), iv: fromB64(local(alg, 'initialisation-vector')), kdf, salt: fromB64(local(kd, 'salt')),
      iter: Number(local(kd, 'iteration-count') ?? 1024), keySize: num(local(kd, 'key-size')), start: (sk ? local(sk, 'start-key-generation-name') ?? '' : 'sha1').toLowerCase(), startSize: sk ? num(local(sk, 'key-size')) : undefined,
      sumType: (local(e, 'checksum-type') ?? '').toLowerCase(), sum: local(e, 'checksum') ? fromB64(local(e, 'checksum')) : undefined,
      argon: kdf.includes('argon2id') ? { t: Number(local(kd, 'argon2-iterations')), m: Number(local(kd, 'argon2-memory')), p: Number(local(kd, 'argon2-lanes')) } : undefined,
      size: Number(local(a, 'size') ?? 0),
    })
  }
  return out
}

const manifestText = (list: RawEntry[], inflated: (e: RawEntry) => Promise<Uint8Array>) => { const e = list.find(x => x.name === 'META-INF/manifest.xml'); return e ? inflated(e).then(d => text.decode(d)) : Promise.resolve('') }
const plain = (e: RawEntry, max = ZIP_LIMITS.unpacked) => e.method === 8 ? inflate(e.raw, max) : Promise.resolve(e.raw)

/** Ist die Zip-Datei eine OpenDocument-Datei mit verschlüsselten Einträgen? */
export async function odfEncrypted(d: Uint8Array): Promise<boolean> {
  try {
    const xml = await manifestText(listZip(d), plain)
    return /<(?:[\w.-]+:)?encryption-data\b/.test(xml)
  } catch { return false }
}

async function derive(e: Enc, password: string, cache: Map<string, Uint8Array>): Promise<Uint8Array> {
  const sha256Start = e.start.includes('sha256')
  if (!sha256Start && !e.start.includes('sha1')) throw new PwError('unsupported')
  const start = sha256Start ? sha256(utf8(password)) : sha1(utf8(password))
  const size = e.alg.includes('aes128') ? 16 : e.alg.includes('aes192') ? 24 : e.alg.includes('aes256') ? 32 : e.alg.includes('blowfish') ? 16 : 0
  const keyLen = e.keySize ?? size
  if (!size || !keyLen || keyLen > 64) throw new PwError('unsupported')
  const id = [e.kdf, toB64(e.salt), e.iter, e.argon ? `${e.argon.t}/${e.argon.m}/${e.argon.p}` : '', keyLen, sha256Start].join('|')
  const hit = cache.get(id)
  if (hit) return hit
  let key: Uint8Array
  if (e.argon) {
    const { t, m, p } = e.argon
    if (!(t >= 1 && t <= MAX_ARGON_PASSES && m >= 8 && m <= MAX_ARGON_MEM && p >= 1 && p <= MAX_ARGON_LANES)) throw new PwError('unsupported')
    key = await argon2idAsync(start, e.salt, { t, m, p, dkLen: keyLen, maxmem: m * 1024 * 2 + 1e7 })
  } else if (e.kdf.includes('pbkdf2')) {
    if (!(e.iter >= 1 && e.iter <= MAX_PBKDF2)) throw new PwError('unsupported')
    const k = await subtle().importKey('raw', start as BufferSource, 'PBKDF2', false, ['deriveBits'])
    key = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt: e.salt as BufferSource, iterations: e.iter }, k, keyLen * 8))
  } else throw new PwError('unsupported')
  cache.set(id, key)
  return key
}

/** Entschlüsselt die Bytes eines Eintrags (noch komprimiert); wirft „wrong“ bei falschem Passwort */
async function decryptEntry(raw: Uint8Array, e: Enc, password: string, cache: Map<string, Uint8Array>): Promise<Uint8Array> {
  const key = await derive(e, password, cache)
  let data: Uint8Array
  if (e.alg.includes('aes') && e.alg.includes('gcm')) {
    // ODF 1.4: IV, Chiffretext, Tag (16 Byte)
    const body = raw.length > 12 && same(raw.subarray(0, 12), e.iv.subarray(0, 12)) ? raw.subarray(12) : raw
    try { data = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: e.iv as BufferSource }, await subtle().importKey('raw', key as BufferSource, 'AES-GCM', false, ['decrypt']), body as BufferSource)) } catch { throw new PwError('wrong') }
    return data
  }
  if (e.alg.includes('aes') && e.alg.includes('cbc')) {
    if (raw.length % 16 || e.iv.length !== 16) throw new PwError('broken')
    data = await cbcDecrypt(key, e.iv, raw)
  } else if (e.alg.includes('blowfish')) {
    if (e.iv.length !== 8) throw new PwError('broken')
    data = new Blowfish(key).cfbDecrypt(e.iv, raw)
  } else throw new PwError('unsupported')
  // Prüfsumme über die ersten 1024 Byte der (komprimierten) Daten
  if (!e.sum) throw new PwError('unsupported')
  const hash = e.sumType?.includes('sha256') ? sha256 : e.sumType?.includes('sha1') ? sha1 : null
  if (!hash) throw new PwError('unsupported')
  // Bei kurzen Einträgen kann die Auffüllung (PKCS7) in der Prüfsumme stehen oder nicht
  const pad = data.length ? data[data.length - 1] : 0, stripped = pad >= 1 && pad <= 16 && pad <= data.length ? data.subarray(0, data.length - pad) : data
  if (!same(hash(data.subarray(0, 1024)), e.sum) && !same(hash(stripped.subarray(0, 1024)), e.sum)) throw new PwError('wrong')
  return data
}

/** Inhalt des Eintrags nach dem Entschlüsseln: komprimiert, sonst unverändert (Größe nach der Beschreibung) */
async function unpack(data: Uint8Array, size: number): Promise<Uint8Array> {
  // Auffüllung nach W3C XML Encryption: Nur das letzte Byte nennt die Länge, die übrigen Füllbytes sind beliebig
  const pad = data.length ? data[data.length - 1] : 0
  const stripped = pad >= 1 && pad <= 16 && pad <= data.length ? data.subarray(0, data.length - pad) : null
  for (const d of stripped ? [stripped, data] : [data]) {
    try { return await inflate(d) } catch (e) { if (e instanceof PwError && e.code === 'tooBig') throw e }
  }
  if (size && data.length === size) return data
  if (stripped && stripped.length === size) return stripped
  throw new PwError('broken')
}

/** Entschlüsselte OpenDocument-Datei: eine gewöhnliche Zip-Datei ohne Verschlüsselung. Wirft PwError („wrong“: falsches Passwort) */
export async function decryptOdf(d: Uint8Array, password: string): Promise<Uint8Array> {
  const list = listZip(d), xml = await manifestText(list, plain), enc = manifestOf(xml), cache = new Map<string, Uint8Array>()
  if (!enc.size) return d
  const whole = list.find(e => e.name === 'encrypted-package')
  if (whole && enc.has('encrypted-package')) {
    const e = enc.get('encrypted-package')!, inner = await unpack(await decryptEntry(whole.raw, e, password, cache), e.size)
    return inner
  }
  const out: { name: string; data: Uint8Array }[] = []
  let mime = ''
  for (const e of list) {
    if (e.name === 'META-INF/manifest.xml') continue
    const x = enc.get(e.name)
    const bytes = x ? await unpack(await decryptEntry(e.raw, x, password, cache), x.size) : await plain(e)
    if (e.name === 'mimetype') mime = text.decode(bytes)
    else out.push({ name: e.name, data: bytes })
  }
  if (!mime) throw new PwError('broken')
  const cleaned = xml.replace(/<(?:[\w.-]+:)?encryption-data\b[\s\S]*?<\/(?:[\w.-]+:)?encryption-data>/g, '')
  return makeOdfZip(mime, [...out.map(o => [o.name, o.data] as [string, Uint8Array]), ['META-INF/manifest.xml', cleaned]])
}

/** Verschlüsselt eine OpenDocument-Datei (Zip) mit Passwort: AES-256-CBC, PBKDF2 mit 100 000 Runden */
export async function encryptOdf(zip: Uint8Array, password: string): Promise<Uint8Array> {
  const list = listZip(zip), xmlEntry = list.find(e => e.name === 'META-INF/manifest.xml')
  if (!xmlEntry) throw new PwError('broken')
  let xml = text.decode(await plain(xmlEntry))
  const salt = randomBytes(16), iter = 100000
  const start = sha256(utf8(password))
  const base = await subtle().importKey('raw', start as BufferSource, 'PBKDF2', false, ['deriveBits'])
  const key = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt: salt as BufferSource, iterations: iter }, base, 256))
  const ck = await subtle().importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt'])
  const files: { name: string; data: Uint8Array; method: 0 | 8; size: number; crc?: number }[] = []
  for (const e of list) {
    if (e.name === 'mimetype' || e.name === 'META-INF/manifest.xml') {
      if (e.name === 'mimetype') files.push({ name: e.name, data: e.raw, method: e.method as 0 | 8, size: e.size })
      continue
    }
    const content = await plain(e), packed = await deflate(content), iv = randomBytes(16), sum = sha256(packed.subarray(0, 1024))
    const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, ck, packed as BufferSource))
    files.push({ name: e.name, data: cipher, method: 0, size: cipher.length })
    const info = `<manifest:encryption-data manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" manifest:checksum="${toB64(sum)}">`
      + `<manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" manifest:initialisation-vector="${toB64(iv)}"/>`
      + `<manifest:start-key-generation manifest:start-key-generation-name="http://www.w3.org/2000/09/xmldsig#sha256" manifest:key-size="32"/>`
      + `<manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:iteration-count="${iter}" manifest:salt="${toB64(salt)}" manifest:key-size="32"/></manifest:encryption-data>`
    const esc = e.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`<manifest:file-entry\\b([^>]*manifest:full-path="${esc}"[^>]*?)\\s*(?:/>|>\\s*</manifest:file-entry>)`)
    if (!re.test(xml)) throw new PwError('broken')
    xml = xml.replace(re, (_m, a: string) => `<manifest:file-entry ${a.trim().replace(/\s*manifest:size="[^"]*"/, '')} manifest:size="${content.length}">${info}</manifest:file-entry>`)
  }
  // Der Eintrag der Beschreibung selbst bleibt unverschlüsselt, an letzter Stelle wie bei LibreOffice
  const man = new TextEncoder().encode(xml)
  files.push({ name: 'META-INF/manifest.xml', data: await deflate(man), method: 8, size: man.length, crc: crc32(man) })
  return buildZip(files.map(f => f.name === 'mimetype' ? { ...f, size: f.data.length } : f))
}
void concat
