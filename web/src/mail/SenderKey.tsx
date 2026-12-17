// Symbol vor dem Absendernamen (Kennung contactkeys): Gehört zur Adresse ein bestätigter Schlüssel, und ist die Mail damit signiert?
import { Button, Popover, PopoverSurface, PopoverTrigger, Tooltip, makeStyles, tokens } from '@fluentui/react-components'
import { Key20Filled, Key20Regular, ShieldCheckmark20Filled, ShieldCheckmark20Regular, ShieldError20Filled, ShieldQuestion20Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { featureOn, Message } from '../api'
import { t } from '../i18n'
import { PgpBarView, pgpIntent, PgpState } from './Pgp'
import { KnownKey, PgpKeyDialog, keyUsable, useKnownKeys } from './PgpKeys'
import { SenderTrust, senderTrust } from './senderTrust'

const useStyles = makeStyles({
  button: { minWidth: 'auto', width: '24px', height: '24px', padding: 0, marginRight: '4px', verticalAlign: 'middle' },
  signed: { color: tokens.colorPaletteGreenForeground1 },
  confirmed: { color: tokens.colorBrandForeground1 },
  unconfirmed: { color: tokens.colorNeutralForeground3 },
  warning: { color: tokens.colorPaletteMarigoldForeground1 },
  error: { color: tokens.colorPaletteRedForeground1 },
  surface: { maxWidth: '380px' },
})

/** Das Symbol am Absender zeigt alles zur Signatur; der Prüfbereich oben rechts lässt sie dann weg */
export const senderKeyOn = () => featureOn('pgp') && featureOn('contactkeys')

export function SenderKey({ message, state }: { message: Message; state: PgpState }) {
  return senderKeyOn() ? <Mark message={message} state={state} /> : null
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
    partial: t('Nur ein Teil der Mail ist signiert.'),
    unknown: t('Signiert mit einem unbekannten Schlüssel'),
    problem: t('Problem mit der Signatur'),
  }
  const error = pgpIntent(state, message.from?.address) === 'error'
  const icon = found && {
    signed: <ShieldCheckmark20Filled className={s.signed} />,
    confirmed: <Key20Filled className={s.confirmed} />,
    unconfirmed: <Key20Regular className={s.unconfirmed} />,
    partial: <ShieldCheckmark20Regular className={s.unconfirmed} />,
    unknown: <ShieldQuestion20Regular className={s.unconfirmed} />,
    problem: <ShieldError20Filled className={error ? s.error : s.warning} />,
  }[found.trust]
  // Sonst öffnet die Eingabetaste die Mail in einem eigenen Fenster (Tasten der Mailliste)
  const keep = (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation() }
  return <>
    {found?.key && <Tooltip content={label[found.trust]} relationship="label">
      <Button className={s.button} appearance="transparent" size="small" icon={icon} onClick={() => setShown(found.key!)} onKeyDown={keep} />
    </Tooltip>}
    {found && !found.key && <Popover withArrow positioning="below-start">
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content={label[found.trust]} relationship="label">
          <Button className={s.button} appearance="transparent" size="small" icon={icon} onKeyDown={keep} />
        </Tooltip>
      </PopoverTrigger>
      <PopoverSurface className={s.surface}><PgpBarView message={message} state={state} /></PopoverSurface>
    </Popover>}
    {shown && <PgpKeyDialog k={shown} onClose={() => setShown(null)} onChanged={() => { state.load().catch(() => { /* Symbol bleibt beim bisherigen Stand */ }) }} />}
  </>
}
