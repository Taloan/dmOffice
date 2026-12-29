// Sprache zuerst festlegen - alles Weitere uebersetzt beim Zeichnen
import './i18n'
import { createRoot } from 'react-dom/client'
import { FluentProvider, Spinner } from '@fluentui/react-components'
import { lazy, Suspense } from 'react'
import { App } from './App'
import './global.css'
import { registerServiceWorker } from './pwa'
import { captureHandle } from './linkhandler'
import { themesFor, useIsDark } from './theme'
import { keepMenuScroll } from './shell/menuScroll'
import { backScrollers } from './shell/scrollBacking'

keepMenuScroll()
backScrollers()

// Oeffentlicher Link (/s/{token}): eigene Seite ohne Anmeldung
const PublicShare = lazy(() => import('./files/PublicShare'))
const shared = /^\/s\/([A-Za-z0-9_-]{16,64})\/?$/.exec(location.pathname)
// Öffentliches Album (/a/{token})
const PublicAlbum = lazy(() => import('./files/PublicAlbum'))
const album = /^\/a\/([A-Za-z0-9_-]{16,64})\/?$/.exec(location.pathname)
const driveEdit = false

function PublicPage({ token, kind = 'share' }: { token: string; kind?: 'share' | 'album' }) {
  const dark = useIsDark()
  const th = themesFor(undefined)
  return (
    <FluentProvider theme={dark ? th.dark : th.light} style={{ height: '100%' }}>
      <Suspense fallback={<Spinner style={{ marginTop: 80 }} />}>{kind === 'album' ? <PublicAlbum token={token} /> : <PublicShare token={token} />}</Suspense>
    </FluentProvider>
  )
}

if (!shared && !album && !driveEdit) registerServiceWorker()
// E-Mail-Link oder Kalender-Abo (?handle=): merken, bis die Anmeldung durch ist
if (!shared && !album && !driveEdit) captureHandle()

createRoot(document.getElementById('root')!).render(shared ? <PublicPage token={shared[1]} /> : album ? <PublicPage token={album[1]} kind="album" /> : <App />)
