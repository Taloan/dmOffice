// Pukkis Tagesübersicht (Kennung pukkiday): die Morgennachricht als Karte mit Wetter, Terminen, Aufgaben zum Abhaken, Schlagzeilen und dem
// Tagebucheintrag von vor einem Jahr. Den Inhalt liefert der Server mit der Nachricht (Chat/PukkiDay.cs), die App zeigt dieselbe Karte.
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import {
  Airplane20Regular, AnimalPawPrint20Regular, Backpack20Regular, Balloon20Regular, BinRecycle20Regular, Box20Regular, Briefcase20Regular, CalendarLtr20Regular,
  Clock20Regular, DocumentText20Regular, FoodCake20Regular, MusicNote220Regular, PeopleSwap20Regular, Sport20Regular, Stethoscope20Regular, TicketDiagonal20Regular,
  VehicleCar20Regular, Wrench20Regular, WeatherCloudy48Regular, WeatherDrizzle48Regular, WeatherFog48Regular, WeatherPartlyCloudyDay48Regular, WeatherRain48Regular,
  WeatherRainShowersDay48Regular, WeatherSnow48Regular, WeatherSnowShowerDay48Regular, WeatherSunny48Regular, WeatherThunderstorm48Regular,
} from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { api, demoMode } from '../api'
import { lang, locale, t } from '../i18n'
import { fmtTime } from '../shell/hooks'
import { accent, inkOf, look, soft } from '../shell/lookBase'
import type { ChatMessage } from './store'
import { pukkiPose, usePukkiFigure } from './UserAvatar'

export interface PukkiDayData {
  date: string
  weather: { code: number; max: number; min: number; text: string; textEn: string; place: string | null } | null
  events: { title: string; titleEn: string; start: string | null; sub: string | null; subEn: string | null; icon: string }[]
  /** overdue: Tage seit der Fälligkeit; locked: nur zum Lesen geteilte Liste */
  tasks: { id: number; title: string; overdue: number; time: string | null; done: boolean; locked: boolean }[]
  news: { title: string; link: string; source: string }[]
  journal: { years: number; text: string; journal: number; uri: string } | null
}

/** Symbol und Farbe je Art (Schlüssel vom Server); die Farbe unterscheidet nur, die Art steht im Titel. */
const KINDS: Record<string, [React.ReactNode, string]> = {
  gesundheit: [<Stethoscope20Regular />, accent.rose], reisen: [<Airplane20Regular />, accent.blue], tonne: [<BinRecycle20Regular />, accent.green],
  paket: [<Box20Regular />, accent.amber], schule: [<Backpack20Regular />, accent.violet], abholen: [<PeopleSwap20Regular />, accent.cyan],
  sport: [<Sport20Regular />, accent.cyan], kurse: [<MusicNote220Regular />, accent.berry], familie: [<Balloon20Regular />, accent.berry],
  freizeit: [<TicketDiagonal20Regular />, accent.violet], arbeit: [<Briefcase20Regular />, accent.blue], behoerden: [<DocumentText20Regular />, accent.violet],
  haushalt: [<Wrench20Regular />, accent.cyan], auto: [<VehicleCar20Regular />, accent.blue], tiere: [<AnimalPawPrint20Regular />, accent.berry],
  geburtstag: [<FoodCake20Regular />, accent.berry], uhr: [<Clock20Regular />, accent.blue], termin: [<CalendarLtr20Regular />, accent.violet],
}

/** WMO-Wettercode, eingeteilt wie auf dem Server (Core/WeatherLookup.cs). */
const weatherIcon = (c: number) => c === 0 ? <WeatherSunny48Regular /> : c <= 2 ? <WeatherPartlyCloudyDay48Regular /> : c === 45 || c === 48 ? <WeatherFog48Regular />
  : c >= 95 ? <WeatherThunderstorm48Regular /> : c === 85 || c === 86 ? <WeatherSnowShowerDay48Regular /> : c >= 80 ? <WeatherRainShowersDay48Regular />
    : c >= 71 ? <WeatherSnow48Regular /> : c >= 61 ? <WeatherRain48Regular /> : c >= 51 ? <WeatherDrizzle48Regular /> : <WeatherCloudy48Regular />

const NARROW = '@container (max-width: 480px)'
const useStyles = makeStyles({
  wrap: { containerType: 'inline-size', flex: '1 1 auto', maxWidth: '660px', minWidth: 0 },
  card: { backgroundColor: look.card, color: look.ink, borderRadius: '16px', boxShadow: tokens.shadow4, overflow: 'hidden', fontSize: '15px', lineHeight: 1.45 },
  head: {
    display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 18px 12px 12px',
    backgroundImage: `linear-gradient(100deg, color-mix(in srgb, ${tokens.colorBrandBackground} 22%, ${tokens.colorNeutralBackground1}), color-mix(in srgb, ${tokens.colorBrandBackground} 7%, ${tokens.colorNeutralBackground1}))`,
    [NARROW]: { padding: '10px 14px 10px 6px', gap: '6px' },
  },
  pukki: { width: '84px', height: '84px', objectFit: 'contain', flex: 'none', margin: '-4px 0', userSelect: 'none', [NARROW]: { width: '66px', height: '66px' } },
  hello: { flex: 1, minWidth: 0 },
  h1: { fontSize: '22px', lineHeight: 1.15, margin: 0, fontWeight: 600, [NARROW]: { fontSize: '19px' } },
  date: { margin: '2px 0 0', color: tokens.colorNeutralForeground2, [NARROW]: { fontSize: '13px' } },
  weather: { display: 'flex', alignItems: 'center', gap: '10px', flex: 'none', maxWidth: '45%', color: tokens.colorNeutralForeground2, fontSize: '13px', lineHeight: 1.3 },
  weatherIcon: { display: 'flex', '& svg': { width: '36px', height: '36px' }, [NARROW]: { display: 'none' } },
  degrees: { display: 'block', fontSize: '18px', color: look.ink, fontWeight: 600 },
  section: { padding: '12px 18px 14px', borderTop: `1px solid ${look.line}`, ':first-of-type': { borderTop: 'none' }, [NARROW]: { padding: '12px 14px 14px' } },
  h2: { display: 'flex', alignItems: 'center', gap: '8px', margin: '0 0 6px', fontSize: '13px', fontWeight: 600, color: look.mute },
  count: { marginLeft: 'auto', fontWeight: 400 },
  list: { listStyleType: 'none', margin: 0, padding: 0 },
  row: { display: 'flex', alignItems: 'center', gap: '12px', minHeight: '38px' },
  icon: { width: '28px', height: '28px', borderRadius: '8px', display: 'grid', placeItems: 'center', flex: 'none' },
  title: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', overflowWrap: 'break-word' },
  sub: { display: 'block', color: look.mute, fontSize: '13px' },
  side: { color: look.mute, fontSize: '13px', flex: 'none', fontVariantNumeric: 'tabular-nums' },
  late: { fontSize: '13px', padding: '1px 9px', borderRadius: '99px', color: inkOf(accent.rose), backgroundColor: soft(accent.rose, 16), flex: 'none' },
  check: {
    width: '28px', height: '36px', display: 'grid', placeItems: 'center', flex: 'none', border: 'none', background: 'none', padding: 0, cursor: 'pointer', borderRadius: '6px',
    ':hover:enabled svg': { opacity: 0.7 }, ':disabled': { cursor: 'default', opacity: 0.45 },
    ':focus-visible': { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '2px' },
  },
  ring: { width: '21px', height: '21px', boxSizing: 'border-box', borderRadius: '50%', border: `2px solid ${tokens.colorBrandStroke1}`, display: 'grid', placeItems: 'center', color: tokens.colorBrandForeground1, '& svg': { opacity: 0 } },
  ringDone: { backgroundColor: tokens.colorBrandBackground, border: `2px solid ${tokens.colorBrandBackground}`, color: tokens.colorNeutralForegroundOnBrand, '& svg': { opacity: '1 !important' } },
  titleDone: { color: look.mute, textDecorationLine: 'line-through' },
  newsRow: { display: 'flex', alignItems: 'baseline', gap: '12px', padding: '5px 0' },
  link: {
    color: 'inherit', textDecorationLine: 'none', flex: 1, minWidth: 0, ':hover': { textDecorationLine: 'underline', color: tokens.colorBrandForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '2px', borderRadius: '6px' },
  },
  more: {
    border: 'none', background: 'none', fontFamily: 'inherit', cursor: 'pointer', color: tokens.colorBrandForeground1, fontSize: '13px', minHeight: '32px', padding: 0, textDecorationLine: 'none',
    display: 'inline-flex', alignItems: 'center', ':hover': { textDecorationLine: 'underline' }, ':focus-visible': { outline: `2px solid ${tokens.colorBrandStroke1}`, outlineOffset: '2px', borderRadius: '6px' },
  },
  journal: { backgroundColor: look.pane },
  quote: { margin: 0, lineHeight: 1.5, overflowWrap: 'anywhere' },
  time: { textAlign: 'right', color: look.mute, fontSize: '12px', margin: '4px 6px 0 0', minHeight: '22px' },
})

const Tick = () => <svg viewBox="0 0 24 24" width={13} height={13} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>

/** Wie viele Schlagzeilen gleich zu sehen sind. */
const NEWS = 3

export function PukkiDay({ message, day, onMessage, onError }: { message: ChatMessage; day: PukkiDayData; onMessage: (m: ChatMessage) => void; onError: (e: unknown) => void }) {
  const s = useStyles()
  const figure = usePukkiFigure()
  const en = lang === 'en'
  const [all, setAll] = useState(false)
  // Gerade angeklickt: der Haken sitzt sofort, der Server bestätigt mit der neuen Karte
  const [pending, setPending] = useState<Record<number, boolean>>({})
  const calls = useRef({ onMessage, onError })
  calls.current = { onMessage, onError }

  // Anderswo Erledigtes nachholen: beim Anzeigen und bei der Rückkehr ins Fenster, nur für die letzten Tage
  const recent = Date.now() - Date.parse(message.created) < 2 * 86400_000
  useEffect(() => {
    if (!recent || demoMode.on) return
    const sync = () => { if (!document.hidden) api.post<ChatMessage>(`/api/chat/messages/${message.id}/day`).then(m => calls.current.onMessage(m)).catch(() => {}) }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [message.id, recent])

  const check = async (id: number, done: boolean) => {
    setPending(p => ({ ...p, [id]: done }))
    try { calls.current.onMessage(await api.put<ChatMessage>(`/api/chat/messages/${message.id}/day/tasks/${id}`, { done })) } catch (e) { calls.current.onError(e) } finally {
      setPending(p => { const { [id]: _, ...rest } = p; return rest })
    }
  }

  const tasks = day.tasks.map(x => ({ ...x, done: pending[x.id] ?? x.done }))
  const open = tasks.filter(x => !x.done).length
  const news = all ? day.news : day.news.slice(0, NEWS), rest = day.news.length - news.length
  const w = day.weather, j = day.journal
  return (
    <div className={s.wrap}>
      <article className={s.card} aria-label={t('Tagesübersicht')}>
        <header className={s.head}>
          <img src={pukkiPose(figure, 'kaffee')} alt={t('Pukki mit Kaffeetasse')} className={s.pukki} />
          <div className={s.hello}>
            <h1 className={s.h1}>{t('Guten Morgen!')}</h1>
            <p className={s.date}>{new Date(day.date + 'T00:00:00').toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          </div>
          {w && (
            <div className={s.weather}>
              <span className={s.weatherIcon} aria-hidden>{weatherIcon(w.code)}</span>
              <div><b className={s.degrees}>{w.max}° / {w.min}°</b>{[en ? w.textEn : w.text, w.place].filter(Boolean).join(', ')}</div>
            </div>
          )}
        </header>
        {day.events.length > 0 && (
          <section className={s.section}>
            <h2 className={s.h2}>{t('Termine')}</h2>
            <ul className={s.list}>
              {day.events.map((e, i) => {
                const [icon, color] = KINDS[e.icon] ?? KINDS.termin, sub = en ? e.subEn : e.sub
                return (
                  <li key={i} className={s.row}>
                    <span className={s.icon} style={{ color: inkOf(color), backgroundColor: soft(color, 18) }} aria-hidden>{icon}</span>
                    <span className={s.title}>{en ? e.titleEn : e.title}{sub && <span className={s.sub}>{sub}</span>}</span>
                    <span className={s.side}>{e.start ?? t('ganztägig')}</span>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {tasks.length > 0 && (
          <section className={s.section}>
            <h2 className={s.h2}>{t('Aufgaben')}<span className={s.count} role="status">{open ? t('{n} offen', { n: open }) : t('alles erledigt')}</span></h2>
            <ul className={s.list}>
              {tasks.map(x => (
                <li key={x.id} className={s.row}>
                  <button className={s.check} aria-pressed={x.done} aria-label={t('{title} erledigt', { title: x.title })} disabled={x.locked || demoMode.on || x.id in pending}
                    title={x.locked ? t('Nur zum Lesen geteilt') : undefined} onClick={() => check(x.id, !x.done)}>
                    <span className={mergeClasses(s.ring, x.done && s.ringDone)}><Tick /></span>
                  </button>
                  <span className={mergeClasses(s.title, x.done && s.titleDone)}>{x.title}</span>
                  {x.overdue > 0 ? <span className={s.late}>{x.overdue === 1 ? t('überfällig seit gestern') : t('überfällig seit {n} Tagen', { n: x.overdue })}</span>
                    : <span className={s.side}>{x.time ? t('heute, {time}', { time: x.time }) : t('heute')}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {day.news.length > 0 && (
          <section className={s.section}>
            <h2 className={s.h2}>{t('Schlagzeilen')}</h2>
            <ul className={s.list}>
              {news.map((n, i) => (
                <li key={i} className={s.newsRow}>
                  <a className={s.link} href={n.link} target="_blank" rel="noopener noreferrer" title={n.link}>{n.title}</a>
                  <span className={s.side}>{n.source}</span>
                </li>
              ))}
            </ul>
            {rest > 0 && <button className={s.more} onClick={() => setAll(true)}>{rest === 1 ? t('1 weitere anzeigen') : t('{n} weitere anzeigen', { n: rest })}</button>}
          </section>
        )}
        {j && (
          <section className={mergeClasses(s.section, s.journal)}>
            <h2 className={s.h2}>{j.years === 1 ? t('Aus deinem Tagebuch, heute vor einem Jahr') : t('Aus deinem Tagebuch, heute vor {n} Jahren', { n: j.years })}</h2>
            {j.text && <blockquote className={s.quote}>{en ? `“${j.text}”` : `„${j.text}“`}</blockquote>}
            <a className={s.more} href={`#/journal/entry/${j.journal}/${encodeURIComponent(j.uri)}`}>{t('Eintrag öffnen')}</a>
          </section>
        )}
      </article>
      <p className={s.time}>{fmtTime(new Date(message.created))}</p>
    </div>
  )
}
