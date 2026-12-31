// Rückfrage beim Schließen eines Dialogs: Hat der Benutzer wirklich etwas geändert?
// Angaben, die der Dialog selbst setzt (Hinweise aus dem Lesen des Bons, Beleg-Zuordnung zum Inventar), zählen nicht, leere Felder sind gleich.

const OWN = new Set(['unsure', 'calc', 'crop', 'catFrom', 'tax', 'ref'])

const clean = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(x => clean(x) ?? {})
  if (v && typeof v === 'object') {
    const out = Object.entries(v).filter(([k]) => !OWN.has(k)).map(([k, x]) => [k, clean(x)] as const)
      .filter(([, x]) => x !== undefined).sort(([a], [b]) => a < b ? -1 : 1)
    return Object.fromEntries(out)
  }
  return v === null || v === '' || v === 0 || v === false ? undefined : v
}

export const changed = (now: unknown, before: unknown): boolean => JSON.stringify(clean(now)) !== JSON.stringify(clean(before))
