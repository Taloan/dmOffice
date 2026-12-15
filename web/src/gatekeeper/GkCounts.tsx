// GateKeeper: Zähler „Heute / 30 Tage“ für Einstellungen → GateKeeper und die Verwaltung (gleicher Aufbau).
import { Text, makeStyles, tokens } from '@fluentui/react-components'
import { fmtSize } from '../api'
import { t } from '../i18n'
import { AdminTable } from '../admin/AdminTable'
import { type GkCounts, fmtNum } from './model'

const useStyles = makeStyles({
  num: { fontVariantNumeric: 'tabular-nums' },
  hint: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, maxWidth: '640px' },
})

/** Zähler zweier Zeiträume; people (nur Verwaltung): Benutzer mit Verkehr heute bzw. im Zeitraum. */
export function GkCountsTable({ today, month, people }: { today: GkCounts; month: GkCounts; people?: [number, number] }) {
  const s = useStyles()
  const row = (label: string, f: (c: GkCounts) => string) => ({ label, today: f(today), month: f(month) })
  const rows = [
    ...(people ? [{ label: t('gk|Benutzer'), today: fmtNum(people[0]), month: fmtNum(people[1]) }] : []),
    row(t('Verbindungen'), c => fmtNum(c.connections)),
    row(t('DNS-Anfragen'), c => fmtNum(c.dns)),
    row(t('gk|Gesperrt'), c => fmtNum(c.blocked)),
    row(t('Datenverkehr'), c => fmtSize(c.traffic ?? 0)),
    row(t('Eingespart (geschätzt)'), c => fmtSize(c.saved ?? 0)),
  ]
  return (
    <>
      <AdminTable<typeof rows[number]> id="gatekeeper.counts" rows={rows} rowKey={r => r.label} cols={[
        { key: 'label', label: () => t('Zähler'), width: 0, fixed: true, render: r => r.label },
        { key: 'today', label: () => t('Heute'), width: 110, render: r => <span className={s.num}>{r.today}</span> },
        { key: 'month', label: () => t('30 Tage'), width: 110, render: r => <span className={s.num}>{r.month}</span> },
      ]} />
      <Text as="p" className={s.hint}>{t('Eingespart: gesperrte Anfragen mal der mittleren Größe einer Verbindung (Median) im selben Zeitraum.')}</Text>
    </>
  )
}
