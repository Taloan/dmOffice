// Tabelle (.dmtable) im Vollbild bearbeiten: Menüband, Blätter, Laden und Speichern um das Raster (TableGrid).
// Jede Änderung ist ein Einzelschritt (Op) und läuft über change() → run() → apply().
import { keyTip } from './keyTip'
import { KEYS, SAVE_NOW, SAVED, SAVING, UNSAVED, unsavedText } from './words.ts'
import { openInput, settleInput } from './pending'
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Spinner, Text, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { Add20Regular, ArrowDownload20Regular, ArrowLeft24Regular, ArrowRedo20Regular, ArrowUndo20Regular, ChevronDown16Regular, CloudArrowUp20Regular, CloudCheckmark20Regular, CloudOff20Regular, Delete20Regular, DocumentCsv20Regular, DocumentTable20Regular, EyeOff20Regular, Eye20Regular, Info20Regular, Rename20Regular, Save20Regular, SaveArrowRight20Regular, Subtract20Regular, type FluentIcon } from '@fluentui/react-icons'
import { DmFileIcon } from './DmFileIcon'
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { api, ApiError, q } from '../api'
import { featureOn } from '../api' // [feature:odf]
import { focusBack } from './focusBack.ts'
import { PRINT_EVENT, PrintDialog } from './PrintDialog' // [feature:officeprint]
import { SETUP_EVENT, SetupDialog, type SetupKind } from './PageSetup' // [feature:officeprint]
import { Print20Regular } from '@fluentui/react-icons' // [feature:officeprint]
import { lang, t, tError } from '../i18n'
import { askConfirm, askText, ContextMenu, useContextMenu } from '../shell/context'
import { useHistoryClose, useIsMobile } from '../shell/mobile'
import { giveLabel, giveOut } from './giveOut'
import { useApp } from '../App'
import { HiddenSheets } from './HiddenSheets'
import { nextSheet, shownSheets, startAt } from './hide.ts'
import { RibbonTabs } from '../shell/Ribbon'
import { at, boxName, clamp, readPlace, run, type Step } from './grid.ts'
import { Collab, FORMAT } from './collab.ts'
import { httpTransport, type Opened, type Transport } from './session.ts'
import { waitGet } from '../shell/waitGet'
import { type NoteList, NotesDialog } from './Notes'
import { PeopleBar } from './PeopleBar'
import { type Other, othersOf } from './people.ts'
import { emptyTable, freeName, newId, newTableText, type Link, MAX_COLS, MAX_ROWS, type Op, readTable, type Sheet, type Table, writeTable } from './table.ts'
import { boxHtml, readBox } from './doc/calc.ts' // [feature:dmdoc]
import { askComments, keepComments } from './clipShare.ts' // [feature:dmdoc]
import { TableFormulaBar, TableGrid, useTableGrid } from './TableGrid'
import { type RibbonTab, ribbonTabs, TableRibbon } from './TableRibbon'
import { OfficeTabs } from './ribbon/OfficeTabs' // [feature:officeribbon]
import { type SaveKind, SheetSaveItems, useSheetTab } from './sheetRibbon' // [feature:officeribbon]
import { useLiveValues } from './sources/LiveValues'
// [feature:tablepivot]
import { PivotDialog, type PivotResult } from './PivotDialog'
import { pivotCells } from './pivot.ts'
import { regionAt } from './rows.ts'
// [/feature:tablepivot]
import { saveDelay } from './saveTimer.ts'
import { createSave, type SaveOptions, type SaveState } from './saveCore.ts'
import { sheetJob } from './xlsx/client.ts'
import { useTableFormat } from './tabMode.ts' // [feature:tableformat]
import { type Note, XLSX_MIME } from './xlsx/notes.ts'
import { ODS_MIME } from './odf/zip.ts' // [feature:odf]
import { protectBlob, usePasswordSetting } from './pw/PasswordDialog' // [feature:officepw]
import { LockClosed20Regular } from '@fluentui/react-icons' // [feature:officepw]
useTableFormat(() => featureOn('tableformat')) // [feature:tableformat]

const useStyles = makeStyles({
  root: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground1, overscrollBehavior: 'none', outlineStyle: 'none' },
  top: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 8px', minHeight: '40px', flexShrink: 0, paddingTop: 'calc(2px + env(safe-area-inset-top, 0px))' },
  /** Beschriftungen, die in einem schmalen Fenster dem Dateinamen Platz machen */
  wide: { '@media (max-width: 1100px)': { display: 'none' } },
  few: { display: 'inline-flex', '@media (min-width: 1101px)': { display: 'none' } },
  slim: { '@media (max-width: 1100px)': { minWidth: 0, flexShrink: 0, padding: '5px 6px' } },
  // [feature:officeribbon]
  /** Reiter und „Automatisches Speichern“ in der Kopfzeile, wie im Dokument: Da ist für die Namen der Knöpfe erst später Platz */
  wideTabs: { whiteSpace: 'nowrap', '@media (max-width: 1560px)': { display: 'none' } },
  /** Der Name des Schalters bleibt für Vorleseprogramme, sein Tipp erklärt ihn */
  autoTabs: { display: 'inline-flex', flexShrink: 0, position: 'relative', '@media (max-width: 1250px)': { '& label': { position: 'absolute', width: '1px', height: '1px', padding: 0, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' } } },
  slimTabs: { flexShrink: 0, whiteSpace: 'nowrap', '@media (max-width: 1560px)': { minWidth: 0, padding: '5px 6px' } },
  // [/feature:officeribbon]
  name: { flex: '0 1 auto', minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  ribbon: { margin: '0 8px 8px', borderBottom: 'none', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow4, overflow: 'hidden' },
  modes: { marginLeft: '12px', flexShrink: 0 },
  foot: { display: 'flex', alignItems: 'center', gap: '10px', padding: '3px 8px', minHeight: '36px', flexShrink: 0, paddingBottom: 'calc(3px + env(safe-area-inset-bottom, 0px))', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  tabs: { display: 'flex', alignItems: 'center', gap: '2px', minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none', flex: '0 1 auto' },
  tab: { flexShrink: 0, fontWeight: 400, maxWidth: '200px', whiteSpace: 'nowrap' },
  tabName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  tabOn: { fontWeight: 600, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: `inset 0 2px 0 ${tokens.colorBrandForeground1}` },
  sums: { display: 'flex', gap: '14px', marginLeft: 'auto', flexShrink: 0, whiteSpace: 'nowrap', fontSize: '12px', color: tokens.colorNeutralForeground2 },
  sum: { minHeight: '30px', padding: '0 12px', border: 'none', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorNeutralBackground1, color: 'inherit', fontFamily: 'inherit', fontSize: '13px', fontWeight: 600, boxShadow: tokens.shadow2 },
  status: { fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '4px' },
  bad: { color: tokens.colorPaletteRedForeground1 },
  center: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '24px' },
})
const startZoom = () => { try { return clamp(Number(localStorage.getItem('dm.table.zoom')) || 1, 0.5, 2) } catch { return 1 } }
const importNotes = (notes: Note[]): NoteList => ({ title: t('Abweichungen zur Ausgangsdatei'), intro: t('Die Ausgangsdatei ist unverändert. In der Tabelle ist Folgendes anders:'), notes })
/** Aus einer leeren Datei machte sonst jedes Gerät ein Blatt mit eigener Id: zuerst mit festem Inhalt speichern */
const withContent = (x: Transport): Transport => ({ ...x, open: async (a): Promise<Opened> => {
  const r = await x.open(a)
  if (r.state !== 'ok' || r.text.trim() || !r.write || r.steps.length) return r
  try { await api.post('/api/files/save', { path: r.path, text: newTableText(lang, sheetName()), etag: r.etag }) } catch (e) { if (!(e instanceof ApiError && e.status === 409)) throw e }
  return x.open(a)
} })
const sheetName = () => t('table|Tabelle') + '1'

export default function TableEditor({ path: firstPath, write: allowed, onClose, openLink, notes }: { path: string; write: boolean; onClose: () => void; /** Abweichungen beim Umwandeln aus Excel oder CSV */ notes?: Note[]; /** Quelle eines verknüpften Werts öffnen */ openLink?: (link: Link) => void }) {
  const s = useStyles()
  const mobile = useIsMobile()
  const [path, setPath] = useState(firstPath)
  const name = path.slice(path.lastIndexOf('/') + 1)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [, draw] = useReducer((n: number) => n + 1, 0)
  const doc = useRef<{ table: Table; undo: Step[]; redo: Step[] }>(null as unknown as { table: Table; undo: Step[]; redo: Step[] })
  doc.current ??= { table: emptyTable(sheetName(), lang), undo: [], redo: [] }
  const { table } = doc.current
  const [zoom, zoomTo] = useState(startZoom)
  const setZoom = (z: number) => { z = clamp(Math.round(z * 10) / 10, 0.5, 2); try { localStorage.setItem('dm.table.zoom', String(z)) } catch { /* nur für diese Sitzung */ } zoomTo(z) }
  // Gemeinsam bearbeiten: Dann hält Collab den Stand, sendet jeden Schritt und schreibt die Datei. Ohne (Tresor, Server-Mounts) speichert der Editor selbst.
  const co = useRef<Collab | null>(null), write = co.current ? co.current.canEdit : allowed
  const change = (ops: Op[]): Table => {
    if (co.current) return doc.current.table = co.current.do(ops)
    const d = doc.current, r = run(d.table, ops)
    doc.current = { table: r.table, undo: [...d.undo.slice(-199), r.step], redo: [] }
    schedule(); draw()
    return r.table
  }
  const swap = (make: (t: Table) => Op[],
  ): Table => {
    if (co.current) { co.current.undo(); return doc.current.table = co.current.do(make(co.current.table)) }
    const d = doc.current, last = d.undo[d.undo.length - 1]
    if (last) doc.current = { table: run(d.table, last.back).table, undo: d.undo.slice(0, -1), redo: [] }
    return change(make(doc.current.table))
  }
  const others = useMemo(() => co.current ? othersOf(co.current.people, co.current.client, table).map(o => o.self ? { ...o, name: t('{name} (weiteres Fenster)', { name: o.name }) } : o) : [], [co.current?.people, table]) // eslint-disable-line react-hooks/exhaustive-deps
  const live = useLiveValues(table, setNote)
  const me = useApp()?.me
  const g = useTableGrid({ table, write, zoom, onOps: change, onSwap: swap, onNote: setNote, me: me?.displayName || me?.login, openLink, linkNote: live.note, linkMenu: () => live.menu(g),
    others, onSelect: sel => co.current?.select(sel),
    // [feature:dmdoc]
    html: { write: (b, share) => boxHtml(doc.current.table, g.st.current.sheet, [], b, share), read: readBox, keep: c => keepComments(String(me?.id ?? ''), c), ask: id => askComments(String(me?.id ?? ''), id) },
    // [/feature:dmdoc]
  })
  const gRef = useRef(g); gRef.current = g
  const { sheet, commit, focusGrid, sums, plain, edit, act } = g
  // [feature:tableformat]
  // Der Reiter „Tabellenentwurf“ gehört zur Tabelle der aktiven Zelle; danach geht es im Reiter davor weiter
  const [picked, setTab] = useState<RibbonTab>('start'), fixedTab = useRef<RibbonTab>('start'), inTable = !!g.tabs.now
  if (picked !== 'table') fixedTab.current = picked
  const tab = picked === 'table' && !inTable ? fixedTab.current : picked
  useEffect(() => { if (tab !== picked) setTab(tab) }, [tab, picked])
  // [feature:tableformat:else]
  // const [tab, setTab] = useState<RibbonTab>('start')
  // [/feature:tableformat]
  // [feature:officeribbon]
  // Reiter wie im Dokument; ohne Schreibrecht gibt es kein Menüband
  const shared = useSheetTab(g), tabsOn = featureOn('officeribbon'), bar = tabsOn && write ? { ...shared, zoom, setZoom } : null
  // [/feature:officeribbon]
  const back = (from: 'undo' | 'redo') => {
    commit()
    setNote(null) // Die letzte Meldung stimmt danach nicht mehr
    if (co.current) { const ops = from === 'undo' ? co.current.undo() : co.current.redo(); if (ops.length) g.showChange(ops, co.current.table); return }
    const d = doc.current, step = d[from][d[from].length - 1]
    if (!step) return
    const ops = from === 'undo' ? step.back : step.done, r = run(d.table, ops)
    doc.current = from === 'undo' ? { table: r.table, undo: d.undo.slice(0, -1), redo: [...d.redo, step] } : { table: r.table, redo: d.redo.slice(0, -1), undo: [...d.undo, { done: step.done, back: r.step.back }] }
    g.showChange(ops, r.table); schedule()
  }

  // ---------------- Laden und Speichern ----------------

  const file = useRef({ path: firstPath, live: true, /** Kennung dieser Bearbeitung */ sitting: '' })
  const [save, setSave] = useState<SaveState>('saved')
  const [answering, setAnswering] = useState(false)
  const [core] = useState(() => createSave<Table>(() => saveOpt.current, setSave, setAnswering)), { dirty } = core
  const manual = false, manualRef = useRef(manual), officeIO = undefined, saveCopies = true
  const fetchFile = async (p: string) => {
    // Erst die Angaben, dann der Inhalt: Ändert sich die Datei dazwischen, meldet es das nächste Speichern
    const info = await api.get<{ item: { etag: string } }>('/api/files/info?' + q({ path: p }))
    const text = await (await api.blob('/api/files/download?' + q({ path: p, inline: true }))).text()
    return { etag: info.item.etag, text }
  }
  /** Anderer Stand ins Raster; was dabei an Getipptem verloren geht, steht danach in der Meldung */
  const renew = (tab: Table) => { const lost = g.reset(tab); if (lost) setNote(lost) }
  /** Gemeinsam öffnen; false: an diesem Ort nicht möglich */
  const join = async (): Promise<boolean> => {
    const f = file.current
    const c: Collab = new Collab({
      transport: withContent(httpTransport(api, waitGet, FORMAT)), path: f.path, sheetName: sheetName(),
      onChange: () => { if (co.current !== c || !f.live) return; doc.current.table = c.table; if (c.path !== f.path) { f.path = c.path; setPath(c.path) } draw() },
      onRemote: ops => { if (co.current === c && f.live) { doc.current.table = c.table; gRef.current.follow(ops, c.table) } },
      onReplace: () => { if (co.current === c && f.live) { doc.current.table = c.table; setNote(gRef.current.reset(c.table) ?? t('Die Datei wurde von außen geändert und ist neu geladen')) } },
    })
    try { await c.start() }
    catch (e) {
      c.close()
      if (e instanceof ApiError) { if (e.status === 404) return false; throw e }
      throw new Error((e as Error).message === 'version' ? t('Die Tabelle stammt aus einer neueren Version von dmOffice.') : e instanceof SyntaxError || (e as Error).message === 'format' ? t('Der Inhalt der Datei kann nicht gelesen werden.') : (e as Error).message)
    }
    if (!f.live) { c.close(); return true }
    if (c.status === 'version') { c.close(); throw new Error(t('Die Tabelle ist gerade in einer anderen Version von dmOffice geöffnet. Nach dem Neuladen der Seite lässt sie sich gemeinsam bearbeiten.')) }
    co.current = c; core.closed(); doc.current = { table: c.table, undo: [], redo: [] }; renew(c.table); setReady(true)
    return true
  }
  const load = async () => {
    // Ist schon ein Stand da, bleibt er samt der Frage nach dem Konflikt stehen, bis der neue ganz geladen ist. Gemeinsam ging es
    // an diesem Ort nicht, sonst speicherte die Sitzung: nicht noch einmal versuchen, dabei verschwände die Frage
    const had = core.holds()
    if (!had) setError(null)
    co.current?.close(); co.current = null
    try {
      if (!had && await join()) return
      const f = await fetchFile(file.current.path)
      let tab: Table
      try { tab = readTable(f.text, sheetName(), lang) }
      catch (e) { throw new Error((e as Error).message === 'version' ? t('Die Tabelle stammt aus einer neueren Version von dmOffice.') : t('Der Inhalt der Datei kann nicht gelesen werden.')) }
      if (!file.current.live) return
      file.current.sitting = newId() + newId()
      doc.current = { table: tab, undo: [], redo: [] }; renew(tab)
      core.opened(f.etag, tab); setReady(true)
    } catch (e) { if (file.current.live) (had ? setNote : setError)(tError((e as Error)?.message || String(e))) }
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Speichern ohne gemeinsames Bearbeiten. Automatisches Speichern bündelt der Server zu wenigen Versionen. */
  const saveOpt = useRef<SaveOptions<Table>>(null!)
  saveOpt.current = {
    now: () => doc.current.table, same: (a, b) => a === b, write: writeTable, fetch: () => fetchFile(file.current.path),
    manual: () => manualRef.current, delay: x => saveDelay(x.since, x.now), onError: e => setNote(tError((e as Error)?.message || String(e))),
    send: async (text, etag, explicit) => (await api.post<{ etag: string }>('/api/files/save', { path: file.current.path, text, etag, sitting: file.current.sitting, explicit })).etag,
  }
  const flush = (explicit = false): Promise<boolean> => co.current ? co.current.flush(explicit) : core.flush(explicit)
  const schedule = core.changed
  const flushRef = useRef(flush); flushRef.current = flush
  const openRef = useRef(false)
  useEffect(() => {
    const f = file.current
    f.live = true; core.start()
    const hidden = () => { const off = document.visibilityState === 'hidden'; co.current?.setAway(off); if (off) { if (!manualRef.current) { commitRef.current(); void flushRef.current() } } else co.current?.retry() }
    const online = () => co.current?.retry()
    const gone = () => { co.current?.setAway(true); if (!manualRef.current) { commitRef.current(); void flushRef.current() } }
    const leave = (e: BeforeUnloadEvent) => { commitRef.current(); if (dirty() || co.current?.unsent || openRef.current) { if (!manualRef.current) void flushRef.current(); e.preventDefault() } }
    document.addEventListener('visibilitychange', hidden); window.addEventListener('beforeunload', leave); window.addEventListener('pagehide', gone); window.addEventListener('online', online)
    return () => {
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('beforeunload', leave); window.removeEventListener('pagehide', gone); window.removeEventListener('online', online)
      f.live = false; core.stop(); co.current?.close()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const saveMine = () => core.answer(async () => { try { if (co.current) await co.current.useShared(); else await core.overwrite((await fetchFile(file.current.path)).etag) } catch (e) { setNote(tError((e as Error).message)) } })
  const saveCopy = () => core.answer(async () => {
    const f = file.current, dot = f.path.toLowerCase().endsWith('.dmtable') ? f.path.length - 8 : f.path.length, tab = doc.current.table
    for (let i = 1; i < 100; i++) {
      const to = `${f.path.slice(0, dot)} (${t('Kopie')}${i > 1 ? ' ' + i : ''}).dmtable`
      try {
        const etag = (await api.post<{ etag: string }>('/api/files/save', { path: to, text: writeTable(tab), create: true })).etag
        // Wer sonst noch auf die Entscheidung wartet, arbeitet mit der geänderten Datei weiter
        if (co.current) { await co.current.useFile().catch(() => {}); f.path = to; setPath(to); await load(); return }
        f.path = to; setPath(to); core.opened(etag, tab); schedule()
        return
      } catch (e) { if (!(e instanceof ApiError && e.status === 409)) { setNote(tError((e as Error).message)); return } }
    }
  })
  const takeFile = () => core.answer(async () => { if (!co.current) { await load(); return } try { await co.current.useFile() } catch (e) { setNote(tError((e as Error).message)) } })
  /** Getipptes in die Tabelle bringen. false: Sie nimmt es nicht an und zeigt den Grund; ohne die Antwort darauf schließt und übernimmt nichts, sonst wäre die Eingabe ohne Nachfrage weg */
  const settle = () => settleInput({ commit, ask: () => g.checks.ui.ask, talk: () => g.st.current.talk, saveTalk: g.saveTalk })
  const close = async () => {
    if (!settle()) return
    const c = co.current
    if (c) {
      if (c.unsent || c.unsaved && c.canEdit) { const ok = await c.flush(); if (!ok && c.unsent && !await askConfirm(t('Änderungen nicht gespeichert'), t('Die letzten Änderungen konnten nicht gespeichert werden. Wird die Tabelle jetzt geschlossen, gehen sie verloren.'), t('Ohne Speichern schließen'))) return }
      onClose(); return
    }
    if (!write || !dirty() || await flush()) { onClose(); return }
    if (core.state() === 'conflict') return
    if (await askConfirm(t('Änderungen nicht gespeichert'), t('Die letzten Änderungen konnten nicht gespeichert werden. Wird die Tabelle jetzt geschlossen, gehen sie verloren.'), t('Ohne Speichern schließen'))) onClose()
  }
  useHistoryClose(true, () => { if (!settle()) return false; const c = co.current; if (c ? !c.unsent && !(c.unsaved && c.canEdit) : !write || !dirty()) { onClose(); return true } void close(); return false })

  const commitRef = useRef(commit); commitRef.current = commit
  // Handy: Bildschirmtastatur verkleinert nur den sichtbaren Teil der Seite - die Tabelle passt sich an
  const [vh, setVh] = useState<{ h: number; top: number } | null>(null)
  useEffect(() => {
    const v = window.visualViewport
    if (!mobile || !v) { setVh(null); return }
    const on = () => setVh(v.height < window.innerHeight - 60 && v.scale < 1.05 ? { h: v.height, top: v.offsetTop } : null)
    on(); v.addEventListener('resize', on); v.addEventListener('scroll', on)
    return () => { v.removeEventListener('resize', on); v.removeEventListener('scroll', on) }
  }, [mobile])
  useEffect(() => { if (vh && edit) g.reveal(edit.pos) }, [vh?.h]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!note) return; const id = window.setTimeout(() => setNote(null), 6000); return () => window.clearTimeout(id) }, [note])
  // [feature:officeprint]
  const [printing, setPrinting] = useState(false)
  const startPrint = () => { commit(); setPrinting(true) }
  const printRef = useRef(startPrint); printRef.current = startPrint
  useEffect(() => { if (!featureOn('officeprint')) return; const f = () => printRef.current(); window.addEventListener(PRINT_EVENT, f); return () => window.removeEventListener(PRINT_EVENT, f) }, [])
  // Der Dialog gehört zu dem Blatt, für das er aufging; ist es nicht mehr das gezeigte, schließt er
  const [setup, setSetup] = useState<{ kind: SetupKind; s: string } | null>(null)
  useEffect(() => { const f = (e: Event) => { gRef.current.commit(); setSetup({ kind: (e as CustomEvent<SetupKind>).detail, s: gRef.current.st.current.sheet }) }; window.addEventListener(SETUP_EVENT, f); return () => window.removeEventListener(SETUP_EVENT, f) }, [])
  // [/feature:officeprint]
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation() // Tasten der Dateiliste darunter gelten hier nicht
    const l = e.key.toLowerCase()
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    // Auch Tasten aus offenen Dialogen kommen hier an. Sie gelten nicht der Tabelle dahinter: Suche, Druck und Speichern bleiben zu, Rückgängig nimmt im Textfeld zurück
    const el = e.target as HTMLElement
    if (!e.currentTarget.contains(el) && el.closest('[role=dialog],[role=alertdialog],input,textarea')) { if (['p', 's', 'f', 'h'].includes(l)) e.preventDefault(); return }
    // Dasselbe gilt für die Textfelder der Leisten daneben (Kommentare, Regeln)
    if ((l === 'z' || l === 'y') && el.closest('[role=region],[role=complementary]') && el.matches('textarea,input:not([type=checkbox],[type=radio],[type=color])')) return
    if (featureOn('officeprint') && l === 'p') { e.preventDefault(); startPrint() } // [feature:officeprint]
    else if (l === 's') { e.preventDefault(); commit(); if (write) void flush(true) }
    else if (l === 'f' || l === 'h') { e.preventDefault(); g.openFind() }
    // Beim Schreiben in einer Zelle nimmt der Browser dort selbst zurück
    else if (!g.st.current.edit && write && (l === 'z' || l === 'y')) { e.preventDefault(); back(l === 'y' || e.shiftKey ? 'redo' : 'undo') }
  }

  // Blätter
  const addSheet = () => { const id = newId(); g.apply([{ t: 'addSheet', at: doc.current.table.sheets.indexOf(sheet) + 1, sheet: { id, name: nextName(), cells: {} } }], { sheet: id, sel: at(0, 0) }) }
  // [feature:tablepivot]
  const [pivot, setPivot] = useState<{ start: ReturnType<typeof regionAt> } | null>(null)
  /** Vorschlag für die Liste: die Auswahl, sonst der zusammenhängende Bereich um die Zelle */
  const openPivot = () => { commit()
    // [feature:tableformat]
    const x = g.tabs.here()
    if (x && x.head < 0) { setNote(t('Zum Zusammenfassen braucht die Tabelle eine Überschriftenzeile.')); return }
    if (x) { setPivot({ start: { ...x.box, r2: x.r2 } }); return }
    // [/feature:tableformat]
    const b = g.box, p = g.st.current.sel.a; setPivot({ start: b.r2 > b.r1 || b.c2 > b.c1 ? b : regionAt(g.vals, p.row, p.col) })
  }
  const addPivot = (r: PivotResult) => {
    setPivot(null)
    const id = newId(), cells = pivotCells(r.plan, r.words, r.nf, r.sizes)
    g.apply([{ t: 'addSheet', at: doc.current.table.sheets.indexOf(sheet) + 1, sheet: { id, name: freeName(doc.current.table, 'Pivot'), cells, cols: { 0: 180 } } }], { sheet: id, sel: at(1, 1) })
  }
  // [/feature:tablepivot]
  const nextName = () => { for (let i = doc.current.table.sheets.length + 1; ; i++) { const n = t('table|Tabelle') + i; if (freeName(doc.current.table, n) === n) return n } }
  const renameSheet = async (x: Sheet) => {
    const n = await askText(t('Blatt umbenennen'), x.name); if (n) g.apply([{ t: 'renSheet', s: x.id, name: n.slice(0, 60) }]); focusGrid() }
  /** Ein Blatt bleibt immer sichtbar */
  const leaveSheet = (x: Sheet, op: Op) => {
    const next = nextSheet(doc.current.table, x.id); if (!next) return
    if (x.id === sheet.id) g.goSheet(next.id); g.apply([op])
  }
  const dropSheet = (x: Sheet) => leaveSheet(x, { t: 'delSheet', s: x.id })
  const hideSheet = (x: Sheet) => leaveSheet(x, { t: 'state', s: x.id, v: 'hidden' })
  const away = table.sheets.filter(x => x.state), [awayOpen, setAwayOpen] = useState(false), tabMenu = useContextMenu<string>()
  const showSheets = (l: Sheet[]) => {
    commit(); g.apply(l.map(x => ({ t: 'state', s: x.id, v: null })), { sheet: l[0].id, sel: startAt(l[0]) }); if (l.length === away.length) { setAwayOpen(false); setTimeout(focusGrid, 150) } }
  const hideItem = (x: Sheet) => <>
    <MenuItem icon={<EyeOff20Regular />} disabled={shownSheets(table).length < 2} onClick={act(() => hideSheet(x))}>{t('Blatt ausblenden')}</MenuItem>
    {away.length > 0 && <MenuItem icon={<Eye20Regular />} onClick={() => setAwayOpen(true)}>{t('Ausgeblendete Blätter …')}</MenuItem>}
  </>
  const sheetMenu = (x: Sheet) => <>
    <MenuItem icon={<Rename20Regular />} onClick={() => void renameSheet(x)}>{t('Umbenennen')}</MenuItem>
    {hideItem(x)}
    <MenuItem icon={<Delete20Regular />} disabled={shownSheets(table).length < 2} onClick={act(() => dropSheet(x))}>{t('Löschen')}</MenuItem>
  </>

  // Als Excel oder CSV: in den Ordner der Tabelle oder auf das Gerät. Vorhandene Dateien bleiben.
  const [list, setList] = useState<NoteList | null>(null), [seen, setSeen] = useState<NoteList | null>(() => notes?.length ? importNotes(notes) : null), [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { if (ready) setList(seen) }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps -- erst nach dem Laden: das Raster nimmt sonst den Fokus aus dem Fenster
  const showNotes = (x: NoteList) => { setList(x); setSeen(x) }
  const pwSet = usePasswordSetting(officeIO, core.touch) // [feature:officepw]
  // [feature:odf]
  const exportAs = async (kind: 'xlsx' | 'csv', toDevice: boolean, odf = false) => {
    commit()
    const ext = odf ? '.ods' : '.xlsx', base = name.replace(/\.(dmtable|xlsx|ods)$/i, ''), many = doc.current.table.sheets.length > 1, out = kind === 'xlsx' ? base + ext : base + (many ? ' – ' + sheet.name.replace(/[\\/:*?"<>|]/g, '_') : '') + '.csv'
    setNote(null); setBusy(t('„{name}“ wird erstellt …', { name: out }))
    try {
      const r = await sheetJob(kind === 'xlsx' ? { k: odf ? 'ods' : 'xlsx', table: doc.current.table } : { k: 'csv', table: doc.current.table, sheet: sheet.id, lang })
      // [feature:officepw]
      const blob = await protectBlob(new Blob([r.data as BlobPart], { type: kind === 'xlsx' ? (odf ? ODS_MIME : XLSX_MIME) : 'text/csv' }), out, kind === 'xlsx' && featureOn('officepw') ? pwSet.password : undefined)
      // [feature:officepw:else]
      // const blob = new Blob([r.data as BlobPart], { type: kind === 'xlsx' ? (odf ? ODS_MIME : XLSX_MIME) : 'text/csv' })
      // [/feature:officepw]
      let made = out, given = ''
      if (toDevice) {
        const x = await giveOut(blob, out)
        if (!x) return
        made = x.name; given = x.text
      } else {
        const form = new FormData(); form.append('file', blob, out)
        const folder = path.slice(0, Math.max(0, path.lastIndexOf('/'))), up = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: folder, conflict: 'rename' }), form)
        made = up.files[0].path; made = made.slice(made.lastIndexOf('/') + 1)
      }
      if (file.current.live) setNote(toDevice ? given : t('„{name}“ ist im selben Ordner gespeichert', { name: made }))
      if (r.notes.length) showNotes({ title: odf ? t('Abweichungen in der OpenDocument-Datei') : t('Abweichungen in der Excel-Datei'), intro: t('In „{name}“ ist Folgendes anders als in der Tabelle:', { name: made }), notes: r.notes })
    } catch (e) { setNote(tError((e as Error)?.message || String(e))) } finally { setBusy(null) }
  }
  // [feature:odf:else]
//   const exportAs = async (kind: 'xlsx' | 'csv', toDevice: boolean) => {
//     commit()
//     const base = name.replace(/\.(dmtable|xlsx|ods)$/i, ''), many = doc.current.table.sheets.length > 1, out = kind === 'xlsx' ? base + '.xlsx' : base + (many ? ' – ' + sheet.name.replace(/[\\/:*?"<>|]/g, '_') : '') + '.csv'
//     setNote(null); setBusy(t('„{name}“ wird erstellt …', { name: out }))
//     try {
//       const r = await sheetJob(kind === 'xlsx' ? { k: 'xlsx', table: doc.current.table } : { k: 'csv', table: doc.current.table, sheet: sheet.id, lang })
//       const blob = new Blob([r.data as BlobPart], { type: kind === 'xlsx' ? XLSX_MIME : 'text/csv' })
//       let made = out, given = ''
//       if (toDevice) {
//         const x = await giveOut(blob, out)
//         if (!x) return
//         made = x.name; given = x.text
//       } else {
//         const form = new FormData(); form.append('file', blob, out)
//         const folder = path.slice(0, Math.max(0, path.lastIndexOf('/'))), up = await api.form<{ files: { path: string }[] }>('/api/files/upload?' + q({ path: folder, conflict: 'rename' }), form)
//         made = up.files[0].path; made = made.slice(made.lastIndexOf('/') + 1)
//       }
//       if (file.current.live) setNote(toDevice ? given : t('„{name}“ ist im selben Ordner gespeichert', { name: made }))
//       if (r.notes.length) showNotes({ title: t('Abweichungen in der Excel-Datei'), intro: t('In „{name}“ ist Folgendes anders als in der Tabelle:', { name: made }), notes: r.notes })
//     } catch (e) { setNote(tError((e as Error)?.message || String(e))) } finally { setBusy(null) }
//   }
  // [/feature:odf]
  // [feature:officeribbon]
  const saveKinds = (['xlsx', 'ods', 'csv'] as SaveKind[]).filter(k => k !== 'ods' || featureOn('odf'))
  const saveKind = (toDevice: boolean) => (k: SaveKind) => {
    void exportAs(k === 'csv' ? 'csv' : 'xlsx', toDevice, k === 'ods')
  }
  // [/feature:officeribbon]
  /** Fundstelle „Blatt!A1“ aus einer Meldung */
  const goTo = (place: string) => {
    const i = place.lastIndexOf('!'), to = doc.current.table.sheets.find(x => x.name === place.slice(0, i)), x = readPlace(place.slice(i + 1).split(' ')[0])
    return to && !to.state && x ? () => { g.goSheet(to.id); g.select(x, x.a); focusGrid() } : null
  }

  // Kurzes Senden nach jeder Eingabe bleibt unerwähnt
  const open = write && openInput(g.st.current, g.checks.ui.ask)
  openRef.current = open
  const unsent = !!co.current?.unsent, [slow, setSlow] = useState(false)
  useEffect(() => { if (!unsent) { setSlow(false); return } const id = window.setTimeout(() => setSlow(true), 1500); return () => window.clearTimeout(id) }, [unsent])
  const placeOf = (o: Other) => { const x = table.sheets.find(y => y.id === o.sheet); return x && o.box ? (table.sheets.length > 1 ? x.name + ' · ' : '') + boxName(o.box, o.box.c2 - o.box.c1 >= MAX_COLS - 1 ? 'row' : o.box.r2 - o.box.r1 >= MAX_ROWS - 1 ? 'col' : undefined) : null }
  const visit = (o: Other) => { if (o.sheet && o.box && !table.sheets.find(x => x.id === o.sheet)?.state) { g.goSheet(o.sheet); g.reveal({ row: o.box.r1, col: o.box.c1 }); focusGrid() } }

  const tabsRef = useRef<HTMLDivElement>(null)
  useEffect(() => { tabsRef.current?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [sheet.id, ready])

  // Neben dem Raster abgelegte Dateien: Der Browser würde sie sonst öffnen und die Tabelle verlassen
  const noDrop = (e: React.DragEvent) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'none' }

  if (error || !ready) return (
    <div className={s.root} role="dialog" aria-label={name}>
      <div className={s.top}><Button appearance="subtle" icon={<ArrowLeft24Regular />} onClick={onClose}>{t('Zurück')}</Button><Text className={s.name}>{name}</Text></div>
      <div className={s.center}>{error ? <><MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar><Button onClick={() => void load()}>{t('Erneut versuchen')}</Button></> : <Spinner label={t('Tabelle wird geladen …')} />}</div>
    </div>
  )

  const c = co.current, conflict = c ? c.status === 'conflict' && c.write : save === 'conflict'
  const saved = (busy: boolean) => { const label = t(busy ? SAVING : SAVED), I = busy ? CloudArrowUp20Regular : CloudCheckmark20Regular; return <><span className={s.wide}>{label}</span><span className={s.few} role="img" aria-label={label} title={label}><I /></span></> }
  const together = c && (c.status === 'offline' || c.tooBig || c.status === 'conflict' && !c.write
    ? <span role="status" className={mergeClasses(s.status, c.tooBig && s.bad)} title={c.tooBig ? t('Die Tabelle ist für das Speichern zu groß (höchstens 20 MB).') : c.status === 'offline' ? t('Änderungen werden übertragen, sobald die Verbindung wieder da ist.') : t('Die Datei wurde von außen geändert. Bearbeiten ist möglich, sobald entschieden ist, welcher Stand gilt.')}>{c.tooBig ? t('Nicht gespeichert') : c.status === 'offline' ? <><CloudOff20Regular />{mobile ? null : t('Keine Verbindung')}</> : t('Von außen geändert')}</span>
    : c.canEdit && <span className={s.status}>{saved(slow)}</span>)
  const status = c ? together : write && (save === 'error' || save === 'dirty'
    ? <span className={mergeClasses(s.status, save === 'error' && s.bad)}>{mobile && save !== 'error' ? null : t(unsavedText(save, manual))}
      <Tooltip content={t(SAVE_NOW) + keyTip(KEYS.save)} relationship="label"><Button size="small" appearance="subtle" icon={<Save20Regular />} onMouseDown={e => e.preventDefault()} onClick={() => { commit(); void flush(true) }} /></Tooltip></span>
    : <span className={s.status}>{save === 'conflict' ? t(UNSAVED) : saved(save === 'saving')}</span>)
  const btn = (label: string, I: FluentIcon, run_: () => void, off = false, keys?: string) => <Button appearance="subtle" icon={<I />} title={label + (keys ? keyTip(keys) : '')} aria-label={label} disabled={off} onMouseDown={e => e.preventDefault()} onClick={act(run_)} />
  const history = write && <>
    {btn(t('Rückgängig'), ArrowUndo20Regular, () => back('undo'), c ? !c.canUndo : !doc.current.undo.length, KEYS.undo)}
    {btn(t('table|Wiederholen'), ArrowRedo20Regular, () => back('redo'), c ? !c.canRedo : !doc.current.redo.length, KEYS.redo)}
  </>
  let head: { wide: string; slim: string; auto?: string } = { wide: s.wide, slim: s.slim }
  return (
    <div className={s.root} data-table-editor="" tabIndex={-1} role="dialog" aria-label={name} onKeyDown={onKey} onDragOver={noDrop} onDrop={noDrop} style={vh ? { bottom: 'auto', top: vh.top, height: vh.h } : undefined}>
      <div className={s.top} onClick={e => focusBack(e.currentTarget, focusGrid)}>
        <Button appearance="subtle" className={s.slim} icon={<ArrowLeft24Regular />} onClick={() => void close()} aria-label={t('Zurück')}>{mobile ? undefined : <span className={s.wide}>{t('Zurück')}</span>}</Button>
        {!mobile && history}
        {!mobile && <span style={{ flexShrink: 0, marginLeft: 8, display: 'flex' }}><DmFileIcon kind="sheet" size={24} /></span>}
        <Text className={s.name}>{name}</Text>
        {/* [feature:officeribbon] */}
        {bar ? !mobile && <OfficeTabs inText={bar.inText} tabs={bar.tabs} value={bar.tab} onChange={x => bar.onTab(x as typeof bar.tab)} /> : <>
        {/* [/feature:officeribbon] */}
        {/* [feature:tableformat] */}
        {!mobile && write && <div className={s.modes}><RibbonTabs tabs={ribbonTabs(inTable)} value={tab} onChange={x => setTab(x as RibbonTab)} /></div>}
        {/* [feature:tableformat:else] */}
        {/* {!mobile && write && <div className={s.modes}><RibbonTabs tabs={ribbonTabs()} value={tab} onChange={x => setTab(x as RibbonTab)} /></div>} */}
        {/* [/feature:tableformat] */}
        {/* [feature:officeribbon] */}
        </>}
        {/* [/feature:officeribbon] */}
        <span style={{ flex: 1 }} />
        <PeopleBar others={others} max={mobile ? 2 : 5} placeOf={placeOf} onGo={visit} />
        {status}
        {mobile && history}
        {live.bar(g)}
        {!write && !conflict && <Text size={200}>{t('Nur ansehen')}</Text>}
        {seen && <Button appearance="subtle" className={head.slim} icon={<Info20Regular />} onClick={() => setList(seen)} aria-label={t('Abweichungen')} title={seen.title}>{mobile ? undefined : <span className={head.wide}>{t('Abweichungen')}</span>}</Button>}
        {/* [feature:officeribbon] */}
        {/* Mit den gemeinsamen Reitern unter „Speichern als“, wie im Dokument */}
        {bar ? null : <>
        {/* [/feature:officeribbon] */}
        {featureOn('officeprint') && <Button appearance="subtle" className={s.slim} icon={<Print20Regular />} onClick={startPrint} aria-label={t('Drucken')} title={t('Drucken') + keyTip(KEYS.print)}>{mobile ? undefined : <span className={s.wide}>{t('Drucken')}</span>}</Button>} {/* [feature:officeprint] */}
        {/* [feature:officeribbon] */}
        </>}
        {/* [/feature:officeribbon] */}
        <Menu>
          <MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={head.slim} icon={busy ? <Spinner size="tiny" /> : <SaveArrowRight20Regular />} disabled={!!busy} aria-label={t('Speichern als')} title={t('Speichern als')}>{mobile ? undefined : <span className={head.wide}>{t('Speichern als')}</span>}</Button></MenuTrigger>
          <MenuPopover><MenuList>
        {/* [feature:officeribbon] */}
        {tabsOn ? <SheetSaveItems kinds={saveKinds} onSave={write && saveCopies ? saveKind(false) : undefined} onLoad={saveKind(true)}
          onPrint={bar && featureOn('officeprint') ? startPrint : undefined} // [feature:officeprint]
          onPassword={write && featureOn('officepw') ? pwSet.open : undefined} // [feature:officepw]
        /> : <>
        {/* [/feature:officeribbon] */}
            {write && saveCopies && <><MenuItem icon={<DocumentTable20Regular />} onClick={() => void exportAs('xlsx', false)}>{t('Als Excel-Datei speichern')}</MenuItem>
              <MenuItem icon={<DocumentCsv20Regular />} onClick={() => void exportAs('csv', false)}>{t('Dieses Blatt als CSV-Datei speichern')}</MenuItem>
              {featureOn('odf') && <MenuItem icon={<DocumentTable20Regular />} onClick={() => void exportAs('xlsx', false, true)}>{t('Als OpenDocument-Tabelle speichern')}</MenuItem>} {/* [feature:odf] */}
              <MenuDivider /></>}
            <MenuItem icon={<ArrowDownload20Regular />} onClick={() => void exportAs('xlsx', true)}>{giveLabel(t('Als Excel-Datei herunterladen'), t('Als Excel-Datei speichern'))}</MenuItem>
            <MenuItem icon={<ArrowDownload20Regular />} onClick={() => void exportAs('csv', true)}>{giveLabel(t('Dieses Blatt als CSV-Datei herunterladen'), t('Dieses Blatt als CSV-Datei speichern'))}</MenuItem>
            {featureOn('odf') && <MenuItem icon={<ArrowDownload20Regular />} onClick={() => void exportAs('xlsx', true, true)}>{giveLabel(t('Als OpenDocument-Tabelle herunterladen'), t('Als OpenDocument-Tabelle speichern'))}</MenuItem>} {/* [feature:odf] */}
            {write && featureOn('officepw') && <><MenuDivider /><MenuItem icon={<LockClosed20Regular />} onClick={pwSet.open}>{t('Passwort festlegen …')}</MenuItem></>} {/* [feature:officepw] */}
        {/* [feature:officeribbon] */}
        </>}
        {/* [/feature:officeribbon] */}
          </MenuList></MenuPopover>
        </Menu>
        {pwSet.dialog /* [feature:officepw] */}
        {printing && <PrintDialog table={table} values={g.values} sheet={sheet} box={g.box} file={name} onSetup={write ? ops => { g.apply(ops) } : undefined} onClose={() => { setPrinting(false); focusGrid() }} />} {/* [feature:officeprint] */}
        {setup && write && setup.s === sheet.id && <SetupDialog key={setup.kind} kind={setup.kind} sheet={sheet} file={name} onOk={ops => { if (ops.length) g.apply(ops); setSetup(null); focusGrid() }} onClose={() => { setSetup(null); focusGrid() }} />} {/* [feature:officeprint] */}
      </div>
      {/* [feature:tablepivot] */}
      {write && <TableRibbon g={g} tab={tab} onTab={setTab} onSheet={addSheet} sheetItems={hideItem(sheet)} onPivot={openPivot}
        bar={bar} // [feature:officeribbon]
      />}
      {pivot && <PivotDialog sheet={sheet} vals={g.vals} start={pivot.start} lang={doc.current.table.lang ?? 'de'} onOk={addPivot} onClose={() => { setPivot(null); focusGrid() }} />}
      {/* [feature:tablepivot:else] */}
      {/* {write && <TableRibbon g={g} tab={tab} onTab={setTab} onSheet={addSheet} sheetItems={hideItem(sheet)} />} */}
      {/* [/feature:tablepivot] */}
      <TableFormulaBar g={g} />
      <TableGrid g={g} />
      <div className={s.foot} onClick={e => focusBack(e.currentTarget, focusGrid)}>
        <div ref={tabsRef} className={s.tabs} role="tablist" onWheel={e => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY }}>
          {table.sheets.filter(x => !x.state).map(x => {
            const on = x.id === sheet.id
            const tab = <Button key={x.id} role="tab" aria-selected={on} size="small" appearance="subtle" className={mergeClasses(s.tab, on && s.tabOn)} icon={on && write ? <ChevronDown16Regular /> : undefined} iconPosition="after"
              onMouseDown={e => e.preventDefault()} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); if (write && !edit) tabMenu.open(e, x.id) }} onClick={on ? undefined : () => g.goSheet(x.id)} onDoubleClick={() => write && void renameSheet(x)} title={x.name} data-on={on || undefined}><span className={s.tabName}>{x.name}</span></Button>
            return on && write && !edit ? <Menu key={x.id}>
              <MenuTrigger disableButtonEnhancement>{tab}</MenuTrigger>
              <MenuPopover><MenuList>{sheetMenu(x)}</MenuList></MenuPopover>
            </Menu> : tab
          })}
        </div>
        {write && btn(t('Neues Blatt'), Add20Regular, addSheet)}
        {(busy || note) && <Text size={200} role="status" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: mobile ? 'normal' : 'nowrap' }}>{busy ?? note}</Text>}
        {!note && !busy && <div className={s.sums}>
          {g.filtered && <span>{t('{n} von {of} Zeilen', g.filtered)}</span>}
          {sums && (sums.n > 0 ? <>{mobile && write && sums.n > 1 ? <button type="button" data-sum="" className={s.sum} title={t('Ergebnis ablegen')} onClick={act(() => g.startTotal())}>Σ {plain(sums.sum)}</button> : <span>{t('table|Summe')}: {plain(sums.sum)}</span>}{!mobile && <><span>{t('Mittelwert')}: {plain(sums.sum / sums.n)}</span><span>{t('table|Anzahl')}: {sums.count}</span></>}</> : <span>{t('table|Anzahl')}: {sums.count}</span>)}
        </div>}
        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          <Button size="small" appearance="subtle" icon={<Subtract20Regular />} aria-label={t('Verkleinern')} title={t('Verkleinern')} disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.1)} />
          {!mobile && <Button size="small" appearance="subtle" style={{ minWidth: 48, fontWeight: 400 }} title={t('Auf 100 % setzen')} onClick={() => setZoom(1)}>{Math.round(zoom * 100)} %</Button>}
          <Button size="small" appearance="subtle" icon={<Add20Regular />} aria-label={t('Vergrößern')} title={t('Vergrößern')} disabled={zoom >= 2} onClick={() => setZoom(zoom + 0.1)} />
        </div>
      </div>
      <ContextMenu at={tabMenu.ctx?.at} onClose={tabMenu.close}>{(x => x && sheetMenu(x))(table.sheets.find(x => x.id === tabMenu.ctx?.data))}</ContextMenu>
      {awayOpen && away.length > 0 && <HiddenSheets sheets={away} onShow={showSheets} onClose={() => { setAwayOpen(false); setTimeout(focusGrid, 150) }} />}
      <NotesDialog list={list} onClose={() => { setList(null); focusGrid() }} onCell={goTo} />
      <Dialog open={conflict} modalType="alert">
        <DialogSurface style={dialogWidth(520)}>
          <DialogBody>
            <DialogTitle>{t('Die Tabelle wurde inzwischen geändert')}</DialogTitle>
            <DialogContent>{c?.shared ? t('„{name}“ wurde außerhalb dieser Tabelle gespeichert, etwa über ein verbundenes Laufwerk. Hier gibt es Änderungen aller Beteiligten, die noch nicht in der Datei stehen. Sie können als Kopie gespeichert werden. Beim Überschreiben wird der andere Stand ersetzt, beim Laden werden diese Änderungen verworfen.', { name }) : t('„{name}“ wurde an anderer Stelle gespeichert, während du sie hier bearbeitet hast. Deine Änderungen können als Kopie gespeichert werden. Beim Überschreiben wird der andere Stand ersetzt, beim Laden werden deine Änderungen verworfen.', { name })}{note && <Text block className={s.bad} style={{ marginTop: 10 }}>{note}</Text>}</DialogContent>
            <DialogActions fluid>
              <Button disabled={answering} onClick={() => void takeFile()}>{t('Anderen Stand laden')}</Button>
              <Button disabled={answering} onClick={() => void saveMine()}>{t('Überschreiben')}</Button>
              <Button appearance="primary" disabled={answering} onClick={() => void saveCopy()}>{t('Als Kopie speichern')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={c?.status === 'gone' || c?.status === 'version'} modalType="alert">
        <DialogSurface style={dialogWidth(520)}>
          <DialogBody>
            <DialogTitle>{c?.status === 'gone' ? t('Die Tabelle ist nicht mehr verfügbar') : t('Die Tabelle ist in einer anderen Version geöffnet')}</DialogTitle>
            <DialogContent>{c?.status === 'gone' ? t('„{name}“ wurde gelöscht, ersetzt oder ist nicht mehr freigegeben. Der angezeigte Stand kann als Kopie gespeichert werden.', { name }) : t('Nach dem Neuladen der Seite lässt sich „{name}“ wieder bearbeiten. Der angezeigte Stand kann als Kopie gespeichert werden.', { name })}</DialogContent>
            <DialogActions>
              <Button onClick={onClose}>{t('Schließen')}</Button>
              <Button appearance="primary" onClick={() => void saveCopy()}>{t('Als Kopie speichern')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  )
}
