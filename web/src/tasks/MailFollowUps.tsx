import { Button, Checkbox, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { CalendarAdd20Regular, CalendarClock20Regular, CheckmarkCircle20Regular, Mail20Regular, Search20Regular, Open20Regular, TaskListAdd20Regular, CalendarLtr16Regular, Mail16Regular, MailInbox16Regular } from '@fluentui/react-icons'
import { useCallback, useEffect, useState } from 'react'
import { Account, addrText, api, MailItem } from '../api'
import { useApp } from '../App'
import { locale, t } from '../i18n'
import { FollowUpDueButton } from '../mail/FollowUpMenu'
import { ContextMenu, useContextMenu } from '../shell/context'
import { goPim, showMailsFrom, writeMail } from '../shell/pimLinks'
import { planTask } from '../calendar/links'

export interface FollowUp { mail: MailItem; due: string | null }

const useStyles = makeStyles({
  row: {
    display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow2, cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  body: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
  title: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta: { fontSize: '12px', color: tokens.colorNeutralForeground3, display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
  late: { color: tokens.colorPaletteRedForeground1 },
  hint: { color: tokens.colorNeutralForeground3 },
})

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Laedt die gekennzeichneten Mails - auch fuer die Zaehler in der Seitenleiste. */
export function useFollowUps() {
  const [list, setList] = useState<FollowUp[]>([])
  const load = useCallback(() => api.get<FollowUp[]>('/api/mail/followups').then(setList).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  return { list, load }
}

/** Systemliste "E-Mail-Nachverfolgung": gekennzeichnete Mails als Aufgaben. Nicht umbenennbar, nicht loeschbar. */
export function MailFollowUps({ list, reload, menus }: { list: FollowUp[]; reload: () => void; menus?: boolean }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const today = todayIso()
  const cm = useContextMenu<FollowUp>()
  // Bei mehreren Konten: aus welchem Postfach die Mail stammt
  const [accounts, setAccounts] = useState<Account[]>([])
  useEffect(() => { api.get<Account[]>('/api/mail/accounts').then(setAccounts).catch(() => {}) }, [])
  const mailbox = (id: string) => accounts.length > 1 ? accounts.find(a => a.id === id)?.email ?? null : null
  // Faellige zuerst, dann nach Datum, ohne Datum zuletzt
  const sorted = [...list].sort((a, b) => (a.due ?? '9999') .localeCompare(b.due ?? '9999') || b.mail.date.localeCompare(a.mail.date))

  const set = async (f: FollowUp, due: string | null, done = false) => {
    try {
      await api.post(`/api/mail/${f.mail.account}/followup`, { folder: f.mail.folder, uids: [f.mail.uid], due, done })
      if (done) notify(t('Nachverfolgung erledigt'))
      reload()
    } catch (e) { fail(e) }
  }
  const open = (f: FollowUp) => {
    if (f.mail.messageId) location.hash = `#/mail/flagged/${encodeURIComponent(f.mail.account)}/${encodeURIComponent(f.mail.messageId)}`
  }

  const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE') }
  const menu = () => {
    const f = cm.ctx?.data
    if (!f) return null
    const subject = f.mail.subject || t('(ohne Betreff)'), from = f.mail.from?.address
    const due = (label: string, value: string | null) => <MenuItem onClick={() => { cm.close(); set(f, value) }}>{label}</MenuItem>
    return <>
      <MenuItem icon={<Open20Regular />} disabled={!f.mail.messageId} onClick={() => open(f)}>{t('Öffnen')}</MenuItem>
      <MenuItem icon={<CheckmarkCircle20Regular />} onClick={() => set(f, null, true)}>{t('Als erledigt markieren')}</MenuItem>
      <Menu>
        <MenuTrigger disableButtonEnhancement><MenuItem icon={<CalendarClock20Regular />}>{t('Fällig')}</MenuItem></MenuTrigger>
        <MenuPopover><MenuList>
          {due(t('Heute'), day(0))}
          {due(t('Morgen'), day(1))}
          {due(t('Nächste Woche'), day((8 - new Date().getDay()) % 7 || 7))}
          <MenuDivider />
          {due(t('Kein Fälligkeitsdatum'), null)}
        </MenuList></MenuPopover>
      </Menu>
      <MenuDivider />
      <MenuItem icon={<CalendarAdd20Regular />} onClick={() => planTask({ title: subject, description: '', due: f.due, dueAllDay: true })}>{t('Termin planen')}</MenuItem>
      <MenuItem icon={<TaskListAdd20Regular />} onClick={() => goPim('task', { title: subject, due: f.due ?? undefined, dueAllDay: true })}>{t('Aufgabe erstellen')}</MenuItem>
      {from && <>
        <MenuDivider />
        <MenuItem icon={<Mail20Regular />} onClick={() => writeMail(from)}>{t('Neue E-Mail an {who}', { who: addrText(f.mail.from) })}</MenuItem>
        <MenuItem icon={<Search20Regular />} onClick={() => showMailsFrom(from)}>{t('E-Mails von diesem Absender')}</MenuItem>
      </>}
    </>
  }

  if (sorted.length === 0)
    return <Text className={s.hint}>{t('Keine Mails zur Nachverfolgung. In der Mail über „Nachverfolgen“ markieren – sie erscheinen dann hier, mit Fälligkeitsdatum.')}</Text>

  return (
    <>
      {sorted.map(f => {
        const late = !!f.due && f.due < today
        return (
          <div key={f.mail.id} className={s.row} onClick={() => open(f)} onContextMenu={menus ? e => cm.open(e, f) : undefined}>
            <Checkbox shape="circular" checked={false} onClick={e => e.stopPropagation()} onChange={() => set(f, null, true)} aria-label={t('Als erledigt markieren')} />
            <div className={s.body}>
              <span className={s.title}>{f.mail.subject || t('(ohne Betreff)')}</span>
              <span className={s.meta}>
                <span><Mail16Regular style={{ verticalAlign: -3 }} /> {addrText(f.mail.from)}</span>
                {mailbox(f.mail.account) && <span title={t('Postfach')}><MailInbox16Regular style={{ verticalAlign: -3 }} /> {mailbox(f.mail.account)}</span>}
                {f.due && <span className={mergeClasses(late && s.late)}><CalendarLtr16Regular style={{ verticalAlign: -3 }} /> {new Date(f.due + 'T12:00').toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>}
              </span>
            </div>
            <span onClick={e => e.stopPropagation()}>
              <FollowUpDueButton due={f.due} onPick={due => set(f, due)} onDone={() => set(f, null, true)} />
            </span>
            <Button appearance="subtle" size="small" onClick={e => { e.stopPropagation(); open(f) }}>{t('Öffnen')}</Button>
          </div>
        )
      })}
      <ContextMenu at={cm.ctx?.at} onClose={cm.close}>{menu()}</ContextMenu>
    </>
  )
}
