// Gedrehter und senkrecht gestapelter Text: Platzbedarf und Lage in der Zelle. Reine Rechnung (tests/officeTurn.test.ts); gezeichnet wird in TableGrid.tsx.
import type { Style } from './table.ts'

/** Buchstaben untereinander statt gedreht */
export const STACKED = 255
export const isTurn = (x: unknown): x is number => x === STACKED || Number.isInteger(x) && (x as number) !== 0 && Math.abs(x as number) <= 90
export const turnOf = (s: Style | undefined): number => isTurn(s?.rot) ? s.rot : 0
/** Höchste Stufe des Einzugs */
export const MAX_INDENT = 15
/** Excel: 0 bis 90 nach oben, 91 bis 180 nach unten, 255 gestapelt */
export const fromExcel = (v: number): number | undefined => { const x = v > 90 && v <= 180 ? 90 - v : v; return isTurn(x) ? x : undefined }
export const toExcel = (rot: number) => rot < 0 ? 90 - rot : rot
const sin = (rot: number) => Math.abs(Math.sin(rot * Math.PI / 180)), cos = (rot: number) => Math.abs(Math.cos(rot * Math.PI / 180))
/** Fläche, die ein Textblock der Größe w × h nach dem Drehen einnimmt */
export const turnedSize = (w: number, h: number, rot: number) => rot === STACKED ? { w, h } : { w: w * cos(rot) + h * sin(rot), h: w * sin(rot) + h * cos(rot) }
/** Länge, nach der eine Zeile umbricht, damit sie in die Höhe passt */
export const turnedRoom = (h: number, lh: number, rot: number) => Math.max(lh, (h - lh * cos(rot)) / sin(rot))
/** Textblock w × h in der Zelle: linke obere Ecke vor dem Drehen um seine Mitte. Ist er höher als die Zelle, bleibt sein Anfang sichtbar. */
export function placeTurned(cell: { w: number; h: number }, w: number, h: number, rot: number, al: 'left' | 'center' | 'right', va: 'top' | 'middle' | 'bottom', pad = 3) {
  const b = turnedSize(w, h, rot), up = rot > 0 && rot !== STACKED
  const x = al === 'left' ? pad : al === 'right' ? cell.w - b.w - pad : (cell.w - b.w) / 2
  const y = b.h > cell.h - 2 ? up ? cell.h - b.h - 2 : 2 : va === 'top' ? 2 : va === 'middle' ? (cell.h - b.h) / 2 : cell.h - b.h - 2
  return { left: x + (b.w - w) / 2, top: y + (b.h - h) / 2 }
}
/** Ausrichtung mehrerer Zeilen: Bei steilem Text läuft die Zeile senkrecht, dort zählt die senkrechte Ausrichtung */
export const turnedAlign = (rot: number, al: 'left' | 'center' | 'right', va: 'top' | 'middle' | 'bottom'): 'left' | 'center' | 'right' => Math.abs(rot) !== 90 ? al : va === 'middle' ? 'center' : (va === 'bottom') === rot > 0 ? 'left' : 'right'
/** Gestapelt: je Textzeile eine Spalte */
export const stackedColumns = (text: string) => text.split('\n').map(l => [...l].join('\n'))
