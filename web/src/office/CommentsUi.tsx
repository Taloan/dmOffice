// Kommentare in der Oberfläche: Karte neben der Zelle (Überfahren, Antippen, Umschalt+F2) und Übersicht aller Kommentare.
// Beide schweben über dem Raster. Was geändert wird, sind Einzelschritte „comment“ (comments.ts).
import { Button, Checkbox, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Textarea, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { Checkmark16Filled, CheckmarkCircle20Filled, CheckmarkCircle20Regular, Comment20Regular, Delete20Regular, Dismiss20Regular, Edit20Regular, EyeOff16Regular, MoreHorizontal20Regular, Search20Regular } from '@fluentui/react-icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { lang, t } from '../i18n'
import { allComments, bodyOf, type Comment, MAX_COMMENT, type Place, type Remark, repliesOf } from './comments.ts'
import type { Pos } from './grid.ts'
import { hiddenSet } from './hide.ts'
import { useTones } from './tones.ts'
import type { GridControl } from './TableGrid'

/** Offene Karte. part: Beitrag, der geändert wird (main oder Kennung einer Antwort), sonst das Feld für neue Beiträge. had: Es gab beim Öffnen einen Kommentar. focus zählt hoch, wenn das Feld den Fokus bekommen soll */
export interface Talk extends Pos { s: string; part: string | null; text: string; was: string; had: boolean; focus: number }
let focusing = 0
export const nextFocus = () => ++focusing
export const pending = (x: Talk | null) => !!x && x.text.trim() !== x.was.trim()

const useStyles = makeStyles({
  card: { position: 'fixed', zIndex: 30, width: 'min(340px, calc(100vw - 16px))', boxSizing: 'border-box', maxHeight: 'min(440px, calc(100dvh - 16px))', display: 'flex', flexDirection: 'column', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow28, outline: 'none', overflow: 'hidden' },
  list: { overflowY: 'auto', padding: '10px 12px 4px', display: 'flex', flexDirection: 'column', gap: '10px', overscrollBehavior: 'contain' },
  head: { display: 'flex', alignItems: 'center', gap: '2px', minHeight: '28px' },
  who: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: '8px', whiteSpace: 'nowrap' },
  name: { fontWeight: 600, fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis' },
  when: { fontSize: '12px', color: tokens.colorNeutralForeground3, flexShrink: 0 },
  text: { fontSize: '14px', lineHeight: '20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' },
  reply: { paddingLeft: '10px', borderLeft: `2px solid ${tokens.colorNeutralStroke2}` },
  done: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600, color: tokens.colorPaletteGreenForeground1 },
  foot: { padding: '6px 12px 10px', display: 'flex', flexDirection: 'column', gap: '8px' },
  acts: { display: 'flex', justifyContent: 'flex-end', gap: '8px' },
  panel: { position: 'absolute', top: '34px', right: '22px', zIndex: 20, width: 'min(340px, calc(100% - 32px))', maxHeight: 'calc(100% - 56px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow28, overflow: 'hidden' },
  top: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 8px 8px 12px' },
  title: { flex: 1, fontWeight: 600, fontSize: '14px' },
  rows: { overflowY: 'auto', padding: '0 6px 8px', overscrollBehavior: 'contain' },
  item: { display: 'block', width: '100%', boxSizing: 'border-box', textAlign: 'left', padding: '8px', border: 'none', borderRadius: tokens.borderRadiusLarge, backgroundColor: 'transparent', color: 'inherit', fontFamily: 'inherit', cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover }, ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` } },
  on: { backgroundColor: tokens.colorNeutralBackground1Selected },
  where: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap' },
  cell: { fontWeight: 600, color: tokens.colorBrandForeground1, overflow: 'hidden', textOverflow: 'ellipsis' },
  short: { marginTop: '2px', fontSize: '13px', lineHeight: '18px', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' },
  none: { padding: '4px 8px 10px', fontSize: '13px', color: tokens.colorNeutralForeground2 },
})
const when = (at?: string) => { if (!at) return ''; const d = new Date(at); return d.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) }
const author = (x: Remark) => x.by || t('Ohne Namen')

/** Kleine Ecke oben rechts in der Zelle; erledigte sind grau */
export const CommentMark = ({ x, y, zoom, done }: { x: number; y: number; zoom: number; done?: boolean }) => {
  const n = Math.round(9 * Math.max(0.9, Math.min(1.4, zoom)))
  return <svg data-comment-mark={done ? 'done' : ''} width={n + 1} height={n + 1} viewBox="0 0 10 10" aria-hidden style={{ position: 'absolute', left: x - n - 1, top: y, pointerEvents: 'none', zIndex: 1 }}><path d="M0.5 0H10V9.5Z" fill={done ? '#7A7A7A' : '#D1450B'} stroke="#fff" strokeWidth="1" /></svg>
}

/** Karte neben der Zelle: angeheftet (talk) oder beim Überfahren (peek) */
export function CommentCard({ g }: { g: GridControl }) {
  const { talk: pin, peek } = g.st.current, talk = pin?.s === g.sheet.id ? pin : null, at = talk ?? (peek && !pin ? peek : null)
  const c = at && g.commentAt(at)
  if (!at || g.frame || !c && !(talk && g.write && (!talk.had || pending(talk)))) return null
  return <Card key={talk ? 'pin' : 'peek'} g={g} at={at} talk={talk} c={c ?? undefined} />
}
function Card({ g, at, talk, c }: { g: GridControl; at: Pos; talk: Talk | null; c?: Comment }) {
  const s = useStyles(), root = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), tone = useTones(), { write } = g
  // Rechts neben der Zelle, sonst links, sonst darunter oder darüber; immer ganz im sichtbaren Teil der Seite
  useLayoutEffect(() => {
    const el = root.current, gr = g.grid.current?.getBoundingClientRect()
    if (!el || !gr) return
    const v = window.visualViewport, x0 = (v?.offsetLeft ?? 0) + 8, y0 = (v?.offsetTop ?? 0) + 8, x1 = x0 + (v?.width ?? window.innerWidth) - 16, y1 = y0 + (v?.height ?? window.innerHeight) - 16, w = el.offsetWidth, h = el.offsetHeight
    const a = g.screenArea(at), lim = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi))
    const side = a.r + 6 + w <= x1 ? a.r + 6 : a.l - 6 - w >= Math.max(x0, gr.left) ? a.l - 6 - w : null
    el.style.left = (side ?? lim(a.l, x0, x1 - w)) + 'px'
    el.style.top = (side !== null ? lim(a.t, y0, y1 - h) : a.b + 6 + h <= y1 ? a.b + 6 : a.t - 6 - h >= y0 ? a.t - 6 - h : lim(a.b + 6, y0, y1 - h)) + 'px'
    el.style.visibility = 'visible'
  })
  // Das Menü, aus dem heraus geöffnet wurde, gibt den Fokus beim Schließen zurück: danach setzen
  useEffect(() => { if (!talk?.focus) return; const id = window.setTimeout(() => { const f = field.current; if (f) { f.focus({ preventScroll: true }); f.setSelectionRange(f.value.length, f.value.length) } else root.current?.focus({ preventScroll: true }) }, 90); return () => window.clearTimeout(id) }, [talk?.focus])
  const set = (x: Partial<Talk>) => g.setTalk({ ...(talk ?? g.newTalk(at)), ...x })
  const edit = (part: string, r: Remark) => { const b = bodyOf(r, part === 'main' && c?.note); set({ part, text: b, was: b, focus: nextFocus() }) }
  const part = talk?.part ?? null, changed = pending(talk)
  const input = (label: string) => <div className={part ? undefined : s.foot}>
    <Textarea ref={field} resize="none" rows={Math.min(6, Math.max(part || !c ? 3 : 1, (talk?.text ?? '').split('\n').length))} style={{ width: '100%' }} value={talk?.text ?? ''} maxLength={MAX_COMMENT} placeholder={label} aria-label={label} onFocus={() => { if (!talk) set({}) }} onChange={(_, d) => set({ text: d.value })} />
    {(changed || !c || part) && <div className={s.acts} style={part ? { marginTop: 8 } : undefined}>
      <Button size="small" onClick={() => part ? set({ part: null, text: '', was: '' }) : g.closeTalk()}>{t('Abbrechen')}</Button>
      <Button size="small" appearance="primary" disabled={!talk?.text.trim() || !changed} title={t('Strg+Eingabe')} onClick={g.saveTalk}>{part ? t('Speichern') : c ? t('Antworten') : t('Kommentieren')}</Button>
    </div>}
  </div>
  const remark = (id: string, r: Remark, buttons?: React.ReactNode) => {
    const main = id === 'main', mine = !r.by || r.by === g.me || main && c?.note
    return <div key={id} className={main ? undefined : s.reply} data-remark={id}>
      <div className={s.head}>
        <div className={s.who}><span className={s.name} title={author(r)}>{author(r)}</span><span className={s.when}>{when(r.at)}</span></div>
        {main && buttons}
        {write && part !== id && <Menu positioning="below-end"><MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<MoreHorizontal20Regular />} aria-label={main ? t('Kommentar bearbeiten oder löschen') : t('Antwort bearbeiten oder löschen')} onClick={() => { if (!talk) set({}) }} /></MenuTrigger>
          <MenuPopover><MenuList>
            {mine && <MenuItem icon={<Edit20Regular />} onClick={() => edit(id, r)}>{t('Bearbeiten')}</MenuItem>}
            <MenuItem icon={<Delete20Regular style={{ color: tone.remove }} />} onClick={() => main ? g.dropComments([at]) : g.dropReply(at, id)}>{main ? t('Kommentar löschen') : t('Antwort löschen')}</MenuItem>
          </MenuList></MenuPopover></Menu>}
        {main && talk && <Button size="small" appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={g.closeTalk} />}
      </div>
      {part === id ? input(main ? t('Kommentar') : t('Antwort schreiben')) : <div className={s.text}>{bodyOf(r, main && c?.note)}</div>}
    </div>
  }
  return <div ref={root} className={s.card} data-comment="" role="dialog" aria-label={t('Kommentar')} tabIndex={-1} style={{ visibility: 'hidden' }}
    onPointerEnter={() => g.holdPeek(true)} onPointerLeave={() => g.holdPeek(false)} onMouseDown={e => e.stopPropagation()}
    onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); g.closeTalk() } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); g.saveTalk() }
      if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) e.stopPropagation()
    }}>
    {c && <div className={s.list}>
      {c.done && <span className={s.done}><Checkmark16Filled />{t('Erledigt')}</span>}
      {remark('main', c, write && <Button size="small" appearance="subtle" data-done={c.done ? '1' : '0'} icon={c.done ? <CheckmarkCircle20Filled style={{ color: tokens.colorPaletteGreenForeground1 }} /> : <CheckmarkCircle20Regular />} aria-pressed={!!c.done} aria-label={t('Erledigt')} title={c.done ? t('Wieder öffnen') : t('table|Als erledigt markieren')} onClick={() => g.toggleDone(at)} />)}
      {repliesOf(c).map(([id, r]) => remark(id, r))}
    </div>}
    {write && !part && <>{!c && <div className={s.head} style={{ padding: '8px 8px 0 12px' }}><span className={s.title}>{t('Neuer Kommentar')}</span><Button size="small" appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={g.closeTalk} /></div>}{input(c ? t('Antwort schreiben') : t('Kommentar schreiben'))}</>}
    {!write && <div style={{ height: 8 }} />}
  </div>
}

/** Alle Kommentare der sichtbaren Blätter, schwebt wie das Suchfenster oben rechts */
export function CommentsPanel({ g }: { g: GridControl }) {
  const s = useStyles(), [find, setFind] = useState(''), [old, setOld] = useState(false), root = useRef<HTMLDivElement>(null)
  useEffect(() => { const id = window.setTimeout(() => root.current?.focus({ preventScroll: true }), 90); return () => window.clearTimeout(id) }, [])
  const tables = g.table.sheets, all = allComments({ ...g.table, sheets: tables.filter(x => !x.state) }), done = all.filter(x => x.c.done).length, want = find.trim().toLowerCase()
  const list = all.filter(x => (old || !x.c.done) && (!want || [x.key, x.sheet, x.c.t, x.c.by, ...Object.values(x.c.r ?? {}).flatMap(r => [r.t, r.by])].some(v => v?.toLowerCase().includes(want))))
  const away = (x: Place) => { const h = tables.find(y => y.id === x.s)?.hidden; return hiddenSet(h?.row).has(x.row) || hiddenSet(h?.col).has(x.col) }
  return <div ref={root} className={s.panel} role="complementary" aria-label={t('Alle Kommentare')} data-comments="" tabIndex={-1} style={{ outline: 'none' }} onMouseDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); g.setRemarks(false) } else if (!(e.ctrlKey || e.metaKey)) e.stopPropagation() }}>
    <div className={s.top}>
      <div className={s.head}><span className={s.title}>{t('Alle Kommentare')}</span><Button size="small" appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={() => g.setRemarks(false)} /></div>
      {all.length > 0 && <Input contentBefore={<Search20Regular />} placeholder={t('Suchen')} aria-label={t('Suchen')} value={find} onChange={(_, d) => setFind(d.value)} style={{ marginRight: 4 }} />}
      {done > 0 && <Checkbox label={t('Erledigte anzeigen ({n})', { n: done })} checked={old} onChange={(_, d) => setOld(!!d.checked)} />}
    </div>
    <div className={s.rows}>
      {list.map(x => <button key={x.s + x.key} type="button" data-goto={x.key} className={mergeClasses(s.item, x.s === g.sheet.id && x.row === g.sel.a.row && x.col === g.sel.a.col && s.on)} onClick={() => g.goComment(x)}>
        <span className={s.where}><Comment20Regular style={{ flexShrink: 0, color: x.c.done ? '#7A7A7A' : '#D1450B' }} /><span className={s.cell}>{tables.length > 1 ? x.sheet + ' · ' : ''}{x.key}</span>{away(x) && <EyeOff16Regular aria-label={t('table|Ausgeblendet')} title={t('table|Ausgeblendet')} />}{x.c.done && <Checkmark16Filled aria-label={t('Erledigt')} title={t('Erledigt')} style={{ color: tokens.colorPaletteGreenForeground1 }} />}<span style={{ marginLeft: 'auto' }}>{when(x.c.at)}</span></span>
        <span className={s.short}>{x.c.by ? <b>{x.c.by}: </b> : null}{bodyOf(x.c, x.c.note)}</span>
        {x.c.r && <span className={s.when}>{(n => n === 1 ? t('1 Antwort') : t('{n} Antworten', { n }))(Object.keys(x.c.r).length)}</span>}
      </button>)}
      {!list.length && <div className={s.none}>{!all.length ? t('Noch keine Kommentare.') : want ? t('Kein Treffer') : t('Alle Kommentare sind erledigt.')}</div>}
    </div>
  </div>
}
