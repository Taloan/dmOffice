// Schlagzeilen (Kennung headlines, 2.3): RSS- und Atom-Feeds abonnieren, Schlagzeilen gesammelt lesen. In der installierten App (PWA)
// öffnet ein Artikel in der Leseansicht (bereinigt vom Server), im Browser in einem neuen Tab. Aufbau wie Haushalt: Menüband,
// Abschnittsleiste (alle Schlagzeilen, Aussortiert und die Quellen), Tabelle wie im Explorer. Stichwörter (global und je Quelle) und
// Bewertungen („passt“/„passt nicht“, daraus gelernt wie im Watcher) sortieren Unpassendes nach „Aussortiert“; Mini-Vorschaubilder
// holt der Server einmal und merkt sie sich.
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MenuDivider, MenuItem, MessageBar, MessageBarBody, SearchBox, Spinner, Textarea,
  makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import {
  Add20Regular, ArrowDown20Regular, ArrowLeft20Regular, ArrowUp20Regular, ArrowSync20Regular, Delete20Regular, Dismiss20Regular, News20Regular, Open20Regular, PanelLeft20Regular, ReadingModeMobile20Regular,
  Rename20Regular, Rss20Regular, Rss24Regular, ShieldCheckmark20Regular, Warning20Regular,
  Archive20Regular, Filter20Regular, ThumbDislike16Filled, ThumbDislike16Regular, ThumbDislike20Regular, ThumbLike16Filled, ThumbLike16Regular, ThumbLike20Regular,
} from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, apiUrl, q } from '../api'
import { useApp } from '../App'
import { lang, t, tError } from '../i18n'
import { AdminCol, AdminTable } from '../admin/AdminTable'
import { ContextMenu, askConfirm, askText, useContextMenu, useMultiSelect } from '../shell/context'
import { SidePane, useIsMobile } from '../shell/mobile'
import { pressable, useNavStyles } from '../shell/nav'
import { MobileRibbonRow, Ribbon, RibbonButton, RibbonDisplayMenu, RibbonDivider, RibbonFrame, RibbonTabs, useSidePane } from '../shell/Ribbon'
import { usePwa } from '../pwa'
import { EmptyState } from '../shell/EmptyState'
import { fmtDay, fmtStamp, fmtTime } from '../shell/hooks'
// [feature:headviews]
import { AppsList20Regular, Grid20Regular, GroupList20Regular, TextAlignJustify20Regular } from '@fluentui/react-icons'
import { featureOn } from '../api'
import { usePrefs } from '../prefs'
import HeadlineViews, { type HeadView } from './HeadlineViews'
// [/feature:headviews]

interface Source { id: string; url: string; name: string; include: string[]; exclude: string[] }
interface Preset { id: string; name: string; url: string; lang: string }
interface State { sources: Source[]; adBlock: boolean; adBlockAvailable: boolean; presets: Preset[]; include: string[]; exclude: string[] }
/** Warum eine Schlagzeile aussortiert ist: Stichwort zum Ausschließen, keines zum Einschließen, eigene Bewertung, Schätzung */
interface Hidden { kind: 'exclude' | 'include' | 'rated' | 'guess'; word?: string | null }
interface Item {
  title: string; link: string; at: string | null; summary: string | null; source: string; sourceName: string; read?: boolean
  /** Bild aus dem Feed (Adresse); das Vorschaubild holt der Server */
  image?: string | null
  /** Eigene Bewertung: 1 passt, -1 passt nicht, 0 keine */
  fit?: number
  /** Geschätzte Übereinstimmung (0…1) aus den bisherigen Bewertungen, mit den Wörtern dafür und dagegen */
  guess?: number | null; pro?: string[] | null; contra?: string[] | null
  hidden?: Hidden | null
  /** Rubrik aus dem Feed (Ansicht „Nach Themen“) */
  category?: string | null // [feature:headviews]
}
interface Learn { positive: number; negative: number; ready: boolean }
interface Failure { source: string; error: string }
interface Page { title: string; site: string; url: string; html: string; image: string | null; byline: string | null; removed: number }

const useStyles = makeStyles({
  outer: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, backgroundColor: tokens.colorNeutralBackground1 },
  root: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0 },
  side: { borderRight: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, flexShrink: 0 },
  main: { flex: 1, minWidth: 0, display: 'flex', minHeight: 0 },
  list: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  listSplit: { flex: '0 0 42%', minWidth: '400px', borderRight: `1px solid ${tokens.colorNeutralStroke2}` },
  page: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px', minHeight: 0, overflow: 'auto', flex: 1 },
  status: {
    display: 'flex', flexWrap: 'wrap', gap: '4px 18px', padding: '5px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, minHeight: '28px', boxSizing: 'border-box', alignItems: 'center',
  },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1, display: 'inline-flex', alignItems: 'center', gap: '4px' },
  empty: { margin: 'auto', maxWidth: '480px', textAlign: 'center', color: tokens.colorNeutralForeground2, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '24px' },
  title: { color: tokens.colorNeutralForeground1, textDecoration: 'none', fontWeight: tokens.fontWeightSemibold, ':hover': { textDecoration: 'underline' } },
  // Gelesen wie bei Mails: normale statt fetter Schrift
  read: { fontWeight: tokens.fontWeightRegular },
  dropBefore: { boxShadow: `inset 0 2px 0 ${tokens.colorBrandStroke1}` },
  dropAfter: { boxShadow: `inset 0 -2px 0 ${tokens.colorBrandStroke1}` },
  oneLine: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  summary: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  reader: { flex: 1, minWidth: 0, overflow: 'auto', backgroundColor: tokens.colorNeutralBackground1 },
  // Bleibt beim Blättern oben rechts stehen, ohne Platz über dem Artikel zu brauchen
  close: { position: 'sticky', top: '8px', height: 0, zIndex: 1, display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-start', paddingRight: '8px', '& button': { flexShrink: 0, backgroundColor: tokens.colorNeutralBackground1 } },
  article: {
    maxWidth: '720px', margin: '0 auto', padding: '20px 24px 48px', fontSize: '17px', lineHeight: 1.65, color: tokens.colorNeutralForeground1,
    '& img': { maxWidth: '100%', height: 'auto', borderRadius: tokens.borderRadiusMedium, display: 'block', margin: '12px auto' },
    '& figure': { margin: '16px 0' },
    '& figcaption': { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
    '& a': { color: tokens.colorBrandForegroundLink },
    '& blockquote': { borderLeft: `3px solid ${tokens.colorNeutralStroke1}`, margin: '12px 0', padding: '2px 14px', color: tokens.colorNeutralForeground2 },
    '& pre': { whiteSpace: 'pre-wrap', backgroundColor: tokens.colorNeutralBackground3, padding: '10px', borderRadius: tokens.borderRadiusMedium },
    '& table': { borderCollapse: 'collapse', maxWidth: '100%', overflowX: 'auto', display: 'block' },
    '& td, & th': { border: `1px solid ${tokens.colorNeutralStroke2}`, padding: '4px 8px' },
  },
  head: { fontSize: '28px', lineHeight: 1.25, margin: '4px 0 8px', fontWeight: tokens.fontWeightSemibold },
  meta: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, marginBottom: '12px' },
  presets: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  // Mini-Vorschaubild in der Liste: feste Größe, damit die Zeilen gleich hoch bleiben
  thumb: { display: 'block', width: '64px', height: '40px', objectFit: 'cover', borderRadius: tokens.borderRadiusSmall, backgroundColor: tokens.colorNeutralBackground3 },
  when: { whiteSpace: 'nowrap', lineHeight: '18px' },
  fit: { display: 'flex', alignItems: 'center', gap: '2px' },
  fitBtn: { minWidth: 'auto', padding: '2px', height: '24px' },
  good: { color: tokens.colorPaletteGreenForeground1 },
  bad: { color: tokens.colorPaletteRedForeground1 },
  guess: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, marginLeft: '4px', minWidth: '34px' },
  rate: { display: 'flex', gap: '8px', margin: '0 0 14px', flexWrap: 'wrap' },
})

/** Abschnitt: alle (ohne Aussortierte), Aussortiert oder eine Quelle (Kennung) */
type Section = 'all' | 'hidden' | string

/** Stichwörter aus dem Eingabefeld: je Zeile eines, Kommas trennen ebenfalls */
const words = (text: string) => text.split(/[\n,]/).map(w => w.trim()).filter(Boolean)

/** Kurzer Grund in der Spalte „Grund“ unter „Aussortiert“ */
const reason = (h: Hidden | null | undefined, guess?: number | null) => !h ? ''
  : h.kind === 'exclude' ? t('Stichwort „{word}“', { word: h.word ?? '' })
  : h.kind === 'include' ? t('Kein gewünschtes Stichwort')
  : h.kind === 'rated' ? t('Als unpassend bewertet')
  : t('Vermutlich unpassend ({p} %)', { p: Math.round((guess ?? 0) * 100) })

const fmtAt = (at: string | null) => fmtStamp(at)

export default function HeadlinesView() {
  const s = useStyles()
  const nv = useNavStyles()
  const { fail, notify, undoable } = useApp()
  const mobile = useIsMobile()
  const { installed } = usePwa()
  const [paneOpen, togglePane, closePane] = useSidePane('headlines')
  const [tab, setTab] = useState<'start' | 'view'>('start')
  const [state, setState] = useState<State | null>(null)
  const [section, setSection] = useState<Section>('all')
  const [items, setItems] = useState<Item[] | null>(null)
  const [learn, setLearn] = useState<Learn | null>(null)
  const [keywords, setKeywords] = useState<Source | 'all' | null>(null)
  const cm = useContextMenu<null>()
  const sideMenu = useContextMenu<Section>()
  const [failures, setFailures] = useState<Failure[]>([])
  const [search, setSearch] = useState('')
  const [reading, setReading] = useState<{ item: Item; page: Page | null; error?: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [loading, setLoading] = useState(false)
  const readSeq = useRef(0)
  const dragged = useRef<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
  // [feature:headviews]
  // Ansicht je Abschnitt (alle, Aussortiert, je Quelle), gemerkt in den Einstellungen der Oberfläche wie die Ordneransichten
  const { prefs, update } = usePrefs()
  const headView: HeadView = featureOn('headviews') ? prefs.headlinesView?.[section] ?? 'list' : 'list'
  const setHeadView = (v: HeadView) => update({ headlinesView: { ...prefs.headlinesView, [section]: v } })
  // [/feature:headviews]

  const load = () => api.get<State>('/api/headlines').then(setState).catch(fail)
  const loadItems = (refresh = false) => {
    setLoading(true)
    return api.get<{ items: Item[]; errors: Failure[]; learn: Learn }>('/api/headlines/items?' + q({ refresh: refresh || undefined }))
      .then(r => { setItems(r.items); setFailures(r.errors); setLearn(r.learn) }).catch(fail).finally(() => setLoading(false))
  }
  useEffect(() => { load(); loadItems() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const source = state?.sources.find(x => x.id === section) ?? null
  useEffect(() => { if (section !== 'all' && section !== 'hidden' && state && !source) setSection('all') }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return (items ?? []).filter(i => (section === 'hidden' ? !!i.hidden : !i.hidden && (section === 'all' || i.source === section))
      && words.every(w => i.title.toLowerCase().includes(w) || (i.summary ?? '').toLowerCase().includes(w) || i.sourceName.toLowerCase().includes(w)))
  }, [items, section, search])
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const i of items ?? []) if (!i.hidden) m.set(i.source, (m.get(i.source) ?? 0) + 1)
    return m
  }, [items])
  const hiddenCount = useMemo(() => (items ?? []).filter(i => i.hidden).length, [items])
  // Auswahl wie im Explorer (Strg/Umschalt); Reihenfolge für die Bereichsauswahl: die sortierte der Tabelle
  const [tableOrder, setTableOrder] = useState<string[] | null>(null) // [feature:hhitems]
  const ms = useMultiSelect<string>(
    headView !== 'list' ? [...shown].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')).map(i => i.link) : // [feature:headviews]
    tableOrder ?? // [feature:hhitems]
    shown.map(i => i.link))
  const picked = shown.filter(i => ms.selected.includes(i.link))
  const current = picked.length === 1 ? picked[0] : null
  const setActive = (link: string) => ms.setSelected([link])

  /** Geöffnete Artikel gelten als gelesen (auf dem Server je Benutzer, Web und App gleich). */
  const markRead = (item: Item) => {
    if (item.read) return
    setItems(list => list?.map(i => i.link === item.link ? { ...i, read: true } : i) ?? null)
    api.post('/api/headlines/seen', { links: [item.link], read: true }).catch(() => {})
  }
  const read = (item: Item) => {
    markRead(item)
    const seq = ++readSeq.current
    setActive(item.link)
    setReading({ item, page: null })
    api.get<Page>('/api/headlines/read?' + q({ u: item.link }))
      .then(page => { if (seq === readSeq.current) setReading({ item, page }) })
      .catch(e => { if (seq === readSeq.current) setReading({ item, page: null, error: tError(e instanceof Error ? e.message : String(e)) }) })
  }
  /** Eine Antwort, die noch unterwegs ist, öffnet die Leseansicht nicht wieder */
  const closeReader = () => { readSeq.current++; setReading(null) }
  const original = (item: Item) => { markRead(item); window.open(item.link, '_blank', 'noopener,noreferrer') }
  /** Klick auf eine Schlagzeile: in der installierten App die Leseansicht, im Browser ein neuer Tab. */
  const open = (item: Item) => installed ? read(item) : original(item)

  /** Bewerten: passt (1), passt nicht (-1), Bewertung entfernen (0). Danach lernt der Server neu und schätzt die übrigen. */
  const sendFit = (list: Item[], fit: number) =>
    api.post('/api/headlines/fit', { items: list.map(i => ({ link: i.link, title: i.title, summary: i.summary, source: i.source })), fit })
  const rate = (list: Item[], fit: number) => {
    if (!list.length) return
    const links = new Set(list.map(i => i.link))
    const before = list.map(i => ({ item: i, fit: i.fit ?? 0 }))
    // Sofort anzeigen; Stichwörter bleiben als Grund vorrangig, eine Schätzung kommt mit dem Neuladen
    setItems(all => all?.map(i => !links.has(i.link) ? i : {
      ...i, fit, guess: fit ? null : i.guess,
      hidden: i.hidden && (i.hidden.kind === 'exclude' || i.hidden.kind === 'include') ? i.hidden : fit < 0 ? { kind: 'rated' as const } : null,
    }) ?? null)
    sendFit(list, fit).then(() => loadItems()).catch(e => { fail(e); loadItems() })
    if (fit < 0 && section !== 'hidden')
      undoable(list.length === 1 ? t('Nach „Aussortiert“ verschoben.') : t('{n} Schlagzeilen nach „Aussortiert“ verschoben.', { n: list.length }), async () => {
        for (const f of [1, 0]) { const back = before.filter(b => b.fit === f).map(b => b.item); if (back.length) await sendFit(back, f) }
        await loadItems()
      })
  }
  /** Knopf „Passt“/„Passt nicht“: sind schon alle so bewertet, nimmt er die Bewertung zurück */
  const toggleFit = (list: Item[], fit: number) => rate(list, ratedAll(list, fit) ? 0 : fit)
  const ratedAll = (list: Item[], fit: number) => list.length > 0 && list.every(i => i.fit === fit)

  const go = (x: Section) => { setSection(x); ms.clear(); if (mobile) closePane() }
  const rename = async (src = source) => {
    if (!src) return
    const name = await askText(t('Quelle umbenennen'), src.name, t('Name'), t('Umbenennen'))
    if (name) api.patch(`/api/headlines/sources/${src.id}`, { name }).then(() => { load(); loadItems() }).catch(fail)
  }
  const saveKeywords = async (target: Source | 'all', include: string[], exclude: string[]) => {
    await (target === 'all' ? api.put('/api/headlines/settings', { include, exclude }) : api.patch(`/api/headlines/sources/${target.id}`, { include, exclude }))
    setKeywords(null); load(); loadItems()
  }
  const remove = async (src = source) => {
    if (!src || !await askConfirm(t('Quelle entfernen'), t('„{name}“ nicht mehr abonnieren? Die Schlagzeilen dieser Quelle erscheinen dann nicht mehr.', { name: src.name }), t('Entfernen'))) return
    api.del(`/api/headlines/sources/${src.id}`).then(() => { setSection('all'); load(); loadItems() }).catch(fail)
  }
  /** Reihenfolge der Quellen: Kennungen in der neuen Reihenfolge */
  const order = (ids: string[]) => {
    if (!state) return
    setState({ ...state, sources: ids.map(id => state.sources.find(x => x.id === id)!).filter(Boolean) })
    api.put<Source[]>('/api/headlines/sources/order', ids).then(sources => setState(st => st && { ...st, sources })).catch(e => { fail(e); load() })
  }
  const sourceIndex = source && state ? state.sources.indexOf(source) : -1
  const move = (dir: -1 | 1) => {
    if (!state || sourceIndex < 0) return
    const ids = state.sources.map(x => x.id)
    const j = sourceIndex + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[sourceIndex], ids[j]] = [ids[j], ids[sourceIndex]]
    order(ids)
  }
  const dropOn = (target: string, after: boolean) => {
    const from = dragged.current
    dragged.current = null
    setDrop(null)
    if (!state || !from || from === target) return
    const ids = state.sources.map(x => x.id).filter(id => id !== from)
    const i = ids.indexOf(target)
    ids.splice(after ? i + 1 : i, 0, from)
    order(ids)
  }
  const setAdBlock = (on: boolean) => api.put<State>('/api/headlines/settings', { adBlock: on }).then(x => {
    setState(x)
    if (reading) read(reading.item)
  }).catch(fail)

  // Bewerten im Menüband: die ausgewählten Schlagzeilen, sonst die in der Leseansicht
  const rateTargets = picked.length ? picked : reading ? (items ?? []).filter(i => i.link === reading.item.link) : []
  const startItems = <>
    {reading && (mobile || !wideEnough()) && <><RibbonButton icon={<ArrowLeft20Regular />} label={t('Zurück zur Liste')} onClick={closeReader} /><RibbonDivider /></>}
    <RibbonButton icon={<Add20Regular />} label={t('Quelle hinzufügen')} primary onClick={() => setAdding(true)} />
    <RibbonButton icon={<ArrowSync20Regular />} label={t('Aktualisieren')} disabled={loading} onClick={() => { load(); loadItems(true) }} />
    <RibbonDivider />
    <RibbonButton icon={<ReadingModeMobile20Regular />} label={t('Leseansicht')} pressed={!!reading} disabled={!current && !reading} onClick={() => { if (reading) closeReader(); else if (current) read(current) }} />
    <RibbonButton icon={<Open20Regular />} label={t('Original öffnen')} disabled={!current && !reading} onClick={() => { const i = current ?? reading?.item; if (i) original(i) }} />
    <RibbonDivider />
    <RibbonButton icon={<ThumbLike20Regular />} label={t('Passt')} disabled={!rateTargets.length} pressed={ratedAll(rateTargets, 1)}
      title={t('Die Schlagzeile passt. Aus den Bewertungen lernt dmOffice, welche Schlagzeilen passen.')} onClick={() => toggleFit(rateTargets, 1)} />
    <RibbonButton icon={<ThumbDislike20Regular />} label={t('Passt nicht')} disabled={!rateTargets.length} pressed={ratedAll(rateTargets, -1)}
      title={t('Die Schlagzeile passt nicht und kommt nach „Aussortiert“. Aus den Bewertungen lernt dmOffice, welche Schlagzeilen passen.')} onClick={() => toggleFit(rateTargets, -1)} />
    <RibbonButton icon={<Filter20Regular />} label={t('Stichwörter')} onClick={() => setKeywords(source ?? 'all')}
      title={source ? t('Stichwörter für „{name}“', { name: source.name }) : t('Stichwörter für alle Quellen')} />
    <RibbonDivider />
    <RibbonButton icon={<ArrowUp20Regular />} label={t('Nach oben')} disabled={!source || sourceIndex <= 0} onClick={() => move(-1)} />
    <RibbonButton icon={<ArrowDown20Regular />} label={t('Nach unten')} disabled={!source || sourceIndex >= (state?.sources.length ?? 0) - 1} onClick={() => move(1)} />
    <RibbonButton icon={<Rename20Regular />} label={t('Umbenennen')} disabled={!source} onClick={() => rename()} />
    <RibbonButton icon={<Delete20Regular />} label={t('Entfernen')} disabled={!source} onClick={() => remove()} />
  </>
  const viewItems = <>
    {!mobile && <RibbonButton icon={<PanelLeft20Regular />} label={t('Abschnittsleiste')} pressed={paneOpen} onClick={togglePane} />}
    <RibbonButton icon={<ShieldCheckmark20Regular />} label={t('Werbefilter')} pressed={!!state?.adBlock} disabled={!state?.adBlockAvailable}
      title={state?.adBlockAvailable
        ? t('Ist die Einstellung aktiviert, entfernt die Leseansicht Bilder und Links von Adressen, die in den Filterlisten des GateKeepers stehen.')
        : t('Der Werbefilter verwendet die Filterlisten des GateKeepers. Auf diesem Server sind keine Filterlisten eingerichtet.')}
      onClick={() => setAdBlock(!state?.adBlock)} />
    <RibbonDivider />
    {/* [feature:headviews] */}
    {featureOn('headviews') && <>
      <RibbonButton icon={<AppsList20Regular />} label={t('Liste')} pressed={headView === 'list'} onClick={() => setHeadView('list')} />
      <RibbonButton icon={<Grid20Regular />} label={t('Kacheln')} pressed={headView === 'tiles'} onClick={() => setHeadView('tiles')} />
      <RibbonButton icon={<TextAlignJustify20Regular />} label={t('Große Zeilen')} pressed={headView === 'rows'} onClick={() => setHeadView('rows')} />
      <RibbonButton icon={<GroupList20Regular />} label={t('Nach Themen')} pressed={headView === 'topics'} onClick={() => setHeadView('topics')} />
      <RibbonDivider />
    </>}
    {/* [/feature:headviews] */}
    <RibbonDisplayMenu />
  </>

  // Quellen lassen sich in der Abschnittsleiste per Ziehen umsortieren
  const dragProps = (key: Section) => key === 'all' ? {} : {
    draggable: true,
    onDragStart: (e: React.DragEvent) => { dragged.current = key; e.dataTransfer.setData('application/x-dmoffice-headline-source', key); e.dataTransfer.effectAllowed = 'move' },
    onDragEnd: () => { dragged.current = null; setDrop(null) },
    onDragOver: (e: React.DragEvent) => {
      if (!dragged.current || !e.dataTransfer.types.includes('application/x-dmoffice-headline-source')) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      setDrop({ id: key, after: e.clientY > r.top + r.height / 2 })
    },
    onDragLeave: () => setDrop(x => x?.id === key ? null : x),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); dropOn(key, e.clientY > r.top + r.height / 2) },
  }
  const row = (key: Section, icon: React.ReactNode, label: string, count?: number, warn?: string) => (
    <div key={key} className={mergeClasses(nv.row, section === key && nv.active, drop?.id === key && (drop.after ? s.dropAfter : s.dropBefore))}
      onClick={() => go(key)} {...pressable(() => go(key))} {...dragProps(key)} title={warn}
      onContextMenu={key === 'hidden' ? undefined : e => sideMenu.open(e, key)}>
      {icon}<span className={nv.name}>{label}</span>
      {warn && <Warning20Regular className={s.warn} />}
      {count != null && <span className={nv.count}>{count}</span>}
    </div>
  )
  const side = (
    <SidePane open={paneOpen} onClose={closePane} className={mergeClasses(nv.pane, s.side)} width={{ key: 'headlines.side', def: 230 }}>
      <div className={mergeClasses(nv.section, nv.first)}>{t('Schlagzeilen')}</div>
      {row('all', <News20Regular />, t('Alle Schlagzeilen'), items ? items.length - hiddenCount : undefined)}
      {row('hidden', <Archive20Regular />, t('Aussortiert'), items ? hiddenCount : undefined)}
      {(state?.sources.length ?? 0) > 0 && <div className={nv.section}>{t('Quellen')}</div>}
      {state?.sources.map(x => row(x.id, <Rss20Regular />, x.name, counts.get(x.id) ?? 0, failures.find(f => f.source === x.id)?.error))}
    </SidePane>
  )

  const split = !mobile && wideEnough()
  // Liste neben der Leseansicht: ohne eigene Spalte für die Quelle (sie steht unter der Schlagzeile), damit die Zeit sichtbar bleibt
  // (eigene Tabelle mit eigenem key: die gespeicherte Spaltenauswahl der breiten Liste passt nicht zu diesen Spalten)
  const narrow = !!reading && split
  const fitTitle = (r: Item) => r.fit === 1 ? t('Als passend bewertet') : r.fit === -1 ? t('Als unpassend bewertet')
    : r.guess != null ? [t('Geschätzte Übereinstimmung: {p} %', { p: Math.round(r.guess * 100) }),
      r.pro?.length ? t('Dafür: {words}', { words: r.pro.join(', ') }) : '', r.contra?.length ? t('Dagegen: {words}', { words: r.contra.join(', ') }) : ''].filter(Boolean).join('\n')
    : t('Noch nicht bewertet')
  const stop = { onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() }
  const cols: AdminCol<Item>[] = [
    {
      key: 'pic', label: () => t('Bild'), width: 80,
      render: r => <img className={s.thumb} loading="lazy" alt="" src={apiUrl('/api/headlines/thumb?' + q({ u: r.link, i: r.image || undefined }))}
        onError={e => { e.currentTarget.style.visibility = 'hidden' }} />,
    },
    {
      key: 'title', label: () => t('Schlagzeile'), width: 0, least: narrow ? 120 : undefined, sort: r => r.title.toLowerCase(),
      render: r => <div style={{ minWidth: 0 }}>
        <a className={mergeClasses(s.title, r.read && s.read)} href={r.link} target="_blank" rel="noopener noreferrer"
          onClick={e => { e.preventDefault(); open(r) }}>{r.title}</a>
        {(narrow || r.summary) && <div className={s.summary} title={r.summary ?? undefined}>{narrow ? r.sourceName + (r.summary ? ' · ' + r.summary : '') : r.summary}</div>}
      </div>,
    },
    ...(narrow ? [] : [{ key: 'source', label: () => t('Quelle'), width: 160, sort: (r: Item) => r.sourceName.toLowerCase(), render: (r: Item) => <div className={s.oneLine} title={r.sourceName}>{r.sourceName}</div> }]),
    ...(section === 'hidden' ? [{ key: 'why', label: () => t('Grund'), width: 190, sort: (r: Item) => reason(r.hidden, r.guess),
      render: (r: Item) => <div className={s.oneLine} title={reason(r.hidden, r.guess)}>{reason(r.hidden, r.guess)}</div> }] : []),
    { key: 'at', label: () => t('Zeit'), width: narrow ? 95 : 130, sort: r => r.at ?? '',
      // Neben der Leseansicht in zwei Zeilen, damit „Mehr davon“ Platz hat
      render: r => narrow && r.at ? <div className={s.when}><div>{fmtDay(new Date(r.at))}</div><div>{fmtTime(new Date(r.at))}</div></div> : fmtAt(r.at) },
    {
      key: 'fit', label: () => t('Mehr davon'), width: 110,
      // Eigene Bewertung vor der Schätzung: passend oben, unpassend unten
      sort: r => r.fit ? r.fit * 2 : (r.guess ?? 0.5) - 0.5,
      render: r => <div className={s.fit} title={fitTitle(r)}>
        <Button appearance="subtle" size="small" className={s.fitBtn} aria-label={t('Passt')} aria-pressed={r.fit === 1} {...stop}
          icon={r.fit === 1 ? <ThumbLike16Filled className={s.good} /> : <ThumbLike16Regular />} onClick={e => { e.stopPropagation(); toggleFit([r], 1) }} />
        <Button appearance="subtle" size="small" className={s.fitBtn} aria-label={t('Passt nicht')} aria-pressed={r.fit === -1} {...stop}
          icon={r.fit === -1 ? <ThumbDislike16Filled className={s.bad} /> : <ThumbDislike16Regular />} onClick={e => { e.stopPropagation(); toggleFit([r], -1) }} />
        {!r.fit && r.guess != null && <span className={mergeClasses(s.guess, r.guess >= 0.75 && s.good, r.guess < 0.25 && s.bad)}>{Math.round(r.guess * 100)} %</span>}
      </div>,
    },
  ]

  const list = <div className={mergeClasses(s.list, !!reading && !mobile && wideEnough() && s.listSplit)}>
    {state && state.sources.length === 0
      ? <EmptyState icon={<Rss24Regular />} title={t('Noch keine Quellen')}
        text={t('Über „Quelle hinzufügen“ kannst du einen Vorschlag wählen oder die Adresse einer Nachrichtenseite oder eines Feeds eintragen.')}
        action={{ label: t('Quelle hinzufügen'), icon: <Add20Regular />, onClick: () => setAdding(true) }} />
      : <div className={s.page}>
        <div className="dm-card dm-card-box dm-filterbar">
          <SearchBox placeholder={t('Schlagzeilen durchsuchen')} value={search} onChange={(_, d) => setSearch(d.value)} style={{ maxWidth: 420 }} />
        </div>
        {items == null ? <Spinner />
          // [feature:headviews]
          : headView !== 'list' ? (shown.length === 0
            ? <div className={s.muted}>{section === 'hidden' && !search ? t('Hier erscheinen Schlagzeilen, die eines der Stichwörter zum Ausschließen enthalten, als unpassend bewertet sind oder nach den bisherigen Bewertungen vermutlich nicht passen.') : t('Keine Einträge.')}</div>
            : <HeadlineViews view={headView} items={shown} selected={ms.selected} narrow={mobile || narrow}
              note={section === 'hidden' ? r => reason(r.hidden, r.guess) : undefined}
              onSelect={(e, r) => ms.click(e, r.link)} onOpen={open} onFit={(r, f) => toggleFit([r], f)}
              onContextMenu={(e, r) => { ms.pick(r.link); cm.open(e, null) }} />)
          // [/feature:headviews]
          : <AdminTable empty={section === 'hidden' && !search ? t('Hier erscheinen Schlagzeilen, die eines der Stichwörter zum Ausschließen enthalten, als unpassend bewertet sind oder nach den bisherigen Bewertungen vermutlich nicht passen.') : t('Keine Einträge.')} key={(narrow ? 'split' : 'full') + (section === 'hidden' ? '-hidden' : '')}
            id={(narrow ? 'headlines-split' : 'headlines') + (section === 'hidden' ? '-hidden' : '')} cols={cols} rows={shown} rowKey={r => r.link} initialSort={{ col: 'at', desc: true }}
            active={ms.selected} onRowClick={(r, e) => ms.click(e, r.link)} onRowOpen={open}
            onRowContextMenu={(e, r) => { ms.pick(r.link); cm.open(e, null) }}
            onOrder={keys => setTableOrder(keys as string[])} // [feature:hhitems]
          />}
      </div>}
    <div className={s.status}>
      {items != null && <span>{shown.length === 1 ? t('1 Schlagzeile') : t('{n} Schlagzeilen', { n: shown.length })}</span>}
      {learn && learn.positive + learn.negative > 0 && <span title={learn.ready
        ? t('dmOffice schätzt aus den Bewertungen, wie gut die übrigen Schlagzeilen passen. Klar unpassende kommen nach „Aussortiert“.')
        : t('Sind mindestens zwei Schlagzeilen als passend und zwei als unpassend bewertet, schätzt dmOffice, wie gut die übrigen passen.')}>
        {t('Bewertet: {p} passend, {n} unpassend', { p: learn.positive, n: learn.negative })}
      </span>}
      {loading && <Spinner size="extra-tiny" />}
      {failures.length > 0 && <span className={s.warn} title={failures.map(f => `${state?.sources.find(x => x.id === f.source)?.name ?? f.source}: ${f.error}`).join('\n')}>
        <Warning20Regular />{failures.length === 1 ? t('Eine Quelle ist nicht erreichbar.') : t('{n} Quellen sind nicht erreichbar.', { n: failures.length })}
      </span>}
    </div>
  </div>

  const readingItem = reading ? (items ?? []).find(i => i.link === reading.item.link) ?? reading.item : null
  const reader = reading && readingItem && <Reader key={reading.item.link} reading={reading} onClose={closeReader} fit={readingItem.fit ?? 0} onRate={f => toggleFit([readingItem], f)} />

  return (
    <div className={s.outer}>
      {mobile
        ? <MobileRibbonRow onMenu={togglePane} view={tab === 'view'} onView={() => setTab(tab === 'view' ? 'start' : 'view')}
          area="headlines" editorTabs={[[t('ribbon|Start'), startItems], [t('Ansicht'), viewItems]]} // [feature:ribboncustom]
          >
          {tab === 'view' ? viewItems : startItems}
        </MobileRibbonRow>
        : <RibbonFrame area="headlines"
          editorTabs={[[t('ribbon|Start'), startItems], [t('Ansicht'), viewItems]]} // [feature:ribboncustom]
          tabs={<RibbonTabs tabs={[['start', t('ribbon|Start')], ['view', t('Ansicht')]]} value={tab} onChange={v => setTab(v as any)} />}>
          <Ribbon>{tab === 'start' ? startItems : viewItems}</Ribbon>
        </RibbonFrame>}
      <div className={s.root}>
        {side}
        <div className={s.main}>
          {reading && !split ? reader : <>{list}{reading && reader}</>}
        </div>
      </div>
      <ContextMenu at={cm.ctx?.at} onClose={cm.close}>
        <MenuItem icon={<ReadingModeMobile20Regular />} disabled={!current} onClick={() => current && read(current)}>{t('Leseansicht')}</MenuItem>
        <MenuItem icon={<Open20Regular />} disabled={!current} onClick={() => current && original(current)}>{t('Original öffnen')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<ThumbLike20Regular />} disabled={!picked.length || ratedAll(picked, 1)} onClick={() => rate(picked, 1)}>{t('Passt')}</MenuItem>
        <MenuItem icon={<ThumbDislike20Regular />} disabled={!picked.length || ratedAll(picked, -1)} onClick={() => rate(picked, -1)}>{t('Passt nicht')}</MenuItem>
        <MenuItem disabled={!picked.some(i => i.fit)} onClick={() => rate(picked.filter(i => i.fit), 0)}>{t('Bewertung entfernen')}</MenuItem>
      </ContextMenu>
      <ContextMenu at={sideMenu.ctx?.at} onClose={sideMenu.close}>
        {(() => {
          const src = state?.sources.find(x => x.id === sideMenu.ctx?.data)
          return <>
            <MenuItem icon={<Filter20Regular />} onClick={() => setKeywords(src ?? 'all')}>{t('Stichwörter')}</MenuItem>
            {src && <MenuItem icon={<Rename20Regular />} onClick={() => rename(src)}>{t('Umbenennen')}</MenuItem>}
            {src && <><MenuDivider /><MenuItem icon={<Delete20Regular />} onClick={() => remove(src)}>{t('Entfernen')}</MenuItem></>}
          </>
        })()}
      </ContextMenu>
      {keywords && state && <KeywordsDialog source={keywords === 'all' ? null : keywords} include={keywords === 'all' ? state.include : keywords.include}
        exclude={keywords === 'all' ? state.exclude : keywords.exclude} onClose={() => setKeywords(null)} onSave={(i, x) => saveKeywords(keywords, i, x)} />}
      {adding && state && <AddDialog presets={state.presets.filter(p => p.lang === (lang === 'de' ? 'de' : 'en'))} onClose={() => setAdding(false)} onAdded={src => {
        setAdding(false); load(); loadItems(); setSection(src.id)
        notify(t('„{name}“ ist abonniert.', { name: src.name }), undefined, 'success')
      }} />}
    </div>
  )
}

/** Platz für Liste und Leseansicht nebeneinander */
const wideEnough = () => window.innerWidth >= 1100

/** Bereinigte Leseansicht eines Artikels; Links darin öffnen in einem neuen Tab. */
function Reader({ reading, fit, onRate, onClose }: { onClose: () => void; reading: { item: Item; page: Page | null; error?: string }; fit: number; onRate: (fit: number) => void }) {
  const s = useStyles()
  const ref = useRef<HTMLDivElement>(null)
  const { item, page, error } = reading
  useEffect(() => {
    for (const a of ref.current?.querySelectorAll('a') ?? []) { a.target = '_blank'; a.rel = 'noopener noreferrer'; a.referrerPolicy = 'no-referrer' }
    for (const img of ref.current?.querySelectorAll('img') ?? []) img.loading = 'lazy'
  }, [page])
  return <div className={s.reader}>
    <div className={s.close}><Button appearance="subtle" icon={<Dismiss20Regular />} title={t('Schließen')} aria-label={t('Schließen')} onClick={onClose} /></div>
    <article className={s.article}>
      <div className={s.meta}>{page?.site ?? item.sourceName}{item.at ? ' · ' + fmtAt(item.at) : ''}{page?.byline ? ' · ' + page.byline : ''}</div>
      <h1 className={s.head}>{page?.title || item.title}</h1>
      <div className={s.rate}>
        <Button size="small" appearance={fit === 1 ? 'primary' : 'secondary'} icon={<ThumbLike16Regular />} aria-pressed={fit === 1} onClick={() => onRate(1)}>{t('Passt')}</Button>
        <Button size="small" appearance={fit === -1 ? 'primary' : 'secondary'} icon={<ThumbDislike16Regular />} aria-pressed={fit === -1} onClick={() => onRate(-1)}>{t('Passt nicht')}</Button>
      </div>
      {page == null && !error && <Spinner />}
      {error && <div className={s.empty}>
        <div>{error}</div>
        <Button icon={<Open20Regular />} onClick={() => window.open(item.link, '_blank', 'noopener,noreferrer')}>{t('Original öffnen')}</Button>
      </div>}
      {page && <>
        {page.image && <img src={page.image} alt="" loading="lazy" />}
        <div ref={ref} dangerouslySetInnerHTML={{ __html: page.html }} />
        {!page.html && <div className={s.muted}>{t('Diese Seite enthält keinen lesbaren Artikeltext. Über „Original öffnen“ lässt sich die Seite im Browser anzeigen.')}</div>}
        {page.removed > 0 && <div className={s.muted} style={{ marginTop: 24 }}>{t('Der Werbefilter hat {n} Elemente entfernt.', { n: page.removed })}</div>}
      </>}
    </article>
  </div>
}

/** Quelle hinzufügen: Vorschlag wählen oder Adresse eines Feeds bzw. einer Nachrichtenseite eintragen. */
function AddDialog({ presets, onClose, onAdded }: { presets: Preset[]; onClose: () => void; onAdded: (s: Source) => void }) {
  const s = useStyles()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  // Fehler im Dialog selbst: eine Meldung unten rechts läge hinter dem Dialog oder verschwände ungelesen
  const [error, setError] = useState('')
  const add = (body: { url?: string; preset?: string }) => {
    setBusy(true); setError('')
    api.post<Source>('/api/headlines/sources', body).then(onAdded)
      .catch(e => setError(tError(e instanceof Error ? e.message : String(e)))).finally(() => setBusy(false))
  }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={{ maxWidth: 560 }}>
      <form onSubmit={e => { e.preventDefault(); if (url.trim()) add({ url: url.trim() }) }}>
        <DialogBody>
          <DialogTitle>{t('Quelle hinzufügen')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Field label={t('Adresse')} hint={t('Die Adresse eines RSS- oder Atom-Feeds oder einer Nachrichtenseite. Bei einer Nachrichtenseite übernimmt dmOffice den Feed, den die Seite angibt.')}>
              <Input value={url} onChange={(_, d) => { setUrl(d.value); setError('') }} placeholder="https://" autoFocus disabled={busy} />
            </Field>
            {presets.length > 0 && <Field label={t('Vorschläge')}>
              <div className={s.presets}>
                {presets.map(p => <Button key={p.id} size="small" icon={<Rss20Regular />} disabled={busy} onClick={() => add({ preset: p.id })}>{p.name}</Button>)}
              </div>
            </Field>}
            {error && <MessageBar intent="error" layout="multiline"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
          </DialogContent>
          <DialogActions>
            {busy && <Spinner size="tiny" />}
            <Button appearance="primary" type="submit" disabled={busy || !url.trim()}>{t('Hinzufügen')}</Button>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
          </DialogActions>
        </DialogBody>
      </form>
    </DialogSurface>
  </Dialog>
}

/** Stichwörter für alle Quellen (source null) oder eine Quelle: einschließen (mindestens eines) und ausschließen. */
function KeywordsDialog({ source, include, exclude, onClose, onSave }: {
  source: Source | null; include: string[]; exclude: string[]; onClose: () => void; onSave: (include: string[], exclude: string[]) => Promise<void>
}) {
  const [inc, setInc] = useState(include.join('\n'))
  const [exc, setExc] = useState(exclude.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = () => {
    setBusy(true); setError('')
    onSave(words(inc), words(exc)).catch(e => setError(tError(e instanceof Error ? e.message : String(e)))).finally(() => setBusy(false))
  }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={{ maxWidth: 560 }}>
      <DialogBody>
        <DialogTitle>{source ? t('Stichwörter für „{name}“', { name: source.name }) : t('Stichwörter für alle Quellen')}</DialogTitle>
        <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>{source
            ? t('Diese Stichwörter gelten nur für „{name}“, zusätzlich zu den Stichwörtern für alle Quellen.', { name: source.name })
            : t('Diese Stichwörter gelten für alle Quellen. Jede Quelle kann zusätzlich eigene Stichwörter haben.')}</div>
          <Field label={t('Einschließen')} hint={t('Ist die Liste leer, erscheinen alle Schlagzeilen. Sonst erscheinen nur Schlagzeilen, deren Titel oder Anriss mindestens eines dieser Stichwörter enthält; die übrigen kommen nach „Aussortiert“.')}>
            <Textarea value={inc} onChange={(_, d) => setInc(d.value)} rows={4} resize="vertical" disabled={busy} />
          </Field>
          <Field label={t('Ausschließen')} hint={t('Schlagzeilen, deren Titel oder Anriss eines dieser Stichwörter enthält, kommen nach „Aussortiert“.')}>
            <Textarea value={exc} onChange={(_, d) => setExc(d.value)} rows={4} resize="vertical" disabled={busy} />
          </Field>
          <div style={{ color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 }}>
            {t('Ein Stichwort je Zeile. Groß- und Kleinschreibung spielt keine Rolle, gesucht wird nach ganzen Wörtern. Mit * am Ende findet ein Stichwort auch längere Wörter, etwa Bahn* auch Bahnstrecke.')}
          </div>
          {error && <MessageBar intent="error" layout="multiline"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
        </DialogContent>
        <DialogActions>
          {busy && <Spinner size="tiny" />}
          <Button appearance="primary" disabled={busy} onClick={save}>{t('Speichern')}</Button>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}
