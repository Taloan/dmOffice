// [feature:pdfconvert]
// PDF-Editor: unsichtbare Textebene aus der Texterkennung. Der Text (Tr 3) liegt an der Stelle der erkannten Wörter und lässt sich suchen, markieren und kopieren.
// Ohne Browser. Die Ebene steht als eigener, in sich geschlossener Strom VOR dem Seiteninhalt: Dort gilt sicher das Koordinatensystem der Seite,
// auch wenn q und Q im bisherigen Inhalt nicht aufgehen.
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject, type PDFPage, PDFRef, PDFStream, PDFString } from 'pdf-lib'
import { collect, fixPages } from './collect.ts'
import { asMat, type Box, boxOf, ContentError, dictOf, get, getDict, getName, glyphsOf, type GS, isText, Machine, MAX_DEPTH, MAX_FORMS, meet, mul, N, newGS, pageBytes, pageRes, parseContent, quad, SHOW, streamBytes, toHex, toUnicode, visibleBox } from './content.ts'
import type { OcrPage } from './ocrTypes.ts'

/** Ein Wort auf der Seite: umgebendes Rechteck in Seitenkoordinaten (ohne /Rotate). angle = Schreibrichtung in Grad gegen den Uhrzeigersinn;
 *  ohne Angabe die, die auf der gedrehten Seite waagrecht erscheint. line: gleiche Nummer = gleiche Zeile. */
export interface LayerWord { x: number; y: number; w: number; h: number; angle?: number; t: string; line: number }
export interface LayerReport { words: number; lines: number; /** Wörter ohne Text oder mit unbrauchbarem Rechteck */ skipped: number; /** Zeichen, die durch � ersetzt wurden */ replaced: number }

const TAG = 'dmOcr', FONT = 'dmOfficeOCR'
/** Vorschub jedes Zeichens der Schrift, 1 = Schriftgröße */
const ADV = 0.5
const num = (n: number, digits = 4) => { const s = (Math.abs(n) < 0.5 * 10 ** -digits ? 0 : n).toFixed(digits); return s.includes('.') ? s.replace(/\.?0+$/, '') : s }
const hex4 = (n: number) => n.toString(16).padStart(4, '0')

// ---------------------------------------------------------------- Schrift
/** Kleinste gültige TrueType-Datei: zwei Zeichen ohne sichtbare Form. Gezeichnet wird sie nie, einige Betrachter verlangen aber eine eingebettete Schrift.
 *  Zeichen 1 hat eine Kontur aus zwei Punkten (0,-200 und 500,800): keine Fläche, aber eine Ausdehnung. pdfium (Chrome, Edge) misst Text daran; ohne sie
 *  haben die Zeichen dort keine Höhe, und auf gedrehten Seiten findet es gar keinen Text. */
export function blankFont(): Uint8Array {
  const be = (...v: number[][]) => { const out: number[] = []; for (const [size, ...n] of v) for (const x of n) for (let s = size - 1; s >= 0; s--) out.push(Math.floor(x / 2 ** (8 * s)) & 255); return out }
  const utf = (s: string) => [...s].flatMap(c => [0, c.charCodeAt(0)])
  const NAMES: [number, string][] = [[1, FONT], [2, 'Regular'], [3, FONT], [4, FONT], [5, 'Version 1.0'], [6, FONT]]
  let at = 0
  const recs = NAMES.flatMap(([id, s]) => { const r = be([2, 3, 1, 0x409, id, s.length * 2, at]); at += s.length * 2; return r })
  const tables: [string, number[]][] = [
    ['OS/2', be([2, 4, 500, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0], [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [4, 1, 0, 0, 0], [1, 0x20, 0x20, 0x20, 0x20], [2, 0x40, 32, 0xffff, 800, 65536 - 200, 0, 1000, 200], [4, 1, 0], [2, 500, 700, 0, 32, 1])],
    // Zeichen 1 für das Leerzeichen; die PDF ordnet alle übrigen über CIDToGIDMap zu
    ['cmap', be([2, 0, 1, 3, 1], [4, 12], [2, 4, 32, 0, 4, 4, 1, 0, 32, 0xffff, 0, 32, 0xffff, 65536 - 31, 1, 0, 0])],
    ['glyf', be([2, 1, 0, 0, 0, 0, 2, 0], [1, 0x37, 0x37, 0x37, 0, 0, 0, 0, 0, 0, 0, 0, 0], [2, 1, 0, 65536 - 200, 500, 800, 1, 0], [1, 0x11, 0x01], [2, 500, 65536 - 200, 1000])],
    ['head', be([4, 0x10000, 0x10000, 0, 0x5f0f3cf5], [2, 3, 1000], [4, 0, 0, 0, 0], [2, 0, 65536 - 200, 500, 800, 0, 8, 2, 0, 0])],
    ['hhea', be([4, 0x10000], [2, 800, 65536 - 200, 0, 500, 0, 0, 500, 1, 0, 0, 0, 0, 0, 0, 0, 2])],
    ['hmtx', be([2, 500, 0, 500, 0])],
    ['loca', be([2, 0, 13, 24])],
    ['maxp', be([4, 0x10000], [2, 2, 3, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['name', [...be([2, 0, NAMES.length, 6 + 12 * NAMES.length]), ...recs, ...NAMES.flatMap(([, s]) => utf(s))]],
    ['post', be([4, 0x30000, 0], [2, 65536 - 100, 50], [4, 1, 0, 0, 0, 0])],
  ]
  const sum = (b: number[]) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + (b[i] * 2 ** 24 + ((b[i + 1] ?? 0) << 16 | (b[i + 2] ?? 0) << 8 | (b[i + 3] ?? 0)))) % 2 ** 32; return s }
  const dir = be([4, 0x10000], [2, tables.length, 128, 3, tables.length * 16 - 128]), body: number[] = []
  for (const [tag, b] of tables) {
    dir.push(...[...tag].map(c => c.charCodeAt(0)), ...be([4, sum(b), 12 + tables.length * 16 + body.length, b.length]))
    body.push(...b); while (body.length % 4) body.push(0)
  }
  const out = [...dir, ...body], adj = (0xb1b0afba - sum(out) + 2 ** 32) % 2 ** 32, head = 12 + tables.length * 16 + tables.slice(0, 3).reduce((n, [, b]) => n + (b.length + 3 >> 2) * 4, 0)
  be([4, adj]).forEach((v, i) => { out[head + 8 + i] = v })
  return Uint8Array.from(out)
}
/** Zeichencode = Unicode. Zeichen jenseits von U+FFFF bekommen der Reihe nach einen der Codes D800–DFFF, die als einzelnes Zeichen nicht vorkommen. */
function cmapText(slots: Map<number, string>): string {
  const rows = Array.from({ length: 256 }, (_, i) => i).filter(i => i < 0xd8 || i > 0xdf).map(i => { const h = hex4(i << 8).slice(0, 2); return `<${h}00> <${h}ff> <${h}00>` })
  const chars = [...slots].map(([code, ch]) => `<${hex4(code)}> <${toHex([...Array(ch.length).keys()].flatMap(i => [ch.charCodeAt(i) >> 8, ch.charCodeAt(i) & 255]))}>`)
  const blocks = (kind: string, l: string[]) => { let s = ''; for (let i = 0; i < l.length; i += 100) { const p = l.slice(i, i + 100); s += `${p.length} beginbf${kind}\n${p.join('\n')}\nendbf${kind}\n` } return s }
  return `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${blocks('range', rows)}${blocks('char', chars)}endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`
}
const isOurs = (o: PDFObject | undefined): o is PDFDict => o instanceof PDFDict && getName(o, 'Subtype') === 'Type0' && getName(o, 'BaseFont') === FONT

/** Die eine Schrift des Dokuments; dirty: ToUnicode fehlen Einträge und wird mit flush() neu geschrieben */
interface LayerFont { ref: PDFRef; slots: Map<number, string>; codes: Map<string, number>; dirty: boolean }
const fonts = new WeakMap<PDFDocument, LayerFont>()
function layerFont(doc: PDFDocument): LayerFont {
  const ctx = doc.context, have = fonts.get(doc)
  // collect() kann die Schrift inzwischen entfernt haben
  if (have && isOurs(ctx.lookup(have.ref))) return have
  let f: LayerFont | undefined
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!isOurs(o)) continue
    // Schwärzen kürzt ToUnicode auf die noch benutzten Zeichen: dann wieder vollständig schreiben
    const map = toUnicode(get(o, 'ToUnicode')), slots = new Map([...map ?? []].filter(([c]) => c >= 0xd800 && c <= 0xdfff))
    f = { ref, slots, codes: new Map([...slots].map(([c, t]) => [t, c])), dirty: (map?.size ?? 0) < 60000 }
    break
  }
  if (!f) {
    const file = blankFont(), gids = new Uint8Array(131072)
    for (let i = 1; i < gids.length; i += 2) gids[i] = 1
    const fd = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: FONT, Flags: 5, FontBBox: [0, -200, 500, 800], ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80, FontFile2: ctx.register(ctx.flateStream(file, { Length1: file.length })) }))
    const cid = ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: FONT, FontDescriptor: fd, DW: ADV * 1000, CIDToGIDMap: ctx.register(ctx.flateStream(gids)), CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 } })
    f = { ref: ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: FONT, Encoding: 'Identity-H', DescendantFonts: [ctx.register(cid)] })), slots: new Map(), codes: new Map(), dirty: true }
  }
  fonts.set(doc, f)
  return f
}
/** Schreibt neue Einträge in die Zuordnung Zeichencode → Unicode */
function flush(doc: PDFDocument, f: LayerFont) {
  if (!f.dirty) return
  const ctx = doc.context, d = ctx.lookup(f.ref) as PDFDict, s = ctx.flateStream(cmapText(f.slots)), old = d.get(N('ToUnicode'))
  if (old instanceof PDFRef) ctx.assign(old, s); else d.set(N('ToUnicode'), ctx.register(s))
  f.dirty = false
}
/** Zeichencodes eines Texts; je Zeichen ein Code, damit die Breite stimmt */
function encode(f: LayerFont, text: string, rep: LayerReport): number[] {
  return [...text].map(ch => {
    const cp = ch.codePointAt(0)!
    if (cp <= 0xffff) { if (cp < 0xd800 || cp > 0xdfff) return cp; rep.replaced++; return 0xfffd }
    let c = f.codes.get(ch)
    if (c === undefined) {
      c = 0xd800
      while (c <= 0xdfff && f.slots.has(c)) c++
      if (c > 0xdfff) { rep.replaced++; return 0xfffd }
      f.slots.set(c, ch); f.codes.set(ch, c); f.dirty = true
    }
    return c
  })
}
/** Ligaturen in Buchstaben auflösen (sonst findet die Suche nach „fi“ sie nicht), Steuerzeichen entfernen */
const tidy = (t: string) => t.normalize('NFC').replace(/[\ufb00-\ufb06]/g, c => c.normalize('NFKC')).replace(/[\s\xa0]+/g, ' ').replace(/[\0-\x1f\x7f-\x9f]/g, '').trim()

// ---------------------------------------------------------------- Zeilen
/** Wort in Zeilenrichtung: u entlang, v quer zur Zeile (nach oben) */
interface Placed { text: string; u0: number; u1: number; v0: number; v1: number; /** Höhe über und unter der Grundlinie, 1 = Schriftgröße; 0/0 = sagt nichts aus */ up: number; down: number }
const TALL = /[\p{Lu}\p{Nd}bdfhklitßþ€$%&?!()[\]{}/\\|]/u, DEEP = /[gjpqyçþQ,;()[\]{}/\\|$]/
/** Welche Höhe ein Wort um die Grundlinie einnimmt, aus seinen Buchstaben geschätzt */
function reach(text: string): [number, number] {
  if (!/[\p{L}\p{N}]/u.test(text)) return [0, 0]
  if (/[\u2e80-\u9fff\uac00-\ud7af]|[\ud840-\ud87f]/.test(text)) return [0.82, 0.1]
  const flat = text.normalize('NFD')
  return [TALL.test(flat) || /\p{M}/u.test(flat) ? 0.72 : 0.5, DEEP.test(text) ? 0.2 : 0]
}
const median = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2 }
/** Schriftgröße, Neigung (Steigung) und Grundlinie einer Zeile: v = base + slope · u */
function fitLine(words: Placed[], given: number): { size: number; slope: number; base: number } {
  const top = Math.max(...words.map(w => w.v1 - w.v0)), good = words.filter(w => w.up)
  if (!good.length) { // nur Striche oder Satzzeichen
    const w = words[0], size = Math.max(top, Math.min(12, ...words.map(x => 2 * (x.u1 - x.u0) / x.text.length)), 0.5)
    return { size, slope: given, base: (w.v0 + w.v1) / 2 - 0.3 * size - given * (w.u0 + w.u1) / 2 }
  }
  // Das Rechteck eines schräg stehenden Worts ist um Breite · Neigung höher als seine Schrift
  const at = (slope: number) => {
    const pts = good.map(w => { const lean = Math.min(0.8 * (w.v1 - w.v0), Math.abs(slope) * (w.u1 - w.u0)), h = w.v1 - w.v0 - lean, size = h / (w.up + w.down); return { u: (w.u0 + w.u1) / 2, v: w.v0 + lean / 2 + size * w.down, size } })
    const base = median(pts.map(p => p.v - slope * p.u))
    return { pts, base, size: median(pts.map(p => p.size)), off: median(pts.map(p => Math.abs(p.v - slope * p.u - base))) }
  }
  let slope = given, fit = at(slope)
  const span = Math.max(...good.map(w => w.u1)) - Math.min(...good.map(w => w.u0))
  if (!given && good.length > 2 && good.length < 200 && span > 6 * fit.size) {
    let s = 0
    for (let round = 0; round < 3; round++) {
      const p = at(s).pts, l: number[] = []
      for (let i = 0; i < p.length; i++) for (let j = 0; j < i; j++) if (Math.abs(p[i].u - p[j].u) > span / 4) l.push((p[i].v - p[j].v) / (p[i].u - p[j].u))
      if (!l.length) break
      s = median(l)
    }
    // Nur übernehmen, wenn die Wörter damit deutlich besser auf einer Linie liegen; sonst ist es Streuung der Messung
    const t = at(s)
    if (Math.abs(s) < 0.25 && Math.abs(s) * span > 0.15 * t.size && t.off < 0.6 * fit.off) { slope = s; fit = t }
  }
  return { size: Math.max(0.5, Math.min(fit.size, 2.2 * top)), slope, base: fit.base }
}
const rotation = (p: PDFPage) => { try { return ((Math.round(p.getRotation().angle / 90) * 90 % 360) + 360) % 360 } catch { return 0 } }

/** Schreibt die Wörter als unsichtbaren Text auf die Seite. Eine Textebene aus einem früheren Durchgang wird ersetzt. Wirft ContentError, wenn die Ressourcen der Seite nicht lesbar sind. */
export function addTextLayer(doc: PDFDocument, page: PDFPage, words: LayerWord[]): LayerReport {
  const rep: LayerReport = { words: 0, lines: 0, skipped: 0, replaced: 0 }, res = pageRes(page), turn = rotation(page)
  removeTextLayer(doc, page)
  const lines = new Map<string, { angle: number; list: Placed[] }>()
  for (const w of words) {
    const text = tidy(w.t), angle = w.angle ?? turn
    if (!text || ![w.x, w.y, w.w, w.h, angle].every(n => Number.isFinite(n) && Math.abs(n) < 1e6)) { rep.skipped++; continue }
    const k = Math.round(angle / 90), c = [1, 0, -1, 0][(k % 4 + 4) % 4], s = [0, 1, 0, -1][(k % 4 + 4) % 4]
    const b = boxOf([w.x * c + w.y * s, w.y * c - w.x * s, (w.x + w.w) * c + (w.y + w.h) * s, (w.y + w.h) * c - (w.x + w.w) * s])
    const [up, down] = reach(text), key = `${w.line}:${angle}`, line = lines.get(key) ?? { angle, list: [] }
    line.list.push({ text, u0: b.x0, u1: Math.max(b.x1, b.x0 + 0.2), v0: b.y0, v1: Math.max(b.y1, b.y0 + 0.2), up, down })
    lines.set(key, line)
  }
  if (!lines.size) return rep
  const f = layerFont(doc), out: string[] = []
  for (const { angle, list } of lines.values()) {
    list.sort((a, b) => a.u0 - b.u0)
    const k = Math.round(angle / 90), { size, slope, base } = fitLine(list, Math.tan((angle - k * 90) * Math.PI / 180))
    // Bei geringer Neigung stehen die Wörter gerade und stufenweise versetzt: pdf.js bräche eine gedrehte Zeile mit wechselnder Zeichenbreite (Tz) nach jedem Wort um
    const step = Math.max(...list.map(w => w.u1 - w.u0)) * Math.abs(slope) <= 0.6 * size, lean = step ? 0 : Math.atan(slope), cos = Math.cos(lean), dir = lean + k * Math.PI / 2, dx = Math.cos(dir), dy = Math.sin(dir), q = k * Math.PI / 2
    // Anfang und Länge entlang der Grundlinie; die Ecken der Schrift ragen bei Neigung um size · sin über deren Enden hinaus
    const over = 0.7 * size * Math.abs(Math.sin(lean)), spans = list.map(w => {
      const o = Math.min(over, 0.4 * (w.u1 - w.u0)), a = w.u0 + (slope > 0 ? o : 0)
      return { a: a / cos, up: step ? slope * (w.u0 + w.u1) / 2 : 0, len: (w.u1 - w.u0 - o) / cos, codes: encode(f, w.text, rep) }
    })
    const u = spans[0].a * cos, v = base + (step ? spans[0].up : slope * u), tz = (len: number, n: number) => num(Math.max(0.1, 100 * len / (n * ADV * size)))
    let s = `BT /${TAG} ${num(size)} Tf ${num(dx, 7)} ${num(dy, 7)} ${num(-dy, 7)} ${num(dx, 7)} ${num(u * Math.cos(q) - v * Math.sin(q))} ${num(u * Math.sin(q) + v * Math.cos(q))} Tm`
    spans.forEach((w, i) => {
      const next = spans[i + 1]
      if (i) s += ` ${num(w.a - spans[i - 1].a)} ${num(w.up - spans[i - 1].up)} Td`
      s += ` ${tz(w.len, w.codes.length)} Tz <${w.codes.map(hex4).join('')}> Tj`
      // Ein echtes Leerzeichen füllt die Lücke zum nächsten Wort; sehr breite Lücken (Tabellen) nicht ganz, sonst reicht die Markierung quer durch leere Flächen
      if (next) s += ` ${tz(Math.max(0.05 * size, Math.min(3 * size, next.a - w.a - w.len)), 1)} Tz <0020> Tj`
    })
    out.push(s + ' ET')
    rep.words += list.length; rep.lines++
  }
  flush(doc, f)
  // Eigene Ressourcen der Seite: Das Verzeichnis kann mehreren Seiten gehören
  const ctx = doc.context, copy = (d: PDFDict | undefined) => { const c = PDFDict.withContext(ctx); for (const [k, v] of d?.entries() ?? []) c.set(k, v); return c }
  const own = dictOf(get(page.node, 'Resources')), now = copy(own ?? res), list = copy(getDict(res, 'Font'))
  list.set(N(TAG), f.ref); now.set(N('Font'), list); page.node.set(N('Resources'), now)
  // Der Name in BMC macht die Ebene auch dann noch kenntlich, wenn ein Programm die Ströme der Seite zusammengefasst hat
  const layer = ctx.register(ctx.flateStream(`/${TAG} BMC q 3 Tr\n${out.join('\n')}\nQ EMC\n`, { [TAG]: true }))
  page.node.set(N('Contents'), ctx.obj([layer, ...contentRefs(page)]))
  return rep
}
function contentRefs(page: PDFPage): PDFObject[] {
  const raw = page.node.get(N('Contents')), o = page.doc.context.lookup(raw)
  return o instanceof PDFArray ? o.asArray() : raw && o ? [raw] : []
}
/** Entfernt die von addTextLayer geschriebene Ebene; true, wenn eine da war. Danach collect() aufrufen. Wirft ContentError, wenn sie im unlesbaren Seiteninhalt steckt. */
export function removeTextLayer(doc: PDFDocument, page: PDFPage): boolean {
  const ctx = doc.context, all = contentRefs(page), rest = all.filter(r => { const s = ctx.lookup(r); return !(s instanceof PDFStream && s.dict.has(N(TAG))) })
  let hit = rest.length < all.length
  if (hit) page.node.set(N('Contents'), ctx.obj(rest))
  // Nur Seiten mit unserer Schrift können die Ebene in einem zusammengefassten Strom haben
  const names = (getDict(pageRes(page), 'Font')?.entries() ?? []).filter(([, v]) => isOurs(ctx.lookup(v))).map(([k]) => k)
  if (!names.length) return hit
  const bytes = hit ? new Uint8Array(0) : pageBytes(page), cut: [number, number][] = []
  let depth = 0, from = -1, kept = false
  for (const o of parseContent(bytes)) {
    if (o.op === 'BMC' || o.op === 'BDC') { if (from >= 0) depth++; else if (o.args[0] === N(TAG)) { from = o.start; depth = 1 } }
    else if (o.op === 'EMC' && from >= 0 && --depth === 0) { cut.push([from, o.end]); from = -1 }
    else if (o.op === 'Tf' && from < 0 && names.includes(o.args[0] as PDFName)) kept = true
  }
  if (cut.length) {
    const parts: number[][] = [], left = new Uint8Array(bytes.length)
    let at = 0, n = 0
    for (const [a, b] of [...cut, [bytes.length, bytes.length]]) { parts.push([at, a]); at = b }
    for (const [a, b] of parts) { left.set(bytes.subarray(a, b), n); n += b - a }
    page.node.set(N('Contents'), ctx.register(ctx.flateStream(left.slice(0, n))))
    hit = true
  }
  const list = dictOf(get(page.node, 'Resources')) && getDict(getDict(page.node, 'Resources'), 'Font')
  if (!kept && list) {
    const c = PDFDict.withContext(ctx), r = PDFDict.withContext(ctx)
    for (const [k, v] of list.entries()) if (!names.includes(k)) c.set(k, v)
    for (const [k, v] of getDict(page.node, 'Resources')!.entries()) r.set(k, v)
    r.set(N('Font'), c); page.node.set(N('Resources'), r)
  }
  return hit
}

// ---------------------------------------------------------------- Vorhandener Text
const LETTERS = /[\p{L}\p{N}]/u
/** Text, dessen Lage sich nicht berechnen lässt (glyphsOf lässt ihn aus), und der Anteil der Seite, den Bilder bedecken (Scans liegen oft in Streifen vor) */
function survey(page: PDFPage): { unsure: boolean; image: number } {
  const view = visibleBox(page), area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0), total = area(view), active = new Set<PDFDict>(), out = { unsure: false, image: 0 }
  let ops = 0, forms = 0
  const run = (bytes: Uint8Array, res: PDFDict | undefined, gs: GS, depth: number) => {
    const m = new Machine(gs, res)
    for (const o of parseContent(bytes)) {
      if (++ops > 2_000_000) return
      m.step(o)
      if (SHOW.has(o.op) && !m.show(o)) {
        const last = o.args[o.args.length - 1]
        if ((last instanceof PDFArray ? last.asArray() : [last]).some(x => isText(x) && x.asBytes().length)) out.unsure = true
      }
      const x = o.op === 'Do' ? m.lookup('XObject', o.args[0]) : undefined
      if (o.inline || (x instanceof PDFStream && getName(x.dict, 'Subtype') === 'Image')) out.image += area(meet(view, boxOf(quad(m.gs.ctm, 0, 0, 1, 1)))) / total
      else if (x instanceof PDFStream && getName(x.dict, 'Subtype') === 'Form' && depth < MAX_DEPTH && !active.has(x.dict) && ++forms < MAX_FORMS) {
        active.add(x.dict)
        run(streamBytes(x), getDict(x.dict, 'Resources') ?? res, { ...m.gs, ctm: mul(asMat(get(x.dict, 'Matrix')), m.gs.ctm) }, depth + 1)
        active.delete(x.dict)
      }
    }
  }
  run(pageBytes(page), pageRes(page), newGS(), 0)
  return out
}
const LITTLE = 200
/** 'text': echter Text (auch eine vorhandene Textebene); 'little': höchstens 200 Zeichen neben einem fast seitenfüllenden Bild, etwa ein Stempel oder eine Kopfzeile auf einem Scan; 'none': kein Text.
 *  Wirft ContentError, wenn der Inhalt nicht lesbar ist. */
export function textState(_doc: PDFDocument, page: PDFPage): 'text' | 'little' | 'none' {
  const n = glyphsOf(pageBytes(page), pageRes(page)).reduce((s, g) => s + (LETTERS.test(g.uni) ? 1 : 0), 0)
  if (n > LITTLE || contentRefs(page).some(r => dictOf(page.doc.context.lookup(r))?.has(N(TAG)))) return 'text'
  const s = survey(page)
  if (s.unsure) return 'text'
  return !n ? 'none' : s.image > 0.6 ? 'little' : 'text'
}
/** Hat die Seite schon Text, auch wenig? Wirft ContentError, wenn der Inhalt nicht lesbar ist. */
export const hasText = (doc: PDFDocument, page: PDFPage): boolean => textState(doc, page) !== 'none'

export interface RunOptions { signal?: AbortSignal; onPage?: (done: number, total: number) => void }
/** Gibt der Oberfläche zwischen den Seiten Zeit und beachtet den Abbruch */
function pacer(o: RunOptions) {
  let last = Date.now()
  return async () => { o.signal?.throwIfAborted(); if (Date.now() - last > 40) { await new Promise(r => setTimeout(r)); last = Date.now(); o.signal?.throwIfAborted() } }
}
/** Seiten (ab 0) nach vorhandenem Text. pages: ohne Text; little: Scan mit wenig Text; unreadable: Inhalt nicht lesbar, ungeprüft */
export async function pagesWithoutText(bytes: Uint8Array, o: RunOptions = {}): Promise<{ pages: number[]; little: number[]; unreadable: number[]; total: number }> {
  const list = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), all = list.getPages(), out = { pages: [] as number[], little: [] as number[], unreadable: [] as number[], total: all.length }, pace = pacer(o)
  for (let i = 0; i < all.length; i++) {
    await pace()
    try { const s = textState(list, all[i]); if (s === 'none') out.pages.push(i); else if (s === 'little') out.little.push(i) } catch { out.unreadable.push(i) }
    o.onPage?.(i + 1, all.length)
  }
  return out
}

// ---------------------------------------------------------------- Ergebnis der Texterkennung einsetzen
export interface PlaceOptions { /** Uhrzeigersinn-Drehung des Bilds gegenüber der Seite ohne /Rotate, in Vielfachen von 90; ohne Angabe die Drehung der Seite (Bild wie angezeigt) */ turned?: number; /** Wörter mit geringerer Sicherheit (0-100) weglassen */ minConf?: number }
/** Rechnet die Wörter eines Bilds, das genau den sichtbaren Bereich (CropBox) zeigt, in Seitenkoordinaten um. low: weggelassene Wörter */
export function wordsOnPage(page: PDFPage, ocr: OcrPage, o: PlaceOptions = {}): { words: LayerWord[]; low: number } {
  if (!(ocr.width > 0 && ocr.height > 0)) throw new RangeError('size')
  const v = visibleBox(page), vw = v.x1 - v.x0, vh = v.y1 - v.y0, r = ((Math.round((o.turned ?? rotation(page)) / 90) * 90 % 360) + 360) % 360, lines = new Map<string, number>()
  // Anteil im Bild (von links, von oben) → Punkt auf der Seite
  const at = (a: number, b: number): [number, number] => r === 90 ? [v.x0 + b * vw, v.y0 + a * vh] : r === 180 ? [v.x1 - a * vw, v.y0 + b * vh] : r === 270 ? [v.x1 - b * vw, v.y1 - a * vh] : [v.x0 + a * vw, v.y1 - b * vh]
  let low = 0
  const words: LayerWord[] = []
  for (const w of ocr.words) {
    if (o.minConf && w.c < o.minConf) { low++; continue }
    const key = `${w.b}:${w.p}:${w.l}`, line = lines.get(key) ?? lines.size
    lines.set(key, line)
    const b = boxOf([...at(w.x / ocr.width, w.y / ocr.height), ...at((w.x + w.w) / ocr.width, (w.y + w.h) / ocr.height)])
    words.push({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, angle: r, t: w.t, line })
  }
  return { words, low }
}
export interface OcrReport extends LayerReport { pages: number; low: number; /** Seiten (ab 0), die unverändert blieben, weil ihr Aufbau nicht lesbar ist */ failed: number[] }
/** Setzt die Ergebnisse als Textebene ein und schreibt die Datei neu; Seitenzahl und Reihenfolge bleiben. Vorhandener Text wird nicht geprüft (pagesWithoutText). */
export async function applyOcr(bytes: Uint8Array, results: ({ page: number; ocr: OcrPage } & PlaceOptions)[], o: RunOptions = {}): Promise<{ bytes: Uint8Array; report: OcrReport }> {
  const doc = fixPages(await PDFDocument.load(bytes, { updateMetadata: false })), pages = doc.getPages(), pace = pacer(o), report: OcrReport = { pages: 0, words: 0, lines: 0, skipped: 0, replaced: 0, low: 0, failed: [] }
  for (const [i, r] of results.entries()) {
    await pace()
    if (!pages[r.page]) throw new RangeError('page')
    const { words, low } = wordsOnPage(pages[r.page], r.ocr, r)
    report.low += low
    try {
      const l = addTextLayer(doc, pages[r.page], words)
      for (const k of ['words', 'lines', 'skipped', 'replaced'] as const) report[k] += l[k]
      if (l.words) report.pages++
    } catch (e) { if (!(e instanceof ContentError)) throw e; report.failed.push(r.page) }
    o.onPage?.(i + 1, results.length)
  }
  await doc.flush()
  collect(doc)
  return { bytes: await doc.save({ updateFieldAppearances: false }), report }
}
// [/feature:pdfconvert]
