// Postausgang: Mails, die gleich (Zurueckrufen) oder zu einer geplanten Zeit rausgehen.
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input,
  Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { ChevronDown20Regular, Clock20Regular, Delete20Regular, DocumentEdit20Regular, Send20Regular } from '@fluentui/react-icons'
import { ReactElement, useEffect, useState } from 'react'
import { Account, api } from '../api'
import { useApp } from '../App'
import { fmtLong } from '../shell/hooks'
import { t } from '../i18n'
import { tError } from '../i18n' // [feature:mailaccountoff]
import { snoozeOptions } from './SnoozeMenu'
import { askConfirm, ContextMenu, useContextMenu } from '../shell/context'
import { pimMenus } from './SenderMenu'

const useStyles = makeStyles({
  root: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflowY: 'auto', padding: '12px 16px', gap: '8px' },
  row: {
    display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground2, border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  sub: { color: tokens.colorNeutralForeground3 },
  err: { color: tokens.colorPaletteRedForeground1 },
  item: { display: 'flex', justifyContent: 'space-between', gap: '24px', minWidth: '240px' },
})

interface QueueRow { id: number; account: string; subject: string; recipients: string; sendAt: string; state: string; error?: string | null }

/** Zeitpunkt waehlen wie bei der Wiedervorlage - Vorschlaege oder frei. */
export function SendLaterMenu({ trigger, onPick }: { trigger: ReactElement; onPick: (when: Date) => void }) {
  const s = useStyles()
  const [custom, setCustom] = useState(false)
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = new Date(Date.now() + 86400000)
  const [value, setValue] = useState(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T08:00`)
  return (
    <>
      <Menu>
        <MenuTrigger disableButtonEnhancement>{trigger}</MenuTrigger>
        <MenuPopover>
          <MenuList>
            {snoozeOptions().map(o => (
              <MenuItem key={o.label} onClick={() => onPick(o.when)}>
                <span className={s.item}><span>{o.label}</span><span className={s.sub}>{o.hint}</span></span>
              </MenuItem>
            ))}
            <MenuDivider />
            <MenuItem onClick={() => setCustom(true)}>{t('Datum und Uhrzeit wählen …')}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
      {custom && (
        <Dialog open onOpenChange={(_, x) => !x.open && setCustom(false)}>
          <DialogSurface style={{ maxWidth: 360 }}>
            <DialogBody>
              <DialogTitle>{t('Später senden')}</DialogTitle>
              <DialogContent>
                <Field label={t('Wann soll die Mail rausgehen?')}>
                  <Input type="datetime-local" value={value} onChange={(_, x) => setValue(x.value)} />
                </Field>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => setCustom(false)}>{t('Abbrechen')}</Button>
                <Button appearance="primary" disabled={!value || new Date(value) <= new Date()}
                  onClick={() => { setCustom(false); onPick(new Date(value)) }}>{t('Planen')}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </>
  )
}

/** Inhalt des Ordners "Postausgang". */
export function OutboxView({ accounts, version, onChanged }: { accounts: Account[]; version?: number; onChanged: () => void }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [rows, setRows] = useState<QueueRow[] | null>(null)
  const load = () => api.get<QueueRow[]>('/api/mail/queue').then(setRows).catch(fail)
  useEffect(() => { load() }, [version]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); if (done) notify(done); load(); onChanged() } catch (e) { fail(e); load() }
  }
  // [feature:mailaccountoff]
  // Mails deaktivierter Konten warten hier: deren Adresse steht nicht in den Konten des Mailbereichs
  const [all, setAll] = useState<Account[]>([])
  useEffect(() => { api.get<Account[]>('/api/mail/accounts?all=true').then(setAll).catch(() => {}) }, [version])
  const email = (id: string) => (accounts.find(a => a.id === id) ?? all.find(a => a.id === id))?.email ?? id
  // [feature:mailaccountoff:else]
  // const email = (id: string) => accounts.find(a => a.id === id)?.email ?? id
  // [/feature:mailaccountoff]
  const menu = useContextMenu<QueueRow>()
  const sendNow = (r: QueueRow) => act(() => api.post(`/api/mail/queue/${r.id}/time`, {}))
  const sendAt = (r: QueueRow, when: Date) => act(() => api.post(`/api/mail/queue/${r.id}/time`, { sendAt: when.toISOString() }))
  const toDrafts = (r: QueueRow) => act(() => api.post(`/api/mail/queue/${r.id}/to-drafts`), t('In die Entwürfe gelegt'))
  const remove = async (r: QueueRow) => { if (await askConfirm('', t('Diese Mail nicht senden und löschen?'), t('Löschen'))) act(() => api.post(`/api/mail/queue/${r.id}/cancel`), t('Gelöscht')) }
  if (!rows) return <div className={s.root}><Spinner /></div>
  return (
    <div className={s.root}>
      <Text weight="semibold" size={400}>{t('Postausgang')}</Text>
      {rows.length === 0 && <Text className={s.sub}>{t('Nichts zu senden.')}</Text>}
      {rows.map(r => (
        <div key={r.id} className={s.row} onContextMenu={pimMenus() && r.state !== 'sending' ? e => menu.open(e, r) : undefined}>
          <Clock20Regular />
          <div className={s.main}>
            <Text weight="semibold" truncate>{r.subject || t('(ohne Betreff)')}</Text>
            <Text size={200} className={s.sub} truncate>{t('An')}: {r.recipients} · {email(r.account)}</Text>
            <Text size={200} className={r.state === 'failed' ? s.err : s.sub}>
              {r.state === 'failed' ? t('Nicht gesendet: {error}', { error: r.error ?? '' })
                : r.state === 'sending' ? t('Wird gerade gesendet …')
                : t('Geht raus: {when}', { when: fmtLong(r.sendAt) })}
            </Text>
            {/* [feature:mailaccountoff] */}
            {r.state === 'queued' && r.error && <Text size={200} className={s.sub}>{tError(r.error)}</Text>}
            {/* [/feature:mailaccountoff] */}
          </div>
          {r.state !== 'sending' && <>
            <Button size="small" icon={<Send20Regular />} onClick={() => sendNow(r)}>{t('Jetzt senden')}</Button>
            <SendLaterMenu trigger={<Button size="small" icon={<ChevronDown20Regular />} iconPosition="after">{t('Andere Zeit')}</Button>}
              onPick={when => sendAt(r, when)} />
            <Button size="small" icon={<DocumentEdit20Regular />} title={t('Nicht senden, zurück in die Entwürfe')}
              onClick={() => toDrafts(r)}>{t('In Entwürfe')}</Button>
            <Button size="small" appearance="subtle" icon={<Delete20Regular />} aria-label={t('Löschen')}
              onClick={() => remove(r)} />
          </>}
        </div>
      ))}
      {menu.ctx && (
        <ContextMenu at={menu.ctx.at} onClose={menu.close}>
          <MenuItem icon={<Send20Regular />} onClick={() => { menu.close(); sendNow(menu.ctx!.data) }}>{t('Jetzt senden')}</MenuItem>
          <Menu>
            <MenuTrigger disableButtonEnhancement><MenuItem icon={<Clock20Regular />}>{t('Andere Zeit')}</MenuItem></MenuTrigger>
            <MenuPopover><MenuList>
              {snoozeOptions().map(o => <MenuItem key={o.label} secondaryContent={o.hint} onClick={() => { menu.close(); sendAt(menu.ctx!.data, o.when) }}>{o.label}</MenuItem>)}
            </MenuList></MenuPopover>
          </Menu>
          <MenuItem icon={<DocumentEdit20Regular />} onClick={() => { menu.close(); toDrafts(menu.ctx!.data) }}>{t('In Entwürfe')}</MenuItem>
          <MenuDivider />
          <MenuItem icon={<Delete20Regular />} onClick={() => { menu.close(); remove(menu.ctx!.data) }}>{t('Löschen')}</MenuItem>
        </ContextMenu>
      )}
    </div>
  )
}
