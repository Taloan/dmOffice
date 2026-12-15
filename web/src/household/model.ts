// Haushaltskasse (Kennung household, 2.2): Datentypen der Schnittstelle /api/household und gemeinsame Helfer. Beträge in Cent, Datum yyyy-MM-dd.
import { locale, t } from '../i18n'
import { fmtDay as shellFmtDay } from '../shell/hooks'

export type PartyType = 'member' | 'household' | 'external'
export interface Party { type: PartyType; user?: string | null; name?: string | null }

export interface Member { id: string; name: string; state: 'invited' | 'active'; founder: boolean }
export interface Household { id: number; name: string; founder: string; isFounder: boolean; members: Member[]; balance: number }
export interface Invite { id: number; name: string; by: { id: string; name: string } | null }

export type ItemKind = 'item' | 'deposit' | 'discount' | 'diff'
export interface Item {
  name: string; kind: ItemKind; qty?: number | null; unit?: string | null; price?: number | null; amount: number; rate?: number | null
  category?: string | null; catFrom?: string | null; calc?: boolean; unsure?: boolean
  /** Nur beim Bon übernehmen: Ausschnitt aus dem Bild (data:-Adresse) und Steuerbuchstabe */
  crop?: string | null; tax?: string | null
  /** Kennzeichen einer ins Inventar übernommenen Position (vergibt der Server) */
  ref?: string | null // [feature:hhitems]
}

export interface Entry {
  id: number; household?: number; kind?: 'expense' | 'income' | 'transfer'; date: string; amount: number; payer: Party; payee: Party
  category?: string | null; payment?: string | null; note: string; items: Item[]; receiptUser?: string | null; receiptPath?: string | null
  receiptFile?: number | null; receiptHash?: string | null
  source?: string; recurring?: number | null; bankLink?: number | null; bankTx?: number | null; bankRef?: string | null; author?: string; created?: number; modified?: number
}

/** Kurzangaben einer Buchung (doppelte Belege, ähnliche Buchungen, Vorschläge zu Bankumsätzen). */
export interface Brief {
  id: number; date: string; amount: number; kind: string; party: string | null; payer: Party; payee: Party; category: string | null; source: string
  hasReceipt: boolean; bank: boolean; items: number; author: { id: string; name: string }; score: number
}

/** Beleg in „Meine Dateien“, angehängt ohne Texterkennung (oder beim Bon übernehmen): mit Buchungen, die denselben Beleg haben. */
export interface ReceiptInfo { user: string; path: string; file: number | null; hash: string; duplicates: Brief[] }

export interface Recurring {
  id: number; kind?: string; amount: number; payer: Party; payee: Party; category?: string | null; note: string
  unit: 'day' | 'week' | 'month' | 'year'; every: number; start: string; end?: string | null; next?: string | null; author?: string
  /** Bankkonto im Haushalt: bucht erst die Lastschrift (Gläubiger-ID, Mandat oder Suchtext erkennen sie) */
  bankLink?: number | null; bankKey?: string | null; creditor?: string | null; mandate?: string | null; match?: string | null
  /** Letzte gebuchte Lastschrift */
  lastDate?: string | null; lastAmount?: number | null
}

export interface Category {
  id: string; name: string | null; income?: boolean
  // [feature:hhitems]
  /** Steht im Inventar zur Wahl; inventoryOnly: nur dort (ohne Buchungen) */
  inventory?: boolean; inventoryOnly?: boolean
  // [/feature:hhitems]
}
export interface Settings {
  categories: Category[]; merchants: Record<string, string>; builtinMerchants: Record<string, string>; defaults: string[]
  ocr: boolean; ocrReason?: string | null; ai: boolean
  inventoryOnly?: Category[] // [feature:hhitems]
}

export interface ScanAnswer {
  merchant: string | null; date: string | null; total: number | null; payment: string | null; sumFound: boolean; rates: Record<string, number>
  items: (Item & { amount: number | null })[]; receipt: ReceiptInfo
  /** Gelesene und vorhandene PDF-Seiten (mehr als 4 werden nicht gelesen) */
  pages?: number; pagesTotal?: number
  /** receipt = Kassenbon, invoice = Rechnung (Positionen nur aus einer E-Rechnung) */
  kind?: 'receipt' | 'invoice'
  /** ocr = Texterkennung, text = Textebene der PDF, einvoice = E-Rechnung */
  source?: 'ocr' | 'text' | 'einvoice'
  number?: string | null
  credit?: boolean
}

export interface Slice { key: string | null; amount: number; count: number }
export interface Report {
  from: string | null; to: string | null; scope: 'all' | 'household'; costs: number; count: number; paidByMembers: number; deposits: number; payouts: number
  income: number; startBalance: number; change: number; balance: number; pfand: { paid: number; back: number; saldo: number }
  byCategory: Slice[]; byIncome?: Slice[]; byMerchant: Slice[]; months: { key: string; costs: number; in: number; out: number }[]
}

/** Beleg zum Prüfen (Mail, Dateien, DMS, Mailregel, Hochladen): wird im Hintergrund gelesen, gebucht erst nach Prüfung. */
export interface Pending {
  id: number; name: string; path: string; state: 'queued' | 'reading' | 'ready' | 'error'; error: string | null
  /** file, dms, mail oder leer (hochgeladen) */
  origin: string; at: string
  merchant: string | null; date: string | null; total: number | null; kind: 'receipt' | 'invoice' | null; items: number
}

export const pendingStateLabel = (s: Pending['state']) =>
  s === 'queued' ? t('Wartet') : s === 'reading' ? t('Wird gelesen …') : s === 'ready' ? t('Gelesen') : t('Fehler')

export const pendingOriginLabel = (o: string) =>
  o === 'mail' ? t('Mail') : o === 'dms' ? t('DMS') : o === 'file' ? t('Dateien') : t('Hochgeladen')

export const HOME: Party = { type: 'household' }

/** Namen der mitgelieferten Kategorien (der Server speichert nur die Kennung, eigene Kategorien haben einen Namen). */
const defaultNames = (): Record<string, string> => ({
  food: t('Lebensmittel und Getränke'), drugstore: t('Drogerie und Gesundheit'), household: t('household|Haushalt'), electronics: t('Elektronik'),
  clothing: t('Kleidung und Schuhe'), home: t('Wohnen und Garten'), leisure: t('Freizeit'), pet: t('Haustier'), other: t('Sonstiges'),
  salary: t('Lohn und Gehalt'), benefits: t('Staatliche Leistungen'), refund: t('Erstattungen'), income: t('Sonstige Einnahmen'),
  // [feature:hhitems]
  furniture: t('Möbel'), appliances: t('Haushaltsgeräte'), tools: t('Werkzeug'), hobby: t('Hobby'), valuables: t('Schmuck und Wertsachen'),
  // [/feature:hhitems]
})
export const defaultCategoryName = (id: string): string => defaultNames()[id] ?? id

/**
 * Kategorie eines Händlers: eigene Zuordnung, sonst mitgelieferte. Genau gleicher Name zuerst, sonst der längste bekannte Händler,
 * der als ganzes Wort im Namen steht (Bankumsatz „LIDL DIENSTLEISTUNG GMBH“ → Lidl).
 */
export function merchantMatch(settings: Pick<Settings, 'merchants' | 'builtinMerchants'>, merchant: string | null | undefined): { name: string; category: string } | null {
  const m = (merchant ?? '').trim().toLowerCase()
  if (!m) return null
  const all = [...Object.entries(settings.merchants), ...Object.entries(settings.builtinMerchants)]
  const exact = all.find(([k]) => k.toLowerCase() === m)
  if (exact) return { name: exact[0], category: exact[1] }
  const words = ` ${m.replace(/[^\p{L}\p{N}&]+/gu, ' ')} `
  const hit = all.filter(([k]) => k.trim().length > 1 && words.includes(` ${k.toLowerCase().replace(/[^\p{L}\p{N}&]+/gu, ' ').trim()} `))
    .sort((a, b) => b[0].length - a[0].length)[0]
  return hit ? { name: hit[0], category: hit[1] } : null
}

export const categoryName = (cats: Category[], id: string | null | undefined): string => {
  if (!id) return t('Unbekannt')
  const c = cats.find(x => x.id === id)
  // Gelöschte (oder nur im Inventar geführte) Kategorie: wie angekündigt „Unbekannt“ statt der internen Kennung
  return c?.name ?? defaultNames()[id] ?? t('Unbekannt')
}

export const fmtMoney = (cents: number) => (cents / 100).toLocaleString(locale, { style: 'currency', currency: 'EUR' })
/** Tag (YYYY-MM-DD) im Datumsformat aus den Einstellungen */
export const fmtDay = (d: string | null | undefined) => d ? shellFmtDay(new Date(d + 'T12:00:00')) : ''
/** Zeitpunkt (ms) als Tag im Datumsformat aus den Einstellungen */
export const fmtAt = (ms: number) => shellFmtDay(new Date(ms))
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const today = () => iso(new Date())

/** Name eines Beteiligten: Mitglied, „Haushalt gesamt“ oder der Dritte. */
export function partyName(p: Party, members: Member[]): string {
  if (p.type === 'household') return t('Haushalt gesamt')
  if (p.type === 'member') return members.find(m => m.id === p.user)?.name ?? t('Ehemaliges Mitglied')
  return p.name || t('Unbekannt')
}

/** Wirkung auf den Haushaltssaldo (wie HhEntry.Effect auf dem Server). */
export const effect = (e: { amount: number; payer: Party; payee: Party }) =>
  (e.payee.type === 'household' ? e.amount : 0) - (e.payer.type === 'household' ? e.amount : 0)

export const kindOf = (payer: Party, payee: Party): 'expense' | 'income' | 'transfer' =>
  payee.type === 'external' ? 'expense' : payer.type === 'external' ? 'income' : 'transfer'

export const kindLabel = (k: string | undefined) => k === 'income' ? t('Einnahme') : k === 'transfer' ? t('Zwischen Mitgliedern und Haushalt') : t('Ausgabe')

export const paymentLabel = (p: string | null | undefined) =>
  p === 'cash' ? t('Bar') : p === 'card' ? t('Karte') : p === 'transfer' ? t('Überweisung') : p === 'other' ? t('Andere') : ''

export const sourceLabel = (s: string | undefined) =>
  s === 'receipt' ? t('Bon') : s === 'bank' ? t('Bankumsatz') : s === 'recurring' ? t('Wiederkehrende Buchung') : t('Von Hand')

export function intervalText(r: Pick<Recurring, 'unit' | 'every'>): string {
  const n = r.every
  if (r.unit === 'day') return n === 1 ? t('Täglich') : t('Alle {n} Tage', { n })
  if (r.unit === 'week') return n === 1 ? t('Wöchentlich') : t('Alle {n} Wochen', { n })
  if (r.unit === 'year') return n === 1 ? t('Jährlich') : t('Alle {n} Jahre', { n })
  return n === 1 ? t('Monatlich') : t('Alle {n} Monate', { n })
}

/** Zeiträume der Listen und der Auswertung. */
export type Period = 'month' | 'lastMonth' | 'year' | 'lastYear' | 'all'
export const periodLabel = (p: Period) => ({
  month: t('Dieser Monat'), lastMonth: t('Letzter Monat'), year: t('Dieses Jahr'), lastYear: t('Letztes Jahr'), all: t('Alles'),
})[p]
export function periodRange(p: Period): { from?: string; to?: string } {
  const d = new Date()
  const y = d.getFullYear(), m = d.getMonth()
  if (p === 'month') return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) }
  if (p === 'lastMonth') return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) }
  if (p === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` }
  if (p === 'lastYear') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }
  return {}
}

/** Eine Zeile „12.11.2026 · REWE · 25,99 € (Anna)“ für Hinweise auf doppelte oder ähnliche Buchungen. */
export const briefText = (b: Brief, members: Member[]) =>
  `${fmtDay(b.date)} · ${b.party || partyName(b.kind === 'income' ? b.payer : b.payee, members)} · ${fmtMoney(b.amount)} (${b.author.name})`

/** Liegt der Beleg im Ordner, den der Haushalt für hochgeladene Belege anlegt? */
export const inReceipts = (path: string | null | undefined) => !!path && /^Receipts\//i.test(path)

/** Summe der Positionen (Pfand, Rabatt und Differenz zählen mit). */
export const itemsSum = (items: Item[]) => items.reduce((n, i) => n + (i.amount || 0), 0)
