// „Inhalte einfügen …“ für Tabelle und Dokument: was vom Kopierten ankommen soll, und ob Zeilen und Spalten getauscht werden.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Radio, RadioGroup, Text, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { useState } from 'react'
import { t } from '../i18n'
import type { PasteKind, PasteWish } from './pasteSpecial.ts'

/** hints: ein Satz je angebotener Auswahl. onOk: Meldung, wenn es nicht geht; dann bleibt der Dialog offen */
export function PasteDialog({ hints, onOk, onClose }: { hints: Partial<Record<PasteKind, string>>; onOk: (x: PasteWish) => Promise<string | null>; onClose: () => void }) {
  const [kind, setKind] = useState<PasteKind>('all'), [swap, setSwap] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const names: Record<PasteKind, string> = { all: t('Alles'), text: t('Nur Text'), values: t('Nur Werte'), formats: t('Nur Formate') }
  const ok = async () => { setBusy(true); setNote(''); const x = await onOk({ kind, swap }); setBusy(false); if (x) setNote(x) }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface style={dialogWidth(460)}>
        <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); if (!busy) void ok() }}>
          <DialogBody>
            <DialogTitle>{t('Inhalte einfügen')}</DialogTitle>
            <DialogContent>
              <Field label={t('Was eingefügt wird')}>
                <RadioGroup value={kind} onChange={(_, d) => { setKind(d.value as PasteKind); setNote('') }}>
                  {(Object.keys(names) as PasteKind[]).filter(k => hints[k]).map(k => <Radio key={k} value={k} label={<>{names[k]}<br /><Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{hints[k]}</Text></>} />)}
                </RadioGroup>
              </Field>
              <Checkbox checked={swap} onChange={(_, d) => { setSwap(!!d.checked); setNote('') }} label={t('Zeilen und Spalten tauschen')} />
              {note && <Text block role="alert" style={{ marginTop: 8, color: tokens.colorPaletteRedForeground1 }}>{note}</Text>}
            </DialogContent>
            <DialogActions>
              <Button onClick={onClose}>{t('Abbrechen')}</Button>
              <Button type="submit" appearance="primary" disabled={busy}>{t('paste|Einfügen')}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  )
}
