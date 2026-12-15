// Einstellungen zum Modul Haushalt für den ganzen Server (Kennung hhaiadmin): ob KI im Haushalt verwendet werden darf.
import { Switch } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { featureOn } from '../api' // [feature:hhitemsai]
import { useApp } from '../App'
import { t } from '../i18n'
import { AdminHeading, AdminCards } from './AdminHeading'
import { useAdminDraft } from './draft' // [feature:savemode]

interface HouseholdState { ai: boolean }

export function HouseholdAdmin() {
  const { fail } = useApp()
  const [st, setSt] = useState<HouseholdState | null>(null)
  useEffect(() => { api.get<HouseholdState>('/api/admin/household').then(setSt).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:savemode]
  const draft = useAdminDraft(st, async v => {
    if (!v) return true
    try { setSt(await api.put<HouseholdState>('/api/admin/household', v)); return true } catch (e) { fail(e); return false }
  })
  const shown = draft.on ? draft.value : st
  // [feature:savemode:else]
  // const shown = st
  // [/feature:savemode]
  if (!st || !shown) return null
  return (
    <AdminCards style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 680 }}>
      <AdminHeading first>{t('KI im Haushalt')}</AdminHeading>
      <Switch checked={shown.ai} label={shown.ai ? t('KI im Haushalt ist aktiviert') : t('KI im Haushalt ist deaktiviert')}
        onChange={async (_, d) => {
          if (draft.on) { draft.set({ ai: d.checked }); return } // [feature:savemode]
          try { setSt(await api.put<HouseholdState>('/api/admin/household', { ai: d.checked })) } catch (e) { fail(e) }
        }} />
      <div>{t('Mit aktivierter KI können Benutzer, für die die KI freigegeben ist, fehlende Kategorien einer Buchung vorschlagen lassen.')}</div>
      {/* [feature:hhitemsai] */}
      {featureOn('hhitems') && featureOn('hhitemsai') && <div>{t('Im Inventar kann die KI aus Fotos eines Gegenstands, seines Typenschilds oder eines Kaufbelegs Angaben wie Name, Kategorie, Hersteller, Modell und Seriennummer vorschlagen.')}</div>}
      {/* [/feature:hhitemsai] */}
    </AdminCards>
  )
}
