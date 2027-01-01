// Farben der Symbole im Tabelleneditor: je Aufgabe eine Farbe, überall dieselbe (Menüband, Rechtsklick, Eingabezeile).
import { useIsDark } from '../theme'

const LIGHT = { clip: '#B4560A', calc: '#107C41', number: '#1565C0', color: '#7A3FB8', insert: '#0B7680', remove: '#C4314B' }
const DARK: typeof LIGHT = { clip: '#F2AE66', calc: '#63CF8D', number: '#7DB9FF', color: '#C9A0F5', insert: '#55CBD6', remove: '#FF8F99' }
export type Tone = keyof typeof LIGHT
export const useTones = () => useIsDark() ? DARK : LIGHT

/** Auswahl für Schrift und Füllung: Spalten sind Farbtöne, Zeilen gehen von hell nach dunkel */
export const PALETTE = [
  '#F3F2F1', '#DCE9F9', '#D7F1F5', '#DFF6DD', '#FFF4CE', '#FBE3D6', '#FDE7E9', '#FBE0EE', '#EADCF4',
  '#D2D0CE', '#9DC3EE', '#8AD3DD', '#9FD89F', '#FDDC69', '#F4B183', '#F1A7AE', '#EFA6CC', '#C9A9E4',
  '#8A8886', '#1565C0', '#0F7B8F', '#107C41', '#C79300', '#D1550B', '#C4314B', '#BF2F7D', '#8764B8',
  '#1B1B1B', '#0B3A75', '#084C58', '#0B4A27', '#6B4E00', '#7A2F04', '#751D2B', '#6E1647', '#4A2F73',
]
