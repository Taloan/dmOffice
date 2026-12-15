// Gruppen in der linken Leiste (Kennung navgroups, ab 2.3). Reine Logik ohne Oberfläche: Vorgabe, Auflösen gespeicherter
// Einträge gegen die tatsächlich vorhandenen Bereiche, und die Handgriffe zum Ziehen. Gespeichert wird die ganze Liste
// (prefs.navLayout); Einträge sind ein Bereich (Zeichenkette) oder eine Gruppe.

export interface NavGroup {
  id: string
  /** Eigener Name; ohne: der Name der vorgegebenen Gruppe (siehe Shell, übersetzt) */
  name?: string
  items: string[]
  /** Ein Bereich der Gruppe, dessen Symbol die ganze Gruppe zeigt; ohne: bis zu vier Symbole klein */
  icon?: string
}
export type NavEntry = string | NavGroup

export const isGroup = (e: NavEntry): e is NavGroup => typeof e !== 'string'

/** Beim Ausrollen vorgegebene Gruppen. Alles andere bleibt einzeln. */
export const DEFAULT_GROUPS: { id: string; items: string[] }[] = [
  { id: 'office', items: ['mail', 'calendar', 'contacts', 'notes', 'tasks', 'dms'] },
  { id: 'personal', items: ['coach', 'journal', 'gallery', 'audio'] },
]

/**
 * Vorgabe: die Bereiche in ihrer Reihenfolge (eigene Reihenfolge aus den Einstellungen, sonst die eingebaute); eine vorgegebene
 * Gruppe steht dort, wo ihr erstes Mitglied stand. Gruppen, die nach dem Filtern nur ein Mitglied hätten, zerfallen in der Anzeige
 * (siehe <see cref="resolve"/>), nicht hier.
 */
export function defaultLayout(order: string[]): NavEntry[] {
  const out: NavEntry[] = []
  const placed = new Set<string>()
  for (const k of order) {
    const g = DEFAULT_GROUPS.find(x => x.items.includes(k))
    if (!g) { out.push(k); continue }
    if (placed.has(g.id)) continue
    placed.add(g.id)
    out.push({ id: g.id, items: g.items.filter(i => order.includes(i)) })
  }
  return out
}

/**
 * Was die Leiste zeigt: die gespeicherte (oder vorgegebene) Liste gegen die vorhandenen Bereiche abgleichen.
 * - Bereiche, die es nicht (mehr) gibt oder die für dieses Konto aus sind, fallen weg; fehlende kommen hinten dran.
 * - Eine Gruppe ohne sichtbares Mitglied verschwindet, mit nur einem Mitglied zeigt sie dieses einzeln.
 * - Jeder Bereich steht höchstens einmal da.
 */
export function resolve(stored: NavEntry[] | undefined, order: string[], visible: (k: string) => boolean): NavEntry[] {
  const base = stored ?? defaultLayout(order)
  const seen = new Set<string>()
  const out: NavEntry[] = []
  const take = (k: string) => {
    if (seen.has(k) || !order.includes(k) || !visible(k)) return false
    seen.add(k); return true
  }
  for (const e of base) {
    if (!isGroup(e)) { if (take(e)) out.push(e); continue }
    const items = e.items.filter(take)
    if (items.length === 0) continue
    out.push(items.length === 1 ? items[0] : { ...e, items })
  }
  // Neue Bereiche (etwa ein eingeschaltetes Modul oder ein Plugin), die in der gespeicherten Liste noch nicht vorkommen
  for (const k of order) if (take(k)) out.push(k)
  return out
}

/** Bereiche einer Liste (flach) */
export const keysOf = (layout: NavEntry[]): string[] => layout.flatMap(e => isGroup(e) ? e.items : [e])

export type Zone = 'before' | 'after' | 'onto'

let counter = 0
/** Neue Kennung für eine eigene Gruppe */
export const newGroupId = () => 'u' + Date.now().toString(36) + (counter++).toString(36)

const clone = (layout: NavEntry[]): NavEntry[] => layout.map(e => isGroup(e) ? { ...e, items: [...e.items] } : e)

/** Bereich aus seiner Stelle nehmen; eine Gruppe mit einem Rest wird wieder zum einzelnen Bereich, eine leere verschwindet. */
function pull(layout: NavEntry[], key: string): NavEntry[] {
  const out: NavEntry[] = []
  for (const e of layout) {
    if (!isGroup(e)) { if (e !== key) out.push(e); continue }
    const items = e.items.filter(i => i !== key)
    if (items.length === 0) continue
    out.push(items.length === 1 ? items[0] : { ...e, items, icon: e.icon === key ? undefined : e.icon })
  }
  return out
}

/** Ist das Ziel ein Bereich (einzeln oder in einer Gruppe) oder eine Gruppe? Gruppen heißen "g:<id>". */
export const groupRef = (id: string) => 'g:' + id
const asGroupId = (ref: string) => ref.startsWith('g:') ? ref.slice(2) : null

export interface MoveResult { layout: NavEntry[]; created?: string }

/**
 * Einen Bereich verschieben.
 * - Ziel ist ein einzelner Bereich: davor/danach einsortieren, oder (onto) mit ihm eine neue Gruppe bilden.
 * - Ziel ist eine Gruppe ("g:<id>"): davor/danach als einzelner Bereich einsortieren, oder (onto) in die Gruppe aufnehmen.
 * - Ziel ist ein Bereich in einer Gruppe: davor/danach in dieser Gruppe einsortieren (onto wie danach).
 * - Ziel "end": ans Ende der Liste, einzeln.
 */
export function move(layout: NavEntry[], key: string, target: string, zone: Zone): MoveResult {
  if (key === target) return { layout }
  const groupId = asGroupId(target)
  // Gleiche Gruppe, auf sie selbst gezogen: nichts tun
  if (groupId && zone === 'onto' && layout.some(e => isGroup(e) && e.id === groupId && e.items.includes(key))) return { layout }
  let work = clone(layout)

  // Ziel in einer Gruppe? (vor dem Herausnehmen feststellen)
  const inGroup = !groupId ? work.find((e): e is NavGroup => isGroup(e) && e.items.includes(target)) : undefined

  // Zerfiele die Gruppe des Ziels durch das Herausnehmen (2 Mitglieder, eines davon wird gezogen), bleibt das Ziel einzeln stehen -
  // dann gilt es als einzelner Bereich
  work = pull(work, key)

  if (target === 'end') return { layout: [...work, key] }

  if (groupId) {
    const at = work.findIndex(e => isGroup(e) && e.id === groupId)
    if (at < 0) return { layout: [...work, key] }
    const g = work[at] as NavGroup
    if (zone === 'onto') { work[at] = { ...g, items: [...g.items, key] }; return { layout: work } }
    work.splice(zone === 'before' ? at : at + 1, 0, key)
    return { layout: work }
  }

  if (inGroup) {
    const at = work.findIndex(e => isGroup(e) && e.id === inGroup.id)
    if (at >= 0) {
      const g = work[at] as NavGroup
      const i = g.items.indexOf(target)
      const items = [...g.items]
      items.splice(zone === 'before' ? i : i + 1, 0, key)
      work[at] = { ...g, items }
      return { layout: work }
    }
    // Die Gruppe ist zerfallen: das Ziel steht jetzt einzeln da
  }

  const at = work.indexOf(target)
  if (at < 0) return { layout: [...work, key] }
  if (zone === 'onto') {
    const id = newGroupId()
    work[at] = { id, items: [target, key] }
    return { layout: work, created: id }
  }
  work.splice(zone === 'before' ? at : at + 1, 0, key)
  return { layout: work }
}

/** Eine ganze Gruppe in der Liste verschieben: vor oder nach einem Eintrag ("g:<id>" für Gruppen, sonst ein einzelner Bereich). */
export function moveGroup(layout: NavEntry[], id: string, target: string, zone: Zone): NavEntry[] {
  const from = layout.findIndex(e => isGroup(e) && e.id === id)
  if (from < 0 || target === groupRef(id)) return layout
  const group = layout[from]
  const rest = layout.filter((_, i) => i !== from)
  const at = rest.findIndex(e => isGroup(e) ? groupRef(e.id) === target : e === target)
  if (at < 0) return [...rest, group]
  rest.splice(zone === 'before' ? at : at + 1, 0, group)
  return rest
}

/** Gruppe auflösen: ihre Bereiche stehen danach einzeln an ihrer Stelle. */
export function ungroup(layout: NavEntry[], id: string): NavEntry[] {
  return layout.flatMap(e => isGroup(e) && e.id === id ? e.items : [e])
}

export function rename(layout: NavEntry[], id: string, name: string): NavEntry[] {
  return layout.map(e => isGroup(e) && e.id === id ? { ...e, name: name.trim() || undefined } : e)
}

/** Anzeige der Gruppe: ein Symbol für alle (Mitglied) oder die Vorschau; leer = Vorschau */
export function setIcon(layout: NavEntry[], id: string, icon: string): NavEntry[] {
  return layout.map(e => isGroup(e) && e.id === id ? { ...e, icon: icon || undefined } : e)
}

/** Fenster mit den Symbolen einer Gruppe: möglichst quadratisch, Spalten und Zeilen. */
export function gridOf(n: number): { cols: number; rows: number } {
  if (n <= 0) return { cols: 1, rows: 1 }
  const cols = Math.ceil(Math.sqrt(n))
  return { cols, rows: Math.ceil(n / cols) }
}
