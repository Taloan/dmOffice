// Fragen an einen eigenen Thread: Er wird erst bei der ersten Frage gestartet, bekommt eine Frage nach der anderen und wird beendet, wenn er
// nicht rechtzeitig antwortet. Darauf bauen die Suche (findGuard.ts) und die Formatprüfung (checkGuard.ts): Was lange rechnet, hält so
// nie die Seite an.

/** Was der Wächter vom Thread braucht (im Test ein Nachbau) */
export interface GuardWorker {
  postMessage(m: unknown): void
  terminate(): void
  addEventListener(type: 'message' | 'error', f: (e: { data?: unknown }) => void): void
  removeEventListener(type: 'message' | 'error', f: (e: { data?: unknown }) => void): void
}
export type Answer<A> = { verdict: 'ok'; answer: A } | { verdict: 'slow' | 'failed' }
/** So lange darf der Thread zum Starten brauchen */
const START = 10000

export function workerHost(make: () => GuardWorker) {
  let worker: GuardWorker | null = null, ready: Promise<boolean> | null = null, next = 0, queue: Promise<unknown> = Promise.resolve()
  /** Der Text, den der Thread schon hat */
  let held: object | null = null
  const stop = () => { worker?.terminate(); worker = ready = held = null }
  const wait = (w: GuardWorker, ms: number, done: (m: { ready?: boolean; id?: number }) => boolean) => new Promise<boolean>(resolve => {
    const end = (ok: boolean) => { clearTimeout(timer); w.removeEventListener('message', got); w.removeEventListener('error', bad); resolve(ok) }
    const got = (e: { data?: unknown }) => { if (done((e.data ?? {}) as { ready?: boolean; id?: number })) end(true) }, bad = () => end(false), timer = setTimeout(end, ms, false)
    w.addEventListener('message', got); w.addEventListener('error', bad)
  })
  const run = async <A>(doc: object, text: () => string, ask: object, limit: number, wanted: () => boolean): Promise<Answer<A>> => {
    // Inzwischen wurde weitergetippt: Diese Antwort will niemand mehr
    if (!wanted()) return { verdict: 'slow' }
    try {
      if (!worker) { worker = make(); ready = wait(worker, START, m => !!m.ready) }
      const w = worker, id = ++next
      if (!await ready) { stop(); return { verdict: 'failed' } }
      let answer: A | null = null
      const answered = wait(w, limit, m => { if (m.id !== id) return false; answer = m as A; return true })
      w.postMessage(held === doc ? { ...ask, id } : { ...ask, id, text: text() })
      held = doc
      if (await answered) return { verdict: 'ok', answer: answer! }
      stop()
      return { verdict: 'slow' }
    } catch { stop(); return { verdict: 'failed' } }
  }
  return {
    stop,
    /** doc: Kennung des Textes (derselbe Text wird dem Thread nur einmal geschickt). wanted: false, sobald die Frage überholt ist */
    ask<A>(doc: object, text: () => string, ask: object, limit: number, wanted: () => boolean = () => true): Promise<Answer<A>> {
      const r = queue.then(() => run<A>(doc, text, ask, limit, wanted)); queue = r.catch(() => {}); return r
    },
  }
}
