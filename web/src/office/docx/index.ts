// Word-Dateien in ein Dokument umwandeln und zurück. Läuft ganz im Browser, auch ohne HTTPS.
//
// Öffnen:    const { text, notes } = await importDocx(bytes, { readImage })   → text als neue .dmdoc speichern, das Original bleibt.
//            notes dem Benutzer zeigen (noteText), bei Fehlern docxErrorText(e, lang).
// Speichern: const { data, notes } = await exportDocx({ doc, files }, { lang, blocks })
import { SheetError } from '../xlsx/notes.ts'
import { DocxError, LIMITS } from './notes.ts'
import { type ImportedDoc, type ImportOptions, readDocx } from './read.ts'
import { writeDocx } from './write.ts'
import { odfKind } from '../odf/zip.ts' // [feature:odf]
import { readOdt } from '../odf/odtRead.ts' // [feature:odf]

export { DocxError, docxErrorText, type Note, type NoteKind, noteText } from './notes.ts'
export type { ImportedDoc, ImportOptions } from './read.ts'
export type { ExportOptions, WordCell, WordEdge, WordEdges, WordTable } from './write.ts'
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
// [feature:odf]
export const canImport = (name: string) => /\.(docx|docm|dotx|dotm|odt|ott)$/i.test(name)
// [feature:odf:else]
// export const canImport = (name: string) => /\.(docx|docm|dotx|dotm)$/i.test(name)
// [/feature:odf]

/** Wirft DocxError. */
export async function importDocx(data: Uint8Array, o: ImportOptions = {}): Promise<ImportedDoc> {
  if (data.length > (o.limits ?? LIMITS).file) throw new DocxError('tooBig')
  try {
    if (data[0] === 0x50 && data[1] === 0x4B && odfKind(data) === 'odt') return await readOdt(data, o) // [feature:odf]
    if (data[0] === 0x50 && data[1] === 0x4B) return await readDocx(data, o)
    // Altes Verbundformat: mit Passwort geschütztes .docx oder .doc
    if (data[0] === 0xD0 && data[1] === 0xCF) throw new DocxError(contains(data, 'EncryptedPackage') ? 'password' : 'oldFormat')
    throw new DocxError(/^\s*\{\\rtf|^\s*<(!doctype|html|\?xml)/i.test(new TextDecoder().decode(data.subarray(0, 200))) ? 'oldFormat' : 'broken')
  } catch (e) { throw e instanceof DocxError ? e : new DocxError(e instanceof SheetError ? e.code : 'broken') }
}
const contains = (d: Uint8Array, s: string) => new TextDecoder('latin1').decode(d).includes([...s].join('\0'))

export const exportDocx = writeDocx
export { writeOdt as exportOdt } from '../odf/odtWrite.ts' // [feature:odf]
