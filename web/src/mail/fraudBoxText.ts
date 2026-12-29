// [feature:fraudbox]
import type { FraudBoxInfo } from '../api'
import { t } from '../i18n'

/** Erste Zeile des Kastens, auch erster Punkt der Junk-Analyse („Warum?“) */
export function fraudBoxText({ cls, who, count: n, more }: Omit<FraudBoxInfo, 'confirmed'>): string {
  const phishing = cls === 'phishing'
  if (who === 'own') return phishing ? t('Du hast eine Mail mit gleichen Merkmalen als Phishing gemeldet.') : t('Du hast eine Mail mit gleichen Merkmalen als Junk gemeldet.')
  if (who === 'unsure') return phishing ? t('Mails mit gleichen Merkmalen wurden bereits als Phishing gemeldet.') : t('Mails mit gleichen Merkmalen wurden bereits als Junk gemeldet.')
  if (more) return phishing ? t('Mehr als {n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Phishing gemeldet.', { n })
    : t('Mehr als {n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Junk gemeldet.', { n })
  if (n === 1) return phishing ? t('Ein anderer dmOffice-Benutzer hat eine Mail mit gleichen Merkmalen als Phishing gemeldet.')
    : t('Ein anderer dmOffice-Benutzer hat eine Mail mit gleichen Merkmalen als Junk gemeldet.')
  return phishing ? t('{n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Phishing gemeldet.', { n })
    : t('{n} andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen als Junk gemeldet.', { n })
}
// [/feature:fraudbox]
