// Dokument (.dmdoc) im Vollbild schreiben: Menüband, Blatt, Suche, Laden und Speichern. Der Inhalt liegt in ProseMirror.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Spinner, Text, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { Add20Regular, FontDecrease20Regular, FontIncrease20Regular, ArrowDownload20Regular, CloudArrowUp20Regular, CloudCheckmark20Regular, CloudOff20Regular, DocumentText20Regular, Info20Regular, SaveArrowRight20Regular, ArrowLeft24Regular, ArrowRedo20Regular, ArrowUndo20Regular, Calculator24Regular, ChevronDown16Regular, ClipboardPaste24Regular, Copy20Regular, CursorClick20Regular, CursorClick24Regular, Cut20Regular, Delete20Regular, Dismiss20Regular, DocumentCopy20Regular, DocumentOnePage20Regular, DocumentPageBreak20Regular, Eye20Regular, EyeOff20Regular, Image24Regular, ImageAltText20Regular, Link24Regular, LinkDismiss20Regular, LinkEdit20Regular, LineHorizontal120Regular, Open20Regular, Print24Regular, Save20Regular, Search24Regular, Subtract20Regular, Table24Regular, TableArrowUp20Regular, TableCalculator20Regular, TableCellEdit20Regular, TableDeleteColumn20Regular, TableDeleteRow20Regular, TableDismiss20Regular, TableInsertColumn20Regular, TableInsertRow20Regular, TaskListLtr20Regular, TextAlignCenter20Regular, TextAlignJustify20Regular, TextAlignLeft20Regular, TextAlignRight20Regular, TextBold20Regular, TextBulletList20Regular, TextClearFormatting20Regular, TextIndentDecrease20Regular, TextIndentIncrease20Regular, TextItalic20Regular, TextNumberListLtr20Regular, TextStrikethrough20Regular, TextSubscript20Regular, TextSuperscript20Regular, TextT20Regular, TextUnderline20Regular, type FluentIcon } from '@fluentui/react-icons'
import { DmFileIcon } from '../DmFileIcon'
import { baseKeymap } from 'prosemirror-commands'
import { dropCursor } from 'prosemirror-dropcursor'
import { gapCursor } from 'prosemirror-gapcursor'
import { redoDepth, undoDepth } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { DOMSerializer, type DOMOutputSpec, type Node } from 'prosemirror-model'
import { EditorState, NodeSelection, Plugin, Selection, TextSelection, type Command } from 'prosemirror-state'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, columnResizing, deleteColumn, deleteRow, deleteTable, isInTable, setCellAttr } from 'prosemirror-tables'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { Fragment, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom' // [feature:doccomments]
import { api, ApiError, fmtSize, q } from '../../api'
import { featureOn } from '../../api' // [feature:docpage]
import { Comment24Regular } from '@fluentui/react-icons' // [feature:doccomments]
import { LockClosed20Regular } from '@fluentui/react-icons' // [feature:officepw]
import { protectBlob, usePasswordSetting } from '../pw/PasswordDialog' // [feature:officepw]
import { DataBarVertical24Regular, Organization24Regular } from '@fluentui/react-icons' // [feature:docchart]
import { DocumentMargins24Regular } from '@fluentui/react-icons' // [feature:docpage]
import { PickFileDialog } from '../../files/PickFileDialog'
import { lang, locale, t, tError } from '../../i18n'
import { printHtml } from '../../print'
import { askConfirm, askText } from '../../shell/context'
import { useHistoryClose, useIsMobile } from '../../shell/mobile'
import { waitGet } from '../../shell/waitGet'
import { Ribbon, RibbonButton, RibbonDivider } from '../../shell/Ribbon'
import { type BlockStyle, clearFormat, indent, insertImage, insertPageBreak, insertRule, insertTable, keys, linkAt, look, redo, scaleFont, setAlign, setImage, setLink, setMark, setStyle, toggle, toggleList, typing, undo } from './commands'
import { undoHistory } from './undoSafe'
import { byteSize, countText, type Doc, emptyDoc, type Files, MAX_BYTES, newFileId, readDoc, writeDoc } from './format'
import { readImage, toBlob } from './images'
import { CALC_COLS, CALC_ROWS, type CalcAttrs, fromSheet, keep as keepCalc, look as calcLook, publicSpec } from './calc'
import CalcPanel, { type CalcApi } from './CalcPanel'
import { calcsOf, fieldsOf, freshIds, fromTable, hasPriv, newCalc, plainFields, publicJson, replaceWithCalc, valueText } from './calcTools'
import { calcView, livePlugin, redraw, valueView } from './calcView'
import { plainText } from './copyText.ts'
import { EDIT_CSS, TEXT_CSS, type Tone, useTones } from './look'
import { keepFocus, useParts } from './parts'
import { cleanHtml } from './paste'
import { savePublicCopy } from './publicCopy'
import { headNumberPlugin, numberHeads, numberingAt, setHeadingNumbers, setNumbering } from './levels'  // [feature:doclevels]
import { DocComments } from './DocComments'  // [feature:doccomments]
import { addComment, anchorsOf, commentsOf, oneAnchor, removeComment, removeReply, replyComment, resolveComment } from './commentStore'  // [feature:doccomments]
import { useApp } from '../../App'  // [feature:doccomments]
import { acceptAll, acceptChange, acceptSelected, changesOf, finalDoc, isTracking, nextChange, prevChange, rejectAll, rejectChange, rejectSelected, setTracking, type TrackChange } from './trackChanges'  // [feature:doctrack]
import { DocChanges } from './DocChanges'  // [feature:doctrack]
import { ArrowNext20Regular, ArrowPrevious20Regular, Checkmark20Regular, DocumentEdit24Regular, TextBulletListSquareEdit24Regular } from '@fluentui/react-icons' // [feature:doctrack]
import { trackPlugin } from './trackPlugin'  // [feature:doctrack]
import { footnotesOf, insertFootnote, removeFootnote, setFootnote } from './footnote'  // [feature:docfootnote]
import { footnotePlugin, notesList } from './footnoteView'  // [feature:docfootnote]
import { NoteDialog } from './NoteDialog'  // [feature:docfootnote]
import { FigureDialog } from './FigureDialog'  // [feature:docchart]
import { figuresOf, type FigureAttrs, insertFigure, setFigure } from './figure'  // [feature:docchart]
import { figurePlugin, figureView, svgOf } from './figureView'  // [feature:docchart]
import { headingAt, insertToc, tocEntries, tocsOf, updateTocs } from './toc'  // [feature:doctoc]
import { checkView, imageView, PAGE, pagesKey, pagesPlugin } from './plugins'
import { findKey, findPlugin } from './find'
import { spellStart } from './spellStart'
import { useDocFind } from './useDocFind'
import { DocMenu, useDocMenu } from './DocMenu'
import { aimPlugin, pin } from './menuAt'
import { copyNow } from './copyNow'
import { FindPanel } from '../FindPanel'
import { readTable, type Table as TableFile } from '../table'
import { FONTS, fontStack, safeHref, schema, SIZES, STYLE_SIZE } from './schema'
import { useFileSave } from './useFileSave'
import { keyTip } from '../keyTip.ts'
import { gridText, KEYS, SAVE_NOW, unsavedText } from '../words.ts'
import { PageDialog, type PageChange } from './PageDialog' // [feature:docpage]
import { geometry, pageOf, printPage } from './setup'
import { headOf, footOf } from './setup'  // [feature:dochead]
import { active, bandText } from './setup' // [feature:docpage]
import { keepPublic } from './outgoing'
import { httpTransport, type Opened, type Transport } from '../session.ts'
import type { ColorUse } from '../lastColor.ts'
import type { Other } from '../people.ts'
import { PeopleBar } from '../PeopleBar'
import { peersKey, peersPlugin } from './peers'
// [feature:doccomments]
import { DocCollab, guard, type Peer, STEP_FORMAT, tidyPlugins } from './together'
// [feature:doccomments:else]
// import { DOC_FORMAT, DocCollab, guard, type Peer, tidyPlugins } from './together'
// [/feature:doccomments]
import { dialogWidth } from '../dialogWidth'
import { importedNotes, type WordNoteList, WordNotesDialog } from './WordNotes'
import { describe, docRibbon, PrintItem, shownIn } from './docRibbon' // [feature:officeribbon]
import type { TabId } from '../ribbon/layout.ts' // [feature:officeribbon]
import type { Note } from '../docx/notes.ts'
import { giveLabel, giveOut } from '../giveOut'
import { parseKey } from '../formula'

const FONT = 'Arial', SIZE = 11
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

const useStyles = makeStyles({
  root: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground1, overscrollBehavior: 'none', outlineStyle: 'none' },
  top: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 8px', minHeight: '40px', flexShrink: 0, paddingTop: 'calc(2px + env(safe-area-inset-top, 0px))' },
  name: { flex: '0 1 auto', minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  ribbon: { margin: '0 8px 8px', borderBottom: 'none', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow4, overflow: 'hidden' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(8, 22px)', gap: '3px', padding: '8px 10px 4px', touchAction: 'none' },
  cell: { width: '22px', height: '22px', padding: 0, border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: '3px', backgroundColor: tokens.colorNeutralBackground1, cursor: 'pointer' },
  stage: { flex: 1, minHeight: 0, overflow: 'auto', position: 'relative', overscrollBehavior: 'contain', scrollPaddingTop: '60px', outlineStyle: 'none' },
  zoom: { position: 'relative', margin: '0 auto' },
  sheet: { position: 'absolute', left: 0, backgroundColor: '#ffffff', boxShadow: '0 1px 2px rgba(0,0,0,.18), 0 2px 10px rgba(0,0,0,.12)', borderRadius: '2px' },
  foot: { display: 'flex', alignItems: 'center', gap: '14px', padding: '3px 12px', minHeight: '36px', flexShrink: 0, paddingBottom: 'calc(3px + env(safe-area-inset-bottom, 0px))', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap' },
  status: { fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '4px' },
  bad: { color: tokens.colorPaletteRedForeground1 },
  // Wie in der Tabelle: In schmalen Fenstern stehen Symbole statt Beschriftungen
  wide: { '@media (max-width: 1100px)': { display: 'none' } },
  few: { display: 'none', '@media (max-width: 1100px)': { display: 'inline-flex' } },
  slim: { '@media (max-width: 1100px)': { minWidth: 0, flexShrink: 0, padding: '5px 6px' } },
  /** Reiter und „Automatisches Speichern“ in der Kopfzeile: Da ist für die Namen der Knöpfe erst später Platz */
  wideTabs: { '@media (max-width: 1560px)': { display: 'none' } }, // [feature:officeribbon]
  /** Der Name des Schalters bleibt für Vorleseprogramme, sein Tipp erklärt ihn */
  autoTabs: { display: 'inline-flex', flexShrink: 0, position: 'relative', '@media (max-width: 1250px)': { '& label': { position: 'absolute', width: '1px', height: '1px', padding: 0, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' } } }, // [feature:officeribbon]
  slimTabs: { flexShrink: 0, whiteSpace: 'nowrap', '@media (max-width: 1560px)': { minWidth: 0, padding: '5px 6px' } }, // [feature:officeribbon]
  center: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '24px' },
  float: { position: 'fixed', zIndex: 2, display: 'flex', alignItems: 'center', gap: '2px', padding: '4px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}`, maxWidth: 'calc(100vw - 16px)', overflowX: 'auto', scrollbarWidth: 'none' },
  floatSide: { flexDirection: 'column', '& > span': { width: 'auto', height: '1px' } },
  sep: { width: '1px', alignSelf: 'stretch', margin: '4px', backgroundColor: tokens.colorNeutralStroke2, flexShrink: 0 },
  ask: { position: 'absolute', left: '50%', bottom: '16px', transform: 'translateX(-50%)', zIndex: 3, display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 8px 8px 14px', boxSizing: 'border-box', width: 'max-content', maxWidth: 'calc(100% - 24px)', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}` },
})

type Float = { kind: 'link' | 'image' | 'table' | 'calc' | 'value'; x: number; y: number; side?: boolean } | null
const startZoom = () => { try { return clamp(Number(localStorage.getItem('dm.doc.zoom')) || 1, 0.5, 2) } catch { return 1 } }
interface State { doc: Doc['doc']; files: Files }
/** Ein Bild geht mit dem Schritt, der es einfügt, in einer Sendung an die anderen (Grenze des Servers: 16 MB) */
const MAX_IMAGE = 15_000_000
const NOBODY: Peer[] = []
/** Dokument aus Vorlage, Upload oder früherer Version: den Stand für Ansehende nachtragen */
const withPublic = (x: Transport): Transport => ({ ...x, open: async (a): Promise<Opened> => {
  const r = await x.open(a)
  if (r.state === 'ok' && r.write) { try { void keepPublic(r.path, r.etag, readDoc(r.text).doc) } catch { /* unlesbar: meldet das Öffnen */ } }
  return r
} })

export default function DmDocEditor({ path: firstPath, write: allowed, onClose, notes }: { path: string; write: boolean; onClose: () => void; /** Abweichungen beim Umwandeln aus Word */ notes?: Note[] }) {
  const s = useStyles()
  const mobile = useIsMobile(), tone = useTones()
  const [, draw] = useReducer((n: number) => n + 1, 0)
  const [note, setNote] = useState<string | null>(null)
  const [zoom, zoomTo] = useState(startZoom)
  const setZoom = (z: number) => { z = clamp(Math.round(z * 10) / 10, 0.5, 2); try { localStorage.setItem('dm.doc.zoom', String(z)) } catch { /* nur für diese Sitzung */ } zoomTo(z) }
  // Am Handy fließt der Text in voller Breite; die Seitenansicht lässt sich zuschalten
  const [paged, setPaged] = useState(!mobile)
  const pagedRef = useRef(paged); pagedRef.current = paged
  const [pages, setPages] = useState(1)
  const [tab, setTab] = useState<TabId>('start') // [feature:officeribbon]
  // [feature:docpage]
  active.page = featureOn('docpage'); active.head = featureOn('dochead')
  const [setupOpen, setSetupOpen] = useState<boolean | 'cols'>(false)
  const [talkOpen, setTalkOpen] = useState(false), [talkNow, setTalkNow] = useState<string | null>(null), app = useApp(), meName = app?.me?.displayName || app?.me?.login // [feature:doccomments]
  const [figAt, setFigAt] = useState<{ kind: 'chart' | 'smart'; pos: number | null } | null>(null) // [feature:docchart]
  // [feature:doctrack]
  const [changesOpen, setChangesOpen] = useState(false)
  useEffect(() => { if (talkOpen) setChangesOpen(false) }, [talkOpen])
  // [/feature:doctrack]
  const [noteAt, setNoteAt] = useState<{ pos: number | null; text: string } | null>(null) // [feature:docfootnote]
  // Formatvorlagen bauen auf Absatzformat, Schriften aus Dateien und mitgeführten Angaben auf: Fehlt eines davon, bleiben sie aus
  // [/feature:docpage]
  const [list, setList] = useState<WordNoteList | null>(null), [seen, setSeen] = useState<WordNoteList | null>(() => notes?.length ? importedNotes(notes) : null), [busy, setBusy] = useState(false)
  const manual = false, officeIO = undefined, publish = allowed, fits = { copies: true, review: true }
  const [float, setFloat] = useState<Float>(null)
  /** Rechnende Tabelle, die gerade bearbeitet wird */
  const [calc, setCalc] = useState<{ id: string; cell: string | null } | null>(null)
  const calcApi = useRef<CalcApi | null>(null), [ribbonBox, setRibbonBox] = useState<HTMLElement | null>(null)
  /** Eine Zelle für ein Wertfeld wählen: pos = vorhandenes Feld, null = neues an der Schreibmarke */
  const [picking, setPicking] = useState<{ pos: number | null } | null>(null)
  const [hidePriv, setHidePriv] = useState(false), [pickFile, setPickFile] = useState(false), [sheets, setSheets] = useState<TableFile | null>(null)
  const live = useRef<{ hidePriv: boolean; picking: typeof picking; calc: string | null }>({ hidePriv, picking, calc: null }); live.current = { hidePriv, picking, calc: calc?.id ?? null }
  const holder = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), picker = useRef<HTMLInputElement>(null)
  const view = useRef<EditorView | null>(null)
  const target = () => view.current
  /** Die Tastatur an den Text; wer nur ansieht, blättert und sucht von der Arbeitsfläche aus */
  const toText = () => { if (can.current) target()?.focus(); else stage.current?.focus({ preventScroll: true }) }
  const d = useRef<{ files: Files; urls: Map<string, string>; first: Doc }>(null!)
  d.current ??= { files: {}, urls: new Map(), first: emptyDoc() }

  // Gemeinsam bearbeiten: Dann hält DocCollab den bestätigten Stand, sendet jeden Schritt und schreibt die Datei. Ohne (Tresor, Server-Mounts) speichert useFileSave.
  const co = useRef<DocCollab | null>(null), write = co.current ? co.current.canEdit : allowed, can = useRef(write), peers = useRef<Peer[]>(NOBODY)
  can.current = write
  /** Stand, solange es das Blatt noch nicht gibt */
  const early = useRef<EditorState | null>(null)

  const urlOf = (id: string) => {
    const { files, urls } = d.current
    if (!files[id]) return null
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(toBlob(files[id])))
    return urls.get(id)!
  }
  const textOf = (x: State) => {
    const text = writeDoc(x), size = byteSize(text)
    if (size > MAX_BYTES) throw new Error(t('Das Dokument ist mit {size} zu groß zum Speichern. Möglich sind {max}. Mit weniger oder kleineren Bildern lässt es sich speichern.', { size: fmtSize(size), max: fmtSize(MAX_BYTES) }))
    return text
  }
  const readable = (e: Error) => new Error(e.message === 'version' ? t('Das Dokument stammt aus einer neueren Version von dmOffice.') : t('Der Inhalt der Datei kann nicht gelesen werden.'))
  const takeFiles = (files: Files) => { d.current.files = { ...d.current.files, ...files } }
  const join = async (path: string): Promise<boolean> => {
    co.current?.close()
    const c: DocCollab = co.current = new DocCollab({
      // [feature:doccomments]
      transport: withPublic(httpTransport(api, waitGet, STEP_FORMAT)), path,
      // [feature:doccomments:else]
      // transport: withPublic(httpTransport(api, waitGet, DOC_FORMAT)), path,
      // [/feature:doccomments]
      host: { state: () => view.current?.state ?? early.current!, dispatch: tr => { if (view.current) view.current.dispatch(tr); else early.current = c.apply(early.current!, tr) } },
      onLoad: (doc, files) => {
        takeFiles(files)
        const v = view.current, old = v?.state.selection
        let st = makeState(doc)
        if (old) st = st.apply(st.tr.setSelection(TextSelection.near(doc.resolve(Math.min(old.from, doc.content.size)))))
        if (v) v.updateState(st); else early.current = st
      },
      onFiles: takeFiles,
      onCalc: (id, ops) => { if (live.current.calc === id) calcApi.current?.follow(ops) },
      onChange: () => { if (co.current === c) refresh() },
      onReplace: () => { if (co.current !== c) return; setCalc(null); if (c.write) setNote(t('Die Datei wurde von außen geändert und ist neu geladen')) },
    })
    try { await c.start() }
    catch (e) {
      c.close(); if (co.current === c) co.current = null
      if (e instanceof ApiError) { if (e.status === 404) return false; throw e }
      throw /^(format|version)$/.test((e as Error).message) ? readable(e as Error) : e
    }
    if (co.current !== c) return true
    if (c.status === 'version') { c.close(); co.current = null; throw new Error(t('Das Dokument ist gerade in einer anderen Version von dmOffice geöffnet. Nach dem Neuladen der Seite lässt es sich gemeinsam bearbeiten.')) }
    refresh()
    return true
  }
  const shownPeers = useRef('')
  /** Neuer Stand der Sitzung: Rechte, Name, Auswahl der anderen und die eigene */
  const refresh = () => {
    const c = co.current, v = view.current
    if (!c) return
    fileRef.current.moved(c.path)
    if (v && c.status !== 'closed') {
      peers.current = c.peers().map(x => x.self ? { ...x, name: t('{name} (weiteres Fenster)', { name: x.name }) } : x)
      const key = JSON.stringify([peers.current, c.canEdit])
      if (key !== shownPeers.current) { const typing = v.hasFocus(); shownPeers.current = key; can.current = c.canEdit; v.dispatch(v.state.tr.setMeta(peersKey, true).setMeta('addToHistory', false)); if (typing && !c.canEdit) stage.current?.focus({ preventScroll: true }) }
      tellPlace()
    }
    draw()
  }
  const calcBox = useRef<{ r1: number; c1: number; r2: number; c2: number } | null>(null)
  const tellPlace = () => {
    const c = co.current, v = view.current
    if (!c || !v) return
    const { calc: id } = live.current, { anchor, head } = v.state.selection
    c.place(id && calcBox.current ? { calc: id, box: calcBox.current } : { anchor, head })
  }
  const file = useFileSave<State>({
    path: firstPath, ext: '.dmdoc', onNote: setNote,
    now: () => ({ doc: view.current?.state.doc ?? d.current.first.doc, files: d.current.files }),
    same: (a, b) => a.doc === b.doc || a.doc.eq(b.doc),
    write: textOf,
    read: text => {
      try { return readDoc(text) } catch (e) { throw readable(e as Error) }
    },
    loaded: x => {
      d.current.urls.forEach(u => URL.revokeObjectURL(u)); d.current.urls.clear()
      d.current.files = { ...x.files }; d.current.first = x
      view.current?.updateState(makeState(x.doc))
    },
    extra: x => ({ public: publicJson(x.doc) }),
    join,
    opened: (path, etag, x) => { if (publish) void keepPublic(path, etag, x.doc) },
  })
  const name = file.path.slice(file.path.lastIndexOf('/') + 1)
  const fileRef = useRef(file); fileRef.current = file

  // ---------------- Bilder ----------------

  /** Passt das Bild noch in die Datei? */
  const room = (extra: number) => {
    const x: State = { doc: view.current!.state.doc, files: d.current.files }
    if (co.current && extra > MAX_IMAGE) { setNote(t('Das Bild ist zu groß. Beim gemeinsamen Bearbeiten kann ein Bild bis zu {max} groß sein.', { max: fmtSize(MAX_IMAGE * 3 / 4) })); return false }
    if (byteSize(writeDoc(x)) + extra <= MAX_BYTES - 1024) return true
    setNote(t('Das Bild passt nicht mehr in das Dokument. Möglich sind insgesamt {max}.', { max: fmtSize(MAX_BYTES) }))
    return false
  }
  const addFile = (f: Files[string]) => { const id = newFileId(); d.current.files = { ...d.current.files, [id]: f }; co.current?.addFile(id, f); return id }
  const addImages = async (list: File[], at?: number) => {
    for (const f of list) {
      const img = await readImage(f), v = at === undefined ? target() : view.current
      if (!v || v.isDestroyed) return
      if (!img) { setNote(t('„{name}“ kann nicht als Bild eingefügt werden.', { name: f.name })); continue }
      if (!room(img.data.length)) return
      insertImage(addFile(img), '', at === undefined ? undefined : Math.min(at, v.state.doc.content.size))(v.state, v.dispatch)
    }
    target()?.focus()
  }
  const imagesIn = (data: DataTransfer | null) => [...data?.files ?? []].filter(f => f.type.startsWith('image/'))
  const drop = useRef(addImages); drop.current = addImages

  // ---------------- Editor ----------------

  calcLook.lang = lang
  // [feature:docchart]
  /** Diagramme im Druck als Bild */
  const figureSpec = (doc: Node): Record<string, (n: Node) => DOMOutputSpec> => ({
    chartfig: n => { const b = document.createElement('div'); b.className = 'dm-fig'; b.innerHTML = svgOf(n, doc, t('Tabelle fehlt')) ?? ''; return b as unknown as DOMOutputSpec },
  })
  // [/feature:docchart]
  /** Für Druck und Zwischenablage: ohne interne Spalten, Wertfelder als Text */
  const outer = (doc: Node, image: (n: Node) => DOMOutputSpec, table: (n: Node) => DOMOutputSpec,
    figs = false, // [feature:docchart]
  ) => new DOMSerializer({
    ...DOMSerializer.nodesFromSchema(schema), image, calc: table,
    ...(figs ? figureSpec(doc) : {}), // [feature:docchart]
    value: n => { const [tag, attrs] = schema.nodes.value.spec.toDOM!(n) as [string, object]; return [tag, attrs, valueText(doc, n) ?? ''] as unknown as DOMOutputSpec },
  }, DOMSerializer.marksFromSchema(schema))
  const onCell = useRef<(id: string, key: string | null) => void>(() => {})
  onCell.current = (id, key) => {
    const v = view.current; if (!v) return
    const pick_ = live.current.picking
    if (!pick_) { calcApi.current?.commit(); v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, calcsOf(v.state.doc).get(id)!.pos))); setCalc({ id, cell: key }); return }
    if (!key) return
    setPicking(null)
    if (pick_.pos !== null) { v.dispatch(v.state.tr.setNodeAttribute(pick_.pos, 'table', id).setNodeAttribute(pick_.pos, 'cell', key)); v.focus(); return }
    const sel = v.state.selection, at = sel.$from.parent.inlineContent ? sel : TextSelection.near(v.state.doc.resolve(sel.to))
    if (!at.$from.parent.inlineContent) return
    const tr = v.state.tr.replaceWith(at.from, at.to, schema.nodes.value.create({ table: id, cell: key }, null, v.state.storedMarks ?? at.$from.marks()))
    v.dispatch(tr.setSelection(TextSelection.create(tr.doc, at.from + 1)).scrollIntoView()); v.focus()
    if (calcsOf(v.state.doc).get(id)!.attrs.priv.includes(parseKey(key).col)) setNote(t('Die Spalte ist nur für dich, der Wert im Text ist für alle sichtbar.'))
  }
  const placeFloat = useRef<() => void>(() => {})
  const extraPlugins = () => {
    const out: Plugin[] = []
    out.push(oneAnchor()) // [feature:doccomments]
    if (featureOn('doclevels')) out.push(headNumberPlugin()) // [feature:doclevels]
    // [feature:docfootnote]
    if (featureOn('docfootnote')) out.push(footnotePlugin(() => t('Fußnoten'), pos => setNoteAt({ pos, text: String(view.current?.state.doc.nodeAt(pos)?.attrs.text ?? '') })))
    // [/feature:docfootnote]
    // [feature:docchart]
    if (featureOn('docchart')) out.push(figurePlugin())
    // [/feature:docchart]
    // [feature:doctrack]
    // Schreiben mit Nachverfolgung, wenn das Dokument den Modus eingeschaltet hat (setTracking in trackChanges.ts)
    if (featureOn('doctrack')) out.push(trackPlugin({ by: () => app?.me?.displayName || app?.me?.login }))
    // [/feature:doctrack]
    return out
  }
  const extraViews = () => {
    const out: NonNullable<EditorView['props']['nodeViews']> = {}
    // [feature:docchart]
    if (featureOn('docchart')) out.chartfig = figureView(t('Tabelle fehlt'))
    // [/feature:docchart]
    return out
  }
  const makeState = (doc: Doc['doc']) => EditorState.create({
    // Beginnt das Dokument mit einem Verzeichnis oder Diagramm, steht die Schreibmarke im ersten Text dahinter
    doc, selection: Selection.findFrom(doc.resolve(0), 1, true) ?? undefined,
    plugins: [
      typing, keymap(keys), keymap(baseKeymap), ...undoHistory(undo, redo), dropCursor({ color: '#1565c0', width: 2 }), gapCursor(),
      columnResizing({ cellMinWidth: 40 }), ...tidyPlugins(!!co.current, extraPlugins()), guard(() => can.current), livePlugin(), peersPlugin(() => peers.current), findPlugin(), aimPlugin(), spellStart(), pagesPlugin(() => pagedRef.current, n => setPages(n),
      ),
      new Plugin({ props: { decorations: st => {
        const first = st.doc.firstChild!
        return can.current && st.doc.childCount === 1 && first.type === schema.nodes.paragraph && !first.content.size ? DecorationSet.create(st.doc, [Decoration.node(0, first.nodeSize, { class: 'dm-empty', 'data-hint': t('Text eingeben') })]) : null
      } } }),
    ],
  })
  useEffect(() => {
    if (!file.ready || !holder.current) return
    const openLink = (e: MouseEvent) => { const a = (e.target as HTMLElement).closest?.('a[href]'), href = a && safeHref(a.getAttribute('href')); if (href) window.open(href, '_blank', 'noopener,noreferrer') }
    /** Kopiertes nimmt die Formatvorlagen mit, die es benutzt, damit sie auch in einem anderen Dokument gelten */
    const withStyles = (f: Parameters<DOMSerializer['serializeFragment']>[0], dom: HTMLElement | DocumentFragment) => {
      return dom
    }
    const pastePicture = (e: ClipboardEvent): boolean => { const list = imagesIn(e.clipboardData); if (!list.length || e.clipboardData!.getData('text/html').length > 400 && !/<img[^>]/i.test(e.clipboardData!.getData('text/html'))) return false; void drop.current(list); return true }
    const v = new EditorView({ mount: holder.current }, {
      state: early.current ?? makeState(d.current.first.doc),
      editable: () => can.current,
      attributes: st => ({ class: 'dm-doc', role: 'textbox', 'aria-multiline': 'true', 'aria-label': t('Text des Dokuments'), ...(featureOn('doclevels') && st.doc.attrs.headnum ? { 'data-headnum': '' } : {}) }), // [feature:doclevels]
      nodeViews: { ...extraViews(), image: imageView(urlOf, { resize: t('Größe ändern'), missing: t('Bild fehlt') }), check_item: checkView(t('Erledigt')),
        calc: calcView({ hide: () => live.current.hidePriv && !live.current.picking, onCell: (id, key) => onCell.current(id, key) }), value: valueView({ lost: t('Zelle gelöscht'), hint: t('Wert aus einer rechnenden Tabelle') }) },
      dispatchTransaction(tr) {
        const c = co.current, old = v.state.doc
        v.updateState(c ? c.apply(v.state, tr) : v.state.apply(tr))
        if (v.state.doc !== old && !c) fileRef.current.changed()
        if (c && (tr.docChanged || tr.selectionSet)) tellPlace()
        if (tr.docChanged || tr.selectionSet || tr.storedMarksSet || tr.getMeta(findKey)) { draw(); placeFloat.current() }
      },
      transformPastedHTML: (html, vw) => {
        const box = new DOMParser().parseFromString(cleanHtml(html, (n, mime, data) => room(data.length) ? addFile({ name: n, mime, data }) : null, id => !!d.current.files[id]), 'text/html').body
        plainFields(box, vw.state.doc)
        return box.innerHTML
      },
      transformPasted: (slice, vw) => vw.dragging ? slice : freshIds(slice, vw.state.doc),
      clipboardTextSerializer: (slice, vw) => plainText(slice, vw.state, n => n.type === schema.nodes.value ? valueText(vw.state.doc, n) ?? '' : n.type === schema.nodes.br ? '\n' : n.type.spec.leafText?.(n) ?? ''),
      // Kopiertes nimmt seine Bilder mit, damit sie auch in einem anderen Dokument ankommen
      // Interne Spalten bleiben in diesem Fenster: Nach außen geht nur eine Nummer, unter der sie beim Einfügen wiedergefunden werden
      clipboardSerializer: { serializeFragment: (f: Parameters<DOMSerializer['serializeFragment']>[0], o?: { document?: Document }) => withStyles(f, outer(v.state.doc,
        n => { const x = d.current.files[n.attrs.file], [tag, attrs] = schema.nodes.image.spec.toDOM!(n) as [string, object]; return [tag, { ...attrs, ...(x ? { src: `data:${x.mime};base64,${x.data}` } : {}) }] },
        n => { const a = n.attrs as CalcAttrs, spec = publicSpec(a) as unknown as [string, Record<string, string>, ...unknown[]]; return ((a.priv.length || a.table.sheets[0].filter) && spec[0] === 'table' ? [spec[0], { ...spec[1], 'data-keep': keepCalc(a) }, ...spec.slice(2)] : spec) as unknown as DOMOutputSpec }).serializeFragment(f, o)) } as DOMSerializer,
      handlePaste: (_v, e) => pastePicture(e),
      handleDrop: (vw, e, _s, moved) => {
        const list = moved ? [] : imagesIn(e.dataTransfer); if (!list.length) return false; e.preventDefault(); void drop.current(list, vw.posAtCoords({ left: e.clientX, top: e.clientY })?.pos); return true },
      handleDOMEvents: {
        click: (v2, e) => {
          // [feature:doctoc]
          const row = featureOn('doctoc') ? (e.target as HTMLElement).closest?.('[data-toc] [data-l]') : null
          if (row) { const box = row.closest('[data-toc]')!, at = v2.posAtDOM(box, 0), node = at >= 0 ? v2.state.doc.nodeAt(at) : null, i = [...box.children].indexOf(row), en = node?.attrs.entries?.[i], to = en ? headingAt(v2.state.doc, en) : null
            if (to !== null) { e.preventDefault(); window.requestAnimationFrame(() => (v2.nodeDOM(to) as HTMLElement | null)?.scrollIntoView({ block: 'start', behavior: 'smooth' })); return true } }
          // [/feature:doctoc]
          // [feature:doccomments]
          const cm = featureOn('doccomments') ? (e.target as HTMLElement).closest?.('span[data-comment]') : null
          if (cm) { setTalkNow((cm as HTMLElement).dataset.comment ?? null); setTalkOpen(true) }
          // [/feature:doccomments]
          // [feature:docfootnote]
          const fn = featureOn('docfootnote') ? (e.target as HTMLElement).closest?.('sup[data-fn]') : null
          if (fn) { const at = [v2.posAtDOM(fn, 0), v2.posAtDOM(fn, 0) - 1].find(p => v2.state.doc.nodeAt(p)?.type.name === 'footnote'); if (at !== undefined && can.current) { e.preventDefault(); setNoteAt({ pos: at, text: v2.state.doc.nodeAt(at)!.attrs.text }); return true } }
          // [/feature:docfootnote]
          if ((e.target as HTMLElement).closest?.('a')) { e.preventDefault(); if (!can.current || e.ctrlKey || e.metaKey) openLink(e) } return false },
        // [feature:docchart]
        dblclick: (v2, e) => {
          const el = featureOn('docchart') ? (e.target as HTMLElement).closest?.('.dm-fig') : null
          const f = el && figuresOf(v2.state.doc).find(x => v2.nodeDOM(x.pos) === el)
          if (f && can.current) { e.preventDefault(); setFigAt({ kind: f.node.attrs.kind, pos: f.pos }); return true }
          return false
        },
        // [/feature:docchart]
        focus: () => { placeFloat.current(); return false },
      },
      // Tippen ersetzt eine ausgewählte rechnende Tabelle nicht
      handleTextInput: vw => vw.state.selection instanceof NodeSelection && vw.state.selection.node.type === schema.nodes.calc,
      handleKeyPress: (vw, e) => !e.ctrlKey && !e.metaKey && e.key !== 'Enter' && vw.state.selection instanceof NodeSelection && vw.state.selection.node.type === schema.nodes.calc,
      scrollMargin: 60, scrollThreshold: 40,
    })
    view.current = v; early.current = null
    // Der Dialog erst jetzt: Er bekommt den Fokus, nicht das Blatt
    if (seen) setList(seen); else if (!mobile) toText()
    refresh(); draw()
    return () => { v.destroy(); view.current = null; d.current.urls.forEach(u => URL.revokeObjectURL(u)); d.current.urls.clear() }
  }, [file.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const v = view.current; if (v) v.dispatch(v.state.tr.setMeta('paged', paged).setMeta(pagesKey, { gaps: [], count: 1 }).setMeta('addToHistory', false)) }, [paged])

  // Leiste an Link, Bild oder Tabelle
  placeFloat.current = () => {
    const v = target(), st = stage.current
    if (!v || !write || !st) { setFloat(null); return }
    const { state } = v, sel = state.selection, area = st.getBoundingClientRect()
    let next: Float = null
    const put = (kind: NonNullable<Float>['kind'], r: { left: number; right: number; top: number; bottom: number }) => {
      if (r.bottom < area.top || r.top > area.bottom) return
      const grid = kind === 'table' || kind === 'calc'
      // Tabelle: neben dem Blatt, wenn dort Platz ist, sonst darüber. So bleibt der Text darunter frei.
      const sheet = grid && pagedRef.current && holder.current!.getBoundingClientRect()
      const geoNow = geometry(pageOf(v.state.doc))
      let edge = sheet ? sheet.right + geoNow.right * sheet.width / geoNow.textW + 10 : Infinity
      if (edge + 56 < area.left + st.clientWidth) { next = { kind, x: edge, y: clamp(r.top, area.top + 8, Math.max(area.top + 8, area.bottom - 310)), side: true }; return }
      const above = r.top - 52 >= area.top && grid
      let y = above ? r.top - 50 : grid ? area.top + 4 : r.bottom + 10, x = clamp(r.left, 8, Math.max(8, window.innerWidth - (kind === 'table' ? 370 : 300)))
      next = { kind, x, y: Math.min(y, area.bottom - 50) }
    }
    const link = linkAt(state)
    if (sel instanceof NodeSelection && sel.node.type === schema.nodes.image) { const el = v.nodeDOM(sel.from) as HTMLElement | null; if (el) put('image', el.getBoundingClientRect()) }
    else if (sel instanceof NodeSelection && sel.node.type === schema.nodes.calc) { const el = v.nodeDOM(sel.from) as HTMLElement | null; if (el) put('calc', el.getBoundingClientRect()) }
    else if (sel instanceof NodeSelection && sel.node.type === schema.nodes.value) { const el = v.nodeDOM(sel.from) as HTMLElement | null; if (el) put('value', el.getBoundingClientRect()) }
    else if (link && v.hasFocus()) { const a = v.coordsAtPos(link.from), b = v.coordsAtPos(link.to, -1); put('link', { left: a.left, right: b.right, top: a.top, bottom: b.bottom }) }
    else if (isInTable(state)) {
      const { $from } = sel
      for (let k = $from.depth; k > 0; k--) if ($from.node(k).type === schema.nodes.table) { const el = v.nodeDOM($from.before(k)) as HTMLElement | null; if (el) put('table', el.getBoundingClientRect()); break }
    }
    setFloat(next)
  }
  useEffect(() => { const on = () => placeFloat.current(); const el = stage.current; el?.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on); return () => { el?.removeEventListener('scroll', on); window.removeEventListener('resize', on) } }, [file.ready])
  useEffect(() => { placeFloat.current() }, [zoom, paged, pages])

  const run = (c: Command, focus = true) => () => {
    const v = target(); if (!v) return
    if (calcApi.current && (c === undo || c === redo)) { calcApi.current.step(c); return }
    c(v.state, v.dispatch, v); if (focus) v.focus() }

  // ---------------- Schließen, Tastatur, Handy ----------------

  const close = async () => {
    calcApi.current?.commit()
    const c = co.current
    if (c ? !c.unsent && !(c.unsaved && c.canEdit) || await c.flush() || !c.unsent : !write || !file.dirty() || await file.flush()) { onClose(); return }
    if (c ? c.status === 'conflict' : file.conflict()) return
    if (await askConfirm(t('Änderungen nicht gespeichert'), t('Die letzten Änderungen konnten nicht gespeichert werden. Wird das Dokument jetzt geschlossen, gehen sie verloren.'), t('Ohne Speichern schließen'))) onClose()
  }
  useHistoryClose(true, () => {
    // Zurück am Handy schließt zuerst die Tabelle
    if (calcApi.current && mobile) { calcApi.current.commit(); setCalc(null); return false }
    calcApi.current?.commit()
    if (co.current ? !co.current.unsent && !(co.current.unsaved && co.current.canEdit) : !write || !file.dirty()) { onClose(); return true } void close(); return false
  })
  useEffect(() => {
    const commit = () => { calcApi.current?.commit(); void co.current?.flush() }
    const gone = () => { co.current?.setAway(true); commit() }
    const hidden = () => { const off = document.visibilityState === 'hidden'; co.current?.setAway(off); if (off) commit(); else co.current?.retry() }
    const online = () => co.current?.retry()
    const leave = (e: BeforeUnloadEvent) => { calcApi.current?.commit(); if (co.current?.unsent) { void co.current.flush(); e.preventDefault() } }
    document.addEventListener('visibilitychange', hidden); window.addEventListener('beforeunload', leave); window.addEventListener('pagehide', gone); window.addEventListener('online', online)
    return () => {
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('beforeunload', leave); window.removeEventListener('pagehide', gone); window.removeEventListener('online', online)
      const c = co.current; co.current = null; c?.close()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Bearbeiten ist gerade nicht möglich (Entscheidung offen, Recht entzogen)
  useEffect(() => { if (!write) { setCalc(null); setPicking(null); setFloat(null) } }, [write])
  useEffect(() => { if (!calc) calcBox.current = null; tellPlace() }, [calc]) // eslint-disable-line react-hooks/exhaustive-deps
  const [vh, setVh] = useState<{ h: number; top: number } | null>(null)
  useEffect(() => {
    const v = window.visualViewport
    if (!mobile || !v) { setVh(null); return }
    const on = () => setVh(v.height < window.innerHeight - 60 && v.scale < 1.05 ? { h: v.height, top: v.offsetTop } : null)
    on(); v.addEventListener('resize', on); v.addEventListener('scroll', on)
    return () => { v.removeEventListener('resize', on); v.removeEventListener('scroll', on) }
  }, [mobile])
  // Die Schreibmarke bleibt sichtbar, wenn die Bildschirmtastatur aufgeht (je nach Browser schrumpft der Ausschnitt oder die ganze Seite)
  useEffect(() => {
    const show = () => { const v = target(); if (v?.hasFocus()) v.dispatch(v.state.tr.scrollIntoView()) }
    if (vh) show()
    if (!mobile) return
    const on = () => window.requestAnimationFrame(show)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [vh?.h, mobile]) // eslint-disable-line react-hooks/exhaustive-deps
  // Im Dialog steht nur, was beim Entscheiden schiefging, kein früherer Hinweis
  const clash = co.current ? co.current.status === 'conflict' : file.state === 'conflict'
  useEffect(() => { if (clash) setNote(null) }, [clash])
  useEffect(() => { if (!note) return; const id = window.setTimeout(() => setNote(null), 8000); return () => window.clearTimeout(id) }, [note])

  /** Wer sonst noch auf die Entscheidung wartet, arbeitet mit der geänderten Datei weiter; hier geht es in der Kopie weiter */
  const copy = () => { const c = co.current; return file.saveCopy(c ? async () => { if (c.status === 'conflict' && c.write) await c.useFile().catch(() => {}) } : undefined) }

  const finder = useDocFind(view, stage, setNote, () => {
  }, toText,
  )
  const menu = useDocMenu(target, toText)
  const askLink = async () => {
    const v = target(); if (!v) return
    const now = linkAt(v.state)
    const raw = await askText(now ? t('Link ändern') : t('Link einfügen'), now?.href ?? '', t('doc|Adresse'))
    if (raw === null) return
    const href = safeHref(raw)
    if (!href) { setNote(t('Diese Adresse kann nicht verwendet werden. Möglich sind Webadressen, E-Mail-Adressen und Telefonnummern mit tel:')); return }
    run(setLink(href))()
  }
  const pwSet = usePasswordSetting(officeIO, () => file.touch()) // [feature:officepw]
  const toWordFile = async (toDevice: boolean) => {
    calcApi.current?.commit()
    const v = view.current; if (!v) return
    const out = name.replace(/\.(dmdoc|docx|odt)$/i, '') + '.docx', { doc } = v.state
    if (fieldsOf(doc).some(f => valueText(doc, f.node) === null)) setNote(t('Ein Wert im Text zeigt auf eine gelöschte Zelle. In der Word-Datei bleibt die Stelle leer.'))
    else setNote(t('„{name}“ wird erstellt …', { name: out }))
    setBusy(true)
    try {
      // [feature:officepw]
      const { blob: plainBlob, notes } = await (await import('./word.ts')).toWord({ doc, files: d.current.files }, lang)
      const blob = await protectBlob(plainBlob, out, featureOn('officepw') ? pwSet.password : undefined)
      // [feature:officepw:else]
      // const { blob, notes } = await (await import('./word.ts')).toWord({ doc, files: d.current.files }, lang)
      // [/feature:officepw]
      let made = out, given = ''
      if (toDevice) {
        const x = await giveOut(blob, out)
        if (!x) return void setNote(null)
        made = x.name; given = x.text
      } else {
        const form = new FormData(); form.append('file', blob, out)
        const up = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: file.path.slice(0, Math.max(0, file.path.lastIndexOf('/'))), conflict: 'rename' }), form)
        made = up.files[0].path; made = made.slice(made.lastIndexOf('/') + 1)
      }
      if (v.isDestroyed) return
      setNote(toDevice ? given : t('„{name}“ ist im selben Ordner gespeichert', { name: made }))
      if (notes.length) { const x = { title: t('Abweichungen in der Word-Datei'), intro: t('In „{name}“ ist Folgendes anders als im Dokument:', { name: made }), notes }; setList(x); setSeen(x) }
    } catch (e) { setNote(tError((e as Error)?.message || String(e))) } finally { setBusy(false) }
  }
  // [feature:odf]
  const toOdtFile = async (toDevice: boolean) => {
    calcApi.current?.commit()
    const v = view.current; if (!v) return
    const out = name.replace(/\.(dmdoc|docx|odt)$/i, '') + '.odt'
    const { doc } = v.state
    setNote(t('„{name}“ wird erstellt …', { name: out }))
    setBusy(true)
    try {
      // [feature:officepw]
      const { blob: plainBlob, notes } = await (await import('../odf/odtDoc.ts')).toOdt({ doc, files: d.current.files }, lang)
      const blob = await protectBlob(plainBlob, out, featureOn('officepw') ? pwSet.password : undefined)
      // [feature:officepw:else]
      // const { blob, notes } = await (await import('../odf/odtDoc.ts')).toOdt({ doc, files: d.current.files }, lang)
      // [/feature:officepw]
      let made = out, given = ''
      if (toDevice) {
        const x = await giveOut(blob, out)
        if (!x) return void setNote(null)
        made = x.name; given = x.text
      } else {
        const form = new FormData(); form.append('file', blob, out)
        const up = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: file.path.slice(0, Math.max(0, file.path.lastIndexOf('/'))), conflict: 'rename' }), form)
        made = up.files[0].path; made = made.slice(made.lastIndexOf('/') + 1)
      }
      if (v.isDestroyed) return
      setNote(toDevice ? given : t('„{name}“ ist im selben Ordner gespeichert', { name: made }))
      if (notes.length) { const x = { title: t('Abweichungen in der OpenDocument-Datei'), intro: t('In „{name}“ ist Folgendes anders als im Dokument:', { name: made }), notes }; setList(x); setSeen(x) }
    } catch (e) { setNote(tError((e as Error)?.message || String(e))) } finally { setBusy(false) }
  }
  // [/feature:odf]
  // [feature:docpage]
  const applySetup = (x: PageChange, was: PageChange) => {
    const v = view.current; if (!v) return
    let tr = v.state.tr
    for (const k of ['page', 'head', 'foot'] as const) if (JSON.stringify(v.state.doc.attrs[k]) !== JSON.stringify(x[k])) tr = tr.setDocAttribute(k, x[k])
    if (tr.docChanged) v.dispatch(tr)
    setSetupOpen(false); v.focus()
  }
  // [/feature:docpage]
  // [feature:officeprint]
  // Seitenumbruch als gestrichelte Linie und Bildhöhe nach dem eigenen Papier gehören nicht in den Druck
  const printExtra = (doc: Node) => `.dm-doc [data-page-break]{border:none;margin:0}.dm-doc{--dm-text-h:${geometry(pageOf(doc)).textH}px}.dm-doc [data-toc]>div{cursor:auto}.dm-doc [data-toc]>div:hover{text-decoration:none}`
  // [/feature:officeprint]
  const print = () => {
    calcApi.current?.commit()
    const v = view.current; if (!v) return
    // Gedruckt wird die Endfassung
    const shown = v.state.doc
    // [feature:doctrack]
    const last = featureOn('doctrack') ? finalDoc(shown) : shown
    // [feature:doctrack:else]
    // const last = shown
    // [/feature:doctrack]
    const doc = last
    const spec = (n: Node) => schema.nodes[n.type.name].spec.toDOM!(n)
    if (fieldsOf(doc).some(f => valueText(doc, f.node) === null)) setNote(t('Ein Wert im Text zeigt auf eine gelöschte Zelle. Im Druck bleibt die Stelle leer.'))
    const whole = doc
    const box = document.createElement('div')
    box.className = 'dm-doc'
    // [feature:docchart]
    box.append(outer(doc, spec, spec, true).serializeFragment(whole.content))
    // [feature:docchart:else]
    // box.append(outer(doc, spec, spec).serializeFragment(whole.content))
    // [/feature:docchart]
    if (featureOn('doclevels') && doc.attrs.headnum) { box.setAttribute('data-headnum', ''); numberHeads(box, doc) } // [feature:doclevels]
    // [feature:docfootnote]
    if (featureOn('docfootnote')) { const list = footnotesOf(doc); if (list.length) box.append(notesList(list, t('Fußnoten'))) }
    // [/feature:docfootnote]
    // Leere Absätze am Ende ergäben sonst eine leere letzte Seite
    while (box.lastElementChild?.tagName === 'P' && !box.lastElementChild.textContent && !box.lastElementChild.querySelector('img') && !box.lastElementChild.hasAttribute('data-nr')) box.lastElementChild.remove()
    const parts = [box]
    for (const box of parts) {
    box.querySelectorAll('[data-calc],[data-value]').forEach(x => { x.removeAttribute('data-calc'); x.removeAttribute('data-value') })
    box.querySelectorAll<HTMLImageElement>('img[data-file]').forEach(i => { const u = urlOf(i.dataset.file!); if (u) i.src = u })
    box.querySelectorAll<HTMLElement>('ul[data-check]>li').forEach(li => { const c = document.createElement('span'); c.className = 'dm-check'; li.prepend(c) })
    }
    const title = document.createElement('title'); title.textContent = name.replace(/\.dmdoc$/i, '')
    const sheetCss = TEXT_CSS
    // [feature:officeprint]
    void printHtml(`<!doctype html><html><head><meta charset="utf-8">${title.outerHTML}<style>${printPage(doc)}body{margin:0}${sheetCss}.dm-doc [data-page-break]{break-after:page}${featureOn('officeprint') ? printExtra(doc) : ''}</style></head><body>${box.outerHTML}</body></html>`)
    // [feature:officeprint:else]
    //     void printHtml(`<!doctype html><html><head><meta charset="utf-8">${title.outerHTML}<style>${printPage(doc)}body{margin:0}${sheetCss}.dm-doc [data-page-break]{break-after:page}</style></head><body>${box.outerHTML}</body></html>`)
    // [/feature:officeprint]
  }
  const onKey = (e: React.KeyboardEvent) => {
    // Von der Arbeitsfläche aus gelten Tasten nicht der Dateiliste darunter
    if (e.target === stage.current || e.target === e.currentTarget) e.stopPropagation()
    if (e.key === 'Escape' && picking) { e.preventDefault(); e.stopPropagation(); setPicking(null); view.current?.focus(); return }
    if (e.key === 'Escape' && finder.find.open) { e.preventDefault(); e.stopPropagation(); finder.close(); return }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const l = e.key.toLowerCase()
    const inCalc = calcApi.current
    if (inCalc && (l === 'z' || l === 'y')) { if (!inCalc.editing()) { e.preventDefault(); inCalc.step(l === 'y' || e.shiftKey ? redo : undo) } return }
    if (inCalc && l === 'k') return
    const f = l === 's' ? () => { inCalc?.commit(); if (write) void (co.current ?? file).flush(true) } : l === 'f' || l === 'h' ? finder.open : l === 'k' && write ? () => void askLink() : l === 'p' ? print : null
    if (f) { e.preventDefault(); f() }
  }
  const pasteButton = async () => {
    const v = target(); if (!v) return
    try {
      const items = await navigator.clipboard.read()
      v.focus()
      for (const it of items) {
        const img = it.types.find(x => x.startsWith('image/'))
        if (it.types.includes('text/html')) v.pasteHTML(await (await it.getType('text/html')).text())
        else if (img) await addImages([new File([await it.getType(img)], t('Bild'), { type: img })])
        else if (it.types.includes('text/plain')) v.pasteText(await (await it.getType('text/plain')).text())
      }
    } catch { setNote(t('Der Browser gibt die Zwischenablage nicht frei. Mit Strg+V lässt sich der Inhalt einfügen.')) }
  }
  // ---------------- Rechnende Tabelle ----------------

  const addCalc = (attrs: CalcAttrs, from?: number, to?: number) => {
    const v = view.current; if (!v) return
    const sel = v.state.selection
    // Im Text: hinter dem Absatz, in einem leeren an seiner Stelle
    const $f = sel.$from, at = from !== undefined ? [from, to!] : $f.parent.inlineContent && !$f.parent.content.size ? [$f.before(), $f.after()] : $f.parent.inlineContent ? [$f.after(), $f.after()] : [sel.to, sel.to]
    v.dispatch(replaceWithCalc(v.state.tr, at[0], at[1], attrs))
    if (calcsOf(v.state.doc).has(attrs.id)) setCalc({ id: attrs.id, cell: null })
  }
  const convert = async () => {
    const v = view.current; if (!v) return
    const { $from } = v.state.selection
    for (let k = $from.depth; k > 0; k--) if ($from.node(k).type === schema.nodes.table) {
      const pos = $from.before(k), node = $from.node(k), { attrs, lost } = fromTable(node, t('doc|Tabelle'), lang)
      if (lost && !await askConfirm(t('In rechnende Tabelle umwandeln'), t('Eine rechnende Tabelle enthält Text, Zahlen und Formeln. Bilder und Tabellen in den Zellen werden nicht übernommen.'), t('Umwandeln'))) return
      addCalc(attrs, pos, pos + node.nodeSize)
      return
    }
  }
  const fromFile = async (path: string) => {
    setPickFile(false)
    try {
      const tab = readTable(await (await api.blob('/api/files/download?' + q({ path, inline: true }))).text(), t('doc|Tabelle'), lang)
      const full = tab.sheets.filter(x => Object.keys(x.cells).length)
      if (full.length > 1) setSheets({ ...tab, sheets: tab.sheets }); else takeSheet(tab, full[0]?.id ?? tab.sheets[0].id)
    } catch (e) { setNote(/format|version|JSON/.test((e as Error).message) ? t('Der Inhalt der Datei kann nicht gelesen werden.') : tError((e as Error).message)) }
  }
  const takeSheet = (tab: TableFile, id: string) => {
    setSheets(null)
    const { attrs, fixed } = fromSheet(tab, tab.sheets.find(x => x.id === id)!, newCalc(1, 1, 'x', lang).id)
    if (attrs.rows > CALC_ROWS || attrs.cols > CALC_COLS) { setNote(t('Eine Tabelle im Text kann bis zu {r} Zeilen und {c} Spalten haben.', { r: CALC_ROWS.toLocaleString(locale), c: CALC_COLS })); return }
    addCalc(attrs)
    if (fixed) setNote(t('Formeln, die auf andere Blätter zeigen, stehen jetzt als feste Werte in der Tabelle.'))
  }
  /** Danach steht die Schreibmarke hinter der Tabelle */
  const onCalcSel = (sel: string) => { const { r1, c1, r2, c2 } = JSON.parse(sel); calcBox.current = { r1, c1, r2, c2 }; tellPlace() }
  const closeCalc = () => {
    const v = view.current, c = v && calc && calcsOf(v.state.doc).get(calc.id)
    setCalc(null)
    if (v && c) v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(c.pos + 1))))
    if (!mobile) v?.focus()
  }
  const startPick = (pos: number | null) => { calcApi.current?.commit(); setCalc(null); setPicking({ pos }) }
  useEffect(() => { if (view.current) redraw(view.current) }, [hidePriv, picking])
  const askAlt = (st: EditorState) => { const sel = st.selection, v = target(), still = v && pin(v); if (sel instanceof NodeSelection) void askText(t('Bildbeschreibung'), sel.node.attrs.alt, t('doc|Beschreibung')).then(x => { if (x !== null && still?.()) run(setImage({ alt: x.slice(0, 1000) }))() }) }
  const native = (cmd: 'cut' | 'copy') => () => { const v = target(); if (cmd === 'copy' && v && !v.editable) { copyNow(v); return } v?.focus(); document.execCommand(cmd) }

  // ---------------- Menüband ----------------

  // [feature:officeribbon]
  const tabsOn = featureOn('officeribbon'), parts = useParts(tone), p = tabsOn ? describe(parts) : parts, { button: plainBtn, stack, pick } = p, big = p.big, keep = keepFocus
  // [feature:officeribbon:else]
  // const p = useParts(tone), { button: plainBtn, stack, pick } = p, big = p.big, keep = keepFocus
  // [/feature:officeribbon]
  const btn = (label: string, I: FluentIcon, c: Command, o: { on?: boolean; off?: boolean; tone?: Tone; keys?: string } = {}) => plainBtn(label, I, o.tone, { ...o, run: run(c) })
  const pagedBtn = plainBtn(t('Seitenansicht'), DocumentOnePage20Regular, undefined, { on: paged, run: () => setPaged(!paged) })
  const color = (use: ColorUse, label: string, value: string | undefined, none: string, set: (c: string | null) => void) => p.color(use, label, 'color', value, none, set)
  const STYLES: [BlockStyle, string, React.CSSProperties][] = [
    ['paragraph', t('doc|Standard'), {}], ['title', t('doc|Titel'), { fontSize: 22, fontWeight: 600 }],
    ['h1', t('Überschrift {n}', { n: 1 }), { fontSize: 19, fontWeight: 600, color: tone.structure }], ['h2', t('Überschrift {n}', { n: 2 }), { fontSize: 17, fontWeight: 600, color: tone.structure }],
    ['h3', t('Überschrift {n}', { n: 3 }), { fontSize: 15, fontWeight: 600 }], ['h4', t('Überschrift {n}', { n: 4 }), { fontSize: 14, fontWeight: 600 }],
    ['quote', t('Zitat'), { fontStyle: 'italic' }],
  ]

  // Kurzes Senden nach jeder Eingabe bleibt unerwähnt
  const unsent = !!co.current?.unsent, [slow, setSlow] = useState(false)
  useEffect(() => { if (!unsent) { setSlow(false); return } const id = window.setTimeout(() => setSlow(true), 1500); return () => window.clearTimeout(id) }, [unsent])
  const doc = view.current?.state.doc
  const count = useMemo(() => doc ? countText(doc) : { words: 0, chars: 0 }, [doc])
  const header = (inner?: React.ReactNode) => (
    <div className={s.top}>
      <Button appearance="subtle" className={s.slim} icon={<ArrowLeft24Regular />} onClick={() => void (file.ready ? close() : onClose())} aria-label={t('Zurück')}>{mobile ? undefined : <span className={s.wide}>{t('Zurück')}</span>}</Button>
      {inner ?? <Text className={s.name}>{name}</Text>}
    </div>)
  if (file.error || !file.ready) return (
    <div className={s.root} role="dialog" aria-label={name}>
      {header()}
      <div className={s.center}>{file.error ? <><MessageBar intent="error"><MessageBarBody>{file.error}</MessageBarBody></MessageBar><Button onClick={() => void file.load()}>{t('Erneut versuchen')}</Button></> : <Spinner label={t('Dokument wird geladen …')} />}</div>
    </div>)

  const state = view.current?.state, here = state
  const now = here && look(here), hits = state && findKey.getState(state)
  const saved = (busy: boolean) => { const label = busy ? t('Wird gespeichert …') : t('Gespeichert'), I = busy ? CloudArrowUp20Regular : CloudCheckmark20Regular; return <><span className={s.wide}>{label}</span><span className={s.few} role="img" aria-label={label} title={label}><I /></span></> }
  const c = co.current, conflict = c ? c.status === 'conflict' && c.write : file.state === 'conflict', withheld = c?.problem instanceof ApiError && c.problem.status === 403 ? c.problem.message : null, lost = !!c && !c.write && c.unsent && c.status !== 'gone'
  const together = c && (c.status === 'offline' || c.tooBig
    ? <span role="status" className={mergeClasses(s.status, c.tooBig && s.bad)} title={c.tooBig ? t('Das Dokument ist für das Speichern zu groß (höchstens 20 MB).') : t('Änderungen werden übertragen, sobald die Verbindung wieder da ist.')}>{c.tooBig ? t('Nicht gespeichert') : <><CloudOff20Regular />{mobile ? null : t('Keine Verbindung')}</>}</span>
    : c.canEdit && <span className={s.status}>{saved(slow)}</span>)
  const others = peers.current.map((x): Other => ({ id: x.id, name: x.name, initials: x.initials, color: x.color, sheet: x.calc?.id ?? null, box: x.calc?.box ?? (x.at ? { r1: 0, c1: 0, r2: 0, c2: 0 } : null) }))
  const visit = (o: Other) => {
    const v = view.current, x = peers.current.find(y => y.id === o.id), st = stage.current
    if (!v || !x || !st) return
    const pos = x.calc ? calcsOf(v.state.doc).get(x.calc.id)?.pos : x.at?.head
    if (pos === undefined) return
    const r = x.calc ? (v.nodeDOM(pos) as HTMLElement).getBoundingClientRect() : v.coordsAtPos(pos), area = st.getBoundingClientRect()
    st.scrollTo({ top: st.scrollTop + r.top - area.top - area.height / 3, behavior: 'smooth' })
  }
  const status = c ? together : write && (file.state === 'error' || file.state === 'dirty'
    ? <span className={mergeClasses(s.status, file.state === 'error' && s.bad)}>{mobile && file.state !== 'error' ? null : t(unsavedText(file.state, manual))}
      <Tooltip content={t(SAVE_NOW) + keyTip(KEYS.save)} relationship="label"><Button size="small" appearance="subtle" icon={<Save20Regular />} onMouseDown={e => e.preventDefault()} onClick={() => void file.flush(true)} /></Tooltip></span>
    : <span className={s.status}>{file.state === 'conflict' ? t('Nicht gespeichert') : saved(file.state === 'saving')}</span>)
  const past = write && state && <>
    {btn(t('Rückgängig'), ArrowUndo20Regular, undo, { off: !undoDepth(state), keys: KEYS.undo })}
    {btn(t('doc|Wiederholen'), ArrowRedo20Regular, redo, { off: !redoDepth(state), keys: KEYS.redo })}
  </>
  // Blatt: in der Seitenansicht feste Breite, am Handy auf die Bildschirmbreite verkleinert
  const width = stage.current?.clientWidth ?? window.innerWidth
  const geo = geometry(state ? pageOf(state.doc) : null)
  /** Eine Kopf- oder Fußzeile ist offen: Der Text tritt zurück, und angeboten wird nur, was dort stehen kann */
  let inBand = false, isOpen = (_side: string, _i: number) => false
  let boxOpen = false
  const headBand = state ? headOf(state.doc) : null // [feature:dochead]
  const footBand = state ? footOf(state.doc) : null // [feature:dochead]
  const bandTop = geo.top
  const scale = paged ? mobile ? Math.min(zoom, (width - 16) / geo.w) : zoom : zoom
  const height = pages * geo.h + (pages - 1) * PAGE.gap
  /** Arbeitsfläche, Ecke des Textes darauf und jedes Blatt */
  let area = { w: geo.w, h: height, x: geo.left, y: bandTop, textW: geo.textW }, sheetOf = (i: number) => ({ left: 0, top: i * (geo.h + PAGE.gap), geo, no: i + 1 })
  const link = here && float?.kind === 'link' ? linkAt(here) : null
  const selImage = here?.selection instanceof NodeSelection && here.selection.node.type === schema.nodes.image ? here.selection.node : null
  // Am Handy steht vorn, was beim Schreiben am häufigsten gebraucht wird
  const calcs = state ? calcsOf(state.doc) : new Map<string, never>(), priv = !!state && hasPriv(state.doc)
  const selCalc = state?.selection instanceof NodeSelection && state.selection.node.type === schema.nodes.calc ? state.selection.node : null
  const selValue = state?.selection instanceof NodeSelection && state.selection.node.type === schema.nodes.value ? state.selection.node : null
  const calcSheet = calc && calcs.get(calc.id)?.attrs.table.sheets[0].id, inCalc = calc ? others.filter(o => o.sheet === calc.id).map(o => ({ ...o, sheet: calcSheet ?? null })) : []
  // [feature:doctrack]
  const tracked: TrackChange[] = featureOn('doctrack') && state ? changesOf(state.doc) : []
  const trackNow = state && tracked.find(c => c.ranges.some(([a, b]) => state.selection.from >= a && state.selection.from <= b) || c.paras.includes(state.selection.from))
  // [/feature:doctrack]
  // [feature:docchart]
  const onlyDm = (x: React.ReactElement) => x
  // [/feature:docchart]
  let listButtons = now && <>
      {btn(t('Aufzählung'), TextBulletList20Regular, toggleList('bullet_list'), { on: now.list === 'bullet_list', tone: 'structure' })}
      {!inBand && <>
      {btn(t('Nummerierung'), TextNumberListLtr20Regular, toggleList('ordered_list'), { on: now.list === 'ordered_list', tone: 'structure' })}
      {/* [feature:doclevels] */}
      {featureOn('doclevels') && now.list === 'ordered_list' && state && btn(t('Mehrstufig 1.1.1'), TextNumberListLtr20Regular, setNumbering(numberingAt(state) === 'multi' ? 'decimal' : 'multi'), { on: numberingAt(state) === 'multi', tone: 'structure' })}
      {/* [/feature:doclevels] */}
      {btn(t('Checkliste'), TaskListLtr20Regular, toggleList('check_list'), { on: now.list === 'check_list', tone: 'structure' })}
      </>}
  </>
  const indentButtons = now && <>
      {btn(t('Einzug verkleinern'), TextIndentDecrease20Regular, indent(-1), { tone: 'structure' })}
      {btn(t('Einzug vergrößern'), TextIndentIncrease20Regular, indent(1), { tone: 'structure' })}
  </>
  // Mit Formatvorlagen steht statt des Auswahlfelds die Leiste der Vorlagen im Menüband
  const groups = now && {
    clip: <>
        {big(t('Einfügen'), ClipboardPaste24Regular, 'clip', () => void pasteButton())}
        {stack(plainBtn(t('Ausschneiden'), Cut20Regular, 'clip', { run: native('cut') }), plainBtn(t('Kopieren'), Copy20Regular, 'clip', { run: native('copy') }))}
    </>,
    font: <>
        {stack(<>
          {pick(t('Schriftart'), now.font ?? FONT, 140, FONTS.map(([x]) => <MenuItem key={x} onClick={run(setMark(schema.marks.font, x === FONT ? null : { name: x }))}><span style={{ fontFamily: fontStack(x) }}>{x}</span></MenuItem>))}
          {pick(t('Schriftgröße'), (now.size ?? STYLE_SIZE[now.style] ?? SIZE).toLocaleString(locale), 60, SIZES.map(x => <MenuItem key={x} onClick={run(setMark(schema.marks.size, x === SIZE && (now.style === 'paragraph' || now.style === 'quote') ? null : { pt: x }))}>{x}</MenuItem>))}
          {btn(t('Schrift vergrößern'), FontIncrease20Regular, scaleFont(1), { tone: 'color' })}
          {btn(t('Schrift verkleinern'), FontDecrease20Regular, scaleFont(-1), { tone: 'color' })}
          {btn(t('Formatierung entfernen'), TextClearFormatting20Regular, clearFormat, { tone: 'color' })}
        </>, <>
          {btn(t('Fett'), TextBold20Regular, toggle('bold'), { on: now.bold })}
          {btn(t('Kursiv'), TextItalic20Regular, toggle('italic'), { on: now.italic })}
          {btn(t('Unterstrichen'), TextUnderline20Regular, toggle('underline'), { on: now.underline })}
          {btn(t('Durchgestrichen'), TextStrikethrough20Regular, toggle('strike'), { on: now.strike })}
          {btn(t('Tiefgestellt'), TextSubscript20Regular, toggle('sub'), { on: now.sub })}
          {btn(t('Hochgestellt'), TextSuperscript20Regular, toggle('sup'), { on: now.sup })}
          {color('text', t('Schriftfarbe'), now.color, t('doc|Automatisch'), c => run(setMark(schema.marks.color, c ? { hex: c } : null))())}
          {color('marker', t('Text hervorheben'), now.marker, t('Keine Hervorhebung'), c => run(setMark(schema.marks.marker, c ? { hex: c } : null))())}
        </>)}
    </>,
    text: <>
        {stack(pick(t('Formatvorlage'), STYLES.find(x => x[0] === now.style)![1], 168, STYLES.map(([k, label, css]) => <MenuItem key={k} onClick={run(setStyle(k))}><span style={{ lineHeight: 1.3, ...css }}>{label}</span></MenuItem>)), <>{listButtons}{indentButtons}</>)}
    </>,
    align: <>
        {stack(<>
          {btn(t('Linksbündig'), TextAlignLeft20Regular, setAlign('left'), { on: now.align === 'left' })}
          {btn(t('Zentriert'), TextAlignCenter20Regular, setAlign('center'), { on: now.align === 'center' })}
        </>, <>
          {btn(t('Rechtsbündig'), TextAlignRight20Regular, setAlign('right'), { on: now.align === 'right' })}
          {btn(t('Blocksatz'), TextAlignJustify20Regular, setAlign('justify'), { on: now.align === 'justify' })}
        </>)}
    </>,
    insert: <>
        {big(t('Bild'), Image24Regular, 'insert', () => picker.current?.click())}
        <TablePicker label={t('doc|Tabelle')} icon={Table24Regular} tone={tone.insert} onPick={(r, c) => run(insertTable(r, c))()} />
        <TablePicker label={t('Rechnende Tabelle')} icon={Calculator24Regular} tone={tone.calc} onPick={(r, c) => addCalc(newCalc(r, c, t('doc|Tabelle'), lang))} more={<MenuItem icon={<TableArrowUp20Regular style={{ color: tone.calc }} />} onClick={() => setPickFile(true)}>{t('Aus einer Tabelle einfügen …')}</MenuItem>} />
        {big(t('Wert aus Tabelle'), CursorClick24Regular, 'calc', () => startPick(null), { off: !calcs.size, on: !!picking })}
        {big(t('Link'), Link24Regular, 'insert', () => void askLink())}
        {stack(btn(t('Trennlinie'), LineHorizontal120Regular, insertRule, { tone: 'insert' }), btn(t('Seitenumbruch'), DocumentPageBreak20Regular, insertPageBreak, { tone: 'insert' }))}
    </>,
    // [feature:docpage]
    page: <>
        {(featureOn('docpage') || featureOn('dochead')) && big(featureOn('docpage') ? t('Seite einrichten') : t('Kopf- und Fußzeile'), DocumentMargins24Regular, 'insert', () => setSetupOpen(true))}
        {/* [feature:doclevels] */}
        {featureOn('doclevels') && write && big(t('Überschriften nummerieren'), TextT20Regular, 'insert', () => run(setHeadingNumbers(!state?.doc.attrs.headnum))())}
        {/* [/feature:doclevels] */}
        {/* [feature:doccomments] */}
        {featureOn('doccomments') && fits.review && (write || !!state && Object.keys(commentsOf(state.doc)).length > 0) && big(t('Kommentare'), Comment24Regular, 'insert', () => setTalkOpen(o => !o))}
        {/* [/feature:doccomments] */}
        {/* [feature:docfootnote] */}
        {featureOn('docfootnote') && write && big(t('Fußnote'), TextSuperscript20Regular, 'insert', () => setNoteAt({ pos: null, text: '' }))}
        {/* [/feature:docfootnote] */}
        {/* [feature:doctoc] */}
        {featureOn('doctoc') && big(state && tocsOf(state.doc).length ? t('Verzeichnis aktualisieren') : t('Inhaltsverzeichnis'), TextNumberListLtr20Regular, 'insert', () => {
          const v = view.current; if (!v) return
          if (!tocEntries(v.state.doc, 3).length) setNote(t('Das Verzeichnis ist noch leer. Es zeigt die Überschriften des Dokuments, sobald du es aktualisierst.'))
          const pageAt = pagedRef.current ? (pos: number) => 1 + pagesKey.getState(v.state)!.gaps.filter(g => g.pos <= pos).length : undefined
          run(tocsOf(v.state.doc).length ? updateTocs(pageAt) : insertToc(tocEntries(v.state.doc, 3, pageAt), 3))()
        })}
        {/* [/feature:doctoc] */}
        {/* [feature:docchart] */}
        {featureOn('docchart') && write && onlyDm(big(t('Diagramm'), DataBarVertical24Regular, 'insert', () => setFigAt({ kind: 'chart', pos: null })))}
        {featureOn('docchart') && write && onlyDm(big(t('SmartArt'), Organization24Regular, 'insert', () => setFigAt({ kind: 'smart', pos: null })))}
        {/* [/feature:docchart] */}
    </>,
    // [/feature:docpage]
    // [feature:doctrack]
    track: <>
        {featureOn('doctrack') && state && big(t('Änderungen nachverfolgen'), DocumentEdit24Regular, 'insert', () => run(setTracking(!isTracking(state)))(), { on: isTracking(state) })}
        {featureOn('doctrack') && state && stack(<>
          {btn(t('Änderung annehmen'), Checkmark20Regular, acceptSelected, { off: !acceptSelected(state), tone: 'insert' })}
          {btn(t('Vorige Änderung'), ArrowPrevious20Regular, prevChange, { off: !tracked.length })}
        </>, <>
          {btn(t('Änderung ablehnen'), Dismiss20Regular, rejectSelected, { off: !rejectSelected(state), tone: 'color' })}
          {btn(t('Nächste Änderung'), ArrowNext20Regular, nextChange, { off: !tracked.length })}
        </>)}
        {featureOn('doctrack') && big(t('Änderungen'), TextBulletListSquareEdit24Regular, 'insert', () => { setChangesOpen(o => !o); setTalkOpen(false) }, { on: changesOpen })}
    </>,
    // [/feature:doctrack]
    tools: <>
        {big(t('Suchen'), Search24Regular, null, finder.open)}
        {big(t('Drucken'), Print24Regular, null, print)}
    </>,
  }
  // [feature:docpage]
  let pageGroup = false
  pageGroup = pageGroup || featureOn('docpage') // [feature:docpage]
  pageGroup = pageGroup || featureOn('dochead') // [feature:dochead]
  pageGroup = pageGroup || featureOn('doctoc') // [feature:doctoc]
  pageGroup = pageGroup || featureOn('docfootnote') // [feature:docfootnote]
  pageGroup = pageGroup || featureOn('doccomments') // [feature:doccomments]
  pageGroup = pageGroup || featureOn('doclevels') // [feature:doclevels]
  pageGroup = pageGroup || featureOn('docchart') // [feature:docchart]
  const order = (mobile ? ['text', 'font', 'insert', 'page', 'align', 'clip', 'tools'] as const : ['clip', 'font', 'text', 'align', 'insert', 'page', 'tools'] as const).filter(g => g !== 'page' || pageGroup)
  // [feature:doctrack]
  if (featureOn('doctrack') && fits.review) (order as string[]).splice(order.indexOf('tools'), 0, 'track')
  // [/feature:doctrack]
  // [feature:docpage:else]
  // const order = mobile ? ['text', 'font', 'insert', 'align', 'clip', 'tools'] as const : ['clip', 'font', 'text', 'align', 'insert', 'tools'] as const
  // [/feature:docpage]
  // [feature:officeribbon]
  const tabbed = tabsOn && write && groups && state ? docRibbon({ groups: shownIn(order, groups), p, tone, state: here ?? state, tab, onTab: setTab, run: c => run(c)(), focus: () => target()?.focus(), kinds: STYLES, kind: now.style, onKind: k => run(setStyle(k))(),
    view: { paged, setPaged, zoom, setZoom, fit: (width - (mobile ? 16 : 32)) / geo.w, phone: mobile }, onConvert: () => void convert(), calc: !!calc, onCalcEnd: () => { calcApi.current?.commit(); closeCalc() },
    picture: { add: list => void addImages(list), say: setNote },
    onComment: () => setTalkOpen(true), // [feature:doccomments]
    onFigure: (kind, pos) => setFigAt({ kind, pos }), // [feature:docchart]
  }) : null
  // [/feature:officeribbon]
  let head: { wide: string; slim: string; auto?: string } = { wide: s.wide, slim: s.slim }

  return (
    <div className={s.root} role="dialog" aria-label={name} tabIndex={-1} onKeyDown={onKey} style={vh ? { bottom: 'auto', top: vh.top, height: vh.h } : undefined}>
      <style>{EDIT_CSS}</style>
      {header(<>
        {!mobile && past}
        {!mobile && <span style={{ flexShrink: 0, marginLeft: 8, display: 'flex' }}><DmFileIcon kind="doc" size={24} /></span>}
        <Text className={s.name}>{name}</Text>
        {!mobile && tabbed?.tabs /* [feature:officeribbon] */}
        <span style={{ flex: 1 }} />
        <PeopleBar others={others} max={mobile ? 2 : 5} placeOf={o => o.sheet ? t('Rechnende Tabelle') : null} onGo={visit} />
        {status}
        {mobile && past}
        {!write && !conflict && <Text size={200}>{t('Nur ansehen')}</Text>}
        {!write && <>{plainBtn(t('Suchen'), Search24Regular, undefined, { run: finder.open })}{plainBtn(t('Drucken'), Print24Regular, undefined, { run: print })}</>}
        {seen && <Button appearance="subtle" className={head.slim} icon={<Info20Regular />} onClick={() => setList(seen)} aria-label={t('Abweichungen')} title={seen.title}>{mobile ? undefined : <span className={head.wide}>{t('Abweichungen')}</span>}</Button>}
        <Menu>
          <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={head.slim} icon={busy ? <Spinner size="tiny" /> : <SaveArrowRight20Regular />} disabled={busy} aria-label={t('Speichern als')} title={t('Speichern als')}>{mobile ? undefined : <span className={head.wide}>{t('Speichern als')}</span>}</Button></MenuTrigger>
          <MenuPopover><MenuList>
            {write && fits.copies && <MenuItem icon={<DocumentText20Regular />} onClick={() => void toWordFile(false)}>{t('Als Word-Datei speichern')}</MenuItem>}
            {write && fits.copies && featureOn('odf') && <MenuItem icon={<DocumentText20Regular />} onClick={() => void toOdtFile(false)}>{t('Als OpenDocument-Dokument speichern')}</MenuItem>} {/* [feature:odf] */}
            {write && <MenuDivider />}
            <MenuItem icon={<ArrowDownload20Regular />} onClick={() => void toWordFile(true)}>{giveLabel(t('Als Word-Datei herunterladen'), t('Als Word-Datei speichern'))}</MenuItem>
            {featureOn('odf') && <MenuItem icon={<ArrowDownload20Regular />} onClick={() => void toOdtFile(true)}>{giveLabel(t('Als OpenDocument-Dokument herunterladen'), t('Als OpenDocument-Dokument speichern'))}</MenuItem>} {/* [feature:odf] */}
            {tabbed && <PrintItem onClick={print} />} {/* [feature:officeribbon] */}
            {write && featureOn('officepw') && <><MenuDivider /><MenuItem icon={<LockClosed20Regular />} onClick={pwSet.open}>{t('Passwort festlegen …')}</MenuItem></>} {/* [feature:officepw] */}
          </MenuList></MenuPopover>
        </Menu>
        {pwSet.dialog /* [feature:officepw] */}
      </>)}
      {calc && <div ref={setRibbonBox} />}
      {/* [feature:officeribbon] */}
      {write && groups && !calc && (tabbed ? tabbed.bar : <Ribbon wrapClassName={s.ribbon}>{order.map((g, i) => <Fragment key={g}>{i > 0 && <RibbonDivider />}{groups[g]}</Fragment>)}</Ribbon>)}
      {/* [feature:officeribbon:else] */}
      {/* {write && groups && !calc && <Ribbon wrapClassName={s.ribbon}>{order.map((g, i) => <Fragment key={g}>{i > 0 && <RibbonDivider />}{groups[g]}</Fragment>)}</Ribbon>} */}
      {/* [/feature:officeribbon] */}
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={e => { const list = [...e.target.files ?? []]; e.target.value = ''; void addImages(list) }} />
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }} {...menu.on}>
        {finder.find.open && <FindPanel find={finder.find} n={hits?.hits.length ?? 0} at={hits?.now ?? -1} write={write} free={hits?.hits.filter(h => !h.gone).length} onChange={finder.change} onStep={finder.step} onReplace={finder.replace} onHistory={x => run(x === 'undo' ? undo : redo, false)()} onClose={finder.close} />}
        <div ref={stage} data-stage="" tabIndex={-1} className={mergeClasses(s.stage, picking ? 'dm-picking' : undefined, paged ? undefined : 'dm-flow')} onPointerDownCapture={e => {
            if (calc && !(e.target as HTMLElement).closest('[data-calc-panel]') && (e.target as HTMLElement).closest('.dm-doc') || calc && e.target === e.currentTarget) { calcApi.current?.commit(); setCalc(null) } }} onMouseDown={e => { const v = target(); if (v && write && e.target === e.currentTarget) { e.preventDefault(); v.focus() }
            // Den Klick in den Text behandelt der Editor selbst; ohne Schreibrecht nähme dabei niemand die Tastatur an
            if (!write && e.defaultPrevented && !e.currentTarget.contains(document.activeElement)) toText() }}
        >
          <div className={s.zoom} style={paged ? { '--dm-text-h': geo.textH + 'px', width: area.w, height: area.h, zoom: scale, marginTop: 16 / scale, marginBottom: 24 / scale } as React.CSSProperties : { zoom: scale, minHeight: '100%', maxWidth: mobile ? undefined : 860, backgroundColor: '#fff', display: 'flex', flexDirection: 'column' }}>
            {paged && Array.from({ length: pages }, (_, i) => <div key={i} className={s.sheet} style={{ top: sheetOf(i).top, left: sheetOf(i).left, width: sheetOf(i).geo.w, height: sheetOf(i).geo.h }}>
              {/* [feature:dochead] */}
              {headBand && !isOpen('h', i) && <BandLine b={headBand} at={Math.max(6, Math.round(geo.top / 2 - 8))} side="top" left={geo.left} width={geo.textW} n={i + 1} total={pages} />}
              {footBand && !isOpen('f', i) && <BandLine b={footBand} at={Math.max(6, Math.round(geo.bottom / 2 - 8))} side="bottom" left={geo.left} width={geo.textW} n={i + 1} total={pages} />}
              {/* [/feature:dochead] */}
            </div>)}
            <div style={paged ? { position: 'absolute', left: area.x, top: area.y, width: area.textW, minHeight: geo.textH, display: 'flex', flexDirection: 'column', ...(inBand && !boxOpen ? { opacity: 0.45, pointerEvents: 'none' } : {}) } : { flex: 1, display: 'flex', flexDirection: 'column', padding: mobile ? '18px 18px 120px' : '40px 56px 120px' }}>
              <div ref={holder} style={{ flex: 1 }} />
            </div>
          </div>
          {calc && !mobile && view.current && stage.current && <CalcPanel key={calc.id + calc.cell} id={calc.id} cell={calc.cell} view={view.current} stage={stage.current} scale={scale} ribbon={ribbonBox} ribbonClass={s.ribbon} api={calcApi} others={inCalc} onSelect={onCalcSel} onClose={closeCalc} onNote={setNote} />}
        </div>
        {calc && mobile && view.current && stage.current && <CalcPanel key={calc.id + calc.cell} id={calc.id} cell={calc.cell} view={view.current} stage={stage.current} scale={1} ribbon={ribbonBox} ribbonClass={s.ribbon} api={calcApi} others={inCalc} onSelect={onCalcSel} onClose={closeCalc} onNote={setNote} />}
        {picking && <div className={s.ask} role="status">
          <CursorClick24Regular style={{ color: tone.calc, flexShrink: 0 }} />
          <Text>{mobile ? t('Tippe auf die Zelle, deren Wert im Text stehen soll.') : t('Klicke auf die Zelle, deren Wert im Text stehen soll.')}</Text>
          <Button appearance="subtle" onClick={() => { setPicking(null); view.current?.focus() }}>{t('Abbrechen')}</Button>
        </div>}
      </div>
      {float && here && !calc && !picking && <div className={mergeClasses(s.float, float.side && s.floatSide)} style={{ left: float.x, top: float.y }} role="toolbar"
      >
        {float.kind === 'link' && link && <>
          <Text className={p.s.cut} size={200} style={{ maxWidth: 190, padding: '0 8px' }} title={link.href}>{link.href.replace(/^(https?:\/\/|mailto:|tel:)/, '')}</Text>
          {plainBtn(t('Link öffnen'), Open20Regular, undefined, { run: () => window.open(link.href, '_blank', 'noopener,noreferrer') })}
          {plainBtn(t('Link ändern'), LinkEdit20Regular, 'insert', { run: () => void askLink() })}
          {btn(t('Link entfernen'), LinkDismiss20Regular, setLink(null), { tone: 'remove' })}
        </>}
        {float.kind === 'image' && selImage && <>
          {[25, 50, 75, 100].map(w => <Button key={w} appearance="subtle" size="small" className={selImage.attrs.width === w ? p.s.on : undefined} style={{ minWidth: 44, height: mobile ? 40 : 32, fontWeight: 400 }} title={t('Bildbreite {n} %', { n: w })} onMouseDown={keep} onClick={run(setImage({ width: w }))}>{w} %</Button>)}
          <span className={s.sep} />
          {plainBtn(t('Bildbeschreibung'), ImageAltText20Regular, 'structure', { on: !!selImage.attrs.alt, run: () => askAlt(here) })}
          {btn(t('Bild löschen'), Delete20Regular, (st, dp) => { dp?.(st.tr.deleteSelection()); return true }, { tone: 'remove' })}
        </>}
        {float.kind === 'calc' && selCalc && <>
          {plainBtn(t('Tabelle bearbeiten'), TableCellEdit20Regular, 'calc', { run: () => setCalc({ id: selCalc.attrs.id, cell: null }) })}
          {btn(t('Tabelle löschen'), TableDismiss20Regular, (st, dp) => { dp?.(st.tr.deleteSelection()); return true }, { tone: 'remove' })}
        </>}
        {float.kind === 'value' && selValue && <>
          <Text size={200} style={{ padding: '0 8px', whiteSpace: 'nowrap' }}>{valueText(here.doc, selValue) === null ? t('Zelle gelöscht') : t('Wert aus Zelle {cell}', { cell: selValue.attrs.cell })}</Text>
          {plainBtn(t('Andere Zelle wählen'), CursorClick20Regular, 'calc', { run: () => startPick(here.selection.from) })}
          {btn(t('In Text umwandeln'), TextT20Regular, (st, dp) => { const x = valueText(st.doc, selValue); dp?.(x ? st.tr.replaceSelectionWith(schema.text(x, selValue.marks), false) : st.tr.deleteSelection()); return true }, { tone: 'structure' })}
          {btn(t('Wert löschen'), Delete20Regular, (st, dp) => { dp?.(st.tr.deleteSelection()); return true }, { tone: 'remove' })}
        </>}
        {float.kind === 'table' && <>
          {!inBand && <>{plainBtn(t('In rechnende Tabelle umwandeln'), TableCalculator20Regular, 'calc', { run: () => void convert() })}
          <span className={s.sep} /></>}
          {btn(t('Zeile darunter einfügen'), TableInsertRow20Regular, addRowAfter, { tone: 'insert' })}
          {btn(t('Spalte rechts einfügen'), TableInsertColumn20Regular, addColumnAfter, { tone: 'insert' })}
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={mergeClasses(p.s.btn, mobile && p.s.btnTouch)} icon={<ChevronDown16Regular />} title={t('Weitere Möglichkeiten')} aria-label={t('Weitere Möglichkeiten')} onMouseDown={keep} /></MenuTrigger>
            <MenuPopover><MenuList>
              <MenuItem onClick={run(addRowBefore)}>{t('Zeile darüber einfügen')}</MenuItem>
              <MenuItem onClick={run(addColumnBefore)}>{t('Spalte links einfügen')}</MenuItem>
            </MenuList></MenuPopover>
          </Menu>
          <span className={s.sep} />
          <div style={{ display: 'flex' }}>{color('fill', t('Füllfarbe'), undefined, t('Keine Füllung'), c => run(setCellAttr('bg', c))())}</div>
          <span className={s.sep} />
          {btn(t('Zeile löschen'), TableDeleteRow20Regular, deleteRow, { tone: 'remove' })}
          {btn(t('Spalte löschen'), TableDeleteColumn20Regular, deleteColumn, { tone: 'remove' })}
          {btn(t('Tabelle löschen'), TableDismiss20Regular, deleteTable, { tone: 'remove' })}
        </>}
      </div>}
      {here && <DocMenu at={menu.at} still={menu.still} onClose={menu.close} state={here} write={write} tone={tone} run={c => run(c)()} focus={toText} onClip={k => native(k)()} onPaste={() => void pasteButton()} onLink={() => void askLink()} onAlt={() => askAlt(here)}
        onComment={!inBand && featureOn('doccomments') && fits.review ? id => { setTalkNow(id); flushSync(() => setTalkOpen(true)); document.querySelector<HTMLElement>(id ? `[data-comment-id="${id}"] textarea` : '[data-comments] textarea')?.focus() } : undefined} // [feature:doccomments]
      />}
      <div className={s.foot}>
        {paged && <span>{pages === 1 ? t('1 Seite') : t('{n} Seiten', { n: pages })}</span>}
        <span title={t('{n} Zeichen', { n: count.chars })}>{count.words === 1 ? t('1 Wort') : t('{n} Wörter', { n: count.words })}</span>
        {priv && <Menu>
          <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={hidePriv ? <EyeOff20Regular /> : <Eye20Regular />} style={{ fontWeight: 400, flexShrink: 0 }} aria-label={t('Interne Spalten')}>{mobile ? undefined : hidePriv ? t('Interne Spalten ausgeblendet') : t('Interne Spalten')}</Button></MenuTrigger>
          <MenuPopover><MenuList>
            <MenuItem icon={hidePriv ? <Eye20Regular /> : <EyeOff20Regular />} onClick={() => { calcApi.current?.commit(); setCalc(null); setHidePriv(!hidePriv) }}>{hidePriv ? t('Interne Spalten einblenden') : t('Interne Spalten ausblenden')}</MenuItem>
            {write && <MenuItem icon={<DocumentCopy20Regular />} onClick={() => { calcApi.current?.commit(); void savePublicCopy(file.path, { doc: view.current!.state.doc, files: d.current.files }).then(x => setNote(t('„{name}“ angelegt', { name: x.slice(x.lastIndexOf('/') + 1) })), e => setNote(tError((e as Error).message))) }}>{t('Kopie ohne interne Spalten anlegen')}</MenuItem>}
          </MenuList></MenuPopover>
        </Menu>}
        <Text size={200} role="status" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: mobile ? 'normal' : 'nowrap', color: tokens.colorNeutralForeground1 }}>{note}</Text>
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          {pagedBtn}
          <Button size="small" appearance="subtle" icon={<Subtract20Regular />} aria-label={t('Verkleinern')} title={t('Verkleinern')} disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.1)} />
          {!mobile && <Button size="small" appearance="subtle" style={{ minWidth: 48, fontWeight: 400 }} title={t('Auf 100 % setzen')} onClick={() => setZoom(1)}>{Math.round(zoom * 100)} %</Button>}
          <Button size="small" appearance="subtle" icon={<Add20Regular />} aria-label={t('Vergrößern')} title={t('Vergrößern')} disabled={zoom >= 2} onClick={() => setZoom(zoom + 0.1)} />
        </div>
      </div>
      <WordNotesDialog list={list} onClose={() => { setList(null); if (!mobile) target()?.focus() }} />
      {pickFile && <PickFileDialog title={t('Tabelle einfügen')} accept={['.dmtable']} onPick={x => void fromFile(x)} onClose={() => setPickFile(false)} />}
      <Dialog open={!!sheets} onOpenChange={(_, x) => { if (!x.open) setSheets(null) }}>
        <DialogSurface style={dialogWidth(420)}>
          <DialogBody>
            <DialogTitle>{t('Blatt wählen')}</DialogTitle>
            <DialogContent><div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{sheets?.sheets.map(x => <Button key={x.id} appearance="subtle" style={{ justifyContent: 'flex-start' }} onClick={() => takeSheet(sheets, x.id)}>{x.name}</Button>)}</div></DialogContent>
            <DialogActions><Button onClick={() => setSheets(null)}>{t('Abbrechen')}</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={conflict} modalType="alert">
        <DialogSurface style={dialogWidth(520)}>
          <DialogBody>
            <DialogTitle>{t('Das Dokument wurde inzwischen geändert')}</DialogTitle>
            <DialogContent>{c?.shared ? t('„{name}“ wurde außerhalb dieses Dokuments gespeichert, etwa über ein verbundenes Laufwerk. Hier gibt es Änderungen aller Beteiligten, die noch nicht in der Datei stehen. Sie können als Kopie gespeichert werden. Beim Überschreiben wird der andere Stand ersetzt, beim Laden werden diese Änderungen verworfen.', { name }) : t('„{name}“ wurde an anderer Stelle gespeichert, während du es hier bearbeitet hast. Deine Änderungen können als Kopie gespeichert werden. Beim Überschreiben wird der andere Stand ersetzt, beim Laden werden deine Änderungen verworfen.', { name })}{note && <Text block className={s.bad} style={{ marginTop: 10 }}>{note}</Text>}</DialogContent>
            <DialogActions fluid>
              <Button disabled={file.answering} onClick={() => void (c ? c.useFile().catch(e => setNote(tError((e as Error).message))) : file.loadOther())}>{t('Anderen Stand laden')}</Button>
              <Button disabled={file.answering} onClick={() => void (c ? c.useShared().catch(e => setNote(tError((e as Error).message))) : file.overwrite())}>{t('Überschreiben')}</Button>
              <Button appearance="primary" disabled={file.answering} onClick={() => void copy()}>{t('Als Kopie speichern')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={lost} modalType="alert">
        <DialogSurface style={dialogWidth(520)}>
          <DialogBody>
            <DialogTitle>{t('Das Dokument lässt sich nur noch ansehen')}</DialogTitle>
            <DialogContent>{t('Das Schreibrecht für „{name}“ wurde entzogen. Deine letzten Änderungen stehen noch nicht in der Datei. Sie können als Kopie gespeichert werden. Beim Ansehen ohne Kopie gehen sie verloren.', { name })}</DialogContent>
            <DialogActions fluid>
              <Button onClick={() => void file.load()}>{t('Ohne Kopie ansehen')}</Button>
              <Button appearance="primary" onClick={() => void copy()}>{t('Als Kopie speichern')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={c?.status === 'gone' || c?.status === 'version'} modalType="alert">
        <DialogSurface style={dialogWidth(520)}>
          <DialogBody>
            <DialogTitle>{c?.status === 'version' ? t('Das Dokument ist in einer anderen Version geöffnet') : withheld ? t('Der neue Stand kann noch nicht angezeigt werden') : t('Das Dokument ist nicht mehr verfügbar')}</DialogTitle>
            <DialogContent>{c?.status === 'version' ? t('Nach dem Neuladen der Seite lässt sich „{name}“ wieder bearbeiten. Der angezeigte Stand kann als Kopie gespeichert werden.', { name }) : withheld ? tError(withheld) : t('„{name}“ wurde gelöscht, ersetzt oder ist nicht mehr freigegeben. Der angezeigte Stand kann als Kopie gespeichert werden.', { name })}</DialogContent>
            <DialogActions>
              <Button onClick={onClose}>{t('Schließen')}</Button>
              {withheld ? <Button appearance="primary" onClick={() => void file.load()}>{t('Erneut versuchen')}</Button> : <Button appearance="primary" onClick={() => void copy()}>{t('Als Kopie speichern')}</Button>}
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      {/* [feature:docpage] */}
      {setupOpen && state &&
        <PageDialog page={pageOf(state.doc)} head={headOf(state.doc)} foot={footOf(state.doc)} onOk={applySetup} onClose={() => { setSetupOpen(false); view.current?.focus() }} />}
      {/* [/feature:docpage] */}
      {/* [feature:doccomments] */}
      {talkOpen && state && featureOn('doccomments') && <DocComments comments={commentsOf(state.doc)} anchors={anchorsOf(state.doc)} write={write} canAdd={!state.selection.empty} active={talkNow}
        onAdd={x => { run(addComment(x, meName))() }} onReply={(id, x) => run(replyComment(id, x, meName))()} onDone={(id, done) => run(resolveComment(id, done))()} onDrop={id => run(removeComment(id))()} onDropReply={(id, r) => run(removeReply(id, r))()} onClose={() => { setTalkOpen(false); setTalkNow(null); view.current?.focus() }}
        onGo={a => { const v = view.current; if (!v) return; setTalkNow(a.id); v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, a.from, a.to)).scrollIntoView()) }} />}
      {/* [/feature:doccomments] */}
      {/* [feature:doctrack] */}
      {changesOpen && state && featureOn('doctrack') && <DocChanges changes={tracked} write={write} active={trackNow ? { id: trackNow.id, kind: trackNow.kind } : null}
        onGo={c => { const v = view.current; if (!v) return; v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, c.from, c.to)).scrollIntoView()) }}
        onAccept={c => run(c ? acceptChange(c.id, c.kind) : acceptAll)()} onReject={c => run(c ? rejectChange(c.id, c.kind) : rejectAll)()}
        onClose={() => { setChangesOpen(false); view.current?.focus() }} />}
      {/* [/feature:doctrack] */}
      {/* [feature:docfootnote] */}
      {/* [feature:docchart] */}
      {figAt && state && <FigureDialog kind={figAt.kind} doc={state.doc} start={figAt.pos === null ? null : (state.doc.nodeAt(figAt.pos)?.attrs as FigureAttrs | undefined) ?? null} onClose={() => { setFigAt(null); view.current?.focus() }}
        onOk={a => { run(figAt.pos === null ? insertFigure(a) : setFigure(figAt.pos, a))(); setFigAt(null) }} />}
      {/* [/feature:docchart] */}
      {noteAt && <NoteDialog text={noteAt.text} exists={noteAt.pos !== null} onClose={() => { setNoteAt(null); view.current?.focus() }}
        onOk={x => { run(noteAt.pos === null ? insertFootnote(x) : setFootnote(noteAt.pos, x))(); setNoteAt(null) }} onRemove={() => { run(removeFootnote(noteAt.pos!))(); setNoteAt(null) }} />}
      {/* [/feature:docfootnote] */}
    </div>
  )
}

/** Größe der neuen Tabelle im Raster wählen (Maus, Finger, Tastatur) */
function TablePicker({ label, icon: I, tone, onPick, more }: { label: string; icon: FluentIcon; tone: string; onPick: (rows: number, cols: number) => void; more?: React.ReactNode }) {
  const s = useStyles()
  const [open, setOpen] = useState(false), [at, setAt] = useState<[number, number]>([0, 0])
  const pickAt = (e: React.PointerEvent) => (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.dataset.cell?.split(',').map(Number) as [number, number] | undefined
  return (
    <Menu open={open} onOpenChange={(_, x) => { setOpen(x.open); setAt([0, 0]) }}>
      <MenuTrigger disableButtonEnhancement><RibbonButton icon={<I style={{ color: tone }} />} label={label} /></MenuTrigger>
      <MenuPopover>
        <div className={s.grid} onPointerMove={e => { const c = pickAt(e); if (c) setAt(c) }} onPointerUp={e => { const c = pickAt(e); if (c) { setOpen(false); onPick(...c) } }}>
          {Array.from({ length: 48 }, (_, i) => { const r = Math.floor(i / 8) + 1, c = i % 8 + 1, on = r <= at[0] && c <= at[1]
            return <button key={i} data-cell={`${r},${c}`} className={s.cell} aria-label={t(gridText(r, c), { r, c })} style={on ? { background: tone, borderColor: tone } : undefined} onFocus={() => setAt([r, c])} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setOpen(false); onPick(r, c) } }} /> })}
        </div>
        <Text block align="center" size={200} style={{ padding: '2px 0 6px' }}>{at[0] ? `${at[0]} × ${at[1]}` : t('Größe wählen')}</Text>
        {more && <MenuList>{more}</MenuList>}
      </MenuPopover>
    </Menu>)
}

// [feature:dochead]
/** Kopf- oder Fußzeile auf dem Blatt der Seitenansicht (Seitenzahlen eingesetzt) */
function BandLine({ b, at, side, left, width, n, total }: { b: { l: string; c: string; r: string }; at: number; side: 'top' | 'bottom'; left: number; width: number; n: number; total: number }) {
  return <div aria-hidden data-band-line="" style={{ position: 'absolute', left, width, [side]: at, display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 8, fontSize: 13, lineHeight: '16px', color: '#605e5c', pointerEvents: 'none', userSelect: 'none', whiteSpace: 'pre' }}>
    <span style={{ overflow: 'hidden' }}>{bandText(b.l, n, total)}</span><span>{bandText(b.c, n, total)}</span><span style={{ textAlign: 'right', overflow: 'hidden' }}>{bandText(b.r, n, total)}</span>
  </div>
}
// [/feature:dochead]
