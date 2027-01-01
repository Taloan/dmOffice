// [feature:tablecharts]
// Diagramm einfügen oder bearbeiten: Art, Datenbereich, Beschriftung; die Vorschau zeigt das Diagramm mit den Werten des Blatts.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, makeStyles, mergeClasses, Option, Radio, RadioGroup, Tab, TabList, tokens } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { type Chart, CHART_KINDS, type ChartKind, boxRange, MAX_TITLE, rangeBox } from './charts.ts'
import { ChartFace, ChartIcon } from './ChartView'
import type { Value } from './formula.ts'
import type { Sheet } from './table.ts'

export const CHART_NAMES: Record<ChartKind, string> = { col: 'Säule', bar: 'Balken', line: 'Linie', area: 'Fläche', pie: 'Kreis', donut: 'Ring', scatter: 'Punkt (XY)' }
const STACKS: ChartKind[] = ['col', 'bar', 'line', 'area']
const LEGENDS: [NonNullable<Chart['legend']> | 'bottom', string][] = [['bottom', 'chart|Unten'], ['right', 'chart|Rechts'], ['top', 'chart|Oben'], ['none', 'chart|Keine']]

const useStyles = makeStyles({
  surface: { maxWidth: '640px', width: 'calc(100vw - 24px)' },
  preview: { display: 'flex', justifyContent: 'center', padding: '8px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, marginBottom: '8px' },
  card: { boxShadow: tokens.shadow4, lineHeight: 0 },
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(78px, 1fr))', gap: '6px', paddingTop: '8px' },
  tile: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '6px 2px', minWidth: 0, height: 'auto', fontWeight: 400, fontSize: tokens.fontSizeBase200 },
  tileOn: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '-2px', backgroundColor: tokens.colorNeutralBackground1Selected },
  icon: { borderRadius: '2px', overflow: 'hidden', lineHeight: 0, boxShadow: `0 0 0 1px ${tokens.colorNeutralStroke2}` },
  pane: { display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '10px', minHeight: '172px' },
})

/** Größe des Diagramms beim Einfügen */
export const CHART_W = 480, CHART_H = 288

export function ChartDialog({ start, fresh, sheet, vals, size, onOk, onClose }: { start: Chart; fresh: boolean; sheet: Sheet; vals: Map<string, Value> | undefined; size: { w: number; h: number }; onOk: (c: Chart) => void; onClose: () => void }) {
  const s = useStyles(), [c, setC] = useState(start), [tab, setTab] = useState<'kind' | 'data' | 'text'>('kind'), [src, setSrc] = useState(start.src)
  const [room, setRoom] = useState(() => Math.min(608, window.innerWidth - 72))
  useEffect(() => { const f = () => setRoom(Math.min(608, window.innerWidth - 72)); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  const box = rangeBox(src.replace(/^.*!/, '')), bad = !!src.trim() && !box, draft: Chart = { ...c, src: box ? boxRange(box) : c.src }
  // Ausgelassene Zeilen und Spalten gelten nur für den Bereich, wie er war
  const set = (x: Partial<Chart>) => setC(old => { const n = { ...old, ...x } as Chart & Record<string, unknown>; for (const k of Object.keys(n)) if (n[k] === undefined || n[k] === false || n[k] === '') delete n[k]; if (!STACKS.includes(n.k)) delete n.stack; return { ...n, src: old.src } })
  const scale = Math.min(1, room / size.w, 220 / size.h)
  const ok = () => { if (box || !src.trim() && c.src === '') onOk({ ...draft, ...(c.title?.trim() ? { title: c.title.trim().slice(0, MAX_TITLE) } : {}) }) }
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{fresh ? t('Diagramm einfügen') : t('Diagramm bearbeiten')}</DialogTitle>
    <DialogContent>
      <div className={s.preview}><div className={s.card}><ChartFace chart={draft} sheet={sheet} vals={vals} w={size.w} h={size.h} scale={scale} /></div></div>
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)} size="small">
        <Tab value="kind">{t('Diagrammtyp')}</Tab>
        <Tab value="data">{t('Daten')}</Tab>
        <Tab value="text">{t('Beschriftung')}</Tab>
      </TabList>
      {tab === 'kind' && <div className={s.pane}>
        <div className={s.tiles} role="radiogroup" aria-label={t('Diagrammtyp')}>
          {CHART_KINDS.map(k => <Button key={k} role="radio" aria-checked={c.k === k} appearance="subtle" className={mergeClasses(s.tile, c.k === k && s.tileOn)} onClick={() => { set({ k })
          }}>
            <span className={s.icon}><ChartIcon chart={{ k, src: '', stack: c.stack && STACKS.includes(k) }} /></span>{t(CHART_NAMES[k])}
          </Button>)}
        </div>
        <Checkbox label={t('Gestapelt')} checked={!!c.stack} disabled={!STACKS.includes(c.k)} onChange={(_, d) => set({ stack: !!d.checked })} />
      </div>}
      {tab === 'data' && <div className={s.pane}>
        <Field label={t('Datenbereich')} validationState={bad ? 'error' : 'none'} validationMessage={bad ? t('Möglich ist ein Bereich wie A1:C5 auf diesem Blatt.') : undefined}>
          <Input value={src} onChange={(_, d) => setSrc(d.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ok() } }} placeholder="A1:C5" />
        </Field>
        <Field label={t('Reihen in')}>
          <RadioGroup layout="horizontal" value={c.rows ? 'rows' : 'cols'} onChange={(_, d) => set({ rows: d.value === 'rows' })}>
            <Radio value="cols" label={t('chart|Spalten')} /><Radio value="rows" label={t('chart|Zeilen')} />
          </RadioGroup>
        </Field>
      </div>}
      {tab === 'text' && <div className={s.pane}>
        <Field label={t('Diagrammtitel')}>
          <Input value={c.title ?? ''} maxLength={MAX_TITLE} onChange={(_, d) => set({ title: d.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ok() } }} />
        </Field>
        <Field label={t('Legende')}>
          <Dropdown value={t(LEGENDS.find(([v]) => v === (c.legend ?? 'bottom'))![1])} selectedOptions={[c.legend ?? 'bottom']} onOptionSelect={(_, d) => set({ legend: d.optionValue === 'bottom' ? undefined : d.optionValue as Chart['legend'] })}>
            {LEGENDS.map(([v, label]) => <Option key={v} value={v}>{t(label)}</Option>)}
          </Dropdown>
        </Field>
        <Checkbox label={t('Datenbeschriftungen')} checked={!!c.labels} onChange={(_, d) => set({ labels: !!d.checked })} />
      </div>}
    </DialogContent>
    <DialogActions fluid>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={!box && !(c.src === '' && !src.trim())} onClick={ok}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:tablecharts]
