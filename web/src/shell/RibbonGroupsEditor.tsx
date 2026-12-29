// „Menüband anpassen“ mit Gruppen (Kennung ribbongroups): oben die Vorschau, links die Gruppen, rechts die Befehle der gewählten Gruppe.
// Sortieren per Ziehen, mit den Pfeilknöpfen oder Alt+Pfeil; jede Änderung gilt sofort.
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, Input, Select, Tab, TabList, Text, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components'
import { Add16Regular, ArrowDown16Regular, ArrowUp16Regular, Delete16Regular, DividerTall20Regular, MoreHorizontal16Regular, ReOrderDotsVertical16Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { RibbonButton } from './Ribbon'
import type { RibbonEditorTabs } from './RibbonCustomization'
import { RibbonGroupList, groupName, iconOf, useRibbonState } from './RibbonGroups'
import {
  addGroup, addRule, isRule, moveCommand, placeGroup, plain, removeGroup, removeRule, renameGroup, savedFrom, stepCommand, stepGroup, type RibbonSize, type RibbonState,
} from './ribbonLayout'

const useStyles = makeStyles({
  surface: { maxWidth: '980px', width: 'calc(100vw - 48px)' },
  content: { display: 'flex', flexDirection: 'column', gap: '10px', height: 'min(620px, calc(100vh - 190px))', overflow: 'hidden' },
  preview: { flexShrink: 0, overflowX: 'auto', overflowY: 'hidden', padding: '4px 0 2px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground2 },
  row0: { display: 'flex', width: 'max-content' },
  cols: { display: 'grid', gridTemplateColumns: '240px minmax(0, 1fr)', gap: '12px', flex: 1, minHeight: 0 },
  col: { display: 'flex', flexDirection: 'column', gap: '6px', minHeight: 0, minWidth: 0 },
  head: { display: 'flex', alignItems: 'center', gap: '4px', height: '32px', flexShrink: 0 },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: '4px' },
  row: {
    display: 'flex', alignItems: 'center', gap: '4px', height: '32px', padding: '0 4px', borderRadius: tokens.borderRadiusMedium, position: 'relative', cursor: 'default', outlineOffset: '-2px',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  on: { backgroundColor: tokens.colorNeutralBackground1Selected },
  dragged: { opacity: 0.4 },
  grip: { color: tokens.colorNeutralForeground3, cursor: 'grab', flexShrink: 0 },
  label: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  before: { boxShadow: `inset 0 2px 0 ${tokens.colorBrandStroke1}` },
  after: { boxShadow: `inset 0 -2px 0 ${tokens.colorBrandStroke1}` },
  into: { backgroundColor: tokens.colorBrandBackground2 },
  line: { flex: 1, height: '1px', backgroundColor: tokens.colorNeutralStroke1 },
  size: { width: '92px', flexShrink: 0 },
  to: { width: '170px', flexShrink: 0 },
  spacer: { flex: 1 },
})

const MORE = ''   // Auswahl „Mehr“ in der Gruppenliste
type Drag = { kind: 'group' | 'item'; id: string }
type Over = { kind: 'group' | 'item'; id: string; at: 'before' | 'after' | 'into' }

export function RibbonGroupsEditor({ area, tabs, onClose }: { area: string; tabs: RibbonEditorTabs; onClose: () => void }) {
  const s = useStyles()
  const [tab, setTab] = useState(0)
  const at = tabs[tab] ? tab : 0
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface className={s.surface}>
      <EditorBody key={at} area={area} tab={String(at)} commands={tabs[at][1]}
        head={tabs.length > 1 && <TabList size="small" selectedValue={at} onTabSelect={(_, d) => setTab(Number(d.value))}>
          {tabs.map(([label], i) => <Tab key={label} value={i}>{label}</Tab>)}
        </TabList>} />
    </DialogSurface>
  </Dialog>
}

function EditorBody({ area, tab, commands, head }: { area: string; tab: string; commands: ReactNode; head: ReactNode }) {
  const s = useStyles()
  const { entries, saved, state, model, save, reset } = useRibbonState(area, commands)
  const byId = new Map(entries.map(e => [e.id, e]))
  const visible = (id: string) => byId.has(id)
  const listed = (id: string) => isRule(id) || visible(id)
  // Gruppen dieses Reiters: mit vorhandenen Befehlen, dazu eigene noch leere
  const groups = state.groups.filter(g => g.items.some(visible) || g.tab === tab)
  const ids = groups.map(g => g.id)
  const [chosen, setChosen] = useState<string>()
  const sel = chosen === MORE || chosen !== undefined && ids.includes(chosen) ? chosen : ids[0] ?? MORE
  const group = groups.find(g => g.id === sel)
  const items = (group?.items ?? state.more).filter(listed)
  const [drag, setDrag] = useState<Drag>()
  const [over, setOver] = useState<Over>()
  const change = (next: RibbonState) => { if (next !== state) save(savedFrom(next, saved, model)) }
  const nameOf = (g: { id: string; name?: string }) => groupName(g) || t('Ohne Namen')

  // Nach einem Schritt über den Rand steht der Befehl in der Nachbargruppe: ihr folgen
  const step = (id: string, offset: 1 | -1) => {
    const next = stepCommand(state, id, offset, listed, ids)
    const now = next.groups.find(g => g.items.includes(id))
    if (now) setChosen(now.id)
    change(next)
  }
  // Der Fokus bleibt auf der bewegten Zeile, auch wenn der gedrückte Pfeil danach gesperrt ist
  const focus = useRef<string>()
  const rows = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focus.current) return
    const row = rows.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(focus.current)}"]`)
    focus.current = undefined
    row?.scrollIntoView({ block: 'nearest' })
    if (row && !row.contains(document.activeElement)) row.focus()
  })
  const keyMove = (e: React.KeyboardEvent, act: (offset: 1 | -1) => void) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault(); e.stopPropagation()
    act(e.key === 'ArrowUp' ? -1 : 1)
  }
  const place = (e: React.DragEvent, kind: Over['kind'], id: string) => {
    if (!drag || drag.kind === 'group' && kind === 'item') return
    if (kind === 'group' && drag.kind === 'group' && id === MORE) return
    if (kind === 'group' && id === MORE && isRule(drag.id)) return
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const at = kind === 'group' && drag.kind === 'item' ? 'into' : e.clientY < r.top + r.height / 2 ? 'before' : 'after'
    if (over?.id !== id || over.kind !== kind || over.at !== at) setOver({ kind, id, at })
  }
  const drop = (e: React.DragEvent) => {
    e.preventDefault()
    const to = over, from = drag
    setOver(undefined); setDrag(undefined)
    if (!to || !from) return
    if (from.kind === 'group') return change(to.at === 'before' ? placeGroup(state, from.id, to.id) : placeGroup(state, from.id, undefined, to.id))
    if (to.kind === 'group') return change(moveCommand(state, from.id, to.id === MORE ? null : to.id))
    const next = to.at === 'before' ? to.id : items[items.indexOf(to.id) + 1]
    if (next !== from.id && to.id !== from.id) change(moveCommand(state, from.id, group?.id ?? null, next))
  }
  const dragProps = (kind: Drag['kind'], id: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); setDrag({ kind, id }) },
    onDragEnd: () => { setDrag(undefined); setOver(undefined) },
  })
  const dropProps = (kind: Over['kind'], id: string) => ({ onDragOver: (e: React.DragEvent) => place(e, kind, id), onDrop: drop })
  const mark = (kind: Over['kind'], id: string) => mergeClasses(drag?.kind === kind && drag.id === id && s.dragged, over?.kind === kind && over.id === id && s[over.at])
  const arrows = (label: string, up: boolean, down: boolean, act: (offset: 1 | -1) => void) => <>
    <Button size="small" appearance="subtle" disabled={!up} icon={<ArrowUp16Regular />} aria-label={label + ' – ' + t('Nach oben')} title={t('Nach oben')} onClick={() => act(-1)} />
    <Button size="small" appearance="subtle" disabled={!down} icon={<ArrowDown16Regular />} aria-label={label + ' – ' + t('Nach unten')} title={t('Nach unten')} onClick={() => act(1)} />
  </>

  // Vorschau aus Symbol und Beschriftung; Bausteine mit eigenem Knopf zeichnen sich selbst
  const preview = entries.map(e => {
    const found = iconOf(e.node)
    return { ...e, extra: [], node: found ? <RibbonButton icon={found.icon} label={e.label} primary={found.primary} aria-haspopup={found.menu ? 'menu' : undefined} tabIndex={-1} /> : e.node }
  })
  const g = group && ids.indexOf(group.id)
  // Die gewählte Gruppe kommt in der Vorschau in Sicht, wenn sie gewählt oder etwas verschoben wird. `state` ist bei jedem Zeichnen neu,
  // verglichen wird deshalb der Inhalt: sonst rollt die Leiste beim Zeichnen des Bereichs dahinter zurück
  const layout = JSON.stringify(state)
  const shown = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = shown.current, box = el?.querySelector<HTMLElement>(`[data-rg="${CSS.escape(sel || 'more')}"]`)
    if (!el || !box) return
    const out = el.getBoundingClientRect(), at = box.getBoundingClientRect()
    if (at.left < out.left) el.scrollLeft += at.left - out.left
    else if (at.right > out.right) el.scrollLeft += Math.min(at.right - out.right, at.left - out.left)
  }, [sel, layout])
  return <DialogBody>
    <DialogTitle>{t('Menüband anpassen')}</DialogTitle>
    <DialogContent className={s.content}>
      {head}
      <div ref={shown} className={s.preview} aria-hidden data-ribbon-preview="">
        <div className={s.row0} ref={el => { el?.setAttribute('inert', '') }}><RibbonGroupList entries={preview} loose={[]} state={state} /></div>
      </div>
      <div className={s.cols}>
        <div className={s.col}>
          <div className={s.head}><Text weight="semibold">{t('Gruppen')}</Text><span className={s.spacer} />
            <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => {
              const r = addGroup(state, t('Neue Gruppe'), tab, group?.id ?? ids.at(-1))
              setChosen(r.id); change(r.state)
            }}>{t('Neue Gruppe')}</Button>
          </div>
          <div className={s.list} role="listbox" aria-label={t('Gruppen')}>
            {groups.map(x => <div key={x.id} role="option" aria-selected={sel === x.id} tabIndex={0} data-group={x.id} className={mergeClasses(s.row, sel === x.id && s.on, mark('group', x.id))}
              onClick={() => setChosen(x.id)} {...dragProps('group', x.id)} {...dropProps('group', x.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setChosen(x.id) }
                keyMove(e, o => { setChosen(x.id); change(stepGroup(state, x.id, o, ids)) })
              }}>
              <ReOrderDotsVertical16Regular className={s.grip} />
              <span className={s.label} title={nameOf(x)}>{nameOf(x)}</span>
            </div>)}
            <div role="option" aria-selected={sel === MORE} tabIndex={0} data-group="" className={mergeClasses(s.row, sel === MORE && s.on, mark('group', MORE))}
              onClick={() => setChosen(MORE)} {...dropProps('group', MORE)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setChosen(MORE) } }}>
              <MoreHorizontal16Regular className={s.grip} style={{ cursor: 'default' }} /><span className={s.label}>{t('Mehr')}</span>
            </div>
          </div>
        </div>
        <div className={s.col}>
          <div className={s.head}>
            {group ? <>
              <GroupNameField key={group.id} value={groupName(group)} onChange={name => change(renameGroup(state, group.id, name))} />
              {arrows(nameOf(group), g! > 0, g! < ids.length - 1, o => change(stepGroup(state, group.id, o, ids)))}
              <Tooltip content={t('Gruppe entfernen')} relationship="label">
                <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => { setChosen(ids[g! - 1] ?? ids[g! + 1] ?? MORE); change(removeGroup(state, group.id, ids)) }} />
              </Tooltip>
              <span className={s.spacer} />
              <Button size="small" appearance="subtle" icon={<DividerTall20Regular />} disabled={items.filter(visible).length < 2} onClick={() => {
                const r = addRule(state, group.id, items.at(-1))
                focus.current = r.id; change(r.state)
              }}>{t('Trenner einfügen')}</Button>
            </> : <Text weight="semibold">{t('Mehr')}</Text>}
          </div>
          <div className={s.list} ref={rows}>
            {!items.length && <Text style={{ padding: 8, display: 'block', color: tokens.colorNeutralForeground3 }}>{t('Keine Befehle.')}</Text>}
            {items.map((id, i) => {
              const rule = isRule(id), label = rule ? t('Trenner') : plain(byId.get(id)!.label)
              const act = (o: 1 | -1) => { focus.current = id; step(id, o) }
              return <div key={id} data-row={id} tabIndex={0} className={mergeClasses(s.row, mark('item', id))} {...dragProps('item', id)} {...dropProps('item', id)} onKeyDown={e => keyMove(e, act)}>
                <ReOrderDotsVertical16Regular className={s.grip} />
                <span className={s.label} style={rule ? { flex: 'none', color: tokens.colorNeutralForeground3 } : undefined} title={label}>{label}</span>
                {rule ? <span className={s.line} /> : <>
                  <Select size="small" className={s.size} aria-label={label + ' – ' + t('Größe')} value={state.size[id] ?? 'large'}
                    onChange={(_, d) => change({ ...state, size: { ...state.size, [id]: d.value as RibbonSize } })}>
                    <option value="large">{t('Groß')}</option>
                    <option value="small">{t('Klein')}</option>
                  </Select>
                  <Select size="small" className={s.to} aria-label={label + ' – ' + t('Gruppe')} value={sel} onChange={(_, d) => change(moveCommand(state, id, d.value === MORE ? null : d.value))}>
                    {groups.map(x => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
                    <option value={MORE}>{t('Mehr')}</option>
                  </Select>
                </>}
                {arrows(label, i > 0 || !!group && g! > 0, i < items.length - 1 || !!group && g! < ids.length - 1, act)}
                {rule && <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={t('Trenner entfernen')} title={t('Trenner entfernen')} onClick={() => change(removeRule(state, id))} />}
              </div>
            })}
          </div>
        </div>
      </div>
    </DialogContent>
    <DialogActions>
      <Button onClick={() => { setChosen(undefined); reset() }}>{t('Standard wiederherstellen')}</Button>
      <DialogTrigger disableButtonEnhancement><Button appearance="primary">{t('Schließen')}</Button></DialogTrigger>
    </DialogActions>
  </DialogBody>
}

/** Name der Gruppe; gespeichert beim Verlassen des Felds oder mit Enter, leer gilt wieder der Name der Vorgabe */
function GroupNameField({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const done = () => { if (text.trim() !== value) onChange(text) }
  return <Input size="small" style={{ width: 200 }} aria-label={t('Name')} placeholder={t('Name')} maxLength={40} value={text} onChange={(_, d) => setText(d.value)}
    onBlur={done} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done() } }} />
}
