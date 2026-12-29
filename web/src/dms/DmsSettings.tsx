import { AdminCards, Box, ownCards } from '../admin/AdminHeading'
import {
  Button, Checkbox, Dialog, Radio, RadioGroup, Divider, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, SpinButton, Switch, Text, Tooltip, makeStyles, tokens, MenuItem, MenuDivider, Tab, TabList,
} from '@fluentui/react-components'
import { Add20Regular, ArrowSync20Regular, Checkmark20Regular, Delete20Regular, Edit20Regular, Folder20Filled, FolderArrowRight20Regular, FolderLink20Filled, LockClosed20Filled } from '@fluentui/react-icons'
import { useEffect, useState } from 'react'
import { api, featureOn, q } from '../api'
import { useApp } from '../App'
import { BrowseDialog, PatternField } from '../files/ImportProfiles'
import { lang, t } from '../i18n'
import { ContextMenu, askConfirm, useContextMenu } from '../shell/context'
import { Hint, Section } from '../settings/parts'
import { AdminTable } from '../admin/AdminTable'
import { Entry, FolderRole, Mount, Profile, Source, State, dmsSettingsChanged, ownStore } from './model'
import { DmsMailSourcesSettings } from './DmsMailSettings'
import { EntrySelect } from './EntrySelect'
import { RibbonActions, RibbonButton } from '../shell/Ribbon'
import { fmtStamp } from '../shell/hooks'

/** Hinweis auf fehlende Bausteine (Texterkennung) zeigen; in dmOffice Desktop fehlt der Teil ohne Hinweis. */
let showMissing = () => true
/** Texterkennung lässt sich nachladen (dmOffice Desktop): Abschnitt dann zeigen, auch wenn sie noch fehlt. */
let canFetchOcr = () => false


const useStyles = makeStyles({
  muted: { color: tokens.colorNeutralForeground3 },
  section: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  head: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, textTransform: 'uppercase', letterSpacing: '0.05em', color: tokens.colorNeutralForeground2 },
  line: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  grow: { flex: 1, minWidth: '160px' },
  busy: { color: tokens.colorPaletteGreenForeground1, animationName: { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } }, animationDuration: '1.2s', animationIterationCount: 'infinite', animationTimingFunction: 'linear' },
})

const show = (path: string) => path ? path.split('/').join(' › ') : t('Oberste Ebene')
const FOLDER_TOKENS = ['correspondent', 'correspondent_path', 'doctype', 'doctype_path', 'tag', 'doc_year', 'doc_month', 'doc_month_name', 'import_year', 'import_month', 'source']
const NAME_TOKENS = ['doc_date', 'correspondent', 'doctype', 'title', 'tags', 'tag', 'original_name', 'import_date', 'doc_year', 'doc_month', 'doc_day', 'sender']
/** Alle Platzhalter, die der Server kennt (DmsFiling.Tokens) - andere meldet das Musterfeld als unbekannt */
const KNOWN_TOKENS = ['correspondent', 'correspondent_path', 'doctype', 'doctype_path', 'tag', 'tags', 'title', 'doc_date', 'doc_year', 'doc_month',
  'doc_month_name', 'doc_day', 'import_date', 'import_year', 'import_month', 'import_month_name', 'import_day', 'original_name', 'source', 'sender']

// ---------------- Ablageprofile ----------------

/** Einstellungen → DMS → Ablageprofile. */
export function DmsProfilesSettings() {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [list, setList] = useState<Profile[] | null>(null)
  const [edit, setEdit] = useState<Profile | 'new' | null>(null)
  // Rechtsklick auf ein Ablageprofil (Kennung ctxall): dieselben Aktionen wie die Knöpfe
  const menu = useContextMenu<Profile>()
  const ctxall = featureOn('ctxall')
  const load = () => api.get<Profile[]>('/api/dms/profiles?' + q({ lang })).then(setList).catch(fail)
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [mounts, setMounts] = useState<Mount[]>([])
  useEffect(() => { api.get<Mount[]>('/api/dms/mounts').then(setMounts).catch(() => {}) }, [])
  const target = (p: Profile) => p.target === 'tresor' ? t('Tresor')
    : p.target === 'external' ? mounts.find(m => m.id === p.mount)?.name ?? t('Externer Ordner') : ownStore()
  const remove = async (p: Profile) => {
    if (!await askConfirm(t('Ablageprofil löschen'), t('Das Ablageprofil „{name}“ wird gelöscht. Abgelegte Dokumente bleiben, wo sie sind.', { name: p.name }), t('Löschen'))) return
    try { await api.del(`/api/dms/profiles/${p.id}`); load(); dmsSettingsChanged() } catch (e) { fail(e) }
  }
  const refile = async (p: Profile) => {
    if (!await askConfirm(t('Nach Vorgabe neu ablegen'), t('Alle Dokumente des Ablageprofils „{name}“ werden nach Ordner- und Namensmuster neu abgelegt, auch von Hand verschobene.', { name: p.name }), t('Neu ablegen'))) return
    try { const r = await api.post<{ count: number }>(`/api/dms/profiles/${p.id}/refile`); notify(r.count === 1 ? t('1 Dokument geprüft') : t('{n} Dokumente geprüft', { n: r.count })) } catch (e) { fail(e) }
  }
  return (
    <AdminCards>
      <Box title={t('Ablageprofile')} hint={
        featureOn('dmsinternal') ? t('Ein Ablageprofil legt fest, wo und unter welchem Namen das DMS ein Dokument ablegt: in der Dateiablage, im Tresor oder in einem externen Ordner. In der Dateiablage und im Tresor liegen die Dokumente im geschützten Bereich „[DMS] Profilname“ und lassen sich nur im DMS ändern. Jede Quelle verwendet ein Ablageprofil; beim Hochladen ist das als Standard markierte vorbelegt.') : // [feature:dmsinternal]
        t('Ein Ablageprofil legt fest, in welchem Ordner und unter welchem Namen DMS ein Dokument ablegt: in der Dateiablage, im Tresor oder in einem externen Ordner. Jede Quelle wählt ein Ablageprofil; beim Hochladen ist das als Standard markierte vorbelegt. Zielordner von Ablageprofilen werden aus der Galerie ausgenommen.')}>
      <AdminTable<Profile> id="dms.profiles" rows={list ?? []} rowKey={p => p.id}
        onRowContextMenu={ctxall ? (e, p) => menu.open(e, p) : undefined}
        onRowOpen={p => setEdit(p)} // [feature:rowdblopen]
        cols={[
          { key: 'name', label: () => t('Name'), width: 160, sort: p => p.name, render: p => <div className={s.line}>
            {/* Ziel auf einen Blick: Dateiablage, Tresor oder externer Ordner */}
            <Tooltip content={target(p)} relationship="label">
              {p.target === 'tresor' ? <LockClosed20Filled color={tokens.colorPaletteMarigoldForeground1} />
                : p.target === 'external' ? <FolderLink20Filled color="#E8A33D" /> : <Folder20Filled color="#E8A33D" />}
            </Tooltip>
            <Text weight="semibold">{p.name}{p.default && p.name !== t('Standard') ? ' · ' + t('Standard') : ''}</Text>
          </div> },
          { key: 'target', label: () => t('Ziel'), width: 100, sort: target, render: target },
          { key: 'folder', label: () => t('Zielordner'), width: 130, sort: p => show(p.folder), render: p =>
            featureOn('dmsinternal') && p.target !== 'external' ? '[DMS] ' + p.name : // [feature:dmsinternal]
            show(p.folder) },
          { key: 'folders', label: () => t('Ordnerstruktur'), width: 170, render: p => p.folders || '…' },
          { key: 'names', label: () => t('Dateiname'), width: 0, render: p => p.names },
          { key: 'actions', label: () => t('Aktionen'), width: 120, fixed: true, render: p => <div style={{ display: 'flex' }}>
            <Tooltip content={t('Nach Vorgabe neu ablegen')} relationship="label"><Button appearance="subtle" icon={<FolderArrowRight20Regular />} onClick={() => refile(p)} /></Tooltip>
            <Tooltip content={t('Bearbeiten')} relationship="label"><Button appearance="subtle" icon={<Edit20Regular />} onClick={() => setEdit(p)} /></Tooltip>
            <Tooltip content={t('Löschen')} relationship="label"><Button appearance="subtle" icon={<Delete20Regular />} disabled={(list?.length ?? 0) <= 1} onClick={() => remove(p)} /></Tooltip>
          </div> },
        ]} />
      </Box>
      {menu.ctx && <ContextMenu at={menu.ctx.at} onClose={menu.close}>
        <MenuItem icon={<Edit20Regular />} onClick={() => setEdit(menu.ctx!.data)}>{t('Bearbeiten')}</MenuItem>
        <MenuItem icon={<FolderArrowRight20Regular />} onClick={() => refile(menu.ctx!.data)}>{t('Nach Vorgabe neu ablegen')}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<Delete20Regular />} disabled={(list?.length ?? 0) <= 1} onClick={() => remove(menu.ctx!.data)}>{t('Löschen')}</MenuItem>
      </ContextMenu>}
      <RibbonActions><RibbonButton primary icon={<Add20Regular />} label={t('Neues Ablageprofil')} onClick={() => setEdit('new')} /></RibbonActions>
      {edit && <EditProfile profile={edit === 'new' ? null : edit} onClose={saved => { setEdit(null); if (saved) { load(); dmsSettingsChanged() } }} />}
      {featureOn('dmsrolename') && <RoleInNameSetting />}
    </AdminCards>
  )
}

function EditProfile({ profile, onClose }: { profile: Profile | null; onClose: (saved: boolean) => void }) {
  const s = useStyles()
  const { fail } = useApp()
  const [f, setF] = useState<Profile>(() => profile ? { ...profile } : {
    id: '', name: '', target: 'files', folder: lang === 'en' ? 'Documents' : 'Dokumente', folders: '{correspondent}/{doc_year}', names: '{doc_date} {doctype} {title}',
    unknown: t('Unbekannt'), follow: true, default: false, hideInFiles: true, language: lang,
  })
  const set = (patch: Partial<Profile>) => setF(x => ({ ...x, ...patch }))
  const [preview, setPreview] = useState<string>('')
  const [inboxPreview, setInboxPreview] = useState<string>('')
  const [pick, setPick] = useState(false)
  const [tresor, setTresor] = useState(false)
  const shutOld = false
  const [mounts, setMounts] = useState<Mount[]>([])
  useEffect(() => {
    api.get<State>('/api/dms/state').then(st => setTresor(st.tresor)).catch(() => {})
    api.get<Mount[]>('/api/dms/mounts').then(setMounts).catch(() => {})
  }, [])
  const writable = mounts.filter(m => !m.readOnly)
  const targetName = f.target === 'tresor' ? t('Tresor') : f.target === 'external' ? t('Externer Ordner') : ownStore()
  const [busy, setBusy] = useState(false)
  // Reiter statt eines langen Formulars (Kennung dialogtabs)
  const tabs = featureOn('dialogtabs')
  const [tab, setTab] = useState<'target' | 'name' | 'options'>('target')
  const shows = (x: typeof tab) => !tabs || tab === x
  // [feature:dmsinternal]
  // Geschützte Ablage (Kennung dmsinternal): Dateiablage und Tresor ohne Zielordner, Bereich „[DMS] Profilname“
  const internal = featureOn('dmsinternal') && f.target !== 'external'
  // [/feature:dmsinternal]
  useEffect(() => {
    const h = setTimeout(() => {
      api.post<{ path?: string; inbox?: string; error?: string }>('/api/dms/profiles/preview?' + q({ lang }), { ...f, language: lang })
        .then(r => { setPreview(r.error ? t(r.error) : r.path ?? ''); setInboxPreview(r.error ? '' : r.inbox ?? '') }).catch(() => setPreview(''))
    }, 300)
    return () => clearTimeout(h)
  }, [f.folder, f.folders, f.names, f.unknown, f.inboxFolder, f.name, f.target]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true)
    try {
      const body = { ...f, language: lang }
      if (profile) await api.put(`/api/dms/profiles/${profile.id}`, body)
      else await api.post('/api/dms/profiles', body)
      onClose(true)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return (
    <>
      <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(false) }}>
        <DialogSurface style={{ maxWidth: 760 }}>
          <DialogBody>
            <DialogTitle>{profile ? t('Ablageprofil bearbeiten') : t('Neues Ablageprofil')}</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12, ...(tabs ? { minHeight: 420 } : {}) }}>
              {tabs && <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)}>
                {/* [feature:dmsinternal] */}
                <Tab value="target">{featureOn('dmsinternal') ? t('Ziel') : t('Zielordner')}</Tab>
                {/* [feature:dmsinternal:else] */}
                {/* <Tab value="target">{t('Zielordner')}</Tab> */}
                {/* [/feature:dmsinternal] */}
                <Tab value="name">{t('Dateiname')}</Tab>
                <Tab value="options">{t('Optionen')}</Tab>
              </TabList>}
              {shows('target') && <Field label={t('Name')} required><Input value={f.name} onChange={(_, d) => set({ name: d.value })} /></Field>}
              {shows('target') && <div className={s.section}>
                {/* [feature:dmsinternal] */}
                {!tabs && <Text className={s.head}>{featureOn('dmsinternal') ? t('Ziel') : t('Zielordner')}</Text>}
                {/* [feature:dmsinternal:else] */}
                {/* {!tabs && <Text className={s.head}>{t('Zielordner')}</Text>} */}
                {/* [/feature:dmsinternal] */}
                <div className={s.line}>
                  <Dropdown className={s.grow} value={targetName} selectedOptions={[f.target]}
                    onOptionSelect={(_, d) => {
                      const target = d.optionValue ?? 'files'
                      set({ target, mount: target === 'external' ? f.mount ?? writable[0]?.id ?? null : null, writeMeta: f.writeMeta ?? true })
                    }}>
                    <Option value="files">{ownStore() /* [feature:desktop] */}</Option>
                    {(tresor && !shutOld || f.target === 'tresor') && <Option value="tresor">{t('Tresor')}</Option>}
                    {(writable.length > 0 || f.target === 'external') && <Option value="external">{t('Externer Ordner')}</Option>}
                  </Dropdown>
                  {f.target === 'external' && <Dropdown className={s.grow} value={writable.find(m => m.id === f.mount)?.name ?? ''} selectedOptions={f.mount ? [f.mount] : []}
                    onOptionSelect={(_, d) => set({ mount: d.optionValue ?? null })}>
                    {writable.map(m => <Option key={m.id} value={m.id}>{m.name}</Option>)}
                  </Dropdown>}
                  {/* [feature:dmsinternal] */}
                  {((f.target === 'files' && !internal) || (f.target === 'external' && f.mount)) &&
                    <Button icon={<Folder20Filled color="#E8A33D" />} onClick={() => setPick(true)}>{t('Durchsuchen')}</Button>}
                  {/* [feature:dmsinternal:else] */}
                  {/* {(f.target === 'files' || (f.target === 'external' && f.mount)) && */}
                  {/*   <Button icon={<Folder20Filled color="#E8A33D" />} onClick={() => setPick(true)}>{t('Durchsuchen')}</Button>} */}
                  {/* [/feature:dmsinternal] */}
                </div>
                {
                  internal ? <Text>{t('Das DMS legt die Dokumente im geschützten Bereich „[DMS] {name}“ ab. Dort lassen sie sich öffnen und herunterladen. Ändern, verschieben und löschen lassen sie sich nur im DMS.', { name: f.name.trim() || t('Name') })}</Text> : // [feature:dmsinternal]
                  f.target === 'tresor'
                  ? <Field label={t('Ordner im Tresor')}><Input value={f.folder} onChange={(_, d) => set({ folder: d.value })} /></Field>
                  : <Text>{show(f.folder)}</Text>}
                {f.target === 'tresor' && <Text size={200} className={s.muted}>{t('Im Tresor: Texterkennung, Volltext und Einordnung nur bei entsperrtem Tresor, nie mit KI. Ist er gesperrt, wird Neues verschlüsselt abgelegt und beim nächsten Entsperren übernommen.')}</Text>}
                {f.target === 'external' && <MessageBar intent="warning"><MessageBarBody>{t('Die Dokumente liegen im externen Ordner unverschlüsselt. Das Original einer Archivfassung liegt daneben im Unterordner „Original“. Versionen und Freigabelinks der Dateiablage gibt es dort nicht.')}</MessageBarBody></MessageBar>}
                <PatternField label={t('Ordnerstruktur-Muster')} value={f.folders} onChange={v => set({ folders: v })} tokens={FOLDER_TOKENS} preview={undefined} known={KNOWN_TOKENS} />
                <Field label={t('Inbox-Ordner')} hint={
                  internal ? t('Bis zum Bestätigen liegen Dokumente flach in diesem Ordner im Bereich des Ablageprofils, erst dann nach dem Ordnerstruktur-Muster.') : // [feature:dmsinternal]
                  t('Bis zum Bestätigen liegen Dokumente flach in diesem Ordner unter dem Zielordner, erst dann nach dem Ordnerstruktur-Muster.')}>
                  <Input value={f.inboxFolder ?? '.INBOX'} onChange={(_, d) => set({ inboxFolder: d.value })} />
                </Field>
              </div>}
              {shows('name') && <div className={s.section}>
                {!tabs && <Text className={s.head}>{t('Dateiname')}</Text>}
                <PatternField label={t('Dateinamen-Muster (ohne Dateiendung)')} value={f.names} onChange={v => set({ names: v })} tokens={NAME_TOKENS} preview={undefined} known={KNOWN_TOKENS} />
                <Field label={t('Text für leere Platzhalter')}><Input value={f.unknown} onChange={(_, d) => set({ unknown: d.value })} /></Field>
                <Text size={200} className={s.muted}>{t('Gibt es den Namen schon, wird „ (2)“, „ (3)“ … angehängt.')}</Text>
              </div>}
              {/* Vorschau des Ergebnisses: auf den Reitern Zielordner und Dateiname */}
              {!shows('options') || !tabs ? <>
              <Text className={s.muted}>{t('In der Inbox')} → {inboxPreview}</Text>
              <Text className={s.muted}>{t('Bestätigt')} → {preview}</Text>
              </> : null}
              {shows('options') && <>
              <Checkbox checked={f.follow} onChange={(_, d) => set({ follow: !!d.checked })}
                label={
                  internal ? t('Ablage folgt den Angaben: Ändern sich Korrespondent, Dokumenttyp, Titel, Tags oder Datum, wird die Datei nach dem Muster verschoben bzw. umbenannt.') : // [feature:dmsinternal]
                  t('Ablage folgt den Angaben: Ändern sich Korrespondent, Dokumenttyp, Titel, Tags oder Datum, wird die Datei nach dem Muster verschoben bzw. umbenannt. Von Hand verschobene Dateien bleiben, wo sie sind.')} />
              {f.target === 'external' && <Checkbox checked={f.writeMeta ?? true} onChange={(_, d) => set({ writeMeta: !!d.checked })}
                label={t('Angaben in die PDF schreiben: Titel, Korrespondent, Dokumenttyp, Datum und Tags stehen in den Metadaten der Archivfassung und werden nach Änderungen neu geschrieben.')} />}
              <Checkbox checked={f.default} onChange={(_, d) => set({ default: !!d.checked })} label={t('Standard beim Hochladen')} />
              {/* [feature:dmsinternal] */}
              {featureOn('dmshide') && !featureOn('dmsinternal') && f.target === 'files' && <Checkbox checked={f.hideInFiles !== false} onChange={(_, d) => set({ hideInFiles: !!d.checked })}
                label={t('Zielordner unter Dateien ausblenden: Die Ordner darin legt das DMS selbst an. Über WebDAV und Synchronisierungsprogramme bleibt der Ordner sichtbar.')} />}
              {/* [feature:dmsinternal:else] */}
              {/* {featureOn('dmshide') && f.target === 'files' && <Checkbox checked={f.hideInFiles !== false} onChange={(_, d) => set({ hideInFiles: !!d.checked })} */}
              {/*   label={t('Zielordner unter Dateien ausblenden: Die Ordner darin legt das DMS selbst an. Über WebDAV und Synchronisierungsprogramme bleibt der Ordner sichtbar.')} />} */}
              {/* [/feature:dmsinternal] */}
              </>}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => onClose(false)}>{t('Abbrechen')}</Button>
              {/* [feature:dmsinternal] */}
              <Button appearance="primary" disabled={busy || !f.name.trim() || (!f.folder && !internal) || (f.target === 'external' && !f.mount)} onClick={save}>{t('Speichern')}</Button>
              {/* [feature:dmsinternal:else] */}
              {/* <Button appearance="primary" disabled={busy || !f.name.trim() || !f.folder || (f.target === 'external' && !f.mount)} onClick={save}>{t('Speichern')}</Button> */}
              {/* [/feature:dmsinternal] */}
            </DialogActions>
          </DialogBody>
          {pick && <BrowseDialog mount={f.target === 'external' ? f.mount ?? '' : ''} start={f.folder} title={t('Zielordner wählen')} needPath onPick={path => { set({ folder: path }); setPick(false) }} onClose={() => setPick(false)} />}
        </DialogSurface>
      </Dialog>
    </>
  )
}

// ---------------- Quellen ----------------

/** Einstellungen → DMS → Quellen (überwachte Ordner). */
export function DmsSourcesSettings() {
  const s = useStyles()
  const { fail } = useApp()
  const [list, setList] = useState<Source[] | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [mounts, setMounts] = useState<{ id: string; name: string }[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [edit, setEdit] = useState<Source | 'new' | null>(null)
  // Rechtsklick auf eine Quelle (Kennung ctxall): dieselben Aktionen wie die Knöpfe
  const menu = useContextMenu<Source>()
  const ctxall = featureOn('ctxall')
  const load = () => api.get<Source[]>('/api/dms/sources').then(setList).catch(fail)
  useEffect(() => {
    load()
    api.get<Profile[]>('/api/dms/profiles?' + q({ lang })).then(setProfiles).catch(fail)
    api.get<{ id: string; name: string }[]>('/api/dms/mounts').then(setMounts).catch(() => {})
    api.get<Entry[]>('/api/dms/lists').then(setEntries).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (f: () => Promise<unknown>) => { try { await f(); load() } catch (e) { fail(e) } }
  // Läuft eine Quelle, regelmäßig nachsehen, bis sie fertig ist
  const running = !!list?.some(x => x.busy)
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(load, 2000)
    return () => window.clearInterval(id)
  }, [running]) // eslint-disable-line react-hooks/exhaustive-deps
  const remove = async (x: Source) => {
    if (await askConfirm(t('Quelle löschen'), t('Die Quelle „{name}“ wird gelöscht. Übernommene Dokumente bleiben.', { name: x.name }), t('Löschen')))
      act(() => api.del(`/api/dms/sources/${x.id}`))
  }
  const runNow = (x: Source) => { if (!x.busy) { setList(l => l?.map(y => y.id === x.id ? { ...y, busy: true } : y) ?? l); act(() => api.post(`/api/dms/sources/${x.id}/run`)) } }
  const where = (x: Source) => (x.mount ? mounts.find(m => m.id === x.mount)?.name ?? x.mount : ownStore(t('Eigene Ablage'))) /* [feature:desktop] */ + ' › ' + show(x.folder)
  const status = (x: Source) => x.busy ? t('Wird geprüft …') : x.error ? t('Fehler: {error}', { error: t(x.error) })
    : x.lastRun ? t('Zuletzt geprüft {when}: {n} übernommen, {d} schon vorhanden, insgesamt {total}', { when: fmtStamp(x.lastRun), n: x.lastCount, d: x.lastDuplicates, total: x.total })
    : t('Noch nicht geprüft.')
  const profileName = (x: Source) => profiles.find(p => p.id === x.profile)?.name ?? ''
  return (
    <>
      <Box title={t('Dateiordner')} hint={t('Quellen legen, was sie finden, in die Warteschlange vom DMS; verarbeitet und abgelegt wird nach dem Ablageprofil der Quelle.')}>
      <Hint>{t('Aus einem überwachten Ordner übernimmt das DMS neue Dateien selbst. Eine Datei wird übernommen, aus der eigenen Ablage sobald sie fertig gespeichert ist, aus externen Ordnern wenn sie zwei Minuten unverändert liegt. Danach wird sie im Ordner entfernt (in der eigenen Ablage: in den Papierkorb). Aus externen Ordnern nur zum Lesen wird sie nicht entfernt; das DMS merkt sich, was übernommen ist.')}</Hint>
      <AdminTable<Source> id="dms.sources" rows={list ?? []} rowKey={x => x.id} empty={list ? t('Noch keine Dateiordner.') : undefined}
        onRowContextMenu={ctxall ? (e, x) => menu.open(e, x) : undefined}
        onRowOpen={x => setEdit(x)} // [feature:rowdblopen]
        cols={[
          { key: 'name', label: () => t('Name'), width: 120, sort: x => x.name, render: x => <Text weight="semibold">{x.name}</Text> },
          { key: 'folder', label: () => t('Ordner'), width: 160, sort: where, render: where },
          { key: 'profile', label: () => t('Ablageprofil'), width: 110, sort: x => profileName(x), render: x => profileName(x) },
          { key: 'status', label: () => t('Status'), width: 0, render: status },
          { key: 'active', label: () => t('Aktiv'), width: 80, sort: x => x.active ? 0 : 1, render: x => <Tooltip content={t('Im Hintergrund regelmäßig prüfen')} relationship="label">
            <Switch checked={x.active} onChange={(_, d) => act(() => api.put(`/api/dms/sources/${x.id}`, { ...x, active: d.checked }))} />
          </Tooltip> },
          { key: 'actions', label: () => t('Aktionen'), width: 120, fixed: true, render: x => <div style={{ display: 'flex' }}>
            <Tooltip content={x.busy ? t('Wird geprüft …') : t('Jetzt prüfen')} relationship="label"><Button appearance="subtle" icon={<ArrowSync20Regular className={x.busy ? s.busy : undefined} />}
              onClick={() => runNow(x)} /></Tooltip>
            <Tooltip content={t('Bearbeiten')} relationship="label"><Button appearance="subtle" icon={<Edit20Regular />} onClick={() => setEdit(x)} /></Tooltip>
            <Tooltip content={t('Löschen')} relationship="label"><Button appearance="subtle" icon={<Delete20Regular />} onClick={() => remove(x)} /></Tooltip>
          </div> },
        ]} />
      </Box>
      {menu.ctx && (() => {
        const x = menu.ctx.data
        return (
          <ContextMenu at={menu.ctx.at} onClose={menu.close}>
            <MenuItem icon={<Edit20Regular />} onClick={() => setEdit(x)}>{t('Bearbeiten')}</MenuItem>
            <MenuItem icon={<ArrowSync20Regular />} disabled={x.busy} onClick={() => runNow(x)}>{t('Jetzt prüfen')}</MenuItem>
            <MenuItem icon={x.active ? <Checkmark20Regular /> : <span style={{ width: 20 }} />} onClick={() => act(() => api.put(`/api/dms/sources/${x.id}`, { ...x, active: !x.active }))}>{t('Im Hintergrund regelmäßig prüfen')}</MenuItem>
            <MenuDivider />
            <MenuItem icon={<Delete20Regular />} onClick={() => remove(x)}>{t('Löschen')}</MenuItem>
          </ContextMenu>
        )
      })()}
      <RibbonActions><RibbonButton primary icon={<Add20Regular />} label={t('Neuer Dateiordner')} onClick={() => setEdit('new')} /></RibbonActions>
      {edit && <EditSource source={edit === 'new' ? null : edit} profiles={profiles} mounts={mounts} entries={entries}
        onClose={saved => { setEdit(null); if (saved) load() }} />}
      <Divider />
      <DmsMailSourcesSettings embedded />
    </>
  )
}

function EditSource({ source, profiles, mounts, entries, onClose }: {
  source: Source | null; profiles: Profile[]; mounts: { id: string; name: string }[]; entries: Entry[]; onClose: (saved: boolean) => void
}) {
  const s = useStyles()
  const { fail } = useApp()
  const [f, setF] = useState<Source>(() => source ? { ...source } : {
    id: '', name: '', mount: featureOn('filearea') ? '' : mounts[0]?.id ?? '' /* [feature:desktop] Desktop: keine eigene Ablage */, folder: '', profile: profiles.find(p => p.default)?.id ?? profiles[0]?.id ?? null, correspondent: null, doctype: null, tags: [],
    every: 5, active: true, lastRun: null, error: null, lastCount: 0, lastDuplicates: 0, total: 0,
  })
  const set = (patch: Partial<Source>) => setF(x => ({ ...x, ...patch }))
  const [pick, setPick] = useState(false)
  const [busy, setBusy] = useState(false)
  // Reiter statt eines langen Formulars (Kennung dialogtabs)
  const tabs = featureOn('dialogtabs')
  const [tab, setTab] = useState<'folder' | 'file' | 'sub'>('folder')
  const shows = (x: typeof tab) => !tabs || tab === x
  const save = async () => {
    setBusy(true)
    try {
      if (source) await api.put(`/api/dms/sources/${source.id}`, f)
      else await api.post('/api/dms/sources', f)
      onClose(true)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const pickList = (kind: 'correspondent' | 'doctype', value: string | null, onSel: (v: string | null) => void) =>
    <EntrySelect entries={entries} kind={kind} value={value} none={t('Keine Vorgabe')} placeholder={t('Keine Vorgabe')} onPick={id => onSel(id || null)} />
  return (
    <>
      <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(false) }}>
        <DialogSurface style={{ maxWidth: 680 }}>
          <DialogBody>
            <DialogTitle>{source ? t('Quelle bearbeiten') : t('Neue Quelle')}</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12, ...(tabs ? { minHeight: 400 } : {}) }}>
              {tabs && <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)}>
                <Tab value="folder">{t('Überwachter Ordner')}</Tab>
                <Tab value="file">{t('Ablage und Vorgaben')}</Tab>
                {featureOn('dmsfolders') && <Tab value="sub">{t('Unterordner')}</Tab>}
              </TabList>}
              {shows('folder') && <Field label={t('Name')} required><Input value={f.name} onChange={(_, d) => set({ name: d.value })} /></Field>}
              {shows('folder') && <div className={s.section}>
                {!tabs && <Text className={s.head}>{t('Überwachter Ordner')}</Text>}
                <div className={s.line}>
                  <Dropdown className={s.grow} value={f.mount ? mounts.find(m => m.id === f.mount)?.name ?? f.mount : featureOn('filearea') ? t('Eigene Ablage') : ''} selectedOptions={[f.mount]}
                    onOptionSelect={(_, d) => set({ mount: d.optionValue ?? '', folder: '' })}>
                    {featureOn('filearea') && <Option value="">{t('Eigene Ablage')}</Option>}
                    {mounts.map(m => <Option key={m.id} value={m.id}>{m.name}</Option>)}
                  </Dropdown>
                  <Button icon={<Folder20Filled color="#E8A33D" />} onClick={() => setPick(true)}>{t('Durchsuchen')}</Button>
                </div>
                <Text>{f.folder ? show(f.folder) : t('Noch kein Ordner gewählt.')}</Text>
                {/* Eigene Ablage: sofort bei jeder fertig gespeicherten Datei, kein Abstand; nur externe Ordner werden abgefragt */}
                {f.mount ? <>
                  <div className={s.line}>
                    <Text>{t('Überwachung: alle')}</Text>
                    <SpinButton style={{ width: 90 }} min={1} max={1440} value={f.every} onChange={(_, d) => set({ every: d.value ?? (Number(d.displayValue) || f.every) })} />
                    <Text>{t('Minuten auf neue Dateien prüfen')}</Text>
                  </div>
                  <Text size={200} className={s.muted}>{t('Externe Ordner werden im eingestellten Abstand geprüft.')}</Text>
                </> : <Text size={200} className={s.muted}>{t('Neue Dateien übernimmt das DMS sofort, sobald sie fertig gespeichert sind.')}</Text>}
                <Checkbox checked={f.active} label={t('Überwachung aktiv')} onChange={(_, d) => set({ active: !!d.checked })} />
              </div>}
              {shows('file') && <div className={s.section}>
                {!tabs && <Text className={s.head}>{t('Ablage und Vorgaben')}</Text>}
                <Field label={t('Ablageprofil')}>
                  <Dropdown value={profiles.find(p => p.id === f.profile)?.name ?? ''} selectedOptions={[f.profile ?? '']} onOptionSelect={(_, d) => set({ profile: d.optionValue ?? null })}>
                    {profiles.map(p => <Option key={p.id} value={p.id}>{p.name}</Option>)}
                  </Dropdown>
                </Field>
                <Field label={t('Korrespondent')}>{pickList('correspondent', f.correspondent, v => set({ correspondent: v }))}</Field>
                <Field label={t('Dokumenttyp')}>{pickList('doctype', f.doctype, v => set({ doctype: v }))}</Field>
                <Field label={t('Tags')}>
                  <EntrySelect entries={entries} kind="tag" values={f.tags} placeholder={t('Keine Vorgabe')} onPickMany={ids => set({ tags: ids })} />
                </Field>
                <Text size={200} className={s.muted}>{t('Vorgaben gelten vor Regeln, KI und Gelerntem.')}</Text>
              </div>}
              {featureOn('dmsfolders') && shows('sub') && <SubfolderRoles source={f} onChange={set} />}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => onClose(false)}>{t('Abbrechen')}</Button>
              <Button appearance="primary" disabled={busy || !f.name.trim() || !f.folder} onClick={save}>{t('Speichern')}</Button>
            </DialogActions>
          </DialogBody>
          {pick && <BrowseDialog mount={f.mount} start={f.folder} title={t('Ordner wählen')} needPath={!f.mount}
            onPick={path => { set({ folder: path }); setPick(false) }} onClose={() => setPick(false)} />}
        </DialogSurface>
      </Dialog>
    </>
  )
}

const ROLES: { value: FolderRole; label: string }[] = [
  { value: 'tag', label: 'Als Tag' }, { value: 'correspondent', label: 'Als Korrespondent' }, { value: 'doctype', label: 'Als Dokumenttyp' }, { value: 'none', label: 'Nicht übernehmen' },
]

/** Unterordner der Quelle: was der Ordnername für die Dokumente darin bedeutet. */
function SubfolderRoles({ source: f, onChange }: { source: Source; onChange: (patch: Partial<Source>) => void }) {
  const s = useStyles()
  const [rows, setRows] = useState<{ path: string; files: number; role: FolderRole }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setRows(null); setError(null)
    if (!f.useFolders || !f.folder) return
    api.get<{ path: string; files: number; role: FolderRole }[]>(`/api/dms/sources/subfolders?${q({ mount: f.mount, folder: f.folder })}`)
      .then(list => {
        setRows(list)
        // Vorbelegung festhalten, damit später hinzukommende Dateien gleich behandelt werden
        const folders = { ...(f.folders ?? {}) }
        for (const r of list) if (!folders[r.path]) folders[r.path] = r.role
        onChange({ folders })
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [f.useFolders, f.mount, f.folder]) // eslint-disable-line react-hooks/exhaustive-deps
  const role = (path: string, fallback: FolderRole) => f.folders?.[path] ?? fallback
  return (
    <div className={s.section}>
      <Text className={s.head}>{t('Unterordner')}</Text>
      <Checkbox checked={!!f.useFolders} label={t('Namen der Unterordner übernehmen')} onChange={(_, d) => onChange({ useFolders: !!d.checked })} />
      <Text size={200} className={s.muted}>
        {t('Jedes Dokument erhält die Namen der Ordner, in denen es liegt, als Tag, Korrespondent oder Dokumenttyp. Fehlende Einträge legt das DMS an. Beim Korrespondenten und Dokumenttyp gilt der innerste Ordner. Unterordner, die nach dem Übernehmen leer sind, werden gelöscht.')}
      </Text>
      {f.useFolders && !f.folder && <Text className={s.muted}>{t('Noch kein Ordner gewählt.')}</Text>}
      {f.useFolders && error && <Text className={s.muted}>{t(error)}</Text>}
      {f.useFolders && rows && rows.length === 0 && <Text className={s.muted}>{t('Dieser Ordner enthält keine Unterordner mit Dateien.')}</Text>}
      {f.useFolders && rows && rows.length > 0 && <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        {rows.map(r => {
          const depth = r.path.split('/').length - 1
          const v = role(r.path, r.role)
          return (
            <div key={r.path} className={s.line} style={{ padding: '2px 0' }}>
              <Text className={s.grow} style={{ paddingLeft: depth * 16 }} title={show(r.path)}>
                {r.path.split('/').pop()} <span className={s.muted}>({r.files})</span>
              </Text>
              <Dropdown style={{ minWidth: 170 }} value={t(ROLES.find(x => x.value === v)!.label)} selectedOptions={[v]}
                onOptionSelect={(_, d) => onChange({ folders: { ...(f.folders ?? {}), [r.path]: d.optionValue as FolderRole } })}>
                {ROLES.map(x => <Option key={x.value} value={x.value}>{t(x.label)}</Option>)}
              </Dropdown>
            </div>
          )
        })}
      </div>}
    </div>
  )
}

// ---------------- KI und Stand ----------------

/** Einstellungen → DMS → Einordnung: KI beim Import, Stand von Texterkennung und PDF/A. */
export function DmsAssignSettings() {
  const { fail } = useApp()
  const [state, setState] = useState<State | null>(null)
  const load = () => api.get<State>('/api/dms/state').then(setState).catch(fail)
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!state) return null
  const toggle = async (ai: boolean) => {
    try { await api.put('/api/dms/settings', { ai }); setState({ ...state, ai }) } catch (e) { fail(e) }
  }
  return (
    <>
      <Hint>{t('Neue Dokumente bekommen Korrespondent, Dokumenttyp und Tags in dieser Reihenfolge: Vorgaben der Quelle, Regeln der Einträge, KI (wenn aktiviert), Gelerntes („Automatisch“). Gelernt wird aus geprüften Dokumenten: Bestätigen und Ändern in der Inbox.')}</Hint>
      <Section title={t('KI beim Import')}>
      {state.aiAllowed ? <>
        <Switch checked={state.ai} label={t('Beim Import mit KI einordnen')} onChange={(_, d) => toggle(d.checked)} />
        <Hint>{
          t('Dabei gehen der erkannte Text (höchstens 8000 Zeichen), Dateiname, bei Mails Absender und Betreff sowie die Namen der Korrespondenten, Dokumenttypen und Tags an: {service}. Ausgenommen sind Dokumente, die in den Tresor abgelegt werden: Von ihnen geht nichts an {service}.', { service: state.aiService ?? '' })}</Hint>
      </> : <Hint>{t('Keine KI verfügbar: Sie muss eingerichtet und für dieses Konto freigegeben sein.')}</Hint>}
      </Section>
      {(state.ocr || showMissing() || canFetchOcr()) && <Section title={t('Texterkennung')} last>
      {
      <Hint>{state.ocr
        ? (state.pdfa ? t('Scans und Bilder werden als durchsuchbare PDF/A abgelegt; das Original bleibt im DMS abrufbar.') : t('Scans und Bilder werden als durchsuchbare PDF abgelegt; PDF/A ist auf diesem Server nicht verfügbar (Ghostscript fehlt).'))
        : (
          t('Text in Scans und Bildern wird auf diesem Server nicht erkannt. Das lässt sich in der Verwaltung einrichten.'))}</Hint>}
      </Section>}
    </>
  )
}

/**
 * Rolle im Dateinamen (Kennung dmsrolename): Das Dokument, das eine Rolle gerade innehat, trägt „[Rolle]“ vorn oder hinten im Namen -
 * für alle Ablageprofile, in Ablage und Tresor. So findet man es auch außerhalb von dmOffice, etwa im Dateidialog.
 */
function RoleInNameSetting() {
  const { fail, notify } = useApp()
  const [at, setAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get<{ at: string }>('/api/dms/rolename').then(r => setAt(r.at)).catch(fail) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (v: string) => {
    setBusy(true)
    try {
      const r = await api.put<{ at: string; renamed: number; tresorLater: boolean }>('/api/dms/rolename', { at: v })
      setAt(r.at)
      notify(r.renamed === 1 ? t('1 Datei umbenannt') : t('{n} Dateien umbenannt', { n: r.renamed }),
        r.tresorLater ? t('Dokumente im Tresor folgen, sobald der Tresor entsperrt ist.') : undefined)
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  if (at === null) return null
  return (
    <Section title={t('Rolle im Dateinamen')} hint={featureOn('filearea') ? t('Das Dokument, das eine Rolle gerade innehat, trägt den Namen der Rolle in eckigen Klammern im Dateinamen. Das gilt für alle Ablageprofile, in der Dateiablage und im Tresor. Bekommt ein anderes Dokument die Rolle, verliert das bisherige den Zusatz.')
      : t('Das Dokument, das eine Rolle gerade innehat, trägt den Namen der Rolle in eckigen Klammern im Dateinamen. Das gilt für alle Ablageprofile. Bekommt ein anderes Dokument die Rolle, verliert das bisherige den Zusatz.') /* [feature:desktop] */} last>
      <RadioGroup value={at} disabled={busy} onChange={(_, d) => save(d.value)}>
        <Radio value="off" label={t('Nicht anzeigen')} />
        <Radio value="start" label={t('Am Anfang, etwa „[Steuerzertifikat] 2026-09-29 Bescheinigung.pfx“')} />
        <Radio value="end" label={t('Am Ende, etwa „2026-09-29 Bescheinigung [Steuerzertifikat].pfx“')} />
      </RadioGroup>
    </Section>
  )
}
ownCards(RoleInNameSetting)
