// Gewählte Anhänge einer Mail im Schreibfenster: was der Stand des Fensters davon mitnimmt (eigenes Fenster, zurückgerufene Mail)
// und womit ein Fenster daraus wieder beginnt. Ohne das ginge die erneut gesendete Mail ohne die Dateien aus der Ablage hinaus.

/** Ab dieser Groesse geht ein Anhang von selbst als Freigabelink (laesst sich je Anhang umstellen). */
export const LINK_FROM = 10 * 1024 * 1024

/** Datei aus Ablage, Galerie oder Dokumenten: der Server hängt sie an (link: legt stattdessen einen Freigabelink an) */
export interface StoredAttachment { path: string; name: string; size: number; link: boolean }

/** Anhänge im Stand des Fensters; F: die hochzuladende Datei */
export interface ComposeAttachments<F> {
  files?: F[]
  /** Welche der Dateien als Freigabelink gehen; fehlt die Angabe, entscheidet die Größe */
  linked?: F[]
  stored?: StoredAttachment[]
}

/** Alles Gewählte für den Stand des Fensters, samt der Wahl „als Link“ je Datei. */
export const keepAttachments = <F>(files: F[], linked: F[], stored: StoredAttachment[]): Required<ComposeAttachments<F>> =>
  ({ files, linked: linked.filter(f => files.includes(f)), stored })

/** Beim Öffnen: die mitgegebene Wahl „als Link“; ohne sie gehen große Dateien von selbst als Link. */
export const linkedAtStart = <F extends { size: number }>(init: ComposeAttachments<F>): F[] =>
  init.linked ? init.linked.filter(f => (init.files ?? []).includes(f)) : (init.files ?? []).filter(f => f.size >= LINK_FROM)

/** Beim Öffnen: die mitgegebenen Dateien aus der Ablage. */
export const storedAtStart = (init: ComposeAttachments<unknown>): StoredAttachment[] => init.stored ?? []
