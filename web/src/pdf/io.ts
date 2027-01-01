// [feature:pdfedit]
// PDF-Editor: Datei aus der Ablage lesen und zurückschreiben (Versionen der Ablage bleiben erhalten).
import { api, ApiError, q } from '../api'
import { isEncrypted, SealedTargetError, sealedSources, type Sources, targetAllowed } from '../tresor/paths.ts' // [feature:pdfconvert]

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export const etagOf = async (path: string) => (await api.get<{ item: { etag: string } }>('/api/files/info?' + q({ path }))).item.etag

/** Erst die Angaben, dann der Inhalt: Ändert sich die Datei dazwischen, meldet es das nächste Speichern */
export async function readFile(path: string): Promise<{ data: Uint8Array; etag: string }> {
  const etag = await etagOf(path)
  const blob = await api.blob('/api/files/download?' + q({ path, inline: true }))
  return { data: new Uint8Array(await blob.arrayBuffer()), etag }
}

async function upload(dir: string, name: string, data: Uint8Array, conflict: 'replace' | 'rename', type = 'application/pdf',
  // [feature:pdfconvert]
  /** Herkunft des Inhalts. Stammt etwas davon aus dem Tresor, geht die Datei nur in einen verschlüsselten Ordner */
  from?: Sources,
  // [/feature:pdfconvert]
) {
  // [feature:pdfconvert]
  // Vor dem Hochladen geprüft: Mit einem Ziel außerhalb des Tresors verlässt der Inhalt den Browser nicht
  if (!targetAllowed(from, dir)) throw new SealedTargetError()
  // [/feature:pdfconvert]
  const form = new FormData()
  form.append('file', new Blob([data as BlobPart], { type }), name)
  // [feature:pdfconvert]
  // sealed: Der Server prüft das Ziel noch einmal und lehnt einen Ordner außerhalb des Tresors ab
  const r = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: dir, conflict, sealed: sealedSources(from) ? 1 : undefined }), form)
  // [feature:pdfconvert:else]
  // const r = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: dir, conflict }), form)
  // [/feature:pdfconvert]
  return r.files[0].path
}

/** Überschreibt die Datei (die Ablage legt die bisherige Version ab); liefert die neue Kennung */
export async function writeFile(path: string, data: Uint8Array): Promise<string> {
  // [feature:pdfconvert]
  // Herkunft ist die Datei selbst: Liegt sie im Tresor, prüfen Browser und Server das Ziel (sealed)
  await upload(dirOf(path), nameOf(path), data, 'replace', 'application/pdf', [path])
  // [feature:pdfconvert:else]
  // await upload(dirOf(path), nameOf(path), data, 'replace')
  // [/feature:pdfconvert]
  return etagOf(path)
}

/** Legt neben der Datei eine neue ab: „Name (Zusatz).pdf“, bei Namensgleichheit durchnummeriert; liefert den Namen */
export async function writeBeside(path: string, extra: string, data: Uint8Array): Promise<string> {
  const name = nameOf(path), dot = name.toLowerCase().endsWith('.pdf') ? name.length - 4 : name.length
  // [feature:pdfconvert]
  const made = await upload(dirOf(path), `${name.slice(0, dot)} (${extra}).pdf`, data, 'rename', 'application/pdf', [path])
  // [feature:pdfconvert:else]
  // const made = await upload(dirOf(path), `${name.slice(0, dot)} (${extra}).pdf`, data, 'rename')
  // [/feature:pdfconvert]
  return nameOf(made)
}

// [feature:pdfconvert]
/** Neue Datei in einem Ordner der Ablage; gibt es den Namen schon, wird durchnummeriert. Liefert den Namen. from: Herkunft des Inhalts; mit Inhalt aus dem Tresor und einem Ordner außerhalb gibt es SealedTargetError */
export const writeNew = async (dir: string, name: string, data: Uint8Array, type: string, from?: Sources) => nameOf(await upload(dir, name, data, 'rename', type, from))
// [/feature:pdfconvert]

/** Woher der Editor seine Datei hat und wohin er sie schreibt; ohne Angabe die Ablage */
export interface PdfIO {
  read(): Promise<{ data: Uint8Array; etag: string }>
  /** Schreibt die Datei und liefert die neue Kennung; ApiError 409, wenn sie nicht mehr dem Stand etag entspricht. null: überschreiben */
  write(data: Uint8Array, etag: string | null): Promise<string>
  /** Neue Datei „Name (Zusatz).pdf“ daneben; liefert den Namen */
  beside(extra: string, data: Uint8Array): Promise<string>
  // [feature:pdfconvert]
  /** Neue Datei beliebiger Art daneben; liefert den Namen. Fehlt, wo nur PDF-Dateien entstehen dürfen: dann bleibt das Herunterladen */
  file?(name: string, data: Uint8Array, type: string): Promise<string>
  /** Neue PDF in einem gewählten Ordner der Ablage; gibt es den Namen schon, wird durchnummeriert. Liefert den Namen. from: Herkunft des Inhalts (siehe writeNew) */
  pdfAt?(folder: string, name: string, data: Uint8Array, from?: Sources): Promise<string>
  // [/feature:pdfconvert]
  /** Die Seiten dürfen zur Texterkennung an den Server. Fehlt bei einer Datei auf dem Gerät und bei einer Datei im Tresor */
  ocr?: boolean // [feature:pdfconvert]
  /** Die Datei liegt in der Ablage. Ob es frühere Versionen gibt und ob Seiten zur Texterkennung an den Server dürfen, hängt zusätzlich vom Ort ab (Tresor: beides nicht) */
  stored?: boolean
  /** Eigenes Fenster ohne Zugriff auf die übrige Ablage: weitere Dateien nur vom Gerät, Unterschriften werden nicht gemerkt */
}
export const ablageIO = (path: string): PdfIO => ({
  stored: true,
  ocr: !isEncrypted(path), // [feature:pdfconvert]
  read: () => readFile(path),
  async write(data, etag) {
    if (etag !== null && await etagOf(path) !== etag) throw new ApiError('changed', 409, null)
    return writeFile(path, data)
  },
  beside: (extra, data) => writeBeside(path, extra, data),
  file: (name, data, type) => writeNew(dirOf(path), name, data, type, [path]), // [feature:pdfconvert]
  pdfAt: (folder, name, data, from) => writeNew(folder, name, data, 'application/pdf', from), // [feature:pdfconvert]
})
// [/feature:pdfedit]
