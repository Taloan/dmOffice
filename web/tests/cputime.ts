/** Verbrauchte Rechenzeit in ms seit start; anders als die Uhr zählt sie nicht mit, dass der Rechner nebenher anderes tut */
export function cpuMs(start = 0): number { const u = process.cpuUsage(); return (u.user + u.system) / 1000 - start }
