// Zuletzt gewählte Farbe je Farbknopf (ColorSplit.tsx), gilt bis zum Schließen des Fensters. null: keine Farbe bzw. automatisch.
export type ColorUse = 'text' | 'fill' | 'marker'

const colors: Record<ColorUse, string | null> = { text: '#C4314B', fill: '#FDDC69', marker: '#FDDC69' }
const watchers = new Set<() => void>()

export const lastColor = (use: ColorUse) => colors[use]
export function rememberColor(use: ColorUse, color: string | null) {
  if (colors[use] === color) return
  colors[use] = color
  watchers.forEach(w => w())
}
export const watchColors = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }
