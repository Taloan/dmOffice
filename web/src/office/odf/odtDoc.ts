// Dokument des Editors als OpenDocument-Datei: rechnende Tabellen mit fertigen Werten, Wertfelder als Text (wie bei Word, doc/word.ts)
import type { Node } from 'prosemirror-model' // [feature:docchart]
import type { Note } from '../docx/notes.ts'
import type { CalcAttrs } from '../doc/calc.ts'
import type { Doc } from '../doc/format.ts'
import { finalDoc, hasChanges } from '../doc/trackChanges.ts' // [feature:doctrack]
import { textFields, wordTable } from '../doc/word.ts'
import type { Lang } from '../formula.ts'
import { writeOdt } from './odtWrite.ts'
import { ODT_MIME } from './zip.ts'

export async function toOdt(d: Doc, lang: Lang): Promise<{ blob: Blob; notes: Note[] }> {
  // [feature:doctrack]
  // OpenDocument bekommt die Endfassung; die Nachverfolgung bleibt im .dmdoc
  const doc = textFields(finalDoc(d.doc)), tracked = hasChanges(d.doc)
  // [feature:doctrack:else]
  // const doc = textFields(d.doc)
  // [/feature:doctrack]
  const { data, notes } = await writeOdt({ doc, files: d.files }, { lang, blocks: { calc: n => wordTable(n.attrs as CalcAttrs) },
    // [feature:docchart]
    figure: async (n: Node) => (await import('../doc/figureView')).rasterOf(n, doc, lang === 'de' ? 'Tabelle fehlt' : 'Table missing'),
    // [/feature:docchart]
  })
  if (tracked) notes.unshift({ k: 'trackOut', n: 1, names: [] }) // [feature:doctrack]
  return { blob: new Blob([data as BlobPart], { type: ODT_MIME }), notes }
}
