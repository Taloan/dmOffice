// Kommentare kopierter Zellen für andere Tabs. Ins HTML der Zwischenablage kommt nur eine Zufallskennung: Andere Programme bekommen weder Text noch Namen,
// und eine Webseite kann keine Kommentare unter fremdem Namen unterschieben. Der kopierende Tab behält sie im Arbeitsspeicher, der einfügende fragt danach.
import type { Comment } from './comments.ts'

const NAME = 'dmoffice-clip'
/** So lange gibt ein Tab die Kommentare heraus */
export const KEEP_MS = 10 * 60_000
/** So lange wartet das Einfügen auf den anderen Tab */
export const WAIT_MS = 300
type Comments = Record<string, Comment>
type Message = { t: 'ask'; id: string; user: string } | { t: 'have'; id: string; user: string; comments: unknown } | { t: 'forget' }

let held: { id: string; user: string; until: number; comments: Comments } | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let channel: BroadcastChannel | null = null
const asked = new Map<string, { user: string; done: (x: unknown) => void }>()

/** Abgemeldet, gesperrt oder abgelaufen */
export function forgetShared() { clearTimeout(timer); held = null }
const mine = (id: string, user: string) => held && held.id === id && held.user === user && Date.now() < held.until ? held.comments : null

function connect(): BroadcastChannel | null {
  if (channel || typeof BroadcastChannel === 'undefined') return channel
  try { channel = new BroadcastChannel(NAME) } catch { return null }
  channel.onmessage = e => {
    const m = e.data as Message | null
    if (m?.t === 'forget') forgetShared()
    else if (m?.t === 'ask') { const comments = mine(m.id, m.user); if (comments) channel!.postMessage({ t: 'have', id: m.id, user: m.user, comments } satisfies Message) }
    else if (m?.t === 'have') { const w = asked.get(m.id); if (w && w.user === m.user) w.done(m.comments) }
  }
  for (const name of ['dmoffice:logout', 'dmoffice:unauthorized']) globalThis.addEventListener?.(name, forgetShared)
  return channel
}

/** Kommentare des Kopierten merken; liefert die Kennung für das HTML. Es zählt nur das zuletzt Kopierte */
export function keepComments(user: string, comments: Comments | undefined): string | undefined {
  forgetShared()
  if (!user || !comments || !Object.keys(comments).length || !connect()) return undefined
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')
  held = { id, user, until: Date.now() + KEEP_MS, comments }
  timer = setTimeout(forgetShared, KEEP_MS)
  return id
}
export const isShareId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)

/** Kommentare zur Kennung holen, ungeprüft (readShared); null: Kein Tab desselben Kontos hat sie noch */
export async function askComments(user: string, id: string): Promise<unknown> {
  if (!user || !isShareId(id)) return null
  const own = mine(id, user), c = own ? null : connect()
  if (own || !c) return own
  return new Promise(ok => {
    const done = (x: unknown) => { clearTimeout(late); asked.delete(id); ok(x) }, late = setTimeout(() => done(null), WAIT_MS)
    asked.get(id)?.done(null)
    asked.set(id, { user, done })
    c.postMessage({ t: 'ask', id, user } satisfies Message)
  })
}
