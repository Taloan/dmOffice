// [feature:filesalign]
// Bereichsschloss: geöffnetes Schloss in der Farbe des Tresors hinter Einträgen im Tresor.
import { Tooltip } from '@fluentui/react-components'
import { LockOpen16Regular } from '@fluentui/react-icons'
import { t } from '../i18n'
import { OPEN_COLOR } from '../tresor/tresor'

export function AreaLock() {
  return <Tooltip content={t('Tresor')} relationship="label">
    <LockOpen16Regular style={{ color: OPEN_COLOR, flexShrink: 0 }} />
  </Tooltip>
}
// [/feature:filesalign]
