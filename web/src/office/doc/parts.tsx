// Bausteine des Menübands im Dokument: gleiche Knöpfe, Farben und Auswahlfelder für Text und rechnende Tabelle.
import { Button, Menu, MenuList, MenuPopover, MenuTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronDown16Regular, type FluentIcon } from '@fluentui/react-icons'
import { useIsMobile } from '../../shell/mobile'
import { RibbonButton } from '../../shell/Ribbon'
import { ColorSplit } from '../ColorSplit'
import type { ColorUse } from '../lastColor.ts'
import { keyTip } from '../keyTip.ts'

export const usePartStyles = makeStyles({
  two: { display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '4px', flexShrink: 0, padding: '0 2px' },
  row: { display: 'flex', alignItems: 'center', gap: '2px', height: '32px', flexShrink: 0, '@media (max-width: 640px)': { height: '40px' } },
  btn: { minWidth: '32px', width: '32px', height: '32px', padding: 0 },
  btnTouch: { minWidth: '40px', width: '40px', height: '40px' },
  on: { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandBackground} 20%, transparent)`, color: tokens.colorNeutralForeground1, ':hover': { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandBackground} 30%, transparent)`, color: tokens.colorNeutralForeground1 } },
  ico: { position: 'relative', display: 'inline-flex' },
  pick: { justifyContent: 'space-between', fontWeight: 400, padding: '0 6px 0 10px', border: `1px solid ${tokens.colorNeutralStroke2}` },
  cut: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
})
export const keepFocus = (e: React.MouseEvent) => e.preventDefault()

export function useParts<T extends string>(tone: Record<T, string>) {
  const s = usePartStyles(), mobile = useIsMobile()
  const button = (label: string, I: FluentIcon, x?: T, o: { on?: boolean; off?: boolean; run?: () => void; /** Tasten für den Hinweis */ keys?: string } = {}) => (
    <Button appearance="subtle" className={mergeClasses(s.btn, mobile && s.btnTouch, o.on && s.on)} icon={<span className={s.ico}><I style={x && !o.off ? { color: tone[x] } : undefined} /></span>}
      title={label + (o.keys ? keyTip(o.keys) : '')} aria-label={label} aria-pressed={o.on} disabled={o.off} onMouseDown={keepFocus} onClick={o.run} />)
  const big = (label: string, I: FluentIcon, x: T | null, run: () => void, o: { off?: boolean; on?: boolean; /** Warum der Knopf aus ist, für den Hinweis */ why?: string } = {}) => <RibbonButton title={o.off && o.why ? `${label}: ${o.why}` : undefined} icon={<I style={x && !o.off ? { color: tone[x] } : undefined} />} label={label} disabled={o.off} aria-pressed={o.on} className={o.on ? s.on : undefined} onMouseDown={keepFocus} onClick={run} />
  const menu = (trigger: React.ReactElement, items: React.ReactNode) => <Menu><MenuTrigger disableButtonEnhancement>{trigger}</MenuTrigger><MenuPopover style={{ maxHeight: 440, overflowY: 'auto' }}><MenuList>{items}</MenuList></MenuPopover></Menu>
  return {
    s, button, big, menu,
    stack: (a: React.ReactNode, b: React.ReactNode) => mobile ? <div className={s.row}>{a}{b}</div> : <div className={s.two}><div className={s.row}>{a}</div><div className={s.row}>{b}</div></div>,
    bigMenu: (label: string, I: FluentIcon, x: T, items: React.ReactNode, off = false) => menu(<RibbonButton icon={<I style={off ? undefined : { color: tone[x] }} />} label={label} disabled={off} />, items),
    color: (use: ColorUse, label: string, x: T, value: string | undefined, none: string, set: (c: string | null) => void) => <ColorSplit use={use} label={label} tone={tone[x]} value={value} none={none} set={c => set(c && c.toLowerCase())} />,
    // [feature:officeribbon]
    pick: (label: string, value: string, width: number, items: React.ReactNode, off = false) => menu(
      <Button appearance="outline" disabled={off} className={s.pick} icon={<ChevronDown16Regular />} iconPosition="after" style={{ minWidth: width, width, height: mobile ? 36 : 30 }} aria-label={label} title={label}><span className={s.cut}>{value}</span></Button>, items),
    // [feature:officeribbon:else]
    // pick: (label: string, value: string, width: number, items: React.ReactNode) => menu(
    //   <Button appearance="outline" className={s.pick} icon={<ChevronDown16Regular />} iconPosition="after" style={{ minWidth: width, width, height: mobile ? 36 : 30 }} aria-label={label} title={label}><span className={s.cut}>{value}</span></Button>, items),
    // [/feature:officeribbon]
  }
}
