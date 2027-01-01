// Gemeinsame Hilfen der Tests zu den Dokument-Funktionen
import assert from 'node:assert/strict'
import { exportDocx, importDocx } from '../src/office/docx/index.ts'
import { readDoc, writeDoc, type Files } from '../src/office/doc/format.ts'
import { schema } from '../src/office/doc/schema.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

export type J = any
export const p = (...c: J[]): J => ({ type: 'paragraph', attrs: { align: null, indent: 0 }, ...(c.length ? { content: c } : {}) })
export const t = (text: string, ...m: J[]): J => ({ type: 'text', text, ...(m.length ? { marks: m.map(x => typeof x === 'string' ? { type: x } : x) } : {}) })
export const h = (level: number, ...c: J[]): J => ({ type: 'heading', attrs: { align: null, indent: 0, level }, content: c })
export const make = (content: J[], attrs: J = {}, files: Files = {}) => { const doc = schema.nodeFromJSON({ type: 'doc', ...(Object.keys(attrs).length ? { attrs } : {}), content }); doc.check(); return { doc, files } }
export const legacy = <T>(f: () => Promise<T>): Promise<T> => f()
export const bare = (n: J): J => n
export const plain = (n: J): J => bare(JSON.parse(JSON.stringify(n, (k, v) => k === 'file' ? 'bild' : v)))
/** dmdoc → Word → dmdoc */
export async function round(content: J[], attrs: J = {}, files: Files = {}) {
  const d = make(content, attrs, files), out = await exportDocx(d), back = await importDocx(out.data)
  const again = readDoc(back.text)
  return { back, out, again, json: plain(again.doc.toJSON()), content: plain(again.doc.toJSON()).content, attrs: again.doc.attrs as J, kinds: back.notes.map(n => n.k) }
}
/** Teil der Word-Datei als Text */
export async function part(data: Uint8Array, name: string) { const z = openZip(data, { file: 1e9, unpacked: 1e9, entries: 1000, cells: 0 } as never); const b = await z.read(name); return b ? new TextDecoder().decode(b) : null }
export { assert, readDoc, writeDoc, schema }
