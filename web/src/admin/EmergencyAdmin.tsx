// Notfallzugang für den ganzen Server: ob Benutzer ohne Verwaltungsrecht Benutzer ohne Konto in ein Notfallpaket eintragen können.
import { Switch } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { AdminHeading, AdminCards } from './AdminHeading'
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
    <AdminCards style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 680 }}>
      <AdminHeading first>{t('Benutzer ohne Konto')}</AdminHeading>
      <Switch checked={shown.accounts} label={t('Alle Benutzer können Benutzer ohne Konto in ein Notfallpaket eintragen')}
        onChange={async (_, d) => {
          if (draft.on) { draft.set({ accounts: d.checked }); return } // [feature:savemode]
          try { setSt(await api.put<EmergencyState>('/api/admin/emergency', { accounts: d.checked })) } catch (e) { fail(e) }
        }} />
      <div>{t('Ein Notfallpaket kann auch für jemanden bestimmt sein, der kein Konto in dmOffice hat. Wird ihm der Notfallzugang gewährt, legt dmOffice dafür ein Konto an.')}</div>
      <div>{t('Administratoren können Benutzer ohne Konto immer eintragen. Ist die Einstellung aktiviert, können das alle Benutzer.')}</div>
      <div>{t('Wird die Einstellung deaktiviert, können Benutzer ohne Konto, die von anderen Benutzern eingetragen wurden, ihr Notfallpaket nicht mehr anfordern.')}</div>
      <div>{t('Wird der Notfallzugang zurückgenommen, sperrt dmOffice das dafür angelegte Konto. Über die Verwaltung lässt sich das Konto wieder entsperren oder löschen.')}</div>
    </AdminCards>
  )
}
