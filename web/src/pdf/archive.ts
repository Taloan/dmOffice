// [feature:pdfarchive]
// PDF/A-Kennzeichnung einer PDF: Stufe aus den Metadaten (XMP). Die Angabe stammt vom erzeugenden Programm; ob die Datei die Norm einhält, wird nicht geprüft.

const NS = 'http://www.aiim.org/pdfa/ns/id/'

/** „PDF/A-3b“ aus dem XMP-Text; '' ohne Kennzeichnung. Part und Stufe stehen je nach Programm als Element oder als Attribut */
export function pdfaLabel(xmp: string | null | undefined): string {
  if (!xmp) return ''
  // Das Kürzel des Namensraums ist frei wählbar, üblich ist pdfaid
  const prefix = [...xmp.matchAll(/xmlns:([\w.-]+)\s*=\s*["']([^"']*)["']/g)].find(m => m[2].trim() === NS)?.[1]
  if (!prefix) return ''
  const p = prefix.replace(/[.-]/g, '\\$&')
  const value = (name: string, form: string) =>
    (new RegExp(`<${p}:${name}(?:\\s[^>]*)?>\\s*(${form})\\s*</${p}:${name}\\s*>`, 'i').exec(xmp) ?? new RegExp(`\\s${p}:${name}\\s*=\\s*["']\\s*(${form})\\s*["']`, 'i').exec(xmp))?.[1] ?? ''
  const part = value('part', '[1-9]')
  return part && `PDF/A-${part}${value('conformance', '[a-z]').toLowerCase()}`
}
// [/feature:pdfarchive]
