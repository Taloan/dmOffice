// Erste Ansicht eines Bereichs, solange darin noch nichts eingerichtet ist (Audiothek, Haushalt, E-Mail, Dokumente …): überall gleich
// aufgebaut - Symbol, Überschrift, ein bis zwei Sätze, ein Knopf für den ersten Schritt. Leere Suchergebnisse und Listen in Dialogen
// nutzen das nicht.
import { Button, makeStyles, Text, tokens } from '@fluentui/react-components'
import type { ReactElement, ReactNode } from 'react'

const useStyles = makeStyles({
  // Volle Höhe des Bereichs, Inhalt mittig - in Block- und Flex-Umgebungen gleich (Text braucht align="center", sonst setzt Fluent start)
  root: {
    margin: '0 auto', minHeight: '100%', boxSizing: 'border-box', justifyContent: 'center', textAlign: 'center', maxWidth: '420px',
    display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center', padding: '24px',
  },
  icon: { fontSize: '40px', lineHeight: 0, color: tokens.colorNeutralForeground2, '& svg': { width: '40px', height: '40px' } },
  text: { color: tokens.colorNeutralForeground3 },
})

export interface EmptyAction { label: string; icon?: ReactElement; onClick: () => void }

export function EmptyState({ icon, title, text, action, children }: {
  icon: ReactElement; title: string; text?: ReactNode; action?: EmptyAction; children?: ReactNode
}) {
  const s = useStyles()
  return (
    <div className={s.root}>
      <div className={s.icon} aria-hidden>{icon}</div>
      <Text align="center" weight="semibold" size={400}>{title}</Text>
      {text && <Text align="center" className={s.text}>{text}</Text>}
      {action && <Button appearance="primary" icon={action.icon} onClick={action.onClick}>{action.label}</Button>}
      {children}
    </div>
  )
}
