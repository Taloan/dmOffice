// Inventar (Kennung hhitems, docs/inventar-konzept.md): Datentypen der Schnittstelle /api/household/{id}/inventory und gemeinsame Helfer.
// Ein Gegenstand trägt die Angaben, die für alle Stücke gleich sind; die Stücke selbst sind Exemplare. Beträge in Cent, Datum yyyy-MM-dd.
import { locale, t } from '../i18n'
import { HOME, Member, Party, defaultCategoryName, fmtDay, partyName } from './model'
import { TreeStep, inPath } from '../shell/VirtualTree'

export interface Place { id: number; parent: number | null; name: string }
export interface Property { name: string; value: string }
export interface InvItem { id: number; name: string; category: string | null; manufacturer: string; model: string; note: string; noteHtml?: string; properties: Property[] }
export type Status = 'use' | 'lent' | 'repair' | 'gone'
export interface Unit {
  id: number; item: number; place: number | null; owner: Party; serial: string; bought: string | null; price: number | null; merchant: string
  warranty: string | null; value: number | null; condition: string | null; status: Status; reason: string | null; statusDate: string | null
  proceeds: number | null; parent: number | null; entry: number | null; entryRef: string | null; private: boolean; note: string; noteHtml?: string
  /** Nur beim Speichern: Text zum Verlaufseintrag eines neuen Status */
  eventText?: string | null
}
export interface Photo { link: number; etag: string }
export interface Row { item: InvItem; units: Unit[]; archived: boolean; photo?: Photo | null }
export interface InvList { items: Row[]; totals: { count: number; price: number; value: number } }
export interface InvCategory { id: string; name: string | null; income?: boolean; inventory?: boolean; inventoryOnly?: boolean }
export interface UnitRef { id: number; item: number; name: string; serial: string; place: number | null; parent: number | null; status: Status }
export interface Meta {
  places: Place[]; categories: InvCategory[]; units: UnitRef[]; properties: { category: string | null; name: string }[]
  /** Vorschläge aus Fotos möglich (KI im Haushalt und für das Konto freigegeben) */
  ai?: boolean // [feature:hhitemsai]
}
export interface Link {
  id: number; unit: number | null; kind: string; user: string; mine: boolean; name: string; dms: number | null; tresor: boolean
  available: boolean; image: boolean; etag: string | null; at: number
}
export interface HistoryEntry {
  id: number; unit: number; kind: string; date: string | null; at: number; user: string; from: string | null; to: string | null; reason: string | null; text: string
}
export interface InvRecord { item: InvItem; units: Unit[]; links: Link[]; events: HistoryEntry[] }

/** Hersteller und Modell als Zusatz zum Namen; leer, wenn der Name beides schon nennt. */
export function itemExtra(i: InvItem): string {
  const plain = (v: string) => v.toLocaleLowerCase().replace(/\s+/g, '')
  const parts = [i.manufacturer, i.model].filter(x => x && !plain(i.name).includes(plain(x)))
  return parts.length ? [i.manufacturer, i.model].filter(Boolean).join(' ') : ''
}

export const invUrl = (hid: number) => `/api/household/${hid}/inventory`

export const newUnit = (): Unit => ({
  id: 0, item: 0, place: null, owner: HOME, serial: '', bought: null, price: null, merchant: '', warranty: null, value: null, condition: null,
  status: 'use', reason: null, statusDate: null, proceeds: null, parent: null, entry: null, entryRef: null, private: false, note: '', noteHtml: '',
})
export const newItem = (name = ''): InvItem => ({ id: 0, name, category: null, manufacturer: '', model: '', note: '', noteHtml: '', properties: [] })

/** Vorlage für „Wieder erwerben“: neues Exemplar mit Eigentümer, Privat und Ort - alles andere leer. */
export const againUnit = (u: Unit): Unit => ({ ...newUnit(), item: u.item, owner: u.owner, private: u.private, place: u.place })
/** Zuletzt ausgeschiedenes Exemplar. */
export const lastGone = (units: Unit[]): Unit | null =>
  units.filter(u => u.status === 'gone').sort((a, b) => (b.statusDate ?? '').localeCompare(a.statusDate ?? '') || b.id - a.id)[0] ?? null

export const invCategoryName = (cats: InvCategory[], id: string | null | undefined): string =>
  id ? cats.find(c => c.id === id)?.name ?? defaultCategoryName(id) : t('Ohne Kategorie')
/** Auswahl im Inventar: Kategorien für das Inventar, dazu die bisherige (keep), alphabetisch. */
export const invCategoryItems = (cats: InvCategory[], keep?: string | null) => cats.filter(c => c.inventory || c.id === keep)
  .map(c => ({ id: c.id, label: invCategoryName(cats, c.id) })).sort((a, b) => a.label.localeCompare(b.label, locale))

export const STATUSES: Status[] = ['use', 'lent', 'repair', 'gone']
export const statusLabel = (s: string | null | undefined) =>
  s === 'lent' ? t('inventory|Verliehen') : s === 'repair' ? t('In Reparatur') : s === 'gone' ? t('Ausgeschieden') : t('In Verwendung')
export const REASONS = ['sold', 'returned', 'gifted', 'discarded', 'lost', 'stolen', 'inherited']
export const reasonLabel = (r: string | null | undefined): string => ({
  sold: t('Veräußert/weggegeben'), returned: t('Zurückgegeben'), gifted: t('Verschenkt'), discarded: t('Entsorgt'), lost: t('Verloren'), stolen: t('Gestohlen'), inherited: t('Vererbt'),
} as Record<string, string>)[r ?? ''] ?? ''
export const CONDITIONS = ['new', 'good', 'used', 'defective']
export const conditionLabel = (c: string) => c === 'new' ? t('inventory|Neu') : c === 'good' ? t('inventory|Gut') : c === 'used' ? t('Gebraucht') : t('Defekt')
export const LINK_KINDS = ['photo', 'invoice', 'warranty', 'manual', 'repair', 'other']
export const linkKindLabel = (k: string): string => ({
  photo: t('Foto'), invoice: t('Rechnung'), warranty: t('Garantie'), manual: t('inventory|Anleitung'), repair: t('Reparatur'), other: t('Sonstiges'),
} as Record<string, string>)[k] ?? k

/** „Keller › Regal“, ohne Ort leer. */
export function placePath(places: Place[], id: number | null | undefined): string {
  const names: string[] = []
  for (let p = id; p != null && names.length < 20;) {
    const x: Place | undefined = places.find(a => a.id === p)
    if (!x) break
    names.unshift(x.name)
    p = x.parent
  }
  return names.join(' › ')
}

/** Orte in Baumreihenfolge mit ihrer Tiefe (der Server liefert sie nach Namen sortiert). */
export function placeTree(places: Place[]): { place: Place; depth: number }[] {
  const out: { place: Place; depth: number }[] = []
  const walk = (parent: number | null, depth: number) => {
    for (const p of places) if ((p.parent ?? null) === parent && depth < 20) { out.push({ place: p, depth }); walk(p.id, depth + 1) }
  }
  walk(null, 0)
  return out
}
/** Orte zur Auswahl: der ganze Pfad, damit beim Eintippen auch der übergeordnete Ort findet. */
export const placeItems = (places: Place[]) => placeTree(places).map(x => ({ id: String(x.place.id), label: placePath(places, x.place.id) }))

/** Bezeichnung eines Exemplars innerhalb seines Gegenstands: Nummer in der Reihenfolge des Anlegens, mit Seriennummer. */
export function unitLabel(units: Unit[], id: number): string {
  const sorted = [...units].sort((a, b) => a.id - b.id)
  const n = sorted.findIndex(u => u.id === id)
  const serial = sorted[n]?.serial
  const name = t('Exemplar {n}', { n: n + 1 })
  return serial ? `${name} (${serial})` : name
}

/** Zeitraum eines Exemplars: erworben, bei früheren auch ausgeschieden. */
export function periodText(u: Unit): string {
  const parts: string[] = []
  if (u.bought) parts.push(t('erworben/erhalten {date}', { date: fmtDay(u.bought) }))
  if (u.status === 'gone') parts.push((u.statusDate ? t('ausgeschieden {date}', { date: fmtDay(u.statusDate) }) : t('ausgeschieden'))
    + (u.reason ? ` (${reasonLabel(u.reason)})` : ''))
  return parts.join(' – ')
}

export const thumbUrl = (hid: number, item: number, p: Photo, size = 400) =>
  `${invUrl(hid)}/items/${item}/links/${p.link}/thumb?size=${size}&v=${encodeURIComponent(p.etag)}&quiet=1`

// ---------------- Virtuelle Bäume (wie im DMS, shell/VirtualTree.tsx) ----------------

export const INV_LEVELS = ['category', 'place', 'owner', 'status', 'buy_year', 'buy_month', 'manufacturer']
export const invLevelLabel = (l: string): string => ({
  category: t('Kategorie'), place: t('Ort'), owner: t('Eigentümer'), status: t('Status'), buy_year: t('Kaufjahr'), buy_month: t('Kaufmonat'),
  manufacturer: t('Hersteller'),
} as Record<string, string>)[l] ?? l
export const defaultInvTrees = () => [
  { name: t('Kategorie'), levels: ['category'] },
  { name: t('Ort'), levels: ['place'] },
  { name: t('Kaufdatum'), levels: ['buy_year', 'buy_month'] },
  { name: t('Status'), levels: ['status'] },
]
/** Zeiträume im Baum: neueste zuerst. */
export const invNewestFirst = (l: string) => l === 'buy_year' || l === 'buy_month'

const partyKey = (p: Party) => p.type === 'household' ? 'household' : p.type === 'member' ? 'm:' + (p.user ?? '') : 'x:' + (p.name ?? '')

/**
 * Pfade eines Gegenstands in einem Baum, je Exemplar einer: Ohne die Ebene Status zählen nur vorhandene Exemplare,
 * ausgeschiedene erscheinen dann nicht (außer mit gone, etwa beim Statusfilter „Alle“). Orte stehen verschachtelt („Keller › Regal“).
 */
export function invPaths(r: Row, levels: string[], ctx: { places: Place[]; categories: InvCategory[]; members: Member[] }, gone = false): { level: string; key: string | null; name: string }[][] {
  const units = gone || levels.includes('status') ? r.units : r.units.filter(u => u.status !== 'gone')
  const chain = (u: Unit, level: string) => {
    if (level === 'category') return [{ level, key: r.item.category, name: invCategoryName(ctx.categories, r.item.category) }]
    if (level === 'manufacturer') return [{ level, key: r.item.manufacturer.trim() || null, name: r.item.manufacturer.trim() || t('Ohne Hersteller') }]
    if (level === 'status') return [{ level, key: u.status, name: statusLabel(u.status) }]
    if (level === 'owner') return [{ level, key: partyKey(u.owner), name: partyName(u.owner, ctx.members) }]
    if (level === 'buy_year') return [{ level, key: u.bought?.slice(0, 4) ?? null, name: u.bought?.slice(0, 4) ?? t('Ohne Kaufdatum') }]
    if (level === 'buy_month') {
      // Unter „Ohne Kaufdatum“ des Jahres kein zweiter gleicher Ordner
      if (!u.bought) return levels.includes('buy_year') ? [] : [{ level, key: null, name: t('Ohne Kaufdatum') }]
      const d = new Date(Number(u.bought.slice(0, 4)), Number(u.bought.slice(5, 7)) - 1, 1)
      return [{ level, key: u.bought.slice(0, 7), name: d.toLocaleDateString(locale, levels.includes('buy_year') ? { month: 'long' } : { month: 'long', year: 'numeric' }) }]
    }
    // Ort: vom obersten bis zum Ort des Exemplars
    const list: { level: string; key: string | null; name: string }[] = []
    for (let p = u.place; p != null && list.length < 20;) {
      const x = ctx.places.find(a => a.id === p)
      if (!x) break
      list.unshift({ level, key: String(x.id), name: x.name })
      p = x.parent
    }
    return list.length ? list : [{ level, key: null, name: t('Ohne Ort') }]
  }
  return units.map(u => levels.flatMap(l => chain(u, l)))
}

/**
 * Gegenstände eines Baum-Ordners; Summen nur über die vorhandenen Exemplare, die im Ordner liegen.
 * gone: ausgeschiedene Exemplare mit einordnen (Statusfilter „Alle“, „Ausgeschieden“, „Archiv“), sonst fehlen Gegenstände ohne vorhandenes Exemplar.
 */
export function invTreeList(list: InvList, levels: string[], path: TreeStep[], ctx: { places: Place[]; categories: InvCategory[]; members: Member[] }, gone = false): InvList {
  const items: Row[] = []
  const totals = { count: 0, price: 0, value: 0 }
  for (const r of list.items) {
    const units = gone || levels.includes('status') ? r.units : r.units.filter(u => u.status !== 'gone')
    const paths = invPaths(r, levels, ctx, gone)
    const hit = units.filter((_, i) => inPath([paths[i]], path))
    if (!hit.length) continue
    items.push(r)
    for (const u of hit) if (u.status !== 'gone') { totals.count++; totals.price += u.price ?? 0; totals.value += u.value ?? 0 }
  }
  return { items, totals }
}
