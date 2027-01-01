// [feature:doctrack]
// Nachverfolgte Änderungen: schwebende Liste rechts oben, an derselben Stelle wie die Kommentare (DocComments.tsx).
// Je Änderung Verfasser, Zeit, Art und Text; Annehmen und Ablehnen einzeln oder alle. Befehle in trackChanges.ts.
import { useState } from 'react'
import { Button, Input, makeStyles, tokens } from '@fluentui/react-components'
import { Checkmark20Regular, Dismiss20Regular, Search20Regular } from '@fluentui/react-icons'
import { lang, t } from '../../i18n'
import { type TrackChange } from './trackChanges'

const useStyles = makeStyles({
  panel: { position: 'absolute', top: '34px', right: '22px', zIndex: 20, width: 'min(340px, calc(100% - 32px))', maxHeight: 'calc(100% - 56px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}` },
  top: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 8px 8px 12px' },
  head: { display: 'flex', alignItems: 'center', gap: '4px' },
  title: { flex: 1, fontWeight: 600, fontSize: '14px' },
  all: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  rows: { overflowY: 'auto', padding: '0 8px 8px', display: 'flex', flexDirection: 'column', gap: '8px', overscrollBehavior: 'contain' },
  card: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px', borderRadius: tokens.borderRadiusLarge, border: `1px solid ${tokens.colorNeutralStroke2}`, cursor: 'pointer' },
  on: { border: `1px solid ${tokens.colorBrandStroke1}` },
  who: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: tokens.colorNeutralForeground3 },
  name: { fontWeight: 600, fontSize: '13px', color: tokens.colorNeutralForeground1 },
  text: { fontSize: '13px', lineHeight: '18px', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: '3', WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' },
  ins: { textDecoration: 'underline', textDecorationColor: tokens.colorPaletteGreenForeground1 },
  del: { textDecoration: 'line-through', color: tokens.colorNeutralForeground3 },
  none: { padding: '4px 4px 10px', fontSize: '13px', color: tokens.colorNeutralForeground2 },
})
const when = (at: string) => at ? new Date(at).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''

export interface DocChangesProps {
  changes: TrackChange[]; write: boolean
  /** Kennung und Art der Änderung am Cursor */
  active: { id: string; kind: string } | null
  onGo: (c: TrackChange) => void
  onAccept: (c: TrackChange | null) => void; onReject: (c: TrackChange | null) => void
  onClose: () => void
}
export function DocChanges({ changes, write, active, onGo, onAccept, onReject, onClose }: DocChangesProps) {
  const s = useStyles(), [find, setFind] = useState(''), want = find.trim().toLowerCase()
  const shown = want ? changes.filter(c => c.text.toLowerCase().includes(want) || c.by.toLowerCase().includes(want)) : changes
  const icon = (label: string, I: typeof Checkmark20Regular, go: () => void) => <Button size="small" appearance="subtle" icon={<I />} title={label} aria-label={label} onClick={e => { e.stopPropagation(); go() }} />
  return <div className={s.panel} role="complementary" aria-label={t('Änderungen')} data-changes="" onMouseDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() } else if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) e.stopPropagation() }}>
    <div className={s.top}>
      <div className={s.head}><span className={s.title}>{changes.length === 1 ? t('1 Änderung') : changes.length ? t('{n} Änderungen', { n: changes.length }) : t('Änderungen')}</span><Button size="small" appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose} /></div>
      {write && changes.length > 0 && <div className={s.all}>
        <Button size="small" icon={<Checkmark20Regular />} onClick={() => onAccept(null)}>{t('Alle Änderungen annehmen')}</Button>
        <Button size="small" icon={<Dismiss20Regular />} onClick={() => onReject(null)}>{t('Alle Änderungen ablehnen')}</Button>
      </div>}
      {changes.length > 5 && <Input contentBefore={<Search20Regular />} placeholder={t('Suchen')} aria-label={t('Suchen')} value={find} onChange={(_, d) => setFind(d.value)} style={{ marginRight: 4 }} />}
    </div>
    <div className={s.rows}>
      {!changes.length && <div className={s.none}>{t('Keine Änderungen im Dokument')}</div>}
      {shown.map(c => {
        const on = active?.id === c.id && active.kind === c.kind, by = c.by || t('Ohne Namen')
        return <div key={c.kind + c.id} className={s.card + (on ? ' ' + s.on : '')} data-change-id={c.id} onClick={() => onGo(c)}>
          <div className={s.who}>
            <span className={s.name}>{c.kind === 'ins' ? t('{name} hat eingefügt', { name: by }) : t('{name} hat gelöscht', { name: by })}</span>
            <span>{when(c.at)}</span>
            <span style={{ flex: 1 }} />
            {write && icon(t('Änderung annehmen'), Checkmark20Regular, () => onAccept(c))}
            {write && icon(t('Änderung ablehnen'), Dismiss20Regular, () => onReject(c))}
          </div>
          <div className={s.text + ' ' + (c.kind === 'ins' ? s.ins : s.del)} title={c.text}>{c.text}</div>
        </div>
      })}
    </div>
  </div>
}
// [/feature:doctrack]
