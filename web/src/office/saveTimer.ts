/** Nach der letzten Änderung so lange warten; bei ununterbrochener Arbeit spätestens SAVE_LATEST nach der ersten ungespeicherten */
export const SAVE_AFTER = 3000, SAVE_LATEST = 10000
/** Wartezeit bis zum Speichern. since: Zeitpunkt der ersten ungespeicherten Änderung */
export const saveDelay = (since: number, now: number) => Math.max(0, Math.min(SAVE_AFTER, since + SAVE_LATEST - now))
