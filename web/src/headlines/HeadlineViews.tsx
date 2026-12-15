// Schlagzeilen: Ansichten Kacheln, Große Zeilen und Nach Themen (Kennung headviews, 2.3), neben der Tabelle „Liste“.
// Entwurf: sessions/schlagzeilen-entwurf/schlagzeilen.html. Auswahl, Öffnen, Bewerten und Kontextmenü kommen aus HeadlinesView,
// damit Menüband, Leseansicht und „Aussortiert“ in allen Ansichten gleich arbeiten.
import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ThumbDislike16Filled, ThumbDislike16Regular, ThumbLike16Filled, ThumbLike16Regular } from '@fluentui/react-icons'
import { useMemo, useState } from 'react'
import { apiUrl, q } from '../api'
import { t } from '../i18n'
import { fmtIsoDay, fmtStamp } from '../shell/hooks'
import { buildTopics, shortSource, type Story } from './stories'

export type HeadView = 'list' | 'tiles' | 'rows' | 'topics'

/** Was die Ansichten von einer Schlagzeile brauchen (Teil von Item in HeadlinesView) */
export interface ViewItem {
  title: string; link: string; at: string | null; summary: string | null; sourceName: string; read?: boolean
  image?: string | null; fit?: number; category?: string | null
}

export interface ViewProps<T extends ViewItem> {
  view: Exclude<HeadView, 'list'>
  items: T[]
  selected: string[]
  /** Wenig Platz (Handy, neben der Leseansicht): einspaltig, kleinere Bilder */
  narrow: boolean
  /** Zusatzzeile je Schlagzeile, etwa der Grund unter „Aussortiert“ */
  note?: (item: T) => string
  onSelect: (e: React.MouseEvent, item: T) => void
  onOpen: (item: T) => void
  onContextMenu: (e: React.MouseEvent, item: T) => void
  onFit: (item: T, fit: number) => void
}

const clamp = (n: number) => ({ display: '-webkit-box', WebkitLineClamp: n, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' })

const useStyles = makeStyles({
  // gemeinsam
  img: { display: 'block', width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium },
  meta: { display: 'flex', gap: '6px', alignItems: 'center', minWidth: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  src: { color: tokens.colorBrandForeground1, fontWeight: tokens.fontWeightSemibold },
  srcCut: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  when: { flexShrink: 0, whiteSpace: 'nowrap' },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteDarkOrangeForeground1 },
  serif: { fontFamily: tokens.fontFamilyBase, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1, margin: 0 },
  read: { color: tokens.colorNeutralForeground3 },
  text: { margin: 0, color: tokens.colorNeutralForeground2 },
  clamp2: clamp(2),
  clamp3: clamp(3),
  acts: { display: 'flex', gap: '4px', alignItems: 'center' },
  act: { minWidth: 'auto', borderRadius: tokens.borderRadiusCircular, fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground2 },
  good: { color: tokens.colorPaletteGreenForeground1 },
  bad: { color: tokens.colorPaletteRedForeground1 },
  item: { cursor: 'pointer', outlineOffset: '2px' },
  picked: { outline: `2px solid ${tokens.colorBrandStroke1}` },
  day: { fontSize: tokens.fontSizeBase200, letterSpacing: '.06em', color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightSemibold, textTransform: 'uppercase', margin: '4px 0 12px' },
  // A Kacheln
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '18px', marginBottom: '22px' },
  card: {
    display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden', backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge,
    ':hover': { backgroundColor: tokens.colorNeutralBackground2Hover },
  },
  cardImg: { borderRadius: 0 },
  cardIn: { display: 'flex', flexDirection: 'column', gap: '6px', flex: 1, padding: '10px 12px 12px' },
  cardTitle: { fontSize: '16px', lineHeight: 1.3 },
  cardText: { fontSize: tokens.fontSizeBase300 },
  cardActs: { marginTop: 'auto', paddingTop: '4px' },
  // Kachel ohne Bild: farbige Fläche mit dem Quellennamen in Bildgröße, damit die Kachel neben Bildkacheln nicht leer wirkt
  plate: {
    display: 'flex', alignItems: 'flex-end', aspectRatio: '16 / 9', padding: '14px 16px', boxSizing: 'border-box',
    backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2, borderBottom: `3px solid ${tokens.colorBrandStroke1}`,
  },
  plateName: { fontFamily: tokens.fontFamilyBase, fontSize: '22px', lineHeight: 1.2, fontWeight: tokens.fontWeightSemibold, ...clamp(2) },
  clamp6: clamp(6),
  hero: { gridColumn: '1 / -1', flexDirection: 'row' },
  heroImg: { width: '50%', aspectRatio: 'auto', minHeight: '100%', flexShrink: 0 },
  heroIn: { padding: '16px 18px' },
  heroTitle: { fontSize: '24px', lineHeight: 1.25 },
  // B Große Zeilen
  rows: { maxWidth: '980px' },
  row: { display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', gap: '20px', padding: '18px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  rowNarrow: { gridTemplateColumns: '120px minmax(0, 1fr)', gap: '14px', padding: '12px 0' },
  rowTop: { gridTemplateColumns: 'minmax(0, 1fr)', paddingTop: 0 },
  rowTopImg: { aspectRatio: '3 / 1' },
  rowTitle: { fontSize: '21px', lineHeight: 1.25, margin: '4px 0 8px' },
  rowTitleNarrow: { fontSize: '17px', margin: '2px 0 4px' },
  rowTopTitle: { fontSize: '30px' },
  rowText: { margin: '0 0 8px', fontSize: '15px', lineHeight: 1.55, maxWidth: '68ch', color: tokens.colorNeutralForeground2 },
  rowTopText: { fontSize: '16px' },
  // C Nach Themen
  chips: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' },
  chip: {
    border: 'none', borderRadius: '14px', padding: '4px 12px', fontSize: tokens.fontSizeBase300, cursor: 'pointer', fontFamily: 'inherit',
    backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground1,
    ':hover': { backgroundColor: tokens.colorNeutralBackground3Hover },
  },
  chipOn: {
    backgroundColor: tokens.colorBrandBackground, color: tokens.colorNeutralForegroundOnBrand, fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorBrandBackgroundHover },
  },
  topics: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: '24px', alignItems: 'start' },
  topicsNarrow: { gridTemplateColumns: 'minmax(0, 1fr)' },
  topic: {
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusXLarge, padding: '14px 16px', marginBottom: '16px',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  topicHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', marginBottom: '10px' },
  topicName: { fontSize: '17px', margin: 0, fontWeight: tokens.fontWeightSemibold },
  topicCount: {
    border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit',
    fontSize: tokens.fontSizeBase200, color: tokens.colorBrandForeground1, fontWeight: tokens.fontWeightSemibold,
  },
  story: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 150px', gap: '14px', padding: '10px 0', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  storyFirst: { borderTop: 'none', paddingTop: 0 },
  storyNarrow: { gridTemplateColumns: 'minmax(0, 1fr) 96px' },
  storyTitle: { fontSize: '17px', lineHeight: 1.3, margin: '2px 0 4px' },
  storyImg: { aspectRatio: '4 / 3' },
  rel: {
    margin: '6px 0 0', padding: '0 0 0 12px', listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '5px',
    borderLeft: `2px solid ${tokens.colorNeutralStroke2}`,
  },
  relItem: { fontSize: tokens.fontSizeBase300, cursor: 'pointer', ':hover': { textDecoration: 'underline' } },
  relTitle: { fontWeight: tokens.fontWeightMedium, color: tokens.colorNeutralForeground1 },
  relMeta: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, marginLeft: '6px' },
  relMore: {
    border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'start',
    fontSize: tokens.fontSizeBase200, color: tokens.colorBrandForeground1, ':hover': { textDecoration: 'underline' },
  },
  aside: { position: 'sticky', top: 0 },
  asideHead: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, margin: '0 0 8px' },
  mini: { display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr)', gap: '10px', padding: '8px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, fontSize: tokens.fontSizeBase300 },
  miniImg: { aspectRatio: '1 / 1' },
  miniTitle: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
})

/**
 * Bild über den Server (größere Fassung). Ohne Bild liefert der Server ein durchsichtiges Pixel: in Kacheln fällt das Bild dann weg,
 * in Spalten (keep) bleibt die leere Fläche, damit die Texte untereinander bündig stehen.
 */
function Pic<T extends ViewItem>({ item, className, keep, onMissing }: { item: T; className?: string; keep?: boolean; onMissing?: () => void }) {
  const s = useStyles()
  return <img className={mergeClasses(s.img, className)} loading="lazy" alt="" src={apiUrl('/api/headlines/thumb?' + q({ u: item.link, i: item.image || undefined, s: 'l' }))}
    onLoad={e => { if (!keep && e.currentTarget.naturalWidth <= 1) { e.currentTarget.style.display = 'none'; onMissing?.() } }}
    onError={e => { if (keep) e.currentTarget.style.visibility = 'hidden'; else { e.currentTarget.style.display = 'none'; onMissing?.() } }} />
}

/** Weitere Meldungen einer Geschichte: so viele sofort, der Rest auf Klick */
const MORE_SHOWN = 3

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
/** Überschrift eines Tages: Heute, Gestern oder das Datum */
const dayName = (at: string | null) => {
  if (!at) return t('Ohne Datum')
  const d = new Date(at), now = new Date(), y = new Date(now.getTime() - 86400000)
  return sameDay(d, now) ? t('Heute') : sameDay(d, y) ? t('Gestern') : fmtIsoDay(at, d.getFullYear() !== now.getFullYear())
}

export default function HeadlineViews<T extends ViewItem>(p: ViewProps<T>) {
  const s = useStyles()
  // Neueste zuerst, in allen drei Ansichten
  const items = useMemo(() => [...p.items].sort((a, b) => (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0)), [p.items])
  // Kacheln, deren Bild fehlt (Server liefert ein leeres Pixel oder einen Fehler)
  const [noPic, setNoPic] = useState<Set<string>>(new Set())
  const missing = (link: string) => setNoPic(x => x.has(link) ? x : new Set(x).add(link))

  /** Klick: auswählen und öffnen (wie der Titel in der Liste); mit Strg/Umschalt nur auswählen */
  const handlers = (item: T) => ({
    tabIndex: 0,
    onClick: (e: React.MouseEvent) => { p.onSelect(e, item); if (!e.ctrlKey && !e.metaKey && !e.shiftKey) p.onOpen(item) },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.target === e.currentTarget && e.key === 'Enter') { e.preventDefault(); p.onOpen(item) } },
    onContextMenu: (e: React.MouseEvent) => { e.stopPropagation(); p.onContextMenu(e, item) },
  })
  const picked = (item: T) => p.selected.includes(item.link)
  const meta = (item: T) => <>
    <div className={s.meta}><span className={mergeClasses(s.src, s.srcCut)} title={item.sourceName}>{shortSource(item.sourceName)}</span>
      {item.at && <><span className={s.when}>·</span><span className={s.when}>{fmtStamp(item.at)}</span></>}</div>
    {p.note?.(item) && <div className={s.note}>{p.note(item)}</div>}
  </>
  const acts = (item: T, className?: string) => <div className={mergeClasses(s.acts, className)}>
    <Button size="small" className={s.act} aria-pressed={item.fit === 1} onClick={e => { e.stopPropagation(); p.onFit(item, 1) }}
      icon={item.fit === 1 ? <ThumbLike16Filled className={s.good} /> : <ThumbLike16Regular />}>{t('Passt')}</Button>
    <Button size="small" className={s.act} aria-pressed={item.fit === -1} onClick={e => { e.stopPropagation(); p.onFit(item, -1) }}
      icon={item.fit === -1 ? <ThumbDislike16Filled className={s.bad} /> : <ThumbDislike16Regular />}>{t('Passt nicht')}</Button>
  </div>
  const title = (item: T, className: string, lines?: string) =>
    <h3 className={mergeClasses(s.serif, className, lines, item.read && s.read)} title={item.title}>{item.title}</h3>

  if (p.view === 'tiles') {
    // Nach Tagen; die neueste Schlagzeile groß über die ganze Breite (Bild links, Text rechts)
    const days: { name: string; list: T[] }[] = []
    for (const i of items) {
      const name = dayName(i.at)
      if (days.at(-1)?.name === name) days.at(-1)!.list.push(i); else days.push({ name, list: [i] })
    }
    return <div>
      {days.map((d, di) => <section key={d.name + di}>
        <div className={s.day}>{d.name}</div>
        <div className={s.grid}>
          {d.list.map((i, n) => {
            const hero = di === 0 && n === 0 && !p.narrow
            const plain = noPic.has(i.link)
            return <article key={i.link} className={mergeClasses(s.card, s.item, hero && s.hero, picked(i) && s.picked)} {...handlers(i)}>
              {plain
                ? !hero && <div className={s.plate} aria-hidden><span className={s.plateName}>{shortSource(i.sourceName)}</span></div>
                : <Pic item={i} className={mergeClasses(s.cardImg, hero && s.heroImg)} onMissing={() => missing(i.link)} />}
              <div className={mergeClasses(s.cardIn, hero && s.heroIn)}>
                {meta(i)}
                {title(i, hero ? s.heroTitle : s.cardTitle, hero ? undefined : s.clamp3)}
                {i.summary && <p className={mergeClasses(s.text, s.cardText, !hero && (plain ? s.clamp6 : s.clamp3))}>{i.summary}</p>}
                {acts(i, s.cardActs)}
              </div>
            </article>
          })}
        </div>
      </section>)}
    </div>
  }

  if (p.view === 'rows') {
    // Aufmacher in voller Breite, danach je Schlagzeile Bild links und voller Anriss
    return <div className={s.rows}>
      {items.map((i, n) => {
        const top = n === 0 && !p.narrow
        return <article key={i.link} className={mergeClasses(s.row, s.item, p.narrow && s.rowNarrow, top && s.rowTop, picked(i) && s.picked)} {...handlers(i)}>
          <Pic item={i} className={top ? s.rowTopImg : undefined} keep={!top} />
          <div style={{ minWidth: 0 }}>
            {meta(i)}
            {title(i, mergeClasses(s.rowTitle, p.narrow && s.rowTitleNarrow, top && s.rowTopTitle))}
            {i.summary && <p className={mergeClasses(s.rowText, top && s.rowTopText, p.narrow && s.clamp3)}>{i.summary}</p>}
            {acts(i)}
          </div>
        </article>
      })}
    </div>
  }

  return <Topics {...p} items={items} meta={meta} acts={acts} title={title} handlers={handlers} picked={picked} />
}

/** C Nach Themen: Rubriken als Chips, je Rubrik die Geschichten (erste Meldung mit Bild, weitere zum selben Ereignis darunter), rechts die neuesten */
function Topics<T extends ViewItem>({ items, narrow, meta, acts, title, handlers, picked }: ViewProps<T> & {
  meta: (i: T) => React.ReactNode; acts: (i: T, className?: string) => React.ReactNode; title: (i: T, className: string, lines?: string) => React.ReactNode
  handlers: (i: T) => object; picked: (i: T) => boolean
}) {
  const s = useStyles()
  const topics = useMemo(() => buildTopics(items, t('Weitere')), [items])
  const [chip, setChip] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const active = chip && topics.some(x => x.name === chip) ? chip : null
  const story = (st: Story<T>, first: boolean) => <div key={st.lead.link} className={mergeClasses(s.story, first && s.storyFirst, narrow && s.storyNarrow)}>
    <div style={{ minWidth: 0 }}>
      <div className={mergeClasses(s.item, picked(st.lead) && s.picked)} {...handlers(st.lead)}>
        {meta(st.lead)}
        {title(st.lead, s.storyTitle)}
        {st.lead.summary && <p className={mergeClasses(s.text, s.clamp2)}>{st.lead.summary}</p>}
      </div>
      {st.more.length > 0 && <ul className={s.rel}>
        {(open.has(st.lead.link) ? st.more : st.more.slice(0, MORE_SHOWN)).map(m => <li key={m.link} className={mergeClasses(s.relItem, picked(m) && s.picked)} {...handlers(m)}>
          <span className={mergeClasses(s.relTitle, m.read && s.read)}>{m.title}</span>
          <span className={s.relMeta}><span className={s.src} title={m.sourceName}>{shortSource(m.sourceName)}</span>{m.at ? ' · ' + fmtStamp(m.at) : ''}</span>
        </li>)}
        {st.more.length > MORE_SHOWN && !open.has(st.lead.link) && <li><button type="button" className={s.relMore}
          onClick={() => setOpen(x => new Set(x).add(st.lead.link))}>
          {st.more.length - MORE_SHOWN === 1 ? t('1 weitere Meldung') : t('{n} weitere Meldungen', { n: st.more.length - MORE_SHOWN })}</button></li>}
      </ul>}
      <div style={{ marginTop: 8 }}>{acts(st.lead)}</div>
    </div>
    <div className={s.item} {...handlers(st.lead)} tabIndex={-1}><Pic item={st.lead} className={s.storyImg} keep /></div>
  </div>
  return <div>
    <div className={s.chips} role="group">
      <button type="button" className={mergeClasses(s.chip, !active && s.chipOn)} aria-pressed={!active} onClick={() => setChip(null)}>{t('Alle')}</button>
      {topics.map(x => <button type="button" key={x.name} className={mergeClasses(s.chip, active === x.name && s.chipOn)} aria-pressed={active === x.name}
        onClick={() => setChip(active === x.name ? null : x.name)}>{x.name}</button>)}
    </div>
    <div className={mergeClasses(s.topics, narrow && s.topicsNarrow)}>
      <div style={{ minWidth: 0 }}>
        {topics.filter(x => !active || x.name === active).map(x => <section key={x.name} className={s.topic}>
          <header className={s.topicHead}>
            <h2 className={s.topicName}>{x.name}</h2>
            <button type="button" className={s.topicCount} onClick={() => setChip(active === x.name ? null : x.name)}>
              {x.count === 1 ? t('1 Meldung') : t('{n} Meldungen', { n: x.count })}{active === x.name ? '' : ' ›'}
            </button>
          </header>
          {x.stories.map((st, n) => story(st, n === 0))}
        </section>)}
      </div>
      {!narrow && <aside className={s.aside}>
        <h2 className={s.asideHead}>{t('Neueste')}</h2>
        {items.slice(0, 6).map(i => <div key={i.link} className={mergeClasses(s.mini, s.item, picked(i) && s.picked)} {...handlers(i)}>
          <Pic item={i} className={s.miniImg} keep />
          <div style={{ minWidth: 0 }}>
            {meta(i)}
            <div className={mergeClasses(s.miniTitle, s.clamp2, i.read && s.read)}>{i.title}</div>
          </div>
        </div>)}
      </aside>}
    </div>
  </div>
}
