// Die eine Stelle für das Aussehen und das Verhalten aller Tabellen. Jede Tabelle im Programm steht in einem TableFrame
// (AdminTable und Grid bringen ihn mit) und öffnet Einträge über rowEvents bzw. onRowOpen. tests/tables.test.ts prüft das.
import { mergeClasses } from '@fluentui/react-components'
import React, { forwardRef } from 'react'
import { dblOpen } from './rowOpen'

/**
 * Rahmen jeder Tabelle: Rand, Schatten, getönter Tabellenkopf (Werte: .dm-table in global.css).
 * empty: Hinweis unter dem Tabellenkopf, solange es keine Einträge gibt – der Kopf bleibt immer stehen.
 * scroll=false: für Listen, deren umgebende Seite selbst waagerecht rollt (der Kopf kann dort stehen bleiben).
 * inset: Abstand zum Rand, wenn die Tabelle den ganzen Bereich füllt.
 */
export const TableFrame = forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & {
  empty?: React.ReactNode; scroll?: boolean; inset?: boolean
}>(({ empty, scroll = true, inset, className, children, ...rest }, ref) => (
  <div ref={ref} className={mergeClasses('dm-table', !scroll && 'dm-table-wide', inset && 'dm-table-inset', className)} {...rest}>
    {children}
    {empty ? <div className="dm-empty">{empty}</div> : null}
  </div>
))

/**
 * Ereignisse einer Zeile: Klick wählt aus, Doppelklick öffnet. Auf Geräten mit Fingerbedienung (touch) öffnet schon das Antippen.
 * Bedienelemente in der Zeile bleiben für sich.
 */
export function rowEvents({ select, open, touch }: { select?: (e: React.MouseEvent<HTMLElement>) => void; open: () => void; touch: boolean }) {
  if (touch) return { onClick: open }
  return { onClick: select, ...dblOpen(open) }
}
