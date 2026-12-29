// Fenster mit dem Quelltext (.eml) einer Mail (Kennung mailsource): ansehen, kopieren oder speichern.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components'
import { ArrowDownload20Regular, Copy20Regular, Save20Regular } from '@fluentui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { featureOn } from '../api'
import { t } from '../i18n'
import { copyText } from '../shell/browser'

/** So viel zeigt das Fenster höchstens (Anhänge stehen als lange Zeichenketten im Quelltext); Kopieren und Speichern nehmen alles. */
const SHOWN = 300_000

const useStyles = makeStyles({
  surface: { maxWidth: '1000px', width: '94vw' },
  info: { minHeight: '20px', marginTop: '6px', color: tokens.colorStatusSuccessForeground1 },
  error: { minHeight: '20px', marginTop: '6px', color: tokens.colorStatusDangerForeground1 },
  text: {
    margin: 0, height: '56vh', overflow: 'auto', padding: '10px 12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    fontFamily: tokens.fontFamilyMonospace, fontSize: '12px', lineHeight: '1.45', userSelect: 'text',
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground2,
  },
})

export function MailSourceView({ url,
  viewOnly, // [feature:junksource]
  info, target, say, failed, onError, onStore, onClose }: {
  url: string
  // [feature:junksource]
  /** Junk: nur ansehen und kopieren, nicht speichern */
  viewOnly?: boolean
  // [/feature:junksource]
  /** Der Quelltext ließ sich nicht laden (das Fenster schließt sich) */
  onError: (e: unknown) => void
  info: { text: string; error?: boolean } | null
  target: 'ablage' | 'browser'
  say: (text: string) => void; failed: (e: unknown) => void
  onStore: (target: 'ablage' | 'browser') => void; onClose: () => void
}) {
  const s = useStyles()
  /** null: wird geladen */
  const [text, setText] = useState<string | null>(null)
  const handlers = useRef({ onError, onClose }); handlers.current = { onError, onClose }
  useEffect(() => {
    setText(null)
    let gone = false
    fetch(url, { credentials: 'same-origin' }).then(async r => {
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? t('Der Quelltext ließ sich nicht laden.'))
      const body = await r.text()
      if (!gone) setText(body)
    }).catch(e => { if (!gone) { handlers.current.onClose(); handlers.current.onError(e) } })
    return () => { gone = true }
  }, [url])
  const copy = async () => {
    if (text != null && await copyText(text)) say(t('Quelltext kopiert.'))
    else failed(new Error(t('Der Quelltext ließ sich nicht kopieren.')))
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
      <DialogSurface className={s.surface}>
        <DialogBody>
          <DialogTitle>{t('Quelltext (.eml)')}</DialogTitle>
          <DialogContent>
            {text == null ? <Spinner style={{ height: '56vh' }} /> : <pre className={s.text} tabIndex={0}>{text.length > SHOWN ? text.slice(0, SHOWN) : text}</pre>}
            {text != null && text.length > SHOWN && <Text size={200}>{
              // [feature:junksource]
              viewOnly ? t('Angezeigt wird der Anfang. Kopieren enthält den ganzen Quelltext.') :
              // [/feature:junksource]
              t('Angezeigt wird der Anfang. Kopieren und Speichern enthalten den ganzen Quelltext.')}</Text>}
            <Text role="status" size={200} block className={info?.error ? s.error : s.info}>{info?.text}</Text>
          </DialogContent>
          <DialogActions fluid>
            <Button icon={<Copy20Regular />} disabled={text == null} onClick={copy}>{t('Kopieren')}</Button>
            {
              !viewOnly && // [feature:junksource]
              featureOn('attsave') && (target === 'ablage' || featureOn('filearea')) && <Button icon={target === 'ablage' ? <ArrowDownload20Regular /> : <Save20Regular />}
              onClick={() => onStore(target === 'ablage' ? 'browser' : 'ablage')}>{target === 'ablage' ? t('Herunterladen (Browser)') : t('In Ablage speichern')}</Button>}
            {
              !viewOnly && // [feature:junksource]
              <Button appearance="primary" icon={target === 'ablage' ? <Save20Regular /> : <ArrowDownload20Regular />}
              onClick={() => onStore(target)}>{target === 'ablage' ? t('In Ablage') : t('Herunterladen')}</Button>}
            <Button onClick={onClose}>{t('Schließen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
