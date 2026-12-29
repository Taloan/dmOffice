// Anhänge als Marken zum Wechseln in der Anhang-Vorschau; der gezeigte ist hervorgehoben.
import { Button } from '@fluentui/react-components'
import { Attach16Regular } from '@fluentui/react-icons'
import { Att } from './AttActions'
import { PANE_EDGE } from './PaneNotice'

export function AttChips({ attachments, current, onPick, onContext }: { attachments: Att[]; current: number; onPick: (a: Att) => void; onContext?: (e: React.MouseEvent, a: Att) => void }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: `0 ${PANE_EDGE} 8px`, flexShrink: 0 }}>
      {attachments.map(a => (
        <Button key={a.index} size="small" shape="circular" appearance={a.index === current ? 'primary' : 'secondary'} icon={<Attach16Regular />}
          aria-pressed={a.index === current} title={a.name} onContextMenu={onContext ? e => onContext(e, a) : undefined} onClick={() => { if (a.index !== current) onPick(a) }}
          style={{ maxWidth: '100%', minWidth: 0, fontWeight: 400 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>{a.name}</span>
        </Button>
      ))}
    </div>
  )
}
