// Regeln für das Speichern in die Ablage und das Herunterladen, ohne Oberfläche (auch für Tests).
import { isTresor } from '../tresor/paths.ts'

/** Vor dem Speichern nach dem Ordner fragen? sealed: Der Inhalt stammt aus dem Tresor, außerhalb landet er nur in einem dafür gewählten Ordner. */
export const asksFolder = (s: { attachSaveFolder: string | null; attachSaveAsk: boolean }, sealed: boolean) =>
  !s.attachSaveFolder || s.attachSaveAsk || sealed && !isTresor(s.attachSaveFolder)

interface Rights { locked?: boolean | null; canWrite?: boolean | null; perms?: string[] | null }
/** Lässt sich in diesem Ordner etwas speichern? Rechte, wie die Ordnerliste sie für den Ordner selbst meldet. */
export const takesFiles = (f: Rights) => !f.locked && (f.perms ? f.perms.includes('create') : f.canWrite !== false)
/** Beim Speichern als Ziel anbieten? Im Teamspeicher mit Regeln je Ordner kann ein Unterordner mehr erlauben, der Weg dorthin bleibt also sichtbar. */
export const offersFolder = (f: Rights) => !f.locked && f.canWrite !== false

/** Dateiname aus Content-Disposition; filename* (UTF-8) geht vor. */
export function fileNameOf(header: string | null): string {
  const wide = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '')?.[1]
  if (wide) try { return decodeURIComponent(wide) } catch { /* weiter mit filename */ }
  const plain = /filename=(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(header ?? '')
  return (plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2]?.trim()) || 'download'
}
