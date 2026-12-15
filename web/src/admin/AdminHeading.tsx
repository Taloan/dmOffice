import { Dialog, Text, tokens } from '@fluentui/react-components'
import { Children, Fragment, cloneElement, createContext, isValidElement, useContext } from 'react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { featureOn } from '../api' // [feature:boxdepth]
import { RibbonActions } from '../shell/Ribbon'

/** Beschreibung eines Kastens direkt unter seiner Überschrift - gleiche Optik wie Section hint in den Einstellungen. */
export function CardHint({ children }: { children: ReactNode }) {
  return <Text style={{ color: tokens.colorNeutralForeground3 }}>{children}</Text>
}

/**
 * Ueberschrift eines Abschnitts in der Verwaltung - deutlich groesser als der Text darunter, mit Luft nach oben. hint: Beschreibung
 * des Kastens direkt unter der Überschrift. Jeder Kasten zeigt seine Überschrift, auch wenn sie dem Namen des Reiters gleicht.
 */
export function AdminHeading({ children, first, card, hint }: { children: ReactNode; first?: boolean; card?: boolean; hint?: ReactNode }) {
  const head = card
    ? <Text as="h3" size={400} weight="semibold" className="dm-card-title">{children}</Text>
    : <Text as="h3" size={500} weight="semibold" style={{ margin: first ? 0 : '18px 0 0' }}>{children}</Text>
  return hint ? <>{head}<CardHint>{hint}</CardHint></> : head
}

// [feature:boxdepth]
const boxed = () => featureOn('boxdepth')
// [feature:boxdepth:else]
// const boxed = () => false
// [/feature:boxdepth]

/** Steht der Inhalt schon in einem Kasten, kommt kein weiterer darum. */
const InCard = createContext(false)

/** Bausteine, die ihre Kästen selbst mitbringen: AdminCards legt keinen weiteren darum. */
export function ownCards<T>(component: T): T {
  ;(component as { ownCards?: boolean }).ownCards = true
  return component
}

type El = ReactElement<{ children?: ReactNode; first?: boolean; card?: boolean; hint?: ReactNode }>

function flatten(children: ReactNode, prefix: string, out: El[]) {
  for (const c of Children.toArray(children)) {
    if (typeof c === 'string' && !c.trim()) continue   // Leerzeichen zwischen den Abschnitten ergäbe einen leeren Kasten
    if (!isValidElement(c)) { out.push(<Fragment key={prefix + out.length}>{c}</Fragment>); continue }
    const e = c as El
    if (e.type === Fragment) flatten(e.props.children, prefix + e.key, out)
    else out.push(cloneElement(e, { key: prefix + e.key }))
  }
}

/**
 * Seite mit Abschnitten (Kennung boxdepth): jede AdminHeading beginnt einen Kasten, dessen Überschrift sie ist; ohne
 * Überschrift steht der ganze Inhalt in einem Kasten. Text vor der ersten Überschrift bleibt darüber stehen.
 */
export function AdminCards({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const nested = useContext(InCard)
  if (!boxed() || nested) return className || style ? <div className={className} style={style}>{children}</div> : <>{children}</>
  const flat: El[] = []
  flatten(children, '', flat)
  const groups: { key: string; head?: El; own?: boolean; items: El[] }[] = []
  const aside: El[] = []   // Menüband und Dialoge zeichnen woanders
  let open: (typeof groups)[number] | null = null
  for (const e of flat) {
    if (e.type === AdminHeading) groups.push(open = { key: String(e.key), head: e, items: [] })
    else if (e.type === RibbonActions || e.type === Dialog) aside.push(e)
    else if ((e.type as { ownCards?: boolean }).ownCards) { groups.push({ key: String(e.key), own: true, items: [e] }); open = null }
    else { if (!open) groups.push(open = { key: String(e.key), items: [] }); open.items.push(e) }
  }
  const headed = groups.some(g => g.head)
  const column: CSSProperties = { display: 'flex', flexDirection: 'column', gap: style?.gap ?? 12, minWidth: 0 }
  return <div className={className} style={{ ...column, ...style, maxWidth: undefined }}>
    {groups.map(g => {
      if (g.own) return g.items
      // Hinweise vor der ersten Überschrift: eigener Kasten ohne Titel
      if (!g.head && headed) return <div key={g.key} className="dm-card dm-card-section dm-card-bare" style={column}>
        <InCard.Provider value>{g.items}</InCard.Provider>
      </div>
      const bare = !g.head
      return <div key={g.key} className={'dm-card dm-card-section' + (bare ? ' dm-card-bare' : '')} style={column}>
        {!bare && cloneElement(g.head!, { card: true })}
        <InCard.Provider value>{g.items}</InCard.Provider>
      </div>
    })}
    {aside}
  </div>
}

/**
 * Ein Abschnitt als Kasten (Kennung boxdepth), für Seiten ohne eigenen Baustein dafür. Ohne die Kennung bleibt alles wie
 * zuvor: Überschrift und Inhalt stehen ohne Rahmen in der Seite.
 */
export function Box({ title, titleClass, hint, children }: { title?: ReactNode; titleClass?: string; hint?: ReactNode; children: ReactNode }) {
  const nested = useContext(InCard)
  const column: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }
  if (!boxed() || nested) return <>{title && <Text size={400} weight="semibold" className={titleClass}>{title}</Text>}{hint && <CardHint>{hint}</CardHint>}{children}</>
  return <div className={'dm-card dm-card-section' + (title ? '' : ' dm-card-bare')} style={column}>
    {title && <Text size={400} weight="semibold" className="dm-card-title">{title}</Text>}
    {hint && <CardHint>{hint}</CardHint>}
    <InCard.Provider value>{children}</InCard.Provider>
  </div>
}
