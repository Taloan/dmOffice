// [feature:notefolderlabel]
import { makeStyles, tokens } from '@fluentui/react-components'
import { Folder16Regular } from '@fluentui/react-icons'
import { t } from '../i18n'

const useStyles = makeStyles({
  chip: {
    display: 'inline-flex', alignItems: 'center', gap: '3px', maxWidth: '100%', verticalAlign: 'bottom', cursor: 'pointer', borderRadius: tokens.borderRadiusSmall,
    color: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    ':hover': { color: tokens.colorBrandForeground1, textDecorationLine: 'underline' },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  icon: { width: '12px', height: '12px', flexShrink: 0 },
})

/** Ordner einer Notiz, klein auf der Karte oder im Kopf der Notiz; ein Klick öffnet den Ordner. */
export function FolderChip({ name, onOpen, size = 'small' }: { name: string; onOpen: () => void; size?: 'small' | 'medium' }) {
  const s = useStyles()
  return (
    <span role="link" tabIndex={0} className={s.chip} title={t('Ordner „{name}“ öffnen', { name })} data-folder-chip
      style={size === 'medium' ? { fontSize: tokens.fontSizeBase200 } : undefined}
      onClick={e => { e.stopPropagation(); onOpen() }} onMouseDown={e => e.stopPropagation()} draggable={false}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpen() } }}>
      <Folder16Regular className={s.icon} />{name}
    </span>
  )
}
// [/feature:notefolderlabel]
