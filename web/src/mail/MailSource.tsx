// Quelltext (.eml) einer Mail: speichern nach der Einstellung „Beim Speichern von Anhängen“ (eigene Ablage oder Download des
// Browsers); mit Kennung mailsource zuerst in einem Fenster ansehen, von dort kopieren oder speichern.
import { useState } from 'react'
import { api, featureOn, q } from '../api'
import { useApp } from '../App'
import { FolderPicker } from '../files/FilesView'
import { t, tError } from '../i18n'
import { saveUrl } from '../shell/browser'
import { useAttachSettings } from './AttachSave'
import { MailSourceView } from './MailSourceView' // [feature:mailsource]

// [feature:junksource]
type Source = { account: string; folder: string; uid: number; junk?: boolean }
// [feature:junksource:else]
// type Source = { account: string; folder: string; uid: number }
// [/feature:junksource]
type Target = 'ablage' | 'browser'

const url = (m: Source) => `/api/mail/${encodeURIComponent(m.account)}/source?` + q({ folder: m.folder, uid: m.uid })
// [feature:junksource]
/** Quelltext einer Junk-Mail lässt sich ansehen und kopieren, aber nicht speichern. */
export const junkSourceOn = () => featureOn('junksource') && featureOn('mailsource')
const viewUrl = (m: Source) => m.junk ? url(m) + '&view=1' : url(m)
// [/feature:junksource]

export function useMailSource() {
  const { fail, notify } = useApp()
  const { settings, save } = useAttachSettings()
  // [feature:mailsource]
  const [viewed, setViewed] = useState<Source | null>(null)
  // [feature:mailsource:else]
  // const viewed = null as Source | null
  // [/feature:mailsource]
  const [pick, setPick] = useState<Source | null>(null)
  // [feature:mailsource]
  const [info, setInfo] = useState<{ text: string; error?: boolean } | null>(null)
  // [feature:mailsource:else]
  // const [, setInfo] = useState<{ text: string; error?: boolean } | null>(null)
  // [/feature:mailsource]
  // Bei offenem Fenster stehen Meldungen darin (die Meldungen unten rechts lägen dahinter)
  const say = (text: string) => { if (viewed) setInfo({ text }); else notify(text) }
  const failed = (e: unknown) => { if (viewed) setInfo({ text: tError((e as Error).message), error: true }); else fail(e) }

  const toAblage = async (m: Source, dir: string) => {
    try {
      const r = await api.post<{ path: string; dir: string }>(`/api/mail/${encodeURIComponent(m.account)}/source/save`, { folder: m.folder, uid: m.uid, dir })
      say(t('„{name}“ gespeichert in {dir}.', { name: r.path.split('/').pop() ?? '', dir: dir || t('Dateien') }))
    } catch (e) { failed(e) }
  }
  const store = (m: Source, target: Target) => {
    if (target === 'browser') {
      saveUrl(url(m))
      say(t('„{name}“ ist im Download-Ordner gespeichert.', { name: `mail-${m.uid}.eml` }))
    } else if (!settings.attachSaveFolder || settings.attachSaveAsk
    ) setPick(m)
    else toAblage(m, settings.attachSaveFolder)
  }
  const target: Target = featureOn('attsave') && featureOn('filearea') ? settings.attachSaveTarget : 'browser'

  // [feature:mailsource]
  // [feature:junksource]
  const open = (m: Source, junk = false) => {
    if (junk && !junkSourceOn()) return
    if (featureOn('mailsource')) { setInfo(null); setViewed({ ...m, junk }) } else store(m, target)
  }
  // [feature:junksource:else]
  // const open = (m: Source) => { if (featureOn('mailsource')) { setInfo(null); setViewed(m) } else store(m, target) }
  // [/feature:junksource]
  // [feature:mailsource:else]
  // const open = (m: Source) => store(m, target)
  // [/feature:mailsource]

  const element = <>
    {/* [feature:mailsource] */}
    {/* [feature:junksource] */}
    {viewed && <MailSourceView url={viewUrl(viewed)} viewOnly={!!viewed.junk} onError={fail} info={info} target={target} say={say} failed={failed} onStore={t => store(viewed, t)} onClose={() => setViewed(null)} />}
    {/* [feature:junksource:else] */}
    {/* {viewed && <MailSourceView url={url(viewed)} onError={fail} info={info} target={target} say={say} failed={failed} onStore={t => store(viewed, t)} onClose={() => setViewed(null)} />} */}
    {/* [/feature:junksource] */}
    {/* [/feature:mailsource] */}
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
