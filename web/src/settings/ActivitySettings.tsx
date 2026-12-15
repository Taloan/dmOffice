import { AdminCards, AdminHeading } from '../admin/AdminHeading'
import { ActivityList, useActivity } from '../shell/Activity'
import { t } from '../i18n'

/** Alle Hintergrundaufgaben des Servers auf einer Seite (am Handy statt des Fensters in der Kopfzeile). */
export function ActivitySettings() {
  const data = useActivity(true)
  return (
    <AdminCards>
      <AdminHeading first hint={t('Aufgaben, die der Server im Hintergrund erledigt. Die Anzeige aktualisiert sich automatisch.')}>{t('Hintergrundaufgaben')}</AdminHeading>
      <ActivityList data={data} />
    </AdminCards>
  )
}
