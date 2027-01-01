// [feature:officeribbon]
// Einzelne Befehle aus fertig gezeichneten Gruppen heraussuchen. So bleibt jeder Befehl dort beschrieben, wo er schon steht (DmDocEditor.tsx,
// TableRibbon.tsx), und kommt nur an einen anderen Platz. Ohne Browser, damit Tests damit arbeiten können.
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import type { FluentIcon } from '@fluentui/react-icons'

/** Was ein Baustein (parts.tsx) beim Zeichnen bekommen hat */
export interface Note { label: string; icon?: FluentIcon; tone?: string | null; run?: () => void; on?: boolean; off?: boolean; items?: ReactNode; value?: string; set?: (c: string | null) => void }
export interface Found { label: string; el: ReactElement; note?: Note; /** Der Baustein steckt in einem Hinweis oder Ähnlichem: ein anderes Element an seine Stelle setzen */ into?: ReactElement }
type Props = { children?: ReactNode; label?: unknown }
/** Die einzelnen Befehle einer Gruppe, der Reihe nach; Reihen und Klammern werden aufgelöst */
export function commandsIn(node: ReactNode, note: (el: ReactElement) => Note | undefined): Found[] {
  if (Array.isArray(node)) return node.flatMap(x => commandsIn(x, note))
  if (!isValidElement<Props>(node)) return []
  const { props } = node
  if (node.type === Fragment || node.type === 'div' || node.type === 'span') return commandsIn(props.children, note)
  const n = note(node)
  if (n) return [{ label: n.label, el: node, note: n }]
  if (typeof props.label === 'string') return [{ label: props.label, el: node }]
  const inner = commandsIn(props.children, note)[0]
  return [{ label: inner?.label ?? '', el: node, ...(inner?.note && inner.el === props.children ? { note: inner.note, into: node } : {}) }]
}

/** Inhalt eines Reiters an seinen Trennern geteilt */
export function sections(node: ReactElement<{ children?: ReactNode }>, isRule: (x: ReactElement) => boolean): ReactNode[][] {
  const out: ReactNode[][] = [[]]
  for (const x of Children.toArray(node.props.children)) if (isValidElement(x) && isRule(x)) out.push([]); else out[out.length - 1].push(x)
  return out
}
// [/feature:officeribbon]
