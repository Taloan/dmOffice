// Dateiformat .dmdoc: eine JSON-Datei mit Text und allen Bildern.
//   { format: 'dmdoc', version: 1 bis 3 (docJson), doc: <Dokument nach schema.ts>, files: { <nummer>: { name, mime, data: <base64> } } }
import type { Node, Schema } from 'prosemirror-model'
import { IMAGE_TYPES } from '../images.ts'
import { schema } from './schema.ts'

export interface DocFile { name: string; mime: string; data: string }
export type Files = Record<string, DocFile>
export interface Doc { doc: Node; files: Files }

/** Grenze von /api/files/save */
export const MAX_BYTES = 20 * 1024 * 1024
export { IMAGE_TYPES, newFileId } from '../images.ts'
const ID = /^[a-z0-9]{4,40}$/

/** Aus der Datei oder von einem anderen Gerät */
export const okFile = (id: string, f: any): f is DocFile => ID.test(id) && typeof f?.name === 'string' && IMAGE_TYPES.includes(f.mime) && typeof f.data === 'string' && !(f.data.length % 4) && /^[A-Za-z0-9+/]*={0,2}$/.test(f.data)

export const emptyDoc = (): Doc => ({ doc: schema.node('doc', null, [schema.node('paragraph')]), files: {} })

// ---------------- Dateiversion ----------------

type Kind = 'nodes' | 'marks'
interface Json { type: string; attrs?: Record<string, unknown>; content?: Json[]; marks?: Json[]; text?: string }
const BLOCK = ['align', 'indent', 'trk'], CELL = ['colspan', 'rowspan', 'colwidth', 'bg'], TRACK = ['id', 'by', 'at']
/** Was Dateiversion 1 kennt; diese Liste wächst nicht mehr. Ihre Attribute stehen immer in der Datei, auch mit Vorgabewert, damit vorhandene Dokumente Byte für Byte gleich bleiben.
 *  Alles, was im Schema dazukommt, steht nur bei Bedarf darin und ergibt Version 2. */
const FIRST: Record<Kind, Record<string, string[] | undefined>> = {
  nodes: {
    doc: ['page', 'head', 'foot', 'comments', 'headnum', 'track'], paragraph: BLOCK, title: BLOCK, heading: [...BLOCK, 'level'], quote: [], rule: [], page_break: [],
    bullet_list: [], ordered_list: ['order', 'numbering'], list_item: [], check_list: [], check_item: ['done'], table: [], table_row: [], table_cell: CELL, table_header: CELL,
    calc: ['id', 'table', 'priv', 'rows', 'cols', 'lines'], chartfig: ['kind', 'def', 'table', 'data', 'w', 'h'], toc: ['levels', 'entries'],
    value: ['table', 'cell'], footnote: ['text'], text: [], br: [], image: ['file', 'alt', 'width'],
  },
  marks: { comment: ['id'], ins: TRACK, del: TRACK, link: ['href'], font: ['name'], size: ['pt'], color: ['hex'], marker: ['hex'], bold: [], italic: [], underline: [], strike: [], sup: [], sub: [] },
}
const isNew = (kind: Kind, type: string, attr?: string) => { const known = FIRST[kind][type]; return !known || attr !== undefined && !known.includes(attr) }
/** Kennt das Schema mehr als Version 1? */
const grown = (s: Schema) => (['nodes', 'marks'] as const).some(kind => Object.values(s[kind]).some(x => isNew(kind, x.name) || Object.keys(x.spec.attrs ?? {}).some(a => isNew(kind, x.name, a))))

/** Dokument als JSON und die Dateiversion, die es braucht. Nur hier entscheidet sich die Version. */
export function docJson(doc: Node): { doc: Json; version: number } {
  const s = doc.type.schema, raw = doc.toJSON() as Json
  if (!grown(s)) return { doc: raw, version: 1 }
  let version = 1
  const lean = (kind: Kind, x: Json): Json => {
    if (isNew(kind, x.type)) version = 2
    const spec = s[kind][x.type].spec.attrs ?? {}, attrs = Object.entries(x.attrs ?? {}).filter(([k, v]) => {
      if (!isNew(kind, x.type, k)) return true
      if ('default' in spec[k] && JSON.stringify(v) === JSON.stringify(spec[k].default)) return false
      version = 2
      return true
    })
    return {
      type: x.type, ...(attrs.length ? { attrs: Object.fromEntries(attrs) } : {}), ...(x.content ? { content: x.content.map(n => lean('nodes', n)) } : {}),
      ...(x.marks ? { marks: x.marks.map(m => lean('marks', m)) } : {}), ...(x.text !== undefined ? { text: x.text } : {}),
    }
  }
  const out = lean('nodes', raw)
  return { doc: out, version }
}

const only = (x: object, keys: string[]) => Object.keys(x).every(k => keys.includes(k))
/** Steht im Dokument etwas, das diese Oberfläche nicht kennt? ProseMirror ließe es beim Lesen still weg, und das nächste Speichern löschte es. */
function foreign(kind: Kind, x: Json): boolean {
  const type = schema[kind][x.type], fields = kind === 'marks' ? [] : type === schema.nodes.text ? ['marks', 'text'] : ['marks', 'content']
  // Zuerst der Inhalt: Unlesbares darin wirft auch dort, wo er nicht hingehört
  return !!x.content?.some(n => foreign('nodes', n)) || !!x.marks?.some(m => foreign('marks', m)) || !only(x, ['type', 'attrs', ...fields]) || !only(x.attrs ?? {}, Object.keys(type.spec.attrs ?? {}))
}

/** Datei lesen. Leerer Inhalt: neues Dokument. Wirft 'version' bei neuerem Format oder unbekannten Angaben, sonst 'format' - dann darf nichts gespeichert werden. */
export function readDoc(text: string): Doc {
  if (!text.trim()) return emptyDoc()
  let raw: any
  try { raw = JSON.parse(text) } catch { throw new Error('format') }
  if (!raw || typeof raw !== 'object' || raw.format !== 'dmdoc' || !Number.isInteger(raw.version) || raw.version < 1) throw new Error('format')
  if (raw.version > (grown(schema) ? 2 : 1)) throw new Error('version')
  const files: Files = {}
  if (raw.files !== undefined && (typeof raw.files !== 'object' || !raw.files || Array.isArray(raw.files))) throw new Error('format')
  for (const [id, f] of Object.entries<any>(raw.files ?? {})) {
    if (!okFile(id, f)) throw new Error('format')
    files[id] = { name: f.name, mime: f.mime, data: f.data }
  }
  let doc: Node, more = !only(raw, ['format', 'version', 'doc', 'files']) || Object.values<any>(raw.files ?? {}).some(f => !only(f, ['name', 'mime', 'data']))
  try { doc = schema.nodeFromJSON(raw.doc); doc.check(); more ||= foreign('nodes', raw.doc) } catch { throw new Error('format') }
  if (doc.type !== schema.topNodeType) throw new Error('format')
  if (more) throw new Error('version')
  return { doc, files }
}

export function usedFiles(doc: Node): Set<string> {
  const used = new Set<string>()
  doc.descendants(n => { if (n.type === schema.nodes.image) used.add(n.attrs.file) })
  return used
}

/** Geschrieben werden nur Bilder, die im Text noch vorkommen. */
export function writeDoc(d: Doc): string {
  const files: Files = {}
  for (const id of [...usedFiles(d.doc)].sort()) if (d.files[id]) files[id] = d.files[id]
  const { doc, version } = docJson(d.doc)
  return JSON.stringify({ format: 'dmdoc', version, doc, files })
}
export const byteSize = (text: string) => new TextEncoder().encode(text).length
/** Letzter Schritt beim Umwandeln: JSON prüfen und schreiben. over: zu groß wegen der Bilder oder schon ohne sie. Wirft, wenn das JSON nicht zum Schema passt. */
export function finishDoc(json: unknown, files: Files, max = MAX_BYTES): { doc: Doc; text: string; size: number; over: 'images' | 'text' | null } {
  const root = schema.nodeFromJSON(json as never)
  root.check()
  const doc: Doc = { doc: root, files }, text = writeDoc(doc), size = byteSize(text)
  return { doc, text, size, over: size <= max ? null : byteSize(writeDoc({ doc: root, files: {} })) > max ? 'text' : 'images' }
}

export function countText(doc: Node): { words: number; chars: number } {
  const text = doc.textBetween(0, doc.content.size, '\n', n => n.type === schema.nodes.br ? '\n' : ' ')
  return { words: (text.match(/[\p{L}\p{N}]+(?:[.,:'’\-–/][\p{L}\p{N}]+)*/gu) ?? []).length, chars: [...text.replace(/\n/g, '')].length }
}
