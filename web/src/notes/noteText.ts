import { api } from '../api'

/** Titel und Text einer Notiz ohne Formatierung, für Termin, Aufgabe und E-Mail aus einer Notiz. */
export async function noteText(id: number, base = '/api/notes'): Promise<{ title: string; text: string }> {
  const n = await api.get<{ title: string; blocks: string[] }>(`${base}/${id}`)
  const doc = new DOMParser().parseFromString(n.blocks.join('\n'), 'text/html')
  doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'))
  doc.querySelectorAll('p,div,li,h1,h2,h3,h4,tr').forEach(b => b.append('\n'))
  return { title: n.title, text: (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim() }
}
