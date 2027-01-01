// Weg zurück zur Tabelle (dmtable): Nach dem Sprung über einen Verweis zum Original zeigt der Zielbereich eine Leiste, die zur Tabelle zurückführt.
// Sie bleibt, solange der Bereich offen ist, und verschwindet mit dem Wechsel in einen anderen Bereich.
import { useEffect, useState } from 'react'
import { Button, Portal, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowLeft20Regular, Dismiss20Regular } from '@fluentui/react-icons'
import { t } from '../../i18n'
import { useIsMobile } from '../../shell/mobile'
import { nameOf } from '../../files/common'
import { type Return, fileHash } from './open'

const useStyles = makeStyles({
  bar: {
    position: 'fixed', right: 'calc(env(safe-area-inset-right, 0px) + 16px)', zIndex: 1000000, display: 'flex', alignItems: 'center', gap: '8px',
    padding: '4px 4px 4px 16px', borderRadius: tokens.borderRadiusLarge, boxShadow: tokens.shadow16, maxWidth: 'calc(100vw - 32px)',
    backgroundColor: tokens.colorNeutralBackgroundInverted, color: tokens.colorNeutralForegroundInverted,
  },
  label: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  btn: { color: tokens.colorBrandForegroundInverted, flexShrink: 0 },
})

const areaOf = (hash: string) => hash.replace(/^#\/?/, '').split('/')[0]

export default function ReturnBar({ r, onDone }: { r: Return; onDone: () => void }) {
  const s = useStyles()
  const mobile = useIsMobile()
  const [, setTick] = useState(0)
  useEffect(() => {
    // Anderer Bereich: Die Leiste gehört nur zum Ziel des Sprungs
    const on = () => { if (areaOf(location.hash) !== areaOf(r.hash)) onDone(); else setTick(x => x + 1) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [r, onDone])
  const back = () => {
    onDone()
    // Seit dem Sprung kein neuer Verlaufseintrag: Ein Schritt zurück führt zur Tabelle, die dort noch offen ist
    if (history.length === r.len) history.back()
    else location.hash = fileHash(r.path)
  }
  return (
    <Portal>
      <div className={s.bar} role="status" style={{ bottom: mobile ? 'calc(env(safe-area-inset-bottom, 0px) + 76px)' : 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}>
        <span className={s.label} title={nameOf(r.path)}>{t('Geöffnet aus „{name}“', { name: nameOf(r.path).replace(/\.dmtable$/i, '') })}</span>
        <Button appearance="transparent" className={s.btn} icon={<ArrowLeft20Regular />} onClick={back}>{t('Zurück zur Tabelle')}</Button>
        <Button appearance="transparent" className={s.btn} icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={onDone} />
      </div>
    </Portal>
  )
}
