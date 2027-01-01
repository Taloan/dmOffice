// Am Ende der Eingabezeile, an festem Platz: die Formel der Ausgangsdatei, wenn die Zelle nur deren letztes Ergebnis enthält, oder die Formel,
// aus der sich der Wert einer Zelle im Überlauf ergibt. Antippen zeigt sie ganz.
import { Button, Popover, PopoverSurface, PopoverTrigger, Text, makeStyles, tokens } from '@fluentui/react-components'
import { lang, t } from '../i18n'
import { sourceText, toLocal } from './formula.ts'
import type { GridControl } from './TableGrid'
import { readPlace } from './grid.ts'

const useStyles = makeStyles({
  chip: { position: 'absolute', right: '2px', top: '2px', height: '26px', minWidth: 0, maxWidth: '55%', padding: '0 8px', fontWeight: 400, fontSize: '12px', color: tokens.colorNeutralForeground3, backgroundColor: tokens.colorNeutralBackground3 },
  text: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  box: { maxWidth: 'min(560px, calc(100vw - 32px))', display: 'flex', flexDirection: 'column', gap: '8px', boxSizing: 'border-box' },
  full: { fontFamily: tokens.fontFamilyMonospace, fontSize: '13px', lineHeight: '20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '40vh', overflowY: 'auto', userSelect: 'text' },
})
export function FormulaOrigin({ g }: { g: GridControl }) {
  const s = useStyles(), { sheet, sel, edit } = g
  if (edit) return null
  const o = g.origin(sel.a)
  if (!o) return null
  const formula = o.x ? sourceText(o.x, lang) : '=' + toLocal(sheet.cells[o.owner!]?.f ?? '', lang), title = o.x ? t('Formel der Ausgangsdatei') : t('Ergebnis der Formel in {cell}', { cell: o.owner! })
  return <Popover withArrow positioning="below-end">
    <PopoverTrigger disableButtonEnhancement><Button data-origin="" appearance="subtle" className={s.chip} title={title + '\n' + formula} onMouseDown={e => e.preventDefault()}><span className={s.text}>{o.x ? formula : `${o.owner}: ${formula}`}</span></Button></PopoverTrigger>
    <PopoverSurface className={s.box}>
      <Text weight="semibold">{title}</Text>
      <div className={s.full}>{formula}</div>
      {o.owner && <Button size="small" style={{ alignSelf: 'flex-start' }} onClick={() => { const x = readPlace(o.owner!); if (x) { g.select(x, x.a); g.focusGrid() } }}>{t('Zu {cell}', { cell: o.owner })}</Button>}
    </PopoverSurface>
  </Popover>
}
