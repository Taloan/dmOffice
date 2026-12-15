import { MenuDivider, MenuItem } from '@fluentui/react-components'
import { ArrowDownload20Regular, Copy20Regular, Link20Regular, Mail20Regular, Open20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { featureOn } from '../api'
import { t } from '../i18n'
import { At, ContextMenu } from './context'
import { copyText } from './browser'
import { writeMail } from './pimLinks'

/**
 * Rechtsklick in der ganzen Oberfläche (Kennung pimmenus): Wo ein Bereich kein eigenes Menü öffnet, erscheint nie das Menü des
 * Browsers. Markierter Text lässt sich kopieren, Links öffnen und kopieren. In Textfeldern bleibt das Menü des Browsers
 * (Einfügen, Rechtschreibung, Passwörter).
 */
interface Hit { at: At; text: string; link: HTMLAnchorElement | null }

const NO_TEXT = ['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'submit', 'reset']
const inField = (el: Element | null) => {
  const f = el?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')
  return !!f && !(f instanceof HTMLInputElement && NO_TEXT.includes(f.type))
}

/** Markierter Text, sofern der Klick in der Markierung liegt */
function selectedAt(x: number, y: number): string {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return ''
  const hit = Array.from(sel.getRangeAt(0).getClientRects()).some(r => x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2)
  return hit ? sel.toString() : ''
}

const isDownload = (a: HTMLAnchorElement) => a.hasAttribute('download') || new URL(a.href).searchParams.get('download') === 'true'

export function PageMenu({ notify }: { notify: (title: string, body?: string, intent?: 'success' | 'error' | 'info' | 'warning') => void }) {
  const [hit, setHit] = useState<Hit | null>(null)
  useEffect(() => {
    const on = (e: MouseEvent) => {
      if (e.defaultPrevented || !featureOn('pimmenus')) return
      // Langes Drücken auf dem Handy markiert Text - das übernimmt weiter der Browser
      if ((e as PointerEvent).pointerType === 'touch') return
      const el = e.target instanceof Element ? e.target : null
      if (inField(el)) return
      e.preventDefault()
      const text = selectedAt(e.clientX, e.clientY)
      const a = el?.closest('a[href]')
      // „#“ allein ist ein Knopf in Gestalt eines Links
      const link = a instanceof HTMLAnchorElement && !['', '#'].includes(a.getAttribute('href') ?? '') && /^(https?|mailto|tel):$/.test(a.protocol) ? a : null
      setHit(text.trim() || link ? { at: { x: e.clientX, y: e.clientY }, text, link } : null)
    }
    document.addEventListener('contextmenu', on)
    return () => {
      document.removeEventListener('contextmenu', on)
    }
  }, [])
  if (!hit) return null
  const { link, text } = hit
  const copy = async (value: string, done: string) => {
    if (await copyText(value)) notify(done)
    else notify(t('Kopieren nicht möglich - der Browser lässt es nicht zu.'), undefined, 'error')
  }
  const address = link && /^(mailto|tel):$/.test(link.protocol) ? decodeURIComponent(link.href.slice(link.protocol.length).split('?')[0]) : null
  return (
    <ContextMenu at={hit.at} onClose={() => setHit(null)}>
      {text.trim() && <MenuItem icon={<Copy20Regular />} onClick={() => copy(text, t('Kopiert'))}>{t('Kopieren')}</MenuItem>}
      {text.trim() && link && <MenuDivider />}
      {link && address != null && <>
        {link.protocol === 'mailto:' && <MenuItem icon={<Mail20Regular />} onClick={() => writeMail(address)}>{t('Neue E-Mail')}</MenuItem>}
        <MenuItem icon={<Copy20Regular />} onClick={() => copy(address, t('Kopiert'))}>{link.protocol === 'mailto:' ? t('Adresse kopieren') : t('Nummer kopieren')}</MenuItem>
      </>}
      {link && address == null && (isDownload(link)
        ? <MenuItem icon={<ArrowDownload20Regular />} onClick={() => link.click()}>{t('Herunterladen')}</MenuItem>
        : <>
          <MenuItem icon={<Open20Regular />} onClick={() => window.open(link.href, '_blank', 'noopener,noreferrer')}>{t('In neuem Tab öffnen')}</MenuItem>
          <MenuItem icon={<Link20Regular />} onClick={() => copy(link.href, t('Link kopiert'))}>{t('Link kopieren')}</MenuItem>
        </>)}
    </ContextMenu>
  )
}
