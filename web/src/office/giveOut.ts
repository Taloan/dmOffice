// Eine erzeugte Datei ausgeben (Word, Excel, OpenDocument, CSV, PDF, Bild).
import { t } from '../i18n'
import { saveBlob } from './files.ts'

/** Beschriftung des Befehls */
export function giveLabel(load: string, save: string): string {
  void save
  return load
}

/** name: Name, unter dem die Datei gespeichert ist; text: Meldung dazu */
export async function giveOut(blob: Blob, name: string): Promise<{ name: string; text: string } | null> {
  saveBlob(blob, name)
  return { name, text: t('„{name}“ wird heruntergeladen', { name }) }
}
