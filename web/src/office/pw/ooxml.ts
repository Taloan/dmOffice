// Verschlüsselung von .docx und .xlsx nach MS-OFFCRYPTO: Die Zip-Datei steckt als Strom „EncryptedPackage“ in einer CFB-Datei,
// „EncryptionInfo“ beschreibt das Verfahren. Gelesen werden „Agile“ (Office 2010 und neuer) und „Standard“ (Office 2007, AES);
// geschrieben wird immer Agile mit AES-256 und SHA-512.
import { hmac } from '@noble/hashes/hmac.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { cbcDecrypt, cbcEncrypt, concat, ecbDecrypt, randomBytes, same, segmentsDecrypt, zeroPad } from './aes.ts'
import { CFB_LIMITS, readCfb, writeCfb } from './cfb.ts'
import { PwError } from './errors.ts'

type Hash = (d: Uint8Array) => Uint8Array
const hashOf = (name: string): { fn: Hash; size: number } => {
  const h = { SHA1: [sha1, 20], SHA256: [sha256, 32], SHA384: [sha384, 48], SHA512: [sha512, 64] }[name.toUpperCase().replace('-', '')] as [Hash, number] | undefined
  if (!h) throw new PwError('unsupported')
  return { fn: h[0], size: h[1] }
}
const utf16 = (s: string) => { const b = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { b[i * 2] = s.charCodeAt(i) & 255; b[i * 2 + 1] = s.charCodeAt(i) >> 8 } return b }
const le32 = (n: number) => new Uint8Array([n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255])
const fromB64 = (s: string | undefined) => { if (!s) throw new PwError('broken'); try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)) } catch { throw new PwError('broken') } }
const toB64 = (d: Uint8Array) => { let s = ''; for (const b of d) s += String.fromCharCode(b); return btoa(s) }
const fit = (d: Uint8Array, n: number, fill = 0x36) => { if (d.length >= n) return d.slice(0, n); const o = new Uint8Array(n).fill(fill); o.set(d); return o }
/** Obergrenze für spinCount gegen Dateien, die mit riesigen Werten den Browser anhalten */
const MAX_SPIN = 10_000_000

export const OOXML_KEY = { input: [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79], value: [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e], key: [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6], hmacKey: [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6], hmacValue: [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33] }
const B = (a: number[]) => new Uint8Array(a)

/** Ist die CFB-Datei ein verschlüsseltes Office-Paket? */
export function isEncryptedPackage(d: Uint8Array): boolean {
  try { const f = readCfb(d, { ...CFB_LIMITS, file: Math.max(CFB_LIMITS.file, d.length) }); return !!f.read('EncryptionInfo') && f.names.includes('EncryptedPackage') } catch { return false }
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1]
const tagOf = (xml: string, name: string) => new RegExp(`<(?:[\\w]+:)?${name}\\b[^>]*>`).exec(xml)?.[0]

interface Agile { salt: Uint8Array; block: number; keyBits: number; hash: ReturnType<typeof hashOf>; chain: string
  pw: { spin: number; salt: Uint8Array; block: number; keyBits: number; hash: ReturnType<typeof hashOf>; verInput: Uint8Array; verValue: Uint8Array; keyValue: Uint8Array }
  hmacKey: Uint8Array; hmacValue: Uint8Array }

function parseAgile(info: Uint8Array): Agile {
  const xml = new TextDecoder().decode(info.subarray(8))
  const kd = tagOf(xml, 'keyData'), di = tagOf(xml, 'dataIntegrity'), ek = tagOf(xml, 'encryptedKey')
  if (!kd || !di || !ek) throw new PwError('unsupported')
  if (!/keyEncryptor[^>]*uri="http:\/\/schemas\.microsoft\.com\/office\/2006\/keyEncryptor\/password"/.test(xml)) throw new PwError('unsupported')
  const alg = (t: string) => { if (attr(t, 'cipherAlgorithm') !== 'AES' || attr(t, 'cipherChaining') !== 'ChainingModeCBC') throw new PwError('unsupported') }
  alg(kd); alg(ek)
  const keyBits = Number(attr(kd, 'keyBits')), block = Number(attr(kd, 'blockSize')), pkBits = Number(attr(ek, 'keyBits')), pBlock = Number(attr(ek, 'blockSize')), spin = Number(attr(ek, 'spinCount'))
  if (![128, 192, 256].includes(keyBits) || ![128, 192, 256].includes(pkBits) || block !== 16 || pBlock !== 16 || !(spin >= 0 && spin <= MAX_SPIN)) throw new PwError('unsupported')
  return {
    salt: fromB64(attr(kd, 'saltValue')), block, keyBits, hash: hashOf(attr(kd, 'hashAlgorithm') ?? ''), chain: 'CBC',
    pw: { spin, salt: fromB64(attr(ek, 'saltValue')), block: pBlock, keyBits: pkBits, hash: hashOf(attr(ek, 'hashAlgorithm') ?? ''), verInput: fromB64(attr(ek, 'encryptedVerifierHashInput')), verValue: fromB64(attr(ek, 'encryptedVerifierHashValue')), keyValue: fromB64(attr(ek, 'encryptedKeyValue')) },
    hmacKey: fromB64(attr(di, 'encryptedHmacKey')), hmacValue: fromB64(attr(di, 'encryptedHmacValue')),
  }
}

/** Hash über Salz und Passwort, spinCount-mal erneuert */
function spun(hash: ReturnType<typeof hashOf>, salt: Uint8Array, password: string, spin: number): Uint8Array {
  let h = hash.fn(concat(salt, utf16(password)))
  for (let i = 0; i < spin; i++) h = hash.fn(concat(le32(i), h))
  return h
}
const derive = (hash: ReturnType<typeof hashOf>, h: Uint8Array, block: Uint8Array, bits: number) => fit(hash.fn(concat(h, block)), bits / 8)
const ivOf = (hash: ReturnType<typeof hashOf>, salt: Uint8Array, block: Uint8Array | number) => fit(hash.fn(concat(salt, typeof block === 'number' ? le32(block) : block)), 16, 0x36)

function packageOf(f: ReturnType<typeof readCfb>): { info: Uint8Array; pkg: Uint8Array } {
  const info = f.read('EncryptionInfo'), pkg = f.read('EncryptedPackage')
  if (!info || !pkg || info.length < 8 || pkg.length < 8) throw new PwError('broken')
  return { info, pkg }
}
const SEGMENT = 4096
const sizeOf = (pkg: Uint8Array) => { const v = new DataView(pkg.buffer, pkg.byteOffset, pkg.byteLength); return v.getUint32(0, true) + v.getUint32(4, true) * 4294967296 }

/** Entschlüsselt ein verschlüsseltes Paket; wirft PwError („wrong“: falsches Passwort) */
export async function decryptOoxml(file: Uint8Array, password: string, limit = CFB_LIMITS.file): Promise<Uint8Array> {
  const f = readCfb(file, { ...CFB_LIMITS, file: limit }), { info, pkg } = packageOf(f)
  const major = info[0] | info[1] << 8, minor = info[2] | info[3] << 8
  const size = sizeOf(pkg), data = pkg.subarray(8)
  if (size > limit || size > data.length) throw new PwError(size > limit ? 'tooBig' : 'broken')
  if (major === 4 && minor === 4) {
    const a = parseAgile(info), p = a.pw
    const h = spun(p.hash, p.salt, password, p.spin), iv = p.salt.subarray(0, 16)
    const key = (b: number[]) => derive(p.hash, h, B(b), p.keyBits)
    if (p.verInput.length % 16 || p.verValue.length % 16 || p.keyValue.length % 16) throw new PwError('broken')
    const verifier = (await cbcDecrypt(key(OOXML_KEY.input), iv, p.verInput)).subarray(0, p.salt.length)
    const check = (await cbcDecrypt(key(OOXML_KEY.value), iv, p.verValue)).subarray(0, p.hash.size)
    if (!same(p.hash.fn(verifier), check)) throw new PwError('wrong')
    const secret = (await cbcDecrypt(key(OOXML_KEY.key), iv, p.keyValue)).subarray(0, a.keyBits / 8)
    // Unversehrtheit: HMAC über den ganzen Strom „EncryptedPackage“
    const hk = (await cbcDecrypt(secret, ivOf(a.hash, a.salt, B(OOXML_KEY.hmacKey)), a.hmacKey)).subarray(0, a.hash.size)
    const hv = (await cbcDecrypt(secret, ivOf(a.hash, a.salt, B(OOXML_KEY.hmacValue)), a.hmacValue)).subarray(0, a.hash.size)
    if (!same(hmac(a.hash.fn as never, hk, pkg), hv)) throw new PwError('broken')
    const cut = Math.ceil(size / 16) * 16
    if (cut > data.length) throw new PwError('broken')
    const out = await segmentsDecrypt(secret, i => ivOf(a.hash, a.salt, i), data.subarray(0, cut), SEGMENT)
    return out.slice(0, size)
  }
  if ((major === 2 || major === 3 || major === 4) && minor === 2) return decryptStandard(info, data, size, password)
  throw new PwError('unsupported')
}

/** Standard-Verschlüsselung (Office 2007): AES-ECB, SHA-1, 50 000 Runden */
async function decryptStandard(info: Uint8Array, data: Uint8Array, size: number, password: string): Promise<Uint8Array> {
  const v = new DataView(info.buffer, info.byteOffset, info.byteLength), flags = v.getUint32(4, true)
  if (!(flags & 0x24) || flags & 0x10) throw new PwError('unsupported') // fCryptoAPI und fAES müssen gesetzt sein, nicht fExternal
  const hsize = v.getUint32(8, true)
  if (hsize < 32 || 12 + hsize > info.length) throw new PwError('broken')
  const algId = v.getUint32(8 + 4 + 8, true), hashId = v.getUint32(8 + 4 + 12, true), keyBits = v.getUint32(8 + 4 + 16, true)
  if (hashId !== 0x8004 || ![0x660E, 0x660F, 0x6610].includes(algId) || keyBits !== { 0x660E: 128, 0x660F: 192, 0x6610: 256 }[algId]!) throw new PwError('unsupported')
  let p = 12 + hsize
  if (p + 4 > info.length) throw new PwError('broken')
  const saltSize = v.getUint32(p, true); p += 4
  if (saltSize !== 16 || p + 16 + 16 + 4 + 32 > info.length) throw new PwError('broken')
  const salt = info.subarray(p, p + 16), encVer = info.subarray(p + 16, p + 32), encHash = info.subarray(p + 36, p + 68)
  let h = sha1(concat(salt, utf16(password)))
  for (let i = 0; i < 50000; i++) h = sha1(concat(le32(i), h))
  const fin = sha1(concat(h, le32(0)))
  const x = (fill: number) => { const b = new Uint8Array(64).fill(fill); for (let i = 0; i < 20; i++) b[i] ^= fin[i]; return sha1(b) }
  const key = concat(x(0x36), x(0x5C)).subarray(0, keyBits / 8)
  const ver = await ecbDecrypt(key, encVer), vh = (await ecbDecrypt(key, encHash)).subarray(0, 20)
  if (!same(sha1(ver), vh)) throw new PwError('wrong')
  const cut = Math.ceil(size / 16) * 16
  if (cut > data.length) throw new PwError('broken')
  return (await ecbDecrypt(key, data.subarray(0, cut))).slice(0, size)
}

/** Verschlüsselt ein Zip-Paket (.docx, .xlsx) mit Passwort: Agile, AES-256, SHA-512, 100 000 Runden */
export async function encryptOoxml(zip: Uint8Array, password: string): Promise<Uint8Array> {
  const hash = hashOf('SHA512'), spin = 100000, keyBits = 256
  const keySalt = randomBytes(16), pwSalt = randomBytes(16), secret = randomBytes(32), verifier = randomBytes(16)
  const h = spun(hash, pwSalt, password, spin), key = (b: number[]) => derive(hash, h, B(b), keyBits)
  const encVerInput = await cbcEncrypt(key(OOXML_KEY.input), pwSalt, verifier)
  const encVerValue = await cbcEncrypt(key(OOXML_KEY.value), pwSalt, zeroPad(hash.fn(verifier), 16))
  const encKey = await cbcEncrypt(key(OOXML_KEY.key), pwSalt, secret)
  // Daten: Länge, dann Abschnitte zu 4096 Byte mit je eigenem IV
  const padded = zeroPad(zip, 16), body = new Uint8Array(8 + padded.length)
  new DataView(body.buffer).setUint32(0, zip.length, true); new DataView(body.buffer).setUint32(4, Math.floor(zip.length / 4294967296), true)
  for (let i = 0, n = 0; i < padded.length; i += SEGMENT, n++) body.set(await cbcEncrypt(secret, ivOf(hash, keySalt, n), padded.subarray(i, i + SEGMENT)), 8 + i)
  const hk = randomBytes(hash.size), mac = hmac(hash.fn as never, hk, body)
  const encHk = await cbcEncrypt(secret, ivOf(hash, keySalt, B(OOXML_KEY.hmacKey)), zeroPad(hk, 16)), encHv = await cbcEncrypt(secret, ivOf(hash, keySalt, B(OOXML_KEY.hmacValue)), zeroPad(mac, 16))
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password" xmlns:c="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate">`
    + `<keyData saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="${toB64(keySalt)}"/>`
    + `<dataIntegrity encryptedHmacKey="${toB64(encHk)}" encryptedHmacValue="${toB64(encHv)}"/>`
    + `<keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"><p:encryptedKey spinCount="${spin}" saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="${toB64(pwSalt)}" encryptedVerifierHashInput="${toB64(encVerInput)}" encryptedVerifierHashValue="${toB64(encVerValue)}" encryptedKeyValue="${toB64(encKey)}"/></keyEncryptor></keyEncryptors></encryption>`
  const x = new TextEncoder().encode(xml), info = new Uint8Array(8 + x.length)
  info.set([4, 0, 4, 0, 0x40, 0, 0, 0]); info.set(x, 8)
  return writeCfb([['EncryptionInfo', info], ['EncryptedPackage', body], ...dataSpaces()])
}

/** Die Beschreibung der Datenräume, die Office in verschlüsselten Dateien erwartet (feste Inhalte nach MS-OFFCRYPTO 2.3) */
function dataSpaces(): [string, Uint8Array][] {
  const lp = (s: string) => zeroPad(concat(le32(s.length * 2), utf16(s)), 4)
  const version = concat(lp('Microsoft.Container.DataSpaces'), le32(1), le32(1), le32(1))
  const comp = lp('EncryptedPackage'), space = lp('StrongEncryptionDataSpace')
  const entry = concat(le32(12 + comp.length + space.length), le32(1), le32(0), comp, space)
  const map = concat(le32(8), le32(1), entry)
  const info = concat(le32(8), le32(1), lp('StrongEncryptionTransform'))
  const head = concat(le32(0x58), le32(1), lp('{FF9A3F03-56EF-4613-BDD5-5A41C3D82A41}'), lp('Microsoft.Container.EncryptionTransform'), le32(1), le32(1), le32(1), le32(4), le32(0), le32(0), le32(0), le32(4))
  return [['\u0006DataSpaces/Version', version], ['\u0006DataSpaces/DataSpaceMap', map], ['\u0006DataSpaces/DataSpaceInfo/StrongEncryptionDataSpace', info], ['\u0006DataSpaces/TransformInfo/StrongEncryptionTransform/\u0006Primary', head]]
}
