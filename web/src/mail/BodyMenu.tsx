// Rechtsklick im Mailtext (Kennung pimmenus): der Inhalt liegt in einem eigenen Rahmen ohne Skripte, das Menü gehört der Seite darum herum
import { MenuDivider, MenuItem } from '@fluentui/react-components'
import {
  ArrowDownload20Regular, ArrowReply20Regular, ArrowReplyAll20Regular, Copy20Regular, Delete20Regular, Image20Regular, Link20Regular, Note20Regular, Open20Regular, Print20Regular,
  SelectAllOn20Regular, TaskListAdd20Regular,
  Attach20Regular, // [feature:mailreplyatt]
} from '@fluentui/react-icons'
import { RefObject, useRef, useState } from 'react'
import { featureOn } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { At, ContextMenu } from '../shell/context'
import { goPim, textToHtml } from '../shell/pimLinks'
import { SenderTarget, useCopy } from './SenderMenu'

interface Options {
  frame: RefObject<HTMLIFrameElement | null>
  subject: string
  /** Junk: nur kopieren, nichts in andere Bereiche übernehmen */
  junk: boolean
  /** In andere Bereiche wechseln möglich (nicht im eigenen Fenster) */
  canPlan: boolean
  onAddress: (at: At, who: SenderTarget) => void
  /** Alle Aktionen zur Mail wie in der Liste; ohne: die kurze Auswahl hier */
  onMailMenu?: (at: At) => void
  onReply: (all: boolean) => void
  /** „Mit Anhängen antworten“; ohne (keine Anhänge, Junk) fehlt der Eintrag */
  onReplyAttachments?: () => void // [feature:mailreplyatt]
  /** Klick in den Mailtext: die Seite um den Rahmen bemerkt ihn nicht */
  onTouch?: () => void // [feature:mailconvactions]
  onPrint: () => void
  onDelete: () => void
}
interface Hit {
  at: At; text: string; link?: string; image?: HTMLImageElement
  html?: string
}

/** mailto-Adresse ohne Betreff und weitere Angaben; null, wenn keine darin steht */
export const mailtoAddress = (href: string): string | null => {
  if (!/^mailto:/i.test(href)) return null
  const raw = href.slice(7).split('?')[0].split(',')[0]
  let a = raw
  try { a = decodeURIComponent(raw) } catch { /* ungültig kodiert: wie geschrieben */ }
  const m = a.match(/<([^>]+)>/)
  a = (m ? m[1] : a).trim()
  return a.includes('@') ? a : null
}

/** Erste Zeile als Titel, gekürzt */
export const titleOf = (text: string, fallback: string) => {
  const first = text.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? ''
  return (first.length > 120 ? first.slice(0, 119).trimEnd() + '…' : first) || fallback
}


const toPng = (img: HTMLImageElement) => new Promise<Blob>((ok, no) => {
  const c = document.createElement('canvas')
  c.width = img.naturalWidth; c.height = img.naturalHeight
  c.getContext('2d')?.drawImage(img, 0, 0)
  c.toBlob(b => b ? ok(b) : no(new Error('toBlob')), 'image/png')
})
// Nur Bilder aus der Mail selbst: Bilder aus dem Internet gibt der Browser der Seite nicht heraus
const ownImage = (img: HTMLImageElement) => {
  if (!img.naturalWidth) return false
  const src = img.currentSrc || img.src
  return /^(data|blob):/i.test(src) || src.startsWith(location.origin + '/')
}
const canCopyImage = () => window.isSecureContext && typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write

export function useBodyMenu(o: Options) {
  const { notify, fail } = useApp()
  const copy = useCopy()
  const [hit, setHit] = useState<Hit | null>(null)
  const opts = useRef(o); opts.current = o
  const close = () => setHit(null)

  const onContext = (e: MouseEvent) => {
    const { frame, onAddress, onMailMenu, junk } = opts.current
    const el = frame.current, win = el?.contentWindow
    if (!el || !win || e.defaultPrevented) return
    e.preventDefault()
    // Ereignisse im Rahmen zählen ab dessen Ecke, in Bildpunkten der Seite: der Zoom des Mailtexts steckt schon darin
    const r = el.getBoundingClientRect()
    const at = { x: r.left + el.clientLeft + e.clientX, y: r.top + el.clientTop + e.clientY }
    // Elemente gehören zum Rahmen: instanceof dieser Seite trifft nicht zu
    const target = (e.target as Node | null)?.nodeType === 1 ? e.target as Element : (e.target as Node | null)?.parentElement ?? null
    const href = target?.closest<HTMLAnchorElement>('a[href]')?.href ?? ''
    const text = win.getSelection()?.toString().trim() ?? ''
    const address = mailtoAddress(href)
    if (address && !text) { onAddress(at, { address, recipient: true, junk }); return }
    const link = /^https?:/i.test(href) ? href : undefined
    const image = target?.tagName === 'IMG' && ownImage(target as HTMLImageElement) ? target as HTMLImageElement : undefined
    if (!text && !link && !image && onMailMenu) { onMailMenu(at); return }
    setHit({
      at, text, link, image,
    })
  }
  const ref = useRef(onContext); ref.current = onContext
  const touch = useRef(o.onTouch); touch.current = o.onTouch // [feature:mailconvactions]
  const known = useRef(new WeakSet<Document>())
  /** Nach jedem Laden des Rahmens (neues Dokument) und schon davor, solange seine Bilder noch laden */
  const attach = () => {
    const d = o.frame.current?.contentDocument
    if (!featureOn('pimmenus') || !d || known.current.has(d)) return
    known.current.add(d)
    d.addEventListener('contextmenu', e => ref.current(e))
    d.addEventListener('pointerdown', () => touch.current?.()) // [feature:mailconvactions]
  }

  const copySelection = async () => {
    // Im Rahmen selbst kopieren erhält Formatierung und Tabellen; sonst der reine Text
    const d = o.frame.current?.contentDocument, text = hit!.text
    let ok = false
    try { ok = !!d?.execCommand('copy') } catch { /* dann als Text */ }
    if (ok) notify(t('Kopiert')); else await copy(text)
  }
  const copyImage = async (img: HTMLImageElement) => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(img) })]); notify(t('Bild kopiert')) } catch (e) { fail(e) }
  }
  const saveImage = (img: HTMLImageElement) => {
    const a = document.createElement('a')
    a.href = img.currentSrc || img.src
    a.download = img.alt && /\.\w{3,4}$/.test(img.alt) ? img.alt : t('Bild')
    document.body.appendChild(a); a.click(); a.remove()
  }
  const selectAll = () => {
    const win = o.frame.current?.contentWindow, body = o.frame.current?.contentDocument?.body
    if (win && body) { win.focus(); win.getSelection()?.selectAllChildren(body) }
  }
  const run = (f: () => void) => () => { close(); f() }
  const plan = o.canPlan && !o.junk
  const plain = !!hit && !hit.text && !hit.link && !hit.image

  const node = hit && (
    <ContextMenu at={hit.at} onClose={close}>
      {hit.text && <MenuItem icon={<Copy20Regular />} onClick={run(copySelection)}>{t('Kopieren')}</MenuItem>}
      {hit.text && plan && <>
        <MenuItem icon={<TaskListAdd20Regular />} onClick={run(() => goPim('task', { title: titleOf(hit.text, o.subject), description: hit.text }))}>{t('Aufgabe aus Markierung')}</MenuItem>
        <MenuItem icon={<Note20Regular />} onClick={run(() => goPim('note', { title: o.subject || titleOf(hit.text, ''), html: textToHtml(hit.text) }))}>{t('Notiz aus Markierung')}</MenuItem>
      </>}
      {hit.link && <>
        {(hit.text || hit.html) && <MenuDivider />}
        <MenuItem icon={<Open20Regular />} onClick={run(() => window.open(hit.link, '_blank', 'noopener,noreferrer'))}>{t('Link öffnen')}</MenuItem>
        <MenuItem icon={<Link20Regular />} onClick={run(() => copy(hit.link!, t('Link kopiert')))}>{t('Link kopieren')}</MenuItem>
      </>}
      {hit.image && <>
        {(hit.text || hit.link || hit.html) && <MenuDivider />}
        {canCopyImage() && <MenuItem icon={<Image20Regular />} onClick={run(() => copyImage(hit.image!))}>{t('Bild kopieren')}</MenuItem>}
        <MenuItem icon={<ArrowDownload20Regular />} onClick={run(() => saveImage(hit.image!))}>{t('Bild speichern')}</MenuItem>
      </>}
      {plain && <>
        {!o.junk && <MenuItem icon={<ArrowReply20Regular />} onClick={run(() => o.onReply(false))}>{t('Antworten')}</MenuItem>}
        {!o.junk && <MenuItem icon={<ArrowReplyAll20Regular />} onClick={run(() => o.onReply(true))}>{t('Allen antworten')}</MenuItem>}
        {!o.junk && o.onReplyAttachments && <MenuItem icon={<Attach20Regular />} onClick={run(o.onReplyAttachments)}>{t('Mit Anhängen antworten')}</MenuItem>} {/* [feature:mailreplyatt] */}
        <MenuItem icon={<Print20Regular />} onClick={run(o.onPrint)}>{t('Drucken')}</MenuItem>
      </>}
      {!plain && <MenuDivider />}
      <MenuItem icon={<SelectAllOn20Regular />} onClick={run(selectAll)}>{t('Alles markieren')}</MenuItem>
      {plain && <><MenuDivider /><MenuItem icon={<Delete20Regular />} onClick={run(o.onDelete)}>{t('Löschen')}</MenuItem></>}
    </ContextMenu>
  )
  return { attach, node }
}
