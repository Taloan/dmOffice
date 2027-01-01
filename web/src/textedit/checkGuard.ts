// Formatprüfung im eigenen Thread: Die Seite bleibt bedienbar, egal wie lange der Zerleger rechnet. Eine Prüfung, die inzwischen überholt ist,
// wird übersprungen; wer nicht rechtzeitig fertig wird, wird beendet, und die Statuszeile sagt, dass nicht geprüft ist.
import type { Formatted } from './format.ts'
import type { Problem } from './json.ts'
import type { LangId } from './kinds.ts'
import { type GuardWorker, workerHost } from './workerHost.ts'

/** Zeit für eine Prüfung. Kaputtes YAML mit 2 MB braucht auf einem schnellen Rechner 4 Sekunden */
export const checkLimit = (chars: number) => 5000 + Math.ceil(chars / 1_000_000) * 10000

export function checkGuard(make: () => GuardWorker = () => new Worker(new URL('./checkWorker.ts', import.meta.url), { type: 'module', name: 'dmoffice-check' }) as unknown as GuardWorker, limit = checkLimit) {
  const host = workerHost(make)
  return {
    stop: host.stop,
    /** doc: Kennung des Textes, chars seine Länge. null: nicht geprüft (überholt, zu lange gerechnet, oder der Thread startet nicht) */
    async check(lang: LangId, doc: object, chars: number, text: () => string, wanted?: () => boolean): Promise<Problem[] | null> {
      const r = await host.ask<{ list: Problem[] }>(doc, text, { lang }, limit(chars), wanted)
      return r.verdict === 'ok' ? r.answer.list : null
    },
    /** Einrücken oder verdichten wie formatText in format.ts; null: nicht fertig geworden, oder der Thread startet nicht */
    async format(lang: LangId, doc: object, chars: number, text: () => string, unit: string | null): Promise<Formatted | null> {
      const r = await host.ask<{ done: Formatted }>(doc, text, { lang, unit }, limit(chars))
      return r.verdict === 'ok' ? r.answer.done : null
    },
  }
}
