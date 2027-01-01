// [feature:pdfconvert]
// PDF-Editor Umwandeln: Dialoge zu Dokument, Bildern, Texterkennung, Ausrichten, Verkleinern und Vergleichen.
// Gerechnet wird in toDoc.ts, textLayer.ts, deskew.ts, shrink.ts, imagesPdf.ts und compare.ts; der Server liefert nur die Texterkennung.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Radio, RadioGroup, Spinner, Switch, Text, tokens } from '@fluentui/react-components'
import { ArrowDown20Regular, ArrowUp20Regular, Delete20Regular } from '@fluentui/react-icons'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { api, ApiError, fmtSize, OfflineError, q } from '../api'
import { PickFileDialog } from '../files/PickFileDialog'
import { lang, locale, t, tError } from '../i18n'
import type { Note as DocNote } from '../office/docx/notes.ts'
import { saveBlob } from '../office/files.ts'
import { picture, readImage, redraw, toBytes } from '../office/images.ts'
import { buildZip } from '../office/pw/zipraw.ts'
import { CompareView } from './CompareView'
import { convertEnv, type OcrResult, type OcrState, toUser } from './convertEnv.ts'
import { skewOf, straightenPages } from './deskew.ts'
import { openPdf } from './engine'
import { brokenPdf } from './errors.ts'
import { ImagesError, type ImageSource, imagesToPdf, nameOk, pdfNamed } from './imagesPdf.ts'
import type { PdfIO } from './io'
import { FilePicker, initialSel, type Sel, selIdx, SelPick } from './Pages2Dialogs'
import { PAPER, safeName } from './pages2.ts'
import { protText, Signed } from './ProtectDialogs'
import { isSigned } from './model.ts'
import { shrinkPdf, type SkipReason } from './shrink.ts'
import { isCmv, isEncrypted, isTresor, SealedTargetError, sealedSources, targetAllowed, vaultLocked } from '../tresor/paths.ts'
import { useTresor } from '../tresor/tresor'
import { applyOcr, pagesWithoutText } from './textLayer.ts'
import { type Note, PdfDocError, pdfToDoc } from './toDoc.ts'

export type ConvDlg = 'doc' | 'pics' | 'images' | 'ocr' | 'deskew' | 'shrink' | 'compare'
export interface DocTarget {
  /** Speichert das Dokument neben der PDF; liefert den Pfad oder leer, wenn das Programm es selbst öffnet */
  save: (text: string) => Promise<string>
  /** Öffnet das gespeicherte Dokument */
  open?: (path: string) => void
}
/** Was die Dateiansicht für neue Dateien bereitstellt: Ordner wählen und die Meldung danach */
export interface SaveHost {
  /** Ordnerauswahl der Ablage; bestätigen lässt sich nur ein Ordner mit Schreibrecht. sealedOnly: nur ein verschlüsselter Ordner, weil Inhalt aus dem Tresor stammt */
  pick: (p: { start: string; sealedOnly: boolean; onPick: (folder: string) => void; onClose: () => void }) => ReactNode
  /** Der Ordner, wie ihn die Oberfläche nennt */
  label: (folder: string) => string
  /** Meldung mit Speicherort, „Öffnen“ und „Speicherort öffnen“. leave: erst den Editor verlassen (er fragt bei Ungespeichertem nach) */
  saved: (path: string, leave?: (then: () => void) => void) => void
}
/** Name ohne Endung und Ordner einer neuen PDF, wie im Dialog gewählt. from: Pfade der Bilder aus der Ablage, die in der PDF stehen */
export interface Place { name: string; folder: string; from?: string[] }
/** Hinweis im Dialog und Text, wenn das Speichern abgelehnt wird */
const sealedText = () => t('Bilder aus dem Tresor lassen sich nur im Tresor als PDF speichern.')
export interface ConvertProps {
  dlg: ConvDlg; onClose: () => void; name: string; path: string; io: PdfIO
  count: number; cur: number; chosen: number[]
  /** Aktueller Stand mit allen Änderungen als Datei */
  build: () => Promise<Uint8Array>
  /** Sperrt den Editor, solange gerechnet wird: Der Stand darf sich nicht ändern */
  exclusive: <T>(fn: () => Promise<T>) => Promise<T>
  /** Ersetzt den Inhalt der Datei (mit Rückgängig) */
  apply: (bytes: Uint8Array, done: string) => Promise<void>
  onInsert: (data: Uint8Array, pages: number[], at: number) => Promise<void>
  onStatus: (s: string) => void
  /** Eine neue Datei liegt in der Ablage: Name und, wenn es nicht der Ordner der PDF ist, ihr Ordner */
  onSaved: (name: string, folder?: string) => void
  host?: SaveHost
  open: (data: Uint8Array, name: string) => Promise<Uint8Array | null>
  doc?: DocTarget
  /** false: Datei auf dem Gerät oder im Tresor; ihr Inhalt geht nicht an den Server */
  ocrAllowed: boolean
  /** Die PDF ist mit einem Passwort geschützt */
  locked: boolean
}

/** Höchstzahl der Seiten, die in einem Durchgang erkannt werden */
const OCR_MAX = 500
const PICS_MAX = 200, IMAGES_MAX = 200
/** Heruntergeladene Bilder liegen bis zum Ende im Speicher, das Archiv noch einmal */
const PICS_BYTES = 700 * 1024 * 1024
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const baseName = (name: string) => safeName(name.replace(/\.pdf$/i, ''), 80) || 'PDF'
const pageList = (l: number[]) => [...new Set(l)].sort((a, b) => a - b).map(n => n + 1).join(', ')
const degText = (n: number) => `${n.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`

/** Fehler mit fertigem Text für den Anwender */
class Told extends Error {}
export const convErr = (e: unknown): string => {
  if (e instanceof Told || (e as Error)?.name === 'DriveRead') return (e as Error).message
  if (e instanceof PdfDocError) return e.code === 'images' ? t('Das Dokument ist mit seinen Bildern zu groß. Ohne Bilder lässt es sich umwandeln.') : e.code === 'text' ? t('Das Dokument ist zu groß. Wähle weniger Seiten.') : t('Die PDF lässt sich nicht umwandeln.')
  if (e instanceof ImagesError) return t('Ein Bild lässt sich nicht einfügen.')
  // Abgelehnt vor dem Hochladen (io.ts) oder vom Server
  if (e instanceof SealedTargetError || (e instanceof ApiError && e.status === 403 && e.data?.code === 'sealed_target')) return sealedText()
  // Mit Kennung kommt die Meldung von der Texterkennung; 413 heißt dort, dass das Bild einer Seite zu groß ist
  if (e instanceof ApiError) return e.status === 413 && !e.data?.code ? t('Die Datei ist zu groß zum Speichern.') : tError(e.message)
  return protText(e) ?? ((e as Error)?.name === 'PasswordException' ? t('Die PDF ist mit einem Passwort geschützt.') : e instanceof OfflineError ? t('Der Server ist nicht erreichbar.') : brokenPdf(e) ? t('Die PDF lässt sich nicht öffnen.') : t('Das hat nicht geklappt.'))
}

// ---------------------------------------------------------------- Bausteine
function Frame({ title, width = 480, busy, err, info, children, actions }: { title: string; width?: number; busy?: string | null; err?: string; /** Ergebnis ohne Änderung */ info?: string; children: ReactNode; actions: ReactNode }) {
  return <Dialog open modalType="alert"><DialogSurface style={{ maxWidth: width }}><DialogBody>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
      {busy && <div role="status" style={{ marginTop: 10 }}><Spinner size="tiny" label={busy} /></div>}
      {info && <Text role="status" style={{ display: 'block', marginTop: 8 }}>{info}</Text>}
      {err && <Text role="alert" style={{ color: tokens.colorPaletteRedForeground1, display: 'block', marginTop: 8 }}>{err}</Text>}
    </DialogContent>
    <DialogActions fluid>{actions}</DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
const Done = ({ title, lines, onClose, more }: { title: string; lines: string[]; onClose: () => void; more?: ReactNode }) =>
  <Frame title={title} actions={<>{more}<Button appearance={more ? 'secondary' : 'primary'} onClick={onClose}>{t('Schließen')}</Button></>}>{lines.map(x => <Text key={x}>{x}</Text>)}</Frame>

/** Arbeit im Dialog mit Fortschritt; Abbrechen beendet sie, der Dialog bleibt offen */
function useJob() {
  const [busy, setBusy] = useState<string | null>(null), [ending, setEnding] = useState(false), [err, setErr] = useState(''), [info, setInfo] = useState(''), stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const go = async (fn: (signal: AbortSignal, say: (s: string) => void) => Promise<void>) => {
    if (stop.current) return
    const c = stop.current = new AbortController()
    setErr(''); setInfo(''); setBusy(t('Wird bearbeitet …'))
    // Erst zeichnen, dann rechnen
    await new Promise(r => setTimeout(r, 30))
    try { await fn(c.signal, s => { if (!c.signal.aborted) setBusy(s) }) } catch (e) { if (!c.signal.aborted) setErr(convErr(e)) } finally { stop.current = null; setBusy(null); setEnding(false) }
  }
  return { busy, err, setErr, info, setInfo, go, ending, stop: () => { if (!stop.current) return; setEnding(true); setBusy(t('Wird abgebrochen …')); stop.current.abort() } }
}
type Job = ReturnType<typeof useJob>
const Cancel = ({ job, onClose }: { job: Job; onClose: () => void }) => <Button disabled={job.ending} onClick={() => job.busy ? job.stop() : onClose()}>{t('Abbrechen')}</Button>
const step = (n: number, of: number) => t('Seite {n} von {of}', { n, of })

/** Stand beim Öffnen des Dialogs; der Editor dahinter ändert sich nicht, solange er offen ist */
function useBase(p: ConvertProps, scan: boolean) {
  const [v, setV] = useState<{ bytes: Uint8Array; signed: boolean; none: number[]; little: number[]; unreadable: number[] } | null>(null), [err, setErr] = useState('')
  useEffect(() => {
    const c = new AbortController()
    void (async () => {
      try {
        const bytes = await p.build(), s = scan ? await pagesWithoutText(bytes, { signal: c.signal }) : null
        if (!c.signal.aborted) setV({ bytes, signed: isSigned(bytes), none: s?.pages ?? [], little: s?.little ?? [], unreadable: s?.unreadable ?? [] })
      } catch (e) { if (!c.signal.aborted) setErr(convErr(e)) }
    })()
    return () => c.abort()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return { v, err }
}

/** Gibt es hier Texterkennung? null: wird noch geprüft */
function useOcrState(ask = true) {
  const [s, setS] = useState<OcrState | null>(null)
  const load = () => { if (!ask) { setS({ available: false }); return } api.get<OcrState>('/api/pdf/ocr').then(setS, () => setS({ available: false })) }
  useEffect(load, [])
  return { ocr: s, again: load }
}

// ---- Texterkennung
const perPage = (e: unknown) => e instanceof ApiError && (['too_big', 'too_many_pixels', 'format', 'unreadable', 'failed', 'timeout'].includes(e.data?.code) || (!e.data?.code && [500, 502, 504].includes(e.status)))
/** Erkennt die Seiten zu zweit nebeneinander; failed: Seiten ohne Ergebnis, why: Grund, wenn es nach einem Teil der Seiten nicht weiterging */
async function recognize(bytes: Uint8Array, pages: number[], signal: AbortSignal, say: (n: number) => void) {
  const env = convertEnv(bytes), out: { page: number; ocr: OcrResult }[] = [], todo = pages.slice()
  let n = 0, why = ''
  // Scheitert eine Reihe ganz, hört auch die andere auf
  const both = new AbortController(), stop = () => both.abort(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  const row = async () => {
    for (let page = todo.shift(); page !== undefined; page = todo.shift()) {
      both.signal.throwIfAborted()
      try { out.push({ page, ocr: await env.ocr(page, both.signal) }) } catch (e) { if (!perPage(e) || (!out.length && n >= 5)) throw e }
      say(++n)
    }
  }
  try { signal.throwIfAborted(); await Promise.all([row(), row()].map(r => r.catch(e => { both.abort(e); throw e }))) } catch (e) {
    // Bricht die Verbindung ab, bleiben die schon erkannten Seiten erhalten
    if (signal.aborted || !out.length) throw e
    why = convErr(e)
  } finally { signal.removeEventListener('abort', stop); env.close() }
  return { found: out.sort((a, b) => a.page - b.page), failed: pages.filter(i => !out.some(x => x.page === i)), why }
}
const ocrText = (r: OcrResult) => ({ words: r.words.map(w => ({ ...toUser(r.transform, w.x, w.y, w.w, w.h), t: w.t, line: w.l, par: w.p, block: w.b })) })

/** Texterkennung nur für eine der beiden Sprachen eingerichtet */
function Languages({ ocr }: { ocr: OcrState }) {
  const l = ocr.languages
  if (!l || (l.includes('deu') && l.includes('eng'))) return null
  return <Text>{l.includes('eng') ? t('Auf diesem Server fehlen die Sprachdaten für Deutsch. Umlaute und ß werden falsch erkannt.') : t('Auf diesem Server fehlen die Sprachdaten für Englisch. Englischer Text wird ungenauer erkannt.')}</Text>
}
const readText = (n: number) => n === 1 ? t('Text erkannt auf 1 Seite') : t('Text erkannt auf {n} Seiten', { n })

function NoOcr({ again }: { again: () => void }) {
  void again
  return <Text>{t('Auf diesem Server ist keine Texterkennung eingerichtet.')}</Text>
}

/** Winkel der Seiten, die schief stehen */
async function skewed(bytes: Uint8Array, pages: number[], signal: AbortSignal, say: (n: number) => void) {
  const env = convertEnv(bytes), out = new Map<number, number>()
  try { for (const [i, page] of pages.entries()) { say(i + 1); const d = skewOf(await env.gray(page, 1600, signal)); if (Math.abs(d) >= 0.1) out.set(page, d) } } finally { env.close() }
  return out
}

function OcrDialog({ p }: { p: ConvertProps }) {
  const { v, err: loadErr } = useBase(p, true), { ocr, again } = useOcrState(p.ocrAllowed), job = useJob()
  const [mode, setMode] = useState<'all' | 'range'>('all'), [sel, setSel] = useState<Sel>({ mode: 'cur', text: '' }), [little, setLittle] = useState(false), [turn, setTurn] = useState(false)
  const [lines, setLines] = useState<string[] | null>(null)
  const open = v ? [...v.none, ...(little ? v.little : [])].sort((a, b) => a - b) : []
  const picked = selIdx(sel, p.count, p.cur, p.chosen), pages = mode === 'all' ? open : open.filter(i => picked?.includes(i)), many = pages.length > OCR_MAX
  if (lines) return <Done title={t('Text erkannt')} lines={lines} onClose={p.onClose} />
  const run = () => job.go((signal, say) => p.exclusive(async () => {
    let bytes = v!.bytes, upright = 0
    if (turn) {
      const angles = await skewed(bytes, pages, signal, n => say(t('Ausrichten: {s}', { s: step(n, pages.length) })))
      if (angles.size) { const r = await straightenPages(bytes, angles, signal); bytes = r.bytes; upright = r.upright }
    }
    say(step(1, pages.length))
    const { found, failed, why } = await recognize(bytes, pages, signal, n => say(step(Math.min(n + 1, pages.length), pages.length)))
    const { bytes: out, report } = await applyOcr(bytes, found, { signal })
    const empty = found.filter(f => !f.ocr.words.length).map(f => f.page), bad = [...failed, ...report.failed]
    if (!report.words) { job.setErr(bad.length ? t('Nicht erkannt: Seite {n}', { n: pageList(bad) }) : t('Auf den Seiten wurde kein Text gefunden.')); return }
    signal.throwIfAborted()
    await p.apply(out, readText(found.length - empty.length - report.failed.length))
    const l = [...(why ? [why] : []), ...(empty.length ? [t('Kein Text gefunden: Seite {n}', { n: pageList(empty) })] : []), ...(bad.length ? [t('Nicht erkannt: Seite {n}', { n: pageList(bad) })] : []),
      ...(upright ? [t('Formularfelder und Notizen sind verschoben, aber nicht gedreht: {n}', { n: upright })] : [])]
    if (l.length) setLines([readText(found.length - empty.length - report.failed.length), ...l]); else p.onClose()
  }))
  const ready = !!v && !!ocr
  return <Frame title={t('Text erkennen')} busy={job.busy ?? (!ready && !loadErr ? t('Wird durchsucht …') : null)} err={job.err || loadErr || (many ? t('Höchstens {n} Seiten auf einmal.', { n: OCR_MAX }) : '')} actions={<>
    <Cancel job={job} onClose={p.onClose} />
    <Button appearance="primary" disabled={!!job.busy || !ocr?.available || !pages.length || many} onClick={() => void run()}>{t('Erkennen')}</Button>
  </>}>
    {ready && !ocr.available && <NoOcr again={again} />}
    {ready && ocr.available && <fieldset disabled={!!job.busy} style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <RadioGroup value={mode} disabled={!!job.busy} onChange={(_, d) => setMode(d.value as 'all' | 'range')}>
        <Radio value="all" label={t('Alle Seiten ohne Text ({n})', { n: open.length })} />
        <Radio value="range" label={t('Auswahl')} />
      </RadioGroup>
      {!v.none.length && !v.little.length && !v.unreadable.length && <Text>{t('Alle Seiten enthalten bereits Text.')}</Text>}
      {mode === 'range' && <><SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} /><Text>{t('Davon ohne Text: {n}', { n: pages.length })}</Text></>}
      {v.little.length > 0 && <Switch checked={little} disabled={!!job.busy} onChange={(_, d) => setLittle(d.checked)} label={t('Auch Scans mit wenig Text ({n})', { n: v.little.length })} />}
      <Switch checked={turn} disabled={!!job.busy} onChange={(_, d) => setTurn(d.checked)} label={t('Schiefe Seiten vorher ausrichten')} />
      <Languages ocr={ocr} />
      {v.unreadable.length > 0 && <Text>{t('Nicht lesbar: Seite {n}', { n: pageList(v.unreadable) })}</Text>}
      {v.signed && <Signed />}
    </fieldset>}
  </Frame>
}

function DeskewDialog({ p }: { p: ConvertProps }) {
  const { v, err: loadErr } = useBase(p, false), job = useJob()
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen)), [found, setFound] = useState<Map<number, number> | null>(null), [on, setOn] = useState<Set<number>>(new Set()), [lines, setLines] = useState<string[] | null>(null)
  const pages = selIdx(sel, p.count, p.cur, p.chosen)
  if (lines) return <Done title={t('Seiten ausgerichtet')} lines={lines} onClose={p.onClose} />
  const look = () => job.go(async (signal, say) => {
    const m = await skewed(v!.bytes, pages!, signal, n => say(step(n, pages!.length)))
    if (!m.size) { job.setInfo(t('Keine schiefen Seiten gefunden.')); return }
    setFound(m); setOn(new Set(m.keys()))
  })
  const run = () => job.go((signal) => p.exclusive(async () => {
    const r = await straightenPages(v!.bytes, new Map([...found!].filter(([i]) => on.has(i))), signal), n = on.size - r.failed.length
    if (!n) throw new Error('failed')
    await p.apply(r.bytes, t('Ausgerichtete Seiten: {n}', { n }))
    const l = [...(r.failed.length ? [t('Nicht ausgerichtet: Seite {n}', { n: pageList(r.failed) })] : []), ...(r.upright ? [t('Formularfelder und Notizen sind verschoben, aber nicht gedreht: {n}', { n: r.upright })] : [])]
    if (l.length) setLines(l); else p.onClose()
  }))
  return <Frame title={t('Scan ausrichten')} info={job.info} busy={job.busy ?? (!v && !loadErr ? t('Wird geladen …') : null)} err={job.err || loadErr} actions={<>
    <Cancel job={job} onClose={p.onClose} />
    {found ? <Button appearance="primary" disabled={!!job.busy || !on.size} onClick={() => void run()}>{t('Ausrichten')}</Button>
      : <Button appearance="primary" disabled={!!job.busy || !v || !pages} onClick={() => void look()}>{t('Prüfen')}</Button>}
  </>}>
    {!found && <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />}
    {found && <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
      {[...found].map(([i, d]) => <Checkbox key={i} disabled={!!job.busy} checked={on.has(i)} label={`${t('Seite {n}', { n: i + 1 })}: ${degText(Math.abs(d))}`}
        onChange={(_, x) => setOn(s => { const n = new Set(s); if (x.checked) n.add(i); else n.delete(i); return n })} />)}
    </div>}
    {v?.signed && <Signed />}
  </Frame>
}

// ---------------------------------------------------------------- Verkleinern
const SKIPS: Record<SkipReason, () => string> = {
  bitonal: () => t('Schwarz-Weiß-Scans'), format: () => t('JPEG 2000, JBIG2 oder Fax'), colors: () => t('Druckfarben'), colorkey: () => t('durchsichtige Farbe'), matte: () => t('durchsichtige Farbe'),
  size: () => t('sehr große Bilder'), decode: () => t('nicht lesbar'), encode: () => t('nicht lesbar'), broken: () => t('nicht lesbar'), page: () => t('Größe auf der Seite unbekannt'), inline: () => t('Teil des Seiteninhalts'), gray: () => t('in Graustufen nicht kleiner'),
}
const DPI = [72, 100, 150, 200, 300], QUALITY: [string, number, () => string][] = [['low', 0.5, () => t('Niedrig')], ['mid', 0.72, () => t('Mittel')], ['high', 0.88, () => t('Hoch')]]
function ShrinkDialog({ p }: { p: ConvertProps }) {
  const { v, err: loadErr } = useBase(p, false), job = useJob()
  const [dpi, setDpi] = useState(150), [q1, setQ] = useState('mid'), [gray, setGray] = useState(false), [lines, setLines] = useState<string[] | null>(null)
  if (lines) return <Done title={t('Dateigröße verringert')} lines={lines} onClose={p.onClose} />
  const run = (copy: boolean) => job.go((signal, say) => p.exclusive(async () => {
    const env = convertEnv(v!.bytes)
    try {
      const r = await shrinkPdf(v!.bytes, { dpi, quality: QUALITY.find(x => x[0] === q1)![1], gray, signal, onProgress: (phase, n, of) => { if (phase === 'images' && of) say(t('Bild {n} von {of}', { n: Math.min(n + 1, of), of })) } }, env)
      if (r.after >= r.before) { job.setInfo(t('Mit diesen Einstellungen wird die Datei nicht kleiner.')); return }
      signal.throwIfAborted()
      const size = t('{a} statt {b}', { a: fmtSize(r.after), b: fmtSize(r.before) })
      if (copy) p.onSaved(await p.io.beside(t('verkleinert'), r.bytes)); else await p.apply(r.bytes, size)
      const why = new Map<string, number>()
      for (const s of r.images.skipped) why.set(SKIPS[s.why](), (why.get(SKIPS[s.why]()) ?? 0) + s.n)
      setLines([size, t('Verkleinerte Bilder: {n}', { n: r.images.changed }), ...(r.images.tinted ? [t('Verkleinert, aber weiter farbig: {n}', { n: r.images.tinted })] : []), ...(why.size ? [t('Unveränderte Bilder: {list}', { list: [...why].map(([k, n]) => `${k} (${n})`).join(', ') })] : [])])
    } finally { env.close() }
  }))
  const off = !!job.busy || !v
  return <Frame title={t('Dateigröße verringern')} info={job.info} busy={job.busy ?? (!v && !loadErr ? t('Wird geladen …') : null)} err={job.err || loadErr} actions={<>
    <Cancel job={job} onClose={p.onClose} />
    <Button disabled={off} onClick={() => void run(true)}>{t('Als neue PDF speichern')}</Button>
    <Button appearance="primary" disabled={off} onClick={() => void run(false)}>{t('Verringern')}</Button>
  </>}>
    {v && <Text>{t('Dateigröße')}: {fmtSize(v.bytes.length)}</Text>}
    <Field label={t('Auflösung der Bilder')}>
      <Dropdown disabled={!!job.busy} value={`${dpi} dpi`} selectedOptions={[String(dpi)]} onOptionSelect={(_, d) => d.optionValue && setDpi(Number(d.optionValue))}>{DPI.map(n => <Option key={n} value={String(n)}>{`${n} dpi`}</Option>)}</Dropdown>
    </Field>
    <Field label={t('Bildqualität')}>
      <RadioGroup layout="horizontal" disabled={!!job.busy} value={q1} onChange={(_, d) => setQ(d.value)}>{QUALITY.map(([k, , label]) => <Radio key={k} value={k} label={label()} />)}</RadioGroup>
    </Field>
    <Switch checked={gray} disabled={!!job.busy} onChange={(_, d) => setGray(d.checked)} label={t('Bilder in Graustufen')} />
    {v?.signed && <Signed />}
  </Frame>
}

/** Bilder, Archive und Dokumente, die aus einer geschützten PDF entstehen, sind für jeden lesbar */
const Unlocked = () => <Text>{t('Neue Dateien sind nicht mit dem Passwort der PDF geschützt.')}</Text>

// ---------------------------------------------------------------- Seiten als Bilder
function PicsDialog({ p }: { p: ConvertProps }) {
  const { v, err: loadErr } = useBase(p, false), job = useJob()
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen)), [type, setType] = useState<'image/png' | 'image/jpeg'>('image/png'), [dpi, setDpi] = useState(150), [zip, setZip] = useState(false), [to, setTo] = useState<'here' | 'down'>(p.io.file ? 'here' : 'down')
  const pages = selIdx(sel, p.count, p.cur, p.chosen), many = !!pages && pages.length > PICS_MAX
  const [lines, setLines] = useState<string[] | null>(null)
  if (lines) return <Done title={t('Seiten als Bilder')} lines={lines} onClose={p.onClose} />
  const run = () => job.go((signal, say) => p.exclusive(async () => {
    const env = convertEnv(v!.bytes), ext = type === 'image/png' ? '.png' : '.jpg', wide = String(p.count).length, less: number[] = []
    const pack = pages!.length > 1 && (zip || to === 'down'), files: { name: string; data: Uint8Array }[] = []
    let saved = 0, sum = 0
    try {
      for (const [i, page] of pages!.entries()) {
        say(step(i + 1, pages!.length))
        const img = await env.pageImage(page, { dpi, type, quality: 0.92, signal })
        if (img.dpi < dpi * 0.98) less.push(page)
        const file = { name: `${baseName(p.name)} (${t('Seite {r}', { r: String(page + 1).padStart(wide, '0') })})${ext}`, data: img.data }
        if (pack || to === 'down') { files.push(file); if ((sum += img.data.length) > PICS_BYTES) throw new Told(t('Die Bilder sind zusammen zu groß. Wähle weniger Seiten oder eine geringere Auflösung.')) } else { signal.throwIfAborted(); await p.io.file!(file.name, file.data, type); saved++ }
      }
      signal.throwIfAborted()
      let done = t('Gespeicherte Bilder: {n}', { n: saved }), made = ''
      if (files.length) {
        const one = pack ? { name: `${baseName(p.name)}.zip`, data: buildZip(files.map(f => ({ ...f, method: 0 as const, size: f.data.length }))) } : files[0], mime = pack ? 'application/zip' : type
        if (to === 'down') { saveBlob(new Blob([one.data as BlobPart], { type: mime }), one.name); done = t('Heruntergeladen: {name}', { name: one.name }) } else done = t('Gespeichert als {name}', { name: made = await p.io.file!(one.name, one.data, mime) })
      }
      if (made) p.onSaved(made); else p.onStatus(done)
      if (less.length) setLines([done, t('Mit geringerer Auflösung gespeichert: Seite {n}', { n: pageList(less) })]); else p.onClose()
    } catch (e) {
      // Schon abgelegte Bilder bleiben liegen; das soll nicht unbemerkt sein
      if (saved) p.onStatus(t('Gespeicherte Bilder: {n}', { n: saved }))
      throw e
    } finally { env.close() }
  }))
  return <Frame title={t('Seiten als Bilder')} busy={job.busy ?? (!v && !loadErr ? t('Wird geladen …') : null)} err={job.err || loadErr || (many ? t('Höchstens {n} Seiten auf einmal.', { n: PICS_MAX }) : '')} actions={<>
    <Cancel job={job} onClose={p.onClose} />
    <Button appearance="primary" disabled={!!job.busy || !v || !pages || many} onClick={() => void run()}>{to === 'down' ? t('Herunterladen') : t('Speichern')}</Button>
  </>}>
    <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
      <Field label={t('image|Format')}><Dropdown style={{ minWidth: 0 }} value={type === 'image/png' ? 'PNG' : 'JPEG'} selectedOptions={[type]} onOptionSelect={(_, d) => d.optionValue && setType(d.optionValue as typeof type)}><Option value="image/png">PNG</Option><Option value="image/jpeg">JPEG</Option></Dropdown></Field>
      <Field label={t('image|Auflösung')}><Dropdown style={{ minWidth: 0 }} value={`${dpi} dpi`} selectedOptions={[String(dpi)]} onOptionSelect={(_, d) => d.optionValue && setDpi(Number(d.optionValue))}>{[72, 96, 150, 200, 300, 600].map(n => <Option key={n} value={String(n)}>{`${n} dpi`}</Option>)}</Dropdown></Field>
    </div>
    {p.io.file && <Field label={t('Ziel')}><RadioGroup value={to} onChange={(_, d) => setTo(d.value as 'here' | 'down')}>
      <Radio value="here" label={t('Im Ordner der PDF')} />
      <Radio value="down" label={t('Herunterladen')} />
    </RadioGroup></Field>}
    {to === 'here' && (pages?.length ?? 0) > 1 && <Switch checked={zip} onChange={(_, d) => setZip(d.checked)} label={t('Als ZIP-Datei zusammenfassen')} />}
    {p.locked && <Unlocked />}
  </Frame>
}

// ---------------------------------------------------------------- PDF aus Bildern
/** from: Pfad in der Ablage; fehlt bei Bildern vom Gerät */
interface Img { key: number; name: string; src: ImageSource; url: string; from?: string }
/** Bilddatei für die PDF vorbereiten: aufrecht, höchstens 300 dpi auf A4; null: nicht lesbar */
async function prepare(file: File): Promise<ImageSource | null> {
  let f = await readImage(file, 3508, 8 * 1024 * 1024)
  if (!f) return null
  let b = toBytes(f), s = picture(b)
  if (!s || s.turned || !['image/png', 'image/jpeg'].includes(s.mime)) { f = await redraw(f); if (!f) return null; b = toBytes(f); s = picture(b) }
  return s && { bytes: b, mime: s.mime as ImageSource['mime'], w: s.w, h: s.h }
}
/** Mit Bildart: Ohne sie rechnet readImage das Bild neu, statt es unverändert zu übernehmen */
const loadImage = async (path: string) => {
  const b = await api.blob('/api/files/download?' + q({ path, inline: true }))
  return new File([b], path.slice(path.lastIndexOf('/') + 1), { type: picture(new Uint8Array(await b.arrayBuffer()))?.mime ?? b.type })
}

/** start: Bilder der Ablage, die schon gewählt sind. onInsert: in die geöffnete PDF einfügen */
export function ImagesDialog({ start = [], folder, ablage = true, title, name, save, onInsert, onClose, exclusive = fn => fn(), place, host }: {
  /** Vorgabe für Name und Ordner der neuen PDF; beides lässt sich im Dialog ändern. Fehlt sie, legt der Aufrufer das Ziel fest */
  place?: Place; host?: SaveHost
  exclusive?: ConvertProps['exclusive']; start?: string[]; folder: string; ablage?: boolean; title: string; name: string; save: (bytes: Uint8Array, at?: Place) => Promise<void>; onInsert?: (bytes: Uint8Array, count: number) => Promise<void>; onClose: () => void }) {
  const job = useJob(), [items, setItems] = useState<Img[]>([]), [pick, setPick] = useState(false), input = useRef<HTMLInputElement>(null), seq = useRef(0), all = useRef<string[]>([])
  const [size, setSize] = useState('A4'), [orientation, setOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto'), [margin, setMargin] = useState('10')
  const target = place && host, [as, setAs] = useState(place?.name ?? ''), [into, setInto] = useState(place?.folder ?? ''), [choosing, setChoosing] = useState(false)
  const add = (list: { name: string; from?: string; get: () => Promise<File> }[]) => job.go((signal, say) => exclusive(async () => {
    let cut = '', locked = false
    const bad: string[] = [], gone: string[] = [], room = IMAGES_MAX - items.length
    const some = (l: string[]) => l.slice(0, 5).join(', ') + (l.length > 5 ? ' …' : '')
    for (const [i, f] of list.slice(0, room).entries()) {
      if (cut) { gone.push(f.name); continue }
      say(t('Bild {n} von {of}', { n: i + 1, of: Math.min(room, list.length) }))
      // Eine fehlende Datei hält die übrigen nicht auf; ohne Verbindung hat keine mehr Aussicht
      const file = await f.get().catch(e => { signal.throwIfAborted(); if (e instanceof OfflineError) cut = convErr(e); if (vaultLocked(e)) locked = true; return null })
      if (!file) { gone.push(f.name); continue }
      const src = await prepare(file)
      signal.throwIfAborted()
      if (!src) { bad.push(f.name); continue }
      const url = URL.createObjectURL(new Blob([src.bytes as BlobPart], { type: src.mime }))
      all.current.push(url)
      setItems(l => [...l, { key: ++seq.current, name: f.name, src, url, from: f.from }])
      // Ein Bild aus dem Tresor kommt dazu: Liegt der Zielordner außerhalb, gilt der Ordner dieses Bilds
      // Der Ordner davor bleibt gemerkt, solange niemand selbst einen wählt (siehe unten)
      if (isEncrypted(f.from)) setInto(cur => { if (isEncrypted(cur)) return cur; const set = dirOf(f.from!); moved.current = { back: cur, set }; return set })
    }
    if (locked) dropCmv()
    const l = [...(cut ? [cut] : []), ...(gone.length ? [t('Nicht geladen ({n}): {list}', { n: gone.length, list: some(gone) })] : []), ...(bad.length ? [t('Nicht lesbar ({n}): {list}', { n: bad.length, list: some(bad) })] : []), ...(list.length > room ? [t('Höchstens {n} Bilder auf einmal.', { n: IMAGES_MAX })] : [])]
    if (l.length) job.setErr(l.join(' · '))
  }))
  useEffect(() => { if (start.length) void add(start.map(x => ({ name: x.slice(x.lastIndexOf('/') + 1), from: x, get: () => loadImage(x) }))); return () => all.current.forEach(u => URL.revokeObjectURL(u)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const free = (url: string) => { URL.revokeObjectURL(url); all.current = all.current.filter(u => u !== url) }
  /** Der Server hat einen eigenen Cryptomator-Tresor gesperrt (423, etwa nach der Zeit ohne Nutzung): Bilder aus solchen Tresoren bleiben weder in der Vorschau noch im Speicher stehen.
   *  Der Dialog bleibt offen und zeigt die Meldung des Servers; er erfährt vom Sperren erst mit dieser Antwort */
  const dropCmv = () => setItems(l => { l.forEach(i => { if (isCmv(i.from)) free(i.url) }); return l.filter(i => !isCmv(i.from)) })
  /** Zielordner, den der Dialog selbst auf den Ordner eines Tresorbilds gesetzt hat, und der Ordner davor */
  const moved = useRef<{ back: string; set: string } | null>(null)
  /** Pfade der Bilder aus der Ablage, die in der PDF stehen; entfernte zählen nicht */
  const from = items.flatMap(i => i.from ? [i.from] : []), sealed = sealedSources(from)
  /** Die neue PDF geht in den gewählten Ordner, sonst in den Ordner, den der Aufrufer vorgibt; eingefügt wird in die geöffnete PDF in diesem Ordner */
  const allowed = targetAllowed(from, target ? into : folder), allowedHere = targetAllowed(from, folder)
  // Der Tresor wird gesperrt: Bilder aus ihm bleiben weder in der Vorschau noch im Speicher stehen
  const tresor = useTresor(), shut = !!tresor && !tresor.open && (items.some(i => isTresor(i.from)) || (!!job.busy && start.some(isTresor)))
  useEffect(() => {
    if (!shut) return
    all.current.forEach(u => URL.revokeObjectURL(u)); all.current = []
    setItems([])
    onClose()
  }, [shut]) // eslint-disable-line react-hooks/exhaustive-deps
  // Kein Bild aus dem Tresor mehr in der Liste: Hat der Dialog den Zielordner selbst gewechselt und steht er noch dort, gilt wieder der Ordner davor
  useEffect(() => {
    const m = moved.current
    if (sealed || !m) return
    moved.current = null
    setInto(cur => cur === m.set ? m.back : cur)
  }, [sealed])
  const move = (i: number, d: number) => setItems(l => { const n = l.slice();[n[i], n[i + d]] = [n[i + d], n[i]]; return n })
  const mm = Number(margin.replace(',', '.')), ok = margin.trim() !== '' && mm >= 0 && mm <= 100
  const run = (insert: boolean) => job.go(async (signal, say) => {
    const bytes = await exclusive(() => imagesToPdf(items.map(i => i.src), { size, orientation, margin: size === 'image' ? 0 : mm, signal, onProgress: (n, of) => say(t('Bild {n} von {of}', { n: Math.min(n + 1, of), of })) }))
    signal.throwIfAborted()
    // Geprüft wird auch in io.ts und am Server; hier, damit es ohne gewählten Ordner und beim Einfügen ebenso gilt
    if (!(insert ? allowedHere : allowed)) throw new SealedTargetError()
    try { if (insert) await onInsert!(bytes, items.length); else await save(bytes, target ? { name: pdfNamed(as), folder: into, from } : undefined) }
    catch (e) { if (vaultLocked(e)) dropCmv(); throw e }
    onClose()
  })
  const sizes: [string, string][] = [['image', t('Wie das Bild')], ...PAPER.map(x => [x.id, x.id] as [string, string])], turns: [typeof orientation, string][] = [['auto', t('Automatisch')], ['portrait', t('Hochformat')], ['landscape', t('Querformat')]]
  const off = !!job.busy || !items.length || (size !== 'image' && !ok)
  return <Frame title={title} width={560} busy={job.busy} err={job.err} actions={<>
    <Cancel job={job} onClose={onClose} />
    {onInsert && <Button disabled={off || !allowedHere} onClick={() => void run(true)}>{t('In diese PDF einfügen')}</Button>}
    <Button appearance="primary" disabled={off || !allowed || (!!target && !nameOk(as))} onClick={() => void run(false)}>{t('Als neue PDF speichern')}</Button>
  </>}>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {ablage && <Button disabled={!!job.busy} onClick={() => setPick(true)}>{t('Aus der Ablage …')}</Button>}
      <Button disabled={!!job.busy} onClick={() => input.current?.click()}>{t('Vom Gerät …')}</Button>
      <input ref={input} type="file" accept="image/*" multiple hidden aria-label={t('Bilder vom Gerät wählen')} onChange={e => { const l = [...e.target.files ?? []]; e.target.value = ''; if (l.length) void add(l.map(f => ({ name: f.name, get: async () => f }))) }} />
      {pick && <PickFileDialog title={t('Bild wählen')} accept={IMAGE_EXT} start={folder} onClose={() => setPick(false)} onPick={x => { setPick(false); void add([{ name: x.slice(x.lastIndexOf('/') + 1), from: x, get: () => loadImage(x) }]) }} />}
    </div>
    <div role="list" aria-label={name} style={{ display: 'flex', flexDirection: 'column', gap: 2, height: target ? 150 : 200, overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: 4 }}>
      {items.map((it, i) => <div key={it.key} role="listitem" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <img src={it.url} alt="" style={{ width: 40, height: 40, objectFit: 'contain', flexShrink: 0, background: tokens.colorNeutralBackground3 }} />
        <Text style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</Text>
        <Button appearance="subtle" size="small" icon={<ArrowUp20Regular />} aria-label={t('Nach oben')} disabled={!!job.busy || i === 0} onClick={() => move(i, -1)} />
        <Button appearance="subtle" size="small" icon={<ArrowDown20Regular />} aria-label={t('Nach unten')} disabled={!!job.busy || i === items.length - 1} onClick={() => move(i, 1)} />
        <Button appearance="subtle" size="small" icon={<Delete20Regular />} aria-label={t('Entfernen')} disabled={!!job.busy} onClick={() => { free(it.url); setItems(l => l.filter(x => x.key !== it.key)) }} />
      </div>)}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
      <Field label={t('Seitengröße')}><Dropdown style={{ minWidth: 0 }} value={sizes.find(x => x[0] === size)![1]} selectedOptions={[size]} onOptionSelect={(_, d) => d.optionValue && setSize(d.optionValue)}>{sizes.map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}</Dropdown></Field>
      <Field label={t('Seitenausrichtung')}><Dropdown style={{ minWidth: 0 }} disabled={size === 'image'} value={turns.find(x => x[0] === orientation)![1]} selectedOptions={[orientation]} onOptionSelect={(_, d) => d.optionValue && setOrientation(d.optionValue as typeof orientation)}>{turns.map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}</Dropdown></Field>
      <Field label={t('Rand (mm)')} validationState={ok ? undefined : 'error'}><Input style={{ minWidth: 0 }} disabled={size === 'image'} inputMode="decimal" value={margin} onChange={(_, d) => setMargin(d.value)} /></Field>
    </div>
    {target && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
      <Field label={t('Dateiname')} validationState={nameOk(as) ? undefined : 'error'} validationMessage={nameOk(as) ? undefined : !as.trim() ? t('Der Dateiname fehlt.') : /[\\/]/.test(as) ? t('Der Name darf keinen Schrägstrich enthalten.') : t('Dieser Name lässt sich nicht verwenden.')}>
        <Input style={{ minWidth: 0 }} disabled={!!job.busy} value={as} maxLength={200} contentAfter={<Text size={200}>.pdf</Text>} onChange={(_, d) => setAs(d.value)} onBlur={() => setAs(v => v.trim().replace(/\.pdf$/i, ''))} />
      </Field>
      {/* Der Hinweis hat seinen festen Platz unter dem Feld: Er nimmt den Raum auch ein, solange er nicht gilt, so verschiebt er nichts */}
      <Field label={t('Zielordner')} hint={<span role={sealed ? 'note' : undefined} style={{ visibility: sealed ? 'visible' : 'hidden' }}>{sealedText()}</span>}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <Text title={host.label(into)} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left' }}><bdi>{host.label(into)}</bdi></Text>
          <Button disabled={!!job.busy} aria-label={`${t('Zielordner')}: ${host.label(into)}. ${t('Ändern …')}`} onClick={() => setChoosing(true)}>{t('Ändern …')}</Button>
        </div>
      </Field>
      {choosing && host.pick({ start: into, sealedOnly: sealed, onPick: f => { if (targetAllowed(from, f)) { moved.current = null; setInto(f) } setChoosing(false) }, onClose: () => setChoosing(false) })}
    </div>}
  </Frame>
}

// ---------------------------------------------------------------- In ein Dokument umwandeln
const NOTES: Record<string, (n: number) => string> = {
  layout: () => t('Die Gestaltung der Seiten ist nur angenähert.'),
  header: () => t('Wiederkehrende Kopf- und Fußzeilen stehen nicht mehr im Text.'),
  pageNumbers: () => t('Die Seitenzahlen weichen von den gedruckten ab.'),
  repeated: () => t('Wiederholte Bilder wie Logos sind nur einmal übernommen.'),
  repeatedText: () => t('Gedrehter Text, der sich auf den Seiten wiederholt, ist nur einmal übernommen.'),
  scanPart: n => t('Seiten mit einem ganzseitigen Bild, das nicht in Text umgewandelt ist: {n}', { n }),
  doubled: () => t('Doppelt übereinander gedruckter Text ist nur einmal übernommen.'),
  pageSize: () => t('Einzelne Seiten haben ein anderes Format als das Dokument.'),
  scan: n => t('Als Bild eingefügte Seiten: {n}', { n }),
  ocr: n => t('Seiten mit Texterkennung: {n}', { n }),
  scanImage: n => t('Seiten, von denen nur der Text und nicht das Bild übernommen ist: {n}', { n }),
  imagesOff: n => t('Weggelassene Bilder: {n}', { n }),
  imageMissing: n => t('Nicht lesbare Bilder: {n}', { n }),
  smallImages: n => t('Weggelassene sehr kleine Bilder: {n}', { n }),
  drawings: () => t('Zeichnungen, Rahmen und Farbverläufe fehlen teilweise.'),
  labels: () => t('Beschriftungen von Zeichnungen sind Teil des Bildes.'),
  graphics: () => t('Linien und Flächen sind auf einzelnen Seiten nicht vollständig ausgewertet.'),
  rotated: () => t('Gedrehter Text steht am Ende der Seite.'),
  forms: n => t('Formularfelder, übernommen als Text: {n}', { n }),
  annotations: () => t('Von den Anmerkungen sind nur Textfelder übernommen.'),
  innerLinks: n => t('Fehlende Verweise innerhalb der PDF: {n}', { n }),
  glyphs: n => t('Zeichen, deren Bedeutung nicht lesbar ist: {n}', { n }),
  unreadable: () => t('Einzelne Inhalte ließen sich nicht lesen und fehlen.'),
  pagesLost: n => t('Fehlende beschädigte Seiten: {n}', { n }),
}
export const docNotes = (l: Note[]): DocNote[] => l.map(n => ({ k: n.k as unknown as DocNote['k'], n: n.n, names: [], text: (NOTES[n.k] ?? NOTES.unreadable)(n.n) }))

function DocDialog({ p }: { p: ConvertProps }) {
  const { v, err: loadErr } = useBase(p, true), { ocr } = useOcrState(p.ocrAllowed), job = useJob()
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen)), [images, setImages] = useState(true), [read, setRead] = useState(true), [out, setOut] = useState<{ path: string; lines: string[] } | null>(null)
  const pages = selIdx(sel, p.count, p.cur, p.chosen), scans = v && pages ? [...v.none, ...v.little].filter(i => pages.includes(i)).length : 0
  if (out) return <Done title={t('Das Dokument ist gespeichert.')} lines={out.lines} onClose={p.onClose}
    more={out.path && p.doc?.open ? <Button appearance="primary" onClick={() => { p.onClose(); p.doc!.open!(out.path) }}>{t('Dokument öffnen')}</Button> : undefined} />
  const run = () => job.go((signal, say) => p.exclusive(async () => {
    const pdf = await openPdf(v!.bytes), env = convertEnv(pdf), lost: number[] = []
    try {
      const useOcr = read && !!ocr?.available
      const r = await pdfToDoc(pdf, v!.bytes, {
        lang, signal, pages: pages!, images, onPage: (n, of) => say(step(Math.min(n + 1, of), of)), crop: (i, rect, dpi) => env.crop(i, rect, dpi, signal),
        ocr: useOcr ? async i => { try { return ocrText(await env.ocr(i, signal)) } catch (e) { if (!perPage(e)) throw e; lost.push(i); return null } } : undefined,
      })
      signal.throwIfAborted()
      say(t('Wird gespeichert …'))
      const path = await p.doc!.save(r.text), notes = docNotes(r.notes)
      setOut({ path, lines: [...notes.map(n => n.text!), ...(lost.length ? [t('Nicht erkannt: Seite {n}', { n: pageList(lost) })] : [])] })
    } finally { env.close(); void pdf.destroy() }
  }))
  return <Frame title={t('In dmOffice-Dokument umwandeln')} busy={job.busy ?? (!v && !loadErr ? t('Wird durchsucht …') : null)} err={job.err || loadErr} actions={<>
    <Cancel job={job} onClose={p.onClose} />
    <Button appearance="primary" disabled={!!job.busy || !v || !pages} onClick={() => void run()}>{t('Umwandeln')}</Button>
  </>}>
    <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />
    <Switch checked={images} disabled={!!job.busy} onChange={(_, d) => setImages(d.checked)} label={t('Bilder übernehmen')} />
    {ocr?.available && scans > 0 && <Switch checked={read} disabled={!!job.busy} onChange={(_, d) => setRead(d.checked)} label={scans === 1 ? t('Text der Scans erkennen (1 Seite)') : t('Text der Scans erkennen ({n} Seiten)', { n: scans })} />}
    {ocr?.available && scans > 0 && read && <Languages ocr={ocr} />}
    {p.locked && <Unlocked />}
  </Frame>
}

// ---------------------------------------------------------------- Vergleichen
function CompareDialog({ p }: { p: ConvertProps }) {
  const { v, err: loadErr } = useBase(p, false), [err, setErr] = useState(''), [other, setOther] = useState<{ name: string; data: Uint8Array } | null>(null)
  if (v && other) return <CompareView left={{ name: p.name, data: v.bytes }} right={other} onClose={p.onClose} errText={convErr} />
  return <Frame title={t('PDFs vergleichen')} busy={!v && !loadErr ? t('Wird geladen …') : null} err={err || loadErr} actions={<Button onClick={p.onClose}>{t('Abbrechen')}</Button>}>
    <Text style={{ overflowWrap: 'anywhere' }}>{t('{name} vergleichen mit:', { name: p.name })}</Text>
    {v && <FilePicker path={p.path} io={p.io} open={p.open} onError={e => setErr(convErr(e))} onData={(name, data) => setOther({ name, data })} />}
  </Frame>
}

export default function ConvertDialogs(p: ConvertProps) {
  switch (p.dlg) {
    case 'doc': return <DocDialog p={p} />
    case 'pics': return <PicsDialog p={p} />
    case 'ocr': return <OcrDialog p={p} />
    case 'deskew': return <DeskewDialog p={p} />
    case 'shrink': return <ShrinkDialog p={p} />
    case 'compare': return <CompareDialog p={p} />
    case 'images': { const dir = p.path.slice(0, Math.max(0, p.path.lastIndexOf('/'))); return <ImagesDialog exclusive={p.exclusive} title={t('PDF aus Bildern')} name={t('Bilder')} folder={dir} ablage={!!p.io.file} onClose={p.onClose}
      // In der Ablage: Name und Ordner wählbar. Datei auf dem Gerät: daneben, wie bisher
      place={p.io.pdfAt && p.host ? { name: `${baseName(p.name)} (${t('Bilder')})`, folder: dir } : undefined} host={p.host}
      save={async (b, at) => { if (at) p.onSaved(await p.io.pdfAt!(at.folder, at.name, b, at.from), at.folder); else p.onSaved(await p.io.beside(t('Bilder'), b)) }} onInsert={(b, n) => p.onInsert(b, Array.from({ length: n }, (_, i) => i), p.cur + 1)} /> }
  }
}
// [/feature:pdfconvert]
