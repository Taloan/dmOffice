// Office-Editor verlassen: Der Editor läuft in einem Rahmen und gibt Eingaben erst kurz danach an den Office-Server weiter.
// Wird der Rahmen vorher entfernt, sind sie weg. Hier steht, wann alles übergeben ist.

export interface LeaveState {
  /** Der Editor meldet Änderungen, die der Office-Server noch nicht hat */
  unsent: boolean
  /** Collabora: Speichern ist angefordert, die Antwort steht aus */
  asked: boolean
  /** Collabora: Speichern ist gescheitert */
  failed: boolean
}
export const leaveState = (): LeaveState => ({ unsent: false, asked: false, failed: false })

/** Nachricht des Editors (WOPI PostMessage) in den Zustand übernehmen. */
export function onEditorMessage(s: LeaveState, id: unknown, values: any) {
  if (id === 'Doc_ModifiedStatus') s.unsent = !!values?.Modified
  else if (id === 'Action_Save_Resp') {
    s.asked = false
    s.failed = values?.success === false && values?.result !== 'unmodified'
    if (!s.failed) s.unsent = false
  }
}

/** Solange muss es ruhig sein: Die Meldung über die letzte Eingabe kommt selbst mit etwas Verzögerung. */
export const QUIET = 600
/** Office-Server, die weder Änderungen melden noch auf Speichern antworten: so lange brauchen sie erfahrungsgemäß. */
export const QUIET_SILENT = 3000
/** Länger wartet das Verlassen nicht, dann entscheidet der Benutzer. */
export const LIMIT = 8000

/** true: alles übergeben; false: gescheitert oder zu lange gewartet. */
export async function settled(s: LeaveState, quiet = QUIET, limit = LIMIT, step = 50,
  now = () => performance.now(), sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))): Promise<boolean> {
  const start = now()
  let calm = start
  for (;;) {
    if (s.failed) return false
    const t = now()
    if (s.unsent || s.asked) calm = t
    else if (t - calm >= quiet) return true
    if (t - start >= limit) return false
    await sleep(step)
  }
}
