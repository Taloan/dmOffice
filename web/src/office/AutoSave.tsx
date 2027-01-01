// Schalter „Automatisches Speichern“ und sein gemerkter Stand
import { Switch, Tooltip, makeStyles } from '@fluentui/react-components'
import { t } from '../i18n'

const useStyles = makeStyles({
  auto: { '@media (min-width: 768px)': { whiteSpace: 'nowrap', flexShrink: 0 } }, // kein Umbruch, sonst springt die Tabelle beim Tippen nach unten
})

/** Wie in Office: normal speichern oder den Schalter einschalten. Außerhalb der Ablage übernimmt onEnable die Datei erst dorthin. */
export function AutoSave({ ablage, on, onChange, onEnable }: { ablage: boolean; on: boolean; onChange: (on: boolean) => void; onEnable?: () => void }) {
  const tip = ablage ? t('Änderungen werden nach kurzer Zeit gespeichert.') : onEnable ? t('Zum automatischen Speichern wird eine Kopie der Datei angelegt.') : t('Nur für Dateien in der Ablage. Speichern lässt sich hier mit Strg+S.')
  const s = useStyles()
  return <Tooltip content={tip} relationship="description">
    <span className={s.auto}><Switch label={t('Automatisches Speichern')} checked={ablage && on} disabled={!ablage && !onEnable} onChange={(_, d) => { if (ablage) onChange(d.checked); else if (d.checked) onEnable?.() }} /></span>
  </Tooltip>
}
const KEY = 'dm.office.autosave'
export const startAuto = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
/** Startwert aus dmOffice Drive übernehmen: Dessen Dokumentfenster läuft im privaten Modus und vergisst den Browserspeicher beim Schließen */
export const seedAuto = (on: boolean) => { try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* nur für diese Sitzung */ } }
export const rememberAuto = (on: boolean) => {
  seedAuto(on)
  ;(window as { chrome?: { webview?: { postMessage(m: unknown): void } } }).chrome?.webview?.postMessage({ type: 'office-auto', on })
}
