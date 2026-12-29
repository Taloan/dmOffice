import type { CalEvent } from '../api'

/**
 * Wiederholung für das Speichern: nur schicken, wenn sie im Dialog geändert wurde - null lässt die Regel der Serie, wie sie ist.
 * dropRule: „Keine Wiederholung“ wurde ausdrücklich gewählt. keepRule: Der Dialog zeigt die bisherige Regel an, der Server darf sie
 * nicht umschreiben - passt sie nicht zum neuen Tag, lehnt er ab.
 */
export function ruleChange(scope: 'series' | 'instance', before: string, after: string): { rRule: string | null; dropRule?: boolean; keepRule?: boolean } {
  if (scope === 'instance' || !before && !after) return { rRule: null }
  if (after === before) return { rRule: null, keepRule: true }
  return after ? { rRule: after } : { rRule: '', dropRule: true }
}

const weekday = (d: Date) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d.getDay()]

/** Die angebotenen Wiederholungen, die vom Tag abhängen: wöchentlich, alle zwei Wochen, monatlich. */
export const dayRules = (d: Date) => [`FREQ=WEEKLY;BYDAY=${weekday(d)}`, `FREQ=WEEKLY;INTERVAL=2;BYDAY=${weekday(d)}`, `FREQ=MONTHLY;BYMONTHDAY=${d.getDate()}`]

/** Beginn einer Serie auf einen anderen Tag gestellt: „Wöchentlich am Montag“ wird sichtbar zu „Wöchentlich am Dienstag“, alles andere bleibt. */
export const ruleAt = (rule: string, from: Date, to: Date) => dayRules(to)[dayRules(from).indexOf(rule)] ?? rule

export const NO_INSTANCE = 'Dieses Vorkommen lässt sich nicht einzeln löschen. Die Serie bleibt unverändert.'

/**
 * Was beim Löschen gemeint ist: null = der ganze Termin samt Wiederholung, sonst dieses Vorkommen. Ein Eintrag ohne Wiederholung
 * mit Kennung teilt sich seine Datei mit anderen Terminen - ohne die Kennung gingen sie alle mit.
 * „Nur diesen“ ohne Kennung träfe die ganze Serie: Dann bricht es mit einer Meldung ab.
 */
export function deleteTarget(e: { recurring?: boolean; recurrenceId?: string | null }, scope: 'series' | 'instance') {
  if (e.recurring && scope === 'series') return null
  if (e.recurring && !e.recurrenceId) throw new Error(NO_INSTANCE)
  return e.recurrenceId ?? null
}

/** Adresse zum Löschen eines Termins bzw. eines Vorkommens. */
export const deletePath = (calendar: number, uri: string, instance: string | null) =>
  `/api/pim/events/${calendar}/${encodeURIComponent(uri)}` + (instance ? `?instance=${encodeURIComponent(instance)}` : '')

/**
 * Eintrag im Essensplan ändern: alles, was der Essensplan nicht zeigt (Ort, Beschreibung, Erinnerung, weitere Kategorien), bleibt, wie es ist.
 * meals: die Kategorien der Mahlzeiten, von denen genau eine gilt.
 */
export const mealBody = (e: CalEvent, meals: string[], change: { meal: string; title?: string; start?: string; end?: string; recipe?: string }, scope: 'series' | 'instance' = 'series') => ({
  ...resaveBody(e, {}, scope), notify: undefined,
  title: change.title ?? e.title, start: change.start ?? e.start, end: change.end ?? e.end, allDay: change.start ? false : e.allDay,
  categories: [change.meal, ...e.categories.filter(c => !meals.includes(c))], recipe: change.recipe ?? e.recipe ?? '',
})

/**
 * Ausgeschnittener Termin an seiner neuen Stelle: at sind die Angaben dort. scope: bei einer Serie nur dieses Vorkommen oder alle.
 * notify false: Teilnehmer bekommen die neue Zeit nicht (Rückfrage beim Verschieben).
 */
export const movedBody = <T extends object>(e: CalEvent, at: T, scope: 'series' | 'instance', notify = true) => ({
  ...at, calendar: e.calendar, uri: e.uri, etag: e.etag, rRule: e.recurring ? null : e.rRule ?? '', scope, instance: e.recurrenceId, notify,
})

/**
 * Termin so speichern, wie er geladen wurde, mit einer Änderung (anderer Kalender, frei/beschäftigt). Zeiten und Felder sind die
 * des Vorkommens; instance sagt dem Server, welches es ist - sonst nähme er sie für die der Serie. Die Teilnehmer geht beides
 * nichts an, sie bekommen keine Nachricht.
 */
export const resaveBody = (e: CalEvent, change: { moveTo?: number; busy?: boolean }, scope: 'series' | 'instance' = 'series') => ({
  calendar: e.calendar, uri: e.uri, etag: e.etag, title: e.title, location: e.location, description: e.description,
  start: e.start, end: e.end, allDay: e.allDay, reminder: e.reminder, busy: change.busy ?? e.busy, categories: e.categories,
  scope, instance: e.recurrenceId, moveTo: change.moveTo, notify: false,
})
