// [feature:docfootnote]
import { useState } from 'react'
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Textarea } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import { t } from '../../i18n'
import { MAX_NOTE } from './footnote.ts'

/** Text einer Fußnote eingeben oder ändern; Löschen nur bei einer vorhandenen */
export function NoteDialog({ text, exists, onOk, onRemove, onClose }: { text: string; exists: boolean; onOk: (text: string) => void; onRemove: () => void; onClose: () => void }) {
  const [v, setV] = useState(text)
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={dialogWidth(480)}>
        <DialogBody>
          <DialogTitle>{t('Fußnote')}</DialogTitle>
          <DialogContent>
            <Textarea autoFocus style={{ width: '100%' }} rows={4} value={v} maxLength={MAX_NOTE} aria-label={t('Text der Fußnote')} onChange={(_, x) => setV(x.value)} />
          </DialogContent>
          <DialogActions>
            {exists && <Button appearance="subtle" onClick={onRemove}>{t('Fußnote löschen')}</Button>}
            <Button appearance="secondary" onClick={onClose}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={!v.trim()} onClick={() => onOk(v)}>{t('OK')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
// [/feature:docfootnote]
