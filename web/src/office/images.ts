// Bilder in Tabellen und Dokumenten: aufnehmen (verkleinern, umwandeln), Art und Größe erkennen, Lage auf dem Blatt einer Tabelle.
// Nur Rasterformate, die in der Datei selbst stehen: kein SVG (kann Skripte und Verweise enthalten), keine Adressen nach außen.
import { type Chart, isChart, shiftChart } from './charts.ts' // [feature:tablecharts]
import { wellFormed } from './xlsx/xml.ts' // [feature:xlsxkeep]
import { hiddenSet } from './hide.ts'
import { shiftIndex } from './layout.ts'
import { isSmartArt, type SmartArt } from './smartart.ts' // [feature:tablesmartart]
import { MAX_ROWS, type Sheet, type Table } from './table.ts'

// ---------------- Bilddateien ----------------

/** data: base64 */
export interface ImageFile { name: string; mime: string; data: string }
/** Bilder, die jeder Browser zeigt */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const FILE_ID = /^[a-z0-9]{4,40}$/
export const newFileId = () => [...crypto.getRandomValues(new Uint8Array(10))].map(b => (b % 36).toString(36)).join('')
export const isBase64 = (s: unknown): s is string => typeof s === 'string' && s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s)

export const toBase64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s) }
export const toBytes = (f: ImageFile) => Uint8Array.from(atob(f.data), c => c.charCodeAt(0))
/** Name zum Speichern: Beim Einfügen kann das Bild umgewandelt worden sein, die Endung folgt dem Inhalt */
export function pictureName(f: ImageFile) {
  const ext = f.mime.replace(/^.*\//, '').replace(/\+.*$/, '').replace('jpeg', 'jpg')
  if (!f.name) return 'Bild.' + ext
  return (ext === 'jpg' ? /\.jpe?g$/i : new RegExp('\\.' + ext + '$', 'i')).test(f.name) ? f.name : f.name.replace(/\.(png|jpe?g|jfif|gif|webp|avif|bmp|tiff?|hei[cf]|svg|ico)$/i, '') + '.' + ext
}
export const toBlob = (f: ImageFile) => new Blob([toBytes(f) as BlobPart], { type: f.mime })

/** Zeichenfläche, auch in einem eigenen Thread (xlsx/worker.ts) */
function canvas(w: number, h: number) {
  const c = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  return { ctx: c.getContext('2d') as CanvasRenderingContext2D, blob: (mime: string, quality: number) => 'convertToBlob' in c ? c.convertToBlob({ type: mime, quality }) : new Promise<Blob | null>(ok => c.toBlob(ok, mime, quality)) }
}
/** Größte Kante in Pixeln, darüber wird verkleinert: Für den Druck auf A4 reichen rund 2400 (etwa 300 dpi). keep: bis zu dieser Größe bleibt die Datei unverändert */
export async function readImage(file: File, maxEdge = 2400, maxKeep = 3 * 1024 * 1024): Promise<ImageFile | null> {
  const keep = IMAGE_TYPES.includes(file.type)
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(file) } catch { return null }
  const edge = Math.max(bmp.width, bmp.height)
  const done = async (b: Blob) => ({ name: file.name || '', mime: b.type, data: toBase64(new Uint8Array(await b.arrayBuffer())) })
  // Bewegte Bilder und kleine Dateien unverändert lassen
  if (keep && (file.type === 'image/gif' || (edge <= maxEdge && file.size <= maxKeep))) { bmp.close(); return done(new Blob([file], { type: file.type })) }
  const k = Math.min(1, maxEdge / edge), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k)), c = canvas(w, h)
  c.ctx.drawImage(bmp, 0, 0, w, h); bmp.close()
  // Durchsichtiges bleibt PNG, alles andere wird JPEG
  const clear = file.type !== 'image/jpeg' && (() => { const d = c.ctx.getImageData(0, 0, w, h).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true; return false })()
  const blob = await c.blob(clear ? 'image/png' : 'image/jpeg', 0.88)
  return blob && done(blob)
}
/** Neu zeichnen: Dabei gilt die Drehung aus der Bilddatei, und aus WebP wird PNG. null: hier nicht möglich */
export async function redraw(f: ImageFile): Promise<ImageFile | null> {
  if (typeof createImageBitmap === 'undefined') return null
  const bmp = await createImageBitmap(toBlob(f)), c = canvas(bmp.width, bmp.height)
  c.ctx.drawImage(bmp, 0, 0); bmp.close()
  const blob = await c.blob(f.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png', .92)
  return blob && { name: f.name, mime: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) }
}

export interface Picture { mime: string; w: number; h: number; /** Drehung in der Bilddatei (EXIF) */ turned: boolean }
/** Art und Größe eines Bildes aus seinen ersten Bytes. Null: keins der vier Formate. */
export function picture(d: Uint8Array): Picture | null {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), is = (at: number, s: string) => [...s].every((c, i) => d[at + i] === c.charCodeAt(0))
  const done = (mime: string, w: number, h: number, turned = false) => w > 0 && h > 0 ? { mime, w, h, turned } : null
  try {
    if (is(0, '\x89PNG')) return done('image/png', v.getUint32(16), v.getUint32(20))
    if (is(0, 'GIF8')) return done('image/gif', v.getUint16(6, true), v.getUint16(8, true))
    if (is(0, 'RIFF') && is(8, 'WEBP')) {
      if (is(12, 'VP8X')) return done('image/webp', 1 + (v.getUint32(24, true) & 0xFFFFFF), 1 + (v.getUint32(26, true) >>> 8))
      if (is(12, 'VP8L')) { const b = v.getUint32(21, true); return done('image/webp', 1 + (b & 0x3FFF), 1 + ((b >>> 14) & 0x3FFF)) }
      return done('image/webp', v.getUint16(26, true) & 0x3FFF, v.getUint16(28, true) & 0x3FFF)
    }
    if (d[0] !== 0xFF || d[1] !== 0xD8) return null
    let turn = 1
    for (let p = 2; p + 9 < d.length;) {
      if (d[p] !== 0xFF) return null
      const m = d[p + 1]
      if (m === 0xFF) { p++; continue }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        const h = v.getUint16(p + 5), w = v.getUint16(p + 7)
        return turn >= 5 ? done('image/jpeg', h, w, true) : done('image/jpeg', w, h, turn > 1)
      }
      if (m === 0xE1 && is(p + 4, 'Exif\0\0')) turn = orientation(v, p + 10)
      p += 2 + v.getUint16(p + 2)
    }
  } catch { /* zu kurz */ }
  return null
}
function orientation(v: DataView, at: number): number {
  try {
    const le = v.getUint16(at) === 0x4949, dir = at + v.getUint32(at + 4, le), n = v.getUint16(dir, le)
    for (let i = 0; i < n; i++) if (v.getUint16(dir + 2 + i * 12, le) === 0x0112) { const o = v.getUint16(dir + 10 + i * 12, le); return o >= 1 && o <= 8 ? o : 1 }
  } catch { /* unlesbare Angaben zählen nicht */ }
  return 1
}

// ---------------- Lage auf dem Blatt ----------------

/**
 * Ein Bild liegt frei über den Zellen und hängt mit seiner Ecke oben links an einer Zelle. f: Datei (Table.files), r und c: die Zelle,
 * x und y: Abstand von ihrer Ecke, w und h: Größe, alles in Pixeln bei 100 %. crop: abgeschnittene Anteile links, oben, rechts, unten.
 * Gezeichnetes liegt genauso auf dem Blatt, hat aber keine Datei (f leer).
 */
export interface Pic { f: string; r: number; c: number; x: number; y: number; w: number; h: number; crop?: [number, number, number, number]; alt?: string
  ch?: Chart // [feature:tablecharts]
  /** Diagramm der Excel-Datei, geht wieder mit, solange ch noch dasselbe zeigt (xlsx/chartKeep.ts) */
  cx?: string // [feature:xlsxkeep]
  sa?: SmartArt // [feature:tablesmartart]
  /** Form oder Textfeld einer Excel-Datei als XML, geht unverändert wieder mit */
}
/** Gezeichnet, ohne Bilddatei */
export const drawn = (p: { f?: string | null }) => p.f === ''
/** Nur das Geänderte; null entfernt eine Angabe */
export type PicPart = { [K in keyof Pic]?: Pic[K] | null }
/** size: So lang wird data, solange noch Teile unterwegs sind */
export interface TableFile extends ImageFile { size?: number }
export type TableFiles = Record<string, TableFile>
export const MAX_SIDE = 20_000, MIN_SIDE = 8

const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max
const CHECK: { [K in keyof Pic]-?: (v: unknown) => boolean } = {
  f: v => typeof v === 'string' && (v === '' || FILE_ID.test(v)), r: v => int(v, 0, 1e6), c: v => int(v, 0, 1e5), x: v => int(v, 0, 1e5), y: v => int(v, 0, 1e5), w: v => int(v, 1, MAX_SIDE), h: v => int(v, 1, MAX_SIDE),
  crop: v => Array.isArray(v) && v.length === 4 && v.every(n => typeof n === 'number' && n >= 0 && n < 1) && v[0] + v[2] < 1 && v[1] + v[3] < 1, alt: v => typeof v === 'string' && v.length <= 1000,
  ch: isChart, // [feature:tablecharts]
  cx: v => isChartXml(v), // [feature:xlsxkeep]
  sa: isSmartArt, // [feature:tablesmartart]
}
const NEEDED = ['f', 'r', 'c', 'x', 'y', 'w', 'h'] as const
/** Was ein Bild ohne Datei zeigt: genau eines davon */
const DRAWN = [
  'ch', // [feature:tablecharts]
  'sa', // [feature:tablesmartart]
] as const
// [feature:xlsxkeep]
export const MAX_CHART_XML = 200_000
/** Ein Diagramm ohne Verweise auf weitere Teile einer Datei */
export const isChartXml = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_CHART_XML && !/\sr:[a-z]+\s*=/.test(v) && wellFormed(v)
// [/feature:xlsxkeep]
export const isPicId = (k: string) => /^[a-z][a-z0-9]{3,39}$/.test(k)
export const isPic = (x: unknown): x is Pic => typeof x === 'object' && x !== null && NEEDED.every(k => CHECK[k]((x as Pic)[k])) && (['crop', 'alt',
  ...DRAWN] as const).every(k => (x as Pic)[k] === undefined || CHECK[k]((x as Pic)[k]))
  && DRAWN.filter(k => (x as Pic)[k] !== undefined).length === ((x as Pic).f === '' ? 1 : 0)
/** Nur bekannte, gültige Angaben; undefined: nichts davon gilt */
export function readPicPart(x: unknown): PicPart | null | undefined {
  if (x === null) return null
  if (typeof x !== 'object') return undefined
  const out = Object.fromEntries(Object.entries(x as object).filter(([k, v]) => k in CHECK && (CHECK[k as keyof Pic](v) || v === null && (k === 'crop' || k === 'alt')))) as PicPart
  return Object.keys(out).length ? out : undefined
}
export const isFile = (f: unknown): f is TableFile => {
  const x = f as TableFile | null
  return typeof x === 'object' && !!x && typeof x.name === 'string' && IMAGE_TYPES.includes(x.mime) && isBase64(x.data) && (x.size === undefined || int(x.size, x.data.length, 1e8))
}

/** Änderungen übernehmen. Eine Lage ohne Bild dazu (inzwischen gelöscht) bewirkt nichts. */
export function applyPics(old: Record<string, Pic> | undefined, c: Record<string, PicPart | null>): Record<string, Pic> {
  const out = { ...old }
  for (const [id, x] of Object.entries(c)) {
    if (!x) { delete out[id]; continue }
    const next = Object.fromEntries(Object.entries({ ...out[id], ...x }).filter(([, v]) => v != null))
    if (isPic(next)) out[id] = next
  }
  return out
}
/** Zeilen oder Spalten eingefügt (n > 0) oder gelöscht: Das Bild bleibt bei seiner Zelle. Ist sie gelöscht, rückt es an die Stelle, an der sie war. */
export function shiftPic<T extends PicPart>(p: T, axis: 'row' | 'col', at: number, n: number): T {
  // [feature:tablecharts]
  // Der Bereich eines Diagramms folgt seinen Zellen
  if (p.ch) { const ch = shiftChart(p.ch, axis, at, n); if (ch !== p.ch) p = { ...p, ch } }
  // [/feature:tablecharts]
  const k = axis === 'row' ? 'r' : 'c', v = p[k]
  if (v == null) return p
  const to = shiftIndex(v, at, n)
  return to === v ? p : to == null ? { ...p, [k]: at, [axis === 'row' ? 'y' : 'x']: 0 } : { ...p, [k]: to }
}
export const shiftPics = <T extends PicPart | null>(c: Record<string, T>, axis: 'row' | 'col', at: number, n: number): Record<string, T> => Object.fromEntries(Object.entries(c).map(([id, p]) => [id, p && shiftPic(p, axis, at, n)]))

export const usedFiles = (t: Table): Set<string> => new Set(t.sheets.flatMap(s => Object.values(s.images ?? {}).map(p => p.f).filter(Boolean)))
/** Bilddaten ohne Bild bleiben nicht in der Datei */
export function prune(t: Table): Table {
  if (!t.files) return t
  const used = usedFiles(t), keep = Object.entries(t.files).filter(([id]) => used.has(id))
  if (keep.length === Object.keys(t.files).length) return t
  const { files: _, ...rest } = t
  return keep.length ? { ...rest, files: Object.fromEntries(keep) } : rest
}
/** Dieselbe Bilddatei steht nur einmal in der Tabelle */
export const sameFile = (files: TableFiles | undefined, f: ImageFile) => Object.entries(files ?? {}).find(([, x]) => x.data === f.data && x.mime === f.mime && !x.size)?.[0]

/** Letzte Zeile und Spalte, über die ein Bild reicht (Zeilen ohne eigene Höhe zählen mit rowH) */
export function picEnd(s: Sheet, p: Pic, rowH: number, colW: number): { row: number; col: number } {
  let row = p.r, col = p.c
  const offR = hiddenSet(s.hidden?.row), offC = hiddenSet(s.hidden?.col)
  for (let y = p.y + p.h; (y -= offR.has(row) ? 0 : s.rows?.[row] ?? rowH) > 0 && row < p.r + 2000;) row++
  for (let x = p.x + p.w; (x -= offC.has(col) ? 0 : s.cols?.[col] ?? colW) > 0 && col < p.c + 700;) col++
  return { row, col }
}
/** Zeile für etwas Neues auf dem Blatt: die gewünschte oder, liegt dort schon etwas, die erste freie darunter */
export function freeRow(s: Sheet, p: Pic, rowH: number, colW: number): number {
  const used = Object.values(s.images ?? {}).map(x => ({ r: x.r, c: x.c, end: picEnd(s, x, rowH, colW) }))
  for (let r = p.r; ;) {
    const end = picEnd(s, { ...p, r }, rowH, colW), hit = used.filter(x => x.r <= end.row && x.end.row >= r && x.c <= end.col && x.end.col >= p.c)
    if (end.row >= MAX_ROWS) return p.r
    if (!hit.length) return r
    r = Math.max(...hit.map(x => x.end.row)) + 1
  }
}

/** Bild in der HTML-Zwischenablage, nur Daten, nie eine Adresse. Die Datei geht ganz mit, deshalb auch die Größe ohne Ausschnitt */
/** f fehlt bei Gezeichnetem: Es lässt sich nur in dieser Tabelle wieder einfügen */
export const picHtml = (token: string, f: ImageFile | undefined, p: Pic) => { const [l, o, r, u] = p.crop ?? [0, 0, 0, 0]; return `<img data-dmtable="${token}"${f ? ` src="data:${f.mime};base64,${f.data}"` : ''} width="${Math.round(p.w / (1 - l - r))}" height="${Math.round(p.h / (1 - o - u))}" alt="">` }
export function readPicHtml(html: string): { token?: string; file: ImageFile | null; w?: number; h?: number } | null {
  const tag = /<table[\s>]/i.test(html) ? null : /<img\s[^>]*>/i.exec(html)?.[0]
  if (!tag) return null
  const m = /\ssrc="data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})"/i.exec(tag), n = (k: string) => Number(new RegExp(`\\s${k}="(\\d{1,5})"`).exec(tag)?.[1]) || undefined
  return { token: /\sdata-dmtable="([a-z0-9]+)"/.exec(tag)?.[1], file: m && isBase64(m[2]) ? { name: '', mime: m[1].toLowerCase(), data: m[2] } : null, w: n('width'), h: n('height') }
}
