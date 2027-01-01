// [feature:pdfconvert]
// PDF in ein dmOffice-Dokument umwandeln. Der Aufbau der Seiten kommt aus layout.ts, hier geht es um das ganze Dokument:
// Kopf- und Fußzeilen, Überschriften, Absätze und Tabellen über Seitenwechsel, Listen, Bilder, dann das Schreiben.
// const { text, notes } = await pdfToDoc(pdf, bytes, { lang, crop })   → text als neue .dmdoc speichern, das Original bleibt.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { type Doc, type Files, finishDoc, MAX_BYTES, newFileId } from '../office/doc/format.ts'
import { safeHref } from '../office/doc/schema.ts'
import { type Band, geometry, MAX_BAND, okPage, type PageSetup, type Paper, PAPER, tidyPage } from '../office/doc/setup.ts'
import { IMAGE_TYPES, toBase64 } from '../office/images.ts'
import { type Block, type Box, type Cell, type Ctx, flowing, grids, hull, layoutPage, leader, type Line, type PageData, type Para, type Pic, readPage, rowsOf, segments, type Span, spaced, lineOf, type Table, textOf } from './layout.ts'

/** Erkannte Wörter einer Seite in Koordinaten der Seite (Ursprung unten links) */
export interface OcrText { words: { x: number; y: number; w: number; h: number; t: string; line: number; par: number; block: number }[] }
export interface Note { k: string; n: number }
export interface PdfToDocOptions {
  /** bricht zwischen zwei Seiten ab */ signal?: AbortSignal
  /** Seiten ab 0; ohne Angabe alle */ pages?: number[]
  /** false: ohne Bilder umwandeln, wenn das Dokument sonst zu groß ist */ images?: boolean
  lang: 'de' | 'en'
  onPage?: (n: number, of: number) => void
  /** Ausschnitt einer Seite als Bild; rect in Koordinaten der Seite (x, y = untere linke Ecke), Ergebnis aufrecht wie angezeigt. Ohne Angabe fehlen Bilder. */
  crop?: (page0: number, rect: { x: number; y: number; w: number; h: number }, dpi: number) => Promise<{ mime: string; data: Uint8Array; width: number; height: number } | null>
  /** Texterkennung für Seiten ohne Text; null: nicht möglich */ ocr?: (page0: number) => Promise<OcrText | null>
}
/** images: ohne Bilder wäre das Dokument klein genug; text: schon der Text ist zu groß; empty: keine Seite gewählt; broken: Ergebnis passt nicht zum Format */
export class PdfDocError extends Error {
  readonly code: 'images' | 'text' | 'empty' | 'broken'; readonly size?: number; readonly max?: number
  constructor(code: PdfDocError['code'], size?: number, max?: number) { super(code); this.name = 'PdfDocError'; this.code = code; this.size = size; this.max = max }
}
interface J { type: string; attrs?: Record<string, unknown>; content?: J[]; marks?: { type: string; attrs?: Record<string, unknown> }[]; text?: string }
const WORDS = { de: { page: 'Seite', drawing: 'Zeichnung' }, en: { page: 'Page', drawing: 'Drawing' } }
const PT = 72 / 25.4

export async function pdfToDoc(pdf: PDFDocumentProxy, _bytes: Uint8Array, o: PdfToDocOptions): Promise<{ text: string; doc: Doc; notes: Note[] }> {
  const list = (o.pages ?? Array.from({ length: pdf.numPages }, (_, i) => i)).filter(p => Number.isInteger(p) && p >= 0 && p < pdf.numPages)
  if (!list.length) throw new PdfDocError('empty')
  const notes = new Map<string, number>(), note = (k: string, n = 1) => { if (n > 0) notes.set(k, (notes.get(k) ?? 0) + n) }
  note('layout')
  const pages: PageData[] = []
  let chars = 0
  for (const [i, p] of list.entries()) {
    o.signal?.throwIfAborted()
    o.onPage?.(i + 1, list.length)
    let d: PageData
    try { d = await readPage(pdf, p, o) } catch (e) {
      o.signal?.throwIfAborted()
      // Eine beschädigte Seite verhindert nicht den Rest; Fehler der Texterkennung und des Programms bleiben Fehler
      if (!/^(UnknownErrorException|InvalidPDFException|FormatError|ResponseException|XRefEntryException)$/.test((e as Error)?.name)) throw e
      note('pagesLost'); continue
    }
    for (const s of d.spans) chars += s.s.length
    // Schon der reine Text sprengt das Dokument: nicht erst alle Seiten lesen
    if (chars > MAX_BYTES) throw new PdfDocError('text', chars, MAX_BYTES)
    pages.push(d)
  }
  const bands = furniture(pages, pdf.numPages, note), outline = await outlineOf(pdf)
  const setup = paperOf(pages, note), body = bodyBoxes(pages), ctx: Ctx = { last: { no: -9, x: 0 }, body: null }, seenTurned = new Map<string, { x: number; y: number; at: Block[] }[]>(), seenPics = new Map<string, Pic[]>(), place = (b: Pic) => `${[b.x0, b.y0, b.x1, b.y1, b.px].map(Math.round).join()} ${b.pos}`
  const flow: { page: PageData; blocks: Block[] }[] = []
  let at = Date.now()
  for (const d of pages) {
    o.signal?.throwIfAborted()
    ctx.body = body.get(`${Math.round(d.w)}x${Math.round(d.h)}`) ?? null
    const blocks = layoutPage(d, ctx), here = new Set<unknown>()
    for (const b of blocks) {
      if (b.k === 'p' && b.turned) {
        const t = textOf(b), { x0: x, y } = b.lines[0], l = seenTurned.get(t) ?? seenTurned.set(t, []).get(t)!
        let g = l.find(g => Math.abs(g.x - x) < 3 && Math.abs(g.y - y) < 3)
        if (!g) l.push(g = { x, y, at: [] })
        if (!here.has(g)) { here.add(g); g.at.push(b) }
      } else if (b.k === 'i' && !d.scan && !b.labels) { const k = place(b); if (!here.has(k)) { here.add(k); (seenPics.get(k) ?? seenPics.set(k, []).get(k)!).push(b) } }
    }
    flow.push({ page: d, blocks })
    for (const [k, n] of Object.entries(d.notes)) note(k, n)
    d.spans = []; d.turned = []; d.rules = []; d.fills = []; d.art.clear(); d.artSmall = []; d.tree = null
    if (Date.now() - at > 40) { await new Promise<void>(r => setTimeout(r, 0)); at = Date.now() }
  }
  // Wasserzeichen, Briefkopf und Logo: gleicher Inhalt an gleicher Stelle auf den meisten Seiten steht einmal im Dokument
  const often = <X>(l: X[]) => pages.length > 2 && l.length > pages.length * 0.5, off = new Set<Block>(), shots: Shots = new Map()
  for (const g of [...seenTurned.values()].flat()) if (often(g.at)) for (const b of g.at.slice(1)) { off.add(b); note('repeatedText') }
  const byNo = new Map(pages.map(p => [p.page, p]))
  let held = 0
  for (const l of seenPics.values()) if (often(l)) {
    // Fotos und Scans liegen auch gern an derselben Stelle: Gleich ist nur dasselbe Objekt der Datei oder derselbe Ausschnitt.
    // Teile eines langen Bilds haben je Seite eine andere Lage (pos) und kommen hier nicht zusammen.
    const had = new Set<string>(), one = l[0].ref && l.every(b => b.ref === l[0].ref)
    for (const b of l) {
      o.signal?.throwIfAborted()
      if (b.ref && had.has(b.ref)) { off.add(b); note('repeated'); continue }
      if (b.ref) had.add(b.ref)
      if (one || !o.crop || o.images === false) continue
      const got = await shoot(o, byNo.get(b.page)!, b), key = got && `=${toBase64(got.data)}`
      if (key && had.has(key)) { off.add(b); note('repeated'); continue }
      if (key) { had.add(key); held += key.length; if (held > MAX_BYTES) throw new PdfDocError('images', held, MAX_BYTES) }
      shots.set(b, got)
    }
  }
  if (off.size) for (const f of flow) f.blocks = f.blocks.filter(b => !off.has(b))
  joinPages(flow)
  headings(flow.flatMap(f => f.blocks), outline)
  const w = new Writer(o, pages, setup, vocabulary(flow.flatMap(f => f.blocks)), note, shots), content = await w.all(flow)
  const attrs = { ...(setup ? { page: setup } : {}), ...(bands.head ? { head: bands.head } : {}), ...(bands.foot ? { foot: bands.foot } : {}) }
  let out: ReturnType<typeof finishDoc>
  try { out = finishDoc({ type: 'doc', ...(Object.keys(attrs).length ? { attrs } : {}), content: content.length ? content : [{ type: 'paragraph' }] }, w.files) } catch (e) { throw Object.assign(new PdfDocError('broken'), { cause: e }) }
  if (out.over) throw new PdfDocError(out.over, out.size, MAX_BYTES)
  return { text: out.text, doc: out.doc, notes: [...notes].map(([k, n]) => ({ k, n })) }
}

type Shot = Awaited<ReturnType<NonNullable<PdfToDocOptions['crop']>>>
type Shots = Map<Pic, Shot>
/** Ausschnitt der Seite für ein Bild; null, wenn er nicht zu haben ist */
async function shoot(o: PdfToDocOptions, d: PageData, b: Pic): Promise<Shot> {
  o.signal?.throwIfAborted()
  const m = d.inv, p = [[b.x0, b.y0], [b.x1, b.y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
  const rect = { x: Math.min(p[0][0], p[1][0]), y: Math.min(p[0][1], p[1][1]), w: Math.abs(p[0][0] - p[1][0]), h: Math.abs(p[0][1] - p[1][1]) }
  // So genau wie das Bild selbst, höchstens 200 dpi und 2400 Punkte Kantenlänge
  const own = b.px / ((b.x1 - b.x0) / 72), dpi = Math.min(d.scan ? 170 : b.px ? Math.min(200, Math.max(96, own)) : 170, 2400 / (Math.max(rect.w, rect.h) / 72))
  let got: Shot = null
  try { got = await o.crop!(b.page, rect, Math.round(dpi)) } catch (e) { o.signal?.throwIfAborted(); if ((e as Error)?.name === 'AbortError') throw e }
  return got && IMAGE_TYPES.includes(got.mime) && got.data.length ? got : null
}

// ---------------------------------------------------------------- Kopf- und Fußzeilen

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim()
interface Edge { page: number; y: number; line: Line; spans: Span[]; nums: string[] }
/** Entfernt wiederkehrende Zeilen am oberen und unteren Rand aus den Seiten und liefert sie als Kopf- und Fußzeile */
function furniture(pages: PageData[], total: number, note: (k: string, n?: number) => void): { head: Band | null; foot: Band | null } {
  const res: { head: Band | null; foot: Band | null } = { head: null, foot: null }
  const live = pages.filter(p => p.spans.length && !p.scan)
  if (live.length < 2) return res
  const all = live.flatMap(d => d.spans).sort((x, y) => x.h - y.h), chars = all.reduce((n, x) => n + x.s.length, 0)
  let half = 0
  const body = all.find(x => (half += x.s.length) >= chars / 2)?.h ?? 0
  for (const zone of ['head', 'foot'] as const) {
    const groups = new Map<string, Edge[]>(), per = new Map<number, Edge[]>()
    for (const [i, d] of live.entries()) {
      const near = d.spans.filter(s => zone === 'head' ? s.y < d.h * 0.17 : s.y > d.h * 0.83), rows = rowsOf(near), edge: Edge[] = []
      rows.sort((a, b) => zone === 'head' ? a.y - b.y : b.y - a.y)
      for (const r of rows.slice(0, 6)) {
        const line = lineOf(r.spans), nums = line.text.match(/\d+/g) ?? [], e: Edge = { page: i, y: line.y, line, spans: r.spans, nums }
        edge.push(e)
        const key = norm(line.text).replace(/\d+/g, '#')
        let g = groups.get(key + '@' + Math.round(line.y / 8)) ?? groups.get(key + '@' + (Math.round(line.y / 8) - 1)) ?? groups.get(key + '@' + (Math.round(line.y / 8) + 1))
        if (!g) groups.set(key + '@' + Math.round(line.y / 8), g = [])
        if (!g.some(x => x.page === i)) g.push(e)
      }
      per.set(i, edge)
    }
    const good = new Map<Edge, Edge[]>()
    for (const [key, g] of groups) {
      const need = live.length < 4 ? live.length : Math.max(3, Math.min(live.length * 0.4, 12))
      if (g.length < need) continue
      // Zahlen, die sich ändern, müssen Seitenzahlen sein; sonst sind es Inhalte (Übertrag, Datum)
      const vary = g[0].nums.map((_, k) => new Set(g.map(e => e.nums[k])).size > 1)
      const off = (k: number) => { const m = new Map<number, number>(); for (const e of g) { const v = +e.nums[k] - live[e.page].page; m.set(v, (m.get(v) ?? 0) + 1) } return [...m].sort((a, b) => b[1] - a[1])[0] }
      if (vary.some((v, k) => v && off(k)[1] < 0.8 * g.length)) continue
      // „Kapitel 1“, „Kapitel 2“ … auf Seite 1, 2 …: Eine große Zeile mit laufender Nummer ist eine Überschrift
      if (vary.some(Boolean) && /\p{L}/u.test(key) && body && g.filter(e => e.line.h > 1.2 * body).length > g.length / 2) continue
      // „Aufgabe 1“, „Anlage 2“ in der Größe des Textes auch, solange nichts nach einer Seitenzahl aussieht
      if (vary.some(Boolean) && /\p{L}/u.test(key) && body && !paged(g, vary, total) && g.filter(e => e.line.h >= 0.95 * body).length > g.length / 2) continue
      if (/^[#\s.,€-]*$/.test(key.split('@')[0]) && !vary.some(Boolean)) continue
      for (const e of g) good.set(e, g)
    }
    for (const g of tableRows(live, per, good, zone)) for (const e of g) good.delete(e)
    // Vom Rand nach innen; dahinter muss Abstand folgen: Der Kopf einer Tabelle, die auf jeder Seite weitergeht, gehört zur Tabelle
    const gone: Edge[] = []
    for (const [i, edge] of per) {
      let n = 0
      while (n < edge.length && good.has(edge[n])) n++
      const d = live[i], inner = d.spans.filter(s => !edge.slice(0, n).some(e => e.spans.includes(s)))
      for (; n; n--) {
        const last = edge[n - 1], set = new Set(edge.slice(0, n).flatMap(e => e.spans))
        const next = inner.length || n < edge.length ? d.spans.filter(s => !set.has(s)).reduce((m, s) => zone === 'head' ? Math.min(m, s.y - 0.8 * s.h) : Math.max(m, s.y + 0.2 * s.h), zone === 'head' ? Infinity : -Infinity) : null
        const space = next === null ? 99 : zone === 'head' ? next - last.y : last.y - 0.8 * last.line.h - next
        if (space > 0.75 * last.line.h) break
      }
      gone.push(...edge.slice(0, n))
    }
    if (!gone.length) continue
    // Häufigste Fassung je Zeile kommt in die Kopf- oder Fußzeile; was sonst nirgends steht, bleibt beim ersten Vorkommen im Text
    const count = new Map<Edge[], Edge[]>()
    for (const e of gone) { const g = good.get(e)!; (count.get(g) ?? count.set(g, []).get(g)!).push(e) }
    const chosen: Edge[][] = []
    for (const g of [...count.values()].sort((a, b) => b.length - a.length)) if (g.length > live.length * 0.4 && !chosen.some(c => Math.abs(c[0].y - g[0].y) < 6)) chosen.push(g)
    chosen.sort((a, b) => a[0].y - b[0].y)
    const band: Band = { l: '', c: '', r: '' }, w = live[0].w, fit: Edge[][] = []
    for (const g of chosen) {
      const e = g[0], next = { ...band }, t = template(g, live, total)
      for (const seg of parts(e.line)) {
        const mid = (seg[0].x0 + seg[seg.length - 1].x1) / 2 / w, slot = mid < 0.37 ? 'l' : mid > 0.63 ? 'r' : 'c'
        let s = ''
        seg.forEach((x, i) => { s += (i && spaced(seg[i - 1], x) ? ' ' : '') + (t.get(x) ?? x.s) })
        next[slot] += (next[slot] ? ' · ' : '') + s
      }
      if (next.l.length > MAX_BAND || next.c.length > MAX_BAND || next.r.length > MAX_BAND) continue
      Object.assign(band, next); fit.push(g)
      if (t.size && live.some(d => d.page + (t.off ?? 1) !== d.page + 1)) note('pageNumbers')
    }
    const text = new Set<string>(), goneSpans = new Set(gone.flatMap(e => e.spans))
    for (const d of live) for (const r of rowsOf(d.spans.filter(s => !goneSpans.has(s)))) text.add(norm(lineOf(r.spans).text))
    let moved = 0
    for (const g of count.values()) {
      const keep = !fit.includes(g) && !/^[\s#.,|/–-]*$/.test(norm(g[0].line.text).replace(/\d+/g, '#')) && !text.has(norm(g[0].line.text).replace(/^\d+\s+|\s+\d+$/g, ''))
      const seen = new Set<string>()
      for (const e of g) {
        const t = norm(e.line.text)
        if (keep && !seen.has(t)) { seen.add(t); continue }
        const d = live[e.page], off = new Set(e.spans)
        d.spans = d.spans.filter(s => !off.has(s)); moved++
      }
    }
    note('header', moved)
    if (band.l || band.c || band.r) res[zone] = band
  }
  return res
}
/** Ist die wechselnde Zahl eine Seitenzahl? „Seite 3“, „3 von 12“, „Bericht – 3“ oder für sich allein am Rand der Zeile */
function paged(g: Edge[], vary: boolean[], total: number): boolean {
  const t = norm(g[0].line.text)
  if (/(^|[^\p{L}])(seite|page|blatt|pag|pg|s|p)[\s.:|–-]*\d/u.test(t) || /\d\W*(seite|page)(?!\p{L})/u.test(t)) return true
  if (/\d\s*(von|of|\/|\|)\s*\d/.test(t) && vary.some((v, k) => v && +(g[0].nums[k + 1] ?? NaN) === total)) return true
  if (!g[0].line.b && (/[–—|·-]\s*\d+$/.test(t) || /^\d+\s*[–—|·-]\s/.test(t))) return true
  const l = parts(g[0].line)
  return l.length > 1 && l.some(p => { const s = p.map(x => x.s).join(' '); return !/\p{L}/u.test(s) && (s.match(/\d+/g) ?? []).some(n => g[0].nums.some((x, k) => vary[k] && x === n)) })
}
/** Zeilen, die zu einer Tabelle im Text gehören: Ihre Kopfzeile wiederholt sich auf jeder Seite, ist aber keine Kopfzeile des Dokuments */
function tableRows(live: PageData[], per: Map<number, Edge[]>, good: Map<Edge, Edge[]>, zone: 'head' | 'foot'): Set<Edge[]> {
  const out = new Set<Edge[]>(), head = zone === 'head'
  for (const [i, edge] of per) {
    const mine = edge.filter(e => good.has(e)), d = live[i]
    if (!mine.length || d.rules.length + d.fills.length < 3) continue
    const taken = new Set(mine.flatMap(e => e.spans)), free = d.spans.filter(s => !taken.has(s))
    for (const g of grids({ ...d, notes: {} })) {
      const x0 = g.xs[0], x1 = g.xs[g.xs.length - 1], y0 = g.ys[0], y1 = g.ys[g.ys.length - 1], hit = mine.filter(e => { const y = e.y - 0.3 * e.line.h; return y > y0 && y < y1 && e.line.x1 > x0 && e.line.x0 < x1 })
      if (!hit.length) continue
      // Zeilen mit übrigem Text. Ein Rahmen um die ganze Seite hat eine sehr hohe Zelle, ein Kasten im Seitenkopf reicht nicht in den Text.
      const rows = new Set<number>()
      let deep = false
      for (const c of g.cells) {
        const a = g.ys[c.r], b = g.ys[c.r + c.rs]
        if (b - a > 0.3 * d.h || !free.some(s => { const x = (s.x0 + s.x1) / 2, y = s.y - 0.3 * s.h; return x > g.xs[c.c] && x < g.xs[c.c + c.cs] && y > a && y < b })) continue
        rows.add(c.r); if (head ? (a + b) / 2 > 0.17 * d.h : (a + b) / 2 < 0.83 * d.h) deep = true
      }
      if (deep || rows.size > 1) for (const e of hit) out.add(good.get(e)!)
    }
  }
  if (!head) return out
  // Ohne Linien: Die Spalten der nächsten Zeilen beginnen oder enden an denselben Stellen, im Abstand der Zeilen.
  // Nur die Zeile direkt über den Inhalten kommt in Frage und nie eine mit Seitenzahl, sonst käme die Kopfzeile der Seite in die Tabelle.
  const votes = new Map<Edge[], number>(), fixed = (g: Edge[]) => g[0].nums.every((_, k) => new Set(g.map(e => e.nums[k])).size < 2)
  for (const [i, edge] of per) {
    if (!edge.some(e => good.has(e) && !out.has(good.get(e)!))) continue
    const rows = rowsOf(live[i].spans.filter(s => s.y < edge[edge.length - 1].y + 10 * s.h)).map(r => ({ y: r.y, h: r.h, l: segments(r) }))
    for (const e of edge) {
      const g = good.get(e), k = rows.findIndex(r => r.y === e.y), [r, a, b] = rows.slice(k, k + 3), body = (x: typeof r) => !edge.some(f => f.y === x.y && good.has(f))
      if (!g || out.has(g) || !fixed(g) || k < 0 || !b || r.l.length < 2 || !body(a) || !body(b) || b.y - a.y > 3 * a.h || a.y - r.y > 1.3 * (b.y - a.y)) continue
      const same = (x: Line, l: Line[]) => l.some(y => Math.abs(x.x0 - y.x0) < 0.35 * r.h || Math.abs(x.x1 - y.x1) < 0.35 * r.h || Math.abs(x.x0 + x.x1 - y.x0 - y.x1) < 0.7 * r.h)
      if (r.l.filter(x => same(x, a.l)).length < 2 || r.l.filter(x => same(x, b.l)).length < 2 || !r.l.every(x => same(x, a.l) || same(x, b.l))) continue
      // Zwei Spalten Fließtext sind keine Tabelle
      const under = rows.slice(k + 1).flatMap(x => x.l)
      if (r.l.every((x, j) => flowing(under.filter(y => y.x1 > x.x0 && y.x0 < (r.l[j + 1]?.x0 ?? Infinity))))) continue
      votes.set(g, (votes.get(g) ?? 0) + 1)
    }
  }
  for (const [g, n] of votes) if (n >= g.length / 2) out.add(g)
  return out
}
/** Teile einer Kopfzeile: links, Mitte, rechts */
function parts(l: Line): Span[][] {
  const s = [...l.spans].sort((a, b) => a.x0 - b.x0), out: Span[][] = []
  for (const x of s) { const p = out[out.length - 1]; if (p && x.x0 - p[p.length - 1].x1 < 1.5 * l.h) p.push(x); else out.push([x]) }
  return out
}
/** Ersetzt die Seitenzahl durch {page} und die Gesamtzahl durch {pages} */
function template(g: Edge[], live: PageData[], total: number): Map<Span, string> & { off?: number } {
  const out: Map<Span, string> & { off?: number } = new Map(), e = g[0], vary = e.nums.map((_, k) => new Set(g.map(x => x.nums[k])).size > 1)
  if (!vary.some(Boolean)) return out
  let k = 0, paged = false
  for (const s of e.line.spans) {
    const t = s.s.replace(/\d+/g, n => {
      const i = k++
      if (vary[i]) { paged = true; out.off = +n - live[e.page].page; return '{page}' }
      return paged && +n === total ? '{pages}' : n
    })
    if (t !== s.s) out.set(s, t)
  }
  return out
}

// ---------------------------------------------------------------- Papier

function paperOf(pages: PageData[], note: (k: string, n?: number) => void): PageSetup | null {
  const kinds = new Map<string, PageData[]>()
  for (const p of pages) { const k = `${Math.round(p.w / 6)}x${Math.round(p.h / 6)}`; (kinds.get(k) ?? kinds.set(k, []).get(k)!).push(p) }
  const main = [...kinds.values()].sort((a, b) => b.length - a.length)[0]
  if (!main) return null
  const land = main[0].w > main[0].h, w = Math.min(main[0].w, main[0].h) / PT, h = Math.max(main[0].w, main[0].h) / PT
  const size = (Object.keys(PAPER) as Paper[]).sort((a, b) => Math.abs(PAPER[a][0] - w) + Math.abs(PAPER[a][1] - h) - Math.abs(PAPER[b][0] - w) - Math.abs(PAPER[b][1] - h))[0], dist = Math.abs(PAPER[size][0] - w) + Math.abs(PAPER[size][1] - h)
  const odd = pages.length - main.length + (dist > 6 ? main.length : 0)
  note('pageSize', odd)
  const boxes = main.filter(p => !p.scan && p.spans.length).map(p => hull(p.spans.map(s => ({ x0: s.x0, x1: s.x1, y0: s.y - 0.8 * s.h, y1: s.y + 0.22 * s.h }))))
  if (!boxes.length) return tidyPage({ size, land, m: [25, 25, 25, 25] })
  const low = (l: number[]) => [...l].sort((a, b) => a - b)[Math.floor(l.length * 0.1)], mm = (v: number) => Math.round(Math.min(50, Math.max(8, v / PT)))
  const m: PageSetup['m'] = [mm(low(boxes.map(b => b.y0))), mm(low(boxes.map(b => main[0].w - b.x1))), mm(low(boxes.map(b => main[0].h - b.y1))), mm(low(boxes.map(b => b.x0)))]
  // Kurze Briefe und einzelne Zeilen sagen nichts über den rechten und unteren Rand
  if (main.length < 2) { m[2] = Math.min(m[2], 25); m[1] = Math.min(m[1], Math.max(25, m[3])) }
  const p: PageSetup = { size, land, m }
  return tidyPage(okPage(p) ? p : { size, land, m: [20, 20, 20, 20] })
}
/** Textbreite je Blattgröße: Eine kurze Zeile soll wissen, wie weit der Text reichen könnte */
function bodyBoxes(pages: PageData[]): Map<string, Box> {
  const by = new Map<string, Box[]>()
  for (const p of pages) if (p.spans.length && !p.scan) { const k = `${Math.round(p.w)}x${Math.round(p.h)}`; (by.get(k) ?? by.set(k, []).get(k)!).push(hull(p.spans.map(s => ({ x0: s.x0, x1: s.x1, y0: s.y, y1: s.y })))) }
  const out = new Map<string, Box>()
  for (const [k, l] of by) {
    const xs = l.map(b => b.x0).sort((a, b) => a - b), xe = l.map(b => b.x1).sort((a, b) => a - b), w = +k.split('x')[0], x0 = xs[Math.floor(xs.length * 0.2)]
    // Mindestens bis zum gespiegelten linken Rand
    out.set(k, { x0, x1: Math.max(xe[Math.floor(xe.length * 0.8)], l.length < 3 ? Math.min(w - x0, w * 0.88) : 0), y0: 0, y1: 0 })
  }
  return out
}

// ---------------------------------------------------------------- Ganzes Dokument

const tokens = (s: string) => s.match(/[\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)*/gu) ?? []
/** Wörter aus der Mitte der Zeilen: Sie zeigen, ob ein Wort mit oder ohne Bindestrich geschrieben wird */
function vocabulary(blocks: Block[]): Set<string> {
  const out = new Set<string>(), walk = (l: Block[]) => { for (const b of l) if (b.k === 'p') for (const x of b.lines) { if (out.size < 400_000) { const t = tokens(x.text.toLowerCase()); if (/[-‐\u00AD]$/.test(x.text)) t.pop(); for (const w of t) out.add(w) } } else if (b.k === 't') for (const c of b.cells) walk(c.blocks) }
  walk(blocks)
  return out
}
type Head = { t: string; lvl: number }
const bare = (s: string) => norm(s).replace(/^[\d.]+\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '')
async function outlineOf(pdf: PDFDocumentProxy): Promise<Map<number, Head[]>> {
  const out = new Map<number, Head[]>()
  let n = 0
  const walk = async (l: any[], lvl: number): Promise<void> => {
    for (const x of l) {
      if (++n > 3000) return
      try {
        const d = typeof x.dest === 'string' ? await pdf.getDestination(x.dest) : x.dest, p = Array.isArray(d) ? typeof d[0] === 'number' ? d[0] : d[0] ? await pdf.getPageIndex(d[0]) : -1 : -1, t = bare(String(x.title ?? ''))
        if (t) (out.get(p) ?? out.set(p, []).get(p)!).push({ t, lvl })
      } catch { /* Lesezeichen ohne gültiges Ziel */ }
      if (x.items?.length && lvl < 12) await walk(x.items, lvl + 1)
    }
  }
  try { await walk(await pdf.getOutline() ?? [], 1) } catch { /* ohne Gliederung */ }
  return out
}

/** Absätze und Tabellen, die über den Seitenwechsel gehen */
function joinPages(flow: { blocks: Block[] }[]) {
  const goes = (a: Para, b: Para) => !b.mark && !a.head && !b.head && !a.turned && !b.turned && a.full && Math.abs(a.size - b.size) < 0.06 * a.size && a.bold === b.bold && a.align !== 'center' && b.align !== 'center' && !/[.!?:]["»“”)]?$/.test(textOf(a)) && /^[\p{Ll}(]/u.test(b.lines[0].text)
  let prev: Block[] = []
  const last = (l: Block[]) => { for (let i = l.length - 1; i >= 0; i--) if (!(l[i].k === 'p' && (l[i] as Para).turned)) return l[i]; return undefined }
  for (const f of flow) {
    // Von einer Spalte in die nächste
    for (let i = 1; i < f.blocks.length; i++) { const a = f.blocks[i - 1], b = f.blocks[i]; if (a.k === 'p' && b.k === 'p' && b.y0 < a.y0 && goes(a, b)) { a.lines.push(...b.lines); a.br.push(false, ...b.br.slice(1)); a.full = b.full; f.blocks.splice(i--, 1) } }
    const a = last(prev), b = f.blocks[0]
    if (a?.k === 'p' && b?.k === 'p' && goes(a, b)) { a.lines.push(...b.lines); a.br.push(false, ...b.br.slice(1)); a.full = b.full; f.blocks.shift() }
    else if (a?.k === 't' && b?.k === 't' && a.cols === b.cols && a.xs.length === b.xs.length && a.xs.every((x, i) => Math.abs(x - b.xs[i]) < 5) && a.xs.length > 0) {
      const row = (t: Table, r: number) => t.cells.filter(c => c.r === r).map(c => c.blocks.map(x => x.k === 'p' ? textOf(x) : '').join(' ')).join('|'), rep = row(a, 0).replace(/\|/g, '') !== '' && row(a, 0) === row(b, 0) && b.cells.every(c => c.r > 0 || c.rs === 1)
      for (const c of b.cells) if (!rep || c.r > 0) a.cells.push({ ...c, head: undefined, r: c.r + a.rows - (rep ? 1 : 0) })
      a.rows += b.rows - (rep ? 1 : 0); f.blocks.shift()
      if (!f.blocks.length) { continue }
    }
    if (f.blocks.length) prev = f.blocks
  }
}

function headings(blocks: Block[], outline: Map<number, Head[]>) {
  const weight = new Map<number, number>(), key = (n: number) => Math.round(n * 2) / 2, paras = blocks.filter((b): b is Para => b.k === 'p' && !b.turned)
  for (const p of paras) weight.set(key(p.size), (weight.get(key(p.size)) ?? 0) + textOf(p).length)
  const body = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11
  BODY.set(blocks, body)
  for (const p of paras) p.rel = p.size / body
  const tagged = paras.some(p => p.head)
  const big: Para[] = [], bold: Para[] = [], depth = new Map<number, number[]>()
  blocks.forEach((b, i) => {
    if (b.k !== 'p' || b.head || b.title || b.turned) return
    const t = textOf(b), marks = outline.get(b.page), hit = b.lines.length < 5 && marks?.find(m => m.t.length > 1 && m.t === bare(t))
    if (hit) { b.head = Math.min(4, hit.lvl); (depth.get(key(b.size)) ?? depth.set(key(b.size), []).get(key(b.size))!).push(b.head); return }
    if (tagged || b.mark?.k === 'b' || t.length > 200 || b.lines.length > 3 || !/\p{L}{2}/u.test(t) || leader.test(t)) return
    const ratio = b.size / body, next = blocks[i + 1]
    if (ratio >= 1.15 && !(ratio < 1.4 && /[,;]$/.test(t))) big.push(b)
    else if (b.bold && ratio > 0.95 && b.lines.length < 3 && t.length < 120 && !b.br.some(Boolean) && !/[.,;:]$/.test(t) && next && !(next.k === 'p' && next.bold)) bold.push(b)
  })
  // Fast alles groß oder fett: Dann ist es keine Gliederung
  const sizes = [...new Set(big.map(p => key(p.size)))].sort((a, b) => b - a), first = big[0]
  if (first && !outline.size && first.page === Math.min(...paras.map(p => p.page)) && sizes.length > 1 && key(first.size) === sizes[0] && big.filter(p => key(p.size) === sizes[0]).length === 1) { first.title = true; big.shift(); sizes.shift() }
  let deep = 0
  for (const p of big) { const known = depth.get(key(p.size)); p.head = known ? [...known].sort((a, b) => a - b)[known.length >> 1] : Math.min(4, sizes.indexOf(key(p.size)) + 1); deep = Math.max(deep, p.head) }
  for (const l of depth.values()) deep = Math.max(deep, ...l)
  if (bold.length <= paras.length * 0.4) for (const p of bold) p.head = Math.min(4, deep + 1)
  for (const p of paras) if (p.head || p.title) delete p.mark
}
const BODY = new WeakMap<Block[], number>()

// ---------------------------------------------------------------- Schreiben

const KEEP = /^(und|oder|bzw|sowie|and|or|bis|to|et|ou|y|o)(?![\p{L}])/iu
/** Verbindet zwei Zeilen: '' ohne, ' ' mit Leerzeichen; cut: der Trennstrich fällt weg */
export function joinLines(a: string, b: string, words: Set<string>): { cut: boolean; sep: string } {
  if (/\u00AD$/.test(a)) return { cut: true, sep: '' }
  if (!/[\p{L}\p{N}][-‐]$/u.test(a)) return { cut: false, sep: /[\u3040-\u30FF\u3400-\u9FFF]$/.test(a) && /^[\u3040-\u30FF\u3400-\u9FFF]/.test(b) ? '' : /[/]$/.test(a) && /(https?:|www\.)\S*$/.test(a) ? '' : ' ' }
  if (KEEP.test(b)) return { cut: false, sep: ' ' }
  const l = /([\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)*)[-‐]$/u.exec(a)?.[1].toLowerCase() ?? '', r = /^[\p{L}\p{N}]+/u.exec(b)?.[0].toLowerCase() ?? ''
  if (!/^\p{Ll}/u.test(b) || /(https?:|www\.|@)\S*$/.test(a) || !/\p{Ll}[-‐]$/u.test(a) || l.length < 2) return { cut: false, sep: '' }
  if (words.has(`${l}-${r}`) && !words.has(l + r)) return { cut: false, sep: '' }
  return { cut: true, sep: '' }
}

class Writer {
  readonly files: Files = {}
  private readonly o: PdfToDocOptions; private readonly pages: Map<number, PageData>; private readonly words: Set<string>; private readonly note: (k: string, n?: number) => void; private readonly shots: Shots
  private readonly same = new Map<string, string>()
  private readonly width: number
  private bytes = 0
  constructor(o: PdfToDocOptions, pages: PageData[], setup: PageSetup | null, words: Set<string>, note: (k: string, n?: number) => void, shots: Shots) { this.o = o; this.shots = shots; this.pages = new Map(pages.map(p => [p.page, p])); this.words = words; this.note = note; this.width = geometry(setup).textW }

  async all(flow: { page: PageData; blocks: Block[] }[]): Promise<J[]> {
    const out: J[] = [], ends = flow.map(f => Math.max(0, ...f.blocks.filter(b => !(b.k === 'p' && b.turned)).map(b => b.y1)) / f.page.h), full = [...ends].sort((a, b) => a - b)[Math.floor(ends.length * 0.8)] ?? 1
    for (const [i, f] of flow.entries()) {
      this.o.signal?.throwIfAborted()
      const first = f.blocks[0], prev = flow[i - 1]
      // Ein Umbruch steht nur, wo die Seite davor sichtbar leer endete; sonst bricht das Dokument selbst um
      if (prev && prev.blocks.length && first && out.length && !prev.page.scan && !(first.k === 'p' && /^\p{Ll}/u.test(first.lines[0].text)) && (ends[i - 1] < 0.62 || ends[i - 1] < full - 0.15 && first.k === 'p' && (first.head === 1 || first.title))) out.push({ type: 'page_break' })
      for (const x of await this.blocks(f.blocks, out)) out.push(x)
    }
    return out
  }
  /** Listen reichen über Seiten hinweg: into enthält, was schon geschrieben ist */
  private open: { x: number; tx: number; list: J; kind: string; no: number }[] = []
  private async blocks(l: Block[], into?: J[], cell = false): Promise<J[]> {
    const out: J[] = [], keep = this.open
    if (cell) this.open = []
    for (let i = 0; i < l.length; i++) {
      const b = l[i]
      if (b.k === 'p') { const x = this.para(b, cell, !i && into ? into[into.length - 1] : out[out.length - 1]); if (x) out.push(x); continue }
      this.open = []
      if (b.k === 'r') out.push({ type: 'rule' })
      else if (b.k === 't') out.push(await this.table(b))
      else {
        // Bilder nebeneinander stehen in einem Absatz
        const row = [b]
        for (let n = l[i + 1]; n?.k === 'i' && !this.pages.get(b.page)?.scan && Math.min(n.y1, b.y1) - Math.max(n.y0, b.y0) > 0.6 * Math.min(n.y1 - n.y0, b.y1 - b.y0) && row.length < 6; n = l[i + 1]) { row.push(n); i++ }
        out.push(...await this.pics(row.sort((a, c) => a.x0 - c.x0)))
      }
    }
    if (cell) this.open = keep
    return out
  }

  /** Absatz oder Listenpunkt; null, wenn er in eine offene Liste gekommen ist */
  private para(p: Para, cell: boolean, before: J | undefined): J | null {
    const runs = this.runs(p), attrs: Record<string, unknown> = { ...(p.align ? { align: p.align } : {}) }
    if (p.title || p.head) { this.open = []; return { ...node(p.title ? 'title' : 'heading', runs), attrs: { ...(p.title ? {} : { level: p.head }), ...attrs } } }
    if (!p.mark || p.mark.k === 't') {
      // Weiterer Absatz eines Listenpunkts
      const top = this.open[this.open.length - 1], x = p.mark?.x ?? p.x0
      if (top && !p.align && Math.abs(x - top.tx) < 4 && top.tx > top.x + 4) { const li = top.list.content!; li[li.length - 1].content!.push(node('paragraph', runs)); return null }
      this.open = []
      if (p.indent && !cell && !p.align) attrs.indent = p.indent
      return { ...node('paragraph', runs), ...(Object.keys(attrs).length ? { attrs } : {}) }
    }
    const m = p.mark, kind = m.k === 'n' ? 'ordered_list' : 'bullet_list'
    if (this.open.length && !into(before, this.open[0].list)) this.open = []
    while (this.open.length) { const t = this.open[this.open.length - 1]; if (t.x > m.x + 4 || Math.abs(t.x - m.x) <= 4 && (t.kind !== kind || m.k === 'n' && t.no + 1 !== m.no)) this.open.pop(); else break }
    const up = this.open[this.open.length - 1], item: J = { type: 'list_item', content: [node('paragraph', runs)] }
    if (up && Math.abs(up.x - m.x) <= 4) { up.list.content!.push(item); up.no = m.no; up.tx = m.tx; return null }
    const list: J = { type: kind, ...(m.k === 'n' ? { attrs: { order: m.no } } : {}), content: [item] }
    this.open.push({ x: m.x, tx: m.tx, list, kind, no: m.no })
    if (up) { const li = up.list.content!; li[li.length - 1].content!.push(list); return null }
    return list
  }

  private runs(p: Para): J[] {
    const out: J[] = [], plain = !!(p.head || p.title), rel = p.rel ?? 1
    // Deutlich kleinere oder größere Schrift bleibt im Verhältnis zum Text des Dokuments (11 pt)
    const size = plain || Math.abs(rel - 1) < 0.14 ? null : Math.min(200, Math.max(4, Math.round(rel * 22) / 2))
    const add = (t: string, s: Span | null) => {
      if (!t) return
      const last = out[out.length - 1], marks: NonNullable<J['marks']> = [], href = s?.href ? safeHref(s.href) : null
      // Reihenfolge wie im Schema
      if (href) marks.push({ type: 'link', attrs: { href } })
      if (size) marks.push({ type: 'size', attrs: { pt: size } })
      if (s?.b && !plain) marks.push({ type: 'bold' })
      if (s?.i) marks.push({ type: 'italic' })
      if (s?.u && !href) marks.push({ type: 'underline' })
      if (s?.st) marks.push({ type: 'strike' })
      if (s?.va) marks.push({ type: s.va > 0 ? 'sup' : 'sub' })
      if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text += t
      else out.push({ type: 'text', text: t, ...(marks.length ? { marks } : {}) })
    }
    let cut = p.mark && p.mark.k !== 't' ? p.mark.len : 0, start = true
    p.lines.forEach((l, i) => {
      let sep = ''
      if (i) {
        const a = p.lines[i - 1].text, j = joinLines(a, l.text, this.words)
        if (p.br[i] && !j.cut && j.sep) { trimEnd(out); out.push({ type: 'br' }); start = true } else {
          if (j.cut) { const t = out[out.length - 1]; if (t?.text) { t.text = t.text.replace(/[-‐\u00AD]$/, ''); if (!t.text) out.pop() } }
          sep = j.sep
        }
      }
      l.spans.forEach((s, k) => {
        let t = s.s
        if (cut) { const n = Math.min(cut, t.length); t = t.slice(n); cut -= n }
        const same = k ? l.spans[k - 1] : null
        if (k ? spaced(l.spans[k - 1], s) : sep) t = ' ' + t
        // Das Leerzeichen zwischen zwei gleich ausgezeichneten Stücken gehört dazu, sonst nicht
        t = t.replace(/\u00AD(?=.)/g, '').replace(/\s*[.…·]{7,}\s*/g, ' … ')
        if (start) t = t.replace(/^\s+/, '')
        if (!t) return
        start = false
        if (t[0] === ' ' && !(same && (['b', 'i', 'u', 'st', 'va', 'href'] as const).every(x => same[x] === s[x]))) { add(' ', { ...s, u: undefined, href: undefined, va: undefined, st: undefined, b: s.b && same?.b, i: s.i && same?.i }); t = t.slice(1) }
        add(t, s)
      })
    })
    trimEnd(out)
    return out
  }

  private async table(t: Table): Promise<J> {
    const by: Cell[][] = Array.from({ length: t.rows }, () => [])
    for (const c of t.cells) by[c.r]?.push(c)
    // Zeilen, in denen nur verbundene Zellen von oben liegen, gibt es im Dokument nicht
    const kept = by.map(r => r.length > 0), span = (r: number, n: number) => Math.max(1, kept.slice(r, r + n).filter(Boolean).length)
    const w = t.xs.length > 1 ? t.xs.slice(1).map((x, i) => Math.max(25, Math.round((x - t.xs[i]) / (t.xs[t.xs.length - 1] - t.xs[0]) * this.width))) : null, even = !w || Math.max(...w) - Math.min(...w) < 6
    const rows: J[] = []
    for (const r of by) {
      if (!r.length) continue
      const cells: J[] = []
      for (const c of r.sort((a, b) => a.c - b.c)) {
        const inner = await this.blocks(c.blocks, undefined, true)
        cells.push({ type: c.head ? 'table_header' : 'table_cell', attrs: { colspan: c.cs, rowspan: span(c.r, c.rs), colwidth: even ? null : w!.slice(c.c, c.c + c.cs), bg: c.bg ?? null }, content: inner.length ? inner : [{ type: 'paragraph' }] })
      }
      rows.push({ type: 'table_row', content: cells })
    }
    return { type: 'table', content: rows }
  }

  private async pics(row: Pic[]): Promise<J[]> {
    const inline: J[] = [], after: J[] = []
    for (const b of row) {
      const img = await this.pic(b)
      if (img) { if (b.labels) this.note('labels'); inline.push(img) }
      // Ohne Bild bleibt wenigstens die Beschriftung der Zeichnung
      else if (b.labels) for (const r of rowsOf(b.labels)) { const t = lineOf(r.spans).text; after.push(node('paragraph', [{ type: 'text', text: t }])) }
    }
    return [...(inline.length ? [{ ...node('paragraph', inline), ...(row.length === 1 && row[0].mid ? { attrs: { align: 'center' } } : {}) }] : []), ...after]
  }
  private async pic(b: Pic): Promise<J | null> {
    if (this.o.images === false) { this.note('imagesOff'); return null }
    if (!this.o.crop) { this.note('imageMissing'); return null }
    const d = this.pages.get(b.page)!, got = this.shots.has(b) ? this.shots.get(b)! : await shoot(this.o, d, b)
    this.shots.delete(b)
    if (!got) { this.note('imageMissing'); return null }
    const data = toBase64(got.data)
    let id = this.same.get(data)
    if (!id) {
      this.bytes += data.length
      // Nicht erst alle Bilder sammeln, wenn schon feststeht, dass sie nicht passen
      if (this.bytes > MAX_BYTES) throw new PdfDocError('images', this.bytes, MAX_BYTES)
      id = newFileId(); this.same.set(data, id)
      this.files[id] = { name: `${WORDS[this.o.lang][b.labels ? 'drawing' : 'page']} ${b.page + 1}.${got.mime === 'image/jpeg' ? 'jpg' : got.mime.slice(6)}`, mime: got.mime, data }
    }
    const alt = d.scan ? `${WORDS[this.o.lang].page} ${b.page + 1}` : b.alt.slice(0, 1000).replace(/[\uD800-\uDBFF]$/, '')
    return { type: 'image', attrs: { file: id, alt, width: d.scan ? 100 : Math.min(100, Math.max(2, Math.round((b.x1 - b.x0) / 72 * 96 / this.width * 100))) } }
  }
}
/** Endet das Geschriebene mit dieser Liste? */
const into = (last: J | undefined, list: J) => last === list
const node = (type: string, content: J[]): J => ({ type, ...(content.length ? { content } : {}) })
function trimEnd(l: J[]) { const t = l[l.length - 1]; if (t?.type === 'text') { t.text = t.text!.replace(/\s+$/, ''); if (!t.text) { l.pop(); trimEnd(l) } } }
// [/feature:pdfconvert]
