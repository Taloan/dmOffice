// Dateien neben einer vorhandenen anlegen, ohne eine andere zu überschreiben.
/** Grenze von /api/files/save */
export const MAX_SAVE = 20 * 1024 * 1024
/** Unter dem ersten freien Namen speichern: „Liste.dmtable“, „Liste (2).dmtable“ … taken: Fehler bedeutet, dass es den Namen schon gibt */
export async function saveNew(base: string, ext: string, save: (path: string, create: true) => Promise<unknown>, taken: (e: unknown) => boolean): Promise<string> {
  for (let i = 1; ; i++) {
    const path = base + (i > 1 ? ` (${i})` : '') + ext
    try { await save(path, true); return path } catch (e) { if (!taken(e) || i >= 99) throw e }
  }
}
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
