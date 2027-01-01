// Blowfish im 8-Bit-CFB-Modus: nur zum Lesen alter OpenDocument-Dateien (ODF 1.0 und 1.1, LibreOffice mit „ODF 1.0/1.1“).
// Die Anfangswerte (P-Feld und vier S-Boxen) sind die Nachkommastellen von Pi in Hexadezimal; sie werden beim ersten Gebrauch berechnet.
let tables: { P: Uint32Array; S: Uint32Array } | null = null

/** Pi mit n Hex-Nachkommastellen (Machin: Pi = 16·atan(1/5) − 4·atan(1/239)) in Festkomma */
function piHex(n: number): bigint {
  const bits = BigInt(4 * (n + 16)), one = 1n << bits
  const atanInv = (x: bigint): bigint => {
    const x2 = x * x
    let term = one / x, sum = term, k = 1n, sign = -1n
    while (term > 0n) { term /= x2; k += 2n; sum += sign * (term / k); sign = -sign }
    return sum
  }
  const pi = 16n * atanInv(5n) - 4n * atanInv(239n)
  return (pi >> 64n) & ((1n << BigInt(4 * n)) - 1n) // Nachkommastellen ohne die Schutzstellen und ohne die „3“
}

function init() {
  if (tables) return tables
  const words = 18 + 1024, frac = piHex(words * 8 + 2) >> 8n // zwei Stellen mehr als nötig, dann abschneiden
  const hex = frac.toString(16).padStart(words * 8, '0')
  const all = new Uint32Array(words)
  for (let i = 0; i < words; i++) all[i] = parseInt(hex.slice(i * 8, i * 8 + 8), 16) >>> 0
  tables = { P: all.slice(0, 18), S: all.slice(18) }
  return tables
}

export class Blowfish {
  private P: Uint32Array; private S: Uint32Array
  constructor(key: Uint8Array) {
    const t = init(); this.P = t.P.slice(); this.S = t.S.slice()
    if (!key.length || key.length > 56) throw new Error('key')
    for (let i = 0, j = 0; i < 18; i++) { let w = 0; for (let k = 0; k < 4; k++) { w = (w << 8 | key[j]) >>> 0; j = (j + 1) % key.length } this.P[i] ^= w }
    let l = 0, r = 0
    for (let i = 0; i < 18; i += 2) { [l, r] = this.enc(l, r); this.P[i] = l; this.P[i + 1] = r }
    for (let i = 0; i < 1024; i += 2) { [l, r] = this.enc(l, r); this.S[i] = l; this.S[i + 1] = r }
  }
  private f(x: number): number { const S = this.S; return (((S[x >>> 24] + S[256 + (x >>> 16 & 255)]) ^ S[512 + (x >>> 8 & 255)]) + S[768 + (x & 255)]) >>> 0 }
  enc(l: number, r: number): [number, number] {
    const P = this.P
    for (let i = 0; i < 16; i += 2) { l = (l ^ P[i]) >>> 0; r = (r ^ this.f(l)) >>> 0; r = (r ^ P[i + 1]) >>> 0; l = (l ^ this.f(r)) >>> 0 }
    return [(r ^ P[17]) >>> 0, (l ^ P[16]) >>> 0]
  }
  /** CFB mit 64 Bit Rückkopplung (wie in OpenOffice/LibreOffice); liefert den Klartext */
  cfbDecrypt(iv: Uint8Array, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length), w = (d: Uint8Array, o: number) => ((d[o] << 24 | d[o + 1] << 16 | d[o + 2] << 8 | d[o + 3]) >>> 0)
    let l = w(iv, 0), r = w(iv, 4)
    for (let i = 0; i < data.length; i += 8) {
      const [a, b] = this.enc(l, r), ks = [a >>> 24, a >>> 16 & 255, a >>> 8 & 255, a & 255, b >>> 24, b >>> 16 & 255, b >>> 8 & 255, b & 255]
      const blk = new Uint8Array(8); blk.set(data.subarray(i, i + 8))
      for (let j = 0; j < 8 && i + j < data.length; j++) out[i + j] = data[i + j] ^ ks[j]
      l = w(blk, 0); r = w(blk, 4)
    }
    return out
  }
}
