// Ein Speichervorgang mit Versionsschutz, der auch eine verlorene Antwort verkraftet: Bricht die Verbindung ab, weiß der Editor nicht, ob
// der Server geschrieben hat. Jeder Stand ohne Antwort bleibt deshalb vorgemerkt. Meldet ein späterer Versuch „inzwischen geändert“ und
// in der Datei steht einer dieser Stände, war es der eigene und kein fremder.
import { sha256 } from '@noble/hashes/sha2.js'
import { sameBytes } from './bytes.ts'
import type { TextSource } from './source.ts'

export interface OpenSends {
  /** Gibt es einen Versuch, von dem offen ist, ob er geschrieben hat? */
  any(): boolean
  clear(): void
  add(data: Uint8Array, explicit: boolean): void
  /** War dieser Stand dabei? explicit: ob er ausdrücklich gespeichert wurde (der erste Versuch zählt, nur der kann geschrieben haben) */
  find(data: Uint8Array): { explicit: boolean } | null
}
/** Gemerkt wird je Stand nur eine Prüfsumme: Ohne Verbindung sammeln sich viele Versuche an, und eine Datei kann 20 MB haben */
export function openSends(): OpenSends {
  const seen = new Map<string, boolean>(), key = (d: Uint8Array) => Array.from(sha256(d), x => x.toString(16).padStart(2, '0')).join('')
  return { any: () => seen.size > 0, clear: () => seen.clear(), add: (d, explicit) => { const k = key(d); if (!seen.has(k)) seen.set(k, explicit) }, find: d => { const e = seen.size ? seen.get(key(d)) : undefined; return e === undefined ? null : { explicit: e } } }
}

/** Hat der Server (oder das Fenster von dmOffice Drive) klar abgelehnt? Dann ist nichts geschrieben. Bei 5xx kann ein Proxy davor geantwortet haben */
const statusOf = (e: unknown) => (e as { status?: unknown } | null)?.status
const refused = (e: unknown) => { const s = statusOf(e); return typeof s === 'number' ? s >= 400 && s < 500 && s !== 408 : (e as Error)?.name === 'Gone' }

/** done: data steht in der Datei; auto: von selbst gespeichert, Strg+S macht daraus noch eine eigene Version. again: Dort steht ein früherer eigener Stand, mit dem neuen etag noch einmal schreiben. conflict: ein fremder */
export async function send(source: Pick<TextSource, 'read' | 'write'>, data: Uint8Array, etag: string, o: { sitting: string; explicit: boolean }, open: OpenSends): Promise<{ kind: 'done'; etag: string; auto: boolean } | { kind: 'again'; etag: string } | { kind: 'conflict' }> {
  try {
    const next = await source.write(data, etag, o)
    open.clear()
    return { kind: 'done', etag: next, auto: !o.explicit }
  } catch (e) {
    if (statusOf(e) !== 409) { if (!refused(e)) open.add(data, o.explicit); throw e }
    const there = await source.read()
    const mine = sameBytes(there.data, data), own = open.find(there.data)
    if (!mine && !own) return { kind: 'conflict' }
    // Bei „again“ bleibt vorgemerkt, dass in der Datei ein anderer Stand steht als zuletzt gemeldet: Wer die Änderung inzwischen
    // zurückgenommen hat, sähe sonst „Gespeichert“, obwohl sie noch in der Datei steht
    if (!mine) return { kind: 'again', etag: there.etag }
    open.clear()
    return { kind: 'done', etag: there.etag, auto: own ? !own.explicit : false }
  }
}
