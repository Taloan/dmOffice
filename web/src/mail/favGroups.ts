// Favoriten nach Postfach gruppiert (Kennung mailfavgroup). Die Favoriten bleiben eine gemeinsame Liste
// (prefs.favorites, „Konto|Ordnerpfad“); die Gruppen ergeben sich daraus. Sammel-Favoriten (Konto „*“,
// etwa „Alle Posteingänge“) stehen als eigene Gruppe ohne Kopf oben.

export const COLLECTIVE = '*'
export const favAccount = (k: string) => k.slice(0, k.indexOf('|'))

export interface FavGroup { account: string; keys: string[] }

/** Gruppen in Anzeigereihenfolge. order: gespeicherte Reihenfolge der Postfächer (nach Ziehen eines Kopfs);
 *  Postfächer ohne Eintrag stehen an der Stelle ihres ersten Favoriten, hinter den gespeicherten. */
export function favoriteGroups(keys: string[], order?: string[]): FavGroup[] {
  const byAccount = new Map<string, string[]>()
  for (const k of keys) {
    const a = favAccount(k)
    if (!byAccount.has(a)) byAccount.set(a, [])
    byAccount.get(a)!.push(k)
  }
  const rank = (a: string) => { const i = order?.indexOf(a) ?? -1; return i < 0 ? Infinity : i }
  const accounts = [...byAccount.keys()].filter(a => a !== COLLECTIVE)
  // Map behält die Reihenfolge des ersten Auftretens; sort ist stabil
  accounts.sort((x, y) => rank(x) - rank(y))
  const groups = accounts.map(a => ({ account: a, keys: byAccount.get(a)! }))
  const collective = byAccount.get(COLLECTIVE)
  return collective ? [{ account: COLLECTIVE, keys: collective }, ...groups] : groups
}

/** Zählt die Postfächer unter den Favoriten (ohne Sammel-Favoriten). */
export const favAccountCount = (keys: string[]) => new Set(keys.map(favAccount).filter(a => a !== COLLECTIVE)).size

/** Neue Reihenfolge der Postfach-Gruppen, nachdem der Kopf von dragged vor oder hinter target gezogen wurde. */
export function moveGroup(current: string[], dragged: string, target: string, after: boolean): string[] {
  if (dragged === target) return current
  const list = current.filter(a => a !== dragged)
  const i = list.indexOf(target)
  if (i < 0) return current
  list.splice(i + (after ? 1 : 0), 0, dragged)
  return list
}

/** Nachbar von k innerhalb derselben Gruppe (by -1: davor, 1: dahinter), aus den sichtbaren Favoriten; sonst null. */
export function neighborInGroup(keys: string[], k: string, by: -1 | 1): string | null {
  const group = keys.filter(x => favAccount(x) === favAccount(k))
  const i = group.indexOf(k)
  return i < 0 ? null : group[i + by] ?? null
}

