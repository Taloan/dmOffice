// Sortieren und Filtern: Auswahl am Kopf einer Spalte und der Dialog zum Sortieren nach mehreren Spalten.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Divider, Dropdown, Field, Option, Popover, PopoverSurface, SearchBox, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { Add20Regular, Dismiss20Regular, FilterDismiss20Regular, TextSortAscending20Regular, TextSortDescending20Regular } from '@fluentui/react-icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { lang, t } from '../i18n'
import { colName, keyOf } from './formula.ts'
import type { Box } from './grid.ts'
import { dataOf, filterKey, type FilterSpot, type SortKey } from './rows.ts'
import { isDay, show, type Sheet, type Values } from './table.ts'
import { useTones } from './tones.ts'

const useStyles = makeStyles({
  surface: { width: 'min(300px, calc(100vw - 24px))', boxSizing: 'border-box', padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' },
  left: { justifyContent: 'flex-start', fontWeight: 400 },
  list: { height: 'min(260px, 40vh)', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  row: { display: 'flex', alignItems: 'center', paddingRight: '10px', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  n: { marginLeft: 'auto', fontSize: '12px', color: tokens.colorNeutralForeground2, fontVariantNumeric: 'tabular-nums' },
  foot: { display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '2px' },
  keys: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px', minHeight: '150px' },
  key: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) 32px', gap: '8px', alignItems: 'end' },
})
/** So viele Werte zeigt die Liste; weitere erreicht die Suche */
const SHOWN = 300

export type Kind = 'num' | 'date' | 'text'
/** Womit die Spalte überwiegend gefüllt ist, für die Beschriftung der Reihenfolge */
export function kindOf(s: Sheet, vals: Values[string], b: Box, col: number): Kind {
  let num = 0, text = 0, date = 0
  for (let r = b.r1; r <= Math.min(b.r2, b.r1 + 200); r++) { const k = keyOf(r, col), v = vals.get(k); if (typeof v === 'number') { num++; if (isDay(s.cells[k]?.s?.nf)) date++ } else if (v != null && v !== '') text++ }
  return text >= num ? 'text' : date * 2 > num ? 'date' : 'num'
}
export const orderName = (k: Kind, desc: boolean) => k === 'num' ? desc ? t('Größte zuerst') : t('Kleinste zuerst') : k === 'date' ? desc ? t('Neueste zuerst') : t('Älteste zuerst') : desc ? t('Z bis A') : t('A bis Z')

/** Menü am Filterknopf einer Überschrift */
export function FilterMenu({ spot, vals, sheet, col, target, onClose, onSort, onHide }: { spot: FilterSpot; vals: Values[string]; sheet: Sheet; col: number; target: HTMLElement | null; onClose: () => void; onSort: (desc: boolean) => void; /** null: Filter der Spalte aufheben */ onHide: (keys: string[] | null) => void }) {
  return <Popover open trapFocus positioning={{ target, position: 'below', align: 'start', overflowBoundaryPadding: 8 }} onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <PopoverSurface style={{ padding: 0, borderRadius: tokens.borderRadiusXLarge }} aria-label={t('Filter')}><FilterList {...{ spot, vals, sheet, col, onSort, onHide }} /></PopoverSurface>
  </Popover>
}
function FilterList({ spot, vals, sheet, col, onSort, onHide }: { spot: FilterSpot; vals: Values[string]; sheet: Sheet; col: number; onSort: (desc: boolean) => void; onHide: (keys: string[] | null) => void }) {
  const s = useStyles(), old = spot.hide[col] ?? [], tone = useTones()
  const kind = kindOf(sheet, vals, { r1: spot.r1, r2: spot.r2, c1: col, c2: col }, col)
  // Werte der Zeilen, die die übrigen Spalten zeigen; gleich angezeigte Werte stehen einmal da
  const options = useMemo(() => {
    const others = Object.entries(spot.hide).filter(([c]) => Number(c) !== col).map(([c, h]) => [Number(c), new Set(h)] as const)
    const map = new Map<string, { text: string; keys: Set<string>; n: number; v: unknown }>()
    for (let r = spot.r1; r <= spot.r2; r++) {
      if (others.some(([c, h]) => h.has(filterKey(vals.get(keyOf(r, c)))))) continue
      const k = keyOf(r, col), v = vals.get(k), text = v == null || v === '' ? '' : show(v, sheet.cells[k]?.s?.nf, lang), x = map.get(text) ?? { text, keys: new Set<string>(), n: 0, v }
      x.keys.add(filterKey(v)); x.n++; map.set(text, x)
    }
    const c = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' })
    return [...map.values()].sort((a, b) => a.text === '' ? 1 : b.text === '' ? -1 : typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : c.compare(a.text, b.text))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [off, setOff] = useState(() => { const o = new Set(old); return new Set(options.filter(x => [...x.keys].every(k => o.has(k))).map(x => x.text)) }), [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  // Am Rechner gleich suchen können; am Handy öffnete das die Bildschirmtastatur
  useEffect(() => { if (!matchMedia('(pointer: coarse)').matches) { const id = window.setTimeout(() => search.current?.focus(), 30); return () => window.clearTimeout(id) } }, [])
  const w = query.trim().toLowerCase(), hits = w ? options.filter(x => x.text.toLowerCase().includes(w)) : options, on = hits.filter(x => !off.has(x.text)).length
  const flip = (list: typeof options, show_: boolean) => setOff(o => { const n = new Set(o); for (const x of list) if (show_) n.delete(x.text); else n.add(x.text); return n })
  const apply = () => {
    // Mit Suchbegriff bleiben nur die Treffer mit Haken sichtbar
    const shown = new Set(hits.filter(x => !off.has(x.text)).map(x => x.text)), here = new Set(options.flatMap(x => [...x.keys]))
    const hide = [...old.filter(k => !here.has(k)), ...options.filter(x => !shown.has(x.text)).flatMap(x => [...x.keys])]
    onHide(hide.length ? hide : null)
  }
  return <div className={s.surface} onKeyDown={e => { if (e.key === 'Enter' && on && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); e.stopPropagation(); apply() } else if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation() }}>
    <Button appearance="subtle" className={s.left} icon={<TextSortAscending20Regular style={{ color: tone.number }} />} onClick={() => onSort(false)}>{orderName(kind, false)}</Button>
    <Button appearance="subtle" className={s.left} icon={<TextSortDescending20Regular style={{ color: tone.number }} />} onClick={() => onSort(true)}>{orderName(kind, true)}</Button>
    <Button appearance="subtle" className={s.left} icon={<FilterDismiss20Regular />} disabled={!old.length} onClick={() => onHide(null)}>{t('Alle Zeilen dieser Spalte zeigen')}</Button>
    <Divider />
    <SearchBox ref={search} style={{ maxWidth: 'none' }} placeholder={t('Werte suchen')} aria-label={t('Werte suchen')} value={query} onChange={(_, d) => setQuery(d.value)} />
    <div className={s.list}>
      <div className={s.row}><Checkbox label={w ? t('Alle Treffer') : t('Alle Werte')} checked={on === hits.length && !!on ? true : on ? 'mixed' : false} onChange={(_, d) => flip(hits, d.checked !== false)} /><span className={s.n}>{hits.length}</span></div>
      {hits.slice(0, SHOWN).map(x => <div key={x.text} className={s.row}><Checkbox label={x.text || t('Leere Zellen')} checked={!off.has(x.text)} onChange={(_, d) => flip([x], !!d.checked)} /><span className={s.n}>{x.n}</span></div>)}
      {hits.length > SHOWN && <Text size={200} style={{ display: 'block', padding: '6px 10px' }}>{t('{n} weitere Werte über die Suche', { n: hits.length - SHOWN })}</Text>}
      {!hits.length && <Text size={200} style={{ display: 'block', padding: '6px 10px' }}>{t('Kein Wert gefunden')}</Text>}
    </div>
    <div className={s.foot}><Button appearance="primary" disabled={!on} onClick={apply}>{t('Anwenden')}</Button></div>
  </div>
}

export interface SortPlan { box: Box; header: boolean; keys: SortKey[]; /** Tabelle: Bereich und Überschriften stehen fest */ tab?: string }
/** Sortieren nach mehreren Spalten */
export function SortDialog({ plan, sheet, vals, onClose, onSort }: { plan: SortPlan; sheet: Sheet; vals: Values[string]; onClose: () => void; onSort: (p: SortPlan) => void }) {
  const s = useStyles(), [p, setP] = useState(plan), data = dataOf(sheet, p.box, p.header), cols = Array.from({ length: p.box.c2 - p.box.c1 + 1 }, (_, i) => p.box.c1 + i)
  const name = (c: number) => { const v = p.header ? vals.get(keyOf(p.box.r1, c)) : null; return v != null && v !== '' ? show(v, undefined, lang) : t('Spalte {name}', { name: colName(c) }) }
  const set = (i: number, x: Partial<SortKey>) => setP(o => ({ ...o, keys: o.keys.map((k, n) => n === i ? { ...k, ...x } : k) })), free = cols.filter(c => !p.keys.some(k => k.col === c))
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(520)}>
      <DialogBody>
        <DialogTitle>{t('Sortieren')}</DialogTitle>
        <DialogContent>
          <Text>{t('Zeilen {from} bis {to}', { from: data.r1 + 1, to: data.r2 + 1 })}</Text>
          <div><Checkbox style={{ marginLeft: -8 }} label={t('Erste Zeile enthält Überschriften')} checked={p.header} disabled={!!p.tab || p.box.r1 === p.box.r2} onChange={(_, d) => setP(o => ({ ...o, header: !!d.checked }))} /></div>
          <div className={s.keys}>
            {p.keys.map((k, i) => { const kind = kindOf(sheet, vals, data, k.col); return <div key={i} className={s.key}>
              <Field label={i ? t('Danach nach') : t('Sortieren nach')}><Dropdown style={{ minWidth: 0 }} value={name(k.col)} selectedOptions={[String(k.col)]} onOptionSelect={(_, d) => set(i, { col: Number(d.optionValue) })}>
                {cols.filter(c => c === k.col || free.includes(c)).map(c => <Option key={c} value={String(c)}>{name(c)}</Option>)}</Dropdown></Field>
              <Field label={t('Reihenfolge')}><Dropdown style={{ minWidth: 0 }} value={orderName(kind, k.desc)} selectedOptions={[String(k.desc)]} onOptionSelect={(_, d) => set(i, { desc: d.optionValue === 'true' })}>
                {[false, true].map(x => <Option key={String(x)} value={String(x)}>{orderName(kind, x)}</Option>)}</Dropdown></Field>
              <Button appearance="subtle" icon={<Dismiss20Regular />} disabled={p.keys.length < 2} aria-label={t('Spalte entfernen')} title={t('Spalte entfernen')} onClick={() => setP(o => ({ ...o, keys: o.keys.filter((_, n) => n !== i) }))} />
            </div> })}
            {p.keys.length < 4 && free.length > 0 && <div><Button appearance="subtle" icon={<Add20Regular />} onClick={() => setP(o => ({ ...o, keys: [...o.keys, { col: free[0], desc: false }] }))}>{t('Weitere Spalte')}</Button></div>}
          </div>
        </DialogContent>
        <DialogActions><Button onClick={onClose}>{t('Abbrechen')}</Button><Button appearance="primary" onClick={() => onSort(p)}>{t('Sortieren')}</Button></DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}
