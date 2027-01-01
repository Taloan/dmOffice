// Farbknopf in Tabelle und Dokument: Ein Klick setzt die zuletzt gewählte Farbe (Farbfeld im Symbol), der Pfeil öffnet die Auswahl.
import { useSyncExternalStore } from 'react'
import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronDown12Regular, ColorFill20Regular, ColorFillAccent20Regular, Highlight20Regular, HighlightAccent20Filled, TextColor20Regular, TextColorAccent20Filled, type FluentIcon } from '@fluentui/react-icons'
import { t } from '../i18n'
import { useIsMobile } from '../shell/mobile'
import { type ColorUse, lastColor, rememberColor, watchColors } from './lastColor.ts'
import { PALETTE } from './tones.ts'

const useStyles = makeStyles({
  split: { display: 'inline-flex', flexShrink: 0, borderRadius: tokens.borderRadiusMedium, ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  /** Symbol wie bei den übrigen Knöpfen 6 px vom Rand, der Pfeil direkt daneben */
  main: { minWidth: '27px', width: '27px', height: '32px', padding: '0 1px 0 6px', borderTopRightRadius: 0, borderBottomRightRadius: 0 },
  arrow: { minWidth: '14px', width: '14px', height: '32px', padding: '0 2px 0 0', borderTopLeftRadius: 0, borderBottomLeftRadius: 0 },
  mainTouch: { minWidth: '36px', width: '36px', height: '40px', padding: '0 4px 0 12px' },
  arrowTouch: { minWidth: '36px', width: '36px', height: '40px', padding: '0 16px 0 8px' },
  ico: { position: 'relative', display: 'inline-flex' },
  line: { position: 'relative' },
  /** Farbfeld des Symbols, liegt genau unter dem Umriss */
  field: { position: 'absolute', inset: 0 },
  palette: { display: 'grid', gridTemplateColumns: 'repeat(9, 24px)', gap: '4px', padding: '6px' },
  swatch: { minWidth: 0, minHeight: 0, maxWidth: 'none', width: '24px', height: '24px', padding: 0, borderRadius: tokens.borderRadiusMedium, boxShadow: 'inset 0 0 0 1px rgba(128,128,128,.35)', ':hover': { transform: 'scale(1.15)' } },
  swatchOn: { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '1px' },
})
/** Symbol und sein Farbfeld */
const ICONS: Record<ColorUse, [FluentIcon, FluentIcon]> = {
  text: [TextColor20Regular, TextColorAccent20Filled], fill: [ColorFill20Regular, ColorFillAccent20Regular], marker: [Highlight20Regular, HighlightAccent20Filled],
}
const keep = (e: React.MouseEvent) => e.preventDefault()

export function ColorSplit({ use, label, tone, value, none, set }: {
  use: ColorUse; label: string; tone: string
  /** Farbe an der Schreibmarke bzw. in der aktiven Zelle, in der Auswahl umrandet */
  value: string | undefined
  /** Beschriftung für „keine Farbe“ */
  none: string
  set: (c: string | null) => void
}) {
  const s = useStyles(), mobile = useIsMobile(), last = useSyncExternalStore(watchColors, () => lastColor(use)), [I, Field] = ICONS[use]
  const choose = (c: string | null) => { rememberColor(use, c); set(c) }
  return (
    <span className={s.split} role="group" aria-label={label}>
      <Button appearance="subtle" className={mergeClasses(s.main, mobile && s.mainTouch)} title={label} aria-label={label} onMouseDown={keep} onClick={() => set(last)}
        icon={<span className={s.ico}><Field className={s.field} data-color={last ?? ''} style={{ color: last ?? (use === 'text' ? tokens.colorNeutralForeground1 : 'transparent') }} /><I className={s.line} style={{ color: tone }} /></span>} />
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <Button appearance="subtle" className={mergeClasses(s.arrow, mobile && s.arrowTouch)} icon={<ChevronDown12Regular />} title={`${label}: ${t('Farbe wählen')}`} aria-label={`${label}: ${t('Farbe wählen')}`} onMouseDown={keep} />
        </MenuTrigger>
        <MenuPopover><MenuList>
          <MenuItem onClick={() => choose(null)}>{none}</MenuItem>
          <div className={s.palette}>{PALETTE.map(c => <MenuItem key={c} className={mergeClasses(s.swatch, value?.toLowerCase() === c.toLowerCase() && s.swatchOn)} style={{ background: c }} aria-label={c} title={c} onClick={() => choose(c)} />)}</div>
        </MenuList></MenuPopover>
      </Menu>
    </span>)
}
