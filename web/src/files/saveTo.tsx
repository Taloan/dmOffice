// Speichern in die eigene Ablage nach der Einstellung für Mail-Anhänge: in den Standardordner oder, wenn es keinen gibt oder die Rückfrage
// aktiviert ist, in einen dafür gewählten Ordner. Genutzt von Anhängen, dem Quelltext einer Mail und Dokumenten des DMS.
import { useState } from 'react'
import { useApp } from '../App'
import { attachSettings, useAttachSettings } from '../mail/AttachSave'
import { asksFolder } from './saveRules'
import { FolderPicker } from './FilesView'

/** run: picked sagt, ob die Person den Ordner eben dafür gewählt hat (sonst der Standardordner); ergibt false, wenn nichts gespeichert ist. */
export function useSaveTo<T>(title: string, run: (what: T, dir: string, picked: boolean) => Promise<boolean>) {
  const { fail } = useApp()
  const { settings, save } = useAttachSettings()
  const [pick, setPick] = useState<{ what: T; sealed: boolean } | null>(null)
  const folder = settings.attachSaveFolder
  /** sealed: Der Inhalt stammt aus dem Tresor. Außerhalb des Tresors landet er nur in einem Ordner, der dafür gewählt wurde. */
  const store = async (what: T, sealed = false) => {
    try {
      const now = await attachSettings()
      if (asksFolder(now, sealed)
      ) setPick({ what, sealed })
      else await run(what, now.attachSaveFolder!, false)
    } catch (e) { fail(e) }
  }
  const picker = pick && <FolderPicker title={title} exclude={[]} savable start={folder ?? ''}
    onPick={dir => {
      const { what, sealed } = pick; setPick(null)
      // Noch kein Standardordner: den ersten merken, in den etwas gespeichert ist. Ein Ordner für Inhalte aus dem Tresor gilt nur dieses eine Mal
      void run(what, dir, true).then(saved => { if (saved && !folder && !sealed) return save({ attachSaveFolder: dir }) }).catch(fail)
    }} onClose={() => setPick(null)} />
  return { settings, store, picker }
}
