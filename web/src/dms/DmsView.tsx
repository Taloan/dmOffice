import {
  Badge, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle,
  Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Option, Slider, Spinner, Text,
  Textarea, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import {
  ArrowDownload20Regular, ArrowSync20Regular, Checkmark20Regular, ChevronDown16Regular, ChevronRight16Regular, Delete20Regular,
  Dismiss20Regular, DocumentText20Regular, Edit20Regular, Folder20Regular, FolderArrowRight20Regular, FolderOpen20Regular, MailInbox20Regular, AppsList20Regular, Grid20Regular, ZoomIn20Regular,
  PanelRight20Regular, Person20Regular, PersonAdd20Regular, MoreHorizontal20Regular, Search20Regular, Settings20Regular, Sparkle16Regular, Sparkle20Regular, Tag20Regular, Ribbon20Regular, TextBulletListTree20Regular, ArrowUpload20Regular,
  TextboxSettings20Regular, Copy20Regular, Add16Regular, ChevronDown12Regular, PaintBrush20Regular, Dismiss12Regular, DocumentBulletList20Regular, NumberSymbol20Regular, ArrowSwap20Regular, LockClosed20Regular, LockOpen20Regular, Hourglass20Regular, Pause16Regular, Pause20Regular, Play20Regular, Save20Regular, ArrowUndo20Regular, TagDismiss20Regular,
} from '@fluentui/react-icons'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, featureOn, fmtSize, q } from '../api'
import { ListHead } from '../shell/ListHead'
import { useApp } from '../App'
import { lang, t } from '../i18n'
import { moneyText, parseMoney } from './money'
import { usePrefs } from '../prefs'
import { useNavStyles } from '../shell/nav'
import { RibbonButton, RibbonDivider, RibbonHeader, RibbonSlot, useSidePane } from '../shell/Ribbon'
import { SidePane, useBackClose, useIsMobile } from '../shell/mobile'
import { askChoice, askConfirm, askText, ContextMenu, isTyping, useContextMenu } from '../shell/context'
import { undoAllOn } from '../shell/undo'
import { usePaneHeight, usePaneWidth } from '../shell/Splitter'
import { EditEntry, ListsView, useEntryActions } from './DmsLists'
import { Pick, PickButton, PickField, PickPages, usePick } from './DmsPick'
import { MoveAreaDialog } from './DmsMoveArea'
import { RefileDialog, profilesFor } from './DmsRefile'
import { useDocSave } from './DocSave' // [feature:dmsdownload]
import { fmtIsoDay, fmtStamp } from '../shell/hooks'
import { HouseholdDmsButton } from '../household/ToHousehold' // [feature:household]
import { InventoryOfDoc } from '../household/InventoryDms' // [feature:hhitems]
import { closeTresor, OPEN_COLOR, requestTresorOpen, TRESOR_EVENT } from '../tresor/tresor'
import { ColDef, useGridColumns } from '../shell/GridColumns'
import { entriesOf, readEntries } from '../files/FilesView'
import { OfficeEditor, OfficeSession, officeMode, useOffice } from '../files/Office'
import {
  areaQ, contentUrl, defaultTrees, downloadDocs, downloadOriginal, Doc, Entry, Filter, filterOf, fullName, importedText, isDmsDocument, Kind, kindLabel, Level, levelLabel, LEVELS, loadDocs, monthName, Node, ordered, ownStore, rejectedText, sourceLabel, State, Tree, typeLabel,
} from './model'
import { setInternalAreas, shownPath } from './model' // [feature:dmsinternal]
import type { Profile } from './model'
import { sendFiles } from '../files/chunked'
import { useUploadTask } from '../files/UploadBar'
import { EntrySelect } from './EntrySelect'
import { EntryMenu } from './EntryMenu'
import { AiStartDialog, AiSuggestions } from './DmsAi'
// [feature:dmsreclass]
import { ReclassDialog } from './DmsReclass'
import { ArrowRepeatAll20Regular } from '@fluentui/react-icons'
// [/feature:dmsreclass]
import { DmsVersions } from './DmsVersions'
import { DmsFieldsDialog, FieldInput, fieldText, fieldValueFromText, useDmsFields } from './DmsFields'
import { TableFrame } from '../shell/Table'
import { AreaButton, AreaSwitch } from '../shell/AreaSwitch'
// [feature:dmspreview]
import { DmsPreview } from './DmsPreview'
import { DocumentOnePage20Regular } from '@fluentui/react-icons'
// [/feature:dmspreview]
import { EmptyState } from '../shell/EmptyState'
import { textOn } from '../mail/Categories'
import { openAsTable, tableSourcesOn } from '../office/sources/open' // [feature:dmtable]
import { Table20Regular } from '@fluentui/react-icons' // [feature:dmtable]

/** Hinweis auf fehlende Bausteine (Texterkennung) zeigen; in dmOffice Desktop fehlt der Teil ohne Hinweis. */
let showMissing = () => true


const FIXED_COLOR = '#1F7FD6'

const useStyles = makeStyles({
  // Läuft gerade (Bestätigen): grüner drehender Kreis an Stelle des Hakens
  spin: { color: tokens.colorPaletteGreenForeground1, animationName: { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } }, animationDuration: '1.2s', animationIterationCount: 'infinite', animationTimingFunction: 'linear' },
  outer: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
  root: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0, position: 'relative' },
  side: { width: '240px', flexShrink: 0, borderRight: `1px solid ${tokens.colorNeutralStroke2}` },
  main: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 },
  head: { display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 20px 8px', flexShrink: 0, flexWrap: 'wrap', '@media (max-width: 767px)': { padding: '8px 12px' } },
  title: { fontSize: '20px', fontWeight: 600, flex: 1, minWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  search: { width: '280px', maxWidth: '100%', '@media (max-width: 767px)': { width: 'auto', flex: '1 1 100%' } },
  filters: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '0 20px 8px', minHeight: '40px', boxSizing: 'border-box', '@media (max-width: 767px)': { padding: '0 12px 8px' } },
  date: { width: '150px' },
  // Feld genau so breit wie sein Platz: Von sich aus ist ein Eingabefeld breiter und läge auf dem nächsten
  batchPick: { width: '170px', '& > .fui-Input': { width: '100%', minWidth: 0 } },
  batch: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '4px 20px', minHeight: '40px', boxSizing: 'border-box', marginBottom: '0', backgroundColor: tokens.colorBrandBackground2, flexShrink: 0 },
  list: { flex: 1, minHeight: 0, overflowY: 'auto' },
  row: { display: 'grid', gridTemplateColumns: '32px 96px minmax(160px, 2fr) minmax(100px, 1fr) minmax(90px, 1fr) minmax(100px, 1.4fr)', gap: '10px',
    alignItems: 'center', padding: '4px 10px', minHeight: '36px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, cursor: 'default',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    '@media (max-width: 767px)': { gridTemplateColumns: '32px minmax(0, 1fr)', padding: '6px 4px' } },
  thead: { minHeight: '32px', ':hover': { backgroundColor: tokens.colorNeutralBackground2 } },
  sel: { backgroundColor: tokens.colorNeutralBackground1Selected, ':hover': { backgroundColor: tokens.colorNeutralBackground1Selected } },
  cell: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  wide: { '@media (max-width: 767px)': { display: 'none' } },
  narrow: { display: 'none', '@media (max-width: 767px)': { display: 'block', fontSize: '12px', color: tokens.colorNeutralForeground3 } },
  auto: { fontStyle: 'italic', color: tokens.colorNeutralForeground2 },
  muted: { color: tokens.colorNeutralForeground3 },
  chips: { display: 'flex', gap: '4px', flexWrap: 'nowrap', overflow: 'hidden' },
  chip: { borderRadius: '4px', padding: '0 6px', fontSize: '12px', lineHeight: '18px', whiteSpace: 'nowrap' },
  // Vom DMS gesetzt, noch nicht bestätigt: kursiv mit gestricheltem Rand, die Schrift bleibt dunkel und lesbar
  chipAuto: { fontStyle: 'italic', outline: '1px dashed currentColor', outlineOffset: '-1px', opacity: 0.8 },
  // Bearbeiten in der Liste (dmsinline): alle Tags sichtbar, ✕ entfernt, + fügt hinzu, ⌄ öffnet die Auswahl
  chipsWrap: { display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', minWidth: 0, padding: '2px 0' },
  chipX: { display: 'inline-flex', marginLeft: '2px', marginRight: '-3px', verticalAlign: 'middle', cursor: 'pointer', opacity: 0.55, ':hover': { opacity: 1 } },
  tool: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '20px', height: '20px', borderRadius: '4px', cursor: 'pointer', flexShrink: 0,
    color: tokens.colorNeutralForeground3, ':hover': { backgroundColor: tokens.colorNeutralBackground3Hover, color: tokens.colorNeutralForeground1 } },
  editCell: { display: 'flex', alignItems: 'center', gap: '2px', minWidth: 0 },
  // scroll-padding: Hinscrollen (Fokus, scrollIntoView) hält Abstand zu Kopf und Fußleiste, die beim Scrollen stehen bleiben (stickyHead/stickyFoot);
  // die Fußleiste bricht in schmalen Spalten auf drei Zeilen um
  detail: { width: '420px', flexShrink: 0, borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto',
    scrollPaddingTop: '56px', scrollPaddingBottom: '140px',
    '@media (max-width: 1100px)': { width: '340px' } },
  preview: { height: '360px', flexShrink: 0, backgroundColor: tokens.colorNeutralBackground3, display: 'flex', alignItems: 'center', justifyContent: 'center',
    '& iframe': { width: '100%', height: '100%', border: 'none' }, '& img': { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } },
  frame: { width: '100%', height: '100%', border: 'none' },
  pages: { width: '100%', height: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px', boxSizing: 'border-box',
    cursor: 'zoom-in', '& img': { width: '100%', maxHeight: 'none', height: 'auto', display: 'block', boxShadow: tokens.shadow4, backgroundColor: '#fff' } },
  rangeRow: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
  dateRow: { display: 'flex', gap: '8px', alignItems: 'center', '& > :first-child': { flexShrink: 0 } },
  dateFound: { minWidth: 0, flexGrow: 1 },
  dateOption: { display: 'flex', flexDirection: 'column', gap: '2px', maxWidth: '360px', '& > span:last-child': { whiteSpace: 'normal', overflowWrap: 'anywhere' } },
  form: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 16px' },
  // Bearbeitungsansicht: Dokument groß, Felder daneben; die Liste schmal rechts
  editor: { flex: 1, display: 'flex', minWidth: 0, minHeight: 0 },
  editPreview: { flex: 1, minWidth: 0, overflowY: 'auto', padding: '16px', backgroundColor: tokens.colorNeutralBackground3 },
  editForm: { width: '380px', flexShrink: 0, overflowY: 'auto', borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, '@media (max-width: 1300px)': { width: '320px' },
    scrollPaddingTop: '56px', scrollPaddingBottom: '140px' },
  side2: { width: '300px', flexShrink: 0, borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, display: 'flex', flexDirection: 'column', minHeight: 0,
    '@media (max-width: 1300px)': { width: '240px' } },
  mini: { display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr)', gap: '8px', alignItems: 'center', padding: '6px 12px', cursor: 'default',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  miniThumb: { width: '40px', height: '56px', backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusSmall, overflow: 'hidden',
    display: 'flex', alignItems: 'center', justifyContent: 'center', '& img': { width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', backgroundColor: '#fff' } },
  actions: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  // Kopf (Status, Schließen) und Fußleiste (Übernehmen, Verwerfen) bleiben beim Scrollen stehen
  stickyHead: { position: 'sticky', top: 0, zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '-12px -16px 0', padding: '8px 16px',
    backgroundColor: tokens.colorNeutralBackground1, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  stickyFoot: { position: 'sticky', bottom: 0, zIndex: 2, display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '0 -16px -12px', padding: '10px 16px 12px',
    backgroundColor: tokens.colorNeutralBackground1, borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  empty: { margin: 'auto', textAlign: 'center', maxWidth: '460px', display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center', padding: '24px' },
  drop: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '-6px' },
  treeRow: { paddingLeft: '4px' },
  more: { padding: '12px 20px' },
  grid: { display: 'grid', gap: '12px', padding: '8px 20px 12px', alignContent: 'start', '@media (max-width: 767px)': { padding: '8px 12px' } },
  tile: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px', borderRadius: tokens.borderRadiusMedium, cursor: 'default', position: 'relative',
    border: '1px solid transparent', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  // Im Tresor: grüner Rahmen um die Vorschau, grüner Streifen an Zeilen - man sieht, woher das Dokument kommt
  tresorThumb: { outline: `2px solid ${OPEN_COLOR}`, outlineOffset: '-2px' },
  tresorRow: { boxShadow: `inset 3px 0 0 ${OPEN_COLOR}` },
  // Fixiert: blauer Rahmen; im Tresor liegt der grüne Rahmen außen darum
  fixedThumb: { outline: `2px solid ${FIXED_COLOR}`, outlineOffset: '-2px' },
  fixedRow: { boxShadow: `inset 3px 0 0 ${FIXED_COLOR}` },
  fixedTresorThumb: { outline: `2px solid ${FIXED_COLOR}`, outlineOffset: '-2px', boxShadow: `0 0 0 2px ${OPEN_COLOR}` },
  fixedTresorRow: { boxShadow: `inset 3px 0 0 ${OPEN_COLOR}, inset 6px 0 0 ${FIXED_COLOR}` },
  tileSel: { backgroundColor: tokens.colorNeutralBackground1Selected, border: `1px solid ${tokens.colorBrandStroke1}`, ':hover': { backgroundColor: tokens.colorNeutralBackground1Selected } },
  thumb: { aspectRatio: '1 / 1.414', backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusSmall, overflow: 'hidden', display: 'flex',
    alignItems: 'center', justifyContent: 'center', boxShadow: tokens.shadow2,
    '& img': { width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', backgroundColor: '#fff', display: 'block' } },
  tileCheck: { position: 'absolute', top: '6px', left: '6px', backgroundColor: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusMedium },
  tileTitle: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tileSub: { fontSize: '12px', color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minHeight: '16px' },
  textPreview: { width: '100%', height: '100%', overflowY: 'auto', padding: '12px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '8px' },
  textBody: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  noPreview: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' },
  compare: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '8px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3 },
})

type Nav =
  | { kind: 'inbox' } | { kind: 'queue' } | { kind: 'all' } | { kind: 'paperless' } | { kind: 'tresor' } | { kind: 'tresorInbox' } | { kind: 'tresorQueue' } | { kind: 'fixed' } | { kind: 'tresorFixed' } | { kind: 'misplaced' } | { kind: 'tresorMisplaced' } | { kind: 'ai' }
  /** tresor: derselbe Baum über den Dokumenten im Tresor (eigener Abschnitt, grün) */
  | { kind: 'tree'; tree: number; path: { level: string; key: string | null; name: string }[]; tresor?: boolean }
  | { kind: 'entry'; entry: Entry }
  | { kind: 'manage'; list: Kind }

const PAGE = 200
/** Bäume im Tresor: dieselben Bäume, ihre Nummer plus TRESOR_TREE (Daten und Auf-/Zuklappen getrennt von der Dateiablage) */
const TRESOR_TREE = 1000

/** Spalten der Dokumentliste (Rechtsklick auf die Kopfzeile wählt sie) */
const fmtAmount = (cents: number | null | undefined) => cents == null ? '' : (cents / 100).toLocaleString(lang === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'EUR' })

const DOC_COLS: Record<string, ColDef> = {
  amount: { label: () => t('Betrag'), width: 100, sort: 'amount' },
  date: { label: () => t('Datum'), width: 100, sort: 'date' },
  title: { label: () => t('Titel'), width: 380, sort: 'title' },
  correspondent: { label: () => t('Korrespondent'), width: 180, sort: 'correspondent' },
  doctype: { label: () => t('Dokumenttyp'), width: 150, sort: 'doctype' },
  tags: { label: () => t('Tags'), width: 220, sort: 'tags' },
  role: { label: () => t('Rolle'), width: 150, sort: 'role' },
  imported: { label: () => t('Importiert'), width: 140, sort: 'imported' },
  name: { label: () => t('Dateiname'), width: 240, sort: 'name' },
  type: { label: () => t('Dateityp'), width: 130, sort: 'type' },
  size: { label: () => t('Größe'), width: 90, sort: 'size' },
  source: { label: () => t('Quelle'), width: 110, sort: 'source' },
}
const DOC_DEFAULT = ['date', 'title', 'correspondent', 'doctype', 'tags', 'imported']

/** Rotes „!“ an einem Dokument: der Hinweis dazu als Tooltip. */
const ErrorMark = ({ text }: { text: string }) => <Badge size="small" color="danger" style={{ marginLeft: 6 }} title={t(text)} aria-label={t(text)}>!</Badge>

/** Kurzes Datum (Dokumentdatum ist JJJJ-MM-TT ohne Zeit). */
const fmtDay = (d: string | null) => fmtIsoDay(d)
const keyName = (level: string, key: string | null, name: string) => key === null ? t('Unbekannt')
  : level === 'doc_month' || level === 'import_month' ? monthName(key, lang === 'en' ? 'en-GB' : 'de-DE') : name

/** DMS: Dokumente mit Korrespondent (WER), Dokumenttyp (WAS) und Tags (THEMA), Inbox, virtuelle Bäume. */
/** Größte Datei, die das DMS annimmt (Server: DmsImport.MaxBytes). */
const DMS_MAX_BYTES = 200 * 1024 * 1024

export default function DmsView() {
  const s = useStyles()
  const nv = useNavStyles()
  const { fail, notify, undoable } = useApp()
  const { me } = useApp() // [feature:dmtable]
  const mobile = useIsMobile()
  const { prefs, update } = usePrefs()
  const trees: Tree[] = prefs.dmsTrees?.length ? prefs.dmsTrees as Tree[] : defaultTrees()
  const [drawer, toggleSide, closeSide] = useSidePane('dms')
  // Navigationsbereich: am PC immer da (ohne Knopf im Menüband), auf dem Handy aufklappbar
  const sidePane = mobile ? drawer : true
  // Liste oder Kacheln, Kachelgröße: je Person gemerkt
  const tiles = prefs.dmsView === 'tiles'
  const tilePx = prefs.dmsTilePx ?? 180
  // Spalten der Liste wie im Explorer (sortieren, Breite, Reihenfolge, Auswahl), je Person gemerkt
  // Eigene Felder (dmsfields) als zusätzliche Spalten „f:Kennung“
  const fieldDefs = useDmsFields()
  const docCols = useMemo(() => fieldDefs.length === 0 ? DOC_COLS
    : { ...DOC_COLS, ...Object.fromEntries(fieldDefs.map(f => ['f:' + f.id, { label: () => f.name, width: 150, sort: 'f:' + f.id } as ColDef])) }, [fieldDefs])
  const grid = useGridColumns('dms-docs', docCols, DOC_DEFAULT)
  const [fieldsOpen, setFieldsOpen] = useState(false)
  const [state, setState] = useState<State | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [nav, setNavRaw] = useState<Nav>({ kind: 'inbox' })
  // Tastatur wie in Mail und Detailbereich rechts/unten/ausgeblendet (dmskeys)
  const keys = featureOn('dmskeys')
  /** Verwalten-Seite offen: dort gelten die Tasten der Liste der Einträge (nur mit dmskeys) */
  const manageRef = useRef(false)
  manageRef.current = keys && (nav.kind === 'manage' || nav.kind === 'ai')
  const [query, setQuery] = useState('')
  const [range, setRange] = useState<{ docFrom?: string; docTo?: string }>({})
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [total, setTotal] = useState(0)
  const [checked, setChecked] = useState<Set<number>>(new Set())
  // Strg+A markiert alle gezeigten Dokumente (nicht in Eingabefeldern, nur solange das DMS zu sehen ist)
  const allIds = useRef<number[]>([])
  const lastCheck = useRef<number | null>(null)
  const shiftNext = useRef(false)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a' || e.shiftKey || e.altKey) return
      if (!location.hash.startsWith('#/dms') || manageRef.current) return
      const el = e.target as HTMLElement | null
      // Nur Textfelder behalten Strg+A für sich - ein angeklicktes Kontrollkästchen (Kachel markiert) nicht
      if (el && (el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName)
        || (el.tagName === 'INPUT' && !/^(checkbox|radio|button)$/.test((el as HTMLInputElement).type)))) return
      if (document.querySelector('[role=dialog]')) return
      e.preventDefault()
      setChecked(new Set(allIds.current))
    }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])
  // Esc hebt die Auswahl auf (nicht in Eingabefeldern und Dialogen)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !location.hash.startsWith('#/dms') || manageRef.current) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(TEXTAREA|SELECT|INPUT)$/.test(el.tagName)) || document.querySelector('[role=dialog]')) return
      setChecked(c => c.size ? new Set() : c)
    }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])
  // Lupe: Maus auf einem Dokument gedrückt halten → große Vorschau, solange gedrückt; bewegen zeigt den Ausschnitt, am Rand blättern.
  // Handy: langes Drücken beginnt die Auswahl. Danach zählt der Klick, der beim Loslassen kommt, nicht.
  const [peek, setPeek] = useState<{ doc: Doc; page: number; count: number; x: number; y: number } | null>(null)
  const press = useRef<{ id: number; x: number; y: number; timer: number } | null>(null)
  const swallowClick = useRef(false)
  const pageFlip = useRef(0)
  useEffect(() => {
    if (!peek) return
    const move = (e: PointerEvent) => {
      const x = e.clientX / window.innerWidth, y = e.clientY / window.innerHeight
      setPeek(p => {
        if (!p) return p
        // Am linken bzw. rechten Rand blättern (höchstens alle 0,7 Sekunden)
        let page = p.page
        if (Date.now() - pageFlip.current > 700 && (x > 0.96 && page < p.count - 1 || x < 0.04 && page > 0)) { page += x > 0.5 ? 1 : -1; pageFlip.current = Date.now() }
        return { ...p, x, y, page }
      })
    }
    const up = () => { setPeek(null); swallowClick.current = true; setTimeout(() => { swallowClick.current = false }, 300) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) }
  }, [!!peek]) // eslint-disable-line react-hooks/exhaustive-deps
  const [current, setCurrentRaw] = useState<number | null>(null)
  // Detailbereich mit „Übernehmen und schließen“ (dmssave): vor dem Wechsel nicht übernommene Änderungen übernehmen oder verwerfen
  const pendingEdit = useRef<DetailHandle | null>(null)
  const guard = (go: () => void) => {
    const h = pendingEdit.current
    if (!h?.has()) { go(); return }
    askChoice(t('Nicht übernommene Änderungen'), t('Die Änderungen an diesem Dokument sind noch nicht übernommen.'),
      { value: 'save', label: t('Übernehmen') }, { value: 'drop', label: t('Verwerfen') }).then(async a => {
      if (a === null) return
      if (a === 'save' ? await h.save() : (h.drop(), true)) go()
    })
  }
  const setCurrent = (id: number | null) => { if (id === current) return; guard(() => setCurrentRaw(id)) }
  const setNav = (n: Nav | ((x: Nav) => Nav)) => guard(() => setNavRaw(n))
  const [detail, setDetail] = useState(true)
  // Detailbereich (dmskeys): rechts (Breite ziehbar) oder unten zeigt das angeklickte Dokument neben der Liste, Doppelklick bzw. Enter
  // öffnet es groß (full); ausgeblendet öffnet schon der Klick - wie bisher. Auf dem Handy wie bisher
  // [feature:dmspreview]
  // Vorschau-Spalte rechts (nur auf Wunsch, nicht auf dem Handy): Klick zeigt das Dokument dort, Doppelklick öffnet es wie ohne Detailbereich;
  // Detailbereich rechts oder unten und Vorschau schließen sich aus
  const previewFeat = featureOn('dmspreview')
  const previewOn = previewFeat && !mobile && !!prefs.dmsPreview
  const previewW = usePaneWidth('dms.preview', 400, 260, 900)
  const pickDetail = (v: 'right' | 'bottom' | 'off') => update({ dmsDetail: v, ...(v !== 'off' ? { dmsPreview: false } : {}) })
  // [feature:dmspreview:else]
  // const previewOn = false
  // const pickDetail = (v: 'right' | 'bottom' | 'off') => update({ dmsDetail: v })
  // [/feature:dmspreview]
  const pane = keys && !mobile ? (previewOn ? 'off' : prefs.dmsDetail ?? 'off') : null
  const beside = pane === 'right' || pane === 'bottom'
  const [full, setFull] = useState(false)
  useEffect(() => { if (current === null) setFull(false) }, [current])
  const detailW = usePaneWidth('dms.detail', 420, 300, 900)
  // Detailbereich unten: Höhe der Liste ziehbar und gemerkt, wie der Lesebereich in Mail
  const listH = usePaneHeight('dms.listHeight')
  /** Großansicht schließen: neben der Liste bleibt das Dokument gezeigt */
  const closeDoc = () => { if (beside && full) setFull(false); else if (previewOn) setDetail(false); else setCurrent(null) }
  // Anderes Dokument markieren, ohne es zu öffnen; ein schon geöffnetes (ganze Ansicht) wechselt mit
  const select = (id: number) => { if (!beside && !mobile && !(detail && current != null)) setDetail(false); setCurrent(id) }
  const searchInput = useRef<HTMLInputElement>(null)
  const [docText, setDocText] = useState<string | null>(null)
  const [treeData, setTreeData] = useState<Record<number, Node[]>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [editTree, setEditTree] = useState<number | 'new' | null>(null)
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const inTresor = nav.kind === 'tresor' || nav.kind === 'tresorInbox' || nav.kind === 'tresorQueue' || nav.kind === 'tresorFixed' || nav.kind === 'tresorMisplaced' || (nav.kind === 'tree' && !!nav.tresor)
  const shutOld = false
  const shut = inTresor && shutOld

  const filter: Filter = useMemo(() => {
    const base: Filter = nav.kind === 'inbox' ? { inbox: true }
      : nav.kind === 'queue' ? { queued: true }
      : nav.kind === 'paperless' ? { inbox: true, paperlessDiffers: true }
      : nav.kind === 'tresor' ? { area: 'tresor' }
      : nav.kind === 'tresorInbox' ? { area: 'tresor', inbox: true }
      : nav.kind === 'tresorQueue' ? { area: 'tresor', queued: true }
      : nav.kind === 'fixed' ? { fixed: true }
      : nav.kind === 'misplaced' ? { misplaced: true }
      : nav.kind === 'tresorFixed' ? { area: 'tresor', fixed: true }
      : nav.kind === 'tresorMisplaced' ? { area: 'tresor', misplaced: true }
      : nav.kind === 'tree' ? { ...filterOf(nav.path), area: nav.tresor ? 'tresor' : undefined }
      : nav.kind === 'entry' ? (nav.entry.kind === 'correspondent' ? { correspondent: nav.entry.id } : nav.entry.kind === 'doctype' ? { doctype: nav.entry.id } : nav.entry.kind === 'role' ? { role: nav.entry.id } : { tags: [nav.entry.id] })
      : {}
    return { ...base, q: query.trim() || undefined, docFrom: range.docFrom ?? base.docFrom, docTo: range.docTo ?? base.docTo, sort: grid.sort?.key, desc: grid.sort?.desc }
  }, [nav, query, range, grid.sort?.key, grid.sort?.desc])

  // Ablage passt nicht zur Vorgabe (dmsplace): Dokument → Pfad, wohin es gehört; nach jedem Laden der Liste neu (verzögert)
  const [misplaced, setMisplaced] = useState<Record<number, string>>({})
  // [feature:dmstresorplace]
  // Je Bereich (Ablage oder Tresor); die Kennungen der Bereiche sind getrennt gezählt, darum beim Wechsel leeren
  const loadMisplaced = useCallback(() => {
    if (!featureOn('dmsplace') || inTresor && !featureOn('dmstresorplace')) return
    api.get<Record<number, string>>('/api/dms/docs/misplaced' + areaQ(inTresor)).then(setMisplaced).catch(() => {})
  }, [inTresor])
  useEffect(() => setMisplaced({}), [inTresor])
  const placeShown = !inTresor || featureOn('dmstresorplace')
  // [feature:dmstresorplace:else]
  // const loadMisplaced = useCallback(() => {
  //   if (!featureOn('dmsplace')) return
  //   api.get<Record<number, string>>('/api/dms/docs/misplaced').then(setMisplaced).catch(() => {})
  // }, [])
  // const placeShown = !inTresor
  // [/feature:dmstresorplace]
  useEffect(() => { const h = setTimeout(loadMisplaced, 800); return () => clearTimeout(h) }, [docs, loadMisplaced])
  const [plDiff, setPlDiff] = useState(0)
  const loadState = useCallback(() => {
    api.get<{ differing: number }>('/api/dms/paperless/status').then(r => setPlDiff(r.differing)).catch(() => {})
    // Abzeichen in der linken Leiste mitziehen
    return api.get<State>('/api/dms/state').then(st => {
      setInternalAreas(st.internalAreas) // [feature:dmsinternal]
      setState(st); window.dispatchEvent(new Event('dmoffice:dmsstatus'))
    }).catch(fail)
  }, [fail])
  // Tresor anderswo geöffnet oder geschlossen (Kopfzeile, Dateien, Einstellungen): Schloss und Zähler nachziehen
  useEffect(() => {
    const on = () => loadState()
    window.addEventListener(TRESOR_EVENT, on)
    return () => window.removeEventListener(TRESOR_EVENT, on)
  }, [loadState])
  // Jede Ablage hat ihre Inbox und Warteschlange: die Dateiablage oben, der Tresor in seinem Abschnitt
  // Bereich merken; beim Öffnen des DMS den zuletzt gewählten wieder - den Tresor nur, wenn er schon offen ist
  const restored = useRef(false)
  useEffect(() => {
    if (!state || restored.current) return
    restored.current = true
    if (prefs.dmsArea === 'tresor' && state.tresorOpen) void enterTresor({ kind: 'tresorInbox' })
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!restored.current) return
    const area = inTresor ? 'tresor' : 'files'
    if ((prefs.dmsArea ?? 'files') !== area) update({ dmsArea: area })
  }, [inTresor]) // eslint-disable-line react-hooks/exhaustive-deps
  const isInbox = nav.kind === 'inbox' || nav.kind === 'tresorInbox'
  const isQueue = nav.kind === 'queue' || nav.kind === 'tresorQueue'
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const waiting = (inTresor ? state?.tresorQueued : state?.queued) ?? 0
  // Tresor öffnen bzw. schließen (Klick aufs Schloss, Kontextmenü); geschlossen geht es zurück zur Inbox der Dateiablage
  const tresorMenu = useContextMenu<null>()
  // Bereich wählen (gemerkt); der gesperrte Tresor fragt erst nach dem Entsperren
  const switchArea = async (tresor: boolean) => {
    if (tresor === inTresor) return
    if (!tresor) { setNav({ kind: 'inbox' }); return }
    await enterTresor({ kind: 'tresorInbox' })
  }
  /** In den Tresor wechseln: entsperren, falls nötig; schon darin geht es direkt */
  const enterTresor = async (n: Nav) => {
    try { if (inTresor || await requestTresorOpen({ enter: true })) setNav(n) } catch (e) { fail(e) }
  }
  const toggleTresor = async () => {
    try {
      if (state?.tresorOpen) { await closeTresor(); if (inTresor) setNav({ kind: 'inbox' }) }
      else await enterTresor({ kind: 'tresorInbox' })
    } catch (e) { fail(e) }
  }
  // Tresor inzwischen gesperrt (Kopfzeile, Sperrzeit, anderes Gerät): zurück zur Inbox der Dateiablage, sonst fragte jedes Nachladen nach dem Entsperren
  const wasOpen = useRef(false)
  useEffect(() => {
    if (!state) return
    if (wasOpen.current && !state.tresorOpen && inTresor && !pendingEdit.current?.has()) setNavRaw({ kind: 'inbox' })
    wasOpen.current = !!state.tresorOpen
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  const loadEntries = useCallback(() => api.get<Entry[]>('/api/dms/lists').then(setEntries).catch(fail), [fail])
  const loadList = useCallback(async (append = false) => {
    if (nav.kind === 'manage') return
    try {
      const r = await loadDocs(filter, append ? docs?.length ?? 0 : 0, PAGE)
      setDocs(d => append && d ? [...d, ...r.items] : r.items)
      setTotal(r.total)
    } catch (e) { fail(e) }
  }, [filter, nav.kind, docs?.length, fail])
  const loadTree = useCallback((i: number) => {
    const tr = trees[i % TRESOR_TREE]
    if (!tr) return
    api.get<Node[]>('/api/dms/tree?' + q({ levels: tr.levels.join(','), area: i >= TRESOR_TREE ? 'tresor' : undefined }))
      .then(n => setTreeData(x => ({ ...x, [i]: n }))).catch(() => setTreeData(x => { const y = { ...x }; delete y[i]; return y }))
  }, [trees, fail])
  const refresh = useCallback(() => {
    loadState(); loadEntries(); loadList()
    Object.keys(treeData).forEach(k => loadTree(Number(k)))
  }, [loadState, loadEntries, loadList, loadTree, treeData])

  useEffect(() => { loadState(); loadEntries() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Sprung zu einem Dokument (#/dms/doc/<id>, etwa aus der Dateiablage; #/dms/doc/<id>/tresor: Dokument im Tresor, gesperrt erst entsperren):
  // Inbox oder alle Dokumente, das Dokument geöffnet
  const jump = useRef<Doc | null>(null)
  useEffect(() => {
    const go = async () => {
      const m = /^#\/dms\/doc\/(\d+)(\/tresor)?/.exec(location.hash)
      if (!m) return
      history.replaceState(history.state, '', '#/dms')
      const tresor = !!m[2]
      if (tresor && !(await requestTresorOpen({ enter: !inTresor }))) return
      api.get<Doc>('/api/dms/docs/' + m[1] + areaQ(tresor)).then(d => {
        jump.current = d
        const want: Nav = { kind: tresor ? (d.inbox ? 'tresorInbox' : 'tresor') : d.inbox ? 'inbox' : 'all' }
        if (nav.kind === want.kind && docs) { setDocs(x => x && !x.some(y => y.id === d.id) ? [d, ...x] : x); setCurrentRaw(d.id); setDetail(true); jump.current = null }
        else setNavRaw(want)
      }).catch(fail)
    }
    go()
    window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, [nav.kind, docs != null]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const d = jump.current
    if (!d || !docs) return
    jump.current = null
    if (!docs.some(y => y.id === d.id)) setDocs([d, ...docs])
    setCurrentRaw(d.id); setDetail(true)
  }, [docs])
  // Andere Ansicht (etwa Tresor): alte Liste und Auswahl nicht stehen lassen, Stand (Schloss) neu holen
  useEffect(() => { setDocs(null); setCurrent(null); setChecked(new Set()); loadState() }, [nav]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = setTimeout(() => { loadList(); setChecked(new Set()) }, query ? 250 : 0)
    return () => clearTimeout(h)
  }, [filter]) // eslint-disable-line react-hooks/exhaustive-deps
  // Solange Dokumente in Arbeit sind, nachladen (angehalten: nicht)
  useEffect(() => {
    if (!(state?.queued || (state?.tresorOpen && state.tresorQueued)) || state.paused) return
    const h = setTimeout(refresh, 4000)
    return () => clearTimeout(h)
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:dmsinternal]
  // Umstellung auf die geschützte Ablage läuft: Fortschritt nachziehen
  useEffect(() => {
    if (!state?.internalProgress) return
    const h = setTimeout(loadState, 3000)
    return () => clearTimeout(h)
  }, [state, loadState])
  // [/feature:dmsinternal]
  // Zähler auch ohne Warteschlange gelegentlich nachziehen (Quellen legen im Hintergrund ab, auch vor den geschlossenen Tresor)
  useEffect(() => {
    const h = setInterval(() => { if (!document.hidden) loadState() }, 60000)
    return () => clearInterval(h)
  }, [loadState])
  // Zurück auf den Tab: Zähler und Liste neu holen
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') refreshRef.current() }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])

  // Warteschlange anhalten: Quellen nehmen weiter an, verarbeitet wird erst nach dem Fortsetzen
  const pause = (paused: boolean) => api.post('/api/dms/queue/pause', { paused }).then(() => loadState()).catch(fail)

  const doc = docs?.find(d => d.id === current) ?? null
  const byId = useMemo(() => new Map(entries.map(e => [e.id, e])), [entries])

  // ---------------- Hochladen ----------------

  // Kleine Dateien gesammelt, große in Teilen (sendFiles) - eine große Datei geht nie als ein Rumpf durch den Umschlag
  const up = useUploadTask()
  const upload = async (files: FileList | File[]) => {
    if (shut) return
    const all0 = Array.from(files)
    if (!all0.length) return
    // Nur Dokumente (wie der Server, DmsImport.IsDocument): Musik, Programme usw. gleich mit Hinweis aussortieren
    const list = all0.filter(isDmsDocument)
    const off = all0.filter(f => !isDmsDocument(f)).map(f => f.name)
    if (off.length) notify(...rejectedText(off), 'warning')
    if (!list.length) return
    // Wie der Server (DmsImport.MaxBytes): gleich sagen statt erst alles hochzuladen
    const big = list.find(f => f.size > DMS_MAX_BYTES)
    if (big) { fail(new Error(t('„{name}“ ist zu groß für das DMS (höchstens 200 MB je Datei).', { name: big.name }))); return }
    setBusy(true)
    try {
      const rs = await up.run((onProgress, signal) =>
        sendFiles<{ files: { name: string; duplicate?: boolean; rejected?: boolean }[] }>('/api/dms/upload' + areaQ(inTresor), list.map(file => ({ file })), onProgress, signal))
      if (!rs) return
      const back = rs.flatMap(r => r.files)
      const rejected = back.filter(f => f.rejected).map(f => f.name)
      if (rejected.length) notify(...rejectedText(rejected), 'warning')
      const all = back.filter(f => !f.rejected)
      const dup = all.filter(f => f.duplicate).length
      if (all.length) notify(importedText(all.length - dup, dup))
      if (!inTresor) setNav({ kind: 'inbox' })
    } catch (e) { fail(e) } finally { setBusy(false); refresh() }
  }

  // ---------------- Ändern ----------------

  // Bearbeiten in der Liste (dmsinline): welche Zelle gerade eine Auswahl zeigt
  const inline = featureOn('dmsinline')
  const [cellEdit, setCellEdit] = useState<{ id: number; col: string } | null>(null)
  // Angaben übertragen wie der Formatpinsel: Korrespondent, Dokumenttyp und Tags des Quelldokuments auf die angeklickten Dokumente;
  // Titel, Datum, Betrag und Rolle bleiben (sie gehören zum einzelnen Dokument). Aus mit Esc oder erneutem Klick auf den Knopf.
  const [painter, setPainter] = useState<Doc | null>(null)
  const paintBody = (src: Doc) => ({ correspondent: src.correspondent ?? '', doctype: src.doctype ?? '', tags: src.tags.map(x => x.id) })
  const paint = (targets: number[]) => { if (painter && targets.length) change(targets.filter(id => id !== painter.id), { ...paintBody(painter), batch: true }) }
  useEffect(() => {
    if (!painter) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPainter(null) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [painter])
  /** In der Liste getippter neuer Name: anlegen und dem Dokument zuordnen (ohne Namen nichts) */
  const listCreate = async (kind: Kind, name: string, id: number, parent?: string | null) => {
    if (!name) return
    try {
      const created = await api.post<Entry>('/api/dms/lists', { kind, name, parent: parent ?? '' })
      await change([id], kind === 'tag' ? { addTags: [created.id] } : { [kind]: created.id })
    } catch (e) { fail(e) }
  }

  const change = async (ids: number[], body: Record<string, unknown>) => {
    if (shut) return false
    // Mehrere Dokumente auf einmal: vorher fragen (ändert Angaben, Gelerntes und die Ablage aller markierten)
    const meta = ['correspondent', 'doctype', 'addTags', 'removeTags', 'tags', 'title', 'docDate', 'docPeriod', 'amount'].some(k => k in body)
    if (ids.length > 1 && meta && !await askConfirm('', t('Angaben von {n} Dokumenten ändern? Die Dokumente werden danach neu abgelegt, wenn das Ablageprofil den Angaben folgt.', { n: ids.length }), t('Ändern'))) return false
    // Versionen (dmshistory): eine Kennung je Aktion - darüber lässt sich die Änderung als Ganzes zurücknehmen
    const history = featureOn('dmshistory') && meta
    const changeId = history ? Date.now().toString(36) + Math.random().toString(36).slice(2, 10) : undefined
    const area = inTresor
    try {
      const sent = changeId ? { ...body, changeId } : body
      const updated = ids.length === 1 && !body.batch
        ? [await api.put<Doc>(`/api/dms/docs/${ids[0]}` + areaQ(inTresor), sent)]
        : await api.post<Doc[]>('/api/dms/docs/batch' + areaQ(inTresor), { ids, change: sent })
      // Einheitliches Rückgängig (Kennung undoall): auch bei einem einzelnen Dokument
      const one = ids.length === 1 ? (docs ?? []).find(d => d.id === ids[0]) : undefined
      if (changeId && (ids.length > 1 || undoAllOn())) undoable(ids.length > 1 ? t('Angaben von {n} Dokumenten geändert', { n: ids.length })
        : one?.title ? t('Angaben von „{name}“ geändert', { name: one.title }) : t('Angaben geändert'), async () => {
        const r = await api.post<{ restored: number; skipped: number }>('/api/dms/history/undo' + areaQ(area), { change: changeId })
        if (r.skipped) notify(t('{n} Dokumente wurden seitdem erneut geändert und blieben, wie sie sind.', { n: r.skipped }), undefined, 'warning')
        loadState(); loadEntries(); loadList()
      })
      const map = new Map(updated.map(d => [d.id, d]))
      setDocs(d => d?.map(x => map.get(x.id) ?? x) ?? null)
      // Andere offene Dokumente der Inbox ordnet der Server dabei neu ein: Liste neu holen
      loadState(); loadEntries(); loadList()
      Object.keys(treeData).forEach(k => loadTree(Number(k)))
      return true
    } catch (e) { fail(e); return false }
  }
  /** Nach dem Bestätigen der nächste offene Eintrag: der nächste unter dem gezeigten, am Ende der vorige; undefined, wenn das gezeigte nicht dabei war. */
  const nextAfter = (ids: number[]) => {
    const list = docs ?? []
    const at = current !== null && ids.includes(current) ? list.findIndex(x => x.id === current) : -1
    if (at < 0) return undefined
    const open = (x: Doc) => x.inbox && !ids.includes(x.id)
    return { id: (list.slice(at + 1).find(open) ?? list.slice(0, at).reverse().find(open))?.id ?? null }
  }
  const [confirming, setConfirming] = useState(false)
  const confirm = (ids: number[]) => {
    // Danach gleich das nächste Dokument zeigen - zügig eins nach dem anderen durchgehen
    const next = nextAfter(ids)
    setConfirming(true)
    return change(ids, { confirm: true, batch: ids.length > 1 }).then(() => {
      if (isInbox || nav.kind === 'paperless') { setDocs(d => d?.filter(x => !ids.includes(x.id)) ?? null); setTotal(n => Math.max(0, n - ids.length)); setChecked(new Set()) }
      if (next) next.id === null ? setCurrent(null) : select(next.id)
    }).finally(() => setConfirming(false))
  }
  const confirmIcon = confirming ? <ArrowSync20Regular className={s.spin} /> : <Checkmark20Regular />
  // Abweichung: die Angaben aus paperless übernehmen (als bestätigt) - danach wie beim Bestätigen das nächste Dokument
  const takePaperless = async (ids: number[]) => {
    const next = nextAfter(ids)
    try {
      await api.post('/api/dms/paperless/take', { ids })
      setDocs(d => d?.filter(x => !ids.includes(x.id)) ?? null); setTotal(n => Math.max(0, n - ids.length)); setChecked(new Set())
      if (next) next.id === null ? setCurrent(null) : select(next.id)
      loadState(); loadEntries(); Object.keys(treeData).forEach(k => loadTree(Number(k)))
    } catch (e) { fail(e) }
  }
  const noUndo = () => false
  const remove = async (ids: number[]) => {
    if (shut) return
    const chosen = (docs ?? []).filter(d => ids.includes(d.id))
    const external = chosen.filter(d => d.mount).length
    // Noch nicht abgelegt (Warteschlange, Fehler): es gibt keine Datei, die in den Papierkorb käme
    const unplaced = chosen.filter(d => !d.fileId && !d.mount).length
    const n = ids.length
    const one = n === 1
    const text =
      inTresor
      ? (one ? t('1 Dokument wird samt seiner Datei im Tresor endgültig gelöscht. Der Tresor hat keinen Papierkorb.')
        : t('{n} Dokumente werden samt ihren Dateien im Tresor endgültig gelöscht. Der Tresor hat keinen Papierkorb.', { n }))
      : unplaced === n
        ? (one ? t('1 Dokument ist noch nicht abgelegt und wird endgültig gelöscht.') : t('{n} Dokumente sind noch nicht abgelegt und werden endgültig gelöscht.', { n }))
        : external === n
          ? (one ? t('1 Dokument liegt in einem externen Ordner und wird dort samt Original gelöscht.')
            : t('{n} Dokumente liegen in einem externen Ordner und werden dort samt Original gelöscht.', { n }))
          : (!featureOn('filearea') // [feature:desktop] Desktop: die Ablage und ihr Papierkorb sind unsichtbar
            ? (one ? t('1 Dokument wird mit seiner Datei gelöscht.') : t('{n} Dokumente werden mit ihren Dateien gelöscht.', { n }))
              + (noUndo() ? ' ' + t('Das lässt sich nicht rückgängig machen.') : undoAllOn() ? ' ' + t('Direkt danach lässt sich das Löschen rückgängig machen.') : '')
            : one ? t('1 Dokument kommt mit seiner Datei in den Papierkorb der Dateiablage. Dort lässt es sich samt Angaben wiederherstellen.')
            : t('{n} Dokumente kommen mit ihren Dateien in den Papierkorb der Dateiablage. Dort lassen sie sich samt Angaben wiederherstellen.', { n }))
            + (external ? ' ' + (external === 1 ? t('1 davon liegt in einem externen Ordner und wird dort samt Original gelöscht.')
              : t('{n} davon liegen in einem externen Ordner und werden dort samt Original gelöscht.', { n: external })) : '')
            + (unplaced ? ' ' + (unplaced === 1 ? t('1 davon ist noch nicht abgelegt und wird endgültig gelöscht.')
              : t('{n} davon sind noch nicht abgelegt und werden endgültig gelöscht.', { n: unplaced })) : '')
    if (!await askConfirm(t('Dokumente löschen'), text, t('Löschen'))) return
    try {
      const r = await api.post<{ trash?: number[] } | undefined>('/api/dms/docs/delete' + areaQ(inTresor), { ids }); setChecked(new Set()); setCurrent(null); refresh()
      // Einheitliches Rückgängig (Kennung undoall): was im Papierkorb der Dateiablage liegt, kommt samt Angaben zurück
      const trash = r?.trash ?? []
      if (undoAllOn() && trash.length) undoable(trash.length === 1 ? t('Dokument gelöscht') : t('{n} Dokumente gelöscht', { n: trash.length }), async () => {
        try { await api.post('/api/files/trash/restore', { ids: trash }) } finally { refreshRef.current() }
      })
    } catch (e) { fail(e) }
  }
  const setFixed = async (list: Doc[], on: boolean) => {
    const note = inTresor ? ' ' + t('Im Tresor gilt die Fixierung für alle Wege in dmOffice, solange der Tresor entsperrt ist. Die verschlüsselten Dateien lassen sich außerhalb von dmOffice verändern.')
      : list.some(d => d.mount) ? ' ' + t('In externen Ordnern gilt die Fixierung nur innerhalb von dmOffice. Außerhalb von dmOffice lassen sich die Dateien weiterhin ändern.') : ''
    if (!await askConfirm(on ? t('Dokument fixieren') : t('Fixierung aufheben'),
      (on ? t('Das Dokument lässt sich dann nicht mehr ändern oder löschen, bis die Fixierung bewusst aufgehoben wird. Angaben wie Titel und Tags bleiben änderbar, auch verschieben lässt es sich weiterhin.') + note
        : t('Das Dokument lässt sich danach wieder ändern und löschen.')), on ? t('Fixieren') : t('Aufheben'))) return
    try { for (const d of list) await api.post(`/api/dms/docs/${d.id}/fixed` + areaQ(inTresor), { fixed: on }) } catch (e) { fail(e) }
    refresh()
  }
  // Nach Vorgabe ablegen; mit dmsrework und mehreren passenden Ablageprofilen erst das Profil wählen (Ordner und Dateiname kommen von dort)
  const [refiling, setRefiling] = useState<{ docs: Doc[]; profiles: Profile[] } | null>(null)
  const refile = async (ids: number[]) => {
    try {
      if (featureOn('dmsrework')) {
        const list = (docs ?? []).filter(d => ids.includes(d.id))
        const usable = profilesFor(await api.get<Profile[]>('/api/dms/profiles'), list, inTresor)
        if (usable.length > 1) { setRefiling({ docs: list, profiles: usable }); return }
        await api.post('/api/dms/docs/refile' + areaQ(inTresor), { ids, profile: usable[0]?.id })
      } else await api.post('/api/dms/docs/refile' + areaQ(inTresor), { ids })
      notify(t('Nach Vorgabe abgelegt')); loadList()
    } catch (e) { fail(e) }
  }
  // Zurück in die Inbox (dmsrework): wieder unbestätigt, die Datei in den Inbox-Ordner - zum Überarbeiten
  const toInbox = async (ids: number[]) => {
    const list = (docs ?? []).filter(d => ids.includes(d.id) && !d.inbox && d.state === 'done').map(d => d.id)
    if (!list.length) return
    try {
      await api.post('/api/dms/docs/to-inbox' + areaQ(inTresor), { ids: list })
      notify(list.length === 1 ? t('1 Dokument zurück in die Inbox') : t('{n} Dokumente zurück in die Inbox', { n: list.length }))
      setChecked(new Set()); refresh()
    } catch (e) { fail(e) }
  }
  // Zwischen offenem Bereich und Tresor verschieben (Tresor muss auf diesem Gerät offen sein; sonst fragt der Öffnen-Dialog)
  // Zwischen offenem Bereich und Tresor: Dialog mit Wahl des Ablageprofils und Zielpfad
  const [moving, setMoving] = useState<Doc[] | null>(null)
  const moveArea = (ids: number[]) => setMoving((docs ?? []).filter(d => ids.includes(d.id)))
  // Ziehen und Ablegen: Dokumente auf „Inbox“/„Alle Dokumente“ des anderen Bereichs (offen ↔ Tresor) = dorthin verschieben
  const DRAG_DOCS = 'application/x-dmoffice-dms-docs'
  const dragDoc = (d: { id: number }) => ({
    draggable: !shut,
    onDragStart: (e: React.DragEvent) => {
      if (peek || press.current) { if (press.current) { clearTimeout(press.current.timer); press.current = null } if (peek) { e.preventDefault(); return } }
      const ids = checked.has(d.id) ? [...checked] : [d.id]
      e.dataTransfer.setData(DRAG_DOCS, JSON.stringify(ids))
      // Beides erlauben: auf einen Bereich = verschieben, auf einen Eintrag im Baum = zuordnen. Passt die Wirkung am Ziel nicht dazu, verweigert der Browser das Ablegen
      e.dataTransfer.effectAllowed = 'copyMove'
    },
  })
  const [dropOn, setDropOn] = useState<string | null>(null)
  /** Ablegen auf einem Bereich: nur der jeweils andere (aus dem Tresor nach offen und umgekehrt). */
  const inboxDrop = (key: string) => !featureOn('dmsrework') ? {} : {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG_DOCS)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropOn(key) } },
    onDragLeave: () => setDropOn(k => (k === key ? null : k)),
    onDrop: (e: React.DragEvent) => {
      setDropOn(null)
      const raw = e.dataTransfer.getData(DRAG_DOCS)
      if (!raw) return
      e.preventDefault()
      try { toInbox(JSON.parse(raw) as number[]) } catch { /* fremde Daten */ }
    },
  }
  const areaDrop = (key: string, toTresor: boolean) => inTresor === toTresor || shutOld ? {} : {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG_DOCS)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropOn(key) } },
    onDragLeave: () => setDropOn(k => (k === key ? null : k)),
    onDrop: (e: React.DragEvent) => {
      setDropOn(null)
      const raw = e.dataTransfer.getData(DRAG_DOCS)
      if (!raw) return
      e.preventDefault()
      try { moveArea(JSON.parse(raw) as number[]) } catch { /* fremde Daten */ }
    },
  }

  // Dokumente auf einen Eintrag im Baum ziehen = zuordnen (Korrespondent, Dokumenttyp; Tag kommt dazu). Verweilen auf einem
  // zugeklappten Ast klappt ihn auf, damit sich tiefer liegende Einträge erreichen lassen
  const expandTimer = useRef<{ key: string; h: number } | null>(null)
  const stopExpand = (key?: string) => {
    if (expandTimer.current && (!key || expandTimer.current.key === key)) { clearTimeout(expandTimer.current.h); expandTimer.current = null }
  }
  const startExpand = (key: string, toggle?: { open: boolean; on: () => void }) => {
    if (!toggle || toggle.open || expandTimer.current?.key === key) return
    stopExpand()
    expandTimer.current = { key, h: window.setTimeout(() => { expandTimer.current = null; toggle.on() }, 700) }
  }
  /** Zeile ohne Zuordnung (Baumkopf, Jahr, Monat, „Unbekannt“): kein Ziel, aber Verweilen klappt sie auf. */
  const hoverOpen = (key: string, toggle?: { open: boolean; on: () => void }) => ({
    onDragOver: () => startExpand(key, toggle),
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) stopExpand(key) },
  })
  const assign = async (ids: number[], entry: Entry) => {
    const body = entry.kind === 'tag' ? { addTags: [entry.id] } : entry.kind === 'correspondent' || entry.kind === 'doctype' ? { [entry.kind]: entry.id } : null
    // Dokumente in der Warteschlange lässt der Server aus
    const ready = ids.filter(id => docs?.find(d => d.id === id)?.state !== 'queued')
    if (!body || !ready.length) return
    if (!await change(ready, { ...body, batch: true })) return
    // Die Dokumente können aus der gezeigten Liste verschwinden: keine unsichtbare Auswahl stehen lassen
    setChecked(new Set())
    notify(t(ready.length === 1 ? '1 Dokument: {kind} „{name}“' : '{n} Dokumente: {kind} „{name}“', { n: ready.length, kind: kindLabel(entry.kind), name: entry.name }))
  }
  const entryDrop = (entry: Entry, key: string, toggle?: { open: boolean; on: () => void }) => {
    const base = act.dnd(entry)
    return {
      ...base,
      onDragOver: (e: React.DragEvent) => {
        startExpand(key, toggle)
        if (e.dataTransfer.types.includes(DRAG_DOCS)) {
          // Nur im eigenen Bereich zuordnen: Dokumente der Dateiablage nicht auf einen Baum im Tresor (und umgekehrt)
          if (entry.kind === 'role' || (Number(key.split('|')[0]) >= TRESOR_TREE) !== inTresor) return
          e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropOn(key)
          return
        }
        base.onDragOver(e)
      },
      onDragLeave: (e: React.DragEvent) => {
        // Über die Kinder der Zeile hinweg gilt sie nicht als verlassen
        if (e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) return
        stopExpand(key); setDropOn(k => (k === key ? null : k)); base.onDragLeave()
      },
      onDrop: (e: React.DragEvent) => {
        stopExpand()
        const raw = e.dataTransfer.getData(DRAG_DOCS)
        if (!raw) { base.onDrop(e); return }
        e.preventDefault(); setDropOn(null)
        try { assign(JSON.parse(raw) as number[], entry) } catch { /* fremde Daten */ }
      },
    }
  }

  // Dokumente auf ein Jahr oder einen Monat (Ebene Dokumentdatum) ziehen: Jahr bzw. Monat des Dokumentdatums ändern, der Tag bleibt
  const datePeriod = async (ids: number[], period: string, label: string) => {
    const ready = ids.filter(id => docs?.find(d => d.id === id)?.state !== 'queued')
    if (!ready.length) return
    if (!await change(ready, { docPeriod: period, batch: true })) return
    setChecked(new Set())
    notify(t(ready.length === 1 ? '1 Dokument: Dokumentdatum {name}' : '{n} Dokumente: Dokumentdatum {name}', { n: ready.length, name: label }))
  }
  const periodDrop = (period: string, label: string, key: string, toggle?: { open: boolean; on: () => void }) => ({
    onDragOver: (e: React.DragEvent) => {
      startExpand(key, toggle)
      if (!e.dataTransfer.types.includes(DRAG_DOCS) || (Number(key.split('|')[0]) >= TRESOR_TREE) !== inTresor) return
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropOn(key)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) return
      stopExpand(key); setDropOn(k => (k === key ? null : k))
    },
    onDrop: (e: React.DragEvent) => {
      stopExpand(); setDropOn(null)
      const raw = e.dataTransfer.getData(DRAG_DOCS)
      if (!raw) return
      e.preventDefault()
      try { datePeriod(JSON.parse(raw) as number[], period, label) } catch { /* fremde Daten */ }
    },
  })

  // Kontextmenü an einem Dokument: gilt für die markierten, wenn es dazugehört, sonst für dieses eine
  const docMenu = useContextMenu<number[]>()
  const docContext = (d: Doc) => ({ onContextMenu: (e: React.MouseEvent) => docMenu.open(e, checked.has(d.id) ? [...checked] : [d.id]) })

  // ---------------- Seitenleiste ----------------

  // Einträge (Korrespondenten, Dokumenttypen, Tags) im Baum: Kontextmenü, „…“, Ziehen auf einen anderen = darunter einordnen
  // KI-Prüfung (dmsaicheck): Rechtsklick auf einen Eintrag bzw. eine Liste im Baum
  const [aiStart, setAiStart] = useState<{ kind: Kind; entry: Entry | null } | null>(null)
  const aiOn = featureOn('dmsaicheck') && !!state?.aiAllowed
  // „Unbekannt“ im Baum (Dokumente ohne Wert): dieselbe KI-Einordnung wie am Baumkopf, per Rechtsklick und im Menüband; nur Ablage, nie Tresor
  const unknownKind = (level: string, key: string | null, tresor: boolean): Kind | null =>
    key === null && !tresor && (level === 'correspondent' || level === 'doctype' || level === 'tag') ? level : null
  const navUnknown = nav.kind === 'tree' && nav.path.length ? unknownKind(nav.path[nav.path.length - 1].level, nav.path[nav.path.length - 1].key, !!nav.tresor) : null
  // [feature:dmsreclass]
  // Neu einordnen: „Unbekannt“, ein Eintrag als Sammelstelle (etwa ein Korrespondent „Unbekannt“) oder markierte Dokumente; nur Ablage, nie Tresor
  const [reclass, setReclass] = useState<{ field: Exclude<Kind, 'role'> | null; entry: Entry | null; ids: number[] | null } | null>(null)
  const reclassOn = featureOn('dmsreclass')
  const reclassItem = (field: Kind, entry: Entry | null) => reclassOn && field !== 'role' ? [{ label: t('Neu einordnen …'), onClick: () => setReclass({ field, entry, ids: null }) }] : []
  const navEntry = nav.kind === 'tree' && !nav.tresor && nav.path.length ? byId.get(nav.path[nav.path.length - 1].key ?? '') : undefined
  const navCollect = navEntry && navEntry.kind !== 'role' ? navEntry : undefined
  const reclassAt = (ids: number[] | null) => setReclass({ field: (navUnknown ?? navCollect?.kind ?? null) as Exclude<Kind, 'role'> | null, entry: navUnknown ? null : navCollect ?? null, ids })
  // [/feature:dmsreclass]
  const act = useEntryActions(entries, () => { loadEntries(); loadList(); Object.keys(treeData).forEach(k => loadTree(Number(k))) },
    aiOn ? (kind, entry) => setAiStart({ kind, entry }) : undefined)
  const [treePicked, setTreePicked] = useState<Set<string>>(new Set())
  const navRow = (key: string, active: boolean, icon: React.ReactNode, label: string, count: number | null, onClick: () => void, depth = 0,
    toggle?: { open: boolean; on: () => void }, entry?: Entry, menu?: (e: React.MouseEvent) => void, drop?: object, inTree = false) => (
    <div key={key} className={mergeClasses(nv.row, (active || (entry && treePicked.has(entry.id))) && nv.active)} style={{ paddingLeft: 8 + depth * 14, ...((entry && act.over === entry.id) || dropOn === key ? { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: -2 } : {}) }}
      onClick={ev => {
        // Strg+Klick im Baum: mehrere Einträge auswählen, etwa zum Löschen
        if (entry && (ev.ctrlKey || ev.metaKey)) { setTreePicked(p => { const x = new Set(p); if (x.has(entry.id)) x.delete(entry.id); else x.add(entry.id); return x }); return }
        setTreePicked(new Set()); onClick(); if (mobile) closeSide()
      }}
      {...(drop ?? {})}
      {...(entry ? { ...entryDrop(entry, key, toggle), onContextMenu: (e: React.MouseEvent) => {
        const list = treePicked.has(entry.id) && treePicked.size > 1 ? entries.filter(x => treePicked.has(x.id)) : null
        // [feature:dmsreclass]
        const extra = [...(list ? [{ label: t('{n} Einträge löschen', { n: list.length }), onClick: async () => { if (await act.removeMany(list)) setTreePicked(new Set()) } }] : []),
          ...(Number(key.split('|')[0]) < TRESOR_TREE ? reclassItem(entry.kind, entry) : [])]
        act.openMenu(e, entry.kind, entry, extra.length ? extra : undefined)
        // [feature:dmsreclass:else]
        // act.openMenu(e, entry.kind, entry, list ? [{ label: t('{n} Einträge löschen', { n: list.length }), onClick: async () => { if (await act.removeMany(list)) setTreePicked(new Set()) } }] : undefined)
        // [/feature:dmsreclass]
      } } : menu ? { onContextMenu: menu } : {})}>
      {/* Baum: Platz für den Pfeil immer frei, das Symbol steht bei allen Einträgen an derselben Stelle */}
      {(toggle || inTree) && <span onClick={toggle ? e => { e.stopPropagation(); toggle.on() } : undefined} style={{ display: 'inline-flex', width: 16, flexShrink: 0 }}>{toggle && (toggle.open ? <ChevronDown16Regular /> : <ChevronRight16Regular />)}</span>}
      {icon}
      {/* Schmale Leiste: abgeschnittene Beschriftung beim Darüberfahren ganz zeigen */}
      <span className={nv.name} title={label}>{label}</span>
      {/* [feature:dmsreclass] */}
      {entry && <Button className="dm-more" appearance="transparent" size="small" icon={<MoreHorizontal20Regular />} aria-label={t('Weitere Aktionen')}
        onClick={e => act.openMenu(e, entry.kind, entry, Number(key.split('|')[0]) < TRESOR_TREE && reclassItem(entry.kind, entry).length ? reclassItem(entry.kind, entry) : undefined)} />}
      {/* [feature:dmsreclass:else] */}
      {/* {entry && <Button className="dm-more" appearance="transparent" size="small" icon={<MoreHorizontal20Regular />} aria-label={t('Weitere Aktionen')} */}
      {/*   onClick={e => act.openMenu(e, entry.kind, entry)} />} */}
      {/* [/feature:dmsreclass] */}
      {count !== null && <span className={nv.count}>{count}</span>}
    </div>
  )
  const treeRows = (i: number, nodes: Node[], path: { level: string; key: string | null; name: string }[], depth: number): React.ReactNode[] =>
    nodes.flatMap(n => {
      const p = [...path, { level: n.level, key: n.key, name: n.name }]
      const id = `${i}|` + p.map(x => `${x.level}:${x.key}`).join('/')
      const isOpen = open.has(id)
      const tresorTree = i >= TRESOR_TREE
      const active = nav.kind === 'tree' && nav.tree === i % TRESOR_TREE && !!nav.tresor === tresorTree && nav.path.map(x => `${x.level}:${x.key}`).join('/') === p.map(x => `${x.level}:${x.key}`).join('/')
      const entry = n.key !== null && (n.level === 'correspondent' || n.level === 'doctype' || n.level === 'tag' || n.level === 'role') ? byId.get(n.key) : undefined
      const toggle = n.children.length ? { open: isOpen, on: () => setOpen(o => { const x = new Set(o); if (x.has(id)) x.delete(id); else x.add(id); return x }) } : undefined
      const period = n.key !== null && (n.level === 'doc_year' || n.level === 'doc_month') && featureOn('dmsyear') ? n.key : null
      const label = keyName(n.level, n.key, n.name)
      const row = navRow(id, active, <Folder20Regular style={tresorTree ? { color: OPEN_COLOR } : undefined} />, label, n.count,
        () => setNav({ kind: 'tree', tree: i % TRESOR_TREE, path: p, tresor: tresorTree }), depth,
        // [feature:dmsreclass]
        toggle, entry, (k => k ? (e: React.MouseEvent) => act.openMenu(e, k, null, reclassItem(k, null).length ? reclassItem(k, null) : undefined) : undefined)(unknownKind(n.level, n.key, tresorTree)), entry ? undefined : period ? periodDrop(period, label, id, toggle) : hoverOpen(id, toggle), true)
        // [feature:dmsreclass:else]
        // toggle, entry, (k => k ? (e: React.MouseEvent) => act.openMenu(e, k, null) : undefined)(unknownKind(n.level, n.key, tresorTree)), entry ? undefined : period ? periodDrop(period, label, id, toggle) : hoverOpen(id, toggle), true)
        // [/feature:dmsreclass]
      return [row, ...(isOpen ? treeRows(i, n.children, p, depth + 1) : [])]
    })

  /** Köpfe der Bäume samt geöffneten Zweigen; base 0 = Dateiablage, TRESOR_TREE = dieselben Bäume über dem Tresor (grün, eingerückt). */
  const treeHeads = (base: number, depth: number) => trees.map((tr, n) => {
    const i = base + n
    const id = `tree-${i}`
    const isOpen = open.has(id)
    const green = base >= TRESOR_TREE ? { color: OPEN_COLOR } : undefined
    const toggle = { open: isOpen, on: () => setOpen(o => { const x = new Set(o); if (x.has(id)) x.delete(id); else { x.add(id); if (!treeData[i]) loadTree(i) } return x }) }
    return [
      <div key={id} className={nv.row} style={{ paddingLeft: 8 + depth * 14 }}
        onClick={toggle.on} {...hoverOpen(id, toggle)}
        onContextMenu={e => {
          // Baumkopf: „Neuer Eintrag …“ für die erste Ebene (wenn sie Einträge hat) und „Baum bearbeiten …“
          const first = tr.levels[0]
          if (first === 'correspondent' || first === 'doctype' || first === 'tag' || first === 'role') act.openMenu(e, first, null, [{ label: t('Baum bearbeiten …'), onClick: () => setEditTree(n) }])
          else { e.preventDefault(); setEditTree(n) }
        }}>
        {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
        <TextBulletListTree20Regular style={green} />
        <span className={nv.name}>{tr.name}</span>
        <Button className="dm-more" appearance="transparent" size="small" icon={<Settings20Regular />} aria-label={t('Baum bearbeiten')}
          onClick={e => { e.stopPropagation(); setEditTree(n) }} />
      </div>,
      ...(isOpen ? (treeData[i] ? treeRows(i, treeData[i], [], depth + 1) : [<Spinner key={id + 's'} size="tiny" />]) : []),
    ]
  })

  const side = (
    <SidePane as="aside" className={mergeClasses(s.side, nv.pane)} open={sidePane} onClose={closeSide} width={{ key: 'dms.side', def: 240 }}>
      {/* Zwei Bereiche: Ablage und Tresor. Gezeigt werden nur Dokumente und Bäume des gewählten; Dokumente auf den anderen ziehen = dorthin verschieben */}
      {state?.tresor && <AreaSwitch>
        <AreaButton tone="brand" active={!inTresor} icon={<Folder20Regular />} label={t('area|Ablage')} onClick={() => switchArea(false)} {...areaDrop('area-files', false)}
          style={dropOn === 'area-files' ? { outline: `2px solid ${tokens.colorBrandStroke1}` } : undefined} />
        <AreaButton tone="green" active={inTresor} label={t('Tresor')} onClick={() => switchArea(true)} {...areaDrop('area-tresor', true)}
          icon={state.tresorOpen ? <LockOpen20Regular style={{ color: OPEN_COLOR }} /> : <LockClosed20Regular />}
          trailing={!state.tresorOpen && !!state.tresorWaiting && <span className={nv.count}>{state.tresorWaiting}</span>}
          onContextMenu={e => tresorMenu.open(e, null)} title={state.tresorOpen ? undefined : t('Tresor entsperren')}
          style={dropOn === 'area-tresor' ? { outline: `2px solid ${OPEN_COLOR}` } : undefined} />
      </AreaSwitch>}
      <ContextMenu at={tresorMenu.ctx?.at} onClose={tresorMenu.close}>
        <MenuItem icon={state?.tresorOpen ? <LockClosed20Regular /> : <LockOpen20Regular />} onClick={toggleTresor}>
          {state?.tresorOpen ? t('Tresor sperren') : t('Tresor entsperren')}
        </MenuItem>
      </ContextMenu>
      <div className={mergeClasses(nv.section, !state?.tresor && nv.first)}>{t('Dokumente')}</div>
      {!inTresor ? <>
        {navRow('inbox', nav.kind === 'inbox', <MailInbox20Regular />, t('Inbox'), state?.inbox ?? null, () => setNav({ kind: 'inbox' }), 0, undefined, undefined, undefined, inboxDrop('inbox'))}
        {(!!state?.queued || state?.paused || nav.kind === 'queue') && navRow('queue', nav.kind === 'queue',
          state?.paused ? <Pause20Regular /> : <Hourglass20Regular />, state?.paused ? t('Warteschlange (angehalten)') : t('Warteschlange'), state?.queued || null,
          () => setNav({ kind: 'queue' }))}
        {navRow('all', nav.kind === 'all', <DocumentBulletList20Regular />, t('Alle Dokumente'), state?.all || null, () => setNav({ kind: 'all' }))}
        {navRow('fixed', nav.kind === 'fixed', <LockClosed20Regular style={{ color: FIXED_COLOR }} />, t('Fixiert'), state?.fixedCount || null, () => setNav({ kind: 'fixed' }))}
        {aiOn && navRow('ai', nav.kind === 'ai', <Sparkle20Regular />, t('KI-Vorschläge'), null, () => setNav({ kind: 'ai' }))}
        {featureOn('dmsplace') && navRow('misplaced', nav.kind === 'misplaced', <FolderArrowRight20Regular />, t('Nicht nach Vorgabe abgelegt'), Object.keys(misplaced).length || null, () => setNav({ kind: 'misplaced' }))}
        {(plDiff > 0 || nav.kind === 'paperless') && navRow('paperless', nav.kind === 'paperless', <ArrowSwap20Regular />, t('Abweichung von paperless'), plDiff, () => setNav({ kind: 'paperless' }))}
      </> : <>
        {/* Tresor: die Symbole grün - man sieht, in welchem Bereich man ist */}
        {navRow('tresorInbox', nav.kind === 'tresorInbox', <MailInbox20Regular style={{ color: OPEN_COLOR }} />, t('Inbox'), state?.tresorInbox || null, () => { void enterTresor({ kind: 'tresorInbox' }) }, 0, undefined, undefined, undefined, inboxDrop('tresorInbox'))}
        {(!!state?.tresorQueued || nav.kind === 'tresorQueue') && navRow('tresorQueue', nav.kind === 'tresorQueue',
          state?.paused ? <Pause20Regular style={{ color: OPEN_COLOR }} /> : <Hourglass20Regular style={{ color: OPEN_COLOR }} />,
          state?.paused ? t('Warteschlange (angehalten)') : t('Warteschlange'), state?.tresorQueued || null, () => { void enterTresor({ kind: 'tresorQueue' }) })}
        {navRow('tresor', nav.kind === 'tresor', <DocumentBulletList20Regular style={{ color: OPEN_COLOR }} />, t('Alle Dokumente'), state?.tresorAll || null, () => { void enterTresor({ kind: 'tresor' }) })}
        {navRow('tresorFixed', nav.kind === 'tresorFixed', <LockClosed20Regular style={{ color: FIXED_COLOR }} />, t('Fixiert'), state?.tresorFixed || null, () => { void enterTresor({ kind: 'tresorFixed' }) })}
        {/* [feature:dmstresorplace] */}
        {featureOn('dmsplace') && featureOn('dmstresorplace') && navRow('tresorMisplaced', nav.kind === 'tresorMisplaced', <FolderArrowRight20Regular style={{ color: OPEN_COLOR }} />, t('Nicht nach Vorgabe abgelegt'), Object.keys(misplaced).length || null, () => { void enterTresor({ kind: 'tresorMisplaced' }) })}
        {/* [/feature:dmstresorplace] */}
      </>}
      {/* Neuer Baum: im Menüband */}
      <div className={nv.section}>{t('Bäume')}</div>
      {treeHeads(inTresor ? TRESOR_TREE : 0, 0)}
      <div className={nv.section}>{t('Verwalten')}</div>
      {navRow('m-c', nav.kind === 'manage' && nav.list === 'correspondent', <Person20Regular />, t('Korrespondenten'), entries.filter(e => e.kind === 'correspondent').length, () => setNav({ kind: 'manage', list: 'correspondent' }))}
      {navRow('m-d', nav.kind === 'manage' && nav.list === 'doctype', <NumberSymbol20Regular />, t('Dokumenttypen'), entries.filter(e => e.kind === 'doctype').length, () => setNav({ kind: 'manage', list: 'doctype' }))}
      {navRow('m-t', nav.kind === 'manage' && nav.list === 'tag', <Tag20Regular />, t('Tags'), entries.filter(e => e.kind === 'tag').length, () => setNav({ kind: 'manage', list: 'tag' }))}
      {navRow('m-r', nav.kind === 'manage' && nav.list === 'role', <Ribbon20Regular />, t('Rollen'), entries.filter(e => e.kind === 'role').length, () => setNav({ kind: 'manage', list: 'role' }))}
      {featureOn('dmsfields') && navRow('m-f', fieldsOpen, <TextboxSettings20Regular />, t('Eigene Felder'), fieldDefs.length, () => setFieldsOpen(true))}
      {navRow('settings', false, <Settings20Regular />, t('Quellen und Ablageprofile'), null, () => { location.hash = '#/settings/dms-sources' })}
      {act.ui}
    </SidePane>
  )

  // ---------------- Liste ----------------

  const heading = nav.kind === 'ai' ? t('KI-Vorschläge') : nav.kind === 'misplaced' ? t('Nicht nach Vorgabe abgelegt') : nav.kind === 'fixed' ? t('Fixiert') : nav.kind === 'tresorFixed' ? t('Tresor') + ' › ' + t('Fixiert') : nav.kind === 'tresorMisplaced' ? t('Tresor') + ' › ' + t('Nicht nach Vorgabe abgelegt') : nav.kind === 'inbox' ? t('Inbox') : nav.kind === 'queue' ? t('Warteschlange') : nav.kind === 'all' ? t('Alle Dokumente') : nav.kind === 'tresor' ? t('Tresor') + ' › ' + t('Alle Dokumente')
    : nav.kind === 'tresorInbox' ? t('Tresor') + ' › ' + t('Inbox') : nav.kind === 'tresorQueue' ? t('Tresor') + ' › ' + t('Warteschlange') : nav.kind === 'paperless' ? t('Abweichung von paperless')
    : nav.kind === 'entry' ? `${kindLabel(nav.entry.kind)}: ${fullName(entries, nav.entry.id)}`
    : nav.kind === 'tree' ? [trees[nav.tree]?.name, ...nav.path.map(p => keyName(p.level, p.key, p.name))].join(' › ')
    : ''
  const tagChip = (id: string, auto: boolean, onRemove?: () => void, style?: React.CSSProperties) => {
    const e = byId.get(id)
    if (!e) return null
    return <span key={id} className={mergeClasses(s.chip, auto && s.chipAuto)} style={{ backgroundColor: e.color ?? '#d0d0d0', color: textOn(e.color ?? '#d0d0d0'), ...style }} title={auto ? e.name + ' – ' + t('Noch nicht bestätigt') : e.name}>{e.name}
      {onRemove && <span className={s.chipX} role="button" aria-label={t('Tag entfernen')} title={t('Tag entfernen')}
        onClick={ev => { ev.stopPropagation(); onRemove() }}><Dismiss12Regular /></span>}</span>
  }
  const all = docs ?? []
  allIds.current = all.map(d => d.id)
  const allChecked = all.length > 0 && all.every(d => checked.has(d.id))
  const ids = [...checked]
  // [feature:dmtable]
  /** Auswahl als Tabelle; ohne Auswahl (null) die ganze Liste, auch was noch nicht geladen ist */
  const asTable = (pick: number[] | null) => openAsTable({ name: heading, vault: inTresor,
    build: async () => (await import('../office/sources/areas')).dmsTable(heading, { docs: pick ? docs?.filter(d => pick.includes(d.id)) : undefined, filter, entries, vault: inTresor, me: me.id }) })
  // [/feature:dmtable]
  // Fixieren und Aufheben für genau ein Dokument: das markierte, sonst das geöffnete (Einzelklick markiert nur)
  const fixDoc = checked.size === 1 ? (docs ?? []).find(d => checked.has(d.id)) ?? null : checked.size ? null : doc
  // Angaben übertragen: Quelle ist das geöffnete Dokument, sonst das eine markierte
  const paintSource = doc ?? (checked.size === 1 ? (docs ?? []).find(d => checked.has(d.id)) ?? null : null)
  // Download des Browsers: Scheitert er, steht die Meldung hier und nicht auf einer eigenen Seite
  const browserDownload = async (list: number[], original = false) => {
    if (!list.length) return
    // Das ZIP speichert der Browser erst, wenn es vollständig da ist
    if (list.length > 1) notify(t('Die Dokumente werden geladen …'), undefined, 'info')
    try {
      // [feature:dmsdownload]
      const name = original ? await downloadOriginal(list[0], inTresor) : await downloadDocs(list, inTresor)
      if (!inTresor && featureOn('dmsdownload')
      ) notify(t('„{name}“ ist im Download-Ordner gespeichert.', { name }))
      // [feature:dmsdownload:else]
      // await (original ? downloadOriginal(list[0], inTresor) : downloadDocs(list, inTresor))
      // [/feature:dmsdownload]
      if (inTresor && (!original
        || featureOn('dmsdownload') // [feature:dmsdownload]
      )) notify(t('Aus dem Tresor heruntergeladen'), t('Die Datei liegt jetzt unverschlüsselt in deinem Download-Ordner.'))
    } catch (e) { fail(e) }
  }
  const docSave = useDocSave(inTresor, w => void browserDownload(w.ids, w.original)) // [feature:dmsdownload]
  const download = (list: number[], original = false) => {
    if (featureOn('dmsdownload')) { void docSave.download({ ids: list, original }); return } // [feature:dmsdownload]
    void browserDownload(list, original)
  }
  // Unbestätigte (Inbox) werden bestätigt - das legt sie nach dem Ordnermuster ab; „Nach Vorgabe ablegen“ gilt nur für Bestätigte
  const target = checked.size ? (docs ?? []).filter(d => checked.has(d.id)) : doc ? [doc] : []
  const toConfirm = target.filter(d => d.inbox).map(d => d.id)
  const toRefile = target.filter(d => !d.inbox && d.state === 'done').map(d => d.id)
  const inboxView = isInbox || nav.kind === 'paperless'

  const listBody = () => {
    if (docs === null) return <Spinner style={{ margin: 24 }} />
    const nothing = docs.length === 0 && (!query && !isQueue && !shut ? (
      <EmptyState icon={<DocumentText20Regular />} title={isInbox ? t('Die Inbox ist leer') : t('Noch keine Dokumente')}
        text={t('Dokumente kommen über Hochladen, Ziehen und Ablegen hierher oder über eine Quelle (überwachter Ordner).')}
        action={{ label: t('Hochladen'), icon: <ArrowUpload20Regular />, onClick: () => fileInput.current?.click() }}>
        {isInbox && !!waiting && <Text size={200} className={s.muted}>{waiting === 1 ? t('1 Dokument wartet noch auf die Verarbeitung (Warteschlange).') : t('{n} Dokumente warten noch auf die Verarbeitung (Warteschlange).', { n: waiting })}</Text>}
      </EmptyState>
    ) : (
      <div className={s.empty}>
        <DocumentText20Regular />
        <Text>{isQueue ? t('Die Warteschlange ist leer.') : t('Nichts gefunden.')}</Text>
      </div>
    ))
    if (tiles && nothing) return nothing
    // Mit dmsinline wie in der Galerie und in Finanzen: Einzelklick markiert (mit Strg dazu, mit Umschalt bis hierher), Doppelklick öffnet;
    // auf dem Handy öffnet ein Tippen
    // Klick auf ein Dokument: Ist etwas markiert, schaltet er nur die Markierung um (die Großansicht bleibt zu - öffnen per Doppelklick
    // oder Kontextmenü „Öffnen“); sonst öffnet er es. Strg/Umschalt markieren dazu bzw. bis hierher. Auf dem Handy beginnt langes
    // Drücken die Auswahl.
    const pick = (d: Doc, e?: React.MouseEvent) => {
      if (swallowClick.current) { swallowClick.current = false; return }
      if (painter) { if (d.id !== painter.id && d.state !== 'queued') paint([d.id]); return }
      if (e?.ctrlKey || e?.metaKey || checked.size > 0 && !e?.shiftKey) {
        lastCheck.current = d.id
        setChecked(c => { const n = new Set(c); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n })
        return
      }
      if (e?.shiftKey && lastCheck.current != null) { shiftNext.current = true; check(d, true); return }
      lastCheck.current = d.id
      // Wie in allen Tabellen: Klick wählt aus, Doppelklick öffnet. Mit Detailbereich neben der Liste zeigt der Klick ihn, auf dem Handy öffnet das Antippen.
      if (beside || mobile) { setCurrent(d.id); setDetail(true) } else select(d.id)
    }
    const open = (d: Doc) => { if (painter) return; setCurrent(d.id); setDetail(true); if (beside) setFull(true) }
    // Gedrückt halten: Maus → Lupe, Finger → Auswahl beginnen; Bewegen vorher bricht ab (dann ist es Ziehen bzw. Rollen)
    const hold = (d: Doc) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (painter || e.button !== 0 || d.state === 'queued') return
        const touch = e.pointerType !== 'mouse'
        const timer = window.setTimeout(() => {
          press.current = null
          if (touch) { swallowClick.current = true; lastCheck.current = d.id; setChecked(c => new Set(c).add(d.id)); navigator.vibrate?.(20) }
          else setPeek({ doc: d, page: 0, count: 1, x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight })
        }, touch ? 500 : 700)
        press.current = { id: d.id, x: e.clientX, y: e.clientY, timer }
      },
      onPointerMove: (e: React.PointerEvent) => {
        const p = press.current
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) { clearTimeout(p.timer); press.current = null }
      },
      onPointerUp: () => { if (press.current) { clearTimeout(press.current.timer); press.current = null } },
      onPointerLeave: () => { if (press.current) { clearTimeout(press.current.timer); press.current = null } },
    })
    // Ablage passt nicht zur Vorgabe: kleines Symbol mit dem Ziel im Tooltip
    const placeMark = (d: Doc) => placeShown && misplaced[d.id]
      ? <span title={t('Ablage passt nicht zur Vorgabe. Gehört nach: {path}', { path: misplaced[d.id] })} style={{ marginLeft: 4, verticalAlign: 'middle', display: 'inline-flex', color: tokens.colorPaletteMarigoldForeground1 }}>
        <FolderArrowRight20Regular style={{ width: 14, height: 14 }} /></span> : null
    // Eine Zelle der Liste (Spalte col); auf dem Handy nur der Titel mit Datum, Korrespondent und Dokumenttyp darunter
    const cell = (d: Doc, col: string) => {
      switch (col) {
        case 'date': return <span className={s.cell}>{fmtDay(d.docDate)}</span>
        case 'amount': return <span className={s.cell} style={{ textAlign: 'right' }}>{fmtAmount(d.amount)}</span>
        case 'title': return (
          <span className={s.cell}>
            {d.state === 'queued' ? <>{state?.paused ? <Pause16Regular style={{ verticalAlign: 'middle', marginRight: 6 }} />
              : <Spinner size="extra-tiny" style={{ display: 'inline-flex', marginRight: 6 }} />}{d.originalName}</>
              : <>{d.title || d.originalName}{d.byAi && <Sparkle16Regular style={{ marginLeft: 4, verticalAlign: 'middle' }} />}{d.error && <ErrorMark text={d.error} />}{placeMark(d)}</>}
            <div className={s.narrow}>{[fmtDay(d.docDate), d.correspondent && byId.get(d.correspondent)?.name, d.doctype && byId.get(d.doctype)?.name].filter(Boolean).join(' · ')}</div>
          </span>)
        case 'correspondent': case 'doctype': {
          const value = col === 'correspondent' ? d.correspondent : d.doctype
          const auto = col === 'correspondent' ? d.autoCorrespondent : d.autoDoctype
          const text = <span className={mergeClasses(s.cell, auto && s.auto)}>{value ? byId.get(value)?.name : ''}</span>
          if (!inline || shut || d.state === 'queued') return text
          if (cellEdit?.id === d.id && cellEdit.col === col) return (
            <span onClick={e => e.stopPropagation()} style={{ minWidth: 0 }}>
              <EntrySelect entries={entries} kind={col} value={value} none={t('(keiner)')} size="small" autoFocus onClose={() => setCellEdit(null)}
                onPick={id => { setCellEdit(null); if (id !== (value ?? '')) change([d.id], { [col]: id }) }} onNew={(name, parent) => listCreate(col, name, d.id, parent)} />
            </span>)
          return <span className={s.editCell} onDoubleClick={e => e.stopPropagation()}>{text}<span className={s.tool} role="button" aria-label={t('Ändern')} title={t('Ändern')}
            onClick={e => { e.stopPropagation(); setCellEdit({ id: d.id, col }) }}><ChevronDown12Regular /></span></span>
        }
        case 'tags': {
          if (!inline || shut || d.state === 'queued') return <ChipRow className={s.chips} chipClass={s.chip} tags={d.tags.filter(x => byId.has(x.id)).map(x => ({ id: x.id, name: byId.get(x.id)!.name }))}
            chip={(id, style) => tagChip(id, d.tags.find(x => x.id === id)!.auto, undefined, style)} />
          const have = d.tags.map(x => x.id)
          return (
            <span className={s.chipsWrap} onDoubleClick={e => e.stopPropagation()}>
              {d.tags.map(x => tagChip(x.id, x.auto, () => change([d.id], { removeTags: [x.id] })))}
              {cellEdit?.id === d.id && cellEdit.col === 'tags'
                ? <span onClick={e => e.stopPropagation()} style={{ width: 160 }}>
                  <EntrySelect entries={entries.filter(e => e.kind !== 'tag' || !have.includes(e.id))} kind="tag" value={null} placeholder={t('Tag hinzufügen')} size="small" autoFocus
                    onClose={() => setCellEdit(null)} onPick={id => { setCellEdit(null); if (id) change([d.id], { addTags: [id] }) }} onNew={(name, parent) => listCreate('tag', name, d.id, parent)} />
                </span>
                : <span className={s.tool} role="button" aria-label={t('Tag hinzufügen')} title={t('Tag hinzufügen')}
                  onClick={e => { e.stopPropagation(); setCellEdit({ id: d.id, col: 'tags' }) }}><Add16Regular /></span>}
            </span>)
        }
        // Rolle: die geltende normal, eine frühere Version blass mit Hinweis
        case 'role': return <span className={mergeClasses(s.cell, !!d.role && !d.roleCurrent && s.auto)} title={d.role && !d.roleCurrent ? t('Frühere Version') : undefined}>{d.role ? byId.get(d.role)?.name : ''}</span>
        case 'imported': return <span className={s.cell}>{fmtStamp(d.imported)}</span>
        case 'name': return <span className={s.cell} title={d.originalName}>{d.originalName}</span>
        case 'type': return <span className={s.cell} title={d.mime ?? undefined}>{typeLabel(d.mime, d.originalName)}</span>
        case 'size': return <span className={s.cell} style={{ textAlign: 'right' }}>{d.size ? fmtSize(d.size) : ''}</span>
        default: {
          if (col.startsWith('f:')) {
            const f = fieldDefs.find(x => 'f:' + x.id === col)
            const v = f ? fieldText(f, d.fields?.[f.id]) : ''
            return <span className={s.cell} title={v || undefined} style={f?.type === 'number' || f?.type === 'money' ? { textAlign: 'right' } : undefined}>{v}</span>
          }
          return <span className={s.cell}>{sourceLabel(d.source)}</span>
        }
      }
    }
    // Mit Umschalt: alles zwischen dem zuletzt angeklickten und diesem wie dieses
    const check = (d: Doc, on: boolean) => {
      const from = shiftNext.current && lastCheck.current != null ? docs.findIndex(x => x.id === lastCheck.current) : -1
      const to = docs.findIndex(x => x.id === d.id)
      shiftNext.current = false
      lastCheck.current = d.id
      setChecked(c => {
        const n = new Set(c)
        const range = from >= 0 && to >= 0 ? docs.slice(Math.min(from, to), Math.max(from, to) + 1) : [d]
        for (const x of range) if (on) n.add(x.id); else n.delete(x.id)
        return n
      })
    }
    const more = docs.length < total && <div className={s.more}><Button onClick={() => loadList(true)}>{t('Weitere laden ({n} von {total})', { n: docs.length, total })}</Button></div>
    const sub = (d: Doc) => [fmtDay(d.docDate), d.correspondent && byId.get(d.correspondent)?.name].filter(Boolean).join(' · ')
    // Kacheln: Vorschau der ersten Seite, Titel, Datum und Korrespondent
    if (tiles) return (
      <div className={s.list}>
        <div className={s.grid} data-dms-tiles style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tilePx}px, 1fr))` }}>
          {docs.map(d => (
            <div key={d.id} data-dms-doc={d.id} {...dragDoc(d)} {...docContext(d)} {...hold(d)} className={mergeClasses(s.tile, (current === d.id || checked.has(d.id)) && s.tileSel)} onClick={e => pick(d, e)} onDoubleClick={() => open(d)}
              title={[d.title || d.originalName, sub(d)].filter(Boolean).join(' · ')}>
              <div className={mergeClasses(s.thumb, d.fixed ? (inTresor ? s.fixedTresorThumb : s.fixedThumb) : inTresor && s.tresorThumb)}><DocThumb doc={d} tresor={inTresor} px={tilePx} paused={!!state?.paused} /></div>
              <Checkbox className={s.tileCheck} checked={checked.has(d.id)} onClick={e => { e.stopPropagation(); shiftNext.current = e.shiftKey }} onChange={(_, x) => check(d, !!x.checked)} />
              <span className={s.tileTitle}>{d.state === 'queued' ? d.originalName : d.title || d.originalName}
                {d.byAi && <Sparkle16Regular style={{ marginLeft: 4, verticalAlign: 'middle' }} />}{d.error && <ErrorMark text={d.error} />}{placeMark(d)}</span>
              <span className={s.tileSub}>{sub(d)}</span>
            </div>
          ))}
        </div>
        {more}
      </div>
    )
    return (
      <div className={s.list}>
        <TableFrame inset empty={nothing}>
        <div className={mergeClasses('dm-thead', s.row, s.thead)} style={mobile ? undefined : { gridTemplateColumns: grid.template, minWidth: 'max-content' }} onContextMenu={grid.openMenu}>
          <Checkbox checked={allChecked ? true : checked.size ? 'mixed' : false} onChange={() => setChecked(allChecked ? new Set() : new Set(all.map(d => d.id)))} />
          {mobile ? <span>{t('Titel')}</span> : grid.cells}
        </div>
        {grid.columnMenu}
        {docs.map(d => (
          <div key={d.id} data-dms-doc={d.id} {...dragDoc(d)} {...docContext(d)} {...hold(d)} className={mergeClasses(s.row, (current === d.id || checked.has(d.id)) && s.sel, d.fixed ? (inTresor ? s.fixedTresorRow : s.fixedRow) : inTresor && s.tresorRow)} style={mobile ? (painter ? { cursor: 'copy' } : undefined) : { gridTemplateColumns: grid.template, minWidth: 'max-content', cursor: painter ? 'copy' : undefined, userSelect: inline ? 'none' : undefined }} onClick={e => pick(d, e)} onDoubleClick={() => open(d)}>
            <Checkbox checked={checked.has(d.id)} onClick={e => { e.stopPropagation(); shiftNext.current = e.shiftKey }} onChange={(_, x) => check(d, !!x.checked)} />
            {(mobile ? ['title'] : grid.cols.map(c => c.key)).map(k => <span key={k} style={{ display: 'contents' }}>{cell(d, k)}</span>)}
          </div>
        ))}
        </TableFrame>
        {more}
      </div>
    )
  }

  // Bearbeitungsansicht (offenes Dokument am PC): die Liste schmal rechts mit kleiner Vorschau, Klick wechselt das Dokument
  const miniList = () => (
    <aside className={s.side2}>
      <div className={s.head} style={{ padding: '10px 12px 6px' }}>
        <span className={s.title} style={{ fontSize: 16, minWidth: 0 }}>{heading}<Text className={s.muted} style={{ marginLeft: 8, fontWeight: 400 }}>{total || ''}</Text></span>
        <Input input={{ ref: searchInput }} size="small" style={{ width: '100%' }} contentBefore={<Search20Regular />} placeholder={t('Inhalt und Titel durchsuchen')} value={query} onChange={(_, d) => setQuery(d.value)} />
      </div>
      <div className={s.list}>
        {(docs ?? []).map(d => (
          <div key={d.id} data-dms-doc={d.id} {...dragDoc(d)} {...docContext(d)} className={mergeClasses(s.mini, current === d.id && s.sel, d.fixed ? (inTresor ? s.fixedTresorRow : s.fixedRow) : inTresor && s.tresorRow)} onClick={() => setCurrent(d.id)}
            title={[d.title || d.originalName, fmtDay(d.docDate)].filter(Boolean).join(' · ')}>
            <div className={s.miniThumb}><DocThumb doc={d} tresor={inTresor} px={40} paused={!!state?.paused} /></div>
            <div style={{ minWidth: 0 }}>
              <div className={s.tileTitle} style={{ fontWeight: d.inbox ? 600 : 400 }}>{d.state === 'queued' ? d.originalName : d.title || d.originalName}</div>
              <div className={s.tileSub}>{[fmtDay(d.docDate), d.correspondent && byId.get(d.correspondent)?.name].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
        ))}
        {docs && docs.length < total && <div className={s.more}><Button size="small" onClick={() => loadList(true)}>{t('Weitere laden ({n} von {total})', { n: docs.length, total })}</Button></div>}
      </div>
    </aside>
  )
  const editing = (beside ? full : detail) && !!doc && nav.kind !== 'manage' && !mobile

  // Tastatur wie in Mail (dmskeys): Pfeile wechseln das Dokument (Umschalt markiert bis dorthin, in Kacheln auch links/rechts),
  // Pos1/Ende, Enter öffnet, Entf löscht (mit Rückfrage), F2 ändert den Titel, Strg+F sucht. Strg+A und Esc gab es schon.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {})
  onKey.current = e => {
    if (!location.hash.startsWith('#/dms') || manageRef.current || painter || isTyping(e) || document.querySelector('[role=dialog],[role=alertdialog],[role=menu]')) return
    const list = (docs ?? []).filter(d => d.state !== 'queued' || d.id === current)
    const k = e.key
    const ctrl = e.ctrlKey || e.metaKey
    if (ctrl && !e.shiftKey && k.toLowerCase() === 'f') { e.preventDefault(); searchInput.current?.focus(); searchInput.current?.select(); return }
    if (ctrl || e.altKey) return
    const vertical = k === 'ArrowDown' || k === 'ArrowUp'
    if (vertical || (tiles && (k === 'ArrowLeft' || k === 'ArrowRight')) || k === 'Home' || k === 'End') {
      if (!list.length) return
      e.preventDefault()
      // Kacheln: hoch und runter springen eine Reihe
      const tileGrid = document.querySelector('[data-dms-tiles]')
      const cols = tiles && vertical && tileGrid ? Math.max(1, getComputedStyle(tileGrid).gridTemplateColumns.split(' ').length) : 1
      const dir = k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1
      const at = list.findIndex(d => d.id === current)
      const i = k === 'Home' ? 0 : k === 'End' ? list.length - 1 : at < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + dir * cols))
      const next = list[i]
      if (e.shiftKey) {
        const anchor = lastCheck.current != null && list.some(d => d.id === lastCheck.current) ? lastCheck.current : current ?? next.id
        lastCheck.current = anchor
        const a = list.findIndex(d => d.id === anchor)
        setChecked(new Set(list.slice(Math.min(a, i), Math.max(a, i) + 1).map(d => d.id)))
      } else lastCheck.current = next.id
      select(next.id)
      return
    }
    const one = current != null ? list.find(d => d.id === current) ?? null : null
    if (k === 'Enter' && one && !(e.target as HTMLElement | null)?.closest?.('button,a,[role=button]')) {
      e.preventDefault(); setDetail(true); if (beside) setFull(true)
    } else if (k === 'Delete') {
      const ids = checked.size ? [...checked] : one ? [one.id] : []
      if (ids.length) { e.preventDefault(); remove(ids) }
    } else if (k === 'F2' && !shut && one && one.state !== 'queued') {
      e.preventDefault()
      askText(t('Titel ändern'), one.title, t('Titel')).then(n => { const v = n?.trim(); if (v && v !== one.title) change([one.id], { title: v }) })
    }
  }
  useEffect(() => {
    if (!keys) return
    const on = (e: KeyboardEvent) => onKey.current(e)
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [keys])
  // Mit der Tastatur erreichtes Dokument sichtbar halten
  useEffect(() => {
    if (keys && current != null) document.querySelector(`[data-dms-doc="${current}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [keys, current])
  const phoneDetail = mobile && detail && !!doc && nav.kind !== 'manage'
  useBackClose(phoneDetail, () => setCurrent(null))

  const content = () => {
    if (nav.kind === 'ai') return <AiSuggestions entries={entries} onChanged={refresh}
      onOpenDoc={d => { setDocs(x => x && !x.some(y => y.id === d.id) ? [d, ...x] : x ?? [d]); setCurrentRaw(d.id); setDetail(true) }} />
    if (nav.kind === 'manage') return <ListsView kind={nav.list} entries={entries} onChanged={() => { loadEntries(); loadList() }}
      onShow={e => setNav({ kind: 'entry', entry: e })} />
    return (
      <>
        <ListHead className={s.head} title={heading} count={total} search={{ value: query, onChange: setQuery, placeholder: t('Inhalt und Titel durchsuchen'), inputRef: searchInput }} />
        {/* Vor dem geschlossenen Tresor Wartendes: in der Inbox und Warteschlange der Dateiablage sichtbar, mit Knopf zum Öffnen */}
        {(nav.kind === 'inbox' || nav.kind === 'queue') && state?.tresor && !state.tresorOpen && !!state.tresorWaiting && <MessageBar intent="info" style={{ margin: '0 20px 8px' }}>
          <MessageBarBody>{state.tresorWaiting === 1 ? t('1 Datei wartet, bis der Tresor entsperrt ist.') : t('{n} Dateien warten, bis der Tresor entsperrt ist.', { n: state.tresorWaiting })}</MessageBarBody>
          <MessageBarActions><Button size="small" icon={<LockOpen20Regular />} onClick={toggleTresor}>{t('Tresor entsperren')}</Button></MessageBarActions>
        </MessageBar>}
        {/* Markiert: die Aktionen an Stelle der Filterzeile, gleich hoch - die Liste darunter bleibt, wo sie ist */}
        {painter ? <div className={s.batch}>
          <PaintBrush20Regular />
          <Text weight="semibold">{t('Angaben von „{title}“ übertragen', { title: painter.title })}</Text>
          <Text size={200}>{t('Zieldokumente anklicken - übernommen werden Korrespondent, Dokumenttyp und Tags.')}</Text>
          <Text size={200} className={s.muted}>{t('Beenden: Esc oder „Angaben übertragen“ im Menüband')}</Text>
        </div>
        : checked.size > 0 ? <BatchBar readOnly={shut} ids={ids} entries={entries} onChange={body => change(ids, { ...body, batch: true })} onClear={() => setChecked(new Set())} />
        : <div className={`${s.filters} dm-card dm-card-box dm-filterbar dm-filterbar-inset`}>
          <Text size={200} className={s.muted}>{t('Dokumentdatum')}</Text>
          <Dropdown size="small" style={{ minWidth: 150 }} placeholder={t('Zeitraum')} value={presetLabel(range)}
            selectedOptions={PRESETS.filter(p => presetRange(p).docFrom === range.docFrom && !range.docTo)} onOptionSelect={(_, d) => setRange(presetRange(d.optionValue as Preset))}>
            {PRESETS.map(p => <Option key={p} value={p}>{presetName(p)}</Option>)}
          </Dropdown>
          <Input className={s.date} type="date" value={range.docFrom ?? ''} onChange={(_, d) => setRange(r => ({ ...r, docFrom: d.value || undefined }))} aria-label={t('von')} />
          <Text size={200} className={s.muted}>–</Text>
          <Input className={s.date} type="date" value={range.docTo ?? ''} onChange={(_, d) => setRange(r => ({ ...r, docTo: d.value || undefined }))} aria-label={t('bis')} />
          {(range.docFrom || range.docTo) && <Button size="small" appearance="subtle" icon={<Dismiss20Regular />} onClick={() => setRange({})}>{t('Zurücksetzen')}</Button>}
        </div>}
        {listBody()}
        {/* [feature:dmsinternal] */}
        {/* Umstellung auf die geschützte Ablage: unter der Liste, damit nichts verrutscht */}
        {state?.internalProgress ? <MessageBar intent="info" style={{ margin: '8px 20px' }}>
          <MessageBarBody>{t('Die Dokumente werden in die geschützte Ablage verschoben ({done} von {total}).',
            { done: state.internalProgress.done, total: state.internalProgress.total })}</MessageBarBody>
        </MessageBar>
        : state?.internalNotice && <MessageBar intent="info" layout="multiline" style={{ margin: '8px 20px' }}>
          <MessageBarBody>
            <MessageBarTitle>{t('Neuer Ort für die Dokumente')}</MessageBarTitle>
            {t('Die Dokumente liegen jetzt in geschützten Ordnern: {where}. Dort lassen sie sich öffnen und herunterladen, ändern lassen sie sich nur im DMS. Nextcloud- und WebDAV-Clients entfernen den alten Ordner auf dem Gerät, auf dem Server bleiben die Dokumente erhalten.',
              { where: [...(state.internalAreas ?? [])].sort((a, b) => Number(b.tresor) - Number(a.tresor)).filter((a, i, all) => all.findIndex(b => b.name === a.name) === i)
                  .map(a => (a.tresor ? t('Tresor') : t('Dateien')) + ' › ' + a.name).join(', ') || '[DMS]' })}
          </MessageBarBody>
          <MessageBarActions containerAction={<Button size="small" appearance="transparent" icon={<Dismiss20Regular />} aria-label={t('Schließen')}
            onClick={() => api.post('/api/dms/internal/seen').then(loadState).catch(fail)} />} />
        </MessageBar>}
        {/* [/feature:dmsinternal] */}
      </>
    )
  }

  return (
    <div className={s.outer}>
      <RibbonHeader area="dms" onMenu={toggleSide}
        start={<>
          {/* Verwalten (Korrespondenten, Dokumenttypen …) und KI-Vorschläge zeigen hier ihre eigenen Knöpfe (RibbonActions) */}
          <div ref={setSlot} style={{ display: 'contents' }} />
          {nav.kind !== 'manage' && <>
          <RibbonButton primary={nav.kind !== 'ai' && !shut} icon={<ArrowUpload20Regular />} label={t('Hochladen')} disabled={busy || shut} onClick={() => fileInput.current?.click()} />
          {isQueue && <RibbonButton icon={state?.paused ? <Play20Regular /> : <Pause20Regular />} label={state?.paused ? t('Fortsetzen') : t('Anhalten')} onClick={() => pause(!state?.paused)} />}
          <RibbonDivider />
          {!shut && <RibbonButton icon={confirmIcon} label={t('Bestätigen')} title={confirming ? t('Wird bestätigt …') : t('Angaben übernehmen und nach dem Ordnermuster ablegen')}
            disabled={!toConfirm.length || confirming} onClick={async () => { const h = pendingEdit.current; if (h?.has() && !await h.save()) return; confirm(toConfirm) }} />}
          {!inboxView && !shut && <RibbonButton icon={<FolderArrowRight20Regular />} label={t('Nach Vorgabe ablegen')} title={t('Bestätigte Dokumente wieder nach Ordner- und Namensmuster ablegen, auch von Hand verschobene')}
            disabled={!toRefile.length} onClick={() => refile(toRefile)} />}
          {!inboxView && !shut && featureOn('dmsrework') && <RibbonButton icon={<MailInbox20Regular />} label={t('Zurück in die Inbox')} title={t('Wieder unbestätigt in die Inbox, zum Überarbeiten')}
            disabled={!toRefile.length} onClick={() => toInbox(toRefile)} />}
          <RibbonButton icon={<ArrowDownload20Regular />} label={t('Herunterladen')} disabled={!checked.size && !doc} onClick={() => download(checked.size ? ids : doc ? [doc.id] : [])} />
          {/* [feature:dmtable] */}
          {tableSourcesOn() && <RibbonButton icon={<Table20Regular />} label={t('Als Tabelle öffnen')} disabled={!docs?.length}
            title={checked.size ? t('Ausgewählte Dokumente mit Datum, Korrespondent, Dokumenttyp, Titel und Betrag in eine neue Tabelle übernehmen') : t('Alle Dokumente der Liste mit Datum, Korrespondent, Dokumenttyp, Titel und Betrag in eine neue Tabelle übernehmen')} onClick={() => asTable(checked.size ? ids : null)} />}
          {/* [/feature:dmtable] */}
          {!shut && <RibbonButton icon={<Delete20Regular />} label={t('Löschen')} disabled={!checked.size && !doc} onClick={() => remove(checked.size ? ids : doc ? [doc.id] : [])} />}
          {nav.kind === 'paperless' && <RibbonButton icon={<ArrowSwap20Regular />} label={t('paperless übernehmen')} disabled={!checked.size}
            title={t('Markierte Dokumente mit den Angaben aus paperless übernehmen')} onClick={() => takePaperless(ids)} />}
          {state?.tresor && !shutOld && <RibbonButton icon={inTresor ? <LockOpen20Regular /> : <LockClosed20Regular />} label={inTresor ? t('Aus dem Tresor holen') : t('In den Tresor verschieben')}
            disabled={!checked.size && !doc} onClick={() => moveArea(checked.size ? ids : doc ? [doc.id] : [])} />}
          {!shut && fixDoc && fixDoc.state !== 'queued' && <RibbonButton icon={fixDoc.fixed ? <LockClosed20Regular style={{ color: FIXED_COLOR }} /> : <LockOpen20Regular />} label={fixDoc.fixed ? t('Fixiert') : t('Nicht fixiert')}
            title={fixDoc.fixed ? t('Fixierung aufheben') : t('Fixieren')} onClick={() => setFixed([fixDoc], !fixDoc.fixed)} />}
          {inline && !shut && <RibbonButton icon={<PaintBrush20Regular />} label={t('Angaben übertragen')} pressed={!!painter}
            title={painter ? t('Beenden (Esc)') : t('Korrespondent, Dokumenttyp und Tags dieses Dokuments auf andere übertragen: danach die Zieldokumente anklicken oder vorher markieren')}
            disabled={!painter && (!paintSource || paintSource.state === 'queued')}
            onClick={() => {
              if (painter) { setPainter(null); return }
              if (!paintSource) return
              // Geöffnet und andere markiert: die markierten bekommen die Angaben sofort; sonst wirkt jeder Klick auf eine Zeile
              const targets = doc ? ids.filter(id => id !== doc.id) : []
              if (targets.length) change(targets, { ...paintBody(paintSource), batch: true })
              else { setPainter(paintSource); setChecked(new Set()) }
            }} />}
          {/* Geöffnetes Dokument: hier statt im Seitenbereich, damit nichts wegscrollt */}
          {doc && detail && <>
            <RibbonDivider />
            {doc.hasOriginal && <RibbonButton icon={<ArrowDownload20Regular />} label={t('Original herunterladen')} onClick={() => download([doc.id], true)} />}
            {doc.path && !inTresor && featureOn('filearea') && <RibbonButton icon={<FolderOpen20Regular />} label={t('In Dateien zeigen')} onClick={() => {
              // [feature:dmsinternal]
              const p = doc.mount ? doc.path! : shownPath(doc.path!, false)
              // [feature:dmsinternal:else]
              // const p = doc.path!
              // [/feature:dmsinternal]
              const dir = (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '').split('/').map(encodeURIComponent).join('/')
              location.hash = doc.mount ? '#/files/:ext/' + encodeURIComponent(doc.mount) + (dir ? '/' + dir : '') : '#/files/' + dir
            }} />}
            {/* [feature:household] */}
            {featureOn('household') && !inTresor && doc.state !== 'queued' && <HouseholdDmsButton doc={doc} />}
            {/* [/feature:household] */}
            <RibbonButton icon={<DocumentText20Regular />} label={t('Erkannter Text')}
              onClick={() => api.get<{ text: string }>(`/api/dms/docs/${doc.id}/text` + areaQ(inTresor)).then(r => setDocText(r.text)).catch(fail)} />
            <RibbonButton icon={<Dismiss20Regular />} label={t('Schließen')} onClick={closeDoc} />
          </>}
          <RibbonDivider />
          </>}
          {aiOn && navUnknown && <RibbonButton icon={<Sparkle20Regular />} label={t('Mit KI einordnen')} onClick={() => setAiStart({ kind: navUnknown, entry: null })} />}
          {/* [feature:dmsreclass] */}
          {reclassOn && !inTresor && (navUnknown || navCollect || checked.size > 0) && <RibbonButton icon={<ArrowRepeatAll20Regular />} label={t('Neu einordnen')}
            title={t('Regeln erneut anwenden und die übrigen Dokumente auf Wunsch mit KI einordnen')} onClick={() => reclassAt(checked.size ? [...checked] : null)} />}
          {/* [/feature:dmsreclass] */}
          <RibbonButton icon={<TextBulletListTree20Regular />} label={t('Neuer Baum')} onClick={() => setEditTree('new')} />
          <RibbonButton icon={<ArrowSync20Regular />} label={t('Aktualisieren')} onClick={refresh} />
          <RibbonButton icon={<Settings20Regular />} label={t('Quellen und Ablageprofile')} onClick={() => { location.hash = '#/settings/dms-sources' }} />
        </>}
        view={<>
          <RibbonButton icon={<AppsList20Regular />} label={t('Liste')} pressed={!tiles} onClick={() => update({ dmsView: 'list' })} />
          <RibbonButton icon={<Grid20Regular />} label={t('Kacheln')} pressed={tiles} onClick={() => update({ dmsView: 'tiles' })} />
          <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<ZoomIn20Regular />} label={t('Kachelgröße')} disabled={!tiles} /></MenuTrigger>
            <MenuPopover>
              {/* Wie in der Galerie: stufenlos */}
              <div style={{ padding: '10px 14px', width: 260 }}>
                <Text size={200} block>{t('Kachelgröße: {px} px', { px: tilePx })}</Text>
                <Slider min={120} max={400} step={4} value={tilePx} onChange={(_, d) => update({ dmsTilePx: d.value })} style={{ width: '100%' }} aria-label={t('Kachelgröße')} />
              </div>
            </MenuPopover>
          </Menu>
          <RibbonDivider />
          {pane ? <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<PanelRight20Regular />} label={t('Detailbereich')} /></MenuTrigger>
            <MenuPopover>
              <MenuList checkedValues={{ dp: [pane] }} onCheckedValueChange={(_, d) => pickDetail(d.checkedItems[0] as 'right' | 'bottom' | 'off')}>
                <MenuItemRadio name="dp" value="right">{t('Rechts anzeigen')}</MenuItemRadio>
                <MenuItemRadio name="dp" value="bottom">{t('Unten anzeigen')}</MenuItemRadio>
                <MenuItemRadio name="dp" value="off">{t('Ausblenden')}</MenuItemRadio>
              </MenuList>
            </MenuPopover>
          </Menu>
          : <RibbonButton icon={<PanelRight20Regular />} label={t('Detailbereich')} pressed={detail} onClick={() => setDetail(d => !d)} />}
          {/* [feature:dmspreview] */}
          {previewFeat && !mobile && <RibbonButton icon={<DocumentOnePage20Regular />} label={t('Vorschau')} pressed={previewOn}
            title={t('Zeigt Vorschau und Angaben des ausgewählten Dokuments in einer eigenen Spalte rechts neben der Liste.')}
            onClick={() => update(previewOn ? { dmsPreview: false } : { dmsPreview: true, ...(beside ? { dmsDetail: 'off' as const } : {}) })} />}
          {/* [/feature:dmspreview] */}
        </>} />
      <input ref={fileInput} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
      <div className={s.root}>
        {side}
        {editing && doc ? <>
          <DocDetail key={doc.id} wide doc={doc} entries={entries} onChange={body => change([doc.id], body)} onConfirm={() => confirm([doc.id])} confirming={confirming} onTakePaperless={() => takePaperless([doc.id])} tresor={inTresor}
            readOnly={shut} onEntriesChanged={loadEntries} onClose={closeDoc} onReload={refresh} handle={pendingEdit}
            misplaced={placeShown ? misplaced[doc.id] : undefined} onRefile={() => refile([doc.id])} />
          {miniList()}
        </> : <>
        {/* Handy: Detail statt Liste (wie in Mail); Zurück oder ✕ führt zur Liste */}
        {(() => {
        const mainEl = <div className={mergeClasses(s.main, drag && s.drop)} style={phoneDetail ? { display: 'none' } : undefined}
          onDragOver={e => { if (e.dataTransfer.types.includes('Files') && !shut) { e.preventDefault(); setDrag(true) } }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => {
            e.preventDefault(); setDrag(false)
            // Ordner: alle Dateien darin samt Unterordnern (die Einträge nur im drop-Ereignis abholbar, gelesen wird danach)
            const entries = entriesOf(e.dataTransfer)
            if (entries.some(x => x.isDirectory)) readEntries(entries).then(u => upload(u.map(x => x.file))).catch(fail)
            else if (e.dataTransfer.files.length) upload(e.dataTransfer.files)
          }}>
          <RibbonSlot.Provider value={slot}>{content()}</RibbonSlot.Provider>
          {up.bar}
        </div>
        const sideEl = detail && doc && nav.kind !== 'manage' &&
          <DocDetail key={doc.id} doc={doc} entries={entries} onChange={body => change([doc.id], body)} onConfirm={() => confirm([doc.id])} confirming={confirming} onTakePaperless={() => takePaperless([doc.id])} tresor={inTresor}
            readOnly={shut} onEntriesChanged={loadEntries} onClose={() => setCurrent(null)} onReload={refresh} handle={pendingEdit} onUnfix={() => setFixed([doc], false)}
            misplaced={placeShown ? misplaced[doc.id] : undefined} onRefile={() => refile([doc.id])}
            layout={pane === 'bottom' ? 'bottom' : undefined} fill={pane === 'bottom' && listH.height != null} width={pane === 'right' ? detailW.width : undefined} />
        // Unten: Liste oben, Detailbereich darunter; rechts mit ziehbarer Trennlinie
        if (pane === 'bottom') return <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
          <div style={{ display: 'flex', minWidth: 0, minHeight: 0, ...(sideEl && listH.height != null ? { height: listH.height, flex: 'none' } : { flex: 1 }) }}>{mainEl}</div>
          {sideEl && listH.handle()}{sideEl}</div>
        // [feature:dmspreview]
        if (previewOn && nav.kind !== 'manage' && nav.kind !== 'ai') return <>{mainEl}{previewW.handle('left')}
          <DmsPreview doc={checked.size > 1 ? null : doc} picked={checked.size} tresor={inTresor} entries={entries} fieldDefs={fieldDefs} width={previewW.width}
            onOpen={() => { if (doc) { setCurrent(doc.id); setDetail(true) } }} /></>
        // [/feature:dmspreview]
        return <>{mainEl}{pane === 'right' && sideEl && detailW.handle('left')}{sideEl}</>
        })()}
        </>}
      </div>
      {/* Fester Platz unter dem Arbeitsbereich: erscheint nach dem Laden, ohne die Liste zu verschieben */}
      {state && !state.ocr && (
        showMissing() && <Text size={200} className={s.muted} style={{ padding: '4px 20px' }}>{
          t('Text in Scans und Bildern wird auf diesem Server nicht erkannt. Das lässt sich in der Verwaltung einrichten.')}</Text>)}
      {docText !== null && <Dialog open onOpenChange={(_, d) => { if (!d.open) setDocText(null) }}>
        <DialogSurface style={{ maxWidth: 760 }}>
          <DialogBody>
            <DialogTitle>{t('Erkannter Text')}</DialogTitle>
            <DialogContent><Textarea readOnly value={docText || t('Kein Text erkannt.')} style={{ width: '100%', maxWidth: '100%' }} resize="vertical"
              textarea={{ style: { height: '60vh', minHeight: '6em', maxHeight: '60vh' } }} /></DialogContent>
            <DialogActions><Button appearance="primary" onClick={() => setDocText(null)}>{t('Schließen')}</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>}
      <ContextMenu at={docMenu.ctx?.at} onClose={docMenu.close}>
        {(() => {
          const ids = docMenu.ctx?.data ?? []
          const list = (docs ?? []).filter(d => ids.includes(d.id))
          const one = list.length === 1 ? list[0] : null
          return <>
            {one && <MenuItem icon={<FolderOpen20Regular />} onClick={() => { setCurrent(one.id); setDetail(true); if (beside) setFull(true) }}>{t('Öffnen')}</MenuItem>}
            {inline && !shut && one && one.state !== 'queued' && <MenuItem icon={<PaintBrush20Regular />} onClick={() => { setPainter(one); setChecked(new Set()) }}>{t('Angaben übertragen')}</MenuItem>}
            {/* Angaben setzen wie in der Leiste bei Mehrfachauswahl (ctxall); mehrere Dokumente fragen in change() nach */}
            {featureOn('ctxall') && !shut && list.length > 0 && (() => {
              const set = (body: Record<string, unknown>) => { docMenu.close(); change(ids, ids.length > 1 ? { ...body, batch: true } : body) }
              const tagIds = [...new Set(list.flatMap(d => d.tags.map(x => x.id)))]
              const onAll = tagIds.filter(id => list.every(d => d.tags.some(x => x.id === id)))
              return <>
                <MenuDivider />
                <EntryMenu entries={entries} kind="correspondent" label={t('Korrespondent setzen')} icon={<Person20Regular />} none={t('(keiner)')} onPick={id => set({ correspondent: id })} />
                <EntryMenu entries={entries} kind="doctype" label={t('Dokumenttyp setzen')} icon={<DocumentText20Regular />} none={t('(keiner)')} onPick={id => set({ doctype: id })} />
                <EntryMenu entries={entries} kind="tag" label={t('Tag hinzufügen')} icon={<Tag20Regular />} skip={onAll} onPick={id => set({ addTags: [id] })} />
                <EntryMenu entries={entries} kind="tag" label={t('Tag entfernen')} icon={<TagDismiss20Regular />} only={tagIds} onPick={id => set({ removeTags: [id] })} />
                <MenuDivider />
              </>
            })()}
            {!shut && list.some(d => d.inbox) && <MenuItem icon={<Checkmark20Regular />} onClick={() => confirm(list.filter(d => d.inbox).map(d => d.id))}>{t('Bestätigen')}</MenuItem>}
            {!shut && <MenuItem icon={<FolderArrowRight20Regular />} onClick={() => refile(ids)}>{t('Nach Vorgabe ablegen')}</MenuItem>}
            {/* [feature:dmsreclass] */}
            {reclassOn && !inTresor && <MenuItem icon={<ArrowRepeatAll20Regular />} onClick={() => reclassAt(ids)}>{t('Neu einordnen …')}</MenuItem>}
            {/* [/feature:dmsreclass] */}
            {!shut && featureOn('dmsrework') && list.some(d => !d.inbox && d.state === 'done') && <MenuItem icon={<MailInbox20Regular />} onClick={() => toInbox(ids)}>{t('Zurück in die Inbox')}</MenuItem>}
            {state?.tresor && !shutOld && <MenuItem icon={inTresor ? <LockOpen20Regular /> : <LockClosed20Regular />} onClick={() => moveArea(ids)}>
              {inTresor ? t('Aus dem Tresor holen') : t('In den Tresor verschieben')}</MenuItem>}
            {!shut && list.some(d => !d.fixed && d.state !== 'queued') && <MenuItem icon={<LockClosed20Regular />} onClick={() => setFixed(list.filter(d => !d.fixed && d.state !== 'queued'), true)}>{t('Fixieren')}</MenuItem>}
            {!shut && list.some(d => d.fixed) && <MenuItem icon={<LockOpen20Regular />} onClick={() => setFixed(list.filter(d => d.fixed), false)}>{t('Fixierung aufheben')}</MenuItem>}
            <MenuItem icon={<ArrowDownload20Regular />} onClick={() => download(ids)}>{t('Herunterladen')}</MenuItem>
            {tableSourcesOn() && <MenuItem icon={<Table20Regular />} onClick={() => asTable(ids)}>{t('Als Tabelle öffnen')}</MenuItem>} {/* [feature:dmtable] */}
            {!shut && <MenuDivider />}
            {!shut && <MenuItem icon={<Delete20Regular />} onClick={() => remove(ids)}>{ids.length > 1 ? t('{n} Dokumente löschen', { n: ids.length }) : t('Löschen')}</MenuItem>}
          </>
        })()}
      </ContextMenu>
      {docSave.picker} {/* [feature:dmsdownload] */}
      {refiling && <RefileDialog docs={refiling.docs} profiles={refiling.profiles} tresor={inTresor} onClose={() => setRefiling(null)}
        onDone={() => { setRefiling(null); notify(t('Nach Vorgabe abgelegt')); loadList() }} />}
      {fieldsOpen && <DmsFieldsDialog entries={entries} onClose={() => setFieldsOpen(false)} />}
      {aiStart && <AiStartDialog kind={aiStart.kind} entry={aiStart.entry} entries={entries} service={state?.aiService ?? null} onClose={() => setAiStart(null)}
        onStarted={() => { setAiStart(null); setNav({ kind: 'ai' }) }} />}
      {/* [feature:dmsreclass] */}
      {reclass && <ReclassDialog field={reclass.field} entry={reclass.entry} ids={reclass.ids} entries={entries} aiOn={aiOn} service={state?.aiService ?? null}
        onClose={() => setReclass(null)} onChanged={() => { loadState(); loadEntries(); loadList(); Object.keys(treeData).forEach(k => loadTree(Number(k))) }}
        onAiStarted={() => { setReclass(null); setChecked(new Set()); setNav({ kind: 'ai' }) }} />}
      {/* [/feature:dmsreclass] */}
      {peek && <PeekView peek={peek} tresor={inTresor} onCount={n => setPeek(p => p && { ...p, count: n })} />}
      {moving && <MoveAreaDialog docs={moving} toTresor={!inTresor} onClose={() => setMoving(null)}
        onMoved={text => { setMoving(null); notify(text); setChecked(new Set()); setCurrent(null); refresh() }} />}
      {editTree !== null && <TreeDialog trees={trees} index={editTree === 'new' ? null : editTree}
        onSave={list => { update({ dmsTrees: list }); setTreeData({}); setOpen(new Set()); setEditTree(null) }} onClose={() => setEditTree(null)} />}
    </div>
  )
}

// ---------------- Kachel-Vorschau ----------------

/** Vorschau einer Kachel: PDF als Bild der ersten Seite (vom Server gerendert), Bild direkt, sonst ein Symbol. */
/**
 * Lupe: große Vorschau, solange die Maustaste auf einem Dokument gedrückt bleibt. Die Seite steht bildschirmhoch da und ist um den Faktor
 * zwei vergrößert, mit dem Ausschnitt dort, wo die Maus steht; am linken und rechten Rand wird geblättert. Loslassen schließt sie.
 */
/** Tags in einer Zeile: was nicht passt, zählt „+N“ (Namen im Tooltip); ein einzelner langer Tag endet mit „…“. */
const PLUS = 34
function ChipRow({ tags, chip, className, chipClass }: {
  tags: { id: string; name: string }[]; chip: (id: string, style: React.CSSProperties) => React.ReactNode; className: string; chipClass: string
}) {
  const box = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState(tags.length)
  const sig = tags.map(x => x.id).join('|')
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      // Natürliche Breite jedes Tags (scrollWidth gilt auch für gekürzte und ausgeblendete)
      const widths = Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-chip] > *')).map(x => x.scrollWidth)
      const avail = el.clientWidth
      const total = widths.reduce((a, w, i) => a + w + (i ? 4 : 0), 0)
      if (total <= avail) { setFit(widths.length); return }
      let sum = 0, n = 0
      for (let i = 0; i < widths.length; i++) {
        sum += widths[i] + (i ? 4 : 0)
        if (sum + PLUS > avail) break
        n++
      }
      setFit(n)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [sig])
  const shown = tags.length ? Math.max(fit, 1) : 0
  const hidden = tags.slice(shown)
  return (
    <span ref={box} className={className} style={{ position: 'relative', minWidth: 0 }}>
      {tags.map((x, i) => <span key={x.id} data-chip style={{ display: 'contents' }}>{chip(x.id, {
        overflow: 'hidden', textOverflow: 'ellipsis', flexShrink: 0,
        maxWidth: i === 0 ? (hidden.length ? `calc(100% - ${PLUS}px)` : '100%') : undefined,
        ...(i < shown ? {} : { position: 'absolute', visibility: 'hidden', left: 0 }),
      })}</span>)}
      {hidden.length > 0 && <span className={chipClass} style={{ backgroundColor: 'transparent', color: 'inherit', flexShrink: 0 }}
        title={hidden.map(x => x.name).join(', ')}>+{hidden.length}</span>}
    </span>
  )
}

function PeekView({ peek, tresor, onCount }: { peek: { doc: Doc; page: number; count: number; x: number; y: number }; tresor: boolean; onCount: (n: number) => void }) {
  const d = peek.doc
  const isPdf = d.mime === 'application/pdf' || d.path?.toLowerCase().endsWith('.pdf')
  useEffect(() => {
    if (isPdf) api.get<{ count: number }>(`/api/dms/docs/${d.id}/pages` + areaQ(tresor)).then(r => onCount(Math.max(1, r.count))).catch(() => {})
  }, [d.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const src = isPdf ? `/api/dms/docs/${d.id}/page/${peek.page}?` + q({ width: 1600, area: tresor ? 'tresor' : undefined, v: d.path ?? '' })
    : d.mime?.startsWith('image/') ? contentUrl(d, tresor, true) : null
  return <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.75)', display: 'flex', alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden', cursor: 'zoom-in', userSelect: 'none', touchAction: 'none' }}>
    {src ? <img src={src} alt="" draggable={false} style={{ maxHeight: '96vh', maxWidth: '96vw', background: '#fff', boxShadow: '0 8px 40px rgba(0,0,0,.5)',
      transform: 'scale(2)', transformOrigin: `${peek.x * 100}% ${peek.y * 100}%`, transition: 'transform-origin .05s linear' }} />
      : <Text style={{ color: '#fff' }}>{t('Keine Vorschau für diese Datei.')}</Text>}
    <div style={{ position: 'fixed', bottom: 12, left: 0, right: 0, textAlign: 'center', color: '#fff', fontSize: 12, textShadow: '0 1px 2px #000' }}>
      {(d.title || d.originalName)}{peek.count > 1 ? ' · ' + t('Seite {n} von {m} - am Rand blättern', { n: peek.page + 1, m: peek.count }) : ''}
    </div>
  </div>
}

function DocThumb({ doc, tresor, px, paused }: { doc: Doc; tresor: boolean; px: number; paused: boolean }) {
  const [failed, setFailed] = useState(false)
  if (doc.state === 'queued') return paused ? <Pause20Regular /> : <Spinner size="tiny" />
  const placed = doc.fileId || doc.mount
  const isPdf = doc.mime === 'application/pdf' || doc.path?.toLowerCase().endsWith('.pdf')
  // Breite in zwei Stufen, damit der Browser die Bilder beim Ziehen des Reglers nicht neu holt
  const width = px * (window.devicePixelRatio || 1) > 360 ? 720 : 360
  const src = !placed || failed ? null
    : isPdf ? `/api/dms/docs/${doc.id}/page/0?` + q({ width, area: tresor ? 'tresor' : undefined, tile: true, v: doc.path ?? '' })
    : doc.mime?.startsWith('image/') ? contentUrl(doc, tresor, true) : null
  return src ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : <DocumentText20Regular />
}

// ---------------- Mehrfachauswahl ----------------

/** Markierte Dokumente: Anzahl und Auswahlfelder zum Setzen; die Befehle (Bestätigen, Ablegen, Löschen …) stehen im Menüband */
function BatchBar({ readOnly, ids, entries, onChange, onClear }: {
  readOnly?: boolean; ids: number[]; entries: Entry[]; onChange: (body: Record<string, unknown>) => void; onClear: () => void
}) {
  const s = useStyles()
  // Auswahl mit Suche wie in der Dokumentansicht; nach der Wahl wieder leer für die nächste Aktion
  const pick = (kind: Kind, label: string, onPick: (id: string) => void) => (
    <div className={s.batchPick}>
      <EntrySelect entries={entries} kind={kind} value={null} none={kind !== 'tag' ? t('(keiner)') : undefined} placeholder={label} size="small" onPick={onPick} />
    </div>
  )
  return (
    <div className={s.batch}>
      <Text weight="semibold">{t('{n} ausgewählt', { n: ids.length })}</Text>
      {!readOnly && <>
      {pick('correspondent', t('Korrespondent setzen'), id => onChange({ correspondent: id }))}
      {pick('doctype', t('Dokumenttyp setzen'), id => onChange({ doctype: id }))}
      {pick('tag', t('Tag hinzufügen'), id => onChange({ addTags: [id] }))}
      {pick('tag', t('Tag entfernen'), id => onChange({ removeTags: [id] }))}
      </>}
      <Button size="small" appearance="subtle" icon={<Dismiss20Regular />} onClick={onClear} aria-label={t('Auswahl aufheben')} title={t('Auswahl aufheben')} />
    </div>
  )
}

// ---------------- Detailbereich ----------------

/** Nicht übernommene Änderungen im Detailbereich, für die Nachfrage beim Wechsel. */
type DetailHandle = { has: () => boolean; save: () => Promise<boolean>; drop: () => void }

function DocDetail({ doc, entries, onChange: commit, onConfirm, confirming, onTakePaperless, onEntriesChanged, onClose, onReload, tresor, wide, handle, onUnfix, misplaced, onRefile, layout, fill, width, readOnly }: {
  /** Bisheriger Tresor: Angaben nur ansehen */
  readOnly?: boolean
  /** Detailbereich unter der Liste (dmskeys): Vorschau links, Angaben rechts; width: Breite rechts neben der Liste (ziehbar) */
  layout?: 'bottom'; width?: number
  /** Unten mit gezogener Listenhöhe: den Rest ausfüllen statt 45 % */
  fill?: boolean
  /** Ablage passt nicht zur Vorgabe: Pfad, wohin es gehört (dmsplace) */
  misplaced?: string; onRefile?: () => void
  doc: Doc; entries: Entry[]; onChange: (body: Record<string, unknown>) => Promise<unknown>; onConfirm: () => void; onTakePaperless: () => void; onEntriesChanged: () => void; tresor: boolean
  onClose: () => void; onReload: () => void
  /** Fixierung aufheben (fragt nach) */
  onUnfix?: () => void
  /** Bestätigen läuft gerade (wie der Knopf im Menüband) */
  confirming?: boolean
  /** Nicht übernommene Änderungen melden (nur mit dmssave) */
  handle?: React.MutableRefObject<DetailHandle | null>
  /** Bearbeitungsansicht: das Dokument groß, die Felder daneben, an jedem Feld „Aus dem Dokument übernehmen“ */
  wide?: boolean
}) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const mobile = useIsMobile()
  const [bigTable, setBigTable] = useState(0) // [feature:dmtable]
  // Mit dmssave sammeln die Felder ihre Änderungen; gespeichert wird erst mit „Übernehmen und schließen“. Ohne: jede Änderung sofort
  const buffered = featureOn('dmssave') && !readOnly
  const [pending, setPendingState] = useState<Record<string, unknown>>({})
  const pendingRef = useRef(pending)
  const setPending = (p: Record<string, unknown>) => { pendingRef.current = p; setPendingState(p) }
  const onChange = (body: Record<string, unknown>): Promise<unknown> => {
    if (readOnly) return Promise.resolve(false)
    if (!buffered) return commit(body)
    const { addTags, ...rest } = body as { addTags?: string[] } & Record<string, unknown>
    const next: Record<string, unknown> = { ...pendingRef.current, ...rest }
    // Eigene Felder: mehrere Änderungen nacheinander sammeln, nicht die vorige überschreiben
    if (rest.fields) next.fields = { ...(pendingRef.current.fields as Record<string, string> | undefined), ...(rest.fields as Record<string, string>) }
    if (addTags) next.tags = [...new Set([...((next.tags as string[] | undefined) ?? doc.tags.map(x => x.id)), ...addTags])]
    // Aus dem Dokument übernommen (Rahmen): das Feld zeigt den neuen Wert gleich, nicht erst nach dem Übernehmen
    if (typeof rest.title === 'string') setTitle(rest.title)
    if (typeof rest.docDate === 'string') setDate(rest.docDate)
    setPending(next)
    return Promise.resolve(true)
  }
  const dirty = Object.keys(pending).length > 0
  const flush = async () => {
    const p = pendingRef.current
    if (!Object.keys(p).length) return true
    const ok = await commit(p)
    if (ok === false) return false
    setPending({})
    return true
  }
  const discard = () => {
    setPending({})
    setTitle(doc.title); setDate(doc.docDate ?? ''); setAmount(doc.amount == null ? '' : moneyText(doc.amount))
  }
  useEffect(() => {
    if (!handle || !buffered) return
    handle.current = { has: () => Object.keys(pendingRef.current).length > 0, save: flush, drop: discard }
    return () => { handle.current = null }
  })
  /** Angezeigter Wert: die noch nicht übernommene Änderung, sonst der gespeicherte („“ = keiner). */
  const shown = (k: 'correspondent' | 'doctype' | 'role', saved: string | null | undefined): string | null => k in pending ? ((pending[k] as string) || null) : saved ?? null
  // Aus einem Rahmen erkannter Name ohne passenden Eintrag: kommt ins Suchfeld der Liste (mit ähnlichen Einträgen), angelegt wird nichts
  const [prefill, setPrefill] = useState<{ kind: Kind; text: string; n: number } | null>(null)
  // Eigene Felder (dmsfields): gleich angeboten nach Dokumenttyp, mit Wert, oder über „Feld hinzufügen“
  const fieldDefs = useDmsFields()
  const [extraFields, setExtraFields] = useState<string[]>([])
  useEffect(() => { setExtraFields([]) }, [doc.id])
  const fieldValue = (id: string): string | null => {
    const p = pending.fields as Record<string, string> | undefined
    return p && id in p ? (p[id] || null) : doc.fields?.[id] ?? null
  }
  const setField = (id: string, value: string) => onChange({ fields: { [id]: value } })
  const pick = usePick({ doc, tresor, entries, onChange, onEntriesChanged, onText: (kind, text) => setPrefill(p => ({ kind, text, n: (p?.n ?? 0) + 1 })),
    onField: async (id, text) => {
      const f = fieldDefs.find(x => x.id === id)
      const v = f ? fieldValueFromText(f, text) : null
      if (!f || v == null) { notify(t('„{text}“ passt nicht in das Feld „{name}“.', { text, name: f?.name ?? '' })); return false }
      setExtraFields(x => x.includes(id) ? x : [...x, id])
      await setField(id, v)
      return true
    } })
  // Mit neuem key erscheint das Feld neu: Text im Suchfeld, Liste offen
  const prefillFor = (kind: Kind) => prefill?.kind === kind ? { key: prefill.n, prefill: prefill.text } : { key: 0, prefill: null }
  // Getippter Name: gleich anlegen und zuordnen; ohne Namen („Neu …“) der Dialog mit Oberbegriff und Regeln
  const createNamed = async (kind: Kind, name: string, parent?: string | null) => {
    if (!name) { setNewEntry({ kind, name: '' }); return }
    try {
      const created = await api.post<Entry>('/api/dms/lists', { kind, name, parent: parent ?? '' })
      onEntriesChanged()
      await onChange(kind === 'tag' ? { addTags: [created.id] } : { [kind]: created.id })
    } catch (e) { fail(e) }
  }
  // Beschriftung eines Feldes; in der Bearbeitungsansicht mit Knopf zum Übernehmen aus dem Dokument
  const lab = (text: string, field: PickField) => wide && !readOnly && isPdf && doc.state === 'done'
    ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{text}<PickButton pick={pick} field={field} /></span> : text
  const [title, setTitle] = useState(doc.title)
  const [date, setDate] = useState(doc.docDate ?? '')
  const [amount, setAmount] = useState(doc.amount == null ? '' : moneyText(doc.amount))
  useEffect(() => { setAmount(doc.amount == null ? '' : moneyText(doc.amount)) }, [doc.amount])
  const [text, setText] = useState<string | null>(null)
  const [newEntry, setNewEntry] = useState<{ kind: Kind; name: string } | null>(null)
  // Vorschlag der KI, den es als Eintrag schon gibt (Groß- und Kleinschreibung, Leerzeichen egal): nur noch zuordnen
  const nameKey = (n: string) => n.replace(/\s+/g, '').toLowerCase()
  const suggestionKnown = !!doc.aiSuggestion && entries.some(e => e.kind === 'correspondent' && nameKey(e.name) === nameKey(doc.aiSuggestion!))
  useEffect(() => { setTitle(doc.title); setDate(doc.docDate ?? '') }, [doc.title, doc.docDate])
  // Alle plausiblen Daten aus dem Text zur Auswahl (nicht nach dem Importtag)
  const [dates, setDates] = useState<{ date: string; count: number; context: string; labeled: boolean }[]>([])
  useEffect(() => {
    setDates([])
    if (doc.state !== 'done') return
    api.get<typeof dates>(`/api/dms/docs/${doc.id}/dates` + areaQ(tresor)).then(setDates).catch(() => {})
  }, [doc.id, doc.state, tresor])
  const dayText = (iso: string) => fmtIsoDay(iso)
  const inline = doc.fileId || doc.mount ? contentUrl(doc, tresor, true) : null
  const isPdf = doc.mime === 'application/pdf' || doc.path?.toLowerCase().endsWith('.pdf')
  const isImage = doc.mime?.startsWith('image/')
  const single = (kind: 'correspondent' | 'doctype', value: string | null, auto: boolean) => {
    return (
      <Field label={lab(kindLabel(kind) + (auto ? ' · ' + t('noch nicht bestätigt') : ''), kind)}>
        <EntrySelect entries={entries} kind={kind} value={value} none={t('(keiner)')} placeholder={t('(keiner)')} key={prefillFor(kind).key} prefill={prefillFor(kind).prefill}
          onPick={id => onChange({ [kind]: id })} onNew={(name, parent) => createNamed(kind, name, parent)} />
      </Field>
    )
  }
  // Rolle: zu jeder Rolle ein geltendes Dokument - ist sie vergeben, erst nachfragen (wirksam erst mit „Ersetzen“)
  const roleOpts = ordered(entries, 'role')
  const setRole = async (id: string) => {
    if (id === '+') { setNewEntry({ kind: 'role', name: '' }); return }
    if (id) {
      try {
        const h = await api.get<{ holder: { id: number; tresor: boolean; title: string | null; docDate: string | null } | null }>('/api/dms/roles/holder?' + q({ role: id }))
        if (h.holder && !(h.holder.id === doc.id && h.holder.tresor === !!tresor)) {
          const name = entries.find(e => e.id === id)?.name ?? ''
          const text = h.holder.title
            ? t('Ersetzt das bisherige Dokument „{title}“ vom {date} als „{role}“. Es bleibt als frühere Version erhalten.', { title: h.holder.title, date: h.holder.docDate ? dayText(h.holder.docDate) : '', role: name })
            : t('Ersetzt das bisherige Dokument im Tresor als „{role}“. Es bleibt als frühere Version erhalten.', { role: name })
          if (!await askConfirm(t('Rolle zuordnen'), text, t('Ersetzen'))) return
        }
      } catch (e) { fail(e); return }
    }
    onChange({ role: id })
  }
  // Office-Dateien im Editor des Office-Servers, wie in der Dateiablage; Dateien in externen Ordnern öffnet er nicht
  const office = useOffice()
  const [editing, setEditing] = useState(false)
  const fileName = (doc.path ?? '').split('/').pop() ?? ''
  const mode0 = doc.state === 'done' && doc.fileId > 0 && !doc.mount && !isPdf && !isImage ? officeMode({ name: fileName, isDir: false }, office) : null
  // Fixiert: in Office nur ansehen
  const mode = (doc.fixed || readOnly) && mode0 ? 'view' : mode0
  // Kein Bild der Seiten und kein Office-Editor: der erkannte Text, damit sich das Dokument prüfen lässt
  const [textShown, setTextShown] = useState('')
  const wantsText = doc.state === 'done' && !isPdf && !isImage && office !== null && !mode
  useEffect(() => {
    setTextShown('')
    if (!wantsText) return
    let live = true
    api.get<{ text: string }>(`/api/dms/docs/${doc.id}/text` + areaQ(tresor)).then(r => { if (live) setTextShown(r.text) }).catch(() => {})
    return () => { live = false }
  }, [doc.id, doc.size, wantsText, tresor])
  const noPreview = textShown.trim() ? <div className={s.textPreview}>
    <Text size={200} className={s.muted}>{t('Erkannter Text')}</Text>
    <Text className={s.textBody}>{textShown}</Text>
  </div> : <div className={s.noPreview}>
    <Text className={s.muted}>{doc.state === 'queued' ? t('Wird verarbeitet …') : t('Keine Vorschau')}</Text>
    {mode && <Button appearance="primary" icon={<Edit20Regular />} onClick={() => setEditing(true)}>{mode === 'edit' ? t('In Office bearbeiten') : t('In Office ansehen')}</Button>}
  </div>
  // Enter in einem Eingabefeld (Titel, Betrag, Datum) wirkt wie „Übernehmen und schließen“; Auswahllisten behalten ihr Enter
  const enterSaves = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement
    if (!buffered || e.key !== 'Enter' || el.tagName !== 'INPUT' || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-expanded') === 'true') return
    e.preventDefault()
    el.blur()   // Titel und Betrag geben ihren Wert beim Verlassen ab
    if (Object.keys(pendingRef.current).length) flush().then(ok => { if (ok) onClose() })
  }
  const form = (
      <div className={s.form} onKeyDown={enterSaves}>
        {/* Kopfzeile mit fester Höhe: Hinweise beim Text-Übernehmen stehen hier und verschieben die Felder nicht */}
        <div className={s.stickyHead}>
          {wide && pick.field ? <>
            <Text size={200} truncate wrap={false} style={{ minWidth: 0, flex: 1 }}>{pick.field === 'copy' ? t('Rahmen um den Text ziehen - er kommt in die Zwischenablage') : t('Im Dokument einen Rahmen um den Text ziehen')}</Text>
            <Button size="small" onClick={() => pick.choose(null)}>{t('Abbrechen')}</Button>
          </> : wide && pick.busy ? <Spinner size="tiny" label={t('Text wird gelesen …')} /> : <>
            <Text weight="semibold" truncate wrap={false} style={{ minWidth: 0, flex: 1 }}>{doc.inbox ? t('In der Inbox') : t('Geprüft')}
              {wide && pick.last && <Text size={200} weight="regular" className={s.muted}>{' · ' + t('Übernommen: „{text}“', { text: pick.last.text })}</Text>}</Text>
            {featureOn('dmscopy') && wide && isPdf && doc.state === 'done' && <Button appearance="subtle" size="small" icon={<Copy20Regular />} onClick={() => pick.choose('copy')}
              title={t('Im Dokument einen Rahmen um Text ziehen und ihn in die Zwischenablage kopieren - ohne ihn einzutragen')}>{t('Text kopieren')}</Button>}
            <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose} />
          </>}
        </div>
        {doc.error && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{t(doc.error)}</Text>}
        <fieldset disabled={!!readOnly} style={{ display: 'contents' }}>
        <Field label={lab(t('Titel'), 'title')}>
          <Input value={title} onChange={(_, d) => setTitle(d.value)} onBlur={() => title.trim() && title !== doc.title && onChange({ title })}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
        </Field>
        {doc.fixed && <div><Button appearance="transparent" size="small" icon={<LockClosed20Regular style={{ color: FIXED_COLOR }} />} title={t('Fixierung aufheben')} disabled={!onUnfix} onClick={onUnfix}
          style={{ color: FIXED_COLOR, fontWeight: 600, padding: 0, minWidth: 0 }}>{t('Fixiert')}</Button></div>}
        <Field label={t('Betrag')}>
          <Input value={amount} inputMode="decimal" contentAfter="€" onChange={(_, d) => setAmount(d.value)} onBlur={() => {
            const cents = amount.trim() ? parseMoney(amount) : null
            if (amount.trim() && cents == null) { setAmount(doc.amount == null ? '' : moneyText(doc.amount)); return }
            if (cents !== (doc.amount ?? null)) onChange({ amount: cents == null ? '' : String(cents) })
          }} />
        </Field>
        </fieldset>
        {/* [feature:dmtable] */}
        {tableSourcesOn() && (wide || (inline && layout !== 'bottom')) && isPdf && doc.state === 'done' && <div><Button size="small" icon={<Table20Regular />} appearance={pick.field === 'table' ? 'primary' : 'secondary'} aria-pressed={pick.field === 'table'} disabled={pick.busy}
          title={t('Im Dokument einen Rahmen um einen Betrag ziehen. Der Betrag wird mit einem Verweis auf diese Stelle in eine Tabelle übernommen.')} onClick={() => wide ? pick.choose('table') : setBigTable(n => n + 1)}>{t('Betrag in Tabelle übernehmen')}</Button></div>}
        {/* [/feature:dmtable] */}
        <fieldset disabled={!!readOnly} style={{ display: 'contents' }}>
        <Field label={lab(t('Dokumentdatum'), 'docDate')}>
          <div className={s.dateRow}>
            <Input type="date" value={date} onChange={(_, d) => { setDate(d.value); if (d.value !== (doc.docDate ?? '')) onChange({ docDate: d.value }) }} />
            {dates.length > 0 && <Dropdown className={s.dateFound} placeholder={t('Im Text gefunden ({n})', { n: dates.length })}
              value={t('Im Text gefunden ({n})', { n: dates.length })} selectedOptions={dates.some(d => d.date === date) ? [date] : []}
              onOptionSelect={(_, d) => { if (d.optionValue && d.optionValue !== date) { setDate(d.optionValue); onChange({ docDate: d.optionValue }) } }}>
              {dates.map(d => <Option key={d.date} value={d.date} text={dayText(d.date)}>
                <div className={s.dateOption}>
                  <Text weight="semibold">{dayText(d.date)}{d.count > 1 ? ` · ${d.count}×` : ''}</Text>
                  <Text size={200} className={s.muted}>{d.context}</Text>
                </div>
              </Option>)}
            </Dropdown>}
          </div>
        </Field>
        {single('correspondent', shown('correspondent', doc.correspondent), doc.autoCorrespondent && !('correspondent' in pending))}
        {single('doctype', shown('doctype', doc.doctype), doc.autoDoctype && !('doctype' in pending))}
        <Field label={t('Rolle')} hint={doc.role && !doc.roleCurrent && doc.roleReplaced
          ? t('Frühere Version – ersetzt am {date}', { date: fmtIsoDay(doc.roleReplaced) }) : undefined}>
          <Dropdown value={'role' in pending ? fullName(entries, shown('role', doc.role) ?? '') : doc.role ? (doc.roleCurrent ? t('Gilt als: {role}', { role: fullName(entries, doc.role) }) : fullName(entries, doc.role)) : ''}
            placeholder={t('(keine)')} selectedOptions={[shown('role', doc.role) ?? '']} onOptionSelect={(_, d) => setRole(d.optionValue ?? '')}>
            <Option value="">{t('(keine)')}</Option>
            {roleOpts.map(o => <Option key={o.entry.id} value={o.entry.id} text={o.entry.name}>{o.entry.name}</Option>)}
            <Option value="+" text={t('Neu …')}>{t('Neu …')}</Option>
          </Dropdown>
        </Field>
        <Field label={lab(t('Tags'), 'tag')}>
          <EntrySelect entries={entries} kind="tag" values={(pending.tags as string[] | undefined) ?? doc.tags.map(x => x.id)} placeholder={t('(keine)')}
            key={prefillFor('tag').key} prefill={prefillFor('tag').prefill} onPickMany={ids => onChange({ tags: ids })} onNew={(name, parent) => createNamed('tag', name, parent)} />
        </Field>
        {doc.tags.some(x => x.auto) && <Text size={200} className={s.muted}>{t('Kursiv: vom DMS gesetzt, noch nicht bestätigt.')}</Text>}
        {fieldDefs.length > 0 && (() => {
          const doctype = shown('doctype', doc.doctype)
          const visible = fieldDefs.filter(f => fieldValue(f.id) != null || extraFields.includes(f.id) || (!!doctype && f.doctypes.includes(doctype)))
          const others = fieldDefs.filter(f => !visible.includes(f))
          return <>
            {visible.map(f => <Field key={f.id} label={lab(f.name, `f:${f.id}`)}>
              <FieldInput field={f} value={fieldValue(f.id)} onSave={v => setField(f.id, v)} />
            </Field>)}
            {others.length > 0 && <Dropdown size="small" value="" placeholder={t('Feld hinzufügen …')} selectedOptions={[]} style={{ minWidth: 0, alignSelf: 'flex-start' }}
              onOptionSelect={(_, d) => { if (d.optionValue) setExtraFields(x => [...x, d.optionValue!]) }}>
              {others.map(f => <Option key={f.id} value={f.id}>{f.name}</Option>)}
            </Dropdown>}
          </>
        })()}
        </fieldset>
        {featureOn('dmshistory') && doc.state !== 'queued' && <DmsVersions doc={doc} entries={entries} tresor={!!tresor} readOnly={readOnly} onRestored={onReload} />}
        {/* Unter den Feldern (verschiebt nichts darüber): Ordner und Dateiname passen nach einer Änderung nicht mehr */}
        {misplaced && !readOnly && <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px', borderRadius: 6, border: `1px solid ${tokens.colorPaletteMarigoldBorder2}` }}>
          <Text size={200} weight="semibold">{t('Ordner und Dateiname passen nicht mehr zur Vorgabe')}</Text>
          <Text size={200} className={s.muted} style={{ wordBreak: 'break-all' }}>{t('Gehört nach: {path}', { path: misplaced })}</Text>
          <div><Button size="small" icon={<FolderArrowRight20Regular />} onClick={onRefile}>{t('Jetzt nach Vorgabe ablegen')}</Button></div>
          <Text size={200} className={s.muted}>{t('Automatisch: im Ablageprofil „Ablage folgt den Angaben“ einschalten (Quellen und Ablageprofile).')}</Text>
        </div>}
        {doc.paperless && <div className={s.compare}>
          <Text weight="semibold">{doc.paperless.differs ? t('Angaben aus paperless (abweichend)') : t('Angaben aus paperless (gleich)')}</Text>
          <Text size={200}>{t('Korrespondent')}: {fullName(entries, doc.paperless.correspondent) || '–'}</Text>
          <Text size={200}>{t('Dokumenttyp')}: {fullName(entries, doc.paperless.doctype) || '–'}</Text>
          <Text size={200}>{t('Tags')}: {doc.paperless.tags.map(x => entries.find(e => e.id === x)?.name).filter(Boolean).join(', ') || '–'}</Text>
          {doc.paperless.differs && doc.inbox && !readOnly && <div className={s.actions}>
            <Button size="small" icon={<Checkmark20Regular />} onClick={onConfirm}>{t('DMS übernehmen')}</Button>
            <Button size="small" icon={<ArrowSwap20Regular />} onClick={onTakePaperless}>{t('paperless übernehmen')}</Button>
          </div>}
        </div>}
        {/* Vorschlag unter den Feldern: erscheint und verschwindet, ohne die Felder zu verschieben */}
        {doc.aiSuggestion && !readOnly && <MessageBar intent="info" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>{suggestionKnown ? t('Korrespondent zuordnen?') : t('Neuer Korrespondent?')}</MessageBarTitle>
            {
              suggestionKnown ? t('Die KI schlägt „{name}“ vor.', { name: doc.aiSuggestion })
              : t('Die KI schlägt „{name}“ vor. Den Eintrag gibt es noch nicht.', { name: doc.aiSuggestion })}
          </MessageBarBody>
          <MessageBarActions>
            <Button appearance="primary" size="small" icon={<PersonAdd20Regular />}
              onClick={() => api.post(`/api/dms/docs/${doc.id}/adopt-correspondent`).then(() => { onEntriesChanged(); onReload() }).catch(fail)}>
              {suggestionKnown ? t('„{name}“ zuordnen', { name: doc.aiSuggestion }) : t('„{name}“ anlegen und zuordnen', { name: doc.aiSuggestion })}
            </Button>
          </MessageBarActions>
        </MessageBar>}
        {doc.state === 'error' && !readOnly && <div className={s.actions}>
          <Button icon={<ArrowSync20Regular />} onClick={() => api.post(`/api/dms/docs/${doc.id}/retry` + areaQ(tresor)).then(onReload).catch(fail)}>{t('Erneut verarbeiten')}</Button>
        </div>}
        {/* [feature:hhitems] */}
        {doc.state !== 'queued' && <InventoryOfDoc doc={doc.id} tresor={!!tresor} />}
        {/* [/feature:hhitems] */}
        <Text size={200} className={s.muted} style={{ overflowWrap: 'anywhere' }}>
          {/* Ort immer mit Speicher, hervorgehoben (Tresor grün wie überall): Ablage und Tresor haben beide einen Ordner „DMS“ - ohne Angabe
              führte der Pfad an die falsche Stelle */}
          {doc.path && <><span style={{ fontWeight: 600, color: !doc.mount && tresor ? OPEN_COLOR : tokens.colorNeutralForeground1 }}>
            {doc.mount ? t('Externer Ordner') : tresor ? t('Tresor') : ownStore(t('Meine Dateien')) /* [feature:desktop] */}</span>{' › '}</>}
          {[doc.path ? (doc.mount ? doc.path :
            // [feature:dmsinternal]
            shownPath(doc.path, !!tresor)
            // [feature:dmsinternal:else]
            // doc.path
            // [/feature:dmsinternal]
          ).split('/').join(' › ') : null, fmtSize(doc.size), doc.archive ? (doc.pdfA ? t('Durchsuchbare PDF/A') : t('Durchsuchbare PDF')) : null,
            doc.manual ? t('Von Hand abgelegt') : null, t('Importiert {when}', { when: fmtStamp(doc.imported) }), doc.originalName].filter(Boolean).join(' · ')}
        </Text>
        {/* Übernehmen und Verwerfen gehören zum Formular: feste Fußleiste. Herunterladen usw. stehen in der Menüleiste.
            In der Inbox steht hier auch „Bestätigen“ - dasselbe wie im Menüband (offene Änderungen übernehmen, bestätigen, nach dem Ordnermuster
            ablegen). Fixiert hindert daran nicht: Fixiert schützt nur die Datei vor Ersetzen und Löschen, nicht die Angaben vor dem Bestätigen. */}
        {buffered && <div className={s.stickyFoot}>
          {doc.inbox && <Button appearance="primary" icon={<Checkmark20Regular />} disabled={confirming}
            title={confirming ? t('Wird bestätigt …') : t('Angaben übernehmen und nach dem Ordnermuster ablegen')}
            onClick={async () => { if (await flush()) onConfirm() }}>{t('Bestätigen')}</Button>}
          <Button appearance={dirty && !doc.inbox ? 'primary' : 'secondary'} icon={<Save20Regular />} disabled={!dirty}
            onClick={async () => { if (await flush()) onClose() }}>{t('Übernehmen und schließen')}</Button>
          <Button icon={<ArrowUndo20Regular />} disabled={!dirty} onClick={discard}>{t('Verwerfen')}</Button>
        </div>}
      </div>
  )
  const dialogs = <>
      {editing && <OfficeEditor name={fileName} onClose={() => { setEditing(false); onReload() }}
        open={() => api.post<OfficeSession>('/api/office/open?lang=' + lang, tresor ? { path: '', tresor: doc.fileId, view: mode === 'view' || undefined } : { path: doc.path, dms: true, view: mode === 'view' || undefined })} />}
      {text !== null && <Dialog open onOpenChange={(_, d) => { if (!d.open) setText(null) }}>
        <DialogSurface style={{ maxWidth: 760 }}>
          <DialogBody>
            <DialogTitle>{t('Erkannter Text')}</DialogTitle>
            <DialogContent><Textarea readOnly value={text || t('Kein Text erkannt.')} style={{ width: '100%', maxWidth: '100%' }} resize="vertical"
              textarea={{ style: { height: '60vh', minHeight: '6em', maxHeight: '60vh' } }} /></DialogContent>
            <DialogActions><Button appearance="primary" onClick={() => setText(null)}>{t('Schließen')}</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>}
      {newEntry && <EditEntry kind={newEntry.kind} entries={entries} entry={null} initialName={newEntry.name} onClose={saved => {
        setNewEntry(null)
        if (!saved) return
        onEntriesChanged()
        if (saved.kind === 'tag') onChange({ addTags: [saved.id] })
        else onChange({ [saved.kind]: saved.id })
      }} />}
  </>
  if (wide) return (
    <div className={s.editor}>
      <div className={s.editPreview}>
        {inline && isPdf ? <WidePages doc={doc} tresor={tresor} pick={pick} />
          : inline && isImage ? <img src={inline} alt="" style={{ maxWidth: '100%' }} /> : noPreview}
      </div>
      <div className={s.editForm}>{form}</div>
      {dialogs}
    </div>
  )
  return (
    <aside className={s.detail} style={mobile ? { width: '100%', flexShrink: 1, borderLeft: 'none' }
      : layout === 'bottom' ? { width: 'auto', ...(fill ? { flex: 1, minHeight: 0 } : { height: '45%' }), flexDirection: 'row', overflowY: 'hidden', borderLeft: 'none', borderTop: `1px solid ${tokens.colorNeutralStroke2}` }
      : width ? { width } : undefined}>
      <div className={s.preview} style={layout === 'bottom' ? { height: 'auto', width: '45%' } : undefined}>
        {/* PDF als Seitenbilder vom Server: den PDF-Betrachter des Browsers blockiert Vivaldi im Rahmen unter der CSP der Seite */}
        {inline && isPdf ? <PdfPages doc={doc} tresor={tresor} className={s.pages} readOnly={readOnly} entries={entries} onChange={onChange} onEntriesChanged={onEntriesChanged}
          openTable={bigTable} // [feature:dmtable]
        />
          : inline && isImage ? <img src={inline} alt="" /> : noPreview}
      </div>
      {layout === 'bottom' ? <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', scrollPaddingTop: 56, scrollPaddingBottom: 140 }}>{form}</div> : form}
      {dialogs}
    </aside>
  )
}

/** Bearbeitungsansicht: alle Seiten groß untereinander; mit gewähltem Feld lässt sich ein Rahmen ziehen. */
function WidePages({ doc, tresor, pick }: { doc: Doc; tresor: boolean; pick: Pick }) {
  const [count, setCount] = useState<number | null>(null)
  // Nur beim Wechsel des Dokuments neu zählen: Umbenennen nach einer Änderung lässt Seiten und Scrollstand stehen
  useEffect(() => {
    setCount(null)
    api.get<{ count: number }>(`/api/dms/docs/${doc.id}/pages` + areaQ(tresor)).then(r => setCount(r.count)).catch(() => setCount(0))
  }, [doc.id, tresor])
  if (count === null) return <Spinner />
  if (count === 0) return <Text>{t('Die PDF lässt sich nicht anzeigen.')}</Text>
  // Ohne Pfad im Schlüssel: Umbenennen lädt die Bilder nicht neu (der Inhalt bleibt gleich)
  const src = (n: number, width: number) => `/api/dms/docs/${doc.id}/page/${n}?` + q({ width, area: tresor ? 'tresor' : undefined, v: doc.state })
  return pick.pagesView(Array.from({ length: Math.min(count, 50) }, (_, i) => i), src, 1600)
}

// ---------------- Bäume ----------------

function TreeDialog({ trees, index, onSave, onClose }: { trees: Tree[]; index: number | null; onSave: (list: Tree[]) => void; onClose: () => void }) {
  const [name, setName] = useState(index !== null ? trees[index].name : '')
  const [levels, setLevels] = useState<Level[]>(index !== null ? trees[index].levels : ['correspondent', 'doctype', 'doc_year'])
  const setLevel = (i: number, v: string) => setLevels(l => (v ? [...l.slice(0, i), v as Level, ...l.slice(i + 1)] : l.slice(0, i)).filter((x, j, a) => a.indexOf(x) === j))
  const save = () => {
    const tree = { name: name.trim(), levels }
    onSave(index === null ? [...trees, tree] : trees.map((x, i) => i === index ? tree : x))
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{index === null ? t('Neuer Baum') : t('Baum bearbeiten')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Field label={t('Name')} required><Input value={name} onChange={(_, d) => setName(d.value)} /></Field>
            {[0, 1, 2, 3].filter(i => i <= levels.length).map(i => (
              <Field key={i} label={t('Ebene {n}', { n: i + 1 })}>
                <Dropdown value={levels[i] ? levelLabel(levels[i]) : ''} placeholder={t('(keine)')} selectedOptions={[levels[i] ?? '']} onOptionSelect={(_, d) => setLevel(i, d.optionValue ?? '')}>
                  {i > 0 && <Option value="">{t('(keine)')}</Option>}
                  {LEVELS.filter(l => l === levels[i] || !levels.includes(l)).map(l => <Option key={l} value={l}>{levelLabel(l)}</Option>)}
                </Dropdown>
              </Field>
            ))}
            <Text size={200}>{t('Ordner entstehen aus den Angaben, unabhängig vom Ort in der Dateiablage. Ein Dokument mit mehreren Tags steht unter jedem seiner Tags.')}</Text>
            <Text size={200}>{t('Hier werden nur die Ebenen festgelegt. Einträge wie „Versicherung › Kfz“ legt man über Rechtsklick bzw. „…“ an einem Eintrag im Baum an oder unter „Verwalten“; ein Eintrag erscheint im Baum, sobald ein Dokument ihn hat.')}</Text>
          </DialogContent>
          <DialogActions>
            {index !== null && <Button icon={<Delete20Regular />} onClick={() => onSave(trees.filter((_, i) => i !== index))}>{t('Löschen')}</Button>}
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={!name.trim() || levels.length === 0} onClick={save}>{t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

// ---------------- Feste Zeiträume (Dokumentdatum) ----------------

type Preset = '7d' | '30d' | '6m' | '1y' | 'year'
const PRESETS: Preset[] = ['7d', '30d', '6m', '1y', 'year']
const presetName = (p: Preset) => ({ '7d': t('Letzte 7 Tage'), '30d': t('Letzte 30 Tage'), '6m': t('Letzte 6 Monate'), '1y': t('Letztes Jahr (12 Monate)'), year: t('Dieses Jahr') })[p]
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Von-Datum des Zeitraums bis heute (bis bleibt offen). */
function presetRange(p: Preset): { docFrom?: string; docTo?: string } {
  const d = new Date()
  if (p === '7d') d.setDate(d.getDate() - 7)
  else if (p === '30d') d.setDate(d.getDate() - 30)
  else if (p === '6m') d.setMonth(d.getMonth() - 6)
  else if (p === '1y') d.setFullYear(d.getFullYear() - 1)
  else { d.setMonth(0); d.setDate(1) }
  return { docFrom: iso(d) }
}
const presetLabel = (r: { docFrom?: string; docTo?: string }) => {
  const p = PRESETS.find(x => presetRange(x).docFrom === r.docFrom && !r.docTo)
  return p ? presetName(p) : ''
}

/** PDF-Vorschau als Seitenbilder (GET /api/dms/docs/{id}/pages und /page/{n}); Klick zeigt die Seiten groß. */
function PdfPages({ doc, tresor, className, readOnly, entries, onChange, onEntriesChanged,
  openTable, // [feature:dmtable]
}: {
  // [feature:dmtable]
  /** Zählt hoch: große Ansicht mit gewähltem „In Tabelle übernehmen“ öffnen */
  openTable?: number
  // [/feature:dmtable]
  doc: Doc; tresor: boolean; className: string; readOnly?: boolean; entries: Entry[]; onChange: (body: Record<string, unknown>) => Promise<unknown>; onEntriesChanged: () => void
}) {
  const [count, setCount] = useState<number | null>(null)
  const [big, setBig] = useState(false)
  // [feature:dmtable]
  const [toTable, setToTable] = useState(false)
  useEffect(() => { if (openTable) { setToTable(true); setBig(true) } }, [openTable])
  useEffect(() => { if (!big) setToTable(false) }, [big])
  // [/feature:dmtable]
  useEffect(() => {
    setCount(null)
    api.get<{ count: number }>(`/api/dms/docs/${doc.id}/pages` + areaQ(tresor)).then(r => setCount(r.count)).catch(() => setCount(0))
  }, [doc.id, doc.path, tresor])
  const src = (n: number, width: number) => `/api/dms/docs/${doc.id}/page/${n}?` + q({ width, area: tresor ? 'tresor' : undefined, v: doc.path ?? '' })
  if (count === null) return <Spinner />
  if (count === 0) return <Text>{t('Die PDF lässt sich nicht anzeigen.')}</Text>
  const pages = Array.from({ length: Math.min(count, 50) }, (_, i) => i)
  return (
    <>
      <div className={className} onClick={() => setBig(true)} title={t('Groß anzeigen')}>
        {pages.map(n => <img key={n} src={src(n, 800)} alt={t('Seite {n}', { n: n + 1 })} loading="lazy" />)}
        {count > 50 && <Text size={200}>{t('Weitere {n} Seiten: Herunterladen', { n: count - 50 })}</Text>}
      </div>
      {big && <Dialog open onOpenChange={(_, d) => { if (!d.open) setBig(false) }}>
        <DialogSurface style={{ maxWidth: 'min(1400px, 96vw)', width: '96vw' }}>
          <DialogBody>
            <DialogTitle action={<Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} onClick={() => setBig(false)} />}>{doc.title}</DialogTitle>
            <DialogContent>
              <PickPages readOnly={readOnly} doc={doc} tresor={tresor} pages={pages} src={src} entries={entries} onChange={onChange} onEntriesChanged={onEntriesChanged}
                start={toTable ? 'table' : undefined} // [feature:dmtable]
              />
            </DialogContent>
          </DialogBody>
        </DialogSurface>
      </Dialog>}
    </>
  )
}
