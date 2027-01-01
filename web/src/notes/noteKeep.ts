// Nicht übertragener Text der Notizen auf diesem Gerät: Er überdauert Neuladen, Schließen des Tabs und Beenden, bis der Server ihn
// bestätigt hat. Je Text ein eigener Eintrag im Browser, damit sich Tabs beim Schreiben nicht in die Quere kommen.
import type { PendingNote } from './noteOutbox'

export interface KeptNote extends Omit<PendingNote, 'done'> {
  /** Benutzer, dem der Text gehört, und Tab, der sich gerade um ihn kümmert */
  user: string
  tab: string
  /** Warum nur noch die Kopie bleibt */
  why?: 'stale' | 'refused'
  stuck?: boolean
  at: number
}

const PREFIX = 'dmoffice.notes.unsent.'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

export function createNoteKeep(store: () => Store, user: () => string | null, tab: string) {
  let count = 0
  // Der Benutzer, mit dem dieser Tab begann: Hat sich inzwischen ein anderer angemeldet, gehört der Text ihm nicht
  let first: string | null = null
  const me = () => { const u = user(); first ??= u; return u && u === first ? u : null }
  return {
    tab,
    newKey: () => `${tab}.${++count}`,
    /** Ablegen; false: nicht abgelegt. Texte aus dem Tresor lägen hier unverschlüsselt und bleiben deshalb draußen. */
    put(key: string, p: Omit<KeptNote, 'user' | 'tab' | 'at'>): boolean {
      if (p.base !== '/api/notes') return false
      try {
        const u = me()
        if (!u) return false
        const { base, id, body, blocks, text, folder, why, stuck } = p
        store().setItem(PREFIX + key, JSON.stringify({ base, id, body, blocks, text, folder, why, stuck, user: u, tab, at: Date.now() } satisfies KeptNote))
        return true
      } catch {
        // Speicher voll: Der vorige Stand bleibt liegen, bis der Text angekommen ist - besser als keiner
        return false
      }
    },
    drop(key: string) { try { store().removeItem(PREFIX + key) } catch { /* kein Speicher */ } },
    /** Was andere Tabs dieses Benutzers abgelegt haben, ältestes zuerst. Ob sie noch offen sind, sagt askTabs. */
    left(): { key: string; note: KeptNote }[] {
      const res: { key: string; note: KeptNote }[] = []
      try {
        const s = store(), u = me()
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i)
          if (!k?.startsWith(PREFIX)) continue
          try {
            const n = JSON.parse(s.getItem(k) ?? '') as KeptNote
            if (u && n.user === u && n.tab !== tab && n.base === '/api/notes' && typeof n.id === 'number' && Array.isArray(n.blocks) && typeof n.text === 'string')
              res.push({ key: k.slice(PREFIX.length), note: n })
          } catch { /* unlesbar */ }
        }
      } catch { /* kein Speicher */ }
      return res.sort((a, b) => a.note.at - b.note.at)
    },
  }
}

/** Antwortet anderen Tabs, dass dieser noch offen ist, und fragt, welche es sind. Ohne BroadcastChannel gilt keiner als offen. */
export function tabRoll(tab: string) {
  type Msg = { t: 'who' | 'here'; tab: string }
  let ch: BroadcastChannel | null = null
  const heard = new Set<string>()
  try {
    ch = new BroadcastChannel('dmoffice-notes')
    ch.onmessage = (e: MessageEvent<Msg>) => {
      if (e.data?.t === 'who') ch?.postMessage({ t: 'here', tab } satisfies Msg)
      else if (e.data?.t === 'here') heard.add(e.data.tab)
    }
  } catch { /* nicht vorhanden */ }
  return async (wait = 400): Promise<Set<string>> => {
    if (!ch) return heard
    heard.clear()
    ch.postMessage({ t: 'who', tab } satisfies Msg)
    await new Promise(r => setTimeout(r, wait))
    return heard
  }
}
