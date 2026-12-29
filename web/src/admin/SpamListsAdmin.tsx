import { Button, Field, Input, Switch, Text, tokens } from '@fluentui/react-components'
import { Delete20Regular } from '@fluentui/react-icons' // [feature:adminclean]
import { RibbonActions, RibbonButton } from '../shell/Ribbon' // [feature:adminclean]
import { useAdminPart } from './AdminPage' // [feature:adminclean]
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { AdminHeading, AdminCards } from './AdminHeading'
import { useAdminDraft, useAdminSave } from './draft' // [feature:savemode]
import { LinkedText } from '../shell/LinkedText'
import { InstallationId } from '../settings/FraudSettings' // [feature:fraudshare]

/**
 * Spamlisten: Spamhaus-Zugangsschlüssel für den ganzen Server (kommt nie zurück in die Oberfläche) und gemeinsames Junk-Wissen.
 * inSettings: im Reiter Spamlisten der Einstellungen - ohne Verweis auf diesen Reiter.
 * onChanged: Schlüssel gespeichert oder entfernt (Listen neu laden).
 */
export function SpamListsAdmin({ inSettings, onChanged }: { inSettings?: boolean; onChanged?: () => void } = {}) {
  const { fail, notify } = useApp()
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [key, setKey] = useState('')
  const [shared, setShared] = useState(false)
  // [feature:adminclean]
  const tabbed = useAdminPart().part != null
  // [feature:adminclean:else]
  // const tabbed = false
  // [/feature:adminclean]
  // [feature:fraudshare]
  // null: Kennung aus
  const [fraud, setFraud] = useState<boolean | null>(null)
  const [fraudId, setFraudId] = useState<string | null>(null)
  useEffect(() => {
    api.get<{ hasKey: boolean; sharedJunk: boolean; fraudShare?: boolean | null; fraudId?: string | null }>('/api/admin/spamlists')
      .then(r => { setHasKey(r.hasKey); setShared(r.sharedJunk); setFraud(r.fraudShare ?? null); setFraudId(r.fraudId ?? null) }).catch(fail)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const saveFraud = async (on: boolean) => {
    try {
      const r = await api.put<{ fraudShare: boolean }>('/api/admin/spamlists/fraud', { on })
      setFraud(r.fraudShare); notify(t('Gespeichert'))
      window.dispatchEvent(new Event('dmoffice:mailstatus'))
      return true
    } catch (e) { fail(e); return false }
  }
  const fraudDraft = useAdminDraft(fraud ?? false, saveFraud)
  // [feature:fraudshare:else]
  // useEffect(() => { api.get<{ hasKey: boolean; sharedJunk: boolean }>('/api/admin/spamlists').then(r => { setHasKey(r.hasKey); setShared(r.sharedJunk) }).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // [/feature:fraudshare]
  // [feature:savemode]
  // Kennung savemode: neuer Schlüssel und Schalter gelten erst mit „Speichern“ im Menüband
  const drafting = useAdminSave({
    dirty: !!key.trim(),
    save: async () => {
      try { const r = await api.put<{ hasKey: boolean }>('/api/admin/spamlists', { key: key.trim() }); setHasKey(r.hasKey); setKey(''); notify(t('Gespeichert')); onChanged?.(); return true }
      catch (e) { fail(e); return false }
    },
    discard: () => setKey(''),
  })
  const sharedDraft = useAdminDraft(shared, async on => {
    try { const r = await api.put<{ sharedJunk: boolean }>('/api/admin/spamlists/shared', { on }); setShared(r.sharedJunk); notify(t('Gespeichert')); return true } catch (e) { fail(e); return false }
  })
  const sharedShown = drafting ? sharedDraft.value : shared
  // [feature:savemode:else]
  // const drafting = false
  // const sharedShown = shared
  // [/feature:savemode]
  if (hasKey === null) return null
  const save = async (value: string) => {
    try {
      const r = await api.put<{ hasKey: boolean }>('/api/admin/spamlists', { key: value })
      setHasKey(r.hasKey); setKey('')
      notify(t('Gespeichert'))
      onChanged?.()
    } catch (e) { fail(e) }
  }
  const share = async (on: boolean) => {
    if (drafting) { sharedDraft.set(on); return } // [feature:savemode]
    try { const r = await api.put<{ sharedJunk: boolean }>('/api/admin/spamlists/shared', { on }); setShared(r.sharedJunk); notify(t('Gespeichert')) } catch (e) { fail(e) }
  }
  return (
    <AdminCards style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 640 }}>
      <AdminHeading>{inSettings ? 'Spamhaus' : t('Spamlisten')}</AdminHeading>
      <Text>{t('Die Listen von Spamhaus lassen sich nur mit einem Zugangsschlüssel abfragen.')}</Text>
      <Field label={t('Spamhaus-Zugangsschlüssel')} hint={hasKey ? t('Ein Schlüssel ist hinterlegt.') : t('Kein Schlüssel hinterlegt.')}>
        <Input type="password" value={key} onChange={(_, d) => setKey(d.value)} placeholder={hasKey ? '••••••••' : ''} autoComplete="off" />
      </Field>
      {/* [feature:adminclean] */}
      {tabbed && <RibbonActions>
        {hasKey && <RibbonButton icon={<Delete20Regular />} label={t('Schlüssel entfernen')} onClick={() => save('')} />}
      </RibbonActions>}
      {/* [/feature:adminclean] */}
      {!tabbed && (!drafting || hasKey) && <div style={{ display: 'flex', gap: 8 }}>
        {!drafting && <Button appearance="primary" disabled={!key.trim()} onClick={() => save(key.trim())}>{t('Speichern')}</Button>}
        {hasKey && <Button onClick={() => save('')}>{t('Schlüssel entfernen')}</Button>}
      </div>}
      {!inSettings && <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}><LinkedText text={
        t('Welche Listen gefragt werden, kann jeder Benutzer in seinen [Einstellungen] festlegen.')} href="#/settings/junk/lists" /></Text>}
      {/* Desktop hat nur einen Benutzer: kein gemeinsames Junk-Wissen */}
      {<>
      <AdminHeading hint={t('Von E-Mails, die ein Benutzer als Junk markiert, speichert dmOffice nur Prüfsummen. Jeder Benutzer kann die Teilnahme in seinen Einstellungen deaktivieren.')}>{t('Gemeinsames Junk-Wissen')}</AdminHeading>
      <Switch label={t('Gemeinsames Junk-Wissen verwenden')} checked={sharedShown} onChange={(_, d) => share(d.checked)} />
      {/* [feature:fraudshare] */}
      {fraud !== null && <>
        <AdminHeading>dmOffice Fraud & Junk Prevention</AdminHeading>
        <Switch label={t('Benutzer können an dmOffice Fraud & Junk Prevention teilnehmen')} checked={drafting ? fraudDraft.value : fraud}
          onChange={(_, d) => { if (drafting) fraudDraft.set(d.checked); else saveFraud(d.checked) }} />
        {(fraud || fraudId) && <Field label={t('Kennung der Installation')}><InstallationId id={fraudId} /></Field>}
      </>}
      {/* [/feature:fraudshare] */}
      </>}
    </AdminCards>
  )
}
