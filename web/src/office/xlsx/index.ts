// Excel- und CSV-Dateien in eine Tabelle umwandeln und zurück. Läuft ganz im Browser, auch ohne HTTPS.
//
// Öffnen:    const { table, notes } = await importSheet(dateiname, bytes, lang)   → als neue .dmtable speichern, das Original bleibt.
//            notes dem Benutzer zeigen (noteText), bei Fehlern sheetErrorText(e, lang).
// Speichern: const { data, notes } = await exportXlsx(table, values)   bzw.   exportCsv(table, blattId, lang)
import type { Lang } from '../formula.ts'
import { decodeText, readCsv, writeCsv } from './csv.ts'
import { type Limits, LIMITS, SheetError } from './notes.ts'
import { type Imported, readXlsx } from './read.ts'
import { writeXlsx } from './write.ts'
import { odfKind } from '../odf/zip.ts' // [feature:odf]
import { readOds } from '../odf/odsRead.ts' // [feature:odf]

export { type Note, type NoteKind, noteText, SheetError, sheetErrorText } from './notes.ts'
export type { Imported } from './read.ts'
export { XLSX_MIME, canImport } from './notes.ts'

/** lang: Sprache der neuen Tabelle und Vorgabe für Zahlen in CSV. Wirft SheetError. */
// [feature:xlsxprint]
/** keepPrint: Druckeinstellungen und Gliederung in die Tabelle übernehmen (Schalter xlsxprint) */
export async function importSheet(name: string, data: Uint8Array, lang: Lang, limits: Limits = LIMITS, keepPrint = false): Promise<Imported> {
// [feature:xlsxprint:else]
// export async function importSheet(name: string, data: Uint8Array, lang: Lang, limits: Limits = LIMITS): Promise<Imported> {
// [/feature:xlsxprint]
  if (data.length > limits.file) throw new SheetError('tooBig')
  try {
    // [feature:odf]
    if (data[0] === 0x50 && data[1] === 0x4B && (odfKind(data) === 'ods' || /\.(ods|ots)$/i.test(name))) return await readOds(data, lang, limits)
    // [/feature:odf]
    if (data[0] === 0x50 && data[1] === 0x4B) return await readXlsx(data, lang, limits, keepPrint) // [feature:xlsxprint]
    // Altes Verbundformat: mit Passwort geschütztes .xlsx oder .xls
    if (data[0] === 0xD0 && data[1] === 0xCF) throw new SheetError(contains(data, 'EncryptedPackage') ? 'password' : 'oldFormat')
    if (!/\.(csv|tsv|txt)$/i.test(name)) throw new SheetError(/\.(xlsx|xlsm|xltx|xltm)$/i.test(name) ? 'broken' : 'oldFormat')
    return readCsv(data, name.replace(/^.*\//, '').replace(/\.[^.]*$/, '').slice(0, 60) || 'CSV', lang, limits)
  } catch (e) { throw e instanceof SheetError ? e : new SheetError('broken') }
}
const contains = (d: Uint8Array, s: string) => new TextDecoder('latin1').decode(d).includes([...s].join('\0'))

export const exportXlsx = writeXlsx
export const exportCsv = writeCsv
export { writeOds as exportOds } from '../odf/odsWrite.ts' // [feature:odf]
export { decodeText }
