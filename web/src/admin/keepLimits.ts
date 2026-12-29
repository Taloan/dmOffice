/** Höchstwerte der Verwaltung für frühere Versionen und Papierkorb (0 = keine Vorgabe). */
export interface KeepLimits { versionsDays: number; versionsMb: number; trashDays: number; trashMb: number }

export type KeepArea = 'versions' | 'trash'

/** Strenger heißt: Es gilt jetzt eine Grenze, wo vorher keine war, oder eine kleinere als bisher. */
const tighter = (from: number, to: number) => to > 0 && (from <= 0 || to < from)

/**
 * Welche Bereiche durch die neuen Höchstwerte strenger begrenzt werden als bisher. Dort löscht das stündliche Aufräumen
 * bei allen Benutzern endgültig, was über der neuen Grenze liegt - deshalb wird vor dem Speichern nachgefragt.
 */
export function tightenedKeep(from: KeepLimits, to: KeepLimits): KeepArea[] {
  const out: KeepArea[] = []
  if (tighter(from.versionsDays, to.versionsDays) || tighter(from.versionsMb, to.versionsMb)) out.push('versions')
  if (tighter(from.trashDays, to.trashDays) || tighter(from.trashMb, to.trashMb)) out.push('trash')
  return out
}
