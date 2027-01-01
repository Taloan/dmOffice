// Auswahl aller Funktionen: oben die häufigsten, darunter nach Themen, mit Suche. Eingesetzt wird an der Schreibmarke oder in die markierte Zelle.
import { Popover, PopoverSurface, PopoverTrigger, SearchBox, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { useEffect, useMemo, useRef, useState } from 'react'
import { lang, t } from '../i18n'
import { findFunctions } from './callHint.ts'
import { functionName } from './formula.ts'
import { COMMON, FUNCTION_HELP, type Topic, TOPICS } from './functionHelp.ts'
import { useTones } from './tones.ts'

const useStyles = makeStyles({
  surface: { width: 'min(420px, calc(100vw - 24px))', boxSizing: 'border-box', padding: '12px 4px 4px 12px', display: 'flex', flexDirection: 'column', gap: '10px' },
  search: { width: 'calc(100% - 8px)', maxWidth: 'none' },
  list: { height: 'min(400px, 52vh)', overflowY: 'auto', paddingRight: '6px' },
  head: { position: 'sticky', top: 0, zIndex: 1, padding: '8px 8px 4px', fontSize: '12px', fontWeight: 600, color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground1 },
  row: { display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'none', color: 'inherit', font: 'inherit', padding: '7px 8px', borderRadius: tokens.borderRadiusLarge, cursor: 'pointer', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  on: { backgroundColor: tokens.colorNeutralBackground1Selected },
  sign: { fontSize: '13px', overflowWrap: 'anywhere' },
  args: { color: tokens.colorNeutralForeground2 },
  text: { display: 'block', fontSize: '12px', lineHeight: '16px', color: tokens.colorNeutralForeground2, marginTop: '1px' },
})
export const argSep = () => lang === 'de' ? '; ' : ', '

/** onPick: englischer Name; onOpen: bevor der Fokus ins Suchfeld geht */
export function FunctionPicker({ children, onOpen, onPick, onClosed }: { children: React.ReactElement; onOpen: () => void; onPick: (fn: string) => void; onClosed: () => void }) {
  const [open, setOpen] = useState(false), picked = useRef(false)
  return <Popover open={open} trapFocus positioning={{ position: 'below', align: 'start', overflowBoundaryPadding: 8 }} onOpenChange={(_, d) => { if (d.open) { picked.current = false; onOpen() } setOpen(d.open); if (!d.open && !picked.current) setTimeout(onClosed) }}>
    <PopoverTrigger disableButtonEnhancement>{children}</PopoverTrigger>
    <PopoverSurface style={{ padding: 0, borderRadius: tokens.borderRadiusXLarge }} aria-label={t('table|Funktionen')}><List onPick={fn => { picked.current = true; setOpen(false); setTimeout(() => onPick(fn)) }} /></PopoverSurface>
  </Popover>
}
function List({ onPick }: { onPick: (fn: string) => void }) {
  const s = useStyles(), tone = useTones(), [query, setQuery] = useState(''), [now, setNow] = useState(0), box = useRef<HTMLDivElement>(null)
  const groups = useMemo((): [string, string[]][] => {
    const all = findFunctions(query, lang)
    return query.trim() ? [['', all]] : [[t('table|Häufig'), COMMON], ...(Object.keys(TOPICS) as Topic[]).map(k => [TOPICS[k][lang], all.filter(f => FUNCTION_HELP[f].topic === k)] as [string, string[]])]
  }, [query])
  const flat = groups.flatMap(x => x[1])
  useEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [now])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation()
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) { e.preventDefault(); setNow(n => Math.max(0, Math.min(flat.length - 1, n + step))) }
    else if (e.key === 'Enter' && flat[now]) { e.preventDefault(); onPick(flat[now]) }
  }
  let i = -1
  return <div className={s.surface} onKeyDown={onKey}>
    <SearchBox className={s.search} placeholder={t('Funktion suchen')} aria-label={t('Funktion suchen')} value={query} onChange={(_, d) => { setQuery(d.value); setNow(0); box.current?.scrollTo(0, 0) }} />
    <div ref={box} className={s.list} role="listbox" aria-label={t('table|Funktionen')}>
      {groups.map(([title, list]) => list.length > 0 && <div key={title}>
        {title && <div className={s.head}>{title}</div>}
        {list.map(fn => { i++; const n = i, h = FUNCTION_HELP[fn]; return (
          <button key={fn} type="button" role="option" aria-selected={n === now} tabIndex={-1} className={mergeClasses(s.row, n === now && s.on)} onClick={() => onPick(fn)}>
            <span className={s.sign}><b style={{ color: tone.calc }}>{functionName(fn, lang)}</b><span className={s.args}>({h.args[lang].join(argSep())})</span></span>
            <span className={s.text}>{h.text[lang]}</span>
          </button>) })}
      </div>)}
      {!flat.length && <Text style={{ display: 'block', padding: 12 }}>{t('Keine Funktion gefunden')}</Text>}
    </div>
  </div>
}
