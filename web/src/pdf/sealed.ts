// [feature:pdfprotect]
import type { PdfIO } from './io'

/** Der Editor arbeitet mit der entschlüsselten Datei; jede PDF, die er herausgibt, bekommt mit seal ihren Schutz wieder. Andere Dateien (file) bleiben ungeschützt */
export const sealedIO = (raw: PdfIO, seal: (data: Uint8Array) => Promise<Uint8Array>): PdfIO => ({
  ...raw,
  write: async (data, etag) => raw.write(await seal(data), etag),
  beside: async (extra, data) => raw.beside(extra, await seal(data)),
  pdfAt: raw.pdfAt && (async (folder, name, data, from) => raw.pdfAt!(folder, name, await seal(data), from)), // [feature:pdfconvert]
})
// [/feature:pdfprotect]
