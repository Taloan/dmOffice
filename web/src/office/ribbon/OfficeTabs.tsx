// [feature:officeribbon]
// Reiter des gemeinsamen Menübands in der Kopfzeile. Mit der Tastatur: Tab geht zum gewählten Reiter, Pfeiltasten, Pos1 und Ende wechseln.
import { makeStyles } from '@fluentui/react-components'
import { useEffect, useRef } from 'react'
import { t } from '../../i18n'
import { RibbonTabs } from '../../shell/Ribbon'
import { editable, type InText, keepText } from './focusBack.ts'

const useStyles = makeStyles({
  // In schmalen Fenstern enger, damit der Dateiname daneben lesbar bleibt
  tabs: { marginLeft: '12px', flexShrink: 0, '@media (max-width: 900px)': { marginLeft: '2px', '& [role=tablist]': { paddingLeft: '4px', paddingRight: '4px', gap: 0 }, '& [role=tab]': { paddingLeft: '6px', paddingRight: '6px' } } },
})

export function OfficeTabs({ tabs, value, onChange, inText = editable }: { /** Felder, in denen das Modul schreibt, wie bei OfficeRibbon */ inText?: InText; tabs: [string, string][]; value: string; onChange: (x: string) => void }) {
  const s = useStyles(), ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = ref.current?.querySelector('[role=tablist]')
    list?.setAttribute('aria-label', t('Menüband'))
    list?.querySelectorAll<HTMLElement>('[role=tab]').forEach(x => { x.tabIndex = x.getAttribute('aria-selected') === 'true' ? 0 : -1; x.style.whiteSpace = 'nowrap' })
  })
  const step = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex(x => x[0] === value), n = tabs.length
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null
    if (to === null || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault(); e.stopPropagation()
    onChange(tabs[to][0])
    ref.current?.querySelectorAll<HTMLElement>('[role=tab]')[to]?.focus()
  }
  // Mit der Maus gewechselt bleibt die Schreibmarke im Text. Ein Eingabefeld des Menübands verschwindet mit seinem Reiter und übernimmt vorher seinen Wert.
  return <div ref={ref} className={s.tabs} onMouseDown={keepText(inText)} onKeyDown={step}><RibbonTabs tabs={tabs} value={value} onChange={onChange} /></div>
}
// [/feature:officeribbon]
