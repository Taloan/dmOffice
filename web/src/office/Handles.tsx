// Anzeige der Handgriffe im Raster: Leiste beim Wählen der Zielzelle, Auswahl der Reihe nach dem Ausfüllen. Die Abläufe stehen in TableGrid.tsx.
import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { Checkmark20Regular, Dismiss20Regular } from '@fluentui/react-icons'
import { t } from '../i18n'
import type { Series, Total } from './gestures.ts'

const useStyles = makeStyles({
  bar: { position: 'absolute', left: '50%', bottom: '22px', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: '8px', maxWidth: 'calc(100% - 24px)', boxSizing: 'border-box', padding: '6px 8px 6px 14px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow28, fontSize: '13px' },
  text: { minWidth: 0, lineHeight: '16px' },
  group: { display: 'flex', flexShrink: 0, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, padding: '2px' },
  seg: { minWidth: 0, fontWeight: 400 },
  segOn: { fontWeight: 600, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow2, color: tokens.colorNeutralForeground1 },
  list: { position: 'fixed', zIndex: 1001, width: '260px', padding: '4px', boxSizing: 'border-box', borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow16, fontSize: '13px' },
  item: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', minHeight: '30px', padding: '0 10px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover }, '@media (pointer: coarse)': { minHeight: '44px' } },
  on: { fontWeight: 600, backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 18%, transparent)` },
  next: { fontWeight: 400, fontSize: '12px', color: tokens.colorNeutralForeground2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
})
export const totalName = (fn: Total) => fn === 'SUM' ? t('table|Summe') : fn === 'AVERAGE' ? t('Mittelwert') : t('table|Anzahl')

/** Leiste unten, solange Zielzellen gewählt werden */
export function PickBar({ text, fn, onFn, onApply, onClose, ready }: { text: string; fn?: Total; onFn?: (x: Total) => void; onApply: () => void; onClose: () => void; ready: boolean }) {
  const s = useStyles(), keep = (e: React.MouseEvent) => e.preventDefault()
  return <div className={s.bar} data-pick="" role="toolbar" onMouseDown={keep}>
    {fn && <div className={s.group}>{(['SUM', 'AVERAGE', 'COUNT'] as const).map(x => <Button key={x} size="small" appearance="subtle" className={mergeClasses(s.seg, x === fn && s.segOn)} aria-pressed={x === fn} onClick={() => onFn!(x)}>{totalName(x)}</Button>)}</div>}
    <span className={s.text} role="status">{text}</span>
    <Button appearance="primary" icon={<Checkmark20Regular />} disabled={!ready} aria-label={t('Übernehmen')} title={t('Übernehmen')} onClick={onApply} />
    <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Abbrechen')} title={t('Abbrechen')} onClick={onClose} />
  </div>
}
export function seriesName(x: Series): string {
  const n = Math.abs(x.step)
  if (x.k === 'copy') return t('Gleicher Wert')
  if (x.k === 'number') return t('Weiterzählen ({step})', { step: (x.step > 0 ? '+' : '−') + String(n).replace('.', t('table|,')) })
  if (x.k === 'workdays') return t('Werktags')
  if (x.k === 'days') return n === 1 ? t('Täglich') : n === 7 ? t('Wöchentlich') : t('Alle {n} Tage', { n })
  return n === 1 ? t('Monatlich') : n === 12 ? t('Jährlich') : t('Alle {n} Monate', { n })
}
/** Reihen mit ihren nächsten Werten */
export function SeriesList({ at, options, pick, next, onPick }: { at: { left: number; top?: number; bottom?: number }; options: Series[]; pick: number; next: (x: Series) => string; onPick: (i: number) => void }) {
  const s = useStyles()
  return <div className={s.list} style={at} data-series="" role="listbox" aria-label={t('Reihe')} onMouseDown={e => e.preventDefault()}>
    {options.map((x, i) => <div key={i} role="option" aria-selected={i === pick} className={mergeClasses(s.item, i === pick && s.on)} onClick={() => onPick(i)}><span style={{ whiteSpace: 'nowrap' }}>{seriesName(x)}</span><span className={s.next}>{next(x)}</span></div>)}
  </div>
}
