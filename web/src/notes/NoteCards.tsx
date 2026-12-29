// [feature:notecards]
import { SearchBox, Slider, Spinner, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { CheckboxChecked16Filled, CheckboxUnchecked16Regular } from '@fluentui/react-icons'
import { t } from '../i18n'
import { fmtDate } from '../shell/hooks'

export interface CardNote { id: number; title: string; snippet: string; preview?: string | null; color: string; modified: string; important: boolean; attachments: number; owner?: string | null; syncId?: string | null; image?: string | null
  folder?: string | null // [feature:notefolderlabel]
}

const useStyles = makeStyles({
  pane: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' },
  bar: { display: 'flex', alignItems: 'center', gap: '16px', padding: '10px 12px', flexWrap: 'wrap' },
  grid: { flex: 1, overflowY: 'auto', display: 'grid', gap: '12px', padding: '4px 12px 14px', alignContent: 'start', outline: 'none' },
  card: {
    boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden', cursor: 'pointer', textAlign: 'left',
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground2,
    color: tokens.colorNeutralForeground1, padding: 0, font: 'inherit',
    ':hover': { backgroundColor: tokens.colorNeutralBackground2Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  stripe: { height: '6px', flexShrink: 0 },
  body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '8px 12px 8px', overflow: 'hidden' },
  title: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 0 },
  content: { flex: 1, minHeight: 0, display: 'flex', gap: '8px', marginTop: '4px' },
  thumb: { flexShrink: 0, width: '30%', maxWidth: '88px', height: '100%', maxHeight: '88px', objectFit: 'cover', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground4 },
  text: { flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', fontSize: '12px', lineHeight: '16px', color: tokens.colorNeutralForeground3 },
  line: { display: 'flex', gap: '4px', alignItems: 'flex-start', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' },
  tick: { flexShrink: 0, marginTop: '1px' },
  date: { fontSize: '11px', color: tokens.colorNeutralForeground4, marginTop: '4px', flexShrink: 0 },
})

/** Karten der Notizen des gewählten Ordners (Ansicht „Karten“): Farbleiste, Titel, Vorschau, Änderungsdatum; Größe per Regler. */
export function NoteCards({ items, loading, size, onSize, mobile, search, onSearch, onOpen, onMenu, onDragStart, onDragEnd, empty, thumbOf,
  folderOf, // [feature:notefolderlabel]
}: {
  folderOf?: (folder: string | null | undefined) => React.ReactNode // [feature:notefolderlabel]
  /** Adresse des Vorschaubilds einer Notiz mit Bildern */
  thumbOf?: (image: string) => string
  items: CardNote[]; loading: boolean; size: number; onSize: (v: number) => void; mobile: boolean
  search: string; onSearch: (v: string) => void
  onOpen: (id: number) => void; onMenu: (e: React.MouseEvent, id: number) => void; onDragStart: (e: React.DragEvent, id: number) => void; onDragEnd?: (e: React.DragEvent, id: number) => void
  /** Text, wenn nichts angezeigt wird (null: Ladeanzeige/leer ohne Text) */
  empty: string | null
}) {
  const s = useStyles()
  const h = Math.round(size * 0.85)
  return (
    <div className={s.pane}>
      <div className={s.bar}>
        <SearchBox placeholder={t('Notizen durchsuchen')} value={search} onChange={(_, d) => onSearch(d.value)} style={{ minWidth: 200, flex: '0 1 320px' }} />
        {!mobile && <Slider min={140} max={360} step={10} value={size} onChange={(_, d) => onSize(d.value)} style={{ width: 160 }} aria-label={t('Kartengröße')} />}
      </div>
      <div className={s.grid} role="list" aria-label={t('Notizen')}
        style={{ gridTemplateColumns: mobile ? '1fr' : `repeat(auto-fill, minmax(${size}px, 1fr))`, gridAutoRows: mobile ? 'minmax(96px, auto)' : `${h}px` }}>
        {loading ? <Spinner /> : items.length === 0 ? (empty ? <Text style={{ padding: 8, color: tokens.colorNeutralForeground3 }}>{empty}</Text> : null)
          : items.map(n => {
            const color = n.color || '#FFF9A8'
            const lines = (n.preview ?? '').split('\n').filter(Boolean)
            return (
              <div key={n.id} role="listitem" tabIndex={0} className={mergeClasses(s.card)} data-note={n.id} draggable={!mobile}
                onClick={() => onOpen(n.id)} onContextMenu={e => onMenu(e, n.id)} onDragStart={e => onDragStart(e, n.id)} onDragEnd={onDragEnd ? e => onDragEnd(e, n.id) : undefined}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(n.id) } }}>
                <div className={s.stripe} style={{ backgroundColor: color }} />
                <div className={s.body}>
                  <div className={s.title} title={n.title}>
                    {n.important && '★ '}{n.title}</div>
                  <div className={s.content}>
                    <div className={s.text}>
                      {lines.length ? lines.map((l, i) => <CardLine key={i} text={l} cls={s} />) : n.snippet}
                    </div>
                    {n.image && thumbOf && <img className={s.thumb} src={thumbOf(n.image)} alt="" loading="lazy" draggable={false}
                      onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
                  </div>
                  <div className={s.date}>{fmtDate(n.modified)}{n.attachments > 0 && ` · 📎 ${n.attachments}`}{n.owner && ` · ${t('von {name}', { name: n.owner })}`}
                    {folderOf?.(n.folder) && <> · {folderOf(n.folder)}</>} {/* [feature:notefolderlabel] */}
                  </div>
                </div>
              </div>
            )
          })}
      </div>
    </div>
  )
}

/** Eine Zeile der Vorschau: ☐/☑ als Kästchen, sonst Text (Aufzählungspunkte stehen schon darin). */
function CardLine({ text, cls }: { text: string; cls: ReturnType<typeof useStyles> }) {
  const first = text[0]
  if (first === '☐' || first === '☑')
    return <div className={cls.line}>{first === '☑' ? <CheckboxChecked16Filled className={cls.tick} style={{ color: tokens.colorBrandForeground1 }} /> : <CheckboxUnchecked16Regular className={cls.tick} />}
      <span style={first === '☑' ? { textDecoration: 'line-through' } : undefined}>{text.slice(1).trim()}</span></div>
  return <div className={cls.line}>{text}</div>
}
// [/feature:notecards]

