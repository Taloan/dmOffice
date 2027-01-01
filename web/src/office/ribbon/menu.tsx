// [feature:officeribbon]
// Kopfzeile und Hinweise, die in allen Office-Modulen gleich sind
import { MenuDivider, MenuItem } from '@fluentui/react-components'
import { Print20Regular } from '@fluentui/react-icons'
import { t } from '../../i18n'
import { keyTip } from '../keyTip.ts'

/** Tasten hinter dem Namen eines Befehls, „Strg+Umschalt+7“ in der Sprache des Benutzers */
export const keyHint = (keys: string | undefined) => keys && keyTip(keys)
/** „Drucken“ in der Kopfzeile unter „Speichern als“ */
export const PrintItem = ({ onClick, off }: { onClick: () => void; off?: boolean }) => <><MenuDivider /><MenuItem disabled={off} icon={<Print20Regular />} secondaryContent={t('Strg') + '+P'} onClick={onClick}>{t('Drucken')}</MenuItem></>
// [/feature:officeribbon]
