// Menüband mit beschrifteten Gruppen und zwei Größen wie in Outlook (Kennung ribbongroups). Die Einteilung rechnet ribbonLayout.ts,
// die Vorgabe je Bereich steht in ribbonGroupTable.ts. Höhe bleibt 78 px: drei Zeilen zu 20 px, darunter der Name der Gruppe.
import { Button, MenuDivider, makeStyles, mergeClasses, tokens, type ButtonProps } from '@fluentui/react-components'
import { ChevronDown12Regular, ChevronLeft20Regular, ChevronRight20Regular, MoreHorizontal20Regular } from '@fluentui/react-icons'
import { Children, Fragment, createContext, forwardRef, isValidElement, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { featureOn } from '../api'
import { t } from '../i18n'
import { usePrefs } from '../prefs'
import { useIsMobile } from './mobile'
import { RibbonButton, RibbonDisplayMenu, RibbonDivider, RibbonMoreMenu } from './Ribbon'
import { RibbonCommandGroup, type RibbonCommand } from './RibbonCommands'
import { RibbonEditorAction, command, flatten } from './RibbonCustomization'
import { RibbonGroupsEditor } from './RibbonGroupsEditor'
import { ribbonTables, ribbonText } from './ribbonGroupTable'
import { fitRibbon, isRule, plain, resolveRibbon, ribbonLookup, shownItems, type RibbonCmd, type RibbonSize, type RibbonState, type SavedLayout } from './ribbonLayout'

/** Am Desktop mit Gruppen; das Handy behält seine Zeile aus Symbolen. */
export const useRibbonGroups = () => { const mobile = useIsMobile(); return !mobile && featureOn('ribbongroups') }
/** Größe des Befehls an dieser Stelle; ohne Wert steht der Knopf außerhalb einer Gruppe */
export const RibbonSizeContext = createContext<RibbonSize | undefined>(undefined)

const ROW = 20
const smallLook = { flexDirection: 'row', justifyContent: 'flex-start', gridRowStart: 'auto', minWidth: '0', maxWidth: 'none', height: ROW + 'px', padding: '0 5px', gap: '6px' } as const
const iconLook = { padding: '0 5px', justifyContent: 'center' } as const
const smallIcon = { width: '16px', height: '16px', fontSize: '16px' } as const
const smallSvg = { width: '16px', height: '16px' } as const
const smallText = { display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap', maxHeight: 'none', textAlign: 'left', gap: '4px', lineHeight: '16px' } as const

const useStyles = makeStyles({
  wrap: { position: 'relative', flexShrink: 0, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  bar: { overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', scrollBehavior: 'smooth', padding: '4px 4px 0' },
  // Nur Symbole / nur Text: eine Zeile, Gruppen durch Linien getrennt
  barFlat: { padding: '4px' },
  inner: { display: 'flex', alignItems: 'stretch', width: 'max-content', minWidth: '100%' },
  scroll: {
    position: 'absolute', top: '4px', bottom: '4px', width: '22px', minWidth: '22px', padding: 0, zIndex: 1,
    backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow4,
  },
  group: {
    display: 'flex', flexDirection: 'column', alignItems: 'stretch', flexShrink: 0, padding: '0 5px', position: 'relative',
    // Trennlinie rechts, oben und unten eingerückt wie der bisherige Trenner
    '::after': { content: '""', position: 'absolute', right: 0, top: '3px', bottom: '4px', width: '1px', backgroundColor: tokens.colorNeutralStroke2 },
  },
  items: { display: 'grid', gridTemplateRows: `repeat(3, ${ROW}px)`, gridAutoFlow: 'column', gridAutoColumns: 'max-content', columnGap: '2px', justifyContent: 'center', height: 3 * ROW + 'px' },
  flat: { display: 'flex', alignItems: 'center', gap: '2px' },
  free: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: 3 * ROW + 'px' },
  // Bei wenig Platz steht statt der Befehle ein Knopf mit dem Namen der Gruppe; seine Klappe zeigt sie in voller Größe
  body: { display: 'contents', ':global([data-rl^="c"])': { display: 'none' } },
  open: {
    ':global([data-rl^="c"])': {
      display: 'block', position: 'fixed', zIndex: 1000, padding: '6px 8px', boxSizing: 'border-box', maxWidth: 'calc(100vw - 16px)', overflowX: 'auto',
      backgroundColor: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}`,
    },
  },
  fold: { display: 'none', ':global([data-rl^="c"])': { display: 'grid', gridTemplateRows: `repeat(3, ${ROW}px)` } },
  foldFlat: { ':global([data-rl^="c"])': { display: 'flex' } },
  foldButton: { ':global([data-rl="ci"])': { minWidth: '40px', '& > span:nth-child(2)': { display: 'none' } } },
  name: { ':global([data-rl^="c"])': { display: 'none' }, fontSize: '11px', lineHeight: '14px', height: '14px', color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap', textAlign: 'center' },
  rule: { gridRowStart: 'span 3', width: '1px', margin: '4px 3px', backgroundColor: tokens.colorNeutralStroke2 },
  ruleFlat: { alignSelf: 'stretch', width: '1px', margin: '6px 3px', backgroundColor: tokens.colorNeutralStroke2, flexShrink: 0 },

  button: { fontWeight: 400, borderRadius: tokens.borderRadiusMedium, flexShrink: 0 },
  large: {
    gridRowStart: 'span 3', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', gap: '2px',
    minWidth: '52px', maxWidth: '108px', height: 3 * ROW + 'px', padding: '3px 5px 0',
    ':global([data-rl="1"])': smallLook,
    ':global([data-rl="i"])': { ...smallLook, ...iconLook },
  },
  small: { display: 'flex', alignItems: 'center', ...smallLook, ':global([data-rl="i"])': iconLook },
  icon: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  iconLarge: {
    width: '24px', height: '24px', fontSize: '24px', '& svg': { width: '24px', height: '24px' },
    ':global([data-rl="1"])': { ...smallIcon, '& svg': smallSvg }, ':global([data-rl="i"])': { ...smallIcon, '& svg': smallSvg },
  },
  iconSmall: { ...smallIcon, '& svg': smallSvg },
  text: { fontSize: '12px', fontWeight: 400 },
  textLarge: {
    lineHeight: '14px', textAlign: 'center', whiteSpace: 'normal', overflowWrap: 'anywhere', hyphens: 'auto',
    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', maxHeight: '29px', paddingBottom: '1px',
    ':global([data-rl="1"])': { ...smallText, overflow: 'visible', paddingBottom: '0' }, ':global([data-rl="i"])': { display: 'none' },
  },
  textOne: { WebkitLineClamp: 1, maxHeight: '15px', overflowWrap: 'normal' },
  textSmall: { ...smallText, ':global([data-rl="i"])': { display: 'none' } },
  arrow: { verticalAlign: '-2px', marginLeft: '1px', flexShrink: 0 },
  sub: {
    fontSize: '11px', lineHeight: '14px', color: tokens.colorBrandForeground1, whiteSpace: 'nowrap',
    ':global([data-rl="i"])': { display: 'none' },
  },
  pressed: { backgroundColor: tokens.colorNeutralBackground1Selected },
})

type GroupButtonProps = Omit<ButtonProps, 'size' | 'icon' | 'ref' | 'as'> & {
  size: RibbonSize; icon: JSX.Element; label: string; sub?: string; pressed?: boolean; primary?: boolean; tint?: string
}

/** Knopf in einer Gruppe: groß (Symbol über dem Text) oder klein (Text rechts daneben); Menüs mit Pfeil. */
export const GroupButton = forwardRef<HTMLButtonElement, GroupButtonProps>(function GroupButton({ size, icon, label, sub, pressed, primary, tint, className, ...rest }, ref) {
  const s = useStyles()
  const large = size === 'large'
  const arrow = rest['aria-haspopup'] === 'menu' && <ChevronDown12Regular className={s.arrow} />
  return <Button ref={ref} appearance={primary ? 'primary' : 'subtle'} data-size={size} aria-pressed={pressed}
    className={mergeClasses(s.button, large ? s.large : s.small, pressed && s.pressed, className)} {...rest as object} title={rest.title ?? label}>
    <span className={mergeClasses(s.icon, large ? s.iconLarge : s.iconSmall)} style={tint ? { color: tint } : undefined}>{icon}</span>
    <span className={mergeClasses(s.text, large ? s.textLarge : s.textSmall, large && !!sub && s.textOne)}>{label}{arrow}</span>
    {sub && <span className={s.sub}>{sub}</span>}
  </Button>
})

/** Trenner innerhalb einer Gruppe */
export function GroupRule() {
  const s = useStyles()
  const flat = (usePrefs().prefs.ribbonLabels ?? 'both') !== 'both'
  return <div className={flat ? s.ruleFlat : s.rule} role="separator" />
}

/** `fold`: Symbol und Beschriftung des Knopfs, zu dem die Gruppe bei wenig Platz wird; ohne Angabe bleibt sie stehen. */
function GroupBox({ id, name, free, fold, children }: { id: string; name: string; free?: boolean; fold?: { icon: JSX.Element; label: string }; children: ReactNode }) {
  const s = useStyles()
  const flat = (usePrefs().prefs.ribbonLabels ?? 'both') !== 'both'
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null), body = useRef<HTMLDivElement>(null)
  // Befehle bleiben an ihrem Platz im Baum (nur anders gezeigt): Dialoge und Menüs eines Befehls überstehen so das Schließen der Klappe
  useLayoutEffect(() => {
    const el = body.current, from = button.current
    if (!open || !el || !from) return
    const at = from.getBoundingClientRect()
    el.style.top = at.bottom + 4 + 'px'
    el.style.left = Math.max(8, Math.min(at.left, document.documentElement.clientWidth - el.offsetWidth - 8)) + 'px'
    el.querySelector<HTMLElement>('button:not(:disabled), input, select')?.focus()
    // Menüs und Dialoge der Befehle liegen außerhalb der Klappe und gehören trotzdem dazu
    const inside = (n: EventTarget | null) => n instanceof Element && (el.contains(n) || from.contains(n) || !!n.closest('[data-portal-node]'))
    const away = (e: Event) => { if (!inside(e.target)) setOpen(false) }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('focusin', away)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', away, true); document.removeEventListener('focusin', away)
      window.removeEventListener('resize', close); window.removeEventListener('blur', close)
      el.style.top = el.style.left = ''
    }
  }, [open])
  const shut = () => { if (body.current?.contains(document.activeElement)) button.current?.focus(); setOpen(false) }
  return <div className={s.group} role="group" aria-label={name || undefined} data-rg={id} data-fold={fold ? '' : undefined}>
    {fold && <div className={mergeClasses(s.fold, flat && s.foldFlat)}><RibbonSizeContext.Provider value="large">
      <RibbonButton ref={button} className={s.foldButton} icon={fold.icon} label={fold.label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
    </RibbonSizeContext.Provider></div>}
    <div ref={body} className={mergeClasses(s.body, open && s.open)}
      onKeyDown={e => { if (open && e.key === 'Escape' && body.current?.contains(e.target as Node)) { e.stopPropagation(); shut() } }}
      onClick={e => {
        const hit = (e.target as Element).closest('button, [role^="menuitem"]')
        if (open && !free && hit && !hit.hasAttribute('aria-haspopup') && !/checkbox|radio/.test(hit.getAttribute('role') ?? '')) shut()
      }}>
      <div className={free ? s.free : flat ? s.flat : s.items}>{children}</div>
    </div>
    {(!flat || free) && <div className={s.name} aria-hidden>{name}</div>}
  </div>
}

/** Erstes Symbol in einem Aufbau, für den Knopf der zusammengefassten Gruppe */
function firstIcon(node: ReactNode): JSX.Element | undefined {
  for (const n of Children.toArray(node)) {
    if (!isValidElement<{ icon?: ReactNode; children?: ReactNode; trigger?: ReactNode }>(n)) continue
    const found = isValidElement(n.props.icon) ? n.props.icon : firstIcon(n.props.trigger) ?? (typeof n.props.children === 'function' ? undefined : firstIcon(n.props.children))
    if (found) return found
  }
}

/** Gruppe mit eigenem Aufbau, etwa die Textformate beim Schreiben einer Mail; bleibt bei jeder Breite gleich. */
export function RibbonFreeGroup({ name, children }: { name: string; children: ReactNode }) {
  return <GroupBox id={name} name={name} free fold={{ icon: firstIcon(children) ?? <MoreHorizontal20Regular />, label: name }}>{children}</GroupBox>
}
/** Kennzeichnet Bausteine, die selbst Gruppen zeichnen (statt eines Befehls) */
export type RibbonOwnGroup = { ribbonGroup?: boolean }
/** Kennzeichnet Bausteine ohne Hooks, die mehrere Befehle liefern: ihr Ergebnis wird einzeln eingeteilt */
export type RibbonExpand = { ribbonExpand?: boolean }

// --- Befehle einsammeln ---

export type RibbonEntry = RibbonCmd & { node: ReactNode; names: string[]; extra: ReactNode[] }
export type RibbonContent = { entries: RibbonEntry[]; loose: { key: string; after?: string; node: ReactNode }[]; model: boolean }

const bare = (node: ReactNode): ReactNode => {
  while (isValidElement<{ children?: ReactNode }>(node) && node.type === Fragment) {
    const inner = Children.toArray(node.props.children)
    if (inner.length !== 1) break
    node = inner[0]
  }
  return node
}

const expand = (children: ReactNode): ReactNode[] => flatten(children).flatMap(node => {
  const el = bare(node)
  return isValidElement(el) && (el.type as RibbonExpand).ribbonExpand ? expand((el.type as (p: unknown) => ReactNode)(el.props)) : [node]
})

const ownKey = (key: unknown): string | undefined => {
  let k = String(key ?? '')
  if (!k.startsWith('.$')) return
  while (k.startsWith('.$')) k = k.slice(2)
  return k.startsWith('.') ? undefined : k
}

/** Befehle, Trenner und Plätze eines Menübands; Bausteine ohne erkennbare Beschriftung bleiben bei ihrem Vorgänger. */
export function collectRibbon(children: ReactNode): RibbonContent {
  const entries: RibbonEntry[] = [], loose: RibbonContent['loose'] = []
  const used = new Set<string>()
  let seg = 0, model = false
  const add = (e: Omit<RibbonEntry, 'extra'>) => {
    let id = e.id
    for (let n = 2; used.has(id); n++) id = `${e.id}#${n}`
    used.add(id)
    entries.push({ ...e, id, extra: [] })
  }
  for (const node of expand(children)) {
    const el = bare(node)
    if (!isValidElement<Record<string, unknown>>(el)) continue
    if (el.type === RibbonDivider) { seg++; continue }
    if (el.type === RibbonCommandGroup) {
      model = true
      const list = el.props.commands as RibbonCommand[]
      for (const c of list) add({ id: c.id, label: c.label, more: c.more, seg: seg + (c.group ?? 0), node: c.node, names: [c.label, ...c.previousLabels ?? []] })
      seg += Math.max(0, ...list.map(c => c.group ?? 0)) + 1
      continue
    }
    const cmd = el.type === RibbonDisplayMenu ? { id: 'ribbon', label: t('Menüband') } : command(node)
    if (typeof el.type === 'string' || (el.type as RibbonOwnGroup).ribbonGroup || !cmd && !entries.length)
      loose.push({ key: `loose${loose.length}`, after: entries.at(-1)?.id, node })
    else if (!cmd) entries.at(-1)!.extra.push(node)
    else {
      // Eigener key am Befehl selbst (wechselnde Beschriftung) ist seine Kennung; Children.toArray stellt „.$“ davor
      const own = el.type === RibbonDisplayMenu ? undefined : ownKey(el.key)
      add({ id: own ?? cmd.id, label: cmd.label, seg, node, names: [...own ? [cmd.label] : [], ...('previousLabels' in cmd ? cmd.previousLabels : undefined) ?? []] })
    }
  }
  return { entries, loose, model }
}

/** Symbol eines Befehls für die Vorschau; auf demselben Weg gesucht wie die Beschriftung (command). */
export function iconOf(node: ReactNode): { icon: JSX.Element; primary?: boolean; menu?: boolean } | undefined {
  if (!isValidElement<{ icon?: JSX.Element; label?: string; primary?: boolean; children?: ReactNode; trigger?: ReactNode }>(node)) return
  if ((node.type as RibbonExpand).ribbonExpand) return iconOf((node.type as (p: unknown) => ReactNode)(node.props))
  const p = node.props
  if (p.icon && p.label) return { icon: p.icon, primary: p.primary }
  const trigger = p.trigger ?? Children.toArray(p.children).find(c => isValidElement<{ disableButtonEnhancement?: boolean }>(c) && c.props.disableButtonEnhancement)
  if (trigger && isValidElement<{ children?: ReactNode }>(trigger)) {
    const found = iconOf(p.trigger ? trigger : trigger.props.children)
    return found && { ...found, menu: true }
  }
  if (node.type === Fragment) return iconOf(bare(node) === node ? Children.toArray(p.children)[0] : bare(node))
}

/** Gespeicherte Kennungen auf die jetzigen umschreiben (andere Beschriftung je Zustand, frühere Kennungen). */
function currentIds(saved: SavedLayout, entries: RibbonEntry[], find: ReturnType<typeof ribbonLookup>): SavedLayout {
  const now = new Set(entries.map(e => e.id)), alias = new Map<string, string>()
  for (const e of entries) for (const n of [...e.names, ...find(e)?.aliases ?? []]) if (!now.has(n) && !alias.has(n)) alias.set(n, e.id)
  if (!alias.size) return saved
  const one = (id: string) => alias.get(id) ?? id
  const record = <T,>(r?: Record<string, T>) => r && Object.fromEntries(Object.entries(r).map(([k, v]) => [one(k), v]))
  const seen = new Set<string>()
  return {
    order: saved.order && [...new Set(saved.order.map(one))], hidden: saved.hidden?.map(one), placement: record(saved.placement), size: record(saved.size),
    groups: saved.groups?.map(g => ({ ...g, items: g.items.map(one).filter(id => !seen.has(id) && !!seen.add(id)) })),
  }
}

/** Einteilung eines Bereichs samt gespeicherter Anpassung. */
export function useRibbonState(area: string | undefined, children: ReactNode, fixed = false) {
  const { prefs, update } = usePrefs()
  const content = collectRibbon(children)
  const tables = ribbonTables(area)
  const find = useMemo(() => ribbonLookup(tables, ribbonText(area) ?? t), [tables]) // eslint-disable-line react-hooks/exhaustive-deps
  // Plätze (fixed) lassen sich nicht anpassen, sie wechseln mit der Seite
  const key = !fixed && area && (content.model ? area + ':commands' : area)
  const all = prefs.ribbonLayouts as Record<string, SavedLayout> | undefined
  // Mail-Befehle lagen früher unter dem Bereich selbst
  const old = key && content.model ? all?.[area!] : undefined
  const before: SavedLayout | undefined = old && { order: old.order, hidden: old.hidden, placement: old.placement }
  const saved = currentIds((key && all?.[key]) || before || {}, content.entries, find)
  const state = resolveRibbon(content.entries, find, saved)
  const save = (next: SavedLayout) => { if (key) update({ ribbonLayouts: { ...prefs.ribbonLayouts, [key]: next } }) }
  return { ...content, saved, state, save, reset: () => save({}) }
}

export const groupName = (g: { id: string; name?: string }) => g.name ?? (/^[:+]/.test(g.id) ? '' : t('ribbongroup|' + g.id))

/** Die Gruppen selbst; auch für die Vorschau im Anpassen-Dialog. */
export function RibbonGroupList({ entries, loose, state, extra }: { entries: RibbonEntry[]; loose: RibbonContent['loose']; state: RibbonState; extra?: ReactNode }) {
  const byId = new Map(entries.map(e => [e.id, e]))
  const visible = (id: string) => byId.has(id)
  const spot = (id: string, size: RibbonSize) => {
    const e = byId.get(id)
    return isRule(id) ? <GroupRule key={id} />
      : <RibbonSizeContext.Provider key={id} value={size}>{e!.node}{e!.extra.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</RibbonSizeContext.Provider>
  }
  const foldOf = (g: RibbonState['groups'][number], items: string[]) => {
    const icon = items.map(id => { const n = byId.get(id)?.node; return iconOf(n)?.icon ?? firstIcon(n) }).find(Boolean)
    return { icon: icon ?? <MoreHorizontal20Regular />, label: groupName(g) || plain(byId.get(items[0])!.label) }
  }
  const shown = state.groups.map(g => ({ g, items: shownItems(g.items, visible) })).filter(x => x.items.length)
  const out: ReactNode[] = []
  const placed = new Set<string>()
  const put = (after: (id?: string) => boolean) => loose.forEach(l => { if (!placed.has(l.key) && after(l.after)) { placed.add(l.key); out.push(<Fragment key={l.key}>{l.node}</Fragment>) } })
  put(id => id === undefined)
  for (const { g, items } of shown) {
    out.push(<GroupBox key={g.id} id={g.id} name={groupName(g)} fold={items.length > 1 ? foldOf(g, items) : undefined}>{items.map(id => spot(id, state.size[id] ?? 'large'))}</GroupBox>)
    put(id => id !== undefined && items.includes(id))
  }
  const more = state.more.filter(visible)
  if (more.length || extra) out.push(<GroupBox key="more" id="more" name={extra ? groupName({ id: 'Einstellungen' }) : ''}>
    <RibbonSizeContext.Provider value="large">
      {more.length > 0 && <RibbonMoreMenu>
        {more.map((id, i) => <Fragment key={id}>{i > 0 && byId.get(more[i - 1])!.seg !== byId.get(id)!.seg && <MenuDivider />}{byId.get(id)!.node}</Fragment>)}
      </RibbonMoreMenu>}
      {extra}
    </RibbonSizeContext.Provider>
  </GroupBox>)
  put(() => true)
  return <>{out}</>
}

/** Befehle eines Abschnitts, die ein Bereich über einen Platz ins Menüband legt (RibbonActions). */
export function GroupSection({ slot, area: own, children }: { slot?: Element | null; area?: string; children: ReactNode }) {
  const area = own ?? slot?.closest<HTMLElement>('[data-ribbon-area]')?.dataset.ribbonArea
  const { entries, loose, state } = useRibbonState(area, children, true)
  return <RibbonGroupList entries={entries} loose={loose} state={state} />
}

/** Das Menüband eines Bereichs mit Gruppen. */
export function GroupBar({ area, children, className, wrapClassName }: { area: string; children: ReactNode; className?: string; wrapClassName?: string }) {
  const s = useStyles()
  // Ohne Reiter „Ansicht“ (eigenes Fenster einer Mail) steht der Knopf „Menüband“ hier und öffnet den Dialog selbst
  const editorAction = useContext(RibbonEditorAction)
  const [customize, setCustomize] = useState(false)
  const flat = (usePrefs().prefs.ribbonLabels ?? 'both') !== 'both'
  const { entries, loose, state } = useRibbonState(area, children)
  const bar = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState({ left: false, right: false })
  const check = useCallback(() => {
    const el = bar.current
    if (!el) return
    const left = el.scrollLeft > 2, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setEdge(e => e.left === left && e.right === right ? e : { left, right })
  }, [])
  // Breiten je Stufe einmal messen, wenn sich der Inhalt ändert; beim Ziehen des Fensters nur neu rechnen. Beides läuft vor dem
  // Zeichnen (MutationObserver, ResizeObserver), Zwischenstände sind deshalb nie zu sehen.
  useLayoutEffect(() => {
    const el = bar.current, row = inner.current
    if (!el || !row) return
    let groups: HTMLElement[] = [], widths: number[][] = [], rest = 0
    // Stufen: wie eingestellt, große Befehle klein, Gruppe als Knopf mit Klappe (c), Knopf nur als Symbol (ci); Gruppen mit einem Befehl (i)
    const look = (g: HTMLElement, k: number) => k < 2 ? String(k) : 'fold' in g.dataset ? k === 2 ? 'c' : 'ci' : k === 2 ? '1' : 'i'
    const apply = () => {
      if (el.clientWidth) {
        const level = fitRibbon(widths, el.clientWidth - 8 - rest)
        groups.forEach((g, i) => { const rl = look(g, level[i]); if (g.dataset.rl !== rl) g.dataset.rl = rl })
      }
      check()
    }
    const measure = () => {
      if (!el.clientWidth) return
      // „Mehr“ zuerst in der Liste: wird als Letztes klein
      groups = [...row.querySelectorAll<HTMLElement>('[data-rg]')].sort((a, b) => Number(b.dataset.rg === 'more') - Number(a.dataset.rg === 'more'))
      row.style.minWidth = '0'
      const at = [0, 1, 2, 3].map(k => {
        groups.forEach(g => { g.dataset.rl = look(g, k) })
        const w = groups.map(g => g.getBoundingClientRect().width)
        if (!k) rest = row.getBoundingClientRect().width - w.reduce((a, b) => a + b, 0)
        return w
      })
      row.style.minWidth = ''
      widths = groups.map((_, i) => at.map(w => w[i]))
      apply()
    }
    measure()
    let known = el.clientWidth > 0
    const ro = new ResizeObserver(() => { if (known) apply(); else { known = el.clientWidth > 0; measure() } })
    ro.observe(el)
    const mo = new MutationObserver(measure)
    mo.observe(row, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-size'] })
    let gone = false
    document.fonts?.ready.then(() => { if (!gone) measure() })
    return () => { gone = true; ro.disconnect(); mo.disconnect() }
  }, [check, flat])
  const by = (dir: number) => bar.current?.scrollBy({ left: dir * Math.max(120, bar.current.clientWidth * 0.6) })
  return <div className={mergeClasses(s.wrap, wrapClassName)} data-ribbon-area={area}>
    <div ref={bar} role="toolbar" className={mergeClasses(s.bar, flat && s.barFlat, className)} onScroll={check}>
      <div ref={inner} className={s.inner}><RibbonGroupList entries={entries} loose={loose} state={state} 
        extra={!editorAction && entries.length > 0 && <RibbonDisplayMenu onCustomize={() => setCustomize(true)} />} /></div>
    </div>
    {customize && <RibbonGroupsEditor area={area} tabs={[[t('ribbon|Start'), children]]} onClose={() => setCustomize(false)} />}
    {edge.left && <Button className={s.scroll} style={{ left: 2 }} appearance="subtle" icon={<ChevronLeft20Regular />}
      onClick={() => by(-1)} aria-label={t('Menüband links')} title={t('Menüband links')} />}
    {edge.right && <Button className={s.scroll} style={{ right: 2 }} appearance="subtle" icon={<ChevronRight20Regular />}
      onClick={() => by(1)} aria-label={t('Menüband rechts')} title={t('Menüband rechts')} />}
  </div>
}
