// Quelltext (.eml) einer Mail: speichern nach der Einstellung „Beim Speichern von Anhängen“ (eigene Ablage oder Download des
// Browsers).
import { useState } from 'react'
import { api, featureOn, q } from '../api'
import { useApp } from '../App'
import { FolderPicker } from '../files/FilesView'
import { t } from '../i18n'
import { saveUrl } from '../shell/browser'
import { useAttachSettings } from './AttachSave'

type Source = { account: string; folder: string; uid: number }
type Target = 'ablage' | 'browser'

const url = (m: Source) => `/api/mail/${encodeURIComponent(m.account)}/source?` + q({ folder: m.folder, uid: m.uid })

export function useMailSource() {
  const { fail, notify } = useApp()
  const { settings, save } = useAttachSettings()
  const [pick, setPick] = useState<Source | null>(null)
  const toAblage = async (m: Source, dir: string) => {
    try {
      const r = await api.post<{ path: string; dir: string }>(`/api/mail/${encodeURIComponent(m.account)}/source/save`, { folder: m.folder, uid: m.uid, dir })
      notify(t('„{name}“ gespeichert in {dir}.', { name: r.path.split('/').pop() ?? '', dir: dir || t('Dateien') }))
    } catch (e) { fail(e) }
  }
  const store = (m: Source, target: Target) => {
    if (target === 'browser') {
      saveUrl(url(m))
      notify(t('„{name}“ ist im Download-Ordner gespeichert.', { name: `mail-${m.uid}.eml` }))
    } else if (!settings.attachSaveFolder || settings.attachSaveAsk) setPick(m)
    else toAblage(m, settings.attachSaveFolder)
  }
  const target: Target = featureOn('attsave') ? settings.attachSaveTarget : 'browser'
  const open = (m: Source) => store(m, target)

  const element = <>
    {pick && <FolderPicker title={t('Quelltext in der Ablage speichern')} exclude={[]} start={settings.attachSaveFolder ?? ''}
      onPick={dir => {
        const m = pick; setPick(null)
        // Noch kein Standardordner: den ersten gewählten merken
        if (!settings.attachSaveFolder) save({ attachSaveFolder: dir }).catch(fail)
        toAblage(m, dir)
      }} onClose={() => setPick(null)} />}
  </>
  return { open, element }
}
