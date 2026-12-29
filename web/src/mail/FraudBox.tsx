// [feature:fraudbox]
// Kasten über der Mail, vor allen anderen Hinweisen: andere dmOffice-Benutzer haben Mails mit gleichen Merkmalen gemeldet.
import { Button, makeStyles, tokens } from '@fluentui/react-components'
import { People20Regular } from '@fluentui/react-icons'
import type { FraudBoxInfo } from '../api'
import { t } from '../i18n'
import { PANE_EDGE } from './PaneNotice'
import type { ReportAct } from './fraud'
import { fraudBoxText } from './fraudBoxText'

const useStyles = makeStyles({
  root: {
    display: 'flex', alignItems: 'center', gap: '8px 16px', margin: `0 ${PANE_EDGE} 8px`, padding: '10px 12px', minHeight: '40px', flexShrink: 0, boxSizing: 'border-box',
    border: `1px solid ${tokens.colorBrandStroke1}`, borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorBrandBackground2, color: tokens.colorNeutralForeground1,
    '@media (max-width: 640px)': { flexDirection: 'column', alignItems: 'stretch' },
  },
  main: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: '8px' },
  icon: { display: 'flex', flexShrink: 0, color: tokens.colorBrandForeground1 },
  text: { flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300 },
  lead: { fontWeight: tokens.fontWeightSemibold },
  small: { color: tokens.colorNeutralForeground3 },
  actions: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', flexShrink: 0, '& > button': { minWidth: '160px', whiteSpace: 'nowrap', fontWeight: tokens.fontWeightSemibold } },
})

export function FraudBox({ box, onAct }: { box: FraudBoxInfo; onAct: (what: ReportAct) => void }) {
  const s = useStyles()
  return (
    <div className={s.root} role="group" aria-label="dmOffice Fraud & Junk Prevention">
      <div className={s.main}>
        <span className={s.icon}><People20Regular /></span>
        <div className={s.text}>
          <div className={s.lead}>{fraudBoxText(box)}</div>
          <div className={s.small}>{box.confirmed ? t('Du hast diese Einstufung bestätigt.') : 'dmOffice Fraud & Junk Prevention'}</div>
        </div>
      </div>
      <div className={s.actions}>
        {!box.confirmed && <Button size="small" appearance="primary" onClick={() => onAct(box.cls === 'phishing' ? 'report-phishing' : 'report-junk')}>{t('Bestätigen')}</Button>}
        <Button size="small" onClick={() => onAct('report-good')}>{t('Als vertrauenswürdig einstufen')}</Button>
      </div>
    </div>
  )
}
// [/feature:fraudbox]
