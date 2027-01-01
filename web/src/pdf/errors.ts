// [feature:pdfedit]
/** Beschädigte oder gar keine PDF? pdf.js nennt das im Namen des Fehlers, pdf-lib nur in einer englischen Meldung */
export const brokenPdf = (e: unknown): boolean => {
  const { name = '', message = '' } = (e ?? {}) as { name?: string; message?: string }
  return /^(InvalidPDF|FormatError|XRefEntry|XRefParse|MissingPDF)/.test(name) || /^Failed to parse|No PDF header|Invalid PDF|PDF file is empty|^Expected instance of PDF|^Trying to parse invalid object|^Missing PDF/i.test(message)
}
// [/feature:pdfedit]
