// Haushaltskasse (Kennung household, 2.2): Dialoge für Buchung (mit Bon und Positionen), wiederkehrende Buchung, Einladung, Bankkonto.
import {
  Button, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Option, Select, Spinner, Tab, TabList, Textarea,
  makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import {
  Add16Regular, Calculator16Regular, Delete16Regular, Dismiss16Regular, DocumentArrowUp16Regular, FolderOpen16Regular, Warning16Regular,
} from '@fluentui/react-icons'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { api, apiUrl, featureOn, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { moneyText, parseMoney } from '../dms/money'
import { askChoice, askConfirm } from '../shell/context'
import { AblagePicker } from '../shell/AblagePicker'
import { FilterSelect } from '../shell/FilterSelect'
import { PdfPagesView } from '../files/Viewer'
import { changed } from './changed'
import { useInventoryTake } from './InventoryDialogs' // [feature:hhitems]
import { useFilePreview } from '../files/FilePreview'
import { RibbonDivider } from '../shell/Ribbon'
import { RibbonSection } from '../shell/Ribbon' // [feature:ribbongroups]
import {
  Brief, Category, Entry, HOME, Item, Member, Party, ReceiptInfo, Recurring, Settings, briefText, categoryName, fmtMoney, inReceipts, itemsSum, kindOf, today,
  fmtDay, partyName, sourceLabel, // [feature:hhdouble]
} from './model'

const useStyles = makeStyles({
  // Feste Spalte je Feld: sonst drückt ein langer Mitgliedsname die Auswahl über den Dialogrand
  form: { display: 'flex', flexDirection: 'column', gap: '10px', '& .fui-Field': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  two: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  party: { display: 'flex', gap: '6px', '& > *': { minWidth: 0 }, '& > :first-child': { flex: '0 0 46%' }, '& > :last-child': { flex: 1 } },
  wide: { maxWidth: 'min(1280px, 96vw)', width: '96vw' },
  normal: { maxWidth: '720px', width: '96vw' },
  split: { display: 'grid', gridTemplateColumns: 'minmax(0, 0.8fr) minmax(0, 1.6fr)', gap: '16px', alignItems: 'start', '@media (max-width: 900px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  doc: {
    height: '66vh', overflow: 'auto', padding: '4px', backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium,
    '& img': { width: '100%', display: 'block' }, '@media (max-width: 900px)': { height: '30vh' },
  },
  missing: { display: 'flex', gap: '6px', alignItems: 'center', padding: '16px', color: tokens.colorPaletteDarkOrangeForeground1 },
  // Feste Höhe: der Dialog scrollt nicht, nur die Positionen
  body: { height: '66vh', display: 'flex', flexDirection: 'column', gap: '10px', minHeight: 0 },
  lines: { flex: 1, minHeight: 0, overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  head: {
    display: 'grid', gridTemplateColumns: 'minmax(140px, 1fr) 58px 84px 90px 64px minmax(130px, 0.8fr) 22px 28px', gap: '4px', padding: '4px 6px',
    fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground2, position: 'sticky', top: 0, zIndex: 1,
    backgroundColor: tokens.colorNeutralBackground2, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  line: {
    display: 'grid', gridTemplateColumns: 'minmax(140px, 1fr) 58px 84px 90px 64px minmax(130px, 0.8fr) 22px 28px', gap: '4px', padding: '3px 6px',
    alignItems: 'center', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, '& > *': { minWidth: 0 }, '& input': { minWidth: 0 },
  },
  // [feature:hhitems]
  // Eine Spalte mehr für „Ins Inventar übernehmen“
  taking: { gridTemplateColumns: 'minmax(120px, 1fr) 52px 80px 86px 62px minmax(116px, 0.8fr) 22px 28px 28px' },
  // [/feature:hhitems]
  unsure: { boxShadow: `inset 3px 0 0 ${tokens.colorPaletteDarkOrangeBorder2}`, backgroundColor: tokens.colorPaletteDarkOrangeBackground1 },
  crop: { gridColumn: '1 / -1', '& img': { maxWidth: '100%', maxHeight: '90px', display: 'block', borderRadius: '2px', border: `1px solid ${tokens.colorNeutralStroke2}` } },
  num: { textAlign: 'right' },
  flag: { display: 'inline-flex', color: tokens.colorPaletteDarkOrangeForeground1 },
  calc: { display: 'inline-flex', color: tokens.colorBrandForeground1 },
  check: {
    display: 'flex', flexWrap: 'wrap', gap: '4px 18px', padding: '6px 10px', borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2, fontSize: tokens.fontSizeBase300,
  },
  ok: { color: tokens.colorPaletteGreenForeground1, fontWeight: tokens.fontWeightSemibold },
  bad: { color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  tools: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  drop: {
    display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px', borderRadius: tokens.borderRadiusMedium,
    border: `1px dashed ${tokens.colorNeutralStroke1}`, minHeight: '120px',
  },
  dropping: { border: `1px dashed ${tokens.colorBrandStroke1}`, backgroundColor: tokens.colorBrandBackground2 },
  warn: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '8px 10px', borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteDarkOrangeBackground1, color: tokens.colorNeutralForeground1 },
  // [feature:hhdouble]
  doubles: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '10px' },
  double: {
    display: 'flex', gap: '10px', alignItems: 'center', padding: '8px 10px', borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, '& > :first-child': { flex: 1, minWidth: 0 },
    '@media (max-width: 500px)': { flexDirection: 'column', alignItems: 'stretch' },
  },
  doubleTools: { display: 'flex', gap: '4px', flexWrap: 'wrap' },
  // [/feature:hhdouble]
})

/** Ordner, in denen Belege meist liegen (Kamera-Uploads der App, dieser Monat zuerst). */
export function cameraFolders(): string[] {
  const d = new Date()
  const y = String(d.getFullYear()), m = String(d.getMonth() + 1).padStart(2, '0')
  return [`Uploads/Camera/${y}/${m}`, `Uploads/Camera/${y}`, 'Uploads/Camera', 'Uploads']
}
export const RECEIPT_ACCEPT = 'image/*,.heic,.heif,application/pdf'
export const isReceiptName = (name: string) => /\.(jpe?g|png|webp|heic|heif|pdf)$/i.test(name)
export const isPdfName = (name: string) => /\.pdf$/i.test(name)

/** Beleg ohne Texterkennung hochladen (landet in Household/Receipts/<Jahr>). */
export const uploadReceipt = (hid: number, f: File, date?: string) => {
  const form = new FormData()
  form.append('file', f)
  return api.form<ReceiptInfo>(`/api/household/${hid}/receipt?` + q({ date: date || undefined }), form)
}

/** Hochgeladenen, nicht gebrauchten Beleg wieder entfernen (Papierkorb); der Server lehnt ab, wenn eine Buchung ihn nutzt. */
export const dropUpload = (hid: number, path: string) => api.del(`/api/household/${hid}/receipt-file?` + q({ path }))

/**
 * Vor dem Speichern einer neuen Buchung: ähnliche Buchungen (gleicher Betrag, ±10 Tage) und derselbe Beleg in einer anderen Buchung.
 * Gibt true zurück, wenn gespeichert werden soll.
 */
export async function checkDouble(hid: number, e: Entry, members: Member[]): Promise<boolean> {
  const income = kindOf(e.payer, e.payee) === 'income'
  const party = income ? e.payer.name : e.payee.name
  const r = await api.get<{ similar: Brief[]; sameReceipt: Brief[] }>(`/api/household/${hid}/similar?` + q({
    amount: String(e.amount), date: e.date, income: String(income), party: party || undefined, except: e.id ? String(e.id) : undefined, hash: e.receiptHash || undefined,
  }))
  const list = [...r.sameReceipt, ...r.similar.filter(x => !r.sameReceipt.some(y => y.id === x.id))]
  if (!list.length) return true
  const text = (r.sameReceipt.length ? t('Dieser Beleg gehört schon zu einer Buchung.') + ' ' : '')
    + t('Mögliche doppelte Buchung: {list}. Trotzdem speichern?', { list: list.slice(0, 3).map(b => briefText(b, members)).join('; ') })
  return askConfirm(t('Schon erfasst?'), text, t('Trotzdem speichern'))
}

// [feature:hhdouble]
/** Warum eine vorhandene Buchung als doppelt gilt: derselbe Beleg, derselbe Bon (Händler, Datum, Betrag) oder nur ähnlich. */
export type DoubleWhy = 'receipt' | 'bon' | 'similar'
export type DoubleFound = Brief & { why: DoubleWhy }

/** Vorhandene Buchungen, die die neue doppeln könnten - stärkster Grund zuerst. */
export async function findDouble(hid: number, e: Entry): Promise<DoubleFound[]> {
  const income = kindOf(e.payer, e.payee) === 'income'
  const party = income ? e.payer.name : e.payee.name
  const r = await api.get<{ similar: Brief[]; sameReceipt: Brief[]; sameBon?: number[] }>(`/api/household/${hid}/similar?` + q({
    amount: String(e.amount), date: e.date, income: String(income), party: party || undefined, except: e.id ? String(e.id) : undefined, hash: e.receiptHash || undefined,
  }))
  const bon = new Set(r.sameBon ?? [])
  const list: DoubleFound[] = r.sameReceipt.map(b => ({ ...b, why: 'receipt' as const }))
  for (const b of r.similar) if (!list.some(x => x.id === b.id)) list.push({ ...b, why: bon.has(b.id) ? 'bon' : 'similar' })
  const rank = { receipt: 0, bon: 1, similar: 2 }
  return list.sort((a, b) => rank[a.why] - rank[b.why])
}

/**
 * Hinweis vor dem Anlegen: Die Buchung gibt es vielleicht schon. Nennt die vorhandenen Buchungen; „Ansehen“ öffnet sie, „Beleg öffnen“ zeigt ihren Beleg.
 * Ergebnis: save (trotzdem anlegen), cancel (nicht anlegen), back (zurück zur Buchung, Esc).
 */
function DoubleDialog({ hid, found, members, settings, names, onDone }: {
  hid: number; found: DoubleFound[]; members: Member[]; settings: Settings; names: string[]; onDone: (c: 'save' | 'cancel' | 'back') => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const preview = useFilePreview(fail)
  const [view, setView] = useState<Entry | null>(null)
  const why = found[0].why
  const lead = why === 'receipt' ? t('Dieser Beleg gehört schon zu einer Buchung.')
    : why === 'bon' ? t('Eine Buchung mit gleichem Händler, Datum und Betrag gibt es schon.')
    : t('Es gibt eine ähnliche Buchung: gleicher Betrag, wenige Tage auseinander.')
  const tag = (w: DoubleWhy) => w === 'receipt' ? t('Gleicher Beleg') : w === 'bon' ? t('Gleicher Händler, Datum und Betrag') : t('Ähnlich')
  const show = (id: number) => api.get<Entry>(`/api/household/${hid}/entries/${id}`).then(setView).catch(fail)
  return <>
    <Dialog open onOpenChange={(_, d) => { if (!d.open && !view) onDone('back') }}>
      <DialogSurface style={{ maxWidth: 560 }}>
        <DialogBody>
          <DialogTitle>{t('Schon erfasst?')}</DialogTitle>
          <DialogContent>
            <div>{lead} {t('Trotzdem eine neue Buchung anlegen?')}</div>
            <div className={s.doubles}>
              {found.slice(0, 5).map(b => <div key={b.id} className={s.double}>
                <div>
                  <div><b>{fmtDay(b.date)} · {b.party || partyName(b.kind === 'income' ? b.payer : b.payee, members)} · {fmtMoney(b.amount)}</b></div>
                  <div className={s.muted}>{[tag(b.why), t('erfasst von {name}', { name: b.author.name }), sourceLabel(b.source),
                    b.items === 1 ? t('1 Position') : b.items ? t('{n} Positionen', { n: b.items }) : ''].filter(Boolean).join(' · ')}</div>
                </div>
                <div className={s.doubleTools}>
                  <Button size="small" onClick={() => show(b.id)}>{t('Ansehen')}</Button>
                  {b.hasReceipt && <Button size="small" onClick={() => preview.open({ url: entryReceiptUrl(hid, b.id), name: '' })}>{t('Beleg öffnen')}</Button>}
                </div>
              </div>)}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => onDone('cancel')}>{t('Abbrechen')}</Button>
            <Button appearance="primary" onClick={() => onDone('save')}>{t('Trotzdem anlegen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
    {view && <EntryDialog hid={hid} title={t('Vorhandene Buchung')} initial={view} members={members} settings={settings} names={names}
      onClose={() => setView(null)}
      onSave={async x => { await api.put<Entry>(`/api/household/${hid}/entries/${x.id}`, x); setView(null) }} />}
    {preview.element}
  </>
}
// [/feature:hhdouble]

/** Platz vorn im Menüband, an dem der gewählte Abschnitt seine Knöpfe zeigt (wie in Finanzen). */
export const ActionSlot = createContext<HTMLElement | null>(null)
export function PageActions({ children }: { children: React.ReactNode }) {
  const el = useContext(ActionSlot)
  if (el) return createPortal(<RibbonSection slot={el} divider>{children}</RibbonSection>, el) // [feature:ribbongroups]
  return el ? createPortal(<>{children}<RibbonDivider /></>, el) : null
}

/** Immer der neueste Wert, auch in einer Rückfrage, die vor der letzten Übernahme begann. */
function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/**
 * Darf der Dialog zugehen? Fragt nur bei geänderten Angaben. Ein Betrag gilt erst nach dem Verlassen des Felds, deshalb wird das Feld
 * vorher verlassen; bleibt der Dialog offen, steht die Schreibmarke wieder darin.
 */
export async function mayDiscard(dirty: () => boolean): Promise<boolean> {
  const field = document.activeElement
  if (field instanceof HTMLInputElement) flushSync(() => field.blur())
  if (!dirty() || await askConfirm('', t('Eingaben verwerfen?'), t('Verwerfen'))) return true
  if (field instanceof HTMLElement && field.isConnected) field.focus()
  return false
}

/** Betrag als Text eingeben, beim Verlassen in Cent übernehmen. */
export function MoneyInput({ value, onChange, size, allowNegative, ...rest }: {
  value: number | null | undefined; onChange: (cents: number | null) => void; size?: 'small' | 'medium'; allowNegative?: boolean
  'aria-label'?: string; autoFocus?: boolean
}) {
  const [text, setText] = useState(value == null ? '' : moneyText(value))
  useEffect(() => { setText(value == null ? '' : moneyText(value)) }, [value])
  const bad = text.trim() !== '' && (parseMoney(text) == null || (!allowNegative && (parseMoney(text) ?? 0) < 0))
  return <Input size={size} value={text} input={{ style: { textAlign: 'right' } }} {...rest}
    style={bad ? { borderColor: tokens.colorPaletteRedBorder2 } : undefined}
    onChange={(_, d) => setText(d.value)}
    onBlur={() => { const v = parseMoney(text); onChange(v); if (v != null) setText(moneyText(v)) }} />
}

/** Auswahl Zahler oder Empfänger: Haushalt gesamt, ein Mitglied oder ein Dritter (Händler, Quelle) mit Namen. */
export function PartyField({ label, value, onChange, members, external, names }: {
  label: string; value: Party; onChange: (p: Party) => void; members: Member[]; external: string; names: string[]
}) {
  const s = useStyles()
  const key = value.type === 'member' ? 'm:' + value.user : value.type
  // Vorschläge nur passend zum Eingetippten (Anfang zuerst), höchstens 12 – die Liste der Händler wächst mit jeder Buchung
  const typed = (value.type === 'external' ? value.name ?? '' : '').trim().toLowerCase()
  const hits = useMemo(() => {
    if (!typed) return []
    const starts = names.filter(n => n.toLowerCase().startsWith(typed))
    const inner = names.filter(n => !n.toLowerCase().startsWith(typed) && n.toLowerCase().includes(typed))
    return [...starts, ...inner].filter(n => n.toLowerCase() !== typed).slice(0, 12)
  }, [names, typed])
  return <Field label={label}>
    <div className={s.party}>
      <Select value={key} aria-label={label} select={{ style: { minWidth: 0 } }} onChange={(_, d) => {
        const v = d.value
        onChange(v === 'household' ? HOME : v === 'external' ? { type: 'external', name: value.type === 'external' ? value.name : '' } : { type: 'member', user: v.slice(2) })
      }}>
        <option value="household">{t('Haushalt gesamt')}</option>
        {members.filter(m => m.state === 'active').map(m => <option key={m.id} value={'m:' + m.id}>{m.name}</option>)}
        <option value="external">{external}</option>
      </Select>
      {value.type === 'external' && <>
        <Combobox freeform style={{ minWidth: 0 }} input={{ style: { minWidth: 0 } }} value={value.name ?? ''} placeholder={t('Name')} aria-label={external} selectedOptions={[]}
          expandIcon={null} open={hits.length > 0 ? undefined : false} listbox={{ style: { maxHeight: 320 } }}
          onChange={e => onChange({ type: 'external', name: e.target.value })}
          onOptionSelect={(_, d) => { if (d.optionValue) onChange({ type: 'external', name: d.optionValue }) }}>
          {hits.map(n => <Option key={n} value={n}>{n}</Option>)}
        </Combobox>
      </>}
    </div>
  </Field>
}

/** Kategorien eines Dialogs: aus den Einstellungen, ergänzt um die im Dialog neu angelegten. create legt eine an und liefert ihre Kennung. */
function useDialogCategories(hid: number, settings: Settings) {
  const [cats, setCats] = useState(settings.categories)
  useEffect(() => setCats(settings.categories), [settings.categories])
  const create = async (name: string, income: boolean) => {
    const known = cats.find(c => !!c.income === income && categoryName(cats, c.id).toLocaleLowerCase() === name.toLocaleLowerCase())
    if (known) return known.id
    await api.put(`/api/household/${hid}/settings`, { categories: [...cats, { id: '', name, ...(income ? { income: true } : {}) }] })
    const fresh = (await api.get<Settings>(`/api/household/${hid}/settings`)).categories
    setCats(fresh)
    return fresh.find(c => !cats.some(o => o.id === c.id))?.id ?? null
  }
  return { cats, create }
}
const newCatLabel = (text: string) => t('„{name}“ als neue Kategorie anlegen', { name: text })

/** Kategorien zur Auswahl; income: nur Einnahme- (true) bzw. Ausgabe-Kategorien (false), „Sonstiges“ und die gewählte immer. */
export const categoryItems = (cats: Category[], income?: boolean, keep?: string | null) =>
  cats.filter(c => income === undefined || !!c.income === income || c.id === 'other' || c.id === keep).map(c => ({ id: c.id, label: categoryName(cats, c.id) }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))

export type EntryTab = 'entry' | 'items' | 'receipt'

/**
 * Buchung anlegen oder ändern. Mit Bon: links das Bild, rechts Reiter „Buchung“ und „Positionen“; unten unter den Positionen die Prüfsumme
 * (Bon, Positionen, Abweichung). Weicht die Summe ab, fragt der Dialog „Trotzdem so übernehmen?“ und bucht dann eine Zeile „Differenz“ (Sonstiges).
 */
export function EntryDialog({ hid, title, initial, members, settings, names, fixedAmount, uploaded, duplicates, startTab, onSave, onClose }: {
  hid: number; title: string; initial: Entry; members: Member[]; settings: Settings; names: string[]
  /** Betrag und Datum kommen vom Bankumsatz und bleiben fest */
  fixedAmount?: boolean
  /** Beleg, der für diese Buchung gerade hochgeladen wurde (beim Abbrechen fragt der Dialog, ob er wieder weg soll) */
  uploaded?: string | null
  /** Buchungen, die denselben Beleg schon haben */
  duplicates?: Brief[]
  startTab?: EntryTab
  onSave: (e: Entry) => Promise<void>; onClose: () => void
}) {
  const s = useStyles()
  const { fail, me } = useApp()
  const [e, setE] = useState<Entry>(initial)
  const [tab, setTab] = useState<EntryTab>(startTab ?? (initial.items.length ? 'items' : 'entry'))
  const [dupes, setDupes] = useState<Brief[]>(duplicates ?? [])
  const [picking, setPicking] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [attaching, setAttaching] = useState(false)
  // In diesem Dialog hochgeladene Belege: werden nicht gebraucht, fragt Abbrechen, ob sie wieder entfernt werden
  const uploads = useRef<string[]>(uploaded ? [uploaded] : [])
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  // [feature:hhdouble]
  const [double, setDouble] = useState<{ found: DoubleFound[]; done: (c: 'save' | 'cancel' | 'back') => void } | null>(null)
  const askDouble = (found: DoubleFound[]) => new Promise<'save' | 'cancel' | 'back'>(res => setDouble({ found, done: c => { setDouble(null); res(c) } }))
  // [/feature:hhdouble]
  const set = (patch: Partial<Entry>) => setE(x => ({ ...x, ...patch }))
  const { cats, create: createCat } = useDialogCategories(hid, settings)
  const kind = kindOf(e.payer, e.payee)
  const catItems = categoryItems(cats, kind === 'transfer' ? undefined : kind === 'income', e.category)
  const itemCats = categoryItems(cats, false)
  const hasItems = e.items.length > 0
  const sum = itemsSum(e.items)
  const diff = e.amount - sum
  const unsure = e.items.filter(i => i.unsure).length

  const setItem = (n: number, patch: Partial<Item>) => setE(x => ({ ...x, items: x.items.map((it, i) => i === n ? { ...it, ...patch } : it) }))
  const removeItem = (n: number) => setE(x => ({ ...x, items: x.items.filter((_, i) => i !== n) }))
  const addItem = () => setE(x => ({ ...x, items: [...x.items, { name: '', kind: 'item', amount: 0, category: x.category ?? null, catFrom: x.category ? 'user' : null }] }))

  // [feature:hhitems]
  const take = useInventoryTake({ hid, members, entry: e, initial, onRef: (n, ref) => setItem(n, { ref }) })
  const lineGrid = take.active ? s.taking : undefined
  // [feature:hhitems:else]
  // const lineGrid = undefined
  // [/feature:hhitems]

  // Unbekannte Kategorien per KI vorschlagen (nur, wenn die KI für das Konto freigegeben ist)
  const askAi = async () => {
    const open = e.items.map((it, i) => ({ it, i })).filter(x => !x.it.category && x.it.kind === 'item' && x.it.name)
    if (!open.length) return
    setAiBusy(true)
    try {
      const r = await api.post<Record<string, string>>(`/api/household/${hid}/categorize`, { merchant: e.payee.type === 'external' ? e.payee.name : null, names: open.map(x => x.it.name) })
      setE(x => ({ ...x, items: x.items.map((it, i) => {
        const k = open.findIndex(o => o.i === i)
        return k >= 0 && r[k] ? { ...it, category: r[k], catFrom: 'ai' } : it
      }) }))
    } catch (err) { fail(err) } finally { setAiBusy(false) }
  }

  const attached = (r: ReceiptInfo) => {
    setE(x => ({ ...x, receiptUser: r.user, receiptPath: r.path, receiptFile: r.file, receiptHash: r.hash }))
    setDupes(r.duplicates.filter(b => b.id !== initial.id))
  }
  const attachUpload = async (f: File) => {
    if (!isReceiptName(f.name) && !/^image\//.test(f.type) && f.type !== 'application/pdf') { fail(new Error(t('Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen.'))); return }
    setAttaching(true)
    try {
      const r = await uploadReceipt(hid, f, e.date)
      uploads.current.push(r.path)
      attached(r)
    } catch (err) { fail(err) } finally { setAttaching(false) }
  }
  const attachFile = async (path: string) => {
    setAttaching(true)
    try { attached(await api.post<ReceiptInfo>(`/api/household/${hid}/receipt-file`, { path })) } catch (err) { fail(err) } finally { setAttaching(false) }
  }
  const detach = () => { setE(x => ({ ...x, receiptUser: null, receiptPath: null, receiptFile: null, receiptHash: null })); setDupes([]) }
  // Hochgeladene Belege, die nicht an der Buchung hängen
  const unused = (keep: string | null | undefined) => uploads.current.filter(p => p !== keep)
  const latest = useLatest(e)
  const cancel = async (skipAsk = false) => {
    if (busy) return
    const left = unused(null)
    if (left.length) {
      // [feature:desktop] Desktop ohne Ablage: kein Pfad in „Meine Dateien“, kein sichtbarer Papierkorb
      const c = featureOn('filearea')
        ? await askChoice(t('Beleg behalten?'), t('Der hochgeladene Beleg liegt in „Meine Dateien“ unter {path}. Behalten oder in den Papierkorb legen?', { path: left[0] }),
          { value: 'drop', label: t('Papierkorb') }, { value: 'keep', label: t('Behalten') })
        : await askChoice(t('Beleg behalten?'), t('Der hochgeladene Beleg gehört zu keiner Buchung. Behalten oder löschen?'),
          { value: 'drop', label: t('Löschen') }, { value: 'keep', label: t('Behalten') })
      if (c == null) return
      if (c === 'drop') for (const p of left) await dropUpload(hid, p).catch(fail)
    } else if (!skipAsk && !await mayDiscard(() => changed(latest.current, initial))) return
    onClose()
  }
  const onDrop = (ev: React.DragEvent) => {
    ev.preventDefault(); setDragging(false)
    const f = ev.dataTransfer.files?.[0]
    if (f) { setTab('receipt'); attachUpload(f) }
  }

  const save = async () => {
    let entry = e
    if (!entry.date) { setTab('entry'); fail(new Error(t('Bitte ein gültiges Datum angeben.'))); return }
    if (hasItems && !(entry.amount > 0)) entry = { ...entry, amount: sum }
    if (!(entry.amount > 0)) { setTab('entry'); fail(new Error(t('Der Betrag muss größer als 0 sein.'))); return }
    const d = entry.amount - itemsSum(entry.items)
    if (hasItems && d !== 0) {
      const ok = await askConfirm(t('Trotzdem so übernehmen?'),
        t('Bon: {a} · Positionen: {b} · Abweichung: {c}. Übernehmen bucht die Abweichung als eigene Zeile „Differenz“ (Kategorie Sonstiges); sonst zurück zu den markierten Zeilen.',
          { a: fmtMoney(entry.amount), b: fmtMoney(itemsSum(entry.items)), c: fmtMoney(d) }), t('Übernehmen'))
      if (!ok) { setTab('items'); return }
      entry = { ...entry, items: [...entry.items, { name: t('Differenz'), kind: 'diff', amount: d, category: 'other', catFrom: 'merchant' }] }
    }
    // Ausschnitte und Steuerbuchstaben gehören nur in den Dialog
    entry = { ...entry, items: entry.items.map(({ crop: _c, tax: _t, ...it }) => it) }
    setBusy(true)
    try {
      // [feature:hhdouble]
      if (!entry.id && !fixedAmount && featureOn('hhdouble')) {
        const found = await findDouble(hid, entry)
        const c = found.length ? await askDouble(found) : 'save'
        if (c === 'back') return
        if (c === 'cancel') { setBusy(false); await cancel(true); return }
      } else
      // [/feature:hhdouble]
      if (!entry.id && !fixedAmount && !await checkDouble(hid, entry, members)) return
      await onSave(entry)
      // Ersetzte, in diesem Dialog hochgeladene Belege braucht niemand mehr
      for (const p of unused(entry.receiptPath)) await dropUpload(hid, p).catch(() => { /* bleibt in Meine Dateien */ })
    } catch (err) { fail(err) } finally { setBusy(false) }
  }

  const entryTab = <div className={s.form}>
    <div className={s.two}>
      <Field label={t('Datum')} required><Input type="date" value={e.date} disabled={fixedAmount} onChange={(_, d) => set({ date: d.value })} /></Field>
      <Field label={hasItems ? t('Summe laut Bon') : t('Betrag')} required>
        {fixedAmount ? <Input value={fmtMoney(e.amount)} disabled /> : <MoneyInput value={e.amount || null} onChange={v => set({ amount: v ?? 0 })} autoFocus={!hasItems} />}
      </Field>
    </div>
    <PartyField label={t('Zahler')} value={e.payer} members={members} external={t('Externe Quelle')} names={names}
      onChange={p => set({ payer: p })} />
    <PartyField label={t('Empfänger')} value={e.payee} members={members} external={t('Händler oder Dritter')} names={names}
      onChange={p => set({ payee: p })} />
    <div className={s.two}>
      <Field label={t('Kategorie')}>
        <FilterSelect items={catItems} value={e.category ?? ''} none={t('Unbekannt')} onChange={id => set({ category: id || null })} aria-label={t('Kategorie')}
          createLabel={newCatLabel} onCreate={name => createCat(name, kind === 'income').then(id => id && set({ category: id })).catch(fail)} />
      </Field>
      <Field label={t('Zahlart (optional)')}>
        <Select value={e.payment ?? ''} onChange={(_, d) => set({ payment: d.value || null })}>
          <option value="">–</option>
          <option value="cash">{t('Bar')}</option>
          <option value="card">{t('Karte')}</option>
          <option value="transfer">{t('Überweisung')}</option>
          <option value="other">{t('Andere')}</option>
        </Select>
      </Field>
    </div>
    <Field label={t('Notiz')}><Textarea value={e.note} resize="vertical" onChange={(_, d) => set({ note: d.value })} /></Field>
    <div className={s.muted}>
      {kind === 'expense' && e.payer.type === 'member' && t('Ein Mitglied zahlt selbst: Die Ausgabe wird erfasst und ausgewertet, der Haushaltssaldo bleibt unverändert.')}
      {kind === 'expense' && e.payer.type === 'household' && t('Ausgabe aus der Haushaltskasse: senkt den Haushaltssaldo.')}
      {kind === 'income' && (e.payee.type === 'household' ? t('Einnahme des Haushalts: erhöht den Haushaltssaldo.') : t('Einnahme eines Mitglieds: erfasst, der Haushaltssaldo bleibt unverändert.'))}
      {kind === 'transfer' && (e.payer.type === 'member' && e.payee.type === 'member'
        ? t('Zwischen zwei Mitgliedern: der Haushaltssaldo bleibt unverändert.')
        : e.payee.type === 'household' ? t('Einzahlung in den Haushalt: erhöht den Haushaltssaldo.') : t('Auszahlung aus dem Haushalt: senkt den Haushaltssaldo.'))}
    </div>
  </div>

  const itemsTab = <div className={s.body}>
    <div className={s.lines}>
      <div className={mergeClasses(s.head, lineGrid)}>
        <span>{t('item|Position')}</span><span className={s.num}>{t('Menge')}</span><span className={s.num}>{t('Einzelpreis')}</span>
        <span className={s.num}>{t('Betrag')}</span><span>{t('MwSt.')}</span><span>{t('Kategorie')}</span><span /><span />
        {/* [feature:hhitems] */}
        {take.active && <span />}
        {/* [/feature:hhitems] */}
      </div>
      {e.items.map((it, n) => (
        <div key={n} className={mergeClasses(s.line, it.unsure && s.unsure, lineGrid)}>
          <Input size="small" value={it.name} aria-label={t('item|Position')} onChange={(_, d) => setItem(n, { name: d.value })} />
          <Input size="small" value={it.qty == null ? '' : String(it.qty).replace('.', ',')} aria-label={t('Menge')} input={{ style: { textAlign: 'right' } }}
            onChange={(_, d) => { const v = parseFloat(d.value.replace(',', '.')); setItem(n, { qty: d.value.trim() === '' || isNaN(v) ? null : v }) }} />
          <MoneyInput size="small" value={it.price ?? null} aria-label={t('Einzelpreis')} onChange={v => setItem(n, { price: v })} />
          <MoneyInput size="small" value={it.amount} allowNegative aria-label={t('Betrag')} onChange={v => setItem(n, { amount: v ?? 0, unsure: false, calc: false })} />
          <Select size="small" value={it.rate == null ? '' : String(it.rate)} aria-label={t('MwSt.')} onChange={(_, d) => setItem(n, { rate: d.value ? Number(d.value) : null })}>
            <option value="">–</option><option value="7">7 %</option><option value="19">19 %</option>
          </Select>
          {it.kind === 'deposit' ? <span className={s.muted}>{t('Pfand')}</span>
            // Breite der Spalte: Fluent gibt der Combobox sonst eine Mindestbreite, die über die Knöpfe daneben reicht
            : <FilterSelect size="small" items={itemCats} value={it.category ?? ''} none={t('Unbekannt')} aria-label={t('Kategorie')} style={{ minWidth: 0, width: '100%' }}
                onChange={id => setItem(n, { category: id || null, catFrom: 'user' })}
                createLabel={newCatLabel} onCreate={name => createCat(name, false).then(id => id && setItem(n, { category: id, catFrom: 'user' })).catch(fail)} />}
          <span title={it.unsure ? t('Nicht sicher gelesen – bitte prüfen') : it.calc ? t('Berechnet aus dem Bon') : undefined}>
            {it.unsure ? <span className={s.flag}><Warning16Regular /></span> : it.calc ? <span className={s.calc}><Calculator16Regular /></span> : null}
          </span>
          {/* [feature:hhitems] */}
          {take.active && take.button(n)}
          {/* [/feature:hhitems] */}
          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={t('Position entfernen')} title={t('Position entfernen')} onClick={() => removeItem(n)} />
          {it.crop && (it.unsure || it.calc) && <div className={s.crop}><img src={it.crop} alt={t('Ausschnitt aus dem Bon')} /></div>}
        </div>
      ))}
      {!hasItems && <div className={s.muted} style={{ padding: '10px' }}>{t('Keine Positionen. Für eine einfache Buchung reichen Betrag, Empfänger und Kategorie.')}</div>}
    </div>
    <div className={s.tools}>
      <Button size="small" icon={<Add16Regular />} onClick={addItem}>{t('Position hinzufügen')}</Button>
      {settings.ai && hasItems && <Button size="small" disabled={aiBusy || !e.items.some(i => !i.category && i.kind === 'item')} onClick={askAi}>
        {aiBusy ? <Spinner size="extra-tiny" /> : t('Fehlende Kategorien per KI vorschlagen')}</Button>}
    </div>
    {/* Prüfsumme fest unter den Positionen */}
    {hasItems && <div className={s.check} role="status">
      <span>{t('Bon')}: <b>{fmtMoney(e.amount)}</b></span>
      <span>{t('Positionen')}: <b>{fmtMoney(sum)}</b></span>
      <span className={diff === 0 ? s.ok : s.bad}>{t('Abweichung')}: {fmtMoney(diff)}</span>
      {unsure > 0 && <span className={s.bad}>{t('{n} unsichere Zeile(n)', { n: unsure })}</span>}
    </div>}
  </div>

  const own = !e.receiptUser || e.receiptUser === me.id
  const receiptTab = <div className={mergeClasses(s.drop, dragging && s.dropping)}>
    <div className={s.tools}>
      <Button size="small" icon={<DocumentArrowUp16Regular />} disabled={attaching} onClick={() => fileInput.current?.click()}>{t('Datei hochladen …')}</Button>
      {featureOn('filearea') && <Button size="small" icon={<FolderOpen16Regular />} disabled={attaching} onClick={() => setPicking(true)}>{t('Aus Meine Dateien wählen …')}</Button>}
      <Button size="small" icon={<Delete16Regular />} disabled={attaching || !e.receiptPath} onClick={detach}>{t('Beleg entfernen')}</Button>
      {attaching && <Spinner size="extra-tiny" />}
    </div>
    <div className={s.muted}>{e.receiptPath
      ? (own ? t('Beleg: {path}', { path: e.receiptPath }) : t('Beleg von einem anderen Mitglied.'))
      : featureOn('filearea') ? t('Kein Beleg. Bild oder PDF hierher ziehen, hochladen oder aus Meine Dateien wählen. Hochgeladene Belege liegen in Meine Dateien unter Receipts.')
      : t('Kein Beleg. Ein Bild oder PDF lässt sich hierher ziehen oder hochladen.') /* [feature:desktop] */}</div>
    {e.receiptPath && inReceipts(e.receiptPath) && own && <div className={s.muted}>{featureOn('filearea') ? t('Beleg entfernen löst ihn nur von der Buchung; die Datei bleibt in Meine Dateien.')
      : t('„Beleg entfernen“ löst den Beleg nur von der Buchung.') /* [feature:desktop] */}</div>}
    {dupes.length > 0 && <div className={s.warn} role="status">
      <b><Warning16Regular /> {t('Dieser Beleg gehört schon zu einer Buchung:')}</b>
      {dupes.slice(0, 5).map(b => <span key={b.id}>{briefText(b, members)}</span>)}
    </div>}
    <input ref={fileInput} type="file" accept={RECEIPT_ACCEPT} hidden onChange={ev => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) attachUpload(f) }} />
    {picking && <AblagePicker title={t('Beleg aus Meine Dateien wählen')} multiple={false} rememberKey="household.receipt" start={cameraFolders()}
      accept={i => isReceiptName(i.name)} onClose={() => setPicking(false)}
      uploadAccept={RECEIPT_ACCEPT} onUpload={files => { setPicking(false); if (files[0]) attachUpload(files[0]) }}
      onPick={items => { setPicking(false); if (items[0]) attachFile(items[0].path) }} />}
  </div>

  const receiptUrl = receiptSource(hid, initial, e)
  const doc = receiptUrl ? <div className={s.doc}><ReceiptPreview url={receiptUrl} /></div> : null

  return (<>
    <Dialog open onOpenChange={(_, d) => { if (!d.open) void cancel() }}>
      <DialogSurface className={doc ? s.wide : s.normal}
        onDragOver={ev => { if (ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); setDragging(true) } }}
        onDragLeave={ev => { if (ev.currentTarget === ev.target) setDragging(false) }} onDrop={onDrop}>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>
            <div className={doc ? s.split : undefined}>
              {doc}
              <div className={s.form}>
                <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as EntryTab)}>
                  <Tab value="entry">{t('Buchung')}</Tab>
                  <Tab value="items">{hasItems ? t('Positionen ({n})', { n: e.items.length }) : t('Positionen')}</Tab>
                  <Tab value="receipt" icon={dupes.length ? <Warning16Regular /> : undefined}>{t('Beleg')}</Tab>
                </TabList>
                {tab === 'entry' ? entryTab : tab === 'items' ? itemsTab : receiptTab}
              </div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => { void cancel() }}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={busy} onClick={save}>{busy ? <Spinner size="extra-tiny" /> : t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
    {/* [feature:hhdouble] */}
    {double && <DoubleDialog hid={hid} found={double.found} members={members} settings={settings} names={names} onDone={double.done} />}
    {/* [/feature:hhdouble] */}
    {/* [feature:hhitems] */}
    {take.element}
    {/* [/feature:hhitems] */}
  </>
  )
}

/** Adresse eines eigenen Belegs (vor dem Speichern) bzw. des Belegs einer Buchung; HEIC liefert der Server als PNG. */
export const ownReceiptUrl = (hid: number, path: string) => `/api/household/${hid}/receipt-file?` + q({ path })
export const entryReceiptUrl = (hid: number, eid: number) => `/api/household/${hid}/entries/${eid}/receipt`

/** Beleg im Dialog: der gespeicherte der Buchung (auch von anderen Mitgliedern) oder eine eigene Datei, die gerade angehängt wird. */
export function receiptSource(hid: number, initial: Entry, e: Entry): string | null {
  if (!e.receiptPath) return null
  if (initial.id && e.receiptPath === initial.receiptPath && (e.receiptUser ?? null) === (initial.receiptUser ?? null)) return entryReceiptUrl(hid, initial.id)
  return ownReceiptUrl(hid, e.receiptPath)
}

/** Name eines Belegs aus seinem Pfad (für Titel und Download im Betrachter). */
export const receiptName = (path: string | null | undefined) => (path ?? '').split('/').pop() ?? ''

/** Vorschau eines Belegs: über die Schnittstelle geladen, damit ein fehlender Beleg als Hinweis erscheint (nicht als Fehlertext). */
export function ReceiptPreview({ url }: { url: string }) {
  const s = useStyles()
  const [state, setState] = useState<{ src: string; pdf: boolean } | { error: string } | null>(null)
  useEffect(() => {
    let live = true, src: string | null = null
    setState(null)
    api.blob(url).then(b => {
      if (!live) return
      src = URL.createObjectURL(b)
      setState({ src, pdf: b.type === 'application/pdf' })
    }).catch(err => { if (live) setState({ error: err instanceof Error && err.message ? err.message : t('Der Beleg ist nicht mehr vorhanden.') }) })
    return () => { live = false; if (src) URL.revokeObjectURL(src) }
  }, [url])
  if (!state) return <Spinner size="small" />
  if ('error' in state) return <div className={s.missing} role="status"><Warning16Regular /> {state.error}</div>
  // PDF als Seitenbilder vom Server: den PDF-Betrachter des Browsers blockiert Vivaldi im Rahmen unter der CSP der Seite
  return state.pdf ? <PdfPagesView url={apiUrl(url)} title={t('Bon')} /> : <img src={state.src} alt={t('Bon')} />
}

type RecTab = 'entry' | 'plan' | 'bank'

/** Wiederkehrende Buchung: Betrag, Zahler, Empfänger, Kategorie; Zeitplan mit Intervall, Start und Ende. */
export function RecurringDialog({ hid, initial, members, settings, names, onSave, onClose }: {
  hid: number; initial: Recurring; members: Member[]; settings: Settings; names: string[]
  // [feature:hhseries]
  onSave: (r: Recurring, apply?: SeriesApply) => Promise<void>
  // [feature:hhseries:else]
  // onSave: (r: Recurring) => Promise<void>
  // [/feature:hhseries]
  onClose: () => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [r, setR] = useState(initial)
  const [tab, setTab] = useState<RecTab>('entry')
  const { cats: recCats, create: createRecCat } = useDialogCategories(hid, settings)
  const [busy, setBusy] = useState(false)
  // [feature:hhseries]
  // Bestehende Serie: Geltung der Änderung für schon gebuchte Buchungen (wie bei einer Terminserie)
  const series = !!initial.id && featureOn('hhseries')
  const [scope, setScope] = useState<SeriesApply['apply']>('future')
  const [from, setFrom] = useState(today())
  // [/feature:hhseries]
  const set = (p: Partial<Recurring>) => setR(x => ({ ...x, ...p }))
  const save = async () => {
    if (!(r.amount > 0)) { setTab('entry'); fail(new Error(t('Der Betrag muss größer als 0 sein.'))); return }
    if (series && scope === 'from' && !from) { fail(new Error(t('Bitte ein Datum wählen.'))); return } // [feature:hhseries]
    setBusy(true)
    try {
      // [feature:hhseries]
      await onSave(r, series ? { apply: scope, from: scope === 'from' ? from : undefined } : undefined)
      // [feature:hhseries:else]
      // await onSave(r)
      // [/feature:hhseries]
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const latest = useLatest(r)
  const askClose = async () => { if (!busy && await mayDiscard(() => changed(latest.current, initial))) onClose() }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) void askClose() }}>
      <DialogSurface className={s.normal}>
        <DialogBody>
          <DialogTitle>{r.id ? t('Wiederkehrende Buchung bearbeiten') : t('Neue wiederkehrende Buchung')}</DialogTitle>
          <DialogContent>
            <div className={s.form}>
              <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as RecTab)}>
                <Tab value="entry">{t('Buchung')}</Tab>
                <Tab value="plan">{t('Zeitplan')}</Tab>
              </TabList>
              {tab === 'entry' && <div className={s.form}>
                <Field label={t('Bezeichnung')}><Input value={r.note} placeholder={t('z. B. Miete, Strom, Taschengeld')} onChange={(_, d) => set({ note: d.value })} /></Field>
                <div className={s.two}>
                  <Field label={t('Betrag')} required><MoneyInput value={r.amount || null} onChange={v => set({ amount: v ?? 0 })} /></Field>
                  <Field label={t('Kategorie')}>
                    <FilterSelect items={categoryItems(recCats, kindOf(r.payer, r.payee) === 'transfer' ? undefined : kindOf(r.payer, r.payee) === 'income', r.category)}
                      value={r.category ?? ''} none={t('Unbekannt')} onChange={id => set({ category: id || null })} createLabel={newCatLabel}
                      onCreate={name => createRecCat(name, kindOf(r.payer, r.payee) === 'income').then(id => id && set({ category: id })).catch(fail)} />
                  </Field>
                </div>
                <PartyField label={t('Zahler')} value={r.payer} members={members} external={t('Externe Quelle')} names={names} onChange={p => set({ payer: p })} />
                <PartyField label={t('Empfänger')} value={r.payee} members={members} external={t('Händler oder Dritter')} names={names} onChange={p => set({ payee: p })} />
              </div>}
              {tab === 'plan' && <div className={s.form}>
                <div className={s.two}>
                  <Field label={t('Alle')}><Input type="number" min={1} max={366} value={String(r.every)} onChange={(_, d) => set({ every: Math.max(1, parseInt(d.value) || 1) })} /></Field>
                  <Field label={t('Intervall')}>
                    <Select value={r.unit} onChange={(_, d) => set({ unit: d.value as Recurring['unit'] })}>
                      <option value="day">{t('Tage')}</option><option value="week">{t('Wochen')}</option>
                      <option value="month">{t('Monate')}</option><option value="year">{t('Jahre')}</option>
                    </Select>
                  </Field>
                </div>
                <div className={s.two}>
                  <Field label={t('Start')} required><Input type="date" value={r.start} onChange={(_, d) => set({ start: d.value })} /></Field>
                  <Field label={t('Ende (optional)')}><Input type="date" value={r.end ?? ''} onChange={(_, d) => set({ end: d.value || null })} /></Field>
                </div>
                <div className={s.muted}>{r.bankLink ? t('Gebucht wird, sobald die Lastschrift auf dem Bankkonto erscheint (Bankkonten → Vorschlag übernehmen).')
                  : t('Fällige Buchungen bucht dmOffice automatisch, sobald jemand den Haushalt öffnet – auch rückwirkend ab dem Start.')}</div>
              </div>}
              {/* [feature:hhseries] */}
              {series && tab !== 'bank' && <div className={s.form}>
                <div className={s.two}>
                  <Field label={t('Änderung gilt für')}>
                    <Select value={scope} onChange={(_, d) => setScope(d.value as SeriesApply['apply'])}>
                      <option value="future">{t('Nur künftige Buchungen')}</option>
                      <option value="from">{t('Buchungen ab einem Datum')}</option>
                      <option value="all">{t('Alle Buchungen, auch bereits gebuchte')}</option>
                    </Select>
                  </Field>
                  {scope === 'from' && <Field label={t('Ab')} required><Input type="date" value={from} onChange={(_, d) => setFrom(d.value)} /></Field>}
                </div>
                {scope !== 'future' && <div className={s.muted}>{t('Bereits gebuchte Buchungen der Serie werden nach den neuen Angaben neu erzeugt. Von Hand geänderte und mit einem Bankumsatz verknüpfte Buchungen bleiben unverändert.')}</div>}
              </div>}
              {/* [/feature:hhseries] */}
            </div>
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={askClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={busy} onClick={save}>{t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

// [feature:hhseries]
/** Geltung einer Änderung an einer Serie für schon gebuchte Buchungen. */
export type SeriesApply = { apply: 'future' | 'from' | 'all'; from?: string }
// [/feature:hhseries]

export const newRecurring = (): Recurring => ({ id: 0, amount: 0, payer: HOME, payee: { type: 'external', name: '' }, category: null, note: '', unit: 'month', every: 1, start: today(), end: null })

/** Mitglied einladen: Benutzer dieses Servers, beim Tippen gefiltert. */
export function InviteDialog({ members, onInvite, onClose }: { members: Member[]; onInvite: (user: string) => Promise<void>; onClose: () => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [people, setPeople] = useState<{ id: string; login: string; displayName: string }[] | null>(null)
  const [user, setUser] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get<any[]>('/api/pim/people').then(setPeople).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const items = (people ?? []).filter(p => !members.some(m => m.id === p.id)).map(p => ({ id: p.id, label: p.displayName || p.login, extra: ' · ' + p.login }))
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface className={s.normal}>
        <DialogBody>
          <DialogTitle>{t('Mitglied einladen')}</DialogTitle>
          <DialogContent>
            <div className={s.form}>
              {people == null ? <Spinner size="small" /> : items.length === 0 ? <div className={s.muted}>{t('Alle Benutzer dieses Servers sind schon Mitglied oder eingeladen.')}</div>
                : <Field label={t('Benutzer')}><FilterSelect items={items} value={user} onChange={setUser} placeholder={t('Name zum Suchen tippen')} autoFocus /></Field>}
              <div className={s.muted}>{t('Der eingeladene Benutzer sieht die Einladung im Bereich Haushalt und kann sie annehmen oder ablehnen. Alle Mitglieder können im Haushalt alles sehen und buchen.')}</div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={!user || busy} onClick={async () => {
              setBusy(true)
              try { await onInvite(user) } catch (e) { fail(e) } finally { setBusy(false) }
            }}>{t('Einladen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
