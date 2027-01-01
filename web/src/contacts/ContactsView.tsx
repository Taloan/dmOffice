import { copyText, saveUrl } from '../shell/browser'
import { openAsTable, tableSourcesOn } from '../office/sources/open' // [feature:dmtable]
import { Table20Regular } from '@fluentui/react-icons' // [feature:dmtable]
import { goPim, showMailsFrom } from '../shell/pimLinks'
import { ContactKeys } from '../mail/PgpKeys'
import { canSendToChat, sendToChat } from '../chat/SendToChat'
import { fmtIsoDay } from '../shell/hooks'
import {
  Avatar, Button, Dropdown, Field, Input, Option, SearchBox, Spinner, Switch, Text, Textarea, makeStyles, mergeClasses, tokens,
  Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Link,
} from '@fluentui/react-components'
import {
  PersonAdd20Regular, Edit20Regular, Delete20Regular, Mail20Regular, Call20Regular, Location20Regular, Add16Regular, Dismiss16Regular,
  Building20Regular, Gift20Regular, Globe20Regular, Book20Regular, Star20Regular, Star20Filled, Star12Filled,
  BookAdd20Regular, ArrowImport20Regular, ArrowExport20Regular, ArrowSort20Regular, PanelLeft20Regular,
  MoreHorizontal16Regular, Open20Regular, Rename20Regular, People20Regular, CheckboxChecked20Regular,
  Chat20Regular, CalendarAdd20Regular, CalendarLtr20Regular, Copy20Regular, Map20Regular, MailInbox20Regular, Key20Regular, NoteAdd20Regular, TaskListAdd20Regular,
} from '@fluentui/react-icons'
import { Cloud16Regular, Cloud20Regular } from '@fluentui/react-icons'
import { graphAccounts, graphTitle } from '../calendar/graph'
import { ContextMenu, TargetMenu, askConfirm, askText, isTyping, useContextMenu, useMultiSelect } from '../shell/context'
import { useNavStyles } from '../shell/nav'
import { MenuItemRadio } from '@fluentui/react-components'
import { RibbonButton, RibbonDivider, RibbonHeader, useSidePane } from '../shell/Ribbon'
import { BackBar, SidePane, useBackClose, useIsMobile, useMobileStyles } from '../shell/mobile'
import { usePrefs } from '../prefs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Account, api, Collection, Contact, featureOn } from '../api'
import { useApp } from '../App'
import { CollectionDialog, importDetail, importInto, removeCollection } from '../calendar/CollectionDialog'
import { locale, t } from '../i18n'
import { usePaneWidth } from '../shell/Splitter'
import { FilterSelect } from '../shell/FilterSelect'
import { EmptyState } from '../shell/EmptyState'
import { People24Regular } from '@fluentui/react-icons'
import { NoteTags } from '../notes/NoteTags' // [feature:contacttags]
import { Tag, TagGroup } from '@fluentui/react-components' // [feature:contacttags]
import { Tag20Regular } from '@fluentui/react-icons' // [feature:contacttags]
import { ContactTrees, ContactTreePick, contactInTree } from './ContactTree' // [feature:contacttree]
import { usePaneHeight } from '../shell/Splitter' // [feature:contacttree]

const useStyles = makeStyles({
  outer: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
  root: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0, position: 'relative' },
  main: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 },
  panes: { flex: 1, display: 'flex', minHeight: 0, minWidth: 0 },
  books: { width: '220px', flexShrink: 0, borderRight: `1px solid ${tokens.colorNeutralStroke2}` },
  list: { width: '320px', flexShrink: 0, borderRight: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', minHeight: 0,
    '@media (max-width: 767px)': { width: 'auto', flex: 1, minWidth: 0, borderRight: 'none' } },
  items: { flex: 1, overflowY: 'auto', outline: 'none' },
  letter: { padding: '8px 14px 2px', fontWeight: 600, color: tokens.colorBrandForeground1, fontSize: '13px' },
  item: { display: 'flex', alignItems: 'center', gap: '10px', padding: '4px 14px', cursor: 'pointer', userSelect: 'none', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    '@media (max-width: 767px)': { padding: '6px 14px' } },
  sel: { backgroundColor: tokens.colorBrandBackground2, ':hover': { backgroundColor: tokens.colorBrandBackground2Hover } },
  sub: { fontSize: '12px', color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  detail: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '24px 32px', '@media (max-width: 767px)': { padding: '16px' } },
  head: { display: 'flex', alignItems: 'center', gap: '20px', marginBottom: '24px', '@media (max-width: 767px)': { gap: '12px', marginBottom: '12px' } },
  row: { display: 'flex', gap: '12px', alignItems: 'flex-start', padding: '8px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  label: { width: '90px', color: tokens.colorNeutralForeground3, fontSize: '13px', flexShrink: 0 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 16px', maxWidth: '760px', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  full: { gridColumn: '1 / -1' },
  multi: { display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap' },
  section: { gridColumn: '1 / -1', marginTop: '10px', fontWeight: 600 },
  // Adresse: Typ, Strasse, PLZ, Ort, Entfernen - auf dem Handy zweispaltig
  address: { display: 'grid', gridTemplateColumns: '110px 1fr 100px 1fr auto', gap: '6px', '@media (max-width: 767px)': { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' } },
})

// Erster Wert geht in die vCard (TYPE=...), nur der zweite ist Anzeige
const emailTypes = [['work', t('Arbeit')], ['home', t('Privat')], ['other', t('Andere')]]
const phoneTypes = [['cell', t('Mobil')], ['work', t('Arbeit')], ['home', t('Privat')], ['fax', t('Fax')], ['other', t('Andere')]]
const typeLabel = (list: string[][], type: string) => list.find(x => x[0] === type)?.[1] ?? type

/** Erstes Schriftzeichen (Graphem) - ein Emoji besteht aus mehreren UTF-16-Einheiten */
const firstChar = (text: string) => {
  if (!text) return ''
  try { for (const x of new Intl.Segmenter().segment(text)) return x.segment } catch { /* aeltere Browser */ }
  return Array.from(text)[0] ?? ''
}
/** Lange Namen und Adressen: umbrechen statt quer rollen */
const wrap: React.CSSProperties = { overflowWrap: 'anywhere', minWidth: 0 }

export const empty = (book: number): Contact => ({
  id: '', book, uri: '', etag: '', displayName: '', prefix: '', given: '', additional: '', family: '', suffix: '', nickname: '',
  org: '', department: '', title: '', emails: [{ type: 'work', value: '' }], phones: [{ type: 'cell', value: '' }], addresses: [],
  urls: [], birthday: null, note: '', categories: [], photo: null,
})

/** Nächster Geburtstag als Kalendertag (JJJJ-MM-TT); der 29. Februar fällt in anderen Jahren auf den 1. März */
const nextBirthday = (birthday: string) => {
  const m = /(\d{2})-?(\d{2})$/.exec(birthday)
  if (!m) return null
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const at = (y: number) => new Date(y, Number(m[1]) - 1, Number(m[2]))
  const d = at(today.getFullYear()) < today ? at(today.getFullYear() + 1) : at(today.getFullYear())
  return d.toLocaleDateString('sv-SE')
}
/** Geschenk: drei Tage vorher fällig (wie auf der Übersicht), frühestens heute */
const giftDay = (birthday: string) => {
  const d = new Date(nextBirthday(birthday) + 'T12:00:00'); d.setDate(d.getDate() - 3)
  return new Date(Math.max(d.getTime(), Date.now())).toLocaleDateString('sv-SE')
}
const addressLines = (a: Contact['addresses'][number]) => [a.street, [a.zip, a.city].filter(Boolean).join(' '), a.region, a.country].filter(Boolean)
const isWeb = (u: string) => /^https?:\/\//i.test(u.trim())

export default function ContactsView() {
  const s = useStyles()
  const pgpKeys = featureOn('pgp') && featureOn('contactkeys')
  const listW = usePaneWidth('contacts.list', 320, 220, 720)
  const { fail, notify, undoable } = useApp()
  const { me } = useApp() // [feature:dmtable]
  const [books, setBooks] = useState<Collection[]>([])
  const [book, setBook] = useState<number | 'all'>('all')
  const [contacts, setContacts] = useState<Contact[] | null>(null)
  const [search, setSearch] = useState('')
  // [feature:contacttree]
  const [treePick, setTreePick] = useState<ContactTreePick | null>(null)
  const treeH = usePaneHeight('contacts.treeHeight', 80)
  const treeOn = featureOn('contacttree')
  // [/feature:contacttree]
  const [selected, setSelected] = useState<Contact | null>(null)
  const [detail, setDetail] = useState<Contact | null>(null)
  const [edit, setEdit] = useState<Contact | null>(null)
  const [bookDialog, setBookDialog] = useState<Collection | 'new' | null>(null)
  const importInput = useRef<HTMLInputElement>(null)
  const { prefs, update } = usePrefs()
  const sort = prefs.contactSort ?? 'name'
  const [sidePane, toggleSide, closeSide] = useSidePane('people')
  // Handy: Liste in voller Breite, Kontakt bzw. Formular im Vollbild mit Zurueck
  const mobile = useIsMobile()
  const ms = useMobileStyles()
  const open = !!(edit || selected)
  // Formular mit Änderungen: vor dem Verlassen nachfragen (Klick auf anderen Kontakt, Esc, Abbrechen, Zurück)
  const formDirty = useRef(false)
  const mayLeave = (): boolean | Promise<boolean> => !edit || !formDirty.current || askConfirm('', t('Änderungen verwerfen?'), t('Verwerfen'))
  const closeDetail = async () => { if (!await mayLeave()) return; setEdit(null); setSelected(null) }
  useBackClose(open, closeDetail)
  // Ohne Mailkonto führt „E-Mail“ ins Leere: Knöpfe dann gesperrt (null: noch nicht geladen)
  const [hasMail, setHasMail] = useState<boolean | null>(null)
  useEffect(() => {
    const loadAccounts = () => { api.get<Account[]>('/api/mail/accounts').then(a => setHasMail(a.length > 0)).catch(() => setHasMail(null)) }
    loadAccounts()
    window.addEventListener('dmoffice:mailaccounts', loadAccounts)
    return () => window.removeEventListener('dmoffice:mailaccounts', loadAccounts)
  }, [])
  const noMail = hasMail === false ? t('Kein Mailkonto eingerichtet.') : undefined
  const sortKey = (c: Contact) => (sort === 'family' ? c.family || c.displayName : sort === 'org' ? c.org || '~' + c.displayName : c.displayName).trim()
  const importTo = (id: number | undefined) => {
    if (!id) return
    importInput.current!.dataset.book = String(id)
    importInput.current?.click()
  }

  const loadBooks = () => api.get<Collection[]>('/api/pim/collections/addressbooks').then(setBooks).catch(fail)
  // Mit den Kontakten auch die Adressbücher neu - deren Zähler ändern sich bei jedem Anlegen, Löschen, Verschieben
  const load = () => { loadBooks(); return api.get<Contact[]>('/api/pim/contacts' + (book === 'all' ? '' : `?books=${book}`)).then(setContacts).catch(fail) }
  useEffect(() => { load() }, [book]) // eslint-disable-line react-hooks/exhaustive-deps
  // Mailkonto hinzugefügt, geändert oder entfernt, Microsoft-Abgleich verbunden oder getrennt: Adressbücher und Kontakte neu
  useEffect(() => {
    const on = () => { load() }
    const events = ['dmoffice:pim-collections', 'dmoffice:mailaccounts']
    events.forEach(e => window.addEventListener(e, on))
    return () => events.forEach(e => window.removeEventListener(e, on))
  }, [book]) // eslint-disable-line react-hooks/exhaustive-deps
  // Frisch geladener Kontakt: den Eintrag in der Liste mitziehen, sonst zeigt sie bis zum Neuladen den alten Stand
  const loadDetail = (c: Contact) =>
    api.get<Contact>(`/api/pim/contacts/${c.book}/${encodeURIComponent(c.uri)}`).then(d => {
      setDetail(d)
      setContacts(l => l && l.some(x => x.id === d.id && x.etag !== d.etag) ? l.map(x => (x.id === d.id ? { ...x, ...d } : x)) : l)
    }).catch(fail)
  // Von außen geändert (Abgleich mit Microsoft oder anderen PCs, Handy per CardDAV): Liste neu, Auswahl bleibt
  useEffect(() => {
    const on = () => {
      loadBooks()
      api.get<Contact[]>('/api/pim/contacts' + (book === 'all' ? '' : `?books=${book}`)).then(list => {
        setContacts(list)
        if (!selected || edit) return
        const now = list.find(x => x.id === selected.id)
        if (now) loadDetail(now)
        else setSelected(null)
      }).catch(() => {})
    }
    window.addEventListener('dmoffice:pim-remote', on)
    return () => window.removeEventListener('dmoffice:pim-remote', on)
  }, [book, selected, edit]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!selected) { setDetail(null); return }
    loadDetail(selected)
  }, [selected?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // [feature:contacttags]
  const knownTags = useMemo(() => [...new Set((contacts ?? []).flatMap(c => c.categories ?? []))].sort((a, b) => a.localeCompare(b, locale, { sensitivity: 'base' })), [contacts])
  // [/feature:contacttags]
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!contacts) return []
    const list = !term ? [...contacts]
      : contacts.filter(c => [c.displayName, c.org, ...c.emails.map(e => e.value), ...c.phones.map(p => p.value),
        // [feature:contactsearch]
        ...(featureOn('contactsearch') ? [c.note, c.nickname, c.title, c.department, ...c.addresses.flatMap(addressLines)] : []),
        // [/feature:contactsearch]
        ...(featureOn('contacttags') ? c.categories : []), // [feature:contacttags]
      ].some(x => (x ?? '').toLowerCase().includes(term)))
    // [feature:contacttree]
    if (featureOn('contacttree') && treePick) return list.filter(c => contactInTree(c, treePick)).sort((a, b) => sortKey(a).localeCompare(sortKey(b), locale, { sensitivity: 'base' }))
    // [/feature:contacttree]
    return list.sort((a, b) => sortKey(a).localeCompare(sortKey(b), locale, { sensitivity: 'base' }))
  // [feature:contacttree]
  }, [contacts, search, sort, treePick]) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:contacttree:else]
  // }, [contacts, search, sort])
  // [/feature:contacttree]

  const save = async (c: Contact) => {
    try {
      const r = await api.post('/api/pim/contacts', {
        ...c, emails: c.emails.filter(e => e.value.trim()), phones: c.phones.filter(p => p.value.trim()),
        moveTo: c.moveTo,
      })
      setEdit(null)
      await load()
      const [b, ...u] = (r.id as string).split('/')
      const saved = { ...c, book: Number(b), uri: u.join('/'), id: r.id }
      setSelected(saved)
      // Detail neu laden (neues etag) - bei gleicher id loest der Effekt nicht aus
      await loadDetail(saved)
      notify(t('Gespeichert'))
    } catch (e) { fail(e) }
  }

  const remove = async (c: Contact) => {
    // Keine Rückfrage: danach gibt es „Rückgängig“
    try {
      const r = await api.del(`/api/pim/contacts/${c.book}/${encodeURIComponent(c.uri)}`) as { undo?: string } | undefined
      setSelected(null); load()
      if (r?.undo) undoable(t('Kontakt gelöscht'), () => api.post(`/api/pim/contacts/${c.book}/${encodeURIComponent(c.uri)}/restore`, { data: r.undo }).then(() => { load() }))
    } catch (e) { fail(e) }
  }

  const writeMail = (addr: string | string[]) => {
    sessionStorage.setItem('dmoffice.compose.to', ([] as string[]).concat(addr).join('\n'))
    location.hash = '#/mail'
  }

  // ---------------- Auswahl, Kontextmenue, Tastatur, Ziehen ----------------
  const nv = useNavStyles()
  const mx = useMultiSelect<string>(useMemo(() => filtered.map(c => c.id), [filtered]))
  const picked = filtered.filter(c => mx.selected.includes(c.id))
  // [feature:dmtable]
  const asTable = () => {
    const title = book === 'all' ? t('Kontakte') : books.find(b => b.id === book)?.name ?? t('Kontakte')
    openAsTable({ name: title, build: async () => (await import('../office/sources/areas')).contactTable(title, picked.length > 1 ? picked : filtered, books, me.id) })
  }
  const leaveNow = useRef(mayLeave); leaveNow.current = mayLeave
  // Kontakt aus einer Tabelle: #/contacts/open/<Adressbuch>/<uri>
  useEffect(() => {
    const go = () => {
      const m = /^#\/contacts\/open\/(-?\d+)\/([^/]+)$/.exec(location.hash)
      if (!m) return
      history.replaceState(history.state, '', '#/contacts')
      api.get<Contact>(`/api/pim/contacts/${m[1]}/${m[2]}`).then(async c => { if (!await leaveNow.current()) return; setEdit(null); setSearch(''); setBook('all'); setSelected(c) })
        .catch(() => notify(t('Der Kontakt ist nicht mehr vorhanden oder nicht für dich freigegeben.'), undefined, 'warning'))
    }
    go(); window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:dmtable]
  type Ctx = { kind: 'contact'; ids: string[] } | { kind: 'book'; b: Collection } | { kind: 'side' } | { kind: 'list' } | { kind: 'all' }
    // Zeilen der Detailansicht (Kennung pimmenus)
    | { kind: 'mail'; value: string } | { kind: 'phone'; value: string } | { kind: 'url'; value: string } | { kind: 'text'; value: string } | { kind: 'birthday'; value: string }
    | { kind: 'address'; a: Contact['addresses'][number] }
  const links = featureOn('pimmenus')
  /** Rechtsklick auf eine Zeile der Detailansicht; markierter Text behält das Menü zum Kopieren */
  const lineMenu = (data: Ctx) => links ? { onContextMenu: (e: React.MouseEvent) => { if (!window.getSelection()?.toString()) cm.open(e, data) } } : {}
  const copy = async (text: string) => { if (await copyText(text)) notify(t('Kopiert')) }
  const plan = (list: Contact[]) => goPim('event', {
    title: t('Termin mit {name}', { name: list.map(c => c.displayName).join(', ') }),
    attendees: list.filter(c => c.emails[0]?.value).map(c => ({ email: c.emails[0].value, name: c.displayName })),
  })
  /** Erreichbarkeit als Text der Aufgabe */
  const reach = (c: Contact) => [...c.phones, ...c.emails].map(v => v.value).filter(Boolean).join('\n')
  /** Aktion für einen Wert; bei mehreren Werten (zwei Nummern) ein Untermenü */
  const perValue = (icon: JSX.Element, label: string, values: { value: string; hint?: string }[], run: (v: string) => void, disabled = false) =>
    values.length < 2 || disabled
      ? <MenuItem icon={icon} disabled={disabled || !values.length} title={disabled ? noMail : undefined} onClick={() => run(values[0].value)}>{label}</MenuItem>
      : <Menu>
        <MenuTrigger disableButtonEnhancement><MenuItem icon={icon}>{label}</MenuItem></MenuTrigger>
        <MenuPopover><MenuList>{values.map((v, i) => <MenuItem key={i} secondaryContent={v.hint} onClick={() => run(v.value)}>{v.value}</MenuItem>)}</MenuList></MenuPopover>
      </Menu>
  const call = (nr: string) => { location.href = 'tel:' + nr.replace(/[^\d+*#,;]/g, '') }
  const toBirthday = (b: string) => { const d = nextBirthday(b); if (d) location.hash = '#/calendar/' + d }
  const cm = useContextMenu<Ctx>()
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => { mx.clear() }, [book]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTreePick(null) }, [book]) // [feature:contacttree]
  // Pfeiltasten: der Kontakt rechts folgt der Auswahl
  useEffect(() => {
    if (mx.selected.length !== 1 || mx.selected[0] === selected?.id) return
    const c = filtered.find(x => x.id === mx.selected[0])
    if (c) { setSelected(c); setEdit(null) }
  }, [mx.selected]) // eslint-disable-line react-hooks/exhaustive-deps
  const clickRow = async (e: React.MouseEvent, c: Contact) => {
    const mods = { ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }
    if (!await mayLeave()) return
    mx.click(mods, c.id)
    if (!(mods.ctrlKey || mods.metaKey || mods.shiftKey)) { setSelected(c); setEdit(null) }
    else { setSelected(null); setEdit(null) }
    listRef.current?.focus({ preventScroll: true })
  }
  /** Kontakt öffnen bzw. bearbeiten - ein geändertes Formular erst nach Rückfrage verlassen */
  const openContact = async (c: Contact) => { if (await mayLeave()) { setSelected(c); setEdit(null) } }
  const editContact = async (c: Contact) => { if (await mayLeave()) full(c).then(setEdit).catch(fail) }
  const rowMenu = (e: React.MouseEvent, c: Contact) => {
    const ids = mx.selected.includes(c.id) ? mx.selected : [c.id]
    mx.pick(c.id)
    cm.open(e, { kind: 'contact', ids })
  }
  const DRAG = 'application/x-dmoffice-contacts'
  const [dropOn, setDropOn] = useState<number | null>(null)
  const full = (c: Contact) => api.get<Contact>(`/api/pim/contacts/${c.book}/${encodeURIComponent(c.uri)}`)
  /** In ein anderes Adressbuch verschieben bzw. kopieren - Foto und alles andere bleiben. */
  const transfer = async (list: Contact[], target: number, copy: boolean) => {
    let n = 0
    try {
      for (const c of list) {
        if (c.book === target && !copy) continue
        const x = await full(c)
        if (copy) await api.post('/api/pim/contacts', { ...x, id: '', uri: '', etag: '', uid: undefined, book: target, moveTo: undefined })
        else await api.post('/api/pim/contacts', { ...x, photo: undefined, moveTo: target })
        n++
      }
    } catch (err) { fail(err) }
    if (n) notify(copy ? t('{n} kopiert', { n }) : t('{n} verschoben', { n }))
    setSelected(null); mx.clear(); load()
  }
  const removeMany = async (list: Contact[]) => {
    if (!list.length) return
    if (list.length === 1) { remove(list[0]); return }
    if (!await askConfirm('', t('{n} Kontakte löschen? Es gibt dafür keinen Papierkorb, nur direkt danach „Rückgängig“.', { n: list.length }), t('Löschen'))) return
    const gone: { c: Contact; data: string }[] = []
    try {
      for (const c of list) {
        const r = await api.del(`/api/pim/contacts/${c.book}/${encodeURIComponent(c.uri)}`) as { undo?: string } | undefined
        if (r?.undo) gone.push({ c, data: r.undo })
      }
    } catch (err) { fail(err) }
    setSelected(null); mx.clear(); load()
    if (gone.length) undoable(t('{n} Kontakte gelöscht', { n: gone.length }), async () => {
      for (const { c, data } of gone) await api.post(`/api/pim/contacts/${c.book}/${encodeURIComponent(c.uri)}/restore`, { data })
      load()
    })
  }
  const setVip = async (list: Contact[], vip: boolean) => {
    try { for (const c of list) await api.post('/api/pim/contacts', { ...(await full(c)), photo: undefined, vip, moveTo: c.book }) } catch (err) { fail(err) }
    load(); if (detail && list.some(c => c.id === detail.id)) loadDetail(detail)
  }
  const bookDrop = (id: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return
      e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; setDropOn(id)
    },
    onDragLeave: () => setDropOn(d => (d === id ? null : d)),
    onDrop: (e: React.DragEvent) => {
      setDropOn(null)
      const ids: string[] = JSON.parse(e.dataTransfer.getData(DRAG) || '[]')
      const list = (contacts ?? []).filter(c => ids.includes(c.id))
      if (!list.length) return
      e.preventDefault()
      transfer(list, id, e.ctrlKey)
    },
  })
  const renameBook = async (b: Collection) => {
    const name = await askText(t('Umbenennen'), b.name)
    if (!name || name === b.name) return
    try { await api.put(`/api/pim/collections/${b.id}`, { name }); loadBooks() } catch (err) { fail(err) }
  }
  const deleteBook = async (b: Collection) => {
    try { if (await removeCollection(b, 'addressbooks')) { if (book === b.id) setBook('all'); load() } } catch (err) { fail(err) }
  }
  const newContact = async (b?: number) => {
    if (!await mayLeave()) return
    setSelected(null); setEdit(empty(b ?? (book === 'all' ? books[0]?.id : book)))
  }
  const onListKey = async (e: React.KeyboardEvent) => {
    if (isTyping(e)) return
    const k = e.key
    if (k === 'Delete') { e.preventDefault(); removeMany(picked) }
    else if (k === 'Escape') { if (await mayLeave()) { mx.clear(); setEdit(null); setSelected(null) } }
    else if (e.ctrlKey && k.toLowerCase() === 'a') { e.preventDefault(); mx.all() }
    else if (e.ctrlKey && k.toLowerCase() === 'n') { e.preventDefault(); newContact() }
    else if (k === 'Enter' && picked.length === 1) { e.preventDefault(); openContact(picked[0]) }
    else if (k === 'F2' && picked.length === 1) { e.preventDefault(); editContact(picked[0]) }
    else if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault()
      const dir = k === 'ArrowDown' ? 1 : -1, shift = e.shiftKey
      if (await mayLeave()) mx.step(dir, shift)
    }
  }

  const ctxMenu = () => {
    const x = cm.ctx?.data
    if (!x) return null
    if (x.kind === 'side') return <MenuItem icon={<BookAdd20Regular />} onClick={() => setBookDialog('new')}>{t('Neues Adressbuch')}</MenuItem>
    if (x.kind === 'list') return <>
      <MenuItem icon={<PersonAdd20Regular />} onClick={() => newContact()}>{t('Neuer Kontakt')}</MenuItem>
      {filtered.length > 0 && <MenuItem icon={<CheckboxChecked20Regular />} onClick={mx.all}>{t('Alle auswählen')}</MenuItem>}
    </>
    if (x.kind === 'all') return <>
      <MenuItem icon={<Open20Regular />} onClick={() => setBook('all')}>{t('Öffnen')}</MenuItem>
      <MenuItem icon={<PersonAdd20Regular />} onClick={() => newContact()}>{t('Neuer Kontakt')}</MenuItem>
      <MenuDivider />
      <MenuItem icon={<BookAdd20Regular />} onClick={() => setBookDialog('new')}>{t('Neues Adressbuch')}</MenuItem>
    </>
    if (x.kind === 'mail') return <>
      <MenuItem icon={<Mail20Regular />} disabled={hasMail === false} title={noMail} onClick={() => writeMail(x.value)}>{t('Neue E-Mail')}</MenuItem>
      <MenuItem icon={<MailInbox20Regular />} disabled={hasMail === false} title={noMail} onClick={() => showMailsFrom(x.value)}>{t('E-Mails von dieser Adresse')}</MenuItem>
      <MenuItem icon={<CalendarAdd20Regular />} onClick={() => goPim('event', { title: t('Termin mit {name}', { name: detail?.displayName ?? x.value }), attendees: [{ email: x.value, name: detail?.displayName }] })}>{t('Termin planen')}</MenuItem>
      <MenuDivider />
      <MenuItem icon={<Copy20Regular />} onClick={() => copy(x.value)}>{t('Adresse kopieren')}</MenuItem>
    </>
    if (x.kind === 'phone') return <>
      <MenuItem icon={<Call20Regular />} onClick={() => call(x.value)}>{t('Anrufen')}</MenuItem>
      <MenuItem icon={<TaskListAdd20Regular />} onClick={() => goPim('task', { title: t('{name} anrufen', { name: detail?.displayName ?? x.value }), description: x.value })}>{t('Anruf als Aufgabe vormerken')}</MenuItem>
      <MenuDivider />
      <MenuItem icon={<Copy20Regular />} onClick={() => copy(x.value)}>{t('Telefonnummer kopieren')}</MenuItem>
    </>
    if (x.kind === 'address') {
      const lines = addressLines(x.a)
      return <>
        <MenuItem icon={<Map20Regular />} onClick={() => window.open('https://www.openstreetmap.org/search?query=' + encodeURIComponent(lines.join(', ')), '_blank', 'noopener')}>{t('In OpenStreetMap öffnen')}</MenuItem>
        <MenuItem icon={<CalendarAdd20Regular />} onClick={() => goPim('event', { title: t('Termin mit {name}', { name: detail?.displayName ?? '' }), location: lines.join(', ') })}>{t('Termin an diesem Ort planen')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<Copy20Regular />} onClick={() => copy([detail?.displayName, ...lines].filter(Boolean).join('\n'))}>{t('Anschrift mit Name kopieren')}</MenuItem>
        <MenuItem icon={<Copy20Regular />} onClick={() => copy(lines.join('\n'))}>{t('Anschrift kopieren')}</MenuItem>
      </>
    }
    if (x.kind === 'birthday') return <>
      <MenuItem icon={<CalendarLtr20Regular />} disabled={!nextBirthday(x.value)} onClick={() => toBirthday(x.value)}>{t('Geburtstag im Kalender anzeigen')}</MenuItem>
      <MenuItem icon={<TaskListAdd20Regular />} disabled={!nextBirthday(x.value)} onClick={() => goPim('task', { title: t('Geschenk für {name}', { name: detail?.displayName ?? '' }), due: giftDay(x.value), dueAllDay: true })}>{t('Geschenk als Aufgabe vormerken')}</MenuItem>
      <MenuDivider />
      <MenuItem icon={<Copy20Regular />} onClick={() => copy(fmtIsoDay(x.value))}>{t('Kopieren')}</MenuItem>
    </>
    if (x.kind === 'url' || x.kind === 'text') return <>
      {x.kind === 'url' && isWeb(x.value) && <MenuItem icon={<Globe20Regular />} onClick={() => window.open(x.value.trim(), '_blank', 'noopener')}>{t('In neuem Tab öffnen')}</MenuItem>}
      <MenuItem icon={<Copy20Regular />} onClick={() => copy(x.value)}>{x.kind === 'url' ? t('Link kopieren') : t('Kopieren')}</MenuItem>
    </>
    if (x.kind === 'book') {
      const b = x.b
      return <>
        <MenuItem icon={<Open20Regular />} onClick={() => setBook(b.id)}>{t('Öffnen')}</MenuItem>
        <MenuItem icon={<PersonAdd20Regular />} onClick={() => newContact(b.id)}>{t('Neuer Kontakt')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<Edit20Regular />} onClick={() => setBookDialog(b)}>{t('Bearbeiten …')}</MenuItem>
        <MenuItem icon={<Rename20Regular />} onClick={() => renameBook(b)}>{t('Umbenennen')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<ArrowImport20Regular />} onClick={() => importTo(b.id)}>{t('Importieren (.vcf) …')}</MenuItem>
        <MenuItem icon={<ArrowExport20Regular />} onClick={() => saveUrl(`/api/pim/export/${b.id}`)}>{t('Exportieren (.vcf)')}</MenuItem>
        <MenuDivider />
        {b.graph
          ? <MenuItem icon={<Cloud20Regular />} onClick={() => { location.hash = '#/settings/accounts' }}>{t('Microsoft-Abgleich …')}</MenuItem>
          : <MenuItem icon={<Delete20Regular />} onClick={() => deleteBook(b)}>{t('Löschen')}</MenuItem>}
      </>
    }
    const sel = (contacts ?? []).filter(c => x.ids.includes(c.id))
    if (!sel.length) return null
    const one = sel.length === 1 ? sel[0] : null
    const mails = sel.map(c => c.emails[0]?.value).filter(Boolean) as string[]
    const allVip = sel.every(c => c.vip)
    const inBooks = new Set(sel.map(c => c.book))
    // Aus der Detailansicht: der frisch geladene Kontakt hat alle Angaben
    const whole = one && detail?.id === one.id ? detail : one
    const addrs = (whole?.emails ?? []).filter(e => e.value).map(e => ({ value: e.value, hint: typeLabel(emailTypes, e.type) }))
    const phones = (whole?.phones ?? []).filter(p => p.value).map(p => ({ value: p.value, hint: typeLabel(phoneTypes, p.type) }))
    return <>
      {!one && <MenuItem disabled>{t('{n} Kontakte ausgewählt', { n: sel.length })}</MenuItem>}
      {one && <MenuItem icon={<Open20Regular />} onClick={() => openContact(one)}>{t('Öffnen')}</MenuItem>}
      {one && <MenuItem icon={<Edit20Regular />} onClick={() => editContact(one)}>{t('Bearbeiten')}</MenuItem>}
      {!links && <MenuItem icon={mails.length > 1 ? <People20Regular /> : <Mail20Regular />} disabled={!mails.length || hasMail === false} title={noMail} onClick={() => writeMail(mails)}>{t('E-Mail senden')}</MenuItem>}
      {/* Verknüpfungen mit Mail, Kalender, Aufgaben und Notizen (Kennung pimmenus) */}
      {links && one && whole && <>
        <MenuDivider />
        {perValue(<Mail20Regular />, t('Neue E-Mail'), addrs, writeMail, hasMail === false)}
        {perValue(<MailInbox20Regular />, t('E-Mails dieses Kontakts anzeigen'), addrs, showMailsFrom, hasMail === false)}
        {phones.length > 0 && perValue(<Call20Regular />, t('Anrufen'), phones, call)}
        <MenuItem icon={<CalendarAdd20Regular />} onClick={() => plan([whole])}>{t('Termin planen')}</MenuItem>
        <MenuItem icon={<TaskListAdd20Regular />} onClick={() => goPim('task', { title: whole.displayName, description: reach(whole) })}>{t('Aufgabe erstellen')}</MenuItem>
        <MenuItem icon={<NoteAdd20Regular />} onClick={() => goPim('note', { title: whole.displayName, html: '' })}>{t('Notiz erstellen')}</MenuItem>
        {whole.birthday && nextBirthday(whole.birthday) && <MenuItem icon={<CalendarLtr20Regular />} onClick={() => toBirthday(whole.birthday!)}>{t('Geburtstag im Kalender anzeigen')}</MenuItem>}
        <MenuDivider />
        {perValue(<Copy20Regular />, t('Kopieren'), [{ value: whole.displayName }, ...addrs, ...phones].filter(v => v.value), copy)}
      </>}
      {links && !one && <>
        <MenuDivider />
        <MenuItem icon={<People20Regular />} disabled={!mails.length || hasMail === false} title={noMail} onClick={() => writeMail(mails)}>{t('Neue E-Mail an alle')}</MenuItem>
        <MenuItem icon={<CalendarAdd20Regular />} onClick={() => plan(sel)}>{t('Termin planen')}</MenuItem>
        <MenuItem icon={<Copy20Regular />} disabled={!mails.length} onClick={() => copy(mails.join('; '))}>{t('E-Mail-Adressen kopieren')}</MenuItem>
        <MenuDivider />
      </>}
      <MenuItem icon={allVip ? <Star20Filled /> : <Star20Regular />} onClick={() => setVip(sel, !allVip)}>{allVip ? t('Nicht mehr VIP') : t('Als VIP markieren')}</MenuItem>
      <MenuDivider />
      <TargetMenu kind="move" targets={books.filter(b => !(inBooks.size === 1 && inBooks.has(b.id))).map(b => ({ id: b.id, label: b.name }))} onPick={id => transfer(sel, Number(id), false)} />
      <TargetMenu kind="copy" targets={books.filter(b => !(inBooks.size === 1 && inBooks.has(b.id))).map(b => ({ id: b.id, label: b.name }))} onPick={id => transfer(sel, Number(id), true)} />
      {one && <MenuItem icon={<ArrowExport20Regular />} onClick={() => saveUrl(`/api/pim/contacts/${one.book}/${encodeURIComponent(one.uri)}/vcf`)}>{t('Exportieren (.vcf)')}</MenuItem>}
      {sel.every(c => c.book > 0) && canSendToChat() && <MenuItem icon={<Chat20Regular />} onClick={() => sendToChat(sel.map(c => ({ type: 'contact' as const, collection: c.book, item: c.uri })))}>{t('Im Chat …')}</MenuItem>}
      <MenuDivider />
      <MenuItem icon={<Delete20Regular />} onClick={() => removeMany(sel)}>{t('Löschen')}</MenuItem>
    </>
  }

  const bookRow = (b: Collection) => (
    <div key={b.id} className={mergeClasses(nv.row, book === b.id && nv.active, dropOn === b.id && nv.drop)} onClick={() => setBook(b.id)} tabIndex={0}
      onContextMenu={e => cm.open(e, { kind: 'book', b })} {...bookDrop(b.id)} title={b.graph ? graphTitle(b) : undefined}
      onKeyDown={e => {
        if (e.key === 'Enter') setBook(b.id)
        else if (e.key === 'F2') { e.preventDefault(); renameBook(b) }
        else if (e.key === 'Delete' && !b.graph) { e.preventDefault(); deleteBook(b) }
      }}>
      <Book20Regular /><span className={nv.name}>{b.name}</span>
      {b.graph?.lastError && <Cloud16Regular style={{ color: 'var(--colorPaletteRedForeground1)' }} />}
      <span className={nv.count}>{b.count}</span>
      <Button className="dm-more" appearance="transparent" size="small" icon={<MoreHorizontal16Regular />} aria-label={t('Mehr')}
        onClick={e => { e.stopPropagation(); cm.open(e, { kind: 'book', b }) }} />
    </div>
  )

  let last = ''
  return (
    <div className={s.outer}>
      {/* Menueband ueber die ganze Breite wie in Office - auch ueber dem Navigationsbereich */}
      <RibbonHeader area="people" onMenu={toggleSide}
        start={<>
          <RibbonButton primary icon={<PersonAdd20Regular />} label={t('Neuer Kontakt')} onClick={() => newContact()} />
          <RibbonDivider />
          <RibbonButton icon={<Mail20Regular />} label={t('contact|E-Mail')} disabled={!detail?.emails[0]} disabledFocusable={!!detail?.emails[0] && hasMail === false} title={noMail}
            onClick={() => detail?.emails[0] && hasMail !== false && writeMail(detail.emails[0].value)} />
          <RibbonButton icon={<Edit20Regular />} label={t('Bearbeiten')} disabled={!detail} onClick={() => detail && !edit && setEdit(detail)} />
          {/* VIP: in der App gibt es Benachrichtigungen "nur von VIPs", der Prio-Posteingang zeigt sie immer */}
          <RibbonButton icon={detail?.vip ? <Star20Filled color={tokens.colorPaletteYellowForeground1} /> : <Star20Regular />} label={t('VIP')} disabled={!detail || !!edit}
            pressed={!!detail?.vip} onClick={() => detail && save({ ...detail, vip: !detail.vip, moveTo: detail.book })} />
          <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!detail && !picked.length} onClick={() => picked.length > 1 ? removeMany(picked) : detail && remove(detail)} />
          <RibbonDivider />
          <RibbonButton icon={<BookAdd20Regular />} label={t('Neues Adressbuch')} onClick={() => setBookDialog('new')} />
          <RibbonButton icon={<ArrowImport20Regular />} label={t('Importieren')} disabled={!books.length} onClick={() => importTo(book === 'all' ? books[0]?.id : book)} />
          <RibbonButton icon={<ArrowExport20Regular />} label={t('Exportieren')} disabled={book === 'all'} onClick={() => book !== 'all' && saveUrl(`/api/pim/export/${book}`)} />
          {/* [feature:dmtable] */}
          {tableSourcesOn() && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!filtered.length} title={picked.length > 1 ? t('Ausgewählte Kontakte in eine neue Tabelle übernehmen') : t('Angezeigte Kontakte in eine neue Tabelle übernehmen')} onClick={asTable} />}
          {/* [/feature:dmtable] */}
        </>}
        view={<>
          <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<ArrowSort20Regular />} label={t('Sortieren')} /></MenuTrigger>
            <MenuPopover>
              <MenuList checkedValues={{ sort: [sort] }} onCheckedValueChange={(_, d) => update({ contactSort: d.checkedItems[0] as any })}>
                <MenuItemRadio name="sort" value="name">{t('Anzeigename')}</MenuItemRadio>
                <MenuItemRadio name="sort" value="family">{t('Nachname')}</MenuItemRadio>
                <MenuItemRadio name="sort" value="org">{t('Firma')}</MenuItemRadio>
              </MenuList>
            </MenuPopover>
          </Menu>
          <RibbonDivider />
          <RibbonButton icon={<PanelLeft20Regular />} label={t('Ordnerbereich')} pressed={sidePane} onClick={toggleSide} />
        </>} />
      <div className={s.root}>
      <SidePane className={mergeClasses(s.books, nv.pane)} open={sidePane} onClose={closeSide} width={{ key: 'contacts.books', def: 240 }}>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1,
          // [feature:contacttree]
          ...((treeOn ? mobile ? { flex: 'none' } : treeH.height != null ? { height: treeH.height, flex: 'none', overflowY: 'auto' } : { flex: '1 1 50%', minHeight: 80, overflowY: 'auto' } : {}) as React.CSSProperties),
          // [/feature:contacttree]
        }} onContextMenu={e => cm.open(e, { kind: 'side' })}>
        <div className={mergeClasses(nv.row, book === 'all'
          && !treePick // [feature:contacttree]
          && nv.active)} onClick={() => {
          setTreePick(null) // [feature:contacttree]
          setBook('all')
        }} {...lineMenu({ kind: 'all' })}><People20Regular /><span className={nv.name}>{t('Alle Kontakte')}</span></div>
        {/* Neues Adressbuch: im Menüband und im Kontextmenü der Leiste */}
        <div className={nv.section}>{t('Adressbücher')}</div>
        {/* Mit Microsoft verbundene Adressbuecher stehen je Konto darunter */}
        {books.filter(b => !b.graph).map(bookRow)}
        {graphAccounts(books).map(g => <div key={g.account} style={{ display: 'contents' }}>
          <div className={nv.section} title={g.email}><Cloud16Regular /><span style={{ flex: 1, marginLeft: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t('Outlook · {name}', { name: g.name })}</span></div>
          {books.filter(b => b.graph?.account === g.account).map(bookRow)}
        </div>)}
        <div style={{ flex: 1, minHeight: 24 }} />
        </div>
        {/* [feature:contacttree] */}
        {treeOn && <>
          {treeH.handle()}
          <div style={{ display: 'flex', flexDirection: 'column', flex: mobile ? 'none' : '1 1 0', minHeight: mobile ? undefined : 60, overflowY: mobile ? undefined : 'auto' }}>
            <ContactTrees contacts={contacts} active={treePick} onPick={setTreePick} />
          </div>
        </>}
        {/* [/feature:contacttree] */}
        <input ref={importInput} type="file" accept=".vcf,text/vcard" hidden onChange={async e => {
          const f = e.target.files?.[0]
          if (f) {
            try {
              const r = await importInto(Number(importInput.current!.dataset.book), f)
              notify(r.added === 1 ? t('1 Kontakt übernommen') : t('{n} Kontakte übernommen', { n: r.added }), importDetail(r))
              load()
            } catch (err) { fail(err) }
          }
          e.target.value = ''
        }} />
      </SidePane>
      <div className={s.main}>
      <div className={s.panes}>
      <div className={s.list} style={listW.width ? { width: listW.width, position: 'relative' } : undefined}>
        {listW.handle('right', true)}
        <div style={{ padding: 10 }}><SearchBox placeholder={t('Kontakte durchsuchen')} value={search} onChange={(_, d) => setSearch(d.value)} style={{ width: '100%' }} /></div>
        <div className={s.items} ref={listRef} tabIndex={-1} onKeyDown={onListKey}
          onContextMenu={e => cm.open(e, { kind: 'list' })}>
          {!contacts ? <Spinner /> : filtered.length === 0 ? (contacts.length > 0 ? <Text style={{ padding: 16, display: 'block' }}>{t('Keine Kontakte.')}</Text> : null) : filtered.map(c => {
            const letter = (firstChar(sortKey(c).replace(/^~/, '')) || '#').toUpperCase()
            const head = letter !== last ? <div key={'l' + letter} className={s.letter}>{letter}</div> : null
            last = letter
            return [head,
              <div key={c.id} className={mergeClasses(s.item, (selected?.id === c.id || mx.selected.includes(c.id)) && s.sel)} onClick={e => clickRow(e, c)}
                onContextMenu={e => rowMenu(e, c)} draggable={!mobile}
                onDragStart={e => { e.dataTransfer.setData(DRAG, JSON.stringify(mx.selected.includes(c.id) ? mx.selected : [c.id])); e.dataTransfer.effectAllowed = 'copyMove' }}>
                <Avatar name={c.displayName} size={32} color="colorful" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
                    <span title={c.displayName} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.displayName}</span>
                    {c.vip && <Star12Filled style={{ marginLeft: 4, flexShrink: 0, color: tokens.colorPaletteYellowForeground1 }} />}
                  </div>
                  <div className={s.sub}>{c.emails[0]?.value || c.org || c.phones[0]?.value}</div>
                </div>
              </div>]
          })}
        </div>
      </div>
      <div className={mergeClasses(mobile && open && ms.full)} style={mobile && !open ? { display: 'none' } : { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 }}>
      {mobile && <BackBar onBack={closeDetail} title={edit ? (edit.id ? t('Bearbeiten') : t('Neuer Kontakt')) : detail?.displayName} />}
      <div className={s.detail}>
        {edit ? <ContactForm key={edit.id || 'new'} initial={edit} books={books}
            known={knownTags} // [feature:contacttags]
            keys={!!hasMail} onSave={save} dirtyRef={formDirty} onCancel={async () => { if (await mayLeave()) setEdit(null) }} />
          : detail ? (
            <>
              <div className={s.head} {...lineMenu({ kind: 'contact', ids: [detail.id] })}>
                <Avatar name={detail.displayName} image={detail.photo ? { src: detail.photo } : undefined} size={96} color="colorful" />
                <div style={wrap}>
                  <Text size={700} weight="semibold" block>{detail.displayName}</Text>
                  {(detail.title || detail.org) && <Text block>{[detail.title, detail.org, detail.department].filter(Boolean).join(' · ')}</Text>}
                </div>
              </div>
              {detail.emails.map((e, i) => (
                <div key={'e' + i} className={s.row} {...lineMenu({ kind: 'mail', value: e.value })}><Mail20Regular /><span className={s.label}>{typeLabel(emailTypes, e.type)}</span>{hasMail === false ? <span style={wrap}>{e.value}</span> : <Link style={wrap} onClick={() => writeMail(e.value)}>{e.value}</Link>}</div>
              ))}
              {detail.phones.map((p, i) => (
                <div key={'p' + i} className={s.row} {...lineMenu({ kind: 'phone', value: p.value })}><Call20Regular /><span className={s.label}>{typeLabel(phoneTypes, p.type)}</span><Link style={wrap} href={`tel:${p.value}`}>{p.value}</Link></div>
              ))}
              {detail.addresses.map((a, i) => (
                <div key={'a' + i} className={s.row} {...lineMenu({ kind: 'address', a })}><Location20Regular /><span className={s.label}>{typeLabel(emailTypes, a.type)}</span>
                  <span style={wrap}>{a.street}<br />{[a.zip, a.city].filter(Boolean).join(' ')}{a.region ? `, ${a.region}` : ''}<br />{a.country}</span></div>
              ))}
              {detail.org && <div className={s.row} {...lineMenu({ kind: 'text', value: detail.org })}><Building20Regular /><span className={s.label}>{t('Firma')}</span><span style={wrap}>{detail.org}</span></div>}
              {detail.birthday && <div className={s.row} {...lineMenu({ kind: 'birthday', value: detail.birthday })}><Gift20Regular /><span className={s.label}>{t('Geburtstag')}</span>{fmtIsoDay(detail.birthday)}</div>}
              {/* Nur http(s) verlinken - eine vCard aus fremder Quelle koennte javascript: als Webadresse haben */}
              {detail.urls.map((u, i) => <div key={'u' + i} className={s.row} {...lineMenu({ kind: 'url', value: u })}><Globe20Regular /><span className={s.label}>{t('Web')}</span>{/^https?:\/\//i.test(u.trim()) ? <Link style={wrap} href={u} target="_blank" rel="noopener noreferrer">{u}</Link> : <span style={wrap}>{u}</span>}</div>)}
              {pgpKeys && hasMail && <ContactKeys key={detail.id} emails={detail.emails.map(e => e.value)}
                wrap={keys => <div className={s.row}><Key20Regular /><span className={s.label}>{t('OpenPGP')}</span>{keys}</div>} />}
              {/* [feature:contacttags] */}
              {featureOn('contacttags') && detail.categories.length > 0 && <div className={s.row}><Tag20Regular /><span className={s.label}>{t('Tags')}</span>
                <TagGroup size="small" style={{ flexWrap: 'wrap' }}>{detail.categories.map(x => <Tag key={x} value={x} shape="circular" appearance="brand" style={{ cursor: 'pointer' }}
                  title={t('Kontakte mit diesem Tag zeigen')} onClick={() => setSearch(x)}>{x}</Tag>)}</TagGroup></div>}
              {/* [/feature:contacttags] */}
              {detail.note && <div className={s.row} {...lineMenu({ kind: 'text', value: detail.note })}><span className={s.label}>{t('Notiz')}</span><span style={{ ...wrap, whiteSpace: 'pre-wrap' }}>{detail.note}</span></div>}
            </>
          ) : contacts?.length === 0 ? <EmptyState icon={<People24Regular />} title={t('Noch keine Kontakte')}
            action={{ label: t('Neuer Kontakt'), icon: <PersonAdd20Regular />, onClick: () => newContact() }} />
          : <Text style={{ color: tokens.colorNeutralForeground3 }}>{picked.length > 1 ? t('{n} Kontakte ausgewählt', { n: picked.length }) : t('Wähle einen Kontakt aus.')}</Text>}
      </div>
      </div>
      </div>
      </div>
      <ContextMenu at={cm.ctx?.at} onClose={cm.close}>{ctxMenu()}</ContextMenu>
      {bookDialog && <CollectionDialog kind="addressbooks" collection={bookDialog === 'new' ? null : bookDialog} onClose={c => { setBookDialog(null); if (c) loadBooks() }} />}
      </div>
    </div>
  )
}

export function ContactForm({ initial, books, keys, onSave, onCancel, dirtyRef, known }: {
  initial: Contact; books: Collection[]
  /** Schlüssel des Kontakts verwalten (Kennung contactkeys), nur mit Mailkonto */
  keys?: boolean
  onSave: (c: Contact) => Promise<void>; onCancel: () => void
  /** true, sobald etwas geändert ist - für die Rückfrage beim Verlassen */
  dirtyRef: React.MutableRefObject<boolean>
  /** Tags der übrigen Kontakte als Vorschläge */
  known?: string[]
}) {
  const s = useStyles()
  const { notify } = useApp()
  const [c, setC] = useState<Contact>({ ...initial, moveTo: initial.book })
  const [start] = useState(() => JSON.stringify({ ...initial, moveTo: initial.book }))
  dirtyRef.current = JSON.stringify(c) !== start
  useEffect(() => () => { dirtyRef.current = false }, [dirtyRef])
  // Speichern nur einmal, solange die Anfrage läuft (Doppelklick, zweimal Enter)
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (saving.current) return
    saving.current = true; setBusy(true)
    try { await onSave(c) } finally { saving.current = false; setBusy(false) }
  }
  const set = (p: Partial<Contact>) => setC(x => ({ ...x, ...p }))
  const photoInput = useRef<HTMLInputElement>(null)

  const listEditor = (key: 'emails' | 'phones', types: string[][], label: string, addLabel: string, type: string) => (
    <div className={s.full}>
      <Text weight="semibold" block style={{ marginBottom: 6 }}>{label}</Text>
      {c[key].map((v, i) => (
        <div key={i} className={s.multi}>
          <Dropdown style={{ minWidth: 110 }} aria-label={t('Typ')} value={typeLabel(types, v.type)} selectedOptions={[v.type]}
            onOptionSelect={(_, d) => set({ [key]: c[key].map((x, j) => j === i ? { ...x, type: d.optionValue! } : x) } as any)}>
            {types.map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}
          </Dropdown>
          <Input style={{ flex: 1 }} type={key === 'emails' ? 'email' : 'tel'} value={v.value}
            onChange={(_, d) => set({ [key]: c[key].map((x, j) => j === i ? { ...x, value: d.value } : x) } as any)} />
          <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label={t('Entfernen')} onClick={() => set({ [key]: c[key].filter((_, j) => j !== i) } as any)} />
        </div>
      ))}
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => set({ [key]: [...c[key], { type, value: '' }] } as any)}>{addLabel}</Button>
    </div>
  )

  return (
    <form onSubmit={e => { e.preventDefault(); submit() }} onKeyDown={e => {
      // Strg+S speichert, Esc bricht ab (mit Rückfrage bei Änderungen); offene Auswahlliste schließt Esc selbst
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); submit() }
      else if (e.key === 'Escape' && !e.defaultPrevented && (e.target as HTMLElement).getAttribute('aria-expanded') !== 'true') { e.preventDefault(); onCancel() }
    }}>
      <div className={s.head}>
        <Avatar name={c.displayName || `${c.given} ${c.family}`} image={c.photo ? { src: c.photo } : undefined} size={96} color="colorful"
          onClick={() => photoInput.current?.click()} style={{ cursor: 'pointer' }} />
        <div>
          <Text size={600} weight="semibold" block>{initial.uri ? t('Kontakt bearbeiten') : t('Neuer Kontakt')}</Text>
          <Link onClick={() => photoInput.current?.click()}>{t('Foto wählen')}</Link>{c.photo && <> · <Link onClick={() => set({ photo: '' })}>{t('Foto entfernen')}</Link></>}
        </div>
        <input ref={photoInput} type="file" accept="image/*" hidden onChange={e => {
          const f = e.target.files?.[0]
          if (!f) return
          // Auf 256 px verkleinern - vCards mit grossen Fotos bremsen jedes Handy
          const img = new Image()
          img.onload = () => {
            const size = 256, cv = document.createElement('canvas')
            const r = Math.min(1, size / Math.max(img.width, img.height))
            cv.width = img.width * r; cv.height = img.height * r
            cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height)
            set({ photo: cv.toDataURL('image/jpeg', 0.85) })
          }
          img.onerror = () => notify(t('„{name}“ ist kein Bild.', { name: f.name }), undefined, 'warning')
          img.src = URL.createObjectURL(f)
          e.target.value = ''
        }} />
      </div>
      <div className={s.grid}>
        <Field label={t('Vorname')}><Input value={c.given} onChange={(_, d) => set({ given: d.value })} autoFocus /></Field>
        <Field label={t('Nachname')}><Input value={c.family} onChange={(_, d) => set({ family: d.value })} /></Field>
        <Field label={t('Anzeigename')} hint={t('leer: aus Vor- und Nachname')} className={s.full}><Input value={c.displayName} onChange={(_, d) => set({ displayName: d.value })} /></Field>
        <Field label={t('Firma')}><Input value={c.org} onChange={(_, d) => set({ org: d.value })} /></Field>
        <Field label={t('Position')}><Input value={c.title} onChange={(_, d) => set({ title: d.value })} /></Field>
        {listEditor('emails', emailTypes, t('contact|E-Mail'), t('E-Mail hinzufügen'), 'work')}
        {keys && featureOn('pgp') && featureOn('contactkeys') && <div className={s.full}>
          <Text weight="semibold" block style={{ marginBottom: 6 }}>{t('OpenPGP-Schlüssel')}</Text>
          <ContactKeys emails={c.emails.map(e => e.value)} />
        </div>}
        {listEditor('phones', phoneTypes, t('Telefon'), t('Telefon hinzufügen'), 'cell')}
        <Text className={s.section}>{t('Adressen')}</Text>
        {c.addresses.map((a, i) => {
          const upd = (p: any) => set({ addresses: c.addresses.map((x, j) => j === i ? { ...x, ...p } : x) })
          return (
            <div key={i} className={mergeClasses(s.full, s.address)}>
              <Dropdown style={{ minWidth: 100 }} aria-label={t('Typ')} value={typeLabel(emailTypes, a.type)} selectedOptions={[a.type]} onOptionSelect={(_, d) => upd({ type: d.optionValue })}>
                {emailTypes.map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}
              </Dropdown>
              <Input placeholder={t('Straße')} value={a.street} onChange={(_, d) => upd({ street: d.value })} />
              <Input placeholder={t('PLZ')} value={a.zip} onChange={(_, d) => upd({ zip: d.value })} />
              <Input placeholder={t('Ort')} value={a.city} onChange={(_, d) => upd({ city: d.value })} />
              <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label={t('Entfernen')} onClick={() => set({ addresses: c.addresses.filter((_, j) => j !== i) })} />
              <span />
              <Input placeholder={t('Land')} value={a.country} onChange={(_, d) => upd({ country: d.value })} />
            </div>
          )
        })}
        <div className={s.full}>
          <Button size="small" appearance="subtle" icon={<Add16Regular />}
            onClick={() => set({ addresses: [...c.addresses, { type: 'home', street: '', city: '', region: '', zip: '', country: '' }] })}>{t('Adresse hinzufügen')}</Button>
        </div>
        <Field label={t('Geburtstag')}><Input type="date" value={c.birthday ?? ''} onChange={(_, d) => set({ birthday: d.value || null })} /></Field>
        <Field label={t('Webseite')}><Input value={c.urls[0] ?? ''} onChange={(_, d) => set({ urls: d.value ? [d.value, ...c.urls.slice(1)] : c.urls.slice(1) })} /></Field>
        {/* [feature:contacttags] */}
        {featureOn('contacttags') && <Field label={t('Tags')} className={s.full}>
          <NoteTags tags={c.categories} known={known ?? []} onChange={categories => set({ categories })} /></Field>}
        {/* [/feature:contacttags] */}
        <Field label={t('Notiz')} className={s.full}><Textarea value={c.note} onChange={(_, d) => set({ note: d.value })} rows={4} /></Field>
        <Switch className={s.full} label={t('VIP – Benachrichtigungen und Prio-Posteingang')} checked={!!c.vip} onChange={(_, d) => set({ vip: d.checked })} />
        {books.length > 1 && (
          <Field label={t('Adressbuch')} className={s.full}>
            {featureOn('filterpick') ? <FilterSelect value={String(c.moveTo)} onChange={v => set({ moveTo: Number(v) })} items={books.map(b => ({ id: String(b.id), label: b.name }))} /> :
            <Dropdown value={books.find(b => b.id === c.moveTo)?.name ?? ''} selectedOptions={[String(c.moveTo)]} onOptionSelect={(_, d) => set({ moveTo: Number(d.optionValue) })}>
              {books.map(b => <Option key={b.id} value={String(b.id)}>{b.name}</Option>)}
            </Dropdown>}
          </Field>
        )}
        <div className={s.full} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <Button appearance="primary" type="submit" disabled={busy}>{t('Speichern')}</Button>
          <Button onClick={onCancel}>{t('Abbrechen')}</Button>
        </div>
      </div>
    </form>
  )
}
