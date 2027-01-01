// [feature:pdfedit]
// PDF-Editor: Rückgängig und Wiederholen. Eine einzige Reihe für alles: Anmerkungen, Seiten, Felder, Lesezeichen und Änderungen am Inhalt der Datei.
// Jeder Schritt hält den ganzen Stand fest, zu dem er zurückführt, samt der Datei, auf der dieser Stand aufbaut. Nach dem Speichern oder nach einer
// Änderung am Inhalt ist die Datei eine andere: Der Schritt über diese Stelle öffnet die frühere wieder, alle übrigen tauschen nur den Stand.

/** Datei, auf der ein Stand aufbaut; others: eingefügte PDFs, sie kommen immer nur hinten dazu */
export interface OnFile { base: Uint8Array; others: Uint8Array[] }

/** Reicht das Geöffnete für den Stand to, oder muss seine Datei erst wieder geöffnet werden? */
export const sameFile = (now: OnFile, to: OnFile) => now.base === to.base && to.others.every((b, i) => b === now.others[i])

export const MAX_STEPS = 200
/** So viel darf die Reihe an früheren Dateien im Speicher halten */
export const MAX_HELD = 256e6

export class History<S extends OnFile> {
  past: S[] = []
  future: S[] = []
  readonly steps: number
  readonly held: number
  constructor(steps = MAX_STEPS, held = MAX_HELD) { this.steps = steps; this.held = held }

  clear() { this.past = []; this.future = [] }
  /** Neuer Schritt; before: Stand vor der Änderung */
  push(before: S) { this.past.push(before); this.future = []; this.trim() }
  /** Wohin Rückgängig oder Wiederholen führt, ohne den Schritt zu gehen */
  peek(back: boolean): S | undefined { return (back ? this.past : this.future).at(-1) }
  /** Geht den Schritt; now: jetziger Stand, er kommt auf die andere Seite */
  step(back: boolean, now: S): S | undefined {
    const to = (back ? this.past : this.future).pop()
    if (to) (back ? this.future : this.past).push(now)
    return to
  }
  /** Ändert alle Stände, die auf dieser Datei aufbauen (Lesezeichen, die erst nach dem Öffnen gelesen sind) */
  patch(base: Uint8Array, fn: (s: S) => S) {
    const all = (l: S[]) => l.map(s => s.base === base ? fn(s) : s)
    this.past = all(this.past); this.future = all(this.future)
  }
  /** Die ältesten Schritte entfallen; die jüngste frühere Datei bleibt auch dann, wenn sie allein schon zu groß ist */
  private trim() {
    const seen = new Set<Uint8Array>()
    let sum = 0, from = this.past.length
    while (from > 0 && this.past.length - from < this.steps) {
      const s = this.past[from - 1], more = [s.base, ...s.others].filter(b => !seen.has(b)), size = more.reduce((n, b) => n + b.length, 0)
      if (seen.size && more.length && sum + size > this.held) break
      more.forEach(b => seen.add(b)); sum += size; from--
    }
    if (from) this.past = this.past.slice(from)
  }
}
// [/feature:pdfedit]
