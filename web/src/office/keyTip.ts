import { t } from '../i18n'

/** Taste hinter einer Beschriftung, in der Sprache der Oberfläche: „ (Strg+Umschalt+X)“ */
export const keyTip = (keys: string) => ` (${keys.replace('Strg', t('Strg')).replace('Umschalt', t('Umschalt')).replace('Leertaste', t('office|Leertaste'))})`
