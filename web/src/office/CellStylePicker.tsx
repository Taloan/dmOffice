// [feature:tableformat]
// Zellvorlagen im Menüband: die ersten als Leiste, alle nach Gruppen in der aufgeklappten Auswahl.
import { StyleGuide24Regular } from '@fluentui/react-icons'
import { makeStyles } from '@fluentui/react-components'
import { t } from '../i18n'
import { type CellStyle, type CellStyleGroup, cellStyleOf, stylesOf } from './cellStyles.ts'
import { Heading, Strip, Tile } from './Gallery'
import { INK, lineOf } from './cellLook.ts' // [feature:cellformat]
import type { Line, Style } from './table.ts'
import { family, type GridControl } from './TableGrid'
import { useTones } from './tones.ts'

const useStyles = makeStyles({
  tile: { textAlign: 'left', whiteSpace: 'nowrap', textOverflow: 'ellipsis', padding: '0 6px', width: '100%', height: '30px', lineHeight: '18px', fontSize: '12px' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: '6px', '@media (max-width: 640px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', '& [data-tile]': { height: '44px' } } },
})
// [feature:cellformat]
const line = (n: Line | undefined) => n ? `${lineOf(n).w}px ${lineOf(n).css} ${INK}` : undefined, wide = (n: Line | undefined) => n ? lineOf(n).w : 0
// [feature:cellformat:else]
// const line = (w: Line | undefined) => w ? `${w}px solid #1b1b1b` : undefined, wide = (w: Line | undefined) => w ?? 0
// [/feature:cellformat]
/** Schrift und Farben der Vorlage; große Überschriften passen in die Kachel */
const look = (s: Style): React.CSSProperties => ({ color: s.c, backgroundColor: s.bg, fontWeight: s.b ? 700 : undefined, fontStyle: s.i ? 'italic' : undefined, textDecoration: s.u || s.st ? `${s.u ? 'underline' : ''} ${s.st ? 'line-through' : ''}` : undefined, fontFamily: s.ff ? family(s) : undefined, fontSize: s.fs ? Math.min(15, Math.max(11, Math.round(s.fs * 1.1))) : undefined, borderTop: line(s.bt), borderRight: line(s.br), borderBottom: line(s.bb), borderLeft: line(s.bl),
  // Der Name behält neben und zwischen den Linien immer gleich viel Platz
  paddingLeft: 6 - wide(s.bl), paddingRight: 6 - wide(s.br) })
const title = (g: CellStyleGroup) => ({ state: t('Gut, Schlecht und Neutral'), data: t('Daten und Modell'), title: t('Titel und Überschriften'), theme: t('Zellenformate mit Designs'), number: t('Zahlenformat'), own: t('Aus dieser Datei') })[g]

export function CellStylePicker({ g }: { g: GridControl }) {
  const s = useStyles(), tone = useTones(), all = stylesOf(g.table), now = cellStyleOf(g.table, g.style)?.id
  const name = (x: CellStyle) => x.group === 'own' ? x.name : t('cellstyle|' + x.name), use = (x: CellStyle) => g.act(() => g.tabs.cellStyle(x))()
  const tile = (x: CellStyle, run: () => void) => <Tile key={x.id} label={name(x)} on={x.id === now} className={s.tile} style={look(x.s)} onClick={run}>{name(x)}</Tile>
  // Mit Platz für viele Spalten stehen auch Titel in der Leiste
  return <Strip title={t('Zellvorlagen')} icon={<StyleGuide24Regular style={{ color: tone.color }} />} tile={108} cols={[3, 4, 5, 6, 7, 8]} width={760} onClosed={g.focusGrid} tiles={n => all.slice(0, 2 * n).map(x => tile(x, () => use(x)))}>
    {close => (['own', 'state', 'data', 'title', 'theme', 'number'] as const).map(k => { const l = all.filter(x => x.group === k); return l.length > 0 && <div key={k}><Heading>{title(k)}</Heading><div className={s.grid}>{l.map(x => tile(x, () => close(() => use(x))))}</div></div> })}
  </Strip>
}
// [/feature:tableformat]
