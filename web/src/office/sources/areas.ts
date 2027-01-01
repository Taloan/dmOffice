// Spalten je Bereich: Was „Als Tabelle öffnen“ aus Dokumenten, Haushalt, Inventar und Finanzen übernimmt. Wird erst beim Öffnen geladen.
import { api, type CalEvent, type Collection, type Contact, q, type Task } from '../../api'
import { locale, t } from '../../i18n'
import { type Doc, type Entry as DmsEntry, type Filter, fullName, loadDocs } from '../../dms/model'
import { type Category, type Entry as HhEntry, type Household, categoryName, effect, intervalText, kindLabel, partyName, paymentLabel, type Recurring, type Report } from '../../household/model'
import { invCategoryName, type InvCategory, itemExtra, type Place, placePath, type Row as InvRow, statusLabel } from '../../household/inventory'
import { itemOf } from '../../tasks/shopParse'
import { colName } from '../formula'
import type { Table } from '../table'
import { buildSheet, type SourceColumn, tableOf } from './build'
import { eventId, fixedLink } from './link'
import { inBatches, recurringValue } from './live'
import type { DayRange } from './open'

/** Obergrenze für eine Liste; darüber würde das Öffnen im Browser spürbar dauern. */
const MAX_DOCS = 20000
const total = () => t('Summe')

/** docs: Auswahl; ohne sie die ganze Liste zum Filter, auch noch nicht geladene Einträge. */
export async function dmsTable(title: string, o: { docs?: Doc[]; filter: Filter; entries: DmsEntry[]; vault: boolean; me: string }): Promise<Table> {
  let docs = o.docs
  if (!docs) {
    docs = []
    for (;;) {
      const r = await loadDocs(o.filter, docs.length, 500)
      if (r.total > MAX_DOCS) throw new Error(t('Die Liste enthält {n} Dokumente. Möglich sind bis zu {max}. Ein Filter oder eine Auswahl verkleinert die Liste.', { n: r.total, max: MAX_DOCS }))
      docs.push(...r.items)
      if (!r.items.length || docs.length >= r.total) break
    }
    // Kam beim Laden etwas dazu, verschieben sich die Seiten: keine Zeile doppelt
    docs = [...new Map(docs.map(d => [d.id, d])).values()]
  }
  return tableOf(buildSheet<Doc>({ name: title, total: total(), rows: docs, link: d => fixedLink(o.vault ? 'dms-vault' : 'dms', d.id, d.title, o.me), cols: [
    { title: t('Datum'), kind: 'date', value: d => d.docDate },
    { title: t('Korrespondent'), width: 200, value: d => fullName(o.entries, d.correspondent) },
    { title: t('Dokumenttyp'), width: 150, value: d => fullName(o.entries, d.doctype), look: 'quiet' },
    { title: t('Titel'), width: 320, value: d => d.title, link: true },
    { title: t('Betrag'), kind: 'cents', value: d => d.amount, sum: true },
  ] }))
}


export function inventoryTable(rows: InvRow[], o: { h: Household; places: Place[]; categories: InvCategory[] }): Table {
  // Eine Zeile je Exemplar: Preis, Ort und Garantie gehören zum einzelnen Stück
  const units = rows.flatMap(r => r.units.map(u => ({ r, u })))
  return tableOf(buildSheet({ name: t('Inventar'), total: total(), rows: units, link: x => fixedLink('inventory', `${o.h.id}/${x.r.item.id}/${x.u.id}`, x.r.item.name), cols: [
    { title: t('Gegenstand'), width: 220, value: x => x.r.item.name, link: true },
    { title: t('Hersteller und Modell'), value: x => itemExtra(x.r.item), look: 'quiet' },
    { title: t('Kategorie'), width: 150, value: x => invCategoryName(o.categories, x.r.item.category) },
    { title: t('Ort'), value: x => placePath(o.places, x.u.place) },
    { title: t('Eigentümer'), width: 150, value: x => partyName(x.u.owner, o.h.members) },
    { title: t('Status'), width: 120, value: x => statusLabel(x.u.status) },
    { title: t('Seriennummer'), width: 150, value: x => x.u.serial, look: 'quiet' },
    { title: t('Kaufdatum'), kind: 'date', value: x => x.u.bought },
    { title: t('Garantie bis'), kind: 'date', value: x => x.u.warranty },
    { title: t('Kaufpreis'), kind: 'cents', value: x => x.u.price, sum: true },
    { title: t('Aktueller Wert'), kind: 'cents', value: x => x.u.value, sum: true },
  ] }))
}

export const householdTable = (rows: HhEntry[], h: Household, cats: Category[]): Table =>
  tableOf(buildSheet<HhEntry>({ name: t('household|Buchungen'), total: total(), rows, link: e => fixedLink('household', `${h.id}/${e.id}`, partyName(e.kind === 'income' ? e.payer : e.payee, h.members)), cols: [
    { title: t('Datum'), kind: 'date', value: e => e.date },
    { title: t('Art'), width: 110, value: e => kindLabel(e.kind) },
    { title: t('Kategorie'), width: 170, value: e => categoryName(cats, e.category) },
    { title: t('Zahler'), value: e => partyName(e.payer, h.members) },
    { title: t('Empfänger'), value: e => partyName(e.payee, h.members), link: true },
    { title: t('Zahlart'), width: 110, value: e => paymentLabel(e.payment), look: 'quiet' },
    { title: t('Notiz'), width: 240, value: e => e.note },
    // Keine Summe über Beträge: Einnahmen und Ausgaben stehen beide positiv in der Spalte
    { title: t('Betrag'), kind: 'cents', value: e => e.amount },
    { title: t('Haushaltssaldo'), kind: 'cents', width: 130, value: e => effect(e), sum: true },
  ] }))

const PER_YEAR = { day: 365, week: 52, month: 12, year: 1 }
/** Wiederkehrende Buchungen, also auch Verträge, mit den Kosten im Monat und im Jahr als Formel; Beendetes zählt nicht. */
export const recurringTable = (rows: Recurring[], h: Household, cats: Category[]): Table => {
  const party = (r: Recurring) => partyName(r.kind === 'income' ? r.payer : r.payee, h.members)
  const AMOUNT = 7, TIMES = 8
  return tableOf(buildSheet<Recurring>({ name: t('Wiederkehrende Buchungen'), total: total(), rows, link: r => fixedLink('recurring', `${h.id}/${r.id}`, r.note || party(r)), cols: [
    { title: t('Bezeichnung'), width: 240, value: r => r.note || party(r), link: true },
    { title: t('Geschäftspartner'), value: party },
    { title: t('Art'), width: 110, value: r => kindLabel(r.kind), look: 'quiet' },
    { title: t('Kategorie'), width: 170, value: r => categoryName(cats, r.category), look: 'quiet' },
    { title: t('Intervall'), width: 130, value: r => intervalText(r), look: 'quiet' },
    { title: t('Nächste Buchung'), kind: 'date', value: r => r.next },
    { title: t('Läuft bis'), kind: 'date', value: r => r.end },
    { title: t('Betrag'), kind: 'cents', value: recurringValue },
    { title: t('Buchungen im Jahr'), kind: 'num', value: r => r.next ? Number((PER_YEAR[r.unit] / Math.max(1, r.every)).toPrecision(8)) : 0, look: 'quiet' },
    { title: t('Im Monat'), kind: 'cents', value: () => null, formula: (_, at) => `ROUND(${at(AMOUNT)}*${at(TIMES)}/12,2)`, sum: true },
    { title: t('Im Jahr'), kind: 'cents', value: () => null, formula: (_, at) => `ROUND(${at(AMOUNT)}*${at(TIMES)},2)`, sum: true, look: 'strong' },
  ] }))
}

/** Obergrenze der Auswertung: je Monat ein Abruf */
const MAX_MONTHS = 60
const monthsBetween = (from: string, to: string) => {
  const out: string[] = []
  for (let [y, m] = from.split('-').map(Number); ; m === 12 ? (y++, m = 1) : m++) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    if (k > to) return out
    out.push(k)
  }
}
/** Haushaltsauswertung als Kategorie × Monat. Ausgaben und, wenn es welche gibt, Einnahmen auf einem zweiten Blatt. */
export async function reportTable(h: Household, cats: Category[], all: boolean, shown: Report): Promise<Table> {
  const keys = shown.months.map(m => m.key).sort()
  const months = keys.length ? monthsBetween(keys[0], keys[keys.length - 1]) : []
  if (!months.length) throw new Error(t('Keine Buchungen in diesem Zeitraum.'))
  if (months.length > MAX_MONTHS) throw new Error(t('Der Zeitraum umfasst {n} Monate. Möglich sind bis zu {max}. Du kannst einen kürzeren Zeitraum wählen.', { n: months.length, max: MAX_MONTHS }))
  const reports = await inBatches(months, 6, m => {
    const [y, n] = m.split('-').map(Number)
    return api.get<Report>(`/api/household/${h.id}/report?` + q({ from: `${m}-01`, to: `${m}-${new Date(y, n, 0).getDate()}`, scope: all ? 'all' : undefined }))
  })
  const sheet = (name: string, parts: (r: Report) => { name: string; amount: number }[]) => {
    const rows = new Map<string, number[]>()
    reports.forEach((r, i) => { for (const p of parts(r)) { const row = rows.get(p.name) ?? rows.set(p.name, months.map(() => 0)).get(p.name)!; row[i] += p.amount } })
    const list = [...rows].map(([name, v]) => ({ name, v })).filter(x => x.v.some(Boolean)).sort((a, b) => sumOf(b.v) - sumOf(a.v))
    const SUM = months.length + 1, all = `${colName(SUM)}$${list.length + 2}`
    const cols: SourceColumn<{ name: string; v: number[] }>[] = [
      { title: t('Kategorie'), value: x => x.name },
      ...months.map((m, i): SourceColumn<{ name: string; v: number[] }> => ({ title: new Date(`${m}-15T12:00:00`).toLocaleDateString(locale, { month: 'short', year: 'numeric' }), kind: 'cents', value: x => x.v[i], sum: true })),
      { title: t('Summe'), kind: 'cents', value: () => null, formula: (_, at) => `SUM(${at(1)}:${at(SUM - 1)})`, sum: true, look: 'strong' },
      { title: t('Anteil'), kind: 'share', value: () => null, formula: (_, at) => `IF(${all}=0,0,${at(SUM)}/${all})`, sum: true, look: 'quiet' },
    ]
    return list.length ? buildSheet({ name, total: total(), rows: list, cols }) : null
  }
  const named = (x: { key: string | null; amount: number }[]) => x.map(s => ({ name: categoryName(cats, s.key), amount: s.amount }))
  const sheets = [
    // Pfand zählt zu den Kosten, gehört aber zu keiner Kategorie
    sheet(t('Ausgaben'), r => [...named(r.byCategory), { name: t('Pfand'), amount: r.pfand.saldo }]),
    sheet(t('Einnahmen'), r => named(r.byIncome ?? [])),
  ].filter(x => x != null)
  if (!sheets.length) throw new Error(t('Keine Ausgaben in diesem Zeitraum.'))
  return tableOf(...sheets)
}
const sumOf = (v: number[]) => v.reduce((a, b) => a + b, 0)

/** Termine eines Zeitraums, etwa als Stundenzettel. Ganztägige Termine haben keine Stunden. */
export async function eventTable(range: DayRange, calendars: Collection[], me: string): Promise<Table> {
  const from = new Date(range.from + 'T00:00:00'), end = new Date(range.to + 'T00:00:00')
  end.setDate(end.getDate() + 1)
  const first = range.from
  const list = calendars.length ? (await api.get<CalEvent[]>('/api/pim/events?' + q({ from: from.toISOString(), to: end.toISOString(), calendars: calendars.map(c => c.id).join(',') }))) : []
  const iso = (d: Date) => d.toLocaleDateString('sv-SE'), time = (d: Date) => d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }), short = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(locale)
  const rows = list.map(e => {
    const a = new Date(e.start), b = new Date(e.end)
    if (!e.allDay) { const day = iso(a), last = iso(b); return { e, day, start: time(a), end: last === day ? time(b) : `${short(last)} ${time(b)}`, hours: Number(((b.getTime() - a.getTime()) / 3_600_000).toFixed(4)) } }
    // Das Ende eines ganztägigen Termins ist der Tag danach
    const day = e.start.slice(0, 10), last = new Date(e.end.slice(0, 10) + 'T12:00:00Z')
    last.setUTCDate(last.getUTCDate() - 1)
    const until = last.toISOString().slice(0, 10)
    return { e, day, start: t('Ganztägig'), end: until > day ? short(until) : '', hours: null }
  }).filter(x => x.day <= range.to && (x.e.allDay ? x.e.end.slice(0, 10) > first : true)).sort((a, b) => a.day.localeCompare(b.day) || a.e.start.localeCompare(b.e.start))
  if (!rows.length) throw new Error(t('In diesem Zeitraum gibt es keine Termine in den eingeblendeten Kalendern.'))
  return tableOf(buildSheet({ name: t('Termine'), total: total(), rows, link: x => fixedLink('event', eventId(x.e.uri, x.day), x.e.title, me), cols: [
    { title: t('Datum'), kind: 'date', value: x => x.day },
    { title: t('Beginn'), width: 110, value: x => x.start },
    { title: t('Ende'), width: 170, value: x => x.end },
    { title: t('column|Stunden'), kind: 'num', value: x => x.hours, sum: true, look: 'strong' },
    { title: t('Titel'), width: 320, value: x => x.e.title, link: true },
    { title: t('Kalender'), width: 160, value: x => calendars.find(c => c.id === x.e.calendar)?.name, look: 'quiet' },
    { title: t('Ort'), width: 240, value: x => x.e.location },
  ] }))
}

/** shop: Einkaufs- oder Checkliste mit Artikel, Menge und Abteilung */
export function taskTable(title: string, rows: Task[], o: { shop: boolean; lists: Collection[]; names: Record<string, string>; me: string; section: (s: string) => string; sectionTitle: string; dueDay: (d: string) => string }): Table {
  const link = (x: Task) => fixedLink('task', encodeURIComponent(x.uri), x.title, o.me)
  const done = { title: t('Erledigt'), width: 90, value: (x: Task) => x.completed ? t('ja') : '' }
  return tableOf(buildSheet<Task>({ name: title, rows, link, cols: o.shop ? [
    { title: t('Artikel'), width: 300, value: x => itemOf(x).item, link: true },
    // Als Zahl, wenn die Menge eine ist, damit sich rechnen lässt
    { title: t('Menge'), kind: 'num', value: x => { const v = itemOf(x).qty; return /^\d+([.,]\d+)?$/.test(v) ? Number(v.replace(',', '.')) : v } },
    { title: t('Einheit'), width: 100, value: x => itemOf(x).unit, look: 'quiet' },
    { title: o.sectionTitle, value: x => x.section ? o.section(x.section) : '', look: 'quiet' },
    done,
  ] : [
    { title: t('Titel'), width: 340, value: x => x.title, link: true },
    { title: t('Liste'), value: x => o.lists.find(l => l.id === x.list)?.name, look: 'quiet' },
    { title: t('Fällig'), kind: 'date', value: x => x.due ? o.dueDay(x.due) : null },
    { title: t('Wichtig'), width: 90, value: x => x.priority > 0 && x.priority <= 4 ? t('ja') : '' },
    { title: t('Zugewiesen an'), value: x => x.assignee ? o.names[x.assignee] : '' },
    done,
  ] }))
}

export function contactTable(title: string, rows: Contact[], books: Collection[], me: string): Table {
  const home = (c: Contact) => c.addresses[0]
  return tableOf(buildSheet<Contact>({ name: title, rows, link: c => fixedLink('contact', `${c.book}/${encodeURIComponent(c.uri)}`, c.displayName, me), cols: [
    { title: t('Name'), width: 220, value: c => c.displayName, link: true },
    { title: t('Vorname'), width: 150, value: c => c.given },
    { title: t('Nachname'), width: 170, value: c => c.family },
    { title: t('Firma'), width: 200, value: c => c.org },
    { title: t('Straße'), width: 200, value: c => home(c)?.street },
    { title: t('PLZ'), width: 80, value: c => home(c)?.zip },
    { title: t('Ort'), width: 160, value: c => home(c)?.city },
    { title: t('Land'), width: 130, value: c => home(c)?.country },
    { title: t('E-Mail'), width: 240, value: c => c.emails[0]?.value },
    { title: t('Telefon'), width: 170, value: c => c.phones[0]?.value },
    { title: t('Geburtstag'), kind: 'date', value: c => c.birthday },
    { title: t('Adressbuch'), width: 160, value: c => books.find(b => b.id === c.book)?.name, look: 'quiet' },
  ] }))
}

