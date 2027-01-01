// [feature:pdfprotect]
// PDF-Editor: Bereinigen (Metadaten, Anhänge, Skripte …) und Dokumenteigenschaften. pdf-lib, ohne Browser.
import {
  concatTransformationMatrix, decodePDFRawStream, drawObject, PDFArray, PDFBool, type PDFContext, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFInvalidObject, PDFName, PDFNull, PDFNumber,
  type PDFObject, PDFOptionList, type PDFPage, PDFRawStream, PDFRef, PDFStream, PDFString, PDFTextField, popGraphicsState, pushGraphicsState,
} from 'pdf-lib'
import { collect, filterTree, fixPages } from './collect.ts'
import { glyphsOf, streamBytes } from './content.ts'
import { parsePdfDate } from './view.ts'
import { drawField } from './write.ts'

const N = (s: string) => PDFName.of(s)
/** Nachschlagen ohne Typprüfung: kaputte Dateien sollen hier nicht werfen */
const at = (d: PDFDict, key: string): PDFObject | undefined => { const o = d.context.lookup(d.get(N(key))); return o === PDFNull ? undefined : o }
const dictAt = (d: PDFDict | undefined, key: string) => { const o = d && at(d, key); return o instanceof PDFDict ? o : undefined }
const arrAt = (d: PDFDict | undefined, key: string) => { const o = d && at(d, key); return o instanceof PDFArray ? o : undefined }
const nameAt = (d: PDFDict, key: string) => { const o = at(d, key); return o instanceof PDFName ? o.decodeText() : '' }
const numAt = (d: PDFDict, key: string) => { const o = at(d, key); return o instanceof PDFNumber ? o.asNumber() : 0 }
const items = (a: PDFArray | undefined) => a ? a.asArray().map((raw, i) => ({ raw, o: a.lookup(i) })) : []
const keep = (a: PDFArray, ok: (raw: PDFObject, o: PDFObject | undefined) => boolean) => { for (let i = a.size() - 1; i >= 0; i--) if (!ok(a.get(i), a.lookup(i))) a.remove(i) }
const MAX_DEPTH = 1500

// ---------------------------------------------------------------- Felder
/** Seiten des Seitenbaums: Objekt → Verweis, unter dem der Baum sie führt */
function treePages(doc: PDFDocument): Map<PDFDict, PDFRef | null> {
  const out = new Map<PDFDict, PDFRef | null>(), seen = new Set<PDFObject>(), stack: (PDFObject | undefined)[] = [doc.catalog.get(N('Pages'))]
  while (stack.length) {
    const raw = stack.pop(), o = doc.context.lookup(raw)
    if (!(o instanceof PDFDict) || seen.has(o)) continue
    seen.add(o)
    const kids = arrAt(o, 'Kids')
    if (kids) stack.push(...kids.asArray()); else if (nameAt(o, 'Type') !== 'Pages') out.set(o, raw instanceof PDFRef ? raw : null)
  }
  return out
}

/** Nimmt Widgets aus dem Feldbaum; Felder, die dadurch leer werden, entfallen mit ihrem Wert. Alle auf einmal, weil Feldlisten Tausende Einträge haben können */
function detach(doc: PDFDocument, refs: PDFRef[]) {
  const ctx = doc.context, form = dictAt(doc.catalog, 'AcroForm'), gone = new Set<PDFRef>(), left = new Map<PDFArray, Set<PDFObject>>()
  for (const ref of refs) {
    for (let cur = ref, n = 0; n < 64 && !gone.has(cur); n++) {
      const d = ctx.lookup(cur)
      if (!(d instanceof PDFDict)) break
      const up = d.get(N('Parent')), parent = dictAt(d, 'Parent'), kids = arrAt(parent, 'Kids')
      if (kids) { const l = left.get(kids) ?? new Set(kids.asArray()); left.set(kids, l); l.delete(cur) }
      gone.add(cur)
      // Das XFA-Formular enthält Namen und Werte aller Felder noch einmal
      if (d.has(N('T'))) form?.delete(N('XFA'))
      if (!(up instanceof PDFRef) || !parent || (kids && left.get(kids)!.size)) break
      cur = up
    }
  }
  if (!gone.size) return
  for (const list of [arrAt(form, 'Fields'), arrAt(form, 'CO'), ...left.keys()]) if (list) keep(list, raw => !gone.has(raw as PDFRef))
  for (const x of gone) ctx.delete(x)
}
/** Entfernt ein Formularfeld-Widget aus Seite und Feldbaum; ein Feld ohne weitere Widgets entfällt ganz */
export function dropWidget(doc: PDFDocument, ref: PDFRef): void {
  for (const p of treePages(doc).keys()) { const list = arrAt(p, 'Annots'); if (list) keep(list, raw => raw !== ref) }
  detach(doc, [ref])
}

const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s }
const streamsOf = (o: PDFObject | undefined): PDFStream[] => o instanceof PDFStream ? [o] : o instanceof PDFArray ? items(o).map(x => x.o).filter(x => x instanceof PDFStream) : []
function plain(s: PDFStream): Uint8Array | null {
  try {
    if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode()
    return (s as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents()
  } catch { return null }
}

// ---------------------------------------------------------------- Bereinigen
export interface Found { meta: number; attach: number; scripts: number; hidden: number; invisible: number; comments: number; marks: number; fields: number }
export type CleanKey = keyof Found
const load = async (bytes: Uint8Array) => fixPages(await PDFDocument.load(bytes, { updateMetadata: false }))
const save = async (doc: PDFDocument) => { await doc.flush(); collect(doc); return doc.save({ updateFieldAppearances: false }) }

/** Jedes Verzeichnis der Datei einmal, auch verschachtelte; s = der Strom, dem es gehört */
function eachDict(ctx: PDFContext, fn: (d: PDFDict, s?: PDFStream, ref?: PDFRef) => void) {
  const seen = new Set<PDFObject>(), stack: PDFObject[] = []
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (o instanceof PDFStream) { fn(o.dict, o, ref); seen.add(o.dict); stack.push(...o.dict.values()) } else stack.push(o)
    while (stack.length) {
      const x = stack.pop()!
      if (seen.has(x)) continue
      if (x instanceof PDFDict) { seen.add(x); fn(x); stack.push(...x.values()) } else if (x instanceof PDFArray) { seen.add(x); stack.push(...x.asArray()) }
    }
  }
}

/** Entfernt Anmerkungen, auf die test zutrifft (Felder auch aus dem Feldbaum); Popups gehen mit ihrer Anmerkung (macht collect) */
function dropAnnots(doc: PDFDocument, test: (d: PDFDict, page: PDFPage) => boolean): number {
  let n = 0
  for (const page of doc.getPages()) {
    const list = arrAt(page.node, 'Annots'), widgets: PDFRef[] = []
    if (!list) continue
    keep(list, (raw, o) => {
      if (!(o instanceof PDFDict) || !test(o, page)) return true
      if (nameAt(o, 'Subtype') === 'Widget' && raw instanceof PDFRef) widgets.push(raw)
      n++
      return false
    })
    detach(doc, widgets)
  }
  return n
}

/** JPEG ohne Exif/XMP (Aufnahmeort, Gerät), IPTC, Herkunftsangaben, Vorschaubilder, Kommentare und angehängte weitere Bilder; Bilddaten, Farbprofil und Adobe-Kennung bleiben. null = nichts zu tun oder nicht verstanden */
export function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  const parts = [b.subarray(0, 2)]
  let i = 2, cut = false, data = false
  while (i < b.length) {
    const m = b[i + 1]
    if (b[i] === 0xff && m === 0xff) { i++; continue }
    if (b[i] === 0xff && m === 0xd9) { // Dahinter liegen bei manchen Kameras weitere Bilder mit eigenem Exif
      parts.push(b.subarray(i, i + 2))
      cut ||= b.subarray(i + 2).some(x => x !== 0 && x !== 10 && x !== 13)
      i = b.length
      break
    }
    let end = i + 2 + (b[i + 2] << 8 | b[i + 3])
    if (b[i] !== 0xff || i + 4 > b.length || end > b.length || end < i + 4) { if (data) break; return null }
    const id = latin1(b.subarray(i + 4, Math.min(end, i + 9)))
    if (m === 0xda) { data = true; while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && b[end + 1] !== 0xff && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++ }
    if (m === 0xfe || (m > 0xe0 && m <= 0xef && m !== 0xee && !(m === 0xe2 && id.startsWith('ICC'))) || (m === 0xe0 && id === 'JFXX\0')) cut = true
    else if (m === 0xe0 && id === 'JFIF\0' && end - i > 18) { const h = b.slice(i, i + 18); h[2] = 0; h[3] = 16; h[16] = h[17] = 0; parts.push(h); cut = true }
    else parts.push(b.subarray(i, end))
    i = end
  }
  if (!cut) return null
  parts.push(b.subarray(i))
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

function cleanMeta(doc: PDFDocument): number {
  const ctx = doc.context, info = ctx.lookup(ctx.trailerInfo.Info)
  let n = info instanceof PDFDict ? info.keys().length : 0
  delete ctx.trailerInfo.Info
  const jpegs: [PDFRef, PDFRawStream][] = []
  eachDict(ctx, (d, s, ref) => {
    // Namen in Ressourcen sind frei wählbar („/Thumb“ kann ein Bild heißen): daher immer auch die Art des Wertes prüfen
    const drop = (k: string, ok: (o: PDFObject | undefined) => boolean) => { if (d.has(N(k)) && ok(at(d, k))) { d.delete(N(k)); n++ } }
    const type = nameAt(d, 'Type')
    drop('Metadata', o => o instanceof PDFStream && !['Image', 'Form'].includes(nameAt(o.dict, 'Subtype')))
    drop('LastModified', o => o instanceof PDFString || o instanceof PDFHexString)
    if (s || type === 'Page' || type === 'Catalog') drop('PieceInfo', () => true)
    if (type === 'Page') drop('Thumb', () => true)
    if (type === 'Catalog') drop('SpiderInfo', () => true)
    // pdfTeX legt Dateipfad und Info eingebundener PDFs am Formular ab
    if (s) for (const k of d.keys()) if (k.decodeText().startsWith('PTEX.')) { d.delete(k); n++ }
    if (ref && s instanceof PDFRawStream) {
      const f = at(d, 'Filter')
      if ((f instanceof PDFArray ? f.size() ? f.lookup(f.size() - 1) : undefined : f) === N('DCTDecode')) jpegs.push([ref, s])
    }
  })
  for (const [ref, s] of jpegs) {
    const f = at(s.dict, 'Filter'), wrapped = f instanceof PDFArray && f.size() > 1, parms = at(s.dict, 'DecodeParms'), last = parms instanceof PDFArray && parms.size() ? parms.lookup(parms.size() - 1) : undefined
    let jpg: Uint8Array | null = s.contents
    if (wrapped) { // z. B. zusätzlich mit Flate gepackt: äußere Filter lösen
      const d = s.dict.clone(ctx), but = (a: PDFArray) => ctx.obj(a.asArray().slice(0, -1))
      d.set(N('Filter'), but(f))
      if (parms instanceof PDFArray) d.set(N('DecodeParms'), but(parms))
      jpg = plain(PDFRawStream.of(d, s.contents))
    }
    const b = jpg && stripJpeg(jpg)
    if (!b) continue
    if (wrapped) { s.dict.set(N('Filter'), N('DCTDecode')); if (last instanceof PDFDict) s.dict.set(N('DecodeParms'), last); else s.dict.delete(N('DecodeParms')) }
    ctx.assign(ref, PDFRawStream.of(s.dict, b))
    n++
  }
  // Die Kennung verknüpft Versionen derselben Datei miteinander
  const id = PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''))
  ctx.trailerInfo.ID = ctx.obj([id, id])
  return n
}

const MEDIA = new Set(['FileAttachment', 'RichMedia', 'Sound', 'Movie', 'Screen', '3D'])
const isEmbedded = (o: PDFObject | undefined): o is PDFDict => o instanceof PDFDict && at(o, 'EF') instanceof PDFDict
function cleanAttach(doc: PDFDocument): number {
  const cat = doc.catalog, names = dictAt(cat, 'Names'), files = new Set<PDFObject>()
  eachDict(doc.context, d => { if (isEmbedded(d)) files.add(d) })
  // Medien ohne eigene Datei (z. B. Sound) zählen als Anmerkung, Dateianhänge schon über ihre Datei
  let n = files.size
  dropAnnots(doc, d => { if (!MEDIA.has(nameAt(d, 'Subtype'))) return false; if (!isEmbedded(at(d, 'FS'))) n++; return true })
  for (const k of ['EmbeddedFiles', 'Renditions']) names?.delete(N(k))
  if (cat.has(N('Collection'))) { cat.delete(N('Collection')); if (!n) n++ }
  dropActions(doc, new Set(['Sound', 'Movie', 'Rendition', 'GoToE', 'GoTo3DView', 'RichMediaExecute']))
  eachDict(doc.context, d => {
    const af = at(d, 'AF'), list = af instanceof PDFArray ? items(af).map(x => x.o) : [af]
    if (list.some(isEmbedded)) d.delete(N('AF'))
  })
  // Auch über unbekannte Wege erreichbare Dateiangaben verlieren ihren Inhalt
  for (const d of files) for (const k of ['EF', 'RF']) (d as PDFDict).delete(N(k))
  return n
}

/** Entfernt Aktionen der genannten Arten aus allen Verzeichnissen; was in der Next-Kette danach käme, rückt nach */
function dropActions(doc: PDFDocument, bad: Set<string>): number {
  const ctx = doc.context, removed = new Set<PDFDict>(), done = new Map<PDFDict, PDFObject[]>()
  const setNext = (d: PDFDict, l: PDFObject[]) => { if (l.length) d.set(N('Next'), l.length === 1 ? l[0] : ctx.obj(l)); else d.delete(N('Next')) }
  const isBad = (d: PDFDict) => {
    const s = nameAt(d, 'S')
    if (bad.has(s)) return true
    if (s !== 'URI' || !bad.has('JavaScript')) return false
    const u = at(d, 'URI')
    return (u instanceof PDFString || u instanceof PDFHexString) && /^\s*(javascript|vbscript):/i.test(u.decodeText())
  }
  const filter = (raw: PDFObject | undefined, depth: number): PDFObject[] => {
    const o = ctx.lookup(raw)
    if (depth > MAX_DEPTH || !raw) return []
    if (o instanceof PDFArray) return [...new Set(o.asArray().flatMap(x => filter(x, depth + 1)))] // jede Aktion einmal, sonst verdoppelt sich eine verzweigte Kette je Stufe
    if (!(o instanceof PDFDict)) return []
    const hit = done.get(o)
    if (hit) return hit
    done.set(o, []) // Kreise in der Kette enden hier
    const next = filter(o.get(N('Next')), depth + 1)
    let res: PDFObject[]
    if (isBad(o)) { removed.add(o); res = next } else {
      if (o.has(N('Next'))) setNext(o, next)
      res = [raw]
    }
    done.set(o, res)
    return res
  }
  let lost = 0
  eachDict(ctx, d => {
    for (const k of ['A', 'PA', 'OpenAction']) {
      const o = at(d, k)
      if (o instanceof PDFInvalidObject && actionIn(o, bad)) { d.delete(N(k)); lost++; continue }
      if (!(o instanceof PDFDict) || !o.has(N('S'))) continue
      const [first, ...rest] = filter(d.get(N(k)), 0)
      if (!first) { d.delete(N(k)); continue }
      if (rest.length) { // Erste verbliebene Aktion führt die übrigen fort
        const f = ctx.lookup(first) as PDFDict, own = f.get(N('Next')), ownArr = ctx.lookup(own)
        setNext(f, [...(ownArr instanceof PDFArray ? ownArr.asArray() : own ? [own] : []), ...rest])
        done.set(o, [first])
      }
      d.set(N(k), first)
    }
  })
  return removed.size + lost
}
/** Aktion, die pdf-lib nicht lesen konnte: am Wortlaut erkennen */
const rawOf = (o: PDFInvalidObject) => { const b = new Uint8Array(o.sizeInBytes()); o.copyBytesInto(b, 0); return latin1(b).replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))) }
const actionIn = (o: PDFInvalidObject, kinds: Set<string>) => [...rawOf(o).matchAll(/\/S\s*\/(\w+)/g)].some(m => kinds.has(m[1]))

const SCRIPTS = new Set(['JavaScript', 'Launch', 'SubmitForm', 'ImportData', 'Rendition'])
const ACTIONS = new Set([...SCRIPTS, 'GoTo', 'GoToR', 'GoToE', 'GoToDp', 'Thread', 'URI', 'Sound', 'Movie', 'Hide', 'Named', 'ResetForm', 'SetOCGState', 'Trans', 'GoTo3DView', 'RichMediaExecute'])
function cleanScripts(doc: PDFDocument): number {
  const ctx = doc.context, cat = doc.catalog, names = dictAt(cat, 'Names'), tree = dictAt(names, 'JavaScript')
  let n = 0
  if (tree) { filterTree(tree, 'Names', () => { n++; return true }); names!.delete(N('JavaScript')) }
  // Unlesbare Verzeichnisse der Skripte entfallen als Ganzes
  const all = at(cat, 'Names')
  if (names && at(names, 'JavaScript') instanceof PDFInvalidObject) { names.delete(N('JavaScript')); n++ }
  if (all instanceof PDFInvalidObject && /\/JavaScript\b/.test(rawOf(all))) { cat.delete(N('Names')); n++ }
  eachDict(ctx, d => {
    // AA an Katalog, Seite, Feld und Anmerkung: alle Werte sind Aktionen (eine Ressource namens „AA“ ist das nicht). Eine gültige genügt, sonst schützte ein kaputter Eintrag die übrigen
    const aa = dictAt(d, 'AA'), acts = aa?.values().map(v => ctx.lookup(v)) ?? []
    if (aa && (!acts.length || acts.some(a => a instanceof PDFInvalidObject ? actionIn(a, ACTIONS) : a instanceof PDFDict && ACTIONS.has(nameAt(a, 'S'))))) { d.delete(N('AA')); n += acts.length }
    const odd = at(d, 'AA')
    if (odd instanceof PDFInvalidObject && !/\bstream\b|\/(Subtype|PatternType|ShadingType|FunctionType)\b/.test(rawOf(odd))) { d.delete(N('AA')); n++ }
    if (d.has(N('OnInstantiate')) && at(d, 'OnInstantiate') instanceof PDFStream) { d.delete(N('OnInstantiate')); n++ }
  })
  n += dropActions(doc, SCRIPTS)
  // XFA-Formulare tragen eigene Skripte. Gibt es daneben normale Felder, genügen diese; reine XFA-Formulare hätten ohne sie keinen Inhalt mehr und werden weiter gemeldet
  const form = dictAt(cat, 'AcroForm'), xfa = form && at(form, 'XFA')
  if (form && streamsOf(xfa).some(s => { const b = plain(s); return !b || /<(\w+:)?script[\s>]/.test(latin1(b)) })) { n++; if (arrAt(form, 'Fields')?.size()) form.delete(N('XFA')) }
  return n
}

/** Sichtbarkeit nach der Vorgabe-Konfiguration der Ebenen; liefert für einen OC-Eintrag, ob er ausgeblendet ist */
function layerTest(doc: PDFDocument): (oc: PDFObject | undefined) => boolean {
  const oc = dictAt(doc.catalog, 'OCProperties'), conf = dictAt(oc, 'D'), off = new Set<PDFObject>()
  if (!oc) return () => false
  if (conf && nameAt(conf, 'BaseState') === 'OFF') for (const { o } of items(arrAt(oc, 'OCGs'))) if (o) off.add(o)
  for (const { o } of items(arrAt(conf, 'ON'))) if (o) off.delete(o)
  for (const { o } of items(arrAt(conf, 'OFF'))) if (o) off.add(o)
  const known = new Map<PDFArray, boolean>()
  const expr = (o: PDFObject | undefined, depth: number): boolean => { // sichtbar?
    if (!(o instanceof PDFArray)) return !(o && off.has(o))
    if (depth > 50) return true
    // Jeden Teilausdruck einmal auswerten: gemeinsam benutzte verdoppelten den Aufwand sonst je Stufe
    let hit = known.get(o)
    if (hit === undefined) { known.set(o, true); known.set(o, hit = calc(o, depth)) }
    return hit
  }
  const calc = (o: PDFArray, depth: number) => {
    const op = o.lookup(0), rest = items(o).slice(1).map(x => x.o)
    return op === N('Not') ? !expr(rest[0], depth + 1) : op === N('Or') ? rest.some(x => expr(x, depth + 1)) : rest.every(x => expr(x, depth + 1))
  }
  return raw => {
    const o = doc.context.lookup(raw)
    if (!(o instanceof PDFDict)) return false
    if (nameAt(o, 'Type') !== 'OCMD') return off.has(o)
    const ve = arrAt(o, 'VE')
    if (ve) return !expr(ve, 0)
    const g = at(o, 'OCGs'), list = (g instanceof PDFArray ? items(g).map(x => x.o) : [g]).filter(x => x instanceof PDFDict), p = nameAt(o, 'P')
    if (!list.length) return false
    return p === 'AllOn' ? list.some(x => off.has(x)) : p === 'AnyOff' ? !list.some(x => off.has(x)) : p === 'AllOff' ? !list.every(x => off.has(x)) : list.every(x => off.has(x))
  }
}
const HIDDEN = 2 | 32 // Hidden, NoView
const rectOf = (d: PDFDict) => { const r = items(arrAt(d, 'Rect')).map(x => x.o instanceof PDFNumber ? x.o.asNumber() : NaN); return r.length < 4 || r.some(Number.isNaN) ? null : [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])] }
type Strip = (doc: PDFDocument, o: { outside?: boolean; layers?: boolean; invisible?: boolean; pages?: number[] }) => { removed: number; skipped: number[] }
/** Erst bei Bedarf laden: Der Zerleger für Seiteninhalte ist groß, und redact.ts benutzt seinerseits collect */
const stripper = async (): Promise<Strip> => (await import('./redact.ts')).stripHidden

/** Führt der Teilbaum auf eine ausgeblendete Ebene? */
function usesLayer(top: PDFObject | undefined, off: (oc: PDFObject | undefined) => boolean): boolean {
  const seen = new Set<PDFObject>(), stack = [top]
  while (stack.length) {
    const o = stack.pop(), d = o instanceof PDFStream ? o.dict : o
    if (!d || seen.has(d)) continue
    if (d instanceof PDFInvalidObject) return true // nicht lesbar: im Zweifel ja
    seen.add(d)
    if (d instanceof PDFArray) stack.push(...items(d).map(x => x.o))
    else if (d instanceof PDFDict) { if (off(d)) return true; for (const [k, v] of d.entries()) if (k !== N('Parent') && k !== N('P')) stack.push(d.context.lookup(v)) }
  }
  return false
}
/** Seiten mit Anmerkungen, die pdf-lib nicht lesen konnte */
const unreadable = (doc: PDFDocument, which = /./) => doc.getPages().flatMap((p, i) => {
  const all = at(p.node, 'Annots'), bad = (o: PDFObject | undefined, n = 0): boolean => o instanceof PDFInvalidObject ? which.test(rawOf(o)) : o instanceof PDFDict && n < 64 && nameAt(o, 'Subtype') !== 'Popup' && bad(at(o, 'Parent'), n + 1)
  return (all instanceof PDFArray ? items(all).map(x => x.o) : [all]).some(o => bad(o)) ? [i] : []
})
async function cleanHidden(doc: PDFDocument): Promise<{ n: number; skipped: number[] }> {
  const off = layerTest(doc)
  let n = dropAnnots(doc, (d, page) => {
    if (numAt(d, 'F') & HIDDEN || off(d.get(N('OC')))) return true
    // Popups liegen üblicherweise neben der Seite; ein leeres Rechteck haben unsichtbare Unterschriften
    const r = nameAt(d, 'Subtype') === 'Popup' ? null : rectOf(d), c = page.getCropBox(), m = page.getMediaBox()
    if (!r || r[2] <= r[0] || r[3] <= r[1]) return false
    return r[2] <= Math.max(c.x, m.x) || r[3] <= Math.max(c.y, m.y) || r[0] >= Math.min(c.x + c.width, m.x + m.width) || r[1] >= Math.min(c.y + c.height, m.y + m.height)
  })
  const res = (await stripper())(doc, { outside: true, layers: true })
  n += res.removed
  // stripHidden bearbeitet den Seiteninhalt; verborgene Ebenen im Erscheinungsbild einer Anmerkung blieben stehen
  doc.getPages().forEach((page, i) => { if (!res.skipped.includes(i) && items(arrAt(page.node, 'Annots')).some(x => x.o instanceof PDFDict && usesLayer(at(x.o, 'AP'), off))) res.skipped.push(i) })
  for (const i of unreadable(doc)) if (!res.skipped.includes(i)) res.skipped.push(i)
  // Blieb eine Seite unbearbeitet, muss die Ebenensteuerung bleiben: Ohne sie würde dort das Verborgene sichtbar
  if (!res.skipped.length) {
    for (const { o } of items(arrAt(dictAt(doc.catalog, 'OCProperties'), 'OCGs'))) if (o instanceof PDFDict && off(o)) o.set(N('Name'), PDFString.of(''))
    doc.catalog.delete(N('OCProperties'))
  }
  return { n, skipped: res.skipped }
}

/** Keine Kommentare: Felder, Links, Anhänge sowie Druckmarken und Wasserzeichen, die zum Seitenbild gehören */
const NO_COMMENT = new Set(['Widget', 'Link', 'Popup', 'PrinterMark', 'TrapNet', 'Watermark', ...MEDIA])
function cleanComments(doc: PDFDocument): number {
  const n = dropAnnots(doc, d => !NO_COMMENT.has(nameAt(d, 'Subtype')))
  dropAnnots(doc, d => nameAt(d, 'Subtype') === 'Popup')
  return n
}

function cleanMarks(doc: PDFDocument): number {
  const cat = doc.catalog, seen = new Set<PDFDict>(), stack = [dictAt(dictAt(cat, 'Outlines'), 'First')]
  while (stack.length) { const d = stack.pop(); if (d && !seen.has(d)) { seen.add(d); stack.push(dictAt(d, 'Next'), dictAt(d, 'First')) } }
  cat.delete(N('Outlines'))
  if (nameAt(cat, 'PageMode') === 'UseOutlines') cat.delete(N('PageMode'))
  return seen.size
}

/** Alle Felder: aus dem Feldbaum und solche, die nur als Widget auf einer Seite stehen */
function fieldsOf(doc: PDFDocument): Set<PDFDict> {
  const out = new Set<PDFDict>(), seen = new Set<PDFDict>(), stack = items(arrAt(dictAt(doc.catalog, 'AcroForm'), 'Fields')).map(x => x.o)
  while (stack.length) {
    const d = stack.pop()
    if (!(d instanceof PDFDict) || seen.has(d)) continue
    seen.add(d)
    const kids = items(arrAt(d, 'Kids')).map(x => x.o), sub = kids.filter(k => k instanceof PDFDict && k.has(N('T')))
    if (sub.length) stack.push(...sub); else out.add(d)
  }
  for (const page of doc.getPages()) for (const { o } of items(arrAt(page.node, 'Annots'))) if (o instanceof PDFDict && nameAt(o, 'Subtype') === 'Widget') out.add(o.has(N('T')) ? o : dictAt(o, 'Parent') ?? o)
  return out
}
/** Zustand eines Kästchens ohne /AS: der Feldwert, sofern das Widget ihn darstellt */
function stateOf(d: PDFDict, n: PDFDict): string {
  for (let x: PDFDict | undefined = d, i = 0; x && i < 64; x = dictAt(x, 'Parent'), i++) { const v = nameAt(x, 'V'); if (v) return n.has(N(v)) ? v : 'Off' }
  return 'Off'
}
/** Darstellung eines Widgets: der Strom selbst oder der zum Zustand (AS) passende */
function normalOf(d: PDFDict): PDFRef | null {
  const ap = dictAt(d, 'AP'), n = ap && at(ap, 'N'), raw = n instanceof PDFStream ? ap!.get(N('N')) : n instanceof PDFDict ? n.get(N(nameAt(d, 'AS') || stateOf(d, n))) : undefined
  return raw instanceof PDFRef && d.context.lookup(raw) instanceof PDFStream ? raw : null
}
/** Hat das Feld (oder ein übergeordnetes) einen Textwert? */
function hasText(w: PDFDict): boolean {
  for (let d: PDFDict | undefined = w, i = 0; d && i < 64; d = dictAt(d, 'Parent'), i++) { const v = at(d, 'V'); if (v) return (v instanceof PDFArray ? items(v).map(x => x.o) : [v]).some(x => textOf(x) !== '') }
  return false
}
const MONTHS = ['jan', 'feb', 'm[aä]r', 'apr', 'ma[iy]', 'jun', 'jul', 'aug', 'sep', 'o[ck]t', 'nov', 'de[cz]']
/** Zeigt der Text denselben Wert, nur anders geschrieben? Gerundete Beträge, Prozent, Datumsformate und Trennzeichen in Nummern gelten als gleich, andere Beträge nie. */
export function sameShown(v: string, t: string): boolean {
  v = v.trim(); t = t.trim()
  if (!v || !t) return v === t
  const digits = (x: string) => x.replace(/\D/g, '')
  if (!digits(v)) return !digits(t) && v.replace(/\s/g, '').toLowerCase() === t.replace(/\s/g, '').toLowerCase()
  if (/^[-+]?\d*[.,]?\d+$/.test(v) && !/^0\d/.test(v)) {
    const n = Number(v.replace(',', '.')), body = /\d(?:[\d.,'’\s]*\d)?/.exec(t)?.[0].replace(/['’\s]/g, '') ?? ''
    const minus = /[-−–]\s*\D{0,4}\d|\d\D{0,4}[-−–]\s*$|\(.*\d.*\)/.test(t)
    if (digits(body) === digits(t)) {
      const at = Math.max(body.lastIndexOf('.'), body.lastIndexOf(',')), whole = /^\d{1,3}([.,]\d{3})+$/.test(body) && new Set(body.match(/[.,]/g)).size === 1
      // „1.234“ kann beides sein: Tausenderpunkt oder drei Nachkommastellen
      for (const cut of whole ? [at, -1] : [at]) {
        const dec = cut < 0 ? 0 : body.length - cut - 1, shown = Number((cut < 0 ? digits(body) : digits(body.slice(0, cut)) + '.' + body.slice(cut + 1))) * (minus ? -1 : 1)
        const want = /%/.test(t) ? n * 100 : n
        if (Math.abs(shown - want) <= 0.5 * 10 ** -dec + 1e-9 * Math.max(1, Math.abs(want)) || (Math.abs(shown) === 0 && Math.abs(want) <= 0.5 * 10 ** -dec)) return true
      }
      if (/[.,]/.test(t) || minus) return false
    } else if (/[.,]/.test(t)) return false
    return n >= 0 && digits(v) === digits(t) // Nummer mit Leerzeichen oder Strichen
  }
  if (digits(v) === digits(t) && /^\s*[-−]/.test(v) === /^\s*[-−]/.test(t)) return true
  const parts = (x: string) => (MONTHS.reduce((y, m, i) => y.replace(new RegExp(`(^|[^a-zäöü])${m}[a-zäöü]*`, 'g'), `$1 ${i + 1} `), x.toLowerCase()).match(/\d+/g) ?? []).map(Number).map(x => x >= 1900 && x < 2100 ? x % 100 : x)
  const a = parts(v), b = parts(t).join()
  return a.length === 3 && [a, [...a].reverse(), [a[1], a[2], a[0]], [a[2], a[0], a[1]]].some(x => x.join() === b)
}
function sameValue(v: string, w: PDFDict, dr: PDFObject | undefined): boolean {
  const s = w.context.lookup(normalOf(w) ?? undefined), def = w.context.lookup(dr)
  if (!(s instanceof PDFStream)) return false
  try { return sameShown(v, glyphsOf(streamBytes(s), dictAt(s.dict, 'Resources') ?? (def instanceof PDFDict ? def : undefined)).map(g => g.uni).join('')) } catch { return false }
}
/** Formatiert ein Skript die Anzeige des Felds? */
function formatted(w: PDFDict): boolean {
  for (let d: PDFDict | undefined = w, i = 0; d && i < 64; d = dictAt(d, 'Parent'), i++) if (dictAt(d, 'AA')?.has(N('F'))) return true
  return false
}
/** Übernimmt Felder mit ihrem Aussehen in den Seiteninhalt; liefert Seiten, auf denen Felder stehen bleiben mussten */
function cleanFields(doc: PDFDocument): { n: number; skipped: number[] } {
  const n = fieldsOf(doc).size, cat = doc.catalog, form = dictAt(cat, 'AcroForm'), stay = new Set<PDFObject>(), off = layerTest(doc)
  if (!n && !form) return { n: 0, skipped: [] }
  const dr = form?.get(N('DR')), stale = !!form && at(form, 'NeedAppearances') === PDFBool.True
  // Fehlende oder als veraltet gemeldete Darstellungen zuerst erzeugen, sonst verschwände der Wert mit dem Feld
  if (form) {
    form.delete(N('XFA'))
    // Verweise auf fehlende Felder (beschädigte Dateien) ließen pdf-lib abbrechen
    const seen = new Set<PDFArray>(), lists = [arrAt(form, 'Fields')]
    while (lists.length) {
      const l = lists.pop()
      if (!l || seen.has(l)) continue
      seen.add(l)
      keep(l, (_, o) => o instanceof PDFDict)
      for (const { o } of items(l)) lists.push(arrAt(o as PDFDict, 'Kids'))
    }
    const fm = doc.getForm()
    for (const f of fm.getFields()) {
      try {
        const text = f instanceof PDFTextField || f instanceof PDFDropdown || f instanceof PDFOptionList
        const all = f.acroField.getWidgets(), shown = all.length > 0 && all.every(w => normalOf(w.dict))
        const secret = f instanceof PDFTextField && f.isPassword(), known = secret && !!f.getText()
        // Formatierte Zahlen zeigt die vorhandene Darstellung richtig, der bloße Wert nicht. Sie muss aber denselben Wert zeigen: Andere Programme füllen Felder aus, ohne sie zu erneuern
        const kept = shown && text && (secret || (f instanceof PDFTextField && [f.acroField.dict, ...all.map(w => w.dict)].some(formatted) && all.every(w => sameValue(f.getText() ?? '', w.dict, dr))))
        // Passwörter immer neu: Die vorhandene Darstellung kann sie im Klartext zeigen
        if (known || (!kept && (f.needsAppearancesUpdate() || (stale && text)))) drawField(f, fm.getDefaultFont())
      } catch { for (const w of f.acroField.getWidgets()) stay.add(w.dict) } // Zeichen, die Helvetica nicht hat
    }
  }
  const skipped: number[] = []
  doc.getPages().forEach((page, i) => {
    const list = arrAt(page.node, 'Annots'), widgets: PDFRef[] = []
    if (!list) return
    for (const { raw, o } of items(list)) {
      if (!(o instanceof PDFDict) || nameAt(o, 'Subtype') !== 'Widget') continue
      const hide = !!(numAt(o, 'F') & HIDDEN) || off(o.get(N('OC')))
      if (stay.has(o) && !hide) { if (!skipped.includes(i)) skipped.push(i); continue }
      stay.delete(o)
      const ap = hide ? null : normalOf(o)
      // Felder außerhalb des Feldbaums haben oben keine Darstellung bekommen: Ihr Wert darf nicht still verschwinden
      if (!ap && !hide && hasText(o)) { stay.add(o); if (!skipped.includes(i)) skipped.push(i); continue }
      if (ap) paint(page, o, ap, dr)
      if (raw instanceof PDFRef) widgets.push(raw)
    }
    const now = arrAt(page.node, 'Annots')!
    keep(now, (_, o) => !(o instanceof PDFDict) || nameAt(o, 'Subtype') !== 'Widget' || stay.has(o))
    detach(doc, widgets)
  })
  if (!skipped.length) { for (const k of ['AcroForm', 'NeedsRendering', 'Perms']) cat.delete(N(k)) }
  else { // Nur die Felder behalten, die auf den Seiten stehen bleiben mussten
    const roots = new Set([...stay].map(w => { let d = w as PDFDict; for (let i = 0, up; i < 64 && (up = dictAt(d, 'Parent')); i++) d = up; return d as PDFObject }))
    const list = arrAt(form, 'Fields')
    if (list) keep(list, (_, o) => !!o && roots.has(o))
  }
  return { n, skipped }
}
/** Zeichnet das Erscheinungsbild an die Stelle des Widgets (ISO 32000, 12.5.5: BBox × Matrix auf Rect abbilden) */
function paint(page: PDFPage, d: PDFDict, ap: PDFRef, dr: PDFObject | undefined) {
  const s = d.context.lookup(ap) as PDFStream, r = rectOf(d), num = (k: string) => items(arrAt(s.dict, k)).map(x => x.o instanceof PDFNumber ? x.o.asNumber() : 0)
  const b = num('BBox'), m = num('Matrix').length === 6 ? num('Matrix') : [1, 0, 0, 1, 0, 0]
  if (!r || b.length < 4 || r[2] <= r[0] || r[3] <= r[1]) return
  const xs = [b[0], b[2]].flatMap(x => [b[1], b[3]].map(y => m[0] * x + m[2] * y + m[4])), ys = [b[0], b[2]].flatMap(x => [b[1], b[3]].map(y => m[1] * x + m[3] * y + m[5]))
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0
  if (!(w > 0 && h > 0)) return
  s.dict.set(N('Type'), N('XObject')); s.dict.set(N('Subtype'), N('Form'))
  if (!s.dict.has(N('Resources')) && dr) s.dict.set(N('Resources'), dr)
  const sx = (r[2] - r[0]) / w, sy = (r[3] - r[1]) / h, name = page.node.newXObject('Fld', ap)
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, r[0] - x0 * sx, r[1] - y0 * sy), drawObject(name), popGraphicsState())
}

/** Zählt, was sich entfernen ließe; die Datei bleibt unverändert */
export async function inspect(bytes: Uint8Array): Promise<Found> {
  // Gezählt wird durch probeweises Entfernen aus zwei Kopien, damit Zählen und Bereinigen nie auseinanderlaufen
  const a = await load(bytes), b = await load(bytes), strip = await stripper()
  const scripts = cleanScripts(a), meta = cleanMeta(a), attach = cleanAttach(a), comments = cleanComments(a), marks = cleanMarks(a), fields = fieldsOf(a).size
  const invisible = strip(b, { invisible: true }).removed, hidden = (await cleanHidden(b)).n
  return { meta, attach, scripts, hidden, invisible, comments, marks, fields }
}
/** Entfernt das Gewählte. skipped: Seiten (ab 0), auf denen etwas nicht sicher zu entfernen war und stehen blieb */
export async function cleanPdf(bytes: Uint8Array, what: CleanKey[], /** unsichtbaren Text zusätzlich auf diesen Seiten entfernen */ unseen: number[] = []): Promise<{ bytes: Uint8Array; skipped: number[] }> {
  const doc = await load(bytes), on = new Set(what), skipped = new Set<number>(), skip = (l: number[]) => l.forEach(i => skipped.add(i))
  // Felder zuerst: Ob ein Skript die Anzeige formatiert, ist nach dem Entfernen der Skripte nicht mehr zu sehen
  // Felder vor den verborgenen Inhalten: Was danach außerhalb der Seite gezeichnet ist, fällt dort mit weg
  if (on.has('fields')) skip(cleanFields(doc).skipped)
  if (on.has('scripts')) { cleanScripts(doc); skip(unreadable(doc, /\/(A|AA|PA)\b/)) }
  if (on.has('attach')) cleanAttach(doc)
  if (on.has('comments')) cleanComments(doc)
  if (on.has('marks')) cleanMarks(doc)
  if (on.has('fields') || on.has('comments') || on.has('attach')) skip(unreadable(doc))
  if (on.has('hidden') || on.has('invisible') || unseen.length) await doc.flush()
  if (on.has('hidden')) skip((await cleanHidden(doc)).skipped)
  if (on.has('invisible') || unseen.length) skip((await stripper())(doc, { invisible: true, ...(on.has('invisible') ? {} : { pages: unseen }) }).skipped)
  if (on.has('meta')) cleanMeta(doc)
  return { bytes: await save(doc), skipped: [...skipped].sort((x, y) => x - y) }
}

// ---------------------------------------------------------------- XMP (XML ohne DOM: nur so viel, wie zum sicheren Ersetzen nötig ist)
interface El { name: string; attrs: { name: string; value: string; s: number; e: number }[]; ns: Record<string, string>; s: number; open: number; close: number; e: number; kids: El[] }
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', DC = 'http://purl.org/dc/elements/1.1/', PDFNS = 'http://ns.adobe.com/pdf/1.3/', XMP = 'http://ns.adobe.com/xap/1.0/'
/** Wohlgeformtes XML → Elementbaum mit Fundstellen; null, wenn etwas nicht aufgeht */
function parseXml(t: string): El | null {
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/([^\s<>/]+)\s*>|<([^\s<>/!?]+)((?:\s+[^\s=<>/]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|</g // zuletzt: ein „<“, das zu nichts passt
  const root: El = { name: '', attrs: [], ns: { xml: 'http://www.w3.org/XML/1998/namespace' }, s: 0, open: 0, close: t.length, e: t.length, kids: [] }, stack = [root]
  let last = 0
  for (let m = re.exec(t); m; m = re.exec(t)) {
    if (t.slice(last, m.index).includes('<')) return null
    last = re.lastIndex
    if (m[0] === '<') return null
    const top = stack[stack.length - 1]
    if (m[1]) { if (stack.length < 2 || top.name !== m[1]) return null; top.close = m.index; top.e = last; stack.pop() }
    else if (m[2]) {
      const base = m.index + 1 + m[2].length, ns = { ...top.ns }
      const attrs = [...m[3].matchAll(/\s+([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(a => ({ name: a[1], value: unesc(a[2] ?? a[3]), s: base + a.index, e: base + a.index + a[0].length }))
      for (const a of attrs) if (a.name === 'xmlns') ns[''] = a.value; else if (a.name.startsWith('xmlns:')) ns[a.name.slice(6)] = a.value
      const el: El = { name: m[2], attrs, ns, s: m.index, open: last, close: last, e: last, kids: [] }
      top.kids.push(el)
      if (!m[4]) { if (stack.length > 200) return null; stack.push(el) }
    }
  }
  return stack.length === 1 && !t.slice(last).includes('<') ? root : null
}
function unesc(s: string) {
  return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (all, h, d, n) => {
    if (n) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[n.toLowerCase()]
    const c = h ? parseInt(h, 16) : Number(d)
    return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : all
  })
}
/** Für XML maskieren; Zeichen, die XML 1.0 nicht erlaubt, entfallen */
const esc = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r/g, '&#13;')
const is = (el: El, name: string, uri: string, local: string) => { const i = name.indexOf(':'); return el.ns[i < 0 ? '' : name.slice(0, i)] === uri && name.slice(i + 1) === local }

class Xmp {
  text: string
  descs: El[]
  rdf: El
  constructor(text: string, rdf: El) { this.text = text; this.rdf = rdf; this.descs = rdf.kids.filter(k => is(k, k.name, RDF, 'Description')) }
  static read(doc: PDFDocument): Xmp | null {
    const s = at(doc.catalog, 'Metadata'), b = s instanceof PDFStream ? plain(s) : null
    if (!b) return null
    let text: string
    try {
      const enc = (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0 && b[1] === 0x3c) ? 'utf-16be' : (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0x3c && b[1] === 0) ? 'utf-16le' : 'utf-8'
      text = new TextDecoder(enc, { fatal: true }).decode(b).replace(/\0+\s*$/, '')
    } catch { return null }
    const root = parseXml(text)
    if (!root) return null
    const find = (e: El, depth: number): El | null => { for (const k of e.kids) { if (is(k, k.name, RDF, 'RDF')) return k.close > k.open ? k : null; const h = depth < 4 ? find(k, depth + 1) : null; if (h) return h } return null }
    const rdf = find(root, 0)
    return rdf && new Xmp(text, rdf)
  }
  inner(el: El) { return unesc(this.text.slice(el.open, el.close).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, c: string) => esc(c)).replace(/<[^>]*>/g, '')) }
  /** Werte einer Eigenschaft (Element- oder Attributform); bei Sprachvarianten nur die Vorgabe */
  values(uri: string, local: string): string[] {
    for (const d of this.descs) {
      const a = d.attrs.find(x => x.name.includes(':') && is(d, x.name, uri, local))
      if (a) return [a.value]
      const el = d.kids.find(k => is(k, k.name, uri, local))
      if (!el) continue
      const box = el.kids.find(k => ['Alt', 'Seq', 'Bag'].some(n => is(k, k.name, RDF, n)))
      if (!box) return [this.inner(el)]
      const li = box.kids.filter(k => is(k, k.name, RDF, 'li'))
      if (is(box, box.name, RDF, 'Alt')) { const x = li.find(k => k.attrs.some(q => q.name === 'xml:lang' && q.value === 'x-default')) ?? li[0]; return x ? [this.inner(x)] : [] }
      return li.map(k => this.inner(k))
    }
    return []
  }
  /** Entfernt die genannten Eigenschaften und hängt add als eigene Beschreibung an */
  replace(drop: [string, string][], add: string): string {
    const cuts: [number, number][] = []
    for (const d of this.descs) {
      const hit = (name: string, el: El) => drop.some(([u, l]) => is(el, name, u, l))
      const at0 = d.attrs.filter(a => a.name.includes(':') && hit(a.name, d)), ch = d.kids.filter(k => hit(k.name, k))
      const rest = d.attrs.filter(a => !at0.includes(a) && !/^xmlns(:|$)/.test(a.name) && !is(d, a.name, RDF, 'about') && a.name !== 'about')
      // Leer gewordene Beschreibungen gehen ganz, sonst sammelten sie sich bei jedem Speichern an
      if (at0.length + ch.length && !rest.length && ch.length === d.kids.length) cuts.push([d.s, d.e]); else for (const x of [...at0, ...ch]) cuts.push([x.s, x.e])
    }
    const about = this.descs[0]?.attrs.find(a => is(this.descs[0], a.name, RDF, 'about') || a.name === 'about')?.value ?? '', p = this.rdf.name.includes(':') ? this.rdf.name.split(':')[0] + ':' : ''
    const block = add && `<${p}Description ${p ? p : 'rdf:'}about="${esc(about)}" xmlns:rdf="${RDF}" xmlns:dc="${DC}" xmlns:pdf="${PDFNS}" xmlns:xmp="${XMP}">${add}</${p}Description>`
    let t = this.text.slice(0, this.rdf.close) + block + this.text.slice(this.rdf.close)
    for (const [s, e] of cuts.sort((x, y) => y[0] - x[0])) t = t.slice(0, s) + t.slice(e)
    return t.replace(/^(\ufeff?)<\?xml\s[^>]*\?>\s*/, '$1') // geschrieben wird immer UTF-8
  }
}

// ---------------------------------------------------------------- Eigenschaften
export interface Props { title: string; author: string; subject: string; keywords: string }
export interface Facts { created?: Date; modified?: Date; creator: string; producer: string; version: string; pages: number; width: number; height: number; size: number }
function textOf(o: PDFObject | undefined): string {
  if (!(o instanceof PDFString || o instanceof PDFHexString)) return ''
  const b = o.asBytes()
  return (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? new TextDecoder().decode(b) : o.decodeText()).replace(/\0+$/, '') // PDF 2.0 erlaubt auch UTF-8
}
const infoOf = (doc: PDFDocument) => { const o = doc.context.lookup(doc.context.trailerInfo.Info); return o instanceof PDFDict ? o : undefined }
const xmpProps = (x: Xmp | null): Props => ({
  title: x?.values(DC, 'title')[0] ?? '', author: x?.values(DC, 'creator').join('; ') ?? '', subject: x?.values(DC, 'description')[0] ?? '',
  keywords: x?.values(PDFNS, 'Keywords')[0] || (x?.values(DC, 'subject').join(', ') ?? ''),
})
const INFO: Record<keyof Props, string> = { title: 'Title', author: 'Author', subject: 'Subject', keywords: 'Keywords' }
const KEYS = Object.keys(INFO) as (keyof Props)[]

export async function readProps(bytes: Uint8Array): Promise<{ props: Props; facts: Facts }> {
  const doc = await load(bytes), info = infoOf(doc), xmp = Xmp.read(doc), fromXmp = xmpProps(xmp), pages = doc.getPages()
  const get = (k: string) => info ? textOf(at(info, k)) : ''
  const props = Object.fromEntries(KEYS.map(k => [k, get(INFO[k]) || fromXmp[k]])) as unknown as Props
  const date = (k: string, x: string) => { const t = parsePdfDate(get(k)) ?? Date.parse(xmp?.values(XMP, x)[0] ?? ''); return Number.isNaN(t) ? undefined : new Date(t) }
  const head = /%PDF-(\d\.\d)/.exec(latin1(bytes.subarray(0, 1024)))?.[1] ?? '', own = nameAt(doc.catalog, 'Version')
  let box: { width: number; height: number } | undefined
  try { box = pages[0]?.getCropBox() } catch { box = { width: 612, height: 792 } } // Pflichtangabe fehlt: Letter, wie es Betrachter annehmen
  const turned = pages[0] && Math.round(pages[0].getRotation().angle / 90) % 2 !== 0, unit = pages[0] && numAt(pages[0].node, 'UserUnit') || 1
  const w = (box?.width ?? 0) * unit, h = (box?.height ?? 0) * unit
  return {
    props,
    facts: {
      created: date('CreationDate', 'CreateDate'), modified: date('ModDate', 'ModifyDate'),
      creator: get('Creator') || (xmp?.values(XMP, 'CreatorTool')[0] ?? ''), producer: get('Producer') || (xmp?.values(PDFNS, 'Producer')[0] ?? ''),
      version: own > head ? own : head, pages: pages.length, width: turned ? h : w, height: turned ? w : h, size: bytes.length,
    },
  }
}

const alt = (tag: string, v: string) => `<${tag}><rdf:Alt><rdf:li xml:lang="x-default">${esc(v)}</rdf:li></rdf:Alt></${tag}>`
const listOf = (tag: string, kind: string, v: string[]) => v.length ? `<${tag}><rdf:${kind}>${v.map(x => `<rdf:li>${esc(x)}</rdf:li>`).join('')}</rdf:${kind}></${tag}>` : ''
const parts = (v: string, re: RegExp) => v.split(re).map(x => x.trim()).filter(Boolean)

export async function writeProps(bytes: Uint8Array, p: Props): Promise<Uint8Array> {
  const doc = await load(bytes), ctx = doc.context, now = new Date()
  let info = infoOf(doc)
  if (!info) { info = ctx.obj({}) as PDFDict; ctx.trailerInfo.Info = ctx.register(info) }
  const v = Object.fromEntries(KEYS.map(k => [k, p[k].trim()])) as unknown as Props
  for (const k of KEYS) if (v[k]) info.set(N(INFO[k]), PDFHexString.fromText(v[k])); else info.delete(N(INFO[k]))
  info.set(N('ModDate'), PDFString.fromDate(now))
  if (doc.catalog.has(N('Metadata'))) {
    const xmp = Xmp.read(doc)
    // Unlesbares XMP widerspräche den neuen Angaben, ohne dass es sich berichtigen ließe
    if (!xmp) doc.catalog.delete(N('Metadata'))
    else {
      // Unveränderte Angaben bleiben, wie sie sind: Sprachvarianten und Listen gingen beim Neuschreiben verloren
      const cur = xmpProps(xmp), same = (k: keyof Props) => cur[k].trim() === v[k] || (k === 'author' && xmp.values(DC, 'creator').join(', ') === v.author)
      const drop: [string, string][] = [[XMP, 'ModifyDate'], [XMP, 'MetadataDate']]
      let add = `<xmp:ModifyDate>${now.toISOString()}</xmp:ModifyDate><xmp:MetadataDate>${now.toISOString()}</xmp:MetadataDate>`
      const set = (k: keyof Props, old: [string, string][], xml: string) => { if (same(k)) return; drop.push(...old); if (v[k]) add += xml }
      set('title', [[DC, 'title'], [PDFNS, 'Title'], [XMP, 'Title']], alt('dc:title', v.title))
      set('author', [[DC, 'creator'], [PDFNS, 'Author'], [XMP, 'Author']], listOf('dc:creator', 'Seq', parts(v.author, /;/)))
      set('subject', [[DC, 'description'], [PDFNS, 'Subject'], [XMP, 'Description']], alt('dc:description', v.subject))
      set('keywords', [[PDFNS, 'Keywords'], [DC, 'subject']], `<pdf:Keywords>${esc(v.keywords)}</pdf:Keywords>${listOf('dc:subject', 'Bag', parts(v.keywords, /[,;]/))}`)
      const old = at(doc.catalog, 'Metadata') as PDFStream, d = old.dict.clone()
      for (const k of ['Filter', 'DecodeParms', 'Length', 'DL']) d.delete(N(k))
      doc.catalog.set(N('Metadata'), ctx.register(PDFRawStream.of(d, new TextEncoder().encode(xmp.replace(drop, add)))))
    }
  }
  return save(doc)
}
// [/feature:pdfprotect]
