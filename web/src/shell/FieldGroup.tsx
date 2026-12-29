import { FieldContextProvider, useFieldControlProps_unstable } from '@fluentui/react-components'
import type { CSSProperties, ReactNode } from 'react'

/**
 * Mehrere Bedienelemente in einem Field, etwa eine Reihe Kontrollkästchen. Field gibt sonst jedem darin dieselbe Kennung: Ein Klick auf
 * die Beschriftung eines Kästchens schaltet dann immer das erste. Hier trägt die Gruppe die Kennung samt Beschriftung und Hinweis,
 * jedes Element darin bekommt seine eigene.
 */
export function FieldGroup({ className, style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) {
  const f = useFieldControlProps_unstable({} as { id?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string })
  return (
    <div role="group" id={f.id} aria-labelledby={f['aria-labelledby']} aria-describedby={f['aria-describedby']} className={className} style={style}>
      <FieldContextProvider value={undefined}>{children}</FieldContextProvider>
    </div>
  )
}
