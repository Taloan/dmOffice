// Menü „Bedingte Formatierung“ im Menüband: Bedingungen öffnen das Bedienfeld vorbelegt, Vorschaubilder legen die Regel sofort an.
// Regeln und Bedienfeld in CondsUi.tsx, Vorlagen in condPresets.ts.
import { Menu, MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, MenuList, MenuPopover, MenuTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ArrowLeft20Regular, ChevronRight20Regular, DataBarVerticalAscending24Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { useIsMobile } from '../shell/mobile'
import { RibbonButton } from '../shell/Ribbon'
import { meets } from './areas.ts'
import type { Compare } from './checks.ts'
import { opName } from './ChecksUi'
import { barName, groupTitle, scaleName, setName } from './condNames.ts'
import { BARS, barRule, ICON_GROUPS, iconRule, SCALES, scaleRule, type Visual } from './condPresets.ts'
import { type DraftStart, Icons, kindName, periodName } from './CondsUi'
import { PERIODS } from './conds.ts'
import type { GridControl } from './TableGrid'
import { useTones } from './tones.ts'

const OPS: Compare[] = ['>', '<', '>=', '<=', '=', '<>', 'between', 'outside']
const big = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const useStyles = makeStyles({
  tiles: { display: 'grid', gap: '4px', padding: '4px' },
  tile: { minWidth: 0, minHeight: 0, maxWidth: 'none', padding: '3px', borderRadius: tokens.borderRadiusMedium, justifyContent: 'center', ':focus': { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '-1px' }, '& > span': { padding: 0 } },
  tileTouch: { minHeight: '44px', alignItems: 'center' },
  /** Vorschaubilder liegen auch im dunklen Menü auf hellem Grund wie die Zellen */
  cells: { boxSizing: 'border-box', width: '32px', height: '26px', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '2px', border: '1px solid #a19f9d', backgroundColor: '#fff' },
  line: { flex: 1, minHeight: 0, boxSizing: 'border-box', ':not(:last-child)': { borderBottom: '1px solid #c8c6c4' } },
  icons: { display: 'inline-flex', padding: '3px 5px', borderRadius: '3px', backgroundColor: '#fff' },
  left: { justifyContent: 'flex-start' },
})

/** Tasten in einem Feld von Vorschaubildern (MenuList kennt nur auf und ab): Pfeile, Pos1, Ende, Anfangsbuchstabe; links vom ersten Bild schließt sich das Untermenü */
function roam(e: React.KeyboardEvent<HTMLElement>) {
  const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key], now = (e.target as HTMLElement).closest<HTMLElement>('[role=menuitem]')
  if (!now) return
  if (!way) {
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')], i = list.indexOf(now), letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey
    const next = e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : letter ? [...list.slice(i + 1), ...list.slice(0, i)].find(x => x.getAttribute('aria-label')?.toLowerCase().startsWith(e.key.toLowerCase())) : undefined
    if (next) { e.preventDefault(); e.stopPropagation(); next.focus() }
    return
  }
  const mid = (x: HTMLElement) => { const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }, me = mid(now), [dx, dy] = way
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')].filter(x => x !== now).map(el => ({ el, ...mid(el) }))
  let to: HTMLElement | undefined
  if (dx) to = all.filter(p => Math.abs(p.y - me.y) < 8 && (p.x - me.x) * dx > 0).sort((a, b) => (a.x - b.x) * dx)[0]?.el
  else {
    const ahead = all.filter(p => (p.y - me.y) * dy > 8), from = ahead.length ? ahead : all, y = from.sort((a, b) => (a.y - b.y) * dy)[0]?.y
    to = from.filter(p => Math.abs(p.y - y) < 8).sort((a, b) => Math.abs(a.x - me.x) - Math.abs(b.x - me.x))[0]?.el
  }
  if (!to && dx < 0) return
  e.preventDefault(); e.stopPropagation(); to?.focus()
}

export function CondsMenu({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), tone = useTones(), c = g.conds, list = Object.values(g.sheet.conds ?? {}), b = g.box
  const [open, setOpen] = useState(false), [page, setPage] = useState<string | null>(null), wait = useRef<number | undefined>(undefined), body = useRef<HTMLDivElement>(null)
  // Vorschau erst nach kurzem Halt, damit schnelles Überfahren nichts rechnet
  const peek = (r: Visual | null) => { window.clearTimeout(wait.current); wait.current = window.setTimeout(() => c.peek(r), r ? 70 : 0) }
  useEffect(() => () => window.clearTimeout(wait.current), [])
  useEffect(() => { if (open && mobile) body.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus() }, [page]) // eslint-disable-line react-hooks/exhaustive-deps
  const start = (label: string, x: DraftStart) => <MenuItem key={label} onClick={() => c.add(x)}>{label}</MenuItem>
  const tile = (label: string, r: Visual, look: React.ReactNode, o: { cls?: string; style?: React.CSSProperties } = {}) => <MenuItem key={label} className={mergeClasses(s.tile, mobile && s.tileTouch, o.cls)} style={o.style} aria-label={label} title={label} data-preset={r.set ?? r.c ?? r.pts!.map(p => p.c).join()}
    onFocus={mobile ? undefined : () => peek(r)} onBlur={() => peek(null)} onClick={g.act(() => { window.clearTimeout(wait.current); c.place(r) })}>{look}</MenuItem>
  const bar = (color: string, solid: boolean) => tile(barName(color, solid), barRule(color, solid), <span className={s.cells}>{[45, 80, 60, 30].map((w, i) => <span key={i} className={s.line} style={{ background: `linear-gradient(to right, ${color}, ${solid ? color : `color-mix(in srgb, ${color} 15%, white)`} ${w}%, #fff ${w}%)` }} />)}</span>)
  const scale = (x: string[]) => { const [lo, hi] = [x[0], x[x.length - 1]], mid = x[2] ? x[1] : `color-mix(in srgb, ${lo}, ${hi})`; return tile(scaleName(x), scaleRule(x), <span className={s.cells}>{[hi, `color-mix(in srgb, ${hi}, ${mid})`, mid, `color-mix(in srgb, ${mid}, ${lo})`, lo].map((y, i) => <span key={i} className={s.line} style={{ background: y }} />)}</span>) }
  const tiles = (cols: string, x: React.ReactNode) => <div className={s.tiles} style={{ gridTemplateColumns: cols }}>{x}</div>
  const subs: ([key: string, label: string, body: React.ReactNode, tiles?: boolean] | null)[] = [
    ['cell', t('Wert ist'), OPS.map(op => start(big(opName(op)) + ' …', { kind: 'cell', op }))],
    ['top', t('Oben/Unten'), <>{start(t('Größte {n} Werte', { n: 10 }), { kind: 'top' })}{start(t('Größte {n} %', { n: 10 }), { kind: 'top', pct: true })}{start(t('Kleinste {n} Werte', { n: 10 }), { kind: 'low' })}{start(t('Kleinste {n} %', { n: 10 }), { kind: 'low', pct: true })}</>],
    ['avg', t('table|Durchschnitt'), (['above', 'below'] as const).map(kind => start(kindName(kind), { kind }))],
    ['text', t('table|Text'), (['text', 'textNot', 'textStart', 'textEnd'] as const).map(kind => start(kindName(kind) + ' …', { kind }))],
    ['date', t('table|Datum'), PERIODS.map(when => start(big(periodName(when)), { kind: 'date', when }))],
    ['blank', t('Leer/Fehler'), (['blank', 'filled', 'error', 'noError'] as const).map(kind => start(kindName(kind), { kind }))],
    ['dup', t('Doppelt/Eindeutig'), (['dup', 'uniq'] as const).map(kind => start(kindName(kind), { kind }))],
    null,
    ['bars', t('Datenbalken'), tiles('repeat(6, auto)', [false, true].map(solid => BARS.map(x => bar(x, solid)))), true],
    ['scales', t('Farbskalen'), tiles('repeat(4, auto)', SCALES.map(scale)), true],
    ['icons', t('Symbolsätze'), ICON_GROUPS.map(([k, rows]) => <MenuGroup key={k}><MenuGroupHeader>{groupTitle(k)}</MenuGroupHeader>{tiles('auto auto', rows.map(r => r.map((set, i) => tile(setName(set), iconRule(set), <span className={s.icons}><Icons set={set} /></span>, { cls: s.left, style: { gridColumn: i + 1 } }))))}</MenuGroup>), true],
    null,
  ]
  const drop: typeof subs[number] = ['drop', t('Regeln löschen'), <>
    <MenuItem disabled={!list.some(x => x.on.some(a => meets(a, [b.r1, b.c1, b.r2, b.c2])))} onClick={g.act(() => c.clear())}>{t('Für die Markierung')}</MenuItem>
    <MenuItem disabled={!list.length} onClick={g.act(() => c.clear(true))}>{t('Für das ganze Blatt')}</MenuItem></>]
  const area = (x: NonNullable<typeof subs[number]>) => x[3] ? <div role="menu" aria-label={x[1]} onKeyDown={roam} data-condmenu={x[0]}>{x[2]}</div> : <MenuList aria-label={x[1]} data-condmenu={x[0]}>{x[2]}</MenuList>
  // Auf schmalen Bildschirmen tauscht das Menü seinen Inhalt, statt Untermenüs daneben zu öffnen
  const sub = (x: typeof subs[number], i: number) => !x ? <MenuDivider key={i} /> : mobile ? <MenuItem key={x[0]} persistOnClick aria-haspopup="menu" secondaryContent={{ children: <ChevronRight20Regular /> }} onClick={() => setPage(x[0])}>{x[1]}</MenuItem>
    : <Menu key={x[0]} positioning={{ autoSize: true }}><MenuTrigger disableButtonEnhancement><MenuItem>{x[1]}</MenuItem></MenuTrigger><MenuPopover>{area(x)}</MenuPopover></Menu>
  const now = page && [...subs, drop].find(x => x?.[0] === page)
  return <Menu open={open} onOpenChange={(_, d) => { setOpen(d.open); setPage(null); if (!d.open) peek(null) }} positioning={{ autoSize: true }}>
    <MenuTrigger disableButtonEnhancement><RibbonButton icon={<DataBarVerticalAscending24Regular style={{ color: tone.number }} />} label={t('Bedingte Formatierung')} pressed={!!c.ui} onMouseDown={(e: React.MouseEvent) => e.preventDefault()} /></MenuTrigger>
    <MenuPopover key={page ?? ''} ref={body}>{now ? <><MenuList style={{ height: 'auto', flexShrink: 0 }}><MenuItem persistOnClick icon={<ArrowLeft20Regular />} aria-label={`${t('Zurück')}: ${now[1]}`} onClick={() => setPage(null)}>{now[1]}</MenuItem></MenuList><MenuDivider />{area(now)}</>
      : <MenuList>
        {subs.map(sub)}
        <MenuItem onClick={() => c.add({ kind: 'formula' })}>{t('table|Formel')} …</MenuItem>
        <MenuDivider />
        <MenuItem onClick={() => c.add({})}>{t('Neue Regel')} …</MenuItem>
        {sub(drop, -1)}
        <MenuItem disabled={!list.length} onClick={() => c.open()}>{t('Regeln verwalten')}</MenuItem>
      </MenuList>}</MenuPopover>
  </Menu>
}
