// Gruppe in der linken Leiste (Kennung navgroups): eine Schaltfläche mit kleinen Vorschau-Symbolen; ein Klick öffnet ein
// möglichst quadratisches Fenster mit den Symbolen der Gruppe. Dort lassen sich Symbole ordnen und herausziehen.
import { Button, CounterBadge, Popover, PopoverSurface, PopoverTrigger, Text, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { useState } from 'react'
import { t } from '../i18n'
import { gridOf, NavGroup, Zone } from './navgroups'

export interface NavItem { key: string; label: string; icon: React.ComponentType; count: number }

const useStyles = makeStyles({
  // Die Symbole haben feste Größe (24 px im Quelltext): hier auf 14 px, damit vier in die Schaltfläche passen
  preview: { display: 'grid', gridTemplateColumns: '14px 14px', gap: '3px', lineHeight: 0, '& svg': { width: '14px', height: '14px' }, '& span': { display: 'inline-flex' } },
  surface: { padding: '10px', minWidth: 0 },
  head: { display: 'flex', alignItems: 'center', gap: '4px', paddingBottom: '8px', paddingLeft: '4px' },
  name: { flexGrow: 1, fontWeight: 600, maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  grid: { display: 'grid', gap: '4px' },
  tile: {
    position: 'relative', width: '72px', height: '72px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
    borderRadius: tokens.borderRadiusLarge, cursor: 'pointer',
  },
  tileButton: { width: '100%', height: '100%', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px', padding: '4px', borderRadius: tokens.borderRadiusLarge, color: tokens.colorBrandForeground1 },
  tileLabel: { fontSize: '11px', lineHeight: '13px', maxWidth: '68px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: tokens.colorNeutralForeground2 },
  active: { backgroundColor: tokens.colorNeutralBackground1Selected },
  badge: { position: 'absolute', top: '2px', right: '2px', pointerEvents: 'none' },
})

/**
 * @param drag  Bausteine fürs Ziehen: Wrapper-Eigenschaften je Eintrag (Symbole im Fenster und die Gruppe selbst)
 */
// [feature:navcolors]
export function NavGroupButton({ group, name, items, activeKey, count, buttonClass, badgeClass, mobile, onOpen, onRename, onUngroup, dragProps, tileDragProps, dropStyle, tint, onMenu }: {
// [feature:navcolors:else]
// export function NavGroupButton({ group, name, items, activeKey, count, buttonClass, badgeClass, mobile, onOpen, onRename, onUngroup, dragProps, tileDragProps, dropStyle }: {
// [/feature:navcolors]
  group: NavGroup; name: string; items: NavItem[]; activeKey: string; count: number
  /** Klasse der Schaltfläche (Größe, Farbe, aktiv) - in Shell berechnet */
  buttonClass: string; badgeClass: string; mobile: boolean
  onOpen: (key: string) => void; onRename: () => void; onUngroup: () => void
  /** Eigenschaften für die Hülle der Gruppe (ziehen, ablegen) */
  dragProps: () => React.HTMLAttributes<HTMLDivElement>
  /** Eigenschaften für die Hülle eines Symbols im Fenster */
  tileDragProps: (key: string) => React.HTMLAttributes<HTMLDivElement>
  dropStyle: (target: string, zones: Zone[], axis: 'x' | 'y') => React.CSSProperties | undefined
  // [feature:navcolors]
  /** Eigene Farbe eines Bereichs bzw. der Gruppe („g:<id>“), sonst undefined (Akzentfarbe) */
  tint?: (key: string) => string | undefined
  /** Rechtsklick auf die Gruppe („g:<id>“) oder ein Symbol im Fenster */
  onMenu?: (ev: React.MouseEvent, key: string) => void
  // [/feature:navcolors]
}) {
  const s = useStyles()
  const [open, setOpen] = useState(false)
  const { cols } = gridOf(items.length)
  // Eingestellt: ein Symbol steht für die ganze Gruppe
  const single = group.icon ? items.find(i => i.key === group.icon) : undefined
  // [feature:navcolors]
  // Farben: die Gruppe als Ganzes, darin jedes Symbol in seiner eigenen Farbe (sonst der der Gruppe)
  const groupTint = tint?.('g:' + group.id)
  const itemTint = (k: string) => tint?.(k) ?? groupTint
  // [feature:navcolors:else]
  // const groupTint: string | undefined = undefined
  // const itemTint = (_k: string): string | undefined => undefined
  // [/feature:navcolors]
  return (
    <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} positioning={mobile ? 'above' : 'after-top'} trapFocus={false}>
      <Tooltip content={name} relationship="label" positioning={mobile ? 'above' : 'after'}>
        <div style={{ position: 'relative', ...dropStyle('g:' + group.id, ['before', 'after', 'onto'], 'y') }} {...dragProps()}
          onContextMenu={onMenu ? (ev => onMenu(ev, 'g:' + group.id)) : undefined} // [feature:navcolors]
        >
          <PopoverTrigger disableButtonEnhancement>
            <Button appearance="subtle" className={buttonClass} style={{ width: 44, minWidth: 44, color: single ? itemTint(single.key) : groupTint }} aria-haspopup="dialog" aria-expanded={open} aria-label={name}
              icon={single ? <single.icon /> : <span className={s.preview}>{items.slice(0, 4).map(i => <span key={i.key} style={{ color: itemTint(i.key) }}><i.icon /></span>)}</span>} />
          </PopoverTrigger>
          {count > 0 && <CounterBadge className={badgeClass} count={count} size="small" overflowCount={999} />}
        </div>
      </Tooltip>
      <PopoverSurface className={s.surface} aria-label={name}>
        <div className={s.head}>
          <Text className={s.name}>{name}</Text>
          {!mobile && <Button size="small" appearance="subtle" onClick={() => { setOpen(false); onRename() }}>{t('Umbenennen')}</Button>}
          {!mobile && <Button size="small" appearance="subtle" onClick={() => { setOpen(false); onUngroup() }}>{t('Gruppe auflösen')}</Button>}
        </div>
        <div className={s.grid} style={{ gridTemplateColumns: `repeat(${cols}, 72px)` }}>
          {items.map(i => (
            <div key={i.key} className={s.tile} style={dropStyle(i.key, ['before', 'after'], 'x')} {...tileDragProps(i.key)}
              onContextMenu={onMenu ? (ev => onMenu(ev, i.key)) : undefined} // [feature:navcolors]
            >
              <Button appearance="subtle" className={mergeClasses(s.tileButton, i.key === activeKey && s.active)} style={{ color: itemTint(i.key) }} aria-label={i.label} aria-current={i.key === activeKey ? 'page' : undefined}
                onClick={() => { setOpen(false); onOpen(i.key) }}>
                <i.icon /><span className={s.tileLabel}>{i.label}</span>
              </Button>
              {i.count > 0 && <CounterBadge className={s.badge} count={i.count} size="small" overflowCount={999} />}
            </div>
          ))}
        </div>
      </PopoverSurface>
    </Popover>
  )
}
