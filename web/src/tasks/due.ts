/** Fälligkeit als Kalendertag des Geräts (JJJJ-MM-TT) - slice(0, 10) wäre bei Zeitangaben der Tag in UTC */
export const dueDay = (due: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return due
  const d = new Date(due), two = (n: number) => String(n).padStart(2, '0')
  return isNaN(d.getTime()) ? due.slice(0, 10) : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export interface Due { due: string | null; dueAllDay: boolean }

const timed = (x: { due?: string | null; dueAllDay?: boolean }) => !!x.due && x.dueAllDay === false

/** Uhrzeit für ein Zeitfeld (HH:MM), leer bei ganztägig */
export const dueClock = (x: { due?: string | null; dueAllDay?: boolean }) => {
  if (!timed(x)) return ''
  const d = new Date(x.due!)
  return isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Tag und Uhrzeit zusammen; ohne Uhrzeit ganztägig, ohne Tag gar keine Fälligkeit */
export const makeDue = (day: string, clock: string): Due =>
  !day ? { due: null, dueAllDay: true } : clock ? { due: new Date(`${day}T${clock}`).toISOString(), dueAllDay: false } : { due: day, dueAllDay: true }
