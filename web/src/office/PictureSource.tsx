// Woher ein Bild kommt: vom Gerät oder aus der eigenen Ablage. Menü, Auswahl und Laden sind in allen Office-Editoren dieselben;
// Größe und Format prüft danach jeder Editor wie bei einem Bild vom Gerät.
import { MenuItem } from '@fluentui/react-components'
import { Desktop20Regular, FolderOpen20Regular } from '@fluentui/react-icons'
import { type ReactNode, useState } from 'react'
import { api, q } from '../api'
import { PickFileDialog } from '../files/PickFileDialog'
import { t, tError } from '../i18n'
import { picture } from './images.ts'

export type PictureFrom = 'device' | 'files'
export const PICTURES = ['.png', '.jpg', '.jpeg', '.gif', '.webp']
export const sourceItems = (pick: (from: PictureFrom) => void) => <>
  <MenuItem icon={<Desktop20Regular />} onClick={() => pick('device')}>{t('Vom Gerät …')}</MenuItem>
  <MenuItem icon={<FolderOpen20Regular />} onClick={() => pick('files')}>{t('Aus der Ablage …')}</MenuItem>
</>

/** Bilddatei aus der Ablage; ihre Art kommt aus dem Inhalt, nicht aus dem Namen */
export async function storedPicture(path: string): Promise<File> {
  const b = await api.blob('/api/files/download?' + q({ path, inline: true })), p = picture(new Uint8Array(await b.arrayBuffer()))
  return new File([b], path.split('/').pop()!, { type: p?.mime ?? b.type })
}
/** Bild aus der Ablage wählen und laden. say: Meldung, wenn es sich nicht laden lässt */
export function StoredPicture({ onPick, say, onClose }: { onPick: (f: File) => void; say: (text: string) => void; /** nach der Wahl und beim Abbrechen */ onClose: () => void }) {
  const load = async (path: string) => { onClose(); try { onPick(await storedPicture(path)) } catch (e) { say(tError((e as Error)?.message || String(e))) } }
  return <PickFileDialog title={t('Bild wählen')} accept={PICTURES} onPick={path => void load(path)} onClose={onClose} />
}
/** Einträge für den Knopf „Bild“ und daneben der Dialog. Er hängt nicht am Knopf, denn eine zusammengeklappte Gruppe schließt sich mit dem Klick. */
export function WithPictures({ device, add, say, focus, children }: { device: () => void; add: (list: File[]) => void; say: (text: string) => void; focus: () => void; children: (items: ReactNode) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return <>{children(sourceItems(from => { if (from === 'files') setOpen(true); else device() }))}
    {open && <StoredPicture onPick={f => add([f])} say={say} onClose={() => { setOpen(false); setTimeout(focus) }} />}</>
}
