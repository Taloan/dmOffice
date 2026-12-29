// Rückfrage beim Schließen: gemeinsam für PDF-Editor sowie Word- und Excel-Dateien im Originalformat (OfficeParts.tsx)
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { useEffect, useRef } from 'react'
import { t } from '../i18n'

/** Ungespeicherte Änderungen beim Schließen. Esc ist „Abbrechen“; solange die Rückfrage steht, erreicht keine Taste den Editor dahinter */
export function CloseDialog({ open, onSave, onDiscard, onCancel }: { open: boolean; onSave: () => void; onDiscard: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null), cancel = useRef(onCancel)
  cancel.current = onCancel
  useEffect(() => {
    if (!open) return
    const on = (e: KeyboardEvent) => {
      const inside = !!box.current?.contains(e.target as Node), mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancel.current(); return }
      // Tab, Eingabe und Leertaste bedienen die Knöpfe
      if (inside && !mod && !e.altKey && !/^F\d+$/.test(e.key)) return
      e.stopImmediatePropagation()
      // Auch der Browser soll Strg+S, Strg+P oder Strg+F hier nicht selbst beantworten; Neuladen, Fenster und Tabs bleiben ihm
      if (mod && /^[a-z]$/i.test(e.key) && !/^[ilnrtw]$/i.test(e.key)) e.preventDefault()
      if (!inside && !mod && !e.altKey) { if (e.key.length === 1 || e.key === 'Tab' || e.key === 'Enter') e.preventDefault(); box.current?.querySelector('button')?.focus() }
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [open])
  return <Dialog open={open} modalType="alert"><DialogSurface ref={box} style={dialogWidth(460)} onKeyDown={e => e.stopPropagation()}><DialogBody>
    <DialogTitle>{t('Änderungen nicht gespeichert')}</DialogTitle>
    <DialogContent>{t('Die Datei hat Änderungen, die noch nicht gespeichert sind.')}</DialogContent>
    <DialogActions fluid>
      <Button onClick={onCancel}>{t('Abbrechen')}</Button>
      <Button onClick={onDiscard}>{t('Nicht speichern')}</Button>
      <Button appearance="primary" onClick={onSave}>{t('Speichern')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
