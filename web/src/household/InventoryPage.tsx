// Inventar (Kennung hhitems, docs/inventar-konzept.md): Liste oder Kacheln der Gegenstände eines Haushalts. Eine Zeile je Gegenstand;
// Ort, Eigentümer und Status gehören zu den Exemplaren. Archiv: Gegenstände ohne vorhandenes Exemplar.
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, MenuDivider, MenuItem, Select, Spinner, makeStyles,
  mergeClasses, tokens,
} from '@fluentui/react-components'
import {
  Add20Regular, ArrowCounterclockwise20Regular, Box20Regular, Delete20Regular, Edit20Regular, LocationRipple20Regular, LockClosed16Regular, SignOut20Regular, TableEdit20Regular, TagMultiple20Regular, TextBulletListTree20Regular,
} from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, apiUrl, q } from '../api'
import { useApp } from '../App'
import { t, locale } from '../i18n'
import { AdminCol, AdminTable, selectCol } from '../admin/AdminTable'
import { ContextMenu, askConfirm, useContextMenu, useMultiSelect } from '../shell/context'
import { FilterSelect } from '../shell/FilterSelect'
import { useIsMobile } from '../shell/mobile'
import { MoneyCell, OwnerCell, TextCell } from './InventoryCells'
import { pressable } from '../shell/nav'
import { RibbonButton, RibbonDivider } from '../shell/Ribbon'
import { PageActions } from './HouseholdDialogs'
import type { InvTreePick } from './InventoryTrees'
import { ListHead } from '../shell/ListHead'
import { FindItemDialog, PlacesDialog, RetireDialog, StatusDots, UnitDialog, useInventoryMeta } from './InventoryDialogs'
import { InventoryRecord } from './InventoryRecord'
import { HOME, Household, Member, Party, fmtDay, fmtMoney, partyName, today } from './model'
import { openAsTable, tableSourcesOn } from '../office/sources/open' // [feature:dmtable]
import { Table20Regular } from '@fluentui/react-icons' // [feature:dmtable]
import {
  InvItem, InvList, InvRecord, Row, STATUSES, Status, Unit, againUnit, invCategoryItems, invCategoryName, invTreeList, invUrl, itemExtra, lastGone, newUnit, placeItems, placePath, statusLabel, thumbUrl,
} from './inventory'

const useStyles = makeStyles({
  page: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px', minHeight: 0, overflow: 'auto', flex: 1 },
  filters: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end' },
  former: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  pick: { minWidth: '170px' },
  status: {
    display: 'flex', flexWrap: 'wrap', gap: '4px 18px', padding: '5px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, minHeight: '28px', boxSizing: 'border-box', alignItems: 'center',
  },
  // Auswahlfeld in der Zelle: samt Aufklapp-Pfeil genau so breit wie die Spalte [feature:hhitems]
  fit: { '& > div': { width: '100%', minWidth: 0 }, '& input': { width: '100%', minWidth: 0 } },
  num: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 200px), 1fr))', gap: '10px' },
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
  text: { padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, '& > *': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
  name: { fontWeight: tokens.fontWeightSemibold },
})

const unique = (list: string[]) => [...new Set(list.filter(Boolean))].join(', ')

/** tree: gewählter Ordner eines Inventar-Baums (null = ganzes Inventar); onChanged: nach jeder Änderung, etwa damit die Bäume neu zählen. */
export function InventoryPage({ h, view, onCategories, tree, onChanged, sync = 0, openItem, onOpened, onRecord, guard }: {
  h: Household; view: 'list' | 'tiles'; onCategories: () => void; tree?: InvTreePick | null; onChanged?: () => void
  /** Zählt Änderungen an Orten und Kategorien außerhalb der Seite */
  sync?: number
  /** Sprung aus dem DMS: Akte dieses Gegenstands öffnen */
  openItem?: number | null; onOpened?: () => void
  /** Die Akte ist offen (sie füllt den Arbeitsbereich, das Menüband zeigt den Reiter „Gegenstand“) */
  onRecord?: (open: boolean) => void
  /** Rückfrage vor dem Verlassen der Akte mit offenen Änderungen (gesetzt, solange die Akte offen ist) */
  guard?: React.MutableRefObject<(() => Promise<boolean>) | null>
}) {
  const s = useStyles()
  const { fail, notify, me } = useApp()
  const mobile = useIsMobile()
  const { meta, load: loadMeta } = useInventoryMeta(h.id)
  const [loaded, setData] = useState<InvList | null>(null)
  const [text, setText] = useState('')
  const [place, setPlace] = useState('')
  const [category, setCategory] = useState('')
  const [owner, setOwner] = useState('')
  const [status, setStatus] = useState('')
  // Im Baum-Ordner nur dessen Gegenstände; Bäume mit der Ebene Status zeigen auch Ausgeschiedene
  // Mit Statusfilter „Alle“, „Ausgeschieden“ oder „Archiv“ auch Gegenstände, deren Exemplare alle ausgeschieden sind
  const data = useMemo(() => loaded && tree && meta
    ? invTreeList(loaded, tree.levels, tree.path, { places: meta.places, categories: meta.categories, members: h.members }, ['all', 'gone', 'archive'].includes(status))
    : loaded, [loaded, tree, meta, h.members, status])
  const withGone = !!tree?.levels.includes('status')
  const byTree = (level: string) => !!tree?.levels.includes(level)
  const [shownOrder, setShownOrder] = useState<number[]>([])
  // Reihenfolge für die Bereichsauswahl: in der Liste die sortierte der Tabelle
  const ms = useMultiSelect<number>(view === 'tiles' ? data?.items.map(r => r.item.id) ?? [] : shownOrder)
  const sel = ms.selected.length === 1 ? ms.selected[0] : null
  const setSel = (id: number | null) => ms.setSelected(id == null ? [] : [id])
  const cm = useContextMenu<null>()
  const [categorizing, setCategorizing] = useState(false)
  const [retiring, setRetiring] = useState<{ rec: InvRecord; unit?: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const edit = editing && view === 'list' && !mobile
  // Speichern nacheinander, damit eine zweite Änderung auf der ersten aufbaut
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)
  const [finding, setFinding] = useState(false)
  const [record, setRecord] = useState<{ item: number; name?: string } | null>(null)
  const [adding, setAdding] = useState<{ title: string; item: number; unit: Unit } | null>(null)
  const [managing, setManaging] = useState<'places' | null>(null)
  // Treffer, die nur bei ausgeschiedenen Exemplaren liegen (Filter „Vorhandene“ blendet sie aus)
  const [former, setFormer] = useState(0)
  const seq = useRef(0)
  const first = useRef(true)
  const url = invUrl(h.id)

  const load = () => {
    const n = ++seq.current
    const get = (state: string) => api.get<InvList>(url + '?' + q({ q: text.trim() || undefined, place: place || undefined, category: category || undefined,
      owner: owner || undefined, status: state || undefined }))
    return Promise.all([get(status || (withGone ? 'all' : '')), text.trim() && !status && !withGone ? get('all') : null])
      .then(([r, all]) => {
        if (n !== seq.current) return
        setData(r); ms.setSelected(x => x.filter(id => r.items.some(i => i.item.id === id)))
        setFormer(all ? all.items.filter(a => !r.items.some(i => i.item.id === a.item.id)).length : 0)
      }).catch(fail)
  }
  useEffect(() => {
    const timer = setTimeout(load, first.current ? 0 : 250)
    first.current = false
    return () => clearTimeout(timer)
  }, [text, place, category, owner, status, withGone]) // eslint-disable-line react-hooks/exhaustive-deps
  const reload = () => { load(); loadMeta(); onChanged?.() }
  const synced = useRef(sync)
  useEffect(() => {
    if (synced.current === sync) return
    synced.current = sync
    load()
    // Gelöschte Orte und Kategorien auch aus den Filtern nehmen
    loadMeta().then(m => {
      if (!m) return
      setPlace(p => !p || p === '0' || m.places.some(x => String(x.id) === p) ? p : '')
      setCategory(c => !c || m.categories.some(x => x.id === c) ? c : '')
    })
  }, [sync]) // eslint-disable-line react-hooks/exhaustive-deps
  // Wechsel in einen Baum: Filter der Ebenen, die der Baum festlegt, leeren (sonst widersprächen sie dem Ordner)
  useEffect(() => {
    if (byTree('place')) setPlace('')
    if (byTree('category')) setCategory('')
    if (byTree('owner')) setOwner('')
    if (byTree('status')) setStatus('')
  }, [tree?.levels.join()]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = data?.items.find(r => r.item.id === sel) ?? null
  const picked = data?.items.filter(r => ms.selected.includes(r.item.id)) ?? []
  const gone = !!meta?.units.some(u => u.item === sel && u.status === 'gone')
  const present = !!meta?.units.some(u => u.item === sel && u.status !== 'gone')
  const places = meta?.places ?? []
  const cats = meta?.categories ?? []
  // Filter Ort und Kategorie: nur, was bei Gegenständen vorkommt (wie in den Inventar-Bäumen), samt übergeordneten Orten und der gewählten Angabe
  const [usedCats, setUsedCats] = useState<Set<string> | null>(null)
  useEffect(() => {
    let live = true
    api.get<InvList>(url + '?status=all').then(r => { if (live) setUsedCats(new Set(r.items.map(i => i.item.category).filter((c): c is string => !!c))) }).catch(() => { /* alle zeigen */ })
    return () => { live = false }
  }, [meta]) // eslint-disable-line react-hooks/exhaustive-deps
  const usedPlaces = useMemo(() => {
    const set = new Set<number>()
    const start = [...(meta?.units ?? []).map(u => u.place), place && place !== '0' ? Number(place) : null]
    for (const first of start) for (let id = first, n = 0; id != null && !set.has(id) && n < 20; n++) { set.add(id); id = places.find(x => x.id === id)?.parent ?? null }
    return set
  }, [meta, place]) // eslint-disable-line react-hooks/exhaustive-deps
  const filterPlaces = placeItems(places.filter(x => usedPlaces.has(x.id)))
  const filterCats = invCategoryItems(cats, category).filter(c => !usedCats || usedCats.has(c.id) || c.id === category)
  const here = (r: Row) => r.units.filter(u => u.status !== 'gone')
  // Im Archiv zählen die früheren Exemplare
  const counted = (r: Row) => r.archived ? r.units : here(r)
  const sum = (r: Row, f: (u: Unit) => number | null) => { const v = counted(r).map(f).filter(x => x != null) as number[]; return v.length ? v.reduce((a, b) => a + b, 0) : null }
  // Das Exemplar, dessen Werte in der Zeile stehen; null, wenn die Zeile mehrere zusammenfasst
  const target = (r: Row): Unit | null => { const p = here(r); return p.length === 1 ? p[0] : p.length === 0 && r.units.length === 1 ? r.units[0] : null }
  const unitCell = (r: Row, input: (u: Unit) => React.ReactNode, text: React.ReactNode) => {
    if (!edit) return text
    const u = target(r)
    return u ? input(u) : <div title={t('Mehrere Exemplare: Die Werte lassen sich in der Inventarakte ändern.')}>{text}</div>
  }
  const money = (v: number | null) => v == null ? '' : <div className={s.num}>{fmtMoney(v)}</div>
  const placeNames = (r: Row) => unique(r.units.map(u => placePath(places, u.place)))
  const owners = (r: Row) => unique(r.units.map(u => partyName(u.owner, h.members)))
  // Immer die Status der Exemplare; „Archiv“ steht nur für den ganzen Gegenstand (Filter, Suche vor dem Neuanlegen)
  const statusText = (r: Row) => unique(r.units.map(u => statusLabel(u.status)))
  const bought = (r: Row) => r.units.map(u => u.bought ?? '').sort().pop() ?? ''
  const open = async (item: number) => {
    if (record && guard?.current && !await guard.current()) return
    setSel(item); setRecord({ item })
  }
  const recordOpen = !!record
  useEffect(() => { onRecord?.(recordOpen) }, [recordOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onRecord?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  const edit1 = () => { if (picked.length > 1) setCategorizing(true); else if (current) open(current.item.id) }
  useEffect(() => { if (openItem) { open(openItem); onOpened?.() } }, [openItem]) // eslint-disable-line react-hooks/exhaustive-deps

  const again = async () => {
    if (!current) return
    try {
      const r = await api.get<InvRecord>(`${url}/items/${current.item.id}`)
      const former = lastGone(r.units)
      if (former) setAdding({ title: t('Wieder erwerben: {name}', { name: r.item.name }), item: r.item.id, unit: againUnit(former) })
    } catch (e) { fail(e) }
  }
  const retire = (item = current?.item.id, unit?: number) => {
    if (item) api.get<InvRecord>(`${url}/items/${item}`).then(rec => setRetiring({ rec, unit })).catch(fail)
  }
  const store = (patch: (r: Row) => Row, send: () => Promise<unknown>) => {
    setData(d => d && { ...d, items: d.items.map(patch) })
    waiting.current++
    queue.current = queue.current.then(send).catch(fail).finally(() => { if (--waiting.current === 0) reload() })
  }
  const saveItem = (item: InvItem) => store(r => r.item.id === item.id ? { ...r, item } : r, () => api.put(`${url}/items/${item.id}`, item))
  const saveUnit = (unit: Unit) => store(r => r.item.id === unit.item ? { ...r, units: r.units.map(u => u.id === unit.id ? unit : u) } : r,
    () => api.put(`${url}/units/${unit.id}`, unit))
  const setOwnerOf = async (u: Unit, owner: Unit['owner']) => {
    const keeps = owner.type === 'member' && owner.user === me.id
    if (u.private && !keeps && !await askConfirm(t('Eigentümer ändern'),
      t('Mit diesem Eigentümer ist das Exemplar nicht mehr privat. Alle Mitglieder des Haushalts können es dann sehen.'), t('Ändern'))) return
    saveUnit({ ...u, owner, private: u.private && keeps })
  }
  const setStatusOf = async (u: Unit, next: Status) => {
    if (next === u.status) return
    if (next === 'gone') { retire(u.item, u.id); return }
    if (u.status === 'gone' && !await askConfirm(t('Status ändern'), t('Grund, Datum des Ausscheidens und Erlös werden entfernt.'), t('Ändern'))) return
    saveUnit({ ...u, status: next, statusDate: next === 'use' ? null : today(), reason: null, proceeds: null })
  }
  const remove = async () => {
    if (picked.length > 1) {
      if (!await askConfirm(t('Gegenstände löschen'), t('{n} Gegenstände aus dem Inventar löschen?', { n: picked.length })
        + ' ' + t('Das lässt sich nicht rückgängig machen. Verknüpfte Dateien bleiben erhalten.'), t('Löschen'))) return
      try { for (const r of picked) await api.del(`${url}/items/${r.item.id}`); setSel(null) } catch (e) { fail(e) }
      reload(); return
    }
    if (!current) return
    const n = meta?.units.filter(u => u.item === current.item.id).length ?? current.units.length
    if (!await askConfirm(t('Gegenstand löschen'), (n === 1 ? t('„{name}“ aus dem Inventar löschen?', { name: current.item.name })
      : t('„{name}“ mit {n} Exemplaren aus dem Inventar löschen?', { name: current.item.name, n }))
      + ' ' + t('Das lässt sich nicht rückgängig machen. Verknüpfte Dateien bleiben erhalten.'), t('Löschen'))) return
    api.del(`${url}/items/${current.item.id}`).then(() => { setSel(null); reload() }).catch(fail)
  }

  const catItems = invCategoryItems(cats)
  // Eigenschaften der Gegenstände als wählbare Spalten
  const propNames = [...new Set([...(meta?.properties.map(p => p.name) ?? []), ...(data?.items.flatMap(r => r.item.properties.map(p => p.name)) ?? [])])]
    .sort((a, b) => a.localeCompare(b, locale))
  const propOf = (r: Row, name: string) => r.item.properties.filter(p => p.name === name).map(p => p.value).join(', ')
  const withProp = (i: InvItem, name: string, value: string) => {
    const at = i.properties.findIndex(p => p.name === name)
    const rest = i.properties.filter(p => p.name !== name)
    if (value) rest.splice(at < 0 ? rest.length : at, 0, { name, value })
    return rest
  }
  const cols: AdminCol<Row>[] = [
    selectCol<Row, number>({ rows: data?.items ?? [], id: r => r.item.id, selected: ms.selected, onChange: ms.setSelected }),
    { key: 'name', label: () => t('Name'), width: 200, min: edit ? 220 : 0, sort: r => r.item.name, render: r => edit
      ? <TextCell label={t('Name')} required value={r.item.name} onCommit={name => saveItem({ ...r.item, name })} />
      : <>
        <StatusDots statuses={r.units.map(u => u.status)} />
        {r.units.some(u => u.private) && <LockClosed16Regular aria-label={t('inventory|Privat')} title={t('Privat: nur für dich sichtbar')} />}{' '}
        {r.item.name} <span className={s.muted}>{itemExtra(r.item)}</span></> },
    { key: 'category', label: () => t('Kategorie'), width: 140, min: edit ? 150 : 0, sort: r => invCategoryName(cats, r.item.category), render: r => edit
      ? <div className={s.fit}><FilterSelect size="small" items={invCategoryItems(cats, r.item.category)} value={r.item.category ?? ''} none={t('Ohne Kategorie')} aria-label={t('Kategorie')}
          onChange={v => saveItem({ ...r.item, category: v || null })} /></div>
      : r.item.category ? invCategoryName(cats, r.item.category) : '' },
    { key: 'count', label: () => t('Anzahl'), width: 75, sort: r => here(r).length, render: r => <div className={s.num}>{here(r).length}</div> },
    { key: 'place', label: () => t('Ort'), width: 150, min: edit ? 150 : 0, sort: placeNames, render: r => unitCell(r, u =>
      <div className={s.fit}><FilterSelect size="small" items={placeItems(places)} value={u.place ? String(u.place) : ''} none={t('Ohne Ort')} aria-label={t('Ort')}
        onChange={v => saveUnit({ ...u, place: v ? Number(v) : null })} /></div>, placeNames(r)) },
    { key: 'owner', label: () => t('Eigentümer'), width: 150, min: edit ? 170 : 0, sort: owners, render: r => unitCell(r, u =>
      <OwnerCell label={t('Eigentümer')} value={u.owner} members={h.members} onCommit={owner => setOwnerOf(u, owner)} />, owners(r)) },
    { key: 'bought', label: () => t('Kaufdatum'), width: 95, min: edit ? 160 : 0, sort: bought, render: r => unitCell(r, u =>
      <TextCell label={t('Kaufdatum')} type="date" value={u.bought ?? ''} onCommit={v => saveUnit({ ...u, bought: v || null })} />, fmtDay(bought(r) || null)) },
    { key: 'price', label: () => t('Kaufpreis'), width: 110, min: edit ? 130 : 0, sort: r => sum(r, u => u.price) ?? -1, render: r => unitCell(r, u =>
      <MoneyCell label={t('Kaufpreis')} value={u.price} onCommit={price => saveUnit({ ...u, price })} />, money(sum(r, u => u.price))) },
    { key: 'value', label: () => t('Wiederbeschaffungswert'), width: 180, sort: r => sum(r, u => u.value) ?? -1, render: r => unitCell(r, u =>
      <MoneyCell label={t('Wiederbeschaffungswert')} value={u.value} onCommit={value => saveUnit({ ...u, value })} />, money(sum(r, u => u.value))) },
    ...propNames.map((name): AdminCol<Row> => ({
      key: 'x:prop:' + name, label: () => name, width: 130, optional: true, sort: r => propOf(r, name),
      render: r => edit ? <TextCell label={name} value={propOf(r, name)} onCommit={v => saveItem({ ...r.item, properties: withProp(r.item, name, v) })} /> : propOf(r, name),
    })),
    { key: 'status', label: () => t('Status'), width: 0, sort: statusText, render: r => unitCell(r, u =>
      <Select size="small" style={{ width: '100%', minWidth: 0 }} value={u.status} aria-label={t('Status')} onChange={(_, d) => setStatusOf(u, d.value as Status)}>
        {STATUSES.map(x => <option key={x} value={x}>{statusLabel(x)}</option>)}
      </Select>, statusText(r)) },
  ]
  const filtered = !!(text.trim() || place || category || owner || status || tree)

  // Klick auf ein Kästchen oder Eingabefeld bleibt deren Sache; im Eingabefeld gilt das Menü des Browsers
  const onControl = (e: React.MouseEvent) => !!(e.target as HTMLElement).closest('.fui-Checkbox, input, select, [role="listbox"], .fui-Combobox')
  const rowClick = (r: Row, e: React.MouseEvent) => { if (!onControl(e)) ms.click(e, r.item.id) }
  const rowMenu = (e: React.MouseEvent, r: Row) => { if ((e.target as HTMLElement).closest('input, select')) return; ms.pick(r.item.id); cm.open(e, null) }

  const tile = (r: Row) => <div key={r.item.id} className={mergeClasses(s.tile, ms.selected.includes(r.item.id) && s.sel)} aria-selected={ms.selected.includes(r.item.id)}
    onClick={e => mobile ? open(r.item.id) : ms.click(e, r.item.id)} onMouseDown={e => { if (e.shiftKey || e.ctrlKey || e.metaKey) e.preventDefault() }} onContextMenu={e => rowMenu(e, r)} onDoubleClick={() => { if (!mobile) open(r.item.id) }} {...pressable(() => open(r.item.id))}>
    <div className={s.picture}>
      <Box20Regular style={{ width: 40, height: 40, fontSize: 40 }} />
      {r.photo && <img className={s.img} loading="lazy" alt="" src={apiUrl(thumbUrl(h.id, r.item.id, r.photo))}
        onError={e => { e.currentTarget.style.display = 'none' }} />}
    </div>
    <div className={s.text}>
      <span className={s.name}><StatusDots statuses={r.units.map(u => u.status)} />{r.units.some(u => u.private) && <LockClosed16Regular aria-label={t('inventory|Privat')} />} {r.item.name}</span>
      <span className={s.muted}>{itemExtra(r.item) || ' '}</span>
      <span className={s.muted}>{[r.archived ? t('Archiv') : t('Exemplare: {n}', { n: here(r).length }), placeNames(r)].filter(Boolean).join(' · ')}</span>
    </div>
  </div>

  // Inventarakte: füllt den Arbeitsbereich; „Vorheriger“ und „Nächster“ folgen der Liste, wie sie gefiltert und sortiert ist
  if (record) return <InventoryRecord key={record.item + ':' + (record.name ?? '')} h={h} item={record.item} name={record.name} guard={guard} sync={sync}
    order={view === 'tiles' ? data?.items.map(r => r.item.id) ?? [] : shownOrder}
    onGo={id => { setSel(id); setRecord({ item: id }) }} onClose={() => setRecord(null)} onChanged={reload} />

  return <>
    <PageActions>
      <RibbonButton icon={<Add20Regular />} label={t('Neuer Gegenstand')} primary onClick={() => setFinding(true)} />
      <RibbonButton icon={<Edit20Regular />} label={t('Bearbeiten')} disabled={!picked.length} onClick={edit1} />
      <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!picked.length} onClick={remove} />
      <RibbonButton icon={<SignOut20Regular />} label={t('Ausscheiden')} disabled={!current || !present} onClick={() => retire()} />
      <RibbonButton icon={<ArrowCounterclockwise20Regular />} label={t('Wieder erwerben')} disabled={!current || !gone} onClick={again} />
      {view === 'list' && !mobile && <RibbonButton icon={<TableEdit20Regular />} label={t('In der Tabelle bearbeiten')} pressed={editing} onClick={() => setEditing(x => !x)} />}
      {/* [feature:dmtable] */}
      {tableSourcesOn() && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!data?.items.length} title={t('Gegenstände der Liste mit Ort, Garantie, Kaufpreis und Wert in eine neue Tabelle übernehmen')}
        onClick={() => data && openAsTable({ name: t('Inventar'), build: async () => (await import('../office/sources/areas')).inventoryTable(picked.length > 1 ? data.items.filter(r => picked.includes(r)) : data.items, { h, places: meta?.places ?? [], categories: meta?.categories ?? [] }) })} />}
      {/* [/feature:dmtable] */}
      <RibbonDivider />
      <RibbonButton icon={<LocationRipple20Regular />} label={t('Orte')} onClick={() => setManaging('places')} />
      <RibbonButton icon={<TagMultiple20Regular />} label={t('Kategorien')} title={t('Kategorien werden im Haushalt unter „Kategorien“ verwaltet.')} onClick={onCategories} />
    </PageActions>
    <div className={s.page}>
      <ListHead title={tree ? tree.title : t('Inventar')} icon={tree ? <TextBulletListTree20Regular /> : undefined} count={data?.items.length}
        search={{ value: text, onChange: setText, placeholder: t('Name, Modell, Seriennummer …') }} />
      {/* Im Baum-Ordner legt der Baum seine Ebenen fest: deren Filter entfallen, die übrigen bleiben */}
      {!(byTree('place') && byTree('category') && byTree('owner') && byTree('status')) && <div className={`${s.filters} dm-card dm-card-box dm-filterbar`}>
        {!byTree('place') && <Field label={t('Ort')} size="small" className={s.pick}>
          <FilterSelect size="small" items={[{ id: '0', label: t('Ohne Ort') }, ...filterPlaces]} value={place} none={t('Alle Orte')} aria-label={t('Ort')} onChange={setPlace} />
        </Field>}
        {!byTree('category') && <Field label={t('Kategorie')} size="small" className={s.pick}>
          <FilterSelect size="small" items={filterCats}
            value={category} none={t('Alle Kategorien')} aria-label={t('Kategorie')} onChange={setCategory} />
        </Field>}
        {!byTree('owner') && <Field label={t('Eigentümer')} size="small">
          <Select size="small" value={owner} onChange={(_, d) => setOwner(d.value)}>
            <option value="">{t('Alle')}</option>
            <option value="household">{partyName(HOME, h.members)}</option>
            {h.members.map(m => <option key={m.id} value={'m:' + m.id}>{m.name}</option>)}
            <option value="external">{t('Außerhalb des Haushalts')}</option>
          </Select>
        </Field>}
        {!byTree('status') && <Field label={t('Status')} size="small">
          <Select size="small" value={status} onChange={(_, d) => setStatus(d.value)}>
            <option value="">{withGone ? t('Alle') : t('Vorhandene')}</option>
            {STATUSES.map(x => <option key={x} value={x}>{statusLabel(x)}</option>)}
            <option value="archive">{t('Archiv')}</option>
            {!withGone && <option value="all">{t('Alle')}</option>}
          </Select>
        </Field>}
      </div>}
      {data == null ? <Spinner />
        : data.items.length === 0 && view === 'tiles' ? <div className={s.muted}>{filtered ? t('Keine passenden Gegenstände.')
          : t('Keine Gegenstände. Neue lassen sich im Menüband anlegen oder aus den Positionen einer Buchung übernehmen.')}</div>
        : view === 'tiles' ? <div className={s.tiles}>{data.items.map(tile)}</div>
        : !meta ? <Spinner />
        : <AdminTable id="household.inventory" empty={data.items.length === 0 && (filtered ? t('Keine passenden Gegenstände.')
              : t('Keine Gegenstände. Neue lassen sich im Menüband anlegen oder aus den Positionen einer Buchung übernehmen.'))} cols={cols} rows={data.items} rowKey={r => r.item.id} initialSort={{ col: 'name', desc: false }}
            onRowOpen={r => open(r.item.id)} // [feature:rowdblopen]
            onRowClick={rowClick} onRowContextMenu={rowMenu} active={ms.selected}
            onOrder={keys => setShownOrder(keys as number[])} />}
      {data && former > 0 && !tree && <div className={s.former}>
        <span className={s.muted}>{t('Weitere Gegenstände mit Treffern bei ausgeschiedenen Exemplaren: {n}', { n: former })}</span>
        <Button size="small" onClick={() => setStatus('all')}>{t('Alle anzeigen')}</Button>
      </div>}
    </div>
    {data && <div className={s.status}>
      <span>{t('Gegenstände: {n}', { n: data.items.length })}</span>
      <span>{t('Vorhandene Exemplare: {n}', { n: data.totals.count })}</span>
      <span>{t('Kaufpreis')}: {fmtMoney(data.totals.price)}</span>
      <span>{t('Wiederbeschaffungswert')}: {fmtMoney(data.totals.value)}</span>
    </div>}
    {finding && <FindItemDialog h={h} title={t('Neuer Gegenstand')} onClose={() => setFinding(false)}
      onNew={name => { setFinding(false); setRecord({ item: 0, name }) }}
      onUnit={r => { setFinding(false); setAdding({ title: t('Weiteres Exemplar: {name}', { name: r.item.name }), item: r.item.id, unit: { ...newUnit(), item: r.item.id } }) }}
      onAgain={(r, former) => { setFinding(false); setAdding({ title: t('Wieder erwerben: {name}', { name: r.item.name }), item: r.item.id, unit: againUnit(former) }) }} />}
    {adding && meta && <UnitDialog h={h} title={adding.title} initial={adding.unit} withCount meta={meta} onMeta={loadMeta} onClose={() => setAdding(null)}
      onSave={async (unit, count) => {
        await api.post(`${url}/items/${adding.item}/units`, { unit, count })
        setAdding(null); setSel(adding.item); reload()
        notify(t('Im Inventar gespeichert.'), undefined, 'success')
      }} />}
    {retiring && <RetireDialog title={t('Ausscheiden: {name}', { name: retiring.rec.item.name })} units={retiring.rec.units} unit={retiring.unit} onClose={() => setRetiring(null)}
      onSave={async u => {
        await api.put(`${url}/units/${u.id}`, u)
        setRetiring(null); reload()
        notify(t('Im Inventar gespeichert.'), undefined, 'success')
      }} />}
    <ContextMenu at={cm.ctx?.at} onClose={cm.close}>
      <MenuItem icon={<Edit20Regular />} disabled={!picked.length} onClick={edit1}>{t('Bearbeiten')}</MenuItem>
      <MenuItem icon={<SignOut20Regular />} disabled={!current || !present} onClick={() => retire()}>{t('Ausscheiden')}</MenuItem>
      <MenuItem icon={<ArrowCounterclockwise20Regular />} disabled={!current || !gone} onClick={again}>{t('Wieder erwerben')}</MenuItem>
      <MenuDivider />
      <MenuItem icon={<Delete20Regular />} disabled={!picked.length} onClick={remove}>{t('Löschen')}</MenuItem>
    </ContextMenu>
    {categorizing && <BulkEditDialog rows={picked} cats={catItems} places={placeItems(places)} members={h.members} here={here}
      onClose={() => setCategorizing(false)} onSave={async ch => {
        const units = ch.place === undefined && ch.owner === undefined ? [] : picked.flatMap(here)
        const owner = ch.owner
        const losing = owner ? units.filter(u => u.private && !(owner.type === 'member' && owner.user === me.id)) : []
        if (losing.length && !await askConfirm(t('Eigentümer ändern'),
          losing.length === 1 ? t('Mit diesem Eigentümer ist ein Exemplar nicht mehr privat. Alle Mitglieder des Haushalts können es dann sehen.')
            : t('Mit diesem Eigentümer sind {n} Exemplare nicht mehr privat. Alle Mitglieder des Haushalts können sie dann sehen.', { n: losing.length }), t('Ändern'))) return
        try {
          if (ch.category !== undefined) await api.post(`${url}/items/category`, { items: picked.map(r => r.item.id), category: ch.category || null })
          for (const u of units) {
            const next = { ...u }
            if (ch.place !== undefined) next.place = ch.place
            if (owner) { next.owner = owner; next.private = u.private && !losing.includes(u) }
            await api.put(`${url}/units/${u.id}`, next)
          }
          setCategorizing(false); reload()
          notify(t('Im Inventar gespeichert.'), undefined, 'success')
        } catch (e) { fail(e) }
      }} />}
    {managing === 'places' && <PlacesDialog h={h} onClose={() => { setManaging(null); reload() }} />}
  </>
}

const KEEP = 'keep'
/** Mehrere markierte Gegenstände gemeinsam ändern. Ort und Eigentümer gelten für alle vorhandenen Exemplare. */
function BulkEditDialog({ rows, cats, places, members, here, onClose, onSave }: {
  rows: Row[]; cats: { id: string; label: string }[]; places: { id: string; label: string }[]; members: Member[]; here: (r: Row) => Unit[]
  onClose: () => void; onSave: (ch: { category?: string; place?: number | null; owner?: Party }) => Promise<void>
}) {
  const [category, setCategory] = useState(KEEP)
  const [place, setPlace] = useState(KEEP)
  const [owner, setOwner] = useState(KEEP)
  const [busy, setBusy] = useState(false)
  const keep = { id: KEEP, label: t('Unverändert') }
  const units = rows.reduce((n, r) => n + here(r).length, 0)
  const save = async () => {
    setBusy(true)
    await onSave({
      category: category === KEEP ? undefined : category,
      place: place === KEEP ? undefined : place ? Number(place) : null,
      owner: owner === KEEP ? undefined : owner.startsWith('m:') ? { type: 'member', user: owner.slice(2) } : HOME,
    })
    setBusy(false)
  }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface>
      <DialogBody>
        <DialogTitle>{t('Gegenstände bearbeiten: {n}', { n: rows.length })}</DialogTitle>
        <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Field label={t('Kategorie')}>
            <FilterSelect items={[keep, ...cats]} value={category} none={t('Ohne Kategorie')} aria-label={t('Kategorie')} onChange={setCategory} />
          </Field>
          <Field label={t('Ort')}>
            <FilterSelect items={[keep, ...places]} value={place} none={t('Ohne Ort')} aria-label={t('Ort')} onChange={setPlace} />
          </Field>
          <Field label={t('Eigentümer')}>
            <Select value={owner} aria-label={t('Eigentümer')} onChange={(_, d) => setOwner(d.value)}>
              <option value={KEEP}>{t('Unverändert')}</option>
              <option value="household">{partyName(HOME, members)}</option>
              {members.map(m => <option key={m.id} value={'m:' + m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <div style={{ color: tokens.colorNeutralForeground3 }}>
            {t('Ort und Eigentümer werden für alle vorhandenen Exemplare der ausgewählten Gegenstände übernommen ({n} Exemplare). Ausgeschiedene Exemplare bleiben unverändert.', { n: units })}
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" disabled={busy || (category === KEEP && place === KEEP && owner === KEEP)} onClick={save}>{t('Speichern')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}
