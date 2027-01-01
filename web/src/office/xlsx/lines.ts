// [feature:cellformat]
// Linien zwischen Excel und der Tabelle
import { LINES, lineOf } from '../cellLook.ts'
import { cellFormats, type Line } from '../table.ts'

const NAMED = new Map(LINES.map(x => [x.name, x.n]))
export const lineNamed = (style: string | undefined): Line | undefined => style && style !== 'none' ? NAMED.get(style) ?? 1 : undefined
/** Kante für styles.xml; auto: Farbe, wenn keine angegeben ist */
export function lineXml(tag: string, n: Line | undefined, color: string | undefined, auto: string): string {
  return n ? `<${tag} style="${cellFormats.on ? lineOf(n).name : n > 1 ? 'medium' : 'thin'}"><color ${color ? `rgb="FF${color.slice(1).toUpperCase()}"` : auto}/></${tag}>` : ''
}
// [/feature:cellformat]
