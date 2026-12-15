/**
 * Feste Ordner eines externen Ordners: welche Einträge sich nicht löschen, umbenennen oder verschieben lassen
 * (fixed) und in welche Ordner nichts hinzukommt (closed). Der Server prüft dasselbe.
 * Reines TypeScript, geprüft in web/tests/fileCmds.test.ts.
 */
export interface PathLock {
  /** Eintrag lässt sich nicht löschen, umbenennen, ausschneiden oder verschieben */
  fixed: (path: string) => boolean
  /** In diesen Ordner kommt nichts hinzu (kein Ziel für Neues, Einfügen, Ablegen, Verschieben und Kopieren nach …) */
  closed: (path: string) => boolean
}

const locks = new Map<string, PathLock>()
/** Feste Ordner eines externen Ordners anmelden (null: abmelden) */
export function setPathLock(mount: string, lock: PathLock | null) { if (lock) locks.set(mount, lock); else locks.delete(mount) }
/** Feste Ordner eines externen Ordners, falls er welche hat */
export const pathLock = (mount: string | null | undefined): PathLock | undefined => (mount ? locks.get(mount) : undefined)
/** Nur die Einträge, die sich verschieben, umbenennen oder löschen lassen */
export const movable = <T>(lock: PathLock | undefined, list: T[], path: (x: T) => string): T[] => (lock ? list.filter(x => !lock.fixed(path(x))) : list)

