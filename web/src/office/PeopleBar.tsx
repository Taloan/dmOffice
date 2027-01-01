// Anwesende in der Kopfzeile. Ein Klick zeigt die Namen und die Stelle, an der jemand gerade ist.
import { Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, makeStyles, tokens } from '@fluentui/react-components'
import { t } from '../i18n'
import type { Other } from './people.ts'

const useStyles = makeStyles({
  bar: { display: 'flex', alignItems: 'center', flexShrink: 0, padding: '2px 6px', border: 'none', borderRadius: tokens.borderRadiusCircular, backgroundColor: 'transparent', cursor: 'pointer', fontFamily: 'inherit', ':hover': { backgroundColor: tokens.colorNeutralBackground3Hover }, ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` } },
  dot: { width: '28px', height: '28px', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, borderRadius: '50%', border: `2px solid ${tokens.colorNeutralBackground3}`, color: '#fff', fontSize: '11px', fontWeight: 600, ':not(:first-child)': { marginLeft: '-5px' } },
  more: { backgroundColor: tokens.colorNeutralBackground5, color: tokens.colorNeutralForeground1 },
})
export function PeopleBar({ others, max, placeOf, onGo }: { others: Other[]; max: number; placeOf: (o: Other) => string | null; onGo: (o: Other) => void }) {
  const s = useStyles()
  if (!others.length) return null
  const shown = others.length > max ? others.slice(0, max - 1) : others, label = others.length === 1 ? others[0].self ? t('In einem weiteren Fenster geöffnet') : t('{name} bearbeitet mit', { name: others[0].name }) : t('{n} weitere Fenster geöffnet', { n: others.length })
  return <Menu>
    <MenuTrigger disableButtonEnhancement><button type="button" data-people="" className={s.bar} title={label} aria-label={label} onMouseDown={e => e.preventDefault()}>
      {shown.map(o => <span key={o.id} className={s.dot} style={{ backgroundColor: o.color }}>{o.initials}</span>)}
      {others.length > shown.length && <span className={s.dot + ' ' + s.more}>+{others.length - shown.length}</span>}
    </button></MenuTrigger>
    <MenuPopover><MenuList>{others.map(o => <MenuItem key={o.id} icon={<span className={s.dot} style={{ backgroundColor: o.color, width: 24, height: 24, border: 'none', fontSize: 10 }}>{o.initials}</span>} secondaryContent={placeOf(o) ?? undefined} disabled={!o.box} onClick={() => onGo(o)}>{o.name}</MenuItem>)}</MenuList></MenuPopover>
  </Menu>
}
