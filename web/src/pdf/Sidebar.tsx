// [feature:pdfview]
// PDF-Editor: Seitenleiste mit Reitern Vorschau, Lesezeichen, Anmerkungen und Dateianhänge; Links auf der Seite.
import { Button, Input, Spinner, Text, tokens } from '@fluentui/react-components'
import { ArrowDownload20Regular, Attach24Regular, BookmarkAdd24Regular, BookmarkMultiple24Regular, ChevronDown16Regular, ChevronLeft20Regular, ChevronRight16Regular, ChevronRight20Regular, ChevronDown20Regular, ChevronUp20Regular, CommentMultiple24Regular, Delete20Regular, DocumentMultiple24Regular, Edit20Regular, Next20Regular, Previous20Regular } from '@fluentui/react-icons'
import { useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import type { Attachment, Link } from './engine'
import type { Pick } from './PageView'
import { type AnnotRow, type OutlineNode, PERCENTS, parsePageNo, pctOf, scaleOf, flatten, moveNode, removeNode, renameNode, toggleNode, addNode, makeNode } from './view.ts'

export type SideTab = 'pages' | 'marks' | 'notes' | 'files'
export const SIDE_TABS: SideTab[] = ['pages', 'marks', 'notes', 'files']
export const isSideTab = (s: string | null): s is SideTab => !!s && (SIDE_TABS as string[]).includes(s)

const row = (on: boolean): React.CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 4, padding: '3px 6px', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', fontSize: 13, background: on ? tokens.colorBrandBackground2 : 'transparent', border: 'none', color: 'inherit', font: 'inherit', textAlign: 'left', width: '100%' })

/** Datei zum Speichern anbieten */
function download(a: Attachment) {
  const url = URL.createObjectURL(new Blob([a.content as BlobPart]))
  const el = document.createElement('a')
  el.href = url; el.download = a.name || 'attachment'; el.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

// ---------------------------------------------------------------- Lesezeichen
/** Der Name gilt erst beim Verlassen des Felds, damit Rückgängig ihn als Ganzes zurücknimmt; Esc verwirft ihn */
function MarkName({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [v, setV] = useState(title), done = useRef(false)
  const end = (keep: boolean) => { if (done.current) return; done.current = true; onDone(keep && v !== title ? v : null) }
  return <Input size="small" autoFocus value={v} style={{ flex: 1, minWidth: 0 }} aria-label={t('Umbenennen')} input={{ className: 'pdfMark' }}
    onChange={(_, d) => setV(d.value)} onBlur={() => end(true)} onClick={e => e.stopPropagation()}
    onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(e.key === 'Enter') } }} />
}
function Marks({ nodes, onNodes, write, cur, pageId, pageName, onGo }: {
  nodes: OutlineNode[] | null; onNodes: (n: OutlineNode[], quiet?: boolean) => void; write: boolean; cur: number
  pageId: (i: number) => string | undefined; pageName: (id: string | null) => number
  onGo: (n: OutlineNode) => void
}) {
  const [sel, setSel] = useState<string | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; where: 'before' | 'after' | 'inside' } | null>(null)
  const drag = useRef<string | null>(null)
  if (!nodes) return <div style={{ padding: 12 }}><Spinner size="tiny" /></div>
  const list = flatten(nodes, true)
  const add = () => {
    const id = pageId(cur) ?? null, n = makeNode(t('Seite {n}', { n: cur + 1 }), id)
    onNodes(addNode(nodes, n, sel))
    setSel(n.id); setEdit(n.id)
  }
  const drop = (target: string, where: 'before' | 'after' | 'inside') => { const id = drag.current; drag.current = null; setOver(null); if (id && id !== target) onNodes(moveNode(nodes, id, target, where)) }
  return (
    <>
      {write && <div style={{ display: 'flex', gap: 2 }}>
        <Button appearance="subtle" size="small" icon={<BookmarkAdd24Regular />} onClick={add}>{t('Lesezeichen hinzufügen')}</Button>
        <Button appearance="subtle" size="small" icon={<Edit20Regular />} aria-label={t('Umbenennen')} title={t('Umbenennen')} disabled={!sel} onClick={() => sel && setEdit(sel)} />
        <Button appearance="subtle" size="small" icon={<Delete20Regular />} aria-label={t('Löschen')} title={t('Löschen')} disabled={!sel} onClick={() => { if (sel) { onNodes(removeNode(nodes, sel)); setSel(null) } }} />
      </div>}
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 1 }} role="tree" aria-label={t('Lesezeichen')}>
        {list.map(({ node, depth }) => {
          const o = over?.id === node.id ? over.where : null, kids = node.items.length > 0
          return (
            <div key={node.id} role="treeitem" aria-expanded={kids ? node.open : undefined} aria-selected={sel === node.id} draggable={write && edit !== node.id}
              onDragStart={e => { drag.current = node.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'pdf-bookmark') }}
              onDragEnd={() => { drag.current = null; setOver(null) }}
              onDragOver={e => { if (!drag.current) return; e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(), y = (e.clientY - b.top) / b.height; setOver({ id: node.id, where: y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside' }) }}
              onDrop={e => { e.preventDefault(); if (over) drop(node.id, over.where) }}
              style={{ ...row(sel === node.id), paddingLeft: 6 + depth * 14, borderTop: o === 'before' ? `2px solid ${tokens.colorBrandStroke1}` : '2px solid transparent', borderBottom: o === 'after' ? `2px solid ${tokens.colorBrandStroke1}` : '2px solid transparent', outline: o === 'inside' ? `2px solid ${tokens.colorBrandStroke1}` : 'none' }}
              onClick={() => { setSel(node.id); onGo(node) }} onDoubleClick={() => write && setEdit(node.id)}>
              <span style={{ width: 16, display: 'inline-flex', flexShrink: 0 }} onClick={e => { if (kids) { e.stopPropagation(); onNodes(toggleNode(nodes, node.id), true) } }}>
                {kids && (node.open ? <ChevronDown16Regular /> : <ChevronRight16Regular />)}
              </span>
              {edit === node.id
                ? <MarkName title={node.title} onDone={v => { setEdit(null); if (v !== null) onNodes(renameNode(nodes, node.id, v)) }} />
                : <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={node.title}>{node.title || t('Ohne Titel')}</span>}
              {edit !== node.id && <span style={{ fontSize: 11, color: tokens.colorNeutralForeground3 }}>{node.page ? pageName(node.page) : ''}</span>}
            </div>
          )
        })}
        {!list.length && <Text size={200} style={{ padding: 8 }}>{t('Keine Lesezeichen')}</Text>}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Anmerkungen
function Notes({ rows, picked, onGo }: { rows: AnnotRow[]; picked: Pick | null; onGo: (r: AnnotRow) => void }) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => { const w = q.trim().toLowerCase(); return w ? rows.filter(r => `${t(r.label)} ${r.author} ${r.text}`.toLowerCase().includes(w)) : rows }, [rows, q])
  const isOn = (r: AnnotRow) => !!picked && picked.kind === r.src && picked.id === r.id
  const at = shown.findIndex(isOn)
  const go = (d: number) => { if (shown.length) onGo(shown[at < 0 ? (d > 0 ? 0 : shown.length - 1) : (at + d + shown.length) % shown.length]) }
  return (
    <>
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <Input size="small" value={q} placeholder={t('Suchen')} aria-label={t('Anmerkungen durchsuchen')} style={{ flex: 1, minWidth: 0 }} onChange={(_, d) => setQ(d.value)} />
        <Button appearance="subtle" size="small" icon={<ChevronLeft20Regular />} aria-label={t('Vorherige Anmerkung')} title={t('Vorherige Anmerkung')} disabled={!shown.length} onClick={() => go(-1)} />
        <Button appearance="subtle" size="small" icon={<ChevronRight20Regular />} aria-label={t('Nächste Anmerkung')} title={t('Nächste Anmerkung')} disabled={!shown.length} onClick={() => go(1)} />
      </div>
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }} role="list" aria-label={t('Anmerkungen')}>
        {shown.map(r => (
          <button key={r.key} type="button" role="listitem" style={{ ...row(isOn(r)), flexDirection: 'column', alignItems: 'stretch', gap: 1 }} onClick={() => onGo(r)}>
            <span style={{ display: 'flex', gap: 6 }}><b>{t(r.label)}</b><span style={{ color: tokens.colorNeutralForeground3 }}>{t('Seite {n}', { n: r.pageIdx + 1 })}</span></span>
            {(r.author || r.time) && <span style={{ fontSize: 11, color: tokens.colorNeutralForeground3 }}>{[r.author, r.time ? new Date(r.time).toLocaleString() : ''].filter(Boolean).join(' · ')}</span>}
            {r.text && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' }}>{r.text}</span>}
          </button>
        ))}
        {!shown.length && <Text size={200} style={{ padding: 8 }}>{t('Keine Anmerkungen')}</Text>}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- Anhänge
function Files({ files }: { files: Attachment[] | null }) {
  if (!files) return <div style={{ padding: 12 }}><Spinner size="tiny" /></div>
  return (
    <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }} role="list" aria-label={t('Dateianhänge')}>
      {files.map((f, i) => (
        <div key={i} role="listitem" style={{ ...row(false), cursor: 'default' }}>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>{f.name}</span>
          <span style={{ fontSize: 11, color: tokens.colorNeutralForeground3 }}>{f.content.length < 1024 ? `${f.content.length} B` : f.content.length < 1048576 ? `${Math.round(f.content.length / 1024)} KB` : `${(f.content.length / 1048576).toFixed(1)} MB`}</span>
          <Button appearance="subtle" size="small" icon={<ArrowDownload20Regular />} aria-label={t('Herunterladen')} title={t('Herunterladen')} onClick={() => download(f)} />
        </div>
      ))}
      {!files.length && <Text size={200} style={{ padding: 8 }}>{t('Keine Dateianhänge')}</Text>}
    </div>
  )
}

/** Seitenleiste mit Reitern; „Vorschau“ zeigt die übergebenen Vorschaubilder */
export function SidePanel(p: {
  tab: SideTab; onTab: (t: SideTab) => void; thumbs: React.ReactNode; write: boolean
  nodes: OutlineNode[] | null; onNodes: (n: OutlineNode[], quiet?: boolean) => void; cur: number; pageId: (i: number) => string | undefined; pageName: (id: string | null) => number; onGoMark: (n: OutlineNode) => void
  rows: AnnotRow[]; picked: Pick | null; onGoRow: (r: AnnotRow) => void; files: Attachment[] | null
}) {
  const tabs: [SideTab, string, JSX.Element][] = [
    ['pages', t('Vorschau'), <DocumentMultiple24Regular />], ['marks', t('Lesezeichen'), <BookmarkMultiple24Regular />],
    ['notes', t('Anmerkungen'), <CommentMultiple24Regular />], ['files', t('Dateianhänge'), <Attach24Regular />],
  ]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flexShrink: 0, minHeight: 0, background: tokens.colorNeutralBackground2, borderRight: `1px solid ${tokens.colorNeutralStroke2}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-around', padding: '4px 4px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` }} role="tablist" aria-label={t('Seitenleiste')}>
        {tabs.map(([k, label, icon]) => <Button key={k} role="tab" aria-selected={p.tab === k} appearance="subtle" icon={icon} aria-label={label} title={label} onClick={() => p.onTab(k)}
          style={{ borderBottom: p.tab === k ? `2px solid ${tokens.colorBrandStroke1}` : '2px solid transparent', borderRadius: 0 }} />)}
      </div>
      {p.tab === 'pages' ? p.thumbs : (
        <div style={{ width: 280, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6, padding: 8, overflow: 'hidden' }}>
          {p.tab === 'marks' && <Marks nodes={p.nodes} onNodes={p.onNodes} write={p.write} cur={p.cur} pageId={p.pageId} pageName={p.pageName} onGo={p.onGoMark} />}
          {p.tab === 'notes' && <Notes rows={p.rows} picked={p.picked} onGo={p.onGoRow} />}
          {p.tab === 'files' && <Files files={p.files} />}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Fußleiste: Seite und Zoom
export type ZoomMode = 'fit' | 'page' | number
/** Seite n von m mit Schaltern für erste, vorherige, nächste und letzte Seite, dazu die Auswahl der Zoomstufe */
export function ViewBar({ cur, count, onGo, zoom, scale, onZoom, step }: { cur: number; count: number; onGo: (i: number) => void; zoom: ZoomMode; scale: number; onZoom: (z: ZoomMode) => void; step: number }) {
  const [text, setText] = useState<string | null>(null)
  const commit = () => { const i = parsePageNo(text ?? '', count); setText(null); if (i !== null) onGo(i) }
  const value = zoom === 'fit' ? 'fit' : zoom === 'page' ? 'page' : String(pctOf(zoom))
  const list = PERCENTS.includes(pctOf(scale)) || zoom === 'fit' || zoom === 'page' ? PERCENTS : [...PERCENTS, pctOf(scale)].sort((a, b) => a - b)
  const b = (label: string, icon: JSX.Element, i: number, off: boolean) => <Button appearance="subtle" size="small" icon={icon} aria-label={label} title={label} disabled={off} onClick={() => onGo(i)} />
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '2px 8px', flexShrink: 0, minWidth: 0, whiteSpace: 'nowrap', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, background: tokens.colorNeutralBackground2, fontSize: 13 }}>
      {b(t('Erste Seite'), <Previous20Regular />, 0, cur <= 0)}
      {b(t('Vorherige Seite'), <ChevronUp20Regular />, Math.max(0, cur - step), cur <= 0)}
      <span>{t('Seite')}</span>
      <Input size="small" value={text ?? String(cur + 1)} aria-label={t('Seitennummer')} style={{ width: 56 }} input={{ style: { textAlign: 'center' } }}
        onFocus={e => e.currentTarget.select()} onChange={(_, d) => setText(d.value)} onBlur={() => text !== null && commit()}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') { e.stopPropagation(); setText(null) } }} />
      <span>{t('von {n}', { n: count })}</span>
      {b(t('Nächste Seite'), <ChevronDown20Regular />, Math.min(count - 1, cur + step), cur >= count - 1)}
      {b(t('Letzte Seite'), <Next20Regular />, count - 1, cur >= count - 1)}
      <span style={{ width: 16, flexShrink: 1 }} />
      <select value={value} aria-label={t('Zoom')} onChange={e => onZoom(e.target.value === 'fit' || e.target.value === 'page' ? e.target.value : scaleOf(Number(e.target.value)))}
        style={{ font: 'inherit', background: tokens.colorNeutralBackground1, color: 'inherit', border: `1px solid ${tokens.colorNeutralStroke1}`, borderRadius: 4, padding: '1px 4px', minWidth: 0, flexShrink: 1, textOverflow: 'ellipsis' }}>
        <option value="page">{t('Ganze Seite')}</option>
        <option value="fit">{t('Seitenbreite')}</option>
        {list.map(n => <option key={n} value={n}>{n === 100 ? t('Tatsächliche Größe') + ' (100 %)' : `${n} %`}</option>)}
      </select>
    </div>
  )
}

// ---------------------------------------------------------------- Links
interface Vp { convertToViewportPoint(x: number, y: number): number[] }
const SAFE = /^(https?:|mailto:|tel:)/i
/** Links der Seite: Adressen öffnen in neuem Tab, interne Ziele springen */
export function LinkLayer({ links, vp, onDest }: { links: Link[]; vp: Vp; onDest: (dest: unknown) => void }) {
  return <>{links.map((l, i) => {
    const [x1, y1] = vp.convertToViewportPoint(l.rect[0], l.rect[1]), [x2, y2] = vp.convertToViewportPoint(l.rect[2], l.rect[3])
    const st: React.CSSProperties = { position: 'absolute', left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), zIndex: 6, display: 'block', cursor: 'pointer' }
    if (l.url) return SAFE.test(l.url) ? <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" style={st} title={l.url} aria-label={l.url} />
      : null
    return <button key={i} type="button" style={{ ...st, background: 'transparent', border: 'none', padding: 0 }} aria-label={t('Zum Ziel springen')} title={t('Zum Ziel springen')} onClick={() => onDest(l.dest)} />
  })}</>
}
// [/feature:pdfview]
