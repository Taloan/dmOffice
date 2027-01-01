// Zwischenablage der Tabelle beim Einfügen: Strg+V bekommt ein Ereignis, der Knopf fragt den Browser. Ab hier ist beides derselbe Weg.
import type { Lang } from './formula.ts'
import type { Clip } from './grid.ts'
import { type HtmlTable, readHtmlTable } from './htmlTable.ts'

export interface ClipData { text: string; html: string }

/** Zellen aus einer anderen dmOffice-Tabelle (own) oder eine gewöhnliche Tabelle aus dem HTML; beide null: Es gilt der Text */
export function cellsIn(d: ClipData, read: ((html: string) => Clip | null) | undefined, max: number, lang: Lang = 'de', table = readHtmlTable): { own: Clip | null; table: HtmlTable | null } {
  const own = d.html && read?.(d.html) || null, all = d.html ? table(d.html, d.text, max, undefined, lang, read) : null
  // Steht neben der rechnenden Tabelle noch etwas (ganzes Dokument kopiert), gilt der ganze Inhalt
  return own && !(all && all.size[0] > own.cells.length) ? { own, table: null } : { own: null, table: all }
}

type Items = { types: readonly string[]; getType(type: string): Promise<Blob> }[]
/** Inhalt über den Knopf holen. Text und HTML ungekürzt wie bei Strg+V: Der Browser strich sonst den Stilblock, in dem Excel Farben, Schrift und Rahmen angibt */
export async function readClipboard(from: { read(o?: { unsanitized?: string[] }): Promise<Items> }): Promise<ClipData & { files: { type: string; blob: Blob }[] }> {
  let items: Items
  try { items = await from.read({ unsanitized: ['text/html'] }) }
  // Nicht freigegeben: kein zweites Mal fragen. Sonst kennt der Browser die Angabe nicht
  catch (e) { if ((e as Error)?.name === 'NotAllowedError') throw e; items = await from.read() }
  const out = { text: '', html: '', files: [] as { type: string; blob: Blob }[] }
  for (const i of items) for (const type of i.types) {
    const blob = await i.getType(type)
    if (type.startsWith('image/')) out.files.push({ type, blob }); else if (type === 'text/plain') out.text ||= await blob.text(); else if (type === 'text/html') out.html ||= await blob.text()
  }
  return out
}
