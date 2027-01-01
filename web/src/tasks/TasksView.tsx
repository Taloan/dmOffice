import { canSendToChat, sendToChat } from '../chat/SendToChat'
import { openAsTable, tableSourcesOn } from '../office/sources/open' // [feature:dmtable]
import { Table20Regular } from '@fluentui/react-icons' // [feature:dmtable]
import { dueClock, dueDay, makeDue } from './due'
import { dueTime } from './dueTime'
import { fmtStamp } from '../shell/hooks'
import {
  Button, Checkbox, Dropdown, Field, Input, Option, SearchBox, Text, Textarea, makeStyles, mergeClasses, tokens, Link, Switch,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MenuItemRadio, MenuDivider,
  Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
} from '@fluentui/react-components'
import {
  Add20Regular, Star20Filled, Star20Regular, Delete20Regular, CalendarLtr16Regular, CalendarLtr20Regular, Dismiss20Regular, TaskListLtr20Regular,
  WeatherSunny20Regular, CalendarClock20Regular, Important20Regular, ChevronDown20Regular, ChevronRight20Regular,
  TaskListAdd20Regular, CheckmarkCircle20Regular, ArrowSort20Regular, PanelLeft20Regular, Eye20Regular, EyeOff20Regular,
  Cart20Regular, CheckboxChecked20Regular, ArrowReset20Regular, Broom20Regular, TextBulletListSquare20Regular,
  People16Regular, People20Regular, PersonDelete20Regular, Flag20Regular as MailFlagIcon, Note20Regular, ArrowImport20Regular,
  ArrowUp20Regular, ArrowDown20Regular, ReOrderDotsVertical20Regular,
  MoreHorizontal16Regular, Open20Regular, Edit20Regular, Rename20Regular, ArrowExport20Regular,
  Mail20Regular,
  Chat20Regular, ClipboardPaste20Regular, Copy20Regular, Cut20Regular,
} from '@fluentui/react-icons'
import { copyText, saveUrl } from '../shell/browser'
import { ColorMenu, ContextMenu, TargetMenu, askConfirm, askText, isTyping, useContextMenu, useMultiSelect } from '../shell/context'
import { pressable, useNavStyles } from '../shell/nav'
import { Cloud16Regular, Cloud20Regular, Person16Regular, Person20Regular, TaskListLtr24Regular, TaskListSquareLtr20Regular } from '@fluentui/react-icons'
import { graphAccounts, graphTitle, isTeams } from '../calendar/graph'
import { useEffect, useMemo, useRef, useState } from 'react'
import { RibbonButton, RibbonDivider, RibbonHeader, useSidePane } from '../shell/Ribbon'
import { EmptyState } from '../shell/EmptyState'
import { SidePane, useBackClose, useIsMobile } from '../shell/mobile'
import { usePrefs } from '../prefs'
import { ShoppingList, ListMeta, doneMode, sectionWords } from './ShoppingList'
import { composeItem, itemOf, sectionLabel, sectionStored } from './shopParse'
import { api, canLeaveShared, Collection, featureOn, may, Task } from '../api'
import type { Right } from '../api'
import { useApp } from '../App'
import { CollectionDialog, removeCollection } from '../calendar/CollectionDialog'
import { ShareDialog } from '../calendar/ShareDialog'
import { locale, t } from '../i18n'
import { entryFieldLook } from '../shell/EntryList'
import { MailFollowUps, useFollowUps } from './MailFollowUps'
import { NotiziTasks, useNotiziTasks } from './NotiziTasks'
import { parseNaturalDate } from '../shell/naturalDate'
import { DateHint, taskDue } from '../shell/DateHint'
import { usePaneWidth } from '../shell/Splitter'
import { FilterSelect } from '../shell/FilterSelect'
import { usePimLink } from '../shell/pimLinks'
import { TaskCreate, dueDate, mailTasks, showDay } from '../calendar/links'

const useStyles = makeStyles({
  // Abschnitte bearbeiten: eigenes Feld, Zeilen scrollen, die Eingabe für neue Abschnitte als letzte Zeile
  sections: {
    display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium, minWidth: 0, overflow: 'hidden', '& > * + *': entryFieldLook['& > * + *'],
  },
  sectionRows: { display: 'flex', flexDirection: 'column', maxHeight: '380px', overflowY: 'auto', '& > * + *': entryFieldLook['& > * + *'] },
  sectionAdd: { display: 'flex', gap: '6px', padding: '8px' },
  outer: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
  root: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0, position: 'relative' },
  column: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 },
  panes: { flex: 1, display: 'flex', minHeight: 0, minWidth: 0 },
  side: { width: '230px', flexShrink: 0, borderRight: `1px solid ${tokens.colorNeutralStroke2}` },
  owner: { color: tokens.colorNeutralForeground3, fontWeight: 400 },
  shared: { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  // flexShrink 0: sonst schrumpfen Zeilen auf null, sobald die Liste laenger als der Platz ist
  main: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, padding: '20px 28px', gap: '6px', overflowY: 'auto', '& > *': { flexShrink: 0 }, outline: 'none',
    '@media (max-width: 767px)': { padding: '12px', gap: '8px' } },
  doneHead: { display: 'flex', alignItems: 'center', gap: '6px', alignSelf: 'flex-start', fontWeight: 600, marginTop: '8px' },
  add: { display: 'flex', gap: '8px', alignItems: 'center' },
  task: {
    display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px 4px 12px', minHeight: '40px', borderRadius: tokens.borderRadiusMedium, userSelect: 'none',
    backgroundColor: tokens.colorNeutralBackground2, cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground2Hover },
  },
  sel: { outline: `2px solid ${tokens.colorBrandStroke1}` },
  multi: { backgroundColor: tokens.colorBrandBackground2, ':hover': { backgroundColor: tokens.colorBrandBackground2Hover } },
  done: { textDecoration: 'line-through', color: tokens.colorNeutralForeground3 },
  // Lange Titel umbrechen, der Stern bleibt rechts stehen
  title: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
  due: { fontSize: '12px', color: tokens.colorNeutralForeground3, display: 'flex', alignItems: 'center', gap: '4px' },
  late: { color: tokens.colorPaletteRedForeground1 },
  detail: { width: '340px', flexShrink: 0, borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px', overflowY: 'auto',
    // Handy: Aufgabe im Vollbild ueber der Liste
    '@media (max-width: 767px)': { position: 'absolute', inset: 0, zIndex: 15, width: 'auto', borderLeft: 'none', backgroundColor: tokens.colorNeutralBackground1 } },
  // Dreispaltig wie Kontakte und Notizen: Liste in fester (ziehbarer) Breite, rechts immer der Inhaltsbereich
  // [feature:panes3]
  mid: { flex: 'none', padding: '10px 12px', '@media (max-width: 767px)': { flex: 1, padding: '12px' } },
  right: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderLeft: `1px solid ${tokens.colorNeutralStroke2}` },
  hint: { padding: '24px 32px', color: tokens.colorNeutralForeground3 },
  fill: { flex: 1, width: 'auto', borderLeft: 'none', padding: '24px 32px', '& > *': { maxWidth: '560px' } },
  // [/feature:panes3]
})

type View = 'today' | 'important' | 'planned' | 'all' | 'mine' | 'mail' | 'notizi' | number

const today = () => new Date().toLocaleDateString('sv-SE')

const mineOf = (x: Task, mine: string | string[]) => !!x.assignee && [mine].flat().includes(x.assignee)

/** Zwischenablage für Aufgaben (Kennung taskclip): Strg+C/X in der Liste, Strg+V in einer anderen Liste; ausgeschnitten wird verschoben. */
let taskClip: { tasks: Task[]; cut: boolean } | null = null

export default function TasksView() {
  const s = useStyles()
  const detailW = usePaneWidth('tasks.detail', 340, 260, 720)
  const p3 = featureOn('panes3') // [feature:panes3]
  const listW = usePaneWidth('tasks.list', 400, 280, 720)
  const mobile = useIsMobile()
  const { fail, me, notify, undoable } = useApp()
  // Kennung taskclip: Kopieren/Ausschneiden/Einfügen, Suche über alle Listen, Löschen mit „Rückgängig“
  const clipOn = featureOn('taskclip')
  const [clip, setClipState] = useState(taskClip)
  const setClip = (c: typeof taskClip) => { taskClip = c; setClipState(c) }
  const [search, setSearch] = useState('')
  const query = clipOn ? search.trim().toLowerCase() : ''
  const searching = !!query
  // Zugewiesen an (Version 2): Namen aller Benutzer fuer die Zeilen
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    api.get<{ id: string; displayName: string }[]>('/api/pim/people').then(list => setNames(Object.fromEntries([...list.map(p => [p.id, p.displayName]), [me.id, me.displayName]]))).catch(() => {})
  }, [me.id, me.displayName])
  const [lists, setLists] = useState<Collection[]>([])
  /** Unter welchen Kennungen ich in dieser Liste zuständig sein kann */
  const mineIn = (id: number): string[] => [me.id,
  ]
  const [tasks, setTasks] = useState<Task[]>([])
  // Liste aus der Adresse (#/tasks/<id>): gibt es sie nicht, kommt ein Hinweis statt einer stillen Umleitung
  const wanted = useRef<number | null>(null)
  const [view, setView] = useState<View>(() => {
    const m = location.hash.match(/^#\/tasks\/(-?\d+)$/)
    if (m) return wanted.current = Number(m[1])
    // Wie in der Mail: beim Zurueckwechseln die zuletzt gewaehlte Liste
    try { const last = JSON.parse(sessionStorage.getItem('dmoffice.tasks.view') || 'null'); if (last != null) return last as View } catch { /* egal */ }
    return 'all'
  })
  useEffect(() => { try { sessionStorage.setItem('dmoffice.tasks.view', JSON.stringify(view)) } catch { /* egal */ } }, [view])
  useEffect(() => {
    const open = () => {
      // [feature:dmtable]
      // Aufgabe aus einer Tabelle: #/tasks/open/<uri>
      const one = /^#\/tasks\/open\/([^/]+)$/.exec(location.hash)
      if (one) { history.replaceState(null, '', '#/tasks'); setSearch(''); setGoal(decodeURIComponent(one[1])); return }
      // [/feature:dmtable]
      const m = location.hash.match(/^#\/tasks\/(-?\d+)$/)
      if (!m) {
        if (/^#\/tasks\/./.test(location.hash)) { history.replaceState(null, '', '#/tasks'); notify(t('Liste nicht gefunden.'), undefined, 'warning') }
        return
      }
      history.replaceState(null, '', '#/tasks')
      setView(wanted.current = Number(m[1]))
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])
  const [title, setTitle] = useState('')
  const parsed = useMemo(() => parseNaturalDate(title), [title])
  const [selected, setSelected] = useState<Task | null>(null)
  // Detailbereich mit Änderungen: vor dem Verlassen nachfragen (andere Aufgabe, Esc in der Liste, Schließen, Zurück)
  const detailDirty = useRef(false)
  /** Bereich oder Liste in der Leiste angeklickt: mit offener Änderung erst fragen, wie beim Wechsel zu einer anderen Aufgabe */
  const goView = async (v: View) => {
    if (v === view) return
    if (selected && detailDirty.current) {
      if (!await mayLeave()) return
      detailDirty.current = false
      setSelected(null)
    }
    setView(v)
  }
  const mayLeave = (): boolean | Promise<boolean> => !selected || !detailDirty.current || askConfirm('', t('Änderungen verwerfen?'), t('Verwerfen'))
  /** Andere Aufgabe rechts zeigen bzw. schließen - ein geänderter Detailbereich erst nach Rückfrage */
  const select = async (next: Task | null) => {
    if (next && next.id === selected?.id) return true
    if (!await mayLeave()) return false
    setSelected(next)
    return true
  }
  // [feature:dmtable]
  const [goal, setGoal] = useState<string | null>(null)
  // [/feature:dmtable]
  // Handy: Zurueck-Taste schliesst die Aufgabe im Vollbild
  useBackClose(!!selected, () => { select(null) })
  const [showDone, setShowDone] = useState(false)
  const [listDialog, setListDialog] = useState<Collection | 'new' | null>(null)
  const { prefs, update } = usePrefs()
  const sort = prefs.taskSort ?? 'due'
  const [sidePane, toggleSide, closeSide] = useSidePane('tasks')
  const addInput = useRef<HTMLInputElement>(null)
  const curList = typeof view === 'number' ? lists.find(l => l.id === view) : undefined
  const listType = curList?.listType ?? 'tasks'
  const inList = true
  const [meta, setMeta] = useState<ListMeta | null>(null)
  const loadMeta = () => { if (curList && listType !== 'tasks') api.get<ListMeta>(`/api/pim/lists/${curList.id}`).then(setMeta).catch(fail); else setMeta(null) }
  useEffect(() => { setMeta(null); loadMeta() }, [curList?.id, listType]) // eslint-disable-line react-hooks/exhaustive-deps
  const [sectionsDialog, setSectionsDialog] = useState(false)
  const [importDialog, setImportDialog] = useState(false)
  const [shareDialog, setShareDialog] = useState<Collection | null>(null)
  const leave = async (l: Collection) => {
    if (!await askConfirm('', t('„{name}“ nicht mehr anzeigen? {owner} kann die Liste wieder mit dir teilen.', { name: l.name, owner: l.owner ?? '' }))) return
    try { await api.post(`/api/pim/shares/${l.id}/leave`); if (view === l.id) setView('all'); loadLists(); load() } catch (e) { fail(e) }
  }
  const setListMeta = async (id: number, body: Partial<{ type: string; sections: string[]; done: string }>) => {
    try { await api.put(`/api/pim/lists/${id}`, body); await loadLists(); loadMeta() } catch (e) { fail(e) }
  }
  const listAction = async (what: 'reset' | 'clear') => {
    if (!curList) return
    if (what === 'clear' && !await askConfirm('', t('Alle abgehakten Einträge löschen?'), t('Löschen'))) return
    try { await api.post(`/api/pim/lists/${curList.id}/${what}`); load() } catch (e) { fail(e) }
  }
  const newTask = () => {
    if (view === 'mail' || view === 'notizi') setView('all')
    setTimeout(() => addInput.current?.focus(), 0)
  }

  const loadLists = () => api.get<Collection[]>('/api/pim/collections/calendars').then(l => {
    const todo = l.filter(c => c.components.includes('VTODO'))
    setLists(todo)
    setListsLoaded(true)
  }).catch(fail)
  // Gemerkte Liste gibt es nicht mehr: zurueck auf "Alle"; kam sie aus der Adresse, mit Hinweis
  const [listsLoaded, setListsLoaded] = useState(false)
  useEffect(() => {
    if (!listsLoaded || typeof view !== 'number' || lists.some(c => c.id === view)) return
    if (wanted.current === view) notify(t('Liste nicht gefunden.'), undefined, 'warning')
    wanted.current = null
    setView('all')
  }, [view, lists, listsLoaded]) // eslint-disable-line react-hooks/exhaustive-deps
  const [loaded, setLoaded] = useState(false)
  const load = () => api.get<Task[]>('/api/pim/tasks').then(x => { setTasks(x); setLoaded(true) }).catch(fail)
  const followUps = useFollowUps()
  const noteTasks = useNotiziTasks()
  // Systemlisten (gekennzeichnete Mails, Kaestchen aus Notizen) haben keine Eingabezeile
  const system = view === 'mail' || view === 'notizi'
  // Beim Suchen: Treffer aus allen Listen als normale Aufgabenliste
  const sysView = system && !searching
  const effType = searching ? 'tasks' : listType
  const [ignoreDate, setIgnoreDate] = useState(false)
  useEffect(() => { loadLists(); load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Mailkonto hinzugefügt, geändert oder entfernt, Microsoft-Abgleich verbunden oder getrennt: Listen und Aufgaben neu
  useEffect(() => {
    const on = () => { loadLists(); load() }
    const events = ['dmoffice:pim-collections', 'dmoffice:mailaccounts']
    events.forEach(e => window.addEventListener(e, on))
    return () => events.forEach(e => window.removeEventListener(e, on))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Zurück in die Aufgaben (anderer Tab, anderes Gerät, Projektplan): neu laden wie Kalender und Projekte
  useEffect(() => {
    const on = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', on)
    return () => {
      document.removeEventListener('visibilitychange', on)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Liste neu geladen: die rechts offene Aufgabe zeigt denselben Stand (ohne eigene Änderungen im Detailbereich)
  useEffect(() => {
    if (!selected || !loaded || detailDirty.current) return
    const now = tasks.find(x => x.id === selected.id)
    if (now && now.etag !== selected.etag) setSelected(now)
  }, [tasks]) // eslint-disable-line react-hooks/exhaustive-deps
  // Geteilte Listen aendern auch andere - solange sichtbar alle 20 Sekunden nachladen
  const anyShared = lists.some(l => l.owner || l.sharedWith?.length)
  useEffect(() => {
    if (!anyShared) return
    const iv = setInterval(() => { if (!document.hidden) load() }, 20000)
    return () => clearInterval(iv)
  }, [anyShared]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const now = today()
    let list = tasks
    const hit = (x: Task) => [x.title, x.description, x.item, x.section, x.categories?.join(' ')].some(v => !!v && v.toLowerCase().includes(query))
    if (query) list = list.filter(hit)
    else if (view === 'today') list = list.filter(x => x.due && dueDay(x.due) <= now)
    else if (view === 'important') list = list.filter(x => x.priority > 0 && x.priority <= 4)
    else if (view === 'mine') list = list.filter(x => mineOf(x, mineIn(x.list)))
    else if (view === 'planned') list = list.filter(x => x.due)
    else if (typeof view === 'number') list = list.filter(x => x.list === view)
    const imp = (x: Task) => (x.priority > 0 ? x.priority : 10)
    const byDue = (a: Task, b: Task) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.created.localeCompare(b.created)
    return [...list].sort(sort === 'created' ? (a, b) => b.created.localeCompare(a.created)
      : sort === 'title' ? (a, b) => a.title.localeCompare(b.title, locale, { sensitivity: 'base' })
      : sort === 'importance' ? (a, b) => imp(a) - imp(b) || byDue(a, b)
      : byDue)
  }, [tasks, view, sort, query, lists]) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:dmtable]
  useEffect(() => {
    if (!goal || !loaded) return
    setGoal(null)
    const x = tasks.find(x => x.uri === goal)
    if (!x) { notify(t('Die Aufgabe ist nicht mehr vorhanden.'), undefined, 'warning'); return }
    if (x.completed) setShowDone(true)
    setView(x.list); void select(x)
  }, [goal, loaded, tasks]) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:dmtable]
  const open = shown.filter(x => !x.completed)
  const done = shown.filter(x => x.completed)

  // ---------------- Auswahl, Kontextmenue, Tastatur, Ziehen ----------------
  const nv = useNavStyles()
  const order = useMemo(() => (effType === 'tasks' ? [...open, ...(showDone ? done : [])] : shown).map(x => x.id), [open, done, shown, showDone, effType]) // eslint-disable-line react-hooks/exhaustive-deps
  const ms = useMultiSelect<string>(order)
  useEffect(() => { ms.clear() }, [view]) // eslint-disable-line react-hooks/exhaustive-deps
  // Andere Liste oder Ansicht: Eine Aufgabe, die dort nicht vorkommt, bleibt nicht rechts stehen
  useEffect(() => { if (selected && !detailDirty.current && !shown.some(x => x.id === selected.id)) setSelected(null) }, [view]) // eslint-disable-line react-hooks/exhaustive-deps
  const picked = tasks.filter(x => ms.selected.includes(x.id))
  // [feature:dmtable]
  /** Auswahl ab zwei Aufgaben, sonst die angezeigte Liste */
  const tableRows = picked.length > 1 ? shown.filter(x => ms.selected.includes(x.id)) : effType === 'tasks' ? [...open, ...(showDone ? done : [])] : shown
  const asTable = () => {
    const title = searching ? t('Aufgaben') : viewTitle ?? t('Mir zugewiesen')
    openAsTable({ name: title, build: async () => (await import('../office/sources/areas')).taskTable(title, tableRows, { shop: effType !== 'tasks', lists, names, me: me.id, section: sectionLabel, sectionTitle: sectionWords(effType === 'check').one, dueDay }) })
  }
  // [/feature:dmtable]
  type Ctx = { kind: 'task'; ids: string[] } | { kind: 'list'; l: Collection } | { kind: 'side' } | { kind: 'main' }
  const cm = useContextMenu<Ctx>()
  const mainRef = useRef<HTMLDivElement>(null)
  const isImportant = (x: Task) => x.priority > 0 && x.priority <= 4
  const dayIn = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE') }
  const nextMonday = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return d.toLocaleDateString('sv-SE') }
  const clickRow = async (e: React.MouseEvent, task: Task) => {
    const mods = { ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }
    // Einfacher Klick oeffnet die Aufgabe rechts, Strg/Umschalt waehlt nur aus
    if (!await select(mods.ctrlKey || mods.metaKey || mods.shiftKey ? null : task)) return
    ms.click(mods, task.id)
    mainRef.current?.focus({ preventScroll: true })
  }
  const rowMenu = (e: React.MouseEvent, task: Task) => {
    const ids = ms.selected.includes(task.id) ? ms.selected : [task.id]
    ms.pick(task.id)
    cm.open(e, { kind: 'task', ids })
  }
  const DRAG = 'application/x-dmoffice-tasks'
  const dragRow = (e: React.DragEvent, task: Task) => {
    const ids = ms.selected.includes(task.id) ? ms.selected : [task.id]
    e.dataTransfer.setData(DRAG, JSON.stringify(ids))
    e.dataTransfer.effectAllowed = 'copyMove'
  }
  const [dropOn, setDropOn] = useState<View | null>(null)
  /** Ablegen auf Liste (verschieben, mit Strg kopieren), "Mein Tag" (heute faellig) oder "Wichtig". */
  const dropTarget = (key: View) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG) || typeof key === 'number' && !mayIn(key, 'create')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = typeof key === 'number' && e.ctrlKey ? 'copy' : 'move'
      setDropOn(key)
    },
    onDragLeave: () => setDropOn(d => (d === key ? null : d)),
    onDrop: (e: React.DragEvent) => {
      setDropOn(null)
      const ids: string[] = JSON.parse(e.dataTransfer.getData(DRAG) || '[]')
      const list = tasks.filter(x => ids.includes(x.id))
      if (!list.length) return
      e.preventDefault()
      const edit = list.filter(x => mayIn(x.list, 'write'))
      if (key === 'today') patchMany(edit, () => ({ due: today(), dueAllDay: true }))
      else if (key === 'important') patchMany(edit, () => ({ priority: 1 }))
      else if (typeof key === 'number') {
        if (e.ctrlKey) copyMany(list, key)
        else patchMany(edit.filter(x => x.list !== key && mayIn(x.list, 'delete')), () => ({ moveTo: key }))
      }
    },
  })
  useEffect(() => {
    // Mit den Pfeiltasten durchgehen: rechts die Aufgabe mitnehmen
    if (selected && ms.selected.length === 1 && ms.selected[0] !== selected.id) {
      const x = tasks.find(y => y.id === ms.selected[0])
      if (x) setSelected(x)
    }
  }, [ms.selected]) // eslint-disable-line react-hooks/exhaustive-deps
  // Per Pfeil gewaehlt: die Aufgabe bleibt im sichtbaren Bereich
  useEffect(() => {
    const id = ms.selected[ms.selected.length - 1]
    if (id != null) mainRef.current?.querySelector(`[data-task="${CSS.escape(String(id))}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [ms.selected]) // eslint-disable-line react-hooks/exhaustive-deps
  const onListKey = async (e: React.KeyboardEvent) => {
    if (isTyping(e) || sysView) return
    const k = e.key
    // Strg+C/X/V (taskclip): nur hier in der Liste und nicht, wenn Text markiert ist
    if (clipOn && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['c', 'x', 'v'].includes(k.toLowerCase())) {
      if (window.getSelection()?.toString()) return
      if (k.toLowerCase() === 'v') { if (clip) { e.preventDefault(); pasteInto(pasteTarget) } return }
      if (!picked.length) return
      e.preventDefault(); toClip(picked, k.toLowerCase() === 'x')
      return
    }
    if (k === 'Delete') { e.preventDefault(); removeMany(picked) }
    else if (k === 'Escape') { if (await select(null)) ms.clear() }
    else if (e.ctrlKey && k.toLowerCase() === 'a') { e.preventDefault(); ms.all() }
    else if (e.ctrlKey && k.toLowerCase() === 'n') { e.preventDefault(); newTask() }
    else if ((k === 'Enter' || k === 'F2') && picked.length) { e.preventDefault(); select(picked[0]) }
    else if (k === ' ' && picked.length) { e.preventDefault(); toggleMany(picked) }
    else if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault()
      const dir = k === 'ArrowDown' ? 1 : -1, shift = e.shiftKey
      // Die Aufgabe rechts folgt der Auswahl - geänderte erst nach Rückfrage verlassen
      if (await mayLeave()) { detailDirty.current = false; ms.step(dir, shift) }
    }
  }
  /** Auswahl abhaken; sind schon alle erledigt, wieder öffnen. */
  const toggleMany = (list: Task[]) => {
    const to = !list.every(x => x.completed); patchMany(list, () => ({ completed: to, percent: to ? 100 : 0 }))
  }
  const renameList = async (l: Collection) => {
    const name = await askText(t('Umbenennen'), l.name)
    if (!name || name === l.name) return
    try { await api.put(`/api/pim/collections/${l.id}`, { name }); loadLists() } catch (err) { fail(err) }
  }
  const colorList = async (l: Collection, color: string) => {
    try { await api.put(`/api/pim/collections/${l.id}`, { color }); loadLists() } catch (err) { fail(err) }
  }
  const deleteList = async (l: Collection) => {
    // Letzte eigene Liste: in der Rückfrage sagen, dass danach erst wieder eine anzulegen ist
    const note = ownLists.length === 1 && ownLists[0].id === l.id ? t('Es ist deine letzte Aufgabenliste. Für neue Aufgaben musst du danach erst wieder eine anlegen.') : undefined
    try { if (await removeCollection(l, 'calendars', true, note)) { if (view === l.id) setView('all'); loadLists(); load() } } catch (err) { fail(err) }
  }
  // Mit Microsoft verbundene Listen stehen je Konto in einem eigenen Abschnitt
  const ownLists = lists.filter(l => !l.owner && !l.graph)

  const ctxMenu = () => {
    const x = cm.ctx?.data
    if (!x) return null
    if (x.kind === 'side') return <MenuItem icon={<TaskListAdd20Regular />} onClick={() => setListDialog('new')}>{t('Neue Liste')}</MenuItem>
    if (x.kind === 'main') return <>
      {!system && canAdd && <MenuItem icon={<TaskListAdd20Regular />} onClick={newTask}>{listType === 'tasks' ? t('Neue Aufgabe') : t('list|Neuer Eintrag')}</MenuItem>}
      {clipOn && clip && !sysView && pasteTarget != null && mayIn(pasteTarget, 'create') && <MenuItem icon={<ClipboardPaste20Regular />} secondaryContent={t('Strg+V')} onClick={() => pasteInto(pasteTarget)}>{t('Einfügen')}</MenuItem>}
      {!system && order.length > 0 && <MenuItem icon={<CheckboxChecked20Regular />} onClick={ms.all}>{t('Alle auswählen')}</MenuItem>}
      <MenuItem icon={showDone ? <EyeOff20Regular /> : <Eye20Regular />} onClick={() => setShowDone(v => !v)}>{showDone ? t('Erledigte ausblenden') : t('Erledigte zeigen')}</MenuItem>
    </>
    if (x.kind === 'list') {
      const l = x.l
      return <>
        <MenuItem icon={<Open20Regular />} onClick={() => goView(l.id)}>{t('Öffnen')}</MenuItem>
        {may(l, 'create') && <MenuItem icon={<TaskListAdd20Regular />} onClick={() => { setView(l.id); setTimeout(() => addInput.current?.focus(), 50) }}>{l.listType === 'tasks' || !l.listType ? t('Neue Aufgabe') : t('list|Neuer Eintrag')}</MenuItem>}
        {clipOn && clip && may(l, 'create') && <MenuItem icon={<ClipboardPaste20Regular />} onClick={() => pasteInto(l.id)}>{t('Hier einfügen')}</MenuItem>}
        {(!l.owner || !l.graph && mayAll(l)) && <MenuDivider />}
        {!l.owner && <>
          <MenuItem icon={<Edit20Regular />} onClick={() => setListDialog(l)}>{t('Bearbeiten …')}</MenuItem>
          <MenuItem icon={<Rename20Regular />} onClick={() => renameList(l)}>{t('Umbenennen')}</MenuItem>
          <ColorMenu current={l.color} onPick={c => { cm.close(); if (c) colorList(l, c) }} />
        </>}
        {/* Microsoft To Do kennt nur Aufgaben - Menge, Einheit und Abteilung gingen beim Abgleich verloren */}
        {!l.graph && mayAll(l) && <Menu>
          <MenuTrigger disableButtonEnhancement><MenuItem icon={<TextBulletListSquare20Regular />}>{t('Listentyp')}</MenuItem></MenuTrigger>
          <MenuPopover>
            <MenuList checkedValues={{ type: [l.listType ?? 'tasks'] }} onCheckedValueChange={(_, d) => { cm.close(); setListMeta(l.id, { type: d.checkedItems[0] }) }}>
              <MenuItemRadio name="type" value="tasks" icon={<TaskListLtr20Regular />}>{t('Aufgaben')}</MenuItemRadio>
              <MenuItemRadio name="type" value="shop" icon={<Cart20Regular />}>{t('Einkaufsliste')}</MenuItemRadio>
              <MenuItemRadio name="type" value="check" icon={<CheckboxChecked20Regular />}>{t('Checkliste')}</MenuItemRadio>
            </MenuList>
          </MenuPopover>
        </Menu>}
        {!l.owner && featureOn('sharing') && <MenuItem icon={<People20Regular />} onClick={() => setShareDialog(l)}>{t('Teilen …')}</MenuItem>}
        {linksOn && hasMail && !l.showOnly && tasks.some(y => y.list === l.id && !y.completed) && <MenuItem icon={<Mail20Regular />} onClick={() => mailTasks(l.name, tasks.filter(y => y.list === l.id && !y.completed))}>{t('Per E-Mail senden')}</MenuItem>}
        {!l.owner && <MenuItem icon={<ArrowExport20Regular />} onClick={() => saveUrl(`/api/pim/export/${l.id}`)}>{t('Exportieren (.ics)')}</MenuItem>}
        {canLeaveShared(l) && <MenuDivider />}
        {l.owner
          ? canLeaveShared(l) && <MenuItem icon={<PersonDelete20Regular />} onClick={() => leave(l)}>{t('Nicht mehr anzeigen')}</MenuItem>
          : l.graph
            ? <MenuItem icon={<Cloud20Regular />} onClick={() => { location.hash = '#/settings/accounts' }}>{t('Microsoft-Abgleich …')}</MenuItem>
            : <MenuItem icon={<Delete20Regular />} onClick={() => deleteList(l)}>{t('Löschen')}</MenuItem>}
      </>
    }
    const sel = tasks.filter(y => x.ids.includes(y.id))
    if (!sel.length) return null
    const one = sel.length === 1 ? sel[0] : null
    const allDone = sel.every(y => y.completed)
    const allImp = sel.every(isImportant)
    const lists1 = new Set(sel.map(y => y.list))
    // Artikel und Einträge aus Einkaufs- und Checklisten sind keine Vorlage für Termin oder Notiz
    const plain = one && (lists.find(l => l.id === one.list)?.listType ?? 'tasks') === 'tasks' ? one : null
    const sendable = !sel.some(y => shownList(y.list))
    const edit = sel.every(y => mayIn(y.list, 'write')), drop = sel.every(y => mayIn(y.list, 'delete'))
    const tick = edit
    const into = lists.filter(l => may(l, 'create'))
    const moveTo = edit && drop ? into.filter(l => !(lists1.size === 1 && lists1.has(l.id))) : []
    return <>
      {sel.length > 1 && <MenuItem disabled>{t('{n} Aufgaben ausgewählt', { n: sel.length })}</MenuItem>}
      {one && <MenuItem icon={<Open20Regular />} onClick={() => select(one)}>{t('Öffnen')}</MenuItem>}
      {(tick || edit || linksOn) && <MenuDivider />}
      {tick && <MenuItem icon={<CheckmarkCircle20Regular />} onClick={() => toggleMany(sel)}>
        {allDone ? t('Als nicht erledigt markieren') : t('Als erledigt markieren')}
      </MenuItem>}
      {edit && <MenuItem icon={allImp ? <Star20Filled /> : <Star20Regular />} onClick={() => patchMany(sel, () => ({ priority: allImp ? 0 : 1 }))}>
        {allImp ? t('Nicht mehr wichtig') : t('Als wichtig markieren')}
      </MenuItem>}
      {edit && <Menu>
        <MenuTrigger disableButtonEnhancement><MenuItem icon={<CalendarClock20Regular />}>{t('Fällig')}</MenuItem></MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem onClick={() => { cm.close(); patchMany(sel, () => ({ due: today(), dueAllDay: true })) }}>{t('Heute')}</MenuItem>
            <MenuItem onClick={() => { cm.close(); patchMany(sel, () => ({ due: dayIn(1), dueAllDay: true })) }}>{t('Morgen')}</MenuItem>
            <MenuItem onClick={() => { cm.close(); patchMany(sel, () => ({ due: nextMonday(), dueAllDay: true })) }}>{t('Nächste Woche')}</MenuItem>
            <MenuDivider />
            <MenuItem onClick={() => { cm.close(); patchMany(sel, () => ({ due: null })) }}>{t('Kein Fälligkeitsdatum')}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>}
      {linksOn && one?.due && <MenuItem icon={<CalendarLtr20Regular />} onClick={() => showDay(dueDate(one.due!))}>{t('Tag im Kalender anzeigen')}</MenuItem>}
      {linksOn && sendable && (plain
        ? <TaskCreate task={plain} hasMail={hasMail} close={cm.close} />
        : hasMail && <MenuItem icon={<Mail20Regular />} onClick={() => mailTasks(one?.title ?? (lists1.size === 1 ? lists.find(l => lists1.has(l.id))?.name : undefined) ?? t('Aufgaben'), sel)}>{t('Per E-Mail senden')}</MenuItem>)}
      <MenuDivider />
      {clipOn && edit && drop && <MenuItem icon={<Cut20Regular />} secondaryContent={t('Strg+X')} onClick={() => toClip(sel, true)}>{t('Ausschneiden')}</MenuItem>}
      {clipOn && <MenuItem icon={<Copy20Regular />} secondaryContent={t('Strg+C')} onClick={() => toClip(sel, false)}>{t('Kopieren')}</MenuItem>}
      {edit && drop && <TargetMenu kind="move" targets={moveTo.map(l => ({ id: l.id, label: l.owner ? `${l.name} · ${l.owner}` : l.name }))}
        onPick={id => patchMany(sel.filter(y => y.list !== id), () => ({ moveTo: Number(id) }))} />}
      {sel.some(y => !shownList(y.list)) && <TargetMenu kind="copy" targets={into.map(l => ({ id: l.id, label: l.owner ? `${l.name} · ${l.owner}` : l.name }))}
        onPick={id => copyMany(sel, Number(id))} />}
      {(sel.every(x => x.list > 0) && canSendToChat() || drop) && <MenuDivider />}
      {sel.every(x => x.list > 0) && canSendToChat() && <MenuItem icon={<Chat20Regular />} onClick={() => sendToChat(sel.map(x => ({ type: 'task' as const, collection: x.list, item: x.uri })))}>{t('Im Chat …')}</MenuItem>}
      {drop && <MenuItem icon={<Delete20Regular />} onClick={() => removeMany(sel)}>{t('Löschen')}</MenuItem>}
    </>
  }

  const body = (task: Partial<Task> & { list: number; title: string; moveTo?: number }) => ({
    list: task.list, uri: task.uri, etag: task.etag, title: task.title, description: task.description, due: task.due, dueAllDay: task.dueAllDay ?? true,
    priority: task.priority ?? 0, completed: task.completed ?? false, percent: task.percent, categories: task.categories,
    moveTo: task.moveTo, assignee: task.assignee,
    item: task.item, qty: task.qty, unit: task.unit, section: task.section,
  })
  const save = async (task: Partial<Task> & { list: number; title: string }): Promise<boolean> => {
    try {
      await api.post('/api/pim/tasks', body(task))
      await load()
      return true
    } catch (e) {
      fail(e); return false
    }
  }
  /** Mehrere Aufgaben auf einmal aendern (Rechtsklick, Ziehen) - danach einmal neu laden. */
  const patchMany = async (list: Task[], patch: (x: Task) => Partial<Task> & { moveTo?: number }) => {
    try { for (const x of list) await api.post('/api/pim/tasks', body({ ...x, ...patch(x) })) } catch (e) { fail(e) }
    await load()
  }
  /** Nur gezeigte Liste (Version 2): ansehen ja, kopieren nicht */
  const shownList = (id: number) => !!lists.find(l => l.id === id)?.showOnly
  /** Kopien in eine Liste (neue Aufgaben, Original bleibt). */
  const copyMany = async (list: Task[], target: number) => {
    list = list.filter(x => !shownList(x.list))
    try { for (const x of list) await api.post('/api/pim/tasks', body({ ...x, list: target, uri: undefined, etag: undefined })) } catch (e) { fail(e) }
    await load()
  }
  // ---------------- Verknüpfungen (pimmenus) ----------------
  const linksOn = featureOn('pimmenus')
  const [hasMail, setHasMail] = useState(false)
  useEffect(() => {
    if (!linksOn) return
    const on = () => { api.get<unknown[]>('/api/mail/accounts').then(a => setHasMail(a.length > 0)).catch(() => {}) }
    on()
    window.addEventListener('dmoffice:mailaccounts', on)
    return () => window.removeEventListener('dmoffice:mailaccounts', on)
  }, [linksOn])
  const normalList = (l: Collection) => (l.listType ?? 'tasks') === 'tasks' && !l.subscription && may(l, 'create')
  // Aufgabe aus einem anderen Bereich (Termin, E-Mail, Notiz, Kontakt): in der gezeigten Liste, sonst in der ersten eigenen anlegen und öffnen
  usePimLink('task', listsLoaded && loaded, async x => {
    const projects = new Set<number>()
    const fit = lists.filter(l => normalList(l) && !projects.has(l.id))
    const list = fit.find(l => l.id === view) ?? fit.find(l => !l.owner) ?? fit[0]
    if (!list) {
      notify(t('Es gibt noch keine Aufgabenliste. Lege zuerst eine an.'), undefined, 'warning')
      setListDialog('new')
      return
    }
    if (!await mayLeave()) return
    try {
      const r = await api.post<{ id: string }>('/api/pim/tasks', body({ list: list.id, title: x.title.trim() || t('Neue Aufgabe'), description: x.description, due: x.due ?? null, dueAllDay: x.dueAllDay ?? true }))
      const now = await api.get<Task[]>('/api/pim/tasks')
      setSearch('')
      if (view !== list.id) setView(list.id)
      setTasks(now)
      const made = now.find(y => y.id === r.id)
      detailDirty.current = false
      setSelected(made ?? null)
      // Nach dem Wechsel der Liste: der leert die Auswahl
      if (made) setTimeout(() => ms.setSelected([made.id]), 0)
      notify(t('Aufgabe angelegt.'), list.name)
    } catch (e) { fail(e) }
  })
  // ---------------- Zwischenablage (taskclip) ----------------
  const mayIn = (id: number, ...need: Right[]) => may(lists.find(x => x.id === id), ...need)
  /** Listentyp, Abteilungen, Vorschläge und Aufräumen: nur wer ändern, anlegen und löschen darf */
  const mayAll = (l: Collection | undefined) => may(l, 'write', 'create', 'delete')
  const canAdd = typeof view !== 'number' || !curList || may(curList, 'create')
  // Einfügen in die gezeigte Liste; in Mein Tag, Wichtig, Alle … in die erste beschreibbare (wie „Aufgabe hinzufügen“)
  const pasteTarget = typeof view === 'number' ? view : lists.find(l => may(l, 'create'))?.id
  const toClip = (list: Task[], cut: boolean) => {
    const ok = list.filter(x => !shownList(x.list) && (!cut || mayIn(x.list, 'write', 'delete')))
    if (!ok.length) return
    setClip({ tasks: ok, cut })
    // Auch als Text in die Zwischenablage des Systems (zum Einfügen in andere Programme)
    copyText(ok.map(x => x.title).join('\n')).catch(() => { })
    notify(cut ? t('Ausgeschnitten. Mit Strg+V in einer anderen Liste einfügen.') : t('Kopiert. Mit Strg+V in einer anderen Liste einfügen.'))
  }
  const pasteInto = async (target: number | undefined) => {
    const c = clip
    if (!c || target == null || !mayIn(target, 'create')) return
    // Mit dem aktuellen Stand (etag) der Aufgaben, falls sie inzwischen geändert wurden
    const fresh = c.tasks.map(x => tasks.find(y => y.id === x.id) ?? x)
    if (c.cut) {
      setClip(null)
      const move = fresh.filter(x => tasks.some(y => y.id === x.id) && x.list !== target)
      if (move.length) await patchMany(move, () => ({ moveTo: target }))
    } else await copyMany(fresh, target)
    if (target !== view) notify(t('In „{name}“ eingefügt', { name: lists.find(l => l.id === target)?.name ?? '' }))
  }
  // Löschen (taskclip): eine Aufgabe ohne Rückfrage, mehrere mit; danach „Rückgängig“ wie bei Terminen und Kontakten
  const removeUndo = async (list: Task[], asked = false) => {
    if (!asked && list.length > 1 && !await askConfirm('', t('{n} Aufgaben löschen? Es gibt dafür keinen Papierkorb, nur direkt danach „Rückgängig“.', { n: list.length }), t('Löschen'))) return
    const gone: { x: Task; data: string }[] = []
    try {
      for (const x of list) {
        const r = await api.del(`/api/pim/tasks/${x.list}/${encodeURIComponent(x.uri)}`) as { undo?: string } | undefined
        if (r?.undo) gone.push({ x, data: r.undo })
      }
    } catch (e) { fail(e) }
    setSelected(null); ms.clear(); load()
    if (gone.length) undoable(gone.length === 1 ? t('Aufgabe gelöscht') : t('{n} Aufgaben gelöscht', { n: gone.length }), async () => {
      for (const { x, data } of gone) await api.post(`/api/pim/tasks/${x.list}/${encodeURIComponent(x.uri)}/restore`, { data })
      load()
    })
  }
  const removeMany = async (list: Task[]) => {
    list = list.filter(x => mayIn(x.list, 'delete'))
    if (!list.length) return
    if (clipOn) { await removeUndo(list); return }
    if (!await askConfirm('', list.length === 1 ? t('Aufgabe löschen?') : t('{n} Aufgaben löschen?', { n: list.length }), t('Löschen'))) return
    try { for (const x of list) await api.del(`/api/pim/tasks/${x.list}/${encodeURIComponent(x.uri)}`) } catch (e) { fail(e) }
    setSelected(null); ms.clear(); load()
  }

  // Schnelleingabe: jede Eingabe kommt in eine Warteschlange und wird genau eine Aufgabe, nacheinander gespeichert.
  // Das Feld ist sofort wieder frei; scheitert eine, kommt ihr Text zurück, die übrigen bleiben für den nächsten Versuch.
  const queue = useRef<{ task: Partial<Task> & { list: number; title: string }; typed: string }[]>([])
  const draining = useRef(false)
  const drain = async () => {
    if (draining.current) return
    draining.current = true
    try {
      while (queue.current.length) {
        const next = queue.current[0]
        try { await api.post('/api/pim/tasks', body(next.task)) } catch (e) {
          queue.current.shift()
          fail(e)
          setTitle(x => x || next.typed)
          break
        }
        queue.current.shift()
      }
    } finally { draining.current = false }
    await load()
  }
  const add = () => {
    if (!title.trim()) return
    const list = typeof view === 'number' ? view : lists.find(l => may(l, 'create'))?.id
    if (!list) {
      notify(t('Es gibt noch keine Aufgabenliste. Lege zuerst eine an.'), undefined, 'warning')
      setListDialog('new')
      return
    }
    // Datum aus dem Text ("morgen Nachmittag") - ausser es wurde weggeklickt
    const nd = ignoreDate ? null : parseNaturalDate(title)
    const when = nd ? taskDue(nd) : { due: view === 'today' ? today() : null, dueAllDay: true }
    const typed = title
    setTitle('')
    setIgnoreDate(false)
    queue.current.push({ task: { list, title: nd?.title ?? typed.trim(), ...when, priority: view === 'important' ? 1 : 0 }, typed })
    drain()
  }

  const toggle = (task: Task) => {
    setTasks(list => list.map(x => x.id === task.id ? { ...x, completed: !x.completed } : x))
    // Abhaken: 100 %; wieder öffnen: der Fortschritt von vorher (100 % wäre sonst 99 %) - zählt etwa für Projektvorgänge
    save({ ...task, completed: !task.completed, percent: !task.completed ? 100 : task.percent >= 100 ? 0 : task.percent })
  }
  const star = (task: Task) => save({ ...task, priority: task.priority > 0 && task.priority <= 4 ? 0 : 1 })
  const remove = async (task: Task) => {
    if (clipOn) { await removeUndo([task]); return }
    try { await api.del(`/api/pim/tasks/${task.list}/${encodeURIComponent(task.uri)}`); setSelected(null); load() } catch (e) { fail(e) }
  }

  const mayFinishTask = (x: Task) =>
    mayIn(x.list, 'write')
  const count = (f: (x: Task) => boolean) => tasks.filter(x => !x.completed && f(x)).length
  const nav = (key: View, icon: JSX.Element, label: string, n: number) => (
    <div className={mergeClasses(nv.row, view === key && nv.active, dropOn === key && nv.drop)} onClick={() => goView(key)} {...pressable(() => goView(key))} title={label}
      {...(key === 'today' || key === 'important' ? dropTarget(key) : {})}>
      {icon}<span className={nv.name}>{label}</span><span className={nv.count}>{n || ''}</span>
    </div>
  )
  const viewTitle = view === 'today' ? t('Mein Tag') : view === 'important' ? t('Wichtig') : view === 'planned' ? t('Geplant') : view === 'all' ? t('Alle Aufgaben') : view === 'mail' ? t('E-Mail-Nachverfolgung') : view === 'notizi' ? t('Aufgaben aus Notizen') : lists.find(l => l.id === view)?.name

  const row = (task: Task) => {
    const late = !!task.due && !task.completed && dueDay(task.due) < today()
    return (
      <div key={task.id} className={mergeClasses(s.task, ms.selected.includes(task.id) && s.multi, selected?.id === task.id && s.sel)}
        data-task={task.id} aria-current={selected?.id === task.id ? 'true' : undefined}
        onClick={e => clickRow(e, task)} onContextMenu={e => rowMenu(e, task)} draggable onDragStart={e => dragRow(e, task)}>
        <Checkbox checked={task.completed} onChange={() => toggle(task)} onClick={e => e.stopPropagation()} shape="circular"
          aria-label={task.completed ? t('Als nicht erledigt markieren') : t('Als erledigt markieren')} />
        <div className={s.title}>
          <div className={task.completed ? s.done : undefined}>{task.title}</div>
          {task.due && <div className={mergeClasses(s.due, late && s.late)}><CalendarLtr16Regular />{new Date(task.due).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' })}{dueTime(task) && `, ${dueTime(task)}`}
            {(typeof view !== 'number' || searching) && <> · {lists.find(l => l.id === task.list)?.name}</>}</div>}
          {!task.due && searching && <div className={s.due}>{lists.find(l => l.id === task.list)?.name}</div>}
          {task.assignee && <div className={s.due}><Person16Regular />{task.assignee === me.id ? t('Mir zugewiesen') : names[task.assignee] ?? '…'}</div>}
        </div>
        {(mayIn(task.list, 'write') || isImportant(task)) && <Button appearance="transparent" disabled={!mayIn(task.list, 'write')} icon={isImportant(task) ? <Star20Filled color={tokens.colorPaletteYellowForeground1} /> : <Star20Regular />}
          onClick={e => { e.stopPropagation(); star(task) }} aria-label={t('Wichtig')} />}
      </div>
    )
  }

  // Eine Liste im Navigationsbereich; geteilte zeigen, mit wem bzw. von wem
  const listNav = (l: Collection) => (
    <div key={l.id} className={mergeClasses(nv.row, view === l.id && nv.active, dropOn === l.id && nv.drop)} onClick={() => goView(l.id)}
      onContextMenu={e => cm.open(e, { kind: 'list', l })} tabIndex={0} {...dropTarget(l.id)}
      onKeyDown={e => {
        if (e.key === 'Enter') goView(l.id)
        else if (e.key === 'F2' && !l.owner) { e.preventDefault(); renameList(l) }
        else if (e.key === 'Delete' && !l.owner && !l.graph) { e.preventDefault(); deleteList(l) }
      }}
      title={l.graph ? graphTitle(l) : l.owner ? t('Geteilt von {name}', { name: l.owner }) : l.sharedWith?.length ? t('Geteilt mit {names}', { names: l.sharedWith.map(x => x.name).join(', ') }) : l.name}>
      {l.listType === 'shop' ? <Cart20Regular color={l.color ?? undefined} /> : l.listType === 'check' ? <CheckboxChecked20Regular color={l.color ?? undefined} />
        : <TaskListLtr20Regular color={l.color ?? undefined} />}
      <span className={nv.name}>{l.name}{l.owner && !isTeams(l) && <span className={s.owner}> · {l.owner}</span>}</span>
      {(l.owner && !isTeams(l) || !!l.sharedWith?.length) && <People16Regular className={s.shared} />}
      {l.graph?.lastError && <Cloud16Regular style={{ color: 'var(--colorPaletteRedForeground1)' }} />}
      <span className={nv.count}>{count(x => x.list === l.id) || ''}</span>
      <Button className="dm-more" appearance="transparent" size="small" icon={<MoreHorizontal16Regular />} aria-label={t('Mehr')}
        onClick={e => { e.stopPropagation(); cm.open(e, { kind: 'list', l }) }} />
    </div>
  )

  return (
    <div className={s.outer}>
      {/* Menueband ueber die ganze Breite wie in Office - auch ueber dem Navigationsbereich */}
      <RibbonHeader area="tasks" onMenu={toggleSide}
        start={<>
          {canAdd && <RibbonButton primary icon={<TaskListAdd20Regular />} label={listType === 'tasks' ? t('Neue Aufgabe') : t('list|Neuer Eintrag')} onClick={newTask} />}
          {canAdd && <RibbonDivider />}
          {mayAll(curList) && <>
          {listType === 'shop' && <RibbonButton icon={<Broom20Regular />} label={t('Abgehakte löschen')} onClick={() => listAction('clear')} />}
          {listType === 'check' && <RibbonButton icon={<ArrowReset20Regular />} label={t('Zurück\u00ADsetzen')} title={t('Alle Haken entfernen – für das nächste Mal')} onClick={() => listAction('reset')} />}
          {listType !== 'tasks' && <RibbonButton icon={<TextBulletListSquare20Regular />} label={sectionWords(listType === 'check').many} onClick={() => setSectionsDialog(true)} />}
          {listType !== 'tasks' && <RibbonButton icon={<ArrowImport20Regular />} label={t('Vorschläge importieren')} onClick={() => setImportDialog(true)} />}
          {listType !== 'tasks' && <RibbonDivider />}
          </>}
          <RibbonButton icon={<CheckmarkCircle20Regular />} label={selected?.completed ? t('Nicht erledigt') : t('Erledigt')} disabled={!selected || !mayFinishTask(selected)}
            onClick={() => { if (selected) { toggle(selected); setSelected(null) } }} />
          <RibbonButton icon={<Star20Regular />} label={t('Wichtig')} disabled={!selected || !mayIn(selected.list, 'write')} pressed={!!selected && selected.priority > 0 && selected.priority <= 4}
            onClick={() => { if (selected) { star(selected); setSelected(null) } }} />
          <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!(picked.length ? picked : selected ? [selected] : []).some(x => mayIn(x.list, 'delete'))} onClick={() => removeMany(picked.length ? picked : selected ? [selected] : [])} />
          <RibbonDivider />
          <RibbonButton icon={<TaskListLtr20Regular />} label={t('Neue Liste')} onClick={() => setListDialog('new')} />
          {/* [feature:dmtable] */}
          {tableSourcesOn() && !sysView && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!tableRows.length} title={picked.length > 1 ? t('Ausgewählte Aufgaben in eine neue Tabelle übernehmen') : t('Angezeigte Aufgaben in eine neue Tabelle übernehmen')} onClick={asTable} />}
          {/* [/feature:dmtable] */}
        </>}
        view={<>
          {inList && <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<ArrowSort20Regular />} label={t('Sortieren')} /></MenuTrigger>
            <MenuPopover>
              <MenuList checkedValues={{ sort: [sort] }} onCheckedValueChange={(_, d) => update({ taskSort: d.checkedItems[0] as any })}>
                <MenuItemRadio name="sort" value="due">{t('Fälligkeit')}</MenuItemRadio>
                <MenuItemRadio name="sort" value="importance">{t('Wichtigkeit')}</MenuItemRadio>
                <MenuItemRadio name="sort" value="title">{t('Titel')}</MenuItemRadio>
                <MenuItemRadio name="sort" value="created">{t('Erstellt (neueste zuerst)')}</MenuItemRadio>
              </MenuList>
            </MenuPopover>
          </Menu>}
          {curList && listType !== 'tasks' && mayAll(curList) && (
            <Menu>
              <MenuTrigger disableButtonEnhancement><RibbonButton icon={<CheckboxChecked20Regular />} label={t('Abgehakte')} /></MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ done: [doneMode(meta)] }} onCheckedValueChange={(_, d) => setListMeta(curList.id, { done: d.checkedItems[0] })}>
                  <MenuItemRadio name="done" value="place">{t('Bleiben an ihrem Platz')}</MenuItemRadio>
                  <MenuItemRadio name="done" value="bottom">{t('Rutschen nach unten')}</MenuItemRadio>
                  <MenuItemRadio name="done" value="hide">{t('Werden ausgeblendet')}</MenuItemRadio>
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
          {inList && <RibbonButton icon={showDone ? <Eye20Regular /> : <EyeOff20Regular />} label={t('Erledigte zeigen')} pressed={showDone} onClick={() => setShowDone(v => !v)} />}
          <RibbonDivider />
          <RibbonButton icon={<PanelLeft20Regular />} label={t('Ordnerbereich')} pressed={sidePane} onClick={toggleSide} />
        </>} />
      <div className={s.root}>
      <SidePane as="aside" className={mergeClasses(s.side, nv.pane)} open={sidePane} onClose={closeSide} width={{ key: 'tasks.side', def: 240 }}>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }} onContextMenu={e => cm.open(e, { kind: 'side' })}>
        {nav('today', <WeatherSunny20Regular />, t('Mein Tag'), count(x => !!x.due && dueDay(x.due) <= today()))}
        {nav('important', p3 ? <Star20Regular /> : <Important20Regular />, t('Wichtig'), count(x => x.priority > 0 && x.priority <= 4))}
        {nav('mine', <Person20Regular />, t('Mir zugewiesen'), count(x => mineOf(x, mineIn(x.list))))}
        {nav('planned', <CalendarClock20Regular />, t('Geplant'), count(x => !!x.due))}
        {nav('all', p3 ? <TaskListSquareLtr20Regular /> : <TaskListLtr20Regular />, p3 ? t('Alle Aufgaben') : t('Alle'), count(() => true))}
        {/* Systemliste: gekennzeichnete Mails - nicht umbenennbar, nicht loeschbar */}
        <div className={mergeClasses(nv.row, view === 'mail' && nv.active)} onClick={() => { goView('mail'); followUps.load() }} {...pressable(() => { goView('mail'); followUps.load() })}>
          <MailFlagIcon /><span className={nv.name} title={t('E-Mail-Nachverfolgung')}>{t('E-Mail-Nachverfolgung')}</span><span className={nv.count}>{followUps.list.length || ''}</span>
        </div>
        {/* Systemliste: Kaestchen aus den Notizen (notizi) */}
        {(noteTasks.list.length > 0 || view === 'notizi') && <div className={mergeClasses(nv.row, view === 'notizi' && nv.active)} onClick={() => { goView('notizi'); noteTasks.load() }} {...pressable(() => { goView('notizi'); noteTasks.load() })}>
          <Note20Regular /><span className={nv.name} title={t('Aufgaben aus Notizen')}>{t('Aufgaben aus Notizen')}</span><span className={nv.count}>{noteTasks.list.filter(x => !x.done).length || ''}</span>
        </div>}
        <div className={nv.section}><span style={{ flex: 1 }}>{t('Meine Listen')}</span>
          <Button appearance="subtle" size="small" icon={<TaskListAdd20Regular />} aria-label={t('Neue Liste')} title={t('Neue Liste')} onClick={() => setListDialog('new')} />
        </div>
        {ownLists.map(listNav)}
        <Link className={nv.link} onClick={() => setListDialog('new')}>{t('+ Neue Liste')}</Link>
        {graphAccounts(lists).map(g => <div key={g.account} style={{ display: 'contents' }}>
          <div className={nv.section} title={g.email}><Cloud16Regular /><span style={{ flex: 1, marginLeft: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t('Outlook · {name}', { name: g.name })}</span></div>
          {lists.filter(l => l.graph?.account === g.account).map(listNav)}
        </div>)}
        {lists.some(l => l.owner) && <>
          <div className={nv.section}>{t('Mit mir geteilt')}</div>
          {lists.filter(l => l.owner).map(listNav)}
        </>}
        <div style={{ flex: 1, minHeight: 24 }} />
        </div>
      </SidePane>
      <div className={s.column}>
      <div className={s.panes}>
      <div className={mergeClasses(s.main, p3 && s.mid)} style={p3 && listW.width ? { width: listW.width } : undefined} ref={mainRef} tabIndex={0} aria-label={t('Aufgaben')} onKeyDown={onListKey}
        onClick={e => { if (e.target === e.currentTarget) ms.clear() }}
        onContextMenu={e => { if (!(e.target as HTMLElement).closest('input, textarea, a')) cm.open(e, { kind: 'main' }) }}>
        {p3 ? (clipOn && <SearchBox placeholder={t('Aufgaben durchsuchen')} aria-label={t('Aufgaben durchsuchen')} value={search} onChange={(_, d) => setSearch(d.value)} style={{ width: '100%' }}
              onKeyDown={e => {
                if (e.key === 'Escape') { e.stopPropagation(); setSearch(''); mainRef.current?.focus() }
                else if (e.key === 'ArrowDown' && order.length) { e.preventDefault(); mainRef.current?.focus(); ms.step(1, false) }
              }} />)
        : !clipOn ? <Text size={700} weight="semibold">{viewTitle}</Text> : (
          // Suche über alle Listen (taskclip): immer an derselben Stelle, Esc leert, Pfeil nach unten geht in die Liste
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {/* Ohne minWidth 0: Ist die Zeile zu schmal (Handy), rückt das Suchfeld in die nächste Zeile statt über die Überschrift */}
            <Text size={700} weight="semibold" style={{ flex: '1 1 auto', overflowWrap: 'break-word', maxWidth: '100%' }}>{searching ? t('Suchergebnisse') : viewTitle}</Text>
            <SearchBox placeholder={t('Aufgaben durchsuchen')} aria-label={t('Aufgaben durchsuchen')} value={search} onChange={(_, d) => setSearch(d.value)} style={{ width: 260, maxWidth: '100%' }}
              onKeyDown={e => {
                if (e.key === 'Escape') { e.stopPropagation(); setSearch(''); mainRef.current?.focus() }
                else if (e.key === 'ArrowDown' && order.length) { e.preventDefault(); mainRef.current?.focus(); ms.step(1, false) }
              }} />
          </div>
        )}
        {view === 'today' && !searching && <Text style={{ color: tokens.colorNeutralForeground3 }}>{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Text>}
        {view === 'mail' && !searching && <MailFollowUps menus={linksOn} list={followUps.list} reload={followUps.load} />}
        {view === 'notizi' && !searching && <NotiziTasks menus={linksOn} list={noteTasks.list} reload={noteTasks.load} showDone={showDone} setShowDone={setShowDone} />}
        {searching && shown.length === 0 && <Text style={{ color: tokens.colorNeutralForeground3 }}>{t('Keine Aufgaben zu „{q}“.', { q: search.trim() })}</Text>}
        {curList && listType !== 'tasks' && meta && !searching && (
          <ShoppingList listId={curList.id} meta={meta} tasks={shown} showHidden={showDone} selectedId={selected?.id} inputRef={addInput} color={curList.color} canAdd={may(curList, 'create')} canWrite={may(curList, 'write')} canAll={mayAll(curList)}
            onAdd={async x => { await save({ list: curList.id, ...x }); loadMeta() }}
            onToggle={toggle} onEdit={x => { select(x) }} onContext={rowMenu} onDragStart={dragRow}
            onForget={async item => { try { await api.post(`/api/pim/lists/${curList.id}/forget`, { item }); loadMeta() } catch (e) { fail(e) } }}
            onPhoto={async (item, file) => {
              const f = new FormData(); f.append('file', file)
              try { await api.form(`/api/pim/lists/${curList.id}/photo?item=${encodeURIComponent(item)}`, f); loadMeta() } catch (e) { fail(e) }
            }}
            onPhotoRemove={async item => { try { await api.del(`/api/pim/lists/${curList.id}/photo?item=${encodeURIComponent(item)}`); loadMeta() } catch (e) { fail(e) } }} />
        )}
        {!system && listType === 'tasks' && canAdd && <form className={s.add} onSubmit={e => { e.preventDefault(); add() }}>
          <Input ref={addInput} style={{ flex: 1 }} placeholder={p3 ? t('Aufgabe hinzufügen') : t('Aufgabe hinzufügen – z. B. „Zahnarzt morgen Nachmittag“')} value={title} onChange={(_, d) => { setTitle(d.value); if (!d.value) setIgnoreDate(false) }} contentBefore={<Add20Regular />} />
          {/* Erkanntes Datum in der Eingabezeile, damit die Liste darunter nicht springt */}
          {!ignoreDate && parsed && <DateHint nd={parsed} onIgnore={() => setIgnoreDate(true)} />}
          <Button appearance="primary" type="submit" disabled={!title.trim()}>{t('Hinzufügen')}</Button>
        </form>}
        {!sysView && effType === 'tasks' && open.map(row)}
        {!sysView && effType === 'tasks' && done.length > 0 && (
          <>
            <Button appearance="subtle" className={s.doneHead} icon={showDone ? <ChevronDown20Regular /> : <ChevronRight20Regular />}
              onClick={() => setShowDone(v => !v)} aria-expanded={showDone}>{t('Erledigt {n}', { n: done.length })}</Button>
            {showDone && done.map(row)}
          </>
        )}
        {/* Erste Ansicht wie in den anderen Bereichen, solange es noch keine einzige Aufgabe gibt */}
        {!p3 && loaded && tasks.length === 0 && !searching && !sysView && effType === 'tasks' && (
          <EmptyState icon={<TaskListLtr24Regular />} title={t('Noch keine Aufgaben')}
            text={t('Trage oben eine Aufgabe ein. Ein Datum wie „morgen Nachmittag“ erkennt dmOffice von selbst.')}
            action={{ label: t('Neue Aufgabe'), icon: <TaskListAdd20Regular />, onClick: newTask }} />
        )}
      </div>
      {!p3 && selected && detailW.handle('left')}
      {(!p3 || mobile) && selected && (
        <TaskDetail onContext={linksOn ? e => rowMenu(e, selected) : undefined} width={p3 ? undefined : detailW.width} key={selected.id + '|' + selected.etag} task={selected} lists={lists} sections={selected.list === view ? meta?.sections : undefined} check={listType === 'check'} me={mineIn(selected.list)} canDelete={mayIn(selected.list, 'delete')} onClose={() => { select(null) }} dirtyRef={detailDirty}
          onSave={async x => { if (await save(x)) setSelected(null) }} onDelete={() => remove(selected)} />
      )}
      {/* Rechts immer der Inhaltsbereich: gewählte Aufgabe, erste Ansicht oder Hinweis */}
      {/* [feature:panes3] */}
      {p3 && listW.handle('right')}
      {p3 && !mobile && <div className={s.right}>
        {selected ? <TaskDetail fill onContext={linksOn ? e => rowMenu(e, selected) : undefined} key={selected.id + '|' + selected.etag} task={selected} lists={lists} sections={selected.list === view ? meta?.sections : undefined} check={listType === 'check'} me={mineIn(selected.list)} canDelete={mayIn(selected.list, 'delete')} onClose={() => { select(null) }} dirtyRef={detailDirty}
            onSave={async x => { if (await save(x)) setSelected(null) }} onDelete={() => remove(selected)} />
          : loaded && tasks.length === 0 && !searching && !sysView && effType === 'tasks'
            ? <EmptyState icon={<TaskListLtr24Regular />} title={t('Noch keine Aufgaben')}
                text={t('Trage oben eine Aufgabe ein. Ein Datum wie „morgen Nachmittag“ erkennt dmOffice von selbst.')}
                action={{ label: t('Neue Aufgabe'), icon: <TaskListAdd20Regular />, onClick: newTask }} />
          : !sysView && <Text className={s.hint}>{picked.length > 1 ? t('{n} Aufgaben ausgewählt', { n: picked.length }) : t('Wähle eine Aufgabe aus.')}</Text>}
      </div>}
      {/* [/feature:panes3] */}
      </div>
      </div>
      <ContextMenu at={cm.ctx?.at} onClose={cm.close}>{ctxMenu()}</ContextMenu>
      {shareDialog && <ShareDialog list={shareDialog} onClose={c => { setShareDialog(null); if (c) loadLists() }} />}
      {sectionsDialog && curList && meta && (
        <SectionsDialog sections={meta.sections} check={listType === 'check'} onClose={async v => { setSectionsDialog(false); if (v) await setListMeta(curList.id, { sections: v }) }} />
      )}
      {importDialog && curList && <ImportDialog listId={curList.id} onClose={c => { setImportDialog(false); if (c) loadMeta() }} />}
      {listDialog && <CollectionDialog kind="calendars" tasks collection={listDialog === 'new' ? null : listDialog} onClose={c => { setListDialog(null); if (c) loadLists() }} />}
      </div>
    </div>
  )
}

function TaskDetail({ task, lists, sections, check, me, onSave, onClose, onDelete, width, dirtyRef, fill, onContext, canDelete,
}: {
  /** Löschen und in eine andere Liste verschieben */
  canDelete: boolean
  task: Task; lists: Collection[]; sections?: string[]; check?: boolean; me: string[]; onSave: (x: any) => void; onClose: () => void; onDelete: () => void
  width?: number
  /** Rechtsklick außerhalb der Felder: Menü der Aufgabe */
  onContext?: (e: React.MouseEvent) => void
  /** Als Inhaltsbereich rechts (panes3): volle Breite, ohne Kopfzeile mit „Schließen“ */
  fill?: boolean
  /** true, sobald etwas geändert ist - für die Rückfrage beim Verlassen */
  dirtyRef: React.MutableRefObject<boolean>
}) {
  const s = useStyles()
  // Einkaufs-/Checkliste: Titel aus Menge, Einheit und Artikel
  const typed = !!sections
  const [cur, setCur] = useState(() => typed ? { ...task, ...itemOf(task), section: task.section ?? '' } : task)
  const [moveTo, setMoveTo] = useState(task.list)
  const set = (p: Partial<Task>) => setCur(x => ({ ...x, ...p }))
  const [start] = useState(() => JSON.stringify(cur))
  const [allDay] = useState(() => !dueClock(task))
  dirtyRef.current = JSON.stringify(cur) !== start || moveTo !== task.list
  useEffect(() => () => { dirtyRef.current = false }, [dirtyRef])
  // Zugewiesen an (Version 2): die Leute der Liste - nur bei geteilten Listen gibt es mehr als einen
  const [people, setPeople] = useState<{ id: string; login: string; displayName: string }[]>([])
  useEffect(() => { api.get<{ id: string; login: string; displayName: string }[]>(`/api/pim/lists/${moveTo}/people?roles=1`).then(setPeople).catch(() => setPeople([])) }, [moveTo])
  const multi = false, together = false, locked = false
  const targets = lists.filter(l => l.id === task.list || canDelete && may(l, 'create'))
  return (
    <div className={mergeClasses(s.detail, fill && s.fill)} style={width ? { width } : undefined}
      onContextMenu={e => { if (onContext && !(e.target as HTMLElement).closest('input, textarea') && !window.getSelection()?.toString()) onContext(e) }}>
      {!fill && <div style={{ display: 'flex', alignItems: 'center' }}>
        <Text weight="semibold" style={{ flex: 1 }}>{t('Aufgabe')}</Text>
        <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={onClose} aria-label={t('Schließen')} />
      </div>}
      {typed ? <>
        <Field label={t('Artikel')}><Input readOnly={locked} value={cur.item ?? ''} onChange={(_, d) => set({ item: d.value })} /></Field>
        <div style={{ display: 'flex', gap: 8 }}>
          <Field label={t('Menge')} style={{ flex: 1 }}><Input readOnly={locked} value={cur.qty ?? ''} onChange={(_, d) => set({ qty: d.value })} /></Field>
          <Field label={t('Einheit')} style={{ flex: 1 }}><Input readOnly={locked} value={cur.unit ?? ''} onChange={(_, d) => set({ unit: d.value })} placeholder="kg, l, Stk …" /></Field>
        </div>
        <Field label={sectionWords(!!check).one}>
          <Dropdown disabled={locked} value={cur.section ? sectionLabel(cur.section) : sectionWords(!!check).none} selectedOptions={[cur.section ?? '']} onOptionSelect={(_, d) => set({ section: d.optionValue ?? '' })}>
            <Option value="" text={sectionWords(!!check).none}>{sectionWords(!!check).none}</Option>
            {sections!.map(x => <Option key={x} value={x}>{sectionLabel(x)}</Option>)}
          </Dropdown>
        </Field>
      </> : <Field label={t('Titel')}><Input readOnly={locked} value={cur.title} onChange={(_, d) => set({ title: d.value })} /></Field>}
      {!typed && <Field label={t('Fällig')}><Input type="date" readOnly={locked} value={cur.due ? dueDay(cur.due) : ''} onChange={(_, d) => set(makeDue(d.value, dueClock(cur)))} /></Field>}
      {/* Mit Uhrzeit eingetragen („morgen um 9“): Sie bleibt beim Ändern des Tages stehen, geleert gilt der ganze Tag */}
      {!typed && !!cur.due && !allDay && <Field label={t('Uhrzeit')}><Input type="time" readOnly={locked} value={dueClock(cur)} onChange={(_, d) => set(makeDue(dueDay(cur.due!), d.value))} /></Field>}
      {!typed && <Field label={t('Priorität')}>
        <Dropdown disabled={locked} value={cur.priority === 0 ? t('Keine') : cur.priority <= 4 ? t('Hoch') : cur.priority === 5 ? t('Mittel') : t('Niedrig')}
          selectedOptions={[String(cur.priority)]} onOptionSelect={(_, d) => set({ priority: Number(d.optionValue) })}>
          <Option value="0">{t('Keine')}</Option><Option value="1">{t('Hoch')}</Option><Option value="5">{t('Mittel')}</Option><Option value="9">{t('Niedrig')}</Option>
        </Dropdown>
      </Field>}
      {!multi && !typed && (people.length > 1 || cur.assignee) && <Field label={t('Zugewiesen an')}>
        {featureOn('filterpick') ? <FilterSelect value={cur.assignee ?? ''} none={t('Niemandem')} unknown="…" onChange={v => set({ assignee: v })}
          items={people.map(p => ({ id: p.id, label: me.includes(p.id) ? t('Mir') : p.displayName }))} /> :
        <Dropdown value={cur.assignee ? (me.includes(cur.assignee) ? t('Mir') : people.find(p => p.id === cur.assignee)?.displayName ?? '…') : t('Niemandem')}
          selectedOptions={[cur.assignee ?? '']} onOptionSelect={(_, d) => set({ assignee: d.optionValue || '' })}>
          <Option value="">{t('Niemandem')}</Option>
          {people.map(p => <Option key={p.id} value={p.id}>{me.includes(p.id) ? t('Mir') : p.displayName}</Option>)}
        </Dropdown>}
      </Field>}
      <Switch label={together ? t('Für alle erledigt') : t('Erledigt')} checked={cur.completed} disabled={locked} onChange={(_, d) => set({ completed: d.checked })} />
      <Field label={t('Liste')}>
        {targets.length < 2 || locked ? <Input readOnly value={lists.find(l => l.id === moveTo)?.name ?? ''} /> :
        featureOn('filterpick') ? <FilterSelect value={String(moveTo)} onChange={v => setMoveTo(Number(v))} items={targets.map(l => ({ id: String(l.id), label: l.name }))} /> :
        <Dropdown value={lists.find(l => l.id === moveTo)?.name ?? ''} selectedOptions={[String(moveTo)]} onOptionSelect={(_, d) => setMoveTo(Number(d.optionValue))}>
          {targets.map(l => <Option key={l.id} value={String(l.id)}>{l.name}</Option>)}
        </Dropdown>}
      </Field>
      <Field label={t('Notiz')}><Textarea readOnly={locked} value={cur.description ?? ''} onChange={(_, d) => set({ description: d.value })} rows={8} resize="vertical" /></Field>
      <div style={{ display: 'flex', gap: 8 }}>
        {!locked && <Button appearance="primary" onClick={() => onSave({
          ...cur, moveTo: moveTo !== task.list ? moveTo : undefined,
          ...(typed ? { title: composeItem({ qty: cur.qty ?? '', unit: cur.unit ?? '', item: cur.item ?? '' }) || cur.title } : {}),
        })}>{t('Speichern')}</Button>}
        {canDelete && <Button icon={<Delete20Regular />} onClick={async () => { if (await askConfirm('', t('Aufgabe löschen?'), t('Löschen'))) onDelete() }}>{t('Löschen')}</Button>}
      </div>
      <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Angelegt {date}', { date: fmtStamp(cur.created) })}</Text>
    </div>
  )
}

/** Abteilungen (Einkauf) bzw. Kategorien (Checkliste) in der gewuenschten Reihenfolge: ziehen oder mit den Pfeilen verschieben. */
function SectionsDialog({ sections, check, onClose }: { sections: string[]; check: boolean; onClose: (v: string[] | null) => void }) {
  const s = useStyles()
  const words = sectionWords(check)
  const [rows, setRows] = useState(() => sections.map((name, i) => ({ id: i, name: sectionLabel(name) })))
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const [grab, setGrab] = useState<number | null>(null)   // nur am Griff ziehen, damit man im Feld Text markieren kann
  const [added, setAdded] = useState('')
  const nextId = useRef(sections.length)
  const dirty = added.trim() !== '' || rows.length !== sections.length || rows.some((r, i) => sectionStored(r.name) !== sections[i])
  const askClose = async () => { if (!dirty || await askConfirm('', t('Änderungen verwerfen?'), t('Verwerfen'))) onClose(null) }
  const move = (from: number, to: number) => setRows(r => {
    if (to < 0 || to >= r.length || from === to) return r
    const x = [...r]; const [it] = x.splice(from, 1); x.splice(to, 0, it); return x
  })
  const add = () => {
    const name = added.trim()
    if (!name) return
    setRows(r => [...r, { id: nextId.current++, name }]); setAdded('')
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) askClose() }}>
      <DialogSurface style={{ maxWidth: 440 }}>
        <DialogBody>
          <DialogTitle>{words.many}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Text>{words.intro}</Text>
            <div className={s.sections}>
            {rows.length > 0 && <div className={s.sectionRows}>
              {rows.map((r, i) => (
                <div key={r.id} draggable={grab === r.id}
                  onDragStart={e => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.name) }}
                  onDragOver={e => { if (drag === null) return; e.preventDefault(); setOver(i) }}
                  onDrop={e => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null) }}
                  onDragEnd={() => { setDrag(null); setOver(null); setGrab(null) }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 4, padding: '2px 4px 2px 8px', flexShrink: 0, opacity: drag === i ? 0.4 : 1,
                    // Einfügestelle beim Ziehen: Linie oben oder unten (als Schatten, die Trennlinie zwischen den Zeilen bleibt)
                    boxShadow: over === i && drag !== null && drag !== i ? `inset 0 ${drag > i ? 2 : -2}px 0 ${tokens.colorBrandStroke1}` : undefined,
                  }}>
                  <ReOrderDotsVertical20Regular style={{ color: tokens.colorNeutralForeground3, flexShrink: 0, cursor: 'grab' }}
                    onMouseDown={() => setGrab(r.id)} onMouseUp={() => setGrab(null)} />
                  <Input appearance="underline" value={r.name} style={{ flex: 1, minWidth: 0 }}
                    onChange={(_, d) => setRows(x => x.map(y => y.id === r.id ? { ...y, name: d.value } : y))} />
                  <Button appearance="subtle" size="small" icon={<ArrowUp20Regular />} title={t('Nach oben')} disabled={i === 0} onClick={() => move(i, i - 1)} />
                  <Button appearance="subtle" size="small" icon={<ArrowDown20Regular />} title={t('Nach unten')} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} />
                  <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} title={t('Entfernen')} onClick={() => setRows(x => x.filter(y => y.id !== r.id))} />
                </div>
              ))}
            </div>}
            <div className={s.sectionAdd}>
              <Input value={added} placeholder={words.add} style={{ flex: 1 }} onChange={(_, d) => setAdded(d.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
              <Button icon={<Add20Regular />} disabled={!added.trim()} onClick={add}>{t('Hinzufügen')}</Button>
            </div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => onClose(null)}>{t('Abbrechen')}</Button>
            <Button appearance="primary" onClick={() => onClose([...rows.map(r => r.name), added].map(x => sectionStored(x.trim())).filter(Boolean))}>{t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/** Vorschläge aus AnyList (kopiertes HTML der Vorschlagsliste) oder einer einfachen Liste übernehmen. */
function ImportDialog({ listId, onClose }: { listId: number; onClose: (changed: boolean) => void }) {
  const { fail } = useApp()
  const [text, setText] = useState('')
  const [check, setCheck] = useState<{ found: number; added: number; sample: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (apply: boolean) => {
    setBusy(true)
    try {
      const r = await api.post<{ found: number; added: number; sample: string[] }>(`/api/pim/lists/${listId}/import`, { text, apply })
      if (apply) onClose(r.added > 0); else setCheck(r)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={async (_, d) => { if (!d.open && (!text.trim() || await askConfirm('', t('Eingaben verwerfen?'), t('Verwerfen')))) onClose(false) }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{t('Vorschläge importieren')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Text>{t('Einen Eintrag je Zeile einfügen – oder aus AnyList im Browser die Vorschlagsliste als HTML kopieren und hier einfügen. Die Einträge erscheinen beim Tippen als Vorschlag, auf die Liste selbst kommt nichts.')}</Text>
            <Textarea value={text} onChange={(_, d) => { setText(d.value); setCheck(null) }} rows={12} resize="vertical" />
            {check && (check.found === 0
              ? <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{t('Keine Einträge gefunden.')}</Text>
              : <Text>{t('{found} Einträge gefunden, davon {added} neu. Zum Beispiel: {sample}', { found: String(check.found), added: String(check.added), sample: check.sample.join(', ') })}</Text>)}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => onClose(false)}>{t('Abbrechen')}</Button>
            {check && check.added > 0
              ? <Button appearance="primary" disabled={busy} onClick={() => run(true)}>{t('{n} übernehmen', { n: String(check.added) })}</Button>
              : <Button appearance="primary" disabled={busy || !text.trim()} onClick={() => run(false)}>{t('Prüfen')}</Button>}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
