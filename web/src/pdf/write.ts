// [feature:pdfedit]
// PDF-Editor: Änderungen in die Datei schreiben (pdf-lib). Anmerkungen werden echte PDF-Anmerkungen mit Darstellung, damit andere Programme sie zeigen;
// Formularwerte gehen in die Felder, Seiten werden gedreht, gelöscht, umsortiert und aus weiteren PDFs angehängt. Ohne Browser, daher testbar.
import { degrees, endPath, PDFArray, PDFBool, PDFCheckBox, type PDFDict, PDFDocument, PDFDropdown, type PDFField, type PDFFont, PDFHexString, PDFName, PDFNumber, type PDFOperator, type PDFPage, PDFOptionList, PDFRadioGroup, type PDFRef, PDFString, PDFTextField, StandardFonts } from 'pdf-lib'
import { collect, fixPages, markPages } from './collect.ts'
import { type Annot, boundsOf, type PageRef, type Rect, rgb, turn } from './model.ts'
import { type Ctx2, annotate2, flattenAnnots } from './write2.ts' // [feature:pdfannot2]
import { type OutlineNode, writeOutline } from './view.ts' // [feature:pdfview]
import { dupPages } from './pages2.ts' // [feature:pdfpages2]

export interface Edits {
  /** Auszug: Lesezeichen der nicht übernommenen Seiten weglassen */
  part?: boolean
  /** Weitere Dokumente, auf die PageRef.doc ab 1 zeigt (Index doc - 1) */
  others: Uint8Array[]
  pages: PageRef[]
  annots: Annot[]
  /** Anmerkungen der Datei, die entfallen: Seite (Nummer in der Datei) und Kennung wie von refId */
  removed: { page: number; id: string }[]
  /** Formularwerte nach vollständigem Feldnamen */
  forms: Record<string, string | boolean>
  author?: string
  /** Lesezeichen: ersetzt die Gliederung der Datei; undefined = unverändert */
  outline?: OutlineNode[] // [feature:pdfview]
  /** Anmerkungen in den Seiteninhalt einbetten (flach machen) */
  flatten?: boolean // [feature:pdfannot2]
}

/** Kennung eines Objekts, wie pdf.js sie als annotation.id liefert („12R“, bei Generation ≠ 0 „12R1“) */
export const refId = (r: PDFRef) => `${r.objectNumber}R${r.generationNumber ? r.generationNumber : ''}`

const WIN = /^[ -~ -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]$/
const f = (n: number) => String(Math.round(n * 100) / 100)

function addTo(doc: PDFDocument, page: PDFPage, d: PDFDict) {
  const ref = doc.context.register(d)
  let list = page.node.Annots()
  if (!list) { list = doc.context.obj([]); page.node.set(PDFName.of('Annots'), list) }
  list.push(ref)
}
function form(doc: PDFDocument, bbox: Rect, content: string, res: Record<string, unknown> = {}) {
  return doc.context.register(doc.context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [bbox.x, bbox.y, bbox.x + bbox.w, bbox.y + bbox.h], Resources: res as never }))
}

// [feature:pdfannot2]
type Fonts = { helv?: Awaited<ReturnType<PDFDocument['embedFont']>>; x2?: Ctx2 }
// [feature:pdfannot2:else]
// type Fonts = { helv?: Awaited<ReturnType<PDFDocument['embedFont']>> }
// [/feature:pdfannot2]

async function annotate(doc: PDFDocument, page: PDFPage, a: Annot, author: string, fonts: Fonts) {
  if (await annotate2(doc, page, a, author, fonts.x2 ??= { imgs: new Map() })) return // [feature:pdfannot2]
  if (a.kind === 'redact') throw new Error('redact') // [feature:pdfprotect]
  const [r, g, b] = rgb(a.color), col = `${f(r)} ${f(g)} ${f(b)}`, ctx = doc.context, box = boundsOf(a)
  const d: Record<string, unknown> = {
    Type: 'Annot', Rect: [box.x, box.y, box.x + box.w, box.y + box.h], C: [r, g, b], F: 4,
    T: PDFHexString.fromText(author), M: PDFString.fromDate(new Date()), NM: PDFString.of(a.id),
  }
  if (a.kind === 'highlight' || a.kind === 'underline' || a.kind === 'strike') {
    d.Subtype = a.kind === 'highlight' ? 'Highlight' : a.kind === 'underline' ? 'Underline' : 'StrikeOut'
    d.QuadPoints = a.rects.flatMap(q => [q.x, q.y + q.h, q.x + q.w, q.y + q.h, q.x, q.y, q.x + q.w, q.y])
    if (a.note) d.Contents = PDFHexString.fromText(a.note)
    let content: string, res: Record<string, unknown> = {}
    if (a.kind === 'highlight') {
      content = `/GS gs ${col} rg\n` + a.rects.map(q => `${f(q.x)} ${f(q.y)} ${f(q.w)} ${f(q.h)} re f`).join('\n')
      res = { ExtGState: { GS: ctx.register(ctx.obj({ Type: 'ExtGState', BM: 'Multiply', CA: 1, ca: 1 })) } }
    } else {
      const at = (q: Rect) => a.kind === 'underline' ? q.y + Math.max(0.8, q.h * 0.08) : q.y + q.h * 0.42
      content = `${col} RG ${f(Math.max(0.8, box.h * 0.05))} w\n` + a.rects.map(q => `${f(q.x)} ${f(at(q))} m ${f(q.x + q.w)} ${f(at(q))} l S`).join('\n')
    }
    d.AP = { N: form(doc, box, content, res) }
  } else if (a.kind === 'note') {
    d.Subtype = 'Text'; d.Name = 'Note'; d.F = 28; d.Contents = PDFHexString.fromText(a.text)
    const x = a.x, y = a.y - 20
    const content = `${col} rg ${f(x + 1)} ${f(y + 1)} 18 18 re f 0.2 0.2 0.2 RG 0.8 w ${f(x + 1)} ${f(y + 1)} 18 18 re S\n` +
      [6, 10, 14].map(k => `${f(x + 4)} ${f(y + k)} m ${f(x + 16)} ${f(y + k)} l S`).join('\n')
    d.AP = { N: form(doc, { x, y, w: 20, h: 20 }, content) }
    d.Open = PDFBool.False
  } else if (a.kind === 'ink') {
    d.Subtype = 'Ink'; d.InkList = a.paths.map(p => p.map(Number)); d.BS = { W: a.width, S: 'S' }
    const content = `${col} RG ${f(a.width)} w 1 J 1 j\n` + a.paths.map(p => {
      let s = `${f(p[0])} ${f(p[1])} m `
      if (p.length <= 2) s += `${f(p[0] + 0.01)} ${f(p[1])} l `
      for (let i = 2; i + 1 < p.length; i += 2) s += `${f(p[i])} ${f(p[i + 1])} l `
      return s + 'S'
    }).join('\n')
    d.AP = { N: form(doc, box, content) }
  } else if (a.kind === 'text') {
    d.Subtype = 'FreeText'; d.Contents = PDFHexString.fromText(a.text)
    d.DA = PDFString.of(`${col} rg /Helv ${f(a.size)} Tf`)
    delete d.C
    const font = fonts.helv ??= await doc.embedFont(StandardFonts.Helvetica)
    const ok = new Set(font.getCharacterSet())
    const clean = (s: string) => [...s].map(ch => ok.has(ch.codePointAt(0)!) ? ch : WIN.test(ch) ? ch : '?').join('')
    const maxW = Math.max(10, a.rect.w - 4), lines: string[] = []
    for (const para of clean(a.text).split(/\r?\n/)) {
      let cur = ''
      for (const word of para.split(' ')) {
        const tryLine = cur ? cur + ' ' + word : word
        if (cur && font.widthOfTextAtSize(tryLine, a.size) > maxW) { lines.push(cur); cur = word } else cur = tryLine
      }
      lines.push(cur)
    }
    const lead = a.size * 1.2
    const content = `BT ${col} rg /Helv ${f(a.size)} Tf ${f(lead)} TL ${f(a.rect.x + 2)} ${f(a.rect.y + a.rect.h - a.size - 1)} Td\n` +
      lines.map(l => `${font.encodeText(l).toString()} Tj T*`).join('\n') + '\nET'
    d.AP = { N: form(doc, a.rect, content, { Font: { Helv: font.ref } }) }
  }
  addTo(doc, page, ctx.obj(d as never) as unknown as PDFDict)
}

/** Zeichnet ein Feld neu. pdf-lib schriebe Passwörter im Klartext und bei Auswahllisten den Exportwert statt des angezeigten Texts. */
export function drawField(fld: PDFField, font: PDFFont): void {
  const d = fld.acroField.dict, V = PDFName.of('V'), old = d.get(V)
  const label = (v: string) => { const o = (fld as PDFDropdown).acroField.getOptions().find(x => x.value.decodeText() === v); return o?.display?.decodeText() ?? v }
  let show: string | string[] | undefined
  if (fld instanceof PDFTextField && fld.isPassword()) show = '*'.repeat([...fld.getText() ?? ''].length)
  else if (fld instanceof PDFDropdown) { const v = fld.getSelected()[0]; if (v !== undefined) show = label(v) }
  else if (fld instanceof PDFOptionList) show = fld.getSelected().map(label)
  if (show !== undefined) d.set(V, typeof show === 'string' ? PDFHexString.fromText(show) : d.context.obj(show.map(x => PDFHexString.fromText(x))))
  // pdf-lib beginnt eine Liste immer oben: Ist sie länger als ihr Rahmen, ab der ausgewählten Zeile zeichnen
  const O = PDFName.of('Opt'), all = fld instanceof PDFOptionList ? d.context.lookup(d.get(O)) : undefined, rawOpt = d.get(O)
  if (fld instanceof PDFOptionList && all instanceof PDFArray) {
    const af = fld.acroField, w = af.getWidgets()[0], size = parseFloat(/([\d.]+)\s+Tf/.exec(w?.getDefaultAppearance() ?? af.getDefaultAppearance() ?? '')?.[1] ?? '0')
    const rows = size > 0 && w ? Math.max(1, Math.floor((w.getRectangle().height - 2 * (w.getBorderStyle()?.getWidth() ?? 0) - 2) / (font.heightAtSize(size) * 1.2))) : all.size()
    const T = d.context.lookup(d.get(PDFName.of('TI'))), first = T instanceof PDFNumber ? Math.max(0, Math.min(T.asNumber(), all.size() - 1)) : 0
    const sel = fld.getSelected(), i = af.getOptions().findIndex(o => sel.includes(o.value.decodeText()) || sel.includes(o.display?.decodeText() ?? ''))
    const from = i >= 0 && (i < first || i >= first + rows) ? Math.max(0, Math.min(i, all.size() - rows)) : first
    if (from) { d.set(O, d.context.obj(all.asArray().slice(from))); d.set(PDFName.of('TI'), PDFNumber.of(from)) } else d.delete(PDFName.of('TI'))
  }
  try { fld.defaultUpdateAppearances(font) } finally { if (show !== undefined) { if (old) d.set(V, old); else d.delete(V) } if (rawOpt) d.set(O, rawOpt) }
  // Ohne Rahmen und Füllung lässt pdf-lib deren Pfad offen stehen; er geriete in die folgende Beschneidung
  for (const w of fld.acroField.getWidgets()) {
    const ops = (w.getAppearances()?.normal as unknown as { operators?: PDFOperator[] } | undefined)?.operators
    if (ops) for (let i = ops.length - 1; i > 0; i--) if (String(ops[i]) === 'Q' && String(ops[i - 1]) === 'h') ops.splice(i, 0, endPath())
  }
}

function setForms(doc: PDFDocument, values: Edits['forms']) {
  const names = Object.keys(values)
  if (!names.length) return
  const fm = doc.getForm()
  const redo = new Set<string>()
  let loose = false
  for (const name of names) {
    const fld = fm.getFieldMaybe(name), v = values[name]
    if (!fld) continue
    try {
      if (fld instanceof PDFTextField) { const s = String(v); fld.acroField.dict.delete(PDFName.of('RV')); if (s) fld.setText(s); else fld.setText(undefined) }
      else if (fld instanceof PDFCheckBox) { if (v === true || v === 'true') fld.check(); else fld.uncheck() }
      else if (fld instanceof PDFRadioGroup) {
        // pdf.js nennt den Zustand des Knopfs, pdf-lib erwartet den Exportwert
        const on = fld.acroField.getOnValues().find(x => x.decodeText() === String(v))
        if (on) fld.acroField.setValue(on); else if (v) fld.select(String(v)); else fld.clear()
      }
      else if (fld instanceof PDFDropdown || fld instanceof PDFOptionList) { if (v) fld.select(String(v)); else fld.clear() }
    } catch {
      if (fld instanceof PDFRadioGroup || fld instanceof PDFCheckBox) continue
      // Wert, den das Feld so nicht annimmt (Exportwert einer Liste, Länge): direkt setzen
      try { fld.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(String(v))); fld.acroField.dict.delete(PDFName.of('I')); redo.add(name) } catch { /* Feld bleibt */ }
    }
  }
  for (const fld of fm.getFields()) {
    try { if (fld.needsAppearancesUpdate() || redo.has(fld.getName())) drawField(fld, fm.getDefaultFont()) } catch {
      loose = true
      // Die alte Darstellung zeigte noch den vorigen Wert
      if (names.includes(fld.getName())) for (const w of fld.acroField.getWidgets()) w.dict.delete(PDFName.of('AP'))
    }
  }
  if (loose) fm.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True)
}

/** Datei mit allen Änderungen; wirft bei verschlüsselten oder beschädigten Dateien */
export async function applyEdits(orig: Uint8Array, e: Edits): Promise<Uint8Array> {
  const doc = markPages(fixPages(await PDFDocument.load(orig, { updateMetadata: false })))
  const own = doc.getPages(), count = own.length
  const others = await Promise.all(e.others.map(async b => markPages(fixPages(await PDFDocument.load(b, { updateMetadata: false })))))
  // Gebrauchte Seiten der angehängten Dokumente einmal kopieren
  const copied = new Map<string, PDFPage>()
  for (let k = 0; k < others.length; k++) {
    const need = [...new Set(e.pages.filter(p => p.doc === k + 1).map(p => p.page))].sort((a, b) => a - b)
    const got = need.length ? await doc.copyPages(others[k], need) : []
    need.forEach((n, i) => copied.set(`${k + 1}:${n}`, got[i]))
  }
  // [feature:pdfpages2]
  // Eine Seite, die mehrfach in der Liste steht (Duplizieren), bekommt für jedes weitere Vorkommen eine eigene Kopie
  const dups = await dupPages(doc, others, e.pages)
  const pageOf = (p: PageRef) => dups.get(p.id) ?? (p.doc === 0 ? own[p.page] : copied.get(`${p.doc}:${p.page}`)!)
  // [feature:pdfpages2:else]
  // const pageOf = (p: PageRef) => p.doc === 0 ? own[p.page] : copied.get(`${p.doc}:${p.page}`)!
  // [/feature:pdfpages2]
  const byId = new Map(e.pages.map(p => [p.id, p]))
  // Anmerkungen der Datei entfernen
  for (const rm of e.removed) {
    const list = own[rm.page]?.node.Annots()
    if (!list) continue
    for (let i = list.size() - 1; i >= 0; i--) { const x = list.get(i); if (x && 'objectNumber' in (x as object) && refId(x as PDFRef) === rm.id) list.remove(i) }
  }
  setForms(doc, e.forms)
  const fonts: Fonts = {}, author = e.author || 'dmOffice'
  for (const a of e.annots) { const p = byId.get(a.page); if (p) await annotate(doc, pageOf(p), a, author, fonts) }
  if (e.flatten) flattenAnnots(doc, e.pages.map(pageOf)) // [feature:pdfannot2]
  for (const p of e.pages) { const pg = pageOf(p); if (p.rot) pg.setRotation(degrees(turn(pg.getRotation().angle, p.rot))) }
  // Reihenfolge: alle Seiten heraus, die gewünschten in der gewünschten Reihenfolge wieder hinein
  // Größe, Drehung und Ressourcen können an einem Zwischenknoten stehen, der dabei entfällt
  const top = doc.context.lookup(doc.catalog.get(PDFName.of('Pages')))
  for (const p of own) if (doc.context.lookup(p.node.get(PDFName.of('Parent'))) !== top) for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    const name = PDFName.of(k)
    try { const v = p.node.has(name) ? undefined : p.node.getInheritableAttribute(name); if (v) p.node.set(name, v) } catch { /* defekter Seitenbaum */ }
  }
  for (let i = count - 1; i >= 0; i--) doc.removePage(i)
  for (const p of e.pages) doc.addPage(pageOf(p))
  // [feature:pdfview]
  if (e.outline) { const now = doc.getPages(); writeOutline(doc, e.outline, new Map(e.pages.map((p, i) => [p.id, now[i].ref]))) }
  // [/feature:pdfview]
  await doc.flush()
  // [feature:pdfpages2]
  collect(doc, { part: e.part, copied: [...copied.values(), ...dups.values()] })
  // [feature:pdfpages2:else]
  // collect(doc, { part: e.part, copied: [...copied.values()] })
  // [/feature:pdfpages2]
  return doc.save({ updateFieldAppearances: false })
}

/** Anzahl der Seiten einer Datei */
export async function pageCountOf(bytes: Uint8Array): Promise<number> {
  return fixPages(await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount()
}
// [/feature:pdfedit]
