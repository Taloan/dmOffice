// Symbol vor dem Absendernamen (Kennung contactkeys): Gehört zur Adresse ein bestätigter Schlüssel, und ist die Mail damit signiert?
import { Button, Tooltip, makeStyles, tokens } from '@fluentui/react-components'
import { Key20Filled, Key20Regular, ShieldCheckmark20Filled } from '@fluentui/react-icons'
import { useState } from 'react'
import { featureOn, Message } from '../api'
import { t } from '../i18n'
import type { PgpState } from './Pgp'
import { KnownKey, PgpKeyDialog, keyUsable, useKnownKeys } from './PgpKeys'
import { SenderTrust, senderTrust } from './senderTrust'

const useStyles = makeStyles({
  button: { minWidth: 'auto', width: '24px', height: '24px', padding: 0, marginRight: '4px', verticalAlign: 'middle' },
  signed: { color: tokens.colorPaletteGreenForeground1 },
  confirmed: { color: tokens.colorBrandForeground1 },
  unconfirmed: { color: tokens.colorNeutralForeground3 },
})

export function SenderKey({ message, state }: { message: Message; state: PgpState }) {
  return featureOn('pgp') && featureOn('contactkeys') ? <Mark message={message} state={state} /> : null
}

function Mark({ message, state }: { message: Message; state: PgpState }) {
  const s = useStyles()
  const keys = useKnownKeys(`${message.account}/${message.folder}/${message.uid}/${state.keyAdded}/${state.sig?.state ?? ''}`)
  const [shown, setShown] = useState<KnownKey | null>(null)
  // „key“: Die Mail bringt nur einen Schlüssel mit, sie ist nicht signiert
  const signed = message.pgp === 'mime' || message.pgp === 'inline'
  const found = senderTrust({
    from: message.from?.address, junk: !!message.junk, suspicious: !!message.phish?.length, signed, sig: state.sig,
    keys: keys.map(k => ({ ...k, usable: keyUsable(k) })),
  })
  const label: Record<SenderTrust, string> = {
    signed: t('Signatur geprüft, Schlüssel bestätigt'),
    confirmed: signed ? t('Schlüssel bestätigt') : t('Schlüssel bestätigt, diese E-Mail ist nicht signiert'),
    unconfirmed: t('Schlüssel noch nicht bestätigt'),
  }
  return <>
    {found && <Tooltip content={label[found.trust]} relationship="label">
      <Button className={s.button} appearance="transparent" size="small" onClick={() => setShown(found.key)}
        icon={found.trust === 'signed' ? <ShieldCheckmark20Filled className={s.signed} />
          : found.trust === 'confirmed' ? <Key20Filled className={s.confirmed} /> : <Key20Regular className={s.unconfirmed} />} />
    </Tooltip>}
    {shown && <PgpKeyDialog k={shown} onClose={() => setShown(null)} onChanged={() => { state.load().catch(() => { /* Symbol bleibt beim bisherigen Stand */ }) }} />}
  </>
}
