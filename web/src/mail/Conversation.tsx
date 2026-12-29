// Ansicht „Als Unterhaltungen“ (Kennung mailthreads): die Mails einer Unterhaltung untereinander im Lesebereich
import { Button, Menu, MenuPopover, MenuTrigger, Tooltip } from '@fluentui/react-components' // [feature:mailconvactions]
import { ArrowForward16Regular, ArrowReply16Regular, ArrowReplyAll16Regular, MoreHorizontal16Regular } from '@fluentui/react-icons' // [feature:mailconvactions]
import { Avatar, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { ChevronDown16Regular, ChevronRight16Regular } from '@fluentui/react-icons'
import { ReactNode, useEffect, useState } from 'react'
import { addrText, Folder, MailItem } from '../api'
import { fmtDate } from '../shell/hooks'
import { t } from '../i18n'
import { folderLabel } from './FolderPane'
import { PANE_EDGE } from './PaneNotice'

const useStyles = makeStyles({
  root: { flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 0 16px', backgroundColor: tokens.colorNeutralBackground2 },
  title: { padding: `4px ${PANE_EDGE}`, display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' },
  subject: { fontSize: '20px', fontWeight: 600, lineHeight: '26px', wordBreak: 'break-word' },
  muted: { color: tokens.colorNeutralForeground3, fontSize: '12px' },
  card: { margin: `0 ${PANE_EDGE}`, borderRadius: tokens.borderRadiusXLarge, border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1, overflow: 'hidden', flexShrink: 0 },
  current: { border: `1px solid ${tokens.colorBrandStroke1}` },
  bar: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', cursor: 'pointer', minWidth: 0, background: 'none', border: 'none',
    width: '100%', textAlign: 'left', color: 'inherit', font: 'inherit', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  // [feature:mailconvactions]
  // Kopfzeile einer aufgeklappten Mail: der Knopf zum Zuklappen und daneben die kleinen Knöpfe (nie ineinander verschachtelt)
  barRow: { display: 'flex', alignItems: 'center', minWidth: 0 },
  barMain: { flex: 1, minWidth: 0, width: 'auto', '& > svg': { flexShrink: 0 } },
  // Schmal: neben den Knöpfen hat der Name Vorrang vor dem Ordner
  chipOpen: { '@media (max-width: 600px)': { display: 'none' } },
  tools: { display: 'flex', alignItems: 'center', flexShrink: 0, gap: '2px', paddingRight: '8px' },
  // [/feature:mailconvactions]
  who: { fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flexShrink: 1, minWidth: 0 },
  preview: { flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: tokens.colorNeutralForeground3, fontSize: '13px' },
  chip: { fontSize: '11px', padding: '0 6px', borderRadius: '8px', backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground2, whiteSpace: 'nowrap', flexShrink: 0 },
  date: { fontSize: '12px', color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap', flexShrink: 0 },
  unread: { fontWeight: 700 },
})

interface Props {
  /** Die gewählte Zeile der Liste */
  head: MailItem
  /** Alle Mails der Unterhaltung, neueste zuerst (mit der gewählten) */
  items: MailItem[]
  folders: Record<string, Folder[]>
  /** Inhalt einer aufgeklappten Mail (Lesebereich ohne eigene Bildlaufleiste) */
  render: (m: MailItem) => ReactNode
  /** Rechtsklick auf die Zeile einer Mail: Menü zum Absender */
  onSender?: (e: React.MouseEvent, m: MailItem) => void
  // [feature:mailconvactions]
  /** Aktive Mail der Unterhaltung (umrandet); ohne: die gewählte */
  activeId?: number
  /** Eine Karte wurde angeklickt, aufgeklappt oder bedient: sie ist jetzt die aktive Mail */
  onActivate?: (id: number) => void
  /** Kleine Knöpfe in der Kopfzeile aufgeklappter Mails; ohne: keine */
  tools?: {
    /** Antworten und Weiterleiten möglich (nicht bei Entwürfen und gesperrten Junk-Mails) */
    canReply: (m: MailItem) => boolean
    onReply: (m: MailItem, all: boolean) => void
    onForward: (m: MailItem) => void
    /** Inhalt des Menüs „Mehr“ für genau diese Mail */
    menu: (m: MailItem, close: () => void) => ReactNode
  }
  // [/feature:mailconvactions]
}

// [feature:mailconvactions]
/** Menü „Mehr“ einer Karte: der Inhalt entsteht erst beim Öffnen; geöffnet macht es die Karte zur aktiven Mail */
function CardMenu({ onOpen, children }: { onOpen: () => void; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Menu open={open} positioning={{ autoSize: 'height', position: 'below', align: 'end' }} onOpenChange={(_, d) => { setOpen(d.open); if (d.open) onOpen() }}>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('Mehr')} relationship="label"><Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} /></Tooltip>
      </MenuTrigger>
      <MenuPopover style={{ overflowY: 'auto' }}>{open && children(() => setOpen(false))}</MenuPopover>
    </Menu>
  )
}
// [/feature:mailconvactions]

export function ConversationPane({ head, items, folders, render, onSender,
  activeId, onActivate, tools, // [feature:mailconvactions]
}: Props) {
  const s = useStyles()
  // Aufgeklappt: die gewählte, die neueste und die ungelesenen
  const [open, setOpen] = useState<Set<number>>(new Set())
  useEffect(() => {
    setOpen(new Set([head.id, ...(items[0] ? [items[0].id] : []), ...items.filter(i => !i.seen).map(i => i.id)]))
  }, [head.threadKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // [feature:mailconvactions]
  const marked = activeId ?? head.id
  // [feature:mailconvactions:else]
  // const marked = head.id
  // [/feature:mailconvactions]
  const toggle = (id: number) => setOpen(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  return (
    <div className={s.root}>
      <div className={s.title}>
        <span className={s.subject}>{head.subject || t('(ohne Betreff)')}</span>
        <Text className={s.muted}>{t('{n} Mails in dieser Unterhaltung', { n: items.length })}</Text>
      </div>
      {items.map(m => {
        const isOpen = open.has(m.id)
        const folder = folders[m.account]?.find(f => f.path === m.folder)
        const who = addrText(m.from) || m.from?.address || '?'
        return (
          <div key={m.id} className={mergeClasses(s.card, m.id === marked && s.current)}
            data-mail-id={m.id} // [feature:mailconvactions]
            onClickCapture={onActivate ? () => onActivate(m.id) : undefined} // [feature:mailconvactions]
          >
            {/* [feature:mailconvactions] */}
            <div className={s.barRow}>
              <button type="button" className={mergeClasses(s.bar, s.barMain)} aria-expanded={isOpen} onClick={() => toggle(m.id)}
                onContextMenu={onSender && m.from?.address ? e => onSender(e, m) : undefined}>
                {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                <Avatar name={who} size={24} color="colorful" />
                <span className={mergeClasses(s.who, !m.seen && s.unread)}>{who}</span>
                <span className={s.preview}>{isOpen ? '' : m.preview}</span>
                {m.folder !== head.folder && folder && <span className={mergeClasses(s.chip, isOpen && s.chipOpen)}>{folderLabel(folder)}</span>}
                <span className={s.date}>{fmtDate(m.date)}</span>
              </button>
              {isOpen && tools && (
                <div className={s.tools}>
                  {[
                    { label: t('Antworten'), icon: <ArrowReply16Regular />, run: () => tools.onReply(m, false) },
                    { label: t('Allen antworten'), icon: <ArrowReplyAll16Regular />, run: () => tools.onReply(m, true) },
                    { label: t('Weiterleiten'), icon: <ArrowForward16Regular />, run: () => tools.onForward(m) },
                  ].map(b => (
                    <Tooltip key={b.label} content={b.label} relationship="label">
                      <Button size="small" appearance="subtle" icon={b.icon} disabled={!tools.canReply(m)} onClick={b.run} />
                    </Tooltip>
                  ))}
                  <CardMenu onOpen={() => onActivate?.(m.id)}>{close => tools.menu(m, close)}</CardMenu>
                </div>
              )}
            </div>
            {/* [feature:mailconvactions:else] */}
            {/* <button type="button" className={s.bar} aria-expanded={isOpen} onClick={() => toggle(m.id)} */}
              {/* onContextMenu={onSender && m.from?.address ? e => onSender(e, m) : undefined}> */}
              {/* {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />} */}
              {/* <Avatar name={who} size={24} color="colorful" /> */}
              {/* <span className={mergeClasses(s.who, !m.seen && s.unread)}>{who}</span> */}
              {/* <span className={s.preview}>{isOpen ? '' : m.preview}</span> */}
              {/* {m.folder !== head.folder && folder && <span className={s.chip}>{folderLabel(folder)}</span>} */}
              {/* <span className={s.date}>{fmtDate(m.date)}</span> */}
            {/* </button> */}
            {/* [/feature:mailconvactions] */}
            {isOpen && render(m)}
          </div>
        )
      })}
    </div>
  )
}
