// Inventar (Kennung hhitems): Inventarakte als volle Ansicht im Arbeitsbereich wie die Dokumentansicht im DMS. Links der Gegenstand
// und darunter die Liste der Exemplare; rechts Angaben, Fotos und Dokumente und Verlauf des gewählten Exemplars.
// Dateien lassen sich überall in der Akte ablegen; bei einem neuen Gegenstand werden sie vorgemerkt.
// Alle Befehle stehen im Menüband (Reiter „Gegenstand“).
import { Button, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner, Tab, TabList, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import {
  Add20Regular, ArrowCounterclockwise20Regular, ArrowLeft20Regular, ArrowUndo20Regular, ChevronLeft20Regular, ChevronRight20Regular, Delete20Regular,
  Dismiss16Regular, Document20Regular, DocumentArrowUp20Regular, DocumentSearch20Regular, Edit20Regular, FolderOpen20Regular, Image20Regular, ImageAdd20Regular, LockClosed16Regular, Save20Regular,
  SignOut20Regular, BoxDismiss20Regular,
} from '@fluentui/react-icons'
import { Sparkle20Regular } from '@fluentui/react-icons' // [feature:hhitemsai]
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, apiUrl, featureOn, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { entryFieldLook } from '../shell/EntryList'
import { ContextMenu, askChoice, askConfirm, isTyping, useContextMenu } from '../shell/context'
import { FilterSelect } from '../shell/FilterSelect'
import { tableFrameLook } from '../shell/GridColumns'
import { useIsMobile } from '../shell/mobile'
import { useNavStyles } from '../shell/nav'
import { RibbonButton, RibbonDivider } from '../shell/Ribbon'
import { RibbonSection } from '../shell/Ribbon' // [feature:ribbongroups]
import { AblagePicker } from '../shell/AblagePicker'
import { PageActions } from './HouseholdDialogs'
import {
  CountInput, EventTextDialog, Files, LinkQueue, emptyQueue, HistoryList, NoteEditor, Properties, RetireDialog, StatusDot, UnitDialog, UnitFields, createCategory, useInventoryMeta, useLinkAdd,
} from './InventoryDialogs'
import { Household, fmtDay, fmtMoney } from './model'
import {
  HistoryEntry, InvItem, InvRecord, Unit, againUnit, invCategoryItems, invCategoryName, invUrl, lastGone, newItem, newUnit, placePath, reasonLabel, statusLabel, unitLabel,
} from './inventory'
import { MAX_PHOTOS, isPhotoName, useRecognize } from './InventoryRecognize' // [feature:hhitemsai]

/** Platz im Menüband (Reiter „Gegenstand“) für die Befehle der Akte. */
export const ItemSlot = createContext<HTMLElement | null>(null)

/** Befehle der Akte: am Desktop im Reiter „Gegenstand“, am Handy in der Befehlszeile. */
function ItemActions({ children }: { children: React.ReactNode }) {
  const el = useContext(ItemSlot)
  const mobile = useIsMobile()
  if (mobile) return <PageActions>{children}</PageActions>
  if (el) return createPortal(<RibbonSection slot={el}>{children}</RibbonSection>, el) // [feature:ribbongroups]
  return el ? createPortal(children, el) : null
}

const useStyles = makeStyles({
  page: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, overflow: 'hidden' },
  head: {
    display: 'flex', alignItems: 'center', gap: '8px 14px', flexWrap: 'wrap', padding: '8px 12px', flexShrink: 0,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  back: {
    display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer',
    border: 'none', backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand, font: 'inherit', fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorBrandBackgroundHover },
  },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, minWidth: 0, overflowWrap: 'anywhere' },
  sub: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  body: {
    flex: 1, minHeight: 0, overflow: 'auto', padding: '12px', display: 'grid', gap: '12px', alignItems: 'start',
    gridTemplateColumns: 'minmax(280px, 2fr) minmax(0, 3fr)',
    '@media (max-width: 1000px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
    // Breite Bildschirme: beide Spalten so hoch wie der Bereich, die Notizen scrollen in sich (fit)
    ['@media (min-width: 1001px) and (min-height: 880px)']: { gridTemplateRows: '100%' },
  },
  right: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0, ['@media (min-width: 1001px) and (min-height: 880px)']: { height: '100%', minHeight: 0 } },
  fit: { ['@media (min-width: 1001px) and (min-height: 880px)']: { minHeight: 0, flexShrink: 1 } },
  unitsFit: { ['@media (min-width: 1001px) and (min-height: 880px)']: { minHeight: '140px', flexShrink: 1, '& [role=listbox]': { overflowY: 'auto', minHeight: 0 } } },
  card: { ...tableFrameLook, display: 'flex', flexDirection: 'column', gap: '10px', padding: '4px 14px 14px', minWidth: 0, backgroundColor: tokens.colorNeutralBackground1 },
  cardTitle: { paddingLeft: 0 },
  form: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
  two: {
    display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px',
    '& > *': { minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }, '& input': { minWidth: 0 },
    '@media (max-width: 480px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  // Exemplarliste (links unter dem Gegenstand): zwei Zeilen je Exemplar, wächst mit der Seite
  units: { display: 'flex', flexDirection: 'column', gap: '2px', outline: 'none' },
  unit: {
    display: 'grid', gridTemplateColumns: '36px minmax(0, 1fr) auto', columnGap: '10px', alignItems: 'center', padding: '6px 8px',
    borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', userSelect: 'none',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  unitOn: { backgroundColor: tokens.colorNeutralBackground1Selected, ':hover': { backgroundColor: tokens.colorNeutralBackground1Selected } },
  unitName: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '2px' },
  unitLine: { minWidth: 0, overflowWrap: 'anywhere', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  unitText: { minWidth: 0, display: 'flex', flexDirection: 'column' },
  left: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0, ['@media (min-width: 1001px) and (min-height: 880px)']: { height: '100%', minHeight: 0 } },
  tabs: { minWidth: 0, maxWidth: '100%', overflowX: 'auto', overflowY: 'hidden', flexShrink: 0 },
  files: { display: 'flex', flexDirection: 'column', gap: '10px', minHeight: '260px' },
  hint: { color: tokens.colorNeutralForeground3, padding: '12px 0' },
  dropping: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '-6px', backgroundColor: tokens.colorBrandBackground2 },
  pend: { display: 'flex', flexDirection: 'column', gap: '2px', minHeight: '160px' },
  // Vorgemerkte Dateien als eigenes Feld, je Datei eine Zeile
  pendList: { ...entryFieldLook, marginTop: '4px' },
  pendRow: { display: 'flex', alignItems: 'center', gap: '8px' },
  pendName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  old: { color: tokens.colorNeutralForeground3 },
  pic: {
    width: '36px', height: '36px', padding: 0, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusSmall, cursor: 'pointer',
    background: tokens.colorNeutralBackground3, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', color: tokens.colorNeutralForeground3,
  },
  img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  center: { margin: 'auto', padding: '24px' },
})

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
type UnitTab = 'unit' | 'files' | 'history'

/** Reihenfolge der Exemplare in der Akte: vorhandene vor ausgeschiedenen, jeweils das neueste oben. */
const unitOrder = (units: Unit[]) => [...units].sort((a, b) => Number(a.status === 'gone') - Number(b.status === 'gone') || b.id - a.id)

/**
 * Inventarakte eines Gegenstands (item 0: neuer Gegenstand, name: vorgeschlagener Name). order: Reihenfolge der Inventarliste
 * (gefiltert und sortiert) für „Vorheriger“ und „Nächster“. guard: der Aufrufer fragt vor dem Verlassen nach offenen Änderungen.
 */
export function InventoryRecord({ h, item: initialId, name, order, onGo, onClose, onChanged, guard, sync = 0 }: {
  h: Household; item: number; name?: string; order: number[]; onGo: (id: number) => void; onClose: () => void; onChanged: () => void
  guard?: React.MutableRefObject<(() => Promise<boolean>) | null>
  /** Zählt Änderungen an Orten und Kategorien außerhalb der Akte */
  sync?: number
}) {
  const s = useStyles()
  const nv = useNavStyles()
  const { fail, notify } = useApp()
  const { meta, load: loadMeta } = useInventoryMeta(h.id)
  const url = invUrl(h.id)
  const [id, setId] = useState(initialId)
  const [rec, setRec] = useState<InvRecord | null>(null)
  const [item, setItem] = useState<InvItem>(() => newItem(name))
  const [drafts, setDrafts] = useState<Record<number, Unit>>({})
  const [first, setFirst] = useState<Unit>(newUnit)
  const [count, setCount] = useState(1)
  const [selId, setSelId] = useState<number | null>(null)
  const [unitTab, setUnitTab] = useState<UnitTab>('unit')
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState('')
  const [histSel, setHistSel] = useState<number | null>(null)
  const [editEvent, setEditEvent] = useState<HistoryEntry | null>(null)
  const [adding, setAdding] = useState<{ title: string; unit: Unit } | null>(null)
  const [retiring, setRetiring] = useState<number | null>(null)
  const [fileSlot, setFileSlot] = useState<HTMLDivElement | null>(null)
  // Neuer Gegenstand: Fotos und Dokumente werden vorgemerkt und beim ersten Speichern verknüpft
  const [pend, setPend] = useState<LinkQueue>(emptyQueue)
  const pendCount = pend.files.length + pend.paths.length + pend.dms.length
  const [dropping, setDropping] = useState(false)
  const unitMenu = useContextMenu<null>()
  const isNew = id === 0

  /** Stand vom Server. keep: offene Eingaben bleiben (nur Dateien, Verlauf oder andere Exemplare haben sich geändert). */
  const load = async (i: number, keep = false) => {
    const r = await api.get<InvRecord>(`${url}/items/${i}`)
    setRec(r)
    if (!keep) { setItem(r.item); setDrafts({}); setVersion(v => v + 1) }
    else setDrafts(d => Object.fromEntries(Object.entries(d).filter(([k]) => r.units.some(u => u.id === Number(k)))))
    setSelId(cur => cur != null && r.units.some(u => u.id === cur) ? cur
      : unitOrder(r.units)[0]?.id ?? null)
    loadMeta()
    return r
  }
  useEffect(() => {
    if (initialId) load(initialId).catch(e => { fail(e); onClose() })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const saved = (u: number) => rec?.units.find(x => x.id === u) ?? null
  const unitOf = (u: number) => drafts[u] ?? saved(u)
  const dirtyUnits = rec ? rec.units.filter(u => drafts[u.id] && !same(drafts[u.id], u)) : []
  // Neuer Gegenstand: schon der Name aus der Suche ist noch nicht gespeichert
  const itemDirty = isNew ? !same(item, newItem('')) || !same(first, newUnit()) || count !== 1 || pendCount > 0 :  !!rec && !same(rec.item, item)
  const dirty = itemDirty || dirtyUnits.length > 0
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  /** Orte oder Kategorien wurden geändert: nachladen; offene Eingaben bleiben, nur Gelöschtes weicht dem Stand des Servers. */
  const refresh = async () => {
    const m = await loadMeta()
    if (!m) return
    const r = id ? await api.get<InvRecord>(`${url}/items/${id}`) : null
    const placeOk = (p: number | null | undefined) => p == null || m.places.some(x => x.id === p)
    const catOk = (c: string | null | undefined) => !c || m.categories.some(x => x.id === c)
    if (r) setRec(r)
    setItem(i => r && !itemDirty ? r.item : catOk(i.category) ? i : { ...i, category: r?.item.category ?? null })
    setDrafts(d => Object.fromEntries(Object.entries(d).map(([k, u]) =>
      [k, placeOk(u.place) ? u : { ...u, place: r?.units.find(x => x.id === u.id)?.place ?? null }])))
    setFirst(u => placeOk(u.place) ? u : { ...u, place: null })
  }
  const synced = useRef(sync)
  useEffect(() => {
    if (synced.current === sync) return
    synced.current = sync
    refresh().catch(fail)
  }, [sync]) // eslint-disable-line react-hooks/exhaustive-deps

  // [feature:hhitemsai]
  // Fotos, aus denen der neue Gegenstand erkannt wurde: werden beim ersten Speichern als Fotos verknüpft
  const [aiPhotos, setAiPhotos] = useState<{ files: File[]; paths: string[] }>({ files: [], paths: [] })
  const [aiPicking, setAiPicking] = useState(false)
  const aiInput = useRef<HTMLInputElement>(null)
  const aiUnit = isNew ? first : selId != null ? unitOf(selId) : null
  const ai = useRecognize({
    hid: h.id, meta, item, unit: aiUnit, setItem,
    setUnit: f => { if (isNew) setFirst(f); else if (selId != null) { const u = unitOf(selId); if (u) setDrafts(d => ({ ...d, [selId]: f(d[selId] ?? u) })) } },
    onMeta: loadMeta,
  })
  const aiOn = featureOn('hhitemsai') && !!meta?.ai
  const aiFiles = (files: File[]) => {
    const list = files.filter(f => f.type.startsWith('image/') || isPhotoName(f.name)).slice(0, MAX_PHOTOS)
    if (!list.length) { fail(new Error(t('Bitte ein Foto wählen.'))); return }
    ai.start({ files: list }, true).then(ok => { if (ok) setAiPhotos({ files: list, paths: [] }) })
  }
  const aiPaths = (paths: string[]) => {
    const list = paths.slice(0, MAX_PHOTOS)
    ai.start({ paths: list }, true).then(ok => { if (ok) setAiPhotos({ files: [], paths: list }) })
  }
  const aiLinks = rec ? rec.links.filter(l => l.kind === 'photo' && l.dms == null && l.image && l.available) : []
  const suggest = (links: number[]) => { setUnitTab('unit'); ai.start({ item: id, links }, false) }
  // [/feature:hhitemsai]

  const save = async (): Promise<boolean> => {
    if (!item.name.trim()) { fail(new Error(t('Bitte einen Namen angeben.'))); return false }
    if (!dirty) return true
    setBusy(true)
    try {
      if (isNew) {
        const r = await api.post<{ item: InvItem }>(`${url}/items`, { ...item, id: undefined, unit: first, count })
        // [feature:hhitemsai]
        // Das Foto, aus dem die Angaben stammen, wird Foto des Gegenstands
        try {
          for (const file of aiPhotos.files) {
            const form = new FormData()
            form.append('file', file)
            form.append('kind', 'photo')
            await api.form(`${url}/items/${r.item.id}/upload`, form)
          }
          if (aiPhotos.paths.length) await api.post(`${url}/items/${r.item.id}/links`, { paths: aiPhotos.paths, kind: 'photo' })
        } catch (e) { fail(e) }
        setAiPhotos({ files: [], paths: [] })
        // [/feature:hhitemsai]
        if (pendCount) try {
          // Bei genau einem Exemplar gehören die Dateien zu diesem, sonst zum Gegenstand
          const units = count === 1 ? (await api.get<InvRecord>(`${url}/items/${r.item.id}`)).units : []
          const unit = units.length === 1 ? units[0].id : undefined
          for (const file of pend.files) {
            const form = new FormData()
            form.append('file', file)
            if (unit != null) form.append('unit', String(unit))
            await api.form(`${url}/items/${r.item.id}/upload`, form)
          }
          if (pend.paths.length) await api.post(`${url}/items/${r.item.id}/links`, { paths: pend.paths, unit })
          for (const doc of pend.dms) await api.post(`${url}/items/${r.item.id}/links`, { dms: doc.id, unit })
        } catch (e) { fail(e) }
        setPend(emptyQueue())
        setId(r.item.id)
        await load(r.item.id)
      } else {
        if (itemDirty) await api.put(`${url}/items/${id}`, item)
        for (const u of dirtyUnits) await api.put(`${url}/units/${u.id}`, drafts[u.id])
        await load(id)
      }
      onChanged()
      notify(t('Im Inventar gespeichert.'), undefined, 'success')
      return true
    } catch (e) { fail(e); return false } finally { setBusy(false) }
  }
  const discard = () => {
    if (isNew) { setItem(newItem('')); setFirst(newUnit()); setCount(1); setAiPhotos({ files: [], paths: [] }); setPend(emptyQueue()) }
    else if (rec) { setItem(rec.item); setDrafts({}) }
    setVersion(v => v + 1)
  }
  /** Vor dem Verlassen oder Blättern: offene Änderungen speichern oder verwerfen. */
  const confirmLeave = async (): Promise<boolean> => {
    if (!dirtyRef.current) return true
    const r = await askChoice(t('Ungespeicherte Änderungen'), t('Die Akte enthält Änderungen, die noch nicht gespeichert sind.'),
      { value: 'save', label: t('Speichern') }, { value: 'drop', label: t('Verwerfen') })
    if (r === 'save') return save()
    return r === 'drop'
  }
  const confirmRef = useRef(confirmLeave)
  confirmRef.current = confirmLeave
  useEffect(() => {
    if (!guard) return
    guard.current = () => confirmRef.current()
    return () => { guard.current = null }
  }, [guard])
  // Seite neu laden oder schließen mit offenen Änderungen: der Browser fragt nach
  useEffect(() => {
    if (!dirty) return
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault(); ev.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const close = async () => { if (!busy && await confirmLeave()) onClose() }
  const at = order.indexOf(id)
  const prev = !isNew && at > 0 ? order[at - 1] : null
  const next = !isNew && at >= 0 && at < order.length - 1 ? order[at + 1] : null
  const page = async (to: number | null) => { if (to != null && !busy && await confirmLeave()) onGo(to) }
  // Esc führt zur Liste zurück (nicht beim Schreiben und nicht in Dialogen oder Menüs)
  const keys = useRef({ close, page, prev, next })
  keys.current = { close, page, prev, next }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTyping(e) || document.querySelector('[role=dialog],[role=menu]')) return
      e.preventDefault()
      keys.current.close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Sprung an eine andere Stelle (eigenes DMS-Dokument)
  const leave = async (hash: string) => { if (await confirmLeave()) location.hash = hash }
  /** Vor Befehlen, die den Stand neu laden: offene Eingaben zuerst speichern. */
  const ensureSaved = async () => !dirty || await save()

  // Vorhandene Exemplare zuerst, darunter die ausgeschiedenen; in beiden Gruppen das neueste oben (die Nummer im Namen bleibt die der Anlage)
  const sorted = rec ? unitOrder(rec.units) : []
  const sel = selId != null ? unitOf(selId) : null
  const selSaved = selId != null ? saved(selId) : null
  const gone = (u: Unit) => u.status === 'gone'
  const former = rec ? lastGone(rec.units) : null
  const add = useLinkAdd({ hid: h.id, item: id, unit: selId, kind, onChanged: async () => { await load(id, true); onChanged() },
    onQueue: q => { setPend(p => ({ files: [...p.files, ...q.files ?? []], paths: [...p.paths, ...q.paths ?? []], dms: [...p.dms, ...q.dms ?? []] })); setUnitTab('files') } })

  const addUnit = async (from?: Unit) => {
    if (!await ensureSaved()) return
    setAdding({ title: from ? t('Wieder erwerben') : t('Weiteres Exemplar'), unit: from ? againUnit(from) : { ...newUnit(), item: id } })
  }
  const retire = async () => { if (selSaved && !gone(selSaved) && await ensureSaved()) setRetiring(selSaved.id) }
  const removeUnit = async () => {
    if (!rec || !selSaved) return
    const last = rec.units.length === 1
    if (!await askConfirm(t('Exemplar löschen'), (last ? t('Mit dem letzten Exemplar wird auch der Gegenstand „{name}“ gelöscht.', { name: rec.item.name })
      : t('„{name}“ löschen? Der Verlauf und die Verknüpfungen dieses Exemplars entfallen.', { name: unitLabel(rec.units, selSaved.id) }))
      + ' ' + t('Verknüpfte Dateien bleiben erhalten. Das lässt sich nicht rückgängig machen.'), t('Löschen'))) return
    try {
      await api.del(`${url}/units/${selSaved.id}`)
      onChanged()
      if (last) onClose()
      else { setDrafts(d => { const x = { ...d }; delete x[selSaved.id]; return x }); setSelId(null); await load(id, true) }
    } catch (e) { fail(e) }
  }
  const removeItem = async () => {
    if (!rec) return
    const n = rec.units.length
    if (!await askConfirm(t('Gegenstand löschen'), (n === 1 ? t('„{name}“ aus dem Inventar löschen?', { name: rec.item.name })
      : t('„{name}“ mit {n} Exemplaren aus dem Inventar löschen?', { name: rec.item.name, n }))
      + ' ' + t('Das lässt sich nicht rückgängig machen. Verknüpfte Dateien bleiben erhalten.'), t('Löschen'))) return
    try { await api.del(`${url}/items/${id}`); onChanged(); onClose() } catch (e) { fail(e) }
  }
  const selectUnit = (u: number, tab?: UnitTab) => { setSelId(u); setHistSel(null); if (tab) setUnitTab(tab) }

  // Kopf: Name, Kategorie, vorhandene Exemplare, Orte
  const present = rec ? rec.units.filter(u => !gone(u)) : []
  const places = [...new Set(present.map(u => placePath(meta?.places ?? [], u.place)).filter(Boolean))].join(', ')
  const subtitle = isNew ? '' : [invCategoryName(meta?.categories ?? [], item.category),
    present.length === 1 ? t('1 Exemplar') : t('{n} Exemplare', { n: present.length }),
    rec && rec.units.length > present.length ? t('{n} ausgeschieden', { n: rec.units.length - present.length }) : '', places].filter(Boolean).join(' · ')

  const linksOf = (u: number) => rec ? rec.links.filter(l => l.unit === u || l.unit == null) : []
  const photoOf = (u: number) => {
    const list = linksOf(u).filter(l => l.kind === 'photo' && l.available && l.etag && l.dms == null)
    return list.find(l => l.unit === u) ?? list[0] ?? null
  }
  const unitPicture = (u: Unit) => {
    const photo = photoOf(u.id)
    return <button type="button" className={s.pic} title={t('Fotos und Dokumente ({n})', { n: linksOf(u.id).length })} aria-label={t('Fotos und Dokumente')}
      onClick={e => { e.stopPropagation(); selectUnit(u.id, 'files') }}>
      {photo ? <img className={s.img} alt="" loading="lazy" src={apiUrl(`${url}/items/${id}/links/${photo.id}/thumb?` + q({ size: 128, v: photo.etag!, quiet: 1 }))} />
        : <Image20Regular />}
    </button>
  }
  const shown = (u: Unit) => drafts[u.id] ?? u
  /** Zweite Zeile eines Exemplars: Status, Kauf- bzw. Ausscheidedatum und Ort */
  const unitLine = (u: Unit) => [statusLabel(u.status) + (gone(u) && u.reason ? ` (${reasonLabel(u.reason)})` : ''),
    gone(u) ? fmtDay(u.statusDate) : fmtDay(u.bought), gone(u) ? '' : placePath(meta?.places ?? [], shown(u).place) || t('Ohne Ort')].filter(Boolean).join(' · ')

  const known = meta ? [...new Set(meta.properties.filter(p => p.category === item.category).map(p => p.name))] : []
  const set = (p: Partial<InvItem>) => setItem(x => ({ ...x, ...p }))
  const histCount = (u: number) => rec ? rec.events.filter(e => e.unit === u).length : 0
  const curEvent = rec?.events.find(e => e.id === histSel && e.unit === selId) ?? null

  const ribbon = <ItemActions>
    <RibbonButton icon={<Save20Regular />} label={t('Speichern')} primary disabled={busy || !dirty} onClick={() => { save() }} />
    <RibbonButton icon={<ArrowUndo20Regular />} label={t('Verwerfen')} disabled={busy || !dirty} onClick={discard} />
    <RibbonDivider />
    <RibbonButton icon={<Add20Regular />} label={t('Weiteres Exemplar')} disabled={busy || isNew} onClick={() => addUnit()} />
    <RibbonButton icon={<SignOut20Regular />} label={t('Ausscheiden')} disabled={busy || !selSaved || gone(selSaved)} onClick={retire} />
    <RibbonButton icon={<ArrowCounterclockwise20Regular />} label={t('Wieder erwerben')} disabled={busy || !(selSaved && gone(selSaved) ? selSaved : former)}
      onClick={() => { const u = selSaved && gone(selSaved) ? selSaved : former; if (u) addUnit(u) }} />
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <RibbonButton icon={<ImageAdd20Regular />} label={t('Foto/Dokument hinzufügen')} disabled={busy || add.busy || (!isNew && selId == null)} />
      </MenuTrigger>
      <MenuPopover><MenuList>
        <MenuItem icon={<DocumentArrowUp20Regular />} onClick={() => { setUnitTab('files'); add.pickUpload() }}>{t('Datei hochladen …')}</MenuItem>
        {featureOn('filearea') && <MenuItem icon={<FolderOpen20Regular />} onClick={() => { setUnitTab('files'); add.pickFiles() }}>{t('Aus Meine Dateien wählen …')}</MenuItem>}
        {featureOn('dms') && <MenuItem icon={<DocumentSearch20Regular />} onClick={() => { setUnitTab('files'); add.pickDms() }}>{t('Aus dem DMS wählen …')}</MenuItem>}
      </MenuList></MenuPopover>
    </Menu>
    {/* [feature:hhitemsai] */}
    {aiOn && isNew && <Menu>
      <MenuTrigger disableButtonEnhancement><RibbonButton icon={<Sparkle20Regular />} label={t('Aus Foto erkennen …')} disabled={ai.busy} /></MenuTrigger>
      <MenuPopover><MenuList>
        <MenuItem icon={<DocumentArrowUp20Regular />} onClick={() => aiInput.current?.click()}>{t('Foto hochladen …')}</MenuItem>
        {featureOn('filearea') && <MenuItem icon={<FolderOpen20Regular />} onClick={() => setAiPicking(true)}>{t('Aus Meine Dateien wählen …')}</MenuItem>}
      </MenuList></MenuPopover>
    </Menu>}
    {aiOn && !isNew && <RibbonButton icon={<Sparkle20Regular />} label={t('Felder aus Foto vorschlagen')} disabled={ai.busy || !aiLinks.length}
      title={aiLinks.length ? undefined : t('Vorschläge gibt es, sobald der Gegenstand ein Foto hat.')} onClick={() => suggest([])} />}
    {/* [/feature:hhitemsai] */}
    {unitTab === 'files' && !isNew && <><RibbonDivider /><div ref={setFileSlot} style={{ display: 'contents' }} /></>}
    {unitTab === 'history' && !isNew && <><RibbonDivider />
      <RibbonButton icon={<Edit20Regular />} label={t('Text zum Verlauf')} disabled={!curEvent} onClick={() => curEvent && setEditEvent(curEvent)} /></>}
    <RibbonDivider />
    <RibbonButton icon={<Delete20Regular />} label={t('Exemplar löschen')} disabled={busy || !selSaved} onClick={removeUnit} />
    <RibbonButton icon={<BoxDismiss20Regular />} label={t('Gegenstand löschen')} disabled={busy || isNew} onClick={removeItem} />
    <RibbonDivider />
    <RibbonButton icon={<ChevronLeft20Regular />} label={t('Vorheriger')} disabled={prev == null} onClick={() => page(prev)} />
    <RibbonButton icon={<ChevronRight20Regular />} label={t('Nächster')} disabled={next == null} onClick={() => page(next)} />
  </ItemActions>

  const head = <div className={s.head}>
    <button type="button" className={s.back} onClick={close} title={t('Zurück zur Inventarliste (Esc)')}><ArrowLeft20Regular />{t('Inventar')}</button>
    <span className={s.title}>{isNew ? t('Neuer Gegenstand') : item.name || rec?.item.name || ''}</span>
    {subtitle && <span className={s.sub}>{subtitle}</span>}
    {busy && <Spinner size="extra-tiny" />}
  </div>

  if (!meta || (!isNew && !rec)) return <div className={s.page}>{ribbon}{head}<Spinner className={s.center} /></div>

  const itemCard = <div className={mergeClasses('dm-card', s.card, s.fit)}>
    <div className={mergeClasses('dm-card-title', nv.section, s.cardTitle)}>{t('Gegenstand')}</div>
    <Field label={t('Name')} required><Input value={item.name} autoFocus={isNew} onChange={(_, d) => set({ name: d.value })} /></Field>
    <Field label={t('Kategorie')}>
      <FilterSelect items={invCategoryItems(meta.categories, rec?.item.category)} value={item.category ?? ''}
        none={t('Ohne Kategorie')} aria-label={t('Kategorie')} onChange={v => set({ category: v || null })}
        createLabel={n => t('„{name}“ als neue Kategorie anlegen', { name: n })}
        onCreate={n => createCategory(h.id, n).then(async c => { await loadMeta(); if (c) set({ category: c }) }).catch(fail)} />
    </Field>
    <div className={s.two}>
      <Field label={t('Hersteller')}><Input value={item.manufacturer} onChange={(_, d) => set({ manufacturer: d.value })} /></Field>
      <Field label={t('Modell')}><Input value={item.model} onChange={(_, d) => set({ model: d.value })} /></Field>
    </div>
    <Properties foldable list={item.properties} onChange={properties => set({ properties })} known={known} />
    <NoteEditor fill="item" key={'item:' + version} label={t('Notiz')} text={item.note} html={item.noteHtml}
      onChange={(note, noteHtml) => set({ note, noteHtml })} />
    {/* [feature:hhitemsai] */}
    {isNew && aiPhotos.files.length + aiPhotos.paths.length > 0 && <div className={s.muted}>
      {t('Wird beim Speichern als Foto verknüpft: {list}', { list: [...aiPhotos.files.map(f => f.name), ...aiPhotos.paths.map(p => p.split('/').pop())].join(', ') })}
    </div>}
    {/* [/feature:hhitemsai] */}
  </div>

  const later = <div className={s.pend}>
    {pendCount === 0 ? <div className={s.hint}>{t('Dateien lassen sich hierher ziehen oder über „Foto/Dokument hinzufügen“ im Menüband auswählen. Sie werden beim Speichern verknüpft.')}</div>
      : <>
        <div className={s.hint}>{t('Wird beim Speichern verknüpft:')}</div>
        <div className={s.pendList}>{[...pend.files.map((f, n) => ({ key: 'f' + n, name: f.name, drop: () => setPend(p => ({ ...p, files: p.files.filter((_, i) => i !== n) })) })),
          ...pend.paths.map((x, n) => ({ key: 'p' + n, name: x.split('/').pop() ?? x, drop: () => setPend(p => ({ ...p, paths: p.paths.filter((_, i) => i !== n) })) })),
          ...pend.dms.map((x, n) => ({ key: 'd' + n, name: x.name, drop: () => setPend(p => ({ ...p, dms: p.dms.filter((_, i) => i !== n) })) }))]
          .map(x => <div key={x.key} className={s.pendRow}><Document20Regular /><span className={s.pendName}>{x.name}</span>
            <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label={t('Nicht verknüpfen')} title={t('Nicht verknüpfen')} onClick={x.drop} /></div>)}</div>
      </>}
  </div>

  const newCard = <div className={mergeClasses('dm-card', s.card, unitTab !== 'files' && s.fit)}>
    <div className={mergeClasses('dm-card-title', nv.section, s.cardTitle)}>{count > 1 ? t('Exemplare') : t('Exemplar')}</div>
    <TabList className={s.tabs} size="small" selectedValue={unitTab === 'history' ? 'unit' : unitTab} onTabSelect={(_, d) => setUnitTab(d.value as UnitTab)}>
      <Tab value="unit">{t('Angaben')}</Tab>
      <Tab value="files">{t('Fotos und Dokumente ({n})', { n: pendCount })}</Tab>
    </TabList>
    {unitTab === 'files' ? later : <div className={mergeClasses(s.form, s.fit)}>
      <Field label={t('Anzahl der Exemplare')}><CountInput value={count} onChange={setCount} /></Field>
      <UnitFields key={'new:' + version} hid={h.id} unit={first} orig={newUnit()} onChange={setFirst} meta={meta} onMeta={loadMeta} members={h.members} count={count} wide fill />
    </div>}
  </div>

  const unitsCard = rec && <div className={mergeClasses('dm-card', s.card, s.unitsFit)}>
    <div className={mergeClasses('dm-card-title', nv.section, s.cardTitle)}>{t('Exemplare ({n})', { n: rec.units.length })}</div>
    <div className={s.units} role="listbox" aria-label={t('Exemplare')} tabIndex={0}
      onKeyDown={e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const at = sorted.findIndex(u => u.id === selId), to = sorted[Math.max(0, Math.min(sorted.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]
        if (to) selectUnit(to.id)
      }}>
      {sorted.map(u => <div key={u.id} role="option" aria-selected={u.id === selId} className={mergeClasses(s.unit, u.id === selId && s.unitOn)}
        onClick={() => selectUnit(u.id)} onDoubleClick={() => selectUnit(u.id, 'unit')}
        onContextMenu={e => { selectUnit(u.id); unitMenu.open(e, null) }}>
        {unitPicture(u)}
        <div className={s.unitText}>
          <span className={mergeClasses(s.unitName, gone(u) && s.old)}><StatusDot status={u.status} />
            {u.private && <LockClosed16Regular aria-label={t('inventory|Privat')} />} {unitLabel(rec.units, u.id)}{drafts[u.id] && !same(drafts[u.id], u) ? ' *' : ''}</span>
          <span className={s.unitLine}>{unitLine(shown(u))}</span>
        </div>
        <span className={gone(u) ? s.old : undefined}>{u.price != null ? fmtMoney(u.price) : ''}</span>
      </div>)}
    </div>
  </div>

  const unitCard = rec && sel && selSaved && <div className={mergeClasses('dm-card', s.card, unitTab === 'unit' && s.fit)}>
    <div className={mergeClasses('dm-card-title', nv.section, s.cardTitle)}>{unitLabel(rec.units, sel.id)}</div>
    <TabList className={s.tabs} size="small" selectedValue={unitTab} onTabSelect={(_, d) => setUnitTab(d.value as UnitTab)}>
      <Tab value="unit">{t('Angaben')}</Tab>
      <Tab value="files">{t('Fotos und Dokumente ({n})', { n: linksOf(sel.id).length })}</Tab>
      <Tab value="history">{t('Verlauf ({n})', { n: histCount(sel.id) })}</Tab>
    </TabList>
    {unitTab === 'unit' ? <UnitFields key={sel.id + ':' + version} hid={h.id} unit={sel} orig={selSaved} meta={meta} onMeta={loadMeta} members={h.members} count={1} wide fill
      onChange={u => setDrafts(d => ({ ...d, [sel.id]: u }))} />
      : unitTab === 'files' ? <div className={s.files}>
        <Files h={h} rec={rec} unit={sel.id} kind={kind} onKind={setKind} busy={add.busy} onDrop={add.upload} actions={fileSlot}
          onChanged={async () => { await load(id, true); onChanged() }} onLeave={leave}
          onSuggest={aiOn ? suggest : undefined} // [feature:hhitemsai]
        />
      </div>
        : <HistoryList rec={rec} unit={sel.id} sel={histSel} onSel={setHistSel} onEdit={setEditEvent} />}
  </div>

  return <div className={s.page}>
    {ribbon}
    {head}
    {/* Dateien lassen sich überall in der Akte ablegen, nicht nur im Reiter „Fotos und Dokumente“ */}
    <div className={mergeClasses(s.body, dropping && s.dropping)}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false) }}
      onDrop={e => {
        setDropping(false)
        if (e.isDefaultPrevented()) return // schon vom Bereich „Fotos und Dokumente“ übernommen
        const list = [...e.dataTransfer.files]
        if (!list.length) return
        e.preventDefault()
        if (busy || add.busy) return
        setUnitTab('files'); add.upload(list)
      }}>
      <div className={s.left}>{itemCard}{!isNew && unitsCard}</div>
      <div className={s.right}>{isNew ? newCard : unitCard}</div>
    </div>
    <ContextMenu at={unitMenu.ctx?.at} onClose={unitMenu.close}>
      {selSaved && <>
        <MenuItem icon={<Edit20Regular />} onClick={() => setUnitTab('unit')}>{t('Angaben')}</MenuItem>
        <MenuItem icon={<Image20Regular />} onClick={() => setUnitTab('files')}>{t('Fotos und Dokumente')}</MenuItem>
        {gone(selSaved) ? <MenuItem icon={<ArrowCounterclockwise20Regular />} onClick={() => addUnit(selSaved)}>{t('Wieder erwerben')}</MenuItem>
          : <MenuItem icon={<SignOut20Regular />} onClick={retire}>{t('Ausscheiden')}</MenuItem>}
        <MenuItem icon={<Delete20Regular />} onClick={removeUnit}>{t('Exemplar löschen')}</MenuItem>
      </>}
    </ContextMenu>
    {add.element}
    {adding && <UnitDialog h={h} title={adding.title} initial={adding.unit} withCount meta={meta} onMeta={loadMeta} onClose={() => setAdding(null)}
      onSave={async (u, n) => {
        await api.post(`${url}/items/${id}/units`, { unit: u, count: n })
        setAdding(null)
        const before = new Set(rec?.units.map(x => x.id))
        const r = await load(id, true)
        const made = r.units.filter(x => !before.has(x.id)).sort((a, b) => a.id - b.id)[0]
        if (made) selectUnit(made.id, 'unit')
        onChanged()
      }} />}
    {retiring != null && rec && <RetireDialog title={t('Ausscheiden: {name}', { name: rec.item.name })} units={rec.units} unit={retiring}
      onClose={() => setRetiring(null)}
      onSave={async u => { await api.put(`${url}/units/${u.id}`, u); setRetiring(null); await load(id); onChanged() }} />}
    {editEvent && <EventTextDialog hid={h.id} event={editEvent} onClose={() => setEditEvent(null)} onSaved={async () => { await load(id, true) }} />}
    {/* [feature:hhitemsai] */}
    {ai.element}
    <input ref={aiInput} type="file" multiple accept="image/*,.heic,.heif" hidden
      onChange={e => { const list = [...e.target.files ?? []]; e.target.value = ''; if (list.length) aiFiles(list) }} />
    {aiPicking && <AblagePicker title={t('Foto aus Meine Dateien wählen')} rememberKey="household.inventory" accept={i => isPhotoName(i.name)}
      onClose={() => setAiPicking(false)} onPick={items => { setAiPicking(false); if (items.length) setTimeout(() => aiPaths(items.map(i => i.path)), 300) }} />}
    {/* [/feature:hhitemsai] */}
  </div>
}
