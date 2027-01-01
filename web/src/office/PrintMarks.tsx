// [feature:officeprint]
// Reiter „Layout“ der Tabelle: Umbrüche, Druckbereich und Drucktitel aus der Auswahl. Gerechnet wird in outline.ts, hier stehen nur die Menüs und die Linien im Raster.
import { MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, tokens } from '@fluentui/react-components'
import { colName } from './formula.ts'
import { t } from '../i18n'
import { boxName } from './grid.ts'
import { areaStep, breakStep, type Marked, noBreaks, type PrintStep, titleStep } from './outline.ts'
import { setupOf } from './printPlan.ts'
import { MAX_COLS, MAX_ROWS, type Op, type Sheet } from './table.ts'

export interface MarksProps { sheet: Sheet; box: Marked; whole?: 'row' | 'col' | 'all'; run: (ops: Op[]) => void }
const entry = (label: string, step: PrintStep | null, run: MarksProps['run'], off = false) => <MenuItem disabled={off || !step} onClick={() => { if (step) run([step]) }}>{label}</MenuItem>
const nameOf = ([r1, c1, r2, c2]: [number, number, number, number]) => { const b = { r1, c1, r2, c2 }; return r1 === 0 && r2 === MAX_ROWS - 1 ? boxName(b, 'col') : c1 === 0 && c2 === MAX_COLS - 1 ? boxName(b, 'row') : boxName(b) }

export function BreakItems({ sheet, box, whole, run }: MarksProps) {
  const { scale } = setupOf(sheet.print), dead = scale.k === 'fit' && scale.h > 0 ? t('Der Maßstab passt das Blatt an Seiten an. Eigene Umbrüche wirken dabei nicht.') : scale.k === 'fit' && scale.w > 0 ? t('Der Maßstab passt das Blatt an die Seitenbreite an. Es wirken nur Umbrüche zwischen Zeilen.') : ''
  return <MenuGroup>
    <MenuGroupHeader style={{ height: 'auto', maxWidth: 300 }}>{dead || (whole === 'row' ? t('Über der markierten Zeile') : whole === 'col' ? t('Links neben der markierten Spalte') : t('Über und links neben der markierten Zelle'))}</MenuGroupHeader>
    {entry(t('Umbruch einfügen'), breakStep(sheet, box, whole, true), run)}
    {entry(t('Umbruch entfernen'), breakStep(sheet, box, whole, false), run)}
    <MenuDivider />
    {entry(t('Alle Umbrüche zurücksetzen'), noBreaks(sheet), run)}
  </MenuGroup>
}
export function AreaItems({ sheet, box, whole, run }: MarksProps) {
  const now = sheet.print?.area, one = !whole && box.r1 === box.r2 && box.c1 === box.c2
  return <MenuGroup>
    <MenuGroupHeader style={{ height: 'auto', maxWidth: 300 }}>{now ? t('Druckbereich: {area}', { area: now.slice(0, 5).map(nameOf).join(', ') + (now.length > 5 ? ' …' : '') }) : one ? t('Erst den Bereich markieren') : t('Bisher wird alles gedruckt')}</MenuGroupHeader>
    {entry(t('Auswahl als Druckbereich festlegen'), areaStep(sheet, box), run, one)}
    {entry(t('Druckbereich aufheben'), areaStep(sheet, null), run)}
  </MenuGroup>
}
export function TitleItems({ sheet, box, whole, run }: MarksProps) {
  const { rows, cols } = sheet.print ?? {}
  return <MenuGroup>
    <MenuGroupHeader style={{ height: 'auto', maxWidth: 300 }}>{rows || cols ? t('Auf jeder Seite: {what}', { what: [...(rows ? [`${rows[0] + 1}:${rows[1] + 1}`] : []), ...(cols ? [`${colName(cols[0])}:${colName(cols[1])}`] : [])].join(', ') }) : t('Auf jeder Seite wiederholen')}</MenuGroupHeader>
    {entry(t('Markierte Zeilen oben wiederholen'), titleStep(sheet, 'row', box), run, whole === 'col' || whole === 'all')}
    {entry(t('Markierte Spalten links wiederholen'), titleStep(sheet, 'col', box), run, whole === 'row' || whole === 'all')}
    <MenuDivider />
    {entry(t('Zeilen nicht mehr wiederholen'), titleStep(sheet, 'row', null), run)}
    {entry(t('Spalten nicht mehr wiederholen'), titleStep(sheet, 'col', null), run)}
  </MenuGroup>
}
/** Eigene Umbrüche in einem Ausschnitt des Rasters: feine Linie auf dem Gitterstrich davor. x, y: linke und obere Kante einer Spalte oder Zeile */
export function BreakLines({ sheet, r0, r1, c0, c1, x, y }: { sheet: Sheet; r0: number; r1: number; c0: number; c1: number; x: (c: number) => number; y: (r: number) => number }) {
  const p = sheet.print, line = `1px dashed ${tokens.colorBrandForeground1}`, base = { position: 'absolute', pointerEvents: 'none' } as const
  return <>
    {p?.rowBreaks?.filter(b => b > r0 && b <= r1 + 1).map(b => <div key={'r' + b} data-break="" style={{ ...base, left: x(c0), width: x(c1 + 1) - x(c0), top: y(b) - 1, borderTop: line }} />)}
    {p?.colBreaks?.filter(b => b > c0 && b <= c1 + 1).map(b => <div key={'c' + b} data-break="" style={{ ...base, top: y(r0), height: y(r1 + 1) - y(r0), left: x(b) - 1, borderLeft: line }} />)}
  </>
}
// [/feature:officeprint]
