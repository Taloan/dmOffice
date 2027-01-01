// PDF-Editor: Aufräumen vor dem Schreiben. pdf-lib schreibt jedes Objekt der Datei wieder hinaus, auch gelöschte Seiten samt Text, Bildern, Anmerkungen und Feldwerten.
// Hier verschwindet alles, was zu keiner verbleibenden Seite gehört, auch wenn Lesezeichen, benannte Ziele, Struktur oder Formular noch darauf zeigen. Ohne Browser.
import { decodePDFRawStream, PDFArray, PDFDict, type PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNull, PDFNumber, type PDFObject, type PDFPage, PDFPageLeaf, PDFPageTree, PDFParser, PDFRawStream, PDFRef, PDFStream, PDFString, PDFXRefStreamParser } from 'pdf-lib'

const N = (s: string) => PDFName.of(s)
/** Nachschlagen ohne Typprüfung: kaputte Dateien sollen hier nicht werfen */
const at = (d: PDFDict, key: string): PDFObject | undefined => { const o = d.context.lookup(d.get(N(key))); return o === PDFNull ? undefined : o }
const dictAt = (d: PDFDict | undefined, key: string) => { const o = d && at(d, key); return o instanceof PDFDict ? o : undefined }
const arrAt = (d: PDFDict | undefined, key: string) => { const o = d && at(d, key); return o instanceof PDFArray ? o : undefined }
const nameAt = (d: PDFDict, key: string) => { const o = at(d, key); return o instanceof PDFName ? o.decodeText() : '' }
const numAt = (d: PDFDict, key: string) => { const o = at(d, key); return o instanceof PDFNumber ? o.asNumber() : 0 }
const items = (a: PDFArray | undefined) => a ? a.asArray().map((raw, i) => ({ raw, o: a.lookup(i) })) : []
const keep = (a: PDFArray, ok: (raw: PDFObject, o: PDFObject | undefined) => boolean) => {
  const all = a.asArray(), stay = all.filter((raw, i) => ok(raw, a.lookup(i)))
  if (stay.length === all.length) return
  while (a.size()) a.remove(a.size() - 1)
  for (const x of stay) a.push(x)
}
const MAX_DEPTH = 1500

// pdf-lib verwirft beim Lesen eines Querverweisstroms, was die Datei davor schon genannt hat. Acrobat und InDesign schreiben Dokumentinfo und Kennung oft nur dort; sie gingen beim Speichern verloren.
const parse = PDFXRefStreamParser.prototype.parseIntoContext
PDFXRefStreamParser.prototype.parseIntoContext = function (this: PDFXRefStreamParser) {
  const { context: ctx, dict } = this as unknown as { context: PDFDocument['context']; dict: PDFDict }, before = ctx.trailerInfo, res = parse.call(this)
  // crypt.ts führt den Dateianhang selbst. Ein Strom mit /Prev ist ein späterer Stand: Nennt er keine Dokumentinfo, hat sie jemand entfernt
  if (!Object.getOwnPropertyDescriptor(ctx, 'trailerInfo')?.get) { const t = ctx.trailerInfo; if (!dict.has(PDFName.of('Prev'))) t.Info ??= before.Info; t.ID ??= before.ID }
  return res
}

// Dasselbe bei der klassischen Schreibweise: Ein späterer Stand ohne Dokumentinfo hat keine
const proto = PDFParser.prototype as unknown as { maybeParseTrailerDict(): void }, trailer = proto.maybeParseTrailerDict
proto.maybeParseTrailerDict = function (this: unknown) {
  const p = this as { context: PDFDocument['context']; parseDict?: () => PDFDict }, parse = p.parseDict!
  let last: PDFDict | undefined
  p.parseDict = () => last = parse.call(p)
  try { trailer.call(this as typeof proto) } finally { delete p.parseDict }
  if (last?.has(PDFName.of('Prev')) && !last.has(PDFName.of('Info')) && !Object.getOwnPropertyDescriptor(p.context, 'trailerInfo')?.get) p.context.trailerInfo.Info = undefined
}

// ---------------------------------------------------------------- Aufräumen
/** Seiten des Seitenbaums: Objekt → Verweis, unter dem der Baum sie führt */
function treePages(doc: PDFDocument): Map<PDFDict, PDFRef | null> {
  const out = new Map<PDFDict, PDFRef | null>(), seen = new Set<PDFObject>(), stack: (PDFObject | undefined)[] = [doc.catalog.get(N('Pages'))]
  while (stack.length) {
    const raw = stack.pop(), o = doc.context.lookup(raw)
    if (!(o instanceof PDFDict) || seen.has(o)) continue
    seen.add(o)
    // /Type /Page geht einem überzähligen /Kids vor, so lesen es auch die Betrachter
    const kids = o instanceof PDFPageLeaf ? undefined : arrAt(o, 'Kids')
    if (kids) stack.push(...kids.asArray()); else if (nameAt(o, 'Type') !== 'Pages') out.set(o, raw instanceof PDFRef ? raw : null)
  }
  return out
}
/** Seiten ohne /Type zeigt jeder Betrachter an, pdf-lib übergeht sie: Seitennummern verrutschten, beim Speichern ginge eine andere Seite verloren. Gleich nach dem Laden aufrufen. */
export function fixPages(doc: PDFDocument): PDFDocument {
  // Nur ein PDF-Kopf, sonst nichts: pdf-lib öffnet auch das, dann ohne Katalog
  if (!doc.catalog) throw new Error('Invalid PDF: no catalog')
  const ctx = doc.context, seen = new Set<PDFObject>(), top = doc.catalog.get(N('Pages')), stack: (PDFObject | undefined)[] = [top]
  let changed = false
  while (stack.length) {
    const ref = stack.pop(), o = ctx.lookup(ref)
    if (!(o instanceof PDFDict) || seen.has(o)) continue
    seen.add(o)
    const kids = o instanceof PDFPageLeaf ? undefined : arrAt(o, 'Kids')
    if (kids) stack.push(...kids.asArray())
    if (!(ref instanceof PDFRef) || o instanceof PDFPageLeaf || o instanceof PDFPageTree) continue
    const map = new Map(o.entries())
    map.set(N('Type'), N(kids ? 'Pages' : 'Page'))
    ctx.assign(ref, kids ? PDFPageTree.fromMapWithContext(map, ctx) : PDFPageLeaf.fromMapWithContext(map, ctx))
    changed = true
  }
  if (!changed) return doc
  // /Count zählte diese Knoten womöglich nicht mit; pdf-lib rechnet damit und bräche ab
  const way = new Set<PDFObject>(), count = (v: PDFObject | undefined): number => {
    const o = ctx.lookup(v)
    if (o instanceof PDFPageLeaf) return 1
    if (!(o instanceof PDFPageTree) || way.has(o)) return 0
    way.add(o)
    const n = (arrAt(o, 'Kids')?.asArray() ?? []).reduce((sum: number, k) => sum + count(k), 0)
    way.delete(o)
    o.set(N('Count'), PDFNumber.of(n))
    return n
  }
  count(top)
  return doc
}
const annotsOf = (pages: Iterable<PDFDict>) => { const out = new Set<PDFObject>(); for (const p of pages) for (const x of items(arrAt(p, 'Annots'))) if (x.o) out.add(x.o); return out }

/** Nimmt Widgets aus dem Feldbaum; Felder, die dadurch leer werden, entfallen mit ihrem Wert */
function detach(doc: PDFDocument, refs: Iterable<PDFRef>, held: Set<PDFObject>, inForm: (d: PDFDict) => boolean) {
  const ctx = doc.context, form = dictAt(doc.catalog, 'AcroForm'), gone = new Set<PDFObject>()
  let round = new Set<PDFRef>(refs)
  for (let n = 0; round.size && n < 64; n++) {
    const parents = new Map<PDFRef, PDFDict>()
    for (const ref of round) {
      gone.add(ref)
      const d = ctx.lookup(ref)
      if (!(d instanceof PDFDict)) continue
      const up = d.get(N('Parent')), parent = dictAt(d, 'Parent')
      // Das XFA-Formular enthält Namen und Werte aller Felder noch einmal
      if (d.has(N('T')) && inForm(d)) form?.delete(N('XFA'))
      if (up instanceof PDFRef && parent && !gone.has(up)) parents.set(up, parent)
    }
    round = new Set()
    for (const [ref, parent] of parents) {
      const kids = arrAt(parent, 'Kids')
      if (kids) keep(kids, raw => !gone.has(raw))
      if (!kids?.size() && !held.has(parent)) round.add(ref)
    }
  }
  for (const list of [arrAt(form, 'Fields'), arrAt(form, 'CO')]) if (list) keep(list, raw => !gone.has(raw))
  for (const r of gone) ctx.delete(r as PDFRef)
}
/** Namens- oder Zahlenbaum: Einträge entfernen und die Grenzen (Limits) nachziehen; liefert die verbleibende Spanne */
export function filterTree(node: PDFDict, key: 'Names' | 'Nums', ok: (v: PDFObject) => boolean, seen = new Set<PDFDict>(), depth = 0): [PDFObject, PDFObject] | null {
  if (seen.has(node) || seen.size > 100000 || depth > MAX_DEPTH) return null
  const root = seen.size === 0
  seen.add(node)
  const list = arrAt(node, key), spans: [PDFObject, PDFObject][] = []
  if (list) {
    for (let i = list.size() - 2; i >= 0; i -= 2) if (!ok(list.get(i + 1))) { list.remove(i + 1); list.remove(i) }
    if (list.size() > 1) spans.push([list.get(0), list.get(list.size() - 2)])
  }
  const kids = arrAt(node, 'Kids')
  if (kids) {
    const res = items(kids).map(k => k.o instanceof PDFDict ? filterTree(k.o, key, ok, seen, depth + 1) : null)
    for (let i = res.length - 1; i >= 0; i--) if (!res[i]) kids.remove(i)
    spans.push(...res.filter(r => r !== null))
  }
  if (!spans.length) return null
  const span: [PDFObject, PDFObject] = [spans[0][0], spans[spans.length - 1][1]]
  if (!root) node.set(N('Limits'), node.context.obj(span))
  return span
}

/** Entpackter Inhalt; null, wenn er sich nicht entpacken lässt */
function plain(s: PDFStream): Uint8Array | null {
  // pdf-lib wendet /Predictor nicht an und lieferte falsche Bytes statt eines Fehlers
  const parms = at(s.dict, 'DecodeParms') ?? at(s.dict, 'DP')
  if ((parms instanceof PDFArray ? items(parms).map(x => x.o) : [parms]).some(p => p instanceof PDFDict && numAt(p, 'Predictor') > 1)) return null
  try {
    if (s instanceof PDFRawStream) return s.contents.length ? decodePDFRawStream(s).decode() : s.contents
    return (s as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents()
  } catch { return null }
}
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s }
const CATS = ['XObject', 'Font', 'Pattern', 'Properties', 'ExtGState', 'ColorSpace', 'Shading']
/** Ressourcen einer Seite auf allen Ebenen des Seitenbaums; Betrachter suchen auch weiter oben, wenn die Seite eigene hat */
function levels(p: PDFDict): PDFDict[] {
  const out: PDFDict[] = []
  for (let d: PDFDict | undefined = p, n = 0; d && n < 64; n++, d = dictAt(d, 'Parent')) { const r = dictAt(d, 'Resources'); if (r) out.push(r) }
  return out
}
const refsIn = (o: PDFInvalidObject) => { const b = new Uint8Array(o.sizeInBytes()); o.copyBytesInto(b, 0); return [...latin1(b).matchAll(/(\d+)\s+(\d+)\s+R\b/g)].map(m => PDFRef.of(+m[1], +m[2])) }

/** Seiten teilen sich oft ein Ressourcenverzeichnis: Darüber blieben Bilder und Schriften der gelöschten Seiten erreichbar.
 *  Entfernt aus den Verzeichnissen in shared, was kein verbleibender Inhalt beim Namen nennt. Im Zweifel (Inhalt nicht lesbar, von pdf-lib nicht verstandene Objekte) bleibt alles stehen.
 *  Vorher müssen unerreichbare Objekte weg sein, sie zählten sonst als Benutzer. Liefert, ob etwas entfallen ist. */
function pruneShared(doc: PDFDocument, live: PDFDict[], shared: Map<PDFDict, string>): boolean {
  const ctx = doc.context, all = ctx.enumerateIndirectObjects()
  if (!shared.size || all.some(([, o]) => o instanceof PDFInvalidObject)) return false
  /** loose: Inhalte ohne eigene Ressourcen; sie benutzen die der Stelle, an der sie gezeichnet werden */
  const users = new Map<PDFDict, Set<PDFStream>>(), loose = new Set<PDFStream>(), parts: PDFStream[][] = []
  /** Farbräume nennen einander auch in Verzeichnissen beim Namen */
  const named = new Set<PDFObject>()
  const use = (r: PDFDict | undefined, list: PDFStream[]) => {
    for (const c of CATS) {
      const d = dictAt(r, c)
      if (!d || !shared.has(d)) continue
      const set = users.get(d) ?? new Set<PDFStream>()
      users.set(d, set)
      for (const s of list) set.add(s)
    }
  }
  for (const p of live) {
    const c = at(p, 'Contents'), list = c instanceof PDFArray ? items(c).map(x => x.o) : c ? [c] : []
    const own = list.filter(x => x instanceof PDFStream)
    for (const r of levels(p)) use(r, own)
    if (own.length > 1) parts.push(own)
  }
  const seen = new Set<PDFObject>(), look = (o: PDFObject) => {
    if (seen.has(o)) return
    seen.add(o)
    const d = o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined
    if (!d) { if (o instanceof PDFArray) for (const x of o.asArray()) { if (x instanceof PDFName) named.add(x); else if (!(x instanceof PDFRef)) look(x) } return }
    const res = dictAt(d, 'Resources')
    if (o instanceof PDFStream) {
      if (res) use(res, [o])
      if (d.has(N('PatternType')) || (!res && (nameAt(d, 'Subtype') === 'Form' || d.has(N('BBox'))))) loose.add(o)
    } else if (nameAt(d, 'Subtype') === 'Type3') {
      const procs = (dictAt(d, 'CharProcs')?.values() ?? []).map(v => ctx.lookup(v)).filter(x => x instanceof PDFStream)
      if (res) use(res, procs)
      else for (const x of procs) loose.add(x)
    }
    for (const v of d.values()) { if (v instanceof PDFName) named.add(v); else if (!(v instanceof PDFRef)) look(v) }
  }
  for (const [, o] of all) look(o)
  // Schriften des Formulars nennt nur die Zeichenkette /DA
  const dr = dictAt(dictAt(doc.catalog, 'AcroForm'), 'DR'), fixed = dictAt(dr, 'Font')
  const cache = new Map<PDFStream, Set<PDFName> | null>()
  const names = (s: PDFStream) => {
    let hit = cache.get(s)
    if (hit === undefined) { const b = plain(s); cache.set(s, hit = b && new Set([...latin1(b).matchAll(/\/([^\0\t\n\f\r /<>[\](){}%]+)/g)].map(m => N(m[1].replace(/#[0-9a-f]{2}/gi, x => x.toUpperCase()))))) }
    return hit
  }
  // Manche Betrachter fügen die Ströme einer Seite ohne Trennung zusammen: Ein Name kann über die Grenze laufen
  const across = new Set<PDFName>()
  for (const own of parts) {
    const text = own.map(s => { const b = plain(s); return b && latin1(b) })
    for (let i = 1; i < text.length; i++) {
      const a = /\/[^\0\t\n\f\r /<>[\](){}%]*$/.exec(text[i - 1]?.slice(-200) ?? ''), b = /^[^\0\t\n\f\r /<>[\](){}%]+/.exec(text[i]?.slice(0, 200) ?? '')
      if (a && b) across.add(N((a[0].slice(1) + b[0]).replace(/#[0-9a-f]{2}/gi, x => x.toUpperCase())))
    }
  }
  // Einmal zusammenfassen: Bei vielen Feldern wäre das Durchsuchen je Verzeichnis sehr langsam
  const any = new Set<PDFName>()
  for (const s of loose) { const n = names(s); if (!n) return false; for (const x of n) any.add(x) }
  let changed = false
  for (const [d, cat] of shared) {
    if (d === fixed || !d.keys().length) continue
    const sets: (Set<PDFName> | null)[] = [any]
    for (const s of users.get(d) ?? []) { const n = names(s); sets.push(n); if (!n) break }
    if (sets.some(s => !s)) continue
    // DefaultRGB und Ähnliches gelten, ohne im Inhalt genannt zu werden
    for (const k of d.keys()) if (!k.decodeText().startsWith('Default') && !across.has(k) && !(cat === 'ColorSpace' && named.has(k)) && !sets.some(s => s!.has(k))) { d.delete(k); changed = true }
  }
  return changed
}

/** Struktur (Tagged PDF): Elemente, deren Inhalt nur noch auf entfernten Seiten oder Anmerkungen liegt, entfallen; sie tragen oft den Wortlaut (ActualText, Alt) */
function pruneStruct(doc: PDFDocument, dead: Set<PDFRef>, liveAnnots: Set<PDFObject>) {
  const ctx = doc.context, root = dictAt(doc.catalog, 'StructTreeRoot')
  if (!root) return
  const seen = new Set<PDFObject>()
  let tooDeep = false
  const gonePage = (v: PDFObject | undefined) => v instanceof PDFRef && (dead.has(v) || !ctx.lookup(v))
  /** 'part': Element bleibt, hat aber Teile verloren */
  const visit = (d: PDFDict, depth: number, off = false): 'all' | 'part' | 'none' => {
    seen.add(d)
    if (depth > MAX_DEPTH) { tooDeep = true; return 'all' }
    // Ohne eigene Seite gilt die des übergeordneten Elements
    const pg = d.has(N('Pg')) ? gonePage(d.get(N('Pg'))) : off, k = d.get(N('K')), list = at(d, 'K')
    const kid = (raw: PDFObject): 'all' | 'part' | 'none' => {
      const o = ctx.lookup(raw)
      if (o instanceof PDFNumber) return pg ? 'none' : 'all'
      // Mehrfach verwiesene, fehlende und unverständliche Einträge sind kein Verlust
      if (!(o instanceof PDFDict) || seen.has(o)) return raw instanceof PDFRef && dead.has(raw) ? 'none' : 'all'
      const own = o.get(N('Pg')), out = own ? gonePage(own) : pg
      if (o.has(N('MCID')) && !o.has(N('S'))) return out ? 'none' : 'all'
      if (o.has(N('Obj')) && !o.has(N('S'))) { const x = at(o, 'Obj'); return x instanceof PDFStream ? (out ? 'none' : 'all') : x && liveAnnots.has(x) ? 'all' : 'none' }
      const r = visit(o, depth + 1, pg)
      if (r === 'none' && raw instanceof PDFRef) dead.add(raw)
      return r
    }
    if (k === undefined || list === undefined || (list instanceof PDFArray && !list.size())) return pg && d !== root ? 'none' : 'all'
    let res: string[]
    if (list instanceof PDFArray) {
      res = list.asArray().map(kid)
      for (let i = res.length - 1; i >= 0; i--) if (res[i] === 'none') list.remove(i)
    } else { res = [kid(k)]; if (res[0] === 'none') d.delete(N('K')) }
    if (res.every(r => r === 'all')) { if (pg) d.delete(N('Pg')); return 'all' }
    // Der Ersatztext gilt für das ganze Element und enthielte weiter den entfernten Teil
    for (const x of ['ActualText', 'Alt', 'E', 'T']) d.delete(N(x))
    const attrs = at(d, 'A')
    for (const x of attrs instanceof PDFArray ? items(attrs).map(y => y.o) : [attrs]) if (x instanceof PDFDict) { x.delete(N('Summary')); if (nameAt(x, 'O') === 'UserProperties') x.delete(N('P')) }
    return res.every(r => r === 'none') ? 'none' : 'part'
  }
  visit(root, 0)
  if (tooDeep && dead.size) { doc.catalog.delete(N('StructTreeRoot')); doc.catalog.delete(N('MarkInfo')); return }
  for (const v of dictAt(root, 'ClassMap')?.values() ?? []) {
    const c = ctx.lookup(v)
    for (const x of c instanceof PDFArray ? items(c).map(y => y.o) : [c]) if (x instanceof PDFDict) x.delete(N('Summary'))
  }
  // Elemente entfernter Seiten, die nur in diesen Verzeichnissen stehen
  const lost = (o: PDFObject | undefined) => o instanceof PDFDict && !seen.has(o) && gonePage(o.get(N('Pg')))
  const isGone = (v: PDFObject | undefined): boolean => !v || lost(ctx.lookup(v)) || v === PDFNull || (v instanceof PDFRef && (dead.has(v) || !ctx.lookup(v)))
  for (const [tree, key] of [['ParentTree', 'Nums'], ['IDTree', 'Names']] as const) {
    const t = dictAt(root, tree)
    if (t) filterTree(t, key, v => { const o = ctx.lookup(v); return !(isGone(v) || (o instanceof PDFArray && o.size() > 0 && o.asArray().every(isGone))) })
  }
}

/** Lesezeichen eines Auszugs: Es bleiben Einträge mit Ziel auf einer übernommenen Seite, mit Adresse oder mit solchen Untereinträgen. Benannte Ziele müssen vorher aufgeräumt sein. */
function pruneMarks(doc: PDFDocument, dead: Set<PDFRef>) {
  const ctx = doc.context, cat = doc.catalog, root = dictAt(cat, 'Outlines'), seen = new Set<PDFDict>()
  if (!root) return
  const names = new Set<string>()
  const collectNames = (d: PDFDict | undefined, depth = 0) => {
    if (!d || depth > 64) return
    const l = arrAt(d, 'Names')
    if (l) for (let i = 0; i + 1 < l.size(); i += 2) { const s = l.lookup(i); if (s instanceof PDFString || s instanceof PDFHexString) names.add(s.decodeText()) }
    for (const k of items(arrAt(d, 'Kids'))) if (k.o instanceof PDFDict) collectNames(k.o, depth + 1)
  }
  collectNames(dictAt(dictAt(cat, 'Names'), 'Dests'))
  for (const k of dictAt(cat, 'Dests')?.keys() ?? []) names.add(k.decodeText())
  const hits = (v: PDFObject | undefined): boolean => {
    if (v instanceof PDFName || v instanceof PDFString || v instanceof PDFHexString) return names.has(v.decodeText())
    const p = v instanceof PDFArray ? v.get(0) : undefined
    return p instanceof PDFRef ? !dead.has(p) && !!ctx.lookup(p) : false
  }
  const prune = (parent: PDFDict, depth: number): number => {
    const list: { ref: PDFObject; d: PDFDict; below: number }[] = []
    if (depth < 256) for (let ref = parent.get(N('First')), d = dictAt(parent, 'First'); ref && d && !seen.has(d); ref = d.get(N('Next')), d = dictAt(d, 'Next')) {
      seen.add(d)
      const act = dictAt(d, 'A'), live = hits(at(d, 'Dest')) || (!!act && (nameAt(act, 'S') === 'GoTo' ? hits(at(act, 'D')) : ['URI', 'Launch', 'GoToR', 'GoToE'].includes(nameAt(act, 'S')))), below = prune(d, depth + 1)
      if (!live && !d.has(N('First'))) continue
      if (!live) { d.delete(N('Dest')); d.delete(N('A')) }
      list.push({ ref, d, below })
    }
    list.forEach(({ d }, i) => {
      if (i) d.set(N('Prev'), list[i - 1].ref); else d.delete(N('Prev'))
      if (i < list.length - 1) d.set(N('Next'), list[i + 1].ref); else d.delete(N('Next'))
    })
    if (!list.length) { for (const k of ['First', 'Last', 'Count']) parent.delete(N(k)); return 0 }
    parent.set(N('First'), list[0].ref); parent.set(N('Last'), list[list.length - 1].ref)
    const shown = list.reduce((s, x) => s + 1 + x.below, 0), closed = parent !== root && numAt(parent, 'Count') < 0
    parent.set(N('Count'), ctx.obj(closed ? -shown : shown))
    return closed ? 0 : shown
  }
  if (!prune(root, 0)) cat.delete(N('Outlines'))
}

const MARK = N('dmPage')
let marks = 0
/** Kennzeichnet Seiten vor dem Kopieren, damit collect die Ziele kopierter Links wiedererkennt (auch leere Seiten und solche mit gemeinsamem Inhalt). collect entfernt die Kennzeichen wieder */
export function markPages(doc: PDFDocument): PDFDocument { for (const p of doc.getPages()) p.node.set(MARK, PDFNumber.of(++marks)); return doc }

/** Entfernt alle Objekte, die vom Trailer aus nicht erreichbar sind. Seiten außerhalb des Seitenbaums, auf die Struktur, Ziele oder Felder noch zeigen, werden vorher herausgelöst.
 *  Vorher doc.flush() aufrufen, wenn Schriften oder Bilder eingebettet wurden. Liefert die Zahl der entfernten Objekte. */
export function collect(doc: PDFDocument, opt: {
  /** Auszug: Lesezeichen, die nur auf entfernte Seiten zeigen, entfallen samt Titel */ part?: boolean
  /** Aus einem Dokument kopierte Seiten: Ihre Ressourcen können Bilder der nicht kopierten Seiten enthalten */ copied?: PDFPage[]
} = {}): number {
  const ctx = doc.context, cat = doc.catalog, live = treePages(doc), livePages = [...live.keys()], form = dictAt(cat, 'AcroForm'), trees = dictAt(cat, 'Names')
  // Kopiert pdf-lib Seiten, entsteht für jeden Link auf eine Seite noch eine Kopie außerhalb des Baums. Sie hat kein Parent, aber dieselben Inhaltsströme: Links auf die Seite im Baum umlenken
  const contents = (p: PDFDict) => { const raw = p.get(N('Contents')), o = ctx.lookup(raw); return o instanceof PDFArray ? o.asArray() : raw ? [raw] : [] }
  const byContent = new Map<PDFObject, Set<PDFRef>>()
  const byMark = new Map<string, PDFRef>()
  // Von hinten nach vorn: Ist eine Seite doppelt vorhanden, gewinnt die erste
  for (const [p, ref] of live) if (ref) {
    for (const c of contents(p)) byContent.set(c, (byContent.get(c) ?? new Set()).add(ref))
    const m = p.get(MARK)
    if (m) byMark.set(m.toString(), ref)
  }
  const twin = (p: PDFDict): PDFRef | undefined => {
    if (p.has(N('Parent'))) return undefined
    const m = p.get(MARK)
    if (m) return byMark.get(m.toString())
    const list = contents(p).map(c => byContent.get(c)), hit = list.length ? [...list[0] ?? []].filter(r => list.every(s => s?.has(r))) : []
    return hit.length === 1 ? hit[0] : undefined
  }
  // Vorlagen stehen absichtlich nicht im Seitenbaum
  const templates = new Set<PDFObject>(), spare = new Set<PDFObject>()
  const allTemplates = dictAt(trees, 'Templates')
  if (allTemplates) filterTree(allTemplates, 'Names', v => { templates.add(v); const t = ctx.lookup(v); if (t instanceof PDFDict) for (const a of annotsOf([t])) spare.add(a); return true })
  const alias = new Map<PDFRef, PDFRef>(), dead = new Set<PDFRef>(), deadPages: PDFDict[] = []
  if (live.size) for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || !(o instanceof PDFPageLeaf || o.get(N('Type')) === N('Page') || (!o.has(N('Type')) && o.has(N('MediaBox')) && !o.has(N('Kids')))) || templates.has(ref)
      // Den Knoten darüber versteht pdf-lib nicht, die Seite steht aber im Baum
      || at(o, 'Parent') instanceof PDFInvalidObject) continue
    const own = live.get(o)
    if (own !== undefined) { if (own && own !== ref) alias.set(ref, own); continue }
    const same = twin(o)
    if (same) alias.set(ref, same); else { dead.add(ref); deadPages.push(o) }
  }
  for (const p of livePages) p.delete(MARK)
  /** Aus dem Dokument selbst wurden Seiten entfernt; beim Kopieren nur mitgezogene Seiten haben kein Parent */
  const removed = deadPages.some(p => p.has(N('Parent'))), copied = (opt.copied ?? []).map(x => x.node)
  const shared = new Map<PDFDict, string>(), share = (r: PDFDict | undefined, skip = '') => { for (const c of CATS) { const d = c === skip ? undefined : dictAt(r, c); if (d) shared.set(d, c) } }
  for (const p of [...deadPages, ...copied, ...(removed ? livePages : [])]) for (const r of levels(p)) share(r)
  // Schriften von Darstellungen nennt auch die Zeichenkette /DA des Feldes
  if (removed || copied.length) for (const [, o] of ctx.enumerateIndirectObjects()) if (o instanceof PDFStream) share(dictAt(o.dict, 'Resources'), 'Font')
  // Private Daten der Programme und Dokumentteile (Serienbriefe) beschreiben oft das ganze Dokument
  for (const p of [...copied, ...(removed ? livePages : [])]) for (const k of ['PieceInfo', 'DPart']) p.delete(N(k))
  if (removed) {
    // Das XFA-Formular beschreibt alle Seiten samt Text; Unterschriften über das ganze Dokument gelten nach dem Neuschreiben nicht mehr
    form?.delete(N('XFA'))
    for (const k of ['PieceInfo', 'DPartRoot', 'Perms', 'DSS']) cat.delete(N(k))
    trees?.delete(N('Renditions'))
  }

  // Anmerkungen und Felder, die auf keiner verbleibenden Seite stehen
  const liveAnnots = annotsOf(livePages), widgets = new Set<PDFRef>(), fields = new Set<PDFObject | undefined>(items(arrAt(form, 'Fields')).map(x => x.o))
  const up = (d: PDFDict) => { const out: PDFDict[] = []; for (let x: PDFDict | undefined = d; x && out.length < 64; x = dictAt(x, 'Parent')) out.push(x); return out }
  const inForm = (d: PDFDict) => up(d).some(x => fields.has(x))
  // Felder über verbleibenden Widgets und alles, worauf unverstandene Objekte verweisen
  const held = new Set<PDFObject>(liveAnnots), popups = new Set<PDFObject | undefined>()
  for (const a of liveAnnots) if (a instanceof PDFDict) { for (const x of up(a)) held.add(x); if (nameAt(a, 'Subtype') !== 'Popup') popups.add(at(a, 'Popup')) }
  for (const [, o] of ctx.enumerateIndirectObjects()) if (o instanceof PDFInvalidObject) for (const v of refsIn(o)) { const x = ctx.lookup(v); if (x) held.add(x) }
  const popupStays = (o: PDFDict) => { const a = at(o, 'Parent'); return popups.has(o) || (!!a && liveAnnots.has(a)) }
  const drop = (ref: PDFRef, d: PDFDict) => { if (held.has(d)) return; if (nameAt(d, 'Subtype') === 'Widget' || d.has(N('T'))) widgets.add(ref); dead.add(ref) }
  for (const p of deadPages) for (const { raw, o } of items(arrAt(p, 'Annots'))) if (raw instanceof PDFRef && o instanceof PDFDict) drop(raw, o)
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || held.has(o) || spare.has(o) || dead.has(ref) || !['', 'Annot'].includes(nameAt(o, 'Type'))) continue
    if (!o.has(N('Rect')) || !o.has(N('Subtype'))) {
      // Mitkopiertes Feld ohne Widget
      if (o.has(N('Parent')) && o.has(N('T')) && !o.has(N('Kids')) && !inForm(o)) drop(ref, o)
      continue
    }
    const kind = nameAt(o, 'Subtype'), p = o.get(N('P'))
    // Felder des eigenen Formulars dürfen ohne Seite sein; Popups richten sich nach ihrer Anmerkung
    if ((p instanceof PDFRef && dead.has(p)) || (kind === 'Widget' ? !inForm(o) : kind === 'Popup' ? !popupStays(o) : true)) drop(ref, o)
  }
  detach(doc, widgets, held, inForm)
  // Popups und Antworten entfernter Anmerkungen hielten deren Text fest
  for (const p of livePages) {
    const list = arrAt(p, 'Annots')
    if (!list) continue
    keep(list, (_, o) => !(o instanceof PDFDict) || nameAt(o, 'Subtype') !== 'Popup' || popupStays(o))
    for (const { o } of items(list)) {
      if (!(o instanceof PDFDict) || !o.has(N('IRT'))) continue
      const to = at(o, 'IRT')
      if (!to || !liveAnnots.has(to)) { o.delete(N('IRT')); o.delete(N('RT')) }
    }
  }
  const isDead = (v: PDFObject | undefined) => v instanceof PDFRef && dead.has(v)
  const deadDest = (v: PDFObject | undefined): boolean => {
    let o = ctx.lookup(v)
    if (o instanceof PDFDict) o = at(o, 'D')
    return o instanceof PDFArray && isDead(o.get(0))
  }
  if (dead.size) {
    pruneStruct(doc, dead, annotsOf(livePages))
    const names = dictAt(trees, 'Dests'), byPage = dictAt(trees, 'Pages'), old = dictAt(cat, 'Dests'), threads = arrAt(cat, 'Threads')
    if (names) filterTree(names, 'Names', v => !deadDest(v))
    if (byPage) filterTree(byPage, 'Names', v => !isDead(v))
    if (old) for (const [k, v] of old.entries()) if (deadDest(v)) old.delete(k)
    if (deadDest(cat.get(N('OpenAction')))) cat.delete(N('OpenAction'))
    // Artikel, deren Abschnitte alle auf entfernten Seiten lagen
    if (threads) keep(threads, (_, o) => {
      const seen = new Set<PDFDict>()
      for (let b = o instanceof PDFDict ? dictAt(o, 'F') : undefined; b && !seen.has(b); b = dictAt(b, 'N')) { seen.add(b); if (!isDead(b.get(N('P')))) return true }
      return !seen.size
    })
    if (opt.part) pruneMarks(doc, dead)
  }

  // Sprungziele in der Struktur (SD, SE): Kopierte Seiten brächten darüber die Struktur ihres ganzen Dokuments mit
  const struct = dictAt(cat, 'StructTreeRoot')
  const foreign = (v: PDFObject) => {
    let o = ctx.lookup(v)
    if (o instanceof PDFArray) o = ctx.lookup(o.get(0))
    if (!(o instanceof PDFDict) || !o.has(N('S')) || !o.has(N('P'))) return false
    for (let d: PDFDict | undefined = o, n = 0; d && n <= MAX_DEPTH; d = dictAt(d, 'P'), n++) if (d === struct) return false
    return true
  }
  /** Löscht Unerreichbares; Verweise auf Entferntes werden null (in Verzeichnissen: Eintrag weg), so bleibt kein Weg dorthin */
  const sweep = () => {
    const used = new Set<PDFRef>(), seen = new Set<PDFObject>(), stack: PDFObject[] = []
    const go = (v: PDFObject): PDFObject | null => {
      if (!(v instanceof PDFRef)) { stack.push(v); return v }
      if (dead.has(v)) return null
      const r = alias.get(v) ?? v
      if (!used.has(r)) { used.add(r); const o = ctx.lookup(r); if (o) stack.push(o) }
      return r
    }
    for (const v of Object.values(ctx.trailerInfo)) if (v) go(v)
    while (stack.length) {
      const o = stack.pop()!
      if (seen.has(o)) continue
      if (o instanceof PDFDict || o instanceof PDFStream) {
        seen.add(o)
        const d = o instanceof PDFStream ? o.dict : o
        for (const [k, v] of d.entries()) { const w = (k === N('SD') || k === N('SE')) && foreign(v) ? null : go(v); if (!w) d.delete(k); else if (w !== v) d.set(k, w) }
      } else if (o instanceof PDFArray) {
        seen.add(o)
        for (let i = 0; i < o.size(); i++) { const v = o.get(i), w = go(v); if (w !== v) o.set(i, w ?? PDFNull) }
      } else if (o instanceof PDFInvalidObject) {
        // Von pdf-lib nicht verstandenes Objekt: Es wird roh weitergeschrieben, seine Verweise müssen gültig bleiben
        seen.add(o)
        for (const v of refsIn(o)) go(v)
      }
    }
    let n = 0
    for (const [ref] of ctx.enumerateIndirectObjects()) if (!used.has(ref)) { ctx.delete(ref); n++ }
    // pdf-lib merkt sich seine q/Q-Ströme; sind sie weg, müssen sie bei Bedarf neu entstehen
    const memo = ctx as unknown as Record<string, PDFRef | undefined>
    for (const k of ['pushGraphicsStateContentStreamRef', 'popGraphicsStateContentStreamRef']) if (memo[k] && !used.has(memo[k])) memo[k] = undefined
    return n
  }
  const users = [...livePages, ...[...templates].map(v => ctx.lookup(v as PDFRef)).filter(x => x instanceof PDFDict)]
  // Fällt ein Formular weg, kann das nächste unbenutzt werden
  let count = sweep()
  for (let n = 0; n < 32 && pruneShared(doc, users, shared); n++) count += sweep()
  return count
}
