import { Button, Text, makeStyles, tokens } from '@fluentui/react-components'
import { CalendarAdd20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, Message, q, SmartEntry as Smart } from '../api'
import { useApp } from '../App'
import { fmtTime } from '../shell/hooks'
import { locale, t } from '../i18n'
import { MenuItem } from '@fluentui/react-components'
import { CalendarLtr20Regular, Location20Regular } from '@fluentui/react-icons'
import { ContextMenu, useContextMenu } from '../shell/context'
import { inPopup, pimMenus, useCopy } from './SenderMenu'
import { PaneNotice } from './PaneNotice'
import { patchCards } from './messageCache'

const useStyles = makeStyles({
  text: { display: 'flex', flexDirection: 'column' },
  muted: { color: tokens.colorNeutralForeground3 },
})

// Ganztaegig: der Server liefert das Datum ohne Zeitzone
function when(x: Smart) {
  const day = (d: Date) => d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' })
  if (x.allDay) {
    const s = new Date(x.start.slice(0, 10) + 'T12:00')
    const e = x.end ? new Date(new Date(x.end.slice(0, 10) + 'T12:00').getTime() - 86400000) : s
    return e > s ? `${day(s)} – ${day(e)}` : day(s)
  }
  const s = new Date(x.start), e = x.end ? new Date(x.end) : null
  return `${day(s)}, ${fmtTime(s)}${e ? (e.toDateString() === s.toDateString() ? ` – ${fmtTime(e)}` : ` – ${day(e)} ${fmtTime(e)}`) : ''}`
}

/** Lieferung oder Buchung in der Mail: Hinweis mit "In Kalender". Wie in Outlook, aber auf dem eigenen Server. */
export function SmartCard({ message: item }: { message: Message }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [list, setList] = useState<Smart[]>(item.cards?.smart ?? [])
  const [busy, setBusy] = useState(false)
  const menu = useContextMenu<Smart>()
  const copy = useCopy()
  const load = () => api.get<Smart[] | undefined>(`/api/mail/${item.account}/smart?` + q({ folder: item.folder, uid: item.uid }))
    .then(r => { setList(r ?? []); patchCards(item, { smart: r ?? [] }) }).catch(() => {})
  // Mit der Mail geliefert (cards): sofort da, danach still auffrischen („Im Kalender“ kann sich seit dem Vorladen geändert haben)
  useEffect(() => { if (!item.cards || item.cards.smart.length) load() }, [item.account, item.folder, item.uid]) // eslint-disable-line react-hooks/exhaustive-deps
  if (list.length === 0) return null

  const add = async () => {
    setBusy(true)
    try { await api.post(`/api/mail/${item.account}/smart`, { folder: item.folder, uid: item.uid }); notify(t('Im Kalender „E-Mail-Ankündigungen“ eingetragen')); load() }
    catch (e) { fail(e) } finally { setBusy(false) }
  }
  const all = list.every(x => x.inCalendar)
  return (
    <PaneNotice icon={<CalendarLtr20Regular />} actions={all
      ? <Button size="small" onClick={() => { location.hash = '#/calendar' }}>{t('Im Kalender')}</Button>
      : <Button size="small" disabled={busy} onClick={add}>{t('In Kalender')}</Button>}>
      <div className={s.text}>
        {list.map((x, i) => (
          <span key={i} onContextMenu={pimMenus() && (!x.inCalendar || !inPopup() || x.location) ? e => menu.open(e, x) : undefined}><Text weight="semibold">{x.title}</Text> <Text>{when(x)}</Text>{x.location && <Text className={s.muted}> · {x.location}</Text>}</span>
        ))}
      </div>
      {menu.ctx && (
        <ContextMenu at={menu.ctx.at} onClose={menu.close}>
          {!menu.ctx.data.inCalendar && <MenuItem icon={<CalendarAdd20Regular />} disabled={busy} onClick={() => { menu.close(); add() }}>{t('In Kalender')}</MenuItem>}
          {!inPopup() && <MenuItem icon={<CalendarLtr20Regular />} onClick={() => { const x = menu.ctx!.data; menu.close(); location.hash = '#/calendar/' + (x.allDay ? x.start.slice(0, 10) : new Date(x.start).toLocaleDateString('sv-SE')) }}>{t('Tag im Kalender öffnen')}</MenuItem>}
          {menu.ctx.data.location && <MenuItem icon={<Location20Regular />} onClick={() => { const x = menu.ctx!.data; menu.close(); copy(x.location!) }}>{t('Ort kopieren')}</MenuItem>}
        </ContextMenu>
      )}
    </PaneNotice>
  )
}
