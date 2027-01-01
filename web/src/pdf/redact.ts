// [feature:pdfprotect]
// PDF-Editor: Schwärzen und verborgene Inhalte entfernen. Der Inhalt unter den Bereichen wird aus der Datei genommen, nicht nur abgedeckt.
// Lässt sich eine Seite nicht sicher bearbeiten, wird sie als Bild ausgegeben (RedactEnv.raster); fehlt diese Möglichkeit, bricht der Vorgang ab.
import { PDFArray, PDFBool, type PDFContext, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, type PDFObject, type PDFPage, PDFRawStream, PDFRef, PDFStream, PDFString } from 'pdf-lib'
import type { Patch } from './redactMarks.ts'
import type { Rect } from './model.ts'
import { dropWidget } from './clean.ts'
import { collect, fixPages } from './collect.ts'
import {
  after, apply, asMat, type Box, boxOf, codeOf, ContentError, decode, dictOf, fontOf, get, getDict, getName, getNum, type Glyph, glyphsOf, type GS, invert, isText, items, joinBytes, Machine, type Mat, MAX_DEPTH, meet, mul, N, newGS, numbers, onPictures, type Picture, picturesOf,
  pageRes, resLevels, type Op, OPERATORS, pageBytes, parseContent, type PlacedGlyph, quad, type Quad, SHOW, type Shown, streamBytes, toHex, toUnicode, unseen as invisibleText, visibleBox,
} from './content.ts'

export interface Area { page: number /* ab 0 */; rects: Patch[]; /** Wortlaut, dessen Lage nur geschätzt ist: Er wird danach gesucht */ guess?: string[] }
export interface RasterResult { png?: Uint8Array; jpg?: Uint8Array; width: number; height: number }
export interface RedactEnv {
  /** Zeichnet eine Seite der übergebenen Datei OHNE ihre Drehung (Rotate ignoriert) und ohne Anmerkungen, genau der CropBox-Bereich, und füllt die Rechtecke schwarz. Fehlt sie, wirft ein nötiger Rückfall RedactError('raster'). */
  raster?: (bytes: Uint8Array, page: number, rects: Patch[], dpi: number) => Promise<RasterResult>
  /** JPEG → RGBA; null, wenn nicht möglich (dann Rückfall) */
  decodeJpeg?: (bytes: Uint8Array) => Promise<Pixels | null>
  /** RGBA → JPEG; ohne sie bleiben geschwärzte Fotos unverdichtet und die Datei wächst */
  encodeJpeg?: (p: Pixels) => Promise<Uint8Array>
  /** Prüfung danach, mit der bearbeiteten Seite OHNE die schwarzen Flächen: Sieht sie außerhalb der Rechtecke noch gleich aus, und steht darin nichts mehr?
   *  keep: Kästen der bleibenden Zeichen, die in ein Rechteck ragen dürfen. false (außerhalb anders) und 'rest' (darin blieb etwas) → Rückfall */
  same?: (before: Uint8Array, bare: Uint8Array, page: number, rects: Rect[], keep: Rect[]) => Promise<boolean | 'rest'>
  onPage?: (done: number, total: number) => void
}
export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }
export interface RedactReport {
  glyphs: number; images: number; paths: number; annots: number; fields: number
  /** Seiten, die als Bild ausgegeben wurden, mit kurzem Grund */
  asImage: { page: number; why: string }[]
  /** Lesezeichen, in denen die geschwärzte Stelle ersetzt wurde */
  marks: number
  /** Geschwärzter Wortlaut steht noch hier: Stellen ab 4 Zeichen als Zeichenfolge, einzelne kurze Wörter nur als ganzes Wort */
  left: { where: 'page' | 'title' | 'meta' | 'attach' | 'field' | 'other'; page?: number }[]
  /** Seiten, die ein geschwärztes Bild noch einmal unverändert zeigen */
  pics: number[]
  /** Geschwärzte Seiten, auf denen noch unsichtbarer Text steht (Texterkennung). Liegt er versetzt zum Bild, enthält er womöglich, was darauf geschwärzt ist */
  unseen: number[]
  /** Geschwärzte Seiten mit weißem Text auf einem geschwärzten Bild: womöglich dort nicht zu sehen und eine zweite Fassung des Geschwärzten */
  pale: number[]
  /** Seiten, auf denen die Lage eines Wortlauts nur geschätzt war und sich nicht nachprüfen lässt, dass er weg ist */
  unsure: number[]
  /** Entfernte Anmerkungen ohne gespeicherte Darstellung (etwa Hervorhebungen): Von ihnen bleibt nichts zurück */
  plain: number
}
/** Geschwärzter Wortlaut: long ab 4 Zeichen, short kürzere Wörter */
export interface Wording { long: string[]; short: string[] }
export class RedactError extends Error {
  code: string; page?: number; why?: string
  constructor(code: string, page?: number, why?: string) { super(`redact: ${code}${page === undefined ? '' : ` (${page + 1}${why ? ', ' + why : ''})`}`); this.name = 'RedactError'; this.code = code; this.page = page; this.why = why }
}
/** Die Seite ist nicht sicher zu bearbeiten */
class Abort extends Error { why: string; constructor(why: string) { super(why); this.why = why } }
/** Ein JPEG muss erst (asynchron) entpackt werden; danach beginnt die Seite von vorn */
class NeedJpeg extends Error { key: string; bytes: Uint8Array; constructor(key: string, bytes: Uint8Array) { super('jpeg'); this.key = key; this.bytes = bytes } }

const EPS = 0.01
export const MAX_PIXELS = 64_000_000
const MAX_RASTER = 24_000_000, MAX_OPS = 3_000_000, MAX_POINTS = 1_000_000
/** Höchstzahl der Formulare, die je Seite im Bereich liegen und durchsucht werden; geschachtelte vervielfachen sich sonst ins Unermessliche */
const MAX_COPIES = 3000

// ---------------------------------------------------------------- Geometrie
const overlap = (b: Box, r: Rect): [number, number] => [Math.min(b.x1, r.x + r.w) - Math.max(b.x0, r.x), Math.min(b.y1, r.y + r.h) - Math.max(b.y0, r.y)]
const near = (b: Box, r: Rect) => { const [x, y] = overlap(b, r); return x > EPS && y > EPS }
const apart = (a: Box, b: Box) => a.x1 <= b.x0 || a.x0 >= b.x1 || a.y1 <= b.y0 || a.y0 >= b.y1
/** Überschneiden sich Viereck (Parallelogramm) und Rechteck wirklich, nicht nur ihre umgebenden Rechtecke? */
function touch(q: Quad, r: Rect): boolean {
  if (!near(boxOf(q), r)) return false
  const c = [r.x, r.y, r.x + r.w, r.y, r.x + r.w, r.y + r.h, r.x, r.y + r.h]
  for (const i of [0, 2]) {
    const nx = q[i + 1] - q[i + 3], ny = q[i + 2] - q[i], len = Math.hypot(nx, ny)
    if (len < 1e-9) continue
    const span = (p: number[]) => { const v = [0, 2, 4, 6].map(k => (p[k] * nx + p[k + 1] * ny) / len); return [Math.min(...v), Math.max(...v)] }
    const a = span(q), b = span(c)
    if (a[1] <= b[0] + EPS || b[1] <= a[0] + EPS) return false
  }
  return true
}
/** Zeichen im Bereich? Quer zur Zeile zählt erst eine Überdeckung ab 22 %: Bei Zeilenabstand 1,0 ragen die Zeichenkästen der
 *  Nachbarzeilen um ihre Unterlänge (rund 20 %) in einen Bereich, der genau eine Zeile abdeckt. Längs der Zeile gelten 8 %. */
function covered(q: Quad, any: boolean, rects: Patch[]): boolean {
  if (rects.some(r => r.quad)) { const l = rects.filter(r => r.quad); if (under(q, any, l.map(r => r.quad!))) return true; rects = rects.filter(r => !r.quad) }
  const b = boxOf(q), flat = Math.abs(q[2] - q[0]) + Math.abs(q[5] - q[3]) >= Math.abs(q[3] - q[1]) + Math.abs(q[4] - q[2])
  let sure = false
  // Zeichen ohne Breite (Akzente) stehen über ihrem Vorgänger
  if (flat && b.x1 - b.x0 < 0.02 * (b.y1 - b.y0)) { b.x0 -= 0.3 * (b.y1 - b.y0); b.x1 += 0.1 * (b.y1 - b.y0); sure = true }
  else if (!flat && b.y1 - b.y0 < 0.02 * (b.x1 - b.x0)) { b.y0 -= 0.3 * (b.x1 - b.x0); b.y1 += 0.1 * (b.x1 - b.x0); sure = true }
  const w = b.x1 - b.x0, h = b.y1 - b.y0
  let sum = 0
  for (const r of rects) {
    const [x, y] = overlap(b, r)
    if (x <= 0 || y <= 0 || (any ? x * y <= 1e-6 : !sure && !touch(q, r))) continue
    if (any || (x > Math.min((flat ? 0.08 : 0.22) * w, 0.5 * r.w) && y > Math.min((flat ? 0.22 : 0.08) * h, 0.5 * r.h))) return true
    sum += x * y
  }
  return sum > 0.3 * w * h // mehrere schmale Bereiche, die zusammen viel verdecken
}
/** Wie covered, aber gemessen in der Schreibrichtung des Zeichens: Umgebende Rechtecke träfen bei schrägem und geneigtem Text auch die Nachbarn */
function under(q: Quad, any: boolean, quads: Quad[]): boolean {
  let m: Mat = [q[2] - q[0], q[3] - q[1], q[6] - q[0], q[7] - q[1], q[0], q[1]], sum = 0
  const w = Math.hypot(m[0], m[1]), h = Math.hypot(m[2], m[3])
  // Zeichen ohne Breite (Akzente) stehen über ihrem Vorgänger
  if (w < 0.02 * h) { const x = m[3], y = -m[2]; m = [0.4 * x, 0.4 * y, m[2], m[3], m[4] - 0.3 * x, m[5] - 0.3 * y] }
  const inv = invert(m)
  if (!inv) return false
  for (const p of quads) {
    const l: number[] = []
    for (let i = 0; i < 8; i += 2) l.push(...apply(inv, p[i], p[i + 1]))
    const cut = half(half(half(half(l, 0, 0, false), 0, 1, true), 1, 0, false), 1, 1, true)
    if (cut.length < 6) continue
    const b = boxOf(cut), full = boxOf(l), x = b.x1 - b.x0, y = b.y1 - b.y0
    if (x <= 1e-3 || y <= 1e-3) continue
    if (any || (x > Math.min(0.08, 0.5 * (full.x1 - full.x0)) && y > Math.min(0.22, 0.5 * (full.y1 - full.y0)))) return true
    sum += x * y
  }
  return sum > 0.3
}
/** Liegt der Punkt in der Fläche? */
const inPatch = (r: Patch, x: number, y: number) => {
  if (!(x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h)) return false
  const q = r.quad, i = q && invert([q[2] - q[0], q[3] - q[1], q[6] - q[0], q[7] - q[1], q[0], q[1]])
  if (!i) return true
  const [u, v] = apply(i, x, y)
  return u > 0 && u < 1 && v > 0 && v < 1
}
/** Teil [von, bis] der Strecke, der im Inneren des Rechtecks liegt */
function inside(x0: number, y0: number, x1: number, y1: number, b: Box): [number, number] | null {
  let a = 0, z = 1
  for (const [p, d, lo, hi] of [[x0, x1 - x0, b.x0, b.x1], [y0, y1 - y0, b.y0, b.y1]]) {
    if (Math.abs(d) < 1e-12) { if (p <= lo || p >= hi) return null; continue }
    const s = (lo - p) / d, t = (hi - p) / d
    a = Math.max(a, Math.min(s, t)); z = Math.min(z, Math.max(s, t))
  }
  return z > a || (z === a && x0 === x1 && y0 === y1) ? [a, z] : null
}
const grow = (r: Rect, by: number): Box => ({ x0: r.x - by, y0: r.y - by, x1: r.x + r.w + by, y1: r.y + r.h + by })
const inner = (r: Rect): Box => grow(r, -Math.min(EPS, r.w / 4, r.h / 4))
function edgeIn(p: number[], b: Box): boolean {
  for (let i = 0, n = p.length; i < n; i += 2) { const j = (i + 2) % n; if (inside(p[i], p[i + 1], p[j], p[j + 1], b)) return true }
  return false
}
/** Vieleck auf eine Halbebene beschneiden (Sutherland-Hodgman); die Umlaufzahlen bleiben dabei richtig, auch bei nicht konvexen Formen */
function half(p: number[], axis: 0 | 1, limit: number, below: boolean): number[] {
  const out: number[] = [], ok = (v: number) => below ? v <= limit : v >= limit
  for (let i = 0, n = p.length; i < n; i += 2) {
    const j = (i + 2) % n, a = ok(p[i + axis]), b = ok(p[j + axis])
    if (a) out.push(p[i], p[i + 1])
    if (a !== b) {
      const t = (limit - p[i + axis]) / (p[j + axis] - p[i + axis]), v = p[i + 1 - axis] + t * (p[j + 1 - axis] - p[i + 1 - axis])
      if (axis) out.push(v, limit); else out.push(limit, v)
    }
  }
  return out
}
/** Vieleck ohne den Bereich: links, rechts und dazwischen unten und oben */
function carve(p: number[], r: Rect): number[][] {
  const x0 = r.x, x1 = r.x + r.w, mid = half(half(p, 0, x0, false), 0, x1, true)
  return [half(p, 0, x0, true), half(p, 0, x1, false), half(mid, 1, r.y, true), half(mid, 1, r.y + r.h, false)].filter(q => {
    if (q.length < 6) return false
    const b = boxOf(q)
    return b.x1 - b.x0 > 1e-6 && b.y1 - b.y0 > 1e-6
  })
}
/** Größte und kleinste Streckung einer Matrix */
function stretch(m: Mat): [number, number] {
  const s = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 + m[3] ** 2, d = Math.abs(m[0] * m[3] - m[1] * m[2]), k = Math.sqrt(Math.max(0, s * s - 4 * d * d))
  return [Math.sqrt((s + k) / 2), Math.sqrt(Math.max(0, (s - k) / 2))]
}
const fmt = (n: number, digits = 3) => { const s = (Math.abs(n) < 0.5 * 10 ** -digits ? 0 : n).toFixed(digits); return s.includes('.') ? s.replace(/\.?0+$/, '') : s }
/** Mit gleichbleibender Genauigkeit auch bei sehr kleinen Werten (Matrizen unter einem großen Maßstab) */
const fine = (n: number) => fmt(n, Math.max(6, Math.min(20, 6 - Math.floor(Math.log10(Math.abs(n) || 1)))))
const latin = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))

// ---------------------------------------------------------------- Bearbeiten eines Inhaltsstroms
export interface StripOptions { outside?: boolean; layers?: boolean; invisible?: boolean; /** nur diese Seiten (ab 0) */ pages?: number[] }
interface Mode { rects: Patch[]; keep?: Box; hidden?: (oc: PDFObject | undefined) => boolean; invisible?: boolean; /** Bilder, unter denen kein Text zu sehen ist */ covers?: Picture[] }
/** Gemeinsamer Stand über alle Ströme eines Vorgangs */
interface Job {
  doc: PDFDocument; mode: Mode; ops: number; points: number; drawn: number
  n: { glyphs: number; images: number; paths: number; removed: number }
  /** Schriften, Bilder und Formulare, aus denen etwas entfernt wurde */
  touched: Set<PDFRef>
  /** Schriften, aus deren Text Zeichen entfernt wurden */
  fonts: Set<PDFDict>
  jpeg: Map<string, Pixels | null>
  /** Geschwärzte Bilder, die vorher JPEG waren */
  photos: { ref: PDFRef; px: Uint8Array; w: number; h: number }[]
  active: Set<PDFDict>
  /** Beim Bereinigen: bearbeitete Formulare wiederverwenden, statt je Seite eine Kopie anzulegen */
  forms: Map<string, PDFRef | null | 'leer'>
}
const newJob = (doc: PDFDocument, mode: Mode): Job => ({ doc, mode, ops: 0, points: 0, drawn: 0, n: { glyphs: 0, images: 0, paths: 0, removed: 0 }, touched: new Set(), fonts: new Set(), jpeg: new Map(), photos: [], active: new Set(), forms: new Map() })

/** Ressourcen, die erst beim ersten Schreiben kopiert werden: Andere Seiten benutzen oft dasselbe Verzeichnis */
class Res {
  dict: PDFDict | undefined
  private ctx: PDFContext
  private own = new Set<string>()
  constructor(ctx: PDFContext, dict: PDFDict | undefined) { this.ctx = ctx; this.dict = dict }
  get changed() { return this.own.size > 0 }
  sub(kind: string): PDFDict {
    if (!this.own.size) { const d = PDFDict.withContext(this.ctx); for (const [k, v] of this.dict?.entries() ?? []) d.set(k, v); this.dict = d }
    if (!this.own.has(kind)) { this.own.add(kind); const d = PDFDict.withContext(this.ctx); for (const [k, v] of getDict(this.dict, kind)?.entries() ?? []) d.set(k, v); this.dict!.set(N(kind), d) }
    return getDict(this.dict, kind)!
  }
  add(kind: string, prefix: string, o: PDFObject): string {
    const d = this.sub(kind)
    let i = 1
    while (d.has(N(prefix + i))) i++
    d.set(N(prefix + i), o)
    return `/${prefix}${i}`
  }
}
/** Ressourcen für die Seite selbst: ohne das unverändert aus dem Seitenbaum Übernommene, das Betrachter weiterhin dort finden */
function ownRes(page: { node: PDFDict }, all: PDFDict | undefined, now: PDFDict): PDFDict {
  const near = resLevels(page)[0]
  if (!near || near === all) return now
  const out = PDFDict.withContext(now.context)
  for (const [k, v] of now.entries()) {
    const cat = now.context.lookup(v), kind = k.decodeText(), mine = getDict(near, kind), was = getDict(all, kind)
    if (!(cat instanceof PDFDict)) { if (near.has(k)) out.set(k, v); continue }
    const c = PDFDict.withContext(now.context)
    for (const [n, x] of cat.entries()) if (mine?.has(n) || was?.get(n) !== x) c.set(n, x)
    if (near.has(k) || c.keys().length) out.set(k, c)
  }
  return out
}
/** Diese Rubriken können keinen Text und kein Bild enthalten */
const HARMLESS = new Set(['ColorSpace', 'Shading', 'ProcSet'])
/** Ressourcen und deren Rubriken auf allen Ebenen, die pdf-lib nicht lesen konnte */
function badRes(page: PDFDict): PDFObject[] {
  const out: PDFObject[] = [], seen = new Set<PDFDict>()
  for (let d: PDFDict | undefined = page; d && !seen.has(d); d = getDict(d, 'Parent')) {
    seen.add(d)
    const r = get(d, 'Resources')
    for (const o of [r, ...(r instanceof PDFDict ? r.keys().map(k => k.decodeText()).filter(k => !HARMLESS.has(k)).map(k => get(r, k)) : [])]) if (o instanceof PDFInvalidObject) out.push(o)
  }
  return out
}
const WORDING = ['ActualText', 'Alt', 'E', 'Phoneme']
/** Enthält die Angabe irgendwo eine Zeichenkette? */
function texty(ctx: PDFContext, raw: PDFObject, depth = 0): boolean {
  const o = ctx.lookup(raw)
  return isText(o) || o instanceof PDFInvalidObject || depth > 8 || (o instanceof PDFDict ? o.values() : o instanceof PDFArray ? o.asArray() : []).some(v => texty(ctx, v, depth + 1))
}
/** Angaben, die beim Kopieren eines Bilds oder Formulars nicht mitkommen: Verpackung, Zweitfassungen, Metadaten */
const DROP = ['Filter', 'DecodeParms', 'Length', 'Metadata', 'Alternates', 'OPI', 'ID', 'PieceInfo', 'LastModified', 'AF', 'Ref', 'StructParent', 'Measure', 'PtData', 'DL']
export const copyDict = (ctx: PDFContext, d: PDFDict, without: string[]) => { const out = PDFDict.withContext(ctx), no = new Set(without.map(N)); for (const [k, v] of d.entries()) if (!no.has(k)) out.set(k, v); return out }
const withBytes = (ctx: PDFContext, d: PDFDict, bytes: Uint8Array): PDFRef => {
  const s = ctx.flateStream(bytes)
  d.set(N('Filter'), N('FlateDecode'))
  return ctx.register(PDFRawStream.of(d, s.contents))
}

/** Befehle, die etwas aus den Ressourcen beim Namen nennen */
const NAMED: Record<string, string | undefined> = { Do: 'XObject', gs: 'ExtGState', sh: 'Shading', scn: 'Pattern', SCN: 'Pattern', BDC: 'Properties', DP: 'Properties' }
const STATE = new Set(['Tc', 'Tw', 'Tz', 'TL', 'Tf', 'Ts', 'Tr'])
const PLACE = new Set(['Td', 'TD', 'Tm', 'T*'])
const PATH = new Set(['m', 'l', 'c', 'v', 'y', 'h', 're'])
const PAINT = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n'])
/** Teilpfad: Punkte auf der Seite (Kurven als Streckenzug) und die Befehle, aus denen er entstand (null: nur mit den Vorgängern verständlich) */
interface Sub { pts: number[]; closed: boolean; ops: Op[] | null }

class Pass {
  changed = false
  private out: Uint8Array[] = []
  private m: Machine
  private job: Job; private src: Uint8Array; private res: Res; private depth: number
  private ops: Op[] = []
  // Text: Positionen und Textzustand warten bis zum nächsten bleibenden Zeichen. Fällt der Text dazwischen weg, bleibt nur EINE Position
  // übrig; sonst verrieten die Abstände der einzeln gesetzten Zeichen das entfernte Wort.
  private pend: Op[] = []
  private collapsed = false
  /** Vorschub entfernter Zeichen, der vor dem nächsten bleibenden nachzuholen ist */
  private gap: number | null = null
  /** Abweichung durch das Runden der Lücken; wird mit der nächsten Lücke ausgeglichen */
  private drift = 0
  private subs: Sub[] = []; private pathOps: Op[] = []; private clip: Op | null = null; private odd = false; private slip = false
  /** Maßstab, in dem der offene Pfad entstanden ist. Er überdauert q, Q und cm (pdf-lib lässt bei Feldern Pfade so offen). */
  private scale: Mat | null = null
  private cur: [number, number] | null = null; private from: [number, number] = [0, 0]
  private marks: { drop: boolean; hide: boolean }[] = []
  private hiding = 0
  /** Zahl der Befehle, die etwas zeichnen und stehen bleiben */
  drawn = 0
  /** Offene q: Stelle in der Ausgabe und Stand davor. Eine Gruppe, aus der alles entfernt ist, entfällt ganz: Steht jedes Zeichen in einer eigenen, verriete ihr cm die Einzelbreiten. */
  private groups: { at: number; drawn: number; lost: number; marks: number; mark: unknown }[] = []
  /** Letztes cm, seit dem nichts gezeichnet wurde: Fällt der Text dazwischen weg, wird es mit dem nächsten zusammengefasst */
  private lastCm: { at: number; lost: number; m: Mat } | null = null
  private bt = -1
  /** Stelle des laufenden Befehls in der Zeichenreihenfolge, wie glyphsOf sie zählt */
  private at: number[]; private origin: number[]

  constructor(job: Job, src: Uint8Array, res: Res, gs: GS, depth: number, path: number[] = []) { this.origin = this.at = path; this.job = job; this.src = src; this.res = res; this.depth = depth; this.m = new Machine(gs, res.dict) }

  run(): Uint8Array {
    this.ops = parseContent(this.src)
    if ((this.job.ops += this.ops.length) > MAX_OPS) throw new Abort('size')
    this.ops.forEach((o, i) => this.op(o, i))
    if (this.m.inText) { this.endText(); this.text('ET') }
    if (this.pathOps.length) this.changed = true
    for (let i = this.m.stack.length; i > 0; i--) this.text('Q')
    for (const p of this.layerNames) this.res.sub('Properties').delete(p)
    return joinBytes(this.out)
  }
  private text(s: string) { this.out.push(latin(s)) }
  /** Wartenden Textzustand ausgeben, bevor etwas anderes davon abhängt */
  private flush() { if (this.pend.length) { this.place(this.collapsed, this.m.inText); this.lastCm = null } }
  private emit(o: Op) {
    if (!o.comment) { this.out.push(this.src.subarray(o.start, o.end)); return }
    if (o.inline) throw new Abort('image')
    this.text([...o.args.map(String), o.op].join(' '))
  }
  /** Was pdf-lib nicht lesen konnte, zeigen Betrachter unter Umständen trotzdem an: Es lässt sich weder prüfen noch bereinigen */
  private readable(kind: string, name: PDFObject | undefined) {
    const c = get(this.m.res, kind), o = c instanceof PDFInvalidObject ? c : this.m.lookup(kind, name)
    const mask = kind === 'ExtGState' ? get(dictOf(o), 'SMask') : undefined
    if ([o, mask, get(dictOf(mask), 'G'), ...(kind === 'XObject' ? ['Resources', 'SMask', 'Mask'].map(k => get(dictOf(o), k)) : [])].some(x => x instanceof PDFInvalidObject)) throw new Abort('object')
  }
  private op(o: Op, i: number) {
    const m = this.m
    if (this.job.mode.covers?.length) this.at = [...this.origin, i]
    if (!OPERATORS.has(o.op)) throw new Abort('op')
    const kind = NAMED[o.op]
    if (kind) this.readable(kind, o.args[kind === 'Properties' ? 1 : o.args.length - 1])
    if (SHOW.has(o.op)) { this.show(o, i); return }
    if (PATH.has(o.op)) { this.path(o); return }
    if (PAINT.has(o.op)) { this.paint(o); return }
    if (STATE.has(o.op) || o.op === 'gs') { m.step(o); if (m.inText || this.pend.length) this.pend.push(o); else { if (o.op === 'gs') this.lastCm = null; this.emit(o) } return }
    if (PLACE.has(o.op)) {
      if (!m.inText) throw new Abort('text')
      m.step(o); this.pend.push(o); this.gap = null; this.drift = 0
      return
    }
    switch (o.op) {
      case 'q': case 'Q':
        // Ob die Textposition dazugehört, handhaben die Programme verschieden
        if (m.inText) throw new Abort('text')
        if (this.clip) this.odd = true
        if (o.op === 'Q' && !m.stack.length) { this.changed = true; return }
        this.lastCm = null
        if (o.op === 'q') { this.flush(); this.groups.push({ at: this.out.length, drawn: this.drawn, lost: this.job.n.removed, marks: this.marks.length, mark: this.marks[this.marks.length - 1] }); break }
        this.pend = []; this.collapsed = false // gilt nach Q ohnehin nicht mehr
        const g = this.groups.pop()
        if (g && g.drawn === this.drawn && g.lost !== this.job.n.removed && g.marks === this.marks.length && g.mark === this.marks[this.marks.length - 1]) { m.step(o); this.out.length = g.at; return }
        break
      case 'cm': {
        if (this.pend.some(x => x.op === 'gs')) this.flush() // eine weiche Maske gilt im Maßstab, in dem sie gesetzt wird
        const last = this.lastCm
        m.step(o)
        const own = o.args.map(x => (x as PDFNumber).asNumber()) as Mat
        if (last && last.lost !== this.job.n.removed) {
          this.out[last.at] = new Uint8Array(0)
          this.lastCm = { at: this.out.length, lost: this.job.n.removed, m: mul(own, last.m) }
          this.text(this.lastCm.m.map(fine).join(' ') + ' cm')
        } else { this.lastCm = { at: this.out.length, lost: this.job.n.removed, m: own }; this.emit(o) }
        return
      }
      case 'BT': if (m.inText) throw new Abort('text'); if (this.pathOps.length) this.odd = true; this.bt = this.out.length; break
      case 'ET':
        if (!m.inText) throw new Abort('text')
        if (this.collapsed && this.out.length === this.bt + 1) {
          // Alles entfernt: Der Textblock entfällt, nur sein Zustand wirkt weiter. Sonst zeigte die Zahl der leeren Blöcke die Zahl der Zeichen.
          this.out.length = this.bt; this.gap = null; this.drift = 0
          const tl = this.pend.some(x => x.op === 'TL' || x.op === 'TD')
          this.pend = this.pend.filter(x => !PLACE.has(x.op) && x.op !== 'TL')
          if (tl) this.pend.push({ op: 'TL', args: [PDFNumber.of(m.gs.tl)], start: 0, end: 0, comment: true })
          m.step(o); return
        }
        this.endText(); break
      case 'W': case 'W*': this.clip = o; return
      case 'Do': this.flush(); this.xobject(o); return
      case 'BI': this.flush(); this.image(o, o.inline!.dict, o.inline!.data, undefined, true); return
      case 'sh': this.flush(); this.shading(o); return
      case 'w': case 'J': case 'j': case 'M': case 'd': case 'ri': case 'i': if (this.pend.some(x => x.op === 'gs')) this.flush(); break
      case 'BMC': this.marks.push({ drop: false, hide: false }); break
      case 'BDC': case 'DP': this.mark(o); return
      case 'EMC': { const t = this.marks.pop(); if (t?.hide) this.hiding--; if (t?.drop) return; break }
    }
    m.step(o); this.emit(o)
  }

  // -------------------------------- Text
  private place(collapsed: boolean, withPos: boolean) {
    if (!collapsed) this.pend.forEach(o => this.emit(o))
    else {
      const last = new Map<string, number>(), tail = this.pend.map(o => o.op).lastIndexOf('gs')
      this.pend.forEach((o, i) => { if (i > tail) last.set(o.op, i) })
      this.pend.forEach((o, i) => { if (!PLACE.has(o.op) && o.op !== 'TL' && (i <= tail || last.get(o.op) === i)) this.emit(o) })
      if (this.pend.some(o => o.op === 'TL' || o.op === 'TD')) this.text(`${fmt(this.m.gs.tl, 5)} TL`)
      if (withPos && this.pend.some(o => PLACE.has(o.op))) this.text(this.m.tlm.map(fine).join(' ') + ' Tm')
    }
    if (this.pend.some(o => o.op === 'gs')) this.lastCm = null
    this.pend = []; this.collapsed = false
  }
  private endText() { this.place(this.collapsed, false); this.gap = null; this.drift = 0 }
  /** Lücke als TJ-Wert, gerundet auf rund 0,1 pt */
  private gapValue(tx: number): string {
    const g = this.m.gs, k = g.size * g.th, t = mul(this.m.tm, g.ctm), unit = Math.abs(k) * Math.hypot(t[0], t[1]) / 1000
    if (Math.abs(k) < 1e-9 || !(unit > 1e-9)) throw new Abort('text')
    const raw = 0.1 / unit, step = raw >= 1 ? Math.floor(raw) : raw, n = Math.round(-(tx - this.drift) * 1000 / k / step) * step
    this.drift += -n * k / 1000 - tx
    return fmt(n)
  }
  private show(o: Op, i: number) {
    const m = this.m, g = m.gs, { rects, keep, invisible, covers } = this.job.mode
    if (!m.inText) throw new Abort('text')
    const quote = o.op === "'" || o.op === '"'
    m.step(o)
    if (quote) { this.gap = null; this.drift = 0 }
    const list = m.show(o), unseen = invisibleText(g)
    const lost = this.hiding > 0 || (!!invisible && unseen && (g.tr < 4 || !this.clips(i))), over = invisible && covers && g.tr < 4 ? covers.filter(c => after(c.at, this.at)) : []
    if (!list) {
      if (lost || m.strip().some(s => rects.some(r => touch(s, r)))) throw new Abort(g.font?.vertical ? 'vertical' : 'font')
      this.whole(o, quote); return
    }
    // Nur Verschiebungen zwischen entfernten Zeichen: mit in die Lücke, sonst stünde dort jede Einzelbreite
    if ((this.gap !== null || this.collapsed) && !quote && !list.some(s => s.code)) { this.changed = true; this.gap = (this.gap ?? 0) + list.reduce((n, s) => n + s.tx, 0); return }
    const gone = (s: Shown) => !!s.box && (lost || onPictures(s.box, over) || covered(s.box, unseen, rects) || (!!keep && g.tr < 4 && apart(boxOf(s.box), keep)))
    const flags = list.map(gone), count = flags.filter(Boolean).length
    if (!count) { this.whole(o, quote); return }
    // Text als Beschneidungspfad: Ohne die Zeichen würde sichtbar, was sie bisher ausgespart haben
    if (g.tr >= 4 && !(invisible && lost && !this.hiding)) throw new Abort('clip')
    if (rects.length && this.masked()) throw new Abort('mask')
    this.changed = true; this.job.n.glyphs += count; this.job.n.removed++
    if (g.fontObj instanceof PDFRef) this.job.touched.add(g.fontObj)
    const fd = g.fontObj && this.job.doc.context.lookup(g.fontObj)
    if (fd instanceof PDFDict) this.job.fonts.add(fd)
    if (quote) this.split(o)
    if (list.every((s, k) => !s.code || flags[k])) { this.collapsed = true; this.gap = (this.gap ?? 0) + list.reduce((n, s) => n + s.tx, 0); return }
    this.place(this.collapsed, true); this.drawn++; this.lastCm = null
    let str = '', hex = '', acc = this.gap ?? 0, open = this.gap !== null, nums: number[] = []
    const number = (v: string) => { if (hex) { str += `<${hex}>`; hex = '' } str += v + ' ' }
    list.forEach((s, k) => {
      if (!s.code || flags[k]) { acc += s.tx; if (s.code) open = true; else nums.push(s.num!); return }
      if (open) number(this.gapValue(acc)); else nums.forEach(n => number(fmt(n, 5)))
      hex += toHex(s.code.bytes); acc = 0; nums = []; open = false
    })
    this.gap = open ? acc : null
    if (!open) nums.forEach(n => number(fmt(n, 5)))
    this.text(`[${str}${hex && `<${hex}>`}] TJ`)
  }
  /** ' und " in ihre Bestandteile zerlegen */
  private split(o: Op) {
    const part = (op: string, args: PDFObject[]) => this.pend.push({ op, args, start: 0, end: 0, comment: true })
    if (o.op === '"') { part('Tw', [o.args[0]]); part('Tc', [o.args[1]]) }
    part('T*', [])
  }
  /** Textbefehl, von dem alles bleibt */
  private whole(o: Op, quote: boolean) {
    const apartFrom = quote && this.collapsed
    if (apartFrom) this.split(o)
    this.place(this.collapsed, true); this.drawn++; this.lastCm = null
    if (this.gap !== null) { this.text(`[${this.gapValue(this.gap)}] TJ`); this.gap = null }
    if (apartFrom) this.text(`${o.args[o.args.length - 1]} Tj`); else this.emit(o)
  }
  /** Wird nach diesem Text (Tr 7) innerhalb seines Zustands noch gezeichnet? Dann wirkt er als Beschneidung. */
  private clips(i: number): boolean {
    for (let k = i + 1, depth = 0, out = false; k < this.ops.length; k++) {
      const op = this.ops[k].op
      if (op === 'ET') out = true
      else if (op === 'q') depth++
      else if (op === 'Q') { if (--depth < 0) return false }
      else if (out && ((PAINT.has(op) && op !== 'n') || SHOW.has(op) || op === 'Do' || op === 'BI' || op === 'sh')) return true
    }
    return false
  }

  // -------------------------------- Pfade
  private path(o: Op) {
    const a = o.args.map(x => x instanceof PDFNumber ? x.asNumber() : NaN), c = this.m.gs.ctm
    if (a.some(Number.isNaN) || a.length !== ({ m: 2, l: 2, c: 6, v: 4, y: 4, h: 0, re: 4 } as Record<string, number>)[o.op]) throw new Abort('path')
    // Manche Programme schließen nach dem Zeichnen noch einmal einen Pfad, den es nicht mehr gibt: ohne Wirkung
    if (o.op === 'h' && !this.pathOps.length) return
    if (this.pathOps.length) this.sameScale()
    this.scale = c; this.pathOps.push(o)
    if (o.op === 'm') { this.subs.push({ pts: [...apply(c, a[0], a[1])], closed: false, ops: [o] }); this.cur = this.from = [a[0], a[1]]; return }
    if (o.op === 're') {
      const [x, y, w, h] = a
      this.subs.push({ pts: [...apply(c, x, y), ...apply(c, x + w, y), ...apply(c, x + w, y + h), ...apply(c, x, y + h)], closed: true, ops: [o] })
      this.cur = this.from = [x, y]; return
    }
    let s = this.subs[this.subs.length - 1]
    if (!s || !this.cur) throw new Abort('path')
    if (o.op === 'h') { if (!s.closed) { s.closed = true; s.ops?.push(o) } this.cur = this.from; return }
    if (s.closed) this.subs.push(s = { pts: [...apply(c, ...this.from)], closed: false, ops: null })
    s.ops?.push(o)
    const [x, y] = this.cur
    if (o.op === 'l') s.pts.push(...apply(c, a[0], a[1]))
    else {
      const p = o.op === 'c' ? a : o.op === 'v' ? [x, y, ...a] : [a[0], a[1], a[2], a[3], a[2], a[3]]
      const [p0, p1, p2, p3] = [apply(c, x, y), apply(c, p[0], p[1]), apply(c, p[2], p[3]), apply(c, p[4], p[5])]
      const bend = Math.max(Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]), Math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]))
      const n = Math.min(200, Math.max(1, Math.ceil(Math.sqrt(0.75 * bend / 0.02)))) // Abweichung höchstens 0,02 pt
      for (let k = 1; k <= n; k++) {
        const t = k / n, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
        s.pts.push(w[0] * p0[0] + w[1] * p1[0] + w[2] * p2[0] + w[3] * p3[0], w[0] * p0[1] + w[1] * p1[1] + w[2] * p2[1] + w[3] * p3[1])
      }
      if ((this.job.points += n) > MAX_POINTS) throw new Abort('size')
    }
    this.cur = [a[a.length - 2], a[a.length - 1]]
  }
  /** Hat der Maßstab seit Beginn des Pfads gewechselt, legen ihn die Betrachter verschieden aus */
  private sameScale() {
    const c = this.m.gs.ctm
    if (!this.pathOps.length || !this.scale?.some((v, i) => Math.abs(v - c[i]) > 1e-9)) return
    // Um eine Randbreite verschoben, sonst gleich: So schreibt pdf-lib gefüllte Felder. Als Beschneidung ohne Belang, gezeichnet nicht
    if (this.scale.every((v, i) => Math.abs(v - c[i]) <= (i < 4 ? 1e-9 : 2))) this.slip = true; else this.odd = true
  }
  private paint(o: Op) {
    this.sameScale()
    const g = this.m.gs, { rects, keep } = this.job.mode, subs = this.subs, clip = this.clip, all = this.pathOps, last = subs[subs.length - 1]
    const fill = /^[fFBb]/.test(o.op), stroke = /^[SsBb]/.test(o.op), shut = /^[sb]/.test(o.op) && last && !last.closed, eo = o.op.endsWith('*')
    const { odd, slip } = this
    this.subs = []; this.pathOps = []; this.clip = null; this.cur = null; this.odd = this.slip = false
    if (this.pend.some(x => x.op === 'gs')) this.flush()
    if (!all.length) { this.emit(o); return }
    if (odd || (slip && o.op !== 'n')) throw new Abort('path')
    // g.clip bleibt unverändert, also eher zu groß: Geprüft wird dann mehr, nie weniger
    if (slip) { this.lastCm = null; all.forEach(x => this.emit(x)); if (clip) this.emit(clip); this.emit(o); return }
    if (shut) last.closed = true
    const [big, small] = stretch(g.ctm), hw = stroke ? g.lw / 2 * big : 0
    const shape = boxOf(subs.flatMap(s => { const b = boxOf(s.pts); return [b.x0, b.y0, b.x1, b.y1] })), box = { x0: shape.x0 - hw, y0: shape.y0 - hw, x1: shape.x1 + hw, y1: shape.y1 + hw }
    const seen = meet(g.clip, box), same = () => { if (o.op !== 'n') this.drawn++; this.lastCm = null; all.forEach(x => this.emit(x)); if (clip) this.emit(clip); this.emit(o) }
    if (clip) g.clip = meet(g.clip, shape)
    const drop = this.hiding > 0 || (!!keep && apart({ x0: box.x0 - 10 * hw, y0: box.y0 - 10 * hw, x1: box.x1 + 10 * hw, y1: box.y1 + 10 * hw }, keep))
    if (drop && o.op !== 'n') {
      this.changed = true; this.job.n.removed++; this.job.n.paths++
      if (clip) { this.lastCm = null; all.forEach(x => this.emit(x)); this.emit(clip); this.text('n') }
      return
    }
    if (o.op !== 'n' && rects.some(r => near(seen, r))) {
      if (this.masked()) throw new Abort('mask')
      if ((fill && g.fill && risky(g.fill)) || (stroke && g.stroke && risky(g.stroke))) throw new Abort('pattern')
    }
    const hit = (fill || clip) && subs.some(s => s.pts.length > 2 && rects.some(r => near(grow0(s.pts), r) && edgeIn(s.pts, inner(r))))
    const lines = stroke ? subs.map(s => cutLine(s, rects, hw, g.lw / 2 * small)) : []
    if (!hit && !lines.some(Boolean)) { same(); return }
    this.changed = true; this.job.n.paths++; this.job.n.removed++
    const inv = invert(g.ctm), digits = Math.max(0, Math.min(9, Math.ceil(3 + Math.log10(Math.max(1e-9, big)))))
    const back = (p: number[], closed: boolean) => {
      if (!inv) return ''
      let s = ''
      for (let i = 0; i < p.length; i += 2) { const [x, y] = apply(inv, p[i], p[i + 1]); s += `${fmt(x, digits)} ${fmt(y, digits)} ${i ? 'l' : 'm'} ` }
      return s + (closed ? 'h ' : '')
    }
    const write = (list: string[], end: string) => { if (list.length) { if (!/^W/.test(end)) this.drawn++; this.lastCm = null; list.forEach(s => this.text(s)); this.text(end) } }
    const wordy = (s: Sub, closed: boolean) => s.ops ? s.ops.map(x => { const at = this.out.length; this.emit(x); return latin1(this.out.splice(at)[0]) }).join(' ') + (closed && s.closed && !/^(h|re)$/.test(s.ops[s.ops.length - 1].op) ? ' h' : '') : back(s.pts, s.closed)
    const area: string[] = []
    if (fill || clip) for (const s of subs) {
      let list = [s.pts], cut = false
      for (const r of rects) list = list.flatMap(p => p.length > 2 && near(grow0(p), r) && edgeIn(p, inner(r)) ? (cut = true, carve(p, r)) : [p])
      if ((this.job.points += list.reduce((n, p) => n + p.length / 2, 0)) > MAX_POINTS) throw new Abort('size')
      if (cut) list.forEach(p => area.push(back(p, true))); else area.push(wordy(s, false))
    }
    if (fill) write(area.filter(Boolean), eo ? 'f*' : 'f')
    if (stroke) write(subs.flatMap((s, i) => { const l = lines[i]; return l ? l.map(p => back(p.pts, p.closed)) : [wordy(s, true)] }).filter(Boolean), 'S')
    // Bleibt vom Beschneidungspfad nichts übrig, muss er leer weiterwirken: Ohne ihn erschiene alles Folgende unbeschnitten
    if (clip) { if (!area.some(Boolean)) area.push('0 0 0 0 re'); write(area, clip.op); this.text('n') }
  }
  private masked() { const q = this.m.gs.mask; return !!q && this.job.mode.rects.some(r => touch(q, r)) }
  private shading(o: Op) {
    const g = this.m.gs, { rects } = this.job.mode
    if (this.hiding) { this.changed = true; this.job.n.removed++; return }
    if (rects.some(r => !g.clip || near(g.clip, r))) {
      if (this.masked()) throw new Abort('mask')
      if (complex(dictOf(this.m.lookup('Shading', o.args[0])))) throw new Abort('shading')
    }
    this.drawn++; this.lastCm = null; this.emit(o)
  }

  // -------------------------------- Ausgezeichneter Inhalt
  private mark(o: Op) {
    const { rects, hidden } = this.job.mode, p = o.args[1], d = p instanceof PDFDict ? p : dictOf(this.m.lookup('Properties', p)), open = o.op === 'BDC'
    if (open && hidden && o.args[0] === N('OC')) {
      if (!d) throw new Abort('layer') // welche Ebene gemeint ist, bleibt offen
      const hide = hidden(this.m.raw('Properties', p))
      this.marks.push({ drop: true, hide }); if (hide) this.hiding++
      if (p instanceof PDFName && getDict(this.res.dict, 'Properties')?.has(p)) this.layerNames.add(p)
      this.changed = true; return
    }
    if (open) this.marks.push({ drop: false, hide: false })
    // Außer der Sprache braucht hier nichts eine Zeichenkette; Programme legen den Wortlaut auch unter eigenen Schlüsseln ab. Ebenen tragen ihren Namen.
    const ctx = this.job.doc.context, drop = !rects.length || !d ? [] : d.entries().filter(([k, v]) => k !== N('Lang') && !/^OC(G|MD)$/.test(getName(d, 'Type') ?? '') && texty(ctx, v)).map(([k]) => k.decodeText())
    if (!drop.length) { this.emit(o); return }
    const c = copyDict(ctx, d!, drop)
    this.changed = true
    const old = this.m.raw('Properties', p)
    if (old instanceof PDFRef) this.job.touched.add(old) // steht oft in Ressourcen, die sich Seiten teilen
    const name = p instanceof PDFDict ? c.toString() : this.res.add('Properties', 'dmP', ctx.register(c))
    this.m.res = this.res.dict
    this.text(`${o.args[0]} ${name} ${o.op}`)
  }
  /** Namen der Ebenen in den Ressourcen; sie entfallen erst am Ende, weil derselbe Name mehrfach vorkommt */
  private layerNames = new Set<PDFName>()

  // -------------------------------- Bilder und Formulare
  private touchAll(o: PDFObject | undefined, depth = 0) {
    if (!(o instanceof PDFRef) || this.job.touched.has(o) || depth > MAX_DEPTH) return
    this.job.touched.add(o)
    const r = getDict(dictOf(this.job.doc.context.lookup(o)), 'Resources')
    for (const k of ['XObject', 'Font']) for (const v of getDict(r, k)?.values() ?? []) this.touchAll(v, depth + 1)
  }
  private xobject(o: Op) {
    const raw = this.m.raw('XObject', o.args[0]), s = this.m.lookup('XObject', o.args[0]), { rects, hidden } = this.job.mode, had = this.job.n.removed, size = this.out.length
    this.object(o, raw, s, rects, hidden)
    if (this.out.length > size || had === this.job.n.removed) { this.drawn++; this.lastCm = null }
  }
  private object(o: Op, raw: PDFObject | undefined, s: PDFObject | undefined, rects: Rect[], hidden: Mode['hidden']) {
    if (!(s instanceof PDFStream)) { this.emit(o); return }
    const drop = () => { this.changed = true; this.job.n.removed++; this.touchAll(raw) }
    if (this.hiding || hidden?.(s.dict.get(N('OC')))) { drop(); return }
    if (hidden) s.dict.delete(N('OC')) // sichtbar, und die Ebenen gibt es danach nicht mehr
    const kind = getName(s.dict, 'Subtype')
    if (kind === 'Image') this.image(o, s.dict, s.getContents(), raw, false)
    else if (kind === 'Form') this.form(o, s, raw, drop)
    else if (rects.length) drop() // PostScript-Fragmente zeigt kein Programm an, sie können aber Text enthalten
    else this.emit(o)
  }
  private form(o: Op, s: PDFStream, raw: PDFObject | undefined, drop: () => void) {
    const { doc, mode: { rects, keep, hidden, invisible, covers }, active, forms } = this.job, d = s.dict, g = this.m.gs
    const ctm = mul(asMat(get(d, 'Matrix')), g.ctm), b = numbers(get(d, 'BBox')), q = b?.length === 4 ? quad(ctm, b[0], b[1], b[2], b[3]) : null
    const box = q && boxOf(q)
    if (box && keep && apart(box, keep)) { drop(); return }
    if (rects.length && q && !rects.some(r => touch(q, r))) { this.emit(o); return }
    if (rects.length && this.masked()) throw new Abort('mask')
    if (box && rects.some(r => within(box, r))) { drop(); this.job.n.paths++; return }
    if (box && !rects.length && !hidden && !invisible && keep && !(box.x0 < keep.x0 || box.y0 < keep.y0 || box.x1 > keep.x1 || box.y1 > keep.y1)) { this.emit(o); return }
    if (++this.job.drawn > MAX_COPIES) throw new Abort('size')
    if (this.depth >= MAX_DEPTH) throw new Abort('depth')
    if (active.has(d)) throw new Abort('loop')
    const key = !rects.length && !covers?.length && raw instanceof PDFRef ? [raw, ctm.map(v => fmt(v, 3)), keep && Object.values(keep), g.tr, g.size, g.fontName, get(d, 'Resources') ? '' : 'erbt'].join('|') : ''
    let made = key && !key.endsWith('erbt') ? forms.get(key) : undefined
    if (made === undefined) {
      const own = getDict(d, 'Resources'), res = new Res(doc.context, own ?? this.res.dict)
      active.add(d)
      const pass = new Pass(this.job, streamBytes(s), res, { ...g, ctm, clip: box ? meet(g.clip, box) : g.clip }, this.depth + 1, this.at), bytes = pass.run()
      active.delete(d)
      made = null
      // Zeichnet es nichts mehr, entfällt auch sein Aufruf: Dessen Lage verriete sonst, wo der Inhalt stand
      if (pass.changed && !pass.drawn) { made = 'leer'; this.touchAll(raw) }
      else if (pass.changed) {
        const c = copyDict(doc.context, d, DROP)
        if (own || res.changed) c.set(N('Resources'), res.dict!)
        made = withBytes(doc.context, c, bytes)
        this.touchAll(raw)
      }
      if (key) forms.set(key, made)
    }
    if (!made) { this.emit(o); return }
    this.changed = true
    if (made === 'leer') return
    this.text(`${this.res.add('XObject', 'dmF', made)} Do`); this.m.res = this.res.dict
  }
  private image(o: Op, d: PDFDict, data: Uint8Array, raw: PDFObject | undefined, inline: boolean) {
    const g = this.m.gs, { rects, keep } = this.job.mode, q = quad(g.ctm, 0, 0, 1, 1), n = this.job.n, box = boxOf(q)
    if (this.hiding || (keep && apart(box, keep))) { this.changed = true; n.removed++; n.images++; this.touchAll(raw); return }
    const hits = rects.filter(r => touch(q, r))
    if (inline) { this.drawn++; this.lastCm = null }
    if (!hits.length) { this.emit(o); return }
    if (this.masked()) throw new Abort('mask')
    if (get(d, inline ? 'IM' : 'ImageMask') === PDFBool.True && g.fill && risky(g.fill)) throw new Abort('pattern')
    this.changed = true; n.images++; n.removed++; this.touchAll(raw)
    if (hits.some(r => within(box, r))) { if (inline) this.drawn--; return }
    const ref = this.blacken(d, data, hits, inline)
    this.text(`${this.res.add('XObject', 'dmI', ref)} Do`); this.m.res = this.res.dict
  }
  /** Neues Bild, in dem die Bildpunkte unter den Bereichen überschrieben sind */
  private blacken(d: PDFDict, raw: Uint8Array, rects: Rect[], inline: boolean): PDFRef {
    const ctx = this.job.doc.context, at = (long: string, short: string) => get(d, long) ?? (inline ? get(d, short) : undefined), num = (long: string, short: string) => { const v = at(long, short); return v instanceof PDFNumber ? v.asNumber() : undefined }
    if (!inline && (d.has(N('F')) || (getNum(d, 'SMaskInData') ?? 0) > 0)) throw new Abort('image')
    const w = num('Width', 'W') ?? 0, h = num('Height', 'H') ?? 0, stencil = at('ImageMask', 'IM') === PDFBool.True
    if (!(w > 0 && h > 0)) throw new Abort('image')
    if (w * h > MAX_PIXELS) throw new Abort('size')
    let dict: PDFDict
    if (inline) {
      dict = ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: w, Height: h })
      const cs = at('ColorSpace', 'CS')
      if (stencil) dict.set(N('ImageMask'), PDFBool.True); else if (cs) dict.set(N('ColorSpace'), this.space(cs))
      for (const [l, s] of [['BitsPerComponent', 'BPC'], ['Decode', 'D'], ['Interpolate', 'I'], ['Intent', 'Intent']]) { const v = at(l, s); if (v) dict.set(N(l), v) }
    } else dict = copyDict(ctx, d, DROP)
    let dec: ReturnType<typeof decode>
    try { dec = decode(d, raw) } catch { throw new Abort('image') }
    const cs = get(dict, 'ColorSpace'), ctm = this.m.gs.ctm
    let pixels: Uint8Array
    if (dec.rest === 'DCTDecode') {
      pixels = this.jpeg(dec.bytes, dec.parms, w, h, cs, get(dict, 'Decode'), get(dict, 'Mask'))
      if (!cs) dict.set(N('ColorSpace'), N(pixels.length === w * h ? 'DeviceGray' : 'DeviceRGB'))
      dict.set(N('BitsPerComponent'), PDFNumber.of(8))
      wipe(pixels, w, h, pixels.length / (w * h) * 8, ctm, rects, 0)
    } else {
      if (dec.rest) throw new Abort('image')
      const bpc = stencil ? 1 : getNum(dict, 'BitsPerComponent') ?? 8, n = stencil ? 1 : channels(cs)
      if (!n || ![1, 2, 4, 8, 16].includes(bpc)) throw new Abort('image')
      const size = Math.ceil(w * n * bpc / 8) * h
      if (size > 512e6) throw new Abort('size')
      pixels = new Uint8Array(size); pixels.set(dec.bytes.subarray(0, size))
      wipe(pixels, w, h, n * bpc, ctm, rects, 0)
    }
    // Die Maske zeichnet den Umriss des Inhalts nach: im Bereich voll deckend
    for (const key of ['SMask', 'Mask']) {
      const m = get(dict, key)
      if (!(m instanceof PDFStream)) continue
      const mw = getNum(m.dict, 'Width') ?? 0, mh = getNum(m.dict, 'Height') ?? 0, bpc = key === 'Mask' ? 1 : getNum(m.dict, 'BitsPerComponent') ?? 8
      if (!(mw > 0 && mh > 0) || mw * mh > MAX_PIXELS) throw new Abort('image')
      let md: ReturnType<typeof decode>
      try { md = decode(m.dict, m.getContents()) } catch { throw new Abort('image') }
      const inverted = numbers(get(m.dict, 'Decode'))?.[0] === 1, c = copyDict(ctx, m.dict, DROP)
      let px: Uint8Array
      if (md.rest === 'DCTDecode') { px = this.jpeg(md.bytes, md.parms, mw, mh, N('DeviceGray'), undefined, undefined); c.set(N('BitsPerComponent'), PDFNumber.of(8)) }
      else if (md.rest) throw new Abort('image')
      else { px = new Uint8Array(Math.ceil(mw * bpc / 8) * mh); px.set(md.bytes.subarray(0, px.length)) }
      wipe(px, mw, mh, md.rest ? 8 : bpc, ctm, rects, (key === 'SMask') !== inverted ? 255 : 0)
      dict.set(N(key), withBytes(ctx, c, px))
    }
    const ref = withBytes(ctx, dict, pixels)
    if (dec.rest === 'DCTDecode') this.job.photos.push({ ref, px: pixels, w, h })
    return ref
  }
  /** Farbraum eines Bilds im Strom ausschreiben: Kürzel und Namen aus den Ressourcen */
  private space(cs: PDFObject): PDFObject {
    if (cs instanceof PDFArray) return this.job.doc.context.obj(cs.asArray().map((x, i) => i < 2 && x instanceof PDFName ? (i === 0 && x === N('I') ? N('Indexed') : this.space(x)) : x) as never)
    if (!(cs instanceof PDFName)) return cs
    const long = ({ G: 'DeviceGray', RGB: 'DeviceRGB', CMYK: 'DeviceCMYK' } as Record<string, string>)[cs.decodeText()]
    return long ? N(long) : this.m.raw('ColorSpace', cs) ?? cs
  }
  private jpeg(bytes: Uint8Array, parms: PDFDict | undefined, w: number, h: number, cs: PDFObject | undefined, dec: PDFObject | undefined, mask: PDFObject | undefined): Uint8Array {
    const info = jpegInfo(bytes), n = cs ? channels(cs) : info?.n
    // Umgerechnet wird nur, was ein Betrachter als Grau oder RGB versteht; alles andere (CMYK, Palette, Sonderfarben) ergäbe falsche Farben
    const plain = !cs || (cs instanceof PDFName ? /^Device(Gray|RGB)$/ : /^(ICCBased|CalRGB|CalGray)$/).test((cs instanceof PDFArray ? cs.lookup(0) : cs)?.toString().slice(1) ?? '')
    if (!info || !plain || info.n !== n || (n !== 1 && n !== 3) || info.w !== w || info.h !== h || mask instanceof PDFArray || (numbers(dec)?.some((v, i) => v !== i % 2) ?? false) || (n === 3 && getNum(parms, 'ColorTransform') === 0)) throw new Abort('image')
    const key = hash(info.bytes)
    if (!this.job.jpeg.has(key)) throw new NeedJpeg(key, info.bytes)
    const p = this.job.jpeg.get(key)
    if (!p || p.width !== w || p.height !== h || p.data.length < w * h * 4) throw new Abort('jpeg')
    const out = new Uint8Array(w * h * n)
    for (let i = 0, k = 0; k < out.length; i += 4) { out[k++] = p.data[i]; if (n === 3) { out[k++] = p.data[i + 1]; out[k++] = p.data[i + 2] } }
    return out
  }
}
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s }
/** Umgebendes Rechteck mit etwas Zugabe, damit auch waagerechte und senkrechte Linien eine Fläche haben */
const grow0 = (p: number[]): Box => { const b = boxOf(p); return { x0: b.x0 - 0.1, y0: b.y0 - 0.1, x1: b.x1 + 0.1, y1: b.y1 + 0.1 } }
const within = (b: Box, r: Rect) => b.x0 >= r.x - 0.05 && b.y0 >= r.y - 0.05 && b.x1 <= r.x + r.w + 0.05 && b.y1 <= r.y + r.h + 0.05

/** Linienzug ohne die Teile im Bereich (samt halber Linienbreite); null = unberührt */
function cutLine(s: Sub, rects: Rect[], hw: number, body: number): { pts: number[]; closed: boolean }[] | null {
  const p = s.pts, n = p.length / 2, segs = s.closed && n > 1 ? n : n - 1
  if (n === 1) return rects.some(r => inside(p[0], p[1], p[0], p[1], grow(r, hw))) ? [] : null
  const out: { pts: number[]; closed: boolean }[] = []
  let any = false, cur: number[] | null = null, fromStart = false
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n, x0 = p[2 * i], y0 = p[2 * i + 1], x1 = p[2 * j], y1 = p[2 * j + 1], len = Math.hypot(x1 - x0, y1 - y0)
    const cuts = rects.flatMap(r => {
      const c = inside(x0, y0, x1, y1, grow(r, Math.max(0, hw - EPS)))
      if (!c) return []
      // Sehr breite Linie als Hintergrund: Der Bereich liegt ganz in ihr, sie verrät nichts
      const dx = (x1 - x0) / (len || 1), dy = (y1 - y0) / (len || 1)
      const full = len > 0 && [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].every(([x, y]) => { const t = (x - x0) * dx + (y - y0) * dy; return t >= 0 && t <= len && Math.abs((x - x0) * dy - (y - y0) * dx) <= body })
      return full ? [] : [c]
    }).sort((a, b) => a[0] - b[0])
    if (cuts.length) any = true
    let t = 0
    const at = (v: number): [number, number] => [x0 + (x1 - x0) * v, y0 + (y1 - y0) * v]
    for (const [a, z] of [...cuts, [1, 2]]) {
      if (a > t || (len === 0 && !cuts.length)) {
        if (!cur || t > 0) { cur = [...at(t)]; out.push({ pts: cur, closed: false }); if (i === 0 && t === 0) fromStart = true }
        cur.push(...at(Math.min(1, a)))
        if (a < 1) cur = null
      } else if (a <= t && z > t && a < 1) cur = null
      t = Math.max(t, z)
    }
  }
  if (!any) return null
  // Geschlossener Zug: Ende und Anfang hängen zusammen, wenn beide geblieben sind
  if (s.closed && cur && fromStart && out.length > 1) { const first = out.shift()!; cur.push(...first.pts.slice(2)) }
  return out
}
/** Verläufe, die ein Bild enthalten können: Funktion über die Fläche (1) und Netze (4–7) */
const complex = (d: PDFDict | undefined) => ![2, 3].includes(getNum(d, 'ShadingType') ?? 0)
/** Kann das Füllmuster selbst Inhalt tragen (Text, Bild, größere Zeichnung)? */
function risky(d: PDFDict): boolean {
  if (getNum(d, 'PatternType') === 2) return complex(getDict(d, 'Shading'))
  const s = patternStream(d)
  if (!s) return true
  try {
    const ops = parseContent(streamBytes(s))
    // Eine Kachel, die größer ist als übliche Schraffuren, kann eine ganze Zeichnung sein, auch in Umrisse gewandelte Schrift
    const b = numbers(get(d, 'BBox')), t = b?.length === 4 ? boxOf(quad(asMat(get(d, 'Matrix')), b[0], b[1], b[2], b[3])) : null
    if (!t || (Math.max(t.x1 - t.x0, t.y1 - t.y0) > 72 && ops.filter(o => PATH.has(o.op)).length > 2)) return true
    return ops.length > 300 || ops.some(o => SHOW.has(o.op) || ['Do', 'BI', 'sh'].includes(o.op) || (o.op === 'scn' && o.args[o.args.length - 1] instanceof PDFName))
  } catch { return true }
}
/** Der Zustand merkt sich nur das Wörterbuch des Musters; der Strom dazu steht im Dokument */
const patterns = new WeakMap<PDFContext, Map<PDFDict, PDFStream>>()
function patternStream(d: PDFDict): PDFStream | undefined {
  let map = patterns.get(d.context)
  if (!map) { map = new Map(); for (const [, o] of d.context.enumerateIndirectObjects()) if (o instanceof PDFStream && getNum(o.dict, 'PatternType') === 1) map.set(o.dict, o); patterns.set(d.context, map) }
  return map.get(d)
}

/** Farbkanäle eines Farbraums; undefined, wenn unbekannt */
export function channels(cs: PDFObject | undefined): number | undefined {
  const a = cs instanceof PDFArray ? items(cs) : [], name = cs instanceof PDFName ? cs : a[0]
  switch (name instanceof PDFName ? name.decodeText() : '') {
    case 'DeviceGray': case 'CalGray': case 'Indexed': case 'Separation': return 1
    case 'DeviceRGB': case 'CalRGB': case 'Lab': return 3
    case 'DeviceCMYK': return 4
    case 'ICCBased': return getNum(dictOf(a[1]), 'N')
    case 'DeviceN': return a[1] instanceof PDFArray ? a[1].size() : undefined
  }
  return undefined
}
/** Überschreibt alle Bildpunkte unter den Bereichen samt einem Punkt Rand; auch bei gedrehten Bildern */
export function wipe(px: Uint8Array, w: number, h: number, bits: number, m: Mat, rects: Rect[], value: number) {
  const row = Math.ceil(w * bits / 8), hx = (Math.abs(m[0]) / w + Math.abs(m[2]) / h) / 2, hy = (Math.abs(m[1]) / w + Math.abs(m[3]) / h) / 2
  for (const r of rects) for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h
    let lo = 0, hi = w - 1
    // Mittelpunkt des Bildpunkts x: Anfang + x · Schritt, je Achse eine Ungleichung
    for (const [p, s, a, b] of [[m[0] * 0.5 / w + m[2] * v + m[4], m[0] / w, r.x - 3 * hx, r.x + r.w + 3 * hx], [m[1] * 0.5 / w + m[3] * v + m[5], m[1] / w, r.y - 3 * hy, r.y + r.h + 3 * hy]]) {
      if (Math.abs(s) * w < 1e-9) { if (p < a + 1e-6 || p > b - 1e-6) hi = -1; continue }
      const t = (a - p) / s, u = (b - p) / s
      lo = Math.max(lo, Math.ceil(Math.min(t, u) + 1e-6)); hi = Math.min(hi, Math.floor(Math.max(t, u) - 1e-6))
    }
    if (lo > hi) continue
    const from = lo * bits, to = (hi + 1) * bits, a = from >> 3, z = to >> 3, base = y * row, head = 0xff >> (from & 7), tail = 0xff & ~(0xff >> (to & 7))
    const put = (i: number, mask: number) => { px[base + i] = px[base + i] & ~mask | value & mask }
    if (a === z) { put(a, head & tail); continue }
    put(a, head); px.fill(value, base + a + 1, base + z)
    if (tail) put(z, tail)
  }
}
/** Größe und Kanäle eines JPEG; bytes ohne Exif, Farbprofil und Kommentare: Der Browser dreht nach Exif und rechnet Profile um, PDF-Programme tun beides nicht */
export function jpegInfo(b: Uint8Array): { w: number; h: number; n: number; bytes: Uint8Array } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  const parts = [b.subarray(0, 2)]
  let w = 0, h = 0, n = 0
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return null
    const k = b[i + 1]
    if (k === 0xff) { i++; continue }
    const end = i + 2 + (b[i + 2] << 8 | b[i + 3])
    if (k >= 0xc0 && k <= 0xcf && k !== 0xc4 && k !== 0xc8 && k !== 0xcc) { h = b[i + 5] << 8 | b[i + 6]; w = b[i + 7] << 8 | b[i + 8]; n = b[i + 9] }
    if (k === 0xda) { parts.push(b.subarray(i)); break }
    if (!((k >= 0xe1 && k <= 0xef && k !== 0xee) || k === 0xfe)) parts.push(b.subarray(i, end))
    i = end
  }
  if (!w || !h) return null
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return { w, h, n, bytes: out }
}
function hash(b: Uint8Array): string { let x = 2166136261, y = 5381; for (let i = 0; i < b.length; i++) { x = Math.imul(x ^ b[i], 16777619); y = Math.imul(y, 33) + b[i] | 0 } return `${b.length}:${x}:${y}` }

// ---------------------------------------------------------------- Aufräumen
/** Wer benutzt was: sammelt alle Schriften und XObjects, die irgendwo noch gezeichnet werden. Gelesen werden nur Inhalte, über deren Ressourcen ein angefasstes Objekt erreichbar ist. */
function release(doc: PDFDocument, touched: Set<PDFRef>, fonts: Set<PDFDict> = new Set()) {
  if (!touched.size && !fonts.size) return
  const ctx = doc.context, used = new Set<PDFObject>(), reach = new Map<PDFDict, boolean>(), done = new Map<PDFObject, Set<unknown>>()
  /** Zeichencodes (mit ihrer Länge in Bytes), die von den Schriften noch gebraucht werden; null = nicht feststellbar */
  const codes = new Map<PDFDict, Map<number, number> | null>([...fonts].map(f => [f, new Map()])), bare = new Map<PDFObject, boolean>()
  const first = (o: PDFObject, by: unknown) => { let s = done.get(o); if (!s) done.set(o, s = new Set()); return !s.has(by) && !!s.add(by) }
  /** Schreibt ein Formular mit der Schrift, die sein Aufrufer gesetzt hat? */
  const inherits = (s: PDFStream, res: PDFDict | undefined, depth: number): boolean => {
    let hit = bare.get(s)
    if (hit !== undefined) return hit
    bare.set(s, false)
    try {
      const m = new Machine(newGS(), getDict(s.dict, 'Resources') ?? res)
      hit = parseContent(streamBytes(s)).some(o => {
        if (['q', 'Q', 'Tf', 'gs'].includes(o.op)) m.step(o)
        const f = o.op === 'Do' ? m.lookup('XObject', o.args[0]) : undefined
        return !m.gs.fontObj && (SHOW.has(o.op) || (f instanceof PDFStream && getName(f.dict, 'Subtype') === 'Form' && (depth > MAX_DEPTH || inherits(f, m.res, depth + 1))))
      })
    } catch { hit = true }
    bare.set(s, hit)
    return hit
  }
  const KINDS = ['XObject', 'Font', 'Pattern', 'ExtGState', 'Properties']
  const reaches = (res: PDFDict | undefined, depth: number): boolean => {
    if (!res || depth > 40) return false
    const hit = reach.get(res)
    if (hit !== undefined) return hit
    reach.set(res, false)
    let ok = false
    for (const k of KINDS) for (const v of getDict(res, k)?.values() ?? []) {
      const d = dictOf(ctx.lookup(v))
      if (touched.has(v as PDFRef) || fonts.has(d!) || reaches(getDict(d, 'Resources'), depth + 1) || (k === 'ExtGState' && (get(d, 'Font') || touched.has(getDict(d, 'SMask')?.get(N('G')) as PDFRef) || reaches(getDict(getDict(getDict(d, 'SMask'), 'G'), 'Resources'), depth + 1)))) ok = true
    }
    reach.set(res, ok)
    return ok
  }
  const scan = (bytes: () => Uint8Array, res: PDFDict | undefined, depth: number) => {
    if (depth > 40 || !reaches(res, 0)) return
    const m = new Machine(newGS(), res), stream = (o: PDFObject | undefined) => { if (o instanceof PDFStream && first(o, getDict(o.dict, 'Resources') ? 0 : res)) scan(() => streamBytes(o), getDict(o.dict, 'Resources') ?? res, depth + 1) }
    const font = (raw: PDFObject | undefined) => {
      if (raw) used.add(raw)
      const d = dictOf(raw && ctx.lookup(raw))
      if (getName(d, 'Subtype') === 'Type3' && first(d!, getDict(d, 'Resources') ? 0 : res)) { for (const p of getDict(d, 'CharProcs')?.values() ?? []) { const s = ctx.lookup(p); if (s instanceof PDFStream) scan(() => streamBytes(s), getDict(d, 'Resources') ?? res, depth + 1) } }
    }
    const name = (op: string, a: PDFObject | undefined) => {
      if (op === 'Do') { const raw = m.raw('XObject', a); if (raw) {
        used.add(raw)
        const s = ctx.lookup(raw), fd = m.gs.fontObj && ctx.lookup(m.gs.fontObj)
        for (const k of ['SMask', 'Mask']) { const r = dictOf(s)?.get(N(k)); if (r instanceof PDFRef) used.add(r) }
        if (s instanceof PDFStream && getName(s.dict, 'Subtype') === 'Form') { stream(s); if (codes.get(fd as PDFDict) && inherits(s, res, 0)) codes.set(fd as PDFDict, null) }
      } }
      else if (op === 'BDC' || op === 'DP') { const raw = m.raw('Properties', a); if (raw) used.add(raw) }
      else if (op === 'Tf') font(m.raw('Font', a))
      else if (op === 'scn' || op === 'SCN') { const raw = m.raw('Pattern', a); if (raw) used.add(raw); stream(m.lookup('Pattern', a)) }
      else if (op === 'gs') {
        const d = dictOf(m.lookup('ExtGState', a)), f = get(d, 'Font')
        for (const x of [m.raw('ExtGState', a), getDict(d, 'SMask')?.get(N('G'))]) if (x) used.add(x)
        if (f instanceof PDFArray) font(f.get(0)); stream(get(getDict(d, 'SMask'), 'G')) }
    }
    try {
      for (const o of parseContent(bytes())) {
        if (['q', 'Q', 'Tf', 'gs'].includes(o.op)) m.step(o)
        name(o.op, o.args[o.op === 'Tf' ? 0 : o.args.length - 1])
        const fd = SHOW.has(o.op) && m.gs.fontObj && ctx.lookup(m.gs.fontObj), used = codes.get(fd as PDFDict)
        if (!used) continue
        const last = o.args[o.args.length - 1]
        for (const t of last instanceof PDFArray ? last.asArray() : [last]) if (isText(t)) { const l = m.gs.font?.codes(t.asBytes()); if (l) l.forEach(c => used.set(codeOf(c.bytes), c.bytes.length)); else codes.set(fd as PDFDict, null) }
      }
    } catch {
      for (const f of fonts) codes.set(f, null)
      // Nicht zerlegbar: Was der Inhalt beim Namen nennt, zählt als benutzt
      let raw = ''
      try { raw = latin1(bytes()) } catch { return }
      for (const t of new Set([...raw.matchAll(/\/([^\s\0/<>[\](){}%]+)/g)].map(x => x[1]))) for (const op of ['Do', 'Tf', 'scn', 'gs', 'BDC']) name(op, N(t))
    }
  }
  // Vorlagenseiten stehen nicht im Seitenbaum, benutzen aber dieselben Schriften und Bilder
  const hiddenPages: PDFDict[] = [], tree = (d: PDFDict | undefined, depth: number) => {
    if (!d || depth > 40) return
    for (const k of items(get(d, 'Kids'))) tree(dictOf(k), depth + 1)
    items(get(d, 'Names')).forEach((v, i) => { if (i % 2 && v instanceof PDFDict) hiddenPages.push(v) })
  }
  for (const k of ['Templates', 'Pages']) tree(getDict(getDict(doc.catalog, 'Names'), k), 0)
  for (const page of [...doc.getPages(), ...hiddenPages.map(node => ({ node }))]) {
    let res: PDFDict | undefined
    try { res = pageRes(page) } catch { res = getDict(page.node, 'Resources') }
    scan(() => pageBytes(page), res, 0)
    for (const a of items(get(page.node, 'Annots'))) {
      const walk = (o: PDFObject | undefined, depth: number) => {
        if (o instanceof PDFStream) scan(() => streamBytes(o), getDict(o.dict, 'Resources'), 1)
        else if (o instanceof PDFDict && depth < 3) for (const v of o.values()) walk(ctx.lookup(v), depth + 1)
      }
      walk(get(dictOf(a), 'AP'), 0)
    }
  }
  for (const v of getDict(getDict(getDict(doc.catalog, 'AcroForm'), 'DR'), 'Font')?.values() ?? []) { used.add(v); fonts.delete(ctx.lookup(v) as PDFDict) }
  for (const f of fonts) { const c = codes.get(f); if (c) trimFont(f, c) }
  const dead = new Set([...touched].filter(r => !used.has(r)))
  if (!dead.size) return
  const seen = new Set<PDFObject>()
  const sweep = (o: PDFObject | undefined, depth: number) => {
    if (o instanceof PDFStream) o = o.dict
    if (o instanceof PDFDict) { if (seen.has(o) || depth > 100) return; seen.add(o); for (const [k, v] of o.entries()) if (v instanceof PDFRef) { if (dead.has(v)) o.delete(k) } else sweep(v, depth + 1) }
    else if (o instanceof PDFArray && depth < 100) for (const v of o.asArray()) if (!(v instanceof PDFRef)) sweep(v, depth + 1)
  }
  for (const [, o] of ctx.enumerateIndirectObjects()) sweep(o, 0)
  for (const r of dead) ctx.delete(r)
}

/** Nimmt aus einer Schrift, was nur zu nicht mehr benutzten Zeichen gehört. Eine Type3-Schrift kann ein ganzes Wort als ein Zeichen zeichnen, und ToUnicode kann einem Code ein ganzes Wort zuordnen. */
function trimFont(d: PDFDict, used: Map<number, number>) {
  const ctx = d.context, map = toUnicode(get(d, 'ToUnicode')), hex = (n: number, bytes: number) => n.toString(16).padStart(bytes * 2, '0')
  if (map && [...map.keys()].some(c => !used.has(c))) {
    const left = [...map].filter(([c]) => used.has(c)).sort((a, b) => a[0] - b[0]), sizes = [...new Set(left.map(([c]) => used.get(c)!))]
    if (!left.length) d.delete(N('ToUnicode'))
    else {
      let s = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /X def\n/CMapType 2 def\n${sizes.length} begincodespacerange\n${sizes.map(n => `<${'00'.repeat(n)}> <${'FF'.repeat(n)}>`).join('\n')}\nendcodespacerange\n`
      for (let i = 0; i < left.length; i += 100) { const part = left.slice(i, i + 100); s += `${part.length} beginbfchar\n${part.map(([c, t]) => `<${hex(c, used.get(c)!)}> <${Array.from({ length: t.length }, (_, k) => hex(t.charCodeAt(k), 2)).join('')}>`).join('\n')}\nendbfchar\n` }
      d.set(N('ToUnicode'), ctx.register(ctx.flateStream(s + 'endcmap\nend\nend')))
    }
  }
  const procs = getDict(d, 'CharProcs'), names = fontOf(d).names
  if (getName(d, 'Subtype') !== 'Type3' || !procs || !names || [...used.keys()].some(c => !names[c])) return
  const keep = new Set([...used.keys()].map(c => names[c])), left = PDFDict.withContext(ctx), enc = PDFDict.withContext(ctx), diff: PDFObject[] = []
  for (const [k, v] of procs.entries()) if (keep.has(k.decodeText())) left.set(k, v)
  for (const c of [...used.keys()].sort((a, b) => a - b)) diff.push(PDFNumber.of(c), N(names[c]!))
  enc.set(N('Type'), N('Encoding')); enc.set(N('Differences'), ctx.obj(diff as never))
  d.set(N('CharProcs'), left); d.set(N('Encoding'), enc)
}

// ---------------------------------------------------------------- Anmerkungen
interface Drawn { ref: PDFRef; at: Mat }
/** Anmerkungen im Bereich entfernen; was sie zeichnen, kommt als Formular zurück und wird wie der Seiteninhalt geschwärzt */
const rawText = (o: PDFInvalidObject) => { const b = new Uint8Array(o.sizeInBytes()); o.copyBytesInto(b, 0); return latin1(b) }
function takeAnnots(doc: PDFDocument, page: PDFPage, rects: Rect[], report: RedactReport, hidden: (oc: PDFObject | undefined) => boolean, plain: Set<number>): Drawn[] {
  const ctx = doc.context, raw = get(page.node, 'Annots'), list = raw instanceof PDFArray ? raw.asArray() : [], drawn: Drawn[] = [], gone = new Set<PDFObject>()
  const dict = (o: PDFObject | undefined) => dictOf(o && ctx.lookup(o)), lost: { ref: PDFRef; up: RegExpExecArray | null }[] = []
  for (const [i, x] of list.entries()) {
    const o = ctx.lookup(x)
    if (o instanceof PDFInvalidObject) { // für pdf-lib unlesbar, Betrachter zeigen sie an
      const t = rawText(o), r = [...t.matchAll(/\/Rect\s*\[([^\]]*)\]/g)], v = r.length === 1 ? r[0][1].trim().split(/\s+/).map(Number) : []
      if (v.length === 4 && v.every(Number.isFinite) && !rects.some(q => near(boxOf(v), q))) continue
      gone.add(x)
      if (/\/Subtype\s*\/Widget\b/.test(t)) { report.fields++; if (x instanceof PDFRef) lost.push({ ref: x, up: /\/Parent\s+(\d+)\s+(\d+)\s+R\b/.exec(t) }) } else report.annots++
      continue
    }
    const d = dictOf(o), r = numbers(get(d, 'Rect')), kind = getName(d, 'Subtype')
    if (!d || kind === 'Popup') continue
    const box = r?.length === 4 ? boxOf(r) : null
    // Nur beim Berühren im Hundertstel-Bereich bleibt sie; ohne lesbares Rechteck ist nichts sicher
    if (box && !rects.some(q => near(box, q))) continue
    gone.add(x)
    if (kind === 'Widget') report.fields++; else report.annots++
    if (!box || kind === 'Link' || (getNum(d, 'F') ?? 0) & (2 | 32) || hidden(d.get(N('OC')))) continue
    const ap = getDict(d, 'AP'), n = get(ap, 'N'), ref = n instanceof PDFDict ? n.get(N(getName(d, 'AS') ?? 'Off')) : ap?.get(N('N')), s = ref && ctx.lookup(ref), b = numbers(get(dictOf(s), 'BBox'))
    // Ohne gespeicherte Darstellung zeichnet jedes Programm sie selbst; zurückbringen lässt sie sich nicht
    if (!(ref instanceof PDFRef) || !(s instanceof PDFStream) || b?.length !== 4) { plain.add(i); if (kind !== 'Widget') report.plain++; continue }
    // BBox × Matrix wird auf Rect abgebildet (ISO 32000-1, 12.5.5)
    const t = boxOf(quad(asMat(get(s.dict, 'Matrix')), b[0], b[1], b[2], b[3])), w = t.x1 - t.x0, h = t.y1 - t.y0
    if (!(w > 0 && h > 0)) continue
    const c = copyDict(ctx, s.dict, [])
    c.set(N('Type'), N('XObject')); c.set(N('Subtype'), N('Form'))
    const dr = getDict(getDict(doc.catalog, 'AcroForm'), 'DR')
    if (!get(c, 'Resources')) c.set(N('Resources'), dr ?? ctx.obj({}))
    const sx = (box.x1 - box.x0) / w, sy = (box.y1 - box.y0) / h
    drawn.push({ ref: ctx.register(s instanceof PDFRawStream ? PDFRawStream.of(c, s.contents) : PDFRawStream.of(copyDict(ctx, c, ['Filter', 'DecodeParms']), streamBytes(s))), at: [sx, 0, 0, sy, box.x0 - t.x0 * sx, box.y0 - t.y0 * sy] })
  }
  if (!gone.size) return drawn
  // Antworten (auch Antworten auf Antworten) und Popups tragen denselben Text weiter
  for (let more = true; more;) {
    more = false
    for (const x of list) {
      if (gone.has(x)) continue
      const d = dict(x), up = d?.get(N('IRT')), parent = getName(d, 'Subtype') === 'Popup' ? d?.get(N('Parent')) : undefined
      if ((up && gone.has(up)) || (parent && gone.has(parent)) || list.some(y => gone.has(y) && dict(y)?.get(N('Popup')) === x)) { gone.add(x); more = true; if (up) report.annots++ }
    }
  }
  const widgets = [...gone].filter(x => x instanceof PDFRef && getName(dict(x), 'Subtype') === 'Widget') as PDFRef[]
  /** Ein unlesbares übergeordnetes Feld trägt den Wert: aus allen Listen nehmen und löschen */
  const dropParent = (p: PDFObject | null | undefined) => {
    const o = p instanceof PDFRef ? ctx.lookup(p) : undefined
    if (!(p instanceof PDFRef) || !(o instanceof PDFInvalidObject)) return
    // Weitere Felder darunter bleiben angemeldet; trägt es selbst einen Wert, tritt ein Feld ohne ihn an seine Stelle
    const t = rawText(o), kids = [...(/\/Kids\s*\[([^\]]*)\]/.exec(t)?.[1] ?? '').matchAll(/(\d+)\s+(\d+)\s+R\b/g)].map(m => PDFRef.of(+m[1], +m[2])).filter(k => !gone.has(k) && ctx.lookup(k))
    if (kids.length) {
      if (!/\/(V|DV|RV|Opt)(?![A-Za-z])/.test(t)) return
      const d = ctx.obj({ Kids: kids }), name = /\/T\s*(?:\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f\s]*)>)/.exec(t), up = /\/Parent\s+(\d+)\s+(\d+)\s+R\b/.exec(t)
      if (name) d.set(N('T'), name[1] !== undefined ? PDFString.of(name[1]) : PDFHexString.of(name[2]))
      const ft = /\/FT\s*\/(\w+)/.exec(t), ff = /\/Ff\s+(\d+)/.exec(t)
      if (ft) d.set(N('FT'), N(ft[1]))
      if (ff) d.set(N('Ff'), PDFNumber.of(+ff[1]))
      if (up) d.set(N('Parent'), PDFRef.of(+up[1], +up[2]))
      ctx.assign(p, d)
      return
    }
    for (const [, o] of ctx.enumerateIndirectObjects()) for (const k of ['Kids', 'Fields']) { const l = get(dictOf(o), k); if (l instanceof PDFArray) for (let i = l.size() - 1; i >= 0; i--) if (l.get(i) === p) l.remove(i) }
    const l = get(getDict(doc.catalog, 'AcroForm'), 'Fields')
    if (l instanceof PDFArray) for (let i = l.size() - 1; i >= 0; i--) if (l.get(i) === p) l.remove(i)
    ctx.delete(p)
  }
  for (const w of widgets) {
    let up = dict(w)?.get(N('Parent'))
    for (let i = 0, d = dict(up); d && i < 64; i++, d = dict(up)) up = d.get(N('Parent'))
    dropWidget(doc, w); dropParent(up)
  }
  for (const { up } of lost) dropParent(up && PDFRef.of(+up[1], +up[2]))
  for (const { ref, up } of lost) {
    // Der Wert steht im übergeordneten Feld; ohne weiteres Widget entfällt es
    const parent = up && PDFRef.of(+up[1], +up[2]), kids = get(dictOf(parent ? ctx.lookup(parent) : undefined), 'Kids')
    for (const l of [kids, get(getDict(doc.catalog, 'AcroForm'), 'Fields')]) if (l instanceof PDFArray) for (let i = l.size() - 1; i >= 0; i--) if (l.get(i) === ref) l.remove(i)
    if (parent && kids instanceof PDFArray && !kids.size()) dropWidget(doc, parent)
  }
  const keep = list.filter(x => !gone.has(x))
  if (keep.length) page.node.set(N('Annots'), ctx.obj(keep as never)); else page.node.delete(N('Annots'))
  for (const x of gone) { const pop = dict(x)?.get(N('Popup')); if (pop instanceof PDFRef) ctx.delete(pop); if (x instanceof PDFRef) ctx.delete(x) }
  return drawn
}

/** Ersatztexte in der Struktur: bei jedem Element, dessen Teilbaum eine der Seiten berührt */
function clearStruct(doc: PDFDocument, pages: Set<PDFRef>) {
  const seen = new Set<PDFDict>(), ctx = doc.context
  const visit = (d: PDFDict, pg: PDFObject | undefined, depth: number): boolean => {
    if (seen.has(d)) return false
    seen.add(d)
    // Unlesbare Elemente können den Wortlaut tragen; ohne sie bleibt der Rest des Strukturbaums gültig
    const lose = (raw: PDFObject | undefined) => { if (raw instanceof PDFRef && ctx.lookup(raw) instanceof PDFInvalidObject) ctx.delete(raw) }
    for (const raw of [d.get(N('K')), d.get(N('A')), ...[get(d, 'K'), get(d, 'A')].flatMap(x => x instanceof PDFArray ? x.asArray() : [])]) lose(raw)
    const own = d.get(N('Pg')) ?? pg, k = get(d, 'K')
    let hit = depth > 400 || pages.has(d.get(N('Pg')) as PDFRef)
    if (depth <= 400) for (const x of k instanceof PDFArray ? k.asArray() : k ? [k] : []) {
      const o = ctx.lookup(x)
      if (o instanceof PDFNumber) { if (pages.has(own as PDFRef)) hit = true }
      else if (o instanceof PDFDict) { if (o.has(N('S')) ? visit(o, own, depth + 1) : pages.has((o.get(N('Pg')) ?? own) as PDFRef)) hit = true }
    }
    if (hit) {
      for (const key of [...WORDING, 'T']) d.delete(N(key))
      const a = get(d, 'A')
      for (const x of a instanceof PDFArray ? items(a) : [a]) { const e = dictOf(x); for (const key of ['Summary', 'Desc', 'Contents']) e?.delete(N(key)); if (getName(e, 'O') === 'UserProperties') e!.delete(N('P')) }
    }
    return hit
  }
  const root = getDict(doc.catalog, 'StructTreeRoot')
  if (!root) return
  visit(root, undefined, 0)
  // Elemente, die nur noch die Rückverweise kennen (ParentTree, IDTree)
  const tree = (o: PDFObject | undefined, depth: number) => {
    const d = dictOf(o)
    if (!d || depth > 40) return
    for (const k of items(get(d, 'Kids'))) tree(k, depth + 1)
    for (const l of [get(d, 'Nums'), get(d, 'Names')]) if (l instanceof PDFArray) for (const x of l.asArray()) for (const raw of [x, ...(x instanceof PDFRef && ctx.lookup(x) instanceof PDFArray ? (ctx.lookup(x) as PDFArray).asArray() : x instanceof PDFArray ? x.asArray() : [])]) if (raw instanceof PDFRef && ctx.lookup(raw) instanceof PDFInvalidObject) ctx.delete(raw)
    for (const v of [...items(get(d, 'Nums')), ...items(get(d, 'Names'))]) for (const e of v instanceof PDFArray ? items(v) : [v]) {
      let pg: PDFObject | undefined, up = dictOf(e)
      for (let i = 0; up && !pg && i < 100; i++) {
        pg = up.get(N('Pg'))
        const next = getDict(up, 'P')
        if (!pg && !next && up !== root) pg = [...pages][0] // Kette unterbrochen: Die Seite ist nicht festzustellen, im Zweifel eine geschwärzte
        up = next
      }
      // Eltern zuerst nach unten: Ein Element ohne Pg erbt die Seite
      for (let i = 0, x = dictOf(e); x && i < 100 && !(x === root); i++) { if (x.has(N('S'))) visit(x, pg, 0); x = getDict(x, 'P') }
    }
  }
  tree(get(root, 'ParentTree'), 0); tree(get(root, 'IDTree'), 0)
}

// ---------------------------------------------------------------- Wortlaut
const SOFT = /[\s\xa0\xad\u200b-\u200f\u2060\ufeff]+/g
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(SOFT, '')
const LETTER = /[\p{L}\p{N}]/u
/** Wörter eines Texts, in der Schreibweise von norm */
const wordsIn = (s: string) => s.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u)
/** Text der Zeichen mit Leerzeichen an Lücken und Zeilenwechseln */
function spacedText(glyphs: Glyph[]): string {
  let out = '', last: Glyph | null = null
  for (const g of glyphs) {
    // Abstand der Kästen in beiden Richtungen: gilt auch für senkrecht laufenden Text
    if (last && Math.max(g.x - last.x - last.w, last.x - g.x - g.w, g.y - last.y - last.h, last.y - g.y - g.h) > 0.2 * Math.min(Math.max(g.w, g.h), Math.max(last.w, last.h))) out += ' '
    out += g.space ? ' ' : g.uni; last = g
  }
  return out
}
const HYPHEN = /[-\u2010\u2011]$/
/** Beginnt mit b eine andere Zeile als die von a? Gemessen quer zur Schreibrichtung */
const wraps = (a: PlacedGlyph, b: PlacedGlyph) => { const q = a.quad, x = q[2] - q[0], y = q[3] - q[1], n = Math.hypot(x, y), h = Math.hypot(q[6] - q[0], q[7] - q[1]); return n > 0 && Math.abs((b.quad[0] - q[0]) * y - (b.quad[1] - q[1]) * x) / n > 0.4 * h }
/** Text der Zeichen ohne die Trennstriche am Zeilenende */
const unbroken = (l: PlacedGlyph[]) => { const seen = l.filter(g => !g.space); return seen.map((g, i) => HYPHEN.test(g.uni) && seen[i + 1] && wraps(g, seen[i + 1]) ? '' : g.uni).join('') }
/** Zusammenhängende geschwärzte Stellen, je Zeile und im Ganzen; kurze nur, wenn die Stelle aus einem ganzen Wort besteht */
function wordings(glyphs: PlacedGlyph[], rects: Patch[], to: { long: Set<string>; short: Set<string> }): void {
  let line = '', all = '', last: PlacedGlyph | null = null, from = 0, upTo = 0
  const add = (s: string) => { const n = norm(s); if ([...n].length >= 4) to.long.add(n) }
  const short = () => {
    const n = wordsIn(all).filter(Boolean)
    if (n.length !== 1 || norm(all).length > n[0].length + 2 || ![2, 3].includes([...n[0]].length)) return
    // Das Wort darf über den Bereich nicht hinausreichen
    const near = wordsIn(spacedText(glyphs.slice(Math.max(0, from - 20), upTo + 21)))
    if (near.includes(n[0])) to.short.add(n[0])
  }
  const end = () => { add(line); add(all); if (all) { add(unbroken(glyphs.slice(from, upTo + 1))); short() } line = all = ''; last = null }
  for (const [i, g] of glyphs.entries()) {
    if (!covered(g.quad, g.hidden, rects) || !g.uni) { end(); continue }
    if (!all) from = i
    upTo = i
    if (last) {
      const h = Math.max(1, last.h, g.h), dy = Math.abs(g.y + g.h / 2 - last.y - last.h / 2), dx = g.x - last.x - last.w
      if (dy > 0.5 * h) { add(line); line = '' } else if (Math.abs(dx) > 2 * h) end()
    }
    line += g.uni; all += g.uni; last = g
  }
  end()
}
function textOf(o: PDFObject): string {
  if (!isText(o)) return ''
  try {
    const b = o.asBytes()
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b)
    return o.decodeText()
  } catch { return '' }
}
/** Ersetzt den Wortlaut in Lesezeichen; liefert die Zahl der geänderten */
function maskOutlines(doc: PDFDocument, { long, short }: Wording): number {
  let count = 0
  const seen = new Set<PDFDict>(), stack = [getDict(getDict(doc.catalog, 'Outlines'), 'First')]
  while (stack.length) {
    const d = stack.pop()
    if (!d || seen.has(d)) continue
    seen.add(d); stack.push(getDict(d, 'Next'), getDict(d, 'First'))
    const t = get(d, 'Title')
    if (!t) continue
    let title = textOf(t), hit = false
    // Lange Stellen zuerst, damit von „Muster GmbH“ nicht nur „Muster“ verschwindet
    for (const w of [...long].sort((a, b) => b.length - a.length)) for (let guard = 0; guard < 100; guard++) {
      const chars = [...title], owner: number[] = []
      let flat = ''
      chars.forEach((c, i) => { for (const x of norm(c)) { flat += x; for (let k = 0; k < x.length; k++) owner.push(i) } })
      const at = flat.indexOf(w)
      if (at < 0) break
      title = [...chars.slice(0, owner[at]), '█', ...chars.slice(owner[at + w.length - 1] + 1)].join(''); hit = true
    }
    for (const w of short) title = title.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, 'giu'), () => { hit = true; return '█' })
    if (hit) { d.set(N('Title'), PDFHexString.fromText(title)); count++ }
  }
  return count
}

type Where = RedactReport['left'][number]['where']
const LISTED = ['XObject', 'Properties', 'Pattern']
/** Was der Inhalt aus diesen Rubriken beim Namen nennt, auch in Formularen ohne eigene Ressourcen; null, wenn es sich nicht feststellen lässt */
function namesIn(bytes: Uint8Array, res: PDFDict | undefined): Set<string> | null {
  const out = new Set<string>(), seen = new Set<PDFObject>()
  // Weiche Masken und Type3-Zeichen ohne eigene Ressourcen lesen ebenfalls hier
  const loan = [...getDict(res, 'Font')?.values() ?? []].some(f => { const d = dictOf(res!.context.lookup(f)); return getName(d, 'Subtype') === 'Type3' && !getDict(d, 'Resources') }) || [...getDict(res, 'ExtGState')?.values() ?? []].some(x => { const g = getDict(getDict(dictOf(res!.context.lookup(x)), 'SMask'), 'G'); return !!g && !getDict(g, 'Resources') })
  if (loan) return null
  const run = (b: Uint8Array) => {
    for (const o of parseContent(b)) {
      const kind = NAMED[o.op], n = kind && LISTED.includes(kind) ? o.args[kind === 'Properties' ? 1 : o.args.length - 1] : undefined
      if (!(n instanceof PDFName)) continue
      out.add(`${kind}/${n.decodeText()}`)
      const s = res!.context.lookup(getDict(res, kind!)?.get(n))
      if (s instanceof PDFStream && kind !== 'Properties' && getName(s.dict, 'Subtype') !== 'Image' && !getDict(s.dict, 'Resources') && !seen.has(s)) { seen.add(s); run(streamBytes(s)) }
    }
  }
  try { if (res) run(bytes) } catch { return null }
  return out
}
/** Nimmt aus den Ressourcen der Seite, was ihr neuer Inhalt nicht mehr nennt: Sonst hinge das Entfernte weiter an ihr */
function prune(page: PDFPage, bytes: Uint8Array, res: PDFDict | undefined) {
  const own = getDict(page.node, 'Resources'), names = own && namesIn(bytes, res)
  if (!own || !names) return
  const c = copyDict(own.context, own, [])
  for (const k of LISTED) {
    const d = getDict(own, k), left = d?.entries().filter(([n]) => names.has(`${k}/${n.decodeText()}`))
    if (!d || !left || left.length === d.keys().length) continue
    const x = PDFDict.withContext(own.context)
    left.forEach(([n, v]) => x.set(n, v))
    if (left.length) c.set(N(k), x); else c.delete(N(k))
  }
  page.node.set(N('Resources'), c)
}
/** Sucht den Wortlaut in der fertigen Datei: im Text der Seiten, in allen Zeichenketten und in den Strömen, die Text enthalten können */
export async function findLeft(bytes: Uint8Array, { long: words, short }: Wording): Promise<RedactReport['left']> {
  if (!words.length && !short.length) return []
  const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), ctx = doc.context, out = new Map<string, RedactReport['left'][number]>()
  const has = (s: string) => { const n = norm(s); return words.some(w => n.includes(w)) }, little = new Set(short)
  /** Für lesbaren Text: auch die kurzen Wörter */
  const says = (s: string) => has(s) || (little.size > 0 && wordsIn(s).some(w => little.has(w)))
  const add = (where: Where, page?: number) => out.set(`${where}:${page ?? ''}`, page === undefined ? { where } : { where, page })
  const rawHas = (b: Uint8Array) => b.length < 30e6 && (has(latin1(b)) || (b.some(c => c > 127) && has(new TextDecoder().decode(b))) || (b.length > 3 && (b[0] === 0xfe || b[0] === 0xff) && has(new TextDecoder(b[0] === 0xfe ? 'utf-16be' : 'utf-16le').decode(b))))
  const contentHas = (b: Uint8Array, res: PDFDict | undefined) => {
    let hit = false
    const strings = (o: PDFObject, depth: number) => {
      if (isText(o)) hit ||= has(textOf(o)); else if (depth < 10 && o instanceof PDFDict) o.values().forEach(v => strings(v, depth + 1)); else if (depth < 10 && o instanceof PDFArray) o.asArray().forEach(v => strings(v, depth + 1))
    }
    try {
      const g = glyphsOf(b, res); hit = has(g.map(x => x.uni).join('')) || has(unbroken(g)) || (little.size > 0 && says(spacedText(g))); for (const o of parseContent(b)) {
        // Ein Wort steht in TJ oft in mehreren Stücken; Zahlen und Befehle dazwischen gehören nicht zum Text
        if (o.op === 'TJ' && o.args[0] instanceof PDFArray) hit ||= has(o.args[0].asArray().map(textOf).join(''))
        o.args.forEach(a => strings(a, 0))
      }
      return hit
    } catch { return rawHas(b) }
  }
  /** Schon Durchsuchtes: je Seite neu, weil dasselbe Objekt auf mehreren Seiten stehen kann; done merkt sich dafür das Ergebnis je Strom */
  let seen = new Set<PDFObject>()
  const every = new Set<PDFObject>(), done = new Map<PDFObject, boolean>()
  const stack: { o: PDFObject | undefined; where: Where; page?: number; key: string }[] = []
  /** Seiten, deren Inhalt schon als Ganzes durchsucht ist */
  const read = new Set<number>()
  const pages = new Map(doc.getPages().map((p, i) => [p.node as PDFDict, i]))
  const run = () => {
    while (stack.length) {
      const { o: raw, where, page, key } = stack.pop()!, o = ctx.lookup(raw)
      if (!o) continue
      if (isText(o)) { if (says(textOf(o))) add(where, page); continue }
      if (o instanceof PDFName) { if ((key === 'V' || key === 'DV') && says(o.decodeText())) add(where, page); continue }
      if (seen.has(o)) continue
      if (o instanceof PDFArray) { seen.add(o); for (const v of o.asArray()) stack.push({ o: v, where, page, key }); continue }
      if (o instanceof PDFInvalidObject) { seen.add(o); const b = new Uint8Array(o.sizeInBytes()); o.copyBytesInto(b, 0); if (rawHas(b)) add(where, page); continue }
      const d = dictOf(o)
      if (!d) continue
      // Eine andere Seite beginnt hier: Sie kommt in ihrem eigenen Durchgang
      if (pages.has(d) && pages.get(d) !== page) continue
      seen.add(o)
      const kind = getName(d, 'Subtype'), widget = kind === 'Widget'
      if (o instanceof PDFStream && kind !== 'Image' && !(key === 'Contents' && read.has(page!)) && !/^(FontFile\d?|CIDToGIDMap|CIDSet|ToUnicode|ICCBased)$/.test(key)) {
        let hit = done.get(o)
        if (hit === undefined) { try { const b = streamBytes(o); hit = kind === 'Form' || key === 'Contents' ? contentHas(b, getDict(d, 'Resources')) : rawHas(b) || (where === 'meta' && little.size > 0 && says(new TextDecoder().decode(b).replace(/<[^>]*>/g, ' '))) } catch { hit = false /* nicht entpackbar: dort lässt sich nichts suchen */ } done.set(o, hit) }
        if (hit) add(where, page)
      }
      for (const [k, v] of d.entries()) {
        const name = k.decodeText()
        if (name === 'Parent' && (page !== undefined || where !== 'field')) { if (widget) stack.push({ o: v, where: 'field', page, key: name }); continue }
        if (key === 'Dests' && has(name)) add(where, page)
        const next: Where = name === 'Metadata' || name === 'PieceInfo' ? 'meta' : name === 'EmbeddedFiles' || name === 'AF' || name === 'FS' || name === 'EF' ? 'attach' : widget || name === 'AcroForm' ? 'field'
          : page !== undefined && (name === 'Resources' || name === 'Contents') ? 'page' : where
        stack.push({ o: v, where: next, page, key: name })
      }
    }
  }
  const info = ctx.lookup(ctx.trailerInfo.Info)
  if (info instanceof PDFDict) for (const [k, v] of info.entries()) stack.push({ o: v, where: k === N('Title') ? 'title' : 'meta', key: '' })
  run()
  const rest: PDFObject[] = []
  doc.getPages().forEach((p, i) => {
    seen = new Set()
    try {
      const b = pageBytes(p), res = pageRes(p)
      if (contentHas(b, res)) add('page', i)
      read.add(i)
      // Seiten teilen sich oft ein Verzeichnis: Was diese nicht benutzt, steht nicht auf ihr und kommt am Ende dran
      const names = namesIn(b, res)
      if (names) for (const l of resLevels(p)) for (const k of LISTED) {
        const kind = getDict(l, k)
        if (!kind) continue
        seen.add(kind)
        for (const [n, v] of kind.entries()) if (names.delete(`${k}/${n.decodeText()}`)) stack.push({ o: v, where: 'page', page: i, key: k }); else rest.push(v)
      }
    } catch { /* Inhalt nicht lesbar: dann unten Strom für Strom */ }
    stack.push({ o: p.node, where: 'other', page: i, key: '' }); run()
    seen.forEach(o => every.add(o))
  })
  seen = every
  // Gemeinsame Ressourcen im Seitenbaum: Ist eine Seite darunter schon genannt, kein zweiter Hinweis ohne Seite
  doc.getPages().forEach((p, i) => { if (out.has(`page:${i}`)) try { resLevels(p).forEach(l => seen.add(l)) } catch { /* unlesbar */ } })
  stack.push({ o: doc.catalog, where: 'other', key: '' }); run()
  for (const o of new Set(rest)) stack.push({ o, where: 'other', key: '' })
  run()
  return [...out.values()]
}

// ---------------------------------------------------------------- Schwärzen
/** Auflösung für eine Seite als Bild: 200 dpi, bei Scans so fein wie der Scan bis 300 */
function rasterDpi(bytes: Uint8Array, res: PDFDict | undefined, view: Box): number {
  const w = view.x1 - view.x0, h = view.y1 - view.y0
  let dpi = 200
  try {
    const m = new Machine(newGS(), res)
    for (const o of parseContent(bytes)) {
      m.step(o)
      const s = o.op === 'Do' ? dictOf(m.lookup('XObject', o.args[0])) : undefined
      if (getName(s, 'Subtype') !== 'Image') continue
      const c = m.gs.ctm, iw = Math.hypot(c[0], c[1]), ih = Math.hypot(c[2], c[3])
      if (iw * ih > 0.5 * w * h) dpi = Math.max(dpi, Math.min(300, (getNum(s, 'Width') ?? 0) / iw * 72))
    }
  } catch { /* 200 genügt */ }
  return Math.max(1, Math.min(dpi, Math.floor(72 * Math.sqrt(MAX_RASTER / (w * h)))))
}
/** Ecken des Vierecks gegen den Uhrzeigersinn: Gegenläufige Flächen höben sich auf, wo sie sich überdecken */
const turned = (q: Quad) => (q[2] - q[0]) * (q[7] - q[1]) - (q[3] - q[1]) * (q[6] - q[0]) < 0 ? [q[0], q[1], q[6], q[7], q[4], q[5], q[2], q[3]] : q
const blackBoxes = (rects: Patch[]) => latin(`q 0 g ${rects.map(r => r.quad ? turned(r.quad).map((v, i) => fmt(v, 4) + (i % 2 ? i === 1 ? ' m' : ' l' : '')).join(' ') + ' h' : `${fmt(r.x, 4)} ${fmt(r.y, 4)} ${fmt(r.w, 4)} ${fmt(r.h, 4)} re`).join(' ')} f Q`)
const setContents = (doc: PDFDocument, page: PDFPage, bytes: Uint8Array) => page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(bytes)))

/** Bildpunkte mit einem oder drei Kanälen als RGBA */
export function toRgba(px: Uint8Array, w: number, h: number): Pixels {
  const n = px.length / (w * h), data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0, k = 0; i < data.length; i += 4) { data[i] = px[k]; data[i + 1] = px[n === 1 ? k : k + 1]; data[i + 2] = px[n === 1 ? k : k + 2]; data[i + 3] = 255; k += n }
  return { data, width: w, height: h }
}
/** Geschwärzte Fotos wieder als JPEG: Die Bildpunkte im Bereich sind da schon überschrieben */
async function repack(doc: PDFDocument, photos: Job['photos'], encode: NonNullable<RedactEnv['encodeJpeg']>) {
  for (const { ref, px, w, h } of photos) {
    const s = doc.context.lookup(ref), n = px.length / (w * h)
    if (!(s instanceof PDFRawStream)) continue
    // Der Browser schreibt immer drei Kanäle; ein Graubild mit eigenem Farbprofil bleibt deshalb, wie es ist
    if (n === 1 && getName(s.dict, 'ColorSpace') !== 'DeviceGray') continue
    const jpg = await encode(toRgba(px, w, h)).catch(() => null), info = jpg && jpegInfo(jpg)
    if (!info || info.n !== 3 || info.w !== w || info.h !== h || jpg.length >= s.contents.length) continue
    const d = copyDict(doc.context, s.dict, [])
    d.set(N('Filter'), N('DCTDecode')); d.delete(N('DecodeParms'))
    if (n === 1) { d.set(N('ColorSpace'), N('DeviceRGB')); d.delete(N('Decode')) }
    doc.context.assign(ref, PDFRawStream.of(d, jpg))
  }
}

/** Bilder, die auf der Seite gezeichnet werden, auch in Formularen, mit ihrer Lage; mit rects nur die, die einen Bereich berühren */
function picsUnder(bytes: Uint8Array, res: PDFDict | undefined, rects?: Rect[]): Map<PDFStream, Mat[]> {
  const out = new Map<PDFStream, Mat[]>(), active = new Set<PDFDict>()
  let forms = 0
  const run = (b: Uint8Array, r: PDFDict | undefined, gs: GS, depth: number) => {
    const m = new Machine(gs, r)
    for (const o of parseContent(b)) {
      m.step(o)
      const x = o.op === 'Do' ? m.lookup('XObject', o.args[0]) : undefined
      if (!(x instanceof PDFStream)) continue
      const kind = getName(x.dict, 'Subtype')
      if (kind === 'Image') { const q = quad(m.gs.ctm, 0, 0, 1, 1); if (!rects || rects.some(a => touch(q, a))) out.set(x, [...out.get(x) ?? [], m.gs.ctm]) }
      else if (kind === 'Form' && depth < MAX_DEPTH && !active.has(x.dict) && ++forms < 2000) {
        active.add(x.dict)
        run(streamBytes(x), getDict(x.dict, 'Resources') ?? r, { ...m.gs, ctm: mul(asMat(get(x.dict, 'Matrix')), m.gs.ctm) }, depth + 1)
        active.delete(x.dict)
      }
    }
  }
  run(bytes, res, newGS(), 0)
  return out
}
/** Ist das Bild unter den Bereichen einfarbig (leerer Streifen eines Scans)? Dann verrät es auch an anderer Stelle nichts. Lässt es sich nicht lesen, gilt es als nicht leer. */
async function empty(s: PDFStream, mats: Mat[], rects: Rect[], env: RedactEnv): Promise<boolean> {
  const w = getNum(s.dict, 'Width') ?? 0, h = getNum(s.dict, 'Height') ?? 0
  if (!(w > 0 && h > 0) || w * h > MAX_PIXELS || ['SMask', 'Mask', 'F'].some(k => s.dict.has(N(k)))) return false
  try {
    const d = decode(s.dict, s.getContents())
    let px = d.bytes, bits = get(s.dict, 'ImageMask') === PDFBool.True ? 1 : (getNum(s.dict, 'BitsPerComponent') ?? 8) * (channels(get(s.dict, 'ColorSpace')) ?? 0), slack = 0
    if (d.rest) {
      const j = d.rest === 'DCTDecode' ? await env.decodeJpeg?.(d.bytes) : null
      if (!j || j.width !== w || j.height !== h) return false
      px = new Uint8Array(j.data.buffer, j.data.byteOffset, j.data.byteLength); bits = 32; slack = 8
    }
    if (!bits) return false
    // Markiert wird mit demselben Verfahren, das sonst überschreibt: Danach müssen alle betroffenen Bildpunkte gleich sein
    const row = Math.ceil(w * bits / 8), mark = new Uint8Array(row * h), step = Math.max(1, bits >> 3)
    for (const m of mats) wipe(mark, w, h, bits, m, rects, 255)
    if (px.length < mark.length) return false
    let first = -1
    for (let i = 0; i < mark.length; i++) {
      if (!mark[i]) continue
      if (bits < 8) { const all = px[i] & mark[i]; if (all !== 0 && all !== mark[i]) return false; const v = all ? 1 : 0; if (first < 0) first = v; else if (first !== v) return false; continue }
      if (first < 0) first = i - i % step
      if (Math.abs(px[i] - px[first + i % step]) > slack) return false
    }
    return true
  } catch { return false }
}
/** Kennung des Bildinhalts: Dasselbe Bild kann mehrfach in der Datei stehen */
function digest(s: PDFStream): string {
  const b = s.getContents()
  let h = 0x811c9dc5
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193)
  return `${b.length}:${getNum(s.dict, 'Width')}x${getNum(s.dict, 'Height')}:${h >>> 0}`
}

async function attempt(bytes: Uint8Array, areas: Map<number, Patch[]>, guess: Map<number, string[]>, env: RedactEnv, force: Map<number, string>): Promise<{ bytes: Uint8Array; report: RedactReport; words: Wording; /** Anmerkungen ohne gespeicherte Darstellung, die entfallen sind: Nummern je Seite */ plain: Map<number, Set<number>> }> {
  const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), ctx = doc.context, pages = doc.getPages()
  const report: RedactReport = { glyphs: 0, images: 0, paths: 0, annots: 0, fields: 0, asImage: [], marks: 0, left: [], pics: [], unseen: [], pale: [], unsure: [], plain: 0 }
  const touched = new Set<PDFRef>(), fonts = new Set<PDFDict>(), words = { long: new Set<string>(), short: new Set<string>() }, pics = new Map<PDFStream, { id: string; mats: Mat[]; rects: Rect[] }>(), plain = new Map<number, Set<number>>(), onImage = new Set<number>(), jpeg: Job['jpeg'] = new Map(), hidden = layers(doc)
  const raster: { index: number; page: PDFPage; rects: Rect[]; dpi: number }[] = [], photos: Job['photos'] = []
  // Auch was die Ressourcen nur nennen, aber keine Seite zeichnet, kann der alte Stand der geschwärzten Stelle sein
  const shared = (res: PDFDict | undefined, depth: number) => {
    // Unmittelbar eingetragene Angaben zu eigenen Objekten machen, sonst ließen sie sich unten nicht einzeln entfernen
    const props = getDict(res, 'Properties')
    for (const [k, v] of props?.entries() ?? []) if (v instanceof PDFDict && !/^OC(G|MD)$/.test(getName(v, 'Type') ?? '')) props!.set(k, ctx.register(v))
    // Muster und weiche Masken können ebenfalls Text zeichnen
    const inner = (getDict(res, 'ExtGState')?.values() ?? []).flatMap(x => getDict(dictOf(ctx.lookup(x)), 'SMask')?.get(N('G')) ?? [])
    for (const [k, l] of [...['XObject', 'Font', 'Properties', 'Pattern', 'ExtGState'].map(k => [k, getDict(res, k)?.values() ?? []] as const), ['SMask', inner] as const]) for (const x of l) {
      const d = dictOf(ctx.lookup(x))
      if (k === 'Font' && d) fonts.add(d)
      if (!(x instanceof PDFRef) || touched.has(x) || (k === 'Properties' && /^OC(G|MD)$/.test(getName(d, 'Type') ?? ''))) continue
      touched.add(x)
      if (depth < MAX_DEPTH) shared(getDict(d, 'Resources'), depth + 1)
    }
  }
  const bad = new Map<PDFObject, number>()
  let done = 0
  for (const [index, rects] of areas) {
    const page = pages[index]
    // Als Ganzes unlesbar: weder zu prüfen noch einzeln zu entfernen
    if (get(page.node, 'Annots') instanceof PDFInvalidObject || get(doc.catalog, 'AcroForm') instanceof PDFInvalidObject) throw new RedactError('annots', index)
    badRes(page.node).forEach(o => bad.set(o, index))
    const flat = new Set<number>(), drawn = takeAnnots(doc, page, rects, report, hidden, flat)
    if (flat.size) plain.set(index, flat)
    for (const k of ['Thumb', 'PieceInfo', 'Metadata', 'AF', 'B', 'AA']) page.node.delete(N(k))
    let inherited: PDFDict | undefined, why = force.get(index)
    try { resLevels(page).forEach(l => shared(l, 0)); inherited = pageRes(page) } catch { why ??= 'parse' }
    /** Seiteninhalt und die übernommenen Anmerkungen; run wendet auf beide dasselbe an */
    const compose = (res: Res) => drawn.length ? latin(drawn.map(d => `q ${d.at.map(fine).join(' ')} cm ${res.add('XObject', 'dmA', d.ref)} Do Q`).join('\n')) : null
    let raw: Uint8Array | null = null
    try { raw = pageBytes(page) } catch { why ??= 'parse' }
    // Wortlaut vor dem Entfernen festhalten, auch für Seiten, die als Bild enden
    const plan = new Res(ctx, inherited), extra = compose(plan), found = (b: Uint8Array) => { try { const g = glyphsOf(b, plan.dict); wordings(g, rects, words); return g.filter(x => covered(x.quad, x.hidden, rects)).length } catch { return 0 } }
    if (raw) try { for (const [s, mats] of picsUnder(raw, inherited, rects)) { const was = pics.get(s); pics.set(s, { id: digest(s), mats: [...was?.mats ?? [], ...mats], rects: [...was?.rects ?? [], ...rects] }) } if (picturesOf(raw, inherited).some(p => rects.some(r => touch(p.quad, r)))) onImage.add(index) } catch { /* unlesbar: Die Seite wird zum Bild */ }
    const hits = (raw ? found(raw) : 0) + (extra ? found(extra) : 0)
    // Nur geschätzte Lage: Der Wortlaut selbst wird danach gesucht; steht er auch vorher nirgends lesbar, lässt sich nichts prüfen
    for (const w of guess.get(index) ?? []) {
      const n = norm(w), before = [raw, extra].map(b => { try { return b ? norm(glyphsOf(b, plan.dict).map(g => g.uni).join('')) : '' } catch { return '' } }).join(' ')
      if ([...n].length >= 4) words.long.add(n); else if (n) words.short.add(n)
      if (!before.includes(n) && !report.unsure.includes(index)) report.unsure.push(index)
    }
    while (!why) {
      const job: Job = { ...newJob(doc, { rects }), jpeg }, res = new Res(ctx, inherited)
      try {
        const add = compose(res)
        const parts = [raw!, ...(add ? [add] : [])].map(b => new Pass(job, b, res, newGS(), 0).run())
        // Jeder Teil in q … Q: Der Zustand am Ende des Seiteninhalts darf auf das Folgende nicht wirken
        const made = joinBytes([...parts.flatMap(p => [latin('q'), p, latin('Q')]), blackBoxes(rects)])
        setContents(doc, page, made)
        if (res.dict) page.node.set(N('Resources'), ownRes(page, inherited, res.dict))
        prune(page, made, pageRes(page))
        // Unlesbare Rubriken der Seite selbst: Bräuchte der Inhalt sie, wäre er hier schon abgebrochen
        const mine = get(page.node, 'Resources'), dead = mine instanceof PDFDict ? mine.keys().map(k => k.decodeText()).filter(k => !HARMLESS.has(k) && get(mine, k) instanceof PDFInvalidObject) : []
        if (dead.length) page.node.set(N('Resources'), copyDict(ctx, mine as PDFDict, dead))
        report.glyphs += job.n.glyphs; report.images += job.n.images; report.paths += job.n.paths
        photos.push(...job.photos)
        job.touched.forEach(r => touched.add(r)); job.fonts.forEach(f => fonts.add(f)); drawn.forEach(d => touched.add(d.ref))
        break
      } catch (e) {
        if (e instanceof NeedJpeg) jpeg.set(e.key, env.decodeJpeg ? await env.decodeJpeg(e.bytes).catch(() => null) : null)
        else why = e instanceof Abort ? e.why : e instanceof ContentError ? 'parse' : 'error'
      }
    }
    if (why) {
      if (!env.raster) throw new RedactError('raster', index, why)
      report.asImage.push({ page: index, why }); report.glyphs += hits
      if (guess.get(index)?.length && !report.unsure.includes(index)) report.unsure.push(index) // im Bild lässt sich der Wortlaut nicht suchen
      raster.push({ index, page, rects, dpi: raw ? rasterDpi(raw, inherited, visibleBox(page)) : 200 })
      if (extra) { // Anmerkungen aus dem Bereich ins Bild: vorerst als ungeschwärzten Inhalt anfügen
        const c = page.node.get(N('Contents')), old = ctx.lookup(c), list = old instanceof PDFArray ? old.asArray() : c ? [c] : []
        const part = (s: Uint8Array) => ctx.register(ctx.flateStream(s))
        page.node.set(N('Contents'), ctx.obj([part(latin('q\n')), ...list, part(latin('\nQ Q Q Q Q Q Q Q\n')), part(extra)] as never))
        page.node.set(N('Resources'), plan.dict!)
      }
    }
    env.onPage?.(++done, areas.size + (raster.length ? 1 : 0))
  }
  if (raster.length) {
    const temp = await doc.save({ updateFieldAppearances: false })
    for (const { index, page, rects, dpi } of raster) {
      const v = visibleBox(page), w = v.x1 - v.x0, h = v.y1 - v.y0, r = await env.raster!(temp, index, rects, dpi)
      if (!(r.width > 0 && r.height > 0) || Math.abs(r.width / r.height / (w / h) - 1) > 0.03 + 2 / Math.min(r.width, r.height) || !(r.png || r.jpg)) throw new RedactError('raster', index, 'result')
      const img = r.jpg ? await doc.embedJpg(r.jpg) : await doc.embedPng(r.png!)
      await img.embed()
      setContents(doc, page, joinBytes([latin(`q ${fmt(w, 4)} 0 0 ${fmt(h, 4)} ${fmt(v.x0, 4)} ${fmt(v.y0, 4)} cm /Im Do Q`), blackBoxes(rects)]))
      page.node.set(N('Resources'), ctx.obj({ XObject: { Im: img.ref } }))
      for (const k of ['MediaBox', 'CropBox']) page.node.set(N(k), ctx.obj([v.x0, v.y0, v.x1, v.y1]))
      for (const k of ['BleedBox', 'TrimBox', 'ArtBox', 'StructParents', 'Group']) page.node.delete(N(k))
    }
    env.onPage?.(areas.size + 1, areas.size + 1)
  }
  // Unlesbare Ressourcen, die über den Seitenbaum oder eine andere Seite in der Datei blieben, könnten das Geschwärzte enthalten
  for (const p of bad.size ? pages : []) for (const o of badRes(p.node)) if (bad.has(o)) throw new RedactError('resources', bad.get(o))
  if (env.encodeJpeg) await repack(doc, photos, env.encodeJpeg)
  // XFA wiederholt neben den Feldwerten auch den festen Text der Seiten
  getDict(doc.catalog, 'AcroForm')?.delete(N('XFA'))
  clearStruct(doc, new Set([...areas.keys()].map(i => pages[i].ref)))
  const said: Wording = { long: [...words.long], short: [...words.short] }
  report.marks = maskOutlines(doc, said)
  release(doc, touched, fonts)
  await doc.flush()
  collect(doc)
  const out = await doc.save({ updateFieldAppearances: false })
  report.left = await findLeft(out, said)
  const end = fixPages(await PDFDocument.load(out, { updateMetadata: false }))
  if (pics.size) {
    const on = end.getPages().map(p => { try { return new Set([...picsUnder(pageBytes(p), pageRes(p)).keys()].map(digest)) } catch { return new Set<string>() } }), known = new Set<string>()
    for (const [s, { id, mats, rects }] of pics) if (!known.has(id) && on.some(l => l.has(id)) && !(await empty(s, mats, rects, env))) known.add(id)
    report.pics = on.flatMap((l, i) => [...known].some(id => l.has(id)) ? [i] : [])
  }
  for (const i of areas.keys()) {
    const p = end.getPages()[i]
    try {
      const b = pageBytes(p), res = pageRes(p), images = picturesOf(b, res), solid = images.filter(x => x.solid)
      let lost = false
      const g = glyphsOf(b, res, undefined, x => { if (invisibleText(x)) lost = true }).filter(x => !x.uni || LETTER.test(x.uni))
      if (lost || g.some(x => x.hidden || onPictures(x.quad, solid.filter(s => after(s.at, x.at))))) report.unseen.push(i)
      if (onImage.has(i) && g.some(x => x.pale && !x.hidden && onPictures(x.quad, images))) report.pale.push(i)
    } catch { /* nicht lesbar: Die Seite wäre ein Bild */ }
  }
  return { bytes: out, report, words: said, plain }
}

/** Die beiden Dateien für den Sichtvergleich: vorher ohne die Anmerkungen, die mangels Darstellung ersatzlos entfallen, und das Ergebnis ohne die schwarzen Flächen */
async function compared(bytes: Uint8Array, done: PDFDocument, areas: Map<number, Patch[]>, images: Set<number>, plain: Map<number, Set<number>>): Promise<{ before: Uint8Array; bare: Uint8Array }> {
  let before = bytes
  if (plain.size) {
    const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), pages = doc.getPages()
    for (const [i, l] of plain) { const a = get(pages[i].node, 'Annots'); if (a instanceof PDFArray) pages[i].node.set(N('Annots'), doc.context.obj(a.asArray().filter((_, k) => !l.has(k)) as never)) }
    before = await doc.save({ updateFieldAppearances: false })
  }
  const pages = done.getPages(), was = new Map<number, PDFObject | undefined>()
  for (const [i, rects] of areas) {
    if (images.has(i)) continue
    const all = pageBytes(pages[i]), black = blackBoxes(rects), at = all.length - 2 - black.length // zwei Zeilenumbrüche von joinBytes
    if (at < 0 || black.some((c, k) => all[at + k] !== c)) continue
    was.set(i, pages[i].node.get(N('Contents'))); setContents(done, pages[i], all.slice(0, at))
  }
  const bare = await done.save({ updateFieldAppearances: false })
  for (const [i, c] of was) if (c) pages[i].node.set(N('Contents'), c)
  return { before, bare }
}
/** Schwärzt die Bereiche. Der Bericht nennt, was entfernt wurde, welche Seiten zu Bildern wurden und wo der Wortlaut sonst noch steht. */
export async function redactPdf(bytes: Uint8Array, areas: Area[], env: RedactEnv = {}): Promise<{ bytes: Uint8Array; report: RedactReport; /** für eine weitere Suche mit findLeft, etwa nach dem Bereinigen */ words: Wording }> {
  const count = (fixPages(await PDFDocument.load(bytes, { updateMetadata: false }))).getPageCount(), map = new Map<number, Patch[]>(), guess = new Map<number, string[]>()
  for (const a of [...areas].sort((x, y) => x.page - y.page)) {
    if (!Number.isInteger(a.page) || a.page < 0 || a.page >= count) throw new RedactError('page', a.page)
    const rects = a.rects.map(r => ({ x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h), ...(r.quad && { quad: r.quad }) }))
    if (rects.some(r => ![r.x, r.y, r.w, r.h, ...r.quad ?? []].every(Number.isFinite) || (r.quad && r.quad.length !== 8))) throw new RedactError('area', a.page)
    const real = rects.filter(r => r.w > 0 && r.h > 0)
    if (real.length) { map.set(a.page, [...map.get(a.page) ?? [], ...real]); if (a.guess?.length) guess.set(a.page, [...guess.get(a.page) ?? [], ...a.guess]) }
  }
  if (!map.size) throw new RedactError('area')
  const force = new Map<number, string>(), checked = new Set<number>()
  // Jede Runde verwandelt mindestens eine weitere Seite in ein Bild, daher endet die Schleife
  for (;;) {
    const { plain, ...res } = await attempt(bytes, map, guess, env, force), images = new Set(res.report.asImage.map(x => x.page)), before = force.size, open = fixPages(await PDFDocument.load(res.bytes, { updateMetadata: false })), pages = open.getPages()
    const look = env.same && await compared(bytes, open, map, images, plain)
    for (const [i, rects] of map) {
      if (images.has(i) || checked.has(i)) continue
      // Gegenprobe an der fertigen Datei: Im Bereich darf kein Zeichen mehr stehen
      const left = glyphsOf(pageBytes(pages[i]), pageRes(pages[i])), rest = left.some(g => rects.some(r => inPatch(r, g.x + g.w / 2, g.y + g.h / 2)))
      const same = rest || !look ? !rest || 'rest' : await env.same!(look.before, look.bare, i, rects, left.filter(g => { const h = Math.max(g.w, g.h); return rects.some(r => near({ x0: g.x - h, y0: g.y - h, x1: g.x + g.w + h, y1: g.y + g.h + h }, r)) }).map(({ x, y, w, h }) => ({ x, y, w, h })))
      if (same === true) checked.add(i); else force.set(i, same || 'look')
    }
    if (force.size === before) return res
  }
}

/** Sehen zwei gleich große Bilder (RGBA) außerhalb der Bereiche gleich aus? Rückt Text um Bruchteile eines Punktes, ändert sich nur die Kantenglättung: Das zählt nicht. */
export function sameLook(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number, boxes: number[][]): boolean {
  const T = 64, limit = Math.max(12, w * h * 0.00004)
  /** Kommt der Farbwert von p an dieser Stelle in q oder bei einem direkten Nachbarn vor? */
  const near = (p: ArrayLike<number>, q: ArrayLike<number>, x: number, y: number, k: number) => {
    const v = p[(y * w + x) * 4 + k]; let lo = 255, hi = 0
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { const o = q[(j * w + i) * 4 + k]; if (o < lo) lo = o; if (o > hi) hi = o }
    return v > lo - T && v < hi + T
  }
  /** Helligkeit eines Zeilenstücks ohne die Bereiche */
  const level = (p: ArrayLike<number>, y: number, x0: number, x1: number, row: number[][]) => {
    let v = 0
    for (let x = x0; x < x1; x++) if (!row.some(q => x >= q[0] - 12 && x <= q[2] + 12)) { const i = (y * w + x) * 4; v += (p[i] + p[i + 1] + p[i + 2]) / 3 }
    return v
  }
  let bad = 0
  // Fehlt ein dünner Strich mitten im Text, grenzt er überall an dunkle Buchstaben: Er fällt an der Schwärze eines Zeilenstücks auf, die eine Verschiebung kaum ändert
  const WIN = 32, sum = new Float64Array(Math.ceil(w / 16) + 1)
  for (let y = 0; y < h; y++) {
    sum.fill(0)
    const row = boxes.filter(q => y >= q[1] - 3 && y <= q[3] + 3)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (Math.abs(a[i] - b[i]) < T && Math.abs(a[i + 1] - b[i + 1]) < T && Math.abs(a[i + 2] - b[i + 2]) < T) continue
      // Angeschnittene Buchstaben am Rand des Bereichs dürfen fehlen
      if (row.some(q => x >= q[0] - 12 && x <= q[2] + 12)) continue
      sum[x >> 4] += (a[i] + a[i + 1] + a[i + 2] - b[i] - b[i + 1] - b[i + 2]) / 3
      if ([0, 1, 2].every(k => near(a, b, x, y, k) && near(b, a, x, y, k))) continue
      if (++bad > limit) return false
    }
    for (let k = 0; k + 1 < sum.length; k++) if (Math.abs(sum[k] + sum[k + 1]) > 60 * WIN) {
      // Bei seitwärts laufendem Text sind Buchstabenstriche waagerecht: Rückt einer um einen Bildpunkt, steht dieselbe Schwärze eine Reihe daneben
      const x0 = k * 16, x1 = Math.min(w, x0 + WIN), beside = (p: ArrayLike<number>, q: ArrayLike<number>) => {
        const v = level(p, y, x0, x1, row), l = [y - 1, y, y + 1].filter(j => j >= 0 && j < h).map(j => level(q, j, x0, x1, row))
        return v > Math.min(...l) - 60 * WIN && v < Math.max(...l) + 60 * WIN
      }
      if (!beside(a, b) || !beside(b, a)) return false
    }
  }
  return true
}

/** Steht in den Bereichen (Bildpunkte) noch etwas aus dem Bild vorher? b ist das Ergebnis ohne die schwarzen Flächen. Gezählt werden Kanten, die unverändert geblieben sind:
 *  Hintergründe haben keine, überschriebene Bilder andere. keep: Kästen der bleibenden Zeichen, die vom Rand hereinragen */
export function leftInside(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number, boxes: number[][], keep: number[][]): boolean {
  const lum = (p: ArrayLike<number>, i: number) => (p[i] + p[i + 1] + p[i + 2]) / 3, still = (i: number) => [0, 1, 2].every(k => Math.abs(a[i + k] - b[i + k]) < 24)
  for (const q of boxes) {
    const x0 = Math.max(0, q[0] + 3), y0 = Math.max(0, q[1] + 3), x1 = Math.min(w - 1, q[2] - 3), y1 = Math.min(h - 1, q[3] - 3), near = keep.filter(k => k[2] > x0 && k[0] < x1 && k[3] > y0 && k[1] < y1)
    let n = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4, v = lum(b, i)
      for (const j of [i + 4, i + w * 4]) if (Math.abs(v - lum(b, j)) > 80 && still(i) && still(j) && !near.some(k => x >= k[0] && x <= k[2] && y >= k[1] && y <= k[3])) { if (++n > 8) return true; break }
    }
  }
  return false
}

// ---------------------------------------------------------------- Verborgenes entfernen
/** Ist ein OC-Eintrag nach der Vorgabe-Konfiguration ausgeblendet? */
function layers(doc: PDFDocument): (oc: PDFObject | undefined) => boolean {
  const oc = getDict(doc.catalog, 'OCProperties'), conf = getDict(oc, 'D'), off = new Set<PDFObject>()
  if (getName(conf, 'BaseState') === 'OFF') items(get(oc, 'OCGs')).forEach(o => off.add(o))
  items(get(conf, 'ON')).forEach(o => off.delete(o)); items(get(conf, 'OFF')).forEach(o => off.add(o))
  const shown = (o: PDFObject, depth: number): boolean => {
    if (!(o instanceof PDFArray) || depth > 50) return !off.has(o)
    const [op, ...rest] = items(o)
    return op === N('Not') ? !rest.some(x => shown(x, depth + 1)) : op === N('Or') ? rest.some(x => shown(x, depth + 1)) : rest.every(x => shown(x, depth + 1))
  }
  return raw => {
    const o = raw && doc.context.lookup(raw)
    if (!off.size || !(o instanceof PDFDict)) return false
    if (getName(o, 'Type') !== 'OCMD') return off.has(o)
    const ve = get(o, 'VE'), g = get(o, 'OCGs'), list = (g instanceof PDFArray ? items(g) : g ? [g] : []).filter(x => x instanceof PDFDict).map(x => off.has(x))
    if (ve instanceof PDFArray) return !shown(ve, 0)
    if (!list.length) return false
    switch (getName(o, 'P')) { case 'AllOn': return list.some(Boolean); case 'AnyOff': return !list.some(Boolean); case 'AllOff': return !list.every(Boolean) }
    return list.every(Boolean)
  }
}
/** Entfernt je Seite alles Gezeichnete, das ganz außerhalb liegt, in ausgeblendeten Ebenen steht oder unsichtbarer Text ist. skipped: Seiten, die sich nicht sicher bearbeiten ließen und unverändert sind.
 *  Danach collect() aufrufen, damit das Entfernte auch die Datei verlässt. */
export function stripHidden(doc: PDFDocument, o: StripOptions): { removed: number; skipped: number[] } {
  const skipped: number[] = [], touched = new Set<PDFRef>(), hidden = o.layers ? layers(doc) : undefined, forms: Job['forms'] = new Map()
  let removed = 0
  doc.getPages().forEach((page, i) => {
    if (o.pages && !o.pages.includes(i)) return
    const job: Job = { ...newJob(doc, { rects: [], ...(o.outside && { keep: visibleBox(page) }), ...(hidden && { hidden }), invisible: o.invisible }), forms }
    try {
      const all = pageRes(page)
      if (o.invisible) job.mode.covers = picturesOf(pageBytes(page), all).filter(p => p.solid)
      const res = new Res(doc.context, all)
      const pass = new Pass(job, pageBytes(page), res, newGS(), 0), bytes = pass.run()
      if (!pass.changed) return
      // Nur aufgeräumt (überzählige Q), aber nichts entfernt: Seite unberührt lassen
      if (!job.n.removed && !res.changed) return
      setContents(doc, page, bytes)
      if (res.dict) page.node.set(N('Resources'), ownRes(page, all, res.dict))
      removed += job.n.removed; job.touched.forEach(r => touched.add(r))
    } catch { skipped.push(i) }
  })
  release(doc, touched)
  return { removed, skipped }
}
// [/feature:pdfprotect]
