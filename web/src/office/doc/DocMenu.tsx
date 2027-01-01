// Menü des Textes im Dokument (Rechtsklick, Menütaste, Umschalt+F10): dieselben Einträge in derselben Folge wie in der Tabelle, danach, was zur Stelle gehört
import { MenuDivider, MenuItem, makeStyles, tokens } from '@fluentui/react-components'
import { ClipboardPaste20Regular, Copy20Regular, Cut20Regular, Delete20Regular, ImageAltText20Regular, Link20Regular, LinkDismiss20Regular, LinkEdit20Regular, Open20Regular, TableDeleteColumn20Regular, TableDeleteRow20Regular, TableDismiss20Regular, TableStackAbove20Regular, TableStackBelow20Regular, TableStackLeft20Regular, TableStackRight20Regular, type FluentIcon } from '@fluentui/react-icons'
import { ClipboardMore20Regular } from '@fluentui/react-icons' // [feature:officeribbon]
import { Comment20Regular, CommentAdd20Regular } from '@fluentui/react-icons' // [feature:doccomments]
import { type Command, type EditorState, NodeSelection } from 'prosemirror-state'
import { deleteTable, isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { featureOn } from '../../api' // [feature:officeribbon]
import { t } from '../../i18n'
import { type At, ContextMenu } from '../../shell/context'
import { useIsMobile } from '../../shell/mobile'
import { KEYS } from '../words.ts'
import { linkAt, setLink } from './commands.ts'
import { inText, openedBy, pickAt, pin } from './menuAt.ts'
import type { Tone } from './look.ts'
import { WithPaste } from './WithPaste' // [feature:officeribbon]
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn as DROP_COL, deleteRow as DROP_ROW } from 'prosemirror-tables'

/** Wo das Menü offen ist; die Handgriffe gehören an die Arbeitsfläche. view: Ansicht, in der gerade geschrieben wird; back: gibt ihr die Tastatur zurück */
export function useDocMenu(view: () => EditorView | null, back: () => void) {
  const [at, setAt] = useState<At | null>(null), aim = useRef<{ view: EditorView; ok: () => boolean } | null>(null)
  /** Gibt es noch, worauf das Menü zeigt? Gilt auch nach dem Schließen, denn der Eintrag läuft erst dann. */
  const still = () => !!aim.current && aim.current.view === view() && aim.current.ok()
  const open = (v: EditorView, p: At) => { aim.current = { view: v, ok: pin(v) }; setAt(p) }, gone = !!at && !still()
  useEffect(() => { if (gone) { setAt(null); back() } }, [gone]) // eslint-disable-line react-hooks/exhaustive-deps
  const last = useRef<{ button: number; type: string } | null>(null)
  return {
    at: gone ? null : at, still, close: () => setAt(null),
    on: {
      onPointerDownCapture: (e: React.PointerEvent) => { last.current = { button: e.button, type: e.pointerType } },
      onKeyDownCapture: () => { last.current = null },
      // Die Auswahl setzt der Editor selbst: Der Browser ließe sie beim Drücken fallen oder zöge sie mit Umschalt bis hierher
      onMouseDownCapture: (e: React.MouseEvent) => {
        const v = view()
        if (e.button !== 2 || last.current?.type === 'touch' || !v || !inText(v.dom, e.target as Element)) return
        e.preventDefault()
        const hit = v.posAtCoords({ left: e.clientX, top: e.clientY }), sel = hit && pickAt(v.state, hit)
        if (sel) v.dispatch(v.state.tr.setSelection(sel))
        v.focus()
      },
      onContextMenu: (e: React.MouseEvent) => {
        const v = view(), by = openedBy(e.nativeEvent as PointerEvent, last.current)
        last.current = null
        // Mit Umschalt kommt das Menü des Browsers: Nur er kennt die Vorschläge der Rechtschreibprüfung
        if (!v || by === 'finger' || by === 'mouse' && e.shiftKey || !inText(v.dom, e.target as Element)) return
        e.preventDefault()
        if (by === 'mouse') { open(v, { x: e.clientX, y: e.clientY }); return }
        const c = v.coordsAtPos(v.state.selection.head)
        open(v, { x: c.left, y: c.bottom })
      },
    },
  }
}

const useStyles = makeStyles({ hint: { padding: '4px 8px 6px', fontSize: '12px', color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap' } })

export interface DocMenuProps {
  at: At | null; onClose: () => void; /** false: Worauf das Menü zeigt, gibt es nicht mehr */ still: () => boolean
  /** Stand dort, wo geschrieben wird */
  state: EditorState; write: boolean; tone: Record<Tone, string>
  run: (c: Command) => void; focus: () => void
  onClip: (k: 'cut' | 'copy') => void; onPaste: () => void; onLink: () => void; onAlt: () => void
  /** Kommentar öffnen (seine Kennung) oder zum markierten Text schreiben (null); fehlt, wo es keine gibt */
  onComment?: (id: string | null) => void // [feature:doccomments]
}
/** special: „Inhalte einfügen …“, wo es das gibt */
function Items({ p, special }: { p: DocMenuProps; special?: () => void }) {
  const s = useStyles(), mobile = useIsMobile(), { state, write, tone, run } = p, sel = state.selection, node = sel instanceof NodeSelection ? sel.node : null, link = linkAt(state)
  const item = (label: string, I: FluentIcon, x: Tone | null, click: () => void, o: { keys?: string; off?: boolean } = {}) =>
    <MenuItem icon={<I style={x && !o.off ? { color: tone[x] } : undefined} />} secondaryContent={o.keys && !mobile ? t(o.keys) : undefined} disabled={o.off} onClick={() => { if (p.still()) click() }}>{label}</MenuItem>
  const cmd = (label: string, I: FluentIcon, x: Tone, c: Command, off?: boolean) => item(label, I, x, () => run(c), { off })
  // Eine einzige Zeile oder Spalte lässt sich nicht löschen, alle zusammen auch nicht: Ob der Befehl etwas bewirkt, zeigt erst der Versuch
  const [noRow, noCol] = useMemo(() => [DROP_ROW, DROP_COL].map(c => { let hit = false; if (isInTable(state)) c(state, tr => { hit = tr.docChanged }); return !hit }), [state.doc, state.selection]) // eslint-disable-line react-hooks/exhaustive-deps
  const cut: Command = (st, dp) => { dp?.(st.tr.deleteSelection()); return true }
  /** Gruppen mit einem Strich dazwischen */
  const groups: ReactNode[] = [<>
    {write && item(t('Ausschneiden'), Cut20Regular, 'clip', () => p.onClip('cut'), { keys: KEYS.cut, off: sel.empty })}
    {item(t('Kopieren'), Copy20Regular, 'clip', () => p.onClip('copy'), { keys: KEYS.copy, off: sel.empty })}
    {write && item(t('doc|Einfügen'), ClipboardPaste20Regular, 'clip', p.onPaste, { keys: KEYS.paste })}
    {write && special && item(t('Inhalte einfügen …'), ClipboardMore20Regular, 'clip', special)} {/* [feature:officeribbon] */}
  </>]
  if (write && isInTable(state)) groups.push(<>
    {cmd(t('Zeile darüber einfügen'), TableStackAbove20Regular, 'insert', addRowBefore)}
    {cmd(t('Zeile darunter einfügen'), TableStackBelow20Regular, 'insert', addRowAfter)}
    {cmd(t('Spalte links einfügen'), TableStackLeft20Regular, 'insert', addColumnBefore)}
    {cmd(t('Spalte rechts einfügen'), TableStackRight20Regular, 'insert', addColumnAfter)}
    {cmd(t('Zeile löschen'), TableDeleteRow20Regular, 'remove', DROP_ROW, noRow)}
    {cmd(t('Spalte löschen'), TableDeleteColumn20Regular, 'remove', DROP_COL, noCol)}
    {cmd(t('Tabelle löschen'), TableDismiss20Regular, 'remove', deleteTable)}
  </>)
  if (write && node?.type.name === 'image') groups.push(<>
    {item(t('Bildbeschreibung'), ImageAltText20Regular, 'structure', p.onAlt)}
    {cmd(t('Bild löschen'), Delete20Regular, 'remove', cut)}
  </>)
  // [feature:doccomments]
  const talk = sel.$from.marks().concat(sel.$from.nodeAfter?.marks ?? []).find(m => m.type.name === 'comment')?.attrs.id as string | undefined
  if (p.onComment && (talk || write)) { const go = p.onComment; groups.push(talk
    ? item(t('Kommentar öffnen'), Comment20Regular, 'insert', () => go(talk))
    : item(t('Kommentar hinzufügen'), CommentAdd20Regular, 'insert', () => go(null), { off: sel.empty })) }
  // [/feature:doccomments]
  if (write || link) groups.push(<>
    {write && item(link ? t('Link bearbeiten …') : t('Link einfügen …'), link ? LinkEdit20Regular : Link20Regular, 'insert', p.onLink, { keys: KEYS.link, off: !!node })}
    {write && link && cmd(t('Link entfernen'), LinkDismiss20Regular, 'remove', setLink(null))}
    {link && item(t('Link öffnen'), Open20Regular, null, () => window.open(link.href, '_blank', 'noopener,noreferrer'))}
  </>)

  return <>
    {groups.map((g, i) => <Fragment key={i}>{i > 0 && <MenuDivider />}{g}</Fragment>)}
    {write && <><MenuDivider /><div className={s.hint} role="presentation">{t('Rechtschreibvorschläge: Umschalt+Rechtsklick')}</div></>}
  </>
}
export function DocMenu(p: DocMenuProps) {
  // Zuerst schließt das Menü und gibt den Fokus an den Text, dann läuft der Eintrag: Ein Dialog behält ihn also
  const menu = (special?: () => void) => <ContextMenu at={p.at} onClose={() => { p.onClose(); p.focus() }}><Items p={p} special={special} /></ContextMenu>
  // [feature:officeribbon]
  if (featureOn('officeribbon') && p.write) return <WithPaste run={p.run} focus={p.focus} paste={p.onPaste}>{menu}</WithPaste>
  // [/feature:officeribbon]
  return menu()
}
