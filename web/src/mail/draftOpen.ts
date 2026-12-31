// Gespeicherten Entwurf wieder öffnen: Anhänge und eingebettete Bilder kommen aus der Mail ins Schreibfenster. Jedes Speichern legt
// den Entwurf neu ab und löscht den alten; ein bloßer Verweis auf den alten Entwurf ginge danach ins Leere.
import type { Message } from '../api'
import type { ComposeInit } from './Compose'

type DraftMail = Pick<Message, 'attachments' | 'html' | 'encrypted' | 'draftLinks'>

/** Adressen der Bilder, die als Teil einer Mail auf diesem Server liegen */
export const partImages = (html: string): string[] =>
  [...new Set([...html.matchAll(/<img\b[^>]*?\ssrc\s*=\s*"(\/api\/mail\/[^"/]+\/part\?[^"]*)"/gi)].map(m => m[1]))]

const dataUrl = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${blob.type};base64,${btoa(s)}`
}

async function load(url: string): Promise<Blob> {
  const r = await fetch(url, { credentials: 'same-origin' })
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`)
  return r.blob()
}

/** Inhalt eines Entwurfs fürs Schreibfenster. Fehlt etwas davon, gibt es einen Fehler: unvollständig geöffnet, ginge es beim Speichern verloren. */
export async function draftContent(m: DraftMail, attUrl: (index: number) => string, get = load): Promise<Pick<ComposeInit, 'html' | 'files' | 'linked' | 'stored'>> {
  let html = m.html
  for (const src of partImages(html)) {
    const blob = await get(src.replace(/&amp;/g, '&'))
    if (blob.type.startsWith('image/')) html = html.split(`"${src}"`).join(`"${await dataUrl(blob)}"`)
  }
  const files: File[] = []
  for (const a of m.attachments) files.push(new File([await get(attUrl(a.index))], a.name, { type: a.mime }))
  const links = m.draftLinks
  return {
    html, files, linked: files.filter(f => links?.uploads.includes(f.name)),
    stored: (links?.paths ?? []).map(x => ({ ...x, link: true })),
  }
}
