// [feature:officeribbon]
// Menüband der Tabelle mit den Reitern aller Office-Module. Die Befehle beschreibt TableRibbon.tsx; hier kommen sie an ihren Platz
// (sheetPlaces.ts, ribbon/layout.ts). Dazu die Reiter zur Auswahl (Tabellenentwurf, Bild, Diagramm, SmartArt) und die Einträge unter „Speichern als“.
import { giveLabel } from './giveOut'
import { Button, Menu, MenuDivider, MenuItem } from '@fluentui/react-components'
import { ArrowDownload20Regular, ArrowDownload24Regular, ArrowMaximize24Regular, DocumentCsv20Regular, DocumentTable20Regular, Eraser24Regular, LockClosed20Regular, TextDirectionRotate45Right24Regular } from '@fluentui/react-icons'
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode, useState } from 'react'
import { featureOn } from '../api' // [feature:tablelinks]
import { t } from '../i18n'
import { RibbonButton, RibbonDivider } from '../shell/Ribbon'
import { ColorSplit } from './ColorSplit'
import { CondsMenu } from './CondsMenu'
import { useParts } from './doc/parts'
import { NamesButton } from './NamesDialog'
import { PrintRibbonButton } from './PrintDialog' // [feature:officeprint]
import { paintHint } from './paintTwice.ts'
import { commandLook } from './ribbon/commands.ts'
import { commandsIn, type Note } from './ribbon/commandsIn.ts'
import { type ContextTab, officeTabs, openTab, type TabId } from './ribbon/layout.ts'
import type { InText } from './ribbon/focusBack.ts'
import { keyHint, PrintItem } from './ribbon/menu'
import { type Cmds, type CmdState, OfficeRibbon } from './ribbon/OfficeRibbon'
import { COMPONENTS, KEYS, PLACES, TABLE_PARTS, TOGGLES, TWICE } from './sheetPlaces.ts'
import type { GridControl } from './TableGrid'
import { gone } from './TableGrid' // [feature:cellformat]
// [feature:tableformat]
import { CellStylePicker } from './CellStylePicker'
import { TableStylesButton, TableTab } from './TableTools'
// [/feature:tableformat]
import { useTones } from './tones.ts'

const OWN: Record<string, unknown> = {
  CondsMenu, NamesButton,
  CellStylePicker, TableStylesButton, // [feature:tableformat]
  PrintRibbonButton, // [feature:officeprint]
}
const byType = new Map(Object.entries(OWN).map(([name, type]) => [type, COMPONENTS[name]]))

/** Womit ein Knopf, ein Farbknopf oder ein Menü aus TableRibbon.tsx gezeichnet wurde */
function noteOf(el: ReactElement): Note | undefined {
  const p = el.props as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  if (el.type === RibbonButton) return { label: p.label, run: p.onClick, on: p.pressed, off: p.disabled }
  if (el.type === ColorSplit) return { label: p.label, value: p.value, set: p.set }
  if (el.type === Button && p['aria-label']) return { label: p['aria-label'], run: p.onClick, on: p['aria-pressed'], off: p.disabled, ...(isValidElement<{ children?: string }>(p.children) ? { value: p.children.props.children } : {}) }
  if (el.type !== Menu) return
  // Ein Menü heißt wie sein Knopf
  const [trigger, popover] = Children.toArray(p.children) as ReactElement<{ children: ReactElement<{ children?: ReactNode }> }>[], n = noteOf(trigger.props.children)
  return n && { ...n, items: popover.props.children.props.children }
}

/** Die Befehle aus den Reitern von TableRibbon.tsx an ihren Plätzen. Was keinen Platz hat, steht unter „rest“ und bleibt so erreichbar. */
function placed(groups: ReactNode[]): Cmds {
  const cmds: Cmds = {}, rest: ReactElement[] = [], ids = new Map(Object.keys(PLACES).map(k => [t(k), PLACES[k]]))
  for (const f of groups.flatMap(x => commandsIn(x, noteOf)).filter(x => x.el.type !== RibbonDivider)) {
    const id = byType.get(f.el.type) ?? ids.get(f.label), n = f.note
    if (!id || cmds[id]) { if (!id || !TWICE.includes(id)) rest.push(f.el); continue }
    if (n && commandLook(id)) cmds[id] = { ...n, on: TOGGLES.includes(id) ? !!n.on : undefined, hint: id === 'paint' ? paintHint() : keyHint(KEYS[id]) } satisfies CmdState & Note
    else cmds[id] = f.el
  }
  if (rest.length) cmds.rest = <>{rest.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>
  return cmds
}

/** Das gewählte Bild, Diagramm oder die SmartArt */
const picOf = (g: GridControl) => g.pics.id ? g.pics.list()[g.pics.id] ?? null : null
/** Reiter zur Auswahl: Ist ein Bild gewählt, gilt es und nicht die Zelle darunter */
function contextOf(g: GridControl): ContextTab[] {
  const p = picOf(g)
  if (p) return [p.ch ? 'chart' : p.sa ? 'smartart' : 'picture']
  if (g.tabs.now) return ['table'] // [feature:tableformat]
  return []
}

export interface SheetTab { /** Felder, in denen die Tabelle schreibt */ inText: InText; tab: TabId; onTab: (x: TabId) => void; tabs: [string, string][] }
/** Der gewählte Reiter und die Reiter für die Kopfzeile; entfällt ein Reiter zur Auswahl, wechselt OfficeRibbon */
export function useSheetTab(g: GridControl): SheetTab {
  const [tab, onTab] = useState<TabId>('start'), list = officeTabs('sheet', () => true, contextOf(g))
  return { inText: el => el === g.cellRef.current || el === g.fxRef.current || el === g.grid.current, tab: openTab(list, tab), onTab, tabs: list.map(([k, l]) => [k, t(l)]) }
}

export interface SheetBar extends SheetTab { zoom: number; setZoom: (z: number) => void }
export function SheetRibbon({ g, groups, bar, onPivot }: { g: GridControl; /** Inhalt der bisherigen Reiter */ groups: ReactNode[]; bar: SheetBar; onPivot?: () => void }) {
  const p = useParts(useTones()), { pics, act } = g, cmds = placed(groups), pic = picOf(g), id = pics.id, { zoom, setZoom } = bar, context = contextOf(g)
  // Im Reiter „Layout“ ein großer Knopf wie seine Nachbarn
  const turn = commandsIn(cmds.turn as ReactNode, noteOf)[0]?.note
  if (turn) cmds.turn = p.menu(p.big(turn.label, TextDirectionRotate45Right24Regular, 'color', () => {}, { on: turn.on }), turn.items)
  // [feature:cellformat]
  // In den bisherigen Reitern stehen sie nur unter „Zellen formatieren“; ohne diesen Dialog kennt die Zelle sie nicht
  if (g.openFormat) {
    const { vp } = g.style, raise = (x: 'sup' | 'sub'): CmdState => ({ run: act(() => g.restyle({ vp: vp === x ? gone : x })), on: vp === x })
    cmds.sup = raise('sup'); cmds.sub = raise('sub')
  }
  // [/feature:cellformat]
  // [feature:tablelinks]
  if (featureOn('tablelinks')) cmds.link = { run: act(g.editLink), hint: keyHint(KEYS.link) }
  // [/feature:tablelinks]
  cmds.zoomOut = { run: () => setZoom(zoom - 0.1), off: zoom <= 0.5 }
  cmds.zoomIn = { run: () => setZoom(zoom + 0.1), off: zoom >= 2 }
  // [feature:tableformat]
  if (g.tabs.now) TABLE_PARTS.forEach((x, i) => { cmds[x] = <TableTab g={g} onPivot={onPivot} part={i} /> })
  // [/feature:tableformat]
  if (pic && id) {
    if (pic.ch || pic.sa) { const kind = pic.ch ? 'chart' : 'smart'; cmds[kind + 'Edit'] = { run: act(() => g.editDrawn(id)) }; cmds[kind + 'Off'] = { run: act(() => pics.remove(id)) } }
    else {
      cmds.pictureText = { run: act(() => void pics.describe(id)), on: !!pic.alt }
      cmds.pictureTextOff = p.big(t('Bildbeschreibung entfernen'), Eraser24Regular, null, act(() => pics.change(id, { alt: null })), { off: !pic.alt })
      cmds.pictureSize = p.big(t('Originalgröße'), ArrowMaximize24Regular, 'insert', act(() => pics.original(id)))
      cmds.pictureLoad = p.big(giveLabel(t('Bild herunterladen'), t('Bild speichern')), ArrowDownload24Regular, null, act(() => pics.download(id)))
      cmds.pictureOff = { run: act(() => pics.remove(id)) }
    }
  }
  return <OfficeRibbon mod="sheet" tab={bar.tab} onTab={bar.onTab} cmds={cmds} context={context} inText={bar.inText}
    // Eine offene Eingabe geht in ihrem Feld weiter, auch auf dem Handy
    focus={() => { if (g.st.current.edit) g.field()?.focus({ preventScroll: true }); else g.focusGrid() }} />
}

export type SaveKind = 'xlsx' | 'ods' | 'csv'
const SAVE = (): Record<SaveKind, [string, string, ReactElement]> => ({
  xlsx: [t('Als Excel-Datei speichern'), giveLabel(t('Als Excel-Datei herunterladen'), t('Als Excel-Datei speichern')), <DocumentTable20Regular />],
  ods: [t('Als OpenDocument-Tabelle speichern'), giveLabel(t('Als OpenDocument-Tabelle herunterladen'), t('Als OpenDocument-Tabelle speichern')), <DocumentTable20Regular />],
  csv: [t('Dieses Blatt als CSV-Datei speichern'), giveLabel(t('Dieses Blatt als CSV-Datei herunterladen'), t('Dieses Blatt als CSV-Datei speichern')), <DocumentCsv20Regular />],
})
/**
 * Einträge unter „Speichern als“ in der Folge des Dokuments: eigenes Format, Office-Datei, OpenDocument, danach PDF und CSV, dasselbe zum
 * Herunterladen, Drucken, Passwort. Ohne native, onSave, onPrint oder onPassword entfällt der Eintrag.
 */
export function SheetSaveItems({ kinds, native, onSave, onLoad, onPrint, onPassword }: { kinds: SaveKind[]; native?: () => void; onSave?: (k: SaveKind) => void; onLoad: (k: SaveKind) => void; onPrint?: () => void; onPassword?: () => void }) {
  const names = SAVE()
  return <>
    {native && <MenuItem icon={<DocumentTable20Regular />} onClick={native}>{t('Als dmOffice-Tabelle speichern')}</MenuItem>}
    {onSave && kinds.map(k => <MenuItem key={k} icon={names[k][2]} onClick={() => onSave(k)}>{names[k][0]}</MenuItem>)}
    {(native || onSave) && <MenuDivider />}
    {kinds.map(k => <MenuItem key={k} icon={<ArrowDownload20Regular />} onClick={() => onLoad(k)}>{names[k][1]}</MenuItem>)}
    {onPrint && <PrintItem onClick={onPrint} />}
    {onPassword && <><MenuDivider /><MenuItem icon={<LockClosed20Regular />} onClick={onPassword}>{t('Passwort festlegen …')}</MenuItem></>}
  </>
}
// [/feature:officeribbon]
