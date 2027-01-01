// Anhang-Vorschau (Kennung attpreview): links der Anhang, rechts die Mail mit Antworten und Weiterleiten oder das
// Schreibfeld. Aus PDF und Bild lässt sich in die Antwort übernehmen. Am Handy zwei Reiter: Anhang und Mail.
import { Button, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner, Tab, TabList, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components'
import {
  ArrowDownload20Regular, ArrowForward20Regular, ArrowReply20Regular, ArrowReplyAll20Regular, Dismiss20Regular,
  MoreHorizontal20Regular, Open20Regular, PanelRight20Filled, PanelRight20Regular, Print20Regular, Save20Regular, SaveArrowRight20Regular,
  TextAdd20Regular, WindowNew20Regular, ZoomIn20Regular, ZoomOut20Regular, AutoFitWidth20Regular,
} from '@fluentui/react-icons'
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { api, featureOn, fmtSize, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { viewKind } from '../files/common'
import { Markdown } from '../files/Markdown'
import { OfficeEditor, officeMode, useOffice } from '../files/Office'
import { askConfirm } from '../shell/context'
import { useBackClose, useIsMobile } from '../shell/mobile'
import { copyText } from '../shell/browser'
import { DmsAttachmentMenuItem } from '../dms/MailToDms'
import { HouseholdAttachmentMenuItem } from '../household/ToHousehold' // [feature:household]
import { filesHash } from './AttachSave'
import { AttChips } from './AttChips'
import { Att, attItem, pdfNoticeSeen, shownAtts, useAttActions } from './AttActions'
import { AttPdf } from './AttPdf'
import type { Preview } from './previewHost'

const ZOOMS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300]
/** Text bis zu dieser Größe anzeigen (Rest abgeschnitten). */
const TEXT_LIMIT = 2 * 1024 * 1024

const useStyles = makeStyles({
  root: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1 },
  bar: {
    display: 'flex', alignItems: 'center', gap: '4px', padding: '6px 8px', minHeight: '44px', flexShrink: 0,
    paddingTop: 'calc(6px + env(safe-area-inset-top, 0px))', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  title: { flex: 1, minWidth: 0, paddingLeft: '8px', display: 'flex', flexDirection: 'column' },
  name: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  sub: { fontSize: '12px', color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  sep: { width: '1px', alignSelf: 'stretch', margin: '8px 4px', backgroundColor: tokens.colorNeutralStroke2, flexShrink: 0 },
  // Liegt über dem unteren Rand und verschwindet von selbst: schiebt den Anhang nicht nach unten
  info: { position: 'absolute', left: '12px', bottom: '12px', maxWidth: 'calc(100% - 24px)', boxSizing: 'border-box', zIndex: 4, display: 'flex', alignItems: 'center', gap: '8px', '& .fui-Button': { flexShrink: 0, whiteSpace: 'nowrap', minWidth: 'auto' }, padding: '4px 12px', fontSize: '13px', borderRadius: tokens.borderRadiusMedium, boxShadow: tokens.shadow8, overflowWrap: 'anywhere', backgroundColor: tokens.colorStatusSuccessBackground1, color: tokens.colorStatusSuccessForeground1 },
  body: { flex: 1, minHeight: 0, display: 'flex', position: 'relative' },
  stage: { flex: 1, minWidth: 0, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground3 },
  scroll: { flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' },
  mail: { position: 'relative', flexShrink: 0, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderLeft: `1px solid ${tokens.colorNeutralStroke2}` },
  grip: { position: 'absolute', left: '-4px', top: 0, bottom: 0, width: '8px', cursor: 'col-resize', zIndex: 3, touchAction: 'none', ':hover': { backgroundColor: tokens.colorBrandStroke2 } },
  actions: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', padding: '8px', flexShrink: 0, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, '& .fui-Button': { minWidth: 'auto', paddingLeft: '8px', paddingRight: '8px', whiteSpace: 'nowrap' } },
  foot: { display: 'flex', gap: '6px', padding: '8px 8px calc(8px + env(safe-area-inset-bottom, 0px))', flexShrink: 0, borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  slot: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  mailBody: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  pre: { margin: 0, padding: '16px 24px', fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: '13px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', tabSize: 4 },
})

const readWidth = () => { try { return Number(localStorage.getItem('dm.mail.previewW')) || 460 } catch { return 460 } }
const clampWidth = (w: number) => Math.round(Math.max(320, Math.min(w, window.innerWidth * 0.6)))

export function AttPreview({ preview, onIndex, onClose, mail, composing, slotRef, onReply, onForward, onPopOutMail, onInsertText, onInsertImage, junk, overlay }: {
  preview: Preview; onIndex: (index: number) => void; onClose: () => void
  /** Die Mail als Spalte (ReadingPane) */
  mail: ReactNode
  /** Eine Antwort wird geschrieben: statt der Mail steht rechts das Schreibfeld */
  composing: boolean
  slotRef: (el: HTMLDivElement | null) => void
  onReply: (all: boolean) => void; onForward: () => void
  onPopOutMail?: () => void
  onInsertText: (text: string) => void
  onInsertImage: (name: string, url: string) => void
  junk?: boolean
  overlay?: ReactNode
}) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const mobile = useIsMobile()
  const { item, message } = preview
  const attachments = shownAtts(message)
  const att = attachments.find(a => a.index === preview.index) ?? attachments[0]
  const { attCfg, attUrl, download, canSaveAs, saveAs, saveAtt, picker, attInfo, setAttInfo } = useAttActions(item, attachments)
  useEffect(() => { if (!attInfo) return; const id = setTimeout(() => setAttInfo(null), 12000); return () => clearTimeout(id) }, [attInfo, setAttInfo])
  const kind = att ? viewKind(attItem(att)) : null
  const url = att ? attUrl(att.index, false) : ''
  const intern = featureOn('attsave') && featureOn('filearea') ? attCfg.attachSaveTarget === 'ablage' : false
  const inTab = !!att && ['image', 'pdf', 'audio', 'video'].includes(kind ?? '') && !att.name.toLowerCase().endsWith('.svg')
  const printable = kind === 'pdf' || kind === 'image' || kind === 'text' || kind === 'markdown'
  const zoomable = kind === 'pdf' || kind === 'image'

  const [tab, setTab] = useState<'att' | 'mail'>('att')
  const [showMail, setShowMail] = useState(true)
  const [width, setWidth] = useState(() => clampWidth(readWidth()))
  const [zoom, setZoom] = useState<number | 'auto' | 'fit'>('auto')
  const [shownZoom, setShownZoom] = useState(100)
  const [pages, setPages] = useState({ page: 1, count: 0 })
  const [text, setText] = useState<{ body: string; cut: boolean } | null>(null)

  useEffect(() => { setZoom('auto'); setPages({ page: 1, count: 0 }); setText(null) }, [att?.index])
  // Antworten begonnen: am Handy zum Reiter „Mail“, sonst die Spalte zeigen
  useEffect(() => { if (composing) { setTab('mail'); setShowMail(true) } }, [composing])
  useBackClose(true, onClose)
  /** Office-Dokumente öffnen im Office-Editor, über der Vorschau */
  const office = useOffice()
  const [officeAtt, setOfficeAtt] = useState<Att | null>(null)
  /** PDFs, die in dieser Vorschau schon bestätigt sind: beim Zurückwechseln nicht noch einmal fragen. */
  const confirmed = useRef(new Set([preview.index]))

  useEffect(() => {
    if (!att || (kind !== 'text' && kind !== 'markdown')) return
    let alive = true
    fetch(url, { credentials: 'same-origin' }).then(async r => {
      if (!r.ok) throw new Error(t('Der Anhang ließ sich nicht laden.'))
      const blob = await r.blob()
      const body = await blob.slice(0, TEXT_LIMIT).text()
      if (alive) setText({ body, cut: blob.size > TEXT_LIMIT })
    }).catch(e => alive && fail(e))
    return () => { alive = false }
  }, [url, kind]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Zu einem anderen Anhang: ansehbare hier, PDFs erst nach dem Hinweis. */
  const pick = async (a: Att) => {
    const k = viewKind(attItem(a))
    // Nicht ansehbar: wie in der Mail im Office-Editor öffnen, sonst herunterladen
    if (!k) { if (officeMode(attItem(a), office)) setOfficeAtt(a); else download(a); return }
    if (k === 'pdf' && !pdfNoticeSeen() && !confirmed.current.has(a.index) && !await askConfirm(t('PDF aus einer Mail öffnen?'),
      t('PDFs können Schadcode enthalten. Öffne „{name}“ nur, wenn du den Absender kennst und den Anhang erwartet hast.', { name: a.name }))) return
    confirmed.current.add(a.index)
    onIndex(a.index); setTab('att')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return
      if (el.closest?.('[role=menu],[role=listbox],[role=alertdialog]') || el.closest?.('.fui-DialogSurface')) return
      if (officeAtt || document.querySelector('.fui-DialogSurface')) return
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      // Blättern zwischen Anhängen ohne PDFs (die öffnen sich nur auf Klick)
      const list = attachments.filter(a => { const k = viewKind(attItem(a)); return k != null && k !== 'pdf' })
      const i = list.findIndex(a => a.index === att?.index)
      const next = i >= 0 ? list[i + (e.key === 'ArrowRight' ? 1 : -1)] : undefined
      if (next) { e.preventDefault(); onIndex(next.index) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const step = (d: 1 | -1) => {
    const next = d > 0 ? ZOOMS.find(z => z > shownZoom + 0.5) : [...ZOOMS].reverse().find(z => z < shownZoom - 0.5)
    if (next) setZoom(next)
  }

  const print = () => {
    if (!att) return
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
    const escape = (v: string) => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
    const images = kind === 'pdf' ? Array.from({ length: Math.min(pages.count, 100) }, (_, i) => `${url}&pdfpage=${i}&width=2000`) : kind === 'image' ? [url] : []
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${escape(att.name)}</title><style>@page{margin:8mm}body{margin:0}`
      + 'img{display:block;max-width:100%;max-height:277mm;margin:0 auto;break-after:page}img:last-child{break-after:auto}pre{white-space:pre-wrap;word-break:break-word;font:11px Consolas,monospace}</style></head><body>'
      + images.map(src => `<img src="${escape(src)}">`).join('') + (images.length ? '' : `<pre>${escape(text?.body ?? '')}</pre>`) + '</body></html>'
    frame.onload = async () => {
      const doc = frame.contentDocument, win = frame.contentWindow
      if (!doc || !win) return
      await Promise.all(Array.from(doc.images).map(i => i.decode().catch(() => {})))
      win.addEventListener('afterprint', () => frame.remove())
      win.focus(); win.print()
      setTimeout(() => frame.remove(), 300000)
    }
    document.body.appendChild(frame)
    if (kind === 'pdf' && pages.count > 3) notify(t('Der Ausdruck wird vorbereitet.'))
  }

  const copy = async (value: string) => { if (await copyText(value)) notify(t('Kopiert')) }
  const insert = (value: string) => { setShowMail(true); setTab('mail'); onInsertText(value) }
  const insertImage = () => { if (att) { setShowMail(true); setTab('mail'); onInsertImage(att.name, url) } }

  const saveLabel = intern ? t('In Ablage') : t('Herunterladen')
  const save = () => { if (att) { if (featureOn('attsave')) saveAtt([att.index]); else download(att) } }
  const sizeText = att ? fmtSize(att.size) : ''
  const pageText = kind === 'pdf' && pages.count > 0 ? t('Seite {n} von {count}', { n: pages.page, count: pages.count }) : ''

  const more = att && (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement><Button appearance="subtle" icon={<MoreHorizontal20Regular />} aria-label={t('Mehr')} title={t('Mehr')} /></MenuTrigger>
      <MenuPopover><MenuList>
        {featureOn('attsave') && (intern || featureOn('filearea')) && <MenuItem icon={intern ? <ArrowDownload20Regular /> : <Save20Regular />} onClick={() => saveAtt([att.index], intern ? 'browser' : 'ablage')}>
          {intern ? t('Herunterladen (Browser)') : t('In Ablage speichern')}</MenuItem>}
        {canSaveAs && <MenuItem icon={<SaveArrowRight20Regular />} onClick={() => saveAs(att)}>{t('Speichern unter …')}</MenuItem>}
        {mobile && kind === 'image' && <MenuItem icon={<TextAdd20Regular />} onClick={insertImage}>{t('In die Antwort einfügen')}</MenuItem>}
        {mobile && printable && <MenuItem icon={<Print20Regular />} onClick={print}>{t('Drucken')}</MenuItem>}
        {mobile && inTab && <MenuItem icon={<Open20Regular />} onClick={() => window.open(url, '_blank', 'noopener')}>{t('In neuem Tab öffnen')}</MenuItem>}
        <MenuDivider />
        <DmsAttachmentMenuItem mail={item} index={att.index} name={att.name} onDone={() => {}} />
        {/* [feature:household] */}
        <HouseholdAttachmentMenuItem mail={item} index={att.index} />
        {/* [/feature:household] */}
      </MenuList></MenuPopover>
    </Menu>
  )

  const content = !att ? null
    : kind === 'pdf' ? <AttPdf key={att.index} url={url} title={att.name} zoom={zoom} touch={mobile}
      textUrl={`/api/mail/${item.account}/part/text?` + q({ folder: item.folder, uid: item.uid, index: att.index })}
      region={(page, x0, y0, x1, y1) => api.post<{ text: string; ocr: boolean }>(`/api/mail/${item.account}/part/region`, { folder: item.folder, uid: item.uid, index: att.index, page, x0, y0, x1, y1 })}
      onZoom={setShownZoom} onPage={(page, count) => setPages({ page, count })} onStep={step}
      onCopy={copy} onInsert={junk ? undefined : insert} />
    : kind === 'image' ? <ImageStage key={att.index} url={url} name={att.name} zoom={zoom} onZoom={setShownZoom} onStep={step} onInsert={junk || mobile ? undefined : insertImage} />
    : kind === 'text' || kind === 'markdown' ? <div className={s.scroll} style={{ backgroundColor: tokens.colorNeutralBackground1 }}>
      {!text ? <Spinner style={{ margin: 'auto' }} /> : kind === 'markdown' ? <div style={{ padding: '16px 24px' }}><Markdown text={text.body} /></div> : <pre className={s.pre}>{text.body}</pre>}
      {text?.cut && <Text size={200} style={{ padding: '0 24px 16px' }}>{t('Die Datei ist größer; angezeigt wird der Anfang.')}</Text>}
    </div>
    : kind === 'audio' ? <div className={s.scroll} style={{ alignItems: 'center', justifyContent: 'center' }}><audio src={url} controls style={{ width: 'min(90%, 480px)' }} /></div>
    : kind === 'video' ? <div className={s.scroll} style={{ alignItems: 'center', justifyContent: 'center' }}><video src={url} controls style={{ maxWidth: '100%', maxHeight: '100%' }} /></div>
    : <div className={s.scroll} style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}><Text>{t('Für diese Datei gibt es keine Vorschau.')}</Text></div>

  const replyButtons = !junk && <>
    <Button appearance="primary" icon={<ArrowReply20Regular />} onClick={() => onReply(false)}>{t('Antworten')}</Button>
    <Button icon={<ArrowReplyAll20Regular />} onClick={() => onReply(true)}>{mobile ? t('Allen') : t('Allen antworten')}</Button>
    <Button icon={<ArrowForward20Regular />} onClick={onForward}>{t('Weiterleiten')}</Button>
  </>

  // Beim Schreiben fehlt die Mail mit ihren Anhängen: die Marken zum Wechseln stehen dann über dem Schreibfeld
  const rightSide = <>
    {composing && !mobile && attachments.length > 1 && <div style={{ paddingTop: 8 }}><AttChips attachments={attachments} current={att?.index ?? -1} onPick={pick} /></div>}
    <div ref={slotRef} className={s.slot} style={composing ? undefined : { display: 'none' }} />
    {!composing && <div className={s.mailBody}>{mail}</div>}
  </>

  const close = <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={onClose} aria-label={t('Schließen')} title={t('Schließen')} />

  return (
    <div className={s.root} role="dialog" aria-label={t('Vorschau')}>
      <div className={s.bar}>
        {mobile && close}
        <div className={s.title}>
          <span className={s.name} title={att?.name}>{att?.name}</span>
          <span className={s.sub}>{[sizeText, mobile ? pageText : ''].filter(Boolean).join(' · ')}</span>
        </div>
        {!mobile && <>
          {pageText && <span className={s.sub} style={{ flexShrink: 0, padding: '0 4px' }}>{t('Seite {n} / {count}', { n: pages.page, count: pages.count })}</span>}
          {zoomable && <>
            <div className={s.sep} />
            <Button appearance="subtle" icon={<ZoomOut20Regular />} aria-label={t('Verkleinern')} title={t('Verkleinern')} disabled={shownZoom <= ZOOMS[0]} onClick={() => step(-1)} />
            <Button appearance="subtle" style={{ minWidth: 64 }} title={t('Auf 100 % zurücksetzen')} onClick={() => setZoom(100)}>{shownZoom} %</Button>
            <Button appearance="subtle" icon={<ZoomIn20Regular />} aria-label={t('Vergrößern')} title={t('Vergrößern')} disabled={shownZoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => step(1)} />
            <Tooltip content={t('Seitenbreite')} relationship="label"><Button appearance={zoom === 'fit' ? 'secondary' : 'subtle'} icon={<AutoFitWidth20Regular />} onClick={() => setZoom('fit')} /></Tooltip>
          </>}
          <div className={s.sep} />
        </>}
        {mobile
          ? <Button appearance="primary" icon={intern ? <Save20Regular /> : <ArrowDownload20Regular />} onClick={save} aria-label={saveLabel} title={saveLabel} />
          : <Button appearance="primary" icon={intern ? <Save20Regular /> : <ArrowDownload20Regular />} onClick={save}>{saveLabel}</Button>}
        {!mobile && printable && <Tooltip content={t('Drucken')} relationship="label"><Button appearance="subtle" icon={<Print20Regular />} disabled={kind === 'pdf' && !pages.count} onClick={print} /></Tooltip>}
        {!mobile && inTab && <Tooltip content={t('In neuem Tab öffnen')} relationship="label"><Button appearance="subtle" icon={<Open20Regular />} onClick={() => window.open(url, '_blank', 'noopener')} /></Tooltip>}
        {more}
        {!mobile && <>
          <div className={s.sep} />
          <Tooltip content={t('Mail ein- und ausblenden')} relationship="label">
            <Button appearance="subtle" aria-pressed={showMail} icon={showMail ? <PanelRight20Filled /> : <PanelRight20Regular />} onClick={() => setShowMail(v => !v)} />
          </Tooltip>
          {close}
        </>}
      </div>
      {mobile && <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as 'att' | 'mail')} style={{ flexShrink: 0, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` }}>
        <Tab value="att" style={{ flex: 1, justifyContent: 'center' }}>{t('Anhang')}</Tab>
        <Tab value="mail" style={{ flex: 1, justifyContent: 'center' }}>{t('Mail')}</Tab>
      </TabList>}
      {mobile && attachments.length > 1 && tab === 'att' && <div style={{ padding: '6px 0 2px', flexShrink: 0 }}><AttChips attachments={attachments} current={att?.index ?? -1} onPick={pick} /></div>}
      <div className={s.body}>
        <div className={s.stage} style={mobile && tab !== 'att' ? { display: 'none' } : undefined}>{content}</div>
        <div className={s.mail} style={mobile ? (tab === 'mail' ? { flex: 1, borderLeft: 'none' } : { display: 'none' }) : showMail ? { width } : { display: 'none' }}>
          {!mobile && <div className={s.grip} role="separator" aria-orientation="vertical" aria-label={t('Breite der Mailspalte')}
            onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) }}
            onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clampWidth(window.innerWidth - e.clientX)) }}
            onPointerUp={e => { e.currentTarget.releasePointerCapture(e.pointerId); try { localStorage.setItem('dm.mail.previewW', String(width)) } catch { /* nur Komfort */ } }} />}
          {!mobile && !composing && (replyButtons || onPopOutMail) && <div className={s.actions}>
            {replyButtons}
            {onPopOutMail && <Tooltip content={t('Mail in eigenem Fenster')} relationship="label">
              <Button appearance="subtle" icon={<WindowNew20Regular />} onClick={onPopOutMail} style={{ marginLeft: 'auto' }} />
            </Tooltip>}
          </div>}
          {rightSide}
          {mobile && !composing && replyButtons && <div className={s.foot}>{replyButtons}</div>}
        </div>
        {attInfo && <div className={s.info} style={mobile ? { bottom: 64 } : undefined} role="status">
          <span>{attInfo.text}</span>
          {attInfo.dir != null && <Button appearance="transparent" size="small" onClick={() => { location.hash = filesHash(attInfo.dir!) }}>{t('In Ablage anzeigen')}</Button>}
          <Button appearance="transparent" size="small" icon={<Dismiss20Regular />} aria-label={t('Schließen')} onClick={() => setAttInfo(null)} style={{ marginLeft: 'auto' }} />
        </div>}
      </div>
      {picker}
      {overlay}
      {officeAtt && <OfficeEditor name={officeAtt.name} onClose={() => setOfficeAtt(null)}
        open={() => api.post<{ path: string }>(`/api/mail/${item.account}/part/office`, { folder: item.folder, uid: item.uid, index: officeAtt.index })
          .then(r => api.post('/api/office/open', { path: r.path, view: true }))} />}
    </div>
  )
}

/** Bild in der Vorschau: 100 % sind seine eigenen Bildpunkte. */
function ImageStage({ url, name, zoom, onZoom, onStep, onInsert }: {
  url: string; name: string; zoom: number | 'auto' | 'fit'; onZoom: (z: number) => void; onStep: (d: 1 | -1) => void; onInsert?: () => void
}) {
  const s = useStyles()
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const ref = useRef<HTMLDivElement | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const attach = useCallback((el: HTMLDivElement | null) => {
    ref.current = el
    observer.current?.disconnect()
    if (!el) return
    observer.current = new ResizeObserver(() => { if (el.clientWidth) setBox({ w: el.clientWidth, h: el.clientHeight }) })
    observer.current.observe(el)
  }, [])
  // Strg+Rad vergrößert den Anhang, nicht die ganze Seite
  const stepRef = useRef(onStep); stepRef.current = onStep
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); stepRef.current(e.deltaY < 0 ? 1 : -1) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  const fit = size && box.w ? Math.max(0.01, (box.w - 32) / size.w) : 1
  // Anfangs ganz zu sehen, aber nicht über die eigene Größe hinaus
  const scale = zoom === 'fit' ? fit : zoom === 'auto' ? (size && box.h ? Math.min(1, fit, Math.max(0.01, (box.h - 32) / size.h)) : 1) : zoom / 100
  const percent = Math.round(scale * 100)
  const report = useRef(onZoom); report.current = onZoom
  useEffect(() => report.current(percent), [percent])
  return <>
    <div className={s.scroll} ref={attach}>
      <img src={url} alt={name} onLoad={e => setSize({ w: e.currentTarget.naturalWidth || 800, h: e.currentTarget.naturalHeight || 600 })}
        style={size ? { width: size.w * scale, height: size.h * scale, maxWidth: 'none', flexShrink: 0, margin: 'auto', padding: 16 , boxSizing: 'content-box' } : { maxWidth: '100%', margin: 'auto' }} />
    </div>
    {onInsert && <Button icon={<TextAdd20Regular />} onClick={onInsert} style={{ position: 'absolute', left: '50%', bottom: 12, transform: 'translateX(-50%)', boxShadow: tokens.shadow8, whiteSpace: 'nowrap' }}>
      {t('In die Antwort einfügen')}</Button>}
  </>
}
