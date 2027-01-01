// [feature:pdfedit]
// PDF-Editor im Vollbild: lesen, Text markieren/kopieren/suchen, Anmerkungen setzen, Formulare ausfüllen, Seiten verwalten, speichern und drucken.
// Aufbau wie Dokument und Tabelle: Kopfzeile, Reiter mit Menüband, Arbeitsbereich. Gearbeitet wird auf einer Liste von Seiten (model.ts);
// geschrieben wird erst beim Speichern, Drucken oder Auszug (write.ts), die Datei bleibt bis dahin unverändert.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Radio, RadioGroup, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowLeft24Regular, ArrowRedo20Regular, ArrowRotateClockwise24Regular, ArrowRotateCounterclockwise24Regular, ArrowUndo20Regular, Cursor24Regular, Comment24Regular, Copy24Regular, Delete24Regular, DocumentAdd24Regular, DocumentArrowRight24Regular, FullScreenMaximize24Regular, Highlight24Regular, Pen24Regular, Print24Regular, Save24Regular, Search24Regular, TextT24Regular, TextStrikethrough24Regular, TextUnderline24Regular, ZoomIn24Regular, ZoomOut24Regular, DocumentMultiple24Regular, ColorFill24Regular, ChevronUp20Regular, ChevronDown20Regular, Dismiss20Regular, SelectAllOn24Regular } from '@fluentui/react-icons'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useApp } from '../App'
import { PickFileDialog } from '../files/PickFileDialog'
import { t } from '../i18n'
import { DmFileIcon } from '../office/DmFileIcon'
import { CloseDialog } from '../office/CloseDialog'
import { Ribbon, RibbonButton, RibbonDivider, RibbonTabs } from '../shell/Ribbon'
// [feature:ribbongroups]
import { RibbonDisplayMenu, RibbonFrame } from '../shell/Ribbon'
import { RibbonArea, RibbonEditorAction } from '../shell/RibbonCustomization'
import { useRibbonGroups } from '../shell/RibbonGroups'
// [/feature:ribbongroups]
import { useHistoryClose } from '../shell/mobile'
import { type PDFDocumentProxy, openPdf, textOf } from './engine'
import { History, type OnFile, sameFile } from './history.ts'
import { brokenPdf } from './errors.ts'
import { steadySelection } from './selectText.ts'
import { ApiError } from '../api'
import { ablageIO, type PdfIO, readFile } from './io'
import { sealedIO } from './sealed' // [feature:pdfprotect]
import { isEncrypted } from '../tresor/paths.ts' // [feature:pdfprotect]
import { type Annot, appendPages, findInItems, isSigned, type Hit, initialPages, isUntouched, movePages, newId, PALETTE, type PageRef, parseRange, removePages, rotatePages, type TextItem } from './model.ts'
import { type Dim, type NewAnnot, PageView, PDF_CSS, type Pick, selectionMarks, type Tool, turned } from './PageView'
import { printPdf } from './print'
import { Thumbs } from './Thumbs'
import { applyEdits } from './write.ts'
// [feature:pdfview]
import { ArrowMaximize24Regular, Attach24Regular, BookmarkMultiple24Regular, BookOpen24Regular, CommentMultiple24Regular, DocumentOnePage24Regular, PageFit24Regular, TextBulletListLtr24Regular } from '@fluentui/react-icons'
import { type Attachment, annotsOfFile, attachmentsOf, destOf, pdfOutlineOf } from './engine'
import { isSideTab, SidePanel, ViewBar } from './Sidebar'
import { type FileAnnot, type Layout, type OutlineNode, annotRows, dropMissing, fitPage, fromRaw, PERCENTS, pctOf, scaleOf, shownPages, stepPage, turnView } from './view.ts'
// [/feature:pdfview]
// [feature:pdfannot2]
import { ArrowUpRight24Regular, Certificate24Regular, Circle24Regular, Eraser24Regular, Eye24Regular, EyeOff24Regular, Hexagon24Regular, ImageAdd24Regular, Layer24Regular, Line24Regular, Rename24Regular, Shapes24Regular, Signature24Regular, Square24Regular, TextFont24Regular } from '@fluentui/react-icons'
import { usePrefs } from '../prefs'
import { type Picture, pictureOf, SignDialog, StampImageDialog } from './sign'
import { eraseInk, growRect, type Pending, STAMPS } from './shapes.ts'
// [/feature:pdfannot2]
// [feature:pdfpages2]
import { ArrowSwap24Regular, Crop24Regular, DocumentCopy24Regular, DocumentHeader24Regular, DocumentPageBreak24Regular, LayerDiagonal24Regular, Merge24Regular, NumberSymbol24Regular, PaintBucket24Regular, ResizeLarge24Regular, SplitVertical24Regular } from '@fluentui/react-icons'
import { featureOn } from '../api'
import { type Dlg, Pages2Dialogs } from './Pages2Dialogs'
import { blankPdf, duplicateRefs, insertRefs, replaceRefs, transform } from './pages2.ts'
// [/feature:pdfpages2]
// [feature:pdfprotect]
import { Broom24Regular, DocumentLock24Regular, DocumentCheckmark24Regular, Info24Regular, LockOpen24Regular, ScanText24Regular, SquareHint24Regular } from '@fluentui/react-icons'
import { featureOn as switchOn } from '../api'
import { SetPasswordDialog, usePasswordAsk } from '../office/pw/PasswordDialog'
import { PwError } from '../office/pw/errors.ts'
import type { Protection } from './crypt.ts'
import type { CleanKey } from './clean.ts'
import { pdfaLabel } from './archive.ts' // [feature:pdfarchive]
import { ApplyDialog, CLEAN_DEFAULT, CleanDialog, PropsDialog, protText, SealError, SIGNED } from './ProtectDialogs'
import { selectionRuns } from './PageView'
import { hitRuns, type Run, runRects } from './redactMarks.ts'
// [/feature:pdfprotect]
// [feature:pdfconvert]
import { ArrowMinimize24Regular, DocumentTextExtract24Regular, Image24Regular, ImageMultiple24Regular, LayoutColumnTwo24Regular, Ruler24Regular, TextDescription24Regular } from '@fluentui/react-icons'
import type { ConvDlg, DocTarget, SaveHost } from './ConvertDialogs'
// [/feature:pdfconvert]

interface St { pages: PageRef[]; annots: Annot[]; forms: Record<string, string | boolean> }
type HitX = Hit & { id: string }
/** Ein Stand in der Reihe für Rückgängig (history.ts) */
interface Step extends OnFile {
  st: St
  outline: OutlineNode[] | null; outlineDirty: boolean // [feature:pdfview]
}
// [feature:pdfview]
const STEPS = PERCENTS.map(scaleOf)
const pct = pctOf
// [feature:pdfview:else]
// const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]
// const pct = (x: number) => Math.round(x * 100)
// [/feature:pdfview]
const MARK_TOOLS: Tool[] = ['highlight', 'underline', 'strike']
// [feature:pdfannot2]
const SHAPE_ITEMS: [Tool, string, JSX.Element][] = [['line', t('Linie'), <Line24Regular />], ['arrow', t('Pfeil'), <ArrowUpRight24Regular />], ['rect', t('Rechteck'), <Square24Regular />], ['ellipse', t('Ellipse'), <Circle24Regular />], ['polygon', t('Polygon'), <Hexagon24Regular />]]
const STAMP_NAMES: Record<string, () => string> = { approved: () => t('Genehmigt'), draft: () => t('stempel|Entwurf'), confidential: () => t('Vertraulich'), done: () => t('Erledigt') }
// [/feature:pdfannot2]

const useStyles = makeStyles({
  root: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground1, overscrollBehavior: 'none', outlineStyle: 'none' },
  top: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 8px', minHeight: '40px', flexShrink: 0, paddingTop: 'calc(2px + env(safe-area-inset-top, 0px))' },
  name: { flex: '0 1 auto', minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  status: { fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap', flexShrink: 0 },
  // [feature:pdfarchive]
  // Breit in der Kopfzeile, schmal über dem unteren Rand der Seite: Beim Ausblenden verschiebt sich nichts
  kept: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexShrink: 1,
    '@media (max-width: 900px)': { position: 'fixed', zIndex: 5, left: '12px', right: '12px', bottom: 'calc(56px + env(safe-area-inset-bottom, 0px))', padding: '8px 8px 8px 12px', backgroundColor: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusXLarge, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}`, justifyContent: 'space-between' } },
  keptText: { fontSize: '12px', lineHeight: '16px', color: tokens.colorNeutralForeground2, minWidth: 0 },
  // [/feature:pdfarchive]
  body: { flex: 1, minHeight: 0, display: 'flex' },
  scroll: { flex: 1, minWidth: 0, overflow: 'auto', padding: '12px 12px 40px', position: 'relative' },
  center: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '24px' },
  side: { width: '280px', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px', backgroundColor: tokens.colorNeutralBackground2, borderRight: `1px solid ${tokens.colorNeutralStroke2}`, overflow: 'hidden' },
  hits: { flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px' },
  hit: { textAlign: 'left', border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: '13px', padding: '4px 6px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  hitOn: { backgroundColor: tokens.colorBrandBackground2 },
  swatch: { width: '18px', height: '18px', borderRadius: '9px', padding: 0, cursor: 'pointer' },
  bar: { position: 'fixed', zIndex: 1100, display: 'flex', gap: '2px', padding: '2px', backgroundColor: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusXLarge, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}` },
})

// [feature:pdfprotect]
export default function PdfEditor({ path, name, write: mayWrite, io: given, onClose: closeHost,
  docTarget, // [feature:pdfconvert]
  host, // [feature:pdfconvert]
}: {
  docTarget?: DocTarget // [feature:pdfconvert]
  host?: SaveHost // [feature:pdfconvert]
// [feature:pdfprotect:else]
// export default function PdfEditor({ path, name, write, io: given, onClose: closeHost }: {
// [/feature:pdfprotect]
   path: string; name: string; write: boolean; io?: PdfIO; onClose: () => void }) {
  // [feature:pdfconvert]
  /** Nach dem Schließen statt der Dateiliste zu öffnen: das umgewandelte Dokument */
  const openNext = useRef<(() => void) | null>(null)
  const onClose = () => { const next = openNext.current; openNext.current = null; if (next) next(); else closeHost() }
  const [convDlg, setConvDlg] = useState<ConvDlg | null>(null)
  /** Erst auf Klick geladen: Schlägt das fehl (kein Netz, Server aktualisiert), bleibt der Editor mit allen Änderungen stehen */
  const convUi = useRef<typeof import('./ConvertDialogs').default | null>(null)
  /** Ein Dialog rechnet gerade */
  const working = useRef(false)
  // [feature:pdfconvert:else]
  // const onClose = closeHost
  // [/feature:pdfconvert]
  // [feature:pdfprotect]
  /** Schutz der Datei: übernommen (gleiche Passwörter und Rechte) oder neu gesetzt; null: ungeschützt */
  const lock = useRef<{ prot: Protection } | { password: string } | null>(null)
  const [locking, setLocking] = useState(''), [limited, setLimited] = useState(false)
  const sealed = useRef<Uint8Array | null>(null)
  const io = useMemo<PdfIO>(() => {
    const raw = given ?? ablageIO(path)
    if (!switchOn('pdfprotect')) return raw
    // Der Editor arbeitet mit der entschlüsselten Datei; jede PDF, die er schreibt, bekommt den Schutz wieder. Andere Dateien (file) bleiben ungeschützt; darauf weisen die Dialoge zum Umwandeln hin
    const seal = async (d: Uint8Array) => { const k = lock.current; if (!k) return d; const c = await import('./crypt.ts'); return (async () => 'prot' in k ? c.reencryptPdf(d, k.prot) : c.encryptPdf(d, k.password))().catch(e => { throw e instanceof PwError && e.code === 'broken' ? new SealError() : e }) }
    return sealedIO(raw, seal)
  }, [given, path])
  const { ask, dialog: askDialog } = usePasswordAsk(name)
  /** Entschlüsselt eine geschützte PDF; fragt nach dem Passwort, wenn sie sich ohne nicht öffnen lässt. null: abgebrochen */
  const open = useCallback(async (d: Uint8Array, file?: string): Promise<{ data: Uint8Array; prot?: Protection } | null> => {
    if (!switchOn('pdfprotect')) return { data: d }
    const c = await import('./crypt.ts')
    if (!c.isEncrypted(d)) return { data: d }
    for (let pw: string | null = '', wrong = false; ; wrong = true) {
      try { return await c.decryptPdf(d, pw) } catch (e) { if (!(e instanceof PwError && e.code === 'wrong')) throw e }
      pw = await ask(wrong, file)
      if (pw === null) return null
    }
  }, [ask])
  // [feature:pdfprotect:else]
  // const io = useMemo(() => given ?? ablageIO(path), [given, path])
  // [/feature:pdfprotect]
  // [feature:pdfprotect]
  /** Die bisherige Datei bleibt unter den Versionen erhalten; im Tresor gibt es keine Versionen */
  const versions = !!io.stored && !isEncrypted(path)
  // Der Verfasser hat das Ändern gesperrt: nur ansehen, bis das Berechtigungspasswort eingegeben ist
  // [feature:pdfarchive]
  /** PDF/A (Stufe) oder digital signiert ('signed'): zunächst nur ansehen, bis „Bearbeiten“ gewählt ist. Gilt je Öffnen */
  const [kept, setKept] = useState('')
  const write = mayWrite && !limited && !kept
  // [feature:pdfarchive:else]
  // const write = mayWrite && !limited
  // [/feature:pdfarchive]
  // [/feature:pdfprotect]
  const s = useStyles()
  const { me } = useApp()
  const [load, setLoad] = useState<'load' | 'ok' | string>('load')
  const [docs, setDocs] = useState<PDFDocumentProxy[]>([])
  const [dims, setDims] = useState<Dim[][]>([])
  const files = useRef<{ base: Uint8Array; others: Uint8Array[]; etag: string }>({ base: new Uint8Array(), others: [], etag: '' })
  const [st, setSt] = useState<St>({ pages: [], annots: [], forms: {} })
  const stRef = useRef(st)
  const hist = useRef(new History<Step>())
  const [saved, setSaved] = useState<St | null>(null)
  const [baseDirty, setBaseDirty] = useState(false)
  const [status, setStatus] = useState('')
  /** Eine neue Datei liegt neben der PDF oder im gewählten Ordner: Statuszeile und, in der Ablage, die Meldung mit dem Speicherort */
  const savedAs = (n: string, folder?: string) => {
    setStatus(t('Gespeichert als {name}', { name: n }))
    // [feature:pdfconvert]
    const dir = folder ?? path.slice(0, Math.max(0, path.lastIndexOf('/')))
    // Die Befehle der Meldung verlassen den Editor auf demselben Weg wie „Zurück“: Bei Ungespeichertem fragt er erst nach
    if (io.stored) host?.saved(dir ? `${dir}/${n}` : n, then => { if (wait()) return; openNext.current = then; void close() })
    // [/feature:pdfconvert]
  }
  const [busy, showBusy] = useState<string | null>(null), busyRef = useRef<string | null>(null)
  /** Der Ref gilt sofort: Nach dem Schwärzen wird gespeichert, bevor neu gezeichnet ist */
  const setBusy = useCallback((v: string | null) => { busyRef.current = v; showBusy(v) }, [])
  /** Während Speichern und Umbauen gesperrt: Der Stand wird danach durch den geschriebenen ersetzt, eine Änderung dazwischen ginge verloren */
  const locked = useRef(false)
  const saving = useRef<Promise<boolean> | null>(null)
  const [tab, setTab] = useState('start')
  const [tool, setTool] = useState<Tool>('select')
  const [color, setColor] = useState(PALETTE[0])
  const [inkWidth, setInkWidth] = useState(2)
  const [zoom, setZoom] = useState<'fit' | 'page' | number>('fit')
  const [width, setWidth] = useState(900)
  const [cur, setCur] = useState(0)
  const [side, setSide] = useState<'pages' | 'search' | 'marks' | 'notes' | 'files' | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<Pick | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<HitX[]>([])
  const [hitNo, setHitNo] = useState(-1)
  const [leave, setLeave] = useState(false)
  const [conflict, setConflict] = useState(false), [missing, setMissing] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [appending, setAppending] = useState(false)
  const [bar, setBar] = useState<{ x: number; y: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null), searchBox = useRef<HTMLInputElement>(null), root = useRef<HTMLDivElement>(null)
  const texts = useRef(new WeakMap<PDFDocumentProxy, Map<number, TextItem[]>>())
  // [feature:pdfview]
  const [layout, setLayout] = useState<Layout>('cont')
  const [viewRot, setViewRot] = useState(0)
  const [height, setHeight] = useState(700)
  const [outline, setOutline] = useState<OutlineNode[] | null>(null)
  const [outlineDirty, setOutlineDirty] = useState(false)
  const [fileNotes, setFileNotes] = useState<FileAnnot[]>([])
  const [attach, setAttach] = useState<Attachment[] | null>(null)
  const layoutRef = useRef(layout), outlineRef = useRef(outline), outlineDirtyRef = useRef(outlineDirty)
  layoutRef.current = layout; outlineRef.current = outline; outlineDirtyRef.current = outlineDirty
  const cols = layout === 'double' ? 2 : 1
  // [feature:pdfview:else]
  // const viewRot = 0
  // const cols = 1
  // [/feature:pdfview]
  // [feature:pdfannot2]
  const [fill, setFill] = useState<string | null>(null)
  const [pend, setPend] = useState<Pending | null>(null)
  const [hideAnn, setHideAnn] = useState(false)
  const [signDlg, setSignDlg] = useState<'sign' | 'initials' | null>(null)
  const [stampDlg, setStampDlg] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)
  const { prefs, update: setPrefs } = usePrefs()
  const groups = useRibbonGroups() // [feature:ribbongroups]
  // [/feature:pdfannot2]
  // [feature:pdfview]
  const dirty = baseDirty || outlineDirty || (saved !== null && st !== saved)
  // [feature:pdfview:else]
  // const dirty = baseDirty || (saved !== null && st !== saved)
  // [/feature:pdfview]
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  useEffect(() => root.current ? steadySelection(root.current) : undefined, [load])
  // [feature:pdfpages2]
  const [dlg, setDlg] = useState<Dlg | null>(null)
  // [/feature:pdfpages2]

  // ---- Laden ----
  const dimsOf = useCallback(async (doc: PDFDocumentProxy) => {
    const out: Dim[] = []
    for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i), v = pg.getViewport({ scale: 1 }); out.push({ w: v.width, h: v.height }) }
    return out
  }, [])
  const adopt = useCallback((s0: St) => { stRef.current = s0; setSt(s0) }, [])
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const f = await io.read()
        // [feature:pdfprotect]
        const got = await open(f.data)
        if (!got) { if (alive) onClose(); return }
        if (got.prot) { sealed.current = f.data; lock.current = { prot: got.prot }; setLocking(got.prot.method); setLimited(!got.prot.modify && !got.prot.owner) }
        f.data = got.data
        const original = sealed.current ?? f.data // [feature:pdfarchive]
        // [/feature:pdfprotect]
        const doc = await openPdf(f.data)
        // [feature:pdfarchive]
        // Vor dem ersten Zeichnen, damit die Bearbeitung gar nicht erst angeboten wird; unlesbare Metadaten gelten als keine Kennzeichnung
        const keep = !switchOn('pdfarchive') ? '' : isSigned(original) ? 'signed' : pdfaLabel(await doc.getMetadata().then(m => m.metadata?.getRaw() as string | undefined, () => ''))
        // [/feature:pdfarchive]
        if (!alive) { void doc.destroy(); return }
        setKept(keep) // [feature:pdfarchive]
        files.current = { base: f.data, others: [], etag: f.etag }
        const first = await doc.getPage(1), v = first.getViewport({ scale: 1 })
        setDocs([doc]); setDims([[{ w: v.width, h: v.height }]])
        const init: St = { pages: initialPages(doc.numPages), annots: [], forms: {} }
        adopt(init); hist.current.clear(); setSaved(init); setLoad('ok')
        void dimsOf(doc).then(d => { if (alive) setDims(x => [d, ...x.slice(1)]) })
      } catch (e) {
        // [feature:pdfprotect]
        if (alive && e instanceof PwError) { setLoad(msg(e)); return }
        // [/feature:pdfprotect]
        if (alive) setLoad((e as Error).name === 'PasswordException' ? t('Die PDF ist mit einem Passwort geschützt.') : t('Die PDF lässt sich nicht öffnen.'))
      }
    })()
    return () => { alive = false }
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { docsRef.current.forEach(d => void d.destroy()) }, [])
  const docsRef = useRef<PDFDocumentProxy[]>([])
  docsRef.current = docs
  // [feature:pdfview]
  // Lesezeichen, Anmerkungen und Dateianhänge der Datei (neu geladen, wenn die Datei neu aufgebaut wurde)
  useEffect(() => {
    const d = docs[0]
    if (!d || load !== 'ok') return
    let alive = true
    void annotsOfFile(d).then(async x => { const top = await attachmentsOf(d); if (alive) { setFileNotes(x.list); setAttach([...top, ...x.files]) } })
    if (outlineRef.current === null) void pdfOutlineOf(d).then(raw => { 
      if (!alive || outlineRef.current !== null) return
      const read = fromRaw(raw, n => stRef.current.pages.find(r => r.doc === 0 && r.page === n)?.id ?? null)
      setOutline(read)
      // Schritte aus der Zeit davor kennen die Lesezeichen noch nicht; Rückgängig nähme sie sonst weg
      hist.current.patch(files.current.base, s => s.outline ? s : { ...s, outline: read })
    })
    return () => { alive = false }
  }, [docs, load])
  // [/feature:pdfview]

  // ---- Änderungen mit Rückgängig ----
  // Eine Reihe für alles (history.ts): Anmerkungen, Seiten, Felder, Lesezeichen und Änderungen am Inhalt der Datei
  const now = (): Step => ({
    base: files.current.base, others: files.current.others, st: stRef.current,
    outline: outlineRef.current, outlineDirty: outlineDirtyRef.current, // [feature:pdfview]
  })
  const commit = useCallback((fn: (s0: St) => St) => {
    if (locked.current) return
    const cur0 = stRef.current, next = fn(cur0)
    if (next === cur0) return
    hist.current.push(now())
    adopt(next); setStatus('')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const travel = async (back: boolean) => {
    if (locked.current) return
    setStatus('')
    const h = hist.current, to = h.peek(back)
    if (!to) return
    const show = () => {
      h.step(back, now())
      adopt(to.st); setPicked(null)
      // [feature:pdfview]
      outlineRef.current = to.outline; outlineDirtyRef.current = to.outlineDirty
      setOutline(to.outline); setOutlineDirty(to.outlineDirty)
      // [/feature:pdfview]
    }
    if (sameFile(files.current, to)) { show(); return }
    // Der Stand baut auf einer früheren Datei auf (vor dem Speichern, vor einer Änderung am Inhalt)
    locked.current = true
    setBusy(t('Wird bearbeitet …'))
    try {
      const list = await Promise.all([to.base, ...to.others].map(b => openPdf(b))), sizes = await Promise.all(list.map(dimsOf)), old = docsRef.current
      show()
      files.current = { ...files.current, base: to.base, others: to.others }
      setDocs(list); setDims(sizes); setBaseDirty(true)
      window.setTimeout(() => old.forEach(d => void d.destroy()), 1000)
    } catch (e) { setStatus(msg(e)) } finally { locked.current = false; setBusy(null) }
  }
  const undo = () => void travel(true), redo = () => void travel(false)
  const add = (page: string, a: NewAnnot) => {
    const id = newId(); commit(x => ({ ...x, annots: [...x.annots, { ...a, id, page, at: Date.now() } as unknown as Annot] }))
    if (tool === 'place') { setTool('select'); setPend(null) } // [feature:pdfannot2]
    return id
  }
  const change = (id: string, patch: Partial<Annot>) => commit(x => ({ ...x, annots: x.annots.map(a => a.id === id ? { ...a, ...grow(a, patch) } as Annot : a) }))
  const setForm = (n: string, v: string | boolean) => commit(x => ({ ...x, forms: { ...x.forms, [n]: v } }))

  // ---- Maße und Zoom ----
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth)
      setHeight(el.clientHeight) // [feature:pdfview]
    })
    ro.observe(el); setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [load])
  const dimOf = (r: PageRef): Dim => dims[r.doc]?.[r.page] ?? dims[0]?.[0] ?? { w: 595, h: 842 }
  const widest = useMemo(() => Math.max(1, ...st.pages.map(r => turned(dimOf(r), r.rot + viewRot).w)), [st.pages, dims, viewRot]) // eslint-disable-line react-hooks/exhaustive-deps
  const fit = Math.max(0.3, Math.min(1.5, (width - 28) / (widest * cols)))
  // [feature:pdfview]
  const tallest = Math.max(1, ...st.pages.map(r => turned(dimOf(r), r.rot + viewRot).h))
  const pageFit = fitPage(width, height, widest * cols, tallest)
  // [feature:pdfview:else]
  // const pageFit = fit
  // [/feature:pdfview]
  const scale = zoom === 'fit' ? fit : zoom === 'page' ? pageFit : zoom
  const keep = useRef(0)
  keep.current = scroller.current && scroller.current.scrollHeight ? scroller.current.scrollTop / scroller.current.scrollHeight : 0
  const lastScale = useRef(scale)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && lastScale.current !== scale) el.scrollTop = keep.current * el.scrollHeight
    lastScale.current = scale
  }, [scale])
  const stepZoom = (d: number) => {
    const now = scale, to = d > 0 ? STEPS.find(x => x > now + 0.01) ?? STEPS[STEPS.length - 1] : [...STEPS].reverse().find(x => x < now - 0.01) ?? STEPS[0]
    setZoom(to)
  }

  // ---- Navigation ----
  const pageEl = (id: string) => scroller.current?.querySelector<HTMLElement>(`[data-page="${id}"]`) ?? null
  const goPage = (i: number, extra = 0) => {
    if (layoutRef.current !== 'cont') { setCur(i); if (scroller.current) scroller.current.scrollTop = 0; return } // [feature:pdfview]
    const el = pages()[i] && pageEl(pages()[i].id), sc = scroller.current
    if (!el || !sc) return
    sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 12 + extra
  }
  const pages = () => stRef.current.pages
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    let raf = 0
    const on = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const line = sc.getBoundingClientRect().top + sc.clientHeight / 3
        if (layoutRef.current !== 'cont') return // [feature:pdfview]
        let at = 0
        stRef.current.pages.forEach((r, i) => { const el = pageEl(r.id); if (el && el.getBoundingClientRect().top <= line) at = i })
        setCur(at)
      })
    }
    sc.addEventListener('scroll', on, { passive: true })
    return () => { sc.removeEventListener('scroll', on); cancelAnimationFrame(raf) }
  }, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  // [feature:pdfview]
  const goTo = (i: number) => { const k = Math.max(0, Math.min(stRef.current.pages.length - 1, i)); setCur(k); goPage(k) }
  useEffect(() => { if (layout === 'cont') goPage(cur) }, [layout]) // eslint-disable-line react-hooks/exhaustive-deps
  const goDest = async (dest: unknown) => {
    const d = docs[0] && await destOf(docs[0], dest)
    const i = d ? stRef.current.pages.findIndex(r => r.doc === 0 && r.page === d.page) : -1
    if (i >= 0) goTo(i)
  }
  const goMark = (n: OutlineNode) => {
    const i = n.page ? stRef.current.pages.findIndex(r => r.id === n.page) : -1
    if (i >= 0) goTo(i)
    else if (n.url && /^https?:/i.test(n.url)) window.open(n.url, '_blank', 'noopener,noreferrer')
  }
  const goRow = (row: { src: 'mine' | 'file'; id: string; pageIdx: number }) => {
    goTo(row.pageIdx)
    const r = stRef.current.pages[row.pageIdx]
    pick(row.src === 'mine' ? { kind: 'mine', id: row.id } : { kind: 'file', id: row.id, page: r.page })
  }
  /** quiet: nur auf- oder zugeklappt, das ist kein Schritt für Rückgängig */
  const editMarks = (n: OutlineNode[], quiet = false) => {
    if (locked.current) return
    if (!quiet) hist.current.push(now())
    outlineRef.current = n; outlineDirtyRef.current = true
    setOutline(n); setOutlineDirty(true); setStatus('')
  }
  const xv = (): { outline?: OutlineNode[] } => {
    const o = outlineRef.current
    if (!o) return {}
    const changed = !isUntouched(stRef.current.pages, docsRef.current[0]?.numPages ?? 0) || files.current.others.length > 0
    return outlineDirtyRef.current || (o.length > 0 && changed) ? { outline: dropMissing(o, new Set(stRef.current.pages.map(r => r.id))) } : {}
  }
  const xpV = { viewRot, onDest: (d: unknown) => void goDest(d) }
  // [feature:pdfview:else]
  // const xv = (): { outline?: undefined } => ({})
  // const xpV = {}
  // [/feature:pdfview]
  // [feature:pdfannot2]
  const erase = (page: string, trail: number[][]) => commit(x => { const annots = eraseInk(x.annots, page, trail, 6); return annots === x.annots ? x : { ...x, annots } })
  const grow = (a: Annot, p: Partial<Annot>): Partial<Annot> => a.kind === 'text' && typeof (p as { text?: string }).text === 'string' ? { ...p, rect: growRect(a.rect, (p as { text: string }).text, a.size) } as Partial<Annot> : p
  const xa = (flatten = false): { flatten?: boolean } => flatten ? { flatten: true } : {}
  const xpA = { fill, pend, hideAnn, onErase: erase }
  // [feature:pdfannot2:else]
  // const grow = (_a: Annot, p: Partial<Annot>) => p
  // const xa = (_flatten = false): { flatten?: undefined } => ({})
  // const xpA = {}
  // [/feature:pdfannot2]

  // ---- Markieren, Kopieren ----
  const hasSelection = () => { const x = window.getSelection(); return !!x && !x.isCollapsed && !!scroller.current && selectionMarks(scroller.current).length > 0 }
  const mark = (kind: 'highlight' | 'underline' | 'strike') => {
    if (!scroller.current || !write) return false
    const got = selectionMarks(scroller.current)
    if (!got.length) return false
    commit(x => ({ ...x, annots: [...x.annots, ...got.map(g => ({ id: newId(), page: g.page, kind, rects: g.rects, color: kind === 'highlight' ? color : kind === 'strike' ? '#e53935' : color === PALETTE[0] ? '#1e88e5' : color } as Annot))] }))
    window.getSelection()?.removeAllRanges(); setBar(null)
    return true
  }
  const copy = async () => {
    const txt = window.getSelection()?.toString() ?? ''
    if (!txt) return
    try { await navigator.clipboard.writeText(txt) } catch { document.execCommand('copy') }
    setBar(null)
  }
  // [feature:pdfprotect]
  /** Glyphen einer Seite, je Datei einmal gelesen: Sie sagen genau, wo die Buchstaben stehen */
  const glyphDocs = useRef(new WeakMap<Uint8Array, Promise<(n: number) => import('./content.ts').Glyph[]>>())
  const glyphsOn = async (r: PageRef) => {
    const f = files.current, b = r.doc === 0 ? f.base : f.others[r.doc - 1]
    let g = glyphDocs.current.get(b)
    if (!g) {
      g = (async () => {
        const [{ PDFDocument }, { pageGlyphs }, { fixPages }] = await Promise.all([import('pdf-lib'), import('./content.ts'), import('./collect.ts')]), d = fixPages(await PDFDocument.load(b, { updateMetadata: false })), seen = new Map<number, import('./content.ts').Glyph[]>()
        return (n: number) => { let l = seen.get(n); if (!l) { try { l = pageGlyphs(d, d.getPage(n)) } catch { l = [] } seen.set(n, l) } return l }
      })()
      glyphDocs.current.set(b, g)
    }
    return (await g.catch(() => () => []))(r.page)
  }
  /** Läuft, solange aus Text Schwärzungen entstehen: Speichern, Schließen und Drucken warten darauf */
  const marking = useRef<Promise<unknown> | null>(null)
  const later = (next: () => void) => {
    const m = marking.current
    if (m) void m.then(() => window.setTimeout(() => { if (!later(next)) next() }, 0))
    return !!m
  }
  const hold = <T,>(run: Promise<T>) => { const m: Promise<unknown> = run.catch(e => setStatus(msg(e))).finally(() => { if (marking.current === m) marking.current = null }); marking.current = m; return m }
  /** Seiten (ab 1), auf denen die Lage des Texts nur geschätzt ist; null: Die Datei hat sich inzwischen geändert, nichts markiert */
  const markRuns = async (list: { page: string; runs: Run[] }[]) => {
    const add: Annot[] = [], base = files.current.base, vague: number[] = []
    for (const x of list) {
      const at = stRef.current.pages.findIndex(p => p.id === x.page), r = stRef.current.pages[at]
      if (!r) continue
      const g = await glyphsOn(r), got = x.runs.map(q => runRects(g, q)), rects = got.flatMap(m => m.rects), guess = [...new Set(x.runs.filter((_, i) => !got[i].sure).map(q => q.it.str.slice(q.a, q.b).trim()).filter(Boolean))]
      if (guess.length) vague.push(at + 1)
      if (rects.length) add.push({ id: newId(), page: x.page, kind: 'redact', rects, color: '#000000', ...(guess.length && { guess }) })
    }
    if (locked.current || files.current.base !== base) { setStatus(t('Nichts markiert, weil sich die Datei gerade geändert hat')); return null }
    // Die Seite kann inzwischen gelöscht sein
    const ids = new Set(stRef.current.pages.map(p => p.id)), ok = add.filter(a => ids.has(a.page))
    if (ok.length) commit(x => ({ ...x, annots: [...x.annots, ...ok] }))
    return vague
  }
  const vagueText = (l: number[]) => l.length ? t('Lage des Texts nur geschätzt, Markierung prüfen: Seite {n}', { n: l.join(', ') }) : ''
  const redactSelection = () => {
    const list = scroller.current && write ? selectionRuns(scroller.current) : []
    if (!list.length) return false
    window.getSelection()?.removeAllRanges(); setBar(null)
    void hold((marking.current ?? Promise.resolve()).then(() => markRuns(list)).then(l => { if (l?.length) setStatus(vagueText(l)) }))
    return true
  }
  const redactHits = () => {
    if (busy || marking.current) return
    setBusy(t('Wird bearbeitet …'))
    void hold((async () => {
      const list: { page: string; runs: Run[] }[] = []
      const bad: number[] = []
      let n = 0
      // Die Trefferliste endet bei 500, geschwärzt werden alle
      for (const [i, r] of stRef.current.pages.entries()) {
        const items = await itemsOf(r)
        if (!items) { bad.push(i + 1); continue }
        const found = findInItems(items, query, i, Infinity)
        n += found.length
        if (found.length) list.push({ page: r.id, runs: found.flatMap(h => hitRuns(items, h)) })
      }
      const vague = await markRuns(list)
      if (vague) setStatus(t('Zum Schwärzen markiert: {n}', { n }) + (vague.length ? '. ' + vagueText(vague) : '') + (bad.length ? '. ' + t('Text nicht lesbar auf Seite {n}', { n: bad.join(', ') }) : ''))
    })().finally(() => setBusy(null)))
  }
  // [/feature:pdfprotect]
  const onMarks = () => {
    if (tool === 'redactText') { redactSelection(); return } // [feature:pdfprotect]
    if (MARK_TOOLS.includes(tool)) mark(tool as 'highlight')
  }
  // Schwebende Leiste über einer Textauswahl (Werkzeug „Auswählen“)
  const showBar = () => {
    if (tool !== 'select') return
    window.setTimeout(() => {
      const x = window.getSelection()
      if (!x || x.isCollapsed || !hasSelection()) { setBar(null); return }
      const r = x.getRangeAt(0).getBoundingClientRect()
      setBar({ x: Math.max(8, Math.min(window.innerWidth - 200, r.left)), y: Math.max(8, r.top - 44) })
    }, 0)
  }
  const chooseTool = (k: Tool) => {
    if (MARK_TOOLS.includes(k) && write && mark(k as 'highlight')) { setTool('select'); return }
    if (k === 'redactText' && redactSelection()) return // [feature:pdfprotect]
    setTool(k); setPicked(null)
  }

  // ---- Suchen ----
  const itemsOf = async (r: PageRef) => {
    // Je Dokument gemerkt: Nach dem Speichern steht unter derselben Nummer eine andere Seite
    const d = docsRef.current[r.doc]
    if (!d) return null
    let seen = texts.current.get(d)
    if (!seen) texts.current.set(d, seen = new Map())
    const known = seen.get(r.page)
    if (known) return known
    try { const items = await textOf(await d.getPage(r.page + 1)); seen.set(r.page, items); return items } catch { return null }
  }
  useEffect(() => {
    if (!query.trim() || load !== 'ok') { setHits([]); setHitNo(-1); return }
    let alive = true
    const timer = window.setTimeout(async () => {
      const found: HitX[] = []
      const list = stRef.current.pages
      for (let i = 0; i < list.length && alive && found.length < 500; i++) {
        const r = list[i], items = await itemsOf(r) ?? []
        for (const h of findInItems(items, query, i, 500 - found.length)) found.push({ ...h, id: r.id })
      }
      if (alive) { setHits(found); setHitNo(found.length ? 0 : -1) }
    }, 250)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [query, docs, st.pages, load])
  const hitsBy = useMemo(() => { const m = new Map<string, Hit[]>(); hits.forEach(h => { const l = m.get(h.id) ?? []; l.push(h); m.set(h.id, l) }); return m }, [hits])
  const hitNow = hitNo >= 0 ? hits[hitNo] ?? null : null
  const goHit = (n: number) => {
    if (!hits.length) return
    const k = (n + hits.length) % hits.length
    setHitNo(k)
    const h = hits[k], i = stRef.current.pages.findIndex(r => r.id === h.id)
    if (i >= 0) { setCur(i); goPage(i, -Math.max(0, (h.rects[0] ? 0 : 0))) }
  }
  useEffect(() => { if (hitNo >= 0) goHit(hitNo) }, [hits]) // eslint-disable-line react-hooks/exhaustive-deps
  const openSearch = () => { setSide('search'); window.setTimeout(() => { searchBox.current?.focus(); searchBox.current?.select() }, 0) }

  // ---- Schreiben ----
  // [feature:pdfprotect]
  const [protDlg, setProtDlg] = useState<'apply' | 'clean' | 'props' | 'pw' | null>(null), [progress, setProgress] = useState<string | null>(null)
  const signed = useMemo(() => !!protDlg && isSigned(files.current.base), [protDlg])
  const pending = (x: St) => x.annots.some(a => a.kind === 'redact' && x.pages.some(p => p.id === a.page))
  const after = useRef<(() => void) | null>(null)
  /** Offene Schwärzungen dürfen nie als bloße Markierung in eine Datei oder einen Ausdruck gelangen: erst anwenden, dann weiter */
  const settled = (next: () => void) => {
    if (later(() => settled(next))) return
    if (!pending(stRef.current)) { next(); return }
    after.current = next; setProtDlg('apply')
  }
  // [feature:pdfprotect:else]
  // const settled = (next: () => void) => next()
  // [/feature:pdfprotect]
  const author = me?.displayName || 'dmOffice'
  const rows = useMemo(() => annotRows(st.annots.filter(a => (a.kind as string) !== 'redact'), st.pages, fileNotes, author), [st.annots, st.pages, fileNotes]) // eslint-disable-line react-hooks/exhaustive-deps  // [feature:pdfview]
  const build = async (list?: PageRef[]) => {
    const x = stRef.current, f = files.current
    if (pending(x)) throw new Error(t('Die Schwärzungen sind noch nicht angewendet.')) // [feature:pdfprotect]
    if (!list && isUntouched(x.pages, docs[0]?.numPages ?? 0) && !x.annots.length && !Object.keys(x.forms).length && !f.others.length && !xv().outline) return f.base
    return applyEdits(f.base, { others: f.others, pages: list ?? x.pages, annots: x.annots, removed: [], forms: x.forms, author, ...xv(), ...xa() })
  }
  /** Neuer Stand als Grundlage: Anmerkungen, Formularwerte und Seitenreihenfolge sind jetzt Teil der Datei.
   *  Legt keinen Schritt für Rückgängig an: Wer den Inhalt ändert, hält den Stand davor mit now() fest und reicht ihn danach an hist weiter. */
  const rebase = async (bytes: Uint8Array, dirtyAfter: boolean) => {
    const doc = await openPdf(bytes)
    const old = docsRef.current, ids = stRef.current.pages.map(r => r.id)
    files.current = { ...files.current, base: bytes, others: [] }
    const next: St = { pages: ids.map((id, i) => ({ id, doc: 0, page: i, rot: 0 })), annots: [], forms: {} }
    setDocs([doc]); setDims([await dimsOf(doc)])
    adopt(next); setSaved(next); setBaseDirty(dirtyAfter); setPicked(null)
    window.setTimeout(() => old.forEach(d => void d.destroy()), 1000)
  }
  const gone = (_e: unknown) => false
  /** Formularfelder und Notizen übernehmen ihren Text erst beim Verlassen; vor dem Speichern und Schließen gehört er schon dazu */
  const takeInput = () => {
    const a = document.activeElement
    if (a instanceof HTMLElement && a.matches('input,textarea') && root.current?.contains(a)) flushSync(() => a.blur())
  }
  const doSave = (force = false): Promise<boolean> => {
    if (marking.current) { const m = marking.current; return m.then(() => new Promise(ok => window.setTimeout(() => ok(doSave(force)), 0))) } // [feature:pdfprotect]
    if (!write || busyRef.current || locked.current) return Promise.resolve(false)
    takeInput()
    if (pending(stRef.current)) { settled(() => void doSave(force)); return Promise.resolve(false) } // [feature:pdfprotect]
    locked.current = true
    const run = save(force).finally(() => { locked.current = false; saving.current = null })
    saving.current = run
    return run
  }
  const save = async (force: boolean): Promise<boolean> => {
    setBusy(t('Wird gespeichert …'))
    try {
      const x = stRef.current
      const bytes = await build(undefined)
      const key = lock.current // [feature:pdfprotect]
      const etag = await io.write(bytes, force ? null : files.current.etag)
      if (bytes !== files.current.base) await rebase(bytes, false)
      else { setSaved(x); setBaseDirty(false) }
      if (lock.current !== key) setBaseDirty(true) // Passwort währenddessen geändert  // [feature:pdfprotect]
      outlineDirtyRef.current = false; setOutlineDirty(false) // [feature:pdfview]
      files.current.etag = etag
      setStatus(t('Gespeichert'))
      return true
    } catch (e) { if (e instanceof ApiError && e.status === 409) { setMissing(false); setConflict(true); setStatus('') } else if (gone(e)) { setMissing(true); setConflict(true); setStatus('') } else setStatus(msg(e)); return false } finally { setBusy(null) }
  }
  const saveCopy = async () => {
    setConflict(false); setBusy(t('Wird gespeichert …'))
    try { savedAs(await io.beside(t('Kopie'), await build(undefined))) } catch (e) { setStatus(msg(e)) } finally { setBusy(null) }
  }
  const removeFileNote = async (p: Pick) => {
    if (p.kind !== 'file' || busy) return
    locked.current = true
    setBusy(t('Wird bearbeitet …'))
    try {
      const x = stRef.current, f = files.current, was = now()
      const bytes = await applyEdits(f.base, { others: f.others, pages: x.pages, annots: x.annots, removed: [{ page: p.page, id: p.id }], forms: x.forms, author, ...xv() })
      await rebase(bytes, true)
      hist.current.push(was)
      setStatus('')
    } catch (e) { setStatus(msg(e)) } finally { locked.current = false; setBusy(null) }
  }
  // [feature:pdfannot2]
  const flattenAll = async () => {
    if (busy) return
    locked.current = true
    setBusy(t('Wird bearbeitet …'))
    try {
      const x = stRef.current, f = files.current, was = now()
      const bytes = await applyEdits(f.base, { others: f.others, pages: x.pages, annots: x.annots, removed: [], forms: x.forms, author, ...xv(), ...xa(true) })
      await rebase(bytes, true)
      hist.current.push(was)
      setStatus(t('Anmerkungen sind eingebettet'))
    } catch (e) { setStatus(msg(e)) } finally { locked.current = false; setBusy(null) }
  }
  const placeSaved = (kind: 'sign' | 'initials') => { const v = prefs.pdfSign?.[kind]; if (v) { setPend({ kind: 'image', role: 'sign', data: v.data, ratio: v.ratio }); setTool('place'); setPicked(null) } }
  const canKeep = true
  // [feature:pdfconvert]
  /** Texterkennung nur, wenn die Datei in der Ablage und nicht im Tresor liegt */
  const ocrHere = !!io.ocr
  // [/feature:pdfconvert]
  const placePicture = (kind: 'sign' | 'initials', pic: Picture, remember: boolean) => {
    setSignDlg(null)
    if (remember) setPrefs({ pdfSign: { ...prefs.pdfSign, [kind]: pic } })
    setPend({ kind: 'image', role: 'sign', data: pic.data, ratio: pic.ratio }); setTool('place'); setPicked(null)
  }
  const forgetSaved = (kind: 'sign' | 'initials') => { const n = { ...prefs.pdfSign }; delete n[kind]; setPrefs({ pdfSign: n }) }
  const chooseStamp = (id: string, label: string, color: string) => { setPend({ kind: 'stamp', label: label.toUpperCase(), color }); setTool('place'); setPicked(null); void id }
  const addImage = async (f?: File) => {
    if (!f) return
    try { const pic = await pictureOf(f, 1400); if (pic) { setPend({ kind: 'image', role: 'image', data: pic.data, ratio: pic.ratio }); setTool('place'); setPicked(null) } else setStatus(t('Nur PNG und JPEG')) } catch { setStatus(t('Das Bild lässt sich nicht lesen.')) }
  }
  // [/feature:pdfannot2]
  const remove = (p: Pick) => { if (p.kind === 'mine') { commit(x => ({ ...x, annots: x.annots.filter(a => a.id !== p.id) })); setPicked(null) } else settled(() => void removeFileNote(p)) }
  const pick = (p: Pick | null) => {
    // Leeres Textfeld verschwindet wieder
    const was = picked
    if (was?.kind === 'mine' && (!p || p.kind !== 'mine' || p.id !== was.id)) {
      const a = stRef.current.annots.find(x => x.id === was.id)
      if (a?.kind === 'text' && !a.text.trim()) commit(x => ({ ...x, annots: x.annots.filter(y => y.id !== was.id) }))
    }
    setPicked(p)
  }

  // ---- Seiten ----
  const targets = () => chosen.size ? chosen : new Set(stRef.current.pages[cur] ? [stRef.current.pages[cur].id] : [])
  const choose = (id: string, how: 'one' | 'toggle' | 'range') => {
    setChosen(c => {
      if (how === 'toggle') { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n }
      if (how === 'range' && c.size) {
        const ids = stRef.current.pages.map(r => r.id), a = ids.findIndex(x => c.has(x)), b = ids.indexOf(id)
        return new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
      }
      return new Set([id])
    })
  }
  const turnPages = (by: number) => commit(x => ({ ...x, pages: rotatePages(x.pages, targets(), by) }))
  const dropPages = () => {
    const ids = targets()
    if (ids.size >= stRef.current.pages.length) return
    commit(x => ({ ...x, pages: removePages(x.pages, ids), annots: x.annots.filter(a => !ids.has(a.page)) })); setChosen(new Set())
  }
  const move = (ids: string[], to: number) => commit(x => ({ ...x, pages: movePages(x.pages, new Set(ids), to) }))
  const appendFrom = async (get: () => Promise<{ name: string; data: Uint8Array }>) => {
    setAppending(false); setBusy(t('Wird bearbeitet …'))
    try {
      const file = await get()
      let data = file.data
      // [feature:pdfprotect]
      const got = await open(data, file.name)
      if (!got) return
      data = got.data
      // [/feature:pdfprotect]
      const doc = await openPdf(data)
      const index = docsRef.current.length
      files.current.others = [...files.current.others, data]
      setDocs(d => [...d, doc]); setDims(d => [...d, []])
      void dimsOf(doc).then(x => setDims(d => d.map((y, i) => i === index ? x : y)))
      commit(x => ({ ...x, pages: appendPages(x.pages, index, doc.numPages) }))
      window.setTimeout(() => goPage(stRef.current.pages.length - doc.numPages), 100)
    } catch (e) { setStatus((e as Error).name === 'PasswordException' ? t('Die PDF ist mit einem Passwort geschützt.') : msg(e)) } finally { setBusy(null) }
  }
  const extract = async () => {
    const ids = targets(), list = stRef.current.pages.filter(r => ids.has(r.id))
    if (!list.length || busy) return
    setBusy(t('Wird bearbeitet …'))
    try {
      const x = stRef.current, f = files.current
      const bytes = await applyEdits(f.base, { others: f.others, pages: list, annots: x.annots.filter(a => ids.has(a.page)), removed: [], forms: x.forms, author, part: true })
      savedAs(await io.beside(t('Auszug'), bytes))
    } catch (e) { setStatus(msg(e)) } finally { setBusy(null) }
  }
  // [feature:pdfpages2]
  // ---- Dokumentaufbau (pages2.ts) ----
  /** Ändert den Inhalt der Datei (alle bisherigen Änderungen werden dabei Teil der Datei); Rückgängig stellt den Stand davor wieder her */
  const runOp = async (fn: Parameters<typeof transform>[1], done: string) => {
    locked.current = true
    setBusy(t('Wird bearbeitet …'))
    try {
      const was = now()
      await rebase(await transform(await build(undefined), fn), true)
      hist.current.push(was)
      setStatus(done)
    } finally { locked.current = false; setBusy(null) }
  }
  /** Nimmt eine weitere PDF als Quelle auf und liefert ihre Nummer in der Dokumentliste */
  const adoptSource = async (data: Uint8Array) => {
    const doc = await openPdf(data), index = files.current.others.length + 1
    files.current.others = [...files.current.others, data]
    setDocs(d => [...d, doc]); setDims(d => [...d, []])
    void dimsOf(doc).then(x => setDims(d => d.map((y, i) => i === index ? x : y)))
    return index
  }
  const insertAt = async (data: Uint8Array, pageIdx: number[], at: number) => {
    const index = await adoptSource(data)
    commit(x => ({ ...x, pages: insertRefs(x.pages, index, pageIdx, at) }))
    setStatus(t('Seiten eingefügt')); window.setTimeout(() => goTo(at), 100)
  }
  const replaceAt = async (data: Uint8Array, pageIdx: number[], at: number[]) => {
    const index = await adoptSource(data), gone = new Set(at.map(i => stRef.current.pages[i]?.id))
    commit(x => ({ ...x, pages: replaceRefs(x.pages, at, index, pageIdx), annots: x.annots.filter(a => !gone.has(a.page)) }))
    setChosen(new Set()); setStatus(t('Seiten ersetzt')); window.setTimeout(() => goTo(Math.min(...at)), 100)
  }
  const addBlank = async (after: boolean) => {
    const r = stRef.current.pages[cur]
    if (!r || busy) return
    const d = turned(dimOf(r), r.rot), at = cur + (after ? 1 : 0)
    try {
      const data = await blankPdf(d.w, d.h), index = await adoptSource(data)
      setDims(x => x.map((y, i) => i === index ? [{ w: d.w, h: d.h }] : y))
      commit(x => ({ ...x, pages: insertRefs(x.pages, index, [0], at) }))
      setStatus(t('Leere Seite eingefügt')); window.setTimeout(() => goTo(at), 100)
    } catch (e) { setStatus(msg(e)) }
  }
  const duplicate = () => {
    const ids = targets()
    commit(x => {
      const r = duplicateRefs(x.pages, ids)
      const more = x.annots.filter(a => ids.has(a.page)).map(a => ({ ...a, id: newId(), page: r.copies.get(a.page)! }) as Annot)
      return { ...x, pages: r.list, annots: [...x.annots, ...more] }
    })
    setChosen(new Set()); setStatus(t('Seiten dupliziert'))
  }
  const chosenIdx = () => st.pages.map((r, i) => chosen.has(r.id) ? i : -1).filter(i => i >= 0)
  const topMarks = () => (outline ?? []).map(n => ({ title: n.title, page: n.page ? st.pages.findIndex(r => r.id === n.page) : -1 })).filter(m => m.page >= 0)
  // [/feature:pdfpages2]
  // [feature:pdfprotect]
  /** Ersetzt den Inhalt der Datei durch das Ergebnis von fn; Rückgängig stellt den Stand davor wieder her */
  const runBytes = async (fn: (b: Uint8Array) => Promise<Uint8Array>, done: string, from?: Uint8Array) => {
    locked.current = true
    setBusy(t('Wird bearbeitet …'))
    try {
      const was = now(), bytes = await fn(from ?? await build(undefined))
      // Lesezeichen neu aus der Datei lesen: Die alten Titel kämen sonst beim Speichern zurück
      outlineRef.current = null; outlineDirtyRef.current = false; setOutline(null); setOutlineDirty(false)
      await rebase(bytes, true)
      hist.current.push(was)
      setStatus(done)
    } finally { locked.current = false; setBusy(null) }
  }
  // [feature:pdfconvert]
  /** Lange Arbeit in einem Dialog: Der Stand bleibt gesperrt, bis das Ergebnis eingesetzt oder verworfen ist */
  const exclusive = async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (locked.current) throw new Error(t('Das hat nicht geklappt.'))
    locked.current = working.current = true
    try { return await fn() } finally {
      locked.current = working.current = false
    }
  }
  /** Solange ein Dialog rechnet, schließt der Editor nicht: Das Ergebnis wäre ohne Rückfrage verloren */
  const wait = () => { if (working.current) setStatus(t('Warte, bis der Vorgang fertig ist, oder brich ihn ab.')); return working.current }
  const convWas = useRef(false)
  useEffect(() => { if (convWas.current && !convDlg) root.current?.focus({ preventScroll: true }); convWas.current = !!convDlg }, [convDlg])
  // [/feature:pdfconvert]
  // Nach dem Schließen eines Dialogs gehen die Tastenkürzel wieder an den Editor
  const dlgWas = useRef(false)
  useEffect(() => { if (dlgWas.current && !protDlg) root.current?.focus({ preventScroll: true }); dlgWas.current = !!protDlg }, [protDlg])
  const redactAreas = () => stRef.current.pages.map((r, page) => { const l = stRef.current.annots.flatMap(a => a.kind === 'redact' && a.page === r.id ? [a] : []); return { page, rects: l.flatMap(a => a.rects), guess: l.flatMap(a => a.guess ?? []) } }).filter(a => a.rects.length)
  const applyRedact = async (clean: boolean, copy: boolean) => {
    // Ab hier darf sich nichts mehr ändern, sonst fehlte es im Ergebnis
    if (locked.current) throw new Error(t('Das hat nicht geklappt.'))
    locked.current = true
    const x = stRef.current, f = files.current, areas = redactAreas()
    let free = () => {}
    try {
      const [{ redactPdf, findLeft }, { browserEnv }, { cleanPdf }] = await Promise.all([import('./redact.ts'), import('./redactEnv'), import('./clean.ts')])
      const b = browserEnv((n, of) => setProgress(t('Seite {n} von {of}', { n, of })))
      free = b.close
      const base = await applyEdits(f.base, { others: f.others, pages: x.pages, annots: x.annots.filter(a => a.kind !== 'redact'), removed: [], forms: x.forms, author, ...xv(), ...xa() })
      const got = await redactPdf(base, areas, b.env), tidy = clean ? await cleanPdf(got.bytes, CLEAN_DEFAULT, got.report.unseen) : null, out = tidy?.bytes ?? got.bytes
      // Was das Bereinigen entfernt hat, ist nicht mehr übrig
      const report = tidy ? { ...got.report, skipped: tidy.skipped, left: got.report.left.length ? await findLeft(tidy.bytes, got.words) : [], cleared: got.report.unseen.filter(i => !tidy.skipped.includes(i)), unseen: got.report.unseen.filter(i => tidy.skipped.includes(i)) } : got.report
      if (copy) savedAs(await io.beside(t('geschwärzt'), out))
      else await runBytes(async b => b, t('Schwärzungen angewendet'), out)
      return report
    } finally { locked.current = false; setProgress(null); free() }
  }
  const cleanDoc = async (what: CleanKey[]) => {
    let skipped: number[] = []
    await runBytes(async b => { const r = await (await import('./clean.ts')).cleanPdf(b, what); skipped = r.skipped; return r.bytes }, t('Dokument bereinigt'))
    return skipped
  }
  const setPassword = (p: string | null) => {
    setProtDlg(null)
    if (p === null && !lock.current) return
    lock.current = p === null ? null : { password: p }
    setLocking(p === null ? '' : 'AES-256'); setBaseDirty(true)
    setStatus(p === null ? t('Passwort wird beim Speichern entfernt') : t('Passwort gilt ab dem nächsten Speichern'))
  }
  /** Mit dem Berechtigungspasswort lässt sich eine gesperrte Datei ändern */
  const unlockEdit = async () => {
    const c = await import('./crypt.ts')
    for (let wrong = false; ; wrong = true) {
      const pw = await ask(wrong)
      if (pw === null || !sealed.current) return
      try { const g = await c.decryptPdf(sealed.current, pw); if (g.prot.owner) { lock.current = { prot: g.prot }; setLimited(false)
        setKept('') // [feature:pdfarchive]
        return } } catch (e) { if (!(e instanceof PwError && e.code === 'wrong')) { setStatus(msg(e)); return } }
    }
  }
  // [/feature:pdfprotect]
  // [feature:pdfprotect]
  const msg = (e: unknown) => protText(e) ?? plainMsg(e)
  const plainMsg = (e: unknown) =>
  // [feature:pdfprotect:else]
  // const msg = (e: unknown) =>
  // [/feature:pdfprotect]
    e instanceof ApiError && e.status === 423 ? t('Die Datei ist in einem anderen Programm geöffnet oder schreibgeschützt.') : e instanceof ApiError && e.status === 413 ? t('Die PDF ist zu groß zum Speichern.') : /^Input document .*encrypted/i.test((e as Error)?.message ?? '') ? t('Die PDF ist mit einem Passwort geschützt.') : brokenPdf(e) ? t('Die PDF lässt sich nicht öffnen.') : (e as Error)?.message || t('Das hat nicht geklappt.')

  // ---- Schließen, Tastatur ----
  const close = async () => {
    if (wait()) return // [feature:pdfconvert]
    if (later(() => void close())) return // [feature:pdfprotect]
    takeInput(); if (write && dirtyRef.current) { setLeave(true); return } onClose() }
  useHistoryClose(true, () => {
    if (wait()) return false // [feature:pdfconvert]
    if (convWas.current) { setConvDlg(null); return false } // [feature:pdfconvert]
    if (later(() => void close())) return false // [feature:pdfprotect]
    takeInput(); if (write && dirtyRef.current) { setLeave(true); return false } onClose(); return true })
  // Ein noch laufendes Speichern ist fertig geworden, während die Rückfrage offen stand: Es gibt nichts Ungespeichertes mehr
  useEffect(() => {
    if (!leave || dirty) return
    openNext.current = null // Der Editor bleibt offen: Was danach geöffnet werden sollte, gilt nicht mehr // [feature:pdfconvert]
    setLeave(false)
  }, [leave, dirty])
  /** Läuft das Speichern schon, wird darauf gewartet; danach nur noch speichern, wenn etwas offen ist */
  const saveThenClose = async () => {
    if (later(() => void saveThenClose())) return // [feature:pdfprotect]
    if (!saving.current && pending(stRef.current)) { settled(() => void saveThenClose()); return } // [feature:pdfprotect]
    const key = lock.current // [feature:pdfprotect]
    // [feature:pdfconvert]
    if (!await (saving.current ?? doSave())) { openNext.current = null; return }
    // [feature:pdfconvert:else]
    // if (!await (saving.current ?? doSave())) return
    // [/feature:pdfconvert]
    if (lock.current !== key) { void saveThenClose(); return } // Passwort währenddessen geändert // [feature:pdfprotect]
    onClose() }
  const onKey = (e: React.KeyboardEvent) => {
    // [feature:pdfprotect]
    // Offener Dialog: Die Tasten gelten ihm, nicht der Datei dahinter
    if (convDlg) { if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) e.preventDefault(); return } // [feature:pdfconvert]
    if (protDlg) { if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) e.preventDefault(); return }
    // [/feature:pdfprotect]
    const typing = (e.target as HTMLElement).closest('input,textarea,select')
    if (e.key === 'Escape') { if (picked) { e.preventDefault(); pick(null) } else if (tool !== 'select') setTool('select'); return }
    if ((e.key === 'Delete' || e.key === 'Backspace') && picked && !typing && write) { e.preventDefault(); remove(picked); return }
    // [feature:pdfview]
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && ['PageDown', 'PageUp', 'Home', 'End'].includes(e.key) && stRef.current.pages.length) {
      e.preventDefault()
      const n = stRef.current.pages.length
      goTo(e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : stepPage(cur, n, e.key === 'PageDown' ? 1 : -1, layout))
      return
    }
    // [/feature:pdfview]
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const l = e.key.toLowerCase()
    if (l === 'p') { e.preventDefault(); settled(() => setPrinting(true)) }
    else if (l === 's') { e.preventDefault(); void doSave() }
    else if (l === 'f') { e.preventDefault(); openSearch() }
    else if (l === 'z' && !typing && write) { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
    else if (l === 'y' && !typing && write) { e.preventDefault(); redo() }
    else if (l === 'c' && !typing && hasSelection()) { /* der Browser kopiert den markierten Text */ }
  }
  useEffect(() => { root.current?.focus() }, [load])
  // Die gesperrte Fläche gibt den Fokus ab; danach gehören Tastenkürzel wieder dem Editor
  useEffect(() => { if (!busy && document.activeElement === document.body) root.current?.focus() }, [busy])
  useEffect(() => {
    // Strg+P soll auch dann den eigenen Druck auslösen, wenn der Fokus woanders steht
    const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p' && !e.defaultPrevented && load === 'ok') {
      e.preventDefault()
      if (dlgWas.current) return // [feature:pdfprotect]
      if (convWas.current) return // [feature:pdfconvert]
      settled(() => setPrinting(true))
    } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [load])
  useEffect(() => { const on = (e: BeforeUnloadEvent) => {
    if (marking.current) e.preventDefault() // [feature:pdfprotect]
    if (working.current) e.preventDefault() // [feature:pdfconvert]
    takeInput(); if (write && dirtyRef.current) e.preventDefault() }; window.addEventListener('beforeunload', on); return () => window.removeEventListener('beforeunload', on) }, [write])

  // ---- Oberfläche ----
  const canUndo = hist.current.past.length > 0, canRedo = hist.current.future.length > 0
  const hasAny = st.pages.length > 0
  const tools: [Tool, string, JSX.Element][] = [
    ['select', t('Auswählen'), <Cursor24Regular />], ['highlight', t('Hervorheben'), <Highlight24Regular />], ['underline', t('Unterstreichen'), <TextUnderline24Regular />],
    ['strike', t('Durchstreichen'), <TextStrikethrough24Regular />], ['note', t('Notiz'), <Comment24Regular />], ['ink', t('Zeichnen'), <Pen24Regular />], ['text', t('Textfeld'), <TextT24Regular />],
  ]
  // [feature:pdfview]
  const tabList: [string, string][] = write ? [['start', t('ribbon|Start')], ['notes', t('Anmerkungen')], ['pages', t('Seiten')], ['view', t('Ansicht')]] : [['start', t('ribbon|Start')], ['view', t('Ansicht')]]
  if (write && switchOn('pdfprotect')) tabList.splice(3, 0, ['protect', t('pdfs|Schutz')]) // [feature:pdfprotect]
  if (switchOn('pdfconvert')) tabList.splice(tabList.length - 1, 0, ['convert', t('Umwandeln')]) // [feature:pdfconvert]
  // [feature:pdfview:else]
  // const tabList: [string, string][] = write ? [['start', t('ribbon|Start')], ['notes', t('Anmerkungen')], ['pages', t('Seiten')]] : []
  // [/feature:pdfview]
  // [feature:pdfview]
  const shown = shownPages(layout, cur, st.pages.length).map(i => st.pages[i])
  // [feature:pdfview:else]
  // const shown = st.pages
  // [/feature:pdfview]
  const protErr = (e: unknown) => e instanceof Error && e.name === 'RedactError' ? t('Eine Seite lässt sich nicht sicher schwärzen. Die Datei wurde nicht geändert.') : msg(e) // [feature:pdfprotect]
  const status2 = busy ?? status ?? ''
  /** Solange gearbeitet wird, nimmt die Fläche keine Eingaben an (React 18 kennt inert nur als Attribut) */
  const still = (busy ? { inert: '' } : {}) as object
  if (load !== 'ok') return (
    <div className={s.root} role="dialog" aria-label={name}>
      <div className={s.top}><Button appearance="subtle" icon={<ArrowLeft24Regular />} onClick={onClose} aria-label={t('Zurück')}>{t('Zurück')}</Button><Text className={s.name}>{name}</Text></div>
      <div className={s.center}>{load === 'load' ? <Spinner label={t('PDF wird geladen …')} /> : <Text>{load}</Text>}</div>
      {askDialog} {/* [feature:pdfprotect] */}
    </div>)

  // Befehle je Reiter
  const startItems = <>
    {write && <RibbonButton icon={<Save24Regular />} label={t('Speichern')} primary={dirty} disabled={!!busy || !dirty} onClick={() => void doSave()} />}
    <RibbonButton icon={<Print24Regular />} label={t('Drucken')} onClick={() => settled(() => setPrinting(true))} />
    <RibbonDivider />
    <RibbonButton icon={<Copy24Regular />} label={t('Kopieren')} onClick={() => void copy()} />
    <RibbonButton icon={<Search24Regular />} label={t('Suchen')} pressed={side === 'search'} onClick={() => side === 'search' ? setSide(null) : openSearch()} />
    <RibbonButton icon={<DocumentMultiple24Regular />} label={t('Seiten')} pressed={side === 'pages'} onClick={() => setSide(side === 'pages' ? null : 'pages')} />
    <RibbonDivider />
    <RibbonButton icon={<ZoomOut24Regular />} label={t('Verkleinern')} onClick={() => stepZoom(-1)} />
    <RibbonButton icon={<ZoomIn24Regular />} label={t('Vergrößern')} sub={`${pct(scale)} %`} onClick={() => stepZoom(1)} />
    <RibbonButton icon={<FullScreenMaximize24Regular />} label={t('Seitenbreite')} pressed={zoom === 'fit'} onClick={() => setZoom('fit')} />
    {write && <><RibbonDivider />
      <RibbonButton icon={<ArrowUndo20Regular />} label={t('Rückgängig')} disabled={!canUndo} onClick={undo} />
      <RibbonButton icon={<ArrowRedo20Regular />} label={t('Wiederholen')} disabled={!canRedo} onClick={redo} /></>}
    {/* [feature:pdfprotect] */}
    {!write && switchOn('pdfprotect') && <><RibbonDivider />
      {limited && mayWrite && <RibbonButton icon={<LockOpen24Regular />} label={t('Bearbeiten freigeben')} onClick={() => void unlockEdit()} />}
      <RibbonButton icon={<Info24Regular />} label={t('Eigenschaften')} onClick={() => setProtDlg('props')} /></>}
    {/* [/feature:pdfprotect] */}
  </>
  const noteItems = <>
    {tools.map(([k, label, icon]) => <RibbonButton key={k} icon={icon} label={label} pressed={tool === k} onClick={() => chooseTool(k)} />)}
    <RibbonDivider />
    <Menu><MenuTrigger disableButtonEnhancement><RibbonButton icon={<ColorFill24Regular style={{ color }} />} label={t('Farbe')} /></MenuTrigger>
      <MenuPopover><div style={{ display: 'flex', gap: 6, padding: 8, flexWrap: 'wrap', maxWidth: 200 }}>
        {PALETTE.map(c => <button key={c} type="button" aria-label={c} className={s.swatch} onClick={() => setColor(c)} style={{ background: c, border: c === color ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}` }} />)}
      </div></MenuPopover></Menu>
    <Menu><MenuTrigger disableButtonEnhancement><RibbonButton icon={<Pen24Regular />} label={t('Strichstärke')} sub={`${inkWidth} pt`} /></MenuTrigger>
      <MenuPopover><MenuList>{[1, 2, 4, 6, 10].map(n => <MenuItem key={n} onClick={() => setInkWidth(n)}>{n} pt</MenuItem>)}</MenuList></MenuPopover></Menu>
    {/* [feature:pdfannot2] */}
    <RibbonDivider />
    <Menu><MenuTrigger disableButtonEnhancement><RibbonButton icon={<Shapes24Regular />} label={t('Formen')} pressed={SHAPE_ITEMS.some(x => x[0] === tool)} /></MenuTrigger>
      <MenuPopover><MenuList>{SHAPE_ITEMS.map(([k, label, icon]) => <MenuItem key={k} icon={icon} onClick={() => chooseTool(k)}>{label}</MenuItem>)}</MenuList></MenuPopover></Menu>
    <Menu><MenuTrigger disableButtonEnhancement><RibbonButton icon={<ColorFill24Regular style={{ color: fill ?? undefined }} />} label={t('Füllung')} /></MenuTrigger>
      <MenuPopover><div style={{ display: 'flex', gap: 6, padding: 8, flexWrap: 'wrap', maxWidth: 200 }}>
        <button type="button" aria-label={t('Keine Füllung')} title={t('Keine Füllung')} className={s.swatch} onClick={() => setFill(null)} style={{ background: 'linear-gradient(135deg, transparent 45%, #d32f2f 45%, #d32f2f 55%, transparent 55%)', border: !fill ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}` }} />
        {PALETTE.map(c => <button key={c} type="button" aria-label={c} className={s.swatch} onClick={() => setFill(c)} style={{ background: c, border: c === fill ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}` }} />)}
      </div></MenuPopover></Menu>
    <RibbonButton icon={<Eraser24Regular />} label={t('Radiergummi')} pressed={tool === 'eraser'} onClick={() => chooseTool('eraser')} />
    <RibbonButton icon={<TextFont24Regular />} label={t('Schreibmaschine')} pressed={tool === 'typewriter'} onClick={() => chooseTool('typewriter')} />
    <RibbonDivider />
    <Menu><MenuTrigger disableButtonEnhancement><RibbonButton icon={<Certificate24Regular />} label={t('Stempel')} pressed={tool === 'place' && pend?.kind === 'stamp'} /></MenuTrigger>
      <MenuPopover><MenuList>
        {STAMPS.map(x => <MenuItem key={x.id} onClick={() => chooseStamp(x.id, STAMP_NAMES[x.id](), x.color)}>{STAMP_NAMES[x.id]()}</MenuItem>)}
        <MenuItem onClick={() => setStampDlg(true)}>{t('Eigener Stempel …')}</MenuItem>
      </MenuList></MenuPopover></Menu>
    {(['sign', 'initials'] as const).map(k => <Menu key={k}><MenuTrigger disableButtonEnhancement><RibbonButton icon={k === 'sign' ? <Signature24Regular /> : <Rename24Regular />} label={k === 'sign' ? t('Unterschrift') : t('Namenskürzel')} pressed={tool === 'place' && pend?.kind === 'image' && pend.role === 'sign' && pend.data === prefs.pdfSign?.[k]?.data} /></MenuTrigger>
      <MenuPopover><MenuList>
        {prefs.pdfSign?.[k] && <MenuItem onClick={() => placeSaved(k)}>{k === 'sign' ? t('Gemerkte Unterschrift setzen') : t('Gemerktes Kürzel setzen')}</MenuItem>}
        <MenuItem onClick={() => setSignDlg(k)}>{k === 'sign' ? t('Neue Unterschrift …') : t('Neues Kürzel …')}</MenuItem>
        {canKeep && prefs.pdfSign?.[k] && <MenuItem onClick={() => forgetSaved(k)}>{t('Gemerktes entfernen')}</MenuItem>}
      </MenuList></MenuPopover></Menu>)}
    <RibbonButton icon={<ImageAdd24Regular />} label={t('Bild einfügen')} pressed={tool === 'place' && pend?.kind === 'image' && pend.role === 'image'} onClick={() => imageInput.current?.click()} />
    <input ref={imageInput} type="file" accept="image/png,image/jpeg" hidden aria-label={t('Bild wählen')} onChange={e => { void addImage(e.target.files?.[0]); e.target.value = '' }} />
    <RibbonDivider />
    <RibbonButton icon={<Layer24Regular />} label={t('Anmerkungen einbetten')} disabled={!!busy} onClick={() => settled(() => void flattenAll())} />
    <RibbonButton icon={hideAnn ? <EyeOff24Regular /> : <Eye24Regular />} label={hideAnn ? t('Anmerkungen einblenden') : t('Anmerkungen ausblenden')} pressed={hideAnn} onClick={() => setHideAnn(v => !v)} />
    {/* [/feature:pdfannot2] */}
  </>
  // [feature:pdfview]
  const viewItems = <>
    <RibbonButton icon={<DocumentMultiple24Regular />} label={t('Vorschau')} pressed={side === 'pages'} onClick={() => setSide(side === 'pages' ? null : 'pages')} />
    <RibbonButton icon={<BookmarkMultiple24Regular />} label={t('Lesezeichen')} pressed={side === 'marks'} onClick={() => setSide(side === 'marks' ? null : 'marks')} />
    <RibbonButton icon={<CommentMultiple24Regular />} label={t('Anmerkungen')} pressed={side === 'notes'} onClick={() => setSide(side === 'notes' ? null : 'notes')} />
    <RibbonButton icon={<Attach24Regular />} label={t('Dateianhänge')} pressed={side === 'files'} onClick={() => setSide(side === 'files' ? null : 'files')} />
    <RibbonDivider />
    <RibbonButton icon={<TextBulletListLtr24Regular />} label={t('Fortlaufend')} pressed={layout === 'cont'} onClick={() => setLayout('cont')} />
    <RibbonButton icon={<DocumentOnePage24Regular />} label={t('Einzelne Seite')} pressed={layout === 'single'} onClick={() => setLayout('single')} />
    <RibbonButton icon={<BookOpen24Regular />} label={t('Doppelseite')} pressed={layout === 'double'} onClick={() => setLayout('double')} />
    <RibbonDivider />
    <RibbonButton icon={<PageFit24Regular />} label={t('Ganze Seite')} pressed={zoom === 'page'} onClick={() => setZoom('page')} />
    <RibbonButton icon={<FullScreenMaximize24Regular />} label={t('Seitenbreite')} pressed={zoom === 'fit'} onClick={() => setZoom('fit')} />
    <RibbonButton icon={<ArrowMaximize24Regular />} label={t('Tatsächliche Größe')} pressed={zoom !== 'fit' && zoom !== 'page' && pct(zoom) === 100} onClick={() => setZoom(scaleOf(100))} />
    <RibbonButton icon={<ZoomOut24Regular />} label={t('Verkleinern')} onClick={() => stepZoom(-1)} />
    <RibbonButton icon={<ZoomIn24Regular />} label={t('Vergrößern')} sub={`${pct(scale)} %`} onClick={() => stepZoom(1)} />
    <RibbonDivider />
    <RibbonButton icon={<ArrowRotateCounterclockwise24Regular />} label={t('Ansicht nach links drehen')} onClick={() => setViewRot(v => turnView(v, -90))} />
    <RibbonButton icon={<ArrowRotateClockwise24Regular />} label={t('Ansicht nach rechts drehen')} onClick={() => setViewRot(v => turnView(v, 90))} />
    {/* [feature:pdfannot2] */}
    <RibbonDivider />
    <RibbonButton icon={hideAnn ? <EyeOff24Regular /> : <Eye24Regular />} label={hideAnn ? t('Anmerkungen einblenden') : t('Anmerkungen ausblenden')} pressed={hideAnn} onClick={() => setHideAnn(v => !v)} />
    {/* [/feature:pdfannot2] */}
    {groups && canKeep && <><RibbonDivider /><RibbonDisplayMenu /></>} {/* [feature:ribbongroups] */}
  </>
  // [/feature:pdfview]
  const pageItems = <>
    <RibbonButton icon={<ArrowRotateCounterclockwise24Regular />} label={t('Nach links drehen')} onClick={() => turnPages(-90)} />
    <RibbonButton icon={<ArrowRotateClockwise24Regular />} label={t('Nach rechts drehen')} onClick={() => turnPages(90)} />
    <RibbonButton icon={<Delete24Regular />} label={t('Seiten löschen')} disabled={targets().size >= st.pages.length} onClick={dropPages} />
    <RibbonDivider />
    <RibbonButton icon={<DocumentAdd24Regular />} label={t('PDF anhängen')} onClick={() => {
      setAppending(true)
    }} />
    <RibbonButton icon={<DocumentArrowRight24Regular />} label={t('Als neue PDF speichern')} disabled={!!busy} onClick={() => settled(() => void extract())} />
    <RibbonDivider />
    <RibbonButton icon={<SelectAllOn24Regular />} label={t('Alle auswählen')} onClick={() => setChosen(new Set(st.pages.map(r => r.id)))} />
    <RibbonButton icon={<DocumentMultiple24Regular />} label={t('Seiten')} pressed={side === 'pages'} onClick={() => setSide(side === 'pages' ? null : 'pages')} />
    {/* [feature:pdfpages2] */}
    {featureOn('pdfpages2') && <>
      <RibbonDivider />
      <Menu><MenuTrigger disableButtonEnhancement><RibbonButton icon={<DocumentPageBreak24Regular />} label={t('Leere Seite')} disabled={!!busy} /></MenuTrigger>
        <MenuPopover><MenuList>
          <MenuItem onClick={() => void addBlank(false)}>{t('Vor der aktuellen Seite')}</MenuItem>
          <MenuItem onClick={() => void addBlank(true)}>{t('Nach der aktuellen Seite')}</MenuItem>
        </MenuList></MenuPopover></Menu>
      <RibbonButton icon={<DocumentAdd24Regular />} label={t('Seiten einfügen')} disabled={!!busy} onClick={() => setDlg('insert')} />
      <RibbonButton icon={<DocumentCopy24Regular />} label={t('Duplizieren')} disabled={!!busy} onClick={duplicate} />
      <RibbonButton icon={<ArrowSwap24Regular />} label={t('Seiten ersetzen')} disabled={!!busy} onClick={() => setDlg('replace')} />
      <RibbonDivider />
      <RibbonButton icon={<SplitVertical24Regular />} label={t('Aufteilen')} disabled={!!busy} onClick={() => settled(() => setDlg('split'))} />
      <RibbonButton icon={<Merge24Regular />} label={t('Zusammenführen')} disabled={!!busy} onClick={() => settled(() => setDlg('merge'))} />
      <RibbonDivider />
      <RibbonButton icon={<Crop24Regular />} label={t('Zuschneiden')} disabled={!!busy} onClick={() => settled(() => setDlg('crop'))} />
      <RibbonButton icon={<ResizeLarge24Regular />} label={t('Seitengröße')} disabled={!!busy} onClick={() => settled(() => setDlg('size'))} />
      <RibbonDivider />
      <RibbonButton icon={<LayerDiagonal24Regular />} label={t('Wasserzeichen')} disabled={!!busy} onClick={() => settled(() => setDlg('mark'))} />
      <RibbonButton icon={<PaintBucket24Regular />} label={t('Hintergrund')} disabled={!!busy} onClick={() => settled(() => setDlg('bg'))} />
      <RibbonButton icon={<DocumentHeader24Regular />} label={t('Kopf-/Fußzeile')} disabled={!!busy} onClick={() => settled(() => setDlg('hf'))} />
      <RibbonButton icon={<NumberSymbol24Regular />} label={t('Seitenzahlen')} disabled={!!busy} onClick={() => settled(() => setDlg('numbers'))} />
    </>}
    {/* [/feature:pdfpages2] */}
  </>
  // [feature:pdfprotect]
  const marksOpen = pending(st)
  const protectItems = <>
    <RibbonButton icon={<ScanText24Regular />} label={t('Text schwärzen')} pressed={tool === 'redactText'} onClick={() => chooseTool('redactText')} />
    <RibbonButton icon={<SquareHint24Regular />} label={t('Bereich schwärzen')} pressed={tool === 'redactArea'} onClick={() => chooseTool('redactArea')} />
    <RibbonButton icon={<DocumentCheckmark24Regular />} label={t('Schwärzungen anwenden')} primary={marksOpen} disabled={!!busy || !marksOpen} onClick={() => settled(() => undefined)} />
    <RibbonDivider />
    <RibbonButton icon={<Broom24Regular />} label={t('Dokument bereinigen')} disabled={!!busy} onClick={() => settled(() => setProtDlg('clean'))} />
    <RibbonButton icon={<DocumentLock24Regular />} label={t('Passwort')} pressed={!!locking} disabled={!!busy} onClick={() => setProtDlg('pw')} />
    <RibbonButton icon={<Info24Regular />} label={t('Eigenschaften')} disabled={!!busy} onClick={() => settled(() => setProtDlg('props'))} />
  </>
  // [/feature:pdfprotect]
  // [feature:pdfconvert]
  const conv = (d: ConvDlg) => settled(async () => {
    try { convUi.current ??= (await import('./ConvertDialogs')).default } catch { setStatus(t('Der Befehl lässt sich nicht laden. Speichere deine Änderungen und lade die Seite neu.')); return }
    setConvDlg(d)
  })
  const convertItems = <>
    {write && <>
      {docTarget && <RibbonButton icon={<DocumentTextExtract24Regular />} label={t('In dmOffice-Dokument umwandeln')} disabled={!!busy} onClick={() => conv('doc')} />}
      <RibbonButton icon={<ImageMultiple24Regular />} label={t('Seiten als Bilder')} disabled={!!busy} onClick={() => conv('pics')} />
      <RibbonButton icon={<Image24Regular />} label={t('PDF aus Bildern')} disabled={!!busy} onClick={() => conv('images')} />
      <RibbonButton icon={<ArrowMinimize24Regular />} label={t('Dateigröße verringern')} disabled={!!busy} onClick={() => conv('shrink')} />
      <RibbonDivider />
      {ocrHere && <RibbonButton icon={<TextDescription24Regular />} label={t('Text erkennen')} disabled={!!busy} onClick={() => conv('ocr')} />}
      <RibbonButton icon={<Ruler24Regular />} label={t('Scan ausrichten')} disabled={!!busy} onClick={() => conv('deskew')} />
      <RibbonDivider />
    </>}
    <RibbonButton icon={<LayoutColumnTwo24Regular />} label={t('PDFs vergleichen')} disabled={!!busy} onClick={() => conv('compare')} />
  </>
  // [/feature:pdfconvert]
  const items = tab === 'notes' && write ? noteItems : tab === 'pages' && write ? pageItems
    : tab === 'view' ? viewItems // [feature:pdfview]
    : tab === 'protect' && write ? protectItems // [feature:pdfprotect]
    : tab === 'convert' ? convertItems // [feature:pdfconvert]
    : startItems
  let ribbon = <>
      {tabList.length > 0 && <RibbonTabs tabs={tabList} value={tab} onChange={setTab} />}
    <div style={{ display: 'contents' }} {...still}><Ribbon>{items}</Ribbon></div>
  </>
  // [feature:ribbongroups]
  const tabItems: Record<string, JSX.Element> = { start: startItems, notes: noteItems, pages: pageItems,
    view: viewItems, // [feature:pdfview]
    protect: protectItems, // [feature:pdfprotect]
    convert: convertItems, // [feature:pdfconvert]
  }
  if (groups) ribbon = !canKeep
    // Im Fenster von dmOffice Drive gilt nur die Datei: Eine Anpassung ließe sich dort nicht speichern, der Knopf dafür entfällt
    ? <>
      <RibbonTabs tabs={tabList} value={tab} onChange={setTab} />
      <div style={{ display: 'contents' }} {...still}><RibbonArea.Provider value="pdf"><RibbonEditorAction.Provider value={() => {}}><Ribbon>{items}</Ribbon></RibbonEditorAction.Provider></RibbonArea.Provider></div>
    </>
    : <div style={{ display: 'contents' }} {...still}>
      <RibbonFrame area="pdf" editorTabs={tabList.map(([k, label]) => [label, tabItems[k]])} tabs={<RibbonTabs tabs={tabList} value={tab} onChange={setTab} />}><Ribbon>{items}</Ribbon></RibbonFrame>
    </div>
  // [/feature:ribbongroups]

  return (
    <div ref={root} tabIndex={-1} className={s.root} role="dialog" aria-label={name} onKeyDown={onKey}>
      <style>{PDF_CSS}</style>
      <div className={s.top}>
        <Button appearance="subtle" icon={<ArrowLeft24Regular />} onClick={() => void close()} aria-label={t('Zurück')}>{t('Zurück')}</Button>
        <DmFileIcon kind="pdf" size={24} />
        <Text className={s.name}>{name}</Text>
        <span style={{ flex: 1 }} />
        {status2 ? <span className={s.status} role="status">{busy && <Spinner size="tiny" style={{ display: 'inline-flex', marginRight: 4 }} />}{status2}</span> : write && <span className={s.status} role="status">{dirty ? t('Nicht gespeichert') : t('Gespeichert')}</span>}
        {/* [feature:pdfarchive] */}
        {kept && mayWrite && !limited ? <div className={s.kept} role="note">
          <span className={s.keptText}>{kept === 'signed' ? t('Dieses PDF ist digital signiert. Eine Änderung macht die Signatur ungültig. Die Bearbeitung ist deaktiviert.') : t('Dieses PDF ist als {level} gekennzeichnet. Die Bearbeitung ist deaktiviert.', { level: kept })}</span>
          <Button size="small" onClick={() => { setKept(''); root.current?.focus() }}>{t('Bearbeiten')}</Button>
        </div> : !write && <Text size={200}>{t('Nur ansehen')}</Text>}
        {/* [feature:pdfarchive:else] */}
        {/* {!write && <Text size={200}>{t('Nur ansehen')}</Text>} */}
        {/* [/feature:pdfarchive] */}
      </div>
      {ribbon}
      <div className={s.body} {...still}>
        {/* [feature:pdfview] */}
        {isSideTab(side) && <SidePanel tab={side} onTab={setSide} write={write} cur={cur} nodes={outline} onNodes={editMarks} pageId={i => st.pages[i]?.id} pageName={id => st.pages.findIndex(r => r.id === id) + 1}
          onGoMark={goMark} rows={rows} picked={picked} onGoRow={goRow} files={attach}
          thumbs={<Thumbs pages={st.pages} docs={docs} dims={dims} current={cur} chosen={chosen} write={write} onChoose={choose} onGo={i => { setCur(i); goPage(i) }} onMove={move} />} />}
        {/* [feature:pdfview:else] */}
        {/* {side === 'pages' && <Thumbs pages={st.pages} docs={docs} dims={dims} current={cur} chosen={chosen} write={write} onChoose={choose} onGo={i => { setCur(i); goPage(i) }} onMove={move} />} */}
        {/* [/feature:pdfview] */}
        {side === 'search' && <div className={s.side}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <Input ref={searchBox} value={query} placeholder={t('Suchen')} aria-label={t('Suchen')} style={{ flex: 1, minWidth: 0 }} onChange={(_, d) => setQuery(d.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); goHit(hitNo + (e.shiftKey ? -1 : 1)) } else if (e.key === 'Escape') { e.stopPropagation(); setSide(null) } }}
              contentAfter={<Text size={200} style={{ whiteSpace: 'nowrap' }}>{query.trim() ? hits.length ? `${hitNo + 1}/${hits.length}` : t('Keine Treffer') : ''}</Text>} />
            <Button appearance="subtle" size="small" icon={<ChevronUp20Regular />} aria-label={t('Vorheriger Treffer')} disabled={!hits.length} onClick={() => goHit(hitNo - 1)} />
            <Button appearance="subtle" size="small" icon={<ChevronDown20Regular />} aria-label={t('Nächster Treffer')} disabled={!hits.length} onClick={() => goHit(hitNo + 1)} />
            <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label={t('Schließen')} onClick={() => setSide(null)} />
          </div>
          {write && switchOn('pdfprotect') && hits.length > 0 && <Button size="small" disabled={!!busy} onClick={redactHits}>{t('Alle Treffer zum Schwärzen markieren')}</Button>} {/* [feature:pdfprotect] */}
          <div className={s.hits} role="list">
            {hits.map((h, i) => <button key={i} type="button" role="listitem" className={s.hit + (i === hitNo ? ' ' + s.hitOn : '')} onClick={() => goHit(i)}>
              <b>{t('Seite {n}', { n: h.page + 1 })}</b> {h.before}<mark>{h.text}</mark>{h.after}</button>)}
          </div>
        </div>}
        <div ref={scroller} className={s.scroll} onMouseUp={showBar} onMouseDown={() => setBar(null)}>
          {/* [feature:pdfview] */}
          <div style={layout === 'double' ? { display: 'flex', justifyContent: 'center', gap: 12, alignItems: 'flex-start' } : undefined}>
          {/* [/feature:pdfview] */}
          {shown.map(r => (
            <PageView key={r.id} r={r} doc={docs[r.doc]} scale={scale} dim={turned(dimOf(r), viewRot)} tool={write ? tool : 'select'} color={color} inkWidth={inkWidth} {...xpA} {...xpV}
              annots={st.annots.filter(a => a.page === r.id)} forms={st.forms} write={write} hits={hitsBy.get(r.id) ?? []} hitNow={hitNow} picked={picked}
              onPick={pick} onAdd={add} onChange={change} onRemove={remove} onForm={setForm} onMarks={onMarks} />
          ))}
          {/* [feature:pdfview] */}
          </div>
          {/* [/feature:pdfview] */}
          {!hasAny && <Spinner />}
        </div>
      </div>
      {/* [feature:pdfview] */}
      <ViewBar cur={cur} count={st.pages.length} onGo={goTo} zoom={zoom} scale={scale} onZoom={setZoom} step={layout === 'double' ? 2 : 1} />
      {/* [/feature:pdfview] */}
      {bar && <div className={s.bar} style={{ left: bar.x, top: bar.y }} onMouseDown={e => e.preventDefault()}>
        <Button appearance="subtle" icon={<Copy24Regular />} aria-label={t('Kopieren')} title={t('Kopieren')} onClick={() => void copy()} />
        {write && <><Button appearance="subtle" icon={<Highlight24Regular />} aria-label={t('Hervorheben')} title={t('Hervorheben')} onClick={() => mark('highlight')} />
          <Button appearance="subtle" icon={<TextUnderline24Regular />} aria-label={t('Unterstreichen')} title={t('Unterstreichen')} onClick={() => mark('underline')} />
          <Button appearance="subtle" icon={<TextStrikethrough24Regular />} aria-label={t('Durchstreichen')} title={t('Durchstreichen')} onClick={() => mark('strike')} /></>}
      </div>}
      <CloseDialog open={leave} onCancel={() => {
        openNext.current = null // [feature:pdfconvert]
        setLeave(false) }} onDiscard={() => { setLeave(false); onClose() }} onSave={() => { setLeave(false); void saveThenClose() }} />
      <Dialog open={conflict} modalType="alert"><DialogSurface style={{ maxWidth: 460 }}><DialogBody>
        <DialogTitle>{missing ? t('Datei nicht gefunden') : t('Datei wurde geändert')}</DialogTitle>
        <DialogContent>{missing ? t('Die Datei wurde umbenannt, verschoben oder gelöscht. Deine Änderungen lassen sich als Kopie im bisherigen Ordner speichern.') : t('Die Datei wurde inzwischen an anderer Stelle gespeichert.')}</DialogContent>
        <DialogActions fluid>
          <Button onClick={() => setConflict(false)}>{t('Abbrechen')}</Button>
          <Button appearance={missing ? 'primary' : undefined} onClick={() => void saveCopy()}>{t('Als Kopie speichern')}</Button>
          {!missing && <Button appearance="primary" onClick={() => { setConflict(false); void doSave(true) }}>{t('Überschreiben')}</Button>}
        </DialogActions>
      </DialogBody></DialogSurface></Dialog>
      {printing && <PrintDialog count={st.pages.length} current={cur} onClose={() => setPrinting(false)} run={async (list, progress) => { await printPdf(await build(), { pages: list, onProgress: progress }) }} />}
      {/* [feature:pdfannot2] */}
      {signDlg && <SignDialog kind={signDlg}
        onClose={() => setSignDlg(null)} onUse={(pic, remember) => placePicture(signDlg, pic, remember)} />}
      {stampDlg && <StampImageDialog onClose={() => setStampDlg(false)} onUse={pic => { setStampDlg(false); setPend({ kind: 'stamp', label: t('Eigener Stempel'), color: '#000000', image: pic.data, ratio: pic.ratio }); setTool('place'); setPicked(null) }} />}
      {/* [/feature:pdfannot2] */}
      {/* [feature:pdfpages2] */}
      {dlg && <Pages2Dialogs dlg={dlg} onClose={() => setDlg(null)} name={name} path={path} io={io} count={st.pages.length} cur={cur} chosen={chosenIdx()} marks={topMarks()}
        open={async (d, file) => (await open(d, file))?.data ?? null} // [feature:pdfprotect]
        build={() => build(undefined)} run={runOp} onInsert={insertAt} onReplace={replaceAt} onStatus={setStatus} onSaved={savedAs} />}
      {/* [/feature:pdfpages2] */}
      {/* [feature:pdfprotect] */}
      {askDialog}
      {protDlg === 'apply' && <ApplyDialog unsure={redactAreas().flatMap(a => a.guess.length ? [a.page] : [])} areas={st.annots.reduce((n, a) => n + (a.kind === 'redact' ? a.rects.length : 0), 0)} pages={new Set(st.annots.filter(a => a.kind === 'redact').map(a => a.page)).size} versions={versions} signed={signed} progress={progress}
        run={applyRedact} errText={protErr} onClose={() => { after.current = null; setProtDlg(null) }} onDone={copy => { const next = after.current; after.current = null; setProtDlg(null); setTool('select'); if (!copy) next?.() }} />}
      {protDlg === 'clean' && <CleanDialog signed={signed} find={async () => (await import('./clean.ts')).inspect(await build(undefined))} run={cleanDoc} errText={protErr} onClose={() => setProtDlg(null)} />}
      {protDlg === 'props' && <PropsDialog signed={write && signed} lock={locking} errText={protErr} onClose={() => setProtDlg(null)} read={async () => (await import('./clean.ts')).readProps(write ? await build(undefined) : files.current.base)}
        save={write ? p => runBytes(async b => (await import('./clean.ts')).writeProps(b, p), t('Eigenschaften geändert')) : null} />}
      {protDlg === 'pw' && <SetPasswordDialog current={locking || undefined} hints={[...(versions && !locking ? [t('Die bisherige Datei ohne Passwort bleibt nach dem Speichern unter den Versionen erhalten.')] : []), ...(signed ? [SIGNED()] : [])]} onDone={setPassword} onClose={() => setProtDlg(null)} />}
      {/* [/feature:pdfprotect] */}
      {/* [feature:pdfconvert] */}
      {convDlg && convUi.current && <convUi.current dlg={convDlg} onClose={() => setConvDlg(null)} name={name} path={path} io={io} count={st.pages.length} cur={cur} chosen={chosenIdx()} ocrAllowed={ocrHere} locked={!!locking}
        build={() => write ? build(undefined) : Promise.resolve(files.current.base)} exclusive={exclusive} apply={(b, done) => runBytes(async x => x, done, b)} onInsert={insertAt} onStatus={setStatus} onSaved={savedAs} host={host}
        open={async (d, file) => (await open(d, file))?.data ?? null}
        doc={docTarget && { save: docTarget.save, open: docTarget.open && (p => { openNext.current = () => docTarget.open!(p); void close() }) }} />}
      {/* [/feature:pdfconvert] */}
      {appending && <PickFileDialog title={t('PDF anhängen')} accept={['.pdf']} start={path.slice(0, Math.max(0, path.lastIndexOf('/')))} onPick={p => void appendFrom(async () => ({ name: p, data: (await readFile(p)).data }))} onClose={() => setAppending(false)} />}
    </div>
  )
}

/** Auswahl der Seiten vor dem Drucken: alle, die aktuelle oder ein Bereich wie „1-3,5“ */
function PrintDialog({ count, current, onClose, run }: { count: number; current: number; onClose: () => void; run: (pages: number[] | undefined, progress: (n: number, of: number) => void) => Promise<void> }) {
  const [mode, setMode] = useState<'all' | 'cur' | 'range'>('all')
  const [text, setText] = useState('')
  const [prog, setProg] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const list = mode === 'all' ? undefined : mode === 'cur' ? [current] : parseRange(text, count)
  const bad = mode === 'range' && (!list || !list.length)
  const go = async () => {
    setErr(''); setProg(t('Wird vorbereitet …'))
    try { await run(list ?? undefined, (n, of) => setProg(t('Seite {n} von {of}', { n, of }))); onClose() } catch (e) { setProg(null); setErr((e as Error).message || t('Das hat nicht geklappt.')) }
  }
  return (
    <Dialog open modalType="alert"><DialogSurface style={{ maxWidth: 420 }}><DialogBody>
      <DialogTitle>{t('Drucken')}</DialogTitle>
      <DialogContent>
        <RadioGroup value={mode} onChange={(_, d) => setMode(d.value as 'all' | 'cur' | 'range')} disabled={!!prog}>
          <Radio value="all" label={t('Alle Seiten ({n})', { n: count })} />
          <Radio value="cur" label={t('Aktuelle Seite ({n})', { n: current + 1 })} />
          <Radio value="range" label={t('Seiten')} />
        </RadioGroup>
        {mode === 'range' && <Input value={text} autoFocus placeholder="1-3, 5" aria-label={t('Seiten')} disabled={!!prog} onChange={(_, d) => setText(d.value)} onKeyDown={e => { if (e.key === 'Enter' && !bad) void go() }} style={{ marginTop: 6 }} />}
        {prog && <div style={{ marginTop: 10 }}><Spinner size="tiny" label={prog} /></div>}
        {err && <Text style={{ color: tokens.colorPaletteRedForeground1, display: 'block', marginTop: 8 }}>{err}</Text>}
      </DialogContent>
      <DialogActions fluid>
        <Button onClick={onClose} disabled={!!prog}>{t('Abbrechen')}</Button>
        <Button appearance="primary" disabled={bad || !!prog} onClick={() => void go()}>{t('Drucken')}</Button>
      </DialogActions>
    </DialogBody></DialogSurface></Dialog>
  )
}
// [/feature:pdfedit]
