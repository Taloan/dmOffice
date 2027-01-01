// „In dmOffice-Tabelle umwandeln“: Excel- oder CSV-Datei lesen und daneben als neue .dmtable speichern. Das Original bleibt unverändert.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, ProgressBar, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { Checkmark20Regular, Circle20Regular, ErrorCircle20Regular, MoreCircle20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, ApiError, featureOn, q } from '../api'
import { lang, t, tError } from '../i18n'
import { saveNew, MAX_SAVE } from './files.ts'
import { writeTable } from './table.ts'
import { sheetJob } from './xlsx/client.ts'
import { useTableFormat } from './tabMode.ts' // [feature:tableformat]
import { failMessage, isCancelled, usePasswordAsk } from './pw/PasswordDialog' // [feature:officepw]
import { LIMITS, type Note, SheetError, sheetErrorText } from './xlsx/notes.ts'
useTableFormat(() => featureOn('tableformat')) // [feature:tableformat]

const useStyles = makeStyles({
  steps: { display: 'flex', flexDirection: 'column', gap: '10px', margin: '16px 0 4px' },
  step: { display: 'flex', alignItems: 'center', gap: '10px', color: tokens.colorNeutralForeground3 },
  now: { color: tokens.colorNeutralForeground1, fontWeight: 600 },
})
export default function ImportTable({ path, size, onClose, onDone }: { path: string; size?: number; onClose: () => void; onDone: (path: string, notes: Note[]) => void }) {
  const s = useStyles(), name = path.slice(path.lastIndexOf('/') + 1)
  const pw = usePasswordAsk(name) // [feature:officepw]
  const [step, setStep] = useState(0), [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    void (async () => {
      try {
        if (size && size > LIMITS.file) throw new SheetError('tooBig')
        let data = new Uint8Array(await (await api.blob('/api/files/download?' + q({ path, inline: true }))).arrayBuffer())
        // [feature:officepw]
        if (featureOn('officepw')) data = (await (await import('./pw/index.ts')).unlock(data, pw.ask)).data as Uint8Array<ArrayBuffer>
        // [/feature:officepw]
        if (stop.signal.aborted) return
        setStep(1)
        // [feature:xlsxprint]
        const { table, notes } = await sheetJob({ k: 'import', name, data, lang, print: featureOn('xlsxprint') }, stop.signal)
        // [feature:xlsxprint:else]
        // const { table, notes } = await sheetJob({ k: 'import', name, data, lang }, stop.signal)
        // [/feature:xlsxprint]
        if (stop.signal.aborted) return
        setStep(2)
        const text = writeTable(table)
        if (new Blob([text]).size > MAX_SAVE) throw new SheetError('tooBig')
        const to = await saveNew(path.replace(/\.[^./]*$/, ''), '.dmtable', (p, create) => api.post('/api/files/save', { path: p, text, create }), e => e instanceof ApiError && e.status === 409)
        if (!stop.signal.aborted) onDone(to, notes)
      } catch (e) {
        // [feature:officepw]
        if (isCancelled(e)) { if (!stop.signal.aborted) onClose(); return }
        const pm = failMessage(e, () => '')
        if (pm) { if (!stop.signal.aborted) setError(pm); return }
        // [/feature:officepw]
        if (!stop.signal.aborted) setError(e instanceof SheetError ? sheetErrorText(e, lang) : tError((e as Error)?.message || String(e)))
      }
    })()
    return () => stop.abort()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const steps = [t('Datei laden'), t('Inhalt umwandeln'), t('Tabelle speichern')]
  return (
    <>
    {pw.dialog /* [feature:officepw] */}
    <Dialog open modalType="alert">
      <DialogSurface style={dialogWidth(460)}>
        <DialogBody>
          <DialogTitle>{error ? t('Umwandeln nicht möglich') : t('In dmOffice-Tabelle umwandeln')}</DialogTitle>
          <DialogContent>
            <Text style={{ overflowWrap: 'anywhere' }}>{name}</Text>
            <div className={s.steps}>{steps.map((x, i) => <div key={x} className={i === step ? `${s.step} ${s.now}` : s.step}>
              {i < step ? <Checkmark20Regular style={{ color: tokens.colorPaletteGreenForeground1 }} /> : i > step ? <Circle20Regular /> : error ? <ErrorCircle20Regular style={{ color: tokens.colorPaletteRedForeground1 }} /> : <MoreCircle20Regular style={{ color: tokens.colorBrandForeground1 }} />}{x}
            </div>)}</div>
            <div style={{ minHeight: 42, marginTop: 12 }}>{error ? <Text role="alert">{error}</Text> : <ProgressBar aria-label={steps[step]} />}</div>
          </DialogContent>
          <DialogActions><Button onClick={onClose}>{error ? t('Schließen') : t('Abbrechen')}</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
    </>
  )
}
