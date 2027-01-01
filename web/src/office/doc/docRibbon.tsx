// [feature:officeribbon]
// Menüband des Dokuments mit den Reitern aller Office-Module. Die Befehle beschreibt DmDocEditor.tsx (groups); hier kommen sie an ihren Platz
// (docPlaces.ts, ../ribbon/layout.ts). Dazu die Reiter zur Auswahl (Kopf- und Fußzeile, Tabelle, Bild, Diagramm, SmartArt) und der Reiter „Ansicht“.
import { MenuItem, makeStyles } from '@fluentui/react-components'
import { ArrowTurnRight24Regular, ColumnTripleEdit24Regular, DocumentOnePage24Regular, TableCalculator20Regular, TableDeleteColumn20Regular, TableDeleteRow20Regular, TableDismiss24Regular, TableStackAbove20Regular, TableStackBelow20Regular, TableStackLeft20Regular, TableStackRight20Regular, TextEditStyle24Regular, type FluentIcon } from '@fluentui/react-icons'
import { NodeSelection, type Command, type EditorState } from 'prosemirror-state'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, isInTable, setCellAttr } from 'prosemirror-tables'
import { cloneElement, Fragment, type ReactElement, type ReactNode, useEffect } from 'react'
import { flushSync } from 'react-dom'
import { t } from '../../i18n'
import { askText } from '../../shell/context'
import { Strip, Tile } from '../Gallery'
import { commandLook } from '../ribbon/commands.ts'
import { type ContextTab, groupsOf, officeTabs, openTab, type TabId } from '../ribbon/layout.ts'
import { type Cmds, type CmdState, hasCmd, OfficeRibbon } from '../ribbon/OfficeRibbon'
import { OfficeTabs } from '../ribbon/OfficeTabs'
import { keyHint } from '../ribbon/menu'
import { type BlockStyle, setImage } from './commands.ts'
import { APART, commandsIn, ELSEWHERE, intoComment, KEYS, type Note, PLACES, WHOLE, zoomSteps } from './docPlaces.ts'
import { WithPaste } from './WithPaste'
import { WithPictures } from '../PictureSource'
import type { Tone } from './look.ts'
import { RibbonButton } from '../../shell/Ribbon'
import { keepFocus, type useParts } from './parts'

type Parts = ReturnType<typeof useParts<Tone>>
const notes = new WeakMap<ReactElement, Note>()
const noted = (el: JSX.Element, n: Note) => { notes.set(el, n); return el }
/** Dieselben Bausteine; sie merken sich zu jedem Element, womit es gezeichnet wurde */
export const describe = (p: Parts): Parts => ({
  ...p,
  button: (label, icon, tone, o = {}) => noted(p.button(label, icon, tone, o), { label, icon, tone, ...o }),
  big: (label, icon, tone, run, o = {}) => noted(p.big(label, icon, tone, run, o), { label, icon, tone, run, ...o }),
  menu: (trigger, items) => { const n = notes.get(trigger), el = p.menu(trigger, items); return n ? noted(el, { ...n, items }) : el },
  bigMenu: (label, icon, tone, items, off = false) => noted(p.bigMenu(label, icon, tone, items, off), { label, icon, tone, items, off }),
  color: (use, label, tone, value, none, set) => noted(p.color(use, label, tone, value, none, set), { label, tone, value, set }),
  pick: (label, value, width, items, off = false) => noted(p.pick(label, value, width, items, off), { label, value, items, off }),
})

/** Plätze, an denen ein großer Knopf steht */
const LARGE = new Set(Object.keys(PLACES).map(x => PLACES[x]).filter(id => (['start', 'insert', 'layout', 'own', 'review', 'view'] as TabId[]).some(x => groupsOf('doc', x).some(g => g.parts.includes(id)))))

/** Bausteine aus ELEMENTS (docPlaces.ts) */
const OWN = new Map<unknown, string>()

/** Die Befehle aus den Gruppen des Editors an ihren Plätzen. Was keinen Platz hat, steht unter „rest“ und bleibt so erreichbar. */
function placed(groups: Record<string, ReactNode>, p: Parts): Cmds {
  const cmds: Cmds = {}, rest: ReactElement[] = [], ids = new Map(Object.keys(PLACES).map(k => [t(k), PLACES[k]])), gone = new Set(ELSEWHERE.map(x => t(x)))
  for (const [key, node] of Object.entries(groups)) {
    if (!node || APART.includes(key)) continue
    if (WHOLE[key]) { cmds[WHOLE[key]] = <>{node}</>; continue }
    for (const f of commandsIn(node, el => notes.get(el))) {
      const id = ids.get(f.label) ?? OWN.get(f.el.type), n = f.note
      if (!id || cmds[id]) { if (!gone.has(f.label)) rest.push(f.el); continue }
      const wrap = f.into && ((x: ReactElement) => cloneElement(f.into!, undefined, x))
      if (n && commandLook(id)) cmds[id] = { run: n.run, on: n.on, off: n.off, items: n.items, value: n.value, set: n.set, hint: keyHint(KEYS[id]), wrap } satisfies CmdState
      else if (n?.icon && n.run && LARGE.has(id)) { const x = p.big(n.label, n.icon, n.tone as Tone, n.run, { on: n.on, off: n.off }); cmds[id] = wrap ? wrap(x) : x }
      else cmds[id] = f.el
    }
  }
  if (rest.length) cmds.rest = <>{rest.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>
  return cmds
}

const useStyles = makeStyles({
  tile: { textAlign: 'left', whiteSpace: 'nowrap', textOverflow: 'ellipsis', padding: '0 6px', width: '100%', height: '30px', lineHeight: '28px' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px', marginTop: '10px', '@media (max-width: 767px)': { gap: '8px', '& [data-tile]': { height: '44px', lineHeight: '42px' } } },
})
export type Kinds = [BlockStyle, string, React.CSSProperties][]
/** Die Formate des Dokuments als Leiste, solange es keine Formatvorlagen der Datei gibt */
function KindStrip({ kinds, now, color, set, onClosed }: { kinds: Kinds; now: BlockStyle; color: string; set: (k: BlockStyle) => void; onClosed: () => void }) {
  const s = useStyles()
  // Kacheln sind immer hell, die Überschriften darin wie auf dem Blatt
  const tile = ([k, label, css]: Kinds[number], close?: (then: () => void) => void) => <Tile key={k} label={label} on={k === now} className={s.tile} style={{ ...css, color: css.color ? '#1565C0' : '#000', fontSize: Math.min(15, Number(css.fontSize ?? 13)) }} onClick={() => { const go = () => set(k); if (close) close(go); else go() }}>{label}</Tile>
  const front = (n: number) => { const list = kinds.slice(0, n), here = kinds.find(x => x[0] === now); if (here && !list.includes(here)) list[list.length - 1] = here; return list }
  return <Strip title={t('Formatvorlagen')} short={t('office|Vorlagen')} icon={<TextEditStyle24Regular style={{ color }} />} tile={112} cols={[2, 3, 4]} width={300} onClosed={onClosed} tiles={n => front(2 * n).map(x => tile(x))}>
    {close => <div className={s.grid}>{kinds.map(x => tile(x, close))}</div>}
  </Strip>
}

/** Beginnt die Arbeit an einer Kopf- oder Fußzeile, zeigt das Menüband ihren Reiter */
function Entered({ go }: { go: () => void }) {
  useEffect(go, []) // eslint-disable-line react-hooks/exhaustive-deps -- nur beim Öffnen
  return null
}

export interface DocBar {
  groups: Record<string, ReactNode>; p: Parts; tone: Record<Tone, string>
  /** Stand dort, wo geschrieben wird: in der offenen Kopf- oder Fußzeile, sonst im Text. Nach ihm richten sich die Reiter zur Auswahl. */
  state: EditorState
  tab: TabId; onTab: (x: TabId) => void
  /** Befehl dort ausführen, die Schreibmarke bleibt, wo sie ist; focus: zurück an die Schreibmarke */
  run: (c: Command) => void; focus: () => void
  kinds: Kinds; kind: BlockStyle; onKind: (k: BlockStyle) => void
  view: { paged: boolean; setPaged: (on: boolean) => void; zoom: number; setZoom: (z: number) => void; /** Zoom, bei dem die Seite in die Breite passt */ fit: number; /** Am Handy ist die Seite nie breiter */ phone: boolean }
  onConvert: () => void
  /** Bilder in den Text nehmen und Meldung zeigen; damit bietet „Bild“ auch die Ablage an, sonst nur das Gerät */
  picture?: { add: (list: File[]) => void; say: (text: string) => void }
  /** Liste der Kommentare zeigen, darin wird der neue geschrieben */
  onComment?: () => void
  /** Querverweis einfügen; steht auch unter „Feld“ */
  onRef?: () => void
  /** Diagramm oder SmartArt an dieser Stelle ändern */
  onFigure?: (kind: 'chart' | 'smart', pos: number) => void
  /** Eine rechnende Tabelle ist offen: Sie hat ihr eigenes Menüband, ein anderer Reiter schließt sie */
  calc: boolean; onCalcEnd: () => void
}
/** Reiter für die Kopfzeile und das Menüband darunter */
export function docRibbon(x: DocBar): { tabs: ReactElement; bar: ReactElement } {
  const { p, state, run, tone, view: v } = x, sel = state.selection, node = sel instanceof NodeSelection ? sel.node : null, kind = node?.type.name
  const cmds = placed(x.groups, p)
    cmds.styles = <KindStrip kinds={x.kinds} now={x.kind} color={tone.structure} set={x.onKind} onClosed={x.focus} />
  if (cmds.comments && x.onComment) { const open = x.onComment; cmds.comment = { run: () => intoComment(() => flushSync(open), document) } }
  // In Kopf- und Fußzeile gibt es keine Querverweise, „Feld“ bietet dort auch keinen an
  if (cmds.field && x.onRef && !cmds.bandTools) cmds.crossRef = p.big(t('office|Querverweis'), ArrowTurnRight24Regular, 'insert', x.onRef)
  // Kopf- und Fußzeile gibt es nur auf der Seite: Solange eine offen ist, bleibt die Seitenansicht an
  cmds.paged = p.big(t('Seitenansicht'), DocumentOnePage24Regular, 'insert', () => v.setPaged(!v.paged), { on: v.paged, off: !!cmds.bandTools })
  // Ohne rechnende Tabelle gesperrt: Der Knopf bleibt erreichbar und sagt, was fehlt
  const value = cmds.calcValue as ReactElement<{ title?: string }> | undefined
  if (value && notes.get(value)?.off) cmds.calcValue = cloneElement(value, { disabled: false, disabledFocusable: true, title: `${t('Wert aus Tabelle')}: ${t('Setzt einen Wert aus einer rechnenden Tabelle in den Text. Dafür zuerst eine rechnende Tabelle einfügen.')}` } as object)
  const steps = zoomSteps(v), zoomTo = (z: number | null): CmdState => ({ run: () => { if (z !== null) v.setZoom(z) }, off: z === null })
  cmds.zoomOut = zoomTo(steps.out); cmds.zoomIn = zoomTo(steps.in); cmds.zoomFit = zoomTo(steps.fit)

  const context: ContextTab[] = []
  if (cmds.bandTools) context.push('band')
  if (isInTable(state)) {
    context.push('table')
    const b = (id: string, label: string, I: FluentIcon, c: Command, off = false) => { cmds[id] = p.button(label, I, off ? 'remove' : 'insert', { run: () => run(c) }) }
    b('rowOver', t('Zeile darüber einfügen'), TableStackAbove20Regular, addRowBefore); b('rowUnder', t('Zeile darunter einfügen'), TableStackBelow20Regular, addRowAfter)
    b('colBefore', t('Spalte links einfügen'), TableStackLeft20Regular, addColumnBefore); b('colAfter', t('Spalte rechts einfügen'), TableStackRight20Regular, addColumnAfter)
    b('rowOff', t('Zeile löschen'), TableDeleteRow20Regular, deleteRow, true); b('colOff', t('Spalte löschen'), TableDeleteColumn20Regular, deleteColumn, true)
    const fill = (c: string | null) => run(setCellAttr('bg', c))
    cmds.cellFill = p.color('fill', t('Füllfarbe'), 'color', undefined, t('Keine Füllung'), fill)
    // Rechnende Tabellen stehen nur im Text
    if (!cmds.bandTools) cmds.toCalc = <RibbonButton icon={<TableCalculator20Regular style={{ color: tone.calc }} />} label={t('Umwandeln')} title={t('In rechnende Tabelle umwandeln')} aria-label={t('In rechnende Tabelle umwandeln')} onMouseDown={keepFocus} onClick={x.onConvert} />
    cmds.tableOff = p.big(t('Tabelle löschen'), TableDismiss24Regular, 'remove', () => run(deleteTable))
  }
  const remove: Command = (st, dp) => { dp?.(st.tr.deleteSelection()); return true }
  if (node && kind === 'image') {
    context.push('picture')
    const w = node.attrs.width as number | null, size = p.big(t('office|Bildbreite'), ColumnTripleEdit24Regular, 'insert', () => {})
    cmds.pictureWidth = p.menu(size, [25, 50, 75, 100].map(n => <MenuItem key={n} onClick={() => run(setImage({ width: n }))}><span style={{ fontWeight: w === n ? 600 : 400 }}>{n} %</span></MenuItem>))
    cmds.pictureText = { run: () => void askText(t('Bildbeschreibung'), node.attrs.alt, t('doc|Beschreibung')).then(a => { if (a !== null) run(setImage({ alt: a.slice(0, 1000) })) }), on: !!node.attrs.alt }
    cmds.pictureOff = { run: () => run(remove) }
  }
  if (node && kind === 'chartfig' && x.onFigure) {
    const smart = node.attrs.kind === 'smart', id = smart ? 'smart' : 'chart'
    context.push(smart ? 'smartart' : 'chart')
    cmds[id + 'Edit'] = { run: () => x.onFigure!(id, sel.from) }
    cmds[id + 'Off'] = { run: () => run(remove) }
  }
  const list = officeTabs('doc', hasCmd(cmds), context), tabs: [string, string][] = list.map(([k, l]) => [k, t(l)])
  // Gezeichnet wird das Menüband ganz innen; darum herum liegt, was einen eigenen Stand hat
  let bar = (c: Cmds): ReactElement => <OfficeRibbon mod="doc" tab={x.tab} onTab={x.onTab} cmds={c} context={context} focus={x.focus} />
  return {
    tabs: <OfficeTabs tabs={x.calc ? [...tabs, ['calc', t('Rechnende Tabelle')]] : tabs} value={x.calc ? 'calc' : openTab(list, x.tab)} onChange={k => { if (k === 'calc') return; if (x.calc) x.onCalcEnd(); x.onTab(k as TabId) }} />,
    bar: <>{cmds.bandTools && <Entered go={() => x.onTab('band')} />}<WithPaste run={run} focus={x.focus} paste={(cmds.paste as CmdState | undefined)?.run}>
      {open => { const all = cmds.paste ? { ...cmds, pasteSpecial: { run: open } } : cmds, device = (cmds.picture as CmdState | undefined)?.run
        return x.picture && device ? <WithPictures device={device} {...x.picture} focus={x.focus}>{items => bar({ ...all, picture: { items } })}</WithPictures> : bar(all) }}
    </WithPaste></>,
  }
}
export { shownIn } from './docPlaces.ts'
export { PrintItem } from '../ribbon/menu'
// [/feature:officeribbon]
