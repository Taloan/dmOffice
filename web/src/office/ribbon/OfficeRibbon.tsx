// [feature:officeribbon]
// Menüband nach layout.ts zeichnen. Das Modul gibt zu jedem Befehl seinen Zustand (Name, Symbol und Farbe kommen aus commands.ts) oder für eigene
// Befehle ein fertiges Element; Reihenfolge, Gruppen, Breiten und das Zusammenklappen bei wenig Platz sind für alle Module gleich.
import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Popover, PopoverSurface, PopoverTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronDown16Regular, MoreHorizontal24Regular } from '@fluentui/react-icons'
import { cloneElement, Fragment, isValidElement, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import { useIsMobile } from '../../shell/mobile'
import { Ribbon, RibbonButton, RibbonDivider } from '../../shell/Ribbon'
import { useParts } from '../doc/parts'
import { useTones } from '../tones.ts'
import { commandLook, groupLook } from './commands.ts'
import { editable, type InText, keepText, useFocusBack, useKeepFocus, useMenuBack } from './focusBack.ts'
import { cmdsOf, CONTEXT, type ContextTab, fold, fontWidth, type Group, isShared, JOIN, joins, type Measure, type Mod, nextTab, officeTabs, openTab, rowsWidth, shownGroups, SIZE_W, type TabId, TEMPLATES_ROOM } from './layout.ts'

/** Zustand eines gemeinsamen Befehls */
export interface CmdState {
  run?: () => void
  /** Umschalter: an oder aus; ohne Angabe ist es keiner */
  on?: boolean
  off?: boolean
  /** Hinter dem Namen, etwa die Tasten: „ (Strg+B)“ */
  hint?: string
  /** Einträge eines Menüs, bei Schriftart und Schriftgröße die Auswahl */
  items?: React.ReactNode
  /** Angezeigter Wert des Auswahlfelds, beim Farbknopf die Farbe an der Schreibmarke */
  value?: string
  /** Farbknopf: Farbe setzen; null ist „keine Farbe“ */
  set?: (c: string | null) => void
  /** Um den fertigen Knopf herum, etwa eine eigene Auswahl oder ein Hinweis */
  wrap?: (button: React.ReactElement) => React.ReactNode
}
/** Was fehlt oder leer ist, entfällt */
export type Cmds = Record<string, CmdState | React.ReactElement | null | undefined | false>
export const hasCmd = (cmds: Cmds) => (id: string): boolean => !!cmds[id]

const useStyles = makeStyles({
  ribbon: { margin: '0 8px 8px', borderBottom: 'none', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow4, overflow: 'hidden' },
  /** Nur für Mausklicks, nicht für die Anordnung */
  all: { display: 'contents' },
  bar: { display: 'flex', alignItems: 'stretch', flex: '1 0 auto', minWidth: '100%' },
  line: { gap: '2px' },
  group: { display: 'flex', flexDirection: 'column', flexShrink: 0 },
  /** Vorlagen: wachsen mit dem Fenster, ihr Inhalt richtet sich nach dem Platz und nicht umgekehrt */
  grow: { width: 0, flexGrow: 1, overflowX: 'clip' },
  /** Als Knopf: Ein langer Name bricht um, statt abgeschnitten zu werden */
  slim: { '& button': { maxWidth: '84px' } },
  items: { display: 'flex', alignItems: 'center', gap: '2px', height: '70px', flexShrink: 0 },
  /** Beide Reihen so breit wie die Gruppe in allen Modulen; fehlen einem Modul Befehle, rücken die übrigen nach und der Rest der Reihe bleibt leer */
  rows: { display: 'grid', flexShrink: 0, boxSizing: 'content-box' },
  name: { fontSize: '11px', lineHeight: '14px', color: tokens.colorNeutralForeground3, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: '2px' },
  /** Farbknopf ohne Text, für den er gilt */
  dim: { display: 'inline-flex', opacity: 0.4 },
  open: { padding: '6px 8px', borderRadius: tokens.borderRadiusXLarge, maxWidth: 'calc(100vw - 16px)', boxSizing: 'border-box', overflowX: 'auto' },
  tab: { minWidth: 0, flexShrink: 0, height: '40px', fontWeight: 600, padding: '0 8px', alignSelf: 'center' },
})

/** Die Befehle einer Gruppe, ohne Rahmen und Namen */
export function GroupItems({ x, cmds }: { x: Group; cmds: Cmds }) {
  const s = useStyles(), tone = useTones(), p = useParts(tone), mobile = useIsMobile()
  const one = (id: string, large: boolean): React.ReactNode => {
    const c = cmds[id]
    if (!c) return null
    if (isValidElement(c)) return <Fragment key={id}>{c}</Fragment>
    const look = commandLook(id), o = c as CmdState
    if (!look) return null
    const label = t(look.label), run = o.run ?? (() => {})
    if (look.kind === 'pick') return <Fragment key={id}>{p.pick(label, o.value ?? '', id === 'size' ? SIZE_W : mobile ? 132 : fontWidth(), o.items, o.off)}</Fragment>
    if (look.kind === 'color') {
      const el = p.color(look.use!, label, look.tone!, o.value, t(look.none!), o.set ?? (() => {}))
      return o.off ? <span key={id} className={s.dim} aria-disabled {...{ inert: '' }}>{el}</span> : <Fragment key={id}>{el}</Fragment>
    }
    const named = (look.short || o.hint) && { title: label + (o.hint ?? ''), 'aria-label': label }
    const button = large ? cloneElement(p.big(t(look.short ?? look.label), look.icon, look.tone ?? null, run, o), named || undefined) : p.button(label + (o.hint ?? ''), look.icon, look.tone, { on: o.on, off: o.off, run })
    return <Fragment key={id}>{o.wrap ? o.wrap(button) : o.items ? p.menu(button, o.items) : button}</Fragment>
  }
  return <>{x.parts.map((part, i) => {
    if (typeof part === 'string') return one(part, true)
    const rows = p.stack(part[0].map(id => one(id, false)), part[1].map(id => one(id, false)))
    return <div key={i} className={s.rows} style={!mobile && isShared(x.id) ? { width: rowsWidth(x.id) + 4 } : undefined}>{rows}</div>
  })}</>
}

/** Zusammengeklappte Gruppe: ein Knopf mit ihrem Namen, die Klappe zeigt ihre Befehle wie sonst */
function Folded({ x, more, cmds, focus, inText }: { x: Group; /** Steht in der Klappe davor, wenn sich zwei Gruppen einen Knopf teilen */ more?: Group; cmds: Cmds; focus: () => void; inText: InText }) {
  const s = useStyles(), tone = useTones(), [open, setOpen] = useState(false), [keys, setKeys] = useState(false)
  const look = groupLook(x.name, cmdsOf(x)), I = look?.icon ?? MoreHorizontal24Regular, back = useFocusBack(open, focus, inText), keep = useKeepFocus(focus, inText)
  // Die Schreibmarke bleibt im Text: Esc schließt auch von dort oder wenn gerade nichts den Fokus hat, und wer weiterschreibt, sieht wieder den ganzen Text
  useEffect(() => {
    if (!open) return
    const on = (e: KeyboardEvent) => {
      if (!inText(e.target as Element) && !(e.key === 'Escape' && e.target === document.body) || ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return
      setOpen(false)
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
    }
    document.addEventListener('keydown', on, true)
    return () => document.removeEventListener('keydown', on, true)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps -- inText fragt nur feste Felder ab
  // Mit der Maus geöffnet bleibt die Schreibmarke im Text, mit der Tastatur geht es in der Klappe weiter
  return <Popover open={open} unstable_disableAutoFocus={!keys} positioning={{ position: 'below', align: 'start', overflowBoundaryPadding: 8 }} onOpenChange={(e, d) => { if (d.open) back.opened(); setKeys((e as React.MouseEvent).detail === 0); setOpen(d.open) }}>
    <PopoverTrigger disableButtonEnhancement><RibbonButton ref={back.button} icon={<I style={look?.tone ? { color: tone[look.tone] } : undefined} />} label={t(x.name)} onMouseDown={keepText(inText)} /></PopoverTrigger>
    <PopoverSurface ref={back.box} className={s.open} aria-label={t(x.name)} onMouseDown={keep.onMouseDown}><div className={s.items} onPointerDownCapture={keep.onPointerDownCapture}>{more && <><GroupItems x={more} cmds={cmds} /><RibbonDivider /></>}<GroupItems x={x} cmds={cmds} /></div></PopoverSurface>
  </Popover>
}

/** Breite eines Knopfs, solange die Gruppe noch nie zusammengeklappt war, und der Trenner zwischen zwei Gruppen */
const SLIM = 84, RULE = 13

/** Zeile der Gruppen am Rechner: misst, was offen und zusammengeklappt gebraucht wird, und klappt nach fold() */
function Bar({ tab, groups, cmds, focus, inText }: { tab: TabId; groups: Group[]; cmds: Cmds; focus: () => void; inText: InText }) {
  const s = useStyles(), menus = useMenuBack(focus, inText), ref = useRef<HTMLDivElement>(null), sizes = useRef(new Map<string, Measure>()), at = (id: string) => tab + ' ' + id, [shut, setShut] = useState('')
  const isShut = (id: string) => shut.split(' ').includes(id), least = (id: string) => groups.find(x => x.id === id)?.room ?? TEMPLATES_ROOM, check = useRef(() => {})
  check.current = () => {
    const bar = ref.current, room = bar?.parentElement
    if (!bar || !room || !groups.length) return
    for (const el of bar.querySelectorAll<HTMLElement>(':scope > [data-group]')) {
      const id = el.dataset.group!, m = sizes.current.get(at(id)) ?? { id, full: 0, slim: SLIM }, w = el.offsetWidth
      // Die Vorlagen füllen den Rest der Zeile: Als Knopf zählt, was der Knopf braucht
      sizes.current.set(at(id), id === 'templates' ? { id, full: least(id), slim: el.dataset.shut ? Math.ceil(el.querySelector('button')?.getBoundingClientRect().width ?? SLIM) : m.slim } : el.dataset.shut ? { ...m, slim: w } : { ...m, full: w })
    }
    const p = getComputedStyle(room), free = room.clientWidth - parseFloat(p.paddingLeft) - parseFloat(p.paddingRight) - (groups.length - 1) * RULE
    const all = groups.map(x => sizes.current.get(at(x.id))!).filter(Boolean), folded = fold(tab, all, free)
    setShut([...folded, ...joins(tab, all, folded, free) ? ['join'] : []].join(' '))
  }
  useLayoutEffect(() => check.current())
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => check.current())
    if (ref.current?.parentElement) ro.observe(ref.current.parentElement)
    return () => ro.disconnect()
  }, [])
  const [first, second] = JOIN.map(id => groups.find(x => x.id === id)), more = isShut('join') && second ? first : undefined
  return <div ref={ref} className={s.bar} {...menus}>{groups.filter(x => x !== more).map((x, i) => {
    const templates = x.id === 'templates', closed = isShut(x.id), strip = templates && cmdsOf(x).length === 1
    return <Fragment key={x.id}>
      {i > 0 && <RibbonDivider />}
      <div className={mergeClasses(s.group, templates && s.grow, templates && closed && s.slim)} style={templates ? { minWidth: closed ? 'min-content' : least(x.id) } : undefined} data-group={x.id} data-shut={closed || undefined} role="group" aria-label={t(x.name)}>
        {/* Eine einzelne Leiste mit Vorlagen (../Gallery) wird bei wenig Platz selbst zum Knopf */}
        <div className={s.items}>{closed && !strip ? <Folded x={x} more={x === second ? more : undefined} cmds={cmds} focus={focus} inText={inText} /> : <GroupItems x={x} cmds={cmds} />}</div>
        <span className={s.name} aria-hidden>{closed ? '\u00a0' : t(x.name)}</span>
      </div>
    </Fragment>
  })}</div>
}

/** Auswahl des Reiters auf dem Handy */
function TabMenu({ tabs, now, onTab, focus, inText }: { tabs: [TabId, string][]; now: TabId; onTab: (x: TabId) => void; focus: () => void; inText: InText }) {
  const s = useStyles(), [open, setOpen] = useState(false), back = useFocusBack(open, focus, inText), name = t(tabs.find(x => x[0] === now)?.[1] ?? 'ribbon|Start')
  return <Menu open={open} onOpenChange={(_, d) => { if (d.open) back.opened(); setOpen(d.open) }}>
    <MenuTrigger disableButtonEnhancement><Button ref={back.button} appearance="subtle" className={s.tab} aria-label={`${t('office|Reiter')}: ${name}`} icon={<ChevronDown16Regular />} iconPosition="after" onMouseDown={keepText(inText)}>{name}</Button></MenuTrigger>
    <MenuPopover><MenuList>{tabs.map(([k, label]) => <MenuItem key={k} onClick={() => onTab(k)}>{t(label)}</MenuItem>)}</MenuList></MenuPopover>
  </Menu>
}

/**
 * Menüband eines Moduls. Die Reiter stehen am Rechner in der Kopfzeile (RibbonTabs mit officeTabs()), auf dem Handy als Auswahl vor den Befehlen.
 * context: Reiter zur Auswahl, etwa „table“, solange die Schreibmarke in einer Tabelle steht. focus: zurück an die Schreibmarke oder Auswahl des Moduls.
 * inText: Felder, in denen das Modul schreibt; ohne Angabe jeder bearbeitbare Text.
 */
export function OfficeRibbon({ mod, tab, onTab, cmds, context, focus, inText = editable }: { mod: Mod; tab: TabId; onTab: (x: TabId) => void; cmds: Cmds; context?: ContextTab[]; focus: () => void; inText?: InText }) {
  const s = useStyles(), mobile = useIsMobile(), menus = useMenuBack(focus, inText), keep = useKeepFocus(focus, inText), has = hasCmd(cmds), tabs = officeTabs(mod, has, context), now = openTab(tabs, tab)
  const groups = shownGroups(mod, now, has, mobile), fixed = useRef<TabId>('start'), next = nextTab(mod, tab, fixed.current, context)
  if (!(CONTEXT[mod] as TabId[]).includes(tab)) fixed.current = tab
  // Ist die Auswahl eines Reiters aufgehoben, geht es im Reiter davor weiter, in allen Modulen gleich
  useLayoutEffect(() => { if (next !== tab) onTab(next) })
  if (!mobile) return <div key="wide" className={s.all} {...keep}><Ribbon wrapClassName={s.ribbon}><Bar tab={now} groups={groups} cmds={cmds} focus={focus} inText={inText} /></Ribbon></div>
  // Eine Zeile als Ganzes: Ändert sich ihre Breite mit dem Reiter, prüft das Menüband seine Pfeile neu
  return <div key="phone" className={s.all} {...keep}><Ribbon wrapClassName={s.ribbon}><div className={mergeClasses(s.bar, s.line)}>
    <TabMenu tabs={tabs} now={now} onTab={onTab} focus={focus} inText={inText} />
    {groups.map(x => <Fragment key={x.id}><RibbonDivider /><div role="group" aria-label={t(x.name)} style={{ display: 'contents' }} {...menus}><GroupItems x={x} cmds={cmds} /></div></Fragment>)}
  </div></Ribbon></div>
}
// [/feature:officeribbon]
