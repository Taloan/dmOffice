/**
 * Wer einen Server-Mount sieht. Gespeichert heißt eine leere Liste „alle“. Solange in der Verwaltung „nur bestimmte
 * Personen“ gewählt ist (restricted), bleibt eine leere Liste deshalb eine unvollständige Auswahl und wird nie zu „alle“.
 */
export interface MountAudience { users: string[]; restricted?: boolean }

/** Nur für bestimmte Personen: Es sind welche gewählt, oder die Auswahl ist ausdrücklich darauf gestellt. */
export const isRestricted = (f: MountAudience) => !!f.restricted || f.users.length > 0

/** „Alle“ ein: für jeden sichtbar. Aus: nur bestimmte Personen, vorbelegt mit allen heutigen Benutzern. */
export const setEveryone = (on: boolean, everyone: string[]): MountAudience =>
  on ? { users: [], restricted: false } : { users: [...everyone], restricted: true }

/** Eine Person an- oder abwählen; auch ohne die letzte Person bleibt es bei „nur bestimmte Personen“. */
export const setPerson = (f: MountAudience, id: string, on: boolean): MountAudience =>
  ({ users: on ? [...f.users.filter(x => x !== id), id] : f.users.filter(x => x !== id), restricted: true })

/** Auf bestimmte Personen beschränkt, aber keine gewählt: So darf nicht gespeichert werden. */
export const audienceMissing = (f: MountAudience) => isRestricted(f) && f.users.length === 0
