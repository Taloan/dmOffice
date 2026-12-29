// [feature:moduleplaces]
import { createContext, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, MenuGroup, MenuGroupHeader, MenuDivider } from '@fluentui/react-components'
import { ChevronDown16Regular } from '@fluentui/react-icons'
import { t } from '../i18n'

type Area = 'files' | 'calendar' | 'modules'
export const PlaceSlot = createContext<{ area: string; node: HTMLElement | null } | null>(null)
interface History { pins: string[]; recent: string[] }
function read(key: string): History {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    const strings = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []
    return { pins: strings(data?.pins), recent: strings(data?.recent).slice(0, 6) }
  } catch { return { pins: [], recent: [] } }
}
interface Props {
  area: Area; user: string; current: string | null; title?: string; caption?: React.ReactNode
  shortcuts: string[]; choices?: string[]
  label: (id: string) => string | undefined
  open: (id: string) => void
}
export function PlaceMenu(props: Props) {
  const slot = useContext(PlaceSlot)
  if (props.area !== 'modules' && (slot?.area !== props.area || !slot.node)) return null
  const storageKey = 'dmoffice.moduleplaces.' + props.area + '.' + props.user
  const menu = <Places key={storageKey} {...props} storageKey={storageKey} />
  return props.area === 'modules' ? menu : createPortal(menu, slot!.node!)
}
function Places({ area, title: customTitle, caption, current, shortcuts, choices = [], label, open, storageKey }: Props & { storageKey: string }) {
  const [history, setHistory] = useState(() => read(storageKey))
  useEffect(() => {
    const sync = (e: StorageEvent) => { if (!e.key || e.key === storageKey) setHistory(read(storageKey)) }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])
  const save = (next: History) => {
    setHistory(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Nur in dieser Sitzung verfügbar. */ }
  }
  useEffect(() => {
    if (!current) return
    const saved = read(storageKey)
    if (saved.recent[0] !== current) save({ ...saved, recent: [current, ...saved.recent.filter(x => x !== current)].slice(0, 6) })
  }, [current, storageKey])
  const pinned = current !== null && history.pins.includes(current)
  const pin = () => {
    if (!current) return
    const saved = read(storageKey)
    save({ ...saved, pins: saved.pins.includes(current) ? saved.pins.filter(x => x !== current) : [...saved.pins, current] })
  }
  const group = (name: string, ids: string[]) => {
    const available = ids.filter(x => label(x) !== undefined)
    return available.length > 0 && <MenuGroup><MenuGroupHeader>{name}</MenuGroupHeader>{available.map(id =>
      <MenuItem key={id} onClick={() => open(id)}>{label(id)}</MenuItem>)}</MenuGroup>
  }
  const title = customTitle ?? (area === 'files' ? t('Dateien') : t('Kalender'))
  const recent = history.recent.filter(x => !history.pins.includes(x))
  return <Menu><MenuTrigger disableButtonEnhancement><button className="dm-place-trigger">{caption ?? <span className="dm-place-name">{title}</span>}<ChevronDown16Regular /></button></MenuTrigger>
    <MenuPopover style={{ maxHeight: '70vh', overflowY: 'auto' }}><MenuList>
      {group(t('Angeheftet'), history.pins)}
      {group(t('Zuletzt besucht'), recent)}
      {group(title, [...shortcuts, ...choices.filter(x => !history.pins.includes(x) && !recent.includes(x))])}
      {current && <><MenuDivider /><MenuItem onClick={pin}>{pinned ? t('Aktuellen Ort lösen') : t('Aktuellen Ort anheften')}</MenuItem></>}
    </MenuList></MenuPopover></Menu>
}
// [/feature:moduleplaces]
