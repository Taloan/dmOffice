import { fmtTime } from '../shell/hooks'
import { dueClock } from './due'

/** Uhrzeit einer Fälligkeit zum Anzeigen, leer bei ganztägig */
export const dueTime = (x: { due?: string | null; dueAllDay?: boolean }) => dueClock(x) && fmtTime(new Date(x.due!))
