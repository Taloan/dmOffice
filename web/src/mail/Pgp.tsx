import { Button, Link, MessageBar, MessageBarBody, Tooltip } from '@fluentui/react-components'
import { LockClosed20Filled, LockOpen20Regular, ShieldCheckmark20Filled, ShieldCheckmark20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { api, featureOn, Message } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { copyText } from '../shell/browser'
import { askConfirm } from '../shell/context'
import { KnownKey, PgpKeyDialog } from './PgpKeys'
import { PaneNotice } from './PaneNotice'

// OpenPGP (Mail/OpenPgp*.cs, docs/openpgp-konzept.md): Signatur in der Lese-Ansicht, Signieren beim Verfassen

export interface PgpSignature {
  state: 'valid' | 'unconfirmed' | 'mismatch' | 'bad' | 'unknown' | 'expired' | 'revoked' | 'error'
  kind: 'mime' | 'inline'
  email?: string | null; name?: string | null; fingerprint?: string | null; keyId?: string | null
  signed?: string | null; source?: string | null; partial?: boolean; keyAdded?: boolean; wkdTried?: boolean
}

export interface PgpKey { fingerprint: string; userIds: string[]; algorithm: string; created: string; expires?: string | null; matches: boolean }
export interface PgpAccount { id: string; name: string; email: string; key: PgpKey | null; sign: boolean; attachKey: boolean; autocrypt: boolean }
export interface PgpSettings { wkd: boolean; accounts: PgpAccount[] }

/** Fingerabdruck in Vierergruppen, wie GnuPG ihn zeigt */
export const fingerprintText = (fp: string) => fp.replace(/(.{4})/g, '$1 ').trim()

let cached: Promise<PgpSettings> | null = null
/** Einstellungen einmal je Seite laden; nach Änderungen in den Einstellungen neu (pgpChanged) */
export const pgpSettings = () => (cached ??= api.get<PgpSettings>('/api/mail/pgp/settings').catch(e => { cached = null; throw e }))
export const pgpChanged = (s?: PgpSettings) => { cached = s ? Promise.resolve(s) : null }

/** Signieren im Editor: Vorgabe des Kontos, bis man selbst umschaltet; ohne Schlüssel nicht verfügbar */
export function usePgpSign(account: string, initial?: boolean) {
  const [settings, setSettings] = useState<PgpSettings | null>(null)
  const [choice, setChoice] = useState<boolean | undefined>(initial)
  useEffect(() => { pgpSettings().then(setSettings).catch(() => { }) }, [])
  const acc = settings?.accounts.find(a => a.id === account)
  const available = !!acc?.key
  const sign = available && (choice ?? acc!.sign)
  return { available, sign, choice, setSign: (v: boolean) => setChoice(v) }
}

export function PgpSignButton({ sign, onChange }: { sign: boolean; onChange: (v: boolean) => void }) {
  return (
    <Tooltip content={sign ? t('Wird mit OpenPGP signiert – klicken, um nicht zu signieren') : t('Mit OpenPGP signieren')} relationship="label">
      <Button appearance={sign ? 'primary' : 'subtle'} icon={sign ? <ShieldCheckmark20Filled /> : <ShieldCheckmark20Regular />} onClick={() => onChange(!sign)} />
    </Tooltip>
  )
}

/** several: mehrere unbestätigte Schlüssel bekannt, verwendet wird der zuerst bekannte */
export interface PgpRecipient { email: string; state: 'confirmed' | 'unconfirmed' | 'missing'; fingerprint?: string | null; several?: boolean }

/** Adresse aus „Name <a@b.de>“ */
const addressOf = (v: string) => (/<([^<>]+)>\s*$/.exec(v)?.[1] ?? v).trim().toLowerCase()

/** Verschlüsseln im Editor (Kennung pgpencrypt): aktiviert, wenn die beantwortete Mail verschlüsselt war, bis man selbst umschaltet.
 * Prüft die Schlüssel der Empfänger nur, solange es aktiviert ist. */
export function usePgpEncrypt(available: boolean, recipients: string[], bcc: boolean, initial?: boolean) {
  const on = featureOn('pgp') && featureOn('pgpdecrypt') && featureOn('pgpencrypt')
  const [encrypt, setEncrypt] = useState(!!initial)
  const [found, setFound] = useState<{ key: string; list: PgpRecipient[] } | null>(null)
  const active = on && encrypt
  const key = [...new Set(recipients.map(addressOf))].filter(x => x.includes('@')).sort().join('\n')
  useEffect(() => {
    if (!active || !key) return
    let gone = false
    const timer = setTimeout(() => {
      api.post<PgpRecipient[]>('/api/mail/pgp/recipients', { emails: key.split('\n') }).then(list => { if (!gone) setFound({ key, list }) }).catch(() => { /* der Server prüft beim Senden noch einmal */ })
    }, 300)
    return () => { gone = true; clearTimeout(timer) }
  }, [active, key])
  const list = active && found?.key === key ? found.list : []
  const missing = list.filter(r => r.state === 'missing').map(r => r.email)
  const unconfirmed = list.filter(r => r.state === 'unconfirmed' && !r.several).map(r => r.email)
  const several = list.filter(r => r.state === 'unconfirmed' && r.several).map(r => r.email)
  /** Grund, aus dem sich die Mail so nicht senden lässt */
  const problem = !active ? null
    : !available ? t('Für dieses Konto gibt es keinen OpenPGP-Schlüssel (Einstellungen → E-Mail → OpenPGP).')
      : bcc ? t('Eine verschlüsselte E-Mail kann keine Bcc-Empfänger haben, weil die anderen Empfänger sie erkennen könnten.')
        : missing.length ? t('Zum Verschlüsseln fehlt ein gültiger Schlüssel für: {who}', { who: missing.join(', ') }) : null
  return {
    /** Knopf zeigen: auch ohne eigenen Schlüssel, wenn es durch die beantwortete Mail aktiviert ist - sonst ließe es sich nicht abschalten */
    shown: on && (available || !!initial), on: active, value: on ? encrypt : undefined, problem, unconfirmed, several, set: setEncrypt,
  }
}
export type PgpEncryptState = ReturnType<typeof usePgpEncrypt>

export function PgpEncryptButton({ state, onChange }: { state: PgpEncryptState; onChange: (v: boolean) => void }) {
  return (
    <Tooltip content={state.on ? t('Wird mit OpenPGP verschlüsselt – klicken, um unverschlüsselt zu senden') : t('Mit OpenPGP verschlüsseln')} relationship="label">
      <Button appearance={state.on ? 'primary' : 'subtle'} icon={state.on ? <LockClosed20Filled /> : <LockOpen20Regular />} onClick={() => onChange(!state.on)} />
    </Tooltip>
  )
}

/** Zeile unter dem Text: Stand der Verschlüsselung. Unten, damit sie beim Schreiben nichts verschiebt. */
export function PgpEncryptStatus({ state }: { state: PgpEncryptState }) {
  if (!state.on) return null
  return (
    <MessageBar intent={state.problem || state.several.length ? 'warning' : 'info'} icon={state.problem || state.several.length ? undefined : <LockClosed20Filled color="#1F9E77" />} layout="multiline" style={{ flexShrink: 0 }}>
      <MessageBarBody>
        {state.problem ?? t('Text und Anhänge werden verschlüsselt. Der Betreff bleibt lesbar.')}
        {!state.problem && state.unconfirmed.length > 0 && <> {t('Noch nicht bestätigter Schlüssel: {who}', { who: state.unconfirmed.join(', ') })}</>}
        {!state.problem && state.several.length > 0 && <> {t('Für {who} sind mehrere unbestätigte Schlüssel bekannt. Solange keiner bestätigt ist, verwendet dmOffice den zuerst bekannten.', { who: state.several.join(', ') })}</>}
      </MessageBarBody>
    </MessageBar>
  )
}

/**
 * Antwort auf eine entschlüsselte Mail: Das Zitat enthält ihren Klartext. Geht die Antwort an eine andere Adresse als den Absender
 * (Antwortadresse weicht ab oder Empfänger geändert), warnen - so ließe sich sonst ein untergeschobener alter Geheimtext
 * entschlüsselt abholen. Senden bleibt möglich.
 */
export function PgpReplyWarning({ from, recipients }: { from?: string; recipients: string[] }) {
  if (!from) return null
  const sender = from.toLowerCase()
  const other = [...new Set(recipients.map(addressOf).filter(x => x.includes('@') && x.toLowerCase() !== sender))]
  if (!other.length) return null
  return (
    <MessageBar intent="warning" layout="multiline" style={{ flexShrink: 0 }}>
      <MessageBarBody>
        {t('Die verschlüsselte Mail kam von {from}. Die Antwort geht an {to}. Das Zitat enthält den entschlüsselten Text.', { to: other.join(', '), from })}
      </MessageBarBody>
    </MessageBar>
  )
}

function bar(sig: PgpSignature, from?: string): { intent: 'success' | 'info' | 'warning' | 'error'; text: string } {
  const who = sig.name ? `${sig.name} <${sig.email}>` : sig.email ?? ''
  switch (sig.state) {
    // Inline-PGP neben HTML oder weiterem Text: geprüft ist nur der signierte Textblock, nicht das, was angezeigt wird
    case 'valid': return { intent: sig.kind === 'inline' && sig.partial ? 'info' : 'success', text: t('Signiert von {who} – geprüft.', { who }) }
    case 'unconfirmed': return { intent: 'info', text: t('Signiert von {who}. Die Signatur stimmt, der Schlüssel kam aber nur per Mail und ist noch nicht bestätigt.', { who }) }
    case 'mismatch': return { intent: 'warning', text: t('Die Signatur stimmt, der Schlüssel gehört aber zu {who}, nicht zum Absender {from}.', { who, from: from ?? '' }) }
    case 'bad': return { intent: 'error', text: t('Vorsicht: Die Signatur ist ungültig. Der Inhalt wurde nach dem Signieren verändert, oder die Signatur ist gefälscht.') }
    case 'expired': return { intent: 'warning', text: t('Signiert von {who} mit einem abgelaufenen Schlüssel.', { who }) }
    case 'revoked': return { intent: 'error', text: t('Signiert von {who} mit einem zurückgezogenen Schlüssel – nicht mehr vertrauenswürdig.', { who }) }
    case 'unknown': return {
      intent: 'info', text: sig.wkdTried
        ? t('Signiert mit einem unbekannten Schlüssel ({id}). Beim Mailanbieter des Absenders ist keiner hinterlegt.', { id: sig.keyId ?? '?' })
        : t('Signiert mit einem unbekannten Schlüssel ({id}).', { id: sig.keyId ?? '?' }),
    }
    default: return { intent: 'warning', text: t('Die Mail ist signiert, die Signatur lässt sich aber nicht lesen.') }
  }
}

/** Signatur einer Mail laden (Kopf der Lese-Ansicht und Prüfbereich teilen sich den Stand) */
export function usePgpSignature(message: Message | null) {
  const [sig, setSig] = useState<PgpSignature | null>(null)
  const [keyAdded, setKeyAdded] = useState(false)
  const key = message?.pgp ? `${message.account}/${message.folder}/${message.uid}` : ''
  const now = useRef(key)
  now.current = key
  const url = (m: Message, lookup?: boolean) => `/api/mail/${encodeURIComponent(m.account)}/signature?folder=${encodeURIComponent(m.folder)}&uid=${m.uid}${lookup ? '&lookup=true' : ''}`
  const load = async (lookup?: boolean) => {
    if (!message?.pgp) return
    const r = await api.get<{ signature: PgpSignature | null; keyAdded: boolean }>(url(message, lookup))
    // Antwort zu einer Mail, die nicht mehr angezeigt wird: nicht der jetzigen zuordnen
    if (now.current !== key) return
    setSig(r.signature); setKeyAdded(r.keyAdded)
  }
  useEffect(() => {
    setSig(null); setKeyAdded(false)
    load().catch(() => { })
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { sig, keyAdded, load }
}
export type PgpState = ReturnType<typeof usePgpSignature>

/** Farbe der Signatur für das Symbol im Prüfbereich */
export const pgpIntent = (state: PgpState, from?: string) => state.sig ? bar(state.sig, from).intent : state.keyAdded ? 'info' : null

/** Balken über dem Inhalt einer signierten Mail; bei Mails, die nur einen Schlüssel mitbringen, ein kurzer Hinweis */
export function PgpBarView({ message, state }: { message: Message; state: PgpState }) {
  const { fail, notify } = useApp()
  const { sig, keyAdded, load } = state
  const [shown, setShown] = useState<KnownKey | null>(null)
  if (!sig) return keyAdded ? (
    <PaneNotice>{t('Der OpenPGP-Schlüssel des Absenders wurde gespeichert (noch nicht bestätigt).')}</PaneNotice>
  ) : null

  const { intent, text } = bar(sig, message.from?.address)
  /** Schlüssel mit allen Angaben zeigen (Kennung contactkeys); false: nicht gefunden */
  const show = async () => {
    if (!featureOn('contactkeys')) return false
    const k = await api.get<KnownKey[]>('/api/mail/pgp/keys').then(l => l.find(x => x.fingerprint.toUpperCase() === sig.fingerprint?.toUpperCase())).catch(() => undefined)
    if (k) setShown(k)
    return !!k
  }
  const confirm = async () => {
    if (!sig.fingerprint) return
    if (await show()) return
    if (!await askConfirm(t('Schlüssel bestätigen'), t('Vergleiche den Fingerabdruck mit dem Absender: {fp}. Stimmt er überein?', { fp: fingerprintText(sig.fingerprint) }), t('Stimmt überein'))) return
    try { await api.post(`/api/mail/pgp/keys/${sig.fingerprint}/confirm`); await load() } catch (e) { fail(e) }
  }
  const lookup = async () => {
    try { await load(true) } catch (e) { fail(e) }
  }
  return (
    <PaneNotice intent={intent} actions={sig.state === 'unconfirmed' ? <Button size="small" onClick={confirm}>{t('Schlüssel bestätigen')}</Button>
      : sig.state === 'unknown' && !sig.wkdTried ? <Button size="small" onClick={lookup}>{t('Beim Anbieter suchen')}</Button> : undefined}>
      {text}
      {sig.partial && <> {t('Nur ein Teil der Mail ist signiert.')}</>}
      {sig.fingerprint && <> <Tooltip content={t('Fingerabdruck: {fp}', { fp: fingerprintText(sig.fingerprint) })} relationship="description">
        <Link inline onClick={async () => { if (await show()) return; if (await copyText(sig.fingerprint!)) notify(t('Fingerabdruck kopiert')) }}>{t('Fingerabdruck')}</Link>
      </Tooltip></>}
      {shown && <PgpKeyDialog k={shown} onClose={() => setShown(null)} onChanged={() => { load().catch(fail) }} />}
    </PaneNotice>
  )
}
