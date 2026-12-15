import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MenuItem, Option, ProgressBar, Radio, RadioGroup, Spinner, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { Add20Regular, Checkmark20Regular, Delete20Regular, Dismiss20Regular, FolderArrowRight20Regular, Open20Regular, Sparkle20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { EntrySelect } from './EntrySelect'
import { RibbonActions, RibbonButton } from '../shell/Ribbon'
import { fullName, kindLabel, type Doc, type Entry, type Kind } from './model'
import { TableFrame } from '../shell/Table'
import { dblOpen } from '../shell/rowOpen'
import { ContextMenu, useContextMenu } from '../shell/context'
// [feature:dmsreclass]
import { GroupList20Regular } from '@fluentui/react-icons'
import { featureOn } from '../api'
import { SuggestionGroups } from './DmsReclass'
// [feature:dmspreview]
import { mergeClasses } from '@fluentui/react-components'
import { ColDef, useGridColumns } from '../shell/GridColumns'
// [/feature:dmspreview]
// [/feature:dmsreclass]

/** Lauf der KI-Prüfung (Server: DmsAiCheck.Run) */
interface Run { id: number; kind: 'check' | 'assign' | 'reclass'; field: Kind; entry: string | null; mode: 'existing' | 'new'; state: 'running' | 'done' | 'cancelled' | 'failed'; total: number; done: number; created: string; error: string | null }
interface Suggestion { id: number; run: number; doc: number; field: Kind; current: string | null; verdict: 'fits' | 'doubt' | 'wrong' | null; proposalEntry: string | null; proposalNew: string | null; proposalParent: string | null; confidence: number; reason: string | null; state: string }

const useStyles = makeStyles({
  page: { flex: 1, overflow: 'auto', padding: '12px 20px', display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
  bar: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
  run: { display: 'flex', gap: '10px', alignItems: 'center', fontSize: '12px', color: tokens.colorNeutralForeground2 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '13px', '& td, & th': { padding: '5px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, textAlign: 'left', verticalAlign: 'middle' },
    '& th': { fontWeight: 600, color: tokens.colorNeutralForeground3, fontSize: '12px' } },
  wrong: { color: tokens.colorPaletteRedForeground1, fontWeight: 600 },
  doubt: { color: tokens.colorPaletteMarigoldForeground1, fontWeight: 600 },
  newVal: { color: tokens.colorBrandForeground1, fontWeight: 600 },
  muted: { color: tokens.colorNeutralForeground3 },
  // [feature:dmspreview]
  // Tabellenlook wie die Dokumentliste (Spalten sortier-, zieh- und wählbar)
  row: { display: 'grid', gap: '10px', alignItems: 'center', padding: '4px 10px', minHeight: '36px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, cursor: 'default',
    fontSize: '13px', minWidth: 'max-content', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  thead: { minHeight: '32px', ':hover': { backgroundColor: tokens.colorNeutralBackground2 } },
  sel: { backgroundColor: tokens.colorNeutralBackground1Selected, ':hover': { backgroundColor: tokens.colorNeutralBackground1Selected } },
  cell: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  // [/feature:dmspreview]
})

// [feature:dmspreview]
const AI_COLS: Record<string, ColDef> = {
  doc: { label: () => t('Dokument'), width: 260, sort: 'doc' },
  field: { label: () => t('Liste'), width: 120, sort: 'field' },
  current: { label: () => t('Jetzt'), width: 170, sort: 'current' },
  verdict: { label: () => t('Ergebnis'), width: 120, sort: 'verdict' },
  proposal: { label: () => t('Vorschlag'), width: 230, sort: 'proposal' },
  confidence: { label: () => t('dms|Sicherheit'), width: 90, sort: 'confidence' },
  reason: { label: () => t('Grund'), width: 320, sort: 'reason' },
}
const AI_DEFAULT = ['doc', 'field', 'current', 'verdict', 'proposal', 'confidence', 'reason']
// [/feature:dmspreview]

const verdictLabel = (v: Suggestion['verdict']) => v === 'wrong' ? t('passt nicht') : v === 'doubt' ? t('zweifelhaft') : v === 'fits' ? t('passt') : ''

/** Startdialog: Zuordnung eines Eintrags prüfen bzw. Dokumente ohne Zuordnung einordnen (mit Modus). */
export function AiStartDialog({ kind, entry, entries, service, onClose, onStarted }: {
  kind: Kind; entry: Entry | null; entries: Entry[]; service: string | null; onClose: () => void; onStarted: () => void
}) {
  const { fail } = useApp()
  const [mode, setMode] = useState<'existing' | 'new'>(kind === 'correspondent' ? 'new' : 'existing')
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    try { await api.post('/api/dms/ai/runs', { kind: entry ? 'check' : 'assign', field: kind, entry: entry?.id ?? null, mode }); onStarted() }
    catch (e) { fail(e); setBusy(false) }
  }
  return <Dialog open onOpenChange={(_, d) => { if (!d.open && !busy) onClose() }}>
    <DialogSurface style={{ maxWidth: 520 }}>
      <DialogBody>
        <DialogTitle>{entry ? t('Zuordnung mit KI prüfen') : t('Mit KI einordnen')}</DialogTitle>
        <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Text>{entry
            ? t('Die KI prüft die Dokumente mit „{name}“ und markiert, was nicht passt. Ergebnis: eine Vorschlagsliste - geändert wird erst, was du übernimmst.', { name: fullName(entries, entry.id) })
            : t('Die KI schlägt für Dokumente ohne {kind} einen Eintrag vor. Ergebnis: eine Vorschlagsliste - geändert wird erst, was du übernimmst.', { kind: kindLabel(kind) })}</Text>
          {!entry && <RadioGroup value={mode} onChange={(_, d) => setMode(d.value as 'existing' | 'new')}>
            <Radio value="existing" label={t('Nur vorhandene Einträge - was nicht passt, bleibt ohne Zuordnung')} />
            <Radio value="new" label={t('Auch neue Einträge vorschlagen (mit Oberbegriff) - angelegt erst beim Übernehmen')} />
          </RadioGroup>}
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {
            t('An {service} gehen je Dokument Titel, Angaben und ein Auszug des Texts. Höchstens 200 Dokumente je Lauf. Der Tresor geht nie an die KI.', { service: service ?? t('die eingerichtete KI') })}</Text>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={onClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" icon={busy ? <Spinner size="tiny" /> : <Sparkle20Regular />} disabled={busy} onClick={start}>{t('Starten')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/**
 * KI-Vorschläge: Läufe mit Fortschritt, darunter die offenen Vorschläge (ohne „passt“). Markierte übernehmen (auf Wunsch gleich nach
 * Vorgabe ablegen) oder verwerfen; der Vorschlag lässt sich vorher ändern. Klick auf den Titel öffnet das Dokument.
 */
export function AiSuggestions({ entries, onOpenDoc, onChanged }: { entries: Entry[]; onOpenDoc: (d: Doc) => void; onChanged: () => void }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [runs, setRuns] = useState<Run[]>([])
  const [list, setList] = useState<{ suggestion: Suggestion; doc: Doc }[] | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [filter, setFilter] = useState<'' | 'wrong' | 'doubt' | 'new' | 'assign'>('')
  const [busy, setBusy] = useState(false)
  // [feature:dmsreclass]
  // Nach Ziel gruppiert: von Hand umgeschaltet, sonst nach dem letzten Lauf (Neu einordnen = gruppiert)
  const [groupedPick, setGroupedPick] = useState<boolean | null>(null)
  // [/feature:dmsreclass]
  // Übernehmen läuft in Paketen, damit Fortschritt sichtbar ist (je Dokument lernt und legt der Server neu ab - das dauert)
  const [progress, setProgress] = useState<{ what: 'apply' | 'refile'; done: number; total: number } | null>(null)
  const load = () => {
    api.get<Run[]>('/api/dms/ai/runs').then(setRuns).catch(() => {})
    api.get<{ suggestion: Suggestion; doc: Doc }[]>('/api/dms/ai/suggestions').then(setList).catch(fail)
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Solange ein Lauf arbeitet: alle 2 Sekunden nachladen
  const running = runs.some(r => r.state === 'running')
  useEffect(() => {
    if (!running) return
    const h = window.setInterval(load, 2000)
    return () => window.clearInterval(h)
  }, [running]) // eslint-disable-line react-hooks/exhaustive-deps

  const grouped = featureOn('dmsreclass') && (groupedPick ?? runs[0]?.kind === 'reclass') // [feature:dmsreclass]
  const rows = (list ?? []).filter(({ suggestion: x }) => !filter || (filter === 'new' ? !!x.proposalNew : filter === 'assign' ? !x.verdict : x.verdict === filter))
  const all = rows.length > 0 && rows.every(r => picked.has(r.suggestion.id))
  const ids = rows.filter(r => picked.has(r.suggestion.id)).map(r => r.suggestion.id)
  const act = async (what: 'apply' | 'refile' | 'drop') => {
    if (!ids.length) return
    setBusy(true)
    try {
      if (what === 'drop') { const r = await api.post<{ dropped: number }>('/api/dms/ai/suggestions/drop', { ids }); notify(t('{n} Vorschläge verworfen', { n: r.dropped })) }
      else {
        let changed = 0
        setProgress({ what, done: 0, total: ids.length })
        for (let i = 0; i < ids.length; i += 10) {
          const part = ids.slice(i, i + 10)
          const r = await api.post<{ changed: number }>('/api/dms/ai/suggestions/apply', { ids: part, refile: what === 'refile' })
          changed += r.changed
          setProgress({ what, done: Math.min(i + part.length, ids.length), total: ids.length })
          setPicked(p => { const n = new Set(p); part.forEach(x => n.delete(x)); return n })
          load()
        }
        notify(t('Fertig: {n} Dokumente geändert', { n: changed })); onChanged()
      }
      setPicked(new Set()); load()
    } catch (e) { fail(e); load() } finally { setBusy(false); setProgress(null) }
  }
  // Vorschlag ändern: vorhandener Eintrag oder neuer Name (wird erst beim Übernehmen angelegt)
  const edit = async (x: Suggestion, entry: string, newName: string | null = null, parent: string | null = null) => {
    try { await api.put(`/api/dms/ai/suggestions/${x.id}`, { entry: newName ? null : entry || null, newName, parent: newName ? parent : null }); load() } catch (e) { fail(e) }
  }
  // „Neu …“ ohne getippten Namen und Rechtsklick fragen nach dem Namen
  const [ask, setAsk] = useState<{ x: Suggestion; name: string } | null>(null)
  const menu = useContextMenu<{ x: Suggestion; d: Doc }>()
  const proposal = (x: Suggestion) => x.proposalNew
    ? <span className={s.newVal} title={t('Wird beim Übernehmen angelegt')}>{t('Neu: {name}', { name: (x.proposalParent ? fullName(entries, x.proposalParent) + ' › ' : '') + x.proposalNew })}</span>
    : x.proposalEntry ? fullName(entries, x.proposalEntry) : x.verdict ? <span className={s.muted}>{t('entfernen')}</span> : ''
  const noProposal = (x: Suggestion) => !x.verdict && !x.proposalEntry && !x.proposalNew
  // [feature:dmspreview]
  // Spalten wie im Explorer: Kopf-Klick sortiert, Breite und Reihenfolge ziehbar, Rechtsklick wählt die Spalten
  const look = featureOn('dmspreview')
  const grid = useGridColumns('dms-ai', AI_COLS, AI_DEFAULT)
  const sortText = (x: Suggestion, d: Doc, k: string): string | number => {
    switch (k) {
      case 'doc': return d.title || d.originalName
      case 'field': return kindLabel(x.field)
      case 'current': return x.current ? fullName(entries, x.current) : ''
      case 'verdict': return x.verdict ? verdictLabel(x.verdict) : noProposal(x) ? t('kein Vorschlag') : t('einordnen')
      case 'proposal': return x.proposalNew ?? (x.proposalEntry ? fullName(entries, x.proposalEntry) : '')
      case 'confidence': return x.confidence
      default: return x.reason ?? ''
    }
  }
  const sorted = !grid.sort ? rows : [...rows].sort((a, b) => {
    const va = sortText(a.suggestion, a.doc, grid.sort!.key), vb = sortText(b.suggestion, b.doc, grid.sort!.key)
    const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' })
    return grid.sort!.desc ? -c : c
  })
  const toggle = (id: number, on: boolean) => setPicked(p => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n })
  const cell = (x: Suggestion, d: Doc, k: string) => {
    switch (k) {
      case 'doc': return <span className={s.cell}><Button appearance="transparent" size="small" icon={<Open20Regular />} iconPosition="after" onClick={e => { e.stopPropagation(); onOpenDoc(d) }}
        style={{ padding: 0, minWidth: 0, maxWidth: '100%', justifyContent: 'flex-start', textAlign: 'left' }}>{d.title || d.originalName}</Button></span>
      case 'field': return <span className={s.cell}>{kindLabel(x.field)}</span>
      case 'current': return <span className={s.cell}>{x.current ? fullName(entries, x.current) : <span className={s.muted}>{t('(keiner)')}</span>}</span>
      case 'verdict': return <span className={s.cell}>{x.verdict ? <span className={x.verdict === 'wrong' ? s.wrong : s.doubt}>{verdictLabel(x.verdict)}</span> : noProposal(x) ? <span className={s.muted}>{t('kein Vorschlag')}</span> : t('einordnen')}</span>
      case 'proposal': return <span style={{ minWidth: 0 }} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>{x.proposalNew && <div className={s.cell}>{proposal(x)}</div>}
        <EntrySelect entries={entries} kind={x.field} value={x.proposalEntry} none={x.verdict ? t('(entfernen)') : t('(keiner)')} size="small"
          placeholder={x.proposalNew ? t('Anderen Eintrag wählen') : undefined}
          onPick={id => edit(x, id)} onNew={(name, parent) => name ? edit(x, '', name, parent ?? null) : setAsk({ x, name: '' })} /></span>
      case 'confidence': return <span className={s.cell}>{x.confidence} %</span>
      default: return <span className={mergeClasses(s.cell, s.muted)} title={x.reason ?? undefined}>{x.reason}</span>
    }
  }
  // [/feature:dmspreview]

  return <div className={s.page}>
    {runs.filter(r => r.state === 'running' || r.state === 'failed').slice(0, 3).map(r => <div key={r.id} className={s.run}>
      <Sparkle20Regular />
      {/* [feature:dmsreclass] */}
      <span>{r.kind === 'reclass' ? t('Ordne Dokumente neu ein: {kind}', { kind: kindLabel(r.field) }) : r.kind === 'check' ? t('Prüfe „{name}“', { name: fullName(entries, r.entry) }) : t('Ordne Dokumente ohne {kind} ein', { kind: kindLabel(r.field) })}</span>
      {/* [feature:dmsreclass:else] */}
      {/* <span>{r.kind === 'check' ? t('Prüfe „{name}“', { name: fullName(entries, r.entry) }) : t('Ordne Dokumente ohne {kind} ein', { kind: kindLabel(r.field) })}</span> */}
      {/* [/feature:dmsreclass] */}
      {r.state === 'running' ? <><ProgressBar value={r.total ? r.done / r.total : 0} style={{ width: 160 }} /><span>{r.done} / {r.total}</span>
        <Button size="small" appearance="subtle" icon={<Dismiss20Regular />} onClick={() => api.post(`/api/dms/ai/runs/${r.id}/cancel`).then(load).catch(fail)}>{t('Abbrechen')}</Button></>
        : <span className={s.wrong}>{t('Fehlgeschlagen: {error}', { error: r.error ?? '' })}</span>}
    </div>)}
    <RibbonActions>
      <RibbonButton primary icon={<Checkmark20Regular />} label={t('Übernehmen')} disabled={busy || !ids.length} onClick={() => act('apply')} />
      <RibbonButton icon={<FolderArrowRight20Regular />} label={t('Übernehmen und nach Vorgabe ablegen')} disabled={busy || !ids.length} onClick={() => act('refile')} />
      <RibbonButton icon={<Delete20Regular />} label={t('Verwerfen')} disabled={busy || !ids.length} onClick={() => act('drop')} />
      {/* [feature:dmsreclass] */}
      {featureOn('dmsreclass') && <RibbonButton icon={<GroupList20Regular />} label={t('Nach Ziel gruppieren')} pressed={grouped} onClick={() => { setGroupedPick(!grouped); setPicked(new Set()) }} />}
      {/* [/feature:dmsreclass] */}
    </RibbonActions>
    <div className={s.bar}>
      <Dropdown aria-label={t('Filter')} style={{ minWidth: 200 }} selectedOptions={[filter]} onOptionSelect={(_, d) => { setFilter((d.optionValue ?? '') as typeof filter); setPicked(new Set()) }}
        value={filter === 'wrong' ? t('Nur „passt nicht“') : filter === 'doubt' ? t('Nur „zweifelhaft“') : filter === 'new' ? t('Nur neue Einträge') : filter === 'assign' ? t('Nur Einordnen') : t('Alle Vorschläge')}>
        <Option value="">{t('Alle Vorschläge')}</Option><Option value="wrong">{t('Nur „passt nicht“')}</Option><Option value="doubt">{t('Nur „zweifelhaft“')}</Option>
        <Option value="assign">{t('Nur Einordnen')}</Option><Option value="new">{t('Nur neue Einträge')}</Option>
      </Dropdown>
      {progress && <span className={s.run}><Spinner size="tiny" />
        <span>{progress.what === 'refile' ? t('Übernehme und lege ab …') : t('Übernehme …')}</span>
        <ProgressBar value={progress.total ? progress.done / progress.total : 0} style={{ width: 160 }} /><span>{progress.done} / {progress.total}</span></span>}
    </div>
    {list === null ? <Spinner /> : rows.length === 0
      ? <Text className={s.muted}>{running ? t('Die KI arbeitet - Vorschläge erscheinen hier nach und nach.') : t('Keine offenen Vorschläge. Starten lässt sich eine Prüfung im Baum per Rechtsklick auf einen Eintrag oder eine Liste.')}</Text>
      // [feature:dmsreclass]
      : grouped ? <SuggestionGroups rows={rows} entries={entries} onOpenDoc={onOpenDoc} onChanged={() => { load(); onChanged() }} />
      // [/feature:dmsreclass]
      // [feature:dmspreview]
      : look ? <TableFrame>
        <div className={mergeClasses('dm-thead', s.row, s.thead)} style={{ gridTemplateColumns: grid.template }} onContextMenu={grid.openMenu}>
          <Checkbox checked={all ? true : ids.length ? 'mixed' : false} aria-label={t('Alle auswählen')} onChange={() => setPicked(all ? new Set() : new Set(rows.map(r => r.suggestion.id)))} />
          {grid.cells}
        </div>
        {grid.columnMenu}
        {sorted.map(({ suggestion: x, doc: d }) => <div key={x.id} className={mergeClasses(s.row, picked.has(x.id) && s.sel)} style={{ gridTemplateColumns: grid.template }}
          onClick={e => { if ((e.target as HTMLElement).closest('button,input,[role=combobox],[role=listbox]')) return; if (e.ctrlKey || e.metaKey) toggle(x.id, !picked.has(x.id)); else setPicked(new Set([x.id])) }}
          {...dblOpen(() => onOpenDoc(d))} onContextMenu={e => menu.open(e, { x, d })}>
          <span onClick={e => e.stopPropagation()} style={{ display: 'inline-flex' }}><Checkbox checked={picked.has(x.id)} onChange={(_, c) => toggle(x.id, !!c.checked)} /></span>
          {grid.cols.map(c => <span key={c.key} style={{ display: 'contents' }}>{cell(x, d, c.key)}</span>)}
        </div>)}
      </TableFrame>
      // [/feature:dmspreview]
      : <TableFrame><table className={s.table}>
        <thead><tr>
          <th style={{ width: 32 }}><Checkbox checked={all ? true : ids.length ? 'mixed' : false} onChange={() => setPicked(all ? new Set() : new Set(rows.map(r => r.suggestion.id)))} /></th>
          <th>{t('Dokument')}</th><th>{t('Liste')}</th><th>{t('Jetzt')}</th><th>{t('Ergebnis')}</th><th>{t('Vorschlag')}</th><th>{t('dms|Sicherheit')}</th><th>{t('Grund')}</th>
        </tr></thead>
        <tbody>
          {rows.map(({ suggestion: x, doc: d }) => <tr key={x.id} {...dblOpen(() => onOpenDoc(d))} onContextMenu={e => menu.open(e, { x, d })}>
            <td><Checkbox checked={picked.has(x.id)} onChange={(_, c) => setPicked(p => { const n = new Set(p); if (c.checked) n.add(x.id); else n.delete(x.id); return n })} /></td>
            <td><Button appearance="transparent" size="small" icon={<Open20Regular />} iconPosition="after" onClick={() => onOpenDoc(d)} style={{ padding: 0, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left' }}>{d.title || d.originalName}</Button></td>
            <td>{kindLabel(x.field)}</td>
            <td>{x.current ? fullName(entries, x.current) : <span className={s.muted}>{t('(keiner)')}</span>}</td>
            <td>{x.verdict ? <span className={x.verdict === 'wrong' ? s.wrong : s.doubt}>{verdictLabel(x.verdict)}</span> : noProposal(x) ? <span className={s.muted}>{t('kein Vorschlag')}</span> : t('einordnen')}</td>
            <td style={{ minWidth: 200 }}>{x.proposalNew && <div>{proposal(x)}</div>}
              <EntrySelect entries={entries} kind={x.field} value={x.proposalEntry} none={x.verdict ? t('(entfernen)') : t('(keiner)')} size="small"
                placeholder={x.proposalNew ? t('Anderen Eintrag wählen') : undefined}
                onPick={id => edit(x, id)} onNew={(name, parent) => name ? edit(x, '', name, parent ?? null) : setAsk({ x, name: '' })} /></td>
            <td>{x.confidence} %</td>
            <td className={s.muted} style={{ maxWidth: 320 }}>{x.reason}</td>
          </tr>)}
        </tbody>
      </table></TableFrame>}
    <ContextMenu at={menu.ctx?.at} onClose={menu.close}>
      {menu.ctx && <>
        <MenuItem icon={<Open20Regular />} onClick={() => onOpenDoc(menu.ctx!.data.d)}>{t('Öffnen')}</MenuItem>
        <MenuItem icon={<Add20Regular />} onClick={() => setAsk({ x: menu.ctx!.data.x, name: '' })}>{t('Neuer Eintrag als Vorschlag …')}</MenuItem>
      </>}
    </ContextMenu>
    {ask && <Dialog open onOpenChange={(_, d) => { if (!d.open) setAsk(null) }}>
      <DialogSurface style={{ maxWidth: 440 }}>
        <form onSubmit={e => { e.preventDefault(); if (!ask.name.trim()) return; edit(ask.x, '', ask.name.trim()); setAsk(null) }}>
          <DialogBody>
            <DialogTitle>{t('Neuer Eintrag: {kind}', { kind: kindLabel(ask.x.field) })}</DialogTitle>
            <DialogContent>
              <Field label={t('Name')} hint={t('Der Eintrag wird beim Übernehmen angelegt.')}>
                <Input autoFocus value={ask.name} onChange={(_, v) => setAsk({ ...ask, name: v.value })} />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setAsk(null)}>{t('Abbrechen')}</Button>
              <Button appearance="primary" type="submit" disabled={!ask.name.trim()}>{t('Als Vorschlag setzen')}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>}
  </div>
}
