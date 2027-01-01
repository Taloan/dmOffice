// Texteditor für Textdateien aller Art (Schalter textedit, docs/texteditor-konzept.md): Kopfzeile, Speicherstand, automatisches Speichern
// und Rückfragen wie bei Dokument und Tabelle; der Text selbst steht in CodeMirror (engine.ts). Kodierung und Zeilenenden der Datei
// bleiben beim Speichern, wie sie waren (bytes.ts), bis man sie in der Statuszeile umstellt.
import { FluentProvider, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Menu, MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarActions, MessageBarBody, Spinner, Text, Textarea, ToggleButton, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ArrowDown20Regular, ArrowLeft24Regular, ArrowMinimize24Regular, ArrowSort24Regular, ArrowSortDown20Regular, ArrowSortUp20Regular, CheckmarkCircle16Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, ErrorCircle16Regular, Settings24Regular, TextBulletListTree20Regular, TextCaseUppercase24Regular, TextGrammarCheckmark24Regular, TextIndentIncrease24Regular, Warning16Regular, TextEditStyle20Regular, TextColumnOneNarrow20Regular, ArrowRedo20Regular, ArrowSwap24Regular, ArrowUndo20Regular, ArrowUp20Regular, ChevronDown20Regular, Checkmark20Regular, ChevronUp20Regular, CloudArrowUp20Regular, CloudCheckmark20Regular, Code24Regular, Comment20Regular, CopyAdd20Regular, Delete20Regular, Dismiss20Regular, DocumentText24Regular, Highlight20Regular, Braces20Regular, NumberRow24Regular, Print24Regular, Save20Regular, Search24Regular, TextAsterisk20Regular, TextCaseTitle20Regular, TextIndentDecrease20Regular, TextIndentIncrease20Regular, TextNumberListLtr20Regular, TextParagraph20Regular, TextWholeWord20Regular, TextWrap20Regular, ZoomIn20Regular, ZoomOut20Regular } from '@fluentui/react-icons'
import type { Text as CmText } from '@codemirror/state'
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { featureOn, fmtSize } from '../api'
import { useApp } from '../appContext'
import { locale, t } from '../i18n'
import { CloseDialog } from '../office/CloseDialog'
import { AutoSave, rememberAuto, startAuto } from '../office/AutoSave'
import { b64, type Host, hostAsk } from '../office/device.ts'
import { unsavedText } from '../office/saveText'
import { saveBlob } from '../office/files'
import { usePrefs } from '../prefs'
import { activeTheme, useIsDark } from '../theme'
import { printHtml } from '../print'
import { askConfirm } from '../shell/context'
import { look } from '../shell/lookBase'
import { useHistoryClose, useIsMobile } from '../shell/mobile'
import { Ribbon, RibbonButton, RibbonDivider, RibbonTabs } from '../shell/Ribbon'
import { type Encoding, encodingName, ENCODINGS, type Eol, eolName, guessIndent, type Indent, MAX_EDIT, MAX_HIGHLIGHT, openAs, platformEol, sameEncoding, sniff, textPos, toBytes, twiceEncoded, type Unfit } from './bytes.ts'
import { hasCheck, type Problem } from './check.ts'
import { checkGuard } from './checkGuard.ts'
import { depthStyle } from './depth.ts'
import { copyLineDown, crCount, createEngine, deleteLine, type Engine, eolCounts, eolField, foldAll, goTo, hasLongLine, indentLess, indentMore, moveLineDown, moveLineUp, redo, redoDepth, reformat, toggleComment, transformLines, transformSelection, undo, undoDepth, unfoldAll, changeEol } from './engine.ts'
import { createFinder, type Finder, type Hits } from './finder.ts'
import { findGuard } from './findGuard.ts'
import type { Find } from './findRun.ts'
import { dropEmptyLines, type Formatted, formatText, sortLines, spacesToTabs, tabsToSpaces, trimTrailing, uniqueLines } from './format.ts'
import { fixedEol, GROUPS, isCode, isProse, langById, type LangId, langOf, LANGS } from './kinds.ts'
import { hasHighlight, loadLang, syntaxFold } from './langLoad.ts'
import { darkFor, forLang, patchFor, readSettings, type TextSettings, WIDTHS, ZOOM_MAX, ZOOM_MIN, zoomStep } from './settings.ts'
import { langName, TextSettingsDialog } from './TextSettingsDialog'
import { ablageText, type TextSource } from './source.ts'
import { useTextFile } from './useTextFile.ts'
import type { Lost } from './fileCore.ts'
import type { Draft } from './bytes.ts'

const useStyles = makeStyles({
  root: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground1, overscrollBehavior: 'none', ':focus-visible': { outline: 'none' } },
  top: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 8px', minHeight: '40px', flexShrink: 0, paddingTop: 'calc(2px + env(safe-area-inset-top, 0px))' },
  name: { flex: '0 1 auto', minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  ribbon: { margin: '0 8px 8px', borderBottom: 'none', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow4, overflow: 'hidden' },
  bars: { display: 'flex', flexDirection: 'column', gap: '6px', margin: '0 8px 8px' },
  stage: { position: 'relative', flex: 1, minHeight: 0, margin: '0 8px', borderRadius: '13px', border: `1px solid ${look.line}`, overflow: 'hidden', backgroundColor: tokens.colorNeutralBackground1, '@media (max-width: 760px)': { margin: 0, borderRadius: 0, borderLeft: 'none', borderRight: 'none' }, '@media (max-width: 640px)': { display: 'flex', flexDirection: 'column' } },
  inTab: { position: 'absolute', zIndex: 0 },
  editor: { position: 'absolute', inset: 0, '@media (max-width: 640px)': { position: 'relative', inset: 'auto', flex: '1 1 0', minHeight: 0 } },
  hidden: { visibility: 'hidden' },
  center: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '24px', textAlign: 'center' },
  foot: { display: 'flex', alignItems: 'center', gap: '4px', padding: '2px 12px', minHeight: '32px', flexShrink: 0, paddingBottom: 'calc(2px + env(safe-area-inset-bottom, 0px))', fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none' },
  cell: { padding: '0 8px', flexShrink: 0 },
  pick: { minWidth: 0, flexShrink: 0, fontSize: '12px', fontWeight: 400, color: tokens.colorNeutralForeground2, padding: '2px 8px' },
  status: { fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '4px' },
  bad: { color: tokens.colorPaletteRedForeground1 },
  wide: { '@media (max-width: 1100px)': { display: 'none' } },
  few: { display: 'none', '@media (max-width: 1100px)': { display: 'inline-flex' } },
  slim: { '@media (max-width: 1100px)': { minWidth: 0, flexShrink: 0, padding: '5px 6px' } },
  // Auf schmalen Bildschirmen steht die Leiste über dem Text statt auf ihm, sonst verdeckt sie die Treffer der ersten Zeilen
  find: { position: 'absolute', top: '8px', right: '20px', zIndex: 3, display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}`, '@media (max-width: 640px)': { position: 'relative', inset: 'auto', order: -1, flexShrink: 0, margin: '8px' } },
  findRow: { display: 'flex', alignItems: 'center', gap: '4px', '@media (max-width: 640px)': { flexWrap: 'wrap' } },
  // Auf schmalen Bildschirmen steht das Feld in einer eigenen Zeile, die Schaltflächen darunter
  findInput: { width: '220px', '@media (max-width: 640px)': { width: '100%' } },
  inLight: depthStyle('light'),
  inDark: depthStyle('dark'),
  count: { fontSize: '12px', color: tokens.colorNeutralForeground2, minWidth: '74px', textAlign: 'center', whiteSpace: 'nowrap' },
  tabs: { marginLeft: '12px', flexShrink: 0 },
  tabsRow: { margin: '0 8px 4px', flexShrink: 0 },
  problems: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2, maxHeight: '38%', display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground1, borderTop: `1px solid ${look.line}`, boxShadow: tokens.shadow8 },
  problemsHead: { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px 4px 12px', fontWeight: 600, fontSize: '13px', flexShrink: 0 },
  problemsList: { overflowY: 'auto', margin: 0, padding: '0 0 6px', listStyleType: 'none' },
  problem: { display: 'flex', alignItems: 'flex-start', gap: '8px', width: '100%', padding: '4px 12px', border: 'none', background: 'none', color: 'inherit', font: 'inherit', fontSize: '13px', textAlign: 'left', cursor: 'pointer', ':hover': { backgroundColor: look.raise }, ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' } },
  where: { flexShrink: 0, minWidth: '74px', color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  err: { color: tokens.colorPaletteRedForeground1, flexShrink: 0, marginTop: '2px' },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1, flexShrink: 0, marginTop: '2px' },
  good: { color: tokens.colorPaletteGreenForeground1, flexShrink: 0 },
})

interface FindState { open: boolean; replace: boolean; text: string; rep: string; matchCase: boolean; regexp: boolean; word: boolean }
/** mixed: Der Text enthält selbst \r (gemischte Zeilenenden); dann wird beim Speichern kein Zeilenende eingesetzt, eol spielt keine Rolle */
interface Now { doc: CmText | null; encoding: Encoding; eol: Eol; mixed?: boolean }
/** Warum die Datei nur zum Lesen offen ist */
type Locked = 'right' | 'big' | 'odd' | 'invalid' | 'damaged' | 'binary' | null
/** Wie geladen wird: in dieser Kodierung (statt der erkannten), auch wenn es keine Textdatei ist. Gilt nur für dieses eine Laden */
interface How { encoding?: Encoding; binary?: boolean }
interface Meta { bytes: number; rich: boolean; longLine: boolean; locked: Locked; guessed: Indent | null; /** Erste beschädigte Stelle der UTF-8-Datei (Zeile) und ihre Zahl */ damage?: { line: number; n: number }; /** UTF-8 als 8-Bit gelesen (bytes.ts) */ twice?: boolean }

/** Haken vor dem gewählten Eintrag eines Menüs; sonst bleibt der Platz frei, damit die Texte fluchten */
const tick = (on: boolean) => on ? <Checkmark20Regular /> : <span style={{ display: 'inline-block', width: 20 }} />
const UTF8: Encoding = { charset: 'utf-8', bom: false }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Bis zu dieser Länge wird gedruckt; darüber wäre es ein Stapel Papier, den niemand so meint */
const MAX_PRINT = 2_000_000
const NO_PROBLEMS: Problem[] = []
type RibbonTab = 'start' | 'format' | 'view'

/** Der Editor steckt in einem Tab (textedit/window/TextWindow.tsx): Das Fenster fragt vor dem Schließen und steuert ihn über handle */
export interface TextTab {
  active: boolean; several: boolean
  /** Ungespeicherter Stand aus einem anderen Fenster */
  draft?: Draft
  onUnsaved: (on: boolean) => void
  handle: { current: { dirty(): boolean; /** Speichert erst auf Befehl */ manual(): boolean; save(): Promise<boolean>; close(): void; /** Ungespeicherter Stand zum Mitnehmen */ draft(): Draft | null; /** Mitgenommener Text, der noch nicht im Editor steht */ held(): boolean; /** Bis nichts mehr unterwegs ist: laufendes Speichern, Laden für mitgenommenen Text */ settled(): Promise<void>; focus(): void } | null }
}

export default function TextEditor({ path, name, write, host, onClose, onOpen, tab: inTab }: {
  /** null: Datei auf dem Gerät, das Fenster von dmOffice Drive liefert und schreibt sie */
  path: string | null; name: string
  /** false: kein Schreibrecht, nur ansehen */
  write: boolean; host?: Host; onClose: () => void
  /** Der Editor steht; erst ab dann übernimmt er das Schließen */
  onOpen?: () => void
  tab?: TextTab
}) {
  const s = useStyles(), app = useApp(), mobile = useIsMobile()
  const { prefs, update } = usePrefs()
  const all = useMemo(() => readSettings(prefs.textEdit), [prefs.textEdit])
  // Eigene Darstellung des Texteditors: hell oder dunkel, gleich wie dmOffice gerade aussieht
  const appDark = useIsDark(), look = featureOn('textlook') ? all.look : 0
  const title = name.slice(name.lastIndexOf('/') + 1)
  const source = useMemo<TextSource>(() => ablageText(path!), []) // eslint-disable-line react-hooks/exhaustive-deps
  const root = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), engine = useRef<Engine | null>(null)
  const [, redraw] = useReducer((x: number) => x + 1, 0)
  const now = useRef<Now>({ doc: null, encoding: UTF8, eol: 'lf' })
  /** Das Zeilenende steht im Zustand des Editors (eol.ts), damit Rückgängig es mit zurücknimmt */
  const eolNow = (): Eol => engine.current?.view.state.field(eolField) ?? now.current.eol
  const [meta, setMeta] = useState<Meta>({ bytes: 0, rich: true, longLine: false, locked: null, guessed: null })
  /** Keine Textdatei: erst der Hinweis; „Trotzdem ansehen“ öffnet sie zum Lesen */
  const [binary, setBinary] = useState(false)
  const [langId, setLangId] = useState<LangId>(() => langOf(title)?.id ?? 'text')
  /** Was für diese Datei gilt: die allgemeinen Einstellungen, überlagert von denen ihrer Sprache */
  const settings = useMemo(() => forLang(all, langId), [all, langId])
  const [tab, setTab] = useState<RibbonTab>('start'), [setup, setSetup] = useState(false)
  /** null: nicht geprüft; unchecked: Eine Prüfung ist gelaufen, aber ohne Ergebnis (sonst steht sie noch aus) */
  const [unchecked, setUnchecked] = useState(false)
  const [found, setFound] = useState<Problem[] | null>(null), problems = found ?? NO_PROBLEMS, checker = useRef<ReturnType<typeof checkGuard> | null>(null)
  const [listOpen, setListOpen] = useState(false)
  /** Eine große Datei wird gerade im eigenen Thread formatiert */
  const [formatting, setFormatting] = useState(false)
  /** Einrückung nur für diese Datei umgestellt */
  const [ownIndent, setOwnIndent] = useState<Indent | null>(null)
  const [auto, setAuto] = useState(startAuto)
  const [f, setFindState] = useState<FindState>({ open: false, replace: false, text: '', rep: '', matchCase: false, regexp: false, word: false })
  const [hits, setHits] = useState<Hits>({ n: 0, more: false, at: 0 })
  /** Suchen und Ersetzen; reguläre Ausdrücke laufen dort im eigenen Thread (finder.ts) */
  const finderRef = useRef<Finder | null>(null), finder = finderRef.current ??= createFinder({ view: () => engine.current?.view ?? null, guard: findGuard(), onHits: setHits })
  const fRef = useRef(f); fRef.current = f
  const [goto, setGoto] = useState<string | null>(null)
  const [leave, setLeave] = useState(false), [unfit, setUnfit] = useState<Unfit | null>(null), [hintOff, setHintOff] = useState(false)
  /** Der Stand lässt sich nicht mehr in die Datei schreiben: Frage nach einer Kopie. lostSeen: von selbst nur einmal fragen */
  const [lost, setLost] = useState<Lost | 'held' | null>(null), lostSeen = useRef(false)
  const findInput = useRef<HTMLInputElement>(null)

  /** Mitgenommener Text aus einem anderen Fenster, solange er nicht im Editor steht (Datei lädt noch, lässt sich nicht lesen oder ist kein Text mehr).
   * Bis dahin gilt er als ungespeichert, sonst verschwände er beim Schließen ohne Frage */
  const held = useRef<Draft | null>(inTab?.draft ?? null)
  const canEdit = write && !meta.locked
  /** Kopie einer Datei der Ablage in dmOffice Drive: speichert von selbst auf dem Gerät, hochgeladen wird später */
  const [stored, setStored] = useState(false), selfSaving = source.ablage || stored
  const manual = !(auto && selfSaving)
  const manualRef = useRef(manual); manualRef.current = manual
  const indentNow = (st: TextSettings, m: Meta, own: Indent | null): Indent => own ?? (st.detectIndent && m.guessed ? (m.guessed.tabs ? { tabs: true, width: st.width } : m.guessed) : { tabs: st.tabs, width: st.width })
  const live = useRef({ all, settings, langId, meta, ownIndent, canEdit }); live.current = { all, settings, langId, meta, ownIndent, canEdit }

  const file = useTextFile<Now, How>({
    source,
    now: () => ({ ...now.current, eol: eolNow(), doc: engine.current?.view.state.doc ?? null, mixed: !!engine.current && engine.current.view.state.field(crCount) > 0 }),
    same: (a, b) => (a.doc === b.doc || !!a.doc && !!b.doc && a.doc.eq(b.doc)) && sameEncoding(a.encoding, b.encoding) && (a.eol === b.eol || !!a.mixed && !!b.mixed),
    bytes: x => toBytes(x.doc ? x.doc.toString() : '', x.encoding, x.eol),
    manual: () => manualRef.current,
    every: () => stored ? 10000 : undefined,
    // Aus einem Tab im Hintergrund: sagen, welche Datei gemeint ist
    onNote: text => app.notify(inTab && !inTab.active ? `${title}: ${text}` : text, undefined, 'info'),
    onUnfit: (bad, explicit) => { if (explicit || !manualRef.current) setUnfit(bad) },
    onLost: (why, explicit) => { if (explicit || !lostSeen.current) { lostSeen.current = true; setLost(why) } },
    mayDiscard: () => askConfirm(t('Datei neu lesen'), t('Während die Datei geladen wurde, ist hier etwas geändert worden. Mit dem geladenen Stand geht das verloren.'), t('Neu lesen')),
    loaded(data, wanted = {}) {
      const sn = sniff(data)
      if (sn.binary && !wanted.binary && !wanted.encoding) { setBinary(true); return }
      setBinary(false)
      const opened = openAs(data, wanted.encoding ?? (sn.binary ? { charset: 'windows-1252', bom: false } : sn.encoding), fixedEol(name) ?? platformEol())
      const locked: Locked = !write ? 'right' : sn.binary && !wanted.encoding ? 'binary' : data.length > MAX_EDIT ? 'big' : opened.lossless ? null : !sn.binary && sn.damaged && opened.encoding.charset === 'utf-8' ? 'damaged' : opened.why ?? 'invalid'
      const guessed = guessIndent(opened.text)
      now.current = { doc: null, encoding: opened.encoding, eol: opened.eol }
      const big = data.length > MAX_HIGHLIGHT
      const st = live.current.settings, indent = indentNow(st, { ...live.current.meta, guessed }, null)
      const onKey = {
        save: () => { if (live.current.canEdit) void file.flush(true) },
        find: () => openFind(false), replace: () => openFind(true), goto: () => setGoto(''), next: (dir: 1 | -1) => { if (fRef.current.text) void finder.go(query(fRef.current), dir); else openFind(false) }, print: () => printRef.current(),
        zoom: (dir: 1 | -1 | 0) => setOne({ zoom: dir === 0 ? 100 : zoomStep(live.current.settings.zoom, dir) }),
      }
      if (!engine.current) {
        engine.current = createEngine({ parent: box.current!, text: opened.text, eol: opened.eol, settings: st, indent, readOnly: !!locked, rich: !big, plus: featureOn('textcomplete'), phrases: { 'Control character': t('Steuerzeichen'), 'Fold line': t('Einklappen'), 'Unfold line': t('Ausklappen'), 'folded code': t('eingeklappter Abschnitt'), unfold: t('ausklappen') }, onKey,
          onProblems: (list, ran) => { setFound(list); setUnchecked(!list && !!ran) }, problemText: p => t(p.message, p.args),
          onUpdate: u => { const edit = u.docChanged || u.startState.field(eolField) !== u.state.field(eolField); if (edit) file.changed(); if (edit || u.selectionSet || u.focusChanged) redraw() } })
      } else { engine.current.setSettings(st, indent); engine.current.reset(opened.text, !big, opened.eol); engine.current.setReadOnly(!!locked) }
      // Eine einzige sehr lange Zeile: ohne Hervorhebung und Umbruch, sonst rechnet der Browser an ihr
      const longLine = !big && hasLongLine(engine.current.view.state.doc)
      if (longLine) engine.current.reset(opened.text, false, opened.eol)
      setOwnIndent(null); setHintOff(false)
      setMeta({ bytes: data.length, rich: !big && !longLine, longLine, locked, guessed, twice: twiceEncoded(data, sn, opened.encoding),
        damage: locked === 'damaged' && !sn.binary && sn.damaged ? { line: openAs(data.subarray(0, sn.damaged.at), opened.encoding).text.split('\n').length, n: sn.damaged.bad } : undefined })
      redraw()
    },
  })

  // ---------------- Einstellungen, Sprache ----------------

  /** Eine Einstellung ändern: dort, wo sie für die Sprache dieser Datei herkommt */
  const setOne = (patch: Partial<TextSettings>) => update({ textEdit: patchFor(live.current.all, live.current.langId, patch) })
  /** Dateien aus dem Tresor übernimmt das Programm nicht in die Ablage, dort bleibt der Schalter gesperrt */
  const [takes, setTakes] = useState(false)
  useEffect(() => { if (!path && host) void hostAsk(host)<{ upload?: boolean }>({ type: 'office-info' }, 'office-info').then(m => setTakes(m.upload !== false), () => {}) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void source.stored?.().then(setStored, () => {}) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  /** Kopie der Ablage auf dem Gerät: gespeichert, aber noch nicht hochgeladen, weil der Server nicht erreichbar ist (meldet das Programm) */
  const [waits, setWaits] = useState(false)
  useEffect(() => {
    if (path || !host) return
    const on = (e: { data: unknown }) => { const m = e.data as { type?: string; on?: boolean } | null; if (m?.type === 'text-waits') setWaits(m.on === true) }
    host.addEventListener('message', on)
    host.postMessage({ type: 'text-waits' })
    return () => host.removeEventListener?.('message', on)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Was bis zur Antwort des Programms getippt wurde, wartet noch auf das automatische Speichern
  useEffect(() => { if (stored && file.ready) file.changed() }, [stored, file.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Datei auf dem Gerät: „Automatisches Speichern“ legt wie bei Dokument und Tabelle eine Kopie in der Ablage an, das Programm fragt nach dem Ziel */
  const handOver = () => {
    const x = now.current, enc = toBytes(engine.current!.view.state.doc.toString(), x.encoding, eolNow())
    if (enc.ok) host!.postMessage({ type: 'office-upload', data: b64(enc.data) }); else setUnfit(enc.bad)
  }
  const printRef = useRef(() => {})
  useEffect(() => { engine.current?.setSettings(settings, indentNow(settings, meta, ownIndent)) }, [settings, ownIndent, meta.guessed, file.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!file.ready || binary) return
    let on = true
    const check = hasCheck(langId) ? (doc: CmText, wanted: () => boolean) => (checker.current ??= checkGuard()).check(langId, doc, doc.length, () => doc.toString(), wanted) : null
    loadLang(langId, featureOn('textcomplete') ? settings.closeTags : undefined).catch(() => [] /* ohne Hervorhebung weiter */)
      .then(lang => { if (on) engine.current?.setLang({ lang, check, syntaxFold: syntaxFold(langId), typing: !isProse(langId) }) })
    return () => { on = false }
  }, [langId, file.ready, binary, meta.rich, settings.closeTags]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (file.ready) onOpen?.() }, [file.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { engine.current?.destroy(); engine.current = null }, [])
  // Tasten gelten der geöffneten Datei, nicht der Liste dahinter: Dort löschte Entf die markierte Datei. Beim Schließen geht der Fokus zurück
  useEffect(() => {
    if (inTab && !inTab.active) return
    const before = document.activeElement
    root.current?.focus({ preventScroll: true })
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true }) }
  }, [])
  // Gleich lostippen; auf dem Handy erst beim Antippen, sonst ginge die Tastatur auf
  // Mit den Pfeiltasten in der Leiste der Tabs bleibt der Fokus dort
  useEffect(() => { if (file.ready && !binary && !mobile && (!inTab || inTab.active && !document.activeElement?.closest('[data-file]'))) engine.current?.view.focus() }, [file.ready, binary, inTab?.active]) // eslint-disable-line react-hooks/exhaustive-deps
  // Auch ohne Schreibrecht: Es kann während des Bearbeitens entzogen worden sein
  const stranded = !write && file.ready && file.state !== 'saved'
  const open = !!held.current || (canEdit || stranded) && file.state !== 'saved'
  useEffect(() => { inTab?.onUnsaved(open) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // Aus einem anderen Fenster mitgenommen: Der Stand liegt als Änderung über der Datei und lässt sich zurücknehmen
  useEffect(() => {
    const d = held.current, e = engine.current
    if (!file.ready || binary || !d || !e) return
    if (meta.locked && meta.locked !== 'right') {
      // Ein anderer Stand, der sich nur ansehen lässt: Der Text bleibt daneben und kann als Kopie gespeichert werden
      if (d.etag !== file.etag()) return
      // Derselbe Stand, der sich vorher (etwa in einer anderen Kodierung gelesen) bearbeiten ließ. Kein Rückgängig: Es führte auf den falsch gelesenen Text
      e.reset(d.text, meta.rich, d.eol); setMeta(m => ({ ...m, locked: null, damage: undefined }))
    } else {
      const v = e.view
      if (v.state.doc.toString() !== d.text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: d.text } })
      if (eolNow() !== d.eol) changeEol(v, d.eol)
    }
    now.current = { ...now.current, encoding: d.encoding }
    held.current = null; setLost(x => x === 'held' ? null : x)
    file.basedOn(d.etag); redraw()
  }, [file.ready, binary, meta.locked]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (file.ready && !binary) engine.current?.setReadOnly(!write || !!meta.locked) }, [write, meta.locked, file.ready, binary])
  // Gespeichert: Die Markierung geänderter Zeilen beginnt neu
  useEffect(() => { if (file.ready && file.state === 'saved') engine.current?.saved() }, [file.ready, file.state])
  useEffect(() => { if (!problems.length) setListOpen(false) }, [problems.length])

  const view = engine.current?.view, state = view?.state
  const mixed = !!state && state.field(crCount) > 0
  const run = (c: (v: NonNullable<typeof view>) => boolean) => () => { if (view) { c(view); view.focus() } }

  // ---------------- Suchen und Ersetzen ----------------

  const query = (x: FindState): Find => ({ text: x.text, replace: x.rep, matchCase: x.matchCase, regexp: x.regexp, word: x.word })
  const setF = (patch: Partial<FindState>) => setFindState(old => ({ ...old, ...patch }))
  function openFind(replace: boolean) {
    const v = engine.current?.view
    const sel = v && !v.state.selection.main.empty && v.state.selection.main.to - v.state.selection.main.from <= 200 ? v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) : ''
    setFindState(old => ({ ...old, open: true, replace: replace && live.current.canEdit, ...(sel && !sel.includes('\n') ? { text: sel } : {}) }))
    window.setTimeout(() => { findInput.current?.focus(); findInput.current?.select() }, 0)
  }
  const closeFind = () => { setF({ open: false }); view?.focus() }
  useEffect(() => { finder.update(f.open ? query(f) : null) }, [f.open, f.text, f.matchCase, f.regexp, f.word, state?.doc, state?.selection.main.from, state?.selection.main.to]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { finder.stop(); checker.current?.stop() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const noHits = !f.text || !!hits.bad || !hits.n && !hits.wait

  // ---------------- Kodierung und Zeilenende ----------------

  const lineOf = (text: string, at: number) => { let line = 1, from = 0; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) { line++; from = i + 1 } return { line, col: at - from + 1 } }
  const unfitText = (bad: Unfit, e: Encoding) => {
    const text = engine.current?.view.state.doc.toString() ?? ''
    return t('Das Zeichen „{char}“ in Zeile {line} lässt sich in {encoding} nicht speichern.', { char: bad.char, line: lineOf(text, textPos(text, eolNow(), bad.at)).line, encoding: t(encodingName(e)) })
  }
  /** Eine UTF-8-Datei, die hier als Windows-1252 gelesen ist, würde beim Speichern in Unicode doppelt kodiert: erst fragen */
  const mayEncode = async (e: Encoding) => !meta.twice || !e.charset.startsWith('utf-') || now.current.encoding.charset.startsWith('utf-') /* schon so entschieden */ || await askConfirm(t('Kodierung ändern'), t('Die Datei ist in UTF-8 geschrieben und hier als {encoding} gelesen. Statt der Umlaute stehen deshalb je zwei falsche Zeichen im Text, und beim Speichern in {next} bleiben sie so in der Datei. „Neu lesen als UTF-8“ zeigt sie richtig.', { encoding: t(encodingName(now.current.encoding)), next: t(encodingName(e)) }), t('Trotzdem ändern'))
  /** Beim nächsten Speichern in dieser Kodierung schreiben */
  const saveAs = async (e: Encoding) => {
    if (!state || sameEncoding(e, now.current.encoding) || !await mayEncode(e) || !engine.current) return
    const state2 = engine.current.view.state
    const fits = toBytes(state2.doc.toString(), e, eolNow())
    if (!fits.ok) { app.notify(t('Kodierung nicht geändert'), unfitText(fits.bad, e), 'warning'); return }
    now.current = { ...now.current, encoding: e }; file.changed(); redraw()
  }
  /** Die Bytes der Datei in einer anderen Kodierung lesen */
  const readAs = async (e: Encoding) => {
    if (file.dirty() && !await askConfirm(t('Datei neu lesen'), t('Die Datei wird in der gewählten Kodierung neu gelesen. Änderungen, die noch nicht gespeichert sind, gehen dabei verloren.'), t('Neu lesen'))) return
    await file.load({ encoding: e })
  }
  const setEol = (e: Eol) => { if (view) { changeEol(view, e); view.focus() } }

  // ---------------- Schließen, Drucken ----------------

  /** Als Kopie daneben ablegen. true: Der ganze Text steht darin */
  const keepCopy = async () => {
    const d = held.current
    if (!d) return file.keepCopy()
    const own = toBytes(d.text, d.encoding, d.eol), enc = own.ok ? own : toBytes(d.text, UTF8, d.eol)
    try { if (enc.ok) { app.notify(t('„{name}“ angelegt', { name: await source.copy!(enc.data) }), undefined, 'info'); held.current = null; redraw(); return true } } catch (e) { app.fail(e) }
    return false
  }
  const close = async () => {
    if (held.current) { setLost('held'); return }
    if (!file.dirty()) { onClose(); return }
    if (!write) { setLost('right'); return }
    if (manualRef.current) { setLeave(true); return }
    if (await file.flush()) { onClose(); return }
    if (file.conflict() || file.unfit()) return
    const why = file.lost()
    if (why) { setLost(why); return }
    if (await askConfirm(t('Änderungen nicht gespeichert'), t('Die letzten Änderungen konnten nicht gespeichert werden. Wird die Datei jetzt geschlossen, gehen sie verloren.'), t('Ohne Speichern schließen'))) onClose()
  }
  if (inTab) inTab.handle.current = {
    dirty: () => !!held.current || file.ready && file.dirty(), manual: () => !held.current && manualRef.current, save: async () => !held.current && write && await file.flush(true), close: () => void close(),
    draft: () => held.current ?? (file.ready && file.dirty() ? { text: engine.current!.view.state.doc.toString(), encoding: now.current.encoding, eol: eolNow(), etag: file.etag() } : null),
    held: () => !!held.current,
    settled: async () => {
      const nap = () => new Promise(r => setTimeout(r, 20))
      if (held.current) { while (file.loading()) await nap(); await nap() /* bis der Text im Editor steht */ }
      await file.idle()
    },
    focus: () => engine.current?.view.focus(),
  }
  useHistoryClose(!inTab, () => { if (!file.dirty()) { onClose(); return true } void close(); return false })
  const print = () => {
    if (!state) return
    if (state.doc.length > MAX_PRINT) { app.notify(t('Die Datei ist zum Drucken zu lang.'), undefined, 'warning'); return }
    // Der Inhalt steht als Text im Blatt, nie als HTML
    const css = `@page{margin:15mm}body{margin:0;font:9.5pt/1.4 Consolas,"Cascadia Mono",Menlo,monospace}pre,.t{margin:0;font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:${indentNow(settings, meta, ownIndent).width}}.l{display:flex}.n{flex:0 0 ${String(state.doc.lines).length + 1}ch;text-align:right;padding-right:2ch;color:#666}.t{flex:1;min-width:0}`
    let body = ''
    if (settings.printNumbers) { let n = 0; for (const line of state.doc.iterLines()) body += `<div class="l"><span class="n">${++n}</span><span class="t">${esc(line) || ' '}</span></div>` }
    else body = `<pre>${esc(state.doc.toString())}</pre>`
    void printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`)
  }
  printRef.current = print

  // ---------------- Formatieren, Zeilen ----------------

  /** Formatierten Text übernehmen; geht es nicht, die Stelle zeigen und sagen, warum */
  const apply = (r: Formatted, keepEnds = false) => {
    if (!view || view.state.readOnly) return
    if (r.ok) {
      const next = reformat(view.state, r.text, keepEnds)
      if (next) view.dispatch(next.spec); else app.notify(t('Die Datei ist schon so formatiert.'), undefined, 'info')
      if (next?.eol) app.notify(t('Zeilenenden vereinheitlicht'), t('Die Zeilenenden waren gemischt; jetzt gilt überall {eol}.', { eol: t(eolName(next.eol)) }), 'info')
    }
    else { app.notify(t('Nicht formatiert'), t(r.problem.message, r.problem.args), 'warning'); const at = view.state.doc.lineAt(Math.min(r.problem.from, view.state.doc.length)); goTo(view, at.number, r.problem.from - at.from + 1) }
    view.focus()
  }
  const isJson = langId === 'json' || langId === 'jsonc'
  /** Einrücken (unit: Zeichen je Stufe) oder verdichten (null). Große Dateien rechnet der eigene Thread, die Seite bleibt so lange bedienbar;
   * wird unterdessen getippt, gilt das Ergebnis nicht mehr und wird verworfen */
  const format = async (unit: string | null) => {
    if (!view || formatting) return
    const doc = view.state.doc, keepEnds = unit === null && langId === 'jsonl'
    if (doc.length <= MAX_HIGHLIGHT) { apply(formatText(langId, doc.toString(), unit), keepEnds); return }
    setFormatting(true)
    const r = await (checker.current ??= checkGuard()).format(langId, doc, doc.length, () => doc.toString(), unit)
    // Ohne den Text im Thread zu behalten: Bei dieser Größe gibt es keine laufende Prüfung
    checker.current?.stop()
    if (engine.current?.view !== view) return
    setFormatting(false)
    if (view.state.doc !== doc) app.notify(t('Nicht formatiert'), t('Der Text ist unterdessen geändert worden.'), 'warning')
    else if (r) apply(r, keepEnds)
    else app.notify(t('Nicht formatiert'), t('Das dauert bei dieser Datei zu lange.'), 'warning')
  }
  const lines = (f: (text: string) => string) => () => { if (view) { if (!transformLines(view, f)) app.notify(t('Es gab nichts zu ändern.'), undefined, 'info'); view.focus() } }
  const letters = (f: (text: string) => string) => () => { if (view) { transformSelection(view, f); view.focus() } }
  const showProblem = (p: Problem) => { if (!view) return; const at = view.state.doc.lineAt(Math.min(p.from, view.state.doc.length)); goTo(view, at.number, p.from - at.from + 1) }

  // ---------------- Zeichnen ----------------

  const header = (inner?: React.ReactNode) => (
    <div className={s.top}>
      {!inTab?.several && <Button appearance="subtle" className={s.slim} icon={<ArrowLeft24Regular />} onClick={() => void (file.ready || held.current ? close() : onClose())} aria-label={t('Zurück')}>{mobile ? undefined : <span className={s.wide}>{t('Zurück')}</span>}</Button>}
      {inner ?? <Text className={s.name}>{title}</Text>}
    </div>)
  const saved = (busy: boolean) => { const label = busy ? t('Wird gespeichert …') : t('Gespeichert'), I = busy ? CloudArrowUp20Regular : CloudCheckmark20Regular; return <><span className={s.wide}>{label}</span><span className={s.few} role="img" aria-label={label} title={label}><I /></span></> }
  const status = canEdit && (file.state === 'error' || file.state === 'dirty'
    ? <span className={mergeClasses(s.status, file.state === 'error' && s.bad)}>{mobile && file.state !== 'error' ? null : t(unsavedText(file.state, manual))}
      <Tooltip content={t('Jetzt speichern')} relationship="label"><Button size="small" appearance="subtle" icon={<Save20Regular />} onMouseDown={e => e.preventDefault()} onClick={() => void file.flush(true)} /></Tooltip></span>
    : <span className={s.status}>{file.state === 'conflict' ? t('Nicht gespeichert') : saved(file.state === 'saving')}</span>)
  const small = (label: string, icon: JSX.Element, onClick: () => void, o: { off?: boolean } = {}) =>
    <Tooltip content={label} relationship="label"><Button appearance="subtle" icon={icon} disabled={o.off} onMouseDown={e => e.preventDefault()} onClick={onClick} /></Tooltip>
  const past = canEdit && state && <>
    {small(t('Rückgängig'), <ArrowUndo20Regular />, run(undo), { off: !undoDepth(state) })}
    {small(t('doc|Wiederholen'), <ArrowRedo20Regular />, run(redo), { off: !redoDepth(state) })}
  </>
  const num = (n: number) => n.toLocaleString(locale)
  const sizeText = (chars: number, lines: number) => chars === 1
    ? lines === 1 ? t('1 Zeichen, 1 Zeile') : t('1 Zeichen, {lines} Zeilen', { lines: num(lines) })
    : lines === 1 ? t('{chars} Zeichen, 1 Zeile', { chars: num(chars) }) : t('{chars} Zeichen, {lines} Zeilen', { chars: num(chars), lines: num(lines) })
  const foundText = (errors: number, n: number) => !n ? errors === 1 ? t('1 Fehler') : t('{n} Fehler', { n: num(errors) })
    : !errors ? n === 1 ? t('1 Hinweis') : t('{n} Hinweise', { n: num(n) })
    : errors === 1 ? n === 1 ? t('1 Fehler, 1 Hinweis') : t('1 Fehler, {n} Hinweise', { n: num(n) })
    : n === 1 ? t('{errors} Fehler, 1 Hinweis', { errors: num(errors) }) : t('{errors} Fehler, {n} Hinweise', { errors: num(errors), n: num(n) })
  const lockedText: Record<Exclude<Locked, null | 'right'>, string> = {
    big: t('Die Datei ist größer als {size} und wird deshalb nur zum Lesen geöffnet.', { size: fmtSize(MAX_EDIT) }),
    odd: t('Die Datei ist als UTF-16 gekennzeichnet, hat aber eine ungerade Zahl von Bytes. Beim Speichern ginge etwas verloren, deshalb ist sie nur zum Lesen geöffnet.'),
    invalid: t('Die Datei enthält Bytes, die in {encoding} nicht gültig sind. Beim Speichern ginge etwas verloren, deshalb ist sie nur zum Lesen geöffnet. Eine andere Kodierung lässt sich unten in der Statuszeile wählen.', { encoding: t(encodingName(now.current.encoding)) }),
    damaged: t('Die Datei ist in UTF-8 geschrieben, aber beschädigt (Stellen: {n}, die erste in Zeile {line}; dort steht �). Beim Speichern gingen diese Bytes verloren, deshalb ist sie nur zum Lesen geöffnet. Zum Bearbeiten lässt sie sich unten in der Statuszeile neu als Windows-1252 lesen; dann stehen statt der Umlaute zwei Zeichen da, und beim Speichern bleibt jedes Byte erhalten.', { n: num(meta.damage?.n ?? 1), line: num(meta.damage?.line ?? 1) }),
    binary: t('Das ist keine Textdatei. Sie ist nur zum Lesen geöffnet, damit nichts beschädigt wird.'),
  }
  const lang = langById(langId), indent = indentNow(settings, meta, ownIndent)
  const sel = state?.selection, head = state && sel ? state.doc.lineAt(sel.main.head) : null
  const selected = sel ? sel.ranges.reduce((n, r) => n + r.to - r.from, 0) : 0
  const eols = mixed && state ? eolCounts(state.doc) : null
  const showEditor = file.ready && !binary && !file.error
  const heldText = held.current && t('Deine Änderungen an „{name}“ sind noch nicht gespeichert. Sie können als Kopie gespeichert werden.', { name: title })
  const heldCopy = <Button size="small" onClick={() => void keepCopy()}>{t('Als Kopie speichern')}</Button>
  const heldBox = held.current && <>
    <MessageBar intent="warning"><MessageBarBody>{heldText}</MessageBarBody><MessageBarActions>{heldCopy}</MessageBarActions></MessageBar>
    <Textarea readOnly aria-label={title} value={held.current.text} style={{ width: '100%', maxWidth: 900, flex: '0 1 320px', minHeight: 0 }} textarea={{ style: { maxHeight: 'none', height: '100%' } }} />
  </>
  const tabs: [string, string][] = [['start', t('ribbon|Start')], ...(canEdit ? [['format', t('text|Format')] as [string, string]] : []), ['view', t('Ansicht')]]
  const shownTab: RibbonTab = tab === 'format' && !canEdit ? 'start' : tab
  const checked = hasCheck(langId) && settings.check && meta.rich
  const errors = problems.filter(p => p.severity === 'error').length, selEmpty = !sel || sel.ranges.every(r => r.empty)
  const scopeHint = selEmpty ? t('Wirkt auf den ganzen Text; mit einer Auswahl nur auf deren Zeilen.') : t('Wirkt auf die markierten Zeilen.')

  const page = (
    <div ref={root} tabIndex={-1} className={mergeClasses(s.root, inTab && s.inTab, inTab && !inTab.active && s.hidden)} role="dialog" aria-label={title} data-textedit="" onKeyDown={e => {
      // Speichern, Drucken und Suchen gelten auch, wenn die Schreibmarke gerade nicht im Text steht (Menüband, Suchfeld); im Text bedient sie der Editor
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !showEditor) return
      const k = e.key.toLowerCase()
      // Nicht aus einem Dialog darüber
      if ((k === 'f' || k === 'h' || k === 'g') && e.currentTarget.contains(e.target as Node)) { e.preventDefault(); if (k === 'g') setGoto(''); else openFind(k === 'h'); return }
      if (k === 'p') { e.preventDefault(); print() } else if (k === 's') { e.preventDefault(); if (canEdit) void file.flush(true) }
    }}>
      {header(<>
        {!mobile && past}
        {!mobile && <span style={{ flexShrink: 0, marginLeft: 8, display: 'flex', color: tokens.colorNeutralForeground2 }}>{isCode(title) ? <Code24Regular /> : <DocumentText24Regular />}</span>}
        <Text className={s.name}>{title}</Text>
        {!mobile && showEditor && <div className={s.tabs}><RibbonTabs tabs={tabs} value={shownTab} onChange={x => setTab(x as RibbonTab)} /></div>}
        <span style={{ flex: 1 }} />
        {showEditor && status}
        {showEditor && canEdit && <AutoSave ablage={selfSaving} on={auto} onChange={x => { setAuto(x); rememberAuto(x); manualRef.current = !(x && selfSaving); if (x) void file.flush() }} onEnable={takes ? handOver : undefined} />}
        {mobile && past}
        {showEditor && !canEdit && <Text size={200}>{t('Nur ansehen')}</Text>}
      </>)}
      {showEditor && mobile && <div className={s.tabsRow}><RibbonTabs tabs={tabs} value={shownTab} onChange={x => setTab(x as RibbonTab)} /></div>}
      {showEditor && <Ribbon wrapClassName={s.ribbon}>
        {shownTab === 'start' && <>
          <RibbonButton icon={<Search24Regular />} label={t('Suchen')} onClick={() => openFind(false)} />
          {canEdit && <RibbonButton icon={<ArrowSwap24Regular />} label={t('Ersetzen')} onClick={() => openFind(true)} />}
          <RibbonButton icon={<NumberRow24Regular />} label={t('Gehe zu Zeile')} onClick={() => setGoto('')} />
          {canEdit && <>
            <RibbonDivider />
            {small(t('Zeile nach oben'), <ArrowUp20Regular />, run(moveLineUp))}
            {small(t('Zeile nach unten'), <ArrowDown20Regular />, run(moveLineDown))}
            {small(t('Zeile duplizieren'), <CopyAdd20Regular />, run(copyLineDown))}
            {small(t('text|Zeile löschen'), <Delete20Regular />, run(deleteLine))}
            <RibbonDivider />
            {small(t('Einzug vergrößern'), <TextIndentIncrease20Regular />, run(indentMore))}
            {small(t('Einzug verkleinern'), <TextIndentDecrease20Regular />, run(indentLess))}
            {small(t('Kommentar umschalten'), <Comment20Regular />, run(toggleComment), { off: !hasHighlight(langId) || !meta.rich })}
          </>}
          <RibbonDivider />
          <RibbonButton icon={<Print24Regular />} label={t('Drucken')} onClick={print} />
        </>}
        {shownTab === 'format' && <>
          {(isJson || langId === 'xml') && <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<TextIndentIncrease24Regular />} label={t('text|Einrücken')} /></MenuTrigger>
            <MenuPopover><MenuList>
              {langId === 'xml' && <MenuGroupHeader>{t('Ändert nur Leerraum zwischen Marken; Text bleibt, wie er ist.')}</MenuGroupHeader>}
              <MenuItem onClick={() => void format('  ')}>{t('Mit 2 Leerzeichen')}</MenuItem>
              <MenuItem onClick={() => void format('    ')}>{t('Mit 4 Leerzeichen')}</MenuItem>
              <MenuItem onClick={() => void format('\t')}>{t('Mit Tabs')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>}
          {(isJson || langId === 'jsonl') && <RibbonButton icon={<ArrowMinimize24Regular />} label={t('Verdichten')} onClick={() => void format(null)} />}
          {(isJson || langId === 'xml' || langId === 'jsonl') && <RibbonDivider />}
          <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<ArrowSort24Regular />} label={t('text|Zeilen')} /></MenuTrigger>
            <MenuPopover><MenuList>
              <MenuGroupHeader>{scopeHint}</MenuGroupHeader>
              <MenuItem icon={<ArrowSortDown20Regular />} onClick={lines(x => sortLines(x, { locale }))}>{t('Aufsteigend sortieren')}</MenuItem>
              <MenuItem icon={<ArrowSortUp20Regular />} onClick={lines(x => sortLines(x, { locale, descending: true }))}>{t('Absteigend sortieren')}</MenuItem>
              <MenuDivider />
              <MenuItem icon={tick(false)} onClick={lines(uniqueLines)}>{t('Doppelte Zeilen entfernen')}</MenuItem>
              <MenuItem icon={tick(false)} onClick={lines(dropEmptyLines)}>{t('Leere Zeilen entfernen')}</MenuItem>
              <MenuItem icon={tick(false)} onClick={lines(trimTrailing)}>{t('Leerzeichen am Zeilenende entfernen')}</MenuItem>
              <MenuDivider />
              <MenuItem icon={tick(false)} onClick={lines(x => tabsToSpaces(x, indent.width))}>{t('Tabs in Leerzeichen umwandeln')}</MenuItem>
              <MenuItem icon={tick(false)} onClick={lines(x => spacesToTabs(x, indent.width))}>{t('Leerzeichen am Zeilenanfang in Tabs umwandeln')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>
          <Menu>
            <MenuTrigger disableButtonEnhancement><RibbonButton icon={<TextCaseUppercase24Regular />} label={t('text|Schreibweise')} disabled={selEmpty} title={selEmpty ? t('Erst Text markieren') : undefined} /></MenuTrigger>
            <MenuPopover><MenuList>
              <MenuItem onClick={letters(x => x.toLocaleUpperCase(locale))}>{t('GROSSBUCHSTABEN')}</MenuItem>
              <MenuItem onClick={letters(x => x.toLocaleLowerCase(locale))}>{t('kleinbuchstaben')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>
          <RibbonDivider />
          <RibbonButton icon={<TextGrammarCheckmark24Regular />} label={t('Format prüfen')} pressed={checked} disabled={!hasCheck(langId) || !meta.rich} title={hasCheck(langId) ? undefined : t('Geprüft werden JSON, XML, YAML und CSV.')} onClick={() => setOne({ check: !settings.check })} />
        </>}
        {shownTab === 'view' && <>
          <Tooltip content={t('Zeilennummern')} relationship="label"><ToggleButton appearance="subtle" icon={<TextNumberListLtr20Regular />} checked={settings.lineNumbers} onClick={() => setOne({ lineNumbers: !settings.lineNumbers })} /></Tooltip>
          <Tooltip content={meta.rich ? t('text|Zeilenumbruch') : t('Zeilenumbruch (bei dieser Datei abgeschaltet)')} relationship="label"><ToggleButton appearance="subtle" icon={<TextWrap20Regular />} checked={settings.wrap && meta.rich} disabled={!meta.rich} onClick={() => setOne({ wrap: !settings.wrap })} /></Tooltip>
          <Tooltip content={t('Leerzeichen und Tabs anzeigen')} relationship="label"><ToggleButton appearance="subtle" icon={<TextParagraph20Regular />} checked={settings.whitespace} onClick={() => setOne({ whitespace: !settings.whitespace })} /></Tooltip>
          <Tooltip content={t('Aktuelle Zeile hervorheben')} relationship="label"><ToggleButton appearance="subtle" icon={<Highlight20Regular />} checked={settings.activeLine} onClick={() => setOne({ activeLine: !settings.activeLine })} /></Tooltip>
          <Tooltip content={featureOn('textcomplete') ? t('Zusammengehörige Klammern hervorheben') : t('Klammerpaare hervorheben und ergänzen')} relationship="label"><ToggleButton appearance="subtle" icon={<Braces20Regular />} checked={settings.brackets} onClick={() => setOne({ brackets: !settings.brackets })} /></Tooltip>
          <Tooltip content={t('Einrückungslinien')} relationship="label"><ToggleButton appearance="subtle" icon={<TextColumnOneNarrow20Regular />} checked={settings.guides && meta.rich} disabled={!meta.rich} onClick={() => setOne({ guides: !settings.guides })} /></Tooltip>
          <Tooltip content={t('Geänderte Zeilen am Rand markieren')} relationship="label"><ToggleButton appearance="subtle" icon={<TextEditStyle20Regular />} checked={settings.changes && meta.rich} disabled={!meta.rich} onClick={() => setOne({ changes: !settings.changes })} /></Tooltip>
          <RibbonDivider />
          <Tooltip content={t('Blöcke zum Ein- und Ausklappen')} relationship="label"><ToggleButton appearance="subtle" icon={<TextBulletListTree20Regular />} checked={settings.fold && meta.rich} disabled={!meta.rich} onClick={() => setOne({ fold: !settings.fold })} /></Tooltip>
          {small(t('Alle Blöcke einklappen'), <ChevronDoubleUp20Regular />, run(foldAll), { off: !settings.fold || !meta.rich })}
          {small(t('Alle Blöcke ausklappen'), <ChevronDoubleDown20Regular />, run(unfoldAll), { off: !settings.fold || !meta.rich })}
          <RibbonDivider />
          <RibbonButton icon={<Settings24Regular />} label={t('Einstellungen')} onClick={() => setSetup(true)} />
        </>}
      </Ribbon>}
      {showEditor && (stranded || !!heldText || meta.locked && meta.locked !== 'right' || !meta.rich && !hintOff) && <div className={s.bars}>
        {heldText && <MessageBar intent="warning"><MessageBarBody>{heldText}</MessageBarBody><MessageBarActions>{heldCopy}</MessageBarActions></MessageBar>}
        {stranded && <MessageBar intent="warning"><MessageBarBody>{t('Du darfst diese Datei nicht mehr ändern. Deine letzten Änderungen sind noch nicht gespeichert.')}</MessageBarBody>
          <MessageBarActions><Button size="small" onClick={() => setLost('right')}>{t('Als Kopie speichern')}</Button></MessageBarActions></MessageBar>}
        {meta.locked && meta.locked !== 'right' && <MessageBar intent="warning"><MessageBarBody>{lockedText[meta.locked]}</MessageBarBody></MessageBar>}
        {!meta.rich && !hintOff && <MessageBar intent="info"><MessageBarBody>{meta.longLine ? t('Die Datei hat sehr lange Zeilen. Hervorhebung und Zeilenumbruch sind deshalb abgeschaltet.') : t('Die Datei ist größer als {size}. Hervorhebung und Zeilenumbruch sind deshalb abgeschaltet.', { size: fmtSize(MAX_HIGHLIGHT) })}</MessageBarBody>
          <MessageBarActions containerAction={<Button appearance="transparent" size="small" icon={<Dismiss20Regular />} aria-label={t('Schließen')} onClick={() => setHintOff(true)} />} /></MessageBar>}
      </div>}
      <div className={s.stage} onKeyDown={e => { if (e.key === 'Escape' && f.open) { e.stopPropagation(); closeFind() } }}>
        <div ref={box} className={mergeClasses(s.editor, !showEditor && s.hidden)} />
        {file.error ? <div className={s.center}><MessageBar intent="error"><MessageBarBody>{file.error}</MessageBarBody></MessageBar><Button onClick={() => void file.load()}>{t('Erneut versuchen')}</Button>{heldBox}</div>
          : !file.ready ? <div className={s.center}><Spinner label={t('Datei wird geladen …')} /></div>
          : binary ? <div className={s.center}>
            <Text weight="semibold">{t('Das ist keine Textdatei')}</Text>
            <Text style={{ maxWidth: 520 }}>{t('„{name}“ enthält Daten, die kein Text sind (etwa ein Programm, ein Bild oder ein Archiv). Der Texteditor öffnet sie nicht zum Bearbeiten, damit nichts beschädigt wird.', { name: title })}</Text>
            <div style={{ display: 'flex', gap: 8 }}><Button onClick={() => void file.load({ binary: true })}>{t('Trotzdem ansehen')}</Button><Button appearance="primary" onClick={() => { if (held.current) void close(); else onClose() }}>{t('Schließen')}</Button></div>
            {heldBox}
          </div> : null}
        {showEditor && f.open && <div className={s.find} role="search">
          <div className={s.findRow}>
            <Input ref={findInput} size="small" value={f.text} placeholder={t('Suchen')} aria-label={t('Suchen')} aria-invalid={!!hits.bad} className={s.findInput} onChange={(_, d) => setF({ text: d.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void finder.go(query(f), e.shiftKey ? -1 : 1) } }} />
            <Tooltip content={t('Groß- und Kleinschreibung beachten')} relationship="label"><ToggleButton size="small" appearance="subtle" icon={<TextCaseTitle20Regular />} checked={f.matchCase} onClick={() => setF({ matchCase: !f.matchCase })} /></Tooltip>
            <Tooltip content={t('Nur ganze Wörter')} relationship="label"><ToggleButton size="small" appearance="subtle" icon={<TextWholeWord20Regular />} checked={f.word} onClick={() => setF({ word: !f.word })} /></Tooltip>
            <Tooltip content={t('Regulärer Ausdruck')} relationship="label"><ToggleButton size="small" appearance="subtle" icon={<TextAsterisk20Regular />} checked={f.regexp} onClick={() => setF({ regexp: !f.regexp })} /></Tooltip>
            <span className={mergeClasses(s.count, (hits.bad || hits.slow || hits.off) && s.bad)} role="status" title={hits.slow ? t('Der Ausdruck rechnet an diesem Text zu lange und wird deshalb nicht ausgeführt. Meist hilft es, verschachtelte Wiederholungen wie (a+)+ zu vermeiden.') : undefined}>{hits.wait ? '…' : hits.bad ? t('Ungültiger Ausdruck') : hits.slow ? t('Ausdruck zu aufwendig') : hits.off ? t('Suche hier nicht möglich') : !f.text ? '' : hits.n === 0 ? t('Keine Treffer') : hits.at ? t('{i} von {n}', { i: num(hits.at), n: num(hits.n) + (hits.more ? '+' : '') }) : t('{n} Treffer', { n: num(hits.n) + (hits.more ? '+' : '') })}</span>
            <Tooltip content={t('Vorheriger Treffer')} relationship="label"><Button size="small" appearance="subtle" icon={<ChevronUp20Regular />} disabled={noHits} onClick={() => void finder.go(query(f), -1)} /></Tooltip>
            <Tooltip content={t('Nächster Treffer')} relationship="label"><Button size="small" appearance="subtle" icon={<ChevronDown20Regular />} disabled={noHits} onClick={() => void finder.go(query(f), 1)} /></Tooltip>
            <Tooltip content={t('Schließen')} relationship="label"><Button size="small" appearance="subtle" icon={<Dismiss20Regular />} onClick={closeFind} /></Tooltip>
          </div>
          {f.replace && canEdit && <div className={s.findRow}>
            <Input size="small" value={f.rep} placeholder={t('Ersetzen durch')} aria-label={t('Ersetzen durch')} className={s.findInput} onChange={(_, d) => setF({ rep: d.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void finder.replaceOne(query(f)) } }} />
            <Button size="small" disabled={noHits} onClick={() => void finder.replaceOne(query(f))}>{t('Ersetzen')}</Button>
            <Button size="small" disabled={noHits} onClick={() => void finder.replaceAll(query(f))}>{t('Alle ersetzen')}</Button>
          </div>}
        </div>}
        {showEditor && checked && listOpen && problems.length > 0 && <div className={s.problems} role="region" aria-label={t('Meldungen der Formatprüfung')}>
          <div className={s.problemsHead}><span style={{ flex: 1 }}>{t('Formatprüfung')}</span>
            <Tooltip content={t('Schließen')} relationship="label"><Button size="small" appearance="subtle" icon={<Dismiss20Regular />} onClick={() => setListOpen(false)} /></Tooltip></div>
          <ul className={s.problemsList}>
            {problems.map((p, i) => { const at = state ? state.doc.lineAt(Math.min(p.from, state.doc.length)) : null; return <li key={i}><button type="button" className={s.problem} onClick={() => showProblem(p)}>
              {p.severity === 'error' ? <ErrorCircle16Regular className={s.err} /> : <Warning16Regular className={s.warn} />}
              <span className={s.where}>{at ? t('Zeile {line}', { line: num(at.number) }) : ''}</span>
              <span>{t(p.message, p.args)}</span>
            </button></li> })}
          </ul>
        </div>}
      </div>
      <div className={s.foot}>
        {showEditor && state && head && <>
          <span className={s.cell}>{t('Zeile {line}, Spalte {col}', { line: num(head.number), col: num(sel!.main.head - head.from + 1) })}</span>
          {(selected > 0 || sel!.ranges.length > 1) && <span className={s.cell}>{sel!.ranges.length > 1 ? selected === 1 ? t('{n} Schreibmarken, 1 Zeichen markiert', { n: sel!.ranges.length }) : t('{n} Schreibmarken, {chars} Zeichen markiert', { n: sel!.ranges.length, chars: num(selected) }) : selected === 1 ? t('1 Zeichen markiert') : t('{chars} Zeichen markiert', { chars: num(selected) })}</span>}
          <span className={s.cell}>{sizeText(state.doc.length, state.doc.lines)}</span>
          {formatting && <span className={s.cell} role="status">{t('Wird formatiert …')}</span>}
          {waits && <span className={s.cell} role="status" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t('Auf diesem Gerät gespeichert. Wird hochgeladen, sobald der Server erreichbar ist.')}>{t('Auf diesem Gerät gespeichert. Wird hochgeladen, sobald der Server erreichbar ist.')}</span>}
          {checked && (!found ? unchecked && <span className={s.cell}>{t('Format nicht geprüft')}</span> : problems.length
            ? <Button appearance="subtle" size="small" className={s.pick} icon={errors ? <ErrorCircle16Regular className={s.err} /> : <Warning16Regular className={s.warn} />} aria-expanded={listOpen} onClick={() => setListOpen(x => !x)}>{foundText(errors, problems.length - errors)}</Button>
            : <span className={s.cell} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckmarkCircle16Regular className={s.good} />{t('Format in Ordnung')}</span>)}
          <span style={{ flex: 1 }} />
          <Menu checkedValues={{ lang: [langId] }} onCheckedValueChange={(_, d) => setLangId(d.checkedItems[0] as LangId)}>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" size="small" className={s.pick} aria-label={t('Sprache')} title={t('Sprache')}>{langName(lang)}</Button></MenuTrigger>
            <MenuPopover><MenuList style={{ maxHeight: 'min(420px, 60vh)', overflowY: 'auto' }}>
              {GROUPS.map(([g, label]) => <MenuGroup key={g}><MenuGroupHeader>{t(label)}</MenuGroupHeader>
                {LANGS.filter(l => l.group === g).map(l => <MenuItemRadio key={l.id} name="lang" value={l.id}>{langName(l)}</MenuItemRadio>)}
              </MenuGroup>)}
            </MenuList></MenuPopover>
          </Menu>
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" size="small" className={s.pick} aria-label={t('Kodierung')} title={t('Kodierung')}>{t(encodingName(now.current.encoding))}</Button></MenuTrigger>
            <MenuPopover><MenuList>
              {canEdit && <MenuGroup><MenuGroupHeader>{t('Speichern als')}</MenuGroupHeader>
                {ENCODINGS.map(e => <MenuItem key={'s' + e.charset + e.bom} icon={tick(sameEncoding(e, now.current.encoding))} onClick={() => void saveAs(e)}>{t(encodingName(e))}</MenuItem>)}
              </MenuGroup>}
              {canEdit && <MenuDivider />}
              <MenuGroup><MenuGroupHeader>{t('Neu lesen als')}</MenuGroupHeader>
                {ENCODINGS.map(e => <MenuItem key={'r' + e.charset + e.bom} onClick={() => void readAs(e)}>{t(encodingName(e))}</MenuItem>)}
              </MenuGroup>
            </MenuList></MenuPopover>
          </Menu>
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" size="small" className={s.pick} disabled={!canEdit} aria-label={t('Zeilenende')} title={t('Zeilenende')}>{mixed ? t('Zeilenenden gemischt') : t(eolName(eolNow()))}</Button></MenuTrigger>
            <MenuPopover><MenuList>
              {eols && <MenuGroupHeader>{t('Gemischt: {crlf} × CRLF, {lf} × LF, {cr} × CR. Vereinheitlichen zu:', { crlf: num(eols.crlf), lf: num(eols.lf), cr: num(eols.cr) })}</MenuGroupHeader>}
              {(['crlf', 'lf', 'cr'] as const).map(e => <MenuItem key={e} icon={tick(!mixed && eolNow() === e)} onClick={() => setEol(e)}>{t(eolName(e))}</MenuItem>)}
            </MenuList></MenuPopover>
          </Menu>
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" size="small" className={s.pick} aria-label={t('Einrückung')} title={t('Einrückung')}>{indent.tabs ? t('Tabs: {n}', { n: indent.width }) : t('Leerzeichen: {n}', { n: indent.width })}</Button></MenuTrigger>
            <MenuPopover><MenuList>
              <MenuItem icon={tick(indent.tabs)} onClick={() => { setOwnIndent({ ...indent, tabs: true }); setOne({ tabs: true }) }}>{t('Mit Tabs einrücken')}</MenuItem>
              <MenuItem icon={tick(!indent.tabs)} onClick={() => { setOwnIndent({ ...indent, tabs: false }); setOne({ tabs: false }) }}>{t('Mit Leerzeichen einrücken')}</MenuItem>
              <MenuDivider />
              {WIDTHS.map(w => <MenuItem key={w} icon={tick(indent.width === w)} onClick={() => { setOwnIndent({ ...indent, width: w }); setOne({ width: w }) }}>{t('Breite {n}', { n: w })}</MenuItem>)}
              <MenuDivider />
              <MenuItem icon={tick(settings.detectIndent)} onClick={() => { setOwnIndent(null); setOne({ detectIndent: !settings.detectIndent }) }}>{t('Aus der Datei erraten')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>
          <Tooltip content={t('Verkleinern')} relationship="label"><Button appearance="subtle" size="small" icon={<ZoomOut20Regular />} disabled={settings.zoom <= ZOOM_MIN} onClick={() => setOne({ zoom: zoomStep(settings.zoom, -1) })} /></Tooltip>
          <Tooltip content={t('Auf 100 % zurücksetzen')} relationship="label"><Button appearance="subtle" size="small" className={s.pick} onClick={() => setOne({ zoom: 100 })}>{settings.zoom} %</Button></Tooltip>
          <Tooltip content={t('Vergrößern')} relationship="label"><Button appearance="subtle" size="small" icon={<ZoomIn20Regular />} disabled={settings.zoom >= ZOOM_MAX} onClick={() => setOne({ zoom: zoomStep(settings.zoom, 1) })} /></Tooltip>
        </>}
      </div>

      <Dialog open={goto !== null} onOpenChange={(_, d) => { if (!d.open) setGoto(null) }}>
        <DialogSurface style={{ maxWidth: 360 }}><form onSubmit={e => { e.preventDefault(); const m = /^\s*(\d+)\s*(?:[:,]\s*(\d+))?\s*$/.exec(goto ?? ''); if (m && view) { setGoto(null); window.setTimeout(() => goTo(view, Number(m[1]), m[2] ? Number(m[2]) : 1), 0) } }}><DialogBody>
          <DialogTitle>{t('Gehe zu Zeile')}</DialogTitle>
          <DialogContent><Field label={t('Zeile (1 bis {n}), auf Wunsch mit Spalte: 12:5', { n: num(state?.doc.lines ?? 1) })}><Input autoFocus inputMode="numeric" value={goto ?? ''} onChange={(_, d) => setGoto(d.value)} /></Field></DialogContent>
          <DialogActions><Button onClick={() => setGoto(null)}>{t('Abbrechen')}</Button><Button appearance="primary" type="submit" disabled={!/^\s*\d+\s*([:,]\s*\d+)?\s*$/.test(goto ?? '')}>{t('Gehe zu')}</Button></DialogActions>
        </DialogBody></form></DialogSurface>
      </Dialog>
      {setup && <TextSettingsDialog settings={all} lang={langId} onClose={() => setSetup(false)} onOk={x => { setSetup(false); update({ textEdit: x }) }} />}
      <CloseDialog open={leave} onCancel={() => setLeave(false)} onDiscard={() => { setLeave(false); onClose() }} onSave={() => { setLeave(false); void file.flush(true).then(ok => { if (ok) onClose() }) }} />
      <Dialog open={!!lost} modalType="alert">
        <DialogSurface style={{ maxWidth: 560 }}><DialogBody>
          <DialogTitle>{t('Änderungen nicht gespeichert')}</DialogTitle>
          <DialogContent>{lost === 'held' ? heldText : lost === 'gone' ? t('Die Datei „{name}“ gibt es nicht mehr. Dein Text steht noch hier und kann als Kopie gespeichert werden.', { name: title }) : t('Du darfst „{name}“ nicht mehr ändern. Dein Text steht noch hier und kann als Kopie gespeichert werden.', { name: title })}</DialogContent>
          <DialogActions fluid>
            <Button onClick={() => setLost(null)}>{t('Abbrechen')}</Button>
            <Button onClick={() => { setLost(null); onClose() }}>{t('Ohne Speichern schließen')}</Button>
            {source.ablage && <Button onClick={() => { const data = file.bytes(); if (data) saveBlob(new Blob([data as BlobPart], { type: 'application/octet-stream' }), title) }}>{t('Herunterladen')}</Button>}
            <Button appearance="primary" onClick={() => void keepCopy().then(ok => { if (ok) { setLost(null); onClose() } })}>{t('Als Kopie speichern')}</Button>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>
      <Dialog open={!!unfit} modalType="alert">
        <DialogSurface style={{ maxWidth: 520 }}><DialogBody>
          <DialogTitle>{t('Änderungen nicht gespeichert')}</DialogTitle>
          <DialogContent>{unfit && unfitText(unfit, now.current.encoding)} {t('Die Datei ist deshalb unverändert. In UTF-8 lässt sich jedes Zeichen speichern.')}</DialogContent>
          <DialogActions fluid>
            <Button onClick={() => setUnfit(null)}>{t('Abbrechen')}</Button>
            <Button onClick={() => { const bad = unfit!; setUnfit(null); if (view) { const text = view.state.doc.toString(), p = lineOf(text, textPos(text, eolNow(), bad.at)); window.setTimeout(() => goTo(view, p.line, p.col), 0) } }}>{t('Zum Zeichen')}</Button>
            <Button appearance="primary" onClick={async () => { setUnfit(null); if (!await mayEncode(UTF8)) return; now.current = { ...now.current, encoding: UTF8 }; redraw(); void file.flush(true) }}>{t('Als UTF-8 speichern')}</Button>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>
      <Dialog open={file.state === 'conflict'} modalType="alert">
        <DialogSurface style={{ maxWidth: 520 }}><DialogBody>
          <DialogTitle>{t('Die Datei wurde inzwischen geändert')}</DialogTitle>
          <DialogContent>{t('„{name}“ wurde an anderer Stelle gespeichert, während du sie hier bearbeitet hast. Deine Änderungen können als Kopie gespeichert werden. Beim Überschreiben wird der andere Stand ersetzt, beim Laden werden deine Änderungen verworfen.', { name: title })}</DialogContent>
          <DialogActions fluid>
            <Button onClick={() => void file.loadOther()}>{t('Anderen Stand laden')}</Button>
            <Button onClick={() => void file.overwrite()}>{t('Überschreiben')}</Button>
            <Button appearance="primary" onClick={() => void file.saveCopy()}>{t('Als Kopie speichern')}</Button>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>
    </div>
  )
  // Immer derselbe Aufbau: Käme der Rahmen erst beim Umstellen dazu, baute React den Editor neu auf und sein Inhalt wäre fort
  const dark = darkFor(look, appDark)
  return <FluentProvider theme={activeTheme(dark)} className={dark === appDark ? undefined : dark ? s.inDark : s.inLight} style={{ display: 'contents' }}>{page}</FluentProvider>
}
