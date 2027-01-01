// Woher die Bytes einer Textdatei kommen und wohin sie zurückgehen: Ablage (Server, PUT /api/files/text mit If-Match) oder eine Datei
// auf dem Gerät, die das Fenster von dmOffice Drive liefert und schreibt (dieselben Nachrichten wie bei Word- und Excel-Dateien).
import { api, fmtSize, q } from '../api'
import { t } from '../i18n'
import { MAX_VIEW } from './bytes.ts'

/** write wirft ApiError 409, wenn die Datei inzwischen anders ist */
export interface TextSource {
  name: string
  /** In der Ablage: automatisches Speichern ist möglich */
  ablage: boolean
  /** Datei auf dem Gerät: Ist es die Kopie einer Datei der Ablage? Dann speichert das Programm sie hier und lädt sie später hoch; automatisches Speichern ist möglich */
  stored?(): Promise<boolean>
  read(): Promise<{ data: Uint8Array; etag: string }>
  write(data: Uint8Array, etag: string, o: { sitting: string; explicit: boolean }): Promise<string>
  /** Eigenen Stand als neue Datei daneben ablegen; liefert den Namen */
  copy?(data: Uint8Array): Promise<string>
}

export class TooBig extends Error { constructor() { super(t('Die Datei ist für den Texteditor zu groß (höchstens {size}).', { size: fmtSize(MAX_VIEW) })) } }

export function ablageText(path: string): TextSource {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return {
    name, ablage: true,
    async read() {
      // Erst die Angaben, dann der Inhalt: Ändert sich die Datei dazwischen, meldet es das nächste Speichern
      const info = await api.get<{ item: { etag: string; size?: number } }>('/api/files/info?' + q({ path }))
      if ((info.item.size ?? 0) > MAX_VIEW) throw new TooBig()
      const blob = await api.blob('/api/files/download?' + q({ path, inline: true }))
      if (blob.size > MAX_VIEW) throw new TooBig()
      return { data: new Uint8Array(await blob.arrayBuffer()), etag: info.item.etag }
    },
    async write(data, etag, o) {
      const r = await api.putBlob<{ etag: string }>('/api/files/text?' + q({ path, sitting: o.sitting, explicit: o.explicit ? 1 : 0 }), new Blob([data as BlobPart], { type: 'application/octet-stream' }), { 'If-Match': etag })
      return r.etag
    },
    async copy(data) {
      const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '', form = new FormData()
      form.append('file', new Blob([data as BlobPart], { type: 'application/octet-stream' }), `${stem} (${t('Kopie')})${ext}`)
      const up = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: path.slice(0, Math.max(0, path.lastIndexOf('/'))), conflict: 'rename' }), form)
      return up.files[0].path.slice(up.files[0].path.lastIndexOf('/') + 1)
    },
  }
}

