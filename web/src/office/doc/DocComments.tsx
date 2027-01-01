// [feature:doccomments]
// Kommentare am Dokument: schwebende Liste rechts oben, wie die Übersicht der Tabelle. Beiträge, Antworten und „erledigt“ wie in comments.ts.
// Jeder Vorgang geht einzeln hinaus (commentStore.ts: CommentStep), nie die ganze Liste.
import { useState } from 'react'
import { Button, Checkbox, Input, Textarea, makeStyles, tokens } from '@fluentui/react-components'
import { CheckmarkCircle20Filled, CheckmarkCircle20Regular, Comment20Regular, Delete20Regular, Dismiss20Regular, Search20Regular } from '@fluentui/react-icons'
import { lang, t } from '../../i18n'
import { MAX_COMMENT, MAX_REPLIES, repliesOf, type Remark } from '../comments.ts'
import type { Anchor, Comments } from './commentStore.ts'

const useStyles = makeStyles({
  panel: { position: 'absolute', top: '34px', right: '22px', zIndex: 20, width: 'min(340px, calc(100% - 32px))', maxHeight: 'calc(100% - 56px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow16, border: `1px solid ${tokens.colorNeutralStroke2}` },
  top: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 8px 8px 12px' },
  head: { display: 'flex', alignItems: 'center', gap: '4px' },
  title: { flex: 1, fontWeight: 600, fontSize: '14px' },
  rows: { overflowY: 'auto', padding: '0 8px 8px', display: 'flex', flexDirection: 'column', gap: '8px', overscrollBehavior: 'contain' },
  card: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', borderRadius: tokens.borderRadiusLarge, border: `1px solid ${tokens.colorNeutralStroke2}` },
  on: { border: `1px solid ${tokens.colorBrandStroke1}` },
  quote: { fontSize: '12px', color: tokens.colorNeutralForeground3, borderLeft: `2px solid #e0b400`, paddingLeft: '6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' },
  who: { display: 'flex', alignItems: 'baseline', gap: '8px', fontSize: '12px', color: tokens.colorNeutralForeground3 },
  name: { fontWeight: 600, fontSize: '13px', color: tokens.colorNeutralForeground1 },
  text: { fontSize: '14px', lineHeight: '20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  reply: { paddingLeft: '10px', borderLeft: `2px solid ${tokens.colorNeutralStroke2}` },
  acts: { display: 'flex', justifyContent: 'flex-end', gap: '6px' },
  none: { padding: '4px 4px 10px', fontSize: '13px', color: tokens.colorNeutralForeground2 },
})
const when = (at?: string) => at ? new Date(at).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''
const who = (r: Remark) => r.by || t('Ohne Namen')

export interface DocCommentsProps {
  comments: Comments; anchors: Anchor[]; write: boolean
  /** Text ist markiert und ein neuer Kommentar kann angelegt werden */
  canAdd: boolean; active: string | null
  onAdd: (text: string) => void; onReply: (id: string, text: string) => void; onDone: (id: string, done: boolean) => void; onDrop: (id: string) => void; onDropReply: (id: string, reply: string) => void
  onGo: (a: Anchor) => void; onClose: () => void
}
export function DocComments({ comments, anchors, write, canAdd, active, onAdd, onReply, onDone, onDrop, onDropReply, onGo, onClose }: DocCommentsProps) {
  const s = useStyles(), [find, setFind] = useState(''), [old, setOld] = useState(false), [draft, setDraft] = useState(''), [reply, setReply] = useState<Record<string, string>>({})
  const list = anchors.filter(a => comments[a.id]), done = list.filter(a => comments[a.id].done).length, want = find.trim().toLowerCase()
  const shown = list.filter(a => { const c = comments[a.id]; return (old || !c.done || a.id === active) && (!want || [a.text, c.t, c.by, ...Object.values(c.r ?? {}).flatMap(r => [r.t, r.by])].some(v => v?.toLowerCase().includes(want))) })
  return <div className={s.panel} role="complementary" aria-label={t('Alle Kommentare')} data-comments="" onMouseDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() } else if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) e.stopPropagation() }}>
    <div className={s.top}>
      <div className={s.head}><span className={s.title}>{t('Alle Kommentare')}</span><Button size="small" appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose} /></div>
      {write && <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <Textarea resize="none" rows={2} style={{ width: '100%' }} disabled={!canAdd} value={draft} maxLength={MAX_COMMENT} placeholder={canAdd ? t('Kommentar zum markierten Text') : t('Text markieren, um zu kommentieren')} aria-label={t('Kommentar')} onChange={(_, d) => setDraft(d.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && draft.trim()) { e.preventDefault(); onAdd(draft); setDraft('') } }} />
        {draft.trim() && <div className={s.acts}><Button size="small" onClick={() => setDraft('')}>{t('Abbrechen')}</Button><Button size="small" appearance="primary" disabled={!canAdd} title={t('Strg+Eingabe')} onClick={() => { onAdd(draft); setDraft('') }}>{t('Kommentieren')}</Button></div>}
      </div>}
      {list.length > 0 && <Input contentBefore={<Search20Regular />} placeholder={t('Suchen')} aria-label={t('Suchen')} value={find} onChange={(_, d) => setFind(d.value)} style={{ marginRight: 4 }} />}
      {done > 0 && <Checkbox label={t('Erledigte anzeigen ({n})', { n: done })} checked={old} onChange={(_, d) => setOld(!!d.checked)} />}
    </div>
    <div className={s.rows}>
      {shown.map(a => {
        const c = comments[a.id], text = reply[a.id] ?? ''
        return <div key={a.id} className={s.card + (a.id === active ? ' ' + s.on : '')} data-comment-id={a.id}>
          <div className={s.quote} title={a.text} onClick={() => onGo(a)}>{a.text}</div>
          <div><div className={s.who}><span className={s.name}>{who(c)}</span><span>{when(c.at)}</span>
            <span style={{ flex: 1 }} />
            {write && <Button size="small" appearance="subtle" icon={c.done ? <CheckmarkCircle20Filled style={{ color: tokens.colorPaletteGreenForeground1 }} /> : <CheckmarkCircle20Regular />} title={c.done ? t('Wieder öffnen') : t('Als erledigt markieren')} aria-label={c.done ? t('Wieder öffnen') : t('Als erledigt markieren')} onClick={() => onDone(a.id, !c.done)} />}
            {write && <Button size="small" appearance="subtle" icon={<Delete20Regular />} title={t('Kommentar löschen')} aria-label={t('Kommentar löschen')} onClick={() => onDrop(a.id)} />}
          </div><div className={s.text}>{c.t}</div></div>
          {repliesOf(c).map(([id, r]) => <div key={id} className={s.reply}>
            <div className={s.who}><span className={s.name}>{who(r)}</span><span>{when(r.at)}</span><span style={{ flex: 1 }} />
              {write && <Button size="small" appearance="subtle" icon={<Delete20Regular />} title={t('Antwort löschen')} aria-label={t('Antwort löschen')} onClick={() => onDropReply(a.id, id)} />}
            </div><div className={s.text}>{r.t}</div>
          </div>)}
          {write && <>
            <Textarea resize="none" rows={1} style={{ width: '100%' }} value={text} maxLength={MAX_COMMENT} placeholder={t('Antwort schreiben')} aria-label={t('Antwort schreiben')} onChange={(_, d) => setReply({ ...reply, [a.id]: d.value })} />
            {text.trim() && <div className={s.acts}><Button size="small" onClick={() => setReply({ ...reply, [a.id]: '' })}>{t('Abbrechen')}</Button>
              <Button size="small" appearance="primary" disabled={Object.keys(c.r ?? {}).length >= MAX_REPLIES} onClick={() => { onReply(a.id, text); setReply({ ...reply, [a.id]: '' }) }}>{t('Antworten')}</Button></div>}
          </>}
        </div>
      })}
      {!shown.length && <div className={s.none}>{!list.length ? t('Noch keine Kommentare.') : want ? t('Kein Treffer') : t('Alle Kommentare sind erledigt.')}</div>}
    </div>
  </div>
}
export const CommentIcon = Comment20Regular
// [/feature:doccomments]
