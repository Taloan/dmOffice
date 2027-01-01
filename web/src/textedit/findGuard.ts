// Suche im eigenen Thread. Reguläre Ausdrücke laufen nur dort, nie im Thread der Seite: Ein Ausdruck kann an einem Text praktisch endlos
// rechnen, und auf der Seite ließe er sich nicht abbrechen. Der Thread durchsucht den ganzen Text und nennt die Stellen, zum Ersetzen auch
// die fertigen Ersatztexte; antwortet er nicht rechtzeitig, wird er beendet, und der Ausdruck gilt als zu aufwendig.
// Derselbe Thread zählt bei großen Dateien die Treffer, auch für schlichten Text: Ein Durchlauf über 20 MB hält die Seite sonst
// bei jedem getippten Zeichen des Suchworts für über eine Sekunde an.
import type { Find, Found, Want } from './findRun.ts'
import { type GuardWorker, workerHost } from './workerHost.ts'

export type { GuardWorker }
/** n: Zahl der Treffer im ganzen Text, at und inserts wie in findRun.ts (alles nur bei 'ok') */
export type Checked = { verdict: 'ok' | 'slow' | 'failed' } & Found

/** Zeit für einen Durchlauf: ein fester Teil und etwas je Million Zeichen (der Thread baut den Text erst auf) */
export const limitFor = (chars: number) => 1500 + Math.ceil(chars / 1_000_000) * 150

export function findGuard(make: () => GuardWorker = () => new Worker(new URL('./findWorker.ts', import.meta.url), { type: 'module', name: 'dmoffice-find' }) as unknown as GuardWorker) {
  const host = workerHost(make)
  return {
    stop: host.stop,
    /** doc: Kennung des Textes, chars seine Länge. want: was gebraucht wird. wanted: false, sobald die Frage überholt ist */
    async check(doc: object, chars: number, text: () => string, find: Find, wanted?: () => boolean, want: Want = 'count'): Promise<Checked> {
      const r = await host.ask<Found>(doc, text, { find, want }, limitFor(chars), wanted)
      if (r.verdict !== 'ok') return { verdict: r.verdict, n: 0 }
      const { n, at, inserts } = r.answer
      return { verdict: 'ok', n, ...(at ? { at } : {}), ...(inserts ? { inserts } : {}) }
    },
  }
}
