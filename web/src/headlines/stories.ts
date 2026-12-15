// Schlagzeilen, Ansicht „Nach Themen“ (Kennung headviews, 2.3): Meldungen zum selben Ereignis zu einer Geschichte zusammenfassen
// (ähnliche Titel) und Geschichten nach Rubrik gruppieren. Rein rechnerisch, ohne React, damit es sich testen lässt.

export interface StoryItem { title: string; at: string | null; category?: string | null }
export interface Story<T> { lead: T; more: T[] }
export interface Topic<T> { name: string; stories: Story<T>[]; count: number }

/** Füllwörter, die zwei Titel nicht ähnlich machen (deutsch und englisch) */
const STOP = new Set(('der die das den dem des ein eine einen einem einer eines und oder aber mit nach für von vom zum zur bei aus auf über unter '
  + 'ist sind war wird werden hat haben nicht noch auch nur wie was wer wo als am im in an zu so sich sein ihre ihr sie er es '
  + 'neue neuer neues neuen mehr heute jetzt gegen ohne seit bis vor um durch dass '
  + 'the and for with from that this was are has have will not new after over into about what who why how its his her their').split(' '))

/** Wortstämme eines Titels: klein, ohne Satzzeichen und Füllwörter, auf die ersten sechs Buchstaben gekürzt */
export function stems(title: string): Set<string> {
  const out = new Set<string>()
  for (const w of title.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue
    out.add(w.slice(0, 6))
  }
  return out
}

/** Gehören zwei Titel zum selben Ereignis? Mindestens zwei gemeinsame Wortstämme und gut die Hälfte des kürzeren Titels. */
export function similar(a: Set<string>, b: Set<string>): boolean {
  let common = 0
  for (const w of a) if (b.has(w)) common++
  return common >= 2 && common / Math.min(a.size, b.size) >= 0.5
}

/** Rubrik einheitlich schreiben (erster Buchstabe groß), damit „politik“ und „Politik“ eine Rubrik sind */
export const categoryName = (c: string | null | undefined) => {
  const x = (c ?? '').trim()
  return x ? x[0].toLocaleUpperCase() + x.slice(1) : ''
}

const time = (at: string | null) => at ? Date.parse(at) || 0 : 0

/**
 * Geschichten bilden: Meldungen nach Zeit (neueste zuerst); eine Meldung kommt zur ersten Geschichte, deren Meldungen einen
 * ähnlichen Titel haben, sonst beginnt sie eine neue. Die erste (neueste) Meldung einer Geschichte ist ihr Aufmacher.
 */
export function buildStories<T extends StoryItem>(items: T[]): Story<T>[] {
  const sorted = [...items].sort((a, b) => time(b.at) - time(a.at))
  const groups: { lead: T; more: T[]; keys: Set<string>[] }[] = []
  for (const it of sorted) {
    const k = stems(it.title)
    const g = k.size >= 2 ? groups.find(x => x.keys.some(y => similar(k, y))) : undefined
    if (g) { g.more.push(it); g.keys.push(k) } else groups.push({ lead: it, more: [], keys: [k] })
  }
  return groups.map(({ lead, more }) => ({ lead, more }))
}

/**
 * Geschichten nach Rubrik: die Rubrik des Aufmachers, sonst die erste einer weiteren Meldung, sonst `other`.
 * Reihenfolge: die meisten Meldungen zuerst, `other` am Ende.
 */
export function buildTopics<T extends StoryItem>(items: T[], other: string): Topic<T>[] {
  const map = new Map<string, Topic<T>>()
  for (const s of buildStories(items)) {
    const name = categoryName(s.lead.category) || categoryName(s.more.find(m => categoryName(m.category))?.category) || other
    const key = name.toLocaleLowerCase()
    const t = map.get(key) ?? { name, stories: [], count: 0 }
    t.stories.push(s)
    t.count += 1 + s.more.length
    map.set(key, t)
  }
  return [...map.values()].sort((a, b) => (a.name === other ? 1 : 0) - (b.name === other ? 1 : 0) || b.count - a.count)
}

/**
 * Kurzer Quellenname für Ansichten mit wenig Platz: Feeds liefern oft „Name – Werbezeile“ („tagesschau.de – die erste Adresse …“).
 * Abgeschnitten wird am ersten Trenner, wenn davor ein brauchbarer Name steht; bleibt er zu lang, endet er mit „…“.
 */
export function shortSource(name: string, max = 32): string {
  const n = name.trim()
  const m = /\s+[–—|·:-]\s+/.exec(n)
  const head = m && m.index >= 3 ? n.slice(0, m.index).trim() : n
  return head.length > max ? head.slice(0, max - 1).trimEnd() + '…' : head
}
