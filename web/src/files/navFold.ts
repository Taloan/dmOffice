// [feature:navaccordion]
/**
 * Nur k aufklappen, alle anderen zuklappen. Der Bereich keep (mit dem aktuellen Ordner) behält seinen Zustand: Wer ihn selbst
 * zugeklappt hat, bekommt ihn beim Aufklappen eines anderen Bereichs nicht wieder aufgeklappt.
 */
export function onlyArea(v: Record<string, boolean>, keys: string[], k: string, keep: string | null, shut: (x: string) => boolean): Record<string, boolean> {
  const n = { ...v }
  for (const x of new Set([...keys, k])) n[x] = x === k ? false : x === keep ? shut(x) : true
  return n
}
// [/feature:navaccordion]
