// Fotoauswahl nach Tagen (Kennung pickdays, 2.4): Tagesabschnitte mit Überschrift, die beim Scrollen oben stehen bleibt.
import { makeStyles, tokens } from '@fluentui/react-components'
import { ReactNode, useLayoutEffect, useRef } from 'react'
import { locale, t } from '../i18n'
import { DayGroup, dayLabel } from './dayKeys'

const useStyles = makeStyles({
  scroller: { marginTop: '10px', maxHeight: 'calc(100vh - 320px)', minHeight: '240px', overflowY: 'auto' },
  head: {
    position: 'sticky', top: 0, zIndex: 1, padding: '6px 2px', fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300,
    backgroundColor: tokens.colorNeutralBackground1, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '4px', padding: '4px 0 8px' },
})

export function DayGroups<T>({ groups, withYear, scrollTo, render }: {
  groups: DayGroup<T>[]; withYear: boolean; scrollTo?: string | null; render: (i: T) => ReactNode
}) {
  const s = useStyles()
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    const sec = scrollTo ? el?.querySelector<HTMLElement>(`[data-day="${scrollTo}"]`) : null
    if (el && sec) el.scrollTop += sec.getBoundingClientRect().top - el.getBoundingClientRect().top
  }, [scrollTo, groups])
  return (
    <div ref={box} className={s.scroller}>
      {groups.map(g => (
        <section key={g.key} data-day={g.key}>
          <div className={s.head}>{g.key ? dayLabel(g.key, locale, withYear) : t('Ohne Aufnahmedatum')}</div>
          <div className={s.grid}>{g.items.map(render)}</div>
        </section>
      ))}
    </div>
  )
}
