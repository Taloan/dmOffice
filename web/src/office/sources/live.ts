// Aktueller Wert einer Zelle (Verknüpfung mit mode live): Werte der Originale abfragen und mit der Tabelle vergleichen.
// Ohne Oberfläche; der Abruf kommt vom Aufrufer. Geändert wird hier nichts: Ein neuer Wert kommt erst mit Zustimmung in die Tabelle.
import { colName, parseKey } from '../formula.ts'
import { type Cell, isClock, isDay, type Link, type Op, type Table } from '../table.ts'
import { foreign } from './link.ts'

/** foreign: Original eines anderen Benutzers; locked: Tresor geschlossen; empty: im Original steht kein Wert mehr; unknown: Art ohne aktuellen Wert */
export type Found = { state: 'ok'; value: number } | { state: 'empty' | 'gone' | 'foreign' | 'locked' | 'error' | 'unknown' }
/** Wert, den ein Original anbietet. hint unterscheidet mehrere Exemplare. */
export interface Fact { id: string; name: 'amount' | 'price' | 'value'; value: number; hint?: string }
export type Get = <T>(url: string) => Promise<T>

interface DmsDoc { id: number; amount?: number | string | null; trashed?: unknown }
interface InvUnit { id: number; serial?: string; price: number | null; value: number | null }
interface Rec { id: number; kind?: string; amount: number }

/** Kosten negativ, Einnahmen positiv, damit sich beides summieren lässt */
export const recurringValue = (r: { kind?: string; amount: number }) => r.kind === 'income' ? r.amount : -r.amount

/** Aufgaben mit begrenzter Zahl gleichzeitiger Abrufe, Ergebnisse in der Reihenfolge der Eingabe. */
export async function inBatches<A, B>(list: A[], size: number, run: (x: A) => Promise<B>): Promise<B[]> {
  const out = new Array<B>(list.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await run(list[i]) } }))
  return out
}

export const isDoc = (l: Pick<Link, 'k'>) => l.k === 'dms' || l.k === 'dms-vault'
/** Dokumente gelten nur im Konto des Benutzers; ohne Angabe ist nicht sicher, wessen Dokument gemeint ist. */
const others = (l: Link, me: string) => foreign(l, me) || (isDoc(l) && !l.user)
/** Originale mit eindeutigem Wert */
export const hasValue = (l: Pick<Link, 'k'>) => isDoc(l) || l.k === 'inventory' || l.k === 'recurring'
export const liveKey = (l: Link) => `${l.k}|${l.id}|${l.user ?? ''}`

export interface LiveCell { sheet: string; sheetName: string; key: string; cell: Cell; link: Link }
export const liveCells = (t: Table): LiveCell[] => t.sheets.flatMap(s => Object.entries(s.cells).filter(([, c]) => c.l?.mode === 'live').map(([key, cell]) => ({ sheet: s.id, sheetName: s.name, key, cell, link: cell.l! })))

const cents = (x: number | string | null | undefined): Found => x == null || x === '' || !Number.isFinite(Number(x)) ? { state: 'empty' } : { state: 'ok', value: Math.round(Number(x)) / 100 }
const failed = (e: unknown): Found => { const s = (e as { status?: number } | null)?.status; return { state: s === 404 || s === 403 ? 'gone' : s === 423 ? 'locked' : 'error' } }
const docUrl = (l: Pick<Link, 'k'>, rest: string) => `/api/dms/docs${rest}${l.k === 'dms-vault' ? (rest.includes('?') ? '&' : '?') + 'area=tresor' : ''}`
const ID = /^\d{1,18}$/

/** Ab dieser Zahl ist die Liste schneller als einzelne Abrufe */
const MANY = 60, PAGE = 500, MAX_PAGES = 40
async function docs(links: Link[], get: Get, put: (l: Link, f: Found) => void) {
  let rest = links
  if (rest.length > MANY) try {
    const byId = new Map<string, DmsDoc>(), want = new Set(rest.map(l => l.id))
    for (let n = 0, total = 1, p = 0; n < total && p < MAX_PAGES && byId.size < want.size; p++) {
      const r = await get<{ items: DmsDoc[]; total: number }>(docUrl(rest[0], `?offset=${n}&limit=${PAGE}`))
      for (const d of r.items) if (want.has(String(d.id))) byId.set(String(d.id), d)
      if (!r.items.length) break
      n += r.items.length; total = r.total
    }
    for (const l of rest) { const d = byId.get(l.id); if (d) put(l, d.trashed ? { state: 'gone' } : cents(d.amount)) }
    rest = rest.filter(l => !byId.has(l.id))
  } catch { /* einzeln weiter: dort entscheidet jeder Abruf für sich */ }
  await inBatches(rest, 6, async l => {
    if (!ID.test(l.id)) return put(l, { state: 'unknown' })
    try { const d = await get<DmsDoc | null>(docUrl(l, '/' + l.id)); put(l, !d || d.trashed ? { state: 'gone' } : cents(d.amount)) } catch (e) { put(l, failed(e)) }
  })
}

/** Werte zu allen Verknüpfungen; je Haushalt ein Abruf. Rechte prüft der Server. */
export async function check(links: Link[], me: string, get: Get): Promise<Map<string, Found>> {
  const out = new Map<string, Found>(), put = (l: Link, f: Found) => { out.set(liveKey(l), f) }
  const open: Link[] = []
  for (const l of new Map(links.map(l => [liveKey(l), l])).values()) {
    if (!hasValue(l)) put(l, { state: 'unknown' })
    else if (others(l, me)) put(l, { state: 'foreign' })
    else open.push(l)
  }
  const houses = new Map<string, Link[]>()
  for (const l of open) if (!isDoc(l)) {
    const p = l.id.split('/')
    if (!ID.test(p[0]) || !ID.test(p[1] ?? '') || (l.k === 'inventory' && !/^(price|value)$/.test(p[3] ?? ''))) put(l, { state: 'unknown' })
    else { const k = `${l.k}|${p[0]}`; houses.set(k, [...houses.get(k) ?? [], l]) }
  }
  await Promise.all([
    ...['dms', 'dms-vault'].map(k => docs(open.filter(l => l.k === k), get, put)),
    inBatches([...houses], 4, async ([k, list]) => {
      const [kind, house] = k.split('|')
      try {
        if (kind === 'recurring') {
          const rows = new Map((await get<Rec[]>(`/api/household/${house}/recurring`)).map(r => [String(r.id), r]))
          for (const l of list) { const r = rows.get(l.id.split('/')[1]); put(l, r ? cents(recurringValue(r)) : { state: 'gone' }) }
        } else {
          const rows = new Map((await get<{ items: { units: InvUnit[] }[] }>(`/api/household/${house}/inventory`)).items.flatMap(r => r.units).map(u => [String(u.id), u]))
          for (const l of list) { const [, , unit, field] = l.id.split('/'), u = rows.get(unit); put(l, u ? cents(u[field as 'price' | 'value']) : { state: 'gone' }) }
        }
      } catch (e) { for (const l of list) put(l, failed(e)) }
    }),
  ])
  return out
}

/** Werte, die das Original einer Verknüpfung anbietet; wirft wie der Abruf. */
export async function factsOf(l: Link, me: string, get: Get): Promise<Fact[]> {
  if (!hasValue(l) || others(l, me)) return []
  const p = l.id.split('/'), out: Fact[] = []
  const add = (id: string, name: Fact['name'], x: number | string | null | undefined, hint?: string) => { const f = cents(x); if (f.state === 'ok') out.push({ id, name, value: f.value, ...(hint ? { hint } : {}) }) }
  if (!p.every((x, i) => ID.test(x) || i === 3)) return []
  if (isDoc(l)) { const d = await get<DmsDoc | null>(docUrl(l, '/' + l.id)); if (d && !d.trashed) add(l.id, 'amount', d.amount) }
  else if (l.k === 'recurring') { const r = (await get<Rec[]>(`/api/household/${p[0]}/recurring`)).find(x => String(x.id) === p[1]); if (r) add(l.id, 'amount', recurringValue(r)) }
  else {
    const all = (await get<{ units: InvUnit[] }>(`/api/household/${p[0]}/inventory/items/${p[1]}`)).units, units = p[2] ? all.filter(u => String(u.id) === p[2]) : all
    units.forEach((u, i) => { for (const f of ['price', 'value'] as const) add(`${p[0]}/${p[1]}/${u.id}/${f}`, f, u[f], units.length > 1 ? u.serial || `${i + 1}` : undefined) })
  }
  return out
}

const same = (a: unknown, b: number) => typeof a === 'number' && Math.abs(a - b) < 0.005
/** Eindeutig gemeinter Wert: nach der Überschrift der Spalte, sonst nach dem Betrag; null: nachfragen. */
export function pickFact(facts: Fact[], v: Cell['v'], heading: string, titles: Record<Fact['name'], string[]>): Fact | null {
  const h = heading.trim().toLowerCase(), byName = facts.filter(f => titles[f.name].some(x => x.toLowerCase() === h))
  if (h && byName.length === 1) return byName[0]
  const byValue = facts.filter(f => same(v, f.value))
  return byValue.length === 1 ? byValue[0] : null
}

/** Nur ein gelesener, abweichender Wert gilt als geändert. */
export const changed = (c: Cell, f: Found | undefined): f is { state: 'ok'; value: number } => f?.state === 'ok' && !same(c.v, f.value)

/** Nächste Überschrift über einer Zelle: der erste Text nach oben. */
export function headingOf(cells: Record<string, Cell>, key: string): string {
  const { row, col } = parseKey(key)
  for (let r = row - 1; r >= 0; r--) { const v = cells[`${colName(col)}${r + 1}`]?.v; if (typeof v === 'string' && v.trim()) return v }
  return ''
}
/** Verknüpfungen, aus denen eine Zelle ihren aktuellen Wert bekommen kann: die eigene, sonst die der Zeile. */
export function rowLinks(cells: Record<string, Cell>, key: string, index = linksByRow(cells)): Link[] {
  const own = cells[key]?.l
  return own && hasValue(own) ? [own] : [...index.get(parseKey(key).row)?.values() ?? []]
}
export function linksByRow(cells: Record<string, Cell>): Map<number, Map<string, Link>> {
  const out = new Map<number, Map<string, Link>>()
  for (const [k, c] of Object.entries(cells)) if (c.l && hasValue(c.l)) { const { row } = parseKey(k); (out.get(row) ?? out.set(row, new Map()).get(row)!).set(liveKey(c.l), c.l) }
  return out
}
/** Zellen, für die ein aktueller Wert in Frage kommt: Zahl oder leer, keine Formel, kein Datum, noch nicht aktuell. */
export const linkable = (c: Cell | undefined) => !c || (c.f === undefined && (c.v === undefined || typeof c.v === 'number') && !isDay(c.s?.nf) && !isClock(c.s?.nf) && c.l?.mode !== 'live')

/** Merker für geprüfte Verknüpfungen: je Original und je übernommenem Stand */
export const askedKeys = (l: Link) => [liveKey(l), `${liveKey(l)}|${l.at ?? ''}`]
/** Zu prüfen: neue Verknüpfungen und Werte, die ein anderer Benutzer inzwischen übernommen hat und die nicht zum eigenen Prüfergebnis passen. */
export const unchecked = (cells: LiveCell[], asked: Set<string>, found: Map<string, Found>) => cells.filter(c => {
  const [own, taken] = askedKeys(c.link)
  return !asked.has(own) || (!asked.has(taken) && changed(c.cell, found.get(own)))
}).map(c => c.link)
/** Führt die Zeile der Zelle noch zum selben Original? Andere Benutzer können inzwischen Zeilen verschoben haben. */
export const stillLinked = (cells: Record<string, Cell>, key: string, l: Link) => rowLinks(cells, key, linksByRow(cells)).some(x => liveKey(x) === liveKey(l))

/** Schritte je Blatt: erst Werte, dann Verknüpfungen, weil ein neuer Wert die Verknüpfung löst. */
export function setOps(list: { sheet: string; key: string; value?: number; link: Link }[]): Op[] {
  const out: Op[] = []
  for (const s of new Set(list.map(x => x.sheet))) {
    const mine = list.filter(x => x.sheet === s), vals = mine.filter(x => x.value !== undefined)
    if (vals.length) out.push({ t: 'val', s, c: Object.fromEntries(vals.map(x => [x.key, { v: x.value! }])) })
    out.push({ t: 'link', s, c: Object.fromEntries(mine.map(x => [x.key, x.link])) })
  }
  return out
}
