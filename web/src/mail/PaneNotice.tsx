// Meldungen über einer Mail: überall gleicher Aufbau - Symbol links, Text, Knöpfe rechts in gleicher Größe.
import { MessageBar, MessageBarBody, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { CheckmarkCircle20Filled, ErrorCircle20Filled, Info20Regular, Warning20Filled } from '@fluentui/react-icons'
import { ReactElement, ReactNode } from 'react'

/** Linke und rechte Kante im Lesebereich: Kopf, Meldungen, Karten, Anhänge und die Fläche der Mail beginnen und enden an derselben Linie */
export const PANE_EDGE = '16px'

const useStyles = makeStyles({
  // flexShrink 0: in der Spaltenansicht drueckt das Flex-Layout die Leiste sonst auf ihre Mindesthoehe, und die Knöpfe rutschen unter den Mailinhalt
  root: {
    position: 'relative', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', margin: `0 ${PANE_EDGE} 8px`, padding: '7px 12px',
    minHeight: '40px', flexShrink: 0, whiteSpace: 'normal', borderRadius: tokens.borderRadiusXLarge,
  },
  list: { margin: '4px 12px' },
  closable: { paddingRight: '40px' },
  main: { flex: '1 1 240px', minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: '8px' },
  // Längerer Text: nutzt die ganze Breite, die Knöpfe stehen darunter
  wide: { flexBasis: '100%' },
  icon: { display: 'flex', flexShrink: 0, color: tokens.colorNeutralForeground3 },
  warning: { color: tokens.colorStatusWarningForeground3 },
  error: { color: tokens.colorStatusDangerForeground1 },
  success: { color: tokens.colorStatusSuccessForeground1 },
  body: { flex: 1, minWidth: 0, padding: 0, overflowWrap: 'anywhere' },
  close: { position: 'absolute', top: '7px', right: '8px' },
})

/** Knöpfe einer Meldung oder Karte im Lesebereich: rechts, gleich groß; bei wenig Platz unter dem Text */
export const usePaneActions = makeStyles({
  actions: {
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', marginLeft: 'auto', maxWidth: '100%',
    '& > button': { minWidth: '160px', whiteSpace: 'nowrap' },
  },
})

/** Meldung über der Mail. actions: Knöpfe mit size="small", der entwarnende zuerst („Kein Junk“, dann „Junk“). */
export function PaneNotice({ intent = 'info', icon, actions, close, inList, below, children }: {
  intent?: 'info' | 'warning' | 'error' | 'success'; icon?: ReactElement; actions?: ReactNode; close?: ReactNode; inList?: boolean; /** Knöpfe unter dem Text */ below?: boolean; children: ReactNode
}) {
  const s = useStyles()
  const a = usePaneActions()
  const sign = icon ?? (intent === 'warning' ? <Warning20Filled /> : intent === 'error' ? <ErrorCircle20Filled /> : intent === 'success' ? <CheckmarkCircle20Filled /> : <Info20Regular />)
  return (
    <MessageBar intent={intent} icon={null} layout="singleline" className={mergeClasses(s.root, inList && s.list, !!close && s.closable)}>
      <div className={mergeClasses(s.main, below && s.wide)}>
        <span className={mergeClasses(s.icon, intent !== 'info' && s[intent])}>{sign}</span>
        <MessageBarBody className={s.body}>{children}</MessageBarBody>
      </div>
      {actions && <div className={a.actions}>{actions}</div>}
      {close && <div className={s.close}>{close}</div>}
    </MessageBar>
  )
}
