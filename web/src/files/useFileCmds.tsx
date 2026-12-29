// [feature:filecmds]
/**
 * Darstellung der gemeinsamen Datei- und Ordnerbefehle (Kennung filecmds): Texte, Symbole und Tastenhinweise je Befehl, Einträge für
 * Kontextmenüs und das Menüband „Start“. Was wo erscheint und in welcher Reihenfolge, bestimmt fileCmds.ts (layout).
 */
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Spinner } from '@fluentui/react-components'
import {
  ArrowDownload20Regular, ArrowSync20Regular, ArrowUndo20Regular, ArrowUpload20Regular, ClipboardPaste20Regular, Copy20Regular, Cut20Regular, Delete20Regular,
  DocumentAdd20Regular, DocumentCopy20Regular, DocumentText20Regular, FolderAdd20Regular, FolderArrowRight20Regular, FolderArrowUp20Regular, FolderOpen20Regular,
  FolderZip20Regular, Info20Regular, Rename20Regular, Share20Regular, TabAdd20Regular, TagMultiple20Regular,
} from '@fluentui/react-icons'
import { Children, Fragment, isValidElement, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { RibbonButton, RibbonDivider } from '../shell/Ribbon'
import type { CmdId, Group, Row, Where } from './fileCmds'

/** Text im Kontextmenü */
const MENU: Record<CmdId, () => string> = {
  open: () => t('Öffnen'),
  newTab: () => t('In neuem Tab öffnen'),
  mkdir: () => t('Neuer Ordner'),
  newText: () => t('Neue Textdatei'),
  newMd: () => t('Neues Markdown-Dokument'),
  uploadFiles: () => t('Dateien hochladen'),
  uploadDir: () => t('Ordner hochladen'),
  rename: () => t('Umbenennen'),
  bulkRename: () => t('Umbenennen …'),
  download: () => t('Herunterladen'),
  zip: () => t('Als ZIP herunterladen'),
  cut: () => t('Ausschneiden'),
  copy: () => t('Kopieren'),
  paste: () => t('Einfügen'),
  copyPath: () => t('Pfad kopieren'),
  moveTo: () => t('Verschieben nach …'),
  copyTo: () => t('Kopieren nach …'),
  props: () => t('Eigenschaften'),
  details: () => t('Details'),
  selectAll: () => t('Alle auswählen'),
  selectAdd: () => t('Auswahl erweitern …'),
  selectSub: () => t('Auswahl verkleinern …'),
  selectInvert: () => t('Auswahl umkehren'),
  undo: () => t('Rückgängig'),
  refresh: () => t('Aktualisieren'),
  remove: () => t('Löschen'),
}
/** Abweichender Text im Menüband (in den Menüs „Neu“ und „Hochladen“ steht die Art allein) */
const RIBBON: Partial<Record<CmdId, () => string>> = {
  mkdir: () => t('Ordner'),
  newText: () => t('Textdatei'),
  newMd: () => t('Markdown-Dokument'),
  uploadFiles: () => t('Dateien'),
  uploadDir: () => t('Ordner'),
  zip: () => t('Herunterladen'),
  moveTo: () => t('Verschieben nach'),
  bulkRename: () => t('Umbenennen'),
}
const ICON: Partial<Record<CmdId, ReactNode>> = {
  open: <FolderOpen20Regular />, newTab: <TabAdd20Regular />,
  mkdir: <FolderAdd20Regular />,
  newText: <DocumentAdd20Regular />, newMd: <DocumentText20Regular />, uploadFiles: <ArrowUpload20Regular />, uploadDir: <FolderArrowUp20Regular />,
  rename: <Rename20Regular />, bulkRename: <Rename20Regular />, download: <ArrowDownload20Regular />, zip: <FolderZip20Regular />,
  cut: <Cut20Regular />, copy: <Copy20Regular />, paste: <ClipboardPaste20Regular />, copyPath: <DocumentCopy20Regular />, moveTo: <FolderArrowRight20Regular />,
  copyTo: <Copy20Regular />, props: <Info20Regular />, details: <Info20Regular />, undo: <ArrowUndo20Regular />, refresh: <ArrowSync20Regular />, remove: <Delete20Regular />,
}

/** Text eines Befehls an einem Ort (auch für Knöpfe außerhalb von Menüs) */
export function cmdLabel(c: CmdId, where: Where): string {
  if (where === 'ribbon') return (RIBBON[c] ?? MENU[c])()
  if (c === 'paste' && where !== 'empty') return t('Hier einfügen')
  return MENU[c]()
}
export const cmdIcon = (c: CmdId) => ICON[c]

/** Tastenhinweis rechts im Menü; nur dort, wo die Taste wirkt (Liste, nicht Ordnerbaum) */
function hint(c: CmdId, where: Where, commander: boolean): string | undefined {
  if (where === 'folder') return undefined
  switch (c) {
    case 'rename': case 'bulkRename': return 'F2'
    case 'cut': return t('Strg+X')
    case 'copy': return t('Strg+C')
    case 'paste': return where === 'empty' ? t('Strg+V') : undefined
    case 'remove': return t('Entf')
    case 'selectAll': return t('Strg+A')
    case 'selectAdd': return commander ? 'Num+' : undefined
    case 'selectSub': return commander ? 'Num−' : undefined
    case 'selectInvert': return commander ? 'Num*' : undefined
  }
  return undefined
}

/** Untermenüs: Text und Symbol */
const GROUP: Record<Group, { label: () => string; icon: ReactNode }> = {
  share: { label: () => t('Teilen'), icon: <Share20Regular /> },
  transfer: { label: () => t('Verschieben und kopieren'), icon: <FolderArrowRight20Regular /> },
  organize: { label: () => t('Organisieren'), icon: <TagMultiple20Regular /> },
}
/** Untermenü: geht beim Überfahren, Anklicken und Antippen auf. Ein Klick auf den Eintrag schließt es nicht wieder, wenn es schon offen ist. */
export function SubMenu({ label, icon, children }: { label: () => string; icon: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  // Ohne Maus (Handy, Tablet) nur Antippen: Sonst gälte das Untermenü, das den Eintrag verdeckt, als „Maus weg“ und ginge gleich wieder zu
  return <Menu open={open} openOnHover={!matchMedia('(hover: none)').matches} onOpenChange={(_, d) => { if (d.open || d.type !== 'menuTriggerClick') setOpen(d.open) }}>
    <MenuTrigger disableButtonEnhancement><MenuItem icon={icon as any}>{label()}</MenuItem></MenuTrigger>
    <MenuPopover><MenuList>{children}</MenuList></MenuPopover>
  </Menu>
}
/** Einträge ohne Fragmente und ohne Leeres */
const flat = (n: ReactNode): ReactNode[] => Children.toArray(n).flatMap(x => isValidElement<{ children?: ReactNode }>(x) && x.type === Fragment ? flat(x.props.children) : [x])
/** Plätze, die gerade etwas enthalten: Ein leerer Platz hinterlässt so weder ein leeres Untermenü noch einen doppelten Strich. */
export const filled = (slot: (name: string) => ReactNode, names: string[]) => names.filter(n => flat(slot(n)).length > 0)

/**
 * Einträge eines Kontextmenüs (ohne MenuList drumherum). slot: Inhalt der Plätze, die nur dieser Ort kennt (layout(…, slots));
 * label: abweichender Text für einen Befehl (etwa „Als ZIP herunterladen“ für einen Ordner).
 */
export function CmdItems({ rows, where, run, slot, commander = false, label }: {
  rows: Row[]; where: Where; run: (c: CmdId) => void; slot?: (name: string) => ReactNode; commander?: boolean
  label?: (c: CmdId) => string | undefined
}) {
  const show = (r: Row, n: number): ReactNode => {
    if ('divider' in r) return <MenuDivider key={n} />
    if ('slot' in r) return <Fragment key={n}>{slot?.(r.slot)}</Fragment>
    if ('menu' in r) {
      if (r.menu === 'new' || r.menu === 'upload') return null
      const inner = r.rows.flatMap((x, k) => flat(show(x, k)))
      if (inner.length < 2) return <Fragment key={n}>{inner}</Fragment>
      return <SubMenu key={r.menu} {...GROUP[r.menu]}>{inner.map((x, k) => <Fragment key={k}>{x}</Fragment>)}</SubMenu>
    }
    return <MenuItem key={r.cmd} icon={ICON[r.cmd] as any} disabled={!r.enabled} secondaryContent={hint(r.cmd, where, commander)}
      onClick={() => run(r.cmd)}>{label?.(r.cmd) ?? cmdLabel(r.cmd, where)}</MenuItem>
  }
  return <>{rows.map(show)}</>
}

/**
 * Befehle im Menüband „Start“: Knöpfe, grau, wenn gerade nichts passt; „Neu“ und „Hochladen“ als Menü. primaryNew: „Neu“ hervorheben;
 * busy: Hochladen läuft (Kreisel am Knopf).
 */
export function CmdRibbon({ rows, run, slot, busy = false, primaryNew = true }: {
  rows: Row[]; run: (c: CmdId) => void; slot?: (name: string) => ReactNode; busy?: boolean; primaryNew?: boolean
}) {
  return <>{rows.map((r, n) => {
    if ('divider' in r) return <RibbonDivider key={n} />
    if ('slot' in r) return <Fragment key={n}>{slot?.(r.slot)}</Fragment>
    if ('menu' in r) {
      const up = r.menu === 'upload'
      return <Menu key={r.menu}>
        <MenuTrigger disableButtonEnhancement>
          {up ? <RibbonButton icon={busy ? <Spinner size="tiny" /> : <ArrowUpload20Regular />} label={t('Hochladen')} disabled={!r.rows.some(x => 'cmd' in x && x.enabled)} />
            : <RibbonButton primary={primaryNew} icon={<DocumentAdd20Regular />} label={t('Neu')} disabled={!r.rows.some(x => ('cmd' in x && x.enabled) || 'slot' in x)} />}
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {r.rows.map((x, k) => 'cmd' in x ? <MenuItem key={x.cmd} icon={ICON[x.cmd] as any} disabled={!x.enabled} onClick={() => run(x.cmd)}>{cmdLabel(x.cmd, 'ribbon')}</MenuItem>
              : 'slot' in x ? <Fragment key={k}>{slot?.(x.slot)}</Fragment> : null)}
          </MenuList>
        </MenuPopover>
      </Menu>
    }
    return <RibbonButton key={r.cmd} icon={ICON[r.cmd] as any} label={cmdLabel(r.cmd, 'ribbon')} disabled={!r.enabled} onClick={() => run(r.cmd)} />
  })}</>
}
;(CmdRibbon as { ribbonExpand?: boolean }).ribbonExpand = true // [feature:ribbongroups]
// [/feature:filecmds]
