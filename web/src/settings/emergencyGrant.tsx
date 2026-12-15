// Notfallzugang sofort gewähren und gewährte Zugänge beenden (Kennung emergrant): Bestätigung mit Passwort (und Code),
// Liste der gewährten Zugänge hinter dem roten Abzeichen, Notfallpaket deaktivieren.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Text, makeStyles, tokens } from '@fluentui/react-components'
import { api } from '../api'
import { t } from '../i18n'
import { askConfirm, askPassword } from '../shell/context'
import { contentText, type ContentPart } from './emergencyContent'
import { fmtStamp } from '../shell/hooks'

/** Gleicher Name wie EMERGENCY_CHANGED in EmergencySettings - Abzeichen und Einstellungen laden neu. */
const CHANGED = 'dmoffice:emergency'
const changed = () => window.dispatchEvent(new Event(CHANGED))

const when = (iso: string) => fmtStamp(iso)

interface ToDecide { id: string; packageName: string; own: boolean; requesterName: string; due: string; content: string; parts?: ContentPart[] }

/**
 * „Sofort gewähren“: fragt das Passwort (bei Zwei-Faktor-Anmeldung auch den Code) und gewährt die Anfrage ohne Frist.
 * Fehler (falsches Passwort, Anfrage nicht mehr offen) wirft sie weiter. Rückgabe: gewährt.
 */
export async function grantNow(requestId: string): Promise<boolean> {
  const [confirm, data] = await Promise.all([
    api.get<{ mode: string }>('/api/emergency/confirm'),
    api.get<{ toDecide: ToDecide[] }>('/api/emergency'),
  ])
  const r = data.toDecide.find(x => x.id === requestId && x.own)
  if (!r) throw new Error(t('Diese Anfrage ist nicht mehr offen.'))
  const text = t('{who} erhält sofort Zugriff auf {content} und nicht erst am {when}. Den Zugriff kannst du jederzeit wieder beenden.',
    { who: r.requesterName, content: contentText(r.parts, r.content), when: when(r.due) })
  const c = await askPassword(t('Notfallzugang „{name}“ sofort gewähren', { name: r.packageName }), confirm.mode.includes('code'), t('Sofort gewähren'), text)
  if (!c) return false
  await api.post(`/api/emergency/requests/${requestId}/grant`, c)
  changed()
  return true
}

/** Notfallpaket deaktivieren - mit Rückfrage, was dabei endet. Rückgabe: deaktiviert. */
export async function disablePackage(id: string, name: string): Promise<boolean> {
  if (!await askConfirm(t('Notfallpaket „{name}“ deaktivieren?', { name }),
    t('Gewährte Zugänge und offene Anfragen dieses Notfallpakets enden sofort. Anfordern lässt sich das Notfallpaket erst wieder, wenn du es erneut aktivierst.'),
    t('Deaktivieren'))) return false
  await api.post(`/api/emergency/packages/${id}/disabled`, { disabled: true })
  changed()
  return true
}

export interface Granted { id: string; package: string; packageName: string; requesterName: string; since: string | null; account: boolean; disabled: boolean }

const useStyles = makeStyles({
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '8px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  text: { flex: '1 1 220px' },
  muted: { color: tokens.colorNeutralForeground3 },
})

/** Hinter dem roten Abzeichen: gewährte Zugänge auf die eigenen Notfallpakete, je Zugang beenden oder das Notfallpaket deaktivieren. */
export function GrantedDialog({ granted, onClose, fail }: { granted: Granted[]; onClose: () => void; fail: (e: unknown) => void }) {
  const s = useStyles()
  const end = async (g: Granted) => {
    if (!await askConfirm('', t('Der Zugriff von {who} über „{name}“ endet sofort.', { who: g.requesterName, name: g.packageName }), t('Zugriff beenden'))) return
    try { await api.post(`/api/emergency/requests/${g.id}/revoke`); changed() } catch (e) { fail(e) }
  }
  const disable = async (g: Granted) => {
    try { if (await disablePackage(g.package, g.packageName)) changed() } catch (e) { fail(e) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 560 }}>
        <DialogBody>
          <DialogTitle>{t('Gewährte Notfallzugänge')}</DialogTitle>
          <DialogContent>
            <Text block>{t('Diese Benutzer haben über deine Notfallpakete Zugriff erhalten. Den Zugriff kannst du hier sofort beenden.')}</Text>
            {granted.map(g => (
              <div key={g.id} className={s.row}>
                <div className={s.text}>
                  <Text block weight="semibold">{g.requesterName}</Text>
                  <Text block size={200} className={s.muted}>
                    {g.since ? t('„{name}“ · seit {when}', { name: g.packageName, when: when(g.since) }) : t('„{name}“', { name: g.packageName })}
                    {g.account ? ' · ' + t('ganzes Konto') : ''}
                  </Text>
                </div>
                <Button size="small" appearance="primary" onClick={() => end(g)}>{t('Zugriff beenden')}</Button>
                {!g.disabled && <Button size="small" onClick={() => disable(g)}>{t('Notfallpaket deaktivieren')}</Button>}
              </div>
            ))}
            {granted.length === 0 && <Text block className={s.muted}>{t('Alle Notfallzugänge sind beendet.')}</Text>}
          </DialogContent>
          <DialogActions><Button onClick={onClose}>{t('Schließen')}</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
