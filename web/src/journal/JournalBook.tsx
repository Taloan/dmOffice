import { Button, Input, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronDoubleLeft20Regular, ChevronDoubleRight20Regular, ChevronLeft20Regular, ChevronRight20Regular, LockClosed16Regular, People16Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { fmtDay, fmtTime } from '../shell/hooks'
import { FullScreenMaximize20Regular, FullScreenMinimize20Regular } from '@fluentui/react-icons' // [feature:journalbookfull]
import { featureOn } from '../api' // [feature:journalbookfull]
import { useHistoryClose } from '../shell/mobile' // [feature:journalbookfull]
import { api, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { useIsDark } from '../theme'
import { fmtCoords } from './EntryEditor'
import bookLight from './book/hell.webp'
import bookDark from './book/dunkel.webp'
import bookSingle from './book/einzel.webp'
import wood from './book/tisch.webp'
import { dayOf, Entry, isImage, isVideo, journalApi, moodEmoji, Preview } from './api'
import { JournalThumb } from './JournalThumb'

// Kennung journalbook: Tagebuch als aufgeschlagenes Buch. Eine Seite = ein Kalendertag, die Doppelseite zeigt zwei
// aufeinanderfolgende Tage (links gestern, rechts heute); schmale Fenster zeigen eine Seite.
// Buch- und Tischbilder (book/*.webp): für dmOffice mit ChatGPT erzeugt, eigene Bilder ohne Fremdlizenz.

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, 'Noto Serif', 'DejaVu Serif', serif"

// Lage der Seiten im Bild, Anteile von Breite und Höhe des Bildes (x, y, Breite, Höhe). Das dunkle Buch hat unten ein
// Lesebändchen, seine Seiten enden etwas früher. Das Bild darf sich in Grenzen dehnen (min/max), damit niedrige oder
// breite Fenster genutzt werden; auf leerem Papier fällt das nicht auf.
const SPREAD = { min: 1.6, max: 2.5, left: [0.074, 0.054, 0.424, 0.884], right: [0.503, 0.054, 0.424, 0.884], bottomDark: 0.91 }
const SINGLE = { min: 0.6, max: 0.85, page: [0.03, 0.026, 0.9, 0.948] }
// Klickflächen zum Blättern: Seitenstapel am Rand bis kurz vor den Text (Anteile der Buchbreite/-höhe)
const edgeBox = (narrow: boolean, side: 'left' | 'right'): React.CSSProperties => {
  const [x, w] = narrow ? (side === 'left' ? [0, 0.04] : [0.93, 0.07]) : (side === 'left' ? [0.015, 0.07] : [0.915, 0.07])
  return { left: `${x * 100}%`, width: `${w * 100}%`, top: '4%', height: '91%' }
}

// Schriftfarben: die Seiten sind in beiden Bildern Papier, also dunkle Schrift
const LIGHT: Record<string, string> = {
  '--jb-ink': '#33291f', '--jb-muted': '#86745c', '--jb-title': '#6a3d9a', '--jb-rule': 'rgba(120,95,60,0.28)', '--jb-hover': 'rgba(106,61,154,0.06)',
  '--jb-tape': 'rgba(236,226,196,0.78)', '--jb-chip': 'rgba(106,61,154,0.09)', '--jb-btn': 'rgba(251,246,234,0.92)', '--jb-btnfg': '#33291f', '--jb-photo': '#fffdf8', '--jb-dim': 'rgba(0,0,0,0.12)',
}
const DARK: Record<string, string> = {
  '--jb-ink': '#2a2016', '--jb-muted': '#5e4c36', '--jb-title': '#53287f', '--jb-rule': 'rgba(70,50,25,0.32)', '--jb-hover': 'rgba(60,35,10,0.07)',
  '--jb-tape': 'rgba(240,230,200,0.55)', '--jb-chip': 'rgba(83,40,127,0.12)', '--jb-btn': 'rgba(62,52,42,0.95)', '--jb-btnfg': '#ece2cf', '--jb-photo': '#f1eadb', '--jb-dim': 'rgba(0,0,0,0.5)',
}

const useStyles = makeStyles({
  // Holztisch (kachelbar), im Dunkelmodus abgedunkelt, mit leichter Vignette
  root: {
    flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden',
    backgroundColor: '#5a3520',
    backgroundImage: `radial-gradient(ellipse at 50% 40%, transparent 30%, rgba(0,0,0,0.3) 100%), linear-gradient(var(--jb-dim), var(--jb-dim)), url(${wood})`,
    backgroundSize: 'auto, auto, 512px 512px',
    position: 'relative',
  },
  // [feature:journalbookfull]
  // Vollbild: Tisch und Buch liegen über der ganzen Oberfläche; Dialoge und Menüs bleiben darüber
  full: { position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000, paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' },
  fullButton: {
    position: 'absolute', zIndex: 3, top: 'calc(env(safe-area-inset-top, 0px) + 10px)', right: '12px', width: '38px', height: '38px', borderRadius: '50%', border: 'none', cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--jb-btn)', color: 'var(--jb-btnfg)', boxShadow: '0 3px 10px rgba(0,0,0,0.3)', transition: 'transform .12s',
    ':hover': { transform: 'scale(1.08)' },
    ':focus-visible': { outline: '2px solid var(--jb-title)', outlineOffset: '2px' },
    '@media (max-width: 600px)': { top: 'calc(env(safe-area-inset-top, 0px) + 4px)', right: '4px', width: '34px', height: '34px' },
  },
  // [/feature:journalbookfull]
  stage: {
    flex: 1, minHeight: 0, display: 'flex', alignItems: 'stretch', justifyContent: 'center', gap: '14px', padding: '18px 18px 6px',
    '@media (max-width: 600px)': { padding: '8px 6px 4px', gap: 0 },
  },
  slot: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  // Das Buch als Bild; Größe aus dem freien Platz und dem Seitenverhältnis des Bildes
  book: {
    position: 'relative', flexShrink: 0, backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat',
    filter: 'drop-shadow(0 14px 22px rgba(0,0,0,0.45)) drop-shadow(0 3px 6px rgba(0,0,0,0.3))',
  },
  page: {
    position: 'absolute', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box',
    color: 'var(--jb-ink)', fontFamily: SERIF,
  },
  // Innenabstände in Prozent der Buchbreite: außen etwas mehr als zum Falz hin
  pageLeft: { padding: '2.6% 2.4% 1% 3.2%' },
  pageRight: { padding: '2.6% 3.2% 1% 2.4%' },
  pageOnly: { padding: '7% 7% 3% 7.5%' },
  turnNext: { animationName: { from: { opacity: 0.2, transform: 'translateX(10px)' }, to: { opacity: 1, transform: 'none' } }, animationDuration: '220ms', animationTimingFunction: 'ease-out' },
  turnBack: { animationName: { from: { opacity: 0.2, transform: 'translateX(-10px)' }, to: { opacity: 1, transform: 'none' } }, animationDuration: '220ms', animationTimingFunction: 'ease-out' },
  head: { display: 'flex', alignItems: 'flex-end', gap: '12px', padding: '0 0 10px' },
  label: { fontFamily: tokens.fontFamilyBase, fontSize: '11px', fontWeight: 600, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--jb-muted)' },
  date: { fontSize: 'clamp(19px, calc(var(--jb-pw) * 0.062), 30px)', lineHeight: 1.15, fontWeight: 500, marginTop: '2px' },
  weather: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--jb-muted)', flexShrink: 0, paddingBottom: '3px' },
  temp: { fontSize: '19px', color: 'var(--jb-ink)' },
  rule: { height: '1px', flexShrink: 0, backgroundColor: 'var(--jb-rule)' },
  // Platz für den Hover-Rand der Einträge (margin -12px) und die gedrehten Fotos
  body: {
    flex: 1, minHeight: 0, overflowY: 'auto', margin: '0 -12px', padding: '14px 12px 18px', scrollbarWidth: 'thin', scrollbarColor: 'var(--jb-rule) transparent',
    // Unten weich ausblenden: Längeres läuft sichtbar weiter
    maskImage: 'linear-gradient(to bottom, black calc(100% - 22px), transparent)',
  },
  entry: {
    display: 'block', position: 'relative', margin: '0 -12px 18px', padding: '8px 12px 10px', borderRadius: '6px', cursor: 'pointer', outline: 'none',
    ':hover': { backgroundColor: 'var(--jb-hover)' },
    ':focus-visible': { boxShadow: '0 0 0 2px var(--jb-title)' },
  },
  // Mehrere Einträge am Tag: feine Trennlinie mit Uhrzeit
  time: { fontFamily: tokens.fontFamilyBase, fontSize: '12px', color: 'var(--jb-muted)', marginBottom: '2px', letterSpacing: '0.04em' },
  title: { fontSize: '21px', lineHeight: 1.3, fontWeight: 600, color: 'var(--jb-title)', margin: '0 0 6px' },
  text: {
    fontSize: '16px', lineHeight: 1.65, overflowWrap: 'anywhere',
    '& p': { margin: '0 0 0.7em' }, '& p:last-child': { marginBottom: 0 }, '& a': { color: 'var(--jb-title)' },
    '& ul, & ol': { margin: '0 0 0.7em', paddingLeft: '1.3em' },
    '& ul[data-check]': { listStyleType: 'none', paddingLeft: '4px' },
    '& ul[data-check] > li': { position: 'relative', paddingLeft: '24px' },
    '& ul[data-check] > li::before': { content: '""', position: 'absolute', left: 0, top: '6px', width: '13px', height: '13px', borderRadius: '3px', border: '1.5px solid var(--jb-muted)' },
    '& ul[data-check] > li[data-done="1"]': { color: 'var(--jb-muted)', textDecoration: 'line-through' },
    '& ul[data-check] > li[data-done="1"]::before': { backgroundColor: 'var(--jb-muted)' },
  },
  // Eingeklebte Fotos: weißer Rand, leicht gedreht, Klebestreifen oben
  photos: { display: 'flex', gap: '22px', alignItems: 'flex-start', justifyContent: 'center', margin: '20px 4px 14px', flexWrap: 'wrap' },
  photo: {
    position: 'relative', padding: '7px 7px 9px', backgroundColor: 'var(--jb-photo)', boxShadow: '0 2px 5px rgba(0,0,0,0.18), 0 8px 18px rgba(0,0,0,0.12)',
    '::before': { content: '""', position: 'absolute', top: '-9px', left: 'calc(50% - 34px)', width: '68px', height: '20px', backgroundColor: 'var(--jb-tape)', transform: 'rotate(-3deg)', boxShadow: '0 1px 2px rgba(0,0,0,0.08)', zIndex: 1 },
  },
  photoOne: { width: 'min(78%, 420px)', transform: 'rotate(-1.6deg)' },
  photoTwo: { width: 'min(44%, 260px)' },
  photoA: { transform: 'rotate(-2.2deg)' },
  photoB: { transform: 'rotate(1.8deg)', marginTop: '10px' },
  img: { display: 'block', width: '100%', maxHeight: '300px', objectFit: 'cover', backgroundColor: '#e8e2d4' },
  play: { position: 'absolute', left: '14px', top: '12px', color: 'white', textShadow: '0 0 4px black' },
  morePics: { alignSelf: 'center', fontStyle: 'italic', color: 'var(--jb-muted)', fontSize: '15px' },
  meta: {
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', marginTop: '10px', fontFamily: tokens.fontFamilyBase, fontSize: '12.5px', color: 'var(--jb-muted)',
  },
  metaItem: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
  tag: { padding: '1px 8px', borderRadius: '10px', backgroundColor: 'var(--jb-chip)', color: 'var(--jb-title)' },
  foot: { flexShrink: 0, padding: '4px 0 0', fontSize: '13px', fontStyle: 'italic', color: 'var(--jb-muted)', letterSpacing: '0.04em' },
  footLeft: { textAlign: 'left' },
  footRight: { textAlign: 'right' },
  footOnly: { textAlign: 'center' },
  empty: { height: '100%', minHeight: '220px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px', color: 'var(--jb-muted)', textAlign: 'center' },
  emptyText: { fontSize: '18px', fontStyle: 'italic' },
  emptyBtn: {
    fontFamily: tokens.fontFamilyBase, backgroundColor: 'transparent', color: 'var(--jb-title)', border: '1px solid var(--jb-title)',
    ':hover': { backgroundColor: 'var(--jb-hover)', color: 'var(--jb-title)', border: '1px solid var(--jb-title)' },
    ':hover:active': { backgroundColor: 'var(--jb-chip)', color: 'var(--jb-title)', border: '1px solid var(--jb-title)' },
  },
  // Pfeile am Buchrand
  side: {
    alignSelf: 'center', flexShrink: 0, width: '42px', height: '42px', borderRadius: '50%', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'var(--jb-btn)', color: 'var(--jb-btnfg)', boxShadow: '0 3px 10px rgba(0,0,0,0.3)', transition: 'transform .12s',
    ':hover:enabled': { transform: 'scale(1.08)' },
    ':disabled': { opacity: 0.35, cursor: 'default' },
    ':focus-visible': { outline: '2px solid var(--jb-title)', outlineOffset: '2px' },
    '@media (max-width: 600px)': { display: 'none' },
  },
  // Unsichtbare Flächen auf den Seitenrändern des Buchs: Klick blättert wie die Pfeile; beim Darüberfahren leicht schattiert
  edge: {
    position: 'absolute', zIndex: 2, padding: 0, border: 'none', backgroundColor: 'transparent', cursor: 'pointer', borderRadius: '6px',
    transition: 'background-color .15s',
    ':hover:enabled': { backgroundColor: 'var(--jb-dim)' },
    ':disabled': { cursor: 'default' },
  },
  bar: { display: 'flex', justifyContent: 'center', padding: '8px 12px 14px' },
  barInner: {
    display: 'flex', alignItems: 'center', gap: '2px', padding: '4px 6px', borderRadius: '22px',
    backgroundColor: tokens.colorNeutralBackground1, boxShadow: '0 3px 12px rgba(0,0,0,0.3)',
    // Am Handy schmalere Knöpfe, sonst passt die Leiste nicht in die Breite
    '@media (max-width: 600px)': { gap: 0, '& button': { minWidth: 'auto', paddingLeft: '5px', paddingRight: '5px' } },
  },
  dateInput: { width: '150px', margin: '0 4px', '@media (max-width: 600px)': { width: '132px', margin: 0 } },
})

const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const keyOf = (d: Date) => d.toLocaleDateString('sv-SE')
const daysBetween = (a: Date, b: Date) => Math.round((startOf(b).getTime() - startOf(a).getTime()) / 86400000)

type Weather = 'sun' | 'partly' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog'
/** Wetter-Text des Eintrags („sonnig, 22 / 12 °C“) in Symbol und Temperatur */
function readWeather(w: string): { kind: Weather; temp: string | null } {
  const s = w.toLowerCase()
  const kind: Weather = /gewitter|thunder/.test(s) ? 'storm' : /schnee|snow/.test(s) ? 'snow'
    : /regen|niesel|schauer|rain|shower|drizzle/.test(s) ? 'rain' : /nebel|fog|mist/.test(s) ? 'fog'
      : /bedeckt|bewölkt|wolkig|overcast|cloud/.test(s) ? 'cloud' : /sonnig|klar|sunny|clear/.test(s) ? 'sun' : 'partly'
  const m = w.match(/(-?\d+(?:[.,]\d+)?)(?:\s*\/\s*(-?\d+(?:[.,]\d+)?))?\s*°/)
  return { kind, temp: m ? (m[2] ? `${m[1]}° / ${m[2]}°` : `${m[1]}°`) : null }
}

function WeatherIcon({ kind, size = 30 }: { kind: Weather; size?: number }) {
  const sun = (cx: number, cy: number, r: number) => <g stroke="#e0a526" strokeWidth="2" strokeLinecap="round">
    <circle cx={cx} cy={cy} r={r} fill="#f4c542" />
    {Array.from({ length: 8 }, (_, i) => {
      const a = i * Math.PI / 4
      return <line key={i} x1={cx + Math.cos(a) * (r + 3)} y1={cy + Math.sin(a) * (r + 3)} x2={cx + Math.cos(a) * (r + 6)} y2={cy + Math.sin(a) * (r + 6)} />
    })}
  </g>
  const cloud = (dx = 0, dy = 0, fill = '#d6dbe3') => <path transform={`translate(${dx} ${dy})`} fill={fill} stroke="#9aa3b0" strokeWidth="1.3"
    d="M10 30h20a7 7 0 0 0 0-14 9 9 0 0 0-17-2 6.5 6.5 0 0 0-3 16z" />
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      {kind === 'sun' && sun(20, 20, 8)}
      {kind === 'partly' && <>{sun(15, 15, 6.5)}{cloud(3, 4)}</>}
      {kind === 'cloud' && cloud(0, 0)}
      {kind === 'fog' && <>{cloud(0, -4)}<g stroke="#9aa3b0" strokeWidth="2" strokeLinecap="round"><line x1="8" y1="31" x2="32" y2="31" /><line x1="11" y1="35" x2="29" y2="35" /></g></>}
      {kind === 'rain' && <>{cloud(0, -5, '#c3cad5')}<g stroke="#4f8fd6" strokeWidth="2" strokeLinecap="round"><line x1="14" y1="29" x2="12" y2="34" /><line x1="21" y1="29" x2="19" y2="34" /><line x1="28" y1="29" x2="26" y2="34" /></g></>}
      {kind === 'snow' && <>{cloud(0, -5)}<g fill="#7fb2e6"><circle cx="13" cy="31" r="1.8" /><circle cx="20" cy="34" r="1.8" /><circle cx="27" cy="31" r="1.8" /></g></>}
      {kind === 'storm' && <>{cloud(0, -5, '#b4bcc8')}<path d="M21 26l-5 7h4l-2 6 6-8h-4l2-5z" fill="#f2b632" /></>}
    </svg>
  )
}

/** Schreibfeder für die leere Seite */
function Quill() {
  return (
    <svg width="58" height="58" viewBox="0 0 64 64" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.75 }}>
      <path d="M54 6C38 8 24 18 18 34c-2.5 6.5-3.5 12-3.6 16 4-1.2 8-4.2 11.4-8.2 3 .2 6.4-.8 9.2-2.6-2.2-.2-3.8-.6-5-1.4 3.6-1 7.2-3.2 10-6.2-2-.2-3.6-.6-4.8-1.4 4.4-2.6 8.2-7 11-12.4C54.6 14 55 9.6 54 6z" fill="currentColor" fillOpacity="0.08" />
      <path d="M48 12C36 22 26 34 14.4 50" />
      <path d="M10 56c3-.4 5-1.6 6.5-3.5" />
      <path d="M20 58h24" strokeDasharray="1 4" />
    </svg>
  )
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={dir === 'left' ? 'M12.5 4 6.5 10l6 6' : 'M7.5 4l6 6-6 6'} />
  </svg>
}

/** Für das Kontextmenü der Zeitleiste: Eintrag als Vorschau */
const asPreview = (e: Entry): Preview => ({ ...e, snippet: e.text.slice(0, 200), refs: e.refs.length })

export function JournalBook({ journal, query, tag, mood, version, day, onDay, active, canNew, onOpen, onNew, onMenu,
  place, // [feature:journalnav]
}: {
  journal: number | null; query: string; tag: string | null; mood: number | null; version: number
  // [feature:journalnav]
  /** Ortsname aus der linken Spalte */
  place?: string | null
  // [/feature:journalnav]
  /** Rechte (bzw. einzige) Seite; bleibt beim Wechsel der Ansicht erhalten */
  day: Date; onDay: (d: Date) => void
  /** Pfeiltasten nur, solange kein Eintrag oder Dialog offen ist */
  active: boolean; canNew: boolean
  onOpen: (e: { journal: number; uri: string }) => void; onNew: (d: Date) => void
  onMenu?: (p: Preview, e: React.MouseEvent) => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const dark = useIsDark()
  const root = useRef<HTMLDivElement>(null)
  const slot = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = root.current, sl = slot.current
    if (!el || !sl) return
    const ro = new ResizeObserver(() => { setNarrow(el.clientWidth < 900); setRoom({ w: sl.clientWidth, h: sl.clientHeight }) })
    ro.observe(el); ro.observe(sl)
    return () => ro.disconnect()
  }, [])
  const lim = narrow ? SINGLE : SPREAD
  const bookW = Math.max(0, Math.min(room.w, room.h * lim.max))
  const bookH = Math.min(room.h, bookW / lim.min)
  const today = startOf(new Date())
  const right = day > today ? today : startOf(day)
  const pages = narrow ? [right] : [addDays(right, -1), right]
  const from = pages[0], to = addDays(right, 1)
  // [feature:journalnav]
  const filtered = !!(query.trim() || tag || mood || place)
  // [feature:journalnav:else]
  // const filtered = !!(query.trim() || tag || mood)
  // [/feature:journalnav]

  // Einträge der gezeigten Tage (ganz, ältester zuerst) und die nächsten Tage mit Eintrag davor und danach
  const [data, setData] = useState<{ key: string; list: Entry[] } | null>(null)
  const [prevDay, setPrevDay] = useState<Date | null>(null)
  const [nextDay, setNextDay] = useState<Date | null>(null)
  // [feature:journalnav]
  const key = `${keyOf(from)}|${keyOf(right)}|${journal}|${query.trim()}|${tag}|${mood}|${place ?? ''}|${version}`
  // [feature:journalnav:else]
  // const key = `${keyOf(from)}|${keyOf(right)}|${journal}|${query.trim()}|${tag}|${mood}|${version}`
  // [/feature:journalnav]
  useEffect(() => {
    let alive = true
    const filters = { journal: journal ?? undefined, q: query.trim() || undefined, tag: tag ?? undefined, mood: mood ?? undefined,
      place: place ?? undefined, // [feature:journalnav]
    }
    const timer = setTimeout(() => {
      api.get<Entry[]>('/api/journal/entries?' + q({ ...filters, from: from.toISOString(), to: to.toISOString(), full: true, limit: 200 }))
        .then(list => { if (alive) setData({ key, list }) }).catch(e => { if (alive) fail(e) })
      journalApi.entries({ ...filters, before: from.toISOString(), limit: 1 })
        .then(r => { if (alive) setPrevDay(r[0] ? startOf(new Date(r[0].date)) : null) }).catch(() => {})
      if (right >= today) setNextDay(null)
      else api.get<Entry[]>('/api/journal/entries?' + q({ ...filters, from: to.toISOString(), to: addDays(today, 1).toISOString(), full: true, limit: 1 }))
        .then(r => { if (alive) setNextDay(r[0] ? startOf(new Date(r[0].date)) : null) }).catch(() => {})
    }, query ? 250 : 0)
    return () => { alive = false; clearTimeout(timer) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  // Blättern: Richtung für die Animation
  const [dir, setDir] = useState<'next' | 'back' | null>(null)
  const go = (d: Date) => {
    const target = d > today ? today : startOf(d)
    if (keyOf(target) === keyOf(right)) return
    setDir(target > right ? 'next' : 'back')
    onDay(target)
  }
  // Blättern wie im echten Buch: auf der Doppelseite zwei Tage, auf der Einzelseite einer
  const step = narrow ? 1 : 2
  const prev = () => go(addDays(right, -step))
  const next = () => go(addDays(right, step))
  // « : der vorige Tag mit Eintrag kommt auf die linke Seite, » : der nächste auf die rechte
  const prevEntry = () => { if (prevDay) go(narrow ? prevDay : addDays(prevDay, 1)) }
  const nextEntry = () => { if (nextDay) go(nextDay) }
  const atToday = keyOf(right) === keyOf(today)

  // [feature:journalbookfull]
  // Vollbild: das Buch legt sich über die Oberfläche; wo der Browser es kann, zusätzlich echtes Vollbild - auf dem ganzen
  // Dokument, damit Dialoge und Menüs sichtbar bleiben. Beenden: Knopf, Esc, Zurück.
  const [full, setFull] = useState(false)
  const leaveFull = () => setFull(false)
  const enterFull = () => { setFull(true); document.documentElement.requestFullscreen?.().catch(() => {}) }
  useHistoryClose(full, leaveFull)
  useEffect(() => {
    if (!full) return
    // Der Browser beendet das echte Vollbild selbst (Esc): dann auch die Ansicht schließen
    const change = () => { if (!document.fullscreenElement) setFull(false) }
    document.addEventListener('fullscreenchange', change)
    return () => {
      document.removeEventListener('fullscreenchange', change)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [full])
  useEffect(() => {
    if (!full || !active) return
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); leaveFull() } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [full, active])
  // [/feature:journalbookfull]

  // Pfeiltasten (nicht in Eingabefeldern, nicht bei offenem Eintrag)
  const keys = useRef({ prev, next, prevEntry, nextEntry, today: () => go(today) })
  keys.current = { prev, next, prevEntry, nextEntry, today: () => go(today) }
  useEffect(() => {
    if (!active) return
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const el = e.target as HTMLElement | null
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return
      const k = keys.current
      const f = { ArrowLeft: k.prev, ArrowRight: k.next, PageUp: k.prevEntry, PageDown: k.nextEntry, Home: k.today }[e.key]
      if (f) { e.preventDefault(); f() }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [active])

  // Wischen: nach rechts zurück, nach links weiter
  const touch = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => { const p = e.touches[0]; touch.current = { x: p.clientX, y: p.clientY } }
  const onTouchEnd = (e: React.TouchEvent) => {
    const a = touch.current; touch.current = null
    const p = e.changedTouches[0]
    if (!a || !p) return
    const dx = p.clientX - a.x, dy = p.clientY - a.y
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dx > 0) prev(); else if (!atToday) next() }
  }

  const loaded = data?.key === key ? data.list : null
  const vars = (dark ? DARK : LIGHT) as React.CSSProperties
  let rootClass = s.root
  if (full) rootClass = mergeClasses(s.root, s.full) // [feature:journalbookfull]
  return (
    <div ref={root} className={rootClass} style={vars}>
      {/* [feature:journalbookfull] */}
      {featureOn('journalbookfull') && <button className={s.fullButton} onClick={full ? leaveFull : enterFull}
        title={full ? t('Vollbild beenden') : t('Vollbild')} aria-label={full ? t('Vollbild beenden') : t('Vollbild')}>
        {full ? <FullScreenMinimize20Regular /> : <FullScreenMaximize20Regular />}
      </button>}
      {/* [/feature:journalbookfull] */}
      <div className={s.stage}>
        <button className={s.side} onClick={prev} title={t('Zurückblättern')} aria-label={t('Zurückblättern')}><Chevron dir="left" /></button>
        <div ref={slot} className={s.slot}>
          <div className={s.book} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
            style={{ width: bookW, height: bookH, backgroundImage: `url(${narrow ? bookSingle : dark ? bookDark : bookLight})` }}>
            {bookW > 0 && pages.map((d, i) => {
              const side = narrow ? 'only' : i === 0 ? 'left' : 'right'
              const [x, y, w, h0] = narrow ? SINGLE.page : i === 0 ? SPREAD.left : SPREAD.right
              const h = !narrow && dark ? SPREAD.bottomDark - y : h0
              return <BookPage key={keyOf(d) + (narrow ? 'n' : i)} day={d} today={today} side={side}
                box={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, ['--jb-pw' as string]: `${bookW * w}px` }}
                entries={loaded?.filter(e => dayOf(e.date) === keyOf(d)) ?? null} filtered={filtered} canNew={canNew}
                turn={dir} onOpen={onOpen} onNew={onNew} onMenu={onMenu} />
            })}
            {bookW > 0 && <>
              <button className={s.edge} style={edgeBox(narrow, 'left')} onClick={prev} tabIndex={-1} title={t('Zurückblättern')} aria-hidden />
              <button className={s.edge} style={edgeBox(narrow, 'right')} onClick={next} disabled={atToday} tabIndex={-1} title={atToday ? undefined : t('Weiterblättern')} aria-hidden />
            </>}
          </div>
        </div>
        <button className={s.side} onClick={next} disabled={atToday} title={t('Weiterblättern')} aria-label={t('Weiterblättern')}><Chevron dir="right" /></button>
      </div>
      <div className={s.bar}>
        <div className={s.barInner}>
          <Button appearance="subtle" shape="circular" icon={<ChevronDoubleLeft20Regular />} disabled={!prevDay} onClick={prevEntry}
            title={t('Zum vorigen Tag mit Eintrag')} aria-label={t('Zum vorigen Tag mit Eintrag')} />
          <Button appearance="subtle" shape="circular" icon={<ChevronLeft20Regular />} onClick={prev} title={t('Zurückblättern')} aria-label={t('Zurückblättern')} />
          <Input type="date" size="small" appearance="filled-lighter" className={s.dateInput} value={keyOf(right)} max={keyOf(today)} aria-label={t('Tag wählen')}
            onChange={(_, x) => { if (/^\d{4}-\d{2}-\d{2}$/.test(x.value)) go(new Date(x.value + 'T12:00:00')) }} />
          <Button appearance="subtle" shape="circular" disabled={atToday} onClick={() => go(today)}>{t('Heute')}</Button>
          <Button appearance="subtle" shape="circular" icon={<ChevronRight20Regular />} disabled={atToday} onClick={next} title={t('Weiterblättern')} aria-label={t('Weiterblättern')} />
          <Button appearance="subtle" shape="circular" icon={<ChevronDoubleRight20Regular />} disabled={!nextDay} onClick={nextEntry}
            title={t('Zum nächsten Tag mit Eintrag')} aria-label={t('Zum nächsten Tag mit Eintrag')} />
        </div>
      </div>
    </div>
  )
}

function BookPage({ day, today, side, box, entries, filtered, canNew, turn, onOpen, onNew, onMenu }: {
  day: Date; today: Date; side: 'left' | 'right' | 'only'; box: React.CSSProperties; entries: Entry[] | null; filtered: boolean; canNew: boolean; turn: 'next' | 'back' | null
  onOpen: (e: { journal: number; uri: string }) => void; onNew: (d: Date) => void; onMenu?: (p: Preview, e: React.MouseEvent) => void
}) {
  const s = useStyles()
  const ago = daysBetween(day, today)
  const label = ago === 0 ? t('Heute') : ago === 1 ? t('Gestern') : day.toLocaleDateString(undefined, { weekday: 'long' })
  const withWeather = entries?.find(e => e.weather)
  const w = withWeather?.weather ? readWeather(withWeather.weather) : null
  const many = (entries?.length ?? 0) > 1
  const L = side === 'left', R = side === 'right'
  return (
    <section className={mergeClasses(s.page, L ? s.pageLeft : R ? s.pageRight : s.pageOnly, turn === 'next' ? s.turnNext : turn === 'back' ? s.turnBack : undefined)} style={box}
      aria-label={day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}>
      <div className={s.head}>
        <div>
          <div className={s.label}>{label}</div>
          <div className={s.date}>{day.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</div>
        </div>
        {w && <div className={s.weather} title={withWeather!.weather!}>
          <WeatherIcon kind={w.kind} />
          {w.temp && <span className={s.temp}>{w.temp}</span>}
        </div>}
      </div>
      <div className={s.rule} />
      <div className={s.body}>
        {entries && entries.length === 0 && (
          <div className={s.empty}>
            <Quill />
            <div className={s.emptyText}>{filtered ? t('Dazu gibt es keinen Eintrag.') : t('Noch kein Eintrag.')}</div>
            {canNew && <Button className={s.emptyBtn} shape="circular" onClick={() => onNew(day)}>{t('Eintrag schreiben')}</Button>}
          </div>
        )}
        {entries?.map((e, i) => <BookEntry key={e.id} e={e} time={many} flip={i % 2 === 1} onOpen={() => onOpen(e)} onMenu={onMenu && (x => onMenu(asPreview(e), x))} />)}
      </div>
      <div className={mergeClasses(s.foot, L ? s.footLeft : R ? s.footRight : s.footOnly)}>
        {fmtDay(day)}
      </div>
    </section>
  )
}

function BookEntry({ e, time, flip, onOpen, onMenu }: { e: Entry; time: boolean; flip: boolean; onOpen: () => void; onMenu?: (x: React.MouseEvent) => void }) {
  const s = useStyles()
  const d = new Date(e.date)
  const pics = e.media.filter(m => isImage(m) || isVideo(m))
  // Querformat zuerst (wie in der Zeitleiste), höchstens zwei eingeklebt
  const wide = pics.findIndex(m => isImage(m) && !!m.width && !!m.height && m.width >= m.height)
  const shown = (wide > 0 ? [pics[wide], ...pics.filter((_, i) => i !== wide)] : pics).slice(0, 2)
  const place = e.place && (e.place.name || e.place.lat != null) ? e.place.name || fmtCoords(e.place) : null
  const hasMeta = !!(place || e.weather || e.tags.length || e.mood != null || e.private || e.owner)
  return (
    <article className={s.entry} onClick={onOpen} onContextMenu={onMenu} role="button" tabIndex={0} onKeyDown={k => k.key === 'Enter' && onOpen()}>
      {time && <div className={s.time}>{fmtTime(d)}</div>}
      {e.title && <h3 className={s.title}>{e.title}</h3>}
      {e.html.trim() && <div className={s.text} dangerouslySetInnerHTML={{ __html: e.html }} />}
      {shown.length > 0 && (
        <div className={s.photos}>
          {shown.map((m, i) => (
            <div key={m.path} className={mergeClasses(s.photo, shown.length === 1 ? s.photoOne : s.photoTwo, shown.length > 1 && ((i === 0) !== flip ? s.photoA : s.photoB))}>
              <JournalThumb journal={e.journal} m={m} size={1024} className={s.img} />
              {isVideo(m) && <span className={s.play}>▶</span>}
            </div>
          ))}
          {pics.length > shown.length && <span className={s.morePics}>+{pics.length - shown.length}</span>}
        </div>
      )}
      {hasMeta && (
        <div className={s.meta}>
          {place && <span className={s.metaItem}><PinIcon />{place}</span>}
          {e.weather && <span className={s.metaItem}><WeatherIcon kind={readWeather(e.weather).kind} size={16} />{e.weather}</span>}
          {e.mood != null && <span style={{ fontSize: 16 }} title={t('Stimmung')}>{moodEmoji(e.mood)}</span>}
          {e.tags.map(x => <span key={x} className={s.tag}>#{x}</span>)}
          {e.owner && <span className={s.metaItem}><People16Regular />{e.owner}</span>}
          {e.private && <LockClosed16Regular aria-label={t('Privat')} />}
        </div>
      )}
    </article>
  )
}

function PinIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M8 14.5s4.5-4.4 4.5-8a4.5 4.5 0 0 0-9 0c0 3.6 4.5 8 4.5 8z" /><circle cx="8" cy="6.5" r="1.6" />
  </svg>
}
