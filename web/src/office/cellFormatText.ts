// [feature:cellformat]
// Bezeichnungen der Kategorien für Menüband und Dialog
import { t } from '../i18n'
import { type Category, categoryOf } from './cellFormat.ts'
import type { NumberFormat } from './table.ts'

export const categoryName = (c: Category): string => c === 'general' ? t('table|Standard') : c === 'num' ? t('table|Zahl') : c === 'cur' ? t('Währung') : c === 'date' ? t('table|Datum') : c === 'time' ? t('Uhrzeit') : c === 'pct' ? t('table|Prozent')
  : c === 'frac' ? t('Bruch') : c === 'sci' ? t('Wissenschaftlich') : c === 'text' ? t('table|Text') : t('Benutzerdefiniert')
export const formatName = (nf: NumberFormat | undefined): string => categoryName(categoryOf(nf))
// [/feature:cellformat]
