import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Radio, RadioGroup, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { Add20Regular, Dismiss16Regular } from '@fluentui/react-icons'
import { lazy, Suspense, useEffect, useState } from 'react'
import { api, featureOn } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { entryFieldLook } from '../shell/EntryList'
import { Section } from '../settings/parts' // [feature:galexclset]
import { excludeLabel, extFolders } from './GalleryFolders' // [feature:galexclctx]

const useStyles = makeStyles({
  // Ausgeschlossene Ordner als eigenes Feld, je Ordner eine Zeile
  field: entryFieldLook,
  row: { display: 'flex', alignItems: 'center', gap: '8px' },
})

/** Ordner, deren Bilder die Ansicht Fotos nicht zeigt (Musik-Cover, App-Daten ...) - gilt auch in der App. */
export const loadPhotoExcludes = () => api.get<string[]>('/api/files/photo-excludes')
const savePhotoExcludes = (folders: string[]) => api.put<string[]>('/api/files/photo-excludes', { folders })
const FolderPicker = lazy(() => import('./FilesView').then(m => ({ default: m.FolderPicker })))

// [feature:galexclctx]
/** Ausgeschlossener Ordner lesbar: Galerie-Ordner mit Namen statt „ext:Kennung“. */
const where = (p: string) => featureOn('galexclctx') ? excludeLabel(p) : '/' + p
// [feature:galexclctx:else]
// const where = (p: string) => '/' + p
// [/feature:galexclctx]

/** Ordner dazunehmen (Kennung galexclfolder): Einträge darunter fallen weg, der neue Ordner schließt sie mit ein. */
const withFolder = (list: string[], folder: string) => {
  const low = folder.toLowerCase()
  return featureOn('galexclfolder') ? [...list.filter(x => !x.toLowerCase().startsWith(low + '/')), folder] : [...list, folder]
}

/**
 * Bild gewaehlt -> Ordner ausschliessen: zur Wahl stehen der Ordner des Bildes und alle darueber, damit man etwa
 * bei Android/data/music/interpreten/a/a-ha/album/cover.jpg gleich den ganzen Ordner music ausschliessen kann.
 */
export function ExcludeFolderDialog({ path, onClose }: { path: string; onClose: (changed: boolean) => void }) {
  const { fail, notify } = useApp()
  const parts = path.split('/').slice(0, -1)
  // [feature:galexclctx]
  // Bild aus einem Galerie-Ordner: nur Unterordner des Galerie-Ordners
  const ext = featureOn('galexclctx') && path.startsWith('ext:')
  const chain = ext ? extFolders(path) : parts.map((_, i) => parts.slice(0, i + 1).join('/'))
  // [feature:galexclctx:else]
  // const chain = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
  // [/feature:galexclctx]
  const [pick, setPick] = useState(chain[chain.length - 1] ?? '')
  const save = async () => {
    try {
      const list = await loadPhotoExcludes()
      await savePhotoExcludes(withFolder(list, pick))
      notify(t('Aus der Galerie ausgeschlossen'), where(pick))
      onClose(true)
    } catch (e) { fail(e) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose(false)}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{t('Ordner aus der Galerie ausschließen')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {chain.length === 0 ? <Text>{t('Das Bild liegt direkt in „Meine Dateien“ – den ganzen Bereich auszuschließen geht nicht.')}</Text> : <>
              <Text>{t('Bilder in diesem Ordner und allen Unterordnern erscheinen nicht mehr in der Galerie. Die Dateien selbst bleiben, wo sie sind.')}</Text>
              <RadioGroup value={pick} onChange={(_, d) => setPick(d.value)}>
                {chain.map((c, i) => (
                  <Radio key={c} value={c} label={<span style={{ paddingLeft: i * 12 }}>{c.split('/').pop()}{i === chain.length - 1
                    ? <span style={{ color: tokens.colorNeutralForeground3 }}> · {t('Ordner des Bildes')}</span> : null}</span>} />
                ))}
              </RadioGroup>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{where(pick)}</Text>
            </>}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => onClose(false)}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={!pick} onClick={save}>{t('Ausschließen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}

/** Liste der ausgeschlossenen Ordner - einzelne wieder aufnehmen. */
export function PhotoExcludesDialog({ onClose }: { onClose: (changed: boolean) => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [list, setList] = useState<string[] | null>(null)
  const [changed, setChanged] = useState(false)
  useEffect(() => { loadPhotoExcludes().then(setList).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [picking, setPicking] = useState(false)
  const remove = async (p: string) => {
    try { setList(await savePhotoExcludes((list ?? []).filter(x => x !== p))); setChanged(true) } catch (e) { fail(e) }
  }
  const add = async (folder: string) => {
    setPicking(false)
    const f = folder.replace(/^\/+|\/+$/g, '')
    // Nur Ordner der Ablage: Tresor und externe Ordner zeigt die Galerie nicht über diese Liste
    if (!f || /^(tresor|xmnt):/.test(f)) return
    try { setList(await savePhotoExcludes(withFolder(list ?? [], f))); setChanged(true) } catch (e) { fail(e) }
  }
  const extra = featureOn('galexclfolder')
  return (
    <>
    <Dialog open={!picking} onOpenChange={(_, d) => !d.open && onClose(changed)}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{t('Aus der Galerie ausgeschlossen')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {list?.length === 0 && <Text>{t(extra ? 'Noch keine. „Ordner hinzufügen …“ oder Rechtsklick auf ein Bild → „Ordner aus der Galerie ausschließen …“.' : 'Noch keine. Rechtsklick auf ein Bild → „Ordner aus der Galerie ausschließen …“.')}</Text>}
            {extra && !!list?.length && <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Jeder Ordner gilt mit allen Unterordnern.')}</Text>}
            {!!list?.length && <div className={s.field}>{list.map(p => (
              <div key={p} className={s.row}>
                <Text style={{ flex: 1, wordBreak: 'break-all' }}>{where(p)}</Text>
                <Button appearance="subtle" icon={<Dismiss16Regular />} onClick={() => remove(p)} aria-label={t('Wieder aufnehmen')} title={t('Wieder aufnehmen')} />
              </div>
            ))}</div>}
          </DialogContent>
          <DialogActions>
            {extra && <Button icon={<Add20Regular />} onClick={() => setPicking(true)} style={{ marginRight: 'auto', whiteSpace: 'nowrap', flexShrink: 0 }}>{t('Ordner hinzufügen …')}</Button>}
            <Button appearance="primary" onClick={() => onClose(changed)}>{t('Schließen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
    {picking && <Suspense fallback={null}><FolderPicker title={t('Ordner aus der Galerie ausschließen')} exclude={[]} onPick={add} onClose={() => setPicking(false)} /></Suspense>}
    </>
  )
}

// [feature:galexclctx]
/** Ordner der Ablage liegt in einem ausgeschlossenen Ordner (oder ist selbst einer)? */
export const underExcluded = (list: string[], folder: string) => {
  const low = folder.toLowerCase()
  return list.some(x => { const e = x.toLowerCase(); return low === e || low.startsWith(e + '/') })
}

/**
 * Rechtsklick auf einen Ordner: aus der Galerie ausschließen oder wieder aufnehmen, nach Bestätigung. Wieder aufnehmen geht
 * nur für einen Ordner, der selbst in der Liste steht; liegt er nur darunter, gilt die Ausnahme des übergeordneten Ordners.
 */
export function GalleryFolderDialog({ folder, include, onClose }: { folder: string; include: boolean; onClose: (changed: boolean) => void }) {
  const { fail, notify } = useApp()
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const list = await loadPhotoExcludes()
      await savePhotoExcludes(include ? list.filter(x => x.toLowerCase() !== folder.toLowerCase()) : withFolder(list, folder))
      notify(include ? t('Wieder in die Galerie aufgenommen') : t('Aus der Galerie ausgeschlossen'), excludeLabel(folder))
      window.dispatchEvent(new Event('dmoffice:files-changed'))
      onClose(true)
    } catch (e) { fail(e); setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose(false)}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{include ? t('Wieder in die Galerie aufnehmen') : t('Ordner aus der Galerie ausschließen')}</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Text>{include ? t('Bilder in diesem Ordner und allen Unterordnern erscheinen wieder in der Galerie.')
              : t('Bilder in diesem Ordner und allen Unterordnern erscheinen nicht mehr in der Galerie. Die Dateien selbst bleiben, wo sie sind.')}</Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3, wordBreak: 'break-all' }}>{excludeLabel(folder)}</Text>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => onClose(false)}>{t('Abbrechen')}</Button>
            <Button appearance="primary" disabled={busy} onClick={save}>{include ? t('Wieder aufnehmen') : t('Ausschließen')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
// [/feature:galexclctx]

// [feature:galexclset]
/** Einstellungen › Dateien: dieselbe Liste wie in der Galerie und in dmOffice Drive, über denselben Dialog verwaltet. */
export function PhotoExcludesSettings() {
  const { fail } = useApp()
  const [list, setList] = useState<string[] | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { loadPhotoExcludes().then(setList).catch(fail) }, [fail])
  const close = (changed: boolean) => {
    setOpen(false); loadPhotoExcludes().then(setList).catch(fail)
    // Offene Galerie lädt ihre Bilder neu
    if (changed) window.dispatchEvent(new Event('dmoffice:files-changed'))
  }
  const count = list?.length ?? 0
  let hint = t('Die Galerie blendet Bilder aus diesen Ordnern aus, im Web und in der App. Die Dateien bleiben in der Ablage. Jeder Ordner gilt mit allen Unterordnern.')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Section title={t('Aus der Galerie ausgeschlossen')}>
        <Text size={200}>{hint}</Text>
        {list && <Text size={200}>{count === 0 ? t('Derzeit ist kein Ordner ausgeschlossen.') : count === 1 ? t('Derzeit ist 1 Ordner ausgeschlossen.') : t('Derzeit sind {n} Ordner ausgeschlossen.', { n: count })}</Text>}
        <div><Button onClick={() => setOpen(true)}>{t('Ausgeschlossene Ordner verwalten …')}</Button></div>
      </Section>
      {open && <PhotoExcludesDialog onClose={close} />}
    </div>
  )
}
// [/feature:galexclset]
