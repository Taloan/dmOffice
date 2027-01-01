// Vorlagen der bedingten Formatierung: Datenbalken, Farbskalen und Gruppen der Symbolsätze. Reine Daten (tests/officeConds.test.ts).
// Oberfläche in CondsMenu.tsx und CondsUi.tsx, Namen in condNames.ts.
import { type CondRule, evenPoints, type Point } from './conds.ts'

/** Regel, die nur vom Wert abhängt und ohne weitere Angaben gilt */
export type Visual = Pick<CondRule, 'k' | 'pts' | 'set' | 'c' | 'neg' | 'solid'>

export const COLOR_IDS = { '#638EC6': 'blue', '#63C384': 'green', '#FF555A': 'red', '#FFB628': 'orange', '#008AEF': 'light', '#D6007B': 'purple' } as const
export const BARS = Object.keys(COLOR_IDS) as (keyof typeof COLOR_IDS)[]
export const NEGATIVE = '#FF0000'
export const barRule = (c: string, solid = false): Visual => ({ k: 'bar', pts: [{ t: 'auto' }, { t: 'auto' }], c, neg: NEGATIVE, ...(solid ? { solid: true as const } : {}) })

const R = '#F8696B', Y = '#FFEB84', G = '#63BE7B', B = '#5A8AC6', W = '#FCFCFF', PALE = '#FFEF9C'
/** Farbe des kleinsten Werts zuerst; der Name nennt die Farbe des größten Werts zuerst */
export const SCALES: string[][] = [[R, Y, G], [G, Y, R], [R, W, G], [G, W, R], [R, W, B], [B, W, R], [R, W], [W, R], [W, G], [G, W], [PALE, G], [G, PALE]]
export const SCALE_IDS: Record<string, 'red' | 'yellow' | 'green' | 'blue' | 'white'> = { [R]: 'red', [Y]: 'yellow', [PALE]: 'yellow', [G]: 'green', [B]: 'blue', [W]: 'white' }
export const scalePoints = (c: string[]): Point[] => c.map((x, i) => i === 0 ? { t: 'min', c: x } : i === c.length - 1 ? { t: 'max', c: x } : { t: 'pctl', v: '50', c: x })
export const scaleRule = (c: string[]): Visual => ({ k: 'scale', pts: scalePoints(c) })

/** Symbolsätze nach Gruppen, je Zeile einer oder zwei */
export const ICON_GROUPS: ['ways' | 'shapes' | 'signs' | 'ratings', string[][]][] = [
  ['ways', [['3Arrows', '3ArrowsGray'], ['3Triangles', '4ArrowsGray'], ['4Arrows', '5ArrowsGray'], ['5Arrows']]],
  ['shapes', [['3TrafficLights1', '3TrafficLights2'], ['3Signs', '4TrafficLights'], ['4RedToBlack']]],
  ['signs', [['3Symbols', '3Symbols2'], ['3Flags']]],
  ['ratings', [['3Stars', '4Rating'], ['5Quarters', '5Rating'], ['5Boxes']]],
]
export const iconRule = (set: string): Visual => ({ k: 'icons', set, pts: evenPoints(set) })
