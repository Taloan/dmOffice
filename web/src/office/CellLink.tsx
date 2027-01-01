// [feature:tablelinks]
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { useState } from 'react'
import { t } from '../i18n'
import { readUrl } from './table.ts'

/** Öffnet ein Ziel aus einer Zelle: Internetadresse, E-Mail und Telefon in neuem Fenster; ein Ziel in der Tabelle über jump (false: nicht gefunden) */
export function openCellLink(u: string, jump: (place: string) => boolean): boolean {
  if (!readUrl(u)) return false
  if (/^(https?:|mailto:|tel:)/i.test(u)) {
    const a = document.createElement('a')
    a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'
    document.body.appendChild(a); a.click(); a.remove()
    return true
  }
  return jump(u)
}

/** Link einer Zelle eingeben oder ändern */
export function CellLinkDialog({ start, onSet, onRemove, onClose }: { start: string; onSet: (u: string) => void; onRemove: () => void; onClose: () => void }) {
  const [text, setText] = useState(start), u = readUrl(text), bad = !!text.trim() && !u
  const ok = () => { if (u) onSet(u) }
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface style={dialogWidth(480)}><DialogBody>
    <DialogTitle>{start ? t('Link bearbeiten') : t('Link einfügen')}</DialogTitle>
    <DialogContent>
      <Field label={t('Adresse')} validationState={bad ? 'error' : 'none'} validationMessage={bad ? t('Erlaubt sind Adressen mit http:// oder https://, mailto:, tel: und Ziele wie Tabelle1!A1.') : undefined}>
        <Input autoFocus value={text} onChange={(_, d) => setText(d.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ok() } }} placeholder="https://" />
      </Field>
    </DialogContent>
    <DialogActions fluid>
      {start && <Button onClick={onRemove}>{t('Link entfernen')}</Button>}
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" disabled={!u} onClick={ok}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
// [/feature:tablelinks]
