// „In dmOffice-Dokument umwandeln“: Word-Datei lesen und daneben als neue .dmdoc speichern. Das Original bleibt unverändert.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, ProgressBar, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from '../dialogWidth'
import { Checkmark20Regular, Circle20Regular, ErrorCircle20Regular, MoreCircle20Regular } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, ApiError, featureOn, q } from '../../api'
import { lang, t, tError } from '../../i18n'
import { DocxError, docxErrorText, LIMITS, type Note } from '../docx/notes.ts'
import { saveNew } from '../files.ts'
import { readImage } from './images'
import { failMessage, isCancelled, usePasswordAsk } from '../pw/PasswordDialog' // [feature:officepw]

const useStyles = makeStyles({
  steps: { display: 'flex', flexDirection: 'column', gap: '10px', margin: '16px 0 4px' },
  step: { display: 'flex', alignItems: 'center', gap: '10px', color: tokens.colorNeutralForeground3 },
  now: { color: tokens.colorNeutralForeground1, fontWeight: 600 },
})
export default function ImportWord({ path, size, onClose, onDone }: { path: string; size?: number; onClose: () => void; onDone: (path: string, notes: Note[]) => void }) {
  const s = useStyles(), name = path.slice(path.lastIndexOf('/') + 1)
  const pw = usePasswordAsk(name) // [feature:officepw]
  const [step, setStep] = useState(0), [error, setError] = useState<{ text: string; images: boolean } | null>(null), [images, setImages] = useState(true)
  useEffect(() => {
    let live = true
    setStep(0); setError(null)
    void (async () => {
      try {
        if (size && size > LIMITS.file) throw new DocxError('tooBig')
        const [blob, { importDocx }] = await Promise.all([api.blob('/api/files/download?' + q({ path, inline: true })), import('../docx/index.ts')])
        let data = new Uint8Array(await blob.arrayBuffer())
        // [feature:officepw]
        if (featureOn('officepw')) data = (await (await import('../pw/index.ts')).unlock(data, pw.ask)).data as Uint8Array<ArrayBuffer>
        // [/feature:officepw]
        if (!live) return
        setStep(1)
        // Erst zeichnen, dann rechnen
        await new Promise(r => setTimeout(r, 30))
        const { text, notes } = await importDocx(data, images ? { readImage } : { images: false })
        if (!live) return
        setStep(2)
        const to = await saveNew(path.replace(/\.[^./]*$/, ''), '.dmdoc', (p, create) => api.post('/api/files/save', { path: p, text, create }), e => e instanceof ApiError && e.status === 409)
        if (live) onDone(to, notes)
      } catch (e) {
        // [feature:officepw]
        if (isCancelled(e)) { if (live) onClose(); return }
        if (live && failMessage(e, () => '') !== '') { setError({ text: failMessage(e, () => ''), images: false }); return }
        // [/feature:officepw]
        if (live) setError(e instanceof DocxError ? { text: docxErrorText(e, lang), images: e.code === 'images' } : { text: tError((e as Error)?.message || String(e)), images: false }) }
    })()
    return () => { live = false }
  }, [images]) // eslint-disable-line react-hooks/exhaustive-deps
  const steps = [t('Datei laden'), t('Inhalt umwandeln'), t('Dokument speichern')]
  return (
    <>
    {pw.dialog /* [feature:officepw] */}
    <Dialog open modalType="alert">
      <DialogSurface style={dialogWidth(460)}>
        <DialogBody>
          <DialogTitle>{error ? t('Umwandeln nicht möglich') : t('In dmOffice-Dokument umwandeln')}</DialogTitle>
          <DialogContent>
            <Text style={{ overflowWrap: 'anywhere' }}>{name}</Text>
            <div className={s.steps}>{steps.map((x, i) => <div key={x} className={i === step ? `${s.step} ${s.now}` : s.step}>
              {i < step ? <Checkmark20Regular style={{ color: tokens.colorPaletteGreenForeground1 }} /> : i > step ? <Circle20Regular /> : error ? <ErrorCircle20Regular style={{ color: tokens.colorPaletteRedForeground1 }} /> : <MoreCircle20Regular style={{ color: tokens.colorBrandForeground1 }} />}{x}
            </div>)}</div>
            <div style={{ minHeight: 42, marginTop: 12 }}>{error ? <Text role="alert">{error.text}</Text> : <ProgressBar aria-label={steps[step]} />}</div>
          </DialogContent>
          <DialogActions>
            {error?.images && <Button appearance="primary" onClick={() => setImages(false)}>{t('Ohne Bilder öffnen')}</Button>}
            <Button onClick={onClose}>{error ? t('Schließen') : t('Abbrechen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
    </>
  )
}
