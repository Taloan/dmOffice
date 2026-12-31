/** Kalendertag eines Zeitpunkts in der Zeitzone des Geräts, als JJJJ-MM-TT für Datumsfelder. toISOString() nennt den Tag in UTC. */
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
