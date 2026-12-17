import {
  Badge, Button, MenuDivider, MenuItem, Switch, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { ArrowDownload20Regular, ArrowUpload20Regular, Checkmark20Regular, Delete20Regular, Info20Regular, Key20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { AdminTable } from '../admin/AdminTable'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { fingerprintText, PgpAccount, pgpChanged, PgpSettings } from '../mail/Pgp'
import { ImportDialog, KnownKey, PgpKeyDialog, owner, sourceText } from '../mail/PgpKeys'
import { fmtDay } from '../shell/hooks'
import { ContextMenu, askConfirm, useContextMenu } from '../shell/context'
import { Hint, Section, SectionTabs } from './parts'

const useStyles = makeStyles({
  account: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  row: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, wordBreak: 'break-all' },
})

/** Einstellungen → E-Mail → OpenPGP: eigene Schlüssel je Konto, Signieren, bekannte Schlüssel anderer, WKD. */
export function OpenPgpSettings() {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [st, setSt] = useState<PgpSettings | null>(null)
  const [keys, setKeys] = useState<KnownKey[]>([])
  const [importFor, setImportFor] = useState<PgpAccount | 'public' | null>(null)
  // Rechtsklick (Kennung ctxall) auf ein eigenes Konto oder einen Schlüssel anderer: dieselben Aktionen wie die Knöpfe
  const menu = useContextMenu<{ account: PgpAccount } | { key: KnownKey }>()
  const ctxall = featureOn('ctxall')
  // Schlüssel im Dialog mit allen Angaben ansehen und bestätigen (Kennung contactkeys)
  const details = featureOn('contactkeys')
  const [shown, setShown] = useState<KnownKey | null>(null)
  const apply = (n: PgpSettings) => { setSt(n); pgpChanged(n) }
  const loadKeys = () => api.get<KnownKey[]>('/api/mail/pgp/keys').then(setKeys).catch(fail)
  useEffect(() => { api.get<PgpSettings>('/api/mail/pgp/settings').then(apply).catch(fail); loadKeys() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (change: { wkd?: boolean; accounts?: { id: string; sign?: boolean; attachKey?: boolean; autocrypt?: boolean }[] }) => {
    try { apply(await api.put<PgpSettings>('/api/mail/pgp/settings', change)) } catch (e) { fail(e) }
  }
  const generate = async (a: PgpAccount) => {
    try { apply(await api.post<PgpSettings>(`/api/mail/pgp/${encodeURIComponent(a.id)}/generate`)); loadKeys(); notify(t('Schlüssel erzeugt')) } catch (e) { fail(e) }
  }
  const remove = async (a: PgpAccount) => {
    if (!await askConfirm(t('Schlüssel entfernen?'), t('Mit diesem Konto lässt sich danach nicht mehr signieren. Wer deinen öffentlichen Schlüssel schon hat, kann alte Mails weiter prüfen. Zum Lesen bereits erhaltener verschlüsselter E-Mails bleibt der private Schlüssel gespeichert.'), t('Entfernen'))) return
    try { apply(await api.del<PgpSettings>(`/api/mail/pgp/${encodeURIComponent(a.id)}/key`)); loadKeys() } catch (e) { fail(e) }
  }

  const confirmKey = async (k: KnownKey) => {
    if (details) { setShown(k); return }
    if (!await askConfirm(t('Schlüssel bestätigen'), t('Vergleiche den Fingerabdruck mit dem Absender: {fp}. Stimmt er überein?', { fp: fingerprintText(k.fingerprint) }), t('Stimmt überein'))) return
    try { await api.post(`/api/mail/pgp/keys/${k.fingerprint}/confirm`); loadKeys() } catch (e) { fail(e) }
  }
  const removeKey = async (k: KnownKey) => {
    if (!await askConfirm('', t('Diesen Schlüssel löschen?'))) return
    try { await api.del(`/api/mail/pgp/keys/${k.fingerprint}`); loadKeys() } catch (e) { fail(e) }
  }

  if (!st) return null
  return (
    <>
      <SectionTabs page="openpgp">
        <Section title={t('Eigene Schlüssel')} hint={t('Mit einem eigenen Schlüssel signierst du deine Mails. Der private Schlüssel liegt verschlüsselt auf dem dmOffice-Server.')}>
          {st.accounts.map(a => (
            <div key={a.id} className={s.account} onContextMenu={ctxall ? e => menu.open(e, { account: a }) : undefined}>
              <Text weight="semibold">{a.email || a.name}</Text>
              {a.key ? <>
                <span className={s.mono}>{fingerprintText(a.key.fingerprint)}</span>
                <Hint>{t('{algo}, erstellt am {date}', { algo: a.key.algorithm, date: fmtDay(new Date(a.key.created)) })}{a.key.expires ? ' · ' + t('läuft ab am {date}', { date: fmtDay(new Date(a.key.expires)) }) : ''} · {a.key.userIds.join(', ')}</Hint>
                {!a.key.matches && <Text style={{ color: tokens.colorPaletteMarigoldForeground2 }}>{t('Die Adresse des Kontos steht nicht in diesem Schlüssel – Empfänger sehen die Signatur dann nicht als passend an.')}</Text>}
                <Switch checked={a.sign} label={t('Neue Mails standardmäßig signieren (im Editor umschaltbar)')} onChange={(_, d) => save({ accounts: [{ id: a.id, sign: d.checked }] })} />
                <Switch checked={a.attachKey} label={t('Öffentlichen Schlüssel an signierte Mails anhängen')} onChange={(_, d) => save({ accounts: [{ id: a.id, attachKey: d.checked }] })} />
                <Switch checked={a.autocrypt} label={t('Kopfzeile „Autocrypt“ mit dem öffentlichen Schlüssel setzen')} onChange={(_, d) => save({ accounts: [{ id: a.id, autocrypt: d.checked }] })} />
                <div className={s.row}>
                  <Button icon={<ArrowDownload20Regular />} as="a" href={`/api/mail/pgp/${encodeURIComponent(a.id)}/public`}>{t('Öffentlichen Schlüssel exportieren')}</Button>
                  <Button icon={<Delete20Regular />} appearance="subtle" onClick={() => remove(a)}>{t('Entfernen')}</Button>
                </div>
              </> : (
                <div className={s.row}>
                  <Button icon={<Key20Regular />} appearance="primary" onClick={() => generate(a)}>{t('Schlüssel erzeugen')}</Button>
                  <Button icon={<ArrowUpload20Regular />} onClick={() => setImportFor(a)}>{t('Schlüssel importieren')}</Button>
                  <Hint>{t('Erzeugt wird ein Ed25519-Schlüssel (mit Curve25519 zum Verschlüsseln).')}</Hint>
                </div>
              )}
            </div>
          ))}
          {!st.accounts.length && <Hint>{t('Noch kein E-Mail-Konto eingerichtet.')}</Hint>}
        </Section>
        <Section title={t('Kontaktschlüssel')} hint={t('Öffentliche Schlüssel von Absendern übernimmt dmOffice aus angehängten Schlüsseln und Autocrypt-Kopfzeilen. Aus einer Mail gelten sie erst als geprüft, wenn du den Fingerabdruck bestätigst.')} last>
          <Switch checked={st.wkd} label={t('Unbekannte Schlüssel beim Mailanbieter des Absenders nachschlagen (WKD)')} onChange={(_, d) => save({ wkd: d.checked })} />
          <Hint>{t('Nur bei signierten Mails mit unbekanntem Schlüssel, nie bei Junk, höchstens einmal am Tag je Absender. Der Anbieter des Absenders erfährt dabei, dass die Mail geöffnet wurde.')}</Hint>
          <div className={s.row}><Button icon={<ArrowUpload20Regular />} onClick={() => setImportFor('public')}>{t('Öffentlichen Schlüssel importieren')}</Button></div>
          <AdminTable<KnownKey> id="mail.pgpkeys" rows={keys.filter(k => k.source !== 'own')} rowKey={k => k.fingerprint}
            empty={t('Noch keine Kontaktschlüssel.')}
            onRowContextMenu={ctxall ? (e, k) => menu.open(e, { key: k }) : undefined}
            cols={[
              { key: 'name', label: () => t('Name'), width: 190, sort: owner, render: k => <Text weight="semibold">{owner(k)}</Text> },
              { key: 'fp', label: () => t('Fingerabdruck'), width: 0, render: k => <span className={s.mono}>{fingerprintText(k.fingerprint)}</span> },
              { key: 'state', label: () => t('Status'), width: 130, sort: k => k.revoked ? 2 : k.confirmed ? 0 : 1, render: k => <div className={s.row}>
                <Badge appearance="tint" color={k.confirmed ? 'success' : 'warning'}>{k.confirmed ? t('bestätigt') : t('unbestätigt')}</Badge>
                {k.revoked && <Badge appearance="tint" color="danger">{t('pgp|zurückgezogen')}</Badge>}
              </div> },
              { key: 'source', label: () => t('Herkunft'), width: 180, sort: k => k.added, render: k => <Hint>{k.algorithm} · {sourceText(k.source)} · {fmtDay(new Date(k.added))}</Hint> },
              { key: 'actions', label: () => t('Aktionen'), width: details ? 150 : 120, fixed: true, render: k => <div style={{ display: 'flex' }}>
                {details && <Button size="small" appearance="subtle" icon={<Info20Regular />} title={t('Ansehen')} aria-label={t('Ansehen')} onClick={() => setShown(k)} />}
                {!k.confirmed && <Button size="small" appearance="subtle" icon={<Checkmark20Regular />} title={t('Bestätigen')} aria-label={t('Bestätigen')} onClick={() => confirmKey(k)} />}
                <Button size="small" appearance="subtle" icon={<ArrowDownload20Regular />} as="a" href={`/api/mail/pgp/keys/${k.fingerprint}/export`} title={t('Exportieren')} aria-label={t('Exportieren')} />
                <Button size="small" appearance="subtle" icon={<Delete20Regular />} title={t('Löschen')} aria-label={t('Löschen')} onClick={() => removeKey(k)} />
              </div> },
            ]} />
        </Section>
      </SectionTabs>
      {menu.ctx && (() => {
        const d = menu.ctx.data
        if ('key' in d) {
          const k = d.key
          return (
            <ContextMenu at={menu.ctx.at} onClose={menu.close}>
              {details && <MenuItem icon={<Info20Regular />} onClick={() => setShown(k)}>{t('Ansehen')}</MenuItem>}
              {!k.confirmed && <MenuItem icon={<Checkmark20Regular />} onClick={() => confirmKey(k)}>{t('Bestätigen')}</MenuItem>}
              <MenuItem icon={<ArrowDownload20Regular />} onClick={() => { location.href = `/api/mail/pgp/keys/${k.fingerprint}/export` }}>{t('Exportieren')}</MenuItem>
              <MenuDivider />
              <MenuItem icon={<Delete20Regular />} onClick={() => removeKey(k)}>{t('Löschen')}</MenuItem>
            </ContextMenu>
          )
        }
        const a = d.account
        return (
          <ContextMenu at={menu.ctx.at} onClose={menu.close}>
            {a.key ? <>
              <MenuItem icon={<ArrowDownload20Regular />} onClick={() => { location.href = `/api/mail/pgp/${encodeURIComponent(a.id)}/public` }}>{t('Öffentlichen Schlüssel exportieren')}</MenuItem>
              <MenuDivider />
              <MenuItem icon={<Delete20Regular />} onClick={() => remove(a)}>{t('Entfernen')}</MenuItem>
            </> : <>
              <MenuItem icon={<Key20Regular />} onClick={() => generate(a)}>{t('Schlüssel erzeugen')}</MenuItem>
              <MenuItem icon={<ArrowUpload20Regular />} onClick={() => setImportFor(a)}>{t('Schlüssel importieren')}</MenuItem>
            </>}
          </ContextMenu>
        )
      })()}
      {shown && <PgpKeyDialog k={shown} onClose={() => setShown(null)} onChanged={loadKeys} />}
      {importFor && <ImportDialog target={importFor} onClose={() => setImportFor(null)} onDone={n => {
        if (n) apply(n)
        loadKeys()
        setImportFor(null)
      }} />}
    </>
  )
}
