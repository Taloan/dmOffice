// Notfallzugang für den ganzen Server: ob Benutzer ohne Verwaltungsrecht Benutzer ohne Konto in ein Notfallpaket eintragen können.
import { Switch } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { AdminHeading } from './AdminHeading'
import { useAdminDraft } from './draft' // [feature:savemode]

interface EmergencyState { accounts: boolean }

export function EmergencyAdmin() {
  const { fail } = useApp()
  const [st, setSt] = useState<EmergencyState | null>(null)
  useEffect(() => { api.get<EmergencyState>('/api/admin/emergency').then(setSt).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:savemode]
  const draft = useAdminDraft(st, async v => {
    if (!v) return true
    try { setSt(await api.put<EmergencyState>('/api/admin/emergency', v)); return true } catch (e) { fail(e); return false }
  })
  const shown = draft.on ? draft.value : st
  // [feature:savemode:else]
  // const shown = st
  // [/feature:savemode]
  if (!st || !shown) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 680 }}>
      <AdminHeading first>{t('Benutzer ohne Konto')}</AdminHeading>
      <Switch checked={shown.accounts} label={t('Alle Benutzer können Benutzer ohne Konto in ein Notfallpaket eintragen')}
        onChange={async (_, d) => {
          if (draft.on) { draft.set({ accounts: d.checked }); return } // [feature:savemode]
          try { setSt(await api.put<EmergencyState>('/api/admin/emergency', { accounts: d.checked })) } catch (e) { fail(e) }
        }} />
      <div>{t('Wird einem Benutzer ohne Konto der Notfallzugang gewährt, legt dmOffice für ihn ein Konto an. Administratoren können Benutzer ohne Konto immer eintragen. Ist die Einstellung deaktiviert, können andere Benutzer keine weiteren Benutzer ohne Konto eintragen, und bereits eingetragene Benutzer ohne Konto können ihre Notfallpakete nicht mehr anfordern.')}</div>
      <div>{t('Wird der Notfallzugang zurückgenommen, sperrt dmOffice das dafür angelegte Konto. Über die Verwaltung lässt sich das Konto wieder entsperren oder löschen.')}</div>
    </div>
  )
}
