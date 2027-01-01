// Anhänge speichern (Kennung attsave): Hauptknopf mit Ziel aus den E-Mail-Einstellungen (eigene Ablage oder Download des Browsers),
// ⋯-Menü mit dem anderen Ziel, Hinweis „gespeichert in …“ mit Sprung in die Ablage.
import { Button, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import {
  ArrowDownload20Regular, Attach16Regular, Dismiss16Regular, Eye20Regular, FolderOpen20Regular, MoreHorizontal20Regular, Open20Regular, Save20Regular, SaveArrowRight20Regular,
} from '@fluentui/react-icons'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { t } from '../i18n'
import { isTresor, TRESOR } from '../tresor/paths'

export interface AttachSettings { attachSaveTarget: 'ablage' | 'browser'; attachSaveFolder: string | null; attachSaveAsk: boolean }
const DEFAULTS: AttachSettings = { attachSaveTarget: 'ablage', attachSaveFolder: null, attachSaveAsk: false }

// Einmal geladen, von allen Mails geteilt; Änderungen in den Einstellungen gehen an alle Zuhörer
let current: AttachSettings | null = null
let loading: Promise<void> | null = null
const listeners = new Set<(s: AttachSettings) => void>()
const publish = (s: AttachSettings) => { current = s; listeners.forEach(f => f(s)) }

/** Die Einstellungen, sobald sie da sind: Vor dem Speichern zählt nicht die Vorgabe, sondern was die Person gewählt hat. */
export const attachSettings = async (): Promise<AttachSettings> => {
  if (!current) await (loading ??= api.get<AttachSettings>('/api/settings/').then(r => publish({
    attachSaveTarget: r.attachSaveTarget === 'browser' || !featureOn('filearea') ? 'browser' : 'ablage', attachSaveFolder: r.attachSaveFolder ?? null, attachSaveAsk: !!r.attachSaveAsk,
  })).finally(() => { loading = null }))
  return current!
}

export function useAttachSettings(): { settings: AttachSettings; save: (p: Partial<AttachSettings>) => Promise<void> } {
  const [s, setS] = useState<AttachSettings>(current ?? DEFAULTS)
  useEffect(() => {
    listeners.add(setS)
    if (!current) attachSettings().catch(() => { /* beim Speichern erneut, dort mit Meldung */ })
    else setS(current)
    return () => { listeners.delete(setS) }
  }, [])
  const save = async (p: Partial<AttachSettings>) => {
    publish({ ...(current ?? DEFAULTS), ...p })
    await api.put('/api/settings/general', {
      ...(p.attachSaveTarget != null && { attachSaveTarget: p.attachSaveTarget }),
      ...(p.attachSaveFolder !== undefined && { attachSaveFolder: p.attachSaveFolder ?? '' }),
      ...(p.attachSaveAsk != null && { attachSaveAsk: p.attachSaveAsk }),
    })
  }
  return { settings: s, save }
}

/** Ordner für Meldungen und Einstellungen: „tresor:/Ordner“ als „Tresor/Ordner“, die Wurzel als „Dateien“. */
export const shownDir = (dir: string) => isTresor(dir) ? t('Tresor') + dir.slice(TRESOR.length) : dir || t('Dateien')

/** #/files/ordner/unterordner - die Ablage an diesem Ordner öffnen. */
export const filesHash = (dir: string) => '#/files/' + dir.split('/').filter(Boolean).map(encodeURIComponent).join('/')

const useStyles = makeStyles({
  row: {
    display: 'flex', alignItems: 'center', gap: '10px', minWidth: '260px', maxWidth: '100%', padding: '8px 10px', cursor: 'pointer',
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1,
    ':hover': { border: `1px solid ${tokens.colorBrandStroke1}` },
    // Wird es eng, gibt der Name nach, nicht der Knopf
    '& .fui-Button': { flexShrink: 0, whiteSpace: 'nowrap' },
  },
  icon: {
    flexShrink: 0, width: '32px', height: '38px', borderRadius: tokens.borderRadiusMedium, display: 'flex', alignItems: 'center', justifyContent: 'center',
    backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2,
  },
  text: { minWidth: 0, flexGrow: 1 },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '13px', fontWeight: tokens.fontWeightSemibold },
  sub: { fontSize: '12px', color: tokens.colorNeutralForeground3 },
  // Die Zeile ist immer gleich hoch: Der Hinweis nach dem Speichern steht darin und verschiebt nichts
  head: { display: 'flex', alignItems: 'center', gap: '8px', width: '100%', height: '28px', fontSize: '12px', color: tokens.colorNeutralForeground3, containerType: 'inline-size', '& .fui-Button': { flexShrink: 0, whiteSpace: 'nowrap' } },
  count: { flexShrink: 0 },
  info: {
    display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0, height: '28px', paddingLeft: '10px', borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorStatusSuccessBackground1, color: tokens.colorStatusSuccessForeground1, '& .fui-Button': { minWidth: 'auto', color: 'inherit' },
  },
  infoText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '13px' },
  // Schmal (Handy): Neben dem Hinweis bleiben nur die Symbole, die Anzahl tritt so lange zurück
  wide: { '@container (max-width: 560px)': { display: 'none' } },
})

/** Eine Anhangszeile: Name und Größe, Hauptknopf „In Ablage“ / „Herunterladen“, ⋯ mit dem Rest. Ein Klick auf die Zeile öffnet die Vorschau. */
export function AttachRow({ name, sub, target, onOpen, onSave, onSaveOther, onSaveAs, onOpenTab, onPreview, onContext, extra }: {
  name: string; sub: ReactNode; target: 'ablage' | 'browser'
  onOpen: () => void; onSave: () => void; onSaveOther: () => void
  onSaveAs?: () => void; onOpenTab?: () => void; onContext?: (e: React.MouseEvent) => void
  /** Menüpunkt „Vorschau“ ganz oben */
  onPreview?: () => void
  /** Weitere Menüeinträge (z. B. „Ins DMS“) */
  extra?: ReactNode
}) {
  const s = useStyles()
  const intern = target === 'ablage'
  return (
    <div className={s.row} role="button" tabIndex={0} onClick={e => { if (e.currentTarget.contains(e.target as Node)) onOpen() }} onContextMenu={onContext}
      onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen() }} title={t('{name} – ansehen', { name })}>
      <div className={s.icon}><Attach16Regular /></div>
      <div className={s.text}><div className={s.name}>{name}</div><div className={s.sub}>{sub}</div></div>
      <Button appearance="primary" size="small" icon={intern ? <Save20Regular /> : <ArrowDownload20Regular />}
        onClick={e => { e.stopPropagation(); onSave() }} aria-label={t('{name} – {aktion}', { name, aktion: intern ? t('In Ablage') : t('Herunterladen') })}>
        {intern ? t('In Ablage') : t('Herunterladen')}
      </Button>
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <Button appearance="subtle" size="small" icon={<MoreHorizontal20Regular />} aria-label={t('Mehr')} onClick={e => e.stopPropagation()} />
        </MenuTrigger>
        <MenuPopover><MenuList>
          {onPreview && <MenuItem icon={<Eye20Regular />} onClick={onPreview}>{t('Vorschau')}</MenuItem>}
          {(intern || featureOn('filearea')) && <MenuItem icon={intern ? <ArrowDownload20Regular /> : <Save20Regular />} onClick={onSaveOther}>{intern ? t('Herunterladen (Browser)') : t('In Ablage speichern')}</MenuItem>}
          {onSaveAs && <MenuItem icon={<SaveArrowRight20Regular />} onClick={onSaveAs}>{t('Speichern unter …')}</MenuItem>}
          {onOpenTab && <MenuItem icon={<Open20Regular />} onClick={onOpenTab}>{t('In neuem Tab öffnen')}</MenuItem>}
          {extra && <><MenuDivider />{extra}</>}
        </MenuList></MenuPopover>
      </Menu>
    </div>
  )
}

/** Kopf der Anhangsliste: Anzahl, „Alle speichern“ und der Hinweis nach dem Speichern. */
export function AttachHead({ count, onAll, info, onClose }: { count: number; onAll: () => void; info: { text: string; dir: string | null } | null; onClose: () => void }) {
  const s = useStyles()
  return (
    <div className={s.head}>
      <span className={mergeClasses(s.count, !!info && s.wide)}>{count === 1 ? t('1 Anhang') : t('{n} Anhänge', { n: count })}</span>
      {info && <div className={s.info} role="status">
        <span className={s.infoText} title={info.text}>{info.text}</span>
        {info.dir != null && <Button appearance="transparent" size="small" icon={<FolderOpen20Regular />} title={t('In Ablage anzeigen')} aria-label={t('In Ablage anzeigen')}
          onClick={() => { location.hash = filesHash(info.dir!) }}><span className={s.wide}>{t('In Ablage anzeigen')}</span></Button>}
        <Button appearance="transparent" size="small" icon={<Dismiss16Regular />} title={t('Schließen')} aria-label={t('Schließen')} onClick={onClose} />
      </div>}
      {count > 1 && <Button appearance="transparent" size="small" onClick={onAll} style={{ marginLeft: 'auto' }}>{t('Alle speichern')}</Button>}
    </div>
  )
}
