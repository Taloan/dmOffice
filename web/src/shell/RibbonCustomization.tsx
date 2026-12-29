// [feature:ribboncustom]
import { Children, createContext, Fragment, isValidElement, useState, type ReactNode } from 'react'
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, Field, Select } from '@fluentui/react-components'
import { ArrowDown16Regular, ArrowUp16Regular } from '@fluentui/react-icons'
import { featureOn } from '../api' // [feature:ribbongroups]
import { t } from '../i18n'
import { usePrefs } from '../prefs'
import { RibbonCommandGroup, renderRibbonCommands } from './RibbonCommands'
import { useRibbonGroups } from './RibbonGroups' // [feature:ribbongroups]
import { RibbonGroupsEditor } from './RibbonGroupsEditor' // [feature:ribbongroups]

export const RibbonArea = createContext<string | undefined>(undefined)
export const RibbonEditorAction = createContext<(() => void) | undefined>(undefined)
export type RibbonEditorTabs = [label: string, commands: ReactNode][]

export function RibbonEditorHost({ area, tabs, children }: { area?: string; tabs?: RibbonEditorTabs; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const grouped = useRibbonGroups() // [feature:ribbongroups]
  if (!area || !tabs?.length) return <>{children}</>
  return <RibbonEditorAction.Provider value={() => setOpen(true)}>
    {children}
    {open && grouped && <RibbonGroupsEditor area={area} tabs={tabs} onClose={() => setOpen(false)} />} {/* [feature:ribbongroups] */}
    {/* [feature:ribbongroups] */}
    {open && !grouped && <CustomizableRibbon area={area} editor={{ open, onOpenChange: setOpen, tabs }}>{tabs[0][1]}</CustomizableRibbon>}
    {/* [feature:ribbongroups:else] */}
    {/* {open && <CustomizableRibbon area={area} editor={{ open, onOpenChange: setOpen, tabs }}>{tabs[0][1]}</CustomizableRibbon>} */}
    {/* [/feature:ribbongroups] */}
  </RibbonEditorAction.Provider>
}
type Layout = NonNullable<ReturnType<typeof usePrefs>['prefs']['ribbonLayouts']>[string]

export function flatten(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap(node => isValidElement<{ children?: ReactNode }>(node) && node.type === Fragment
    ? flatten(node.props.children).map((child, index) => isValidElement(child) ? <Fragment key={String(node.key) + '/' + index}>{child}</Fragment> : child)
    : [node])
}

export function command(node: ReactNode): { id: string; label: string; previousLabels?: string[] } | undefined {
  if (!isValidElement<{ label?: string; children?: ReactNode; trigger?: ReactNode; customizeLabel?: string; previousLabels?: string[] }>(node)) return
  const { props } = node
  const label = props.customizeLabel || props.label
  if (typeof label === 'string') return { id: node.key && !String(node.key).startsWith('.') ? String(node.key) : label, label, previousLabels: props.previousLabels }
  // [feature:ribbongroups]
  // Auslöser, der schon in einem MenuTrigger steckt (etwa „Spalten“)
  const inner = isValidElement<{ disableButtonEnhancement?: boolean; children?: ReactNode }>(props.trigger) && props.trigger.props.disableButtonEnhancement ? props.trigger.props.children : undefined
  if (inner && featureOn('ribbongroups')) return command(inner)
  // [/feature:ribbongroups]
  if (props.trigger) return command(props.trigger)
  const trigger = Children.toArray(props.children).find(child =>
    isValidElement<{ disableButtonEnhancement?: boolean }>(child) && child.props.disableButtonEnhancement === true)
  if (isValidElement<{ children?: ReactNode }>(trigger)) return command(trigger.props.children)
  if (node.type === Fragment) return command(props.children)
}

export function CustomizableRibbon({ area, children, fallbackMenu, editor }: {
  area: string
  children: ReactNode
  fallbackMenu?: (onCustomize: () => void) => ReactNode
  editor?: { open: boolean; onOpenChange: (open: boolean) => void; tabs: RibbonEditorTabs }
}) {
  const { prefs, update } = usePrefs()
  const [open, setOpen] = useState(false)
  const [editTab, setEditTab] = useState(0)
  const selectedTab = editor?.tabs[editTab] ? editTab : 0
  const editedChildren = editor?.tabs[selectedTab]?.[1] ?? children
  const nodes = flatten(editedChildren)
  const group = nodes.find(node => isValidElement<Parameters<typeof RibbonCommandGroup>[0]>(node) && node.type === RibbonCommandGroup)
  const model = isValidElement<Parameters<typeof RibbonCommandGroup>[0]>(group) ? group.props : undefined
  const layoutKey = model ? area + ':commands' : area
  const layout: Layout = prefs.ribbonLayouts?.[layoutKey] ?? prefs.ribbonLayouts?.[area] ?? {}
  const described = nodes.map(command)
  const commands = model?.commands ?? described.filter((entry, index) => entry && described.findIndex(other => other?.id === entry.id) === index)
    .map(entry => entry!)
  const byId = new Map(commands.map(entry => [entry.id, entry]))
  const legacyId = (id: string) => byId.has(id) ? id : (commands as { id: string; label: string; previousLabels?: string[] }[]).find(c => c.label === id || c.previousLabels?.includes(id))?.id ?? id
  const order = [...new Set([...(layout.order ?? []).map(legacyId), ...commands.map(entry => entry.id)])]
  const shown = order.filter(id => byId.has(id))
  const hidden = new Set((layout.hidden ?? []).map(legacyId))
  const inMore = (id: string) => (layout.placement?.[id] ?? (hidden.has(id) || model?.commands.find(c => c.id === id)?.more ? 'more' : 'ribbon')) === 'more'
  const peers = (id: string) => model ? shown.filter(other => inMore(other) === inMore(id)) : shown
  const save = (next: Layout) => update({ ribbonLayouts: { ...prefs.ribbonLayouts, [layoutKey]: next } })
  const move = (id: string, offset: number) => {
    const samePlacement = peers(id)
    const neighbor = samePlacement[samePlacement.indexOf(id) + offset]
    if (neighbor === undefined) return
    const next = [...order]
    const a = next.indexOf(id), b = next.indexOf(neighbor)
    next[a] = neighbor
    next[b] = id
    save({ ...layout, order: next })
  }
  if (!commands.length && !editor) return <>{children}</>

  const firstSlot = new Map<string, number>()
  described.forEach((entry, index) => { if (entry && !firstSlot.has(entry.id)) firstSlot.set(entry.id, index) })
  const arranged = shown.filter(id => !hidden.has(id)).map(id => nodes[firstSlot.get(id)!])
  let slot = 0
  const orderedCommands = model ? shown.flatMap(id => model.commands.find(c => c.id === id) ?? []) : []
  const content = model ? <>
    {renderRibbonCommands(orderedCommands.filter(c => !inMore(c.id)), model.divider)}
    {model.more(renderRibbonCommands(orderedCommands.filter(c => inMore(c.id)), model.menuDivider))}
  </> : layout.order || layout.hidden ? nodes.map((node, index) => {
    const id = described[index]?.id
    return id !== undefined && firstSlot.get(id) === index ? arranged[slot++] : node
  }) : children

  if (!editor && !fallbackMenu) return <>{content}</>
  const surface = <DialogSurface>
    <DialogBody>
      <DialogTitle>{t('Menüband anpassen')}</DialogTitle>
      <DialogContent>
        {editor && editor.tabs.length > 1 && <Field label={t('Menüband-Reiter')} style={{ marginBottom: 8 }}>
          <Select value={String(selectedTab)} onChange={(_, data) => setEditTab(Number(data.value))}>
            {editor.tabs.map(([label], i) => <option key={label} value={i}>{label}</option>)}
          </Select>
        </Field>}
        <div style={{ display: 'grid', maxHeight: '55vh', overflowY: 'auto' }}>
          {(model ? [...shown.filter(id => !inMore(id)), ...shown.filter(inMore)] : shown).map(id => {
            const label = byId.get(id)!.label
            const samePlacement = peers(id), index = samePlacement.indexOf(id)
            return <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {model ? <>
                <span style={{ flex: 1 }}>{label}</span>
                <Select size="small" aria-label={label + ' – ' + t('Menüband')} value={inMore(id) ? 'more' : 'ribbon'} onChange={(_, data) =>
                  save({ ...layout, placement: { ...layout.placement, [id]: data.value === 'more' ? 'more' : 'ribbon' } })}>
                  <option value="ribbon">{t('Menüband')}</option>
                  <option value="more">{t('Mehr')}</option>
                </Select>
              </> : <Checkbox style={{ flex: 1 }} label={label} checked={!hidden.has(id)} onChange={(_, { checked }) => {
                if (checked) hidden.delete(id)
                else hidden.add(id)
                save({ ...layout, hidden: [...hidden] })
              }} />}
              <Button size="small" appearance="subtle" disabled={index === 0} icon={<ArrowUp16Regular />}
                aria-label={label + ' – ' + t('Nach oben')} onClick={() => move(id, -1)} />
              <Button size="small" appearance="subtle" disabled={index === samePlacement.length - 1} icon={<ArrowDown16Regular />}
                aria-label={label + ' – ' + t('Nach unten')} onClick={() => move(id, 1)} />
            </div>
          })}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => save({})}>{t('Standardreihenfolge wiederherstellen')}</Button>
        <DialogTrigger disableButtonEnhancement><Button appearance="primary">{t('Schließen')}</Button></DialogTrigger>
      </DialogActions>
    </DialogBody>
  </DialogSurface>
  if (editor) return <Dialog open={editor.open} onOpenChange={(_, data) => editor.onOpenChange(data.open)}>
    {surface}
  </Dialog>
  return <>
    {content}
    {fallbackMenu?.(() => setOpen(true))}
    {open && <Dialog open onOpenChange={(_, data) => setOpen(data.open)}>{surface}</Dialog>}
  </>
}
// [/feature:ribboncustom]
