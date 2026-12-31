// Inventar (Kennung hhitems): Inventarakte (Gegenstand mit Exemplaren, Fotos und Dokumenten, Verlauf), Exemplar, Suche nach
// vorhandenen Gegenständen, Orte und Kategorien.
import {
  Button, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Label, Menu, MenuDivider, MenuItem, MenuList, MenuPopover,
  MenuTrigger, Option, Select, Spinner, Switch, Tab, TabList, Textarea, ToggleButton, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import {
  Add16Regular, ArrowCounterclockwise16Regular, Box16Regular, BoxCheckmark16Regular, Delete16Regular, Dismiss16Regular, Document20Regular,
  Edit16Regular, Image20Regular, Box20Regular, Checkmark20Regular, Dismiss20Regular, Grid20Regular,
  Open20Regular, Tag20Regular, TextBulletListLtr20Regular, DocumentBulletList20Regular, ChevronDown16Regular, ChevronRight16Regular,
} from '@fluentui/react-icons'
import { Sparkle20Regular } from '@fluentui/react-icons' // [feature:hhitemsai]
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiUrl, featureOn, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { DmsAttachDialog } from '../mail/DmsAttachDialog'
import { useFilePreview } from '../files/FilePreview'
import { AblagePicker } from '../shell/AblagePicker'
import { AdminCol, AdminTable, selectCol } from '../admin/AdminTable'
import { ContextMenu, askConfirm, askText, useContextMenu, useMultiSelect } from '../shell/context'
import { useIsMobile } from '../shell/mobile'
import { FilterSelect } from '../shell/FilterSelect'
import { pressable } from '../shell/nav'
import { RibbonButton } from '../shell/Ribbon'
import { RibbonSection } from '../shell/Ribbon' // [feature:ribbongroups]
import { RichEditor, RichEditorHandle, plainToHtml } from '../shell/RichEditor'
import { changed } from './changed'
import { MoneyInput, PartyField, mayDiscard } from './HouseholdDialogs'
import { Entry, Household, Item, Member, fmtAt, fmtDay, kindOf, today } from './model'
import {
  CONDITIONS, HistoryEntry, InvRecord, LINK_KINDS, Link, Meta, Place, Property, REASONS, Row, STATUSES, Status, Unit, conditionLabel,
  invUrl, itemExtra, lastGone, linkKindLabel, periodText, placeItems, placePath, placeTree, reasonLabel, statusLabel, unitLabel,
} from './inventory'

const useStyles = makeStyles({
  wide: { maxWidth: 'min(1100px, 96vw)', width: '96vw' },
  normal: { maxWidth: '720px', width: '96vw' },
  form: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
  // Handybreite: die Reiter scrollen für sich, der Inhalt bleibt so breit wie der Dialog
  content: { minWidth: 0, overflowX: 'hidden' },
  tabs: { minWidth: 0, maxWidth: '100%', overflowX: 'auto', overflowY: 'hidden', flexShrink: 0 },
  // Feste Höhe: der Dialog springt beim Reiterwechsel nicht, lange Inhalte scrollen im Reiter
  body: { height: '66vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px 4px 2px 2px' },
  // Exemplar-Dialog: so hoch wie der längste Reiter, gescrollt wird nur auf sehr niedrigen Bildschirmen
  unitBody: { height: 'min(400px, 62vh)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px 4px 2px 2px', '& > *': { flexShrink: 0 },
    '@media (max-width: 480px)': { height: '62vh' } },
  noteTab: { '& [role=textbox]': { minHeight: '200px' } },
  cols: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '18px', alignItems: 'start', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  two: {
    display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px',
    '& > *': { minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }, '& input, & select': { minWidth: 0 },
    '@media (max-width: 480px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  full: { width: '100%', minWidth: 0 },
  three: {
    display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '10px 16px', alignItems: 'end',
    '& > *': { minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }, '& input, & select': { minWidth: 0 },
    '@media (max-width: 900px)': { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' },
    '@media (max-width: 480px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  switchCell: { minHeight: '32px', alignSelf: 'end' },
  noteField: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  noteBox: {
    display: 'flex', flexDirection: 'column', minHeight: '104px', maxHeight: '60vh', resize: 'vertical', overflow: 'hidden', // wächst mit dem Inhalt, leer bleibt es kompakt
    border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1,
    '& .dm-editor': { padding: '8px 10px' },
  },
  // Inventarakte auf breiten Bildschirmen: die Notiz füllt den freien Platz bis zum unteren Rand und scrollt dann in sich, statt die Seite zu verlängern
  fillForm: { ['@media (min-width: 1001px) and (min-height: 880px)']: { flex: '0 1 auto', minHeight: 0 } },
  fillField: { ['@media (min-width: 1001px) and (min-height: 880px)']: { flex: '0 1 auto', minHeight: '130px' } },
  noteHead: {
    display: 'inline-flex', alignItems: 'center', gap: '4px', alignSelf: 'flex-start', padding: 0, border: 'none', background: 'none', cursor: 'pointer',
    color: tokens.colorNeutralForeground1, font: 'inherit', fontSize: tokens.fontSizeBase300,
  },
  noteShut: { display: 'none' },
  fillBox: { ['@media (min-width: 1001px) and (min-height: 880px)']: { flex: '0 1 auto', minHeight: '104px', maxHeight: 'none', resize: 'none' } },
  note: { height: '32vh', minHeight: '140px', maxHeight: 'none' },
  caption: { fontWeight: tokens.fontWeightSemibold },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  text: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  tools: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'end' },
  props: { display: 'flex', flexDirection: 'column', gap: '4px' },
  prop: { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 3fr) 28px', gap: '4px', alignItems: 'center', '& > *': { minWidth: 0 }, '& input': { minWidth: 0 } },
  list: { flex: 1, minHeight: '160px', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  fixedList: { height: '44vh', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  row: {
    display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, flexWrap: 'wrap',
  },
  pick: { cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  sel: { backgroundColor: tokens.colorNeutralBackground1Selected, ':hover': { backgroundColor: tokens.colorNeutralBackground1Selected } },
  grow: { flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' },
  old: { color: tokens.colorNeutralForeground3 },
  thumb: { width: '48px', height: '48px', objectFit: 'cover', borderRadius: tokens.borderRadiusSmall, flexShrink: 0 },
  icon: { width: '48px', height: '48px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: tokens.colorNeutralForeground3 },
  unitPic: {
    position: 'relative', padding: 0, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusSmall, background: tokens.colorNeutralBackground3,
    cursor: 'pointer', flexShrink: 0, display: 'flex',
  },
  badge: {
    position: 'absolute', right: '-6px', bottom: '-6px', minWidth: '18px', height: '18px', padding: '0 4px', borderRadius: '9px', fontSize: tokens.fontSizeBase100,
    lineHeight: '18px', textAlign: 'center', backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke2}`, color: tokens.colorNeutralForeground2,
  },
  empty: { padding: '12px', color: tokens.colorNeutralForeground3 },
})

const num = (v: string) => v === '' ? null : Number(v)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Was die Dialoge vom Haushalt brauchen (der Buchungsdialog hat nicht mehr). */
type Hh = Pick<Household, 'id' | 'members'>
interface Taken { ref: string; item: number; index: number }

/** Meta des Inventars (Orte, Kategorien, sichtbare Exemplare, Eigenschaftsnamen) mit Neuladen. */
export function useInventoryMeta(hid: number) {
  const { fail } = useApp()
  const [meta, setMeta] = useState<Meta | null>(null)
  const load = useCallback(() => api.get<Meta>(`${invUrl(hid)}/meta`).then(m => { setMeta(m); return m }).catch(e => { fail(e); return null }), [hid]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])
  return { meta, load }
}

/** Kategorie für das Inventar anlegen (eine gleichnamige Kategorie der Buchungen steht dann auch im Inventar zur Wahl); liefert die Kennung. */
export async function createCategory(hid: number, name: string): Promise<string> {
  return (await api.post<{ id: string }>(`${invUrl(hid)}/categories`, { name })).id
}

type UnitDialogTab = 'main' | 'buy' | 'note'

/**
 * Angaben eines Exemplars. orig: gespeicherter Stand (damit ein zurückgenommener Statuswechsel den alten Tag behält).
 * wide: dreispaltig wie in der Inventarakte, sonst zweispaltig auf Reiter verteilt (Dialog).
 */
export function UnitFields({ hid, unit, orig, onChange, meta, onMeta, members, count, wide, fill, tab }: {
  hid: number; unit: Unit; orig: Unit; onChange: (u: Unit) => void; meta: Meta; onMeta: () => void; members: Member[]; count: number; wide?: boolean
  /** Notiz füllt den freien Platz der Inventarakte (siehe NoteEditor) */
  fill?: boolean
  /** Reiter im Dialog (UnitDialog) */
  tab?: UnitDialogTab
}) {
  const s = useStyles()
  const { fail, me } = useApp()
  const set = (p: Partial<Unit>) => onChange({ ...unit, ...p })
  const mine = unit.owner.type === 'member' && unit.owner.user === me.id
  const setStatus = (status: Status) => set({
    // Beim Erfassen eines früheren Stücks ist der Tag des Ausscheidens oft nicht bekannt: er bleibt dann leer
    status, statusDate: status === orig.status ? orig.statusDate : status === 'use' || (status === 'gone' && !orig.id) ? null : today(),
    eventText: status === orig.status ? orig.eventText : unit.eventText,
    reason: status === 'gone' ? unit.reason ?? 'sold' : null, proceeds: status === 'gone' ? unit.proceeds : null,
  })
  const parents = meta.units.filter(u => u.id !== unit.id && (u.status !== 'gone' || u.id === unit.parent))
    .map(u => ({ id: String(u.id), label: u.serial ? `${u.name} (${u.serial})` : u.name, extra: u.place ? ' · ' + placePath(meta.places, u.place) : '' }))
  const place = <Field key="place" label={t('Ort')}>
    <FilterSelect items={placeItems(meta.places)} value={unit.place ? String(unit.place) : ''} none={t('Ohne Ort')} aria-label={t('Ort')} style={{ minWidth: 0 }}
      onChange={v => set({ place: num(v) })} createLabel={name => t('„{name}“ als neuen Ort anlegen', { name })}
      onCreate={name => api.post<Place>(`${invUrl(hid)}/places`, { name }).then(p => { onMeta(); set({ place: p.id }) }).catch(fail)} />
  </Field>
  const owner = <PartyField key="owner" label={t('Eigentümer')} value={unit.owner} members={members} external={t('Außerhalb des Haushalts')} names={[]}
    onChange={owner => set({ owner, private: owner.type === 'member' && owner.user === me.id ? unit.private : false })} />
  const priv = <Switch key="private" className={wide ? s.switchCell : undefined} checked={unit.private} disabled={!mine} label={t('Privat: nur für dich sichtbar')}
    onChange={(_, d) => set({ private: d.checked })} />
  const serial = <Field key="serial" label={t('Seriennummer')}>
    <Input value={count > 1 ? '' : unit.serial} disabled={count > 1} onChange={(_, d) => set({ serial: d.value })} />
  </Field>
  const condition = <Field key="condition" label={t('inventory|Zustand')}>
    <Select value={unit.condition ?? ''} onChange={(_, d) => set({ condition: d.value || null })}>
      <option value="">–</option>
      {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(c)}</option>)}
    </Select>
  </Field>
  const bought = <Field key="bought" label={t('Kaufdatum')}><Input type="date" value={unit.bought ?? ''} onChange={(_, d) => set({ bought: d.value || null })} /></Field>
  const price = <Field key="price" label={count > 1 ? t('Kaufpreis je Exemplar') : t('Kaufpreis')}><MoneyInput value={unit.price} onChange={price => set({ price })} /></Field>
  const merchant = <Field key="merchant" label={t('inventory|Händler')}><Input value={unit.merchant} onChange={(_, d) => set({ merchant: d.value })} /></Field>
  const warranty = <Field key="warranty" label={t('Garantie bis')}><Input type="date" value={unit.warranty ?? ''} onChange={(_, d) => set({ warranty: d.value || null })} /></Field>
  const value = <Field key="value" label={count > 1 ? t('Wiederbeschaffungswert je Exemplar') : t('Wiederbeschaffungswert')}>
    <MoneyInput value={unit.value} onChange={value => set({ value })} />
  </Field>
  const status = <Field key="status" label={t('Status')}>
    <Select value={unit.status} onChange={(_, d) => setStatus(d.value as Status)}>
      {STATUSES.map(x => <option key={x} value={x}>{statusLabel(x)}</option>)}
    </Select>
  </Field>
  const since = unit.status !== 'use' && <Field key="since" label={unit.status === 'gone' ? t('Ausgeschieden am') : t('Seit')}>
    <Input type="date" value={unit.statusDate ?? ''} onChange={(_, d) => set({ statusDate: d.value || null })} />
  </Field>
  const gone = unit.status === 'gone' && [
    <Field key="reason" label={t('Grund')} required>
      <Select value={unit.reason ?? ''} onChange={(_, d) => set({ reason: d.value })}>
        {REASONS.map(x => <option key={x} value={x}>{reasonLabel(x)}</option>)}
      </Select>
    </Field>,
    <Field key="proceeds" label={t('Erlös')}><MoneyInput value={unit.proceeds} onChange={proceeds => set({ proceeds })} /></Field>,
  ]
  const accessory = <Field key="parent" label={t('Zubehör zu')}>
    <FilterSelect items={parents} value={unit.parent ? String(unit.parent) : ''} none="–" aria-label={t('Zubehör zu')} style={{ minWidth: 0 }}
      unknown={t('Nicht sichtbar')} onChange={v => set({ parent: num(v) })} />
  </Field>
  const eventText = unit.status !== orig.status && <Field label={t('Text zum Verlauf')}>
    <Textarea value={unit.eventText ?? ''} resize="vertical" rows={3} onChange={(_, d) => set({ eventText: d.value })} />
  </Field>
  const note = <NoteEditor fill={fill ? 'unit' : undefined} label={t('Notiz zum Exemplar')} text={unit.note} html={unit.noteHtml} onChange={(note, noteHtml) => set({ note, noteHtml })} />
  const fromEntry = unit.entry != null && <div className={s.muted}>{t('Aus einer Buchung übernommen.')}</div>
  if (wide) return <div className={mergeClasses(s.form, fill && s.fillForm)}>
    <div className={s.three}>
      {place}{owner}{status}
      {serial}{condition}{accessory}
      {bought}{price}{merchant}
      {warranty}{value}{priv}
      {since}{gone}
    </div>
    {eventText}
    {note}
    {fromEntry}
  </div>
  if (tab === 'buy') return <div className={s.form}>
    <div className={s.two}>{bought}{price}{merchant}{warranty}{value}</div>
    {fromEntry}
  </div>
  if (tab === 'note') return <div className={mergeClasses(s.form, s.noteTab)}>{note}</div>
  return <div className={s.form}>
    <div className={s.two}>{place}{owner}</div>
    {priv}
    <div className={s.two}>{serial}{condition}{status}{accessory}{since}{gone}</div>
    {eventText}
  </div>
}

/** Auf- und Zuklappen in der Inventarakte: zu Beginn zugeklappt, danach bleibt der gewählte Zustand gespeichert. */
function useFold(key: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  const toggle = () => setOpen(o => { try { localStorage.setItem(key, o ? '0' : '1') } catch { /* nur für jetzt */ } return !o })
  return [open, toggle]
}

/**
 * Notiz mit leichter Formatierung (RichEditor, kleine Fassung). Frühere Notizen sind reiner Text: Zeilenumbrüche bleiben, Webadressen
 * werden Links. onChange liefert den reinen Text (für Vergleich und Suche) und das HTML; der Server bereinigt das HTML.
 */
export function NoteEditor({ label, text, html, onChange, fill }: { label: string; text: string; html?: string; onChange: (text: string, html: string) => void; fill?: 'item' | 'unit' }) {
  const s = useStyles()
  const ed = useRef<RichEditorHandle>(null)
  // In der Inventarakte (fill) lässt sich die Notiz auf- und zuklappen: zugeklappt nur die Überschrift (Platz für die Exemplare), aufgeklappt
  // füllt sie den freien Platz. Zu Beginn zugeklappt, der Zustand bleibt gespeichert (neuer Schlüssel: früher galt „offen“ als Vorgabe).
  const [open, toggle] = useFold('dmoffice.inventory.notefold.' + (fill ?? ''))
  const shut = fill && !open
  return <div className={mergeClasses(s.noteField, fill && open && s.fillField)}>
    {fill ? <button type="button" className={s.noteHead} aria-expanded={open} onClick={toggle} title={open ? t('Notiz zuklappen') : t('Notiz aufklappen')}>
      {open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}{label}
    </button> : <Label>{label}</Label>}
    <div className={mergeClasses(s.noteBox, fill && open && s.fillBox, shut && s.noteShut)}>
      <RichEditor ref={ed} minimal autolink initial={html || plainToHtml(text)}
        onChange={() => { const e = ed.current; if (e) onChange(e.text().replace(/\s+$/, ''), e.html()) }} />
    </div>
  </div>
}

/** Neue Exemplare anlegen (auch „Wieder erwerben“). Vorhandene Exemplare werden in der Inventarakte bearbeitet. */
export function UnitDialog({ h, title, initial, withCount, meta, onMeta, onSave, onClose }: {
  h: Hh; title: string; initial: Unit; withCount?: boolean; meta: Meta; onMeta: () => void
  onSave: (u: Unit, count: number) => Promise<void>; onClose: () => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [unit, setUnit] = useState(initial)
  const [count, setCount] = useState(1)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<UnitDialogTab>('main')
  const save = async () => {
    setBusy(true)
    try { await onSave(unit, count) } catch (e) { fail(e); setBusy(false) }
  }
  const dirty = withCount || !same(unit, initial)
  const latest = useRef(unit)
  latest.current = unit
  const askClose = async () => { if (!busy && await mayDiscard(() => count !== 1 || changed(latest.current, initial))) onClose() }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) void askClose() }}>
    <DialogSurface className={s.normal}>
      <DialogBody>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent className={s.content}>
          <TabList className={s.tabs} size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as UnitDialogTab)}>
            <Tab value="main">{t('Angaben')}</Tab>
            <Tab value="buy">{t('Kauf')}</Tab>
            <Tab value="note">{t('Notiz')}</Tab>
          </TabList>
          <div className={s.unitBody}>
            {withCount && tab === 'main' && <Field label={t('Anzahl der Exemplare')}><CountInput value={count} onChange={setCount} /></Field>}
            <UnitFields hid={h.id} unit={unit} orig={initial} onChange={setUnit} meta={meta} onMeta={onMeta} members={h.members} count={count} tab={tab} />
          </div>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={askClose}>{dirty ? t('Abbrechen') : t('Schließen')}</Button>
          <Button appearance="primary" disabled={busy} onClick={dirty ? save : onClose}>{busy ? <Spinner size="extra-tiny" /> : t('Speichern')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Ein vorhandenes Exemplar ausscheiden lassen. unit: das gemeinte Exemplar, ohne Angabe wählbar, sobald mehrere vorhanden sind. */
export function RetireDialog({ title, units, unit, onSave, onClose }: {
  title: string; units: Unit[]; unit?: number; onSave: (u: Unit) => Promise<void>; onClose: () => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const present = units.filter(u => u.status !== 'gone')
  const [id, setId] = useState(unit ?? present[0]?.id)
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState('sold')
  const [proceeds, setProceeds] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const u = present.find(x => x.id === id)
    if (!u) return
    setBusy(true)
    try { await onSave({ ...u, status: 'gone', reason, statusDate: date || null, proceeds, eventText: text }) } catch (e) { fail(e); setBusy(false) }
  }
  const latest = useRef({ proceeds, text })
  latest.current = { proceeds, text }
  const askClose = async () => { if (!busy && await mayDiscard(() => changed(latest.current, {}))) onClose() }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) void askClose() }}>
    <DialogSurface>
      <DialogBody>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <div className={s.form}>
            {unit == null && present.length > 1 && <Field label={t('Exemplar')}>
              <Select value={String(id)} onChange={(_, d) => setId(Number(d.value))}>
                {present.map(u => <option key={u.id} value={u.id}>{[unitLabel(units, u.id), periodText(u)].filter(Boolean).join(' · ')}</option>)}
              </Select>
            </Field>}
            <Field label={t('Grund')}>
              <Select value={reason} onChange={(_, d) => setReason(d.value)}>
                {REASONS.map(x => <option key={x} value={x}>{reasonLabel(x)}</option>)}
              </Select>
            </Field>
            <div className={s.two}>
              <Field label={t('Ausgeschieden am')}><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
              <Field label={t('Erlös')}><MoneyInput value={proceeds} onChange={setProceeds} autoFocus /></Field>
            </div>
            <Field label={t('Text zum Verlauf')}><Textarea value={text} resize="vertical" rows={3} onChange={(_, d) => setText(d.value)} /></Field>
          </div>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={askClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" disabled={busy} onClick={save}>{busy ? <Spinner size="extra-tiny" /> : t('Speichern')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Farbe eines Status: grün in Verwendung, gelb verliehen, orange in Reparatur; ausgeschieden ohne Farbe. */
const statusColor = (st: string | null | undefined): string | undefined =>
  st === 'use' || !st ? tokens.colorPaletteGreenBackground3 : st === 'lent' ? tokens.colorPaletteYellowBackground3
    : st === 'repair' ? '#f7630c' // Fluent-Orange; die Palette der Themes führt kein reines Orange
    : undefined

/** Farbpunkt eines Status vor dem Namen; ausgeschieden ohne Farbe, der Platz bleibt frei, damit die Namen untereinander stehen. */
export function StatusDot({ status }: { status: string | null | undefined }) {
  const color = statusColor(status)
  return <span role={color ? 'img' : undefined} aria-label={color ? statusLabel(status) : undefined} title={color ? statusLabel(status) : undefined}
    style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', flex: 'none', background: color ?? 'transparent', marginRight: '6px', verticalAlign: 'middle' }} />
}

/** Farbpunkte aller vorkommenden Status eines Gegenstands (in der Reihenfolge der Status) in einem Feld fester Breite. */
export function StatusDots({ statuses }: { statuses: (string | null | undefined)[] }) {
  return <span style={{ display: 'inline-flex', gap: '3px', width: '30px', flex: 'none', verticalAlign: 'middle', marginRight: '4px' }}>
    {STATUSES.filter(x => statusColor(x) && statuses.includes(x)).map(x => <span key={x} role="img" aria-label={statusLabel(x)} title={statusLabel(x)}
      style={{ width: '8px', height: '8px', borderRadius: '50%', background: statusColor(x) }} />)}
  </span>
}

export function CountInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return <Input type="number" min={1} max={200} value={String(value)} onChange={(_, d) => onChange(Math.min(200, Math.max(1, parseInt(d.value) || 1)))} />
}

/** Freie Eigenschaften eines Gegenstands; beim Namen Vorschläge aus derselben Kategorie, freie Eingabe möglich. */
export function Properties({ list, onChange, known, foldable }: { list: Property[]; onChange: (l: Property[]) => void; known: string[]; foldable?: boolean }) {
  const s = useStyles()
  const set = (n: number, p: Partial<Property>) => onChange(list.map((x, i) => i === n ? { ...x, ...p } : x))
  // In der Inventarakte lassen sich die Eigenschaften wie die Notiz zuklappen; die Überschrift nennt die Anzahl
  const [open, toggle] = useFold('dmoffice.inventory.propsfold')
  const head = <button type="button" className={s.noteHead} aria-expanded={open} onClick={toggle} title={open ? t('Eigenschaften zuklappen') : t('Eigenschaften aufklappen')}>
    {open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}{t('Eigenschaften')}{list.length > 0 ? ` (${list.length})` : ''}
  </button>
  if (foldable && !open) return <div className={s.props}>{head}</div>
  return <div className={s.props}>
    {foldable ? head : <Label>{t('Eigenschaften')}</Label>}
    {list.map((p, n) => {
      const typed = p.name.trim().toLocaleLowerCase()
      const used = new Set(list.filter((_, i) => i !== n).map(x => x.name))
      const free = known.filter(k => !used.has(k))
      // Steht ein bekannter Name genau da, stehen wieder alle zur Wahl
      const hits = free.some(k => k.toLocaleLowerCase() === typed) ? free : free.filter(k => k.toLocaleLowerCase().includes(typed))
      return <div key={n} className={s.prop}>
        <Combobox freeform value={p.name} selectedOptions={[p.name]} placeholder={t('Name')} aria-label={t('Name der Eigenschaft')}
          open={hits.length > 0 ? undefined : false} listbox={{ style: { maxHeight: 280, minWidth: 220 } }}
          onChange={e => set(n, { name: e.target.value })} onOptionSelect={(_, d) => { if (d.optionValue) set(n, { name: d.optionValue }) }}>
          {hits.map(k => <Option key={k} value={k}>{k}</Option>)}
        </Combobox>
        <Input value={p.value} placeholder={t('Wert')} aria-label={t('Wert der Eigenschaft')} onChange={(_, d) => set(n, { value: d.value })} />
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={t('Eigenschaft entfernen')} title={t('Eigenschaft entfernen')}
          onClick={() => onChange(list.filter((_, i) => i !== n))} />
      </div>
    })}
    <div><Button size="small" icon={<Add16Regular />} onClick={() => onChange([...list, { name: '', value: '' }])}>{t('Eigenschaft hinzufügen')}</Button></div>
  </div>
}

/** Beschreibung eines Verlaufseintrags. */
export function eventLabel(e: HistoryEntry): string {
  const place = (p: string | null) => p || t('Ohne Ort')
  return e.kind === 'acquired' ? t('Erworben/erhalten')
    : e.kind === 'place' ? t('Ort geändert: {from} → {to}', { from: place(e.from), to: place(e.to) })
      : e.reason ? `${statusLabel(e.to)}: ${reasonLabel(e.reason)}` : t('Status geändert: {from} → {to}', { from: statusLabel(e.from), to: statusLabel(e.to) })
}

/** Verlauf eines Exemplars (unit) oder aller. Der Text eines Eintrags wird über onEdit geändert (Menüband, Doppelklick, Kontextmenü). */
export function HistoryList({ rec, unit, sel, onSel, onEdit }: {
  rec: InvRecord; unit?: number; sel: number | null; onSel: (id: number | null) => void; onEdit: (e: HistoryEntry) => void
}) {
  const s = useStyles()
  const menu = useContextMenu<null>()
  const events = unit == null ? rec.events : rec.events.filter(e => e.unit === unit)
  const cur = events.find(e => e.id === sel) ?? null
  const cols: AdminCol<HistoryEntry>[] = [
    { key: 'date', label: () => t('Datum'), width: 110, sort: e => (e.date ?? '') + String(e.at).padStart(15, '0'),
      render: e => e.date ? fmtDay(e.date) : t('ohne Datum') },
    { key: 'event', label: () => t('Ereignis'), width: 0, sort: eventLabel, render: eventLabel },
    ...(unit == null ? [{ key: 'unit', label: () => t('Exemplar'), width: 140, sort: (e: HistoryEntry) => e.unit, render: (e: HistoryEntry) => unitLabel(rec.units, e.unit) }] : []),
    { key: 'text', label: () => t('Text'), width: 220, sort: e => e.text, render: e => e.text },
    { key: 'user', label: () => t('Benutzer'), width: 110, sort: e => e.user, render: e => e.user },
    { key: 'at', label: () => t('Erfasst'), width: 100, sort: e => e.at, render: e => fmtAt(e.at), optional: true },
  ]
  return <>
    <div className={s.list}><AdminTable empty={t('Noch kein Verlauf.')} id="household.inventory.history" cols={cols} rows={events} rowKey={e => e.id} initialSort={{ col: 'date', desc: true }}
        active={sel} onRowClick={e => onSel(e.id)}
        onRowOpen={e => { onSel(e.id); onEdit(e) }} // [feature:rowdblopen]
        onRowContextMenu={(ev, e) => { onSel(e.id); menu.open(ev, null) }} /></div>
    <ContextMenu at={menu.ctx?.at} onClose={menu.close}>
      {cur && <MenuItem icon={<Edit16Regular />} onClick={() => onEdit(cur)}>{cur.text ? t('Text bearbeiten') : t('Text hinzufügen')}</MenuItem>}
    </ContextMenu>
  </>
}

/** Text zu einem Verlaufseintrag ändern. */
export function EventTextDialog({ hid, event, onSaved, onClose }: { hid: number; event: HistoryEntry; onSaved: () => Promise<void>; onClose: () => void }) {
  const { fail } = useApp()
  const [text, setText] = useState(event.text)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await api.put(`${invUrl(hid)}/events/${event.id}`, { text }); await onSaved(); onClose() } catch (e) { fail(e); setBusy(false) }
  }
  const askClose = async () => { if (!busy && await mayDiscard(() => text !== event.text)) onClose() }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) void askClose() }}>
    <DialogSurface>
      <DialogBody>
        <DialogTitle>{t('Text zum Verlauf')}</DialogTitle>
        <DialogContent>
          <Field label={`${event.date ? fmtDay(event.date) : t('ohne Datum')} · ${eventLabel(event)}`}>
            <Textarea value={text} rows={5} resize="vertical" autoFocus onChange={(_, d) => setText(d.value)} />
          </Field>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={askClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" disabled={busy || text === event.text} onClick={save}>{busy ? <Spinner size="extra-tiny" /> : t('Speichern')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

type FileView = 'tiles' | 'list'
const FILE_VIEW_KEY = 'dmoffice.household.inventory.files'
const readFileView = (): FileView => { try { return localStorage.getItem(FILE_VIEW_KEY) === 'list' ? 'list' : 'tiles' } catch { return 'tiles' } }

const useFileStyles = makeStyles({
  bar: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
  spacer: { flex: '1 1 auto' },
  area: { flex: 1, minHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', padding: '2px', borderRadius: tokens.borderRadiusMedium },
  drop: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '-2px', backgroundColor: tokens.colorBrandBackground2 },
  group: { display: 'flex', flexDirection: 'column', gap: '6px' },
  head: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300 },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 170px), 1fr))', gap: '10px' },
  tile: {
    display: 'flex', flexDirection: 'column', minWidth: 0, borderRadius: tokens.borderRadiusMedium, border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1, cursor: 'pointer', overflow: 'hidden', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  sel: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '-2px' },
  picture: {
    position: 'relative', aspectRatio: '4 / 3', display: 'flex', alignItems: 'center', justifyContent: 'center', color: tokens.colorNeutralForeground4,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  img: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' },
  big: { fontSize: '40px' },
  text: { padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, '& > *': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
  small: { width: '40px', height: '40px', objectFit: 'cover', borderRadius: tokens.borderRadiusSmall, display: 'block', boxSizing: 'border-box', border: `1px solid ${tokens.colorNeutralStroke2}` },
  smallIcon: { width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: tokens.colorNeutralForeground3 },
  status: { display: 'flex', flexWrap: 'wrap', gap: '4px 16px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
})

/** Vorschaubild einer verknüpften Datei; ohne Vorschau (DMS, nicht verfügbar, kein Bild erzeugbar) das Symbol der Art. */
function LinkThumb({ base, l, size, className, iconClass }: { base: string; l: Link; size: number; className: string; iconClass: string }) {
  const [broken, setBroken] = useState(false)
  if (l.available && l.dms == null && l.etag && !broken)
    return <img className={className} alt="" loading="lazy" src={apiUrl(`${base}/links/${l.id}/thumb?` + q({ size, v: l.etag, quiet: 1 }))}
      onError={() => setBroken(true)} onLoad={e => { if (!(e.target as HTMLImageElement).naturalWidth) setBroken(true) }} />
  return <span className={iconClass}>{l.kind === 'photo' ? <Image20Regular /> : <Document20Regular />}</span>
}

/**
 * Fotos und Dokumente hinzufügen (Hochladen, aus Meine Dateien, aus dem DMS) - für das Menüband der Inventarakte und das Ablegen
 * von Dateien. unit: das Exemplar, zu dem neue Einträge gehören (null: zum Gegenstand); kind: gefilterte Art (sonst automatisch).
 */
/** Vorgemerkte Dateien eines noch nicht gespeicherten Gegenstands; werden beim ersten Speichern verknüpft. */
export type LinkQueue = { files: File[]; paths: string[]; dms: { id: number; name: string }[] }
export const emptyQueue = (): LinkQueue => ({ files: [], paths: [], dms: [] })

/** onQueue: neuer Gegenstand (item 0) – statt zu verknüpfen werden Dateien vorgemerkt. */
export function useLinkAdd({ hid, item, unit, kind, onChanged, onQueue }: {
  hid: number; item: number; unit: number | null; kind: string; onChanged: () => Promise<void>; onQueue?: (q: Partial<LinkQueue>) => void
}) {
  const { fail } = useApp()
  const [picking, setPicking] = useState<'files' | 'dms' | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const url = `${invUrl(hid)}/items/${item}`
  const newKind = kind && kind !== 'photo' ? kind : undefined
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try { await action() } catch (e) { fail(e) }
    try { await onChanged() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const queue = item === 0 ? onQueue : undefined
  const upload = (list: File[]) => queue ? queue({ files: list }) : run(async () => {
    for (const file of list) {
      const form = new FormData()
      form.append('file', file)
      if (newKind) form.append('kind', newKind)
      if (unit != null) form.append('unit', String(unit))
      await api.form(`${url}/upload`, form)
    }
  })
  const element = <>
    <input ref={input} type="file" multiple accept="image/*,.pdf,.heic,.heif" hidden
      onChange={e => { const list = [...e.target.files ?? []]; e.target.value = ''; if (list.length) upload(list) }} />
    {picking === 'files' && <AblagePicker title={t('Datei aus Meine Dateien wählen')} rememberKey="household.inventory"
      onClose={() => setPicking(null)}
      onPick={items => { setPicking(null); if (items.length && queue) queue({ paths: items.map(i => i.path) }); else if (items.length) run(() => api.post(`${url}/links`, { paths: items.map(i => i.path), kind: newKind, unit })) }} />}
    {picking === 'dms' && <DmsAttachDialog onClose={() => setPicking(null)} onPick={docs => {
      setPicking(null)
      if (queue) { queue({ dms: docs.map(d => ({ id: Number(d.path.slice(4)), name: d.name })) }); return }
      run(async () => { for (const d of docs) await api.post(`${url}/links`, { dms: Number(d.path.slice(4)), kind: newKind, unit }) })
    }} />}
  </>
  return { busy, upload, pickUpload: () => input.current?.click(), pickFiles: () => setPicking('files'), pickDms: () => setPicking('dms'), element }
}

/**
 * Fotos und Dokumente eines Exemplars: Kacheln nach Art gruppiert (Fotos zuerst) oder Liste wie im Explorer. Einträge, die zum ganzen
 * Gegenstand gehören, stehen bei jedem Exemplar mit dem Hinweis „Gegenstand“. Hinzufügen über das Menüband (oder Dateien hierher
 * ziehen: onDrop). kind: Filter nach Art (vom Aufrufer, weil neue Dateien die gefilterte Art erhalten).
 * onLeave: Sprung zu einer anderen Stelle (eigenes DMS-Dokument); der Aufrufer fragt vorher nach offenen Änderungen.
 */
export function Files({
  h, rec, unit, kind, onKind, busy, onDrop, onChanged, onLeave, actions,
  onSuggest, // [feature:hhitemsai]
}: {
  h: Hh; rec: InvRecord; unit: number; kind: string; onKind: (k: string) => void; busy: boolean; onDrop: (list: File[]) => void
  /** Platz im Menüband für die Befehle zu den gewählten Einträgen */
  actions?: HTMLElement | null
  onChanged: () => Promise<void>; onLeave?: (hash: string) => void
  onSuggest?: (links: number[]) => void // [feature:hhitemsai]
}) {
  const s = useStyles()
  const f = useFileStyles()
  const { fail } = useApp()
  const mobile = useIsMobile()
  const preview = useFilePreview(fail)
  const cm = useContextMenu<null>()
  const [view, setView] = useState<FileView>(readFileView)
  const [dragging, setDragging] = useState(false)
  const [working, setWorking] = useState(false)
  const url = `${invUrl(h.id)}/items/${rec.item.id}`
  const several = rec.units.length > 1

  const mine = (l: Link) => l.unit === unit || l.unit == null
  const order = (l: Link) => LINK_KINDS.indexOf(l.kind)
  const shown = rec.links.filter(l => mine(l) && (!kind || l.kind === kind)).sort((a, b) => order(a) - order(b) || b.at - a.at)
  const ms = useMultiSelect<number>(shown.map(l => l.id))
  const picked = shown.filter(l => ms.selected.includes(l.id))
  const one = picked.length === 1 ? picked[0] : null
  const ownerName = (u: number | null) => u == null ? t('Gegenstand') : unitLabel(rec.units, u)
  const shared = shown.some(l => l.unit == null)

  const run = async (action: () => Promise<unknown>) => {
    setWorking(true)
    try { await action() } catch (e) { fail(e) }
    try { await onChanged() } catch (e) { fail(e) } finally { setWorking(false) }
  }
  const open = (l: Link) => { if (l.available) preview.open(l.dms != null
    ? { url: `/api/dms/docs/${l.dms}/content` + (l.tresor ? '?area=tresor' : ''), name: '' }
    : { url: `${url}/links/${l.id}/content`, name: l.name }) }
  const title = (l: Link) => l.name || (l.dms != null ? l.tresor ? t('Dokument aus dem Tresor von {user}', { user: l.user }) : t('Dokument im DMS von {user}', { user: l.user })
    : t('Datei von {user}', { user: l.user }))
  const state = (l: Link) => l.available ? '' : l.dms != null ? t('nur für {user} zu öffnen', { user: l.user }) : t('nicht mehr verfügbar')
  const canPhoto = (l: Link) => l.dms == null && l.image
  // [feature:hhitemsai]
  // Vorschläge aus den gewählten Bildern (höchstens vier)
  const suggestable = picked.length > 0 && picked.length <= 4 && picked.every(l => canPhoto(l) && l.available)
  // [/feature:hhitemsai]
  // Nur eigene DMS-Dokumente: fremde DMS und Tresore sind für den Benutzer nicht zu öffnen
  const inDms = (l: Link | null): l is Link => !!l && l.dms != null && l.mine && !!onLeave && featureOn('dms')
  const showInDms = (l: Link) => onLeave?.('#/dms/doc/' + l.dms + (l.tresor ? '/tresor' : ''))
  const setAll = (patch: (l: Link) => { kind: string; unit: number | null }) => run(async () => {
    for (const l of picked) await api.put(`${url}/links/${l.id}`, patch(l))
  })
  const removeAll = async () => {
    if (!picked.length) return
    const text = picked.length === 1 ? t('Die Verknüpfung von „{name}“ mit dem Inventar entfernen? Die Datei bleibt erhalten.', { name: title(picked[0]) })
      : t('Die Verknüpfungen von {n} Einträgen mit dem Inventar entfernen? Die Dateien bleiben erhalten.', { n: picked.length })
    if (!await askConfirm(t('Verknüpfung entfernen'), text, t('Entfernen'))) return
    run(async () => { for (const l of picked) await api.del(`${url}/links/${l.id}`); ms.setSelected([]) })
  }
  const menu = (e: React.MouseEvent, l: Link) => { if (!ms.selected.includes(l.id)) ms.pick(l.id); cm.open(e, null) }
  const click = (e: React.MouseEvent, l: Link) => mobile ? open(l) : ms.click(e, l.id)
  const sub = (l: Link) => [l.unit == null ? t('Gegenstand') : '', fmtAt(l.at), state(l)].filter(Boolean).join(' · ')

  const tile = (l: Link) => <div key={l.id} className={mergeClasses(f.tile, ms.selected.includes(l.id) && f.sel)} aria-selected={ms.selected.includes(l.id)}
    title={title(l)} onClick={e => click(e, l)} onDoubleClick={() => { if (!mobile) open(l) }} onContextMenu={e => menu(e, l)}
    {...pressable(() => open(l))}>
    <div className={f.picture}><LinkThumb base={url} l={l} size={256} className={f.img} iconClass={f.big} /></div>
    <div className={mergeClasses(f.text, !l.available && s.old)}>
      <span>{title(l)}</span>
      <span className={s.muted}>{sub(l)}</span>
    </div>
  </div>

  const cols: AdminCol<Link>[] = [
    selectCol<Link, number>({ rows: shown, id: l => l.id, selected: ms.selected, onChange: ms.setSelected }),
    { key: 'thumb', label: () => t('Vorschau'), head: () => null, width: 56, render: l => <LinkThumb base={url} l={l} size={128} className={f.small} iconClass={f.smallIcon} /> },
    { key: 'name', label: () => t('Name'), width: 0, sort: l => title(l).toLocaleLowerCase(), render: l => <span className={!l.available ? s.old : undefined}>{title(l)}</span> },
    { key: 'kind', label: () => t('Art'), width: 120, sort: l => order(l), render: l => linkKindLabel(l.kind) },
    ...(shared ? [{ key: 'owner', label: () => t('Gehört zu'), width: 170, sort: (l: Link) => ownerName(l.unit), render: (l: Link) => ownerName(l.unit) }] : []),
    { key: 'at', label: () => t('Hinzugefügt'), width: 110, sort: l => l.at, render: l => fmtAt(l.at) },
    { key: 'user', label: () => t('Von'), width: 120, sort: l => l.user, render: l => l.user },
    { key: 'state', label: () => t('Status'), width: 160, optional: true, render: l => state(l) },
  ]

  const groups = LINK_KINDS.map(k => ({ k, list: shown.filter(l => l.kind === k) })).filter(g => g.list.length)
  const groupTitle = (k: string, n: number) => k === 'photo' ? t('Fotos ({n})', { n }) : k === 'invoice' ? t('Rechnungen ({n})', { n })
    : k === 'warranty' ? t('Garantie ({n})', { n }) : k === 'manual' ? t('Anleitungen ({n})', { n }) : k === 'repair' ? t('Reparaturen ({n})', { n })
      : t('Sonstiges ({n})', { n })
  const photos = rec.links.filter(l => mine(l) && l.kind === 'photo').length
  const docs = rec.links.filter(mine).length - photos

  const ribbon = actions && createPortal(
  // [feature:ribbongroups]
  <RibbonSection slot={actions}>
  {/* [feature:ribbongroups:else] */}
  {/* <> */}
  {/* [/feature:ribbongroups] */}
    <RibbonButton icon={<Open20Regular />} label={t('Öffnen')} disabled={!one?.available} onClick={() => one && open(one)} />
    {featureOn('dms') && <RibbonButton icon={<DocumentBulletList20Regular />} label={t('Im DMS zeigen')} disabled={!inDms(one)} onClick={() => one && showInDms(one)} />}
    <RibbonButton icon={<Dismiss20Regular />} label={t('Verknüpfung entfernen')} disabled={!picked.length} onClick={removeAll} />
  {/* [feature:ribbongroups] */}
  </RibbonSection>
  // [feature:ribbongroups:else]
  // </>
  // [/feature:ribbongroups]
  , actions)

  return <>
    {ribbon}
    <div className={f.bar}>
      {(busy || working) && <Spinner size="extra-tiny" />}
      <span className={f.spacer} />
      <Select size="small" aria-label={t('Art')} title={t('Art')} value={kind} onChange={(_, d) => { onKind(d.value); ms.setSelected([]) }}>
        <option value="">{t('Alle Arten')}</option>
        {LINK_KINDS.map(k => <option key={k} value={k}>{linkKindLabel(k)}</option>)}
      </Select>
      <ToggleButton size="small" appearance="subtle" icon={<Grid20Regular />} checked={view === 'tiles'} aria-label={t('Kacheln')} title={t('Kacheln')}
        onClick={() => { setView('tiles'); try { localStorage.setItem(FILE_VIEW_KEY, 'tiles') } catch { /* nur Komfort */ } }} />
      <ToggleButton size="small" appearance="subtle" icon={<TextBulletListLtr20Regular />} checked={view === 'list'} aria-label={t('Liste')} title={t('Liste')}
        onClick={() => { setView('list'); try { localStorage.setItem(FILE_VIEW_KEY, 'list') } catch { /* nur Komfort */ } }} />
    </div>
    <div className={mergeClasses(f.area, dragging && f.drop)}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
      onDrop={e => { e.preventDefault(); setDragging(false); const list = [...e.dataTransfer.files]; if (list.length && !busy) onDrop(list) }}
      onClick={e => { if (e.target === e.currentTarget) ms.setSelected([]) }}>
      {shown.length === 0 && view !== 'list' ? <div className={s.empty}>{kind ? t('Keine passenden Fotos oder Dokumente.')
        : t('Noch keine Fotos oder Dokumente. Dateien lassen sich hierher ziehen oder über „Foto/Dokument hinzufügen“ im Menüband verknüpfen.')}</div>
        : view === 'list' ? <AdminTable id="household.inventory.files" empty={shown.length === 0 && (kind ? t('Keine passenden Fotos oder Dokumente.')
          : t('Noch keine Fotos oder Dokumente. Dateien lassen sich hierher ziehen oder über „Foto/Dokument hinzufügen“ im Menüband verknüpfen.'))} cols={cols} rows={shown} rowKey={l => l.id} initialSort={{ col: 'kind', desc: false }}
          onRowOpen={open} // [feature:rowdblopen]
          onRowClick={(l, e) => { if (!(e.target as HTMLElement).closest('input')) click(e, l) }} onRowContextMenu={menu} active={ms.selected} />
          : groups.map(g => <div key={g.k} className={f.group}>
            {!kind && <div className={f.head}>{groupTitle(g.k, g.list.length)}</div>}
            <div className={f.tiles}>{g.list.map(tile)}</div>
          </div>)}
    </div>
    <div className={f.status}>
      <span>{t('Fotos: {n}', { n: photos })}</span>
      <span>{t('Dokumente: {n}', { n: docs })}</span>
      {picked.length > 1 && <span>{t('Ausgewählt: {n}', { n: picked.length })}</span>}
    </div>
    <ContextMenu at={cm.ctx?.at} onClose={cm.close}>
      <MenuItem icon={<Open20Regular />} disabled={!one?.available} onClick={() => one && open(one)}>{t('Öffnen')}</MenuItem>
      {inDms(one) && <MenuItem icon={<DocumentBulletList20Regular />} onClick={() => showInDms(one)}>{t('Im DMS zeigen')}</MenuItem>}
      {/* [feature:hhitemsai] */}
      {onSuggest && <MenuItem icon={<Sparkle20Regular />} disabled={!suggestable} onClick={() => onSuggest(picked.map(l => l.id))}>{t('Felder aus Foto vorschlagen')}</MenuItem>}
      {/* [/feature:hhitemsai] */}
      <Menu>
        <MenuTrigger disableButtonEnhancement><MenuItem icon={<Tag20Regular />} disabled={!picked.length}>{t('Art')}</MenuItem></MenuTrigger>
        <MenuPopover><MenuList>
          {LINK_KINDS.map(k => <MenuItem key={k} disabled={k === 'photo' && !picked.every(canPhoto)}
            icon={picked.length && picked.every(l => l.kind === k) ? <Checkmark20Regular /> : <span />}
            onClick={() => setAll(l => ({ kind: k, unit: l.unit }))}>{linkKindLabel(k)}</MenuItem>)}
        </MenuList></MenuPopover>
      </Menu>
      <Menu>
        <MenuTrigger disableButtonEnhancement><MenuItem icon={<Box20Regular />} disabled={!picked.length}>{t('Gehört zu')}</MenuItem></MenuTrigger>
        <MenuPopover><MenuList>
          {[null, ...(several ? rec.units.map(u => u.id) : [unit])].map(u => <MenuItem key={u ?? 0}
            icon={picked.length && picked.every(l => l.unit === u) ? <Checkmark20Regular /> : <span />}
            onClick={() => setAll(l => ({ kind: l.kind, unit: u }))}>{ownerName(u)}</MenuItem>)}
        </MenuList></MenuPopover>
      </Menu>
      <MenuDivider />
      <MenuItem icon={<Dismiss20Regular />} disabled={!picked.length} onClick={removeAll}>{t('Verknüpfung entfernen')}</MenuItem>
    </ContextMenu>
    {/* [feature:hhfolder] */}
    {/* Ordner Household ist ein Systemordner (unter Dateien, in Drive und über WebDAV immer ausgeblendet) */}
    <div className={s.muted}>{featureOn('hhfolder')
      ? t('Hochgeladene Dateien bewahrt der Haushalt in einem eigenen Systemordner auf. Alle Mitglieder, die den Gegenstand oder das Exemplar sehen, können die verknüpften Dateien öffnen.')
      : t('Hochgeladene Dateien liegen in Meine Dateien unter Household/Inventory. Alle Mitglieder, die den Gegenstand oder das Exemplar sehen, können die verknüpften Dateien öffnen.')}</div>
    {/* [feature:hhfolder:else] */}
    {/* <div className={s.muted}>{t('Hochgeladene Dateien liegen in Meine Dateien unter Household/Inventory. Alle Mitglieder, die den Gegenstand oder das Exemplar sehen, können die verknüpften Dateien öffnen.')}</div> */}
    {/* [/feature:hhfolder] */}
    {preview.element}
  </>
}

/**
 * Vor dem Neuanlegen: vorhandene Gegenstände suchen (auch aus dem Archiv), damit nichts doppelt erfasst wird.
 * Zur Wahl: weiteres Exemplar, wieder erwerben oder neuer Gegenstand.
 */
export function FindItemDialog({ h, title, name, onNew, onUnit, onAgain, onClose }: {
  h: Hh; title: string; name?: string; onNew: (name: string) => void; onUnit: (r: Row) => void; onAgain: (r: Row, former: Unit) => void; onClose: () => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [text, setText] = useState(name ?? '')
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const seq = useRef(0)
  useEffect(() => {
    const n = ++seq.current
    if (text.trim().length < 3) { setRows([]); setLoading(false); return }
    setLoading(true)
    const timer = setTimeout(() => api.get<Row[]>(`${invUrl(h.id)}/search?` + q({ q: text.trim() }))
      .then(r => { if (n === seq.current) { setRows(r); setLoading(false) } })
      .catch(e => { if (n === seq.current) { setLoading(false); fail(e) } }), 250)
    return () => clearTimeout(timer)
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface className={s.normal}>
      <DialogBody>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <div className={s.form}>
            <Field label={t('Name, Hersteller oder Modell')}>
              <Input autoFocus value={text} onChange={(_, d) => setText(d.value)}
                onKeyDown={e => { if (e.key === 'Enter' && text.trim() && !loading && rows.length === 0) { e.preventDefault(); onNew(text.trim()) } }} />
            </Field>
            <div className={s.fixedList}>
              {rows.map(r => {
                const here = r.units.filter(u => u.status !== 'gone').length
                const former = lastGone(r.units)
                return <div key={r.item.id} className={s.row}>
                  <div className={s.grow}>
                    <div className={s.caption}>{r.item.name}</div>
                    <div className={s.muted}>{[itemExtra(r.item), r.archived ? t('Archiv') : t('Exemplare: {n}', { n: here }),
                      former ? periodText(former) : ''].filter(Boolean).join(' · ')}</div>
                  </div>
                  <Button size="small" icon={<Add16Regular />} onClick={() => onUnit(r)}>{t('Weiteres Exemplar')}</Button>
                  {former && <Button size="small" icon={<ArrowCounterclockwise16Regular />} onClick={() => onAgain(r, former)}>{t('Wieder erwerben')}</Button>}
                </div>
              })}
              {rows.length === 0 && <div className={s.empty}>{loading ? <Spinner size="tiny" />
                : text.trim().length < 3 ? t('Ab drei Zeichen werden vorhandene Gegenstände angezeigt, auch die aus dem Archiv.') : t('Kein vorhandener Gegenstand passt.')}</div>}
            </div>
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" disabled={!text.trim()} onClick={() => onNew(text.trim())}>{t('Neuer Gegenstand')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Orte verwalten: Baum mit Unterorten. */
export function PlacesDialog({ h, onClose }: { h: Hh; onClose: () => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const { meta, load } = useInventoryMeta(h.id)
  const [sel, setSel] = useState<number | null>(null)
  const places = meta?.places ?? []
  const current = places.find(p => p.id === sel) ?? null
  const url = `${invUrl(h.id)}/places`
  const run = (p: Promise<unknown>) => p.catch(fail).then(load)
  const add = async (parent: number | null) => {
    const name = await askText(parent ? t('Neuer Unterort') : t('Neuer Ort'), '', t('Name'), t('Anlegen'))
    if (name?.trim()) await run(api.post<Place>(url, { name, parent }).then(p => setSel(p.id)))
  }
  // Ein Ort kann nicht unter sich selbst liegen
  const below = (p: Place) => { for (let x: Place | undefined = p, n = 0; x && n < 20; n++, x = places.find(a => a.id === x!.parent)) if (x.id === sel) return true; return false }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface className={s.normal}>
      <DialogBody>
        <DialogTitle>{t('Orte')}</DialogTitle>
        <DialogContent>
          <div className={s.form}>
            <div className={s.tools}>
              <Button size="small" icon={<Add16Regular />} onClick={() => add(null)}>{t('Neuer Ort')}</Button>
              <Button size="small" icon={<Add16Regular />} disabled={!current} onClick={() => add(current!.id)}>{t('Neuer Unterort')}</Button>
              <Button size="small" icon={<Edit16Regular />} disabled={!current} onClick={async () => {
                const name = await askText(t('Ort umbenennen'), current!.name, t('Name'), t('Umbenennen'))
                if (name?.trim()) await run(api.put(`${url}/${current!.id}`, { name, parent: current!.parent }))
              }}>{t('Umbenennen')}</Button>
              <Button size="small" icon={<Delete16Regular />} disabled={!current} onClick={async () => {
                if (!await askConfirm(t('Ort löschen'), t('„{name}“ löschen? Unterorte und Gegenstände rücken eine Ebene nach oben. Das lässt sich nicht rückgängig machen.',
                  { name: current!.name }), t('Löschen'))) return
                await run(api.del(`${url}/${current!.id}`).then(() => setSel(null)))
              }}>{t('Löschen')}</Button>
            </div>
            <div className={s.fixedList}>
              {!meta ? <Spinner size="small" /> : placeTree(places).map(({ place, depth }) =>
                <div key={place.id} className={mergeClasses(s.row, s.pick, sel === place.id && s.sel)} style={{ paddingLeft: 10 + depth * 20 }}
                  aria-selected={sel === place.id} onClick={() => setSel(place.id)} {...pressable(() => setSel(place.id))}>{place.name}</div>)}
              {meta && places.length === 0 && <div className={s.empty}>{t('Noch keine Orte. Orte können Unterorte haben.')}</div>}
            </div>
            <Field label={t('Liegt unter')}>
              <FilterSelect disabled={!current} items={placeItems(places).filter(i => !below(places.find(p => String(p.id) === i.id)!))}
                value={current?.parent ? String(current.parent) : ''} none={current ? t('Oberste Ebene') : ''} aria-label={t('Liegt unter')}
                onChange={v => current && run(api.put(`${url}/${current.id}`, { name: current.name, parent: num(v) }))} />
            </Field>
          </div>
        </DialogContent>
        <DialogActions><Button onClick={onClose}>{t('Schließen')}</Button></DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Kategorien des Inventars (eine Liste je Haushalt). */
/**
 * „Ins Inventar übernehmen“ an den Positionen einer Buchung. Übernommen wird die gespeicherte Position; vorhandene Gegenstände
 * werden zuerst angeboten. Bereits übernommene Positionen öffnen die Akte.
 */
export function useInventoryTake({ hid, members, entry, initial, onRef }: {
  hid: number; members: Member[]; entry: Entry; initial: Entry; onRef: (index: number, ref: string) => void
}) {
  const { fail, notify } = useApp()
  const [taken, setTaken] = useState<Taken[]>([])
  const [finding, setFinding] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  // Nur Ausgaben mit Positionen
  const active = featureOn('hhitems') && entry.items.length > 0 && kindOf(entry.payer, entry.payee) === 'expense'
  const h = { id: hid, members }
  const load = () => api.get<Taken[]>(`${invUrl(hid)}/positions?entry=${initial.id}`).then(setTaken).catch(fail)
  useEffect(() => { if (featureOn('hhitems') && initial.id) load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Gespeichert ist die Buchung, solange sich außer den Kennzeichen nichts geändert hat
  const plain = (e: Entry) => JSON.stringify({ ...e, items: e.items.map(({ ref: _r, crop: _c, tax: _t, ...i }) => i) })
  const saved = !!initial.id && plain(entry) === plain(initial)

  const find = (it: Item, n: number) => it.ref ? taken.find(p => p.ref === it.ref)
    : taken.find(p => p.index === n && initial.items[n]?.name === it.name && initial.items[n]?.amount === it.amount)

  const take = async (n: number, target: { item?: number; again?: number }) => {
    const it = entry.items[n]
    setFinding(null)
    setBusy(true)
    try {
      const r = await api.post<{ item: number; ref: string; added: boolean }>(`${invUrl(hid)}/from-entry`,
        { entry: initial.id, index: n, ref: it.ref ?? null, name: it.name, amount: it.amount, ...target })
      onRef(n, r.ref)
      await load()
      notify(r.added ? t('„{name}“ steht jetzt im Inventar.', { name: it.name }) : t('„{name}“ stand schon im Inventar.', { name: it.name }), undefined, 'success')
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  // Die Akte füllt den Arbeitsbereich im Abschnitt Inventar; die Buchung schließt dabei
  const openRecord = async (item: number) => {
    if (!saved && !await askConfirm(t('Akte öffnen'), t('Die Buchung enthält Änderungen, die noch nicht gespeichert sind. Beim Öffnen der Akte gehen sie verloren.'),
      t('Akte öffnen'))) return
    location.hash = `#/household/inventory/${hid}/${item}`
  }

  const button = (n: number) => {
    const it = entry.items[n]
    const hit = find(it, n)
    if (hit) return <Button size="small" appearance="subtle" icon={<BoxCheckmark16Regular />} title={t('Im Inventar: Akte öffnen')}
      aria-label={t('Im Inventar: Akte öffnen')} onClick={() => openRecord(hit.item)} />
    if (it.kind !== 'item' || it.amount < 0 || !it.name.trim()) return <span />
    const label = saved ? t('Ins Inventar übernehmen') : t('Die Position lässt sich nach dem Speichern der Buchung ins Inventar übernehmen.')
    return <Button size="small" appearance="subtle" icon={<Box16Regular />} disabledFocusable={!saved || busy} title={label} aria-label={label}
      onClick={() => { if (saved && !busy) setFinding(n) }} />
  }

  const element = <>
    {finding != null && <FindItemDialog h={h} title={t('Ins Inventar übernehmen')} name={entry.items[finding]?.name} onClose={() => setFinding(null)}
      onNew={() => take(finding, {})} onUnit={r => take(finding, { item: r.item.id })} onAgain={(r, former) => take(finding, { item: r.item.id, again: former.id })} />}
  </>

  return { active, button, element }
}
