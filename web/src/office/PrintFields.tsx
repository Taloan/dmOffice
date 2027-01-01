// [feature:officeprint]
// Felder der Seite, die „Drucken“ und „Seite einrichten“ der Tabelle gemeinsam haben. Geändertes steht in over, alles andere zeigt den Stand des Blatts (base).
import { Checkbox, Dropdown, Field, Input, Option, Radio, RadioGroup } from '@fluentui/react-components'
import { useState } from 'react'
import { t } from '../i18n'
import { type Over, type Paper, PAPER_NAMES, type Scale, type Setup } from './printPlan.ts'

type ScaleKey = 'file' | '100' | 'width' | 'page' | 'pct'
const PAPER_LABEL: Record<Paper, string> = { a4: 'A4 (210 × 297 mm)', a3: 'A3 (297 × 420 mm)', a5: 'A5 (148 × 210 mm)', letter: 'Letter (216 × 279 mm)', legal: 'Legal (216 × 356 mm)' }
const scaleKey = (s: Scale): ScaleKey => s.k === 'pct' ? s.pct === 100 ? '100' : 'pct' : s.w === 1 && s.h === 0 ? 'width' : s.w === 1 && s.h === 1 ? 'page' : 'file'
const percent = (v: string): number | null => { const n = Math.round(Number(v.replace(',', '.'))); return n >= 10 && n <= 400 ? n : null }
export interface FieldsProps { base: Setup; over: Over; onChange: (o: Over) => void }

/** Seitenausrichtung, Papierformat und Maßstab; onBad: Die getippte Zahl der Prozente gilt nicht */
export function PaperFields({ base, over, onChange, onBad }: FieldsProps & { onBad: (bad: boolean) => void }) {
  const [pct, setPct] = useState(() => base.scale.k === 'pct' ? String(base.scale.pct) : '100'), [free, setFree] = useState(false)
  // „Prozent“ bleibt gewählt, auch wenn 100 darin steht
  const key: ScaleKey = free ? 'pct' : scaleKey(over.scale ?? base.scale)
  const SCALE_NAME: Record<ScaleKey, string> = { file: t('Wie in der Datei'), '100': t('Originalgröße'), width: t('An Seitenbreite anpassen'), page: t('Auf eine Seite anpassen'), pct: t('Prozent') }
  const keys: ScaleKey[] = ['100', 'width', 'page', 'pct', ...(scaleKey(base.scale) === 'file' && !over.scale ? ['file' as const] : [])]
  const setScaleKey = (k: ScaleKey) => {
    setFree(k === 'pct'); onBad(false)
    if (k === '100') onChange({ ...over, scale: { k: 'pct', pct: 100 } })
    else if (k === 'width') onChange({ ...over, scale: { k: 'fit', w: 1, h: 0 } })
    else if (k === 'page') onChange({ ...over, scale: { k: 'fit', w: 1, h: 1 } })
    else if (k === 'pct') { const n = percent(pct) ?? 100; setPct(String(n)); onChange({ ...over, scale: { k: 'pct', pct: n } }) }
  }
  const onPct = (v: string) => { setPct(v); setFree(true); const n = percent(v); onBad(n === null); if (n !== null) onChange({ ...over, scale: { k: 'pct', pct: n } }) }
  return <>
    <Field label={t('Seitenausrichtung')}>
      <RadioGroup layout="horizontal" value={(over.land ?? base.land) ? 'land' : 'port'} onChange={(_, d) => onChange({ ...over, land: d.value === 'land' })}>
        <Radio value="port" label={t('Hochformat')} /><Radio value="land" label={t('Querformat')} />
      </RadioGroup>
    </Field>
    <Field label={t('Papierformat')}>
      <Dropdown value={PAPER_LABEL[over.paper ?? base.paper]} selectedOptions={[over.paper ?? base.paper]} onOptionSelect={(_, d) => onChange({ ...over, paper: d.optionValue as Paper })}>
        {PAPER_NAMES.map(n => <Option key={n} value={n}>{PAPER_LABEL[n]}</Option>)}
      </Dropdown>
    </Field>
    <Field label={t('Maßstab')}>
      <Dropdown value={SCALE_NAME[key]} selectedOptions={[key]} onOptionSelect={(_, d) => setScaleKey(d.optionValue as ScaleKey)}>
        {keys.map(k => <Option key={k} value={k}>{SCALE_NAME[k]}</Option>)}
      </Dropdown>
    </Field>
    {key === 'pct' && <Field label={t('Prozent der Originalgröße')} validationMessage={percent(pct) === null ? t('Möglich sind 10 bis 400 Prozent.') : undefined}>
      <Input inputMode="numeric" value={pct} onChange={(_, d) => onPct(d.value)} contentAfter="%" />
    </Field>}
  </>
}
/** Was mitgedruckt wird */
export function ShowFields({ base, over, onChange }: FieldsProps) {
  return <>
    <Checkbox checked={over.grid ?? base.grid} onChange={(_, d) => onChange({ ...over, grid: !!d.checked })} label={t('Gitternetzlinien')} />
    <Checkbox checked={over.heads ?? base.heads} onChange={(_, d) => onChange({ ...over, heads: !!d.checked })} label={t('Zeilen- und Spaltenköpfe')} />
  </>
}
// [/feature:officeprint]
