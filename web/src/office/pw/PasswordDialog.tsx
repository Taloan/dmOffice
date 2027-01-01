// [feature:officepw]
// Passwortabfrage beim Öffnen und Dialog zum Festlegen eines Passworts für Office-Dateien
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Text } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import { type ReactNode, useCallback, useRef, useState } from 'react'
import { t } from '../../i18n'
import { PwError } from './errors.ts'
import { PwCancelled } from './index.ts'
import { passwordScope } from './scope.ts'

/** Meldung für Fehler beim Öffnen oder Schützen; null, wenn es kein Passwortfehler ist */
export function pwErrorText(e: unknown): string | null {
  if (!(e instanceof PwError)) return null
  if (e.code === 'tooBig') return t('Die Datei ist zu groß.')
  if (e.code === 'broken') return t('Die geschützte Datei ist beschädigt und lässt sich nicht öffnen.')
  return t('Die Datei ist mit einem Verfahren geschützt, das dmOffice nicht öffnen kann.')
}
export const isCancelled = (e: unknown) => e instanceof PwCancelled
export const failMessage = (e: unknown, other: (e: unknown) => string) => pwErrorText(e) ?? other(e)

/** ask für unlock(); dialog muss irgendwo im Baum stehen. Ein Abbruch liefert null. */
export function usePasswordAsk(name: string): { ask: (wrong: boolean, /** andere Datei als die offene */ file?: string) => Promise<string | null>; dialog: ReactNode } {
  const [state, setState] = useState<{ wrong: boolean; file?: string } | null>(null), [value, setValue] = useState('')
  const done = useRef<((p: string | null) => void) | null>(null)
  const ask = useCallback((wrong: boolean, file?: string) => new Promise<string | null>(res => { done.current = res; setValue(''); setState({ wrong, file }) }), [])
  const finish = (p: string | null) => { const d = done.current; done.current = null; setState(null); d?.(p) }
  const dialog = state && <Dialog open modalType="alert">
    <DialogSurface style={dialogWidth(440)}>
      <form onSubmit={e => { e.preventDefault(); if (value) finish(value) }}>
        <DialogBody>
          <DialogTitle>{t('Passwort eingeben')}</DialogTitle>
          <DialogContent>
            <Text block style={{ overflowWrap: 'anywhere', marginBottom: 12 }}>{t('Die Datei {name} ist mit einem Passwort geschützt.', { name: (state.file ?? name).replace(/^.*\//, '') })}</Text>
            <Field label={t('Passwort')} validationState={state.wrong ? 'error' : 'none'} validationMessage={state.wrong ? t('Das Passwort ist falsch.') : undefined}>
              <Input type="password" autoFocus value={value} onChange={(_e, d) => setValue(d.value)} autoComplete="off" />
            </Field>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish(null)}>{t('Abbrechen')}</Button>
            <Button appearance="primary" type="submit" disabled={!value}>{t('Öffnen')}</Button>
          </DialogActions>
        </DialogBody>
      </form>
    </DialogSurface>
  </Dialog>
  return { ask, dialog }
}

/** Passwort für das Speichern festlegen, ändern oder entfernen; onDone(null) entfernt es */
export function SetPasswordDialog({ current, onDone, onClose, hints, own }: { /** Eigenes Format offen: Das Passwort schützt nicht diese Datei */ own?: boolean; /** weitere Hinweise des Programms, das die Datei schreibt */ hints?: string[]; current: string | undefined; onDone: (password: string | null) => void; onClose: () => void }) {
  const [a, setA] = useState(''), [b, setB] = useState(''), [touched, setTouched] = useState(false)
  const mismatch = a !== b
  const ok = () => { setTouched(true); if (a && !mismatch) onDone(a) }
  return <Dialog open modalType="alert">
    <DialogSurface style={dialogWidth(440)}>
      <form onSubmit={e => { e.preventDefault(); ok() }}>
        <DialogBody>
          <DialogTitle>{t('Passwort festlegen')}</DialogTitle>
          <DialogContent>
            <Text block style={{ marginBottom: 12 }}>{passwordScope(!!own, t)}</Text>
            {hints?.map(h => <Text key={h} block style={{ marginBottom: 12 }}>{h}</Text>)}
            <Field label={t('Passwort')}><Input type="password" autoFocus value={a} onChange={(_e, d) => setA(d.value)} autoComplete="new-password" /></Field>
            <Field label={t('Passwort wiederholen')} style={{ marginTop: 8 }} validationState={touched && mismatch ? 'error' : 'none'} validationMessage={touched && mismatch ? t('Die Passwörter stimmen nicht überein.') : undefined}>
              <Input type="password" value={b} onChange={(_e, d) => setB(d.value)} autoComplete="new-password" />
            </Field>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{t('Abbrechen')}</Button>
            {current !== undefined && <Button onClick={() => onDone(null)}>{t('Passwort entfernen')}</Button>}
            <Button appearance="primary" type="submit" disabled={!a}>{t('Übernehmen')}</Button>
          </DialogActions>
        </DialogBody>
      </form>
    </DialogSurface>
  </Dialog>
}

/** Passwort der geöffneten oder zu speichernden Datei; schreibt es auch in io, damit Speichern im Originalformat es verwendet. Ohne io.locks ist eine .dmdoc oder .dmtable offen */
/** changed: nach Übernehmen oder Entfernen; das Dokument muss danach als geändert gelten, sonst bleibt die Datei beim Schließen unverändert */
export function usePasswordSetting(io: { password?: string; locks?: true } | undefined, changed?: () => void) {
  const [password, setPassword] = useState(io?.password), [open, setOpen] = useState(false)
  const apply = (p: string | null) => { const v = p ?? undefined; setPassword(v); if (io) io.password = v; setOpen(false); if (v !== password) changed?.() }
  return { password, open: () => setOpen(true), dialog: open ? <SetPasswordDialog own={!io?.locks} current={password} onDone={apply} onClose={() => setOpen(false)} /> : null }
}
/** Bytes einer Datei mit dem Passwort schützen, falls eines gesetzt ist; die Endung bestimmt das Verfahren */
export async function protectBlob(blob: Blob, name: string, password: string | undefined): Promise<Blob> {
  if (!password) return blob
  const data = await (await import('./index.ts')).protect(name, new Uint8Array(await blob.arrayBuffer()), password)
  return new Blob([data as BlobPart], { type: blob.type })
}
// [/feature:officepw]
