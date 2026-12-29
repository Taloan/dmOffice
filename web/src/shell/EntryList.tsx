import type { ReactNode } from 'react'
import { Button, Text, makeStyles, tokens } from '@fluentui/react-components'
import { Dismiss16Regular } from '@fluentui/react-icons'
import { t } from '../i18n'

/**
 * Aussehen einer Liste als eigenes Feld (Rahmen und Grund wie ein Eingabefeld, Trennlinie zwischen den Zeilen) für Listen, deren
 * Zeilen mehr als einen Text tragen: in makeStyles einsetzen, jedes direkte Kind ist eine Zeile.
 */
export const entryFieldLook = {
  display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke1}`,
  borderRadius: tokens.borderRadiusMedium, minWidth: 0,
  '& > *': { padding: '6px 8px 6px 12px', minHeight: '24px' }, '& > * + *': { borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
} as const

const useStyles = makeStyles({
  wrap: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
  head: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
  label: { fontWeight: tokens.fontWeightSemibold },
  count: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  // Gleicher Grund und Rand wie ein Eingabefeld, damit die Liste als Teil des Formulars erkennbar ist
  box: {
    backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium, minWidth: 0, overflow: 'hidden',
  },
  rows: { maxHeight: '320px', overflowY: 'auto' },
  row: {
    display: 'flex', alignItems: 'center', gap: '8px', minHeight: '36px', padding: '0 4px 0 12px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  at: { color: tokens.colorBrandForeground1, flexShrink: 0 },
  text: { flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  empty: { display: 'block', color: tokens.colorNeutralForeground3, padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  add: { display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap', padding: '8px' },
  last: { borderBottom: 'none' },
})

/**
 * Vom Benutzer gepflegte Liste (Adressen, Domains, Aliasse …) als eigenes Feld: Rahmen und Grund wie ein Eingabefeld, je Eintrag eine
 * Zeile mit Entfernen-Knopf, die Eingabe für neue Einträge (children) als letzte Zeile im Feld. Lange Listen scrollen im Feld.
 * filter blendet Einträge aus, die den Text nicht enthalten (etwa der Text im Eingabefeld darunter).
 */
export function EntryList({ label, entries, onRemove, canRemove, extra, empty, filter, children, at = true }: {
  label?: ReactNode
  entries: string[]
  onRemove?: (entry: string) => void
  canRemove?: (entry: string) => boolean
  extra?: (entry: string) => ReactNode
  empty?: string
  filter?: string
  children?: ReactNode
  /** @-Zeichen vor jedem Eintrag (Adressen); false für andere Listen */
  at?: boolean
}) {
  const s = useStyles()
  const q = filter?.trim().toLowerCase()
  const shown = q ? entries.filter(e => e.toLowerCase().includes(q)) : entries
  const n = entries.length
  return (
    <div className={s.wrap}>
      {label && <div className={s.head}>
        <Text className={s.label}>{label}</Text>
        {n > 0 && <Text className={s.count}>{n === 1 ? t('1 Eintrag') : t('{n} Einträge', { n })}</Text>}
      </div>}
      <div className={s.box}>
        <div className={s.rows}>
          {n === 0 && <Text size={200} className={`${s.empty} ${children ? '' : s.last}`}>{empty ?? t('Noch keine.')}</Text>}
          {shown.map((e, i) => (
            <div key={e} className={`${s.row} ${!children && i === shown.length - 1 ? s.last : ''}`}>
              {at && <span className={s.at} aria-hidden>@</span>}
              <Text className={s.text} title={e}>{e}</Text>
              {extra?.(e)}
              {onRemove && (canRemove?.(e) ?? true) && <Button appearance="subtle" size="small" icon={<Dismiss16Regular />}
                aria-label={t('„{entry}“ entfernen', { entry: e })} title={t('Entfernen')} onClick={() => onRemove(e)} />}
            </div>
          ))}
        </div>
        {children && <div className={s.add}>{children}</div>}
      </div>
    </div>
  )
}
