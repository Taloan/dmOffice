// Kopfzeile einer Listenseite wie im DMS: Seitenname (bzw. Baumpfad) als Überschrift, Anzahl daneben, Suche rechts.
// Gemeinsamer Baustein für alle Listenseiten, damit Überschrift und Suche überall gleich aussehen und gleich sitzen.
import { Button, Input, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { Dismiss20Regular, Search20Regular } from '@fluentui/react-icons'
import { t } from '../i18n'

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, flexWrap: 'wrap' },
  title: { fontSize: '20px', fontWeight: 600, flex: 1, minWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '6px' },
  count: { color: tokens.colorNeutralForeground3, marginLeft: '2px', fontWeight: 400 },
  search: { width: '280px', maxWidth: '100%', '@media (max-width: 767px)': { width: 'auto', flex: '1 1 100%' } },
})

export function ListHead({ title, icon, count, search, className }: {
  title: React.ReactNode
  icon?: React.ReactNode
  /** Anzahl der angezeigten Einträge; leer bei 0 oder während des Ladens */
  count?: number | null
  search?: { value: string; onChange: (v: string) => void; placeholder: string; inputRef?: React.Ref<HTMLInputElement> }
  className?: string
}) {
  const s = useStyles()
  return <div className={mergeClasses(s.head, className)}>
    <span className={s.title}>{icon}{title}{count ? <Text className={s.count}>{count}</Text> : null}</span>
    {search && <Input input={{ ref: search.inputRef }} className={s.search} contentBefore={<Search20Regular />} placeholder={search.placeholder} aria-label={search.placeholder}
      value={search.value} onChange={(_, d) => search.onChange(d.value)}
      contentAfter={search.value ? <Button appearance="transparent" size="small" icon={<Dismiss20Regular />} aria-label={t('Suche leeren')} onClick={() => search.onChange('')} /> : undefined} />}
  </div>
}
