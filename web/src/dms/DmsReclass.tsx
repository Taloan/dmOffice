// Neu einordnen (Version 2.3, Schalter dmsreclass): Zuweisungen erneut anwenden, KI für die übrigen, Vorschläge gruppiert übernehmen
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Radio, RadioGroup, Spinner, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { ArrowRepeatAll20Regular, Checkmark20Regular, ChevronDown20Regular, ChevronRight20Regular, Delete20Regular, Open20Regular, Sparkle20Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { lang, t } from '../i18n'
import { fullName, kindLabel, type Doc, type Entry, type Kind } from './model'

const useStyles = makeStyles({
  step: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3 },
  muted: { color: tokens.colorNeutralForeground3 },
  group: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: '4px' },
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  name: { fontWeight: 600, flex: 1, minWidth: '160px' },
  newVal: { color: tokens.colorBrandForeground1, fontWeight: 600 },
  docs: { display: 'flex', flexDirection: 'column', paddingLeft: '28px', fontSize: '13px' },
})

type Field = Exclude<Kind, 'role'>
interface RulesResult { checked: number; changed: number; left: number; change: string | null }

/**
 * Neu einordnen: Dokumente ohne Eintrag („Unbekannt“), mit einem Sammeleintrag oder die markierten. Erst die Zuweisungen der Einträge
 * erneut anwenden (ohne KI), danach auf Wunsch die übrigen mit KI einordnen (nur mit eingerichteter und freigegebener KI).
 */
export function ReclassDialog({ field, entry, ids, entries, aiOn, service, onClose, onChanged, onAiStarted }: {
  field: Field | null; entry: Entry | null; ids: number[] | null; entries: Entry[]; aiOn: boolean; service: string | null
  onClose: () => void; onChanged: () => void; onAiStarted: () => void
}) {
  const s = useStyles()
  const { fail, notify, undoable } = useApp()
  const [busy, setBusy] = useState<'rules' | 'ai' | null>(null)
  const [result, setResult] = useState<RulesResult | null>(null)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  // Ohne vorgegebene Liste (markierte Dokumente): Liste wählen
  const [kind, setKind] = useState<Field>(field ?? 'correspondent')
  const body = { field: kind, entry: entry?.id ?? null, ids: ids?.length ? ids : null }
  const what = ids?.length
    ? t('{n} markierte Dokumente', { n: ids.length })
    : entry ? t('Dokumente mit „{name}“', { name: fullName(entries, entry.id) }) : t('Dokumente ohne {kind}', { kind: lang === 'en' ? kindLabel(kind).toLowerCase() : kindLabel(kind) })

  const rules = async () => {
    setBusy('rules')
    try {
      const r = await api.post<RulesResult>('/api/dms/reclass/rules', body)
      setResult(r)
      if (r.changed) {
        onChanged()
        if (r.change && featureOn('dmshistory')) undoable(t('{n} Dokumente neu eingeordnet', { n: r.changed }), async () => {
          const u = await api.post<{ restored: number; skipped: number }>('/api/dms/history/undo', { change: r.change })
          if (u.skipped) notify(t('{n} Dokumente wurden seitdem erneut geändert und blieben, wie sie sind.', { n: u.skipped }), undefined, 'warning')
          onChanged()
        })
      }
    } catch (e) { fail(e) } finally { setBusy(null) }
  }
  const ai = async () => {
    setBusy('ai')
    try { await api.post('/api/dms/reclass/ai', { ...body, mode }); onAiStarted() } catch (e) { fail(e) } finally { setBusy(null) }
  }

  return <Dialog open onOpenChange={(_, d) => { if (!d.open && !busy) onClose() }}>
    <DialogSurface style={{ maxWidth: 560 }}>
      <DialogBody>
        <DialogTitle>{t('Neu einordnen')}</DialogTitle>
        <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Text>{t('Betrifft: {what}. Geändert wird nur ein leeres Feld oder ein Feld mit dem Sammeleintrag; eine Zuordnung von Hand bleibt erhalten.', { what })}</Text>
          {!field && <RadioGroup layout="horizontal" value={kind} onChange={(_, d) => { setKind(d.value as Field); setResult(null) }} aria-label={t('Liste')}>
            {(['correspondent', 'doctype', 'tag'] as const).map(k => <Radio key={k} value={k} label={kindLabel(k)} />)}
          </RadioGroup>}
          <div className={s.step}>
            <Text weight="semibold">{t('1. Regeln erneut anwenden')}</Text>
            <Text size={200} className={s.muted}>{t('Die Regeln der Einträge und das Gelernte werden erneut auf die Dokumente angewendet, wie bei neuen Dokumenten. Die KI wird dafür nicht verwendet.')}</Text>
            {result && <Text>{t('Geprüft: {checked} Dokumente. Neu eingeordnet: {changed}. Ohne passende Regel: {left}.', { checked: result.checked, changed: result.changed, left: result.left })}</Text>}
            <div><Button icon={busy === 'rules' ? <Spinner size="tiny" /> : <ArrowRepeatAll20Regular />} disabled={!!busy} onClick={rules}>{t('Regeln anwenden')}</Button></div>
          </div>
          {aiOn && <div className={s.step}>
            <Text weight="semibold">{t('2. Übrige mit KI einordnen')}</Text>
            <Text size={200} className={s.muted}>{t('Die KI schlägt für die übrigen Dokumente einen Eintrag vor. Geändert wird erst, was du in den KI-Vorschlägen übernimmst; die Vorschläge lassen sich dort nach Ziel gesammelt übernehmen.')}</Text>
            <RadioGroup value={mode} onChange={(_, d) => setMode(d.value as typeof mode)}>
              <Radio value="existing" label={t('Nur vorhandene Einträge - was nicht passt, bleibt ohne Zuordnung')} />
              <Radio value="new" label={t('Auch neue Einträge vorschlagen (mit Oberbegriff) - angelegt erst beim Übernehmen')} />
            </RadioGroup>
            <Text size={200} className={s.muted}>
              {
              t('An {service} gehen je Dokument Titel, Angaben und ein Auszug des Texts. Höchstens 200 Dokumente je Lauf. Der Tresor geht nie an die KI.', { service: service ?? t('die eingerichtete KI') })}</Text>
            <div><Button icon={busy === 'ai' ? <Spinner size="tiny" /> : <Sparkle20Regular />} disabled={!!busy} onClick={ai}>{t('KI-Vorschläge holen')}</Button></div>
          </div>}
        </DialogContent>
        <DialogActions><Button disabled={!!busy} onClick={onClose}>{t('Schließen')}</Button></DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Vorschlag der KI (Ausschnitt von DmsAi.Suggestion) */
interface Sugg { id: number; field: Kind; verdict: string | null; proposalEntry: string | null; proposalNew: string | null; proposalParent: string | null }

/**
 * KI-Vorschläge nach Ziel gruppiert: je Gruppe alle übernehmen (eine gemeinsame Version, als Ganzes rückgängig) oder verwerfen.
 * Neue Einträge stehen oben, Dokumente ohne Vorschlag unten.
 */
export function SuggestionGroups({ rows, entries, onOpenDoc, onChanged }: {
  rows: { suggestion: Sugg; doc: Doc }[]; entries: Entry[]; onOpenDoc: (d: Doc) => void; onChanged: () => void
}) {
  const s = useStyles()
  const { fail, notify, undoable } = useApp()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const keyOf = (x: Sugg) => x.field + '|' + (x.proposalNew ? 'new:' + (x.proposalParent ?? '') + ':' + x.proposalNew : x.proposalEntry ? 'e:' + x.proposalEntry : x.verdict ? 'remove' : 'none')
  const groups = new Map<string, { suggestion: Sugg; doc: Doc }[]>()
  for (const r of rows) { const k = keyOf(r.suggestion); groups.set(k, [...(groups.get(k) ?? []), r]) }
  const rank = (x: Sugg) => x.proposalNew ? 0 : x.proposalEntry ? 1 : x.verdict ? 2 : 3
  const list = [...groups.entries()].sort(([, a], [, b]) => rank(a[0].suggestion) - rank(b[0].suggestion) || b.length - a.length)
  const label = (x: Sugg) => x.proposalNew
    ? <span className={s.newVal}>{t('Neu: {name}', { name: (x.proposalParent ? fullName(entries, x.proposalParent) + ' › ' : '') + x.proposalNew })}</span>
    : x.proposalEntry ? fullName(entries, x.proposalEntry) : x.verdict ? t('entfernen') : <span className={s.muted}>{t('kein Vorschlag')}</span>

  const apply = async (key: string, ids: number[], refile: boolean) => {
    setBusy(key)
    try {
      const r = await api.post<{ changed: number; change: string | null }>('/api/dms/reclass/apply', { ids, refile })
      notify(t('Fertig: {n} Dokumente geändert', { n: r.changed }))
      if (r.change && featureOn('dmshistory')) undoable(t('{n} Dokumente neu eingeordnet', { n: r.changed }), async () => {
        const u = await api.post<{ restored: number; skipped: number }>('/api/dms/history/undo', { change: r.change })
        if (u.skipped) notify(t('{n} Dokumente wurden seitdem erneut geändert und blieben, wie sie sind.', { n: u.skipped }), undefined, 'warning')
        onChanged()
      })
    } catch (e) { fail(e) } finally { setBusy(null); onChanged() }
  }
  const drop = async (key: string, ids: number[]) => {
    setBusy(key)
    try { const r = await api.post<{ dropped: number }>('/api/dms/ai/suggestions/drop', { ids }); notify(t('{n} Vorschläge verworfen', { n: r.dropped })) }
    catch (e) { fail(e) } finally { setBusy(null); onChanged() }
  }

  return <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {list.map(([key, items]) => {
      const x = items[0].suggestion
      const ids = items.map(i => i.suggestion.id)
      const isOpen = open.has(key)
      const none = rank(x) === 3
      return <div key={key} className={s.group}>
        <div className={s.head}>
          <Button appearance="subtle" size="small" icon={isOpen ? <ChevronDown20Regular /> : <ChevronRight20Regular />} aria-label={isOpen ? t('Zuklappen') : t('Aufklappen')}
            onClick={() => setOpen(o => { const n = new Set(o); if (n.has(key)) n.delete(key); else n.add(key); return n })} />
          <span className={s.name}>{kindLabel(x.field)}: {label(x)}</span>
          <span className={s.muted}>{t('{n} Dokumente', { n: items.length })}</span>
          {busy === key && <Spinner size="tiny" />}
          {!none && <Button size="small" appearance="primary" icon={<Checkmark20Regular />} disabled={!!busy} onClick={() => apply(key, ids, false)}>{t('Alle übernehmen')}</Button>}
          {!none && <Button size="small" disabled={!!busy} onClick={() => apply(key, ids, true)}>{t('Übernehmen und nach Vorgabe ablegen')}</Button>}
          <Button size="small" icon={<Delete20Regular />} disabled={!!busy} onClick={() => drop(key, ids)}>{t('Verwerfen')}</Button>
        </div>
        {isOpen && <div className={s.docs}>
          {items.map(({ suggestion: sg, doc: d }) => <Button key={sg.id} appearance="transparent" size="small" icon={<Open20Regular />} iconPosition="after" onClick={() => onOpenDoc(d)}
            style={{ padding: 0, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left' }}>{d.title || d.originalName}</Button>)}
        </div>}
      </div>
    })}
  </div>
}
