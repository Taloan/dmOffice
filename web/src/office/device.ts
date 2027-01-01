// Nachrichten zwischen der Seite und dem Programm, in dessen Fenster sie läuft (ohne Browser-Abhängigkeiten, damit sie sich testen lassen)
export const b64 = (d: Uint8Array) => { let s = ''; for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000)); return btoa(s) }
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

export interface Host { postMessage(m: unknown): void; addEventListener(type: 'message', f: (e: { data: unknown }) => void): void; removeEventListener?(type: 'message', f: (e: { data: unknown }) => void): void }
export function hostAsk(host: Host) {
  return <T,>(send: unknown, answer: string): Promise<T> => new Promise((ok, no) => {
    const on = (e: { data: unknown }) => {
      const m = e.data as { type?: string; error?: string; gone?: boolean } | null
      if (m?.type !== answer) return
      host.removeEventListener?.('message', on)
      if (m.error) no(Object.assign(new Error(m.error), m.gone ? { name: 'Gone' } : {})); else ok(m as T)
    }
    host.addEventListener('message', on)
    host.postMessage(send)
  })
}
