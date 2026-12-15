import { Checkbox, Switch, Text, tokens } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { fmtStamp } from '../shell/hooks'
import { AdminTable } from '../admin/AdminTable'
import { Hint, Section, SectionTabs } from './parts'
import { LinkedText } from '../shell/LinkedText'

interface Unsubscribed { at: string; account: string; sender: string; subject: string | null; result: 'done' | 'unconfirmed' | 'failed'; how: string | null }

interface SmartState {
  enabled: boolean; focus: boolean; calendar: boolean; categories: boolean; unsubscribe: boolean
  accounts: { id: string; name: string; email: string; on: boolean }[]
}

/** Smart Inbox: Hauptschalter, für welche Postfächer, und die Funktionen darin (Mail/SmartInbox.cs). */
export function SmartInboxSettings() {
  const { fail } = useApp()
  const [st, setSt] = useState<SmartState | null>(null)
  useEffect(() => { api.get<SmartState>('/api/mail/smart/settings').then(setSt).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (change: Partial<SmartState>) => {
    if (!st) return
    setSt({ ...st, ...change })
    try {
      setSt(await api.put<SmartState>('/api/mail/smart/settings', change))
      // Offene Mailansicht und Vorladen fragen den Prio-Posteingang neu, die Leiste ihre Zahlen
      window.dispatchEvent(new Event('dmoffice:mailsettings'))
      window.dispatchEvent(new Event('dmoffice:mailstatus'))
    } catch (e) { fail(e) }
  }
  if (!st) return null
  const off = !st.enabled
  return (
    <>
      <SectionTabs page="smart">
      <Section title={t('Einschalten')} hint={t('Ordnet eingehende Mails ein. Ausgewertet wird nur auf diesem Server.')}>
        <Switch checked={st.enabled} label={st.enabled ? t('Eingeschaltet') : t('Ausgeschaltet')} onChange={(_, d) => save({ enabled: d.checked })} />
      </Section>
      <Section title={t('Gilt für')}>
        {st.accounts.map(a => (
          <Checkbox key={a.id} disabled={off} checked={a.on} label={a.email || a.name}
            onChange={(_, d) => save({ accounts: st.accounts.map(x => x.id === a.id ? { ...x, on: !!d.checked } : x) })} />
        ))}
        {!st.accounts.length && <Hint>{t('Noch kein E-Mail-Konto eingerichtet.')}</Hint>}
      </Section>
      <Section title={t('Funktionen')} last>
        <Switch disabled={off} checked={st.focus} label={t('Posteingang in „Relevant“ und „Sonstige“ aufteilen')} onChange={(_, d) => save({ focus: d.checked })} />
        <Switch disabled={off} checked={st.calendar} label={t('Termine aus E-Mails in den Kalender „E-Mail-Ankündigungen“ eintragen')} onChange={(_, d) => save({ calendar: d.checked })} />
        <Switch disabled={off} checked={st.categories} label={t('Neue Mails automatisch kategorisieren')} onChange={(_, d) => save({ categories: d.checked })} />
        <Hint><LinkedText text={t('Gilt für [Kategorien] mit der Einstellung „Lernt“.')} href="#/settings/categories" /></Hint>
        {featureOn('autounsub') && <>
          <Switch disabled={off} checked={st.unsubscribe} label={t('Von Newslettern automatisch abmelden')} onChange={(_, d) => save({ unsubscribe: d.checked })} />
          <Hint>{t('Wenn du einen Newsletter aus dem Posteingang in den Junk-Ordner verschiebst, kann dmOffice dich von der Verteilerliste abmelden. Dafür muss der Newsletter die Abmeldung mit einem Klick anbieten, dein Mailserver den Absender bestätigt haben und die Phishing-Prüfung ohne Befund sein. Außerdem müssen mindestens drei frühere E-Mails des Absenders außerhalb von Junk-Ordner und Papierkorb liegen, die älteste mindestens 30 Tage alt.')}</Hint>
          <UnsubscribedList />
        </>}
      </Section>
      </SectionTabs>
    </>
  )
}

const RESULT: Record<Unsubscribed['result'], string> = { done: 'Abgemeldet', unconfirmed: 'Abmeldelink aufgerufen, Bestätigung möglich', failed: 'Abmelden fehlgeschlagen' }

/** Die letzten automatischen Abmeldungen (Mail/AutoUnsubscribe.cs). */
function UnsubscribedList() {
  const [list, setList] = useState<Unsubscribed[] | null>(null)
  useEffect(() => { api.get<Unsubscribed[]>('/api/mail/smart/unsubscribed').then(setList).catch(() => setList([])) }, [])
  if (!list) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
      <Text weight="semibold">{t('Automatisch abgemeldet')}</Text>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        <AdminTable<Unsubscribed> id="mail.unsubscribed" rows={list} rowKey={e => e.at + e.sender} empty={t('Noch keine.')}
          cols={[
            { key: 'at', label: () => t('Zeitpunkt'), width: 140, sort: e => e.at, render: e => fmtStamp(e.at) },
            { key: 'sender', label: () => t('Absender'), width: 200, sort: e => e.sender, render: e => e.sender },
            { key: 'subject', label: () => t('Betreff'), width: 0, sort: e => e.subject ?? '', render: e => e.subject ?? '' },
            { key: 'result', label: () => t('Ergebnis'), width: 200, sort: e => t(RESULT[e.result]), render: e =>
              <span style={e.result === 'failed' ? { color: tokens.colorPaletteRedForeground1 } : undefined}>{t(RESULT[e.result])}</span> },
          ]} />
      </div>
    </div>
  )
}
