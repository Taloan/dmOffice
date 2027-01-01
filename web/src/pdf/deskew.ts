// [feature:pdfconvert]
// PDF-Editor: Schräglage eines Scans messen und die Seite gerade drehen. Ohne Browser. Gedreht wird über eine Matrix vor dem Inhalt, Bilder und Schrift bleiben unverändert.
import { PDFArray, PDFDict, PDFDocument, type PDFObject, type PDFPage, PDFRawStream, type PDFRef, PDFStream } from 'pdf-lib'
import { collect, fixPages } from './collect.ts'
import { apply, asMat, type Box, boxOf, ContentError, dictOf, get, getDict, getName, type Mat, mul, N, numbers, pageBytes, pageRes, parseContent, quad, streamBytes, visibleBox } from './content.ts'

export interface Gray { px: Uint8Array; w: number; h: number }
const MAX_SIDE = 1600, MAX_DEG = 10
/** Schon eine einzelne Textzeile hebt sich rund 10-fach vom Mittel der übrigen Winkel ab, Fotos und Rauschen 1- bis 4-fach */
const CLEAR = 5

// ---------------------------------------------------------------- Messen
/** Verkleinert durch Mitteln, damit dünne Schrift nicht verschwindet */
function shrink(g: Gray): Gray {
  const s = Math.max(g.w, g.h) / MAX_SIDE
  if (s <= 1) return g
  const w = Math.max(1, Math.floor(g.w / s)), h = Math.max(1, Math.floor(g.h / s)), px = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * s), y1 = Math.max(y0 + 1, Math.min(g.h, Math.floor((y + 1) * s)))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * s), x1 = Math.max(x0 + 1, Math.min(g.w, Math.floor((x + 1) * s)))
      let sum = 0
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += g.px[j * g.w + i]
      px[y * w + x] = sum / ((x1 - x0) * (y1 - y0))
    }
  }
  return { px, w, h }
}
/** Dunkle Punkte gegenüber der Umgebung (Mittel über ein Quadrat aus dem Integralbild), 1 = dunkel */
function ink(g: Gray): Uint8Array {
  const { px, w, h } = g, r = Math.max(8, Math.round(Math.max(w, h) / 60)), sum = new Float64Array((w + 1) * (h + 1)), out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) { row += px[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row }
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - r) * (w + 1), b = Math.min(h, y + r + 1) * (w + 1), rows = (b - a) / (w + 1)
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - r), q = Math.min(w, x + r + 1), mean = (sum[b + q] - sum[a + q] - sum[b + l] + sum[a + l]) / (rows * (q - l)), v = px[y * w + x]
      if (v < mean * 0.8 && mean - v > 16) out[y * w + x] = 1
    }
  }
  return out
}
/** Unterkanten der dunklen Stellen als Punkte (längs, quer): Auf der Grundlinie einer Zeile liegen sie dicht. Sehr lange waagrechte Kanten
 *  (Rahmen, Rand des Scans) zählen nicht: Sie liegen auch auf schiefen Seiten oft gerade. side: Zeilen laufen von oben nach unten. */
function edges(dark: Uint8Array, w: number, h: number, side: boolean): { a: Float32Array; b: Int32Array; n: number; len: number; across: number } {
  const len = side ? h : w, across = side ? w : h, along = side ? w : 1, down = side ? 1 : w, a: number[] = [], b: number[] = [], m = Math.round(Math.min(w, h) * 0.015), long = len / 5
  for (let y = m; y < across - 1 - m; y++) {
    for (let x = m, from = -1; x <= len - m; x++) {
      const i = y * down + x * along
      if (x < len - m && dark[i] && !dark[i + down]) { if (from < 0) from = x; continue }
      if (from >= 0 && x - from < long) for (let k = from; k < x; k++) { a.push(k - len / 2); b.push(y) }
      from = -1
    }
  }
  // Bilder und Raster liefern Millionen Punkte: gleichmäßig ausdünnen
  const step = Math.max(1, a.length / 60_000), n = Math.floor(a.length / step), A = new Float32Array(n), B = new Int32Array(n)
  for (let i = 0; i < n; i++) { const k = Math.floor(i * step); A[i] = a[k]; B[i] = b[k] }
  return { a: A, b: B, n, len, across }
}
type Edges = ReturnType<typeof edges>
/** Wie deutlich trennen sich die Zeilen bei dieser Neigung? */
function sharp(e: Edges, from: number, to: number, deg: number, prof: Float64Array): number {
  const k = Math.tan(deg * Math.PI / 180), off = e.len * 0.12 + 2
  prof.fill(0)
  for (let i = from; i < to; i++) {
    const v = e.b[i] - e.a[i] * k + off, j = Math.floor(v), f = v - j
    prof[j] += 1 - f; prof[j + 1] += f
  }
  let s = 0
  for (let i = 1; i < prof.length; i++) { const d = prof[i] - prof[i - 1]; s += d * d }
  return s
}
const median = (l: number[]) => [...l].sort((a, b) => a - b)[l.length >> 1]
/** Bester Winkel und wie weit er über dem Grundrauschen der übrigen Winkel liegt */
function peak(e: Edges, from: number, to: number, fine = true): { deg: number; clear: number } {
  const prof = new Float64Array(Math.ceil(e.across + e.len * 0.24) + 8), at = (d: number) => sharp(e, from, to, d, prof), all: [number, number][] = []
  for (let d = -MAX_DEG - 1.5; d <= MAX_DEG + 1.51; d += fine ? 0.25 : 0.5) all.push([d, at(d)])
  let best = all.reduce((p, c) => c[1] > p[1] ? c : p)
  const clear = best[1] / Math.max(1, median(all.map(x => x[1])))
  if (fine) for (const s of [0.1, 0.03]) { const mid = best[0]; for (let i = -3; i <= 3; i++) { const v = at(mid + i * s); if (i && v > best[1]) best = [mid + i * s, v] } }
  return { deg: best[0], clear }
}
/** Neigung der Textzeilen in Grad, auf 0,01 gerundet. Positiv: Die Zeilen fallen im Bild nach rechts ab, die Seite liegt im Uhrzeigersinn verdreht.
 *  0, wenn sich keine sichere Neigung bis ±10 Grad ergibt (leere Seite, Foto, zu wenig Text). Der Wert passt unmittelbar zu straighten(). */
export function skewOf(gray: Gray): number {
  if (!(gray.w > 40 && gray.h > 40) || gray.px.length < gray.w * gray.h) return 0
  const g = shrink(gray), dark = ink(g)
  let hit = null as { deg: number; clear: number } | null
  for (const side of [false, true]) {
    if (hit && hit.clear > 8) break
    const e = edges(dark, g.w, g.h, side)
    if (e.n < 60) continue
    const p = peak(e, 0, e.n)
    if (p.clear < CLEAR || Math.abs(p.deg) > MAX_DEG + 0.3) continue
    // Gegenprobe: Die beiden Hälften der Seite müssen, wenn sie selbst eine deutliche Neigung zeigen, dieselbe zeigen
    const half = [[0, e.n >> 1], [e.n >> 1, e.n]].map(([a, b]) => peak(e, a, b, false)).filter(x => x.clear >= 3)
    if (half.some(x => Math.abs(x.deg - p.deg) > 1) || (!half.length && p.clear < 8)) continue
    // Nach unten laufende Zeilen: dieselbe Drehung zeigt dort in die andere Richtung
    if (!hit || p.clear > 1.3 * hit.clear) hit = { deg: side ? -p.deg : p.deg, clear: p.clear }
  }
  return hit && Math.abs(hit.deg) >= 0.05 ? Math.round(hit.deg * 100) / 100 : 0
}

// ---------------------------------------------------------------- Drehen
export interface StraightenReport {
  /** Mitgedrehte Anmerkungen */
  annots: number
  /** Formularfelder, Notizsymbole und Links ohne Umrissangabe: an die neue Stelle verschoben, aber nicht gedreht */
  upright: number
  /** Anmerkungen, deren Rechteck fehlt oder unlesbar ist: unverändert */
  failed: number
  /** Der Seiteninhalt ließ sich nicht prüfen; überzählige Q im Inhalt könnten einen Teil ungedreht lassen */
  unchecked: boolean
}
const fmt = (n: number) => { const s = (Math.abs(n) < 5e-9 ? 0 : n).toFixed(8); return s.replace(/\.?0+$/, '') }
/** Tiefste Unterschreitung und Ende der q/Q-Bilanz und ob ein BT offen bleibt */
function balance(bytes: Uint8Array): { under: number; end: number; text: boolean } {
  let d = 0, under = 0, text = false
  for (const { op } of parseContent(bytes)) if (op === 'q') d++; else if (op === 'Q') under = Math.max(under, -(--d)); else if (op === 'BT') text = true; else if (op === 'ET') text = false
  return { under, end: d + under, text }
}
/** Kopie eines Stroms oder Wörterbuchs mit neuer Matrix */
function withMatrix(o: PDFDict | PDFStream, m: Mat): PDFObject {
  const d = dictOf(o)!, c = PDFDict.withContext(d.context)
  for (const [k, v] of d.entries()) c.set(k, v)
  c.set(N('Matrix'), d.context.obj(m))
  if (!(o instanceof PDFStream)) return c
  if (o instanceof PDFRawStream) return PDFRawStream.of(c, o.contents)
  c.delete(N('Filter')); c.delete(N('DecodeParms')); c.delete(N('Length'))
  return PDFRawStream.of(c, streamBytes(o))
}
/** Dreht den ganzen Seiteninhalt samt Textebene um die Mitte des sichtbaren Bereichs. degrees wie von skewOf geliefert: positiv dreht gegen den Uhrzeigersinn.
 *  Die Seitengröße bleibt, die Ecken des Blatts ragen danach etwas über den Rand hinaus und bleiben im Inhalt erhalten. Wirft ContentError bei unlesbaren Ressourcen. */
export function straighten(doc: PDFDocument, page: PDFPage, degrees: number): StraightenReport {
  const rep: StraightenReport = { annots: 0, upright: 0, failed: 0, unchecked: false }
  if (!Number.isFinite(degrees) || Math.abs(degrees) > 45) throw new RangeError('degrees')
  if (!degrees) return rep
  const ctx = doc.context, v = visibleBox(page), rad = degrees * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad), x = (v.x0 + v.x1) / 2, y = (v.y0 + v.y1) / 2
  const m: Mat = [c, s, -s, c, x - c * x + s * y, y - s * x - c * y], res = pageRes(page)
  let b = { under: 8, end: 8, text: false }
  try { b = balance(pageBytes(page)) } catch { rep.unchecked = true }
  // Überzählige Q im Inhalt sollen nur die zusätzlichen q aufbrauchen, nicht die Drehung
  const part = (t: string) => ctx.register(ctx.stream(t)), raw = page.node.get(N('Contents')), old = ctx.lookup(raw), list = old instanceof PDFArray ? old.asArray() : raw && old ? [raw] : []
  // Was bisher außerhalb des sichtbaren Bereichs lag (Beschnitt, verschobene Reste), soll durch die Drehung nicht hereinragen
  const clip = `${fmt(v.x0)} ${fmt(v.y0)} ${fmt(v.x1 - v.x0)} ${fmt(v.y1 - v.y0)} re W n`
  if (list.length) page.node.set(N('Contents'), ctx.obj([part(`q ${m.map(fmt).join(' ')} cm ${clip}${' q'.repeat(b.under)}\n`), ...list, part(`\n${b.text ? 'ET ' : ''}${'Q '.repeat(b.end + 1)}\n`)]))
  turnPatterns(page, res, m)
  turnAnnots(page, m, rep)
  return rep
}
/** Muster und Verläufe hängen am Koordinatensystem der Seite, nicht an cm: eigene Kopien mit gedrehter Matrix */
function turnPatterns(page: PDFPage, res: PDFDict | undefined, m: Mat) {
  const pats = getDict(res, 'Pattern')
  if (!res || !pats?.keys().length) return
  const ctx = pats.context, now = PDFDict.withContext(ctx), own = PDFDict.withContext(ctx)
  for (const [k, raw] of pats.entries()) { const o = ctx.lookup(raw); now.set(k, o instanceof PDFDict || o instanceof PDFStream ? ctx.register(withMatrix(o, mul(asMat(get(dictOf(o), 'Matrix')), m))) : raw) }
  for (const [k, o] of (dictOf(get(page.node, 'Resources')) ?? res).entries()) own.set(k, o)
  own.set(N('Pattern'), now); page.node.set(N('Resources'), own)
}
/** Diese Anmerkungen zeichnet der Betrachter selbst oder immer aufrecht */
const UPRIGHT = new Set(['Widget', 'Text', 'Popup', 'FileAttachment', 'Sound', 'Movie', 'Screen', 'RichMedia'])
function turnAnnots(page: PDFPage, m: Mat, rep: StraightenReport) {
  const ctx = page.doc.context, list = get(page.node, 'Annots'), done = new Set<PDFDict>()
  const turn = (l: number[]) => { const out: number[] = []; for (let i = 0; i + 1 < l.length; i += 2) out.push(...apply(m, l[i], l[i + 1])); return out }
  const rect = (b: Box) => ctx.obj([b.x0, b.y0, b.x1, b.y1])
  for (const raw of list instanceof PDFArray ? list.asArray() : []) {
    const a = ctx.lookup(raw)
    if (!(a instanceof PDFDict)) { rep.failed++; continue }
    if (done.has(a)) continue
    done.add(a)
    const r = numbers(get(a, 'Rect'))
    if (r?.length !== 4 || !r.every(Number.isFinite)) { rep.failed++; continue }
    const b = boxOf(r), kind = getName(a, 'Subtype') ?? '', was: number[] = [], now: number[] = [], shape = ['QuadPoints', 'Vertices', 'L', 'CL'].filter(k => numbers(get(a, k))?.length), ink = get(a, 'InkList')
    if (UPRIGHT.has(kind) || (kind === 'Link' && !shape.length)) {
      const w = (b.x1 - b.x0) / 2, h = (b.y1 - b.y0) / 2, [x, y] = apply(m, b.x0 + w, b.y0 + h)
      a.set(N('Rect'), rect({ x0: x - w, y0: y - h, x1: x + w, y1: y + h })); rep.upright++
      continue
    }
    const move = (l: number[]) => { const t = turn(l); was.push(...l.slice(0, t.length)); now.push(...t); return ctx.obj(t) }
    for (const k of shape) a.set(N(k), move(numbers(get(a, k))!))
    if (ink instanceof PDFArray) a.set(N('InkList'), ctx.obj(ink.asArray().map(p => { const l = numbers(ctx.lookup(p)); return l ? move(l) : p })))
    // Ohne Darstellung: um die gedrehte Form mit dem bisherigen Abstand; das Rechteck eines gedrehten Rechtecks wüchse mit jedem Durchgang. CL ist nur die Hinweislinie eines Textfelds.
    let box = boxOf(quad(m, b.x0, b.y0, b.x1, b.y1))
    if (now.length > 2 && !shape.includes('CL')) { const o = boxOf(was), n = boxOf(now), pad = Math.max(0, o.x0 - b.x0, o.y0 - b.y0, b.x1 - o.x1, b.y1 - o.y1); box = { x0: n.x0 - pad, y0: n.y0 - pad, x1: n.x1 + pad, y1: n.y1 + pad } }
    const ap = getDict(a, 'AP')
    if (ap) {
      const next = PDFDict.withContext(ctx), forms: { ref: PDFRef; box: Box }[] = []
      const one = (raw: PDFObject): PDFObject => {
        const o = ctx.lookup(raw)
        if (o instanceof PDFStream) {
          const bb = numbers(get(o.dict, 'BBox')), q = bb?.length === 4 ? boxOf(quad(asMat(get(o.dict, 'Matrix')), bb[0], bb[1], bb[2], bb[3])) : undefined
          if (!q || !(q.x1 > q.x0 && q.y1 > q.y0)) return raw
          // Bisherige Abbildung auf das Rechteck (ISO 32000-1, 12.5.5) fest einrechnen, danach drehen
          const sx = (b.x1 - b.x0) / (q.x1 - q.x0), sy = (b.y1 - b.y0) / (q.y1 - q.y0)
          const at = mul(mul(asMat(get(o.dict, 'Matrix')), [sx, 0, 0, sy, b.x0 - q.x0 * sx, b.y0 - q.y0 * sy]), m), ref = ctx.register(withMatrix(o, at))
          forms.push({ ref, box: boxOf(quad(at, bb![0], bb![1], bb![2], bb![3])) })
          return ref
        }
        if (!(o instanceof PDFDict)) return raw
        const d = PDFDict.withContext(ctx)
        for (const [k, x] of o.entries()) d.set(k, ctx.lookup(x) instanceof PDFStream ? one(x) : x)
        return d
      }
      for (const [k, x] of ap.entries()) next.set(k, one(x))
      a.set(N('AP'), next)
      // Der Betrachter streckt BBox × Matrix auf Rect: Beide müssen übereinstimmen. Weicht eine von mehreren Darstellungen ab, bekommt sie einen Rahmen in der gemeinsamen Größe.
      if (forms.length) box = boxOf(forms.flatMap(f => [f.box.x0, f.box.y0, f.box.x1, f.box.y1]))
      for (const f of forms) if ((['x0', 'y0', 'x1', 'y1'] as const).some(k => Math.abs(f.box[k] - box[k]) > 1e-3)) {
        const inner = ctx.register(ctx.lookup(f.ref)!)
        ctx.assign(f.ref, ctx.stream('/F Do', { Type: 'XObject', Subtype: 'Form', BBox: [box.x0, box.y0, box.x1, box.y1], Resources: { XObject: { F: inner } } }))
      }
    }
    a.set(N('Rect'), rect(box)); rep.annots++
  }
}
/** Richtet Seiten einer Datei aus; angles: Seite ab 0 → Winkel wie von skewOf. upright: Felder und Notizen, die nur verschoben sind; failed: Seiten, die unverändert blieben */
export async function straightenPages(bytes: Uint8Array, angles: Map<number, number>, signal?: AbortSignal): Promise<{ bytes: Uint8Array; upright: number; failed: number[] }> {
  const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), all = doc.getPages(), out = { upright: 0, failed: [] as number[] }
  for (const [i, deg] of angles) {
    signal?.throwIfAborted()
    try { out.upright += straighten(doc, all[i], deg).upright } catch (e) { if (!(e instanceof ContentError)) throw e; out.failed.push(i) }
  }
  await doc.flush()
  collect(doc)
  signal?.throwIfAborted()
  return { bytes: await doc.save({ updateFieldAppearances: false }), ...out }
}
// [/feature:pdfconvert]
