import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MenuDivider, MenuItem, Text, Textarea, makeStyles, tokens,
} from '@fluentui/react-components'
import { ArrowDownload20Regular, ArrowUpload20Regular, Checkmark20Regular, Delete20Regular, Info20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { copyText, saveUrl } from '../shell/browser'
import { ContextMenu, askConfirm, useContextMenu } from '../shell/context'
import { fmtDay } from '../shell/hooks'
import { PgpAccount, PgpSettings, fingerprintText } from './Pgp'

// Öffentliche Schlüssel: ansehen, bestätigen, importieren und beim Kontakt verwalten (Kennung contactkeys)

export interface KnownKey {
  fingerprint: string; emails: string[]; userIds: string[]; source: string; confirmed: boolean
  created: string; expires?: string | null; revoked: boolean; algorithm: string; added: string
}

export const sourceText = (s: string) => ({
  own: t('eigener'), import: t('importiert'), wkd: t('vom Mailanbieter (WKD)'), attached: t('aus einem Anhang'), autocrypt: t('per Autocrypt'),
} as Record<string, string>)[s] ?? s

export const owner = (k: KnownKey) => k.userIds.join(', ') || k.emails.join(', ') || t('(ohne Adresse)')

const expired = (k: KnownKey) => !!k.expires && new Date(k.expires).getTime() < Date.now()
/** Weder abgelaufen noch zurückgezogen */
export const keyUsable = (k: KnownKey) => !expired(k) && !k.revoked
const keyUrl = (k: KnownKey) => `/api/mail/pgp/keys/${k.fingerprint}`

const useStyles = makeStyles({
  facts: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '8px 16px', margin: 0 },
  label: { color: tokens.colorNeutralForeground3 },
  value: { margin: 0, overflowWrap: 'anywhere' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase300 },
  small: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  key: { display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0, flexWrap: 'wrap' },
  list: { display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minWidth: 0 },
})

function KeyState({ k }: { k: KnownKey }) {
  return <>
    <Badge appearance="tint" color={k.confirmed ? 'success' : 'warning'}>{k.confirmed ? t('bestätigt') : t('unbestätigt')}</Badge>
    {k.revoked && <Badge appearance="tint" color="danger">{t('pgp|zurückgezogen')}</Badge>}
    {expired(k) && <Badge appearance="tint" color="danger">{t('abgelaufen')}</Badge>}
  </>
}

/** Ein Schlüssel mit allen Angaben; unbestätigt mit der Aufforderung, den Fingerabdruck zu vergleichen */
export function PgpKeyDialog({ k, onClose, onChanged }: { k: KnownKey; onClose: () => void; onChanged: () => void }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [busy, setBusy] = useState(false)
  const own = k.source === 'own'
  const ask = !k.confirmed && !own
  const set = async (confirmed: boolean) => {
    setBusy(true)
    try {
      await api.post(`${keyUrl(k)}/${confirmed ? 'confirm' : 'unconfirm'}`)
      loadKeys().catch(() => { /* letzter Stand bleibt */ })
      onChanged()
      onClose()
    } catch (e) { fail(e); setBusy(false) }
  }
  // „Name <adresse>“: Name und Adresse stehen in eigenen Zeilen
  const names = [...new Set(k.userIds.map(u => u.replace(/<[^>]*>/g, '').trim()).filter(n => n && !k.emails.includes(n.toLowerCase())))]
  const fact = (label: string, value: React.ReactNode) => <><dt className={s.label}>{label}</dt><dd className={s.value}>{value}</dd></>
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={{ maxWidth: 560 }}>
        <DialogBody>
          <DialogTitle>{ask ? t('Schlüssel bestätigen') : t('OpenPGP-Schlüssel')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {ask && <Text>{t('Vergleiche den Fingerabdruck mit dem Besitzer des Schlüssels, zum Beispiel am Telefon. Stimmt er überein, kannst du den Schlüssel bestätigen.')}</Text>}
            <dl className={s.facts}>
              {names.length > 0 && fact(t('Name'), names.join(', '))}
              {fact(t('E-Mail-Adresse'), k.emails.join(', ') || t('(ohne Adresse)'))}
              {fact(t('Fingerabdruck'), <span className={s.mono}>{fingerprintText(k.fingerprint)}</span>)}
              {fact(t('Erstellt'), fmtDay(new Date(k.created)))}
              {fact(t('Läuft ab'), k.expires ? fmtDay(new Date(k.expires)) : t('pgp|nie'))}
              {fact(t('Typ'), k.algorithm)}
              {fact(t('Herkunft'), sourceText(k.source))}
              {fact(t('Status'), <span className={s.key}><KeyState k={k} /></span>)}
            </dl>
          </DialogContent>
          <DialogActions>
            <Button onClick={async () => { if (await copyText(k.fingerprint)) notify(t('Fingerabdruck kopiert')) }}>{t('Fingerabdruck kopieren')}</Button>
            {k.confirmed && !own && <Button disabled={busy} onClick={() => set(false)}>{t('Bestätigung aufheben')}</Button>}
            <Button appearance={ask ? 'secondary' : 'primary'} onClick={onClose}>{ask ? t('Abbrechen') : t('Schließen')}</Button>
            {ask && <Button appearance="primary" disabled={busy} onClick={() => set(true)}>{t('Stimmt überein')}</Button>}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/** Zuletzt geladene Schlüssel: Der nächste Kontakt zeigt seine sofort, ohne dass die Ansicht springt */
let lastKeys: KnownKey[] = []
const listeners = new Set<(l: KnownKey[]) => void>()
const loadKeys = () => api.get<KnownKey[]>('/api/mail/pgp/keys').then(l => { lastKeys = l; listeners.forEach(f => f(l)); return l })

/** Alle bekannten Schlüssel: sofort der letzte Stand, neu geladen bei anderem key und nach jedem Bestätigen */
export function useKnownKeys(key: string) {
  const [keys, setKeys] = useState(lastKeys)
  useEffect(() => { listeners.add(setKeys); return () => { listeners.delete(setKeys) } }, [])
  useEffect(() => { loadKeys().catch(() => { /* letzter Stand bleibt */ }) }, [key])
  return keys
}

/**
 * Die Schlüssel eines Kontakts (über seine Adressen): ansehen, bestätigen, exportieren, löschen, importieren.
 * wrap: nur anzeigen, wenn es Schlüssel gibt, eingesetzt in eine eigene Zeile (Detailansicht des Kontakts).
 */
export function ContactKeys({ emails, wrap }: { emails: string[]; wrap?: (content: React.ReactNode) => React.ReactNode }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [keys, setKeys] = useState<KnownKey[]>(lastKeys)
  const [shown, setShown] = useState<KnownKey | null>(null)
  const [importing, setImporting] = useState(false)
  const menu = useContextMenu<KnownKey>()
  const load = () => loadKeys().then(l => { setKeys(l); return l })
  useEffect(() => { load().catch(() => { /* ohne Liste bleibt die Zeile leer */ }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const addresses = emails.map(e => e.trim().toLowerCase()).filter(Boolean)
  const belongs = (k: KnownKey) => k.emails.some(e => addresses.includes(e.toLowerCase()))
  const mine = keys.filter(belongs)
  const remove = async (k: KnownKey) => {
    if (!await askConfirm('', t('Diesen Schlüssel löschen?'))) return
    try { await api.del(keyUrl(k)); await load() } catch (e) { fail(e) }
  }
  const imported = async (fingerprints: string[]) => {
    setImporting(false)
    try {
      const l = await load()
      if (!l.some(k => fingerprints.includes(k.fingerprint) && belongs(k)))
        notify(t('Der Schlüssel gehört zu keiner E-Mail-Adresse dieses Kontakts'), t('Er steht in den Einstellungen unter OpenPGP bei den Kontaktschlüsseln.'), 'warning')
    } catch (e) { fail(e) }
  }
  if (wrap && !mine.length && !importing) return null
  const content = (
    // Das Kontaktformular fängt Strg+S und Esc ab - aus den Dialogen hier darf nichts dorthin
    <div className={s.list} onKeyDown={e => e.stopPropagation()}>
      {mine.map(k => (
        <div key={k.fingerprint} onContextMenu={e => menu.open(e, k)}>
          <div className={s.key}>
            <KeyState k={k} />
            <Text size={200}>{k.algorithm} · {t('erstellt am {date}', { date: fmtDay(new Date(k.created)) })}</Text>
            <span style={{ display: 'flex' }}>
              <Button size="small" appearance="subtle" icon={<Info20Regular />} title={t('Ansehen')} aria-label={t('Ansehen')} onClick={() => setShown(k)} />
              {!k.confirmed && k.source !== 'own' && <Button size="small" appearance="subtle" icon={<Checkmark20Regular />} title={t('Bestätigen')} aria-label={t('Bestätigen')} onClick={() => setShown(k)} />}
              <Button size="small" appearance="subtle" icon={<ArrowDownload20Regular />} title={t('Exportieren')} aria-label={t('Exportieren')} onClick={() => saveUrl(`${keyUrl(k)}/export`)} />
              {k.source !== 'own' && <Button size="small" appearance="subtle" icon={<Delete20Regular />} title={t('Löschen')} aria-label={t('Löschen')} onClick={() => remove(k)} />}
            </span>
          </div>
          <div className={s.small}>{fingerprintText(k.fingerprint)}</div>
        </div>
      ))}
      {!wrap && <div><Button size="small" appearance="subtle" icon={<ArrowUpload20Regular />} onClick={() => setImporting(true)}>{t('Öffentlichen Schlüssel importieren')}</Button></div>}
      {menu.ctx && (() => {
        const k = menu.ctx.data
        return (
          <ContextMenu at={menu.ctx.at} onClose={menu.close}>
            <MenuItem icon={<Info20Regular />} onClick={() => setShown(k)}>{t('Ansehen')}</MenuItem>
            {!k.confirmed && k.source !== 'own' && <MenuItem icon={<Checkmark20Regular />} onClick={() => setShown(k)}>{t('Bestätigen')}</MenuItem>}
            <MenuItem icon={<ArrowUpload20Regular />} onClick={() => setImporting(true)}>{t('Öffentlichen Schlüssel importieren')}</MenuItem>
            <MenuItem icon={<ArrowDownload20Regular />} onClick={() => saveUrl(`${keyUrl(k)}/export`)}>{t('Exportieren')}</MenuItem>
            {k.source !== 'own' && <MenuDivider />}
            {k.source !== 'own' && <MenuItem icon={<Delete20Regular />} onClick={() => remove(k)}>{t('Löschen')}</MenuItem>}
          </ContextMenu>
        )
      })()}
      {shown && <PgpKeyDialog k={shown} onClose={() => setShown(null)} onChanged={() => { load().catch(fail) }} />}
      {importing && <ImportDialog target="public" onClose={() => setImporting(false)} onDone={(_, f) => { void imported(f ?? []) }} />}
    </div>
  )
  return <>{wrap ? wrap(content) : content}</>
}

/** Schlüssel als Text einfügen oder aus einer Datei (.asc, .gpg, .pgp, .key); beim eigenen mit Passwort */
export function ImportDialog({ target, onClose, onDone }: {
  target: PgpAccount | 'public'; onClose: () => void
  /** s: neuer Stand der eigenen Schlüssel; imported: Fingerabdrücke der übernommenen öffentlichen Schlüssel */
  onDone: (s?: PgpSettings, imported?: string[]) => void
}) {
  const { fail, notify } = useApp()
  const [key, setKey] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const own = target !== 'public'
  const pick = async (f?: File) => {
    if (!f) return
    const buf = new Uint8Array(await f.arrayBuffer())
    // Binärdateien (.gpg) in eine ASCII-Hülle, damit sie ins Textfeld passen
    const text = new TextDecoder().decode(buf)
    setKey(/-----BEGIN PGP/.test(text) ? text : binaryArmor(buf, own))
  }
  const run = async () => {
    setBusy(true)
    try {
      if (own) {
        const r = await api.post<{ state: PgpSettings; warning?: string | null }>(`/api/mail/pgp/${encodeURIComponent(target.id)}/import`, { key, passphrase: pass || null })
        if (r.warning) notify(t('Importiert – mit Hinweis'), r.warning, 'warning')
        else notify(t('Schlüssel importiert'))
        onDone(r.state)
      } else {
        const r = await api.post<{ imported: string[] }>('/api/mail/pgp/keys', { key })
        notify(t('{n} Schlüssel importiert', { n: r.imported.length }))
        onDone(undefined, r.imported)
      }
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{own ? t('Eigenen Schlüssel importieren') : t('Öffentlichen Schlüssel importieren')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {own && <Text>{t('Den privaten Schlüssel einfügen, z. B. aus „gpg --export-secret-keys --armor“. dmOffice speichert ihn ohne das Passwort, geschützt durch die Verschlüsselung deiner Daten auf dem Server.')}</Text>}
            <Field label={t('Schlüssel')}>
              <Textarea value={key} onChange={(_, d) => setKey(d.value)} rows={8} resize="vertical" placeholder="-----BEGIN PGP …" style={{ fontFamily: tokens.fontFamilyMonospace }} />
            </Field>
            <div><Button size="small" onClick={() => file.current?.click()}>{t('Aus Datei …')}</Button></div>
            <input ref={file} type="file" accept=".asc,.gpg,.pgp,.key,.txt" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} />
            {own && <Field label={t('Passwort des Schlüssels (falls gesetzt)')}><Input type="password" value={pass} onChange={(_, d) => setPass(d.value)} /></Field>}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={busy || !key.trim()} onClick={run}>{t('Importieren')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/** Binärer Schlüssel in eine ASCII-Hülle (ohne Prüfsumme - die ist optional) */
function binaryArmor(buf: Uint8Array, secret: boolean) {
  let bin = ''
  buf.forEach(b => { bin += String.fromCharCode(b) })
  const b64 = btoa(bin).replace(/(.{64})/g, '$1\n')
  const kind = secret ? 'PRIVATE' : 'PUBLIC'
  return `-----BEGIN PGP ${kind} KEY BLOCK-----\n\n${b64}\n-----END PGP ${kind} KEY BLOCK-----\n`
}
