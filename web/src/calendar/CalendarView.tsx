import { PlaceMenu } from '../shell/PlaceMenu' // [feature:moduleplaces]
import { inviteNotice, type Sent } from './inviteNotice'
import { openAsTable, tableSourcesOn } from '../office/sources/open' // [feature:dmtable]
import { Table20Regular } from '@fluentui/react-icons' // [feature:dmtable]
import { saveUrl } from '../shell/browser'
import { canSendToChat, sendToChat } from '../chat/SendToChat'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import listPlugin from '@fullcalendar/list'
import interactionPlugin from '@fullcalendar/interaction'
import deLocale from '@fullcalendar/core/locales/de'
import enGbLocale from '@fullcalendar/core/locales/en-gb'
import type { DateSelectArg, EventClickArg, EventDropArg, EventInput as FcEvent } from '@fullcalendar/core'
import type { EventResizeDoneArg } from '@fullcalendar/interaction'
import { fmtTime, fmtStamp } from '../shell/hooks'
import {
  Button, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, SearchBox, Text, Toolbar, ToolbarButton, Tooltip,
  makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import {
  ChevronLeft20Regular, ChevronRight20Regular, CalendarToday20Regular, CalendarAdd20Regular, TaskListSquareLtr16Regular, Rss20Regular, Rss16Regular,
  CalendarDay20Regular, CalendarWorkWeek20Regular, CalendarWeekNumbers20Regular, CalendarMonth20Regular, CalendarAgenda20Regular, CalendarLtr20Regular,
  PanelLeft20Regular, Settings20Regular, TaskListLtr20Regular, Clock20Regular, CalendarWeekStart20Regular,
  Mail20Regular, Search20Regular, TaskListAdd20Regular,
  MoreHorizontal16Regular, Open20Regular, Edit20Regular, Rename20Regular, ArrowImport20Regular, ArrowExport20Regular, Delete20Regular,
  ArrowSync20Regular, Eye20Regular, CheckmarkCircle20Regular, CalendarEmpty20Regular, People16Regular, People20Regular, PersonDelete20Regular, ChevronDown16Regular, ChevronRight16Regular,
  Chat20Regular, Cloud16Regular, Cloud20Regular, Copy20Regular, Cut20Regular, ClipboardPaste20Regular, Alert20Regular,
} from '@fluentui/react-icons'
import { clearEventClip, durationOf, placeEvent, setEventClip, useEventClip } from './eventClip'
import { ColorMenu, ContextMenu, TargetMenu, askChoice, askConfirm, askText, isTyping, useContextMenu } from '../shell/context'
import { graphAccounts, graphTitle, isTeams } from './graph'
import { useNavStyles } from '../shell/nav'
import { RibbonButton, RibbonDivider, RibbonHeader, RibbonSlot, useSidePane } from '../shell/Ribbon'
import { SidePane, useIsMobile } from '../shell/mobile'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Account, api, ApiError, CalEvent, canLeaveShared, Collection, featureOn, may, q, Task } from '../api'
import { CalendarSearch } from './CalendarSearch'
import { useApp } from '../App'
import { defaultReminderOf, usePrefs } from '../prefs'
import { EVENT_RESTORED, EventDialog, EventDraft, askScope, restoreEvent } from './EventDialog'
import { CollectionDialog, importDetail, importInto, removeCollection } from './CollectionDialog'
import { SharedRemindDialog } from './ReminderEditor'
import { SubscribeDialog } from './SubscribeDialog'
import { SUBSCRIBE_EVENT, takeSubscribe } from './handoff'
import { ShareDialog } from './ShareDialog'
import { artOf } from './arts'
import { CALENDAR_KINDS, inNormalViews, kindOf } from './kinds'
import { lang, locale, t } from '../i18n'
import { goPim, usePimLink, writeMail } from '../shell/pimLinks'
import { EventCreate, PlaceItem, TaskCreate } from './links'
import { deletePath, deleteTarget, resaveBody } from './series'
import { copyText } from '../shell/browser'

const useStyles = makeStyles({
  outer: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
  root: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0, position: 'relative' },
  side: { width: '240px', flexShrink: 0, borderRight: `1px solid ${tokens.colorNeutralStroke2}` },
  main: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 },
  bar: { borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, padding: '4px 8px', gap: '4px' },
  title: { fontSize: '18px', fontWeight: 600, marginLeft: '8px', marginRight: 'auto' },
  cal: {
    flex: 1, minHeight: 0, padding: '0 8px 8px',
    // Lange Titel: in Zeilen-Ansichten mit „…“ kürzen, in Spalten und Liste umbrechen statt abschneiden
    '& .fc-daygrid-event .fc-event-title': { overflow: 'hidden', textOverflow: 'ellipsis' },
    '& .fc-timegrid-event .fc-event-title': { overflowWrap: 'anywhere' },
    '& .fc-list-event-title': { overflowWrap: 'anywhere' },
  },
  mini: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '1px', fontSize: '12px', textAlign: 'center' },
  miniDay: { padding: '4px 0', borderRadius: '50%', cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  miniHead: { color: tokens.colorNeutralForeground3, padding: '2px 0' },
  miniToday: { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand, ':hover': { backgroundColor: tokens.colorBrandBackgroundHover } },
  miniOther: { color: tokens.colorNeutralForeground4 },
})

const views = [
  { key: 'timeGridDay', label: t('Tag'), icon: <CalendarDay20Regular /> },
  { key: 'timeGridWorkWeek', label: t('Arbeits­woche'), icon: <CalendarWorkWeek20Regular /> },
  { key: 'timeGridWeek', label: t('Woche'), icon: <CalendarWeekStart20Regular /> },
  { key: 'dayGridMonth', label: t('Monat'), icon: <CalendarMonth20Regular /> },
  { key: 'listMonth', label: t('Liste'), icon: <CalendarAgenda20Regular /> },
]

const HIDDEN = 'dmoffice.calendars.hidden'
const COLLAPSED = 'dmoffice.calendars.collapsed'
const PLAN = 'dmoffice.calendar.plan'
// Sprache von FullCalendar folgt der Oberflaeche; Wochenbeginn usw. setzen die Einstellungen darueber
const fcLocale = lang === 'en' ? enGbLocale : deLocale

export default function CalendarView() {
  const s = useStyles()
  const { fail, notify, undoable, me } = useApp()
  const fc = useRef<FullCalendar>(null)
  const { prefs, update } = usePrefs()
  const [sidePane, toggleSide, closeSide] = useSidePane('calendar')
  // Handy: eigene Ansicht merken (Standard Tag) - die Arbeitswoche passt nicht auf die schmale Breite
  const mobile = useIsMobile()
  const viewKey = mobile ? 'dmoffice.calendar.view.mobile' : 'dmoffice.calendar.view'
  const [calendars, setCalendars] = useState<Collection[]>([])
  const [hidden, setHidden] = useState<number[]>(() => { try { return JSON.parse(localStorage.getItem(HIDDEN) || '[]') } catch { return [] } })
  const [collapsed, setCollapsed] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(COLLAPSED) || '[]') } catch { return [] } })
  const [view, setView] = useState(() => localStorage.getItem(viewKey) || (mobile ? 'timeGridDay' : 'timeGridWorkWeek'))
  const [title, setTitle] = useState('')
  const [draft, setDraftState] = useState<EventDraft | null>(null)
  // Auslösendes Element merken: nach dem Schließen (auch per Esc) bekommt es den Fokus zurück
  const opener = useRef<HTMLElement | null>(null)
  const setDraft = (x: EventDraft | null) => {
    if (x && !draft) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setDraftState(x)
  }
  const closeDraft = () => {
    const el = opener.current
    opener.current = null
    setDraftState(null)
    requestAnimationFrame(() => { if (el?.isConnected && (document.activeElement === document.body || !document.activeElement)) el.focus() })
  }
  // Terminsuche: solange etwas eingetippt ist, steht die Trefferliste statt des Kalenders da
  const [search, setSearch] = useState('')
  const searching = featureOn('calsearch') && search.trim().length > 0
  // Nach dem Speichern eines Termins aus der Suche: Trefferliste neu laden
  const [reloadSearch, setReloadSearch] = useState(0)
  const [editColl, setEditColl] = useState<Collection | 'new' | null>(null)
  // Geteilter Kalender: Standard-Erinnerung des Besitzers ansehen (calremdefault)
  const [sharedRemind, setSharedRemind] = useState<Collection | null>(null)
  const [newKind, setNewKind] = useState<string | undefined>()
  const [subscribe, setSubscribe] = useState<Collection | 'new' | null>(null)
  // Kalender-Abo aus einem Link (webcal:, webcals:): Dialog mit vorausgefüllter Adresse
  const [subscribeUrl, setSubscribeUrl] = useState<string | undefined>()
  useEffect(() => {
    const check = () => {
      const url = takeSubscribe()
      if (url) { setSubscribeUrl(url); setSubscribe('new') }
    }
    check()
    window.addEventListener('hashchange', check)
    window.addEventListener(SUBSCRIBE_EVENT, check)
    return () => { window.removeEventListener('hashchange', check); window.removeEventListener(SUBSCRIBE_EVENT, check) }
  }, [])
  // Planungsansicht einer Kalenderart (z. B. "meal" = Essensplan) statt der normalen Kalenderansicht; null: normale Ansicht
  const [plan, setPlan] = useState<string | null>(() => localStorage.getItem(PLAN) || (localStorage.getItem('dmoffice.calendar.meal') === '1' ? 'meal' : null))
  const togglePlan = (key: string) => setPlan(p => { const n = p === key ? null : key; try { localStorage.setItem(PLAN, n ?? ''); localStorage.removeItem('dmoffice.calendar.meal') } catch { /* egal */ } return n })
  const planKind = CALENDAR_KINDS.find(k => k.key === plan && k.plan)
  const [planSlot, setPlanSlot] = useState<HTMLElement | null>(null)
  // Knöpfe der Suchergebnisse (Mehrfachauswahl, calbulkremind)
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null)
  const toggleGroup = (key: string) => setCollapsed(l => { const n = l.includes(key) ? l.filter(x => x !== key) : [...l, key]; try { localStorage.setItem(COLLAPSED, JSON.stringify(n)) } catch { /* egal */ } return n })
  const [shareColl, setShareColl] = useState<Collection | null>(null)
  const refreshSub = async (c: Collection) => {
    try {
      const r = await api.post<{ count: number }>(`/api/pim/subscriptions/${c.id}/refresh`)
      notify(t('Aktualisiert'), r.count >= 0 ? (r.count === 1 ? t('1 Termin') : t('{n} Termine', { n: r.count })) : undefined)
      loadCalendars()
    } catch (e) { fail(e); loadCalendars() }
  }
  const endSub = async (c: Collection) => {
    if (!await askConfirm('', t('Abo „{name}“ beenden? Die Termine verschwinden aus dem Kalender.', { name: c.name }))) return
    try { await api.del(`/api/pim/collections/${c.id}`); loadCalendars() } catch (e) { fail(e) }
  }
  const [miniMonth, setMiniMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const importInput = useRef<HTMLInputElement>(null)
  const importTarget = useRef<number>(0)

  const [taskLists, setTaskLists] = useState<Collection[]>([])
  const showTasks = prefs.calendarTasks ?? true
  // Erst nach dem Laden ist „kein eigener Kalender“ eine Aussage
  const calsLoaded = useRef(false)
  const [calsReady, setCalsReady] = useState(false)
  const loadCalendars = useCallback(() =>
    api.get<Collection[]>('/api/pim/collections/calendars').then(list => {
      calsLoaded.current = true; setCalsReady(true)
      setCalendars(list.filter(c => c.components.includes('VEVENT')))
      setTaskLists(list.filter(c => c.components.includes('VTODO')))
    }).catch(fail), [fail])
  useEffect(() => { loadCalendars() }, [loadCalendars])
  // Mailkonto hinzugefügt, geändert oder entfernt, Microsoft-Abgleich verbunden oder getrennt: Kalenderliste neu
  useEffect(() => {
    const events = ['dmoffice:pim-collections', 'dmoffice:mailaccounts']
    events.forEach(e => window.addEventListener(e, loadCalendars))
    return () => events.forEach(e => window.removeEventListener(e, loadCalendars))
  }, [loadCalendars])

  // Eigene Adressen (Mailkonten und die interne): Teilnehmer ausser mir bekommen Änderungen und Absagen
  const [mailAccounts, setMailAccounts] = useState<Account[]>([])
  useEffect(() => {
    const loadAccounts = () => { api.get<Account[]>('/api/mail/accounts').then(setMailAccounts).catch(() => {}) }
    loadAccounts()
    window.addEventListener('dmoffice:mailaccounts', loadAccounts)
    return () => window.removeEventListener('dmoffice:mailaccounts', loadAccounts)
  }, [])
  /** Zahl der Teilnehmer, die bei Änderungen dieses Termins benachrichtigt werden (nur eigene Termine, wie im Termin-Dialog) */
  const myAddresses = () => [...mailAccounts.map(a => a.email.toLowerCase()), `${me.login.toLowerCase()}@dmoffice.intern`]
  const invitees = (e: CalEvent) => {
    const c = calendars.find(x => x.id === e.calendar)
    if (!c || c.owner || c.subscription) return 0
    const mine = myAddresses()
    if (e.organizer && !mine.includes(e.organizer.toLowerCase())) return 0
    return (e.attendees ?? []).filter(a => !mine.includes(a.email.toLowerCase())).length
  }
  /** Vor dem Verschieben eines Termins mit Teilnehmern: benachrichtigen? true/false, null: abgebrochen */
  const askNotify = async (e: CalEvent): Promise<boolean | null> => {
    const n = invitees(e)
    if (!n) return true
    const r = await askChoice(t('Teilnehmer benachrichtigen?'),
      n === 1 ? t('Der Termin hat 1 Teilnehmer. Soll er die neue Zeit bekommen?') : t('Der Termin hat {n} Teilnehmer. Sollen sie die neue Zeit bekommen?', { n }),
      { value: 'send', label: t('Senden') }, { value: 'skip', label: t('Nicht senden') })
    return r == null ? null : r === 'send'
  }
  const sentNotice = (r: Sent | undefined) => {
    if (r?.error) notify(r.error, undefined, 'warning')
    else { const [what, more] = inviteNotice(r); if (what) notify(what, more) }
  }

  const refetch = () => fc.current?.getApi().refetchEvents()
  // Zurück aus einem anderen Bereich: Im Chat kann ein Termin zugesagt, woanders ein Kalender geteilt worden sein
  useEffect(() => {
    const here = () => /^#\/?calendar/.test(location.hash)
    let was = here()
    const on = () => {
      const now = here()
      if (now && !was) loadCalendars() // die Termine folgen den Kalendern
      was = now
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [loadCalendars])
  useEffect(() => {
    const on = () => refetch()
    window.addEventListener(EVENT_RESTORED, on)
    return () => window.removeEventListener(EVENT_RESTORED, on)
  }, [])
  // Direkt einen Tag öffnen: #/calendar/2026-10-25 (aus der Übersicht); einen Termin: #/calendar/event/<uri>/2026-10-25
  useEffect(() => {
    const open = () => {
      const ev = location.hash.match(/^#\/calendar\/event\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/)
      if (ev) {
        history.replaceState(null, '', '#/calendar')
        const uri = decodeURIComponent(ev[1])
        const from = new Date(ev[2] + 'T00:00:00'), to = new Date(from.getTime() + 86_400_000)
        fc.current?.getApi().gotoDate(ev[2])
        api.get<CalEvent[]>('/api/pim/events?' + q({ from: from.toISOString(), to: to.toISOString() })).then(list => {
          const e = list.find(x => x.uri === uri)
          if (e) openEvent(e, new Date(e.start), new Date(e.end))
          else notify(t('Termin nicht gefunden.'), undefined, 'warning')
        }).catch(fail)
        return
      }
      const m = location.hash.match(/^#\/calendar\/(\d{4}-\d{2}-\d{2})$/)
      if (!m) return
      history.replaceState(null, '', '#/calendar')
      const cal = fc.current?.getApi()
      if (cal) { cal.gotoDate(m[1]); if (cal.view.type !== 'dayGridMonth') cal.changeView('timeGridDay') }
    }
    const h = setTimeout(open, 50)
    window.addEventListener('hashchange', open)
    return () => { clearTimeout(h); window.removeEventListener('hashchange', open) }
  }, [])
  useEffect(() => { refetch() }, [hidden, calendars, showTasks])
  // Zurück in den Kalender (anderer Tab, anderes Fenster): neu laden - Aufgaben und Termine können sich inzwischen geändert haben
  useEffect(() => {
    let last = Date.now()
    const on = () => {
      if (document.hidden || Date.now() - last < 2000) return
      last = Date.now()
      refetch()
    }
    document.addEventListener('visibilitychange', on)
    window.addEventListener('focus', on)
    return () => {
      document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on)
    }
  }, [])
  useEffect(() => { try { localStorage.setItem(HIDDEN, JSON.stringify(hidden)) } catch { /* egal */ } }, [hidden])
  const isOff = (c: Collection) => hidden.includes(c.id)

  // [feature:dmtable]
  /** Zeitraum ist vorbelegt mit dem, was der Kalender gerade zeigt; übernommen werden die eingeblendeten Kalender. */
  const asTable = () => {
    const v = fc.current?.getApi().view, day = (d: Date) => d.toLocaleDateString('sv-SE'), now = new Date()
    const from = v?.currentStart ?? new Date(now.getFullYear(), now.getMonth(), 1), end = new Date(v?.currentEnd ?? new Date(now.getFullYear(), now.getMonth() + 1, 1))
    end.setDate(end.getDate() - 1)
    const visible = calendars.filter(c => inNormalViews(c) && !isOff(c))
    openAsTable({ name: t('Termine'), range: { from: day(from), to: day(end) }, build: async range => (await import('../office/sources/areas')).eventTable(range, visible, me.id) })
  }
  // [/feature:dmtable]

  const colorOf = (id: number) => [...calendars, ...taskLists].find(c => c.id === id)?.color || '#0F6CBD'

  const fetchEvents = useCallback(async (info: { startStr: string; endStr: string; start: Date; end: Date }) => {
    const visible = calendars.filter(c => inNormalViews(c) && !isOff(c)).map(c => c.id)
    const list = visible.length
      ? await api.get<CalEvent[]>('/api/pim/events?' + q({ from: info.start.toISOString(), to: info.end.toISOString(), calendars: visible.join(',') }))
      : []
    const events = list.map<FcEvent>(e => ({
      // Art (Version 2) als Symbol vor dem Titel
      id: e.id, title: (artOf(e.categories) ? artOf(e.categories)!.icon + ' ' : '') + (e.title.trim() || t('(Ohne Titel)')), start: e.start, end: e.end, allDay: e.allDay,
      backgroundColor: colorOf(e.calendar), borderColor: colorOf(e.calendar), textColor: '#fff',
      editable: !calendars.find(c => c.id === e.calendar)?.subscription && e.canWrite !== false,
      classNames: e.busy ? [] : ['dm-free'], extendedProps: { ev: e },
    }))
    // Aufgaben mit Faelligkeit: am Faelligkeitstag, mit Kaestchen zum Abhaken
    const lists = taskLists.filter(c => !hidden.includes(c.id)).map(c => c.id)
    if (!showTasks || !lists.length) return events
    const tasks = await api.get<Task[]>('/api/pim/tasks?' + q({ lists: lists.join(',') })).catch(() => [] as Task[])
    for (const task of tasks) {
      if (!task.due) continue
      const color = colorOf(task.list)
      // Erledigt: am Tag, an dem sie erledigt wurde (nicht mehr am alten Fälligkeitstag), ganztägig und nicht verschiebbar
      const doneAt = task.completed && task.completedAt ? new Date(task.completedAt) : null
      if (doneAt) {
        const day = new Date(doneAt.getFullYear(), doneAt.getMonth(), doneAt.getDate())
        if (day < info.start || day >= info.end) continue
        events.push({
          id: 'task:' + task.id, title: task.title, allDay: true,
          start: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`,
          backgroundColor: 'transparent', borderColor: color, textColor: 'inherit', editable: false,
          classNames: ['dm-task', 'dm-task-done'], extendedProps: { task, color },
        } as FcEvent)
        continue
      }
      const due = new Date(task.due)
      if (due < info.start || due >= info.end) continue
      events.push({
        id: 'task:' + task.id, title: task.title, allDay: task.dueAllDay, start: task.dueAllDay ? task.due.slice(0, 10) : task.due,
        end: task.dueAllDay ? undefined : new Date(due.getTime() + 30 * 60000).toISOString(),
        backgroundColor: 'transparent', borderColor: color, textColor: 'inherit',
        editable: !taskLists.find(c => c.id === task.list)?.subscription && may(taskLists.find(c => c.id === task.list), 'write'),
        durationEditable: false,
        classNames: ['dm-task', task.completed ? 'dm-task-done' : ''], extendedProps: { task, color },
      } as FcEvent)
    }
    return events
  }, [calendars, taskLists, hidden, showTasks]) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Aufgabe aus dem Kalender speichern. Wurde sie inzwischen anderswo geändert (Projektplan, Aufgaben, Pukki, anderes Gerät),
   * kennt der Kalender einen alten Stand: dann die Aufgabe frisch holen (über die UID) und die Änderung darauf anwenden.
   * false: die Aufgabe gibt es nicht mehr.
   */
  const saveTask = async (task: Task, change: Partial<Task>): Promise<boolean> => {
    const body = (x: Task) => {
      const y = { ...x, ...change }
      return {
        list: y.list, uri: y.uri, etag: y.etag, title: y.title, description: y.description, due: y.due, dueAllDay: y.dueAllDay,
        priority: y.priority, completed: y.completed, percent: y.percent, categories: y.categories,
      }
    }
    try {
      await api.post('/api/pim/tasks', body(task))
      return true
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 409)) throw e
      const now = await api.get<Task[]>('/api/pim/tasks?' + q({ lists: String(task.list) })).catch(() => [] as Task[])
      const fresh = now.find(x => !!task.uid && x.uid === task.uid) ?? now.find(x => x.uri === task.uri)
      if (!fresh) return false
      await api.post('/api/pim/tasks', body(fresh))
      return true
    }
  }
  const gone = () => notify(t('Die Aufgabe gibt es nicht mehr. Der Kalender ist neu geladen.'), undefined, 'warning')

  const toggleTask = async (task: Task) => {
    try {
      if (!await saveTask(task, { completed: !task.completed, percent: task.completed ? 0 : 100 })) gone()
    } catch (e) { fail(e) }
    refetch()
  }

  // Listenansicht: zum heutigen Tag (oder dem naechsten mit Terminen) scrollen
  const calBox = useRef<HTMLDivElement>(null)
  const scrollToToday = () => setTimeout(() => {
    const api = fc.current?.getApi()
    if (!api || !api.view.type.startsWith('list')) return
    const today = new Date().toLocaleDateString('sv-SE')
    const days = Array.from(calBox.current?.querySelectorAll<HTMLElement>('.fc-list-day[data-date]') ?? [])
    const day = days.find(d => (d.dataset.date ?? '') >= today)
    if (day) day.scrollIntoView({ block: 'start' })
  }, 50)
  // Nach einem Wechsel des Zeitraums einmal scrollen, sobald die Termine da sind - nicht bei jedem Nachladen
  const wantScroll = useRef(true)
  const goToday = () => { fc.current?.getApi().today(); scrollToToday() }

  const changeView = (v: string) => {
    setView(v)
    localStorage.setItem(viewKey, v)
    fc.current?.getApi().changeView(v)
  }

  const newEvent = (start?: Date, end?: Date, allDay = false, calendar?: number, preset?: Partial<EventDraft>) => {
    const now = new Date()
    const st = start ?? new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1)
    // Nur Kalender der normalen Ansichten - ein Termin gehört nicht in den Essensplan
    const target = calendar ?? calendars.find(c => inNormalViews(c) && !isOff(c) && !c.subscription && may(c, 'create'))?.id ?? writable.find(inNormalViews)?.id
    if (target == null) {
      if (!calsLoaded.current) return
      notify(t('Es gibt keinen eigenen Kalender, in den sich ein Termin eintragen lässt. Lege zuerst einen an.'), undefined, 'warning')
      setNewKind(undefined); setEditColl('new')
      return
    }
    const pref = defaultReminderOf(prefs)
    setDraft({
      calendar: target,
      title: '', start: st, end: end ?? new Date(st.getTime() + 3600000), allDay, rRule: '', reminder: pref, busy: true,
      // calremind: Hat der Kalender einen Standard (calremdefault), gilt er; sonst die persönliche Vorgabe
      ...(featureOn('calremind') ? { reminders: featureOn('calremdefault') && calendars.find(c => c.id === target)?.remind ? null : pref == null ? [] : [{ minutes: pref }] } : {}),
      ...preset,
    })
  }
  // Termin aus einem anderen Bereich (Kontakt, E-Mail, Aufgabe, Notiz): erst, wenn kein anderer Termin offen ist
  usePimLink('event', calsReady && !draft, x => {
    const { start, end, allDay, calendar, ...rest } = x
    newEvent(start, end ?? (start && allDay ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1) : undefined), allDay, calendar,
      { ...rest, title: rest.title ?? '', attendees: rest.attendees?.filter(a => !myAddresses().includes(a.email.toLowerCase())) })
  })

  const onSelect = (a: DateSelectArg) => {
    newEvent(a.start, a.end, a.allDay)
    fc.current?.getApi().unselect()
  }

  const onClick = (a: EventClickArg) => {
    const task: Task | undefined = a.event.extendedProps.task
    if (task) {
      // Kaestchen hakt ab, der Rest oeffnet die Aufgaben
      if ((a.jsEvent.target as HTMLElement).closest('.dm-task-check')) toggleTask(task)
      else location.hash = '#/tasks'
      return
    }
    openEvent(a.event.extendedProps.ev, a.event.start!, a.event.end ?? a.event.start!)
  }

  // Ziehen und Groesse aendern
  // Aufgabe auf einen anderen Tag (oder eine andere Zeit) ziehen: neue Faelligkeit, alles andere bleibt
  const onMoveTask = async (a: EventDropArg | EventResizeDoneArg) => {
    const task: Task = a.event.extendedProps.task
    const start = a.event.start!
    const allDay = a.event.allDay
    try {
      if (!await saveTask(task, { due: allDay ? start.toLocaleDateString('sv-SE') : start.toISOString(), dueAllDay: allDay })) { gone(); a.revert() }
    } catch (err) { fail(err); a.revert() }
    refetch()
  }

  const onMove = async (a: EventDropArg | EventResizeDoneArg) => {
    if (a.event.extendedProps.task) return onMoveTask(a)
    const e: CalEvent = a.event.extendedProps.ev
    // Mit Strg gezogen: Kopie an der neuen Stelle, der Termin selbst bleibt (calclip)
    if (clipOn && 'oldEvent' in a && (a.jsEvent as MouseEvent | undefined)?.ctrlKey) {
      const start = a.event.start!, end = a.event.end, allDay = a.event.allDay
      a.revert()
      if (calendars.find(c => c.id === e.calendar)?.showOnly) return
      try {
        await placeEvent(e, { start, end: end ?? new Date(start.getTime() + durationOf(e)), allDay, calendar: pasteTarget(e) })
        refetch(); notify(t('Kopiert'))
      } catch (err) { fail(err) }
      return
    }
    let scope: 'series' | 'instance' = 'series'
    if (e.recurring) {
      const r = await askScope(t('Termin verschieben'))
      if (!r) { a.revert(); return }
      scope = r
    }
    const notifyPeople = await askNotify(e)
    if (notifyPeople == null) { a.revert(); return }
    const allDay = a.event.allDay
    const iso = (d: Date) => (allDay ? d.toLocaleDateString('sv-SE') : d.toISOString())
    try {
      const r = await api.post('/api/pim/events', {
        calendar: e.calendar, uri: e.uri, etag: e.etag, title: e.title, location: e.location, description: e.description,
        start: iso(a.event.start!), end: iso(a.event.end ?? new Date(a.event.start!.getTime() + (allDay ? 86400000 : 3600000))),
        allDay, reminder: e.reminder, busy: e.busy, categories: e.categories, scope, instance: e.recurrenceId, notify: notifyPeople,
      }) as { invited?: number; cancelled?: number; error?: string } | undefined
      sentNotice(r)
      refetch()
    } catch (err) { fail(err); a.revert() }
  }

  const onImport = async (file: File) => {
    try {
      const r = await importInto(importTarget.current, file)
      notify(r.added === 1 ? t('1 Termin übernommen') : t('{n} Termine übernommen', { n: r.added }), importDetail(r))
      loadCalendars()
    } catch (e) { fail(e) }
  }


  // ---------------- Kontextmenues ----------------
  type Ctx = { kind: 'cal'; c: Collection } | { kind: 'list'; c: Collection } | { kind: 'side' }
    | { kind: 'event'; e: CalEvent; start: Date; end: Date } | { kind: 'task'; task: Task }
    | { kind: 'slot'; start: Date; allDay: boolean }
  const cm = useContextMenu<Ctx>()
  // Hier lassen sich Termine eintragen; ändern und löschen richten sich nach dem Termin
  const writable = calendars.filter(c => !c.subscription && may(c, 'create'))
  const mayDrop = (e: CalEvent) => { const c = calendars.find(c => c.id === e.calendar); return !c?.subscription && may(c, 'delete') }
  // Kopieren, Ausschneiden, Einfügen von Terminen (Kennung calclip)
  const clipOn = featureOn('calclip')
  const clip = useEventClip()
  /** Kalender für eine Kopie: der des Termins, wenn beschreibbar, sonst der erste beschreibbare */
  const pasteTarget = (e: CalEvent) => {
    const targets = writable.filter(c => c.components.includes('VEVENT'))
    return (targets.find(c => c.id === e.calendar) ?? targets[0])?.id ?? e.calendar
  }
  const canCut = (e: CalEvent) => !e.recurring && mayDrop(e) && e.canWrite !== false
  /** Eingefügt an einer freien Stelle: Uhrzeit des Platzes, Dauer des Termins; ganztägig bleibt ganztägig */
  const pasteAt = async (start: Date, slotAllDay: boolean) => {
    if (!clip) return
    const e = clip.ev
    const orig = new Date(e.start)
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate())
    const from = e.allDay ? day : slotAllDay ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), orig.getHours(), orig.getMinutes()) : start
    // Im Essensplan lässt sich auch ein wiederkehrender Termin ausschneiden. Abgebrochen bleibt er in der Zwischenablage
    const scope = clip.cut && e.recurring ? await askScope(t('Termin verschieben')) : 'series'
    if (!scope) return
    const notifyPeople = clip.cut ? await askNotify(e) : true
    if (notifyPeople == null) return
    try {
      await placeEvent(e, { start: from, end: new Date(from.getTime() + durationOf(e)), allDay: e.allDay, calendar: clip.cut ? e.calendar : pasteTarget(e), move: clip.cut ? scope : undefined, notify: notifyPeople })
      if (clip.cut) clearEventClip()
      refetch(); notify(clip.cut ? t('Verschoben') : t('Eingefügt'))
    } catch (err) { fail(err) }
  }
  // Verknüpfungen mit E-Mail, Aufgaben und Notizen (Kennung pimmenus)
  const linksOn = featureOn('pimmenus')
  const hasMail = mailAccounts.length > 0
  /** Alle Beteiligten außer mir, auch der Einladende */
  const others = (e: CalEvent) => {
    const all = [...(e.attendees ?? [])]
    if (e.organizer && !all.some(a => a.email.toLowerCase() === e.organizer!.toLowerCase())) all.unshift({ email: e.organizer })
    return all.filter(a => !myAddresses().includes(a.email.toLowerCase())).map(a => ({ email: a.email, name: a.name }))
  }
  /** Folgetermin: gleiche Angaben, eine Woche später (liegt das schon zurück, in der nächsten Woche ab heute) */
  const followUp = (e: CalEvent, start: Date, end: Date) => {
    const now = new Date()
    let days = 7
    while (new Date(start.getFullYear(), start.getMonth(), start.getDate() + days, start.getHours(), start.getMinutes()) < now) days += 7
    const move = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes())
    newEvent(move(start), move(end), e.allDay, writable.find(c => c.id === e.calendar)?.id,
      { title: e.title, location: e.location, description: e.description, busy: e.busy, categories: e.categories, attendees: others(e) })
  }
  /** Neue Aufgabe an einem Tag, ohne den Kalender zu verlassen */
  const newTaskLists = taskLists.filter(c => (c.listType ?? 'tasks') === 'tasks' && !c.subscription && may(c, 'create'))
    .sort((a, b) => Number(!!a.owner) - Number(!!b.owner))
  const taskOn = async (day: Date) => {
    const title = (await askText(t('Neue Aufgabe'), '', t('Titel')))?.trim()
    if (!title) return
    const projects = new Set<number>()
    const taskList = newTaskLists.find(c => !projects.has(c.id)) ?? newTaskLists[0]
    try {
      await api.post('/api/pim/tasks', { list: taskList.id, title, due: day.toLocaleDateString('sv-SE'), dueAllDay: true, priority: 0, completed: false })
      notify(t('Aufgabe angelegt.'), taskList.name)
      refetch()
    } catch (err) { fail(err) }
  }
  const nv = useNavStyles()
  const toggleHidden = (c: Collection) => setHidden(h => h.includes(c.id) ? h.filter(x => x !== c.id) : [...h, c.id])
  // Nur diesen anzeigen: die anderen derselben Gruppe aus, andere Gruppen bleiben wie sie sind
  const onlyThis = (c: Collection) => {
    const group = kindOf(c).key
    const mine = [...calendars, ...taskLists].filter(x => (calendars.includes(x) ? kindOf(x).key : 'normal') === group).map(x => x.id)
    setHidden(h => [...h.filter(x => !mine.includes(x)), ...mine.filter(x => x !== c.id)])
  }
  const setCollection = async (c: Collection, body: { name?: string; color?: string }) => {
    try { await api.put(`/api/pim/collections/${c.id}`, body); loadCalendars() } catch (e) { fail(e) }
  }
  const renameCollection = async (c: Collection) => {
    const name = await askText(t('Umbenennen'), c.name)
    if (name && name !== c.name) setCollection(c, { name })
  }
  const leaveShared = async (c: Collection) => {
    if (!await askConfirm('', t('„{name}“ nicht mehr anzeigen? {owner} kann den Kalender wieder mit dir teilen.', { name: c.name, owner: c.owner ?? '' }))) return
    try { await api.post(`/api/pim/shares/${c.id}/leave`); setHidden(h => h.filter(x => x !== c.id)); loadCalendars() } catch (e) { fail(e) }
  }
  const deleteCollection = async (c: Collection, tasks?: boolean) => {
    // Letzter eigener Kalender bzw. letzte Aufgabenliste: in der Rückfrage sagen, dass danach erst wieder einer anzulegen ist
    const own = (x: Collection) => !x.owner && !x.subscription && !x.graph
    const asList = tasks || !c.components.includes('VEVENT')
    const last = asList
      ? taskLists.filter(own).length === 1 && taskLists.some(x => x.id === c.id)
      : calendars.filter(x => own(x) && inNormalViews(x)).length === 1 && calendars.some(x => x.id === c.id && inNormalViews(x))
    const note = !last ? undefined : asList ? t('Es ist deine letzte Aufgabenliste. Für neue Aufgaben musst du danach erst wieder eine anlegen.')
      : t('Es ist dein letzter eigener Kalender. Für neue Termine musst du danach erst wieder einen anlegen.')
    try { if (await removeCollection(c, 'calendars', tasks, note)) loadCalendars() } catch (e) { fail(e) }
  }
  const openEvent = (e: CalEvent, start: Date, end: Date) => setDraft({
    calendar: e.calendar, uri: e.uri, etag: e.etag, title: e.title, location: e.location, description: e.description,
    start, end, allDay: e.allDay, rRule: e.rRule ?? '',
    reminder: e.reminder ?? null, reminders: e.reminders, myReminders: e.myReminders, busy: e.busy, recurring: e.recurring, instance: e.recurrenceId,
    attendees: e.attendees ?? [], organizer: e.organizer ?? null, categories: e.categories,
  })
  /** Termin so speichern wie geladen, mit einer Aenderung (anderer Kalender, frei/beschaeftigt). */
  const resave = async (e: CalEvent, change: { moveTo?: number; busy?: boolean }) => {
    // In einen anderen Kalender geht immer die ganze Serie
    let scope: 'series' | 'instance' = 'series'
    if (e.recurring && change.moveTo == null) {
      const r = await askScope(t('Termin speichern'))
      if (!r) return
      scope = r
    }
    try {
      await api.post('/api/pim/events', resaveBody(e, change, scope))
      refetch()
    } catch (err) { fail(err) }
  }
  /** Kopie in einen Kalender - bei Serien nur dieses Vorkommen als einzelner Termin. */
  const copyEvent = async (e: CalEvent, start: Date, end: Date, calendar: number) => {
    const iso = (d: Date) => (e.allDay ? d.toLocaleDateString('sv-SE') : d.toISOString())
    try {
      await api.post('/api/pim/events', {
        calendar, title: e.title, location: e.location, description: e.description, start: iso(start), end: iso(end), allDay: e.allDay,
        rRule: e.recurring ? '' : e.rRule ?? '', reminder: e.reminder, busy: e.busy, categories: e.categories,
      })
      refetch()
      notify(t('Kopiert'))
    } catch (err) { fail(err) }
  }
  const deleteEvent = async (e: CalEvent) => {
    let scope: 'series' | 'instance' = 'series'
    if (e.recurring) {
      const r = await askScope(t('Termin löschen'))
      if (!r) return
      scope = r
    // Ohne Teilnehmer keine Rückfrage: danach gibt es „Rückgängig“
    } else if (invitees(e) > 0 && !await askConfirm('', t('Termin löschen? Die Teilnehmer bekommen eine Absage.'), t('Löschen'))) return
    try {
      const r = await api.del(deletePath(e.calendar, e.uri, deleteTarget(e, scope))) as Sent & { undo?: string } | undefined
      if (r?.cancelled) sentNotice(r)
      else if (r?.undo) undoable(t('Termin gelöscht'), () => restoreEvent(e.calendar, e.uri, r.undo!))
      refetch()
    } catch (err) { fail(err) }
  }
  // Rechtsklick auf einen Termin: FullCalendar zeichnet die Elemente selbst - Handler ueber eine Referenz, sonst veraltet
  const eventMenu = useRef<(ev: MouseEvent, fcEv: any) => void>(() => {})
  eventMenu.current = (ev, fcEv) => {
    const task: Task | undefined = fcEv.extendedProps.task
    if (task) { cm.open(ev, { kind: 'task', task }); return }
    const e: CalEvent = fcEv.extendedProps.ev
    cm.open(ev, { kind: 'event', e, start: fcEv.start, end: fcEv.end ?? fcEv.start })
  }
  /** Rechtsklick auf freie Flaeche im Kalender: welcher Tag, welche Uhrzeit? */
  const slotAt = (cx: number, cy: number) => {
    const els = document.elementsFromPoint(cx, cy) as HTMLElement[]
    const day = els.find(x => x.matches('.fc-timegrid-col[data-date], .fc-daygrid-day[data-date], .fc-list-day[data-date]'))
    if (!day) return null
    const [y, m, d] = day.dataset.date!.split('-').map(Number)
    const lane = day.matches('.fc-timegrid-col') ? els.find(x => x.matches('.fc-timegrid-slot-lane[data-time]')) : undefined
    const [hh, mm] = (lane?.dataset.time ?? '09:00').split(':').map(Number)
    return { start: new Date(y, m - 1, d, lane ? hh : 9, lane ? mm : 0), allDay: !lane }
  }
  const slotMenu = (ev: React.MouseEvent) => {
    if ((ev.target as HTMLElement).closest('.fc-event')) return
    const at = slotAt(ev.clientX, ev.clientY)
    if (at) cm.open(ev, { kind: 'slot', ...at })
  }
  // Mausposition für Strg+C/X/V (Termin bzw. Platz unter der Maus)
  const mouse = useRef<{ x: number; y: number } | null>(null)
  // Termin auf einen Kalender in der Seitenleiste gezogen: dorthin verschieben (mit Strg: kopieren)
  const dropOnCalendar = (a: { event: any; jsEvent: MouseEvent }) => {
    const row = (document.elementsFromPoint(a.jsEvent.clientX, a.jsEvent.clientY) as HTMLElement[]).find(x => x.dataset?.cal)
    const e: CalEvent | undefined = a.event.extendedProps.ev
    if (!row || !e) return
    const target = Number(row.dataset.cal)
    if (target === e.calendar || !writable.some(c => c.id === target)) return
    if (a.jsEvent.ctrlKey) { if (!calendars.find(c => c.id === e.calendar)?.showOnly) copyEvent(e, a.event.start, a.event.end ?? a.event.start, target) }
    else if (mayDrop(e) && e.canWrite !== false) resave(e, { moveTo: target })
  }
  const isShownDay = (d: Date) => view === 'timeGridDay' && !searching && !planKind && fc.current?.getApi().getDate().toDateString() === d.toDateString()
  const goDay = (d: Date) => { setSearch(''); if (plan) togglePlan(plan); changeView('timeGridDay'); fc.current?.getApi().gotoDate(d) }

  // Tastatur wie in Outlook: Strg+N neuer Termin, Bild auf/ab blaettert, Strg+Alt+1..5 Ansicht
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ausgeblendet (anderer Bereich aktiv): nicht reagieren
      if (!location.hash.startsWith('#/calendar')) return
      if (isTyping(e) || draft || editColl || subscribe || cm.ctx) return
      const cal = fc.current?.getApi()
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newEvent() }
      else if (e.key === 'PageDown') { e.preventDefault(); cal?.next() }
      else if (e.key === 'PageUp') { e.preventDefault(); cal?.prev() }
      else if (e.ctrlKey && e.altKey && /^[1-5]$/.test(e.key)) { e.preventDefault(); changeView(views[Number(e.key) - 1].key) }
      else if (clipOn && e.ctrlKey && !e.altKey && !e.shiftKey && ['c', 'x', 'v'].includes(e.key.toLowerCase()) && mouse.current) {
        // Strg+C/X auf dem Termin unter der Maus, Strg+V an der freien Stelle unter der Maus
        const els = document.elementsFromPoint(mouse.current.x, mouse.current.y) as HTMLElement[]
        const fcEl = els.find(el => el.classList?.contains('fc-event')) as (HTMLElement & { fcEvent?: any }) | undefined
        const key = e.key.toLowerCase()
        if (key !== 'v') {
          const ev: CalEvent | undefined = fcEl?.fcEvent?.extendedProps.ev
          if (!ev || calendars.find(c => c.id === ev.calendar)?.showOnly || (key === 'x' && !canCut(ev))) return
          if (window.getSelection()?.toString()) return
          e.preventDefault()
          const fe = fcEl!.fcEvent
          setEventClip(key === 'c' ? { ...ev, start: fe.start.toISOString(), end: (fe.end ?? fe.start).toISOString() } : ev, key === 'x')
          notify(key === 'x' ? t('Ausgeschnitten. Mit Strg+V an anderer Stelle einfügen.') : t('Kopiert. Mit Strg+V an anderer Stelle einfügen.'))
        } else if (clip) {
          const at = slotAt(mouse.current.x, mouse.current.y)
          if (!at) return
          e.preventDefault()
          pasteAt(at.start, at.allDay)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const ctxMenu = () => {
    const x = cm.ctx?.data
    if (!x) return null
    if (x.kind === 'side') return <>
      <MenuItem icon={<CalendarLtr20Regular />} onClick={() => setEditColl('new')}>{t('Kalender hinzufügen')}</MenuItem>
      <MenuItem icon={<Rss20Regular />} onClick={() => setSubscribe('new')}>{t('Kalender abonnieren')}</MenuItem>
    </>
    if (x.kind === 'slot') {
      const day = new Date(x.start.getFullYear(), x.start.getMonth(), x.start.getDate())
      const nextDay = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
      return <>
        {!x.allDay && <MenuItem icon={<CalendarAdd20Regular />} onClick={() => newEvent(x.start, new Date(x.start.getTime() + (prefs.slotMinutes ?? 30) * 60000))}>
          {t('Neuer Termin um {time}', { time: fmtTime(x.start) })}
        </MenuItem>}
        <MenuItem icon={<CalendarEmpty20Regular />} onClick={() => newEvent(day, nextDay, true)}>{t('Neuer ganztägiger Termin')}</MenuItem>
        {clipOn && clip && <MenuItem icon={<ClipboardPaste20Regular />} secondaryContent={t('Strg+V')} onClick={() => pasteAt(x.start, x.allDay)}>{t('„{name}“ einfügen', { name: clip.ev.title || t('Termin') })}</MenuItem>}
        {linksOn && newTaskLists.length > 0 && <MenuItem icon={<TaskListAdd20Regular />} onClick={() => taskOn(day)}>{t('Neue Aufgabe an diesem Tag')}</MenuItem>}
        <MenuDivider />
        <MenuItem icon={<CalendarDay20Regular />} disabled={isShownDay(day)} onClick={() => goDay(day)}>{t('Tagesansicht')}</MenuItem>
        <MenuItem icon={<CalendarToday20Regular />} onClick={goToday}>{t('Heute')}</MenuItem>
      </>
    }
    if (x.kind === 'task') {
      const list = taskLists.find(c => c.id === x.task.list)
      const fixed = linksOn && (!!list?.subscription || !may(list, 'write'))
      return <>
        <MenuItem icon={<Open20Regular />} onClick={() => { location.hash = `#/tasks/${x.task.list}` }}>{t('In Aufgaben öffnen')}</MenuItem>
        {!fixed && <MenuItem icon={<CheckmarkCircle20Regular />} onClick={() => toggleTask(x.task)}>{x.task.completed ? t('Als nicht erledigt markieren') : t('Als erledigt markieren')}</MenuItem>}
        {linksOn && !list?.showOnly && <><MenuDivider /><TaskCreate task={x.task} hasMail={hasMail} close={cm.close} /></>}
      </>
    }
    if (x.kind === 'event') {
      const { e } = x
      const ro = !!calendars.find(c => c.id === e.calendar)?.subscription || e.canWrite === false
      // Nur gezeigt: ansehen ja, kopieren und exportieren nicht
      const shown = !!calendars.find(c => c.id === e.calendar)?.showOnly
      const targets = writable.filter(c => c.components.includes('VEVENT'))
      // Interne Adressen bekommen Einladungen, aber keine E-Mail
      const mailTo = others(e).filter(a => !a.email.toLowerCase().endsWith('@dmoffice.intern'))
      return <>
        <MenuItem icon={<Open20Regular />} onClick={() => openEvent(e, x.start, x.end)}>{t('Öffnen')}</MenuItem>
        {clipOn && !shown && <MenuItem icon={<Copy20Regular />} secondaryContent={t('Strg+C')} onClick={() => setEventClip({ ...e, start: x.start.toISOString(), end: x.end.toISOString() }, false)}>{t('Kopieren')}</MenuItem>}
        {clipOn && canCut(e) && <MenuItem icon={<Cut20Regular />} secondaryContent={t('Strg+X')} onClick={() => setEventClip(e, true)}>{t('Ausschneiden')}</MenuItem>}
        {linksOn && <>
          <MenuDivider />
          {hasMail && mailTo.length > 0 && <MenuItem icon={<Mail20Regular />} onClick={() => writeMail(mailTo.map(a => a.email), e.title)}>{mailTo.length === 1 ? t('E-Mail an {who}', { who: mailTo[0].name || mailTo[0].email }) : t('E-Mail an die Teilnehmer')}</MenuItem>}
          {hasMail && !!e.title.trim() && <MenuItem icon={<Search20Regular />} onClick={() => goPim('mailSearch', e.title.trim())}>{t('E-Mails zu diesem Termin suchen')}</MenuItem>}
          {!shown && <EventCreate e={e} start={x.start} end={x.end} people={others(e)} hasMail={hasMail} close={cm.close} onFollowUp={() => followUp(e, x.start, x.end)} />}
          {!!e.location?.trim() && <PlaceItem place={e.location.trim()} />}
          {!!e.location?.trim() && !shown && <MenuItem icon={<Copy20Regular />} onClick={async () => { if (await copyText(e.location!.trim())) notify(t('Kopiert')) }}>{t('Ort kopieren')}</MenuItem>}
        </>}
        {!ro && <>
          <MenuDivider />
          <Menu>
            <MenuTrigger disableButtonEnhancement><MenuItem icon={<Clock20Regular />}>{t('Anzeigen als')}</MenuItem></MenuTrigger>
            <MenuPopover>
              <MenuList checkedValues={{ busy: [e.busy ? 'busy' : 'free'] }} onCheckedValueChange={(_, d) => { cm.close(); resave(e, { busy: d.checkedItems[0] === 'busy' }) }}>
                <MenuItemRadio name="busy" value="busy">{t('Beschäftigt')}</MenuItemRadio>
                <MenuItemRadio name="busy" value="free">{t('Frei')}</MenuItemRadio>
              </MenuList>
            </MenuPopover>
          </Menu>
        </>}
        <MenuDivider />
        {!ro && mayDrop(e) && <TargetMenu kind="move" targets={targets.filter(c => c.id !== e.calendar).map(c => ({ id: c.id, label: c.name }))}
          onPick={id => resave(e, { moveTo: Number(id) })} />}
        {!shown && targets.length > 0 && <TargetMenu kind="copy" targets={targets.map(c => ({ id: c.id, label: c.name }))} onPick={id => copyEvent(e, x.start, x.end, Number(id))} />}
        {!shown && <MenuItem icon={<ArrowExport20Regular />} onClick={() => saveUrl(`/api/pim/events/${e.calendar}/${encodeURIComponent(e.uri)}/ics`)}>{t('Exportieren (.ics)')}</MenuItem>}
        {e.calendar > 0 && canSendToChat() && <MenuItem icon={<Chat20Regular />} onClick={() => sendToChat([{ type: 'event', collection: e.calendar, item: e.uri }])}>{t('Im Chat …')}</MenuItem>}
        {mayDrop(e) && <>
          <MenuDivider />
          <MenuItem icon={<Delete20Regular />} onClick={() => deleteEvent(e)}>{t('Löschen')}</MenuItem>
        </>}
      </>
    }
    const c = x.c
    if (x.kind === 'list') return <>
      <MenuItem icon={<Open20Regular />} onClick={() => { location.hash = `#/tasks/${c.id}` }}>{t('In Aufgaben öffnen')}</MenuItem>
      <MenuItem icon={<Eye20Regular />} onClick={() => onlyThis(c)}>{t('Nur diese anzeigen')}</MenuItem>
      <MenuDivider />
      <MenuItem icon={<Rename20Regular />} onClick={() => renameCollection(c)}>{t('Umbenennen')}</MenuItem>
      <ColorMenu current={c.color} onPick={color => { cm.close(); if (color) setCollection(c, { color }) }} />
      <MenuDivider />
      {c.graph
        ? <MenuItem icon={<Cloud20Regular />} onClick={() => { location.hash = '#/settings/accounts' }}>{t('Microsoft-Abgleich …')}</MenuItem>
        : <MenuItem icon={<Delete20Regular />} onClick={() => deleteCollection(c, true)}>{t('Löschen')}</MenuItem>}
    </>
    return <>
      <MenuItem icon={<Eye20Regular />} onClick={() => onlyThis(c)}>{t('Nur diesen anzeigen')}</MenuItem>
      {!c.subscription && may(c, 'create') && c.components.includes('VEVENT') && <MenuItem icon={<CalendarAdd20Regular />} onClick={() => { setHidden(h => h.filter(i => i !== c.id)); newEvent(undefined, undefined, false, c.id) }}>{t('Neuer Termin')}</MenuItem>}
      <MenuDivider />
      {c.owner ? (featureOn('calremdefault') && c.components.includes('VEVENT')
        ? <MenuItem icon={<Alert20Regular />} onClick={() => setSharedRemind(c)}>{t('Standard-Erinnerung …')}</MenuItem> : null) : c.subscription ? <>
        <MenuItem icon={<ArrowSync20Regular />} onClick={() => refreshSub(c)}>{t('Jetzt aktualisieren')}</MenuItem>
        <MenuItem icon={<Edit20Regular />} onClick={() => setSubscribe(c)}>{t('Abo bearbeiten …')}</MenuItem>
      </> : <>
        <MenuItem icon={<Edit20Regular />} onClick={() => setEditColl(c)}>{t('Bearbeiten …')}</MenuItem>
        <MenuItem icon={<Rename20Regular />} onClick={() => renameCollection(c)}>{t('Umbenennen')}</MenuItem>
        {featureOn('sharing') && <MenuItem icon={<People20Regular />} onClick={() => setShareColl(c)}>{t('Teilen …')}</MenuItem>}
      </>}
      {/* Name und Farbe eines geteilten Kalenders bestimmt sein Besitzer */}
      {!c.owner && <ColorMenu current={c.color} onPick={color => { cm.close(); if (color) setCollection(c, { color }) }} />}
      <MenuDivider />
      {!c.subscription && may(c, 'write', 'create', 'delete') && <MenuItem icon={<ArrowImport20Regular />} onClick={() => { importTarget.current = c.id; importInput.current?.click() }}>{t('Importieren (.ics) …')}</MenuItem>}
      {!c.showOnly && <MenuItem icon={<ArrowExport20Regular />} onClick={() => saveUrl(`/api/pim/export/${c.id}`)}>{t('Exportieren (.ics)')}</MenuItem>}
      {canLeaveShared(c) && <MenuDivider />}
      {c.owner
        ? canLeaveShared(c) && <MenuItem icon={<PersonDelete20Regular />} onClick={() => leaveShared(c)}>{t('Nicht mehr anzeigen')}</MenuItem>
        : c.subscription
          ? <MenuItem icon={<Delete20Regular />} onClick={() => endSub(c)}>{t('Abo beenden')}</MenuItem>
          : c.graph
            ? <MenuItem icon={<Cloud20Regular />} onClick={() => { location.hash = '#/settings/accounts' }}>{t('Microsoft-Abgleich …')}</MenuItem>
            : <MenuItem icon={<Delete20Regular />} onClick={() => deleteCollection(c)}>{t('Löschen')}</MenuItem>}
    </>
  }

  /** Eine Zeile in der Seitenleiste: farbiges Kaestchen zum Ein-/Ausblenden, Name, Menue. */
  const toggleRow = (c: Collection, _kind: 'cal' | 'list') => toggleHidden(c)
  const calRow = (c: Collection, kind: 'cal' | 'list') => {
    const on = !hidden.includes(c.id)
    const color = c.color || '#0F6CBD'
    const data: Ctx = kind === 'cal' ? { kind: 'cal', c } : { kind: 'list', c }
    return (
      <div key={kind + c.id} className={nv.row} data-cal={kind === 'cal' && !c.subscription && may(c, 'create') ? c.id : undefined}
        role="checkbox" aria-checked={on} tabIndex={0} onClick={() => toggleRow(c, kind)} onContextMenu={e => cm.open(e, data)}
        onKeyDown={e => {
          if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleRow(c, kind) }
          else if (e.key === 'F2' && !c.subscription && !c.owner) { e.preventDefault(); renameCollection(c) }
          else if (e.key === 'Delete' && !c.subscription && !c.owner && !c.graph) { e.preventDefault(); deleteCollection(c, kind === 'list') }
          else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { const r = e.currentTarget.getBoundingClientRect(); cm.open({ clientX: r.left + 24, clientY: r.bottom, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() }, data) }
        }}
        title={c.subscription ? (c.subscription.lastError
          ? t('Abo – letzter Abruf fehlgeschlagen: {error}', { error: c.subscription.lastError })
          : t('Abo – zuletzt geholt: {when}', { when: fmtStamp(c.subscription.lastFetch) || '–' }))
          : c.graph ? graphTitle(c)
          : c.owner ? t('{name} (von {owner})', { name: c.name, owner: c.owner }) + (c.canWrite === false ? ' · ' + t('nur lesbar') : '')
          : c.sharedWith?.length ? t('Geteilt mit {names}', { names: c.sharedWith.map(x => x.name).join(', ') }) : c.name}>
        <span className={nv.check} style={{ borderColor: color, background: on ? color : 'transparent' }}>{on && '✓'}</span>
        {kind === 'list' && <TaskListSquareLtr16Regular style={{ color }} />}
        <span className={nv.name}>{c.owner && !isTeams(c) ? t('{name} (von {owner})', { name: c.name, owner: c.owner }) : c.name}</span>
        {(c.owner && !isTeams(c) || !!c.sharedWith?.length) && <People16Regular style={{ opacity: .7 }} />}
        {kind === 'cal' && c.components.includes('VTODO') && <TaskListSquareLtr16Regular style={{ opacity: .6 }} aria-label={t('Enthält auch Aufgaben')} />}
        {c.subscription && <Rss16Regular style={{ opacity: .7, color: c.subscription.lastError ? 'var(--colorPaletteRedForeground1)' : undefined }} />}
        {c.graph?.lastError && <Cloud16Regular style={{ color: 'var(--colorPaletteRedForeground1)' }} />}
        <Button className="dm-more" appearance="transparent" size="small" icon={<MoreHorizontal16Regular />} aria-label={t('Mehr')} onClick={e => { e.stopPropagation(); cm.open(e, data) }} />
      </div>
    )
  }
  // [feature:moduleplaces]
  const placeCalendars = calendars.filter(inNormalViews)
  const visiblePlaces = placeCalendars.filter(c => !isOff(c))
  const currentCalendarPlace = !planKind && !searching && visiblePlaces.length === 1 ? String(visiblePlaces[0].id) : null
  // [/feature:moduleplaces]
  return (
    <div className={s.outer}>
      {/* [feature:moduleplaces] */}
      {featureOn('moduleplaces') && <PlaceMenu area="calendar" user={me.id}
        current={currentCalendarPlace} shortcuts={['today', 'all']} choices={placeCalendars.map(c => String(c.id))}
        label={id => id === 'today' ? t('Heute') : id === 'all' ? t('Alle Kalender') : placeCalendars.find(c => String(c.id) === id)?.name}
        open={id => {
          setSearch('')
          if (plan) togglePlan(plan)
          if (id === 'today') goToday()
          else {
            const ids = placeCalendars.map(c => c.id)
            const hide = id === 'all' ? [] : ids.filter(k => String(k) !== id)
            setHidden(old => [...old.filter(k => !ids.includes(k)), ...hide])
          }
        }} />}
      {/* [/feature:moduleplaces] */}
      {/* Menueband ueber die ganze Breite wie in Office - auch ueber dem Navigationsbereich */}
      <RibbonHeader area="calendar" onMenu={toggleSide}
        start={<>
          <RibbonButton primary icon={<CalendarAdd20Regular />} label={t('Neuer Termin')} onClick={() => newEvent()} />
          <RibbonDivider />
          <RibbonButton icon={<CalendarToday20Regular />} label={t('Heute')} onClick={goToday} />
          <RibbonDivider />
          {views.map(v => <RibbonButton key={v.key} icon={v.icon} label={v.label} pressed={view === v.key} onClick={() => changeView(v.key)} />)}
          <RibbonDivider />
          <RibbonButton icon={<CalendarLtr20Regular />} label={t('Kalender hinzufügen')} onClick={() => setEditColl('new')} />
          <RibbonButton icon={<Rss20Regular />} label={t('Kalender abonnieren')} onClick={() => setSubscribe('new')} />
          {/* [feature:dmtable] */}
          {tableSourcesOn() && !planKind && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} title={t('Termine eines Zeitraums mit Beginn, Ende und Stunden in eine neue Tabelle übernehmen')} onClick={asTable} />}
          {/* [/feature:dmtable] */}
          <RibbonDivider />
          {CALENDAR_KINDS.flatMap(k => k.plan ? [{ key: k.key, ...k.plan }] : []).map(({ key, icon: Icon, label }) => <RibbonButton key={key} icon={<Icon />} label={label()} pressed={plan === key} onClick={() => togglePlan(key)} />)}
          {/* Knöpfe der Planansicht (etwa Essensplan) */}
          {planKind?.plan && <><RibbonDivider /><div ref={setPlanSlot} style={{ display: 'contents' }} /></>}
          {searching && !planKind && featureOn('calbulkremind') && <><RibbonDivider /><div ref={setSearchSlot} style={{ display: 'contents' }} /></>}
        </>}
        view={<>
          {views.map(v => <RibbonButton key={v.key} icon={v.icon} label={v.label} pressed={view === v.key} onClick={() => changeView(v.key)} />)}
          <RibbonDivider />
          <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<Clock20Regular />} label={t('Zeitraster')} /></MenuTrigger>
            <MenuPopover>
              <MenuList checkedValues={{ slot: [String(prefs.slotMinutes ?? 30)] }} onCheckedValueChange={(_, d) => update({ slotMinutes: Number(d.checkedItems[0]) })}>
                {[5, 10, 15, 30, 60].map(m => <MenuItemRadio key={m} name="slot" value={String(m)}>{t('{n} Minuten', { n: m })}</MenuItemRadio>)}
              </MenuList>
            </MenuPopover>
          </Menu>
          <RibbonButton icon={<CalendarWeekNumbers20Regular />} label={t('Kalender­wochen')} pressed={prefs.weekNumbers ?? true}
            onClick={() => update({ weekNumbers: !(prefs.weekNumbers ?? true) })} />
          <RibbonButton icon={<TaskListLtr20Regular />} label={t('Fällige Aufgaben')} pressed={showTasks} onClick={() => update({ calendarTasks: !showTasks })} />
          <RibbonDivider />
          <RibbonButton icon={<PanelLeft20Regular />} label={t('Ordnerbereich')} pressed={sidePane} onClick={toggleSide} />
          <RibbonDivider />
          <RibbonButton icon={<Settings20Regular />} label={t('Ansicht­einstellungen')} onClick={() => { location.hash = '#/settings/calview' }} />
        </>} />
      <div className={s.root}>
      <SidePane as="aside" className={mergeClasses(s.side, nv.pane)} open={sidePane} onClose={closeSide} width={{ key: 'calendar.side', def: 240 }}>
        <div onContextMenu={e => cm.open(e, { kind: 'side' })} style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
        <div style={{ padding: '0 4px 4px' }}><MiniMonth month={miniMonth} setMonth={setMiniMonth} onPick={d => fc.current?.getApi().gotoDate(d)}
          onContext={linksOn ? (e, d) => cm.open(e, { kind: 'slot', start: d, allDay: true }) : undefined} /></div>
        {CALENDAR_KINDS.map(k => {
          // Abonnierte und mit Microsoft verbundene Kalender stehen in eigenen Abschnitten darunter
          const own = calendars.filter(c => kindOf(c).key === k.key && !c.subscription && !c.graph && !isTeams(c))
          if (k.key !== 'normal' && own.length === 0) return null
          const closed = collapsed.includes(k.key)
          return (
            <Fragment key={k.key}>
              <div className={nv.section}>
                <button type="button" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 4, padding: 0, background: 'none', border: 'none', color: 'inherit', font: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit', cursor: 'pointer', minWidth: 0 }}
                  aria-expanded={!closed} onClick={() => toggleGroup(k.key)}>
                  {closed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
                  <k.groupIcon />
                  <span style={{ flex: 1, textAlign: 'left' }}>{k.group()}</span>
                </button>
                {k.key === 'normal' && <>
                  <Tooltip content={t('Kalender hinzufügen')} relationship="label">
                    <Button appearance="subtle" size="small" icon={<CalendarAdd20Regular />} onClick={() => setEditColl('new')} />
                  </Tooltip>
                  <Tooltip content={t('Kalender abonnieren')} relationship="label">
                    <Button appearance="subtle" size="small" icon={<Rss20Regular />} onClick={() => setSubscribe('new')} />
                  </Tooltip>
                </>}
              </div>
              {!closed && own.map(c => calRow(c, 'cal'))}
            </Fragment>
          )
        })}
        {calendars.some(c => c.subscription) && (() => {
          const closed = collapsed.includes('subscribed')
          return <>
            <div className={nv.section}>
              <button type="button" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 4, padding: 0, background: 'none', border: 'none', color: 'inherit', font: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit', cursor: 'pointer', minWidth: 0 }}
                aria-expanded={!closed} onClick={() => toggleGroup('subscribed')}>
                {closed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
                <Rss16Regular />
                <span style={{ flex: 1, textAlign: 'left' }}>{t('Abonniert')}</span>
              </button>
            </div>
            {!closed && calendars.filter(c => c.subscription).map(c => calRow(c, 'cal'))}
          </>
        })()}
        {/* Je Microsoft-Konto ein Abschnitt (Abgleich in beide Richtungen) */}
        {graphAccounts(calendars).map(g => {
          const key = 'graph:' + g.account
          const closed = collapsed.includes(key)
          return (
            <Fragment key={key}>
              <div className={nv.section}>
                <button type="button" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 4, padding: 0, background: 'none', border: 'none', color: 'inherit', font: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit', cursor: 'pointer', minWidth: 0 }}
                  aria-expanded={!closed} onClick={() => toggleGroup(key)} title={g.email}>
                  {closed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
                  <Cloud16Regular />
                  <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t('Outlook · {name}', { name: g.name })}</span>
                </button>
              </div>
              {!closed && calendars.filter(c => c.graph?.account === g.account).map(c => calRow(c, 'cal'))}
            </Fragment>
          )
        })}
        {taskLists.length > 0 && (
          <>
            <div className={nv.section}><span style={{ flex: 1 }}>{t('Aufgaben')}</span></div>
            {/* Schalter als Zeile wie die Kalender - ein Fluent-Switch waere doppelt so hoch */}
            <div className={nv.row} role="checkbox" aria-checked={showTasks} tabIndex={0} onClick={() => update({ calendarTasks: !showTasks })}
              onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); update({ calendarTasks: !showTasks }) } }}>
              <span className={nv.check} style={{ borderColor: tokens.colorNeutralForeground3, background: showTasks ? tokens.colorNeutralForeground3 : 'transparent' }}>{showTasks && '✓'}</span>
              <span className={nv.name}>{t('Fällige Aufgaben im Kalender')}</span>
            </div>
            {showTasks && taskLists.filter(c => !calendars.some(x => x.id === c.id)).map(c => calRow(c, 'list'))}
          </>
        )}
        <div style={{ flex: 1, minHeight: 24 }} />
        </div>
        <input ref={importInput} type="file" accept=".ics,text/calendar" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onImport(f); e.target.value = '' }} />
      </SidePane>
      <div className={s.main}>
        <Toolbar className={s.bar} size="small" style={planKind ? { display: 'none' } : mobile ? { flexWrap: 'wrap' } : undefined}>
          <ToolbarButton icon={<CalendarToday20Regular />} onClick={goToday}>{t('Heute')}</ToolbarButton>
          <ToolbarButton icon={<ChevronLeft20Regular />} onClick={() => fc.current?.getApi().prev()} aria-label={t('Zurück')} />
          <ToolbarButton icon={<ChevronRight20Regular />} onClick={() => fc.current?.getApi().next()} aria-label={t('Weiter')} />
          <Text className={s.title} style={mobile ? { fontSize: 15, marginLeft: 4 } : undefined}>{searching ? t('Suchergebnisse') : title}</Text>
          {/* Handy: Suchfeld in eigener Zeile über die volle Breite - neben dem Datum ragte es über den Rand */}
          {featureOn('calsearch') && <SearchBox size="small" placeholder={t('Termine suchen')} value={search} style={mobile ? { width: '100%', maxWidth: 'none' } : { width: 260, flexShrink: 0 }}
            // Eingabe nimmt nur den Platz zwischen Lupe und Löschen-x, damit das x im Feld bleibt
            input={{ style: { width: 0 } }}
            onChange={(_, d) => setSearch(d.value)} onKeyDown={e => { if (e.key === 'Escape') setSearch('') }} />}
        </Toolbar>
        {searching && !planKind && <RibbonSlot.Provider value={searchSlot}><CalendarSearch query={search} calendars={calendars.filter(c => inNormalViews(c) && !isOff(c))}
          taskLists={taskLists.filter(l => l.id > 0 && l.canWrite !== false && !l.subscription)} reload={reloadSearch}
          onContext={linksOn ? (ev, e) => cm.open(ev, { kind: 'event', e, start: new Date(e.allDay ? e.start + 'T00:00:00' : e.start), end: new Date(e.allDay ? e.end + 'T00:00:00' : e.end) }) : undefined}
          onOpen={e => openEvent(e, new Date(e.allDay ? e.start + 'T00:00:00' : e.start), new Date(e.allDay ? e.end + 'T00:00:00' : e.end))} /></RibbonSlot.Provider>}
        {planKind?.plan && <RibbonSlot.Provider value={planSlot}><planKind.plan.view calendars={calendars.filter(c => c.calendarKind === planKind.key && !c.subscription && !isOff(c))}
          total={calendars.filter(c => c.calendarKind === planKind.key && !c.subscription).length} onCreate={() => { setNewKind(planKind.key); setEditColl('new') }} /></RibbonSlot.Provider>}
        <div className={s.cal} ref={calBox} onContextMenu={slotMenu} onMouseMove={ev => { mouse.current = { x: ev.clientX, y: ev.clientY } }} onMouseLeave={() => { mouse.current = null }} style={planKind || searching ? { display: 'none' } : undefined}>
          <FullCalendar
            ref={fc}
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
            locale={fcLocale}
            initialView={view}
            headerToolbar={false}
            height="100%"
            firstDay={prefs.firstDay ?? 1}
            weekNumbers={prefs.weekNumbers ?? true}
            eventTimeFormat={prefs.timeFormat === '12' ? { hour: 'numeric', minute: '2-digit', meridiem: 'short' } : { hour: '2-digit', minute: '2-digit', hour12: false }}
            slotLabelFormat={prefs.timeFormat === '12' ? { hour: 'numeric', meridiem: 'short' } : { hour: '2-digit', minute: '2-digit', hour12: false }}
            nowIndicator
            selectable
            selectMirror
            editable
            dayMaxEvents
            scrollTime="07:00:00"
            slotDuration={`00:${String(prefs.slotMinutes ?? 30).padStart(2, '0')}:00`}
            businessHours={{ daysOfWeek: prefs.workDays ?? [1, 2, 3, 4, 5], startTime: prefs.workStart ?? '08:00', endTime: prefs.workEnd ?? '18:00' }}
            scrollTimeReset={false}
            // Monat: auch Termine mit Uhrzeit als farbiger Balken (sonst nur Punkt und Text, anders als ganztägige)
            eventDisplay="block"
            views={{ dayGridMonth: { businessHours: false }, timeGridWorkWeek: { type: 'timeGrid', duration: { weeks: 1 }, hiddenDays: [0, 1, 2, 3, 4, 5, 6].filter(d => !(prefs.workDays ?? [1, 2, 3, 4, 5]).includes(d)), buttonText: t('Arbeitswoche') } }}
            // Monatsansicht: freie Tage je Zelle einfaerben - die Flaeche von FullCalendar laege ueber Sa+So und verdeckt den Trennstrich
            dayCellClassNames={arg => arg.view.type.startsWith('dayGrid') && !(prefs.workDays ?? [1, 2, 3, 4, 5]).includes(arg.date.getDay()) ? ['dm-offday'] : []}
            events={fetchEvents as any}
            eventContent={arg => {
              const task: Task | undefined = arg.event.extendedProps.task
              if (!task) return true // normale Termine: Standarddarstellung
              const color: string = arg.event.extendedProps.color
              // Monatsansicht zeigt Termine mit Uhrzeit als Punkt-Zeile ohne Rahmen - dort Farbstreifen selbst zeichnen
              const dot = arg.view.type.startsWith('dayGrid') && !arg.event.allDay
              const time = !arg.event.allDay && !arg.view.type.startsWith('list') && arg.event.start
                ? fmtTime(arg.event.start) : ''
              return (
                <span title={arg.event.title} style={{
                  display: 'flex', alignItems: 'center', gap: 4, overflow: 'hidden', whiteSpace: 'nowrap', padding: '0 2px', minWidth: 0, width: '100%',
                  ...(dot ? { borderLeft: `3px solid ${color}`, paddingLeft: 4, borderRadius: 2 } : {}),
                }}>
                  <span className="dm-task-check" role="checkbox" aria-checked={task.completed} style={{ color }}>{task.completed ? '☑' : '☐'}</span>
                  {time && <span style={{ opacity: .8, flexShrink: 0 }}>{time}</span>}
                  <span dir="auto" style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{arg.event.title}</span>
                </span>
              )
            }}
            eventDidMount={arg => { (arg.el as HTMLElement & { fcEvent?: unknown }).fcEvent = arg.event; if (!arg.event.extendedProps.task) arg.el.title = arg.event.title; arg.el.addEventListener('contextmenu', ev => eventMenu.current(ev, arg.event)) }}
            eventDragStop={dropOnCalendar}
            select={onSelect}
            eventClick={onClick}
            eventDrop={onMove}
            eventResize={onMove}
            datesSet={a => { setTitle(a.view.title); wantScroll.current = true }}
            eventsSet={() => { if (wantScroll.current) { wantScroll.current = false; scrollToToday() } }}
          />
        </div>
      </div>
      <ContextMenu at={cm.ctx?.at} onClose={cm.close}>{ctxMenu()}</ContextMenu>
      {draft && <EventDialog draft={draft} calendars={calendars} taskLists={taskLists} onClose={changed => { closeDraft(); if (changed) { refetch(); setReloadSearch(n => n + 1) } }} />}
      {subscribe && <SubscribeDialog key={subscribeUrl ?? ''} collection={subscribe === 'new' ? null : subscribe} url={subscribe === 'new' ? subscribeUrl : undefined} taskLists={taskLists.filter(l => l.id > 0 && l.canWrite !== false && !l.subscription)} onClose={c => { setSubscribe(null); setSubscribeUrl(undefined); if (c) loadCalendars() }} />}
      {shareColl && <ShareDialog list={shareColl} onClose={changed => { setShareColl(null); if (changed) loadCalendars() }} />}
      {sharedRemind && <SharedRemindDialog collection={sharedRemind} onClose={() => setSharedRemind(null)} />}
      {editColl && <CollectionDialog kind="calendars" collection={editColl === 'new' ? null : editColl} defaultKind={newKind} taskLists={taskLists.filter(l => l.id > 0 && l.canWrite !== false && !l.subscription)} onClose={changed => { setEditColl(null); setNewKind(undefined); if (changed) loadCalendars() }} />}
      </div>
    </div>
  )
}

// Kopfzeile des Monatsblatts ab Montag; Englisch einbuchstabig wie in Outlook (1.1.2024 ist ein Montag)
const miniHeads = lang === 'de' ? ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
  : Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'narrow' }))

function MiniMonth({ month, setMonth, onPick, onContext }: { month: Date; setMonth: (d: Date) => void; onPick: (d: Date) => void; onContext?: (e: React.MouseEvent, d: Date) => void }) {
  const s = useStyles()
  const first = new Date(month)
  const offset = (first.getDay() + 6) % 7
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset)
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
  const today = new Date().toDateString()
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <Text weight="semibold" style={{ flex: 1 }}>{month.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</Text>
        <Button appearance="subtle" size="small" aria-label={t('Vorheriger Monat')} icon={<ChevronLeft20Regular />} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} />
        <Button appearance="subtle" size="small" aria-label={t('Nächster Monat')} icon={<ChevronRight20Regular />} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} />
      </div>
      <div className={s.mini}>
        {miniHeads.map((d, i) => <div key={i} className={s.miniHead}>{d}</div>)}
        {days.map(d => (
          <div key={d.toISOString()} onClick={() => onPick(d)} onContextMenu={onContext && (e => onContext(e, d))}
            className={`${s.miniDay} ${d.toDateString() === today ? s.miniToday : ''} ${d.getMonth() !== month.getMonth() ? s.miniOther : ''}`}>
            {d.getDate()}
          </div>
        ))}
      </div>
    </div>
  )
}
