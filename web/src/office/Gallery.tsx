// [feature:tableformat]
// Auswahl mit Vorschaukacheln: im Menüband als Leiste mit zwei Reihen und Pfeil zum Aufklappen, bei wenig Platz als Knopf, auf dem Handy bildschirmfüllend.
import { Button, Dialog, DialogSurface, DialogTrigger, Popover, PopoverSurface, PopoverTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronDown16Regular, Dismiss24Regular } from '@fluentui/react-icons'
import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { useIsMobile } from '../shell/mobile'
import { RibbonButton } from '../shell/Ribbon'

const useStyles = makeStyles({
  room: { display: 'flex', alignItems: 'center', flexShrink: 0 },
  strip: { display: 'flex', boxSizing: 'border-box', height: '70px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, overflow: 'hidden' },
  rows: { display: 'grid', gridTemplateRows: '30px 30px', gap: '3px', padding: '2px 3px', alignContent: 'center' },
  more: { minWidth: '20px', width: '20px', height: '100%', padding: 0, border: 'none', borderLeft: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: 0 },
  panel: { boxSizing: 'border-box', maxHeight: 'min(560px, calc(100vh - 200px))', overflowY: 'auto', padding: '4px 14px 12px' },
  full: { position: 'fixed', inset: 0, margin: 0, width: '100vw', maxWidth: 'none', height: '100dvh', maxHeight: 'none', borderRadius: 0, border: 'none', padding: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column' },
  bar: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 6px 6px 16px', paddingTop: 'calc(6px + env(safe-area-inset-top, 0px))', fontWeight: 600, fontSize: '16px', flexShrink: 0, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  body: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 16px calc(20px + env(safe-area-inset-bottom, 0px))' },
  head: { fontSize: '12px', fontWeight: 600, color: tokens.colorNeutralForeground2, margin: '10px 0 6px' },
  /** Kacheln zeigen das helle Blatt, auch im dunklen Design */
  tile: { position: 'relative', boxSizing: 'border-box', padding: 0, margin: 0, border: 'none', borderRadius: '2px', backgroundColor: '#fff', color: '#000', cursor: 'pointer', overflow: 'hidden', boxShadow: `0 0 0 1px ${tokens.colorNeutralStroke1}`, fontFamily: 'inherit', ':hover': { boxShadow: `0 0 0 2px ${tokens.colorNeutralStroke1}` }, ':focus-visible': { outline: 'none', boxShadow: `0 0 0 2px ${tokens.colorNeutralForeground1}` } },
  // Blau heißt nur „gewählt“, auch unter dem Zeiger
  on: { boxShadow: `0 0 0 2px ${tokens.colorBrandForeground1}`, ':hover': { boxShadow: `0 0 0 2px ${tokens.colorBrandForeground1}` } },
})
export const Heading = ({ children }: { children: React.ReactNode }) => { const s = useStyles(); return <div className={s.head}>{children}</div> }
/** Zeigen auf eine Auswahl, mit der Maus oder mit den Pfeiltasten: true beim Betreten, false beim Verlassen. Der Finger zeigt nicht, er wählt */
export const pointing = (show: (on: boolean) => void) => ({
  onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') show(true) }, onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') show(false) },
  onFocus: (e: React.FocusEvent<HTMLElement>) => { if (e.currentTarget.matches(':focus-visible')) show(true) }, onBlur: () => show(false),
})
/** onShow: Vorschau beim Zeigen auf die Kachel */
export function Tile({ label, on, style, className, onClick, onShow, children }: { label: string; on?: boolean; style?: React.CSSProperties; className?: string; onClick: () => void; onShow?: (on: boolean) => void; children?: React.ReactNode }) {
  const s = useStyles()
  return <button type="button" data-tile="" className={mergeClasses(s.tile, className, on && s.on)} style={style} title={label} aria-label={label} aria-pressed={!!on} onMouseDown={e => e.preventDefault()} onClick={onClick} {...onShow && pointing(onShow)}>{children}</button>
}
/** Pfeiltasten gehen zur nächsten Kachel in dieser Richtung */
function arrows(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation()
  const d = e.key === 'ArrowDown' ? [0, 1] : e.key === 'ArrowUp' ? [0, -1] : e.key === 'ArrowRight' ? [1, 0] : e.key === 'ArrowLeft' ? [-1, 0] : null
  if (!d) return
  e.preventDefault()
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-tile]')], i = all.indexOf(document.activeElement as HTMLElement)
  if (i < 0) { all[0]?.focus(); return }
  if (d[0]) { all[i + d[0]]?.focus(); return }
  const here = all[i].getBoundingClientRect(), way = (r: DOMRect) => (r.top - here.top) * d[1]
  let best: HTMLElement | null = null, score = Infinity
  for (const x of all) { const r = x.getBoundingClientRect(), v = way(r); if (v > 4) { const n = v * 1000 + Math.abs(r.left - here.left); if (n < score) { score = n; best = x } } }
  best?.focus()
}
/** Aufklappende Auswahl; children bekommt close: schließt und führt danach aus */
export function Flyout({ title, trigger, width, onClosed, children }: { title: string; trigger: React.ReactElement; width: number; onClosed: () => void; children: (close: (then: () => void) => void) => React.ReactNode }) {
  const s = useStyles(), mobile = useIsMobile(), [open, setOpen] = useState(false)
  const close = (then: () => void) => { setOpen(false); setTimeout(then) }, set = (x: boolean) => { setOpen(x); if (!x) setTimeout(onClosed) }
  const start = (el: HTMLElement | null) => { if (el && !el.dataset.seen) { el.dataset.seen = '1'; requestAnimationFrame(() => { const x = el.querySelector<HTMLElement>('[aria-pressed=true]') ?? el.querySelector<HTMLElement>('[data-tile]'); x?.scrollIntoView({ block: 'nearest' }); x?.focus({ preventScroll: true }) }) } }
  if (mobile) return <Dialog open={open} onOpenChange={(_, d) => set(d.open)}>
    <DialogTrigger disableButtonEnhancement>{trigger}</DialogTrigger>
    <DialogSurface className={s.full} aria-label={title}><div className={s.bar}><span style={{ flex: 1 }}>{title}</span><Button appearance="subtle" size="large" icon={<Dismiss24Regular />} aria-label={t('Schließen')} onClick={() => set(false)} /></div>
      <div ref={start} className={s.body} onKeyDown={arrows}>{children(close)}</div></DialogSurface>
  </Dialog>
  return <Popover open={open} trapFocus positioning={{ position: 'below', align: 'start', overflowBoundaryPadding: 8 }} onOpenChange={(_, d) => set(d.open)}>
    <PopoverTrigger disableButtonEnhancement>{trigger}</PopoverTrigger>
    <PopoverSurface style={{ padding: 0, borderRadius: tokens.borderRadiusXLarge }} aria-label={title}><div ref={start} className={s.panel} style={{ width }} onKeyDown={arrows}>{children(close)}</div></PopoverSurface>
  </Popover>
}
/** Platz, den das Menüband neben allem anderen für dieses Element hat */
function useRoom() {
  const ref = useRef<HTMLDivElement>(null), [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current, bar = el?.parentElement
    if (!el || !bar) return
    const check = () => {
      const p = getComputedStyle(bar), a = bar.firstElementChild!.getBoundingClientRect(), z = bar.lastElementChild!.getBoundingClientRect()
      setRoom(Math.floor(bar.clientWidth - parseFloat(p.paddingLeft) - parseFloat(p.paddingRight) - (z.right - a.left - el.getBoundingClientRect().width)))
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(bar); for (const x of bar.children) if (x !== el) ro.observe(x)
    return () => ro.disconnect()
  }, [])
  return [ref, room] as const
}
/** tile: Breite einer Kachel; cols: erlaubte Spaltenzahlen, die größte passende gilt; least: so viele stehen am Rechner immer da, auch wenn das Menüband dann rollt; tiles(n): 2 × n Kacheln */
// [feature:officeribbon]
/** single: eine Reihe mit hohen Kacheln, tiles(n) sind dann n */
export function Strip({ title, short, icon, tile, cols, least = 0, single, tiles, width, onClosed, children }: { title: string; /** Beschriftung als Knopf, wenn der Name dafür zu lang ist; der ganze Name steht im Hinweis und wird vorgelesen */ short?: string; icon: JSX.Element; tile: number; cols: number[]; least?: number; single?: boolean; tiles: (n: number) => React.ReactNode; width: number; onClosed: () => void; children: (close: (then: () => void) => void) => React.ReactNode }) {
// [feature:officeribbon:else]
// export function Strip({ title, icon, tile, cols, least = 0, tiles, width, onClosed, children }: { title: string; icon: JSX.Element; tile: number; cols: number[]; least?: number; tiles: (n: number) => React.ReactNode; width: number; onClosed: () => void; children: (close: (then: () => void) => void) => React.ReactNode }) {
// [/feature:officeribbon]
  const s = useStyles(), mobile = useIsMobile(), [ref, room] = useRoom(), n = mobile || room === null ? 0 : Math.max(least, ...cols.filter(c => c * (tile + 3) + 26 <= room)), keep = (e: React.MouseEvent) => e.preventDefault()
  const all = (trigger: React.ReactElement) => <Flyout title={title} trigger={trigger} width={width} onClosed={onClosed}>{children}</Flyout>
  return <div ref={ref} className={s.room}>{n ? <div className={s.strip} role="group" aria-label={title}>
    {/* [feature:officeribbon] */}
    <div className={s.rows} style={{ ...(single ? { gridTemplateRows: '62px' } : {}), gridTemplateColumns: `repeat(${n}, ${tile}px)` }}>{tiles(n)}</div>
    {/* [feature:officeribbon:else] */}
    {/* <div className={s.rows} style={{ gridTemplateColumns: `repeat(${n}, ${tile}px)` }}>{tiles(n)}</div> */}
    {/* [/feature:officeribbon] */}
    {all(<Button appearance="subtle" className={s.more} icon={<ChevronDown16Regular />} title={title} aria-label={title} onMouseDown={keep} />)}
  {/* [feature:officeribbon] */}
  </div> : all(<RibbonButton icon={icon} label={short ?? title} {...short ? { title, 'aria-label': title } : {}} onMouseDown={keep} />)}</div>
  // [feature:officeribbon:else]
  // </div> : all(<RibbonButton icon={icon} label={title} onMouseDown={keep} />)}</div>
  // [/feature:officeribbon]
}
// [/feature:tableformat]
