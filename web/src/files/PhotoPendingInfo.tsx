// Kennung photodbfirst: in den Details eine Zeile, solange Angaben eines Fotos erst in dmOffice stehen und noch nicht in der Datei
import { Tooltip } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { api, featureOn, q } from '../api'
import { t, tError } from '../i18n'

type Pending = { fields: string[]; since: number; tries: number; error: string | null }

const FIELD: Record<string, string> = {
  rating: 'Bewertung', title: 'Titel', description: 'Beschreibung', keywords: 'Tags', pick: 'Markierung', label: 'Farbmarkierung',
}

/** Zwei Zellen fürs Eigenschaften-Raster (Schlüssel, Wert) - nichts, solange alles in der Datei steht. */
export function PhotoPendingInfo({ path, version, keyClass, valClass, mutedClass }: { path: string; version: string; keyClass: string; valClass: string; mutedClass: string }) {
  const [p, setP] = useState<{ pending: Pending | null; writeXmp: boolean } | null>(null)
  const on = featureOn('photodbfirst') && !path.startsWith('alb:')
  useEffect(() => {
    if (!on) return
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => api.get<{ pending: Pending | null; writeXmp: boolean }>('/api/gallery/pending?' + q({ id: path }))
      .then(r => {
        if (gone) return
        setP(r)
        // Noch offen: in Abständen nachsehen, bis die Angaben in der Datei stehen
        if (r.pending && r.writeXmp) timer = setTimeout(load, 10000)
      })
      .catch(() => { if (!gone) setP(null) })
    // Kurz warten: das Vermerken nach einer Änderung soll zuerst ankommen
    timer = setTimeout(load, 300)
    return () => { gone = true; clearTimeout(timer) }
  }, [on, path, version])
  if (!on || !p?.pending) return null
  const fields = p.pending.fields.map(f => t(FIELD[f] ?? f)).join(', ')
  const tip = p.writeXmp
    ? t('Die Angaben sind in dmOffice gespeichert. dmOffice schreibt sie im Hintergrund in die Datei, auch wenn das erst später möglich ist.')
    : t('Die Angaben sind in dmOffice gespeichert. dmOffice schreibt sie in die Datei, sobald die Einstellung „Angaben in die Fotos schreiben“ aktiviert ist.')
  return <>
    <span className={keyClass}>{t('In der Datei')}</span>
    <span className={valClass}>
      <Tooltip content={tip} relationship="description"><span className={mutedClass}>{t('Noch nicht gespeichert: {f}', { f: fields })}</span></Tooltip>
      {p.pending.error && <><br /><span className={mutedClass}>{t('Letzter Versuch: {e}', { e: tError(p.pending.error) })}</span></>}
    </span>
  </>
}
