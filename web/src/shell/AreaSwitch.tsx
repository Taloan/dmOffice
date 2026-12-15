// Umschalter zwischen zwei Bereichen oben in der linken Spalte (DMS: Ablage und Tresor, Finanzen: persönliches und serverweites Buch).
// Jeder Bereich hat seine eigene Farbe; darunter stehen nur die Menüpunkte des gewählten Bereichs.
// Passen die Namen nicht nebeneinander, stehen die Bereiche untereinander.
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import React from 'react'

const useStyles = makeStyles({
  areas: { display: 'flex', flexWrap: 'wrap', flexShrink: 0, margin: '8px 8px 4px', border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium, overflow: 'hidden' },
  area: { display: 'flex', flexGrow: 1, flexShrink: 0, flexBasis: 'auto', maxWidth: '100%', boxSizing: 'border-box', alignItems: 'center', justifyContent: 'center', gap: '4px', minWidth: 0, padding: '6px 2px', border: 'none', background: 'transparent', color: 'inherit',
    font: 'inherit', cursor: 'pointer', ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover }, '& > svg': { flexShrink: 0 } },
  label: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  brand: { backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2, ':hover': { backgroundColor: tokens.colorBrandBackground2 } },
  green: { backgroundColor: tokens.colorPaletteGreenBackground2, color: tokens.colorPaletteGreenForeground2, ':hover': { backgroundColor: tokens.colorPaletteGreenBackground2 } },
  orange: { backgroundColor: tokens.colorPaletteDarkOrangeBackground2, color: tokens.colorPaletteDarkOrangeForeground2, ':hover': { backgroundColor: tokens.colorPaletteDarkOrangeBackground2 } },
})

export function AreaSwitch({ children }: { children: React.ReactNode }) {
  const s = useStyles()
  return <div className={s.areas}>{children}</div>
}

/** Ein Bereich; tone ist seine Farbe, solange er gewählt ist. trailing steht hinter dem Namen (etwa ein Zähler). */
export function AreaButton({ tone, active, icon, label, trailing, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone: 'brand' | 'green' | 'orange'; active: boolean; icon: React.ReactNode; label: string; trailing?: React.ReactNode
}) {
  const s = useStyles()
  return <button type="button" aria-pressed={active} className={mergeClasses(s.area, active && s[tone], className)} {...rest}>
    {icon}<span className={s.label}>{label}</span>{trailing}
  </button>
}
