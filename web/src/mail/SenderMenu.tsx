// Menü auf Absendern und Empfängern (Kennung pimmenus): schreiben, deren Mails zeigen, Termin, Adresse kopieren, Kontakt, Schlüssel
import { Avatar, MenuDivider, MenuItem, Text, makeStyles, tokens } from '@fluentui/react-components'
import { CalendarAdd20Regular, Copy20Regular, Key20Regular, MailAdd20Regular, MailInboxAll20Regular, PersonAdd20Regular, PersonEdit20Regular } from '@fluentui/react-icons'
import { lazy, ReactNode, Suspense, useEffect, useState } from 'react'
import { Addr, api, Contact, featureOn, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { copyText } from '../shell/browser'
import { At, ContextMenu } from '../shell/context'
import { goPim } from '../shell/pimLinks'
import { KnownKey, PgpKeyDialog } from './PgpKeys'

const ContactEditor = lazy(() => import('../contacts/ContactEditor'))

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 8px 4px', maxWidth: '340px' },
  who: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  sub: { color: tokens.colorNeutralForeground3, fontSize: '12px' },
})

export interface SenderTarget {
  address: string
  name?: string | null
  /** Empfänger statt Absender: „E-Mails von dieser Adresse“ */
  recipient?: boolean
  /** Mail im Junk-Ordner: Schreiben, Termin und Kontakt entfallen */
  junk?: boolean
  /** Weitere Einträge am Ende */
  extra?: (close: () => void) => ReactNode
}

interface Options {
  onWriteTo?: (address: string, name?: string | null) => void
  onSenderMails?: (address: string) => void
  /** Bereich lässt sich von hier wechseln (nicht im eigenen Mailfenster und nicht beim Verfassen) */
  canPlan?: boolean
}

export const pimMenus = () => featureOn('pimmenus')
/** In einem eigenen Fenster (Mail, Verfassen): kein Wechsel in andere Bereiche */
export const inPopup = () => location.hash.startsWith('#/popup/')
/** Empfänger als Eintrag für das Verfassen */
export const addressEntry = (address: string, name?: string | null) => name && name !== address ? `"${name.replace(/"/g, '')}" <${address}>` : address
/** "Name" <adresse> aus einem Empfängerkärtchen zerlegen */
export const parseEntry = (v: string): Addr => {
  const m = v.match(/^"?([^"<]*)"?\s*<(.+)>$/)
  return m ? { name: m[1].trim(), address: m[2].trim() } as Addr : { name: '', address: v.trim() } as Addr
}

export function useCopy() {
  const { notify } = useApp()
  return async (text: string, done = t('Kopiert')) => {
    if (await copyText(text)) notify(done)
    else notify(t('Kopieren nicht möglich - der Browser lässt es nicht zu.'), undefined, 'error')
  }
}

type Edit = { contact?: Contact; address: string; name?: string }

/** Einträge zu einer Adresse; der Kontakt-Eintrag bleibt gesperrt, bis die Antwort des Servers da ist. */
function SenderItems({ who, onWriteTo, onSenderMails, canPlan, close, onEdit, onKey }: Options & {
  who: SenderTarget; close: () => void; onEdit: (e: Edit) => void; onKey: (k: KnownKey) => void
}) {
  const s = useStyles()
  const copy = useCopy()
  const [contact, setContact] = useState<Contact | null | 'loading' | 'error'>('loading')
  const [keys, setKeys] = useState<KnownKey[]>([])
  useEffect(() => {
    let alive = true
    if (!who.junk) api.get<{ contact: Contact | null }>('/api/pim/contacts/by-address?' + q({ address: who.address }))
      .then(x => { if (alive) setContact(x.contact) }).catch(() => { if (alive) setContact('error') })
    if (featureOn('pgp') && featureOn('contactkeys')) api.get<KnownKey[]>('/api/mail/pgp/keys')
      .then(list => { if (alive) setKeys(list.filter(k => k.emails.some(e => e.toLowerCase() === who.address.toLowerCase()))) }).catch(() => {})
    return () => { alive = false }
  }, [who.address, who.junk])
  return <>
    <div className={s.head}>
      <Avatar name={who.name || who.address} size={32} color="colorful" />
      <div className={s.who}>
        {who.name && <Text weight="semibold" truncate wrap={false}>{who.name}</Text>}
        <Text truncate wrap={false} className={who.name ? s.sub : undefined} title={who.address}>{who.address}</Text>
      </div>
    </div>
    <MenuDivider />
    {!who.junk && onWriteTo && <MenuItem icon={<MailAdd20Regular />} onClick={() => { close(); onWriteTo(who.address, who.name) }}>{t('Neue E-Mail')}</MenuItem>}
    {onSenderMails && <MenuItem icon={<MailInboxAll20Regular />} onClick={() => { close(); onSenderMails(who.address) }}>
      {who.recipient ? t('E-Mails von dieser Adresse') : t('E-Mails von diesem Absender')}</MenuItem>}
    {!who.junk && canPlan && <MenuItem icon={<CalendarAdd20Regular />}
      onClick={() => { close(); goPim('event', { attendees: [{ email: who.address, name: who.name || undefined }] }) }}>{t('Termin planen')}</MenuItem>}
    <MenuItem icon={<Copy20Regular />} onClick={() => { close(); copy(who.address, t('Adresse kopiert')) }}>{t('Adresse kopieren')}</MenuItem>
    {!who.junk && contact !== 'error' && <>
      <MenuDivider />
      {contact && contact !== 'loading'
        ? <MenuItem icon={<PersonEdit20Regular />} onClick={() => { close(); onEdit({ contact, address: who.address }) }}>{t('Kontakt bearbeiten')}</MenuItem>
        : <MenuItem icon={<PersonAdd20Regular />} disabled={contact === 'loading'}
          onClick={() => { close(); onEdit({ address: who.address, name: who.name || undefined }) }}>{t('Zu Kontakten hinzufügen')}</MenuItem>}
    </>}
    {keys.map(k => <MenuItem key={k.fingerprint} icon={<Key20Regular />} onClick={() => { close(); onKey(k) }}>{k.confirmed ? t('Schlüssel anzeigen') : t('Schlüssel bestätigen')}</MenuItem>)}
    {who.extra && <><MenuDivider />{who.extra(close)}</>}
  </>
}

/** Menü zu Absendern und Empfängern; node gehört einmal in die Ansicht, dort erscheinen auch die Dialoge. */
export function useSenderMenu(o: Options) {
  const [menu, setMenu] = useState<{ at: At; who: SenderTarget } | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [key, setKey] = useState<KnownKey | null>(null)
  const close = () => setMenu(null)
  const openAt = (at: At, who: SenderTarget) => { if (who.address) setMenu({ at, who }) }
  const open = (e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void }, who: SenderTarget) => {
    e.preventDefault(); e.stopPropagation()
    openAt({ x: e.clientX, y: e.clientY }, who)
  }
  /** Anklickbare Adresse: Klick, Rechtsklick und Eingabetaste öffnen das Menü. */
  const props = (who: SenderTarget) => ({
    role: 'button', tabIndex: 0, 'aria-haspopup': 'menu' as const, style: { cursor: 'pointer' },
    onClick: (e: React.MouseEvent) => {
      // Gerade markierter Text: das Loslassen der Maus ist kein Klick auf den Namen
      if (window.getSelection()?.toString()) return
      open(e, who)
    },
    onContextMenu: (e: React.MouseEvent) => open(e, who),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault(); e.stopPropagation()
      const r = e.currentTarget.getBoundingClientRect()
      openAt({ x: r.left, y: r.bottom }, who)
    },
  })
  const items = (who: SenderTarget, done: () => void) => <SenderItems key={who.address} {...o} who={who} close={done} onEdit={setEdit} onKey={setKey} />
  const node = <>
    {menu && <ContextMenu at={menu.at} onClose={close}>{items(menu.who, close)}</ContextMenu>}
    {edit && <Suspense fallback={null}><ContactEditor contact={edit.contact} address={edit.address} name={edit.name} onClose={() => setEdit(null)} /></Suspense>}
    {key && <PgpKeyDialog k={key} onClose={() => setKey(null)} onChanged={() => {}} />}
  </>
  return { open, openAt, props, items, node, openContact: (c: Contact) => setEdit({ contact: c, address: c.emails[0]?.value ?? '' }) }
}
