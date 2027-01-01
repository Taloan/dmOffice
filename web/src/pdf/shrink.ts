// [feature:pdfconvert]
// PDF-Editor: Datei verkleinern. Bilder, die feiner sind als gebraucht, werden verkleinert und als JPEG gespeichert, wenn das deutlich spart; danach
// verschwindet Unbenutztes und unverdichtete Ströme werden gepackt. Was sich nicht sicher umrechnen lässt, bleibt unverändert und steht im Bericht. Ohne Browser.
import { PDFArray, PDFBool, type PDFContext, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, type PDFObject, type PDFPage, PDFRawStream, PDFRef, PDFStream } from 'pdf-lib'
import { collect, fixPages } from './collect.ts'
import { asMat, boxOf, ContentError, decode, dictOf, get, getDict, getName, getNum, isText, items, type Mat, MAX_DEPTH, MAX_FORMS, mul, N, numbers, type Op, pageBytes, pageRes, parseContent, quad, streamBytes } from './content.ts'
import { channels, copyDict, jpegInfo, MAX_PIXELS, type Pixels, toRgba } from './redact.ts'

/** Gründe, aus denen ein Bild blieb, obwohl es zu fein ist (oder farbig, obwohl es grau werden sollte):
 *  bitonal = 1 Bit (Scan, Schablone) · format = JPEG 2000, JBIG2, Fax · colors = Farbraum nicht umrechenbar (CMYK-JPEG, Lab …) · colorkey = eine Farbe ist durchsichtig · matte = mit der Maske verrechnet ·
 *  size = zu groß · decode = JPEG nicht entpackt · encode = JPEG nicht erzeugt · broken = Angaben passen nicht zu den Daten · page = Inhalt nicht lesbar, Größe unbekannt · inline = steht im Seiteninhalt · gray = bleibt farbig, in Graustufen wäre es nicht kleiner */
export type SkipReason = 'bitonal' | 'format' | 'colors' | 'colorkey' | 'matte' | 'size' | 'decode' | 'encode' | 'broken' | 'page' | 'inline' | 'gray'
export interface ShrinkOptions {
  dpi: number
  /** JPEG-Güte 0–1, wie sie canvas.toBlob erwartet */
  quality: number
  /** Farbbilder in Graustufen; Text und Zeichnungen behalten ihre Farbe */
  gray?: boolean
  signal?: AbortSignal
  onProgress?: (phase: 'pages' | 'images' | 'write', done: number, total: number) => void
}
export interface ShrinkEnv {
  /** JPEG → RGBA, ohne Drehung nach EXIF und ohne Farbanpassung; null, wenn nicht möglich */
  decode: (jpeg: Uint8Array) => Promise<Pixels | null>
  encodeJpeg: (p: Pixels, quality: number) => Promise<Uint8Array>
}
export interface ShrinkResult {
  /** Die ursprünglichen Bytes, wenn sich nichts sparen ließ */
  bytes: Uint8Array; before: number; after: number
  images: { changed: number; /** davon trotz Graustufen farbig (Druckfarben) */ tinted?: number; kept: number; skipped: { why: SkipReason; n: number }[] }
  /** Die Datei enthält eine digitale Signatur; sie gilt nach dem Verkleinern (after < before) nicht mehr */
  signed: boolean
}
class Skip extends Error { why: SkipReason; constructor(why: SkipReason) { super(why); this.why = why } }

function signedDoc(ctx: PDFContext): boolean {
  return ctx.enumerateIndirectObjects().some(([, o]) => {
    const d = o instanceof PDFDict ? o : undefined
    return [d, getDict(d, 'V')].some(x => !!x && get(x, 'ByteRange') instanceof PDFArray && x.has(N('Contents')) && !x.has(N('Subtype')))
  })
}

// ---------------------------------------------------------------- Größe der Bilder auf den Seiten
interface Size { w: number; h: number }
const isImage = (o: PDFObject | undefined): o is PDFRawStream => o instanceof PDFRawStream && getName(o.dict, 'Subtype') === 'Image'
/** Alle Bilder, die über diese Ressourcen erreichbar sind, auch in Formularen, Mustern, Masken und gezeichneten Schriften */
function imagesIn(res: PDFDict | undefined, out = new Set<PDFStream>(), seen = new Set<PDFDict>()): Set<PDFStream> {
  const stack = [res], add = (o: PDFObject | undefined) => { if (isImage(o)) { out.add(o); for (const k of ['SMask', 'Mask']) { const m = get(o.dict, k); if (m instanceof PDFStream) out.add(m) } } else stack.push(getDict(dictOf(o), 'Resources')) }
  while (stack.length) {
    const r = stack.pop()
    if (!r || seen.has(r)) continue
    seen.add(r)
    for (const k of ['XObject', 'Pattern', 'Font', 'ExtGState']) for (const v of getDict(r, k)?.values() ?? []) {
      const o = r.context.lookup(v)
      add(k === 'ExtGState' ? get(getDict(dictOf(o), 'SMask'), 'G') : o)
    }
  }
  return out
}
const NEED = new Set(['q', 'Q', 'cm', 'Do', 'gs', 'scn', 'SCN', 'BI'])

/** Sammelt für jedes Bild die größte Fläche, auf der es gezeichnet wird (Kantenlängen in Punkt) */
class Finder {
  sizes = new Map<PDFStream, Size>()
  /** Bilder, die auch an Stellen vorkommen können, die sich nicht lesen ließen */
  blocked = new Set<PDFStream>()
  /** Bilder unmittelbar im Seiteninhalt: Auflösung je Bild, 0 = klein */
  inline = new Map<Op, { dpi: number; color: boolean }>()
  private seen = new Set<string>()
  private ids = new WeakMap<object, number>(); private next = 0
  private parsed = new WeakMap<PDFDict, Op[]>()
  private type3 = new Map<PDFDict, boolean>()
  private forms = 0
  private id(o: object | undefined) { if (!o) return 0; let n = this.ids.get(o); if (!n) this.ids.set(o, n = ++this.next); return n }

  page(page: PDFPage) {
    const ctx = page.node.context, uu = getNum(page.node, 'UserUnit') ?? 1, base: Mat = uu > 0 ? [uu, 0, 0, uu, 0, 0] : [1, 0, 0, 1, 0, 0]
    this.forms = 0
    let res: PDFDict | undefined
    try {
      res = pageRes(page)
      const bytes = pageBytes(page)
      if (imagesIn(res).size || hasInline(bytes)) { this.glyphs(res); this.run(parseContent(bytes).filter(o => NEED.has(o.op)), res, base, base, 0) }
    } catch { this.block(page.node) }
    for (const a of items(get(page.node, 'Annots'))) {
      const d = dictOf(a), ap = getDict(d, 'AP'), r = numbers(get(d, 'Rect'))
      for (const v of ap?.values() ?? []) {
        const o = ctx.lookup(v)
        for (const s of o instanceof PDFStream ? [o] : o instanceof PDFDict ? o.values().map(x => ctx.lookup(x)) : []) {
          if (!(s instanceof PDFStream)) continue
          try {
            // Das Rechteck der Darstellung wird auf das der Anmerkung abgebildet (ISO 32000, 12.5.5)
            const m = asMat(get(s.dict, 'Matrix')), b = numbers(get(s.dict, 'BBox')), box = b?.length === 4 ? boxOf(quad(m, b[0], b[1], b[2], b[3])) : null, to = r?.length === 4 ? boxOf(r) : null
            const fit = (x: number, y: number) => x > 0 && y > 0 ? y / x : 1
            const k: Mat = box && to ? [fit(box.x1 - box.x0, to.x1 - to.x0), 0, 0, fit(box.y1 - box.y0, to.y1 - to.y0), 0, 0] : [1, 0, 0, 1, 0, 0]
            this.form(s, res, mul(k, base), base, 0)
          } catch { imagesIn(getDict(s.dict, 'Resources'), this.blocked); if (isImage(s)) this.blocked.add(s) }
        }
      }
    }
  }
  /** Seite nicht lesbar: Ihre Bilder bleiben, wie sie sind, auch wenn andere Seiten sie kleiner zeigen */
  private block(node: PDFDict) {
    const seen = new Set<PDFDict>()
    for (let d: PDFDict | undefined = node; d && !seen.has(d); d = getDict(d, 'Parent')) { seen.add(d); imagesIn(getDict(d, 'Resources'), this.blocked) }
  }
  /** Alles, was über dieses Objekt zu erreichen ist */
  blockAll(start: (PDFObject | undefined)[], ctx: PDFContext) {
    const seen = new Set<PDFObject>(), stack = [...start]
    while (stack.length) {
      const o = ctx.lookup(stack.pop())
      if (!o || seen.has(o)) continue
      seen.add(o)
      if (isImage(o)) this.blocked.add(o)
      const d = dictOf(o)
      if (d) { for (const [k, v] of d.entries()) if (!['P', 'Parent', 'Dest', 'Prev', 'Next'].includes(k.decodeText())) stack.push(v) } else if (o instanceof PDFArray) stack.push(...o.asArray())
    }
  }
  /** Gezeichnete Schriften (Type3): Die Schriftgröße steht nicht fest, ihre Bilder bleiben deshalb unberührt */
  private glyphs(res: PDFDict | undefined) {
    for (const v of getDict(res, 'Font')?.values() ?? []) {
      const f = dictOf(res!.context.lookup(v))
      if (getName(f, 'Subtype') !== 'Type3') continue
      let bad = this.type3.get(f!)
      if (bad === undefined) {
        const own = getDict(f, 'Resources')
        if (own) imagesIn(own, this.blocked)
        // Ohne eigene Ressourcen gelten die der Seite
        bad = !own && (getDict(f, 'CharProcs')?.values() ?? []).some(p => { const s = res!.context.lookup(p); return s instanceof PDFStream && parseContent(streamBytes(s)).some(o => o.op === 'Do') })
        this.type3.set(f!, bad)
      }
      if (bad) throw new ContentError('type3')
    }
  }
  private form(s: PDFStream, res: PDFDict | undefined, ctm: Mat, base: Mat, depth: number) {
    if (isImage(s)) { this.image(s, ctm); return }
    const own = getDict(s.dict, 'Resources'), r = own ?? res, m = mul(asMat(get(s.dict, 'Matrix')), ctm)
    // Nur die Streckung zählt, nicht die Lage: So genügt ein Durchgang für den Briefkopf aller Seiten
    const key = `${this.id(s.dict)} ${own ? 0 : this.id(res)} ${[...m.slice(0, 4), ...base.slice(0, 4)].map(x => x.toPrecision(4))}`
    if (this.seen.has(key)) return
    if (depth >= MAX_DEPTH || ++this.forms > MAX_FORMS) throw new ContentError('size')
    this.seen.add(key)
    let ops = this.parsed.get(s.dict)
    if (!ops) this.parsed.set(s.dict, ops = parseContent(streamBytes(s)).filter(o => NEED.has(o.op)))
    this.glyphs(own)
    this.run(ops, r, m, base, depth + 1)
  }
  private image(s: PDFStream, m: Mat) {
    const w = Math.hypot(m[0], m[1]), h = Math.hypot(m[2], m[3]), old = this.sizes.get(s)
    this.sizes.set(s, { w: Math.max(w, old?.w ?? 0), h: Math.max(h, old?.h ?? 0) })
  }
  private run(ops: Op[], res: PDFDict | undefined, ctm: Mat, base: Mat, depth: number) {
    const start = ctm, stack: Mat[] = [], of = (kind: string, name: PDFObject | undefined) => {
      const all = get(res, kind), o = name instanceof PDFName ? get(dictOf(all), name.decodeText()) : undefined
      if (all instanceof PDFInvalidObject || o instanceof PDFInvalidObject) throw new ContentError('object')
      return o
    }
    for (const o of ops) {
      const last = o.args[o.args.length - 1]
      switch (o.op) {
        case 'q': if (stack.push(ctm) > 5000) throw new ContentError('q'); break
        case 'Q': ctm = stack.pop() ?? ctm; break
        case 'cm': if (o.args.length !== 6 || !o.args.every(x => x instanceof PDFNumber)) throw new ContentError('cm'); ctm = mul(o.args.map(x => (x as PDFNumber).asNumber()) as Mat, ctm); break
        case 'Do': { const x = of('XObject', last); if (x instanceof PDFStream && getName(x.dict, 'Subtype') !== 'PS') this.form(x, res, ctm, start, depth); break }
        case 'gs': { const g = get(getDict(dictOf(of('ExtGState', last)), 'SMask'), 'G'); if (g instanceof PDFStream) this.form(g, res, ctm, start, depth); break }
        case 'scn': case 'SCN': {
          const p = last instanceof PDFName ? of('Pattern', last) : undefined
          // Muster in Formularen beziehen manche Programme auf die Seite, andere auf das Formular: Es zählt das Größere
          if (p instanceof PDFStream) for (const b of start === base ? [base] : [base, start]) this.form(p, res, b, b, depth)
          break
        }
        case 'BI': {
          const d = o.inline!.dict, w = getNum(d, 'Width') ?? getNum(d, 'W') ?? 0, iw = Math.hypot(ctm[0], ctm[1])
          if (!(iw > 0)) break
          const cs = get(d, 'ColorSpace') ?? get(d, 'CS'), color = !!cs && (getNum(d, 'BitsPerComponent') ?? getNum(d, 'BPC')) !== 1 && !isGray(cs instanceof PDFName && !/^(G|RGB|CMYK|I|Device\w+|Indexed)$/.test(cs.decodeText()) ? get(getDict(res, 'ColorSpace'), cs.decodeText()) : cs)
          this.inline.set(o, { dpi: Math.max(this.inline.get(o)?.dpi ?? 0, o.inline!.data.length > SMALL ? w / iw * 72 : 0), color })
        }
      }
    }
  }
}
function hasInline(b: Uint8Array): boolean {
  for (let i = b.indexOf(66); i >= 0; i = b.indexOf(66, i + 1)) if (b[i + 1] === 73 && !(b[i + 2] > 32) && !(b[i - 1] > 32)) return true
  return false
}

// ---------------------------------------------------------------- Bildpunkte
/** Kleinere Bilder lohnen die Umrechnung nicht */
const SMALL = 2048
interface Samples {
  /** n Werte zu 8 Bit je Bildpunkt */ px: Uint8Array; n: number
  /** Farbraum für das neue Bild */ cs: PDFObject
  /** Farbbild mit drei Kanälen */ rgb: boolean
  /** Lässt sich als JPEG mit drei Kanälen schreiben, ohne die Farben zu ändern */ jpeg: boolean
}
const PLAIN = /^(DeviceGray|DeviceRGB|CalGray|CalRGB|ICCBased)$/
const spaceName = (cs: PDFObject | undefined) => { const o = cs instanceof PDFArray ? items(cs)[0] : cs; return o instanceof PDFName ? o.decodeText() : '' }
/** Farbräume, deren Werte ein Betrachter als Grau oder RGB versteht; Profile mit eigenem Wertebereich (Lab) gehören nicht dazu */
const plainSpace = (cs: PDFObject | undefined) => PLAIN.test(spaceName(cs)) && !(numbers(get(dictOf(items(cs)[1]), 'Range'))?.some((v, i) => v !== i % 2))
/** Enthält sicher keine Farbe */
const isGray = (cs: PDFObject | undefined): boolean => { const l = items(cs), n = spaceName(cs); return n === 'G' || (n === 'Separation' && ['Black', 'All'].includes(l[1] instanceof PDFName ? l[1].decodeText() : '')) || (n === 'Indexed' || n === 'I' ? isGray(l[1]) : plainSpace(cs) && channels(cs) === 1) }
const lum = (r: number, g: number, b: number) => (r * 19595 + g * 38470 + b * 7471 + 32768) >> 16

async function samplesOf(s: PDFRawStream, w: number, h: number, env: ShrinkEnv): Promise<Samples> {
  const d = s.dict, ctx = d.context, bits = getNum(d, 'BitsPerComponent')
  if (get(d, 'ImageMask') === PDFBool.True || bits === 1) throw new Skip('bitonal')
  if (d.has(N('F'))) throw new Skip('broken')
  if (w * h > MAX_PIXELS) throw new Skip('size')
  if (get(d, 'Mask') instanceof PDFArray) throw new Skip('colorkey')
  // Matte: Die Farben sind schon mit der Maske verrechnet, beide müssen gleich groß bleiben
  if (getDict(d, 'SMask')?.has(N('Matte')) || (getNum(d, 'SMaskInData') ?? 0) > 0) throw new Skip('matte')
  const cs = get(d, 'ColorSpace'), rawCs = d.get(N('ColorSpace')), name = spaceName(cs), dec = numbers(get(d, 'Decode'))
  let data: ReturnType<typeof decode>
  try { data = decode(d, s.contents) } catch { throw new Skip('broken') }
  if (data.rest === 'DCTDecode') {
    const info = jpegInfo(data.bytes)
    if (!info) throw new Skip('broken')
    const n = cs ? channels(cs) : info.n
    // Umgerechnet wird nur, was ein Betrachter als Grau oder RGB versteht
    if ((cs && !plainSpace(cs)) || (n !== 1 && n !== 3) || info.n !== n || (n === 3 && getNum(data.parms, 'ColorTransform') === 0)) throw new Skip('colors')
    if (info.w !== w || info.h !== h) throw new Skip('broken')
    const p = await env.decode(info.bytes).catch(() => null)
    if (!p || p.width !== w || p.height !== h || p.data.length < w * h * 4) throw new Skip('decode')
    const px = new Uint8Array(w * h * n)
    for (let i = 0, k = 0; k < px.length; i += 4) { px[k++] = p.data[i]; if (n === 3) { px[k++] = p.data[i + 1]; px[k++] = p.data[i + 2] } }
    remap(px, n, dec)
    return { px, n, cs: rawCs ?? N(n === 1 ? 'DeviceGray' : 'DeviceRGB'), rgb: n === 3, jpeg: n === 3 || !cs || name === 'DeviceGray' }
  }
  if (data.rest) throw new Skip('format')
  const n = channels(cs), bpc = bits ?? 8
  if (!n || n > 32 || name === 'Lab') throw new Skip('colors')
  if (![2, 4, 8, 16].includes(bpc)) throw new Skip('broken')
  const row = Math.ceil(w * n * bpc / 8)
  // Fehlende Zeilen ergänzt jeder Betrachter anders
  if (data.bytes.length < row * h) throw new Skip('broken')
  const px = unpack(data.bytes, w * n, h, row, bpc, name !== 'Indexed')
  if (name !== 'Indexed') {
    remap(px, n, dec)
    const plain = plainSpace(cs)
    return { px, n, cs: rawCs!, rgb: plain && n === 3, jpeg: plain && (n === 3 || name === 'DeviceGray') }
  }
  // Palette: gemittelt werden Farben, nicht deren Nummern
  const [, base, , table] = items(cs), bn = channels(base), max = (1 << bpc) - 1
  if ((bn !== 1 && bn !== 3) || !plainSpace(base)) throw new Skip('colors')
  let colors: Uint8Array
  // pdf-lib zählt Leerraum in Hexzeichenketten mit, die Farben verrutschten
  try { colors = table instanceof PDFHexString ? PDFHexString.of(table.asString().replace(/\s+/g, '')).asBytes() : isText(table) ? table.asBytes() : table instanceof PDFStream ? streamBytes(table) : new Uint8Array(0) } catch { throw new Skip('broken') }
  if (w * h * bn > 3 * MAX_PIXELS) throw new Skip('size')
  if (dec?.length === 2 && (dec[0] !== 0 || dec[1] !== max)) for (let i = 0; i < px.length; i++) px[i] = Math.max(0, Math.round(dec[0] + px[i] * (dec[1] - dec[0]) / max))
  const out = new Uint8Array(px.length * bn), top = Math.floor(colors.length / bn) - 1
  if (top < 0) throw new Skip('broken')
  for (let i = 0, k = 0; i < px.length; i++) { const c = Math.min(px[i], top) * bn; for (let j = 0; j < bn; j++) out[k++] = colors[c + j] }
  return { px: out, n: bn, cs: (cs as PDFArray).get(1) ?? ctx.obj(null), rgb: bn === 3, jpeg: bn === 3 || spaceName(base) === 'DeviceGray' }
}
/** Auf 8 Bit je Wert; full: auf den ganzen Bereich 0–255 strecken */
function unpack(b: Uint8Array, cols: number, h: number, row: number, bpc: number, full: boolean): Uint8Array {
  if (bpc === 8) return b.slice(0, cols * h)
  const out = new Uint8Array(cols * h), max = (1 << bpc) - 1
  for (let y = 0, k = 0; y < h; y++) for (let x = 0, at = y * row; x < cols; x++) {
    if (bpc === 16) { out[k++] = b[at + 2 * x]; continue }
    const bit = x * bpc, v = b[at + (bit >> 3)] >> (8 - bpc - (bit & 7)) & max
    out[k++] = full ? v * 255 / max : v
  }
  return out
}
/** Abweichende Zuordnung (Decode) in die Werte einrechnen, sie entfällt dann im neuen Bild */
function remap(px: Uint8Array, n: number, dec: number[] | undefined) {
  if (!dec || dec.length < 2 * n || dec.slice(0, 2 * n).every((v, i) => v === i % 2)) return
  for (let c = 0; c < n; c++) {
    const lut = Uint8ClampedArray.from({ length: 256 }, (_, v) => 255 * (dec[2 * c] + v / 255 * (dec[2 * c + 1] - dec[2 * c])))
    for (let i = c; i < px.length; i += n) px[i] = lut[px[i]]
  }
}
/** Verkleinern durch Mitteln über die Fläche. alpha (gleiche Größe): Deckkraft als Gewicht, sonst färbten unsichtbare Bildpunkte den Rand. */
export function downscale(px: Uint8Array, n: number, w: number, h: number, tw: number, th: number, alpha?: Uint8Array): Uint8Array {
  const out = new Uint8Array(tw * th * n), sum = new Float64Array(tw * n), weight = new Float64Array(tw), line = new Float64Array(tw * n), lw = new Float64Array(tw), fx = tw / w, fy = th / h
  // Zielspalte und Anteil je Quellspalte; der Rest fällt in die nächste
  const col = new Int32Array(w), part = new Float64Array(w)
  for (let x = 0; x < w; x++) { const a = x * fx, c = Math.min(tw - 1, Math.floor(a + 1e-9)); col[x] = c; part[x] = c === tw - 1 ? 1 : Math.min(1, (c + 1 - a) / fx) }
  let ty = 0
  const put = () => { for (let x = 0, k = ty * tw * n; x < tw; x++) for (let c = 0; c < n; c++, k++) out[k] = Math.round(sum[x * n + c] / (weight[x] || 1)); sum.fill(0); weight.fill(0); ty++ }
  for (let y = 0; y < h; y++) {
    line.fill(0); lw.fill(0)
    for (let x = 0, k = y * w * n, i = y * w; x < w; x++, i++) {
      // Ganz durchsichtig zählt minimal: Eine Fläche ohne sichtbaren Punkt behält so ihre Farbe
      const f = alpha ? alpha[i] + 1e-3 : 1, a = f * part[x], b = f - a, t = col[x]
      lw[t] += a
      if (b > 0) lw[t + 1] += b
      for (let c = 0; c < n; c++) { const v = px[k++]; line[t * n + c] += v * a; if (b > 0) line[(t + 1) * n + c] += v * b }
    }
    const from = y * fy, p = ty === th - 1 ? 1 : Math.min(1, Math.max(0, (ty + 1 - from) / fy)), add = (q: number) => { for (let i = 0; i < line.length; i++) sum[i] += line[i] * q; for (let x = 0; x < tw; x++) weight[x] += lw[x] * q }
    add(p)
    if (ty < th - 1 && (y + 1) * fy >= ty + 1 - 1e-9) { put(); if (p < 1) add(1 - p) }
  }
  while (ty < th) put()
  return out
}
/** Farbbild ohne Farbe (etwa grau als JPEG mit drei Kanälen); kleine Abweichungen stammen vom Umrechnen */
const neutral = (px: Uint8Array) => { for (let i = 0; i < px.length; i += 3) if (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) > 3) return false; return true }
const toGray = (px: Uint8Array) => { const out = new Uint8Array(px.length / 3); for (let i = 0, k = 0; i < out.length; i++, k += 3) out[i] = lum(px[k], px[k + 1], px[k + 2]); return out }
/** Anteil der Bildpunkte, die ihrem linken Nachbarn gleichen: In Bildschirmfotos und Grafiken hoch, in Fotos nahe null */
function flatness(px: Uint8Array, n: number): number {
  let same = 0, all = 0
  for (let i = n, step = n * Math.max(1, Math.floor(px.length / n / 500_000)); i + n <= px.length; i += step) { let eq = true; for (let c = 0; c < n && eq; c++) eq = px[i + c] === px[i + c - n]; all++; if (eq) same++ }
  return all ? same / all : 0
}

// ---------------------------------------------------------------- Verdichten
/** Der Browser packt nebenher; pdf-lib hielte solange die Oberfläche an */
async function deflate(ctx: PDFContext, b: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return ctx.flateStream(b).getContents()
  return new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
}
/** Verlustfrei, mit oder ohne Vorhersage aus den Nachbarpunkten (PNG-Filter), je nachdem, was kürzer ist */
async function lossless(ctx: PDFContext, px: Uint8Array, n: number, w: number, h: number): Promise<{ data: Uint8Array; parms?: PDFDict }> {
  const row = w * n, out = new Uint8Array((row + 1) * h), tries = Array.from({ length: 5 }, () => new Uint8Array(row))
  for (let y = 0; y < h; y++) {
    const cost = [0, 0, 0, 0, 0], at = y * row
    for (let i = 0; i < row; i++) {
      const v = px[at + i], a = i >= n ? px[at + i - n] : 0, b = y ? px[at + i - row] : 0, c = y && i >= n ? px[at + i - row - n] : 0
      const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c)
      const f0 = v, f1 = v - a & 255, f2 = v - b & 255, f3 = v - (a + b >> 1) & 255, f4 = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) & 255
      tries[0][i] = f0; tries[1][i] = f1; tries[2][i] = f2; tries[3][i] = f3; tries[4][i] = f4
      cost[0] += f0 < 128 ? f0 : 256 - f0; cost[1] += f1 < 128 ? f1 : 256 - f1; cost[2] += f2 < 128 ? f2 : 256 - f2; cost[3] += f3 < 128 ? f3 : 256 - f3; cost[4] += f4 < 128 ? f4 : 256 - f4
    }
    const best = cost.indexOf(Math.min(...cost))
    out[y * (row + 1)] = best; out.set(tries[best], y * (row + 1) + 1)
  }
  const plain = await deflate(ctx, px), guess = await deflate(ctx, out)
  return guess.length < plain.length ? { data: guess, parms: ctx.obj({ Predictor: 15, Colors: n, BitsPerComponent: 8, Columns: w }) as PDFDict } : { data: plain }
}
/** Packt, was unverdichtet oder nur schwach verdichtet (ASCII85, LZW …) in der Datei steht */
async function packStreams(ctx: PDFContext, signal?: AbortSignal) {
  for (const [ref, s] of ctx.enumerateIndirectObjects()) {
    if (!(s instanceof PDFRawStream) || s.contents.length < 64 || s.dict.has(N('F')) || s.dict.has(N('FFilter'))) continue
    // Metadaten sollen auch Programme finden, die PDF nicht verstehen
    if (getName(s.dict, 'Type') === 'Metadata') continue
    const f = get(s.dict, 'Filter'), names = (f instanceof PDFArray ? items(f) : f ? [f] : []).map(x => x instanceof PDFName ? x.decodeText() : 'Crypt')
    if (names.includes('Crypt') || (names.length && !names.some(x => ['ASCII85Decode', 'A85', 'ASCIIHexDecode', 'AHx', 'LZWDecode', 'LZW', 'RunLengthDecode', 'RL'].includes(x)))) continue
    signal?.throwIfAborted()
    try {
      const { bytes, rest, parms } = decode(s.dict, s.contents), data = rest ? bytes : await deflate(ctx, bytes)
      if (!bytes.length || data.length >= s.contents.length) continue
      const d = copyDict(ctx, s.dict, ['Filter', 'DecodeParms', 'Length'])
      d.set(N('Filter'), N(rest ?? 'FlateDecode'))
      if (parms) d.set(N('DecodeParms'), parms)
      ctx.assign(ref, PDFRawStream.of(d, data))
    } catch { /* nicht lesbar: bleibt, wie er ist */ }
  }
}

// ---------------------------------------------------------------- Verkleinern
/** Gibt der Oberfläche Zeit. Kein setTimeout: das drosseln Browser in verdeckten Tabs auf eine Sekunde. */
const breathe = () => new Promise<void>(ok => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok() }; c.port2.postMessage(0) })

/** Verkleinert die Datei. Seitenzahl und Reihenfolge bleiben. Spart es nichts, kommen die ursprünglichen Bytes zurück. */
export async function shrinkPdf(bytes: Uint8Array, o: ShrinkOptions, env: ShrinkEnv): Promise<ShrinkResult> {
  if (!(o.dpi > 0) || !(o.quality > 0 && o.quality <= 1)) throw new RangeError('shrink: dpi, quality')
  const { signal, onProgress } = o
  signal?.throwIfAborted()
  const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), ctx = doc.context, pages = doc.getPages(), signed = signedDoc(ctx), find = new Finder()
  let last = performance.now()
  const step = async () => { signal?.throwIfAborted(); if (performance.now() - last > 40) { await breathe(); last = performance.now(); signal?.throwIfAborted() } }
  for (const [i, p] of pages.entries()) { await step(); find.page(p); onProgress?.('pages', i + 1, pages.length) }
  const objects = ctx.enumerateIndirectObjects(), refs = new Map<PDFStream, PDFRef>()
  for (const [ref, x] of objects) {
    if (x instanceof PDFStream) refs.set(x, ref)
    // Was pdf-lib nicht lesen konnte, kann Bilder in unbekannter Größe zeigen
    if (x instanceof PDFInvalidObject) {
      const b = new Uint8Array(x.sizeInBytes()); x.copyBytesInto(b, 0)
      find.blockAll([...new TextDecoder('latin1').decode(b).replace(/\/(P|Parent|Dest|Prev|Next)\s+\d+\s+\d+\s+R\b/g, '').matchAll(/(\d+)\s+(\d+)\s+R\b/g)].map(m => PDFRef.of(+m[1], +m[2])), ctx)
    }
  }
  // Vorlagenseiten fügen Skripte erst später ein
  find.blockAll([getDict(getDict(doc.catalog, 'Names'), 'Templates')], ctx)

  // Weiche Masken sind eigene Bilder in der Größe des Bilds, zu dem sie gehören
  const masks = new Map<PDFStream, Size>()
  for (const [s, z] of find.sizes) {
    const m = get(s.dict, 'SMask')
    if (!(m instanceof PDFStream) || m.dict.has(N('Matte'))) continue
    const old = masks.get(m) ?? find.sizes.get(m)
    masks.set(m, { w: Math.max(z.w, old?.w ?? 0), h: Math.max(z.h, old?.h ?? 0) })
    if (find.blocked.has(s)) find.blocked.add(m)
  }
  const jobs = [...[...find.sizes].filter(([s]) => !masks.has(s)).map(([s, size]) => ({ s, size, mask: false })), ...[...masks].map(([s, size]) => ({ s, size, mask: true }))]
  const skipped = new Map<SkipReason, number>(), skip = (why: SkipReason) => skipped.set(why, (skipped.get(why) ?? 0) + 1)
  let changed = 0, kept = 0, tinted = 0
  // Bilder, die nur an unlesbaren Stellen vorkommen, stehen in keiner Größe fest
  const aux = new Set<PDFObject | undefined>(objects.flatMap(([, x]) => isImage(x) ? [get(x.dict, 'SMask'), get(x.dict, 'Mask')] : []))
  for (const s of find.blocked) if (!find.sizes.has(s) && !aux.has(s) && get(s.dict, 'ImageMask') !== PDFBool.True && (s.getContentsSize() >= SMALL || (o.gray && !isGray(get(s.dict, 'ColorSpace'))))) skip('page')
  for (const x of find.inline.values()) if (x.dpi > o.dpi / 0.9 || (o.gray && x.color)) skip('inline'); else if (x.dpi) kept++
  for (const [i, { s, size, mask }] of jobs.entries()) {
    await step()
    const w = getNum(s.dict, 'Width') ?? 0, h = getNum(s.dict, 'Height') ?? 0, k = Math.max(size.w / 72 * o.dpi / w, size.h / 72 * o.dpi / h)
    // Unter 10 % lohnt es nicht: Jedes Umrechnen kostet Schärfe. Als Punkt oder Strich gezeichnete Bilder sind nur versteckt.
    const above = w > 0 && h > 0 && k < 0.9 && size.w >= 1 && size.h >= 1, count = !mask
    // Kleine Bilder lohnen nur für Graustufen, ihre Größe bleibt
    const small = s.getContentsSize() < SMALL, tint = !!o.gray && !mask && !isGray(get(s.dict, 'ColorSpace'))
    try {
      const ref = refs.get(s)
      if (!(s instanceof PDFRawStream) || !ref || !(w > 0 && h > 0) || (small && !tint)) { if (count) kept++ }
      else if (find.blocked.has(s)) throw new Skip('page')
      else {
        const done = await shrinkImage(ctx, ref, s, w, h, above && !small ? k : 1, mask, o, env)
        if (count) { if (done) changed++; else kept++; if (done === 'tinted') tinted++ }
      }
    } catch (e) {
      if (!(e instanceof Skip)) throw e
      if (count) { if ((above && !small) || (tint && e.why !== 'bitonal')) skip(e.why); else kept++ }
    }
    onProgress?.('images', i + 1, jobs.length)
  }
  signal?.throwIfAborted()
  onProgress?.('write', 0, 1)
  await packStreams(ctx, signal)
  await breathe()
  signal?.throwIfAborted()
  await doc.flush()
  collect(doc)
  const out = await doc.save({ updateFieldAppearances: false, useObjectStreams: true })
  signal?.throwIfAborted()
  onProgress?.('write', 1, 1)
  const list = [...skipped].map(([why, n]) => ({ why, n })), before = bytes.length
  return out.length < before ? { bytes: out, before, after: out.length, images: { changed, ...(tinted ? { tinted } : {}), kept, skipped: list }, signed } : { bytes, before, after: before, images: { changed: 0, kept: kept + changed, skipped: list }, signed }
}

/** Ein Bild umrechnen; true, wenn das neue deutlich kleiner ist und eingesetzt wurde; „tinted“: dabei trotz Graustufen farbig geblieben. k < 1: verkleinern */
async function shrinkImage(ctx: PDFContext, ref: PDFRef, s: PDFRawStream, w: number, h: number, k: number, mask: boolean, o: ShrinkOptions, env: ShrinkEnv): Promise<boolean | 'tinted'> {
  const old = s.contents.length, f = get(s.dict, 'Filter'), photo = [f, ...items(f)].some(x => x instanceof PDFName && /^DCT/.test(x.decodeText())), scaled = k < 1
  // Eine Maske in passender Größe ließe sich nur mit Verlust kleiner schreiben
  if (mask && !scaled) return false
  const img = await samplesOf(s, w, h, env)
  if (mask && img.n !== 1) throw new Skip('colors')
  // Druckfarben bleiben farbig: Verkleinern geht trotzdem, in gleicher Größe bliebe nur das alte Bild
  const ink = !!o.gray && !mask && !img.rgb && !isGray(get(s.dict, 'ColorSpace'))
  if (ink && !scaled) throw new Skip('colors')
  const gray = !!o.gray && img.rgb && !mask, tw = Math.max(1, Math.ceil(w * k)), th = Math.max(1, Math.ceil(h * k))
  if (old < SMALL && !gray) return false
  const tint = gray && !neutral(img.px)
  let { px, n, cs } = img
  if (gray) { px = toGray(px); n = 1; cs = N('DeviceGray') }
  const flat = !photo && flatness(px, n) > 0.4
  if (scaled) px = downscale(px, n, w, h, tw, th, mask ? undefined : alphaOf(s.dict, w, h))
  let jpg: Uint8Array | null = null, failed = false
  if (!mask && (img.jpeg || gray) && (scaled || !flat)) {
    const j = await env.encodeJpeg(toRgba(px, tw, th), o.quality).catch(() => null), info = j && jpegInfo(j)
    if (j && info && info.n === 3 && info.w === tw && info.h === th) jpg = j; else failed = true
  }
  // Schon gerechnete Bilder verlieren bei jedem Durchgang: in gleicher Größe nur für einen deutlichen Gewinn. Damit Farbe verschwindet, genügt jeder Gewinn.
  const limit = old * (tint ? 1 : scaled || gray ? 0.9 : 0.7)
  const better = jpg && jpg.length < limit
  const exact = (scaled || gray || !f) && (flat || !better) ? await lossless(ctx, px, n, tw, th) : null
  const useExact = exact && exact.data.length < (scaled || gray ? limit : old) && (!better || exact.data.length < jpg!.length * (flat ? 2.5 : 1))
  if (!useExact && !better) { if (failed) throw new Skip('encode'); if (tint) throw new Skip('gray'); return false }
  const d = copyDict(ctx, s.dict, ['Filter', 'DecodeParms', 'Length', 'Decode']), set = (key: string, v: PDFObject | number) => d.set(N(key), typeof v === 'number' ? PDFNumber.of(v) : v)
  set('Width', tw); set('Height', th); set('BitsPerComponent', 8)
  // Der Browser schreibt immer drei Kanäle, auch für Grau
  set('ColorSpace', useExact || n === 3 ? cs : N('DeviceRGB')); set('Filter', N(useExact ? 'FlateDecode' : 'DCTDecode'))
  if (useExact && exact.parms) set('DecodeParms', exact.parms)
  ctx.assign(ref, PDFRawStream.of(d, useExact ? exact.data : jpg!))
  return ink ? 'tinted' : true
}
/** Deckkraft je Bildpunkt, wenn die weiche Maske genauso groß ist wie das Bild */
function alphaOf(d: PDFDict, w: number, h: number): Uint8Array | undefined {
  const m = get(d, 'SMask')
  if (!(m instanceof PDFRawStream) || getNum(m.dict, 'Width') !== w || getNum(m.dict, 'Height') !== h || (getNum(m.dict, 'BitsPerComponent') ?? 8) !== 8) return undefined
  try {
    const { bytes, rest } = decode(m.dict, m.contents)
    if (rest || bytes.length < w * h) return undefined
    const px = bytes.slice(0, w * h)
    remap(px, 1, numbers(get(m.dict, 'Decode')))
    return px
  } catch { return undefined }
}
// [/feature:pdfconvert]
