import { Button, Card, Checkbox, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components'
import {
  CalendarCheckmark20Regular, CalendarQuestionMark20Regular, CalendarCancel20Regular, CalendarLtr24Regular, Warning16Regular,
} from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, MailInvite as Invite, Message, q } from '../api'
import { useApp } from '../App'
import { fmtDay, fmtLong, fmtTime } from '../shell/hooks'
import { locale, t } from '../i18n'
import { MenuDivider, MenuItem } from '@fluentui/react-components'
import { CalendarLtr20Regular, Location20Regular } from '@fluentui/react-icons'
import { ContextMenu, useContextMenu } from '../shell/context'
import { inPopup, pimMenus, useCopy } from './SenderMenu'
import { PANE_EDGE, usePaneActions } from './PaneNotice'
import { patchCards } from './messageCache'

const attendeeText = (s: string) =>
  s === 'ACCEPTED' ? t('zugesagt') : s === 'TENTATIVE' ? t('mit Vorbehalt') : s === 'DECLINED' ? t('abgesagt') : t('noch keine Antwort')

const useStyles = makeStyles({
  card: { margin: `0 ${PANE_EDGE} 8px`, padding: '12px', '--fui-Card--border-radius': tokens.borderRadiusXLarge, display: 'flex', flexDirection: 'column', gap: '8px', flexShrink: 0 },
  head: { display: 'flex', gap: '12px', alignItems: 'flex-start' },
  icon: { color: tokens.colorBrandForeground1, flexShrink: 0, marginTop: '2px' },
  meta: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  muted: { color: tokens.colorNeutralForeground3 },
  warn: { color: tokens.colorPaletteDarkOrangeForeground1, display: 'inline-flex', gap: '4px', alignItems: 'center' },
})

const statusText = (s?: string | null) =>
  s === 'ACCEPTED' ? t('Du hast zugesagt.') : s === 'TENTATIVE' ? t('Du hast mit Vorbehalt zugesagt.') : s === 'DECLINED' ? t('Du hast abgesagt.') : null

// Ganztaegig: Datum ohne Uhrzeit (der Server liefert Mitternacht UTC)
const day = (iso: string) => { const d = new Date(iso); const l = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); return `${l.toLocaleDateString(locale, { weekday: 'short' })} ${fmtDay(l)}` }

function when(i: Invite) {
  if (!i.start) return ''
  const s = new Date(i.start), e = i.end ? new Date(i.end) : s
  if (i.allDay) {
    const last = new Date(e.getTime() - 86400000)
    return last > s ? `${day(i.start)} – ${day(last.toISOString())}` : day(i.start)
  }
  return s.toDateString() === e.toDateString()
    ? `${fmtLong(i.start)} – ${fmtTime(e)}`
    : `${fmtLong(i.start)} – ${fmtLong(e.toISOString())}`
}

/** Einladung im Lesebereich: Zusagen, Mit Vorbehalt, Absagen - wie in Outlook. */
export function InviteCard({ message: item }: { message: Message }) {
  const s = useStyles()
  const pane = usePaneActions()
  const { fail, notify } = useApp()
  const [invite, setInvite] = useState<Invite | null>(item.cards?.invite ?? null)
  const [busy, setBusy] = useState(false)
  const [send, setSend] = useState(true)
  const menu = useContextMenu<null>()
  const copy = useCopy()

  const take = (r: Invite | null) => { setInvite(r); patchCards(item, { invite: r }) }
  // Mit der Mail geliefert (cards): sofort da, danach still auffrischen - der Stand im Kalender kann sich seit dem Vorladen geändert haben
  useEffect(() => {
    if (item.cards && !item.cards.invite) return
    let alive = true
    api.get<Invite | undefined>(`/api/mail/${item.account}/invite?` + q({ folder: item.folder, uid: item.uid }))
      .then(r => { if (alive) take(r ?? null) }).catch(() => {})
    return () => { alive = false }
  }, [item.account, item.folder, item.uid]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!invite || invite.method === 'PUBLISH') return null

  const respond = async (response: string) => {
    setBusy(true)
    try {
      const r = await api.post<{ sent: boolean; invite: Invite }>(`/api/mail/${item.account}/invite`, { folder: item.folder, uid: item.uid, response, send })
      take(r.invite)
      notify(response === 'decline' ? t('Abgesagt') : response === 'remove' ? t('Aus dem Kalender entfernt') : response === 'apply' ? t('Antwort übernommen') : t('Im Kalender eingetragen'),
        r.sent ? t('Antwort an {name} gesendet.', { name: invite.organizerName || invite.organizerEmail || '' }) : undefined)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  const organizer = invite.organizerName || invite.organizerEmail
  const canRespond = invite.method === 'REQUEST' && !invite.outdated && !invite.mine
  const pick = (f: () => void) => () => { menu.close(); f() }
  const hasMenu = canRespond || (!!invite.start && !inPopup()) || !!invite.location
  const openDay = () => { location.hash = '#/calendar/' + (invite.allDay ? invite.start!.slice(0, 10) : new Date(invite.start!).toLocaleDateString('sv-SE')) }
  return (
    <Card className={s.card} appearance="filled-alternative" onContextMenu={pimMenus() && hasMenu ? e => menu.open(e, null) : undefined}>
      {menu.ctx && (
        <ContextMenu at={menu.ctx.at} onClose={menu.close}>
          {canRespond && <>
            <MenuItem icon={<CalendarCheckmark20Regular />} disabled={busy} onClick={pick(() => respond('accept'))}>{t('Zusagen')}</MenuItem>
            <MenuItem icon={<CalendarQuestionMark20Regular />} disabled={busy} onClick={pick(() => respond('tentative'))}>{t('Mit Vorbehalt')}</MenuItem>
            <MenuItem icon={<CalendarCancel20Regular />} disabled={busy} onClick={pick(() => respond('decline'))}>{t('Absagen')}</MenuItem>
            {((invite.start && !inPopup()) || invite.location) && <MenuDivider />}
          </>}
          {invite.start && !inPopup() && <MenuItem icon={<CalendarLtr20Regular />} onClick={pick(openDay)}>{t('Tag im Kalender öffnen')}</MenuItem>}
          {invite.location && <MenuItem icon={<Location20Regular />} onClick={pick(() => copy(invite.location!))}>{t('Ort kopieren')}</MenuItem>}
        </ContextMenu>
      )}
      <div className={s.head}>
        <CalendarLtr24Regular className={s.icon} />
        <div className={s.meta}>
          <Text weight="semibold">
            {invite.method === 'CANCEL' ? t('Abgesagt: {title}', { title: invite.title })
              : invite.method === 'REPLY' ? t('Antwort auf deine Einladung') : invite.title}
          </Text>
          {invite.method !== 'REPLY' && <Text>{when(invite)}{invite.recurring ? ' · ' + t('Serie') : ''}</Text>}
          {invite.location && invite.method !== 'REPLY' && <Text className={s.muted}>{invite.location}</Text>}
          {organizer && invite.method === 'REQUEST' && !invite.mine && <Text size={200} className={s.muted}>{t('Organisator: {name}', { name: organizer })}</Text>}
          {invite.mine && invite.method === 'REQUEST' && (
            <Text size={200} className={s.muted}>
              {t('Deine Einladung.')} {invite.attendees?.length ? invite.attendees.map(a => `${a.name}: ${attendeeText(a.status)}`).join(' · ') : ''}
            </Text>
          )}
          {invite.method === 'REPLY' && (
            <Text>
              {invite.replyStatus === 'ACCEPTED' ? t('{name} hat zugesagt.', { name: invite.replyFrom ?? '' })
                : invite.replyStatus === 'TENTATIVE' ? t('{name} hat mit Vorbehalt zugesagt.', { name: invite.replyFrom ?? '' })
                : invite.replyStatus === 'DECLINED' ? t('{name} hat abgesagt.', { name: invite.replyFrom ?? '' })
                : t('{name} hat geantwortet.', { name: invite.replyFrom ?? '' })}
            </Text>
          )}
          {invite.calendarName && invite.method === 'REQUEST' && !invite.mine && (
            <Text size={200} className={s.muted}>{statusText(invite.myStatus) ?? ''} {t('Steht im Kalender „{name}“.', { name: invite.calendarName })}</Text>
          )}
          {invite.outdated && <Text size={200} className={s.warn}><Warning16Regular /> {t('Im Kalender steht schon eine neuere Version dieser Einladung.')}</Text>}
          {invite.conflicts.length > 0 && invite.method === 'REQUEST' && (
            <Text size={200} className={s.warn}><Warning16Regular /> {t('Zur selben Zeit: {list}', { list: invite.conflicts.join(', ') })}</Text>
          )}
        </div>
      </div>
      {invite.calendarName && invite.method === 'REQUEST' && invite.mine && (
        <Text size={200} className={s.muted}>{t('Steht im Kalender „{name}“.', { name: invite.calendarName })}</Text>
      )}
      {invite.method === 'REQUEST' && !invite.outdated && !invite.mine && (
        <>
        {organizer && <Checkbox style={{ alignSelf: 'flex-start', marginLeft: '-6px' }} label={t('Antwort an den Organisator senden')} checked={send} onChange={(_, d) => setSend(!!d.checked)} />}
        <div className={pane.actions} style={{ width: '100%' }}>
          {busy && <Spinner size="tiny" />}
          <Button size="small" appearance={invite.myStatus === 'ACCEPTED' ? 'primary' : 'secondary'} icon={<CalendarCheckmark20Regular />} disabled={busy} onClick={() => respond('accept')}>{t('Zusagen')}</Button>
          <Button size="small" appearance={invite.myStatus === 'TENTATIVE' ? 'primary' : 'secondary'} icon={<CalendarQuestionMark20Regular />} disabled={busy} onClick={() => respond('tentative')}>{t('Mit Vorbehalt')}</Button>
          <Button size="small" appearance={invite.myStatus === 'DECLINED' ? 'primary' : 'secondary'} icon={<CalendarCancel20Regular />} disabled={busy} onClick={() => respond('decline')}>{t('Absagen')}</Button>
        </div>
        </>
      )}
      {invite.method === 'CANCEL' && invite.calendarId != null && (
        <div className={pane.actions} style={{ width: '100%' }}>
          <Button size="small" icon={<CalendarCancel20Regular />} disabled={busy} onClick={() => respond('remove')}>{t('Aus dem Kalender entfernen')}</Button>
        </div>
      )}
      {invite.method === 'CANCEL' && invite.calendarId == null && <Text size={200} className={s.muted}>{t('Steht nicht (mehr) im Kalender.')}</Text>}
      {invite.method === 'REPLY' && invite.calendarId != null && (
        <div className={pane.actions} style={{ width: '100%' }}>
          <Button size="small" disabled={busy} onClick={() => respond('apply')}>{t('Im Termin vermerken')}</Button>
        </div>
      )}
    </Card>
  )
}
