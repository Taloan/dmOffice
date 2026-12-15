import { Button, Tooltip, tokens } from '@fluentui/react-components'
import { Warning20Filled } from '@fluentui/react-icons'
// [feature:emergrant]
import { useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
// [feature:emergrant:else]
// import { useEffect } from 'react'
// import { api } from '../api'
// [/feature:emergrant]
import { Granted, GrantedDialog } from '../settings/emergencyGrant' // [feature:emergrant]
import { t } from '../i18n'
import { usePoll } from './hooks'

interface Badge {
  count: number; session: { requester: string; owner: string } | null
  granted?: Granted[] | null // [feature:emergrant]
}

/**
 * Notfallzugang oben in der Kopfleiste: rot, solange eine Anfrage offen ist, bei der ich widersprechen kann -
 * und in einer Notfallsitzung der Hinweis, in wessen Konto man gerade ist.
 */
export function EmergencyBadge({ className, onLogout }: { className?: string; onLogout: () => void }) {
  const badge = usePoll(() => api.get<Badge>('/api/emergency/badge'), 60000, 'dmoffice:emergency')
  const { fail } = useApp() // [feature:emergrant]
  const [showGranted, setShowGranted] = useState(false) // [feature:emergrant]
  // Link aus der Einladung (#/notfall/<Kennung>) fuehrt zur Seite in den Einstellungen
  useEffect(() => {
    const go = () => {
      const m = location.hash.match(/^#\/?notfall\/([0-9a-f]+)/i)
      if (m) location.replace('#/settings/emergency/' + m[1])
    }
    go()
    window.addEventListener('hashchange', go)
    return () => window.removeEventListener('hashchange', go)
  }, [])
  if (badge?.session) return (
    <Tooltip content={t('Du bist über den Notfallzugang von {who} im Konto von {owner}. Abmelden beendet das.', { who: badge.session.requester, owner: badge.session.owner })} relationship="description">
      <Button appearance="primary" size="small" icon={<Warning20Filled />} onClick={onLogout}
        style={{ backgroundColor: tokens.colorPaletteRedBackground3, marginRight: 8 }}>{t('Notfallzugang · abmelden')}</Button>
    </Tooltip>
  )
  // [feature:emergrant]
  // Gewährte Zugänge auf die eigenen Notfallpakete: eigenes rotes Abzeichen, damit ein Zugang nicht unbemerkt bleibt
  const granted = featureOn('emergrant') ? badge?.granted ?? [] : []
  const grantedBadge = (granted.length > 0 || showGranted) && <>
    {granted.length > 0 && <Tooltip content={t('Über dein Notfallpaket hat ein Benutzer Zugriff erhalten. Hier kannst du den Zugriff sofort beenden.')} relationship="description">
      <Button appearance="primary" size="small" className={className} icon={<Warning20Filled />} onClick={() => setShowGranted(true)}
        style={{ backgroundColor: tokens.colorPaletteRedBackground3, marginRight: 8 }}>
        {granted.length === 1 ? t('Notfallzugang aktiv') : t('{n} Notfallzugänge aktiv', { n: granted.length })}
      </Button>
    </Tooltip>}
    {showGranted && <GrantedDialog granted={granted} fail={fail} onClose={() => setShowGranted(false)} />}
  </>
  // [feature:emergrant:else]
  // const grantedBadge = null
  // [/feature:emergrant]
  if (!badge?.count) return grantedBadge || null
  return (<>
    {grantedBadge}
    <Tooltip content={t('Jemand hat einen Notfallzugang angefordert – bestätige, wenn kein Notfall vorliegt.')} relationship="description">
      <Button appearance="primary" size="small" className={className} icon={<Warning20Filled />} onClick={() => { location.hash = '#/settings/emergency' }}
        style={{ backgroundColor: tokens.colorPaletteRedBackground3, marginRight: 8 }}>
        {badge.count === 1 ? t('Notfall-Anfrage') : t('{n} Notfall-Anfragen', { n: badge.count })}
      </Button>
    </Tooltip>
  </>)
}
