// Aktionen an einem Mail-Anhang: Adresse, Herunterladen, „Speichern unter“, Speichern nach der Einstellung (Ablage oder Browser).
// Genutzt von der Mailansicht und der Anhang-Vorschau.
import { useEffect, useState } from 'react'
import { api, MailItem, Message, q } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { Item } from '../files/common'
import { FolderPicker } from '../files/FilesView'
import { useAttachSettings } from './AttachSave'

export type Att = Message['attachments'][number]

/** Der Kalenderteil einer Einladung steckt in der Karte - nicht noch einmal als „Teil 1“ zeigen; echte .ics-Dateien bleiben. */
export const shownAtts = (m: Message): Att[] => m.attachments.filter(a => !(/calendar/i.test(a.mime) && !/\.ics$/i.test(a.name)))

/** Anhang als Datei-Eintrag, für Betrachter und Dateiart. */
export const attItem = (a: Att): Item => ({ path: 'att:' + a.index, name: a.name, isDir: false, size: a.size, mime: a.mime, modified: '' })

export const attUrlOf = (item: Pick<MailItem, 'account' | 'folder' | 'uid'>, index: number, download = true) =>
  `/api/mail/${item.account}/part?` + q({ folder: item.folder, uid: item.uid, index, download })

// PDFs können Schadcode enthalten: Hinweis vor dem ersten Ansehen, einmal wegklickbar
export const pdfNoticeSeen = () => { try { return localStorage.getItem('dmoffice.mail.pdfNotice') === '1' } catch { return false } }
export const rememberPdfNotice = () => { try { localStorage.setItem('dmoffice.mail.pdfNotice', '1') } catch { /* nur Komfort */ } }

export function useAttActions(item: MailItem, attachments: Att[]) {
  const { fail, notify } = useApp()
  const { settings: attCfg, save: saveAttCfg } = useAttachSettings()
  const [pickDir, setPickDir] = useState<number[] | null>(null)
  const [attInfo, setAttInfo] = useState<{ text: string; dir: string | null } | null>(null)
  useEffect(() => { setAttInfo(null) }, [item.account, item.folder, item.uid])

  const attUrl = (i: number, download = true) => attUrlOf(item, i, download)
  const download = (a: { index: number; name: string }) => {
    const link = document.createElement('a')
    link.href = attUrl(a.index); link.download = a.name
    document.body.appendChild(link); link.click(); link.remove()
    // Die installierte App (PWA) zeigt keine Download-Leiste - darum ein Hinweis
    notify(t('„{name}“ ist im Download-Ordner gespeichert.', { name: a.name }))
  }
  // Speichern unter: die Person wählt den Ordner selbst (etwa den Desktop) - der Browser kann sonst nur in den Download-Ordner legen.
  // Nur in Browsern mit Dateiauswahl zum Speichern (Chrome, Edge); sonst wie Herunterladen.
  const canSaveAs = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function'
  const saveAs = async (a: { index: number; name: string }) => {
    try {
      const picker = (window as unknown as { showSaveFilePicker: (o: object) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }> }).showSaveFilePicker
      const handle = await picker({ suggestedName: a.name, startIn: 'desktop' })
      const r = await fetch(attUrl(a.index), { credentials: 'same-origin' })
      if (!r.ok) throw new Error(t('Der Anhang ließ sich nicht laden.'))
      const w = await handle.createWritable(); await w.write(await r.blob()); await w.close()
      notify(t('„{name}“ gespeichert.', { name: a.name }))
    } catch (e) { if ((e as Error).name !== 'AbortError') fail(e) }
  }
  // Anhänge speichern (Kennung attsave): Ziel, Standardordner und Rückfrage kommen aus den E-Mail-Einstellungen
  const saveToAblage = async (indexes: number[], dir: string) => {
    try {
      let last = ''
      for (const i of indexes) {
        const r = await api.post<{ path: string; dir: string }>(`/api/mail/${item.account}/part/save`, { folder: item.folder, uid: item.uid, index: i, dir })
        last = r.path
      }
      const where = dir || t('Dateien')
      setAttInfo({ text: indexes.length === 1 ? t('„{name}“ gespeichert in {dir}.', { name: last.split('/').pop() ?? '', dir: where }) : t('{n} Anhänge gespeichert in {dir}.', { n: indexes.length, dir: where }), dir })
    } catch (e) { fail(e) }
  }
  /** Hauptknopf: je nach Einstellung in die Ablage (mit Standardordner oder Ordnerwahl) oder Download des Browsers. */
  const saveAtt = (indexes: number[], target = attCfg.attachSaveTarget) => {
    if (target === 'browser') {
      for (const i of indexes) { const a = attachments.find(x => x.index === i); if (a) download(a) }
      return
    }
    if (!attCfg.attachSaveFolder || attCfg.attachSaveAsk
    ) setPickDir(indexes)
    else saveToAblage(indexes, attCfg.attachSaveFolder)
  }
  const picker = pickDir && <FolderPicker title={t('Anhang in der Ablage speichern')} exclude={[]} start={attCfg.attachSaveFolder ?? ''}
    onPick={dir => {
      const idx = pickDir; setPickDir(null)
      // Noch kein Standardordner: den ersten gewählten merken
      if (!attCfg.attachSaveFolder) saveAttCfg({ attachSaveFolder: dir }).catch(fail)
      saveToAblage(idx, dir)
    }} onClose={() => setPickDir(null)} />

  return { attCfg, attUrl, download, canSaveAs, saveAs, saveAtt, picker, attInfo, setAttInfo }
}
