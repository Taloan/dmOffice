// [feature:pdfpages2]
// PDF-Editor Dokumentaufbau: Dialoge zu Seiten einfügen/ersetzen, Aufteilen, Zusammenführen, Zuschneiden, Seitengröße, Wasserzeichen,
// Hintergrund sowie Kopf-/Fußzeilen und Seitenzahlen. Die Logik steckt in pages2.ts; Dialoge mit mehreren Gruppen sind in Reiter geteilt.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Radio, RadioGroup, Spinner, Switch, Tab, TabList, Text, tokens } from '@fluentui/react-components'
import { ArrowDown20Regular, ArrowUp20Regular, Delete20Regular } from '@fluentui/react-icons'
import { type ReactNode, useRef, useState } from 'react'
import { PickFileDialog } from '../files/PickFileDialog'
import { locale, t } from '../i18n'
import { type PdfIO, readFile } from './io'
import { brokenPdf } from './errors.ts'
import { PALETTE, parseRange } from './model.ts'
import {
  A4, addBackground, addHeaderFooter, addWatermark, allIdx, cropPages, EMPTY_TRIO, type Doc, type FontKey, type HeaderFooter, type Margins, mergePdfs, mm, PAPER, pagesLabel, resizePages,
  safeName, type SplitPart, splitByMarks, splitEvery, splitPdf, splitRanges, toMm, type Trio, uncropPages, unsupportedChars, type Watermark,
} from './pages2.ts'
import { pageCountOf } from './write.ts'
import { protText } from './ProtectDialogs' // [feature:pdfprotect]

export type Dlg = 'insert' | 'replace' | 'split' | 'merge' | 'crop' | 'size' | 'mark' | 'bg' | 'hf' | 'numbers'

export interface HostProps {
  dlg: Dlg; onClose: () => void; name: string; path: string; io: PdfIO
  count: number; cur: number
  /** Nummern (ab 0) der gewählten Seiten in der Seitenleiste */
  chosen: number[]
  /** Lesezeichen der obersten Ebene mit Seitennummer ab 0 */
  marks: { title: string; page: number }[]
  /** Aktueller Stand mit allen Änderungen als Datei */
  build: () => Promise<Uint8Array>
  /** Ändert den Inhalt der Datei (mit Rückgängig) */
  run: (fn: (doc: Doc) => void | Promise<void>, done: string) => Promise<void>
  onInsert: (data: Uint8Array, pages: number[], at: number) => Promise<void>
  onReplace: (data: Uint8Array, pages: number[], at: number[]) => Promise<void>
  onStatus: (s: string) => void
  /** Eine neue Datei liegt neben der PDF */
  onSaved: (name: string) => void
  // [feature:pdfprotect]
  /** Entschlüsselt eine geschützte Datei; null: abgebrochen */
  open: (data: Uint8Array, name: string) => Promise<Uint8Array | null>
  // [/feature:pdfprotect]
}

// ---------------------------------------------------------------- Bausteine
const isPassword = (e: unknown) => (e as Error)?.name === 'PasswordException' || /^Input document .*encrypted/i.test((e as Error)?.message ?? '')
// [feature:pdfprotect]
const errText = (e: unknown) => protText(e) ?? plainText(e)
const plainText = (e: unknown) =>
// [feature:pdfprotect:else]
// const errText = (e: unknown) =>
// [/feature:pdfprotect]
  isPassword(e) ? t('Die PDF ist mit einem Passwort geschützt.') : (e as Error)?.message === 'margin' ? t('Der Rand ist zu groß für die Seite.') : brokenPdf(e) ? t('Die PDF lässt sich nicht öffnen.') : (e as Error)?.message || t('Das hat nicht geklappt.')
const num = (s: string) => { const n = Number(s.trim().replace(',', '.')); return s.trim() && Number.isFinite(n) ? n : NaN }

function Frame({ title, width = 520, tabs, tab, onTab, okLabel, okDisabled, busy, err, onClose, onOk, children }: {
  title: string; width?: number; tabs?: [string, string][]; tab?: string; onTab?: (v: string) => void; okLabel: string; okDisabled?: boolean
  busy?: string | null; err?: string; onClose: () => void; onOk: () => void; children: ReactNode; }) {
  return (
    <Dialog open modalType="alert"><DialogSurface style={{ maxWidth: width }}><DialogBody>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent style={tabs ? { minHeight: 300 } : undefined}>
        {tabs && <TabList selectedValue={tab} onTabSelect={(_, v) => onTab?.(String(v.value))} style={{ marginBottom: 10 }}>
          {tabs.map(([k, label]) => <Tab key={k} value={k}>{label}</Tab>)}
        </TabList>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
        {busy && <div style={{ marginTop: 10 }}><Spinner size="tiny" label={busy} /></div>}
        {err && <Text role="alert" style={{ color: tokens.colorPaletteRedForeground1, display: 'block', marginTop: 8 }}>{err}</Text>}
      </DialogContent>
      <DialogActions fluid>
        <Button onClick={onClose} disabled={!!busy}>{t('Abbrechen')}</Button>
        <Button appearance="primary" disabled={okDisabled || !!busy} onClick={onOk}>{okLabel}</Button>
      </DialogActions>
    </DialogBody></DialogSurface></Dialog>
  )
}

/** Läuft eine Arbeit im Dialog: Fortschritt, Fehlertext, danach schließen */
function useWork(onClose: () => void) {
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState('')
  const go = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setErr('')
    try { await fn(); onClose() } catch (e) { setErr(errText(e)); setBusy(null) }
  }
  return { busy, err, go, setErr, setBusy }
}

// ---- Seitenauswahl (alle, aktuelle, gewählte, Bereich)
export interface Sel { mode: 'all' | 'cur' | 'chosen' | 'range'; text: string }
export const initialSel = (chosen: number[]): Sel => ({ mode: chosen.length ? 'chosen' : 'all', text: '' })
/** Nummern ab 0 oder null bei ungültiger Eingabe */
export function selIdx(v: Sel, count: number, cur: number, chosen: number[]): number[] | null {
  if (v.mode === 'all') return allIdx(count)
  if (v.mode === 'cur') return [cur]
  if (v.mode === 'chosen') return chosen.length ? [...chosen].sort((a, b) => a - b) : [cur]
  if (!v.text.trim()) return null
  const r = parseRange(v.text, count)
  return r && r.length ? r : null
}
export function SelPick({ v, onChange, count, cur, chosen, label }: { v: Sel; onChange: (v: Sel) => void; count: number; cur: number; chosen: number[]; label?: string }) {
  const bad = v.mode === 'range' && !selIdx(v, count, cur, chosen)
  return <Field label={label} validationMessage={bad ? t('Die Seitenangabe ist ungültig.') : undefined} validationState={bad ? 'error' : undefined}>
    <RadioGroup value={v.mode} onChange={(_, d) => onChange({ ...v, mode: d.value as Sel['mode'] })}>
      <Radio value="all" label={t('Alle Seiten ({n})', { n: count })} />
      <Radio value="cur" label={t('Aktuelle Seite ({n})', { n: cur + 1 })} />
      {chosen.length > 0 && <Radio value="chosen" label={t('Ausgewählte Seiten ({n})', { n: chosen.length })} />}
      <Radio value="range" label={t('Seiten')} />
    </RadioGroup>
    {v.mode === 'range' && <Input value={v.text} autoFocus placeholder="1-3, 5" aria-label={t('Seiten')} onChange={(_, d) => onChange({ ...v, text: d.value })} style={{ marginTop: 4 }} />}
  </Field>
}

function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'
  return <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
    {PALETTE.concat(['#808080', '#ffffff']).map(c => <button key={c} type="button" aria-label={c} onClick={() => onChange(c)}
      style={{ width: 22, height: 22, borderRadius: 11, padding: 0, cursor: 'pointer', background: c, border: c === value ? `2px solid ${tokens.colorBrandForeground1}` : `1px solid ${tokens.colorNeutralStroke1}` }} />)}
    <input type="color" value={hex} aria-label={t('Farbe')} onChange={e => onChange(e.target.value)} style={{ width: 30, height: 26, padding: 0, border: 'none', background: 'none' }} />
  </div>
}

// [feature:pdfprotect]
const opener = (p: HostProps) => ({ open: p.open })
// [feature:pdfprotect:else]
// const opener = (_: HostProps) => ({})
// [/feature:pdfprotect]
/** Datei wählen: aus der Ablage oder vom Gerät */
export function FilePicker({ path, io, onData, onError, label, ...more }: { open?: (data: Uint8Array, name: string) => Promise<Uint8Array | null>; path: string; io: PdfIO; onData: (name: string, data: Uint8Array) => void; onError: (e: unknown) => void; label?: string }) {
  const [pick, setPick] = useState(false)
  const ablage = !!io
  const input = useRef<HTMLInputElement>(null)
  const take = async (name: string, get: () => Promise<Uint8Array>) => {
    // [feature:pdfprotect]
    try { const d = await get(), got = more.open ? await more.open(d, name) : d; if (got) onData(name, got) } catch (e) { onError(e) }
    // [feature:pdfprotect:else]
    // try { onData(name, await get()) } catch (e) { onError(e) }
    // [/feature:pdfprotect]
  }
  return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
    {ablage && <Button onClick={() => setPick(true)}>{label ?? t('Aus der Ablage …')}</Button>}
    <Button onClick={() => input.current?.click()}>{t('Vom Gerät …')}</Button>
    <input ref={input} type="file" accept=".pdf,application/pdf" hidden aria-label={t('PDF vom Gerät wählen')}
      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f.name, async () => new Uint8Array(await f.arrayBuffer())) }} />
    {pick && <PickFileDialog title={t('PDF wählen')} accept={['.pdf']} start={path.slice(0, Math.max(0, path.lastIndexOf('/')))}
      onPick={p => { setPick(false); void take(p.slice(p.lastIndexOf('/') + 1), async () => (await readFile(p)).data) }} onClose={() => setPick(false)} />}
  </div>
}

const grid = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } as const

// ---------------------------------------------------------------- Seiten einfügen / ersetzen
function InsertDialog({ p, replace }: { p: HostProps; replace: boolean }) {
  const [tab, setTab] = useState('file')
  const [src, setSrc] = useState<{ name: string; data: Uint8Array; count: number } | null>(null)
  const [from, setFrom] = useState('')
  const [where, setWhere] = useState<'start' | 'end' | 'before' | 'after'>('after')
  const [no, setNo] = useState(String(p.cur + 1))
  const [target, setTarget] = useState<Sel>({ mode: p.chosen.length ? 'chosen' : 'cur', text: '' })
  const { busy, err, go, setErr } = useWork(p.onClose)
  const pagesIdx = src ? from.trim() ? parseRange(from, src.count) : allIdx(src.count) : null
  const n = num(no), noOk = where === 'start' || where === 'end' || (n >= 1 && n <= p.count && Number.isInteger(n))
  const at = where === 'start' ? 0 : where === 'end' ? p.count : where === 'before' ? n - 1 : n
  const targetIdx = selIdx(target, p.count, p.cur, p.chosen)
  const ready = !!src && !!pagesIdx?.length && (replace ? !!targetIdx : noOk)
  const choose = async (name: string, data: Uint8Array) => { setErr(''); setSrc({ name, data, count: await pageCountOf(data) }) }
  return <Frame title={replace ? t('Seiten ersetzen') : t('Seiten einfügen')} tabs={[['file', t('Datei')], ['pos', replace ? t('Zu ersetzen') : t('pdfp|Position')]]} tab={tab} onTab={setTab}
    okLabel={replace ? t('Ersetzen') : t('pdfp|Einfügen')} okDisabled={!ready} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), async () => { if (replace) await p.onReplace(src!.data, pagesIdx!, targetIdx!); else await p.onInsert(src!.data, pagesIdx!, at) })}>
    {tab === 'file' && <>
      <FilePicker path={p.path} io={p.io} {...opener(p)} onData={(name, data) => void choose(name, data).catch(e => setErr(errText(e)))} onError={e => setErr(errText(e))} />
      <Text>{src ? t('{name}: {n} Seiten', { name: src.name, n: src.count }) : t('Noch keine Datei gewählt')}</Text>
      <Field label={t('Seiten der Datei')} validationMessage={src && !pagesIdx ? t('Die Seitenangabe ist ungültig.') : undefined} validationState={src && !pagesIdx ? 'error' : undefined}>
        <Input value={from} placeholder={t('alle')} disabled={!src} onChange={(_, d) => setFrom(d.value)} />
      </Field>
    </>}
    {tab === 'pos' && (replace
      ? <SelPick v={target} onChange={setTarget} count={p.count} cur={p.cur} chosen={p.chosen} label={t('Zu ersetzende Seiten')} />
      : <Field label={t('pdfp|Einfügen')}>
        <RadioGroup value={where} onChange={(_, d) => setWhere(d.value as typeof where)}>
          <Radio value="start" label={t('Am Anfang')} />
          <Radio value="end" label={t('Am Ende')} />
          <Radio value="before" label={t('Vor Seite')} />
          <Radio value="after" label={t('Nach Seite')} />
        </RadioGroup>
        {(where === 'before' || where === 'after') && <Input value={no} aria-label={t('Seitennummer')} inputMode="numeric" onChange={(_, d) => setNo(d.value)} style={{ marginTop: 4, width: 120 }} />}
        {!noOk && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{t('Die Seitenangabe ist ungültig.')}</Text>}
      </Field>)}
  </Frame>
}

// ---------------------------------------------------------------- Aufteilen
function SplitDialog({ p }: { p: HostProps }) {
  const [tab, setTab] = useState('how')
  const [mode, setMode] = useState<'every' | 'ranges' | 'marks'>('every')
  const [every, setEvery] = useState('1')
  const [ranges, setRanges] = useState('')
  const { busy, err, go } = useWork(p.onClose)
  const e = num(every)
  const parts: SplitPart[] | null = mode === 'every' ? (Number.isInteger(e) && e >= 1 ? splitEvery(p.count, e) : null)
    : mode === 'ranges' ? splitRanges(ranges, p.count, parseRange) : splitByMarks(p.marks, p.count)
  const range = (x: SplitPart) => x.pages.length === 1 ? t('Seite {r}', { r: pagesLabel(x.pages) }) : t('Seiten {r}', { r: pagesLabel(x.pages) })
  const label = (x: SplitPart) => x.title !== undefined ? safeName(x.title) || range(x) : mode === 'marks' ? t('Beginn') : range(x)
  const LIMIT = 200
  const tooMany = !!parts && parts.length > LIMIT
  const names = (parts ?? []).map(x => `${safeName(p.name.replace(/\.pdf$/i, ''), 80)} (${label(x)}).pdf`)
  return <Frame title={t('PDF aufteilen')} tabs={[['how', t('Aufteilen')], ['preview', t('Vorschau')]]} tab={tab} onTab={setTab} okLabel={t('Aufteilen')}
    okDisabled={!parts || parts.length < 2 || tooMany} busy={busy} err={err || (tooMany ? t('Es würden mehr als {n} Dateien entstehen.', { n: LIMIT }) : '')} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), async () => {
      const bytes = await splitPdf(await p.build(), parts!)
      for (let i = 0; i < bytes.length; i++) { await p.io.beside(label(parts![i]), bytes[i]) }
      p.onStatus(t('Aufgeteilt in {n} Dateien', { n: bytes.length }))
    })}>
    {tab === 'how' && <>
      <RadioGroup value={mode} onChange={(_, d) => setMode(d.value as typeof mode)}>
        <Radio value="every" label={t('Nach Seitenzahl')} />
        <Radio value="ranges" label={t('Nach Seitenbereichen')} />
        <Radio value="marks" label={t('Nach Lesezeichen der obersten Ebene')} disabled={!p.marks.length} />
      </RadioGroup>
      {mode === 'every' && <Field label={t('Seiten je Datei')}><Input value={every} inputMode="numeric" onChange={(_, d) => setEvery(d.value)} style={{ width: 120 }} /></Field>}
      {mode === 'ranges' && <Field label={t('Seitenbereiche')} hint={t('Je Eintrag entsteht eine Datei; Einträge werden mit Strichpunkt getrennt.')}
        validationMessage={ranges.trim() && !parts ? t('Die Seitenangabe ist ungültig.') : undefined} validationState={ranges.trim() && !parts ? 'error' : undefined}>
        <Input value={ranges} placeholder="1-3; 4-6; 7" onChange={(_, d) => setRanges(d.value)} />
      </Field>}
      {mode === 'marks' && <Text>{t('Die Datei hat {n} Lesezeichen der obersten Ebene.', { n: p.marks.length })}</Text>}
      {!p.marks.length && <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Die Datei hat keine Lesezeichen.')}</Text>}
    </>}
    {tab === 'preview' && (parts
      ? <>
        <Text>{t('Es entstehen {n} Dateien neben der Originaldatei:', { n: parts.length })}</Text>
        <div role="list" style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {names.slice(0, 100).map((x, i) => <Text key={i} role="listitem" size={200}>{x}</Text>)}
          {names.length > 100 && <Text size={200}>…</Text>}
        </div>
      </>
      : <Text>{t('Die Angaben ergeben noch keine Teile.')}</Text>)}
  </Frame>
}

// ---------------------------------------------------------------- Zusammenführen
interface Item { key: string; name: string; self?: boolean; data?: Uint8Array }
function MergeDialog({ p }: { p: HostProps }) {
  const [items, setItems] = useState<Item[]>([{ key: 'self', name: p.name, self: true }])
  const { busy, err, go, setErr } = useWork(p.onClose)
  const seq = useRef(0)
  const move = (i: number, d: number) => setItems(l => { const k = i + d; if (k < 0 || k >= l.length) return l; const n = l.slice();[n[i], n[k]] = [n[k], n[i]]; return n })
  return <Frame title={t('PDFs zusammenführen')} okLabel={t('Zusammenführen')} okDisabled={items.length < 2} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), async () => {
      const list: Uint8Array[] = []
      for (const it of items) list.push(it.self ? await p.build() : it.data!)
      const out = await p.io.beside(t('Zusammengeführt'), await mergePdfs(list))
      p.onSaved(out)
    })}>
    <FilePicker path={p.path} io={p.io} {...opener(p)} label={t('Aus der Ablage hinzufügen …')} onError={e => setErr(errText(e))}
      onData={(name, data) => { setErr(''); void pageCountOf(data).then(() => setItems(l => [...l, { key: 'f' + (++seq.current), name, data }])).catch(e => setErr(errText(e))) }} />
    <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 240, overflowY: 'auto' }}>
      {items.map((it, i) => <div key={it.key} role="listitem" style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '2px 4px', borderRadius: tokens.borderRadiusMedium, background: tokens.colorNeutralBackground2 }}>
        <Text size={200} style={{ width: 22 }}>{i + 1}.</Text>
        <Text style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}{it.self ? ` (${t('geöffnete Datei')})` : ''}</Text>
        <Button appearance="subtle" size="small" icon={<ArrowUp20Regular />} aria-label={t('Nach oben')} disabled={i === 0} onClick={() => move(i, -1)} />
        <Button appearance="subtle" size="small" icon={<ArrowDown20Regular />} aria-label={t('Nach unten')} disabled={i === items.length - 1} onClick={() => move(i, 1)} />
        <Button appearance="subtle" size="small" icon={<Delete20Regular />} aria-label={t('Entfernen')} onClick={() => setItems(l => l.filter(x => x.key !== it.key))} />
      </div>)}
    </div>
    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Das Ergebnis wird als neue Datei neben der geöffneten abgelegt.')}</Text>
  </Frame>
}

// ---------------------------------------------------------------- Zuschneiden
function CropDialog({ p }: { p: HostProps }) {
  const [tab, setTab] = useState('edges')
  const [how, setHow] = useState<'crop' | 'reset'>('crop')
  const [m, setM] = useState({ top: '10', right: '10', bottom: '10', left: '10' })
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen))
  const { busy, err, go } = useWork(p.onClose)
  const idx = selIdx(sel, p.count, p.cur, p.chosen)
  const v = { top: num(m.top), right: num(m.right), bottom: num(m.bottom), left: num(m.left) }
  const okM = Object.values(v).every(x => x >= 0)
  const field = (k: keyof typeof m, label: string) => <Field label={label}><Input value={m[k]} inputMode="decimal" onChange={(_, d) => setM(x => ({ ...x, [k]: d.value }))} disabled={how === 'reset'} /></Field>
  return <Frame title={t('Seiten zuschneiden')} tabs={[['edges', t('Ränder')], ['pages', t('Seiten')]]} tab={tab} onTab={setTab} okLabel={t('Zuschneiden')}
    okDisabled={!idx || (how === 'crop' && !okM)} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), () => p.run(doc => {
      if (how === 'reset') uncropPages(doc, idx!)
      else { const mg: Margins = { top: mm(v.top), right: mm(v.right), bottom: mm(v.bottom), left: mm(v.left) }; cropPages(doc, idx!, mg) }
    }, how === 'reset' ? t('Zuschnitt aufgehoben') : t('Seiten zugeschnitten')))}>
    {tab === 'edges' && <>
      <RadioGroup value={how} onChange={(_, d) => setHow(d.value as typeof how)}>
        <Radio value="crop" label={t('Ränder abschneiden')} />
        <Radio value="reset" label={t('Zuschnitt aufheben')} />
      </RadioGroup>
      <div style={grid}>{field('top', t('Oben (mm)'))}{field('bottom', t('Unten (mm)'))}{field('left', t('Links (mm)'))}{field('right', t('Rechts (mm)'))}</div>
      {how === 'crop' && !okM && <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{t('Die Ränder müssen Zahlen ab 0 sein.')}</Text>}
    </>}
    {tab === 'pages' && <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />}
  </Frame>
}

// ---------------------------------------------------------------- Seitengröße
function SizeDialog({ p }: { p: HostProps }) {
  const [tab, setTab] = useState('size')
  const [paper, setPaper] = useState('A4')
  const [w, setW] = useState(String(toMm(A4.w))), [h, setH] = useState(String(toMm(A4.h)))
  const [keep, setKeep] = useState(true)
  const [fit, setFit] = useState<'scale' | 'center'>('scale')
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen))
  const { busy, err, go } = useWork(p.onClose)
  const idx = selIdx(sel, p.count, p.cur, p.chosen), W = num(w), H = num(h)
  const ok = W >= 10 && H >= 10 && W <= 5000 && H <= 5000
  const choose = (id: string) => { setPaper(id); const x = PAPER.find(q => q.id === id); if (x) { setW(String(toMm(x.w))); setH(String(toMm(x.h))) } }
  return <Frame title={t('Seitengröße ändern')} tabs={[['size', t('Größe')], ['pages', t('Seiten')]]} tab={tab} onTab={setTab} okLabel={t('Anwenden')} okDisabled={!idx || !ok} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), () => p.run(doc => resizePages(doc, idx!, { w: mm(W), h: mm(H), fit, keepOrientation: keep }), t('Seitengröße geändert')))}>
    {tab === 'size' && <>
      <Field label={t('pdfp|Format')}>
        <Dropdown value={paper === 'custom' ? t('Benutzerdefiniert') : paper} selectedOptions={[paper]} onOptionSelect={(_, d) => choose(String(d.optionValue))}>
          {PAPER.map(x => <Option key={x.id} value={x.id} text={x.id}>{x.id}</Option>)}
          <Option value="custom" text={t('Benutzerdefiniert')}>{t('Benutzerdefiniert')}</Option>
        </Dropdown>
      </Field>
      <div style={grid}>
        <Field label={t('Breite (mm)')}><Input value={w} inputMode="decimal" onChange={(_, d) => { setPaper('custom'); setW(d.value) }} /></Field>
        <Field label={t('Höhe (mm)')}><Input value={h} inputMode="decimal" onChange={(_, d) => { setPaper('custom'); setH(d.value) }} /></Field>
      </div>
      <Switch checked={keep} label={t('Ausrichtung der Seite beibehalten')} onChange={(_, d) => setKeep(d.checked)} />
      <Field label={t('Inhalt')}>
        <RadioGroup value={fit} onChange={(_, d) => setFit(d.value as typeof fit)}>
          <Radio value="scale" label={t('Inhalt einpassen')} />
          <Radio value="center" label={t('Inhalt unverändert zentrieren')} />
        </RadioGroup>
      </Field>
    </>}
    {tab === 'pages' && <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />}
  </Frame>
}

// ---------------------------------------------------------------- Wasserzeichen
const FONT_NAMES: [FontKey, () => string][] = [['Helvetica', () => 'Helvetica'], ['HelveticaBold', () => t('Helvetica fett')], ['TimesRoman', () => 'Times'], ['Courier', () => 'Courier']]
const CSS_FONT: Record<FontKey, string> = { Helvetica: 'Helvetica, Arial, sans-serif', HelveticaBold: 'Helvetica, Arial, sans-serif', TimesRoman: 'Times New Roman, serif', Courier: 'Courier New, monospace' }
function MarkDialog({ p }: { p: HostProps }) {
  const [tab, setTab] = useState('text')
  const [text, setText] = useState(t('stempel|Entwurf').toUpperCase())
  const [font, setFont] = useState<FontKey>('HelveticaBold')
  const [size, setSize] = useState('72'), [angle, setAngle] = useState('45'), [opacity, setOpacity] = useState('30')
  const [color, setColor] = useState('#808080')
  const [layer, setLayer] = useState<'front' | 'back'>('front')
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen))
  const { busy, err, go } = useWork(p.onClose)
  const idx = selIdx(sel, p.count, p.cur, p.chosen), S = num(size), A = num(angle), O = num(opacity)
  const ok = !!text.trim() && S >= 4 && S <= 600 && Number.isFinite(A) && O >= 0 && O <= 100
  const bad = unsupportedChars(text)
  const wm: Watermark = { text, size: S, angle: A, opacity: O, color, layer, font }
  return <Frame title={t('Wasserzeichen')} tabs={[['text', t('Text')], ['look', t('Darstellung')], ['pages', t('Seiten')]]} tab={tab} onTab={setTab} okLabel={t('Hinzufügen')} okDisabled={!idx || !ok} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), () => p.run(doc => addWatermark(doc, idx!, wm), t('Wasserzeichen hinzugefügt')))}>
    {tab === 'text' && <>
      <Field label={t('Text')}><Input value={text} autoFocus onChange={(_, d) => setText(d.value)} /></Field>
      {bad.length > 0 && <Text size={200} style={{ color: tokens.colorPaletteRedForeground1 }}>{t('Diese Zeichen lassen sich nicht darstellen und werden durch „?“ ersetzt: {c}', { c: bad.join(' ') })}</Text>}
      <Field label={t('Schrift')}>
        <Dropdown value={FONT_NAMES.find(x => x[0] === font)![1]()} selectedOptions={[font]} onOptionSelect={(_, d) => setFont(d.optionValue as FontKey)}>
          {FONT_NAMES.map(([k, n]) => <Option key={k} value={k} text={n()}>{n()}</Option>)}
        </Dropdown>
      </Field>
      <div style={grid}>
        <Field label={t('Schriftgröße (pt)')}><Input value={size} inputMode="decimal" onChange={(_, d) => setSize(d.value)} /></Field>
        <Field label={t('Drehung (Grad)')}><Input value={angle} inputMode="decimal" onChange={(_, d) => setAngle(d.value)} /></Field>
      </div>
    </>}
    {tab === 'look' && <>
      <Field label={t('Farbe')}><Swatches value={color} onChange={setColor} /></Field>
      <Field label={t('Deckkraft (%)')}><Input value={opacity} inputMode="decimal" style={{ width: 120 }} onChange={(_, d) => setOpacity(d.value)} /></Field>
      <Field label={t('Lage')}>
        <RadioGroup value={layer} onChange={(_, d) => setLayer(d.value as typeof layer)}>
          <Radio value="front" label={t('Vor dem Inhalt')} />
          <Radio value="back" label={t('Hinter dem Inhalt')} />
        </RadioGroup>
      </Field>
      <div aria-label={t('Vorschau')} style={{ height: 90, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, background: '#fff', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ color, opacity: Math.max(0, Math.min(100, O || 0)) / 100, fontFamily: CSS_FONT[font], fontWeight: font === 'HelveticaBold' ? 700 : 400, fontSize: Math.min(40, Math.max(6, (S || 12) / 3)), transform: `rotate(${-(A || 0)}deg)`, whiteSpace: 'nowrap' }}>{text}</span>
      </div>
    </>}
    {tab === 'pages' && <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />}
  </Frame>
}

// ---------------------------------------------------------------- Hintergrund
function BackgroundDialog({ p }: { p: HostProps }) {
  const [color, setColor] = useState('#fff8dc')
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen))
  const { busy, err, go } = useWork(p.onClose)
  const idx = selIdx(sel, p.count, p.cur, p.chosen)
  return <Frame title={t('Hintergrund')} width={440} okLabel={t('Anwenden')} okDisabled={!idx} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), () => p.run(doc => addBackground(doc, idx!, color), t('Hintergrund gesetzt')))}>
    <Field label={t('Farbe')}><Swatches value={color} onChange={setColor} /></Field>
    <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} label={t('Seiten')} />
  </Frame>
}

// ---------------------------------------------------------------- Kopf-/Fußzeilen und Seitenzahlen
function HeaderFooterDialog({ p, numbers }: { p: HostProps; numbers: boolean }) {
  const [tab, setTab] = useState(numbers ? 'footer' : 'header')
  const [header, setHeader] = useState<Trio>({ ...EMPTY_TRIO })
  const [footer, setFooter] = useState<Trio>(numbers ? { left: '', center: t('Seite {page} von {pages}', { page: '{page}', pages: '{pages}' }), right: '' } : { ...EMPTY_TRIO })
  const [font, setFont] = useState<FontKey>('Helvetica')
  const [size, setSize] = useState('10'), [margin, setMargin] = useState('12'), [start, setStart] = useState('1')
  const [color, setColor] = useState('#000000')
  const [sel, setSel] = useState<Sel>(initialSel(p.chosen))
  const focus = useRef<{ row: 'header' | 'footer'; pos: keyof Trio }>({ row: numbers ? 'footer' : 'header', pos: 'center' })
  const { busy, err, go } = useWork(p.onClose)
  const idx = selIdx(sel, p.count, p.cur, p.chosen), S = num(size), M = num(margin), B = num(start)
  const date = new Date().toLocaleDateString(locale)
  const any = [...Object.values(header), ...Object.values(footer)].some(x => x.trim())
  const ok = !!idx && any && S >= 4 && S <= 100 && M >= 0 && M <= 100 && Number.isInteger(B) && B >= 0
  const o: HeaderFooter = { header, footer, size: S, color, font, margin: mm(M), start: B, date }
  const set = (row: 'header' | 'footer', pos: keyof Trio, v: string) => (row === 'header' ? setHeader : setFooter)(x => ({ ...x, [pos]: v }))
  const addToken = (tok: string) => { const { row, pos } = focus.current; set(row, pos, (row === 'header' ? header : footer)[pos] + tok) }
  const preview = (x: Trio) => [x.left, x.center, x.right].map(s => s.replace(/\{(page|seite)\}/gi, String(B)).replace(/\{(pages|gesamt|total)\}/gi, String(p.count)).replace(/\{(date|datum)\}/gi, date)).filter(s => s.trim()).join('   |   ')
  const row = (r: 'header' | 'footer', value: Trio) => <>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
      {([['left', t('Links')], ['center', t('Mitte')], ['right', t('pdfp|Rechts')]] as const).map(([pos, label]) =>
        <Field key={pos} label={label}><Input value={value[pos]} onFocus={() => { focus.current = { row: r, pos } }} onChange={(_, d) => set(r, pos, d.value)} /></Field>)}
    </div>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <Text size={200}>{t('Platzhalter')}</Text>
      {([['{page}', t('Seite')], ['{pages}', t('Gesamt')], ['{date}', t('Datum')]] as const).map(([tok, label]) =>
        <Button key={tok} size="small" onMouseDown={e => e.preventDefault()} onClick={() => { focus.current = { ...focus.current, row: r }; addToken(tok) }}>{label}</Button>)}
    </div>
    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Vorschau')}: {preview(value) || '–'}</Text>
  </>
  return <Frame title={numbers ? t('Seitenzahlen') : t('Kopf- und Fußzeile')} tabs={[['header', t('Kopfzeile')], ['footer', t('Fußzeile')], ['look', t('Darstellung')], ['pages', t('Seiten')]]} tab={tab} onTab={setTab}
    okLabel={t('Hinzufügen')} okDisabled={!ok} busy={busy} err={err} onClose={p.onClose}
    onOk={() => void go(t('Wird bearbeitet …'), () => p.run(doc => addHeaderFooter(doc, idx!, o), numbers ? t('Seitenzahlen hinzugefügt') : t('Kopf- und Fußzeilen hinzugefügt')))}>
    {tab === 'header' && row('header', header)}
    {tab === 'footer' && row('footer', footer)}
    {tab === 'look' && <>
      <Field label={t('Schrift')}>
        <Dropdown value={FONT_NAMES.find(x => x[0] === font)![1]()} selectedOptions={[font]} onOptionSelect={(_, d) => setFont(d.optionValue as FontKey)}>
          {FONT_NAMES.filter(x => x[0] !== 'HelveticaBold').map(([k, n]) => <Option key={k} value={k} text={n()}>{n()}</Option>)}
        </Dropdown>
      </Field>
      <div style={grid}>
        <Field label={t('Schriftgröße (pt)')}><Input value={size} inputMode="decimal" onChange={(_, d) => setSize(d.value)} /></Field>
        <Field label={t('Abstand zum Rand (mm)')}><Input value={margin} inputMode="decimal" onChange={(_, d) => setMargin(d.value)} /></Field>
        <Field label={t('Erste Seitenzahl')}><Input value={start} inputMode="numeric" onChange={(_, d) => setStart(d.value)} /></Field>
      </div>
      <Field label={t('Farbe')}><Swatches value={color} onChange={setColor} /></Field>
    </>}
    {tab === 'pages' && <SelPick v={sel} onChange={setSel} count={p.count} cur={p.cur} chosen={p.chosen} />}
  </Frame>
}

export function Pages2Dialogs(p: HostProps) {
  switch (p.dlg) {
    case 'insert': return <InsertDialog p={p} replace={false} />
    case 'replace': return <InsertDialog p={p} replace />
    case 'split': return <SplitDialog p={p} />
    case 'merge': return <MergeDialog p={p} />
    case 'crop': return <CropDialog p={p} />
    case 'size': return <SizeDialog p={p} />
    case 'mark': return <MarkDialog p={p} />
    case 'bg': return <BackgroundDialog p={p} />
    case 'hf': return <HeaderFooterDialog p={p} numbers={false} />
    case 'numbers': return <HeaderFooterDialog p={p} numbers />
  }
}
// [/feature:pdfpages2]
