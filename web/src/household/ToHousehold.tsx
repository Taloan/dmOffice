// Haushaltskasse (Kennung household, 2.2, docs/haushalt-luecken.md E1-E7): „In den Haushalt“ aus Mail, Dateien/Galerie und DMS.
// Alles landet im Haushalt in der Inbox und wird dort im Hintergrund gelesen; gebucht wird erst nach Prüfung.
import { Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip, tokens } from '@fluentui/react-components'
import { Attach20Regular, HomeMoney16Regular, HomeMoney20Regular, Mail20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { RibbonButton } from '../shell/Ribbon'

interface MailRef { account: string; folder: string; uid: number }
interface HouseholdBrief { id: number; name: string }
interface Added { added: number; known: number; skipped: number }

/** Ziel des Sprungs in den Haushalt: Inbox dieses Haushalts. */
export const pendingHash = (hid: number) => `#/household/pending/${hid}`

let cache: Promise<HouseholdBrief[]> | null = null
/** Eigene Haushalte (einmal je Seite geladen; nach Änderungen im Haushalt neu). */
export function useHouseholds(): HouseholdBrief[] {
  const [list, setList] = useState<HouseholdBrief[]>([])
  useEffect(() => {
    if (!featureOn('household')) return
    cache ??= api.get<{ households: HouseholdBrief[] }>('/api/household').then(r => r.households.map(h => ({ id: h.id, name: h.name }))).catch(() => { cache = null; return [] })
    cache.then(setList)
  }, [])
  return list
}
/** Nach Anlegen, Umbenennen, Verlassen eines Haushalts: Liste neu laden. */
export const forgetHouseholds = () => { cache = null }

/** Meldung nach dem Einreihen, mit Hinweis, wo die Belege liegen. */
function useReport() {
  const { notify } = useApp()
  return (r: Added, h: HouseholdBrief) => {
    if (!r.added && !r.known) { notify(t('Nichts übernommen'), t('Nur Bilder (JPG, PNG, HEIC) und PDFs lassen sich als Beleg übernehmen.'), 'warning'); return }
    const parts = [r.added === 1 ? t('1 Beleg') : t('{n} Belege', { n: r.added })]
    if (r.known) parts.push(t('{n} schon in der Liste', { n: r.known }))
    if (r.skipped) parts.push(t('{n} übersprungen', { n: r.skipped }))
    notify(parts.join(', '), t('Liegt im Haushalt „{name}“ in der Inbox.', { name: h.name }), 'success')
  }
}

/** Ein Haushalt: gleich die Einträge; mehrere: je Haushalt ein Untermenü. */
function perHousehold(list: HouseholdBrief[], items: (h: HouseholdBrief) => React.ReactNode[]) {
  return list.length <= 1 ? (list[0] ? items(list[0]) : []) : list.map(h => (
    <Menu key={h.id}>
      <MenuTrigger disableButtonEnhancement><MenuItem>{h.name}</MenuItem></MenuTrigger>
      <MenuPopover><MenuList>{items(h)}</MenuList></MenuPopover>
    </Menu>
  ))
}

/** Mail: Anhänge (Bilder, PDF) als Belege; ohne passende Anhänge der Mailtext (eBon, Bestellbestätigung). */
function useMailChoices(items: MailRef[], onDone?: () => void) {
  const { fail } = useApp()
  const list = useHouseholds()
  const report = useReport()
  const go = async (h: HouseholdBrief, text: boolean) => {
    onDone?.()
    const sum: Added = { added: 0, known: 0, skipped: 0 }
    try {
      for (const m of items) {
        const r = await api.post<Added>(`/api/household/${h.id}/pending/mail`, { account: m.account, folder: m.folder, uid: m.uid, parts: text ? [] : undefined, text: text || undefined })
        sum.added += r.added; sum.known += r.known; sum.skipped += r.skipped
      }
      report(sum, h)
    } catch (e) { fail(e) }
  }
  const choices = (h: HouseholdBrief) => [
    <MenuItem key="a" icon={<Attach20Regular />} onClick={() => go(h, false)}>{t('Anhänge als Belege')}</MenuItem>,
    <MenuItem key="t" icon={<Mail20Regular />} onClick={() => go(h, true)}>{t('Mailtext als Beleg (eBon)')}</MenuItem>,
  ]
  return { list, choices }
}

/** Knopf „In den Haushalt“ in der Leiste des Mail-Bereichs. */
export function HouseholdMailRibbon({ items, disabled }: { items: MailRef[]; disabled: boolean }) {
  const { list, choices } = useMailChoices(items)
  if (!featureOn('household') || !list.length) return null
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <RibbonButton icon={<HomeMoney20Regular />} label={t('In den Haushalt')} disabled={disabled} />
      </MenuTrigger>
      <MenuPopover><MenuList>{perHousehold(list, choices)}</MenuList></MenuPopover>
    </Menu>
  )
}

/** Dieselbe Auswahl im Rechtsklick-Menü der Mail. */
export function HouseholdMailMenuItem({ items, onDone }: { items: MailRef[]; onDone?: () => void }) {
  const { list, choices } = useMailChoices(items, onDone)
  if (!featureOn('household') || !list.length || !items.length) return null
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><MenuItem icon={<HomeMoney20Regular />}>{t('In den Haushalt')}</MenuItem></MenuTrigger>
      <MenuPopover><MenuList>{perHousehold(list, choices)}</MenuList></MenuPopover>
    </Menu>
  )
}

/** Ein Anhang als Beleg (Rechtsklick-Menü bzw. Menü am Anhang). */
export function HouseholdAttachmentMenuItem({ mail, index, onDone }: { mail: MailRef; index: number; onDone?: () => void }) {
  const { fail } = useApp()
  const list = useHouseholds()
  const report = useReport()
  if (!featureOn('household') || !list.length) return null
  const go = (h: HouseholdBrief) => {
    onDone?.()
    api.post<Added>(`/api/household/${h.id}/pending/mail`, { account: mail.account, folder: mail.folder, uid: mail.uid, parts: [index] }).then(r => report(r, h)).catch(fail)
  }
  if (list.length === 1) return <MenuItem icon={<HomeMoney20Regular />} onClick={() => go(list[0])}>{t('In den Haushalt')}</MenuItem>
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><MenuItem icon={<HomeMoney20Regular />}>{t('In den Haushalt')}</MenuItem></MenuTrigger>
      <MenuPopover><MenuList>{list.map(h => <MenuItem key={h.id} onClick={() => go(h)}>{h.name}</MenuItem>)}</MenuList></MenuPopover>
    </Menu>
  )
}

/** Kleiner Knopf am Anhang (neben „Ins DMS“): diesen Anhang als Beleg in den Haushalt. */
export function HouseholdAttachmentButton({ mail, index }: { mail: MailRef; index: number }) {
  const { fail } = useApp()
  const list = useHouseholds()
  const report = useReport()
  if (!featureOn('household') || !list.length) return null
  const go = (h: HouseholdBrief) =>
    api.post<Added>(`/api/household/${h.id}/pending/mail`, { account: mail.account, folder: mail.folder, uid: mail.uid, parts: [index] }).then(r => report(r, h)).catch(fail)
  const button = (onClick?: () => void) => (
    <Tooltip content={t('In den Haushalt')} relationship="label">
      <Button appearance="transparent" size="small" icon={<HomeMoney16Regular />} onClick={e => { e.stopPropagation(); onClick?.() }} />
    </Tooltip>
  )
  const apart = { display: 'inline-flex', alignItems: 'center', alignSelf: 'stretch', marginLeft: 4, paddingLeft: 4, borderLeft: `1px solid ${tokens.colorNeutralStroke2}` }
  if (list.length === 1) return <span style={apart}>{button(() => go(list[0]))}</span>
  return (
    <span style={apart}>
      <Menu>
        <MenuTrigger disableButtonEnhancement><span onClick={e => e.stopPropagation()}>{button()}</span></MenuTrigger>
        <MenuPopover><MenuList>{list.map(h => <MenuItem key={h.id} onClick={() => go(h)}>{h.name}</MenuItem>)}</MenuList></MenuPopover>
      </Menu>
    </span>
  )
}

/** Datei für „In den Haushalt“: eigene Dateien per Pfad, alles andere (geteilt, Galerie-Ordner, Server-Mount) als Kopie über die Adresse zum Herunterladen. */
export interface HouseholdFile { path: string; name: string; own: boolean; url: string }

/** Bilder und PDFs. */
export const isReceiptFile = (name: string) => /\.(jpe?g|png|heic|heif|webp|pdf)$/i.test(name)

/** Eintrag im Rechtsklick-Menü von Dateien und Galerie: Bilder und PDFs als Belege in den Haushalt. Verschlüsseltes (Tresor) bietet der Aufrufer nicht an. */
export function HouseholdFilesMenuItem({ files, onDone }: { files: HouseholdFile[]; onDone?: () => void }) {
  const { fail } = useApp()
  const list = useHouseholds()
  const report = useReport()
  const fit = files.filter(f => isReceiptFile(f.name))
  if (!featureOn('household') || !list.length || !fit.length) return null
  const go = async (h: HouseholdBrief) => {
    onDone?.()
    try {
      const sum: Added = { added: 0, known: 0, skipped: files.length - fit.length }
      const own = fit.filter(f => f.own)
      if (own.length) {
        const r = await api.post<Added>(`/api/household/${h.id}/pending`, { paths: own.map(f => f.path) })
        sum.added += r.added; sum.known += r.known; sum.skipped += r.skipped
      }
      // Fremdes: als Kopie nach Household/Receipts/<Jahr> in „Meine Dateien“
      const other = fit.filter(f => !f.own)
      for (let i = 0; i < other.length; i += 10) {
        const form = new FormData()
        for (const f of other.slice(i, i + 10)) {
          try { form.append('file', await api.blob(f.url), f.name) } catch { sum.skipped++ }
        }
        if (!form.has('file')) continue
        const r = await api.form<Added>(`/api/household/${h.id}/pending/upload`, form)
        sum.added += r.added; sum.known += r.known; sum.skipped += r.skipped
      }
      report(sum, h)
    } catch (e) { fail(e) }
  }
  const label = fit.some(f => !f.own) ? t('Als Beleg in den Haushalt (Kopie)') : t('Als Beleg in den Haushalt')
  if (list.length === 1) return <MenuItem icon={<HomeMoney20Regular />} onClick={() => go(list[0])}>{label}</MenuItem>
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><MenuItem icon={<HomeMoney20Regular />}>{label}</MenuItem></MenuTrigger>
      <MenuPopover><MenuList>{list.map(h => <MenuItem key={h.id} onClick={() => go(h)}>{h.name}</MenuItem>)}</MenuList></MenuPopover>
    </Menu>
  )
}

/** DMS-Dokument in den Haushalt: Betrag, Datum und Korrespondent des Dokuments gelten vor dem Gelesenen. Knopf fürs Menüband des Dokuments. */
export function HouseholdDmsButton({ doc }: { doc: { id: number; mount?: number | string | null; path?: string | null } }) {
  const { fail } = useApp()
  const list = useHouseholds()
  const report = useReport()
  if (!featureOn('household') || !list.length || doc.mount || !doc.path) return null
  const go = (h: HouseholdBrief) => api.post<Added>(`/api/household/${h.id}/pending/dms/${doc.id}`).then(r => report(r, h)).catch(fail)
  if (list.length === 1) return <RibbonButton icon={<HomeMoney20Regular />} label={t('In den Haushalt')} onClick={() => go(list[0])} />
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><RibbonButton icon={<HomeMoney20Regular />} label={t('In den Haushalt')} /></MenuTrigger>
      <MenuPopover><MenuList>{list.map(h => <MenuItem key={h.id} onClick={() => go(h)}>{h.name}</MenuItem>)}</MenuList></MenuPopover>
    </Menu>
  )
}
