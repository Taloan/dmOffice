// [feature:dmspreview]
// Vorschau-Spalte im DMS (Kennung dmspreview, 2.3): rechts neben der Liste, auf Wunsch über „Ansicht › Vorschau“
import { Button, Spinner, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { DocumentText20Regular, Edit20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, fmtSize, q } from '../api'
import { lang, t } from '../i18n'
import { fmtIsoDay, fmtStamp } from '../shell/hooks'
import { DmsField, fieldText } from './DmsFields'
import { areaQ, contentUrl, Doc, Entry, fullName, ownStore } from './model'
import { shownPath } from './model' // [feature:dmsinternal]
import { OPEN_COLOR } from '../tresor/tresor'

const useStyles = makeStyles({
  pane: { flexShrink: 0, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderLeft: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1 },
  head: { display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px 8px 16px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, flexShrink: 0 },
  title: { flex: 1, minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // Vorschau oben (füllt), Angaben darunter (rollt für sich, höchstens die halbe Höhe)
  view: { flex: 1, minHeight: '160px', overflowY: 'auto', backgroundColor: tokens.colorNeutralBackground3, display: 'flex', flexDirection: 'column', gap: '8px',
    padding: '8px', boxSizing: 'border-box', alignItems: 'center',
    '& img': { width: '100%', height: 'auto', display: 'block', boxShadow: tokens.shadow4, backgroundColor: '#fff' } },
  center: { margin: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', color: tokens.colorNeutralForeground3, textAlign: 'center', padding: '16px' },
  fields: { flexShrink: 0, maxHeight: '50%', overflowY: 'auto', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, padding: '10px 16px 12px',
    display: 'grid', gridTemplateColumns: 'minmax(90px, max-content) minmax(0, 1fr)', columnGap: '12px', rowGap: '6px', alignContent: 'start', fontSize: '13px' },
  label: { color: tokens.colorNeutralForeground3 },
  value: { minWidth: 0, overflowWrap: 'anywhere' },
  auto: { fontStyle: 'italic', color: tokens.colorNeutralForeground2 },
  chips: { display: 'flex', gap: '4px', flexWrap: 'wrap' },
  chip: { borderRadius: '4px', padding: '0 6px', fontSize: '12px', lineHeight: '18px', color: '#1b1b1b', whiteSpace: 'nowrap' },
  hint: { margin: 'auto', padding: '24px', color: tokens.colorNeutralForeground3, textAlign: 'center' },
})

const fmtAmount = (cents: number | null | undefined) => cents == null ? '' : (cents / 100).toLocaleString(lang === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'EUR' })

/** Vorschau und Angaben des ausgewählten Dokuments. Ändern lässt es sich wie bisher über Öffnen (Doppelklick in der Liste). */
export function DmsPreview({ doc, picked, tresor, entries, fieldDefs, width, onOpen }: {
  doc: Doc | null; picked: number; tresor: boolean; entries: Entry[]; fieldDefs: DmsField[]; width?: number; onOpen: () => void
}) {
  const s = useStyles()
  if (!doc) return (
    <aside className={s.pane} style={{ width }}>
      <Text className={s.hint}>{picked > 1 ? t('{n} Dokumente ausgewählt', { n: picked }) : t('Wähle ein Dokument aus.')}</Text>
    </aside>
  )
  const name = (id: string | null | undefined) => id ? fullName(entries, id) : ''
  const rows: [string, React.ReactNode][] = []
  const add = (label: string, value: React.ReactNode) => { if (value !== '' && value != null && value !== false) rows.push([label, value]) }
  add(t('Status'), doc.state === 'queued' ? t('Wird verarbeitet …') : doc.inbox ? t('In der Inbox') : t('Geprüft'))
  add(t('Dokumentdatum'), fmtIsoDay(doc.docDate))
  add(t('Korrespondent'), doc.correspondent && <span className={mergeClasses(doc.autoCorrespondent && s.auto)}>{name(doc.correspondent)}</span>)
  add(t('Dokumenttyp'), doc.doctype && <span className={mergeClasses(doc.autoDoctype && s.auto)}>{name(doc.doctype)}</span>)
  add(t('Betrag'), fmtAmount(doc.amount))
  add(t('Tags'), doc.tags.length > 0 && <span className={s.chips}>{doc.tags.map(x => {
    const e = entries.find(y => y.id === x.id)
    return e && <span key={x.id} className={s.chip} style={{ backgroundColor: e.color ?? '#d0d0d0', ...(x.auto ? { fontStyle: 'italic', outline: '1px dashed #1b1b1b', outlineOffset: -1 } : {}) }}>{e.name}</span>
  })}</span>)
  add(t('Rolle'), doc.role && <span className={mergeClasses(!doc.roleCurrent && s.auto)}>{name(doc.role)}</span>)
  for (const f of fieldDefs) add(f.name, fieldText(f, doc.fields?.[f.id]))
  add(t('Importiert'), fmtStamp(doc.imported))
  add(t('Dateiname'), doc.originalName)
  add(t('Größe'), doc.size ? fmtSize(doc.size) : '')
  add(t('Ort'), doc.path && <>
    <span style={{ fontWeight: 600, color: !doc.mount && tresor ? OPEN_COLOR : undefined }}>{doc.mount ? t('Externer Ordner') : tresor ? t('Tresor') : ownStore(t('Meine Dateien')) /* [feature:desktop] */}</span>
    {' › ' + (doc.mount ? doc.path :
      // [feature:dmsinternal]
      shownPath(doc.path, tresor)
      // [feature:dmsinternal:else]
      // doc.path
      // [/feature:dmsinternal]
    ).split('/').join(' › ')}</>)
  return (
    <aside className={s.pane} style={{ width }} aria-label={t('Vorschau')}>
      <div className={s.head}>
        <span className={s.title} title={doc.title || doc.originalName}>{doc.state === 'queued' ? doc.originalName : doc.title || doc.originalName}</span>
        {doc.state !== 'queued' && <Button size="small" appearance="subtle" icon={<Edit20Regular />} onClick={onOpen}>{t('Öffnen')}</Button>}
      </div>
      <div className={s.view} onDoubleClick={doc.state !== 'queued' ? onOpen : undefined}>
        <PreviewBody key={doc.id + '|' + (doc.path ?? '')} doc={doc} tresor={tresor} />
      </div>
      <div className={s.fields}>
        {rows.map(([label, value]) => <Row key={label} label={label} value={value} s={s} />)}
      </div>
    </aside>
  )
}

function Row({ label, value, s }: { label: string; value: React.ReactNode; s: ReturnType<typeof useStyles> }) {
  return <><span className={s.label}>{label}</span><span className={s.value}>{value}</span></>
}

/** PDF als Seitenbilder vom Server (wie im Detailbereich), Bild direkt, sonst Hinweis. */
function PreviewBody({ doc, tresor }: { doc: Doc; tresor: boolean }) {
  const s = useStyles()
  const placed = !!(doc.fileId || doc.mount)
  const isPdf = doc.mime === 'application/pdf' || !!doc.path?.toLowerCase().endsWith('.pdf')
  const isImage = !!doc.mime?.startsWith('image/')
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    if (!placed || !isPdf || doc.state === 'queued') return
    let live = true
    api.get<{ count: number }>(`/api/dms/docs/${doc.id}/pages` + areaQ(tresor)).then(r => { if (live) setCount(r.count) }).catch(() => { if (live) setCount(0) })
    return () => { live = false }
  }, [doc.id, doc.path, doc.state, tresor, placed, isPdf])
  if (doc.state === 'queued') return <div className={s.center}><Spinner size="small" /><Text>{t('Wird verarbeitet …')}</Text></div>
  if (placed && isPdf) {
    if (count === null) return <Spinner style={{ margin: 'auto' }} />
    if (count === 0) return <div className={s.center}><Text>{t('Die PDF lässt sich nicht anzeigen.')}</Text></div>
    return <>{Array.from({ length: Math.min(count, 50) }, (_, n) =>
      <img key={n} src={`/api/dms/docs/${doc.id}/page/${n}?` + q({ width: 800, area: tresor ? 'tresor' : undefined, v: doc.path ?? '' })} alt={t('Seite {n}', { n: n + 1 })} loading="lazy" />)}
      {count > 50 && <Text size={200}>{t('Weitere {n} Seiten: Herunterladen', { n: count - 50 })}</Text>}</>
  }
  if (placed && isImage) return <img src={contentUrl(doc, tresor, true) ?? undefined} alt="" style={{ width: 'auto', maxWidth: '100%' }} />
  return <div className={s.center}><DocumentText20Regular /><Text>{t('Keine Vorschau')}</Text></div>
}
// [/feature:dmspreview]
