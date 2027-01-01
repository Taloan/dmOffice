// Compound File Binary Format (CFB, „altes Verbundformat“): nur das, was für passwortgeschützte Office-Dateien gebraucht wird.
// Lesen: Ströme einer Datei, mit Grenzen gegen bösartige Dateien (Größe, Kettenlängen, Schleifen). Schreiben: Version 3 (512-Byte-Sektoren).
import { PwError } from './errors.ts'

const FREE = 0xFFFFFFFF, END = 0xFFFFFFFE, FAT_SECT = 0xFFFFFFFD, DIFAT_SECT = 0xFFFFFFFC, MAX_REG = 0xFFFFFFFA
const SIGNATURE = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]
export const isCfb = (d: Uint8Array) => d.length >= 512 && SIGNATURE.every((b, i) => d[i] === b)

export interface CfbLimits { /** Größe der Datei in Byte */ file: number; /** Anzahl Verzeichniseinträge */ entries: number }
export const CFB_LIMITS: CfbLimits = { file: 50e6, entries: 4096 }

/** Ströme einer Datei unter ihrem Pfad („EncryptionInfo“, „\u0006DataSpaces/Version“) */
export interface CfbFile { names: string[]; read(path: string): Uint8Array | null }

export function readCfb(d: Uint8Array, limits: CfbLimits = CFB_LIMITS): CfbFile {
  const bad = () => new PwError('broken')
  if (d.length > limits.file) throw new PwError('tooBig')
  if (!isCfb(d)) throw bad()
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const major = v.getUint16(26, true), shift = v.getUint16(30, true), miniShift = v.getUint16(32, true)
  if ((major !== 3 || shift !== 9) && (major !== 4 || shift !== 12) || miniShift !== 6 || v.getUint16(28, true) !== 0xFFFE) throw bad()
  const ss = 1 << shift, ms = 64, total = Math.floor((d.length - 512) / ss) + 1 // Sektoren 0 … total-1 liegen in der Datei
  const sectorAt = (n: number) => { if (n >= total || n >= MAX_REG) throw bad(); return ss === 512 ? 512 + n * ss : ss + n * ss }
  const sector = (n: number) => { const at = sectorAt(n); if (at + ss > d.length) throw bad(); return d.subarray(at, at + ss) }
  const u32 = (a: Uint8Array, i: number) => (a[i] | a[i + 1] << 8 | a[i + 2] << 16 | a[i + 3] << 24) >>> 0
  // FAT: Sektoren aus dem Kopf (109) und der DIFAT-Kette
  const nFat = v.getUint32(44, true), nDifat = v.getUint32(72, true)
  if (nFat === 0 || nFat > total || nDifat > total) throw bad()
  const fatSectors: number[] = []
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) { const s = v.getUint32(76 + i * 4, true); if (s === FREE) break; fatSectors.push(s) }
  let dif = v.getUint32(68, true)
  for (let k = 0; fatSectors.length < nFat && dif < MAX_REG; k++) {
    if (k >= nDifat) throw bad()
    const s = sector(dif)
    for (let i = 0; i < ss / 4 - 1 && fatSectors.length < nFat; i++) { const x = u32(s, i * 4); if (x === FREE) break; fatSectors.push(x) }
    dif = u32(s, ss - 4)
  }
  if (fatSectors.length !== nFat) throw bad()
  const per = ss / 4, fat = new Uint32Array(nFat * per)
  fatSectors.forEach((s, i) => { const b = sector(s); for (let j = 0; j < per; j++) fat[i * per + j] = u32(b, j * 4) })
  /** Kette von Sektoren; Schleifen und zu lange Ketten brechen ab */
  const chain = (first: number, table: Uint32Array, count: number): number[] => {
    const out: number[] = []
    for (let s = first; s !== END; s = table[s]) {
      if (s >= MAX_REG || s >= table.length || s >= count || out.length >= count) throw bad()
      out.push(s)
    }
    return out
  }
  const bigStream = (first: number, size: number): Uint8Array => {
    const list = chain(first, fat, total)
    if (size > list.length * ss) throw bad()
    const out = new Uint8Array(size)
    for (let i = 0; i * ss < size; i++) out.set(sector(list[i]).subarray(0, Math.min(ss, size - i * ss)), i * ss)
    return out
  }
  // Verzeichnis
  const dirBytes = bigStream(v.getUint32(48, true), chain(v.getUint32(48, true), fat, total).length * ss)
  const count = dirBytes.length / 128
  if (count > limits.entries) throw new PwError('tooBig')
  interface Ent { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const ents: Ent[] = []
  for (let i = 0; i < count; i++) {
    const e = dirBytes.subarray(i * 128, i * 128 + 128), len = Math.min(64, Math.max(0, (e[64] | e[65] << 8) - 2))
    ents.push({ name: new TextDecoder('utf-16le').decode(e.subarray(0, len & ~1)), type: e[66], left: u32(e, 68), right: u32(e, 72), child: u32(e, 76), start: u32(e, 116), size: major === 3 ? u32(e, 120) : u32(e, 120) + u32(e, 124) * 4294967296 })
  }
  if (!ents.length || ents[0].type !== 5) throw bad()
  // Mini-Strom und seine FAT
  const miniFirst = v.getUint32(60, true), miniCut = v.getUint32(56, true)
  let mini: Uint8Array | null = null, miniFat: Uint32Array | null = null
  const miniAll = () => {
    if (mini) return
    const nMini = v.getUint32(64, true)
    if (nMini > total) throw bad()
    const list = nMini ? chain(miniFirst, fat, total) : []
    miniFat = new Uint32Array(list.length * per)
    list.forEach((s, i) => { const b = sector(s); for (let j = 0; j < per; j++) miniFat![i * per + j] = u32(b, j * 4) })
    mini = ents[0].size > 0 ? bigStream(ents[0].start, ents[0].size) : new Uint8Array(0)
  }
  const stream = (e: Ent): Uint8Array => {
    if (e.size > limits.file) throw new PwError('tooBig')
    if (e.size >= miniCut) return bigStream(e.start, e.size)
    miniAll()
    const n = Math.ceil(e.size / ms), list = chain(e.start, miniFat!, Math.floor(mini!.length / ms))
    if (list.length < n) throw bad()
    const out = new Uint8Array(e.size)
    for (let i = 0; i * ms < e.size; i++) out.set(mini!.subarray(list[i] * ms, list[i] * ms + Math.min(ms, e.size - i * ms)), i * ms)
    return out
  }
  // Baum durchlaufen (jeder Eintrag höchstens einmal)
  const found = new Map<string, Ent>(), seen = new Set<number>()
  const walk = (i: number, prefix: string) => {
    const stack = [i]
    while (stack.length) {
      const x = stack.pop()!
      if (x === FREE) continue
      if (x >= ents.length || seen.has(x)) throw bad()
      seen.add(x)
      const e = ents[x], path = prefix + e.name
      if (e.type === 2) found.set(path, e)
      else if (e.type === 1) walk(e.child, path + '/')
      stack.push(e.left, e.right)
    }
  }
  walk(ents[0].child, '')
  return { names: [...found.keys()], read: p => { const e = found.get(p); return e ? stream(e) : null } }
}

/** Datei mit den angegebenen Strömen (Pfade mit „/“ trennen Speicherbereiche) */
export function writeCfb(streams: [string, Uint8Array][]): Uint8Array {
  const SS = 512, per = SS / 4
  interface Node { name: string; type: number; kids: Map<string, Node>; data?: Uint8Array; start: number; left: number; right: number; child: number; id: number }
  const mk = (name: string, type: number): Node => ({ name, type, kids: new Map(), start: END, left: FREE, right: FREE, child: FREE, id: 0 })
  const root = mk('Root Entry', 5)
  for (const [path, data] of streams) {
    const parts = path.split('/'); let at = root
    for (const p of parts.slice(0, -1)) { if (!at.kids.has(p)) at.kids.set(p, mk(p, 1)); at = at.kids.get(p)! }
    const n = mk(parts[parts.length - 1], 2); n.data = data; at.kids.set(n.name, n)
  }
  // Reihenfolge der Geschwister: erst nach Länge, dann nach Großschreibung; als ausgewogener Baum, alle Einträge schwarz
  const cmp = (a: string, b: string) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0)
  const order: Node[] = [root], kidsOf = new Map<Node, Node[]>()
  const collect = (n: Node) => {
    const kids = [...n.kids.values()].sort((a, b) => cmp(a.name, b.name))
    kidsOf.set(n, kids)
    for (const k of kids) order.push(k)
    for (const k of kids) if (k.type === 1) collect(k)
  }
  collect(root)
  order.forEach((n, i) => { n.id = i })
  for (const [n, kids] of kidsOf) {
    const build = (lo: number, hi: number): number => {
      if (lo > hi) return FREE
      const mid = (lo + hi) >> 1, x = kids[mid]
      x.left = build(lo, mid - 1); x.right = build(mid + 1, hi)
      return x.id
    }
    n.child = build(0, kids.length - 1)
  }
  // Sektoren: Verzeichnis, Mini-FAT, Mini-Strom, große Ströme, dann FAT und DIFAT
  const small = order.filter(n => n.type === 2 && n.data!.length < 4096), big = order.filter(n => n.type === 2 && n.data!.length >= 4096)
  const miniParts: Uint8Array[] = [], miniFatList: number[] = []
  let miniCount = 0
  for (const n of small) {
    const len = n.data!.length, cnt = Math.ceil(len / 64)
    if (!cnt) { n.start = END; continue }
    n.start = miniCount
    for (let i = 0; i < cnt; i++) miniFatList.push(i === cnt - 1 ? END : miniCount + i + 1)
    const padded = new Uint8Array(cnt * 64); padded.set(n.data!); miniParts.push(padded); miniCount += cnt
  }
  const miniStream = new Uint8Array(miniCount * 64); { let p = 0; for (const x of miniParts) { miniStream.set(x, p); p += x.length } }
  const dirSectors = Math.ceil(order.length * 128 / SS), miniFatSectors = Math.ceil(miniFatList.length / per), miniSectors = Math.ceil(miniStream.length / SS)
  const bigSectors = big.map(n => Math.ceil(n.data!.length / SS))
  const base = dirSectors + miniFatSectors + miniSectors + bigSectors.reduce((a, b) => a + b, 0)
  let nFat = 1, nDifat = 0
  for (;;) { const need = Math.ceil((base + nFat + nDifat) / per), dif = Math.max(0, Math.ceil((need - 109) / (per - 1))); if (need === nFat && dif === nDifat) break; nFat = need; nDifat = dif }
  const sectors = base + nFat + nDifat, fat = new Uint32Array(nFat * per).fill(FREE)
  const run = (first: number, n: number) => { for (let i = 0; i < n; i++) fat[first + i] = i === n - 1 ? END : first + i + 1 }
  let at = 0
  const dirAt = at; run(at, dirSectors); at += dirSectors
  const mfAt = at; if (miniFatSectors) run(at, miniFatSectors); at += miniFatSectors
  const msAt = at; if (miniSectors) run(at, miniSectors); at += miniSectors
  big.forEach((n, i) => { n.start = bigSectors[i] ? at : END; if (bigSectors[i]) run(at, bigSectors[i]); at += bigSectors[i] })
  const fatAt = at; for (let i = 0; i < nFat; i++) fat[at + i] = FAT_SECT; at += nFat
  const difAt = at; for (let i = 0; i < nDifat; i++) fat[at + i] = DIFAT_SECT; at += nDifat
  root.start = miniSectors ? msAt : END
  const out = new Uint8Array(512 + sectors * SS).fill(0), v = new DataView(out.buffer)
  out.set(SIGNATURE, 0); v.setUint16(24, 0x3E, true); v.setUint16(26, 3, true); v.setUint16(28, 0xFFFE, true); v.setUint16(30, 9, true); v.setUint16(32, 6, true)
  v.setUint32(44, nFat, true); v.setUint32(48, dirAt, true); v.setUint32(56, 4096, true)
  v.setUint32(60, miniFatSectors ? mfAt : END, true); v.setUint32(64, miniFatSectors, true); v.setUint32(68, nDifat ? difAt : END, true); v.setUint32(72, nDifat, true)
  for (let i = 0; i < 109; i++) v.setUint32(76 + i * 4, i < nFat ? fatAt + i : FREE, true)
  const sec = (n: number) => 512 + n * SS
  // Verzeichnis
  const utf = (s: string) => { const b = new Uint8Array(64); for (let i = 0; i < s.length && i < 31; i++) { b[i * 2] = s.charCodeAt(i) & 255; b[i * 2 + 1] = s.charCodeAt(i) >> 8 } return b }
  order.forEach((n, i) => {
    const p = sec(dirAt) + i * 128
    out.set(utf(n.name), p); v.setUint16(p + 64, (Math.min(31, n.name.length) + 1) * 2, true); out[p + 66] = n.type; out[p + 67] = 1
    v.setUint32(p + 68, n.left, true); v.setUint32(p + 72, n.right, true); v.setUint32(p + 76, n.child, true)
    v.setUint32(p + 116, n.type === 1 ? 0 : n.start, true)
    v.setUint32(p + 120, n.type === 5 ? miniStream.length : n.type === 2 ? n.data!.length : 0, true)
  })
  for (let i = order.length; i < dirSectors * 4; i++) { const p = sec(dirAt) + i * 128; v.setUint32(p + 68, FREE, true); v.setUint32(p + 72, FREE, true); v.setUint32(p + 76, FREE, true) }
  // Mini-FAT, Mini-Strom, große Ströme
  const mf = new Uint32Array(Math.max(1, miniFatSectors) * per).fill(FREE); miniFatList.forEach((x, i) => { mf[i] = x })
  for (let i = 0; i < miniFatSectors * per; i++) v.setUint32(sec(mfAt) + i * 4, mf[i], true)
  out.set(miniStream, sec(msAt))
  big.forEach(n => out.set(n.data!, sec(n.start)))
  for (let i = 0; i < nFat * per; i++) v.setUint32(sec(fatAt) + i * 4, fat[i], true)
  // DIFAT: FAT-Sektoren ab dem 110.
  for (let k = 0; k < nDifat; k++) {
    const p = sec(difAt + k)
    for (let i = 0; i < per - 1; i++) { const x = 109 + k * (per - 1) + i; v.setUint32(p + i * 4, x < nFat ? fatAt + x : FREE, true) }
    v.setUint32(p + (per - 1) * 4, k === nDifat - 1 ? END : difAt + k + 1, true)
  }
  return out
}
