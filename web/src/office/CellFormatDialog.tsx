// [feature:cellformat]
// Dialog „Zellen formatieren“: zeigt, was die markierten Zellen gemeinsam haben, und meldet nur, was darin geändert wurde (CellChanges).
// Die Regeln der Felder stehen ohne Oberfläche in cellFormat.ts.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Label, makeStyles, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, mergeClasses, Option, Popover, PopoverSurface, PopoverTrigger, Tab, TabList, tokens, useArrowNavigationGroup, useId } from '@fluentui/react-components'
import { BorderInside20Regular, BorderNone20Regular, BorderOutside20Regular, ChevronDown16Regular, ChevronDown12Regular, ChevronUp12Regular } from '@fluentui/react-icons'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { CATEGORIES, type Category, type CellChanges, clickEdge, commonEdges, commonStyle, CUSTOM_CODES, dateCodes, edgeAt, type EdgeMap, type EdgeName, follow, formatOf, FRACTION_CODES, localCode, mergeState, MIXED, type NumberSettings, type Open, pickCategory, presetEdges, readCustom, readHex, readNumber, type Seen, settingsOf, type StylePatch, TIME_CODES } from './cellFormat.ts'
import { categoryName } from './cellFormatText.ts'
import { diagonals, fontShare, INK, lineFill, LINES, lineWidth, vpShift } from './cellLook.ts'
import { FONT_SIZES, fontStep } from './fontStep.ts'
import type { Lang, Value } from './formula.ts'
import type { Box, Edges } from './grid.ts'
import { decoration, formatColor, isClock, isDay, type Line, type NumberFormat, type Sheet, show, struck, type Style } from './table.ts'
import { PALETTE } from './tones.ts'
import { MAX_INDENT, STACKED } from './turn.ts'

export type FormatTab = 'num' | 'align' | 'font' | 'border' | 'fill'

/** Höhe aller Reiter: Beim Wechsel bleibt der Dialog, wie er ist */
const PANE = 356, PAPER = '#ffffff'
const useStyles = makeStyles({
  surface: { maxWidth: '640px', width: 'calc(100vw - 24px)' },
  full: { maxWidth: 'none', width: '100vw', height: '100dvh', maxHeight: 'none', margin: 0, border: 'none', borderRadius: 0, padding: '14px 14px 10px', boxSizing: 'border-box' },
  bodyFull: { height: '100%', maxHeight: 'none', gridTemplateRows: 'auto minmax(0, 1fr) auto' },
  content: { display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', padding: 0, margin: 0 },
  tabs: { flexShrink: 0, overflowX: 'auto', scrollbarWidth: 'none' },
  pane: { height: `min(${PANE}px, calc(100dvh - 200px))`, overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box', padding: '14px 2px 2px' },
  paneFull: { height: 'auto', flex: 1, minHeight: 0 },
  cols: { display: 'grid', gridTemplateColumns: '184px minmax(0, 1fr)', gap: '20px', height: '100%' },
  one: { display: 'flex', flexDirection: 'column', gap: '14px' },
  stack: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0, minHeight: 0 },
  pair: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '12px 16px', alignItems: 'start' },
  checks: { display: 'flex', flexDirection: 'column', marginLeft: '-8px' },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '3px', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, outlineStyle: 'none', ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' } },
  item: { padding: '0 9px', lineHeight: '30px', minHeight: '30px', borderRadius: tokens.borderRadiusSmall, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  touch: { lineHeight: '38px', minHeight: '38px' },
  itemOn: { backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand, ':hover': { backgroundColor: tokens.colorBrandBackground } },
  /** Das Blatt ist immer hell, die Vorschau auch */
  paper: { backgroundColor: PAPER, color: INK, border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'pre', flexShrink: 0 },
  hint: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200 },
  num: { width: '100%', minWidth: 0 },
  steps: { display: 'flex', flexDirection: 'column', marginRight: '-6px' },
  step: { minWidth: '22px', width: '22px', height: '13px', padding: 0 },
  color: { justifyContent: 'space-between', fontWeight: 400, padding: '0 8px 0 10px', width: '100%', minWidth: 0, height: '32px', flexShrink: 0 },
  colorIn: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  dot: { width: '18px', height: '18px', borderRadius: tokens.borderRadiusSmall, boxShadow: 'inset 0 0 0 1px rgba(128,128,128,.45)', flexShrink: 0, boxSizing: 'border-box' },
  palette: { display: 'grid', gap: '5px', width: 'max-content' },
  swatch: { minWidth: 0, padding: 0, border: 'none', borderRadius: tokens.borderRadiusMedium, boxShadow: 'inset 0 0 0 1px rgba(128,128,128,.35)', cursor: 'pointer', outlineStyle: 'none', ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px' }, ':hover': { transform: 'scale(1.12)' } },
  swatchOn: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '2px' },
  pens: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3px', padding: '6px', backgroundColor: PAPER, border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: tokens.borderRadiusMedium },
  pen: { height: '23px', minWidth: 0, padding: '0 8px', border: '1px solid transparent', borderRadius: '3px', backgroundColor: 'transparent', color: INK, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontFamily: 'inherit', outlineStyle: 'none', ':hover': { backgroundColor: '#eef2f7' }, ':focus-visible': { outline: '2px solid #000', outlineOffset: '0' } },
  penOn: { backgroundColor: '#dbe8f8', border: '1px solid #1565C0', ':hover': { backgroundColor: '#dbe8f8' } },
  presets: { display: 'flex', gap: '8px' },
  frame: { display: 'grid', gridTemplateColumns: '34px minmax(0, 1fr)', gridTemplateRows: '148px 34px', gap: '6px' },
  sides: { display: 'flex', flexDirection: 'column', justifyContent: 'space-between' },
  below: { display: 'flex', justifyContent: 'space-between', gridColumn: 2 },
  side: { minWidth: '32px', width: '32px', height: '32px', padding: 0 },
  sideOn: { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 24%, transparent)`, ':hover': { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 34%, transparent)` } },
  sheet: { position: 'relative', cursor: 'pointer', touchAction: 'manipulation' },
  foot: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', width: '100%' },
  note: { flex: 1, minWidth: 0, color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200 },
})
const SMALL = '(max-width: 639px)'
const watchSmall = (f: () => void) => { const m = window.matchMedia(SMALL); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }
const useSmall = () => useSyncExternalStore(watchSmall, () => window.matchMedia(SMALL).matches)
const various = () => t('cell|Verschieden')

// ---------------- Bausteine ----------------

function List({ label, items, value, set, height, touch }: { label: string; items: [string, string][]; value: string | undefined; set: (k: string) => void; height?: number; touch: boolean }) {
  const s = useStyles(), id = useId('list'), ref = useRef<HTMLDivElement>(null), at = items.findIndex(x => x[0] === value)
  useLayoutEffect(() => { const el = ref.current, x = el?.children[at] as HTMLElement | undefined; if (el && x) { const y = x.offsetTop - el.offsetTop; if (y < el.scrollTop) el.scrollTop = y - 4; else if (y + x.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = y + x.offsetHeight - el.clientHeight + 4 } }, [at])
  const key = (e: React.KeyboardEvent) => {
    const n = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null
    if (n === null) return
    e.preventDefault(); set(items[Math.max(0, Math.min(items.length - 1, n))][0])
  }
  return <div ref={ref} className={s.list} style={height ? { height, flex: 'none', boxSizing: 'border-box' } : undefined} role="listbox" tabIndex={0} aria-label={label} aria-activedescendant={at < 0 ? undefined : id + at} onKeyDown={key}>
    {items.map(([k, text], i) => <div key={k} id={id + i} role="option" aria-selected={i === at} className={mergeClasses(s.item, touch && s.touch, i === at && s.itemOn)} title={text} onClick={() => set(k)}>{text}</div>)}
  </div>
}

function Choice<T extends string>({ label, value, items, set }: { label: string; value: Seen<T>; items: [T, string, React.CSSProperties?][]; set: (k: T) => void }) {
  return <Field label={label}><Dropdown style={{ minWidth: 0 }} value={value === MIXED ? '' : items.find(x => x[0] === value)?.[1] ?? ''} placeholder={various()} selectedOptions={typeof value === 'string' ? [value] : []} onOptionSelect={(_, d) => d.optionValue !== undefined && set(d.optionValue as T)}>
    {items.map(([k, text, style]) => <Option key={k} value={k} text={text}><span style={style}>{text}</span></Option>)}
  </Dropdown></Field>
}

/** Meldung zu einem Feld und der ungültige Text darin; null: in Ordnung */
type Bad = (message: string | null, draft?: string) => void
/** Zahlenfeld mit Pfeiltasten; list: Vorschläge statt der kleinen Pfeile. Ungültiges meldet bad() mit dem Text, der Wert bleibt so lange der alte. draft: ungültiger Text von vorhin, nach dem Wechsel des Reiters. */
function Num({ label, value, min, max, whole = true, step = (n, by) => n + by, list, empty, set, clear, draft, bad }: { label: string; value: Seen<number>; min: number; max: number; whole?: boolean; step?: (n: number, by: 1 | -1) => number; list?: number[]; empty?: string
  set: (n: number) => void; /** Feld geleert */ clear?: () => void; draft?: string; bad: Bad }) {
  const s = useStyles(), write = (v: Seen<number>) => typeof v === 'number' ? String(v).replace('.', t('cell|,')) : '', [text, setText] = useState(draft ?? write(value)), n = readNumber(text, min, max, whole), wrong = n === null && !(text.trim() === '' && (clear || value === MIXED))
  const shown = useRef(value)
  useEffect(() => { if (shown.current !== value) { shown.current = value; setText(write(value)); bad(null) } }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const type = (x: string) => {
    const y = readNumber(x, min, max, whole), blank = !x.trim()
    setText(x)
    if (y !== null) { shown.current = y; bad(null); set(y) } else if (blank && clear) { shown.current = undefined; bad(null); clear() } else bad(blank && value === MIXED ? null : t('Möglich sind Werte von {min} bis {max}.', { min, max }), x)
  }
  const move = (by: 1 | -1) => type(write(Math.max(min, Math.min(max, step(n ?? (typeof value === 'number' ? value : Math.max(min, 0)), by)))))
  const arrows = <span className={s.steps}>{([1, -1] as const).map(by => <Button key={by} appearance="subtle" className={s.step} tabIndex={-1} aria-label={by > 0 ? t('cell|Erhöhen') : t('cell|Verringern')} icon={by > 0 ? <ChevronUp12Regular /> : <ChevronDown12Regular />} onClick={() => move(by)} />)}</span>
  const menu = list && <Menu positioning="below-end"><MenuTrigger disableButtonEnhancement><Button appearance="transparent" size="small" style={{ minWidth: 24, padding: 0, marginRight: -6 }} tabIndex={-1} aria-label={`${label}: ${t('cell|Auswahl')}`} icon={<ChevronDown16Regular />} /></MenuTrigger>
    <MenuPopover style={{ maxHeight: 280, overflowY: 'auto', minWidth: 80 }}><MenuList>{list.map(x => <MenuItem key={x} onClick={() => type(write(x))}>{x}</MenuItem>)}</MenuList></MenuPopover></Menu>
  return <Field label={label}><Input className={s.num} value={text} placeholder={value === MIXED ? various() : empty} inputMode={min < 0 ? 'text' : whole ? 'numeric' : 'decimal'} aria-invalid={wrong || undefined} onChange={(_, d) => type(d.value)} onFocus={e => e.currentTarget.select()}
    onKeyDown={e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); move(e.key === 'ArrowUp' ? 1 : -1) } }} contentAfter={menu ?? arrows} /></Field>
}

/** Palette, „keine Farbe“ und eigene Farbe. onDone: Auswahl abgeschlossen (Aufklappfeld schließt) */
function Colors({ value, none, set, onDone, draft, bad }: { value: Seen<string>; none: string; set: (c: string | null) => void; onDone?: () => void; draft?: string; bad?: Bad }) {
  const s = useStyles(), wide = useSmall() ? 32 : 26, nav = useArrowNavigationGroup({ axis: 'grid-linear', memorizeCurrent: true }), now = typeof value === 'string' ? value.toUpperCase() : undefined
  const [text, setText] = useState(draft ?? now ?? ''), wrong = !!text.trim() && !readHex(text), shown = useRef(now)
  useEffect(() => { if (shown.current !== now) { shown.current = now; setText(now ?? ''); bad?.(null) } }, [now]) // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (c: string | null) => { bad?.(null); setText(c ?? ''); shown.current = c ?? undefined; set(c); onDone?.() }
  const type = (x: string) => { const c = readHex(x); setText(x); bad?.(x.trim() && !c ? t('Eine eigene Farbe hat die Form #RRGGBB, zum Beispiel #1565C0.') : null, x); if (c) { shown.current = c; set(c) } }
  return <div className={s.stack}>
    <Button size="small" style={{ alignSelf: 'flex-start' }} appearance={value === undefined ? 'primary' : 'outline'} aria-pressed={value === undefined} onClick={() => pick(null)}>{none}</Button>
    <div className={s.palette} style={{ gridTemplateColumns: `repeat(9, ${wide}px)` }} role="group" aria-label={t('Farbe wählen')} {...nav}>{PALETTE.map(c => <button key={c} type="button" className={mergeClasses(s.swatch, now === c.toUpperCase() && s.swatchOn)} style={{ backgroundColor: c, width: wide, height: wide }} aria-label={c} aria-pressed={now === c.toUpperCase()} title={c} onClick={() => pick(c)} />)}</div>
    <Field label={t('cell|Eigene Farbe')} style={{ maxWidth: 180 }}><Input className={s.num} value={text} maxLength={9} spellCheck={false} autoComplete="off" placeholder={value === MIXED ? various() : '#RRGGBB'} aria-invalid={wrong || undefined} onChange={(_, d) => type(d.value)}
      contentBefore={<span className={s.dot} style={{ background: now ?? 'transparent' }} />} onKeyDown={e => { if (e.key === 'Enter' && onDone && !wrong) { e.preventDefault(); onDone() } }} /></Field>
  </div>
}
function ColorField({ label, value, none, set }: { label: string; value: Seen<string>; none: string; set: (c: string | null) => void }) {
  const s = useStyles(), [open, setOpen] = useState(false)
  return <Field label={label}><Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} trapFocus positioning="below-start">
    <PopoverTrigger disableButtonEnhancement><Button className={s.color} icon={<ChevronDown16Regular />} iconPosition="after" aria-label={`${label}: ${value === MIXED ? various() : value ?? none}`}><span className={s.colorIn}><span className={s.dot} style={{ background: value === MIXED ? 'linear-gradient(135deg, #8a8886 50%, transparent 50%)' : value ?? INK }} />{value === MIXED ? various() : value?.toUpperCase() ?? none}</span></Button></PopoverTrigger>
    <PopoverSurface aria-label={label} style={{ padding: 12 }}><Colors value={value} none={none} set={set} onDone={() => setOpen(false)} /></PopoverSurface>
  </Popover></Field>
}

/** Winkel wählen: Klick oder Ziehen in Schritten von 15° */
function Dial({ value, set }: { value: Seen<number>; set: (n: number) => void }) {
  const ref = useRef<SVGSVGElement>(null), R = 58, H = 140, a = typeof value === 'number' && value !== STACKED ? value : value === undefined ? 0 : null, at = (deg: number, r: number) => [12 + r * Math.cos(deg * Math.PI / 180), H / 2 - r * Math.sin(deg * Math.PI / 180)]
  const turn = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(), deg = Math.atan2(r.top + H / 2 - e.clientY, Math.max(0, e.clientX - r.left - 12)) * 180 / Math.PI; set(Math.round(deg / 15) * 15) }
  return <svg ref={ref} width={90} height={H} aria-hidden style={{ cursor: 'pointer', touchAction: 'none', flexShrink: 0 }} onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); turn(e) }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) turn(e) }}>
    <rect width={90} height={H} rx={4} fill={PAPER} stroke={tokens.colorNeutralStroke1} />
    {Array.from({ length: 13 }, (_, i) => i * 15 - 90).map(d => { const [x, y] = at(d, R), on = a === d; return <circle key={d} cx={x} cy={y} r={on ? 4 : d % 45 ? 1.5 : 2.5} fill={on ? '#C4314B' : '#605e5c'} /> })}
    {a !== null && <g transform={`rotate(${-a} 12 ${H / 2})`}><text x={12} y={H / 2 + 4} fontSize={13} fill={INK}>Text</text><line x1={41} x2={12 + R - 6} y1={H / 2} y2={H / 2} stroke={INK} /></g>}
    {value === STACKED && [...'Text'].map((c, i) => <text key={i} x={34} y={H / 2 - 22 + i * 17} fontSize={13} fill={INK}>{c}</text>)}
  </svg>
}

const EDGE_NAMES: Record<EdgeName, () => string> = {
  top: () => t('cell|Linie oben'), h: () => t('cell|Waagerechte Linien innen'), bottom: () => t('cell|Linie unten'), left: () => t('cell|Linie links'), v: () => t('cell|Senkrechte Linien innen'), right: () => t('cell|Linie rechts'),
  dd: () => t('cell|Diagonale von oben links nach unten rechts'), du: () => t('cell|Diagonale von unten links nach oben rechts'),
}
const EDGE_LINE: Record<EdgeName, [number, number, number, number]> = { top: [3, 3, 17, 3], h: [3, 10, 17, 10], bottom: [3, 17, 17, 17], left: [3, 3, 3, 17], v: [10, 3, 10, 17], right: [17, 3, 17, 17], dd: [3, 3, 17, 17], du: [3, 17, 17, 3] }
const EdgeIcon = ({ k }: { k: EdgeName }) => { const [x1, y1, x2, y2] = EDGE_LINE[k]; return <svg width={20} height={20} aria-hidden><rect x={3} y={3} width={14} height={14} fill="none" stroke="currentColor" strokeOpacity={.45} strokeDasharray="1 2" /><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={2} /></svg> }

/** Klickbare Vorschau: ein Feld je Zelle, mit inneren Kanten zwei nebeneinander und untereinander */
function EdgeView({ edges, near, click }: { edges: EdgeMap; near: number; click: (k: EdgeName) => void }) {
  const s = useStyles(), ref = useRef<HTMLDivElement>(null), [w, setW] = useState(300), M = 16, H = 146, ih = H - 2 * M, iw = w - 2 * M, xs = 'v' in edges ? [0, 1] : [0], ys = 'h' in edges ? [0, 1] : [0], cw = iw / xs.length, ch = ih / ys.length
  useLayoutEffect(() => { const el = ref.current!, f = () => setW(el.clientWidth); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect() }, [])
  const line = (k: EdgeName, across: boolean, x: number, y: number, len: number) => {
    const e = edges[k]
    if (!e) return null
    const d = e === 'mixed' ? 5 : lineWidth(e.n), fill = e === 'mixed' ? '#c8c6c4' : lineFill(e.n, e.c, across)
    return <div key={k} data-edge={k} style={{ position: 'absolute', background: fill, ...(across ? { left: M + x - 1, top: M + y - Math.floor(d / 2), width: len + 2, height: d } : { left: M + x - Math.floor(d / 2), top: M + y - 1, width: d, height: len + 2 }) }} />
  }
  const of = (k: 'dd' | 'du') => { const e = edges[k]; return e && e !== 'mixed' ? e : undefined }, grey = (k: 'dd' | 'du') => edges[k] === 'mixed'
  return <div ref={ref} className={mergeClasses(s.paper, s.sheet)} style={{ height: H + 2, display: 'block' }} data-edges="" onClick={e => { const r = ref.current!.getBoundingClientRect(), k = edgeAt(e.clientX - r.left - 1 - M, e.clientY - r.top - 1 - M, iw, ih, edges, near); if (k && k in edges) click(k) }}>
    {ys.flatMap(y => xs.map(x => <div key={x + '' + y} style={{ position: 'absolute', left: M + x * cw, top: M + y * ch, width: cw, height: ch, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: '#605e5c' }}>
      <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0 }} aria-hidden>
        {grey('dd') && <line x1="0" y1="0" x2="100%" y2="100%" stroke="#c8c6c4" strokeWidth={5} />}{grey('du') && <line x1="0" y1="100%" x2="100%" y2="0" stroke="#c8c6c4" strokeWidth={5} />}
        {diagonals({ dd: of('dd')?.n, du: of('du')?.n, dc: of('dd')?.c ?? of('du')?.c }).map((l, i) => <line key={i} {...l} />)}
      </svg><span style={{ position: 'relative' }}>{t('table|Text')}</span></div>))}
    {/* Ecken, damit auch ohne Linien zu sehen ist, wo die Kanten liegen */}
    <svg width={w} height={H} style={{ position: 'absolute', inset: 0 }} aria-hidden>{[0, ...xs.slice(1).map(() => cw), iw].flatMap(x => [0, ...ys.slice(1).map(() => ch), ih].map(y => {
      const px = M + x, py = M + y, l = x === 0 ? -1 : 1, u = y === 0 ? -1 : 1, mx = x > 0 && x < iw, my = y > 0 && y < ih
      return <path key={x + '/' + y} d={mx && my ? '' : mx ? `M${px} ${py + u * 4}v${u * 7}` : my ? `M${px + l * 4} ${py}h${l * 7}` : `M${px + l * 4} ${py}h${l * 7}M${px} ${py + u * 4}v${u * 7}`} stroke="#a19f9d" fill="none" /> }))}</svg>
    {[line('h', true, 0, ih / 2, iw), line('v', false, iw / 2, 0, ih), line('top', true, 0, 0, iw), line('bottom', true, 0, ih, iw), line('left', false, 0, 0, ih), line('right', false, iw, 0, ih)]}
  </div>
}

// ---------------- Dialog ----------------

/** Beispiele, solange die aktive Zelle nichts Passendes enthält */
const DAY = 46086.604178, CLOCK = 1.271471
const FRACTIONS = () => [t('cell|Bis zu einer Stelle (1/4)'), t('cell|Bis zu zwei Stellen (21/25)'), t('cell|Bis zu drei Stellen (312/943)'), t('cell|Halbe (1/2)'), t('cell|Viertel (2/4)'), t('cell|Achtel (4/8)'), t('cell|Sechzehntel (8/16)'), t('cell|Zehntel (3/10)'), t('cell|Hundertstel (30/100)')]
type Under = 'none' | 'one' | 'two'

export function CellFormatDialog({ sheet, box, keys, open, value, active, start, canMerge, fonts, size, lang, onOk, onClose }: {
  sheet: Sheet; box: Box; /** Zellen, auf die die Änderungen gehen */ keys: string[]; /** Seiten ohne äußere Kante (ganze Zeilen und Spalten) */ open: Open
  /** Wert und Aussehen der aktiven Zelle, für die Vorschau */
  value: Value | undefined; active: Style | undefined
  start: FormatTab; canMerge: boolean
  /** Auswahl der Schriftarten mit CSS-Familie; die erste ohne Namen ist die gewöhnliche */
  fonts: { name: string | null; label: string; css: string }[]
  /** Schriftgröße ohne eigene Angabe; own: steht als eigene Angabe in der Zelle, wenn sie gewählt wird */
  size: { n: number; own: boolean; label: string }
  lang: Lang; onOk: (c: CellChanges) => void; onClose: () => void
}) {
  const s = useStyles(), small = useSmall(), [tab, setTab] = useState<FormatTab>(start)
  const [was] = useState(() => ({ ...commonStyle(sheet, keys), edges: commonEdges(sheet, box, keys, open) as EdgeMap, merge: mergeState(sheet, box) }))
  const [ch, setCh] = useState<StylePatch>({}), [edges, setEdges] = useState<Edges>({}), [merge, setMerge] = useState<boolean>()
  /** Ungültige Eingaben: Meldung und Text je Feld. Sie bleiben beim Wechsel des Reiters stehen. */
  const [bads, setBads] = useState<Record<string, { say: string; text: string } | null>>({}), bad = (k: string): Bad => (say, text = '') => setBads(b => !say && !b[k] ? b : { ...b, [k]: say ? { say, text } : null })
  const field = (k: string) => ({ draft: bads[k]?.text, bad: bad(k) })
  /** Stand eines Felds: die Änderung, sonst was alle Zellen gleich haben */
  const now = <K extends keyof Style>(k: K): Seen<NonNullable<Style[K]>> => k in ch ? (ch[k] ?? undefined) as NonNullable<Style[K]> | undefined : was.mixed.has(k) ? MIXED : was.s[k] as NonNullable<Style[K]> | undefined
  const put = (p: StylePatch) => setCh(c => ({ ...c, ...follow(p, now) }))
  const flag = (k: 'b' | 'i' | 'st' | 'wrap' | 'fit') => { const x = now(k); return x === MIXED ? 'mixed' as const : !!x }
  const check = (k: 'b' | 'i' | 'st' | 'wrap' | 'fit', label: string) => <Checkbox label={label} checked={flag(k)} onChange={(_, d) => put({ [k]: d.checked ? true : null })} />

  // Zahlen
  const [num, setNum] = useState<NumberSettings | null>(() => was.mixed.has('nf') ? null : settingsOf(was.s.nf)), [code, setCode] = useState(() => num?.cat === 'custom' ? localCode(num.code!, lang) : ''), seen = useRef<Partial<Record<Category, NumberSettings>>>({})
  const setFormat = (x: NumberSettings) => { seen.current[x.cat] = x; setNum(x); put({ nf: formatOf(x) ?? null }) }
  const typeCode = (x: string) => { setCode(x); const r = readCustom(x, lang); bad('code')(r ? null : t('cell|Dieser Formatcode ist ungültig.')); if (r) { setNum({ cat: 'custom', ...(r.nf ? { code: x } : {}) }); put({ nf: r.nf ?? null }) } }
  const setCat = (c: Category) => {
    if (c === num?.cat) return
    const x = c !== 'custom' && seen.current[c] || pickCategory(num, c)
    setBads(b => ({ ...b, code: null, d: null }))
    if (c === 'custom') { setCode(localCode(x.code!, lang)); setNum(x); put({ nf: formatOf(x) ?? null }) } else setFormat(x)
  }
  const nf = now('nf'), shownNf: NumberFormat | undefined = nf === MIXED ? active?.nf : nf, usable = value != null && value !== ''
  const sample: Value = usable ? value : isDay(shownNf) ? DAY : isClock(shownNf) ? CLOCK : shownNf?.k === 'pct' ? .256 : num?.cat === 'frac' ? 2.3125 : 1234.5
  const shown = show(sample, shownNf, lang), tint = formatColor(sample, shownNf)
  const withCode = (l: string[]) => num?.code && !l.includes(num.code) ? [num.code, ...l] : l
  /** Ein eigener Code, der dasselbe zeigt wie ein Eintrag der Liste, steht an dessen Stelle */
  const forms = (l: string[], v: number): [string, string][] => { const text = (c: string) => show(v, c ? { k: 'code', code: c } : { k: 'date' }, lang), own = num?.code && !l.includes(num.code) ? num.code : null, twin = own ? l.findIndex(c => text(c) === text(own)) : -1; return (twin < 0 ? withCode(l) : l.map((c, i) => i === twin ? own! : c)).map(c => [c, text(c)]) }

  // Schrift
  const u = now('u'), ud = now('ud'), under: Seen<Under> = u === MIXED || u && ud === MIXED ? MIXED : u ? ud ? 'two' : 'one' : 'none', vp = now('vp'), ff = now('ff'), fs = now('fs'), color = now('c'), bg = now('bg')
  const one = <T,>(x: Seen<T>, a: T | undefined): T | undefined => x === MIXED ? a : x
  const face: Style = { b: one(now('b'), active?.b), i: one(now('i'), active?.i), st: one(now('st'), active?.st), u: under === MIXED ? active?.u : under !== 'none', ud: under === MIXED ? active?.ud : under === 'two', vp: one(vp, active?.vp), c: one(color, active?.c), bg: one(bg, active?.bg), ff: one(ff, active?.ff), fs: one(fs, active?.fs) }
  const pt = Math.min(face.fs ?? size.n, 40) * 4 / 3, names = [...fonts, ...(typeof ff === 'string' && !fonts.some(f => f.name === ff) ? [{ name: ff, label: ff, css: `"${ff}"` }] : [])], css = names.find(f => f.name === (face.ff ?? null))?.css ?? `"${face.ff}"`
  const look: React.CSSProperties = { fontFamily: css, fontSize: pt * fontShare(face), fontWeight: face.b ? 700 : 400, fontStyle: face.i ? 'italic' : undefined, textDecoration: decoration(face), color: tint ?? face.c, position: 'relative', top: vpShift(face) * pt }
  const faceView = (text: string) => <span style={look}>{struck(face) ? <span style={{ textDecoration: 'line-through' }}>{text}</span> : text}</span>

  // Rahmen
  const [pen, setPen] = useState<Line | 0>(1), [ink, setInk] = useState<string | null>(null), line = pen ? { n: pen, ...(ink ? { c: ink } : {}) } : null, map: EdgeMap = { ...was.edges, ...edges }
  const draw = (e: Edges) => setEdges(x => ({ ...x, ...e }))
  const side = (k: EdgeName) => k in map && <Button key={k} appearance="subtle" className={mergeClasses(s.side, !!map[k] && s.sideOn)} icon={<EdgeIcon k={k} />} title={EDGE_NAMES[k]()} aria-label={EDGE_NAMES[k]()} aria-pressed={map[k] === 'mixed' ? 'mixed' : !!map[k]} onClick={() => draw(clickEdge(map, k, line))} />
  const pens: (Line | 0)[] = [0, ...LINES.map(x => x.n)]

  const al = now('al'), va = now('va'), rot = now('rot'), ind = now('ind'), merged = merge ?? was.merge
  const wrongAt = Object.keys(bads).find(k => bads[k]), wrong = wrongAt ? bads[wrongAt]!.say : null
  /** Feld und Reiter der Meldung */
  const WHERE: Record<string, [FormatTab, string]> = { code: ['num', t('cell|Formatcode')], d: ['num', t('Nachkommastellen')], ind: ['align', t('cell|Einzug')], rot: ['align', t('cell|Drehung in Grad')], fs: ['font', t('Schriftgröße')], bg: ['fill', t('Füllung')] }
  const ok = () => { if (wrong) return; onOk({ ...(Object.keys(ch).length ? { style: ch } : {}), ...(Object.keys(edges).length ? { edges } : {}), ...(merge !== undefined && merge !== was.merge ? { merge } : {}) }) }
  const root = useRef<HTMLDivElement>(null)
  /** Enter übernimmt aus jedem Feld. Aufgeklapptes, Schaltflächen und Auswahlfelder behalten ihre Taste. */
  const onEnter = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !root.current?.contains(el)) return
    if (el.tagName === 'BUTTON' && !(el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') === 'true')) return
    e.preventDefault(); e.stopPropagation(); ok()
  }
  const fmt = num?.cat, set = (x: Partial<NumberSettings>) => setFormat({ ...num!, ...x })
  const digits = <Num key={fmt} label={t('Nachkommastellen')} value={num?.d ?? 0} min={0} max={20} set={d => set({ d })} {...field('d')} />
  const redBox = <Checkbox label={t('cell|Negative Zahlen rot')} checked={!!num?.red} onChange={(_, d) => set({ red: !!d.checked })} />
  const currencies = ['EUR', 'USD', 'GBP', 'CHF'], cats = CATEGORIES.map((c): [string, string] => [c, categoryName(c)])

  const panes: Record<FormatTab, () => React.ReactNode> = {
    num: () => <div className={small ? s.one : s.cols}>
      {small ? <Choice label={t('Kategorie')} value={(num?.cat ?? MIXED) as Seen<Category>} items={cats as [Category, string][]} set={setCat} />
        : <div className={s.stack} style={{ gap: 4 }}><Label>{t('Kategorie')}</Label><List label={t('Kategorie')} items={cats} value={num?.cat} set={x => setCat(x as Category)} touch={false} /></div>}
      <div className={s.stack}>
        <div className={s.stack} style={{ gap: 4 }}><Label>{t('Vorschau')}</Label><div className={s.paper} data-preview="" style={{ height: 44, padding: '0 10px', color: tint, fontSize: 15 }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{shown}</span></div></div>
        {!num && <span className={s.hint}>{t('cell|Die markierten Zellen haben verschiedene Zahlenformate.')}</span>}
        {fmt === 'general' && <span className={s.hint}>{t('cell|Ohne festes Zahlenformat.')}</span>}
        {fmt === 'text' && <span className={s.hint}>{t('cell|Eingaben bleiben Text, auch Zahlen und Formeln.')}</span>}
        {(fmt === 'num' || fmt === 'pct' || fmt === 'sci') && <div className={s.pair}>{digits}</div>}
        {fmt === 'cur' && <div className={s.pair}>{digits}<Choice label={t('Währung')} value={num!.cur ?? 'EUR'} items={[...currencies, ...(num!.cur && !currencies.includes(num!.cur) ? [num!.cur] : [])].map(c => [c, c])} set={cur => set({ cur })} /></div>}
        {(fmt === 'num' || fmt === 'cur' || fmt === 'pct') && <div className={s.checks}>{fmt === 'num' && <Checkbox label={lang === 'de' ? t('cell|Tausenderpunkt') : t('cell|Tausendertrennzeichen')} checked={num!.group !== false} onChange={(_, d) => set({ group: !!d.checked })} />}{redBox}</div>}
        {(fmt === 'date' || fmt === 'time' || fmt === 'frac') && <div className={s.stack} style={{ gap: 4, flex: 1 }}><Label>{t('cell|Darstellung')}</Label><List label={t('cell|Darstellung')} height={small ? 300 : undefined} touch={small} value={num!.code ?? ''} set={c => setFormat({ cat: fmt, ...(c ? { code: c } : {}) })}
          items={fmt === 'date' ? forms(dateCodes(lang), DAY) : fmt === 'time' ? forms(TIME_CODES, CLOCK) : withCode(FRACTION_CODES).map(c => [c, FRACTIONS()[FRACTION_CODES.indexOf(c)] ?? show(2.3125, { k: 'code', code: c }, lang)])} /></div>}
        {fmt === 'custom' && <><div style={{ height: 78, flexShrink: 0 }}><Field label={t('cell|Formatcode')} validationState={bads.code ? 'error' : 'none'} validationMessage={bads.code?.say}><Input value={code} maxLength={255} spellCheck={false} autoComplete="off" onChange={(_, d) => typeCode(d.value)} /></Field></div>
          <List label={t('cell|Vorschläge')} height={small ? 300 : undefined} touch={small} value={code} set={typeCode} items={CUSTOM_CODES.map(c => localCode(c, lang)).map(c => [c, c])} /></>}
      </div>
    </div>,
    align: () => <div className={s.one}>
      <div className={s.pair}>
        <Choice label={t('Waagerecht')} value={al === undefined ? 'auto' : al} set={x => put({ al: x === 'auto' ? null : x as Style['al'] })} items={[['auto', t('table|Standard')], ['left', t('cell|Links')], ['center', t('cell|Zentriert')], ['right', t('cell|Rechts')], ['justify', t('Blocksatz')], ['dist', t('cell|Verteilt')]]} />
        <Choice label={t('cell|Senkrecht')} value={va === undefined ? 'bottom' : va} set={x => put({ va: x === 'bottom' ? null : x as Style['va'] })} items={[['top', t('cell|Oben')], ['middle', t('cell|Zentriert')], ['bottom', t('cell|Unten')]]} />
      </div>
      <div className={s.pair} style={small ? { gridTemplateColumns: '1fr' } : undefined}>
        <div className={s.stack}>
          <Num label={t('cell|Einzug')} value={ind === undefined ? 0 : ind} min={0} max={MAX_INDENT} set={n => put({ ind: n || null })} {...field('ind')} />
          <div className={s.checks}>
            {check('wrap', t('Zeilenumbruch'))}{check('fit', t('Schrift an die Zellbreite anpassen'))}
            <Checkbox label={t('Zellen verbinden')} checked={merged} disabled={!canMerge} onChange={(_, d) => setMerge(!!d.checked)} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
          <div className={s.stack} style={{ flex: 1 }}>
            <Num label={t('cell|Drehung in Grad')} value={rot === undefined || rot === STACKED ? 0 : rot} min={-90} max={90} step={(n, by) => n + by * 5} set={n => put({ rot: n || null })} {...field('rot')} />
            <Checkbox style={{ marginLeft: -8 }} label={t('Buchstaben untereinander')} checked={rot === MIXED ? 'mixed' : rot === STACKED} onChange={(_, d) => put({ rot: d.checked ? STACKED : null })} />
          </div>
          <Dial value={rot} set={n => put({ rot: n || null })} />
        </div>
      </div>
    </div>,
    font: () => <div className={s.one}>
      <div className={s.pair}>
        <Choice label={t('Schriftart')} value={ff === undefined ? '' : ff} set={x => put({ ff: x || null })} items={names.map(f => [f.name ?? '', f.label, { fontFamily: f.css }])} />
        <Num label={t('Schriftgröße')} value={fs === undefined ? size.own ? undefined : size.n : fs} min={1} max={400} whole={false} list={FONT_SIZES} step={(n, by) => fontStep(n, by, 1, 400)} empty={size.own ? size.label : undefined} set={n => put({ fs: !size.own && n === size.n ? null : n })} clear={size.own ? () => put({ fs: null }) : undefined} {...field('fs')} />
        <Choice<Under> label={t('cell|Unterstreichung')} value={under} set={x => put({ u: x === 'none' ? null : true, ud: x === 'two' ? true : null })} items={[['none', t('cell|Keine')], ['one', t('cell|Einfach')], ['two', t('cell|Doppelt')]]} />
        <ColorField label={t('Schriftfarbe')} value={color} none={t('table|Automatisch')} set={c => put({ c })} />
      </div>
      <div className={s.pair} style={{ gridTemplateColumns: small ? '1fr 1fr' : '1fr 1fr 1fr', gap: '0 16px', marginLeft: -8 }}>
        {check('b', t('Fett'))}{check('i', t('Kursiv'))}{check('st', t('Durchgestrichen'))}
        <Checkbox label={t('Hochgestellt')} checked={vp === MIXED ? 'mixed' : vp === 'sup'} onChange={(_, d) => put({ vp: d.checked ? 'sup' : null })} />
        <Checkbox label={t('Tiefgestellt')} checked={vp === MIXED ? 'mixed' : vp === 'sub'} onChange={(_, d) => put({ vp: d.checked ? 'sub' : null })} />
      </div>
      <div className={s.stack} style={{ gap: 4 }}><Label>{t('Vorschau')}</Label><div className={s.paper} data-preview="" style={{ height: 76, padding: '0 10px', background: face.bg ?? PAPER }}>{faceView(usable ? shown.slice(0, 60) : 'AaBbCc 123')}</div></div>
    </div>,
    border: () => <div className={small ? s.one : s.cols} style={small ? undefined : { gridTemplateColumns: '208px minmax(0, 1fr)', height: 'auto' }}>
      <div className={s.stack}>
        <div className={s.stack} style={{ gap: 4 }}><Label>{t('cell|Linienart')}</Label><div className={s.pens} role="radiogroup" aria-label={t('cell|Linienart')} onKeyDown={e => {
          const by = e.key === 'ArrowDown' ? 2 : e.key === 'ArrowUp' ? -2 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, n = pens.indexOf(pen) + by
          if (by) { e.preventDefault(); if (pens[n] !== undefined) { setPen(pens[n]); (e.currentTarget.children[n] as HTMLElement).focus() } }
        }}>{pens.map((n, i) => <button key={n} type="button" role="radio" aria-checked={pen === n} tabIndex={pen === n ? 0 : -1} aria-label={n ? t('cell|Linienart {n}', { n: i }) : t('cell|Keine')} className={mergeClasses(s.pen, pen === n && s.penOn)} style={small ? { height: 30 } : undefined} onClick={() => setPen(n)}>
          {n ? <span style={{ width: '100%', height: lineWidth(n), background: lineFill(n, ink ?? undefined, true) }} /> : t('cell|Keine')}</button>)}</div></div>
        <ColorField label={t('cell|Linienfarbe')} value={ink ?? undefined} none={t('table|Automatisch')} set={setInk} />
      </div>
      <div className={s.stack}>
        <div className={s.stack} style={{ gap: 4 }}><Label>{t('cell|Schnellauswahl')}</Label><div className={s.presets}>
          <Button size="small" icon={<BorderNone20Regular />} onClick={() => draw(presetEdges(map, 'none', line))}>{t('cell|Kein')}</Button>
          <Button size="small" icon={<BorderOutside20Regular />} onClick={() => draw(presetEdges(map, 'outer', line))}>{t('cell|Außen')}</Button>
          <Button size="small" icon={<BorderInside20Regular />} disabled={!('h' in map) && !('v' in map)} onClick={() => draw(presetEdges(map, 'in', line))}>{t('cell|Innen')}</Button>
        </div></div>
        <div className={s.stack} style={{ gap: 4 }}><Label>{t('cell|Kanten')}</Label><div className={s.frame}>
          <div className={s.sides}>{side('top')}{side('h')}{side('bottom') || <span className={s.side} />}</div>
          <EdgeView edges={map} near={small ? 16 : 11} click={k => draw(clickEdge(map, k, line))} />
          <div className={s.below}>{side('du')}{side('left')}{side('v')}{side('right') || <span className={s.side} />}{side('dd')}</div>
        </div></div>
        <span className={s.hint}>{t('cell|Ein Klick auf eine Kante setzt oder entfernt die Linie.')}</span>
      </div>
    </div>,
    fill: () => <div className={small ? s.one : s.pair} style={small ? undefined : { gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: 24 }}>
      <Colors value={bg} none={t('Keine Füllung')} set={c => put({ bg: c })} {...field('bg')} />
      <div className={s.stack} style={{ gap: 4 }}><Label>{t('Vorschau')}</Label><div className={s.paper} data-preview="" style={{ height: 120, padding: '0 10px', background: bg === MIXED ? `repeating-linear-gradient(135deg, #e1dfdd 0 6px, ${PAPER} 6px 12px)` : bg ?? PAPER }}>{bg !== MIXED && faceView(usable ? shown.slice(0, 40) : 'AaBbCc 123')}</div>
        <span className={s.hint} style={{ minHeight: 16 }}>{bg === MIXED ? t('cell|Die markierten Zellen haben verschiedene Füllungen.') : ''}</span></div>
    </div>,
  }
  // Tasten im Dialog gelten nicht der Tabelle darunter (Strg+Z, Strg+S …); Esc braucht der Dialog selbst
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={mergeClasses(s.surface, small && s.full)} data-cellformat="" onKeyDownCapture={onEnter}><DialogBody ref={root} className={small ? s.bodyFull : undefined} onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation() }}>
    <DialogTitle>{t('Zellen formatieren')}</DialogTitle>
    <DialogContent className={s.content}>
      <TabList className={s.tabs} selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as FormatTab)} size="small">
        <Tab value="num">{t('cell|Zahlen')}</Tab><Tab value="align">{t('Ausrichtung')}</Tab><Tab value="font">{t('Schrift')}</Tab><Tab value="border">{t('Rahmen')}</Tab><Tab value="fill">{t('Füllung')}</Tab>
      </TabList>
      <div className={mergeClasses(s.pane, small && s.paneFull)} role="tabpanel" data-pane={tab}>{panes[tab]()}</div>
    </DialogContent>
    <DialogActions fluid style={{ display: 'block' }}><div className={s.foot}>
      <span className={s.note} role="status">{!wrongAt || tab === 'num' && wrongAt === 'code' ? null : tab === WHERE[wrongAt][0] ? wrong : `${WHERE[wrongAt][1]}: ${wrong}`}</span>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={!!wrong} onClick={ok}>{t('OK')}</Button>
    </div></DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:cellformat]
