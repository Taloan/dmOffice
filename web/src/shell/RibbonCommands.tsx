import { Fragment as ReactFragment, createContext } from 'react'

export type RibbonCommand = { id: string; label: string; node: React.ReactNode; more?: boolean; group?: number; previousLabels?: string[] }
export const InRibbonMenu = createContext(false)

export function RibbonCommandGroup({ commands, more, divider, menuDivider }: {
  commands: RibbonCommand[]
  more: (items: React.ReactNode) => React.ReactNode
  divider: React.ReactNode
  menuDivider: React.ReactNode
}) {
  return <>{renderRibbonCommands(commands.filter(c => !c.more), divider)}{more(renderRibbonCommands(commands.filter(c => c.more), menuDivider))}</>
}

export function renderRibbonCommands(commands: RibbonCommand[], divider?: React.ReactNode) {
  return commands.map((c, i) => <ReactFragment key={c.id}>
    {i > 0 && commands[i - 1].group !== c.group && divider}{c.node}
  </ReactFragment>)
}
