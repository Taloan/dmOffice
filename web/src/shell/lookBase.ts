// Flächen und Hervorhebungen der Gestaltung als reine Farbwerte (docs/gestaltung.md); die Bausteine dazu stehen in look.tsx.
import { tokens } from '@fluentui/react-components'

/** Fläche mit einem Hauch der Akzentfarbe. */
const tint = (pct: number, base: string) => `color-mix(in srgb, ${tokens.colorBrandBackground2} ${pct}%, ${base})`

export const look = {
  /** Seite hinter den Spalten und Kacheln */
  page: tint(30, tokens.colorNeutralBackground3),
  /** Spalte, Kachel, Projektkarte */
  pane: tint(26, tokens.colorNeutralBackground2),
  /** Karte in einer Spalte, Kasten im Panel */
  card: tint(22, tokens.colorNeutralBackground1),
  /** Seitenpanel */
  panel: tint(14, tokens.colorNeutralBackground1),
  /** Leicht abgehobene Fläche auf jeder Unterlage (Zähler, Balkenspur) */
  raise: `color-mix(in srgb, ${tokens.colorNeutralForeground1} 9%, transparent)`,
  line: `color-mix(in srgb, ${tokens.colorBrandStroke2} 35%, ${tokens.colorNeutralStroke2})`,
  /** Nebenangaben */
  mute: tokens.colorNeutralForeground3,
  /** Unwichtiges */
  faint: tokens.colorNeutralForeground4,
  ink: tokens.colorNeutralForeground1,
}

/** Hervorhebungen (feste Bedeutung: grün in Ordnung, gelb zu beachten, rot Fehler, blau Information; violett, türkis und beere unterscheiden nur). */
export const accent = {
  blue: tokens.colorPaletteBlueBorderActive,
  amber: tokens.colorPaletteMarigoldBorderActive,
  green: tokens.colorPaletteGreenBorderActive,
  rose: tokens.colorPaletteRedBorderActive,
  violet: tokens.colorPaletteLavenderBorderActive,
  cyan: tokens.colorPaletteLightTealBorderActive,
  berry: tokens.colorPaletteBerryBorderActive,
  faint: tokens.colorNeutralForeground4,
}

/** Getönter Grund in einer Farbe (Pillen, Symbolflächen). */
export const soft = (c: string, pct = 20) => `color-mix(in srgb, ${c} ${pct}%, transparent)`
/** Schrift in einer Farbe, die auf hellem wie dunklem Grund lesbar bleibt. */
export const inkOf = (c: string) => `color-mix(in srgb, ${c} 62%, ${tokens.colorNeutralForeground1})`
