// [feature:pdfprotect]
// PDF-Editor Schutz: Dialoge zu Schwärzungen anwenden, Dokument bereinigen und Eigenschaften. Die Logik steckt in redact.ts und clean.ts.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Spinner, Switch, Text, Textarea, tokens } from '@fluentui/react-components'
import { type ReactNode, useEffect, useState } from 'react'
import { locale, t } from '../i18n'
import { PwError } from '../office/pw/errors.ts'
import type { CleanKey, Facts, Found, Props } from './clean.ts'
import type { RedactReport } from './redact.ts'

/** Das Ergebnis lässt sich nicht mit dem Passwort der Datei sichern */
export class SealError extends Error { constructor() { super(t('Die Datei enthält beschädigte Teile und lässt sich nicht mit Passwort speichern.')) } }
/** Meldung zu Fehlern beim Ver- und Entschlüsseln; null: anderer Fehler */
export const protText = (e: unknown): string | null => e instanceof SealError ? e.message :
  !(e instanceof PwError) ? null : e.code === 'unsupported' ? t('Die Datei ist mit einem Verfahren geschützt, das dmOffice nicht öffnen kann.') : t('Die geschützte Datei ist beschädigt und lässt sich nicht öffnen.')

export const SIGNED = () => t('Die PDF ist digital signiert. Nach der Änderung ist die Signatur ungültig.')
export const Signed = () => <Text>{SIGNED()}</Text>

function Frame({ title, busy, err, children, actions, width = 480 }: { title: string; busy?: string | null; err?: string; children: ReactNode; actions: ReactNode; width?: number }) {
  return <Dialog open modalType="alert"><DialogSurface style={{ maxWidth: width }}><DialogBody>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
      {busy && <div style={{ marginTop: 10 }}><Spinner size="tiny" label={busy} /></div>}
      {err && <Text role="alert" style={{ color: tokens.colorPaletteRedForeground1, display: 'block', marginTop: 8 }}>{err}</Text>}
    </DialogContent>
    <DialogActions fluid>{actions}</DialogActions>
  </DialogBody></DialogSurface></Dialog>
}

const pageList = (l: (number | undefined)[]) => [...new Set(l.filter((n): n is number => n !== undefined))].sort((a, b) => a - b).map(n => n + 1).join(', ')
const skippedLine = (l: number[]) => l.length ? [t('Nicht alles ließ sich entfernen auf Seite {n}', { n: pageList(l) })] : []

/** cleared: Seiten, auf denen das Bereinigen den unsichtbaren Text mit entfernt hat */
export type Applied = RedactReport & { skipped?: number[]; cleared?: number[] }
/** Was nach dem Schwärzen noch zu wissen ist; leer, wenn alles entfernt und nichts umgewandelt wurde */
export function reportLines(r: Applied): string[] {
  const out: string[] = [], pages = pageList
  if (r.asImage.length) out.push(t('Als Bild gespeichert, Text dort nicht mehr auswählbar: Seite {n}', { n: pages(r.asImage.map(x => x.page)) }))
  if (r.unsure.length) out.push(t('Lage des Texts nur geschätzt, das Ergebnis solltest du prüfen: Seite {n}', { n: pages(r.unsure) }))
  if (r.plain) out.push(t('Entfernte Anmerkungen, etwa Hervorhebungen über dem geschwärzten Text: {n}', { n: r.plain }))
  if (r.marks) out.push(t('Geschwärzt in Lesezeichen: {n}', { n: r.marks }))
  const left = pages(r.left.filter(x => x.where === 'page').map(x => x.page))
  if (left) out.push(t('Derselbe Wortlaut steht noch auf Seite {n}', { n: left }))
  const names: Record<string, string> = { title: t('Titel des Dokuments'), meta: t('Metadaten'), attach: t('Dateianhänge'), field: t('Formularfelder'), other: t('andere Teile der Datei') }
  const more = [...new Set(r.left.filter(x => x.where !== 'page').map(x => names[x.where] ?? names.other))]
  if (more.length) out.push(t('Derselbe Wortlaut steht noch in: {list}', { list: more.join(', ') }))
  if (r.pics.length) out.push(t('Ein geschwärztes Bild steht unverändert auch auf Seite {n}', { n: pages(r.pics) }))
  if (r.pale.length) out.push(t('Weißer Text auf einem geschwärzten Bild, der geschwärzten Inhalt enthalten kann, steht noch auf Seite {n}', { n: pages(r.pale) }))
  if (r.unseen.length) out.push(t('Unsichtbarer Text der Texterkennung, der geschwärzten Inhalt enthalten kann, steht noch auf Seite {n}', { n: pages(r.unseen) }))
  if (r.cleared?.length) out.push(t('Unsichtbarer Text der Texterkennung entfernt, die Suche findet dort nichts mehr: Seite {n}', { n: pages(r.cleared) }))
  out.push(...skippedLine(r.skipped ?? []))
  return out
}

export interface ApplyProps {
  areas: number; pages: number
  /** Seiten (ab 0), auf denen die Lage des markierten Texts nur geschätzt ist */ unsure: number[]
  /** false: Datei auf dem Gerät ohne Versionen */ versions: boolean; signed: boolean
  /** Fortschritt, solange gearbeitet wird */ progress: string | null
  run: (clean: boolean, copy: boolean) => Promise<Applied>
  onClose: () => void
  /** Fertig und zur Kenntnis genommen; copy: nur eine neue Datei geschrieben */ onDone: (copy: boolean) => void
  errText: (e: unknown) => string
}
export function ApplyDialog(p: ApplyProps) {
  const [clean, setClean] = useState(true), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [done, setDone] = useState<{ lines: string[]; copy: boolean } | null>(null)
  const go = async (copy: boolean) => {
    setBusy(true); setErr('')
    try { const lines = reportLines(await p.run(clean, copy)); if (lines.length) setDone({ lines, copy }); else p.onDone(copy) } catch (e) { setErr(p.errText(e)) } finally { setBusy(false) }
  }
  // Eigener key: Tauschte nur der Inhalt im offenen Dialog, bliebe er für Vorleseprogramme verborgen (aria-hidden)
  if (done) return <Frame key="done" title={t('Schwärzungen angewendet')} actions={<Button appearance="primary" onClick={() => p.onDone(done.copy)}>{t('Schließen')}</Button>}>
    {done.lines.map(x => <Text key={x}>{x}</Text>)}
  </Frame>
  return <Frame title={t('Schwärzungen anwenden')} busy={busy ? p.progress ?? t('Wird bearbeitet …') : null} err={err} actions={<>
    <Button onClick={p.onClose} disabled={busy}>{t('Abbrechen')}</Button>
    <Button onClick={() => void go(true)} disabled={busy}>{t('Als neue PDF speichern')}</Button>
    <Button appearance="primary" onClick={() => void go(false)} disabled={busy}>{t('Anwenden')}</Button>
  </>}>
    <Text>{t('Bereiche: {n}, Seiten: {m}. Der Inhalt darunter wird aus der Datei entfernt.', { n: p.areas, m: p.pages })}</Text>
    {p.unsure.length > 0 && <Text>{t('Lage des Texts nur geschätzt, Markierung prüfen: Seite {n}', { n: pageList(p.unsure) })}</Text>}
    <Text>{p.versions ? t('Die ungeschwärzte Datei bleibt nach dem Speichern unter den Versionen erhalten.') : t('Nach dem Speichern lässt sich der Inhalt nicht wiederherstellen.')}</Text>
    <Switch checked={clean} disabled={busy} onChange={(_, d) => setClean(d.checked)} label={t('Metadaten, Dateianhänge, Skripte und verborgene Inhalte mit entfernen')} />
    {p.signed && <Signed />}
  </Frame>
}

const CLEAN: [CleanKey, () => string][] = [
  ['meta', () => t('Metadaten')], ['attach', () => t('Dateianhänge')], ['scripts', () => t('Skripte und Aktionen')], ['hidden', () => t('Verborgene Inhalte')],
  ['invisible', () => t('Unsichtbarer Text der Texterkennung')], ['comments', () => t('Anmerkungen')], ['marks', () => t('Lesezeichen')], ['fields', () => t('Formularfelder (Werte bleiben als Text)')],
]
export const CLEAN_DEFAULT: CleanKey[] = ['meta', 'attach', 'scripts', 'hidden']

export function CleanDialog({ find, run, onClose, errText, signed }: { signed: boolean; find: () => Promise<Found>; /** Liefert die Seiten, auf denen etwas stehen blieb */ run: (what: CleanKey[]) => Promise<number[]>; onClose: () => void; errText: (e: unknown) => string }) {
  const [found, setFound] = useState<Found | null>(null), [on, setOn] = useState<Set<CleanKey>>(new Set(CLEAN_DEFAULT)), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { let alive = true; find().then(f => { if (alive) setFound(f) }, e => { if (alive) setErr(errText(e)) }); return () => { alive = false } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const what = found ? CLEAN.map(x => x[0]).filter(k => on.has(k) && found[k] > 0) : []
  const [rest, setRest] = useState<string[]>([])
  const go = async () => { setBusy(true); setErr(''); try { const lines = skippedLine(await run(what)); if (lines.length) setRest(lines); else onClose() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  if (rest.length) return <Frame key="done" title={t('Dokument bereinigt')} actions={<Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button>}>{rest.map(x => <Text key={x}>{x}</Text>)}</Frame>
  return <Frame title={t('Dokument bereinigen')} busy={busy ? t('Wird bearbeitet …') : !found && !err ? t('Wird durchsucht …') : null} err={err} actions={<>
    <Button onClick={onClose} disabled={busy}>{t('Abbrechen')}</Button>
    <Button appearance="primary" onClick={() => void go()} disabled={busy || !what.length}>{t('Entfernen')}</Button>
  </>}>
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {signed && <Signed />}
      {CLEAN.map(([k, label]) => <Checkbox key={k} label={`${label()} (${found ? found[k] : '…'})`} disabled={busy || !found?.[k]} checked={!!found?.[k] && on.has(k)}
        onChange={(_, d) => setOn(s => { const n = new Set(s); if (d.checked) n.add(k); else n.delete(k); return n })} />)}
    </div>
  </Frame>
}

const PAPERS: [string, number, number][] = [['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['Letter', 215.9, 279.4], ['Legal', 215.9, 355.6]]
function sizeText(w: number, h: number) {
  const n = (v: number) => (Math.round(v / 72 * 254) / 10), a = n(w), b = n(h), x = PAPERS.find(q => Math.abs(Math.min(a, b) - q[1]) < 1.5 && Math.abs(Math.max(a, b) - q[2]) < 1.5)
  return `${a.toLocaleString(locale)} × ${b.toLocaleString(locale)} mm` + (x ? ` (${x[0]})` : '')
}
const bytesText = (n: number) => n < 1e6 ? `${Math.max(1, Math.round(n / 1024)).toLocaleString(locale)} KB` : `${(n / 1048576).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`

export function PropsDialog({ read, save, lock, onClose, errText, signed }: { signed: boolean; read: () => Promise<{ props: Props; facts: Facts }>; /** null: nur ansehen */ save: ((p: Props) => Promise<void>) | null; /** Verschlüsselung */ lock: string; onClose: () => void; errText: (e: unknown) => string }) {
  const [v, setV] = useState<{ props: Props; facts: Facts } | null>(null), [was, setWas] = useState<Props | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { let alive = true; read().then(x => { if (alive) { setV(x); setWas(x.props) } }, e => { if (alive) setErr(errText(e)) }); return () => { alive = false } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = !!v && !!was && (Object.keys(was) as (keyof Props)[]).some(k => v.props[k] !== was[k])
  const go = async () => { if (!v || !save) return; setBusy(true); setErr(''); try { await save(v.props); onClose() } catch (e) { setErr(errText(e)); setBusy(false) } }
  const set = (k: keyof Props) => (_: unknown, d: { value: string }) => setV(x => x && { ...x, props: { ...x.props, [k]: d.value } })
  const f = v?.facts, date = (d?: Date) => d && !Number.isNaN(d.getTime()) ? d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '–'
  const rows: [string, string][] = f ? [[t('Erstellt'), date(f.created)], [t('Geändert'), date(f.modified)], [t('Programm'), f.creator || '–'], [t('PDF erzeugt mit'), f.producer || '–'], [t('PDF-Version'), f.version],
    [t('Seiten'), String(f.pages)], [t('Seitengröße'), sizeText(f.width, f.height)], [t('Dateigröße'), bytesText(f.size)], [t('Verschlüsselung'), lock || t('Keine')]] : []
  return <Frame title={t('Eigenschaften')} width={520} busy={busy ? t('Wird bearbeitet …') : !v && !err ? t('Wird geladen …') : null} err={err} actions={save ? <>
    <Button onClick={onClose} disabled={busy}>{t('Abbrechen')}</Button>
    <Button appearance="primary" onClick={() => void go()} disabled={busy || !changed}>{t('Übernehmen')}</Button>
  </> : <Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button>}>
    {v && <>
      <Field label={t('Titel')}><Input value={v.props.title} readOnly={!save} disabled={busy} onChange={set('title')} /></Field>
      <Field label={t('Autor')}><Input value={v.props.author} readOnly={!save} disabled={busy} onChange={set('author')} /></Field>
      <Field label={t('Betreff')}><Input value={v.props.subject} readOnly={!save} disabled={busy} onChange={set('subject')} /></Field>
      <Field label={t('Stichwörter')}><Textarea value={v.props.keywords} readOnly={!save} disabled={busy} rows={2} onChange={set('keywords')} /></Field>
      {signed && <Signed />}
      <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 16, rowGap: 4, fontSize: 13 }}>
        {rows.map(([a, b]) => [<span key={a} style={{ color: tokens.colorNeutralForeground2 }}>{a}</span>, <span key={a + '-'} style={{ overflowWrap: 'anywhere' }}>{b}</span>])}
      </div>
    </>}
  </Frame>
}
// [/feature:pdfprotect]
