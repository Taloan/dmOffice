// Suchen und Ersetzen: die Leiste, die oben rechts über Text und Raster schwebt. Der Text nimmt FindPanel, die Tabelle hat eigene Optionen (SearchPanel.tsx).
import { Button, Input, ToggleButton, makeStyles, tokens } from '@fluentui/react-components'
import { ChevronDown20Regular, ChevronUp20Regular, Dismiss20Regular, Search20Regular, TextCaseTitle20Regular, TextWholeWord20Regular, type FluentIcon } from '@fluentui/react-icons'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { t } from '../i18n'
import type { Query } from './findText.ts'

const useStyles = makeStyles({
  root: { position: 'absolute', top: '10px', right: '22px', zIndex: 20, width: 'min(380px, calc(100% - 32px))', boxSizing: 'border-box', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow28, outlineStyle: 'none', '@media (max-width: 760px)': { right: '16px' } },
  row: { display: 'flex', alignItems: 'center', gap: '4px' },
  field: { flex: 1, minWidth: 0 },
  n: { flex: 1, fontSize: '12px', color: tokens.colorNeutralForeground2, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
})
export interface Find extends Query { open: boolean; by: string; /** zählt hoch, wenn das Feld die Tastatur bekommen soll */ focus: number }
export const noFind: Find = { open: false, text: '', by: '', focus: 0 }

interface Bar {
  n: number; /** gezeigter Treffer, -1: keiner */ at: number
  /** false: nur ansehen, ohne die Zeile zum Ersetzen */ write?: boolean
  /** So viele Treffer lassen sich ersetzen, wenn es nicht alle sind */ free?: number
  onStep: (by: 1 | -1) => void; /** true: Es ist etwas ersetzt */ onReplace: (all: boolean) => boolean; onClose: () => void
  /** Rückgängig und Wiederholen nach dem Ersetzen; fehlt, wo der Editor die Taste aus der Leiste selbst annimmt */ onHistory?: (x: 'undo' | 'redo') => void
}
export function FindBar<K extends string>({ find, n, at, write = true, free = n, top, options, onChange, onStep, onReplace, onClose, onHistory }: Bar & {
  find: { text: string; by: string; focus: number } & { [k in K]?: boolean }; /** Abstand von oben in Pixeln */ top?: number; options: [K, string, FluentIcon][]
  onChange: (x: { text?: string; by?: string } & { [k in K]?: boolean }) => void
}) {
  const s = useStyles(), root = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null)
  /** Seit dem letzten Ersetzen ist hier nichts getippt und die Leiste nicht verlassen: Strg+Z gilt dann dem Ersetzten, sonst dem Feld */
  const fresh = useRef(false), swap = (all: boolean) => { if (onReplace(all)) fresh.current = true }, typed = (x: { text?: string; by?: string }) => { fresh.current = false; onChange(x as Parameters<typeof onChange>[0]) }
  const keys = (e: React.KeyboardEvent) => {
    const l = e.key.toLowerCase()
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    else if (!(e.ctrlKey || e.metaKey)) e.stopPropagation()
    else if (!e.altKey && (l === 'z' || l === 'y')) {
      if (!fresh.current) e.stopPropagation()
      else if (onHistory) { e.preventDefault(); e.stopPropagation(); onHistory(l === 'y' || e.shiftKey ? 'redo' : 'undo') }
    }
  }
  useEffect(() => { field.current?.focus(); field.current?.select() }, [find.focus])
  // Nach dem letzten Ersetzen ist der gedrückte Knopf gesperrt und nähme die Tasten (Esc, Strg+Z) nicht mehr an
  useLayoutEffect(() => { const el = document.activeElement; if (el instanceof HTMLButtonElement && el.disabled && root.current?.contains(el)) field.current?.focus() }, [n, free])
  return <div ref={root} className={s.root} tabIndex={-1} style={{ top }} role="search" aria-label={t('Suchen und ersetzen')} onMouseDown={e => e.stopPropagation()} onKeyDown={keys}
    // Ein Klick auf einen gesperrten Knopf oder daneben träfe die Leiste selbst: Die Tasten bleiben, wo sie waren
    onFocus={e => { if (e.target === e.currentTarget) (e.relatedTarget && e.currentTarget.contains(e.relatedTarget) ? e.relatedTarget as HTMLElement : field.current)?.focus() }}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) fresh.current = false }}>
    <div className={s.row}>
      <Input ref={field} className={s.field} contentBefore={<Search20Regular />} placeholder={t('Suchen')} aria-label={t('Suchen')} value={find.text} onChange={(_, d) => typed({ text: d.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onStep(e.shiftKey ? -1 : 1) } }} />
      <Button appearance="subtle" icon={<ChevronUp20Regular />} disabled={!n} aria-label={t('Vorheriger Treffer')} title={t('Vorheriger Treffer')} onClick={() => onStep(-1)} />
      <Button appearance="subtle" icon={<ChevronDown20Regular />} disabled={!n} aria-label={t('Nächster Treffer')} title={t('Nächster Treffer')} onClick={() => onStep(1)} />
      <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose} />
    </div>
    {write && <div className={s.row}>
      <Input className={s.field} placeholder={t('Ersetzen durch')} aria-label={t('Ersetzen durch')} value={find.by} onChange={(_, d) => typed({ by: d.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (free) swap(false) } }} />
      <Button disabled={!free} onClick={() => swap(false)}>{t('Ersetzen')}</Button>
      <Button disabled={!free} onClick={() => swap(true)}>{t('table|Alle')}</Button>
    </div>}
    <div className={s.row}>
      {options.map(([k, label, I]) => <ToggleButton key={k} size="small" appearance="subtle" icon={<I />} checked={!!find[k]} aria-label={label} title={label} onClick={() => onChange({ [k]: !find[k] } as Parameters<typeof onChange>[0])} />)}
      <span className={s.n} role="status">{!find.text ? '' : !n ? t('Kein Treffer') : at < 0 ? t('{n} Treffer', { n }) : t('{i} von {n}', { i: at + 1, n })}</span>
    </div>
  </div>
}
export const FindPanel = (p: Bar & { find: Find; onChange: (x: Partial<Find>) => void }) =>
  <FindBar<'exact' | 'word'> {...p} options={[['exact', t('Groß- und Kleinschreibung beachten'), TextCaseTitle20Regular], ['word', t('Nur ganze Wörter'), TextWholeWord20Regular]]} />
