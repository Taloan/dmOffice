// Fotoauswahl nach Tagen (Kennung pickdays, 2.4): Fotos eines Monats oder einer Suche nach dem Tag der Aufnahme gruppieren.
// Der Tag ist wie in der Galerie der Kalendertag der Aufnahmezeit (sonst der Änderungszeit) in der Zeitzone des Browsers.

export interface DayGroup<T> { key: string; items: T[] }

const p2 = (n: number) => String(n).padStart(2, '0')

/** Kalendertag („2026-12-15“) eines Zeitpunkts in der Zeitzone des Browsers; '' bei ungültigem Zeitpunkt. */
export function dayKeyOf(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}

/** Nach Tag gruppieren, neuester Tag zuerst; die Reihenfolge innerhalb eines Tages bleibt. Ohne Datum: eigene Gruppe (Schlüssel '') am Ende. */
export function groupByDay<T>(items: T[], timeOf: (i: T) => number | null | undefined): DayGroup<T>[] {
  const map = new Map<string, T[]>()
  for (const i of items) {
    const k = dayKeyOf(timeOf(i))
    const list = map.get(k)
    if (list) list.push(i); else map.set(k, [i])
  }
  return [...map.entries()].sort(([a], [b]) => a === '' ? 1 : b === '' ? -1 : a < b ? 1 : a > b ? -1 : 0).map(([key, list]) => ({ key, items: list }))
}

/** Startpunkt: der Tag mit Fotos, der dem gewünschten Tag am nächsten davor liegt, aber im selben Monat; sonst null. */
export function pickStartKey(keys: string[], want: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(want)) return null
  let best: string | null = null
  for (const k of keys) if (k && k <= want && k.slice(0, 7) === want.slice(0, 7) && (best == null || k > best)) best = k
  return best
}

const formats = new Map<string, Intl.DateTimeFormat>()
/** Überschrift eines Tages („Dienstag, 15. Dezember“), bei der Suche mit Jahr. */
export function dayLabel(key: string, locale: string, withYear: boolean): string {
  const fk = locale + (withYear ? 'y' : '')
  let f = formats.get(fk)
  if (!f) { f = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) }); formats.set(fk, f) }
  return f.format(new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)))
}
