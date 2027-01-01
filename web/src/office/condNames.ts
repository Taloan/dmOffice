// Namen der Vorlagen für die bedingte Formatierung, auch für Hilfstechnik.
import { t } from '../i18n'
import { COLOR_IDS, SCALE_IDS } from './condPresets.ts'

const color = (id: string) => ({ red: t('table|Rot'), yellow: t('table|Gelb'), green: t('table|Grün'), blue: t('table|Blau'), white: t('table|Weiß'), orange: t('table|Orange'), light: t('table|Hellblau'), purple: t('table|Violett') })[id] ?? id
export const barName = (c: string, solid: boolean) => t(solid ? 'Datenbalken {color}, einfarbig' : 'Datenbalken {color}, Farbverlauf', { color: color(COLOR_IDS[c as keyof typeof COLOR_IDS]) })
/** Vom größten zum kleinsten Wert */
export const scaleName = (c: string[]) => t('Farbskala {colors}', { colors: [...c].reverse().map(x => color(SCALE_IDS[x])).join(' – ') })
export const groupTitle = (g: string) => g === 'ways' ? t('Richtung') : g === 'shapes' ? t('table|Formen') : g === 'signs' ? t('Indikatoren') : t('Bewertungen')
export const setName = (k: string): string => ({
  '3Arrows': t('3 Pfeile, farbig'), '3ArrowsGray': t('3 Pfeile, grau'), '3Triangles': t('3 Dreiecke'), '4Arrows': t('4 Pfeile, farbig'), '4ArrowsGray': t('4 Pfeile, grau'), '5Arrows': t('5 Pfeile, farbig'), '5ArrowsGray': t('5 Pfeile, grau'),
  '3TrafficLights1': t('3 Ampelfarben'), '3TrafficLights2': t('3 Ampelfarben mit Rahmen'), '4TrafficLights': t('4 Ampelfarben'), '3Signs': t('3 Formen: Raute, Dreieck, Kreis'), '4RedToBlack': t('4 Kreise, Schwarz bis Rot'),
  '3Symbols': t('3 Zeichen im Kreis'), '3Symbols2': t('3 Zeichen'), '3Flags': t('3 Flaggen'), '3Stars': t('3 Sterne'), '4Rating': t('4 Balkenstufen'), '5Rating': t('5 Balkenstufen'), '5Quarters': t('5 Viertelkreise'), '5Boxes': t('5 Kästchenstufen'),
})[k] ?? k
