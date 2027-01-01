// Dokumente mit internen Spalten herunterladen oder anhängen: vorher fragen, Vorgabe ist die Datei ohne diese Spalten.
import { api, q } from '../../api'
import { lang, t } from '../../i18n'
import { askChoice } from '../../shell/context'
import type { Doc } from './format'
import { featureOn } from '../../api' // [feature:cellformat]
import { cellFormats } from '../table.ts' // [feature:cellformat]

export interface Found { path: string; doc: Doc }
/** Datei, die an die Stelle von path tritt */
export interface Copy { path: string; file: File }
const MIME = 'application/vnd.dmoffice.document+json'
const isDoc = (name: string) => /\.dmdoc$/i.test(name)
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
/** Interne Spalten aus einer neueren Version lassen sich hier nicht entfernen. Solche Dokumente gehen nicht ungefragt hinaus. Erkannt am Text wie auf dem Server (DocCopies.cs) */
const newer = (e: unknown, text: string) => (e as Error)?.message === 'version' && /"priv"\s*:\s*\[\s*\d/.test(text)
const refused = (name: string) => new Error(t('„{name}“ enthält interne Spalten und stammt aus einer neueren Version von dmOffice. Nach dem Neuladen der Seite lässt sich das Dokument weitergeben.', { name: nameOf(name) }))
const tools = async () => {
  const [{ readDoc, writeDoc }, { internalValues, hasPriv, publicDoc }, { look }] = await Promise.all([import('./format'), import('./calcTools'), import('./calc')])
  look.lang = lang
  cellFormats.on = featureOn('cellformat') // [feature:cellformat]
  return { readDoc, writeDoc, internalValues, hasPriv, publicDoc }
}

/** Stand ohne interne Spalten beim Server hinterlegen. Ohne ihn können Benutzer, die nur ansehen dürfen, das Dokument nicht öffnen. */
export async function keepPublic(path: string, etag: string, doc: Doc['doc']) {
  const { publicJson } = await import('./calcTools'), text = publicJson(doc)
  // Im Tresor und in fremden Ordnern ohne Schreibrecht nichts zu tun; sonst versucht es das nächste Speichern
  if (text) await api.post('/api/files/public-doc', { path, etag, public: text }).catch(() => {})
}
interface Audience { /** Namen: sehen auch die internen Spalten */ people: string[]; /** Jemand darf nur ansehen */ viewers: boolean }
/** ahead: Pfade von Dokumenten mit internen Spalten aus einer neueren Version, die sich hier nicht lesen lassen */
interface Internal { found: Found[]; ahead: string[] }
/** Dokumente mit internen Spalten in einer Auswahl, Ordner samt Inhalt, und wer sonst Zugriff darauf hat. Fehlende bereinigte Stände trägt das gleich nach. */
async function lookup(paths: string[]): Promise<Audience & Internal> {
  const r = await api.post<Audience & { paths: string[]; missing: string[] }>('/api/files/internal-docs', { paths })
  const found: Found[] = [], ahead: string[] = []
  if (r.paths.length) {
    const { readDoc, hasPriv } = await tools()
    for (const path of r.paths) {
      const etag = r.missing.includes(path) ? (await api.get<{ item: { etag: string } }>('/api/files/info?' + q({ path }))).item.etag : ''
      const text = await (await api.blob('/api/files/download?' + q({ path, inline: true }))).text()
      let doc: Doc
      // Unlesbares zeigt der Editor beim Öffnen
      try { doc = readDoc(text) } catch (e) { if (newer(e, text)) ahead.push(path); continue }
      if (etag) await keepPublic(path, etag, doc.doc)
      if (hasPriv(doc.doc)) found.push({ path, doc })
    }
  }
  return { people: r.people, viewers: r.viewers, found, ahead }
}
export const findInternal = async (paths: string[]): Promise<Internal> => { const { found, ahead } = await lookup(paths); return { found, ahead } }
/** Nach dem Ablegen (Verschieben, Kopieren, Hochladen): Hinweis, wenn andere im Ordner die internen Spalten sehen können. Leer: kein Hinweis */
export async function placedNote(paths: string[]): Promise<string> {
  const { people, found, ahead } = await lookup(paths), all = [...found, ...ahead.map(path => ({ path }))]
  if (!all.length || !people.length) return ''
  const names = people.slice(0, 5).join(', ')
  return t('In {name} gibt es interne Spalten. Im geteilten Ordner sind sie auch sichtbar für: {people}.', { name: namesOf(all), people: people.length > 5 ? t('{names} und {n} weitere', { names, n: people.length - 5 }) : names })
}
export const namesOf = (list: { path: string }[]) => {
  const names = list.slice(0, 5).map(x => `„${nameOf(x.path)}“`).join(', ')
  return list.length > 5 ? t('{names} und {n} weitere', { names, n: list.length - 5 }) : names
}
/** Hinweis auf Werte aus internen Spalten, die im Text stehen; leer: keine. copy: Es geht um eine Kopie ohne diese Spalten */
export async function valuesNote(list: Found[], copy: boolean): Promise<string> {
  const { internalValues } = await tools(), all = list.flatMap(x => internalValues(x.doc.doc))
  if (!all.length) return ''
  const values = all.slice(0, 5).join('; ') + (all.length > 5 ? ' …' : '')
  return all.length === 1 ? t('Im Text steht ein Wert aus einer internen Spalte: {values}.', { values }) + ' ' + (copy ? t('Er bleibt auch in der Kopie sichtbar.') : t('Er ist für alle sichtbar, die das Dokument öffnen.'))
    : t('Im Text stehen Werte aus internen Spalten: {values}.', { values }) + ' ' + (copy ? t('Sie bleiben auch in der Kopie sichtbar.') : t('Sie sind für alle sichtbar, die das Dokument öffnen.'))
}
/** Die geschlossene Rückfrage geht im Verlauf einen Eintrag zurück (shell/dialogs). Ein vorher begonnener Download per Formular würde dabei abgebrochen. */
async function settled(before: unknown) {
  for (let i = 0; i < 40 && history.state?.dmBack !== before; i++) await new Promise(r => setTimeout(r, 50))
  await new Promise(r => setTimeout(r, 50))
}
async function decide(found: Found[]): Promise<Copy[] | null> {
  if (!found.length) return []
  const note = await valuesNote(found, true)
  const back = history.state?.dmBack
  const how = await askChoice(t('Enthält interne Spalten'),
    t('In {name} gibt es interne Spalten. In einer Kopie ohne diese Spalten stehen Beträge, die daraus berechnet sind, als feste Werte.', { name: namesOf(found) }) + (note ? ' ' + note : ''),
    { value: 'public', label: t('Ohne interne Spalten') }, { value: 'full', label: t('Mit internen Spalten') })
  await settled(back)
  if (how !== 'public') return how && []
  const { writeDoc, publicDoc } = await tools()
  return found.map(x => ({ path: x.path, file: new File([writeDoc({ doc: publicDoc(x.doc.doc), files: x.doc.files })], nameOf(x.path).replace(/\.dmdoc$/i, '') + ` (${t('ohne interne Spalten')}).dmdoc`, { type: MIME }) }))
}
/** Vor dem Herunterladen oder Anhängen: Kopien, die statt der Originale mitgehen. Leer: alles unverändert; null: abgebrochen */
export async function outgoing(paths: string[]): Promise<Copy[] | null> {
  const { found, ahead } = await findInternal(paths)
  if (ahead.length) throw refused(ahead[0])
  return decide(found)
}

/** Ebenso für Dateien, die schon im Browser liegen (vom Gerät, frühere Version) */
export async function outgoingFiles(files: File[]): Promise<File[] | null> {
  const out: File[] = []
  for (const file of files) {
    if (!isDoc(file.name) || file.size > 20 * 1024 * 1024) { out.push(file); continue }
    const { readDoc, hasPriv } = await tools()
    const text = await file.text()
    let doc: Doc | null = null
    try { doc = readDoc(text) } catch (e) { if (newer(e, text)) throw refused(file.name) /* sonst kein lesbares Dokument: unverändert */ }
    const copies = doc && hasPriv(doc.doc) ? await decide([{ path: file.name, doc }]) : []
    if (!copies) return null
    out.push(copies[0]?.file ?? file)
  }
  return out
}
/** Weiterleiten: Anhänge der Mail, die als eigene Datei ohne interne Spalten mitgehen. index: Nummer des Anhangs; null: abgebrochen */
export async function outgoingAttachments(list: { index: number; name: string; size: number }[], url: (index: number) => string): Promise<{ index: number; file: File }[] | null> {
  const out: { index: number; file: File }[] = []
  for (const a of list.filter(a => isDoc(a.name) && a.size <= 20 * 1024 * 1024)) {
    const file = new File([await api.blob(url(a.index))], a.name, { type: MIME }), copy = await outgoingFiles([file])
    if (!copy) return null
    if (copy[0] !== file) out.push({ index: a.index, file: copy[0] })
  }
  return out
}
/** Namen der Anhänge mit internen Spalten (Mail als Anhang weiterleiten: Darin lässt sich nichts ersetzen) */
export async function internalAttachments(list: { index: number; name: string; size: number }[], url: (index: number) => string): Promise<string> {
  const { readDoc, hasPriv } = await tools(), names: string[] = []
  for (const a of list.filter(a => isDoc(a.name) && a.size <= 20 * 1024 * 1024)) {
    const text = await api.blob(url(a.index)).then(b => b.text(), () => '')
    try { if (hasPriv(readDoc(text).doc)) names.push(`„${a.name}“`) } catch (e) { if (newer(e, text)) names.push(`„${a.name}“`) /* sonst kein lesbares Dokument */ }
  }
  return names.join(', ')
}
/** Kopien an das Formular für den ZIP-Download hängen */
export function addCopies(form: HTMLFormElement, copies: Copy[]) {
  if (!copies.length) return
  form.enctype = 'multipart/form-data'
  for (const c of copies) {
    const of = document.createElement('input'), file = document.createElement('input'), data = new DataTransfer()
    of.type = 'hidden'; of.name = 'copyOf'; of.value = c.path
    data.items.add(c.file)
    file.type = 'file'; file.name = 'copy'; file.files = data.files
    form.append(of, file)
  }
}
