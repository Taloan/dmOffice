import { useCallback, useEffect, useRef, useState } from 'react'
import { currentPrefs } from '../prefs'
import { locale } from '../i18n'

/** Laedt sofort und dann im Takt; pausiert, solange der Tab verdeckt ist. */
export function usePoll<T>(load: () => Promise<T>, everyMs: number, refreshEvent?: string): T | null {
  const [data, setData] = useState<T | null>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    let alive = true
    const tick = () => {
      if (document.hidden) return
      loadRef.current().then(d => alive && setData(d)).catch(() => {})
    }
    tick()
    const t = setInterval(tick, everyMs)
    const onVisible = () => !document.hidden && tick()
    document.addEventListener('visibilitychange', onVisible)
    // Sofort neu laden, wenn jemand Bescheid gibt (z.B. Mail gelesen) - nicht erst beim naechsten Takt
    if (refreshEvent) window.addEventListener(refreshEvent, tick)
    return () => {
      alive = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
      if (refreshEvent) window.removeEventListener(refreshEvent, tick)
    }
  }, [everyMs, refreshEvent])
  return data
}

/** Name der Version ("2.1", die höchste, deren Funktionen alle freigeschaltet sind), darüber hinaus freigeschaltete Funktionen
 *  und Build ("2026.10.22-a643818") des Servers aus /api/health (ohne Anmeldung); leer, solange sie nicht da sind. */
export function useVersion(): { release: string; build: string; extra: string[] } {
  const [v, setV] = useState<{ release: string; build: string; extra: string[] }>({ release: '', build: '', extra: [] })
  useEffect(() => {
    fetch('/api/health', { cache: 'no-store' }).then(r => r.json())
      .then(d => setV({ release: String(d.release ?? ''), build: String(d.version ?? ''), extra: Array.isArray(d.releaseExtra) ? d.releaseExtra.map(String) : [] })).catch(() => {})
  }, [])
  return v
}

/** Version als Text zum Kopieren: „v2.4 + kennung (Build 2026.12.08-abc1234)“; in dmOffice Desktop (home) ohne Kennungen. */
export const versionText = (v: { release: string; build: string; extra: string[] }, build: string, home = false) =>
  `v${v.release}${v.extra.length && !home ? ' + ' + v.extra.join(', ') : ''}${v.build ? ` (${build} ${v.build})` : ''}`

/** Ist der Server erreichbar? Prueft regelmaessig /api/health; false bei Netzfehler, Zeitueberschreitung oder 5xx vom Proxy. */
export const REACHABLE_RECHECK = 'dmoffice:reachable'
export function useReachable(): boolean {
  const [ok, setOk] = useState(true)
  useEffect(() => {
    let alive = true
    const check = async () => {
      if (document.hidden) return
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), 8000)
      try {
        const r = await fetch('/api/health', { cache: 'no-store', signal: ctl.signal })
        if (alive) setOk(r.ok)
      } catch { if (alive) setOk(false) } finally { clearTimeout(timer) }
    }
    check()
    const t = setInterval(check, 15000)
    const on = () => { check() }
    window.addEventListener('online', on); window.addEventListener('offline', () => alive && setOk(false))
    window.addEventListener(REACHABLE_RECHECK, on); document.addEventListener('visibilitychange', on)
    return () => {
      alive = false; clearInterval(t)
      window.removeEventListener('online', on); window.removeEventListener(REACHABLE_RECHECK, on); document.removeEventListener('visibilitychange', on)
    }
  }, [])
  return ok
}

/** Daten laden mit Neuladen auf Zuruf. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [T | null, () => void, boolean] {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    setLoading(true)
    load().then(d => alive && setData(d)).catch(() => alive && setData(null)).finally(() => alive && setLoading(false))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n])
  const reload = useCallback(() => setN(x => x + 1), [])
  return [data, reload, loading]
}

/** Wert erst nach einer Pause uebernehmen - fuer Suchfelder. */
/**
 * Schutz vor Doppelklick: run(f) startet f nur, wenn kein Lauf mehr unterwegs ist; busy sperrt den Knopf solange.
 * Die Sperre steht sofort (Ref), nicht erst nach dem nächsten Zeichnen - sonst kommen zehn schnelle Klicks noch durch.
 */
export function useOnce(): [boolean, (f: () => Promise<unknown>) => Promise<void>] {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (f: () => Promise<unknown>) => {
    if (running.current) return
    running.current = true; setBusy(true)
    try { await f() } finally { running.current = false; setBusy(false) }
  }, [])
  return [busy, run]
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

// Datum und Uhrzeit nach Einstellungen -> Allgemein -> Sprache und Zeit
const p2 = (n: number) => String(n).padStart(2, '0')

export function fmtTime(d: Date, withSeconds = false): string {
  const sec = withSeconds ? `:${p2(d.getSeconds())}` : ''
  if (currentPrefs.timeFormat === '12') {
    const h = d.getHours() % 12 || 12
    return `${h}:${p2(d.getMinutes())}${sec} ${d.getHours() < 12 ? 'AM' : 'PM'}`
  }
  return `${p2(d.getHours())}:${p2(d.getMinutes())}${sec}`
}

export function fmtDay(d: Date, withYear = true): string {
  const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate()
  switch (currentPrefs.dateFormat) {
    case 'd.M.yyyy': return withYear ? `${day}.${m}.${y}` : `${day}.${m}.`
    case 'dd.MM.yy': return withYear ? `${p2(day)}.${p2(m)}.${String(y).slice(2)}` : `${p2(day)}.${p2(m)}.`
    case 'yyyy-MM-dd': return withYear ? `${y}-${p2(m)}-${p2(day)}` : `${p2(m)}-${p2(day)}`
    default: return withYear ? `${p2(day)}.${p2(m)}.${y}` : `${p2(day)}.${p2(m)}.`
  }
}

/** Datum und Uhrzeit nach Einstellung, z. B. „01.09.2027 14:30“. */
export function fmtDayTime(d: Date, withSeconds = false, withYear = true): string {
  return `${fmtDay(d, withYear)} ${fmtTime(d, withSeconds)}`
}

/** Zeitpunkt (ISO-Text, Zahl oder Date) als Datum mit Uhrzeit; leer oder ungültig → ''. */
export function fmtStamp(v: string | number | Date | null | undefined, withSeconds = false): string {
  if (v == null || v === '') return ''
  const d = v instanceof Date ? v : new Date(v)
  return isNaN(d.getTime()) ? '' : fmtDayTime(d, withSeconds)
}

/** Reiner Tag 'YYYY-MM-DD' (oder ISO-Zeitpunkt) als Datum nach Einstellung, ohne Zeitzonenversatz; leer → ''. */
export function fmtIsoDay(s: string | null | undefined, withYear = true): string {
  if (!s) return ''
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T12:00:00' : s)
  return isNaN(d.getTime()) ? '' : fmtDay(d, withYear)
}

export function fmtDate(iso: string, withTime = true): string {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay && withTime) return fmtTime(d)
  const diff = (now.getTime() - d.getTime()) / 86400000
  if (diff < 6 && diff > 0) return d.toLocaleDateString(locale, { weekday: 'short' }) + (withTime ? ' ' + fmtTime(d) : '')
  return fmtDay(d, d.getFullYear() !== now.getFullYear())
}

export function fmtLong(iso: string): string {
  const d = new Date(iso)
  return `${d.toLocaleDateString(locale, { weekday: 'short' })} ${fmtDay(d)} ${fmtTime(d)}`
}
