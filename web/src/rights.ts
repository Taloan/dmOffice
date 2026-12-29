// Was darf ich in einer Liste oder einem Kalender, und unter welchen Kennungen bin ich zuständig? Ohne Oberfläche und ohne weitere Bausteine,
// damit Aufgaben, Kalender und Tests dieselbe Regel benutzen. Der Server prüft bei jeder Änderung selbst.
import type { Collection } from './api'

/** Ändern, Anlegen, Löschen, Verwalten */
export type Right = 'write' | 'create' | 'delete' | 'manage'
export const may = (c: Collection | null | undefined, ...need: Right[]): boolean => !!c && c.canWrite !== false && !c.showOnly

/** Kennungen, unter denen ich zuständig sein kann: ich selbst und im Team meine Rollen. */
export type Mine = string | string[]
export const isMine = (mine: Mine, who: string) => Array.isArray(mine) ? mine.includes(who) : mine === who
