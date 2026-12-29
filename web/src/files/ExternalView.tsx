import { sendFiles } from './chunked'
import { useUploadTask } from './UploadBar'
import {
  Breadcrumb, BreadcrumbButton, BreadcrumbDivider, BreadcrumbItem, Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, makeStyles, Radio, RadioGroup, Select, MenuDivider, MenuItem, mergeClasses, MessageBar, MessageBarBody, Spinner, Table, TableBody, TableCell,
  TableCellLayout, TableHeader, TableHeaderCell, TableRow, Text, tokens,
} from '@fluentui/react-components'
import {
  ArrowClockwise20Regular, ArrowDownload20Regular, Copy20Regular, Folder20Regular, FolderArrowRight20Regular, Search20Regular, ArrowUpload20Regular, Delete20Regular, FolderAdd20Regular, MoreHorizontal20Regular, Rename20Regular,
} from '@fluentui/react-icons'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, featureOn, fmtSize, q } from '../api'
import { SftpFields, isSftp } from './SftpFields'
import { ensureSftpTrust, sftpHostOf, sftpHostText, SftpTrustButton, type SftpHost } from './SftpTrust' // [feature:sftptrust]
import { useApp } from '../App'
import { t, tError } from '../i18n'
import { extOf, fmtWhen, type Item, KindIcon, kindLabel, kindOf, parentOf, inside, type Source, touchOnly, viewKind } from './common'
import { COLS, ColHead, type ColKey, type ColPref, ColumnMenu, cleanCols } from './FileColumns'
import { entriesOf, readEntries, type Upload } from './FilesView'
import { Viewer } from './Viewer'
import { usePrefs } from '../prefs'
import { TopFolderChoice } from './TopFolderChoice'
import { BrowseDialog } from './ImportProfiles'
import { movable, pathLock } from './pathLock'
import { ExternalHits } from './ExternalSearch'
import { useDebounced } from '../shell/hooks'
import { locale } from '../i18n'
import { askConfirm, ContextMenu, useContextMenu } from '../shell/context'
import { type FileClip, useFileClip } from './clip'
import { type TransferArgs, useTransfer } from './TransferDialog'
import { EXT_DRAG, FILES_DRAG } from './DualPane'
import { ClipboardPaste20Regular, Cut20Regular, FolderArrowUp20Regular, FolderOpen20Regular } from '@fluentui/react-icons'
import { MicrosoftSignIn } from '../settings/AccountsSettings'
import { useExtFolderOps } from './extFolderOps'
import type { Choice } from './Dialogs'
import { TableFrame } from '../shell/Table'
// [feature:filecmds]
import { type Avail, type CmdEntry, type CmdId, keyAction, layout } from './fileCmds'
import { useExtCmds } from './extCmds'
import { CmdItems } from './useFileCmds'
// [/feature:filecmds]

/** available: gerade erreichbar (der Server prüft es beim Laden der Liste) */
export interface ExternalMount { id: string; name: string; kind: 'folder' | 'webdav' | 'onedrive' | 'pcloud'; readOnly: boolean; search?: boolean; available?: boolean; account?: string | null; access?: string | null; path?: string | null; /** WebDAV-Ziel mit sftp://-Adresse */ sftp?: boolean; /** Warum nicht erreichbar (letzte Prüfung) */ why?: string | null }
interface Entry { name: string; isDir: boolean; size: number; modified: string | null }

const useStyles = makeStyles({
  root: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 },
  head: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 16px', flexWrap: 'wrap' },
  crumbs: { flex: 1, minWidth: '120px', overflowX: 'auto', scrollbarWidth: 'none', '::-webkit-scrollbar': { display: 'none' } },
  list: { flex: 1, overflow: 'auto', padding: '0 16px 16px' },
  drop: { outline: `2px dashed ${tokens.colorBrandStroke1}`, outlineOffset: '-6px' },
  // Ordner, über dem gerade etwas gezogen wird
  target: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '-2px' },
  row: { cursor: 'default' },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(var(--tile, 132px), 1fr))', gap: '8px', paddingTop: '8px' },
  tile: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', padding: '8px 6px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer',
    userSelect: 'none', position: 'relative', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  thumb: { width: '100%', aspectRatio: '4 / 3', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: tokens.borderRadiusSmall },
  tileName: { fontSize: '12px', textAlign: 'center', wordBreak: 'break-word', lineHeight: '16px', maxHeight: '32px', overflow: 'hidden', width: '100%' },
  tileMenu: { position: 'absolute', top: '2px', right: '2px' },
  tileCheck: { position: 'absolute', top: '2px', left: '2px', zIndex: 1 },
  tileSel: { backgroundColor: tokens.colorNeutralBackground1Selected, ':hover': { backgroundColor: tokens.colorNeutralBackground1Selected } },
  count: { color: tokens.colorNeutralForeground2, padding: '0 6px', whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  pickList: { display: 'flex', flexDirection: 'column', maxHeight: '260px', minHeight: '120px', overflow: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  pickRow: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', cursor: 'pointer', border: 'none', background: 'none', textAlign: 'left', color: 'inherit', font: 'inherit',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
})

const join = (a: string, b: string) => (a ? a + '/' + b : b)

/** Wird gerade etwas aus dmOffice gezogen (aus einem externen Ordner oder aus „Meine Dateien“)? */
export const innerDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(EXT_DRAG) || e.dataTransfer.types.includes(FILES_DRAG)
/** Die gezogenen Einträge wie ein Eintrag der Zwischenablage: verschieben, mit Strg oder Alt kopieren; null ohne Einträge aus dmOffice */
export function draggedClip(e: React.DragEvent): FileClip | null {
  const cut = !(e.ctrlKey || e.altKey)
  try {
    const x = e.dataTransfer.getData(EXT_DRAG)
    if (x) { const d = JSON.parse(x) as { mount: string; paths: string[] }; return { mount: d.mount, paths: d.paths, cut } }
    const own = e.dataTransfer.getData(FILES_DRAG)
    if (own) return { mount: null, paths: JSON.parse(own) as string[], cut }
  } catch { /* unbekannter Inhalt */ }
  return null
}
/**
 * Einträge in einen Ordner eines externen Ordners legen (Einfügen, Ziehen und Ablegen): aus demselben externen Ordner direkt,
 * sonst (Ablage, anderer externer Ordner) überträgt der Server im Hintergrund. quiet: Unsinniges (in sich selbst) still übergehen.
 * true: im externen Ordner hat sich etwas geändert.
 */
export async function putIntoExt(c: FileClip, mount: string, target: string, io: {
  start: (a: TransferArgs) => unknown; notify: (title: string, body?: string, intent?: 'info') => void
  /** Namensgleichheit am Ziel: Rückfrage (useConflict); ohne bricht der Server mit Fehler ab */
  conflict?: ConflictAsk
  /** Was wohin verschoben wurde (alter, neuer Pfad) */
  moved?: (moves: [string, string][]) => void
}, quiet = false): Promise<boolean> {
  // Feste Ordner (pathLock.ts): in geschlossene Ordner nichts, Feste werden nicht verschoben
  if (pathLock(mount)?.closed(target)) throw new Error(t('Dieser Ordner ist schreibgeschützt.'))
  const src = pathLock(c.mount)
  if (c.cut && src) {
    const free = movable(src, c.paths, x => x)
    if (!free.length) throw new Error(c.paths.some(src.closed) ? t('Dieser Ordner ist schreibgeschützt.') : t('Dieser Ordner gehört zu dmOffice Desktop und bleibt an seinem Platz.'))
    c = { ...c, paths: free }
  }
  if (c.mount !== mount) { await io.start({ fromMount: c.mount, paths: c.paths, toMount: mount, to: target, move: c.cut }); return false }
  if (c.paths.some(p => target === p || target.startsWith(p + '/'))) {
    if (quiet) return false
    throw new Error(t('Ein Ordner lässt sich nicht in sich selbst verschieben oder kopieren.'))
  }
  // Verschieben in den Ordner, in dem es schon liegt: nichts zu tun
  const paths = c.cut ? c.paths.filter(p => parentOf(p) !== target) : c.paths
  if (!paths.length) return false
  const r = await extMoveCopy(mount, paths, target, !c.cut, io.conflict)
  if (r.moves.length) io.moved?.(r.moves)
  if (r.done) io.notify(c.cut ? t('{n} verschoben', { n: r.done }) : t('{n} kopiert', { n: r.done }), r.skipped ? t('{n} übersprungen', { n: r.skipped }) : undefined)
  else if (r.skipped) io.notify(t('{n} übersprungen', { n: r.skipped }), undefined, 'info')
  return r.done > 0
}

export type ConflictAsk = { start: () => void; resolve: (name: string, folder: boolean, more: boolean, noBin?: boolean) => Promise<Choice | null> }

/**
 * Verschieben bzw. Kopieren innerhalb eines externen Ordners, Eintrag für Eintrag. Gibt es den Namen am Ziel schon, fragt conflict
 * (Ersetzen, Beide behalten, Überspringen); Abbrechen hört auf, Erledigtes bleibt erledigt. Ohne conflict: Fehler wie bisher.
 */
export async function extMoveCopy(mount: string, paths: string[], target: string, copy: boolean, conflict?: ConflictAsk) {
  const moves: [string, string][] = []
  let done = 0, skipped = 0
  conflict?.start()
  for (const p of paths) {
    const name = p.split('/').pop()!
    // Kopieren in den Ordner, in dem es schon liegt: eine Kopie daneben (wie im Explorer), ohne Rückfrage
    let mode: Choice | undefined = copy && parentOf(p) === target ? 'rename' : undefined
    for (;;) {
      try {
        const r = copy
          ? await api.post<{ paths: string[]; skipped: number }>('/api/files/external/copy', { mount, paths: [p], to: target, conflict: mode })
          : await api.post<{ path: string; skipped: boolean }>('/api/files/external/move', { mount, from: p, to: join(target, name), conflict: mode })
        if ('paths' in r ? r.skipped > 0 : r.skipped) skipped++
        else { done++; if (!('paths' in r)) moves.push([p, r.path]) }
        break
      } catch (e) {
        if (!conflict || mode || !(e instanceof ApiError && e.status === 409 && e.data?.conflict)) throw e
        const c = await conflict.resolve(name, !!e.data?.folder, paths.length > 1, true)
        if (!c) return { moves, done, skipped }
        mode = c
      }
    }
  }
  return { moves, done, skipped }
}

// Kennung exttable: Spalten der Tabelle wie in der Dateiliste (FileColumns), gemerkt unter tableCols['files-external'];
// ein Eintrag „name“ darin hält die Breite der Namensspalte
const EXT_TABLE = 'files-external'
const EXT_KEYS: ColKey[] = ['modified', 'size', 'kind', 'ext']
const EXT_DEFAULT: ColPref[] = [{ key: 'modified', width: 160 }, { key: 'size', width: 100 }]
export type ExtSort = 'name' | 'modified' | 'size' | 'kind' | 'ext'

/**
 * Ein externer Ordner (Ordner auf dem Server oder WebDAV): blaettern, herunterladen, hochladen, Ordner anlegen,
 * umbenennen, loeschen. Die Dateien gehoeren dem fremden Speicher - keine Versionen, kein Papierkorb, keine Freigaben.
 */
/** Befehle eines externen Ordners für das Menüband des Dateibereichs (Stand der Auswahl und Aktionen). */
export interface ExtRibbon {
  count: number; anyFile: boolean; one: boolean; readOnly: boolean; busy: boolean; canPaste: boolean; canUploadDir: boolean
  newFolder: () => void; uploadFiles: () => void; uploadDir: () => void; open: () => void; download: () => void; rename: () => void; remove: () => void
  cut: () => void; copy: () => void; paste: () => void; moveTo: () => void; refresh: () => void
  /** Nichts markiert, geöffneter Ordner (nicht die Wurzel) änderbar: die Befehle wirken auf ihn (Kennung ribbonfolder) */
  folder?: boolean
  // [feature:filecmds]
  /** Gemeinsame Befehle (Kennung filecmds): Menüband aus fileCmds.ts; onKey: Taste, die auf der Seite selbst ankam (Fokus nach Dialogen) */
  cmds?: { avail: Avail; run: (c: CmdId) => void; onKey: (e: KeyboardEvent) => void }
  // [/feature:filecmds]
}

export function ExternalView({ mount, path, onPath, vaultPanel, onVaultOpen, look, onLook, paneKey, focusReq, ribbon, onRibbonState, onListed,
  dragMark, otherMark, onChanged, reload,
  undo, newTab, commander, typeAhead, // [feature:filecmds]
}: {
  mount: ExternalMount; path: string; onPath: (p: string) => void
  /** Menüband des Dateibereichs: hier stehen alle Befehle (Hochladen, Neuer Ordner, Aktualisieren …), im Inhalt keine Knöpfe */
  ribbon: React.MutableRefObject<ExtRibbon | null>
  /** Ändert sich die Auswahl oder was möglich ist: Menüband neu zeichnen */
  onRibbonState?: (key: string) => void
  /** Ansicht, wie sie der Dateibereich für diesen Ordner bestimmt (mit „Ansicht je Ordner“ je Ordner, sonst die Vorgaben) */
  look?: { view: 'details' | 'tiles'; sort: string; desc: boolean; tilePx: string }
  /** Sortierung über die Spaltenköpfe ändern: an den Dateibereich, damit sie dort gilt, wo das Menüband sie liest */
  onLook?: (sort: ExtSort, desc: boolean) => void
  /** Tasten der zwei Fenster (Tab, F10, Alt+I …): true, wenn der Dateibereich sie behandelt hat */
  paneKey?: (e: React.KeyboardEvent) => boolean
  /** Ändert sich der Wert, bekommt die Liste den Fokus (Tab aus dem anderen Fenster) */
  focusReq?: number
  /** Cryptomator-Tresor in diesem Ordner, gesperrt: Passwortfeld (raw: verschlüsselte Dateien zeigen) */
  vaultPanel?: (root: string, raw: () => void) => React.ReactNode
  /** … schon offen: dorthin */
  onVaultOpen?: (root: string) => void
  /** Geladene Liste: Namen der Unterordner (Ordnerbaum der Desktop-Ablage übernimmt neue und gelöschte Ordner) */
  onListed?: (path: string, dirs: string[]) => void
  /** Zwei Fenster: Kennung dieses Fensters beim Ziehen (DRAG_PANE1/2) und die des anderen - von dort nimmt auch die freie Fläche an */
  dragMark?: string; otherMark?: string
  /** Hier wurde etwas verschoben oder kopiert: das andere Fenster lädt neu */
  onChanged?: () => void
  /** Ändert sich der Wert, wird die Liste neu geladen (im anderen Fenster wurde etwas geändert) */
  reload?: number
  // [feature:filecmds]
  /** Rückgängig des Dateibereichs: Schritt anmelden, letzten zurücknehmen, gibt es einen */
  undo?: { push: (label: string, run: () => Promise<void>) => void; run: () => void; any: boolean }
  /** Ordnerreiter an: „In neuem Tab öffnen“ */
  newTab?: (path: string) => void
  /** Commander-Tasten und Tippen zum Springen (Bedienung) */
  commander?: boolean; typeAhead?: boolean
  // [/feature:filecmds]
}) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const { me } = useApp() // [feature:sftptrust]
  // Kennung exttable: Explorer-Tabelle, Vorschau, Tastatur, Ordner hochladen, Ladefehler an Ort und Stelle
  const table = featureOn('exttable')
  const [items, setItems] = useState<Entry[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [loadHost, setLoadHost] = useState<SftpHost | null>(null) // [feature:sftptrust]
  const [viewer, setViewer] = useState<{ list: Item[]; index: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (focusReq) rootRef.current?.focus() }, [focusReq])
  const dirInput = useRef<HTMLInputElement>(null)
  // Tastatur: Stelle, an der die Pfeiltasten weitergehen (anchor bleibt der Anfang eines Bereichs mit Umschalt)
  const cursor = useRef<string | null>(null)
  const [vault, setVault] = useState<{ root: string; unlocked: boolean } | null>(null)
  const [raw, setRaw] = useState(false)
  const [readOnly, setReadOnly] = useState(mount.readOnly)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  // Mehrfachauswahl wie in „Meine Dateien“: Namen im aktuellen Ordner; Strg-Klick schaltet um, Umschalt-Klick nimmt den Bereich
  const [selected, setSelected] = useState<string[]>([])
  const anchor = useRef<string | null>(null)
  // Zwischenablage gemeinsam mit „Meine Dateien“ und anderen externen Ordnern
  const [clip, setClip] = useFileClip()
  // Neuer Ordner, Umbenennen, Löschen, Zwischenablage, Verschieben/Kopieren nach … (gemeinsam mit dem Ordnerbaum, extFolderOps)
  const ops = useExtFolderOps(mount.id, {
    // Der geöffnete Ordner wurde umbenannt, verschoben oder gelöscht: zum neuen Pfad bzw. zum übergeordneten Ordner
    moved: (from, to) => { if (inside(from, path)) onPath(to === null ? parentOf(from) : to + path.slice(from.length)) },
    changed: () => { load(); onChanged?.() },
    // Neuer Ordner hier: danach markiert (wie in „Meine Dateien“)
    created: p => { if (parentOf(p) === path) { const n = p.slice(p.lastIndexOf('/') + 1); anchor.current = n; setSelected([n]) } },
    undo: featureOn('filecmds') ? undo?.push : undefined, // [feature:filecmds]
  })
  const renameAsk = (i: Entry) => ops.rename(join(path, i.name))
  const cm = useContextMenu<Entry | null>()
  const xfer = useTransfer()
  useEffect(() => { setSelected([]); anchor.current = null }, [mount.id, path])
  // Suche (wenn der Admin den Ordner durchsuchbar gemacht hat): Namen und Inhalte in diesem Ordner und darunter
  const [find, setFind] = useState('')
  const term = useDebounced(find.trim(), 300)
  useEffect(() => setFind(''), [mount.id])

  // Wie die Dateiablage: Details oder Kacheln, Sortierung, Ordner oben, versteckte Dateien, Kachelgröße (Menüband „Ansicht“)
  const { prefs, update } = usePrefs()
  const tiles = (look?.view ?? prefs.fileView) === 'tiles'
  const sortPref = look?.sort ?? prefs.fileSort ?? 'name'
  // Art und Dateiendung nur mit der Tabelle (exttable); sonst wie bisher: alles andere nach Name
  const sort: ExtSort = sortPref === 'modified' || sortPref === 'size' || (table && (sortPref === 'kind' || sortPref === 'ext')) ? sortPref : 'name'
  const desc = look?.desc ?? prefs.fileSortDesc ?? false
  const tilePx = look?.tilePx ?? (prefs.fileTile === 'small' ? '96px' : prefs.fileTile === 'large' ? '220px' : '132px')
  // Liste kommt aus dem Zwischenspeicher des Servers; „Aktualisieren“ holt sie am Speicher frisch
  // quiet: frisch laden, aber die Liste bis zur Antwort stehen lassen (Nachladen von außen, ohne Flackern und ohne Auswahl zu verlieren)
  const load = useCallback((fresh = false, quiet = false) => {
    if (fresh && !quiet) setItems(null)
    api.get<{ readOnly: boolean; items: Entry[]; vault?: { root: string; unlocked: boolean } | null }>('/api/files/external/list?' + q({ mount: mount.id, path, fresh: fresh || undefined }))
      .then(r => {
        setLoadErr(null); setItems(r.items); setVault(r.vault ?? null); setReadOnly(r.readOnly); setSelected(sel => sel.filter(n => r.items.some(i => i.name === n)))
      })
      // [feature:sftptrust]
      .catch(e => {
        // Fingerabdruck nicht bestätigt: eigener Text und Knopf zum Bestätigen an der Meldung
        const h = sftpHostOf(e)
        setLoadHost(h)
        if (table) setLoadErr(h ? sftpHostText(h) : tError(e instanceof Error ? e.message : String(e))); else fail(e)
        setItems([])
      })
      // [feature:sftptrust:else]
      // .catch(e => { if (table) setLoadErr(tError(e instanceof Error ? e.message : String(e))); else fail(e); setItems([]) })
      // [/feature:sftptrust]
  }, [mount.id, path, fail, table])
  useEffect(() => { setItems(null); setVault(null); setRaw(false); setLoadErr(null); cursor.current = null }, [mount.id, path])
  useEffect(() => { if (vault?.unlocked && !raw) onVaultOpen?.(vault.root) }, [vault, raw]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const dir = desc ? -1 : 1
    return (items ?? []).filter(i => prefs.fileHidden || !i.name.startsWith('.'))
      .sort((a, b) => (prefs.fileFolderTop !== false ? Number(b.isDir) - Number(a.isDir) : 0) || dir * (
        sort === 'modified' ? (a.modified ?? '').localeCompare(b.modified ?? '') : sort === 'size' ? a.size - b.size
          : sort === 'kind' ? kindLabel(kindOf(a)).localeCompare(kindLabel(kindOf(b)), locale) || a.name.localeCompare(b.name, locale, { sensitivity: 'base', numeric: true })
          : sort === 'ext' ? extOf(a.isDir ? '' : a.name).localeCompare(extOf(b.isDir ? '' : b.name)) || a.name.localeCompare(b.name, locale, { sensitivity: 'base', numeric: true })
          : a.name.localeCompare(b.name, locale, { sensitivity: 'base', numeric: true })))
  }, [items, prefs.fileHidden, prefs.fileFolderTop, sort, desc])
  const sel = shown.filter(i => selected.includes(i.name))
  const toggle = (i: Entry) => { anchor.current = i.name; setSelected(x => x.includes(i.name) ? x.filter(n => n !== i.name) : [...x, i.name]) }
  const click = (e: React.MouseEvent, i: Entry) => {
    const ctrl = e.ctrlKey || e.metaKey
    if (e.shiftKey && anchor.current) {
      const names = shown.map(x => x.name)
      const a = names.indexOf(anchor.current), b = names.indexOf(i.name)
      if (a >= 0 && b >= 0) {
        const range = names.slice(Math.min(a, b), Math.max(a, b) + 1)
        setSelected(x => ctrl ? Array.from(new Set([...x, ...range])) : range)
        return
      }
    }
    if (ctrl) toggle(i)
    else { anchor.current = i.name; setSelected([i.name]) }
    cursor.current = i.name
  }
  const plain = (e: React.MouseEvent) => !e.ctrlKey && !e.metaKey && !e.shiftKey
  // Ordnername: Doppelklick öffnet nur einmal (sonst trifft der zweite Klick die alte Zeile im neuen Ordner: „Ziel/Ziel/Ziel“)
  const thumbOf = (i: Entry) => '/api/files/external/thumb?' + q({ mount: mount.id, path: join(path, i.name), v: i.modified ?? '' })

  // ---------------- Spalten (exttable) ----------------
  const stored = prefs.tableCols?.[EXT_TABLE]
  const savedCols = cleanCols((stored?.filter(c => c.key !== 'name') ?? EXT_DEFAULT) as ColPref[]).filter(c => EXT_KEYS.includes(c.key))
  const savedName = stored?.find(c => c.key === 'name')?.width || undefined
  // Beim Ziehen erst nur hier, beim Loslassen gespeichert
  const [liveCols, setLiveCols] = useState<{ cols: ColPref[]; name?: number } | null>(null)
  const [colMenu, setColMenu] = useState<{ x: number; y: number } | null>(null)
  const colCfg = liveCols?.cols ?? savedCols
  const nameWidth = liveCols ? liveCols.name : savedName
  const saveCols = (c: ColPref[], name = savedName) => {
    setLiveCols(null)
    update({ tableCols: { ...prefs.tableCols, [EXT_TABLE]: [...(name ? [{ key: 'name', width: name }] : []), ...c] } })
  }
  const setWidth = (k: ColKey | 'name', w: number) => setLiveCols({
    cols: k === 'name' ? savedCols : savedCols.map(c => (c.key === k ? { ...c, width: w || COLS[k].width } : c)),
    name: k === 'name' ? w || undefined : savedName,
  })
  // Loslassen (Doppelklick auf die Kante: 0 = Standardbreite)
  const commitWidth = (k: ColKey | 'name', w: number) => k === 'name' ? saveCols(savedCols, w || undefined)
    : saveCols(savedCols.map(c => (c.key === k ? { ...c, width: w || COLS[k].width } : c)))
  const moveCol = (from: ColKey, to: ColKey, after: boolean) => {
    const f = colCfg.find(c => c.key === from), rest = colCfg.filter(c => c.key !== from)
    const at = rest.findIndex(c => c.key === to) + (after ? 1 : 0)
    if (f && rest.some(c => c.key === to)) saveCols([...rest.slice(0, at), f, ...rest.slice(at)])
  }
  // Klick auf den Kopf: wie in der Dateiliste (gleiche Einstellung fileSort), noch einmal: umgekehrt
  const sortHead = (k: ExtSort) => {
    const d = k === sort ? !desc : k === 'modified' || k === 'size'
    if (onLook) onLook(k, d); else update({ fileSort: k, fileSortDesc: d })
  }
  const cellOf = (k: ColKey, i: Entry): ReactNode => k === 'modified' ? (i.modified ? fmtWhen(i.modified, locale) : '')
    : k === 'size' ? (i.isDir ? '' : fmtSize(i.size)) : k === 'kind' ? kindLabel(kindOf(i)) : k === 'ext' ? (i.isDir ? '' : extOf(i.name)) : ''

  // ---------------- Öffnen (exttable: Vorschau statt Herunterladen) ----------------
  const source: Source = useMemo(() => {
    const dl = (i: Item, inline?: boolean) => '/api/files/external/download?' + q({ mount: mount.id, path: i.path, show: inline || undefined })
    // [feature:extbigpreview]
    // Größer als 256 px: die große Vorschau vom Server (aus einem Galerie-Ordner die der Galerie)
    if (featureOn('extbigpreview')) return { download: dl, thumb: (i: Item, size = 256) => '/api/files/external/thumb?' + q({ mount: mount.id, path: i.path, size: size > 256 ? 2048 : undefined, v: i.etag ?? '' }) }
    // [/feature:extbigpreview]
    // Der Server macht nur kleine Vorschaubilder (256 px); größer: das Bild selbst
    return { download: dl, thumb: (i: Item, size = 256) => size > 256 ? dl(i, true) : '/api/files/external/thumb?' + q({ mount: mount.id, path: i.path, v: i.etag ?? '' }) }
  }, [mount.id])
  const asItem = (i: Entry): Item => ({ path: join(path, i.name), name: i.name, isDir: i.isDir, size: i.size, mime: null, modified: i.modified ?? '', etag: i.modified ?? '' })
  const open = (i: Entry) => {
    if (i.isDir) { onPath(join(path, i.name)); return }
    const it = asItem(i)
    if (!table || !viewKind(it)) { download(i); return }
    const list = shown.filter(x => !x.isDir).map(asItem).filter(x => viewKind(x))
    setViewer({ list, index: Math.max(0, list.findIndex(x => x.path === it.path)) })
  }
  // Drei Punkte an der Zeile: dasselbe Menü wie der Rechtsklick, unter dem Knopf
  const menu = (i: Entry) => (
    <Button appearance="subtle" size="small" icon={<MoreHorizontal20Regular />} aria-label={t('Mehr')} onClick={e => {
      const r = e.currentTarget.getBoundingClientRect()
      if (!selected.includes(i.name)) { anchor.current = i.name; setSelected([i.name]) }
      cm.open({ clientX: r.left, clientY: r.bottom, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() }, i)
    }} />
  )
  useEffect(() => { load() }, [load])
  useEffect(() => { if (reload) load(true, true) }, [reload]) // eslint-disable-line react-hooks/exhaustive-deps

  // Große Dateien in Teilen (sendFiles), mit Fortschritt und Abbrechen
  const up = useUploadTask()
  const upload = async (files: FileList | File[]) => uploadTree(Array.from(files).map(file => ({ file, rel: file.name })))
  // Ordner hochladen (exttable) und einzelne Dateien: je Unterordner und Art (Ersetzen, Beide behalten) ein Aufruf; der Speicher legt
  // fehlende Ordner beim Schreiben an. Belegte Namen fragen vorher nach wie in „Meine Dateien“
  const uploadTree = async (list: Upload[]) => {
    if (!list.length || up.busy) return
    setBusy(true)
    try {
      const modes = await ops.uploadModes(list.map(u => join(path, u.rel)))
      if (!modes) return
      const todo = list.map((u, n) => ({ ...u, mode: modes[n] })).filter(u => u.mode !== 'skip')
      if (!todo.length) { notify(t('Nichts hochgeladen – alles übersprungen'), undefined, 'info'); return }
      const groups = new Map<string, { dir: string; mode: string; files: File[] }>()
      for (const u of todo) {
        const at = u.rel.lastIndexOf('/'), dir = at < 0 ? '' : u.rel.slice(0, at), key = u.mode + '|' + dir
        if (!groups.has(key)) groups.set(key, { dir, mode: u.mode, files: [] })
        groups.get(key)!.files.push(u.file)
      }
      // Große Dateien in Teilen; Fortschritt über alle Aufrufe zusammen
      const total = todo.reduce((n, u) => n + u.file.size, 0)
      const ok = await up.run(async (onProgress, signal) => {
        let before = 0, done = 0
        for (const { dir, mode, files } of groups.values()) {
          await sendFiles('/api/files/external/upload?' + q({ mount: mount.id, path: dir ? join(path, dir) : path, conflict: mode }), files.map(file => ({ file })),
            p => onProgress({ bytes: before + p.bytes, total, done: done + p.done, count: todo.length, name: p.name }), signal)
          before += files.reduce((n, f) => n + f.size, 0); done += files.length
        }
        return true
      })
      if (ok) notify(t('Hochgeladen'), todo.length < list.length ? t('{n} übersprungen', { n: list.length - todo.length }) : undefined)
    } catch (e) { fail(e) } finally { setBusy(false); load() }
  }
  const download = (i: Entry) => {
    const a = document.createElement('a')
    a.href = '/api/files/external/download?' + q({ mount: mount.id, path: join(path, i.name) })
    a.download = i.name
    a.click()
  }
  const remove = (list: Entry[]) => ops.remove(list.map(i => ({ path: join(path, i.name), isDir: i.isDir })))
  // Feste Ordner (pathLock.ts, Ablage von dmOffice Desktop); mv: in der Liste gibt es etwas, das sich ändern lässt
  const lock = pathLock(mount.id)
  const mv = (list: Entry[]) => movable(lock, list, i => join(path, i.name)).length > 0
  // Mehrere Dateien: nacheinander, sonst lässt der Browser nur die erste durch; Ordner nicht
  const downloadAll = (list: Entry[]) => list.filter(i => !i.isDir).forEach((i, n) => setTimeout(() => download(i), n * 400))
  const toClip = (list: Entry[], cut: boolean) => ops.toClip(list.map(i => join(path, i.name)), cut)
  const pickFor = (list: Entry[], mode: 'move' | 'copy') => ops.pick(list.map(i => join(path, i.name)), mode)
  // Einfügen: aus demselben externen Ordner wie bisher, sonst (Ablage, anderer externer Ordner) überträgt der Server im Hintergrund
  const paste = async (target: string) => {
    const c = clip
    if (!c || readOnly) return
    if (c.cut) setClip(null)
    await put(c, target)
  }
  // Einfügen und Ablegen: aus demselben externen Ordner direkt, sonst im Hintergrund (TransferDialog)
  const put = async (c: FileClip, target: string, quiet = false) => {
    if (c.mount !== mount.id) { await putIntoExt(c, mount.id, target, { start: xfer.start, notify }); return }
    setBusy(true)
    try { if (await putIntoExt(c, mount.id, target, { start: xfer.start, notify, conflict: ops.conflict }, quiet)) onChanged?.() } catch (e) { fail(e) } finally { setBusy(false); load() }
  }
  // ---------------- Ziehen und Ablegen ----------------
  // Wie in „Meine Dateien“: gezogen wird die Auswahl oder die gezogene Zeile; auf reinen Touch-Geräten nicht (dort wischt man)
  const touch = touchOnly()
  const [overRow, setOverRow] = useState<string | null>(null)
  const dragStart = (e: React.DragEvent, i: Entry) => {
    const names = selected.includes(i.name) ? selected : [i.name]
    if (!selected.includes(i.name)) { anchor.current = i.name; setSelected([i.name]) }
    e.dataTransfer.setData(EXT_DRAG, JSON.stringify({ mount: mount.id, paths: names.map(n => join(path, n)) }))
    if (dragMark) e.dataTransfer.setData(dragMark, '1')
    // Eine Datei auf den Desktop oder in den Explorer ziehen (Chrome/Edge): der Browser lädt sie angemeldet herunter
    if (names.length === 1 && !i.isDir) {
      const url = new URL('/api/files/external/download?' + q({ mount: mount.id, path: join(path, i.name) }), location.origin).href
      e.dataTransfer.setData('DownloadURL', `application/octet-stream:${i.name.replace(/:/g, '_')}:${url}`)
    }
    e.dataTransfer.effectAllowed = 'copyMove'
  }
  // Ablegen auf einen Ordner: Einträge aus dmOffice und Dateien vom Gerät (wie im Explorer in diesen Ordner)
  const fromDevice = (e: React.DragEvent) => e.dataTransfer.types.includes('Files') && !innerDrag(e)
  const dnd = (i: Entry) => ({
    draggable: !touch,
    onDragStart: (e: React.DragEvent) => dragStart(e, i),
    ...(i.isDir ? {
      onDragOver: (e: React.DragEvent) => {
        // Schreibgeschützter Ordner: auch die freie Fläche nimmt es hier nicht an (Zeiger „geht nicht“)
        if (!readOnly && lock?.closed(join(path, i.name))) { e.stopPropagation(); setOverRow(null); return }
        if (readOnly || !(innerDrag(e) || fromDevice(e))) return
        e.preventDefault(); e.stopPropagation(); setOverRow(i.name)
      },
      onDragLeave: () => setOverRow(o => (o === i.name ? null : o)),
      onDrop: (e: React.DragEvent) => {
        if (readOnly || lock?.closed(join(path, i.name))) { e.preventDefault(); e.stopPropagation(); setOverRow(null); setDragging(false); return }
        if (fromDevice(e)) {
          e.preventDefault(); e.stopPropagation(); setOverRow(null); setDragging(false)
          const entries = table ? entriesOf(e.dataTransfer) : []
          const into = (l: Upload[]) => uploadTree(l.map(u => ({ ...u, rel: i.name + '/' + u.rel })))
          if (entries.length) readEntries(entries).then(into).catch(fail)
          else void into(Array.from(e.dataTransfer.files).map(file => ({ file, rel: file.name })))
          return
        }
        if (!innerDrag(e)) return
        e.preventDefault(); e.stopPropagation(); setOverRow(null); setDragging(false)
        const c = draggedClip(e)
        if (c) void put(c, join(path, i.name), true)
      },
    } : {}),
  })
  /** Ablegen auf der freien Fläche: Dateien vom Gerät, mit zwei Fenstern auch Einträge aus dem anderen Fenster */
  const takesHere = (e: React.DragEvent) => !readOnly && (e.dataTransfer.types.includes('Files') || (!!otherMark && e.dataTransfer.types.includes(otherMark) && innerDrag(e)))
  // Tastatur in der Liste (exttable): Pfeile, Pos1/Ende, Enter, F2, Rücktaste, F5
  const columns = () => {
    const kids = Array.from(rootRef.current?.querySelector('[data-tiles]')?.children ?? []) as HTMLElement[]
    return Math.max(1, kids.filter(k => k.offsetTop === kids[0]?.offsetTop).length)
  }
  const moveFocus = (n: number, extend: boolean) => {
    if (!shown.length) return
    const names = shown.map(x => x.name)
    const at = names.indexOf(cursor.current ?? anchor.current ?? '')
    const to = names[Math.max(0, Math.min(names.length - 1, at < 0 ? (n > 0 ? 0 : names.length - 1) : at + n))]
    const from = names.indexOf(anchor.current ?? '')
    if (extend && from >= 0) { const b = names.indexOf(to); setSelected(names.slice(Math.min(from, b), Math.max(from, b) + 1)) }
    else { anchor.current = to; setSelected([to]) }
    cursor.current = to
    rootRef.current?.querySelector(`[data-name="${CSS.escape(to)}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  const tableKeys = (e: React.KeyboardEvent): boolean => {
    if (e.ctrlKey || e.metaKey) return false
    const one = sel.length === 1 ? sel[0] : null
    const step = tiles ? columns() : 1
    if (e.key === 'ArrowUp' && e.altKey) { if (!path) return false; onPath(parts.slice(0, -1).join('/')) }
    else if (e.key === 'ArrowDown') moveFocus(step, e.shiftKey)
    else if (e.key === 'ArrowUp') moveFocus(-step, e.shiftKey)
    else if (e.key === 'ArrowRight' && tiles) moveFocus(1, e.shiftKey)
    else if (e.key === 'ArrowLeft' && tiles) moveFocus(-1, e.shiftKey)
    else if (e.key === 'Home') moveFocus(-shown.length, e.shiftKey)
    else if (e.key === 'End') moveFocus(shown.length, e.shiftKey)
    else if (e.key === 'Enter' && one) open(one)
    else if (e.key === 'F2' && one && !readOnly) renameAsk(one)
    else if (e.key === 'Backspace' && path) onPath(parts.slice(0, -1).join('/'))
    else if (e.key === 'F5') load(true)
    else return false
    e.preventDefault()
    return true
  }
  const keys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea')) return
    // Menüs und Dialoge (Kontextmenü, Ordnerwahl) haben ihre eigenen Tasten
    if (table && (e.target as HTMLElement).closest('[role="menu"], [role="dialog"]')) return
    if (paneKey?.(e)) return
    if (featureOn('filecmds')) { cmdKey(e); return } // [feature:filecmds]
    if (table && tableKeys(e)) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && sel.length) { e.preventDefault(); toClip(sel, false); return }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && sel.length && !readOnly) { e.preventDefault(); toClip(sel, true); return }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clip && !readOnly) { e.preventDefault(); paste(path); return }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelected(shown.map(i => i.name)) }
    else if (e.key === 'Escape' && selected.length) setSelected([])
    else if (e.key === 'Delete' && sel.length && !readOnly) remove(sel)
  }
  const parts = path ? path.split('/') : []
  // [feature:filecmds]
  // Gemeinsame Befehle (fileCmds.ts): Kontextmenü, Menüband und Tasten aus einer Hand
  const fc = featureOn('filecmds')
  const ent = (i: Entry): CmdEntry => ({ path: join(path, i.name), name: i.name, isDir: i.isDir })
  const cmds = useExtCmds(ops, {
    mount, path, readOnly, table,
    entries: shown.map(ent), selectedPaths: sel.map(i => join(path, i.name)),
    select: ps => { const n = ps.filter(p => parentOf(p) === path).map(p => p.slice(p.lastIndexOf('/') + 1)); anchor.current = n[n.length - 1] ?? null; cursor.current = anchor.current; setSelected(n) },
    openEntry: e => { const i = shown.find(x => x.name === e.name); if (i) open(i) },
    openFolder: onPath, newTab, uploadFiles: () => file.current?.click(), uploadDir: table ? () => dirInput.current?.click() : undefined,
    refresh: () => load(true), undo,
    view: e => { const i = shown.find(x => x.name === e.name); return !!i && table && !!viewKind(asItem(i)) },
  })
  const typed = useRef({ text: '', at: 0 })
  /** Tasten der Liste: Belegung aus fileCmds.ts (keyAction), Befehle nur, wo sie gerade gehen */
  const cmdKey = (e: React.KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey
    const hit = keyAction(e, { commander: !!commander, tiles, dual: false, props: cmds.caps.props, count: sel.length })
    // Tippen springt zum ersten Eintrag, der so beginnt (wie in „Meine Dateien“)
    if (typeAhead && !ctrl && !e.altKey && e.key.length === 1 && /\S| /.test(e.key) && (!hit || (e.key === ' ' && typed.current.text))) {
      const now = Date.now()
      typed.current = { text: (now - typed.current.at < 1000 ? typed.current.text : '') + e.key.toLowerCase(), at: now }
      const tx = typed.current.text
      const same = tx.length > 1 && [...tx].every(c => c === tx[0])
      const at = shown.findIndex(x => x.name === anchor.current)
      const order = same ? [...shown.slice(at + 1), ...shown.slice(0, at + 1)] : shown
      const found = order.find(x => x.name.toLowerCase().startsWith(same ? tx[0] : tx))
      if (found) {
        e.preventDefault()
        anchor.current = found.name; cursor.current = found.name; setSelected([found.name])
        rootRef.current?.querySelector(`[data-name="${CSS.escape(found.name)}"]`)?.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    if (!hit) return
    const one = sel.length === 1 ? sel[0] : null
    const cur = shown.find(x => x.name === (cursor.current ?? anchor.current)) ?? one
    if ('move' in hit) {
      const step = tiles ? columns() : 1
      moveFocus(hit.move === 'down' ? step : hit.move === 'up' ? -step : hit.move === 'right' ? 1 : hit.move === 'left' ? -1 : hit.move === 'home' ? -shown.length : shown.length, hit.extend)
    } else if ('act' in hit) {
      switch (hit.act) {
        case 'up': if (!path) return; onPath(parts.slice(0, -1).join('/')); break
        case 'escape': if (!selected.length) return; setSelected([]); break
        case 'toggle': {
          if (!cur) break
          toggle(cur)
          const next = shown[Math.min(shown.length - 1, shown.indexOf(cur) + 1)]
          anchor.current = next.name; cursor.current = next.name
          break
        }
        case 'hidden': update({ fileHidden: !prefs.fileHidden }); break
        case 'view': if (!one || one.isDir) return; open(one); break
        case 'edit': if (cur && !cur.isDir) open(cur); break
        case 'renameOne': if (cur && !readOnly) ops.rename(join(path, cur.name)); break
        default: return
      }
    } else {
      // F5/F6 (Commander) nehmen ohne Markierung den Eintrag unter dem Cursor
      const list = sel.length ? sel : (hit.cmd === 'copyTo' || hit.cmd === 'moveTo') && cur ? [cur] : []
      const targets = list.map(ent)
      const a: Avail = { ...cmds.avail('item', targets), ...cmds.avail('empty', targets) }
      if (cmds.caps.undo) a.undo = true
      if (hit.cmd === 'props' && cmds.caps.props) a.props = true
      if (a[hit.cmd]) cmds.run(hit.cmd, targets, path, hit.cmd === 'paste' ? 'empty' : 'item')
    }
    e.preventDefault()
  }
  // [/feature:filecmds]
  // [feature:ribbonfolder]
  // Nichts markiert: Umbenennen, Löschen, Ausschneiden, Kopieren, Verschieben nach wirken auf den geöffneten Ordner (nicht auf die Wurzel)
  const curDir = featureOn('ribbonfolder') && !sel.length && !!path && !readOnly && !lock?.fixed(path)
  // [feature:ribbonfolder:else]
  // const curDir = false
  // [/feature:ribbonfolder]
  // Befehle für das Menüband (bei jedem Zeichnen aktuell); neu gezeichnet wird es nur, wenn sich der Stand ändert
  ribbon.current = {
    count: sel.length, anyFile: sel.some(i => !i.isDir), one: sel.length === 1, readOnly, busy: busy || ops.busy, canPaste: !!clip && !readOnly, canUploadDir: table,
    folder: curDir,
    newFolder: () => ops.mkdir(path),
    uploadFiles: () => file.current?.click(),
    uploadDir: () => dirInput.current?.click(),
    open: () => { if (sel.length === 1) open(sel[0]) },
    download: () => downloadAll(sel),
    rename: () => { if (sel.length === 1) renameAsk(sel[0]); else if (curDir) ops.rename(path) },
    remove: () => { if (sel.length) remove(sel); else if (curDir) ops.remove([{ path, isDir: true }]) },
    cut: () => { if (sel.length) toClip(sel, true); else if (curDir) ops.toClip([path], true) },
    copy: () => { if (sel.length) toClip(sel, false); else if (curDir) ops.toClip([path], false) },
    paste: () => paste(path),
    moveTo: () => { if (sel.length) pickFor(sel, 'move'); else if (curDir) ops.pick([path], 'move') },
    refresh: () => load(true),
    // [feature:filecmds]
    cmds: fc ? (() => {
      const targets = curDir ? [{ path, name: parts[parts.length - 1], isDir: true }] : sel.map(ent)
      return { avail: cmds.avail('ribbon', targets, curDir), run: (c: CmdId) => cmds.run(c, targets, path, 'ribbon'), onKey: (e: KeyboardEvent) => keys(e as unknown as React.KeyboardEvent) }
    })() : undefined,
    // [/feature:filecmds]
  }
  const ribbonKey = [sel.length, sel.some(i => !i.isDir), readOnly, busy || ops.busy, !!clip, curDir,
    cmds.busy, sel.length === 1 && sel[0].name, // [feature:filecmds]
  ].join('|')
  useEffect(() => { onRibbonState?.(ribbonKey) }, [ribbonKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { ribbon.current = null; onRibbonState?.('') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const drop = (e: React.DragEvent) => {
    e.preventDefault(); setDragging(false); setOverRow(null)
    if (!takesHere(e)) return
    // Aus dem anderen Fenster: in den aktuellen Ordner
    if (innerDrag(e)) { const c = draggedClip(e); if (c) void put(c, path, true); return }
    // Ordner vom Desktop (exttable): die Einträge noch im drop-Ereignis abholen
    const entries = table ? entriesOf(e.dataTransfer) : []
    if (entries.length) readEntries(entries).then(uploadTree).catch(fail)
    else upload(e.dataTransfer.files)
  }

  // Cryptomator-Tresor in diesem Ordner: wie in „Meine Dateien“ erst das Passwort
  if (vault && !vault.unlocked && !raw && vaultPanel) return <>{vaultPanel(vault.root, () => setRaw(true))}</>

  const emptyText =
    readOnly ? t('Leer.') : t('Leer. Dateien hierher ziehen oder „Hochladen“.')
  return (
    <>
    <div ref={rootRef} className={mergeClasses(s.root, dragging && s.drop)} tabIndex={table ? 0 : -1} style={{ outline: 'none' }} onKeyDown={keys}
      onDragOver={e => { if (takesHere(e)) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false) }}
      onDrop={drop}>
      <div className={s.head}>
        {/* Lange Pfade rollen; der aktuelle Ort bleibt rechts sichtbar (wie in Dateien) */}
        <div className={s.crumbs} ref={el => { if (el) el.scrollLeft = el.scrollWidth }}>
        <Breadcrumb size="small" aria-label={t('Pfad')}>
          <BreadcrumbItem><BreadcrumbButton onClick={() => onPath('')} current={!parts.length}>{mount.name}</BreadcrumbButton></BreadcrumbItem>
          {parts.map((p, n) => (
            <span key={n} style={{ display: 'contents' }}>
              <BreadcrumbDivider />
              <BreadcrumbItem><BreadcrumbButton onClick={() => onPath(parts.slice(0, n + 1).join('/'))} current={n === parts.length - 1}>{p}</BreadcrumbButton></BreadcrumbItem>
            </span>
          ))}
        </Breadcrumb>
        </div>
        <div style={{ flex: 1 }} />
        {mount.search && <Input size="small" value={find} onChange={(_, d) => setFind(d.value)} contentBefore={<Search20Regular />} style={{ width: 220 }}
          placeholder={path ? t('In „{name}“ suchen', { name: parts[parts.length - 1] }) : t('In „{name}“ suchen', { name: mount.name })} aria-label={t('Im Ordner suchen')}
          onKeyDown={e => { if (e.key === 'Escape') setFind('') }} />}
        <input ref={file} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
        {/* @ts-expect-error webkitdirectory: ganzen Ordner samt Unterordnern hochladen */}
        {table && <input ref={dirInput} type="file" multiple hidden webkitdirectory="" onChange={e => { if (e.target.files) uploadTree(Array.from(e.target.files).map(f => ({ file: f, rel: (f as any).webkitRelativePath || f.name }))); e.target.value = '' }} />}
      </div>
      <div className={s.list} onContextMenu={e => { if (!(e.target as HTMLElement).closest('[data-entry]')) cm.open(e, null) }}>
        {term ? <ExternalHits term={term} mount={mount.id} path={path} onOpen={(_, dir) => { setFind(''); onPath(dir) }} />
          : items == null ? <Spinner style={{ marginTop: 24 }} />
          : loadErr ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start', paddingTop: 12 }}>
              <MessageBar intent="error"><MessageBarBody>{t('Der Ordner lässt sich gerade nicht lesen.')} {loadErr}</MessageBarBody></MessageBar>
              <Button icon={<ArrowClockwise20Regular />} onClick={() => load(true)}>{t('Erneut versuchen')}</Button>
              {/* [feature:sftptrust] */}
              {/* Server-Mounts bestätigt ein Admin; eigene Ordner die Person selbst */}
              {loadHost && (me.isAdmin || mount.kind !== 'folder') && <SftpTrustButton refTo={{ mount: mount.id }} onTrusted={() => load(true)} />}
              {/* [/feature:sftptrust] */}
            </div>
          ) : shown.length === 0 && tiles ? <Text className={s.muted} style={{ display: 'block', padding: 16 }}>{emptyText}</Text> : tiles ? (
          <div className={s.tiles} data-tiles style={{ ['--tile' as any]: tilePx }}>
            {shown.map(i => (
              <div key={i.name} data-entry data-name={i.name} className={mergeClasses(s.tile, selected.includes(i.name) && s.tileSel, overRow === i.name && s.target)} title={i.name} aria-selected={selected.includes(i.name)} {...dnd(i)}
                onContextMenu={e => { if (!selected.includes(i.name)) setSelected([i.name]); cm.open(e, i) }}
                onDoubleClick={() => open(i)}
                onClick={e => { if (i.isDir && plain(e) && !selected.length) onPath(join(path, i.name)); else click(e, i) }}>
                <span className={s.tileCheck} onClick={e => { e.stopPropagation(); toggle(i) }} onDoubleClick={e => e.stopPropagation()}>
                  <Checkbox checked={selected.includes(i.name)} aria-label={t('Auswählen')} />
                </span>
                <span className={s.tileMenu} onClick={e => e.stopPropagation()}>{menu(i)}</span>
                <div className={s.thumb}>
                  {!i.isDir && kindOf({ name: i.name, isDir: false } as any) === 'image'
                    ? <img src={thumbOf(i)} alt="" loading="lazy" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />
                    : <KindIcon item={{ name: i.name, isDir: i.isDir }} large />}
                </div>
                <span className={s.tileName}>{i.name}</span>
              </div>
            ))}
          </div>
        ) : table ? (
          <>
          <TableFrame scroll={false} empty={!shown.length && emptyText}><Table size="small" aria-label={mount.name} style={{ minWidth: 36 + (nameWidth ?? 220) + colCfg.reduce((n, c) => n + c.width, 0) + 44 }}>
            <TableHeader onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setColMenu({ x: e.clientX, y: e.clientY }) }}>
              <TableRow>
                <TableHeaderCell style={{ width: 36 }}>
                  <Checkbox checked={sel.length === 0 ? false : sel.length === shown.length ? true : 'mixed'} aria-label={t('Alle auswählen')}
                    onChange={() => setSelected(sel.length === shown.length ? [] : shown.map(i => i.name))} />
                </TableHeaderCell>
                <ColHead label={t('Name')} width={nameWidth} minWidth={220} sortable sorted={sort === 'name'} desc={desc} onSort={() => sortHead('name')}
                  onWidth={w => setWidth('name', w)} onWidthDone={w => commitWidth('name', w)} />
                {colCfg.map(c => {
                  const k = COLS[c.key].sort as ExtSort | undefined
                  return (
                    <ColHead key={c.key} label={COLS[c.key].label()} width={c.width} sortable={!!k} sorted={!!k && sort === k} desc={desc} onSort={() => k && sortHead(k)}
                      onWidth={w => setWidth(c.key, w)} onWidthDone={w => commitWidth(c.key, w)} moveKey={c.key} onMove={moveCol} />
                  )
                })}
                {/* Hat auch „Name“ eine feste Breite, nimmt diese leere Spalte den Rest auf */}
                {!!nameWidth && <TableHeaderCell aria-hidden />}
                <TableHeaderCell style={{ width: 44 }} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(i => (
                <TableRow key={i.name} data-entry data-name={i.name} className={mergeClasses(s.row, overRow === i.name && s.target)} appearance={selected.includes(i.name) ? 'brand' : 'none'} aria-selected={selected.includes(i.name)} {...dnd(i)}
                  onContextMenu={e => { if (!selected.includes(i.name)) setSelected([i.name]); cm.open(e, i) }}
                  onClick={e => click(e, i)} onDoubleClick={() => open(i)}>
                  <TableCell onClick={e => { e.stopPropagation(); toggle(i) }} onDoubleClick={e => e.stopPropagation()}>
                    <Checkbox checked={selected.includes(i.name)} aria-label={t('Auswählen')} />
                  </TableCell>
                  <TableCell style={{ minWidth: 0, overflow: 'hidden' }}>
                    <TableCellLayout truncate title={i.name} media={<KindIcon item={{ name: i.name, isDir: i.isDir }} />}>
                      {i.isDir ? <a href="#" draggable={false} onClick={e => { e.preventDefault(); if (!plain(e)) return; e.stopPropagation(); if (e.detail < 2) onPath(join(path, i.name)) }} onDoubleClick={e => e.stopPropagation()} style={{ color: 'inherit', textDecoration: 'none' }}>{i.name}</a> : i.name}
                    </TableCellLayout>
                  </TableCell>
                  {colCfg.map(c => (
                    <TableCell key={c.key} className={c.key === 'kind' || c.key === 'ext' ? s.muted : undefined}
                      style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cellOf(c.key, i)}</TableCell>
                  ))}
                  {!!nameWidth && <TableCell />}
                  <TableCell onClick={e => e.stopPropagation()}>{menu(i)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table></TableFrame>
          <ColumnMenu cols={colCfg} onChange={c => saveCols(c)} at={colMenu} onClose={() => setColMenu(null)} keys={EXT_KEYS} defaults={EXT_DEFAULT} />
          </>
        ) : (
          <TableFrame scroll={false} empty={!shown.length && emptyText}><Table size="small" aria-label={mount.name}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell style={{ width: 36 }}>
                  <Checkbox checked={sel.length === 0 ? false : sel.length === shown.length ? true : 'mixed'} aria-label={t('Alle auswählen')}
                    onChange={() => setSelected(sel.length === shown.length ? [] : shown.map(i => i.name))} />
                </TableHeaderCell>
                <TableHeaderCell>{t('Name')}</TableHeaderCell>
                <TableHeaderCell style={{ width: 160 }}>{t('Geändert')}</TableHeaderCell>
                <TableHeaderCell style={{ width: 100 }}>{t('Größe')}</TableHeaderCell>
                <TableHeaderCell style={{ width: 44 }} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(i => (
                <TableRow key={i.name} data-entry className={mergeClasses(s.row, overRow === i.name && s.target)} appearance={selected.includes(i.name) ? 'brand' : 'none'} aria-selected={selected.includes(i.name)} {...dnd(i)}
                  onContextMenu={e => { if (!selected.includes(i.name)) setSelected([i.name]); cm.open(e, i) }}
                  onClick={e => click(e, i)} onDoubleClick={() => open(i)}>
                  <TableCell onClick={e => { e.stopPropagation(); toggle(i) }} onDoubleClick={e => e.stopPropagation()}>
                    <Checkbox checked={selected.includes(i.name)} aria-label={t('Auswählen')} />
                  </TableCell>
                  <TableCell>
                    <TableCellLayout media={<KindIcon item={{ name: i.name, isDir: i.isDir }} />}>
                      {i.isDir ? <a href="#" draggable={false} onClick={e => { e.preventDefault(); if (!plain(e)) return; e.stopPropagation(); if (e.detail < 2) onPath(join(path, i.name)) }} onDoubleClick={e => e.stopPropagation()} style={{ color: 'inherit', textDecoration: 'none' }}>{i.name}</a> : i.name}
                    </TableCellLayout>
                  </TableCell>
                  <TableCell>{i.modified ? fmtWhen(i.modified, locale) : ''}</TableCell>
                  <TableCell>{i.isDir ? '' : fmtSize(i.size)}</TableCell>
                  <TableCell onClick={e => e.stopPropagation()}>{menu(i)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table></TableFrame>
        )}
      </div>
      {xfer.dialog}
      <ContextMenu at={cm.ctx?.at} onClose={cm.close}>
        {(() => {
          const i = cm.ctx?.data ?? null
          const list = i ? (selected.includes(i.name) ? sel : [i]) : []
          const target = i?.isDir ? join(path, i.name) : path
          // [feature:filecmds]
          if (fc) {
            const where = i ? 'item' : 'empty', targets = list.map(ent)
            return <CmdItems rows={layout(where, cmds.avail(where, targets))} where={where} commander={!!commander} run={c => cmds.run(c, targets, path, where)} />
          }
          // [/feature:filecmds]
          return <>
            {i?.isDir && <MenuItem icon={<FolderOpen20Regular />} onClick={() => onPath(join(path, i.name))}>{t('Öffnen')}</MenuItem>}
            {table && i && !i.isDir && list.length === 1 && viewKind(asItem(i)) && <MenuItem icon={<FolderOpen20Regular />} onClick={() => open(i)}>{t('Öffnen')}</MenuItem>}
            {!i && !readOnly && <MenuItem icon={<FolderAdd20Regular />} onClick={() => ops.mkdir(path)}>{t('Neuer Ordner')}</MenuItem>}
            {table && !i && !readOnly && <MenuItem icon={<ArrowUpload20Regular />} onClick={() => file.current?.click()}>{t('Dateien hochladen')}</MenuItem>}
            {table && !i && !readOnly && <MenuItem icon={<FolderArrowUp20Regular />} onClick={() => dirInput.current?.click()}>{t('Ordner hochladen')}</MenuItem>}
            {list.length === 1 && !readOnly && mv(list) && <MenuItem icon={<Rename20Regular />} secondaryContent={table ? 'F2' : undefined} onClick={() => renameAsk(list[0])}>{t('Umbenennen')}</MenuItem>}
            {list.some(x => !x.isDir) && <MenuItem icon={<ArrowDownload20Regular />} onClick={() => downloadAll(list)}>{t('Herunterladen')}</MenuItem>}
            {mv(list) && !readOnly && <MenuItem icon={<Cut20Regular />} secondaryContent={t('Strg+X')} onClick={() => toClip(list, true)}>{t('Ausschneiden')}</MenuItem>}
            {list.length > 0 && <MenuItem icon={<Copy20Regular />} secondaryContent={t('Strg+C')} onClick={() => toClip(list, false)}>{t('Kopieren')}</MenuItem>}
            {clip && !readOnly && (!i || i.isDir) && !lock?.closed(target) && <MenuItem icon={<ClipboardPaste20Regular />} secondaryContent={i ? undefined : t('Strg+V')} onClick={() => paste(target)}>{i ? t('Hier einfügen') : t('Einfügen')}</MenuItem>}
            {mv(list) && !readOnly && <MenuItem icon={<FolderArrowRight20Regular />} onClick={() => pickFor(list, 'move')}>{t('Verschieben nach …')}</MenuItem>}
            {list.length > 0 && !readOnly && <MenuItem icon={<Copy20Regular />} onClick={() => pickFor(list, 'copy')}>{t('Kopieren nach …')}</MenuItem>}
            {!i && <MenuItem icon={<ArrowClockwise20Regular />} onClick={() => load(true)}>{t('Aktualisieren')}</MenuItem>}
            {mv(list) && !readOnly && <MenuDivider />}
            {mv(list) && !readOnly && <MenuItem icon={<Delete20Regular />} onClick={() => remove(list)}>{t('Löschen')}</MenuItem>}
          </>
        })()}
      </ContextMenu>
      {up.bar}
      {/* [feature:filecmds] */}
      {fc ? cmds.ui : ops.ui}
      {/* [feature:filecmds:else] */}
      {/* {ops.ui} */}
      {/* [/feature:filecmds] */}
    </div>
    {/* Außerhalb der Liste: die Tasten der Vorschau sollen nicht in der Liste ankommen */}
    {viewer && (
      <Viewer items={viewer.list} index={viewer.index} source={source} onIndex={n => setViewer(v => v && { ...v, index: n })}
        onClose={() => { setViewer(null); rootRef.current?.focus() }}
        onDownload={it => { const e = shown.find(x => join(path, x.name) === it.path); if (e) download(e) }} />
    )}
    </>
  )
}

// sftp: auf dem Server ein WebDAV-Ziel mit sftp://-Adresse (gleiche Freigabe durch den Admin)
type OwnKind = 'webdav' | 'sftp' | 'onedrive' | 'pcloud'

/** Eigenen WebDAV-, OneDrive- oder pCloud-Ordner einbinden (je nachdem, was der Admin erlaubt). */
export function AddExternalDialog({ webDav = true, sftp = false, oneDrive = false, pCloud = false, onClose, onAdded }: { webDav?: boolean; sftp?: boolean; oneDrive?: boolean; pCloud?: boolean; onClose: () => void; onAdded: (m: ExternalMount) => void }) {
  const kinds = ([['webdav', webDav, 'WebDAV'], ['sftp', sftp && featureOn('sftp'), 'SFTP'], ['onedrive', oneDrive, 'OneDrive'], ['pcloud', pCloud, 'pCloud']] as const).filter(k => k[1])
  const [kind, setKind] = useState<OwnKind>(kinds[0]?.[0] ?? 'webdav')
  const [f, setF] = useState({ name: '', url: '', user: '', password: '' })
  const [busy, setBusy] = useState(false)
  // Fehler im Dialog zeigen: eine Meldung am Rand läge hinter dem abgedunkelten Hintergrund
  const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (_: unknown, d: { value: string }) => setF(x => ({ ...x, [k]: d.value }))
  const { me } = useApp() // [feature:sftptrust]
  const add = async () => {
    setBusy(true); setErr(null)
    try {
      // [feature:sftptrust]
      if (kind === 'sftp' && !await ensureSftpTrust({ url: f.url }, { admin: me.isAdmin })) return
      // [/feature:sftptrust]
      onAdded(await api.post<ExternalMount>('/api/files/external/mounts', f))
    } catch (e) { setErr(tError(e instanceof Error ? e.message : String(e))) } finally { setBusy(false) }
  }
  // Art nur zur Wahl, wenn mehrere erlaubt sind
  const choice = kinds.length > 1 ? (
    <Field label={t('Art')}>
      <RadioGroup layout="horizontal" value={kind} onChange={(_, d) => { setKind(d.value as OwnKind); setF(x => ({ ...x, url: d.value === 'sftp' ? 'sftp://' : '', password: '' })) }}>
        {kinds.map(k => <Radio key={k[0]} value={k[0]} label={k[2]} />)}
      </RadioGroup>
    </Field>
  ) : null
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 560 }}>
        {kind === 'onedrive' ? <AddOneDrive choice={choice} onClose={onClose} onAdded={onAdded} />
          : kind === 'pcloud' ? <AddPCloud choice={choice} onClose={onClose} onAdded={onAdded} /> : (
          <form onSubmit={e => { e.preventDefault(); add() }}>
            <DialogBody>
              <DialogTitle>{kind === 'sftp' ? t('SFTP-Ordner einbinden') : t('WebDAV-Ordner einbinden')}</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {choice}
                <Field label={t('Name')}><Input value={f.name} onChange={set('name')} placeholder={kind === 'sftp' ? t('z. B. NAS im Keller') : t('z. B. Nextcloud im Büro')} autoFocus /></Field>
                {kind === 'sftp' ? <SftpFields url={f.url} onUrl={x => setF(y => ({ ...y, url: x }))} user={f.user} onUser={x => setF(y => ({ ...y, user: x }))}
                  secret={f.password} onSecret={x => setF(y => ({ ...y, password: x }))} /> : <>
                <Field label={t('Adresse')} hint={t('Nextcloud: https://cloud.example.org/remote.php/dav/files/<name>/ · Storage Box: https://u123456.your-storagebox.de/')}>
                  <Input value={f.url} onChange={set('url')} placeholder="https://" />
                </Field>
                <Field label={t('Benutzername')}><Input value={f.user} onChange={set('user')} autoComplete="off" /></Field>
                <Field label={t('Passwort')} hint={t('Am besten ein App-Passwort nur für dmOffice.')}>
                  <Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} />
                </Field>
                </>}
                {err && <MessageBar intent="error"><MessageBarBody>{err}</MessageBarBody></MessageBar>}
              </DialogContent>
              <DialogActions>
                <Button onClick={onClose}>{t('Abbrechen')}</Button>
                <Button appearance="primary" type="submit" disabled={busy || !f.name.trim() || !f.url.trim()}>{busy ? t('Verbinde …') : t('Einbinden')}</Button>
              </DialogActions>
            </DialogBody>
          </form>
        )}
      </DialogSurface>
    </Dialog>
  )
}

/**
 * Externes Ziel bearbeiten: Name; bei WebDAV Adresse, Benutzer und Passwort (leer = bleibt), bei OneDrive und pCloud neu
 * anmelden samt Ordnerwahl. Die Id bleibt - Einbindungen in Dateien, DMS und die Datensicherung zeigen weiter darauf.
 */
export function EditExternalDialog({ target, onClose, onSaved }: { target: ExternalMount; onClose: () => void; onSaved: (m: ExternalMount) => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const { me } = useApp() // [feature:sftptrust]
  const [f, setF] = useState<{ name: string; url: string; user: string; password: string; passwordSet: boolean } | null>(null)
  const [signIn, setSignIn] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.get<{ name: string; url: string | null; user: string | null; passwordSet: boolean }>('/api/files/external/mounts/' + encodeURIComponent(target.id))
      .then(r => setF({ name: r.name, url: r.url ?? '', user: r.user ?? '', password: '', passwordSet: r.passwordSet })).catch(fail)
  }, [target.id, fail])
  const set = (k: 'name' | 'url' | 'user' | 'password') => (_: unknown, d: { value: string }) => setF(x => x && ({ ...x, [k]: d.value }))
  const webDav = target.kind === 'webdav'
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f) return
    setBusy(true); setErr(null)
    try {
      // [feature:sftptrust]
      if (webDav && isSftp(f.url) && !await ensureSftpTrust({ url: f.url }, { admin: me.isAdmin })) return
      // [/feature:sftptrust]
      onSaved(await api.put<ExternalMount>('/api/files/external/mounts/' + encodeURIComponent(target.id),
        webDav ? { name: f.name, url: f.url, user: f.user, password: f.password } : { name: f.name }))
    } catch (e) { setErr(tError(e instanceof Error ? e.message : String(e))) } finally { setBusy(false) }
  }
  const named = { ...target, name: f?.name.trim() || target.name }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 560 }}>
        {signIn && target.kind === 'onedrive' ? <AddOneDrive choice={null} replace={named} onClose={onClose} onAdded={onSaved} />
          : signIn && target.kind === 'pcloud' ? <AddPCloud choice={null} replace={named} onClose={onClose} onAdded={onSaved} /> : (
          <form onSubmit={e => { e.preventDefault(); save() }}>
            <DialogBody>
              <DialogTitle>{t('Externes Ziel bearbeiten')}</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {!f ? <Spinner size="tiny" /> : <>
                  <Field label={t('Name')}><Input value={f.name} onChange={set('name')} autoFocus /></Field>
                  {webDav && isSftp(f.url) ? <SftpFields url={f.url} onUrl={x => setF(y => y && ({ ...y, url: x }))} user={f.user} onUser={x => setF(y => y && ({ ...y, user: x }))}
                    secret={f.password} onSecret={x => setF(y => y && ({ ...y, password: x }))} hasSecret={f.passwordSet} />
                  : webDav ? <>
                    <Field label={t('Adresse')} hint={t('Einbindungen in Dateien beziehen ihren Ordner auf diese Adresse.')}>
                      <Input value={f.url} onChange={set('url')} placeholder="https://" />
                    </Field>
                    <Field label={t('Benutzername')}><Input value={f.user} onChange={set('user')} autoComplete="off" /></Field>
                    <Field label={t('Passwort')} hint={f.passwordSet ? t('Gespeichert. Leer lassen, um es zu behalten.') : undefined}>
                      <Input type="password" autoComplete="new-password" value={f.password} placeholder={f.passwordSet ? '••••••••' : ''} onChange={set('password')} />
                    </Field>
                  </> : <>
                    <Text size={200} className={s.muted}>{(target.kind === 'onedrive' ? 'OneDrive' : 'pCloud') + (target.account ? ' · ' + target.account : '')}</Text>
                    <Text size={200} className={s.muted}>{t('Neu anmelden, etwa nach abgelaufener Anmeldung oder für ein anderes Konto; dabei wird auch der Ordner neu gewählt. Einbindungen in Dateien beziehen ihren Ordner auf diesen.')}</Text>
                    <div><Button onClick={() => setSignIn(true)}>{target.kind === 'onedrive' ? t('Mit Microsoft neu anmelden') : t('Mit pCloud neu anmelden')}</Button></div>
                  </>}
                  {err && <MessageBar intent="error"><MessageBarBody>{err}</MessageBarBody></MessageBar>}
                </>}
              </DialogContent>
              <DialogActions>
                <Button onClick={onClose}>{t('Abbrechen')}</Button>
                <Button appearance="primary" type="submit" disabled={busy || !f?.name.trim() || (webDav && !f?.url.trim())}>{busy ? t('Verbinde …') : t('Speichern')}</Button>
              </DialogActions>
            </DialogBody>
          </form>
        )}
      </DialogSurface>
    </Dialog>
  )
}

/** Anmeldung und gewählter Ordner, ohne einzubinden (Verwaltung → Server-Mounts speichert sie mit dem Mount). */
export interface SignInPick { flow: string; name: string; item?: string; folder: string; account: string }

interface DriveFolders { drive: { id: string; type: string; owner: string | null }; folders: { id: string; name: string }[] }

/**
 * OneDrive einbinden: bei Microsoft anmelden (Gerätecode, Zugriff auf die Dateien), dann einen Ordner wählen.
 * Das Token bleibt auf dem Server; hier geht nur die Kennung der Anmeldung hin und her.
 */
export function AddOneDrive({ choice, replace, onClose, onAdded, base = '/api/files/external', onPick }: {
  choice: ReactNode; replace?: ExternalMount; onClose: () => void; onAdded?: (m: ExternalMount) => void
  /** Andere Endpunkte (Verwaltung) */
  base?: string
  /** Statt einzubinden: Anmeldung und Ordner zurückgeben */
  onPick?: (p: SignInPick) => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [step, setStep] = useState<'start' | 'signin' | 'pick'>('start')
  const [flow, setFlow] = useState<string | null>(null)
  // Weg vom Laufwerk bis zum gewählten Ordner
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([])
  const [data, setData] = useState<DriveFolders | null>(null)
  const [name, setName] = useState(replace?.name ?? 'OneDrive')
  const [named, setNamed] = useState(!!replace)
  const [busy, setBusy] = useState(false)
  const here = trail.length ? trail[trail.length - 1].id : ''
  useEffect(() => {
    if (!flow) return
    let stop = false
    setData(null)
    api.get<DriveFolders>(base + '/onedrive/folders?' + q({ flow, item: here }))
      .then(r => { if (!stop) setData(r) }).catch(e => { if (!stop) fail(e) })
    return () => { stop = true }
  }, [flow, here, fail, base])
  const go = (next: { id: string; name: string }[]) => {
    setTrail(next)
    if (!named) setName(next.length ? next[next.length - 1].name : 'OneDrive')
  }
  const add = async () => {
    const path = trail.map(x => x.name).join('/')
    if (onPick && flow) { onPick({ flow, name: name.trim(), item: here, folder: path, account: [data?.drive.owner, path ? 'OneDrive/' + path : 'OneDrive'].filter(Boolean).join(' · ') }); return }
    setBusy(true)
    try {
      onAdded?.(await api.post<ExternalMount>('/api/files/external/onedrive', { flow, name: name.trim(), item: here, path, replace: replace?.id }))
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const type = data?.drive.type === 'business' ? t('geschäftlich') : data?.drive.type === 'personal' ? t('privat') : data?.drive.type
  return (
    <DialogBody>
      <DialogTitle>{replace ? t('OneDrive neu anmelden') : t('OneDrive-Ordner einbinden')}</DialogTitle>
      <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {step === 'start' && <>
          {choice}
          <Text>{t('Ein Ordner im OneDrive, privat oder geschäftlich. dmOffice fragt bei Microsoft den Zugriff auf die Dateien an.')}</Text>
          <Text size={200} className={s.muted}>{t('Bei geschäftlichen Konten kann die Organisation verlangen, dass ihr Administrator zustimmt.')}</Text>
          <div><Button appearance="primary" onClick={() => setStep('signin')}>{t('Mit Microsoft anmelden')}</Button></div>
        </>}
        {step === 'signin' && <MicrosoftSignIn startUrl={base + '/onedrive/start'}
          onDone={f => { setFlow(f); setStep('pick') }} onCancel={() => setStep('start')} />}
        {step === 'pick' && <>
          <Text size={200} className={s.muted}>
            {data ? [data.drive.owner, type].filter(Boolean).join(' · ') : t('Wird geladen …')}
          </Text>
          <Breadcrumb size="small" aria-label={t('Ordner')}>
            <BreadcrumbItem><BreadcrumbButton onClick={() => go([])} current={trail.length === 0}>OneDrive</BreadcrumbButton></BreadcrumbItem>
            {trail.map((x, i) => (
              <span key={x.id} style={{ display: 'contents' }}>
                <BreadcrumbDivider />
                <BreadcrumbItem><BreadcrumbButton onClick={() => go(trail.slice(0, i + 1))} current={i === trail.length - 1}>{x.name}</BreadcrumbButton></BreadcrumbItem>
              </span>
            ))}
          </Breadcrumb>
          <div className={s.pickList} role="list" aria-label={t('Ordner')}>
            {!data ? <div style={{ padding: 12 }}><Spinner size="tiny" /></div>
              : data.folders.length === 0 ? <Text size={200} className={s.muted} style={{ padding: 10 }}>{t('Keine Unterordner.')}</Text>
                : data.folders.map(x => (
                  <button key={x.id} type="button" role="listitem" className={s.pickRow} onClick={() => go([...trail, x])}>
                    <Folder20Regular />{x.name}
                  </button>
                ))}
          </div>
          <Text size={200} className={s.muted}>{replace ? t('Das externe Ziel ist dann der Ordner, der oben zuletzt steht.') : t('Eingebunden wird der Ordner, der oben zuletzt steht.')}</Text>
          <Field label={t('Name in dmOffice')}><Input value={name} onChange={(_, d) => { setName(d.value); setNamed(true) }} /></Field>
        </>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        {step === 'pick' && <Button appearance="primary" disabled={busy || !data || !name.trim()} onClick={add}>{busy ? t('Verbinde …') : replace ? t('Speichern') : onPick ? t('Übernehmen') : t('Einbinden')}</Button>}
      </DialogActions>
    </DialogBody>
  )
}

/**
 * pCloud einbinden: in einem eigenen Fenster bei pCloud anmelden (OAuth), hier warten, bis der Server den Rücksprung hat,
 * dann einen Ordner wählen. Das Token bleibt auf dem Server; hier geht nur die Kennung der Anmeldung hin und her.
 */
export function AddPCloud({ choice, replace, onClose, onAdded, base = '/api/files/external', onPick }: {
  choice: ReactNode; replace?: ExternalMount; onClose: () => void; onAdded?: (m: ExternalMount) => void
  /** Andere Endpunkte (Verwaltung) */
  base?: string
  /** Statt einzubinden: Anmeldung und Ordner zurückgeben */
  onPick?: (p: SignInPick) => void
}) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [step, setStep] = useState<'start' | 'signin' | 'pick'>('start')
  const [flow, setFlow] = useState<string | null>(null)
  const [account, setAccount] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Weg von der obersten Ebene bis zum gewählten Ordner
  const [trail, setTrail] = useState<string[]>([])
  const [folders, setFolders] = useState<string[] | null>(null)
  const [name, setName] = useState(replace?.name ?? 'pCloud')
  const [named, setNamed] = useState(!!replace)
  const [busy, setBusy] = useState(false)
  const popup = useRef<Window | null>(null)
  const path = trail.join('/')
  // Eigene App bei pCloud: Client-ID und Secret (das gespeicherte Secret kommt nicht zurück, nur ob es eins gibt)
  const [app, setApp] = useState<{ clientId: string; secret: string; secretSet: boolean; redirect: string } | null>(null)
  useEffect(() => {
    api.get<{ clientId: string; secretSet: boolean; redirect: string }>(base + '/pcloud/app')
      .then(r => setApp({ ...r, secret: '' })).catch(fail)
  }, [fail, base])
  const appReady = !!app && !!app.clientId.trim() && (app.secretSet || !!app.secret.trim())

  const signIn = async () => {
    setError(null)
    // Das Fenster gleich im Klick öffnen (sonst blockt der Browser es), die Adresse folgt
    const w = window.open('', 'dmoffice-pcloud', 'width=560,height=720')
    popup.current = w
    try {
      const r = await api.post<{ flow: string; url: string }>(base + '/pcloud/start', { clientId: app?.clientId ?? '', clientSecret: app?.secret ?? '' })
      setApp(a => a && ({ ...a, secret: '', secretSet: true }))
      if (w) { w.opener = null; w.location.href = r.url } else window.open(r.url, '_blank', 'noopener')
      setFlow(r.flow); setStep('signin')
    } catch (e) { w?.close(); fail(e) }
  }
  // Warten auf den Rücksprung von pCloud
  useEffect(() => {
    if (step !== 'signin' || !flow) return
    const id = setInterval(() => {
      api.get<{ state: 'pending' | 'ok' | 'error'; error: string | null; account: string | null }>(base + '/pcloud/status?' + q({ flow }))
        .then(r => {
          if (r.state === 'pending') return
          clearInterval(id)
          try { popup.current?.close() } catch { /* schon zu */ }
          if (r.state === 'ok') { setAccount(r.account); setStep('pick') } else { setError(r.error); setStep('start') }
        }).catch(e => { clearInterval(id); fail(e); setStep('start') })
    }, 2000)
    return () => clearInterval(id)
  }, [step, flow, fail, base])
  useEffect(() => {
    if (step !== 'pick' || !flow) return
    let stop = false
    setFolders(null)
    api.get<{ folders: string[] }>(base + '/pcloud/folders?' + q({ flow, path }))
      .then(r => { if (!stop) setFolders(r.folders) }).catch(e => { if (!stop) fail(e) })
    return () => { stop = true }
  }, [step, flow, path, fail, base])
  const go = (next: string[]) => {
    setTrail(next)
    if (!named) setName(next.length ? next[next.length - 1] : 'pCloud')
  }
  const add = async () => {
    if (onPick && flow) { onPick({ flow, name: name.trim(), folder: path, account: [account, path ? 'pCloud/' + path : 'pCloud'].filter(Boolean).join(' · ') }); return }
    setBusy(true)
    try { onAdded?.(await api.post<ExternalMount>('/api/files/external/pcloud', { flow, name: name.trim(), path, replace: replace?.id })) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return (
    <DialogBody>
      <DialogTitle>{replace ? t('pCloud neu anmelden') : t('pCloud-Ordner einbinden')}</DialogTitle>
      <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {step === 'start' && <>
          {choice}
          <Text>{t('Ein Ordner in pCloud. Die Anmeldung läuft in einem eigenen Fenster bei pCloud, auch mit Zwei-Faktor-Anmeldung. Danach hat dmOffice Zugriff auf die Dateien des Kontos.')}</Text>
          <Text size={200} className={s.muted}>{t('Dafür ist eine eigene App bei pCloud nötig: auf my.pcloud.com unter Einstellungen → My Apps → Create new app anlegen, dort die Rücksprungadresse eintragen und hier Client-ID und Client-Secret der App angeben.')}</Text>
          {app && <>
            <Field label={t('Rücksprungadresse (Redirect URI) für die pCloud-App')}>
              <div style={{ display: 'flex', gap: 4 }}>
                <Input readOnly value={app.redirect} style={{ flex: 1 }} onFocus={e => e.target.select()} />
                <Button icon={<Copy20Regular />} title={t('Adresse kopieren')} aria-label={t('Adresse kopieren')}
                  onClick={() => { navigator.clipboard?.writeText(app.redirect).then(() => notify(t('Kopiert'))).catch(() => {}) }} />
              </div>
            </Field>
            <Field label={t('Client-ID')}>
              <Input value={app.clientId} autoComplete="off" onChange={(_, d) => setApp(a => a && ({ ...a, clientId: d.value }))} />
            </Field>
            <Field label={t('Client-Secret')} hint={app.secretSet ? t('Gespeichert. Leer lassen, um es zu behalten.') : undefined}>
              <Input type="password" autoComplete="new-password" value={app.secret} placeholder={app.secretSet ? '••••••••' : ''}
                onChange={(_, d) => setApp(a => a && ({ ...a, secret: d.value }))} />
            </Field>
          </>}
          {error && <MessageBar intent="error"><MessageBarBody>{t(error)}</MessageBarBody></MessageBar>}
          <div><Button appearance="primary" disabled={!appReady} onClick={signIn}>{t('Mit pCloud anmelden')}</Button></div>
        </>}
        {step === 'signin' && <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Spinner size="tiny" /><Text>{t('Warte auf die Anmeldung bei pCloud …')}</Text></div>
          <Text size={200} className={s.muted}>{t('Im Fenster von pCloud anmelden und den Zugriff erlauben. Danach geht es hier weiter.')}</Text>
        </>}
        {step === 'pick' && <>
          {account && <Text size={200} className={s.muted}>{account}</Text>}
          <Breadcrumb size="small" aria-label={t('Ordner')}>
            <BreadcrumbItem><BreadcrumbButton onClick={() => go([])} current={trail.length === 0}>pCloud</BreadcrumbButton></BreadcrumbItem>
            {trail.map((x, i) => (
              <span key={i} style={{ display: 'contents' }}>
                <BreadcrumbDivider />
                <BreadcrumbItem><BreadcrumbButton onClick={() => go(trail.slice(0, i + 1))} current={i === trail.length - 1}>{x}</BreadcrumbButton></BreadcrumbItem>
              </span>
            ))}
          </Breadcrumb>
          <div className={s.pickList} role="list" aria-label={t('Ordner')}>
            {!folders ? <div style={{ padding: 12 }}><Spinner size="tiny" /></div>
              : folders.length === 0 ? <Text size={200} className={s.muted} style={{ padding: 10 }}>{t('Keine Unterordner.')}</Text>
                : folders.map(x => (
                  <button key={x} type="button" role="listitem" className={s.pickRow} onClick={() => go([...trail, x])}>
                    <Folder20Regular />{x}
                  </button>
                ))}
          </div>
          <Text size={200} className={s.muted}>{replace ? t('Das externe Ziel ist dann der Ordner, der oben zuletzt steht.') : t('Eingebunden wird der Ordner, der oben zuletzt steht.')}</Text>
          <Field label={t('Name in dmOffice')}><Input value={name} onChange={(_, d) => { setName(d.value); setNamed(true) }} /></Field>
        </>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Abbrechen')}</Button>
        {step === 'pick' && <Button appearance="primary" disabled={busy || !folders || !name.trim()} onClick={add}>{busy ? t('Verbinde …') : replace ? t('Speichern') : onPick ? t('Übernehmen') : t('Einbinden')}</Button>}
      </DialogActions>
    </DialogBody>
  )
}

/**
 * Eigener WebDAV-Ordner: welche Ordner der obersten Ebene in dmOffice erscheinen; auf Wunsch nicht mehr einbinden.
 * Kommt gleich nach dem Einbinden ([added]) und per Rechtsklick auf den Ordner links.
 */
export function ExternalMountDialog({ mount, added, onClose, onRemoved }: { mount: ExternalMount; added?: boolean; onClose: () => void; onRemoved: () => void }) {
  const { fail, notify } = useApp()
  const [dirs, setDirs] = useState<string[] | null>(null)
  const [include, setInclude] = useState<string[]>([])
  const [noFolder, setNoFolder] = useState(false)
  const [name, setName] = useState(mount.name)
  useEffect(() => {
    api.get<{ dirs: string[]; include: string[] }>(`/api/files/external/mounts/${encodeURIComponent(mount.id)}/top`)
      .then(r => { setDirs(r.dirs); setInclude(r.include) }).catch(e => { setDirs([]); fail(e) })
  }, [mount.id, fail])
  const save = async () => {
    try {
      await api.put(`/api/files/external/mounts/${encodeURIComponent(mount.id)}/include`, { include, name: name.trim() })
      notify(t('Gespeichert'))
      if (name.trim() !== mount.name) window.dispatchEvent(new Event('dmoffice:external-changed'))
      onClose()
    } catch (e) { fail(e) }
  }
  const remove = async () => {
    if (!await askConfirm('', t('„{name}“ nicht mehr einbinden? Die Dateien dort bleiben, wie sie sind.', { name: mount.name }))) return
    try { await api.del('/api/files/external/mounts/' + encodeURIComponent(mount.id)); onRemoved() } catch (e) { fail(e) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{mount.name}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {added && <Text>{t('Verbindung hergestellt.')}</Text>}
            <Field label={t('Name in Dateien')}><Input value={name} onChange={(_, d) => setName(d.value)} /></Field>
            <Text weight="semibold">{t('Welche Ordner sollen in dmOffice erscheinen?')}</Text>
            <TopFolderChoice dirs={dirs} include={include} onChange={setInclude} onNone={setNoFolder} />
          </DialogContent>
          <DialogActions>
            {!added && <Button appearance="subtle" onClick={remove} style={{ marginRight: 'auto' }}>{t('Nicht mehr einbinden …')}</Button>}
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={dirs === null || !name.trim() || noFolder} onClick={save}>{t('Speichern')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/**
 * In Dateien einbinden: ein externes Ziel (angelegt unter Einstellungen → Externe Ziele) und ein Ordner darin, unter einem
 * eigenen Namen. Ein Ziel lässt sich mehrfach mit verschiedenen Ordnern einbinden; Zugangsdaten bleiben beim Ziel.
 */
export function BindExternalDialog({ targets, onClose, onBound }: { targets: ExternalMount[]; onClose: () => void; onBound: (m: ExternalMount) => void }) {
  const { fail } = useApp()
  const [target, setTarget] = useState(targets[0]?.id ?? '')
  const [path, setPath] = useState('')
  const [name, setName] = useState(targets[0]?.name ?? '')
  const [named, setNamed] = useState(false)
  const [browse, setBrowse] = useState(false)
  const [busy, setBusy] = useState(false)
  const chosen = targets.find(x => x.id === target)
  // Vorschlag für den Namen: letzter Ordner, sonst das Ziel - bis man selbst etwas einträgt
  useEffect(() => { if (!named) setName(path ? path.split('/').pop()! : chosen?.name ?? '') }, [path, chosen, named])
  const bind = async () => {
    setBusy(true)
    try { onBound(await api.post<ExternalMount>('/api/files/external/mounts/bind', { access: target, path, name: name.trim() })) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const settings = () => { onClose(); location.hash = '#/settings/external-targets' }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{t('Externen Ordner einbinden')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {targets.length === 0 ? <>
              <Text>{t('Noch kein externes Ziel angelegt. Externe Ziele (WebDAV, OneDrive, pCloud) mit ihren Zugangsdaten werden unter Einstellungen → Dateien → Externe Ziele angelegt.')}</Text>
            </> : <>
              <Field label={t('Externes Ziel')}>
                <Select value={target} onChange={(_, d) => { setTarget(d.value); setPath('') }}>
                  {targets.map(x => <option key={x.id} value={x.id}>{x.name}{x.account ? ' · ' + x.account : ''}</option>)}
                </Select>
              </Field>
              <Field label={t('Ordner')}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Input readOnly value={'/' + path} style={{ flex: 1 }} />
                  <Button onClick={() => setBrowse(true)} disabled={!target}>{t('Wählen …')}</Button>
                </div>
              </Field>
              <Field label={t('Name in Dateien')}><Input value={name} onChange={(_, d) => { setName(d.value); setNamed(true) }} /></Field>
            </>}
          </DialogContent>
          <DialogActions>
            {targets.length === 0
              ? <Button appearance="primary" onClick={settings}>{t('Externe Ziele öffnen')}</Button>
              : <Button appearance="primary" disabled={busy || !target || !name.trim()} onClick={bind}>{t('Einbinden')}</Button>}
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
          </DialogActions>
        </DialogBody>
        {browse && <BrowseDialog mount={target} start={path} title={t('Ordner wählen')} onClose={() => setBrowse(false)} onPick={p => { setPath(p); setBrowse(false) }} />}
      </DialogSurface>
    </Dialog>
  )
}
