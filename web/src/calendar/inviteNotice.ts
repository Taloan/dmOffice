import { t } from '../i18n'

/** Antwort des Servers beim Speichern oder Löschen eines Termins; viaChat…: der Teil, den Pukki im Chat überbringt */
export interface Sent { invited?: number; cancelled?: number; viaChatInvited?: number; viaChatCancelled?: number; error?: string }

/** Was hinausging: per Mail in den Postausgang, an Benutzer dieses dmOffice über Pukki im Chat. Leer: nichts. */
export function inviteNotice(r: Sent | undefined): string[] {
  const all = r?.invited || r?.cancelled || 0
  const chat = (r?.invited ? r.viaChatInvited : r?.viaChatCancelled) ?? 0
  const lines: string[] = []
  if (all > chat) lines.push(r?.invited ? t('Einladung an {n} Teilnehmer im Postausgang', { n: all - chat }) : t('Absage an {n} Teilnehmer im Postausgang', { n: all - chat }))
  if (chat > 0) lines.push(r?.invited ? t('Einladung an {n} Benutzer über Pukki im Chat', { n: chat }) : t('Absage an {n} Benutzer über Pukki im Chat', { n: chat }))
  return lines
}
