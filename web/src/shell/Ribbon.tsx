import { Button, Menu, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronLeft20Regular, ChevronRight20Regular, ChevronUp16Regular, Eye20Regular, MoreHorizontal20Regular, Navigation20Regular, Pin16Regular, SlideText20Regular } from '@fluentui/react-icons'
import { Children, createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { featureOn } from '../api' // [feature:ribboncustom]
import { MenuDivider } from '@fluentui/react-components' // [feature:ribboncustom]
import { CustomizableRibbon, RibbonArea, RibbonEditorAction, RibbonEditorHost, type RibbonEditorTabs } from './RibbonCustomization' // [feature:ribboncustom]
import { GroupBar, GroupButton, GroupRule, GroupSection, RibbonSizeContext, useRibbonGroups } from './RibbonGroups' // [feature:ribbongroups]
import { usePrefs } from '../prefs'
import { useIsMobile } from './mobile'
import { InRibbonMenu } from './RibbonCommands'

// Menueband wie in Office: Symbol oben, Beschriftung darunter (bis zu zwei Zeilen), Gruppen mit Trennstrich.
// Bricht nicht um - wird es zu eng, schieben Pfeile links/rechts die Leiste weiter (wie "Scrollband rechts" in Outlook).

const useStyles = makeStyles({
  wrap: { position: 'relative', flexShrink: 0, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  ribbon: {
    display: 'flex', alignItems: 'stretch', gap: '2px', padding: '4px 8px', overflowX: 'auto', overflowY: 'hidden',
    scrollbarWidth: 'none', scrollBehavior: 'smooth',
  },
  scroll: {
    position: 'absolute', top: '4px', bottom: '4px', width: '22px', minWidth: '22px', padding: 0, zIndex: 1,
    backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow4,
  },
  // Fingerbreit, die Leiste lässt sich dort auch wischen
  scrollTouch: { width: '36px', minWidth: '36px' },
  button: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', gap: '3px',
    // Höhe bleibt 70 px: Rahmen 2 + Abstand 5/3 + Symbol 24 + Lücke 3 + zwei Zeilen Text 32 - sonst kürzt der Browser schon die erste Zeile („Angaben…“)
    minWidth: '56px', maxWidth: '112px', height: '70px', padding: '5px 6px 3px', flexShrink: 0,
  },
  // Nur Symbole: kleiner, quadratisch; nur Text: eine Zeile
  iconsOnly: { minWidth: '40px', maxWidth: '40px', height: '40px', padding: '8px', justifyContent: 'center' },
  textOnly: { height: '32px', maxWidth: 'none', padding: '4px 10px', justifyContent: 'center', '& span': { whiteSpace: 'nowrap', display: 'block' } },
  icon: { fontSize: '24px', height: '24px', display: 'inline-flex', alignItems: 'center', '& svg': { width: '24px', height: '24px' } },
  label: {
    fontSize: '12px', lineHeight: '16px', fontWeight: 400, textAlign: 'center', whiteSpace: 'normal', overflowWrap: 'anywhere', hyphens: 'auto',
    // Bis zwei Zeilen mit Wortumbruch, erst danach gekürzt (voller Text im title); nicht schrumpfen lassen
    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', flexShrink: 0, maxHeight: '32px',
  },
  oneLine: { WebkitLineClamp: 1, maxHeight: '16px' },
  sub: { fontSize: '11px', lineHeight: '14px', color: tokens.colorBrandForeground1, whiteSpace: 'nowrap', flexShrink: 0 },
  divider: { width: '1px', margin: '8px 6px', backgroundColor: tokens.colorNeutralStroke2, flexShrink: 0 },
  tabs: { display: 'flex', gap: '2px', padding: '4px 10px 0', flexShrink: 0 },
  tab: {
    border: 'none', background: 'transparent', color: tokens.colorNeutralForeground2, fontFamily: 'inherit', fontSize: '13px',
    padding: '6px 10px 5px', cursor: 'pointer', position: 'relative', borderRadius: tokens.borderRadiusMedium,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover, color: tokens.colorNeutralForeground1 },
  },
  tabOn: {
    color: tokens.colorNeutralForeground1, fontWeight: 600,
    '::after': { content: '""', position: 'absolute', left: '10px', right: '10px', bottom: 0, height: '2px', borderRadius: '1px', backgroundColor: tokens.colorBrandBackground },
  },
  pressed: { backgroundColor: tokens.colorNeutralBackground1Selected },
  // Handy: eine Zeile - Menue-Knopf, Symbolleiste (wischbar), Umschalter Start/Ansicht
  mobileRow: { display: 'flex', alignItems: 'center', minWidth: 0, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, paddingLeft: '4px' },
  mobileWrap: { flex: 1, minWidth: 0, borderBottom: 'none' },
  mobileRibbon: { padding: '4px 2px' },
  mobileDivider: { margin: '10px 2px' },
  // Menueband nur beim Darueberfahren: schwebt ueber dem Inhalt, statt ihn zu verschieben
  frame: { position: 'relative', flexShrink: 0, zIndex: 5 },
  floating: { position: 'absolute', left: 0, right: 0, top: '100%', backgroundColor: tokens.colorNeutralBackground2, boxShadow: tokens.shadow16 },
  pin: { minWidth: 0, marginRight: '6px' },
})

/**
 * Reiterzeile und Menueband; je Bereich einstellbar wie in Office: immer anzeigen oder nur, wenn die Maus darueber ist
 * (oder ein Reiter angeklickt wird). Doppelklick auf einen Reiter schaltet um.
 */
export function RibbonFrame({ area, tabs, children,
  editorTabs, // [feature:ribboncustom]
}: {
  area: string; tabs: React.ReactNode; children: React.ReactNode
  editorTabs?: RibbonEditorTabs // [feature:ribboncustom]
}) {
  const s = useStyles()
  const { prefs, update } = usePrefs()
  const hide = !!prefs.ribbonHide?.[area]
  const [peek, setPeek] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // Eingeblendet schließt das Menüband nach der Mausposition, nicht nach mouseleave: In dmOffice Desktop (WebView2) kam
  // mouseleave auf dem Weg vom Reiter zu den Knöpfen, obwohl die Maus über dem Menüband war. Offene Menüs (Portal) zählen als drinnen.
  const frameRef = useRef<HTMLDivElement>(null)
  const floatRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!hide || !peek) return
    const within = (el: HTMLElement | null, x: number, y: number) => {
      if (!el) return false
      const r = el.getBoundingClientRect()
      return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4
    }
    const onMove = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null
      const inside = within(frameRef.current, e.clientX, e.clientY) || within(floatRef.current, e.clientX, e.clientY)
        || !!(target && (frameRef.current?.contains(target) || target.closest('[data-portal-node]')))
      if (inside) { window.clearTimeout(timer.current); timer.current = undefined }
      else if (timer.current === undefined) timer.current = window.setTimeout(() => { timer.current = undefined; setPeek(false) }, 300)
    }
    document.addEventListener('pointermove', onMove, true)
    return () => document.removeEventListener('pointermove', onMove, true)
  }, [hide, peek])
  const setHide = (v: boolean) => { setPeek(false); update({ ribbonHide: { ...prefs.ribbonHide, [area]: v } }) }
  const onTab = (e: React.MouseEvent) => !!(e.target as HTMLElement).closest('[role=tab]')
  const label = hide ? t('Menüband immer anzeigen') : t('Menüband nur beim Darüberfahren anzeigen')
  return (
    <div className={s.frame} ref={frameRef}
      onMouseEnter={() => { window.clearTimeout(timer.current); timer.current = undefined; if (hide) setPeek(true) }}
      onClick={e => { if (hide && onTab(e)) setPeek(true) }}
      onDoubleClick={e => { if (onTab(e)) setHide(!hide) }}>
      <div style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>{tabs}</div>
        <Tooltip content={label} relationship="label">
          <Button className={s.pin} size="small" appearance="subtle" icon={hide ? <Pin16Regular /> : <ChevronUp16Regular />} onClick={() => setHide(!hide)} />
        </Tooltip>
      </div>
      {/* [feature:ribboncustom] */}
      <RibbonArea.Provider value={area}>
      <RibbonEditorHost area={area} tabs={featureOn('ribboncustom') ? editorTabs : undefined}>
      {/* [/feature:ribboncustom] */}
      {(!hide || peek) && <div ref={floatRef} className={hide ? s.floating : undefined}>{children}</div>}
      {/* [feature:ribboncustom] */}
      </RibbonEditorHost>
      </RibbonArea.Provider>
      {/* [/feature:ribboncustom] */}
    </div>
  )
}

// [feature:ribbongroups]
export function Ribbon(props: React.ComponentProps<typeof PlainRibbon>) {
  const area = useContext(RibbonArea)
  const grouped = useRibbonGroups()
  return area && grouped ? <GroupBar area={area} {...props} /> : <PlainRibbon {...props} />
}
function PlainRibbon({ children, className, wrapClassName }: { children: React.ReactNode; className?: string; wrapClassName?: string }) {
// [feature:ribbongroups:else]
// export function Ribbon({ children, className, wrapClassName }: { children: React.ReactNode; className?: string; wrapClassName?: string }) {
// [/feature:ribbongroups]
  const s = useStyles()
  const mobile = useIsMobile()
  const area = useContext(RibbonArea) // [feature:ribboncustom]
  const editorAction = useContext(RibbonEditorAction) // [feature:ribboncustom]
  const bar = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState({ left: false, right: false })
  const check = useCallback(() => {
    const el = bar.current
    if (!el) return
    setEdge({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 })
  }, [])
  useEffect(() => {
    const el = bar.current
    if (!el) return
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [check])
  const by = (dir: number) => bar.current?.scrollBy({ left: dir * Math.max(120, bar.current.clientWidth * 0.6) })
  return (
    <div className={mergeClasses(s.wrap, wrapClassName)}>
      <div ref={bar} role="toolbar" className={mergeClasses(s.ribbon, mobile && s.mobileRibbon, className)} onScroll={check}>
        {/* [feature:ribboncustom] */}
        {area && featureOn('ribboncustom') ? <CustomizableRibbon area={area} fallbackMenu={editorAction ? undefined : onCustomize => <RibbonDisplayMenu onCustomize={onCustomize} />}>{children}</CustomizableRibbon> : children}
        {/* [feature:ribboncustom:else] */}
        {/* {children} */}
        {/* [/feature:ribboncustom] */}
      </div>
      {edge.left && <Button className={mergeClasses(s.scroll, mobile && s.scrollTouch)} style={{ left: 2 }} appearance="subtle" icon={<ChevronLeft20Regular />}
        onClick={() => by(-1)} aria-label={t('Menüband links')} title={t('Menüband links')} />}
      {edge.right && <Button className={mergeClasses(s.scroll, mobile && s.scrollTouch)} style={{ right: 2 }} appearance="subtle" icon={<ChevronRight20Regular />}
        onClick={() => by(1)} aria-label={t('Menüband rechts')} title={t('Menüband rechts')} />}
    </div>
  )
}

/** Reiter ueber dem Menueband (Start, Ansicht) wie in Office. */
export function RibbonTabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  const s = useStyles()
  return (
    <div className={s.tabs} role="tablist">
      {tabs.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} className={mergeClasses(s.tab, value === k && s.tabOn)} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  )
}

/**
 * Kopf eines Bereichs wie bei den Mails: Reiter "Start" und "Ansicht", darunter das Menueband.
 * Der gewaehlte Reiter gilt je Bereich bis zum Neuladen; danach steht wieder "Start" da, wo die Knoepfe zum Arbeiten liegen.
 */
const shownTabs = new Map<string, 'start' | 'view'>()

export function RibbonHeader({ area, start, view, before, after, onMenu, viewBelow, startHidden }: {
  area: string; start: React.ReactNode; view: React.ReactNode; before?: React.ReactNode; after?: React.ReactNode
  /** Handy: Knopf links, der die Navigationsspalte aufklappt */
  onMenu?: () => void
  /** Zeile unter dem Menüband im Reiter „Ansicht“ (etwa Filter); klappt mit dem Menüband ein */
  viewBelow?: React.ReactNode
  /** „Start“ hätte keine Knöpfe: nur „Ansicht“ zeigen. start bleibt unsichtbar eingehängt (Ziel für RibbonActions). */
  startHidden?: boolean
}) {
  const [tabState, setTabState] = useState<'start' | 'view'>(() => shownTabs.get(area) ?? 'start')
  const tab = startHidden ? 'view' : tabState
  // Auch im Reiter „Ansicht“ eingehängt lassen: Fiele das Ziel weg, hängten manche Seiten ihre RibbonActions aus. Die Zählung stünde dann
  // auf 0, und „Start“ verschwände, obwohl die Seite Knöpfe hat
  const parked = startHidden !== undefined && tab === 'view' ? <div style={{ display: 'none' }}>{start}</div> : null
  const setTab = (v: 'start' | 'view') => { shownTabs.set(area, v); setTabState(v) }
  const mobile = useIsMobile()
  const editorTabs: RibbonEditorTabs = [[t('ribbon|Start'), start], [t('Ansicht'), view]] // [feature:ribboncustom]
  const below = tab === 'view' && viewBelow ? viewBelow : null
  if (mobile) return (
    <>
      <MobileRibbonRow onMenu={onMenu} view={tab === 'view'} onView={() => setTab(tab === 'view' ? 'start' : 'view')}
        before={before} after={after}
        area={area} editorTabs={editorTabs} // [feature:ribboncustom]
      >
        {tab === 'view' ? view : start}
        {/* [feature:ribboncustom] */}
        {tab === 'view' && featureOn('ribboncustom') && <RibbonDisplayMenu />}
        {/* [/feature:ribboncustom] */}
      </MobileRibbonRow>
      {below}
      {parked}
    </>
  )
  return (
    <RibbonFrame area={area}
      editorTabs={editorTabs} // [feature:ribboncustom]
      tabs={
      <div style={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
        {before}
        <div style={{ flex: 1, minWidth: 0 }}>
          <RibbonTabs tabs={startHidden ? [['view', t('Ansicht')]] : [['start', t('ribbon|Start')], ['view', t('Ansicht')]]} value={tab}
            onChange={v => setTab(v as 'start' | 'view')} />
        </div>
        {after}
      </div>}>
      <Ribbon>{tab === 'view' ? <>{view && <>{view}<RibbonDivider /></>}<RibbonDisplayMenu /></> : start}</Ribbon>
      {below}
      {parked}
    </RibbonFrame>
  )
}

/**
 * Menueband auf dem Handy: eine Zeile mit Menue-Knopf (Navigationsspalte), den Knoepfen nur als Symbol
 * (seitlich wischbar) und rechts dem Umschalter zwischen Start und Ansicht.
 */
export function MobileRibbonRow({ onMenu, view, onView, before, after, children,
  area, editorTabs, // [feature:ribboncustom]
}: {
  area?: string; editorTabs?: RibbonEditorTabs // [feature:ribboncustom]
  onMenu?: () => void; view?: boolean; onView?: () => void; before?: React.ReactNode; after?: React.ReactNode; children: React.ReactNode
}) {
  const s = useStyles()
  return (
    <div className={s.mobileRow}>
      {onMenu && <Button appearance="subtle" icon={<Navigation20Regular />} onClick={onMenu} aria-label={t('Ordnerbereich')} title={t('Ordnerbereich')} />}
      {before}
      {/* [feature:ribboncustom] */}
      <RibbonArea.Provider value={area}>
      <RibbonEditorHost area={area} tabs={featureOn('ribboncustom') ? editorTabs : undefined}>
      {/* [/feature:ribboncustom] */}
      <Ribbon wrapClassName={s.mobileWrap}>{children}</Ribbon>
      {/* [feature:ribboncustom] */}
      </RibbonEditorHost>
      </RibbonArea.Provider>
      {/* [/feature:ribboncustom] */}
      {after}
      {onView && <Button appearance={view ? 'primary' : 'subtle'} icon={<Eye20Regular />} onClick={onView}
        aria-label={t('Ansicht')} title={t('Ansicht')} aria-pressed={view} style={{ marginRight: 4 }} />}
    </div>
  )
}

/**
 * Navigationsbereich links ein-/ausblenden, je Bereich gespeichert.
 * Auf dem Handy klappt er nur voruebergehend auf (dritter Wert schliesst ihn wieder).
 */
export function useSidePane(area: string): [boolean, () => void, () => void] {
  const { prefs, update } = usePrefs()
  const mobile = useIsMobile()
  const [drawer, setDrawer] = useState(false)
  useEffect(() => { if (!mobile) setDrawer(false) }, [mobile])
  if (mobile) return [drawer, () => setDrawer(o => !o), () => setDrawer(false)]
  const on = prefs.sidePane?.[area] ?? true
  return [on, () => update({ sidePane: { ...prefs.sidePane, [area]: !on } }), () => {}]
}

/** Menueband: Symbole und Text, nur Symbole oder nur Text - fuer alle Bereiche gleich. */
export function RibbonDisplayMenu({
  onCustomize, // [feature:ribboncustom]
}: { onCustomize?: () => void } = {}) {
  const { prefs, update } = usePrefs()
  const editorAction = useContext(RibbonEditorAction) // [feature:ribboncustom]
  const customize = onCustomize ?? editorAction // [feature:ribboncustom]
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><RibbonButton icon={<SlideText20Regular />} label={t('Menüband')} /></MenuTrigger>
      <MenuPopover>
        <MenuList checkedValues={{ labels: [prefs.ribbonLabels ?? 'both'] }} onCheckedValueChange={(_, d) => update({ ribbonLabels: d.checkedItems[0] as any })}>
          <MenuItemRadio name="labels" value="both">{t('Symbole und Text')}</MenuItemRadio>
          <MenuItemRadio name="labels" value="icons">{t('Nur Symbole')}</MenuItemRadio>
          <MenuItemRadio name="labels" value="text">{t('Nur Text')}</MenuItemRadio>
          {/* [feature:ribboncustom] */}
          {customize && <><MenuDivider /><MenuItem onClick={customize}>{t('Menüband anpassen')}</MenuItem></>}
          {/* [/feature:ribboncustom] */}
        </MenuList>
      </MenuPopover>
    </Menu>
  )
}

export function RibbonDivider() {
  const s = useStyles()
  const mobile = useIsMobile()
  if (useContext(RibbonSizeContext)) return <GroupRule /> // [feature:ribbongroups]
  return <div className={mergeClasses(s.divider, mobile && s.mobileDivider)} role="separator" />
}

/**
 * Leichte Farbakzente fuer die haeufigen Knoepfe - wie in Outlook, damit man sie schneller findet.
 * Nach dem Symbol (Name ohne Groesse/Variante); alles andere bleibt neutral.
 */
const tints: Record<string, string> = {
  Archive: '#1F9E77', ShieldCheckmark: '#1F9E77', CheckmarkCircle: '#1F9E77',
  ShieldError: '#D13438', Flag: '#D13438', Note: '#D69A1E',
  FolderArrowRight: '#D69A1E', FolderOpen: '#D69A1E', FolderAdd: '#D69A1E', Star: '#D69A1E', Broom: '#D69A1E',
  ArrowReply: '#8B5CF6', ArrowReplyAll: '#8B5CF6',
  ArrowForward: '#2F7FD9', MailRead: '#2F7FD9', MailUnread: '#2F7FD9', Mail: '#2F7FD9', ArrowSync: '#2F7FD9',
  ArrowDownload: '#2F7FD9', ArrowUpload: '#2F7FD9', ArrowImport: '#2F7FD9', ArrowExport: '#2F7FD9',
  Clock: '#0E9AA7', CalendarAdd: '#0E9AA7', CalendarToday: '#0E9AA7', CalendarLtr: '#0E9AA7', ArrowReset: '#0E9AA7',
  Tag: '#E2782E', Rss: '#E2782E',
}
const tintOf = (icon: JSX.Element) => {
  const name: string | undefined = (icon.type as any)?.displayName
  return name ? tints[name.replace(/\d+(Regular|Filled)$/, '')] : undefined
}

type Props = Omit<React.ComponentProps<typeof Button>, 'icon' | 'children'> & {
  icon: JSX.Element
  label: string
  primary?: boolean
  /** Umschalter, der gerade an ist */
  pressed?: boolean
  /** Kleine zweite Zeile unter der Beschriftung (etwa ein Datum); die Beschriftung bleibt dann einzeilig */
  sub?: string
  /** Frühere Beschriftungen desselben Befehls: Gespeicherte Anpassungen des Menübands gelten weiter */
  previousLabels?: string[]
}

/** Ein Knopf im Menueband. Mit forwardRef, damit er als Ausloeser eines Menues dienen kann. */
export const RibbonButton = forwardRef<HTMLButtonElement, Props>(function RibbonButton({ icon, label, primary, pressed, sub, previousLabels: _, className, ...rest }, ref) {
  const s = useStyles()
  // Auf dem Handy immer nur Symbole - die Beschriftung steht im Tooltip/title
  const mobile = useIsMobile()
  const labels = usePrefs().prefs.ribbonLabels ?? 'both'
  const mode = mobile ? 'icons' : labels
  const inMenu = useContext(InRibbonMenu)
  const size = useContext(RibbonSizeContext) // [feature:ribbongroups]
  if (inMenu) return <MenuItem {...(rest as React.ComponentProps<typeof MenuItem>)} ref={ref as React.Ref<HTMLDivElement>}
    className={className} icon={icon} subText={sub}>{label}</MenuItem>
  // [feature:ribbongroups]
  if (size && mode === 'both') return <GroupButton ref={ref} {...rest} size={size} icon={icon} label={label} sub={sub} pressed={pressed} primary={primary}
    tint={!primary && !rest.disabled ? tintOf(icon) : undefined} className={className} />
  // [/feature:ribbongroups]
  return (
    <Button ref={ref} appearance={primary ? 'primary' : 'subtle'} className={mergeClasses(s.button, mode === 'icons' && s.iconsOnly, mode === 'text' && s.textOnly, pressed && s.pressed, className)} aria-pressed={pressed} {...(rest as any)} title={rest.title ?? label}>
      {mode !== 'text' && <span className={s.icon} style={!primary && !rest.disabled && tintOf(icon) ? { color: tintOf(icon) } : undefined}>{icon}</span>}
      {mode === 'both' && sub ? <><span className={mergeClasses(s.label, s.oneLine)}>{label}</span><span className={s.sub}>{sub}</span></>
        : mode !== 'icons' && <span className={s.label}>{sub ? `${label} · ${sub}` : label}</span>}
    </Button>
  )
})

export function RibbonMoreMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  if (!Children.count(children)) return null
  return <Menu open={open} onOpenChange={(_, data) => setOpen(data.open)}
    surfaceMotion={{ children: (Motion, props) => <Motion {...props} unmountOnExit={false} /> }}>
    <MenuTrigger disableButtonEnhancement><RibbonButton icon={<MoreHorizontal20Regular />} label={t('Mehr')} /></MenuTrigger>
    {/* Custom dates and follow-up dialogs must stay mounted when their parent menu closes. */}
    <MenuPopover style={{ display: open ? undefined : 'none', maxHeight: '70vh', overflowY: 'auto' }}>
      <MenuList><InRibbonMenu.Provider value>{children}</InRibbonMenu.Provider></MenuList>
    </MenuPopover>
  </Menu>
}

/**
 * Knöpfe eines Abschnitts im Menüband (Reiter „Start“): Der Bereich legt `<div ref={setSlot} style={{ display: 'contents' }} />`
 * ins Band und stellt das Element über RibbonSlot bereit; die Seite des Abschnitts zeigt ihre Aktionen mit <RibbonActions>.
 * Aktionen gehören immer ins Menüband, nie als Knopfleiste in den Inhalt.
 */
export const RibbonSlot = createContext<HTMLElement | null>(null)
/** Zählt, wie viele RibbonActions gerade eingehängt sind (Einstellungen: leeren Reiter „Start“ nicht zeigen). */
export const RibbonSlotUse = createContext<((delta: number) => void) | null>(null)
export function RibbonActions({ children }: { children: React.ReactNode }) {
  const el = useContext(RibbonSlot)
  const use = useContext(RibbonSlotUse)
  const grouped = useRibbonGroups() // [feature:ribbongroups]
  useEffect(() => { if (!use) return; use(1); return () => use(-1) }, [use])
  if (el && grouped) return createPortal(<GroupSection slot={el}>{children}</GroupSection>, el) // [feature:ribbongroups]
  return el ? createPortal(<>{children}<RibbonDivider /></>, el) : null
}

/** Wie RibbonSlot/RibbonActions, aber für den Reiter „Ansicht“ (Anzeige-Schalter eines Abschnitts). */
export const RibbonViewSlot = createContext<HTMLElement | null>(null)
export function RibbonViewActions({ children }: { children: React.ReactNode }) {
  const el = useContext(RibbonViewSlot)
  const grouped = useRibbonGroups() // [feature:ribbongroups]
  if (el && grouped) return createPortal(<GroupSection slot={el}>{children}</GroupSection>, el) // [feature:ribbongroups]
  return el ? createPortal(<>{children}<RibbonDivider /></>, el) : null
}

// [feature:ribbongroups]
/** Eigener Platz eines Bereichs im Menüband (createPortal in `slot`): teilt die Befehle wie RibbonActions in Gruppen ein; `area` nennt eine eigene Tabelle. */
export function RibbonSection({ slot, area, divider, children }: { slot?: Element | null; area?: string; divider?: boolean; children: React.ReactNode }) {
  return useRibbonGroups() ? <GroupSection slot={slot} area={area}>{children}</GroupSection> : <>{children}{divider && <RibbonDivider />}</>
}
// [/feature:ribbongroups]
