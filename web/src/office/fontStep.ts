// „Schrift vergrößern“ und „Schrift verkleinern“ in Tabelle und Dokument: nächste Größe der Liste, darüber hinaus in Zehnerschritten, darunter einzeln.
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48]
const LAST = FONT_SIZES[FONT_SIZES.length - 1]

export function fontStep(size: number, dir: 1 | -1, min = 4, max = 200): number {
  const next = dir > 0
    ? size < FONT_SIZES[0] ? Math.floor(size) + 1 : FONT_SIZES.find(x => x > size) ?? (Math.floor(size / 10) + 1) * 10
    : size <= FONT_SIZES[0] ? Math.ceil(size) - 1 : size > LAST + 2 ? Math.max(LAST, (Math.ceil(size / 10) - 1) * 10) : [...FONT_SIZES].reverse().find(x => x < size)!
  // Eine Größe außerhalb der Grenzen (aus Excel oder Word) springt beim Vergrößern nicht zurück und umgekehrt
  return dir > 0 ? Math.max(size, Math.min(max, next)) : Math.min(size, Math.max(min, next))
}
