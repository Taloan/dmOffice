// [feature:fraudshare]
// „dmOffice Fraud & Junk Prevention“ in der Oberfläche (Kennung fraudshare, Server: Mail/FraudShareApi.cs): ob der Benutzer teilnimmt,
// die Befehle zum Melden, die Zahl der Meldungen über der Mail und unter „Warum?“.
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, tokens } from '@fluentui/react-components'
import { MailAlert20Regular, Prohibited20Regular, ShieldCheckmark20Regular, ShieldError20Regular } from '@fluentui/react-icons'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, featureOn, q } from '../api'
import { t } from '../i18n'
import { RibbonButton } from '../shell/Ribbon'
import { clearAll, forget, peek } from './messageCache'

/** Zahl der meldenden Benutzer zu einer Mail (höchste Zahl eines Merkmals); more: „mehr als“ */
export interface FraudTold { cls: 'junk' | 'phishing'; count: number; more: boolean }
/** Treffer einer Art unter „Warum?“; marks: passende Merkmale dieser Mail */
export interface FraudHit extends FraudTold { kind: 'sender' | 'link' | 'phone' | 'text' | 'file'; marks: number }
/** Eigene Einstufung einer Mail (own) und ob dmOffice einen Hinweis zu ihr zeigt; reportable: nicht bei Gesendetem und Entwürfen */
export interface FraudStand { own: ReportAs | null; flagged: boolean; reportable: boolean }

// ---------------- Teilnahme ----------------

let on = false, seq: number | undefined, asked = false
const listeners = new Set<() => void>()

/** Stand aus /api/mail/status (alle 20 Sekunden und nach eigenen Änderungen) */
export function fraudStatus(s: { fraud?: boolean; fraudSeq?: number } | null | undefined) {
  if (!s) return
  asked = true
  // Der Bestand hat sich geändert: vorgeladene Mails tragen noch den alten Hinweis
  if (seq !== undefined && seq !== s.fraudSeq) clearAll()
  seq = s.fraudSeq
  const now = featureOn('fraudshare') && !!s.fraud
  if (now === on) return
  on = now
  listeners.forEach(l => l())
}

/** Nimmt der Benutzer teil (und erlaubt es der Server)? Nur dann gibt es die Befehle zum Melden. */
export function useFraudOn(): boolean {
  const v = useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => on)
  // Eigenes Fenster einer Mail: Dort fragt sonst niemand nach dem Stand
  useEffect(() => { if (!asked && featureOn('fraudshare')) { asked = true; api.get('/api/mail/status').then(fraudStatus).catch(() => { asked = false }) } }, [])
  return v
}

// ---------------- Befehle ----------------

/** Einstufung: good heißt „Als vertrauenswürdig einstufen“ */
export type ReportAs = 'junk' | 'phishing' | 'good'
/** So kommen die Befehle bei onAct an; „junk“ und „notjunk“ ordnen dagegen nur für den Benutzer ein und melden nichts. */
export type ReportAct = `report-${ReportAs}`
export const reportAs = (what: string): ReportAs | null => what.startsWith('report-') ? what.slice(7) as ReportAs : null

type MailRef = { account: string; folder: string; uid: number }

/** Symbole der Klappe wie in Outlook: gelbes Verbotszeichen, roter Schild, grüner Haken */
const PhishingIcon = () => <ShieldError20Regular style={{ color: tokens.colorPaletteRedForeground1 }} />
const JunkIcon = () => <Prohibited20Regular style={{ color: tokens.colorPaletteMarigoldForeground1 }} />
const TrustIcon = () => <ShieldCheckmark20Regular style={{ color: tokens.colorPaletteGreenForeground1 }} />

/** Klappe „Melden“ im Menüband. mail: die eine markierte Mail; null: keine oder mehrere, dann sind alle Befehle grau. */
export const reportMenu = ({ mail, disabled, onAct }: { mail: MailRef | null; disabled?: boolean; onAct: (what: ReportAct) => void }) => (
  <Menu>
    <MenuTrigger disableButtonEnhancement><RibbonButton icon={<MailAlert20Regular />} label={t('Melden')} disabled={disabled} /></MenuTrigger>
    <MenuPopover><MenuList><ReportItems mail={mail} onAct={onAct} /></MenuList></MenuPopover>
  </Menu>
)

/** Die drei Befehle, überall gleich: Klappe im Menüband, Kontextmenü, eigenes Fenster und Handy-Menü. Grau ist, was zu dieser Mail schon
 *  gemeldet ist, und „Als vertrauenswürdig einstufen“ ohne Hinweis; beides prüft auch der Server. */
export function ReportItems({ mail, onAct }: { mail: MailRef | null; onAct: (what: ReportAct) => void }) {
  const [stand, setStand] = useState<FraudStand | null>(() => mail && peek(mail)?.report || null)
  const { account, folder, uid } = mail ?? {}
  useEffect(() => {
    if (!account || folder == null || uid == null) return
    let alive = true
    api.get<FraudStand>(`/api/mail/${encodeURIComponent(account)}/report?` + q({ folder, uid })).then(s => { if (alive) setStand(s) }).catch(() => {})
    return () => { alive = false }
  }, [account, folder, uid])
  const off = (as: ReportAs) => !mail || !stand?.reportable || stand.own === as || as === 'good' && !stand.flagged
  return <>
    <MenuItem icon={<JunkIcon />} disabled={off('junk')} onClick={() => onAct('report-junk')}>{t('Junk melden')}</MenuItem>
    <MenuItem icon={<PhishingIcon />} disabled={off('phishing')} onClick={() => onAct('report-phishing')}>{t('Phishing melden')}</MenuItem>
    <MenuDivider />
    <MenuItem icon={<TrustIcon />} disabled={off('good')} onClick={() => onAct('report-good')}>{t('Als vertrauenswürdig einstufen')}</MenuItem>
  </>
}

/** changed: Die Mail war bisher anders eingestuft - nur dann nimmt „Rückgängig“ etwas zurück */
export interface Reported { reported: boolean; changed: boolean }

/** Eine Mail melden. Danach laden die Ansichten, die sie zeigen, ihre Hinweise neu (REPORTED). */
export async function report({ account, folder, uid }: MailRef, as: ReportAs): Promise<Reported> {
  const r = await api.post<Reported>(`/api/mail/${encodeURIComponent(account)}/report`, { folder, uid, as })
  reportChanged({ account, folder, uid })
  return r
}
export const REPORTED = 'dm-mail-reported'
export function reportChanged(mail: MailRef) {
  forget(mail)
  window.dispatchEvent(new CustomEvent<MailRef>(REPORTED, { detail: mail }))
}

/** Was geschehen ist: ohne neue Meldung bleibt es bei „gelernt“. */
export const reportedText = (as: ReportAs, reported: boolean): string =>
  as === 'good' ? t('Als vertrauenswürdig eingestuft')
    : !reported ? t('Als Junk gelernt') : as === 'phishing' ? t('Als Phishing gemeldet') : t('Als Junk gemeldet')

// ---------------- Zahl der Meldungen ----------------

/** „Merkmale dieser Mail wurden von 7 dmOffice-Benutzern als Phishing gemeldet.“ */
export function fraudText({ cls, count, more }: FraudTold): string {
  const n = count
  if (cls === 'phishing')
    return more ? t('Merkmale dieser Mail wurden von mehr als {n} dmOffice-Benutzern als Phishing gemeldet.', { n })
      : n > 1 ? t('Merkmale dieser Mail wurden von {n} dmOffice-Benutzern als Phishing gemeldet.', { n })
      : t('Merkmale dieser Mail wurden bereits als Phishing gemeldet.')
  return more ? t('Merkmale dieser Mail wurden von mehr als {n} dmOffice-Benutzern als Junk gemeldet.', { n })
    : n > 1 ? t('Merkmale dieser Mail wurden von {n} dmOffice-Benutzern als Junk gemeldet.', { n })
    : t('Merkmale dieser Mail wurden bereits als Junk gemeldet.')
}

/** Ein Treffer in der Liste der Prüfungen unter „Warum?“ */
export function fraudHitText({ kind, marks, cls, count: n, more }: FraudHit): string {
  const one = marks === 1
  const what = kind === 'sender' ? t('Absenderdomain')
    : kind === 'link' ? one ? t('Domain in einem Link') : t('{n} Domains in Links', { n: marks })
    : kind === 'phone' ? one ? t('Telefonnummer') : t('{n} Telefonnummern', { n: marks })
    : kind === 'text' ? one ? t('Textabschnitt') : t('{n} Textabschnitte', { n: marks })
    : one ? t('Anhang') : t('{v} Anhänge', { v: marks })
  if (cls === 'phishing')
    return more ? t('{what}: von mehr als {n} dmOffice-Benutzern als Phishing gemeldet', { what, n })
      : n > 1 ? t('{what}: von {n} dmOffice-Benutzern als Phishing gemeldet', { what, n }) : t('{what}: bereits als Phishing gemeldet', { what })
  return more ? t('{what}: von mehr als {n} dmOffice-Benutzern als Junk gemeldet', { what, n })
    : n > 1 ? t('{what}: von {n} dmOffice-Benutzern als Junk gemeldet', { what, n }) : t('{what}: bereits als Junk gemeldet', { what })
}
// [/feature:fraudshare]
