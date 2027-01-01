// [feature:pdfedit]
// PDF-Editor: pdf.js einbinden (Darstellung, Textebene, Anmerkungen lesen). Der Worker und die Schriften kommen vom eigenen Server (Adresse /pdfjs/, siehe vite.config.ts).
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { type TextItem, textItems } from './model.ts'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
export type { PDFDocumentProxy, PDFPageProxy }
export { pdfjs }

/**
 * Öffnet die Bytes; pdf.js übernimmt den Puffer, daher eine Kopie. JPEG 2000 (häufig in Scans) entpackt die reine JavaScript-Ausgabe von OpenJPEG:
 * Die Inhaltsrichtlinie des Servers erlaubt kein WebAssembly; ohne wasmUrl fehlen solche Bilder ganz. Schriften und Zeichensätze lädt weiter die Seite, nicht der Worker.
 */
export const openPdf = (bytes: Uint8Array): Promise<PDFDocumentProxy> =>
  pdfjs.getDocument({ data: bytes.slice(), cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', useWasm: false, useWorkerFetch: false, isEvalSupported: false, enableXfa: false }).promise

/** Text einer Seite mit Lage in PDF-Koordinaten */
export async function textOf(page: PDFPageProxy): Promise<TextItem[]> {
  const c = await page.getTextContent()
  return textItems(c.items, c.styles)
}

/** Kennung zu einer Anmerkung der Datei: Seite und Kennung wie von pdf.js */
export interface Existing { id: string; subtype: string; rect: [number, number, number, number]; contents?: string; color?: [number, number, number] | null }
export async function existingOf(page: PDFPageProxy): Promise<Existing[]> {
  const list = await page.getAnnotations({ intent: 'display' })
  return list.filter(a => a.id && !['Widget', 'Link', 'Popup'].includes(a.subtype)).map(a => ({
    id: a.id as string, subtype: a.subtype as string, rect: a.rect as [number, number, number, number], contents: a.contentsObj?.str || a.contents || undefined,
    color: a.color ? [a.color[0], a.color[1], a.color[2]] : null,
  }))
}
export interface Widget {
  id: string; name: string; rect: [number, number, number, number]; type: 'text' | 'check' | 'radio' | 'choice'; value: string; readOnly: boolean
  multiLine?: boolean; export?: string; options?: { value: string; label: string }[]; combo?: boolean; maxLen?: number; /** eigene Drehung des Feldes in Grad, gegen den Uhrzeigersinn */ rot: number
}
export async function widgetsOf(page: PDFPageProxy): Promise<Widget[]> {
  const list = await page.getAnnotations({ intent: 'display' })
  const out: Widget[] = []
  for (const a of list) {
    if (a.subtype !== 'Widget' || !a.fieldName) continue
    const base = { id: a.id as string, name: a.fieldName as string, rect: a.rect as [number, number, number, number], readOnly: !!a.readOnly || !!a.hidden, rot: Number(a.rotation) || 0 }
    if (a.fieldType === 'Tx') out.push({ ...base, type: 'text', value: Array.isArray(a.fieldValue) ? a.fieldValue.join('\n') : String(a.fieldValue ?? ''), multiLine: !!a.multiLine, maxLen: a.maxLen || undefined })
    else if (a.fieldType === 'Btn' && a.checkBox) out.push({ ...base, type: 'check', value: a.fieldValue && a.fieldValue !== 'Off' ? 'true' : '', export: String(a.exportValue ?? '') })
    else if (a.fieldType === 'Btn' && a.radioButton) out.push({ ...base, type: 'radio', value: a.fieldValue && a.fieldValue !== 'Off' ? String(a.fieldValue) : '', export: String(a.buttonValue ?? '') })
    else if (a.fieldType === 'Ch') out.push({ ...base, type: 'choice', combo: !!a.combo, value: Array.isArray(a.fieldValue) ? String(a.fieldValue[0] ?? '') : String(a.fieldValue ?? ''), options: (a.options ?? []).map((o: { exportValue: string; displayValue: string }) => ({ value: o.exportValue, label: o.displayValue })) })
  }
  return out
}
// [/feature:pdfedit]
// [feature:pdfview]
// PDF-Editor Ansicht: Gliederung, Links, Anmerkungsliste und Dateianhänge der Datei
import type { FileAnnot, OutlineRaw } from './view.ts'

type DestArr = unknown[]
/** Ziel (Name oder Feld) → Seitennummer ab 0 und Höhe auf der Seite (null, wenn nicht angegeben) */
export async function destOf(doc: PDFDocumentProxy, dest: unknown): Promise<{ page: number; y: number | null } | null> {
  try {
    let d = dest
    if (typeof d === 'string') d = await doc.getDestination(d)
    if (!Array.isArray(d) || !d.length) return null
    const a = d as DestArr, ref = a[0]
    const page = typeof ref === 'number' ? ref : ref && typeof ref === 'object' ? await doc.getPageIndex(ref as never) : -1
    if (!Number.isInteger(page) || page < 0) return null
    const kind = (a[1] as { name?: string } | undefined)?.name
    const y = kind === 'XYZ' ? a[3] : kind === 'FitH' || kind === 'FitBH' ? a[2] : null
    return { page, y: typeof y === 'number' ? y : null }
  } catch { return null }
}

/** Lesezeichen der Datei, Ziele schon als Seitennummer */
export async function pdfOutlineOf(doc: PDFDocumentProxy): Promise<OutlineRaw[]> {
  type Item = { title: string; dest: unknown; url: string | null; count?: number; items: Item[] }
  const conv = async (list: Item[], depth: number): Promise<OutlineRaw[]> => {
    const out: OutlineRaw[] = []
    for (const it of list) {
      const d = it.dest ? await destOf(doc, it.dest) : null
      out.push({ title: it.title || '', page: d?.page ?? null, y: d?.y ?? null, url: !d && it.url ? it.url : undefined, open: !(it.count !== undefined && it.count < 0), items: depth < 12 ? await conv(it.items ?? [], depth + 1) : [] })
    }
    return out
  }
  try { return await conv(((await doc.getOutline()) ?? []) as Item[], 0) } catch { return [] }
}

export interface Link { rect: [number, number, number, number]; url?: string; dest?: unknown }
export async function pdfLinksOf(page: PDFPageProxy): Promise<Link[]> {
  const list = await page.getAnnotations({ intent: 'display' })
  return list.filter(a => a.subtype === 'Link' && (a.url || a.dest)).map(a => ({ rect: a.rect as [number, number, number, number], url: a.url || undefined, dest: a.dest || undefined }))
}

/** Alle Anmerkungen der Datei (ohne Felder, Links und Popups) mit Verfasser und Zeit; dazu die Anhänge, die an Anmerkungen hängen */
export async function annotsOfFile(doc: PDFDocumentProxy): Promise<{ list: FileAnnot[]; files: Attachment[] }> {
  const list: FileAnnot[] = [], files: Attachment[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    let anns: Awaited<ReturnType<PDFPageProxy['getAnnotations']>> = []
    try { anns = await (await doc.getPage(i)).getAnnotations({ intent: 'display' }) } catch { continue }
    for (const a of anns) {
      if (!a.id || ['Widget', 'Link', 'Popup'].includes(a.subtype)) continue
      const file = a.file as { filename?: string; content?: Uint8Array } | undefined
      list.push({ id: a.id as string, page: i - 1, subtype: a.subtype as string, y: (a.rect as number[])[3], contents: a.contentsObj?.str || a.contents || undefined, author: a.titleObj?.str || undefined, date: a.modificationDate || undefined, file: file ? { name: file.filename ?? '' } : undefined })
      if (file?.content) files.push({ name: file.filename || 'Anhang', content: file.content, page: i - 1 })
    }
  }
  return { list, files }
}
export interface Attachment { name: string; content: Uint8Array; page?: number }
export async function attachmentsOf(doc: PDFDocumentProxy): Promise<Attachment[]> {
  try {
    const got = (await doc.getAttachments()) as Record<string, { filename: string; content: Uint8Array }> | null
    return got ? Object.values(got).map(x => ({ name: x.filename, content: x.content })) : []
  } catch { return [] }
}
// [/feature:pdfview]
